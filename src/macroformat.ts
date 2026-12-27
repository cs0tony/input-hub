// Macro records are described by the plugin. The editor only works with HID usages,
// press/release events and milliseconds. Shared codecs retain unknown slot-header bytes.
import type { DeviceProfile } from "./api/device";
import type { StoredMacro, StoredMacroAction } from "./api/profiles";

type Bits = [byte: number, shift: number, length: number];
interface EventFormat {
  size: number;
  key: number;
  state: Bits;
  down: number;
  kind: Bits;
  last?: Bits;
  delay: [number, "be" | "le"];
  delayHigh?: Bits;
  zeroDelay?: number;
  types?: number[];
  modifierMask?: boolean;
  mouseCodes?: number[];
}
function config(p: DeviceProfile) {
  const spec = p.capabilities.macros;
  if (!spec) throw new Error("Macros unavailable");
  return spec;
}
export function isModifierKey(key: number) {
  return key >= 224 && key <= 231;
}

function checked(n: number, max: number) {
  if (!Number.isInteger(n) || n < 0 || n > max) throw new Error("Macro field out of range");
  return n;
}
function put16(data: number[], i: number, n: number, le = true) {
  checked(n, 65535);
  checked(i, data.length - 2);
  data[i] = le ? n & 255 : n >>> 8;
  data[i + 1] = le ? n >>> 8 : n & 255;
}
function u16(data: number[], i: number, le = true) {
  checked(i, data.length - 2);
  return le ? data[i] | (data[i + 1] << 8) : (data[i] << 8) | data[i + 1];
}
function put(data: number[], [offset, shift, length]: Bits, n: number) {
  checked(offset, data.length - 1);
  data[offset] |= checked(n, (1 << length) - 1) << shift;
}
function get(data: number[], [offset, shift, length]: Bits) {
  return (data[offset] >>> shift) & ((1 << length) - 1);
}

function events(m: StoredMacro, profile: DeviceProfile) {
  const { record, mergeDelay } = config(profile);
  const out: StoredMacroAction[] = [];
  for (const action of m.actions) {
    checked(action.delayMs, (1 << (16 + (record.delayHigh?.[2] ?? 0))) - 1);
    if (mergeDelay && action.action === -1) {
      if (!out.length) throw new Error("Delay requires a preceding action");
      const prev = out[out.length - 1];
      prev.delayMs = checked(prev.delayMs + (action.delayMs || mergeDelay), 65535);
    } else out.push({ ...action });
  }
  return out;
}

function encode(m: StoredMacro, p: DeviceProfile): number[] {
  const fmt: EventFormat = config(p).record;
  const list = events(m, p);
  return list.flatMap((a, i) => {
    const row = new Array<number>(fmt.size).fill(0);
    const delay = a.delayMs || fmt.zeroDelay || 0;
    if (![0, 1].includes(a.action) && !(a.action === -1 && !fmt.types))
      throw new Error("Unsupported macro action");
    const kind = fmt.types ? fmt.types[a.keyType] : a.keyType;
    let key = checked(a.key, 255);
    if (fmt.modifierMask && a.keyType === 1) key = 1 << checked(key - 224, 7);
    if (fmt.mouseCodes && a.keyType === 2) key = fmt.mouseCodes.indexOf(key);
    row[fmt.key] = checked(key, 255);
    put(row, fmt.state, a.action === 0 ? fmt.down : 1 - fmt.down);
    put(row, fmt.kind, kind);
    if (fmt.last) put(row, fmt.last, Number(i === list.length - 1));
    put16(row, fmt.delay[0], delay & 65535, fmt.delay[1] === "le");
    if (fmt.delayHigh) put(row, fmt.delayHigh, delay >>> 16);
    return row;
  });
}

function decode(bytes: number[], p: DeviceProfile): StoredMacroAction[] {
  const fmt: EventFormat = config(p).record;
  const actions: StoredMacroAction[] = [];
  for (let pos = 0; pos + fmt.size <= bytes.length; pos += fmt.size) {
    const row = bytes.slice(pos, pos + fmt.size);
    const kind = get(row, fmt.kind);
    let keyType = fmt.types ? fmt.types.indexOf(kind) : kind;
    if (keyType < 0) throw new Error("Unknown macro event");
    let key = row[fmt.key];
    if (fmt.modifierMask && keyType === 1) key = 224 + checked(Math.log2(key), 7);
    if (fmt.mouseCodes && keyType === 2) key = checked(fmt.mouseCodes[key], 255);
    if (keyType === 0 && isModifierKey(key)) keyType = 1;
    const delayMs =
      u16(row, fmt.delay[0], fmt.delay[1] === "le") + (fmt.delayHigh ? get(row, fmt.delayHigh) * 65536 : 0);
    actions.push({ key, keyType, action: get(row, fmt.state) === fmt.down ? 0 : 1, delayMs });
    if (fmt.last && get(row, fmt.last)) return actions;
  }
  if (fmt.last && bytes.length) throw new Error("Unterminated macro record");
  return actions;
}

