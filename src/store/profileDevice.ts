// Local state and live buffers are distinct. Opening a page may read status and seed
// missing sections. Only an explicit edit or preset selection calls write operations.
import i18next from "i18next";
import * as io from "../api/device";
import type { ConnectResult as Session, DeviceProfile } from "../api/device";
import { profilesNew, type StoredProfile } from "../api/profiles";
import { CURRENT_ID, equalBytes, OS_WIN } from "../profileApply";
import { verifyMacroBindings } from "./macroStore";
import { getLayout } from "../layouts";

const readError = () => new Error(i18next.t("common.readFailed"));
const writeError = () => new Error(i18next.t("common.writeFailed"));
const currentName = () => i18next.t("profile.currentName");
export function asCurrent(profile: StoredProfile): StoredProfile {
  return { ...structuredClone(profile), id: CURRENT_ID, name: currentName() };
}

export async function activeSlot(session: Session) {
  if (session.profile.slots <= 1) return 0;
  const slot = await io.readSlot(session.sessionId);
  if (slot == null || !Number.isInteger(slot) || slot < 0 || slot >= session.profile.slots) throw readError();
  return slot;
}

export async function readPositionLayer(session: Session, layer: number): Promise<number[] | null> {
  const { entrySize, layerBytes } = session.profile.capabilities.keymap;
  const positions = getLayout(session.profile)?.keys.map((k) => k.index) ?? [];
  if (!positions.length) return null;
  const entries = await io.readPositions(session.sessionId, layer, positions).catch(() => null);
  if (!entries || entries.length !== positions.length) return null;
  const byPos = new Map(entries.map((e) => [e.pos, e.value]));
  const bytes = Array<number>(layerBytes).fill(0);
  for (const pos of positions) {
    const value = byPos.get(pos);
    if (!value || value.length !== entrySize || pos < 0 || (pos + 1) * entrySize > layerBytes) return null;
    bytes.splice(pos * entrySize, entrySize, ...value);
  }
  return bytes;
}

function rgb(n: number): [number, number, number] {
  return [(n >>> 16) & 255, (n >>> 8) & 255, n & 255];
}
function packed(b: number[], i: number) {
  return (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
}

export function decodeLight(p: DeviceProfile, bytes: number[]): StoredProfile["light"] {
  const { lighting: l, fields } = p.capabilities;
  if (!l) return null;
  const f = l.fields;
  const mode = bytes[f.mode];
  if (mode == null) return null;
  if (l.storage === "profile") {
    const offset = l.paramsOffset + mode * l.paramsStride;
    if (offset + 1 >= bytes.length) return null;
    return {
      mode,
      brightness: bytes[offset],
      speed: bytes[offset + 1] >> l.speedShift,
      color: bytes[offset + 1] & l.colorMask,
      debounce: bytes[fields?.debounce] ?? 0,
    };
  }
  if (Object.values<number>(f).some((i) => i >= bytes.length)) return null;
  const speed = l.speed.invert ? (l.speed.min ?? 0) + l.speed.max - bytes[f.speed] : bytes[f.speed];
  const common = {
    mode,
    brightness: bytes[f.brightness],
    speed,
    direction: bytes[f.direction],
    color: packed(bytes, f.rgb),
  };
  return l.storage === "page"
    ? { ...common, singleColor: Number(!bytes[f.colorMode]) }
    : {
        ...common,
        singleColor: bytes[f.colorMode],
        bgR: bytes[f.bg],
        bgG: bytes[f.bg + 1],
        bgB: bytes[f.bg + 2],
        power: bytes[f.power],
      };
}

export function mergeLight(
  profile: StoredProfile,
  device: DeviceProfile,
  change: Record<string, number>,
  table?: number[],
): StoredProfile {
  const { lighting: l } = device.capabilities;
  if (!l) throw writeError();
  const light = { ...profile.light, ...change };
  const b = [...profile.profileBytes];
  let ledEffect = table ?? profile.ledEffect;
  const f = l.fields;
  const mode = light.mode ?? b[f.mode];
  if (l.storage === "profile" && b.length === device.capabilities.profileBytes) {
    b[f.mode] = mode;
    b[f.selection] = mode === l.customMode ? l.customSelection : 0;
    const off = l.paramsOffset + mode * l.paramsStride;
    if (mode !== l.offMode && off + 1 < b.length) {
      b[off] = light.brightness ?? b[off];
      b[off + 1] =
        ((light.speed ?? b[off + 1] >> l.speedShift) << l.speedShift) |
        ((light.color ?? b[off + 1]) & l.colorMask);
    }
    if (
      ledEffect &&
      ledEffect.length === l.effectBytes &&
      change.rgb !== undefined &&
      !l.skipColorTable?.includes(mode)
    ) {
      const start = mode * l.effectStride;
      if (start + 3 <= ledEffect.length) {
        ledEffect = [...ledEffect];
        ledEffect.splice(start, 3, ...rgb(change.rgb));
      }
    }
  } else if (l.storage === "page" && b.length === device.capabilities.profileBytes) {
    b[f.mode] = mode;
    b[f.brightness] = light.brightness ?? b[f.brightness];
    if (light.speed !== undefined)
      b[f.speed] = l.speed.invert ? (l.speed.min ?? 0) + l.speed.max - light.speed : light.speed;
    b[f.direction] = light.direction ?? b[f.direction];
    if (light.singleColor !== undefined) b[f.colorMode] = Number(!light.singleColor);
    if (light.singleColor && light.color !== undefined) b.splice(f.rgb, 3, ...rgb(light.color));
  }
  return { ...profile, profileBytes: b, light, ledEffect };
}

export function patchOsByte(bytes: number[], os: number, p: DeviceProfile) {
  const off = p.capabilities.fields?.osMode;
  if (off == null || bytes.length <= off) return bytes;
  const next = [...bytes];
  next[off] = os;
  return next;
}

export async function restoreCurrent(session: Session, slot: number, cached: StoredProfile | null) {
  const { sessionId: id, profile: p } = session;
  const c = p.capabilities;
  const { keymap: k, lighting: l } = c;
  const current = cached ? asCurrent(cached) : asCurrent(await profilesNew(currentName(), OS_WIN));
  const seeded = c.profile.initialKeymap === "defaults";
  let live: number[] | null = null;
  if (seeded && c.profileBytes) {
    live = await io.readProfile(id).catch(() => null);
    if (live?.length !== c.profileBytes) live = null;
    if (!live && !cached) throw readError();
    if (live) {
      const mode = live[c.fields?.osMode];
      if (mode != null) {
        const os = mode & (c.profile.osMask ?? 255);
        if (!k.systems[os]) throw readError();
        current.osMode = os;
      }
      if (current.profileBytes.length !== c.profileBytes) current.profileBytes = [...live];
      current.profileBytes = patchOsByte(current.profileBytes, current.osMode, p);
    }
  }
  if (!cached && c.profile.initialPage) {
    const bytes = await io.readPage(id, slot);
    if (!bytes || bytes.length !== c.profileBytes) throw readError();
    current.profileBytes = bytes;
  }
  if (!seeded && cached) return { current, shadow: null };
  for (let os = 0; os < k.systems.length; os++) {
    for (const [layer, label] of k.layers.entries()) {
      if (current.layers.some((a) => a.os === os && a.layer === layer && a.data.length === k.layerBytes)) continue;
      let data: number[] | null;
      if (seeded) data = await io.defaultKeyTable(p.id, os, layer);
      else if (k.strategy === "positions") data = await readPositionLayer(session, layer);
      else if (k.strategy === "singleEntry") data = await io.readLayerPage(id, slot * k.slotStride + layer, true);
      else data = await io.readKeymap(id, label, os);
      if (!data || data.length !== k.layerBytes) {
        if (k.strategy === "positions") continue;
        throw readError();
      }
      current.layers = current.layers.filter((a) => a.os !== os || a.layer !== layer);
      current.layers.push({ os, layer, data, ...(seeded ? { unverified: true } : {}) });
    }
  }
  let effects: number[] | null = null;
  if (l) {
    const bytes = l.storage === "zone" ? await io.readLight(id, l.side ?? false) : current.profileBytes;
    if (!bytes) throw readError();
    for (const [offset, value] of Object.entries(l.responseFields ?? {}))
      if (bytes[+offset] !== value) throw readError();
    current.light ??= decodeLight(p, bytes);
    if (l.effectBytes) {
      effects = await io.readEffectColors(id).catch(() => null);
      if (current.ledEffect?.length !== l.effectBytes && effects?.length === l.effectBytes)
        current.ledEffect = effects;
    }
    if (l.count && current.ledColors?.length !== l.count * 3) {
      const colors = await (
        l.storage === "profile"
          ? io.readKeyColors(id)
          : l.storage === "page"
            ? io.readColorPage(id, slot)
            : io.readColorArea(id, l.area ?? 0)
      ).catch(() => null);
      if (colors?.length === l.count * 3) current.ledColors = colors;
    }
  }
  if (!cached) {
    if (c.trigger?.pollRates) current.pollRateHz = await io.readPollRate(id).catch(() => null);
    if (p.magnetic && c.trigger?.strategy === "records")
      current.triggerBytes = await io.readTriggerPage(id, slot).catch(() => null);
  }
  if (p.slots > 1 && (await activeSlot(session)) !== slot) throw readError();
  // Never infer which layers are already on the device from disk or default data.
  const shadow = seeded
    ? live
      ? {
          ...current,
          profileBytes: live,
          light: decodeLight(p, live),
          layers: [],
          ledEffect: effects,
        }
      : null
    : structuredClone(current);
  return { current, shadow };
}

export function mergeAppliedShadow(shadow: StoredProfile | null, applied: StoredProfile): StoredProfile {
  const layers = shadow?.layers.filter((l) => l.os !== applied.osMode) ?? [];
  return structuredClone({
    ...applied,
    layers: [...layers, ...applied.layers.filter((l) => l.os === applied.osMode && !l.unverified)],
  });
}

export function validateProfile(p: DeviceProfile, profile: StoredProfile) {
  const { keymap: k, lighting: l, trigger, profileBytes } = p.capabilities;
  const bytes = (v: number[], size: number) =>
    Array.isArray(v) && v.length === size && v.every((b) => Number.isInteger(b) && b >= 0 && b <= 255);
  if (
    !Number.isInteger(profile.osMode) ||
    !k.systems[profile.osMode] ||
    !profile.layers.length ||
    !bytes(profile.profileBytes, profileBytes ?? 0) ||
    (profile.ledEffect && (!l?.effectBytes || !bytes(profile.ledEffect, l.effectBytes))) ||
    (profile.ledColors && (!l || !bytes(profile.ledColors, 3 * l.count))) ||
    (profile.triggerBytes &&
      (!p.magnetic ||
        !trigger ||
        (profile.triggerBytes.length === 0
          ? trigger.strategy !== "bitmap"
          : !bytes(profile.triggerBytes, trigger.size)))) ||
    (profile.pollRateHz != null && !Object.values(trigger?.pollRates ?? {}).includes(profile.pollRateHz))
  )
    throw writeError();
  const seen = new Set<string>();
  for (const layer of profile.layers) {
    const key = layer.os + ":" + layer.layer;
    if (
      !Number.isInteger(layer.os) ||
      !Number.isInteger(layer.layer) ||
      !k.systems[layer.os] ||
      !k.layers[layer.layer] ||
      seen.has(key) ||
      !bytes(layer.data, k.layerBytes)
    )
      throw writeError();
    seen.add(key);
  }
  if (p.capabilities.profile.initialKeymap !== "defaults" && seen.size !== k.layers.length * k.systems.length)
    throw writeError();
}

export async function applyToDevice(
  session: Session,
  desired: StoredProfile,
  shadow: StoredProfile | null,
  slotIndex: number | null,
) {
  const { sessionId: id, profile: p } = session;
  const { keymap: k, lighting: l, trigger } = p.capabilities;
  if (!p.capabilities.profile.apply) throw writeError();
  validateProfile(p, desired);
  const slot = await activeSlot(session);
  if (slotIndex !== null && slot !== slotIndex) throw readError();
  await verifyMacroBindings(session, desired.layers, slot);
  const changes: Array<{ layer: number; index: number; data: number[] }> = [];
  if (k.strategy === "singleEntry") {
    for (const target of desired.layers) {
      const layer = slot * k.slotStride + target.layer;
      const current = await io.readLayerPage(id, layer, true);
      if (current?.length !== k.layerBytes) throw readError();
      for (let index = 0; index < k.entries; index++) {
        const start = k.entrySize * index;
        const data = target.data.slice(start, start + k.entrySize);
        if (!equalBytes(data, current.slice(start, start + k.entrySize))) changes.push({ layer, index, data });
      }
    }
    if ((await activeSlot(session)) !== slot) throw readError();
  }
  if (k.strategy === "wholeLayer") {
    if (desired.profileBytes.length) {
      desired.profileBytes = patchOsByte(desired.profileBytes, desired.osMode, p);
      await io.writeProfile(id, desired.profileBytes);
    }
    if (k.systems.length > 1) await io.setOsMode(id, desired.osMode);
    for (const target of desired.layers) {
      if (target.os !== desired.osMode || target.unverified) continue;
      const prev = shadow?.layers.find((e) => e.os === target.os && e.layer === target.layer);
      if (!equalBytes(prev?.data, target.data)) await io.writeLayer(id, target.os, target.layer, target.data);
    }
  } else if (k.strategy === "singleEntry") {
    if (desired.profileBytes.length) await io.writePage(id, slot, desired.profileBytes);
    for (const e of changes) await io.writeEntry(id, e.data, e.layer, e.index);
  } else if (k.strategy === "pagedLayer") {
    for (const layer of desired.layers) await io.writeKeymap(id, k.layers[layer.layer], layer.data);
  }
  if (desired.triggerBytes && trigger) {
    if (trigger.strategy === "records") await io.writeTriggerPage(id, desired.triggerBytes, slot);
    else if (desired.triggerBytes.length) await io.writeTrigger(id, desired.triggerBytes);
    else await io.resetTrigger(id);
  }
  if (l) {
    if (desired.ledEffect) await io.writeEffectColors(id, desired.ledEffect);
    if (desired.ledColors) {
      if (l.storage === "profile") await io.writeKeyColors(id, desired.ledColors, undefined, false);
      else if (l.storage === "page") await io.writeColorPage(id, desired.ledColors, slot);
      else {
        await io.initColors(id, l.count);
        await io.writeColorArea(id, l.area ?? 0, desired.ledColors);
      }
    }
    const fields = desired.light;
    if (l.storage === "zone" && fields) {
      await io.writeLight(
        id,
        {
          mode: fields.mode,
          brightness: fields.brightness,
          speed: fields.speed,
          fg: rgb(fields.color),
          bg: [fields.bgR, fields.bgG, fields.bgB],
          direction: fields.direction,
          fullColor: fields.singleColor,
          power: fields.power,
        },
        l.side ?? false,
      );
    }
  }
  if (desired.pollRateHz && trigger?.pollRates) {
    const rate = Object.keys(trigger.pollRates).find((r) => trigger.pollRates[r] === desired.pollRateHz);
    if (rate) await io.writePollRate(id, +rate);
  }
  return desired;
}