export function serializeOne(m: StoredMacro, p: DeviceProfile): number[] {
  const name: number[] = [];
  if (config(p).encoding === "utf16le") {
    for (let i = 0; i < m.name.length; i++) name.push(m.name.charCodeAt(i) & 255, m.name.charCodeAt(i) >>> 8);
  } else name.push(...new TextEncoder().encode(m.name));
  return [checked(name.length, 255), ...name, ...encode(m, p)];
}
export function serializeMacroArea(list: StoredMacro[], p: DeviceProfile): number[] | null {
  const fmt = config(p);
  if (list.length > fmt.slots) return null;
  const buf = new Array<number>(fmt.blockBytes).fill(0);
  let off = list.length * fmt.directoryStride;
  for (let i = 0; i < list.length; i++) {
    const data = serializeOne(list[i], p);
    if (off + data.length > buf.length) return null;
    put16(buf, i * fmt.directoryStride, off);
    put16(buf, i * fmt.directoryStride + fmt.lengthOffset, data.length);
    buf.splice(off, data.length, ...data);
    off += data.length;
  }
  return buf;
}
export function deserializeMacroArea(
  area: number[],
  defaultName: (n: number) => string,
  p: DeviceProfile,
): StoredMacro[] {
  const f = config(p);
  if (area.length !== f.blockBytes) throw new Error("Incomplete macro bank");
  const count = checked(u16(area, 0) / f.directoryStride, f.slots);
  return Array.from({ length: count }, (_, i) => {
    const pos = i * f.directoryStride;
    const off = u16(area, pos);
    const len = u16(area, pos + f.lengthOffset);
    if (
      off < count * f.directoryStride ||
      off + len > area.length ||
      len < 1 ||
      area[off] >= len ||
      (len - area[off] - 1) % f.record.size
    )
      throw new Error("Invalid macro directory");
    const first = off + 1 + area[off];
    const name = new TextDecoder(f.encoding === "utf16le" ? "utf-16le" : "utf-8").decode(
      Uint8Array.from(area.slice(off + 1, first)),
    );
    const actions = decode(area.slice(first, off + len), p);
    return { name: name || (actions.length ? defaultName(i + 1) : ""), actions };
  });
}
export function validDirectoryDelays(list: StoredMacro[], p: DeviceProfile) {
  try {
    for (const macro of list) events(macro, p);
    return true;
  } catch {
    return false;
  }
}
export function serializeDirectory(list: StoredMacro[], p: DeviceProfile): number[] {
  const f = config(p);
  checked(list.length, f.slots);
  const area = new Array<number>(f.blockBytes).fill(0);
  let off = f.dataOffset;
  area.splice(off - f.marker.length, f.marker.length, ...f.marker);
  list.forEach((m, i) => {
    const encoded = encode(m, p);
    if (off + encoded.length > area.length) throw new Error("Macro bank is full");
    put16(area, i * f.directoryStride, encoded.length ? off : f.emptyOffset);
    area.splice(off, encoded.length, ...encoded);
    off += encoded.length;
  });
  return area;
}
export function deserializeDirectory(
  data: number[],
  name: (n: number) => string,
  p: DeviceProfile,
): StoredMacro[] {
  const f = config(p);
  if (data.length !== f.blockBytes) throw new Error("Incomplete macro bank");
  const offsets = Array.from({ length: f.slots }, (_, i) => u16(data, i * f.directoryStride));
  return offsets.map((off, i) => {
    if (!off || off === f.emptyOffset) return { name: name(i + 1), actions: [] };
    if (off < f.dataOffset || off >= data.length) throw new Error("Invalid macro offset");
    // A corrupt terminator in one event stream must never consume the next slot.
    const end = offsets.reduce((max, n) => (n > off && n < max ? n : max), data.length);
    return { name: name(i + 1), actions: decode(data.slice(off, end), p) };
  });
}

export function serializeSlot(m: StoredMacro, slot: number, p: DeviceProfile): number[] {
  const f = config(p);
  checked(slot, f.slots - 1);
  const block = new Array<number>(f.blockBytes).fill(0);
  if (!m.actions.length) return block;
  if (m.slotHeader) {
    if (m.slotHeader.length !== f.dataOffset) throw new Error("Invalid slot header");
    block.splice(0, f.dataOffset, ...m.slotHeader.map((v) => checked(v, 255)));
  }
  const data = encode(m, p);
  const repeat = checked(m.repeat ?? 1, 65535);
  if (!repeat) throw new Error("Invalid repeat count");
  const mode = checked(m.slotTriggerType ?? (repeat > 1 ? f.repeatMode : 0), f.maxTrigger);
  const previous = block[f.idOffset];
  const id = m.definitionId ?? (m.slotHeader ? previous & ~f.duplicateMask : slot);
  block[f.idOffset] = (previous & f.duplicateMask) | checked(id, f.definitions - 1);
  block[f.triggerOffset] = mode;
  block[f.lengthOffset] = checked(data.length, Math.min(255, block.length - f.dataOffset));
  put16(block, f.repeatOffset, mode === f.repeatMode ? repeat : 0, false);
  block.splice(f.dataOffset, data.length, ...data);
  return block;
}
export function deserializeSlot(
  block: number[],
  slot: number,
  name: (n: number) => string,
  p: DeviceProfile,
): StoredMacro | null {
  const f = config(p);
  const len = block[f.lengthOffset],
    mode = block[f.triggerOffset];
  if (
    !len ||
    block.length !== f.blockBytes ||
    mode > f.maxTrigger ||
    len % f.record.size ||
    len + f.dataOffset > block.length
  )
    return null;
  const repeat = mode === f.repeatMode ? u16(block, f.repeatOffset, false) : 1;
  if (!repeat) return null;
  return {
    name: name(slot + 1),
    actions: decode(block.slice(f.dataOffset, f.dataOffset + len), p),
    slot,
    repeat,
    slotTriggerType: mode,
    slotHeader: block.slice(0, f.dataOffset),
    definitionId: block[f.idOffset] & ~f.duplicateMask,
  };
}
