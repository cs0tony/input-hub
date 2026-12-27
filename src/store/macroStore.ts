import i18next from "i18next";
import * as io from "../api/device";
import type { ConnectResult as Session, DeviceProfile } from "../api/device";
import { macrosList, macrosSave, profileKey, type StoredKeyLayer, type StoredMacro } from "../api/profiles";
import { decodeAction, getCatalog } from "../keycatalog";
import { getLayout } from "../layouts";
import {
  deserializeDirectory, deserializeMacroArea, deserializeSlot,
  serializeDirectory, serializeMacroArea,
} from "../macroformat";

const readError = () => new Error(i18next.t("common.readFailed"));
const writeError = () => new Error(i18next.t("macro.writeFailed"));

export function sameActions(a?: StoredMacro, b?: StoredMacro) {
  return !!a && !!b && a.actions.length === b.actions.length && a.actions.every((act, index) => {
    const other = b.actions[index];
    return act.action === other.action && act.keyType === other.keyType &&
      act.key === other.key && act.delayMs === other.delayMs;
  });
}

// 只有目录式宏区跟随板载配置槽。全局宏及独立物理槽的本地定义由整个型号共享。
function bankIndex(p: DeviceProfile, slot: number) {
  return p.capabilities.macros?.storage === "directory" ? slot : 0;
}

async function checkSlot({ sessionId, profile }: Session, slot: number) {
  if (profile.slots > 1 && await io.readSlot(sessionId) !== slot) throw readError();
}

export async function readPhysicalSlots({ sessionId, profile }: Session) {
  const spec = profile.capabilities.macros!;
  const slots: StoredMacro[] = [];
  for (let i = 0; i < spec.slots; i++) {
    const bytes = await io.readMacroSlot(sessionId, i);
    if (bytes?.length !== spec.blockBytes) throw readError();
    const macro = deserializeSlot(bytes, i, n => `Macro${n}`, profile);
    if (macro) slots.push(macro);
    else if (bytes[spec.lengthOffset] !== 0) throw readError();
  }
  return slots;
}

// 校验绑定时只信任本次从设备读回的内容。
export async function readDeviceMacros(session: Session, slot: number) {
  const { profile: p, sessionId: id } = session;
  const spec = p.capabilities.macros!;
  if (spec.storage === "global") {
    const bytes = await io.readMacroBank(id);
    if (!bytes) throw readError();
    return deserializeMacroArea(bytes, n => `Macro ${n}`, p);
  }
  if (spec.storage === "directory") {
    await checkSlot(session, slot);
    const bytes = await io.readMacroSlot(id, slot);
    if (!bytes) throw readError();
    await checkSlot(session, slot);
    return deserializeDirectory(bytes, n => `M${n}`, p);
  }
  return readPhysicalSlots(session);
}

function definitions(slots: StoredMacro[]) {
  const recovered = new Map<number, StoredMacro>();
  let conflicts = 0;
  for (const m of slots) {
    const definitionId = m.definitionId!;
    const existing = recovered.get(definitionId);
    if (existing && !sameActions(existing, m)) conflicts++;
    if (!existing) recovered.set(definitionId, {
      definitionId, name: `Macro${definitionId + 1}`, actions: m.actions,
    });
  }
  if (conflicts) throw new Error(i18next.t("macro.deviceConflicts", { count: conflicts }));
  return [...recovered.values()].sort((a, b) => a.definitionId! - b.definitionId!);
}

export async function loadMacros(session: Session, slot: number, refresh = false) {
  const p = session.profile;
  const storage = p.capabilities.macros!.storage;
  const key = profileKey(p);
  const bank = bankIndex(p, slot);
  const cached = await macrosList(key, bank).catch(() => [] as StoredMacro[]);
  if (storage === "slots" && cached.length && !refresh) return { list: cached };
  let list: StoredMacro[];
  try {
    list = await readDeviceMacros(session, slot);
    if (storage === "slots") list = definitions(list);
  } catch (error) {
    return { list: cached, readError: String(error) };
  }
  if (storage === "directory") {
    // 设备不存宏名。只有动作一致时才复用本地名称。
    list.forEach((m, i) => {
      if (cached[i]?.name && sameActions(m, cached[i])) m.name = cached[i].name;
    });
  }
  if (storage !== "slots" || !refresh) {
    try {
      await macrosSave(key, bank, list);
    } catch (error) {
      // 本地存档不可写时，仍可查看本次从设备读取的宏。
      return { list, cacheError: String(error) };
    }
  }
  return { list };
}

// 仅供宏管理页面显式保存。独立物理槽由手动绑定操作写入。
export async function saveMacros(session: Session, slot: number, list: StoredMacro[]) {
  const { profile: p, sessionId: id } = session;
  const spec = p.capabilities.macros!;
  let cached = list;
  if (spec.storage === "global") {
    const bytes = serializeMacroArea(list, p);
    if (!bytes || !await io.writeMacroBank(id, bytes)) throw writeError();
  } else if (spec.storage === "directory") {
    if (list.length !== spec.slots) throw writeError();
    const bytes = serializeDirectory(list, p);
    cached = deserializeDirectory(bytes, n => list[n - 1].name, p);
    await checkSlot(session, slot);
    if (!await io.writeMacroSlot(id, slot, bytes)) throw writeError();
  }
  await macrosSave(profileKey(p), bankIndex(p, slot), cached);
}

// 整表按编号还原。单宏放入选中位置，保留其他定义。此操作只生成编辑草稿。
export function arrangeMacroImport(
  p: DeviceProfile, current: StoredMacro[], imported: StoredMacro[], selected: number, single: boolean,
) {
  const spec = p.capabilities.macros!;
  const invalid = () => new Error(i18next.t("keymap.macroIndexInvalid"));
  if (spec.storage === "directory" && !single && imported.length !== spec.slots)
    throw new Error(i18next.t("profile.incompleteMacroSlots"));
  const next = single ? [...current] : [];
  const used = new Set<number>();
  for (const [i, m] of imported.entries()) {
    const index = m.slot ?? (single ? selected : i);
    if (!Number.isInteger(index) || index < 0 || index >= spec.slots || used.has(index)) throw invalid();
    used.add(index);
    while (next.length < index) next.push({ name: "", actions: [] });
    next[index] = { ...m, slot: null };
  }
  return next;
}

export class MissingMacroBindings extends Error {
  constructor(public readonly bindings: string[]) {
    super(i18next.t("profile.missingMacros"));
  }
}

export function macroBindings(p: DeviceProfile, layers: StoredKeyLayer[]) {
  const refs = [];
  const { entrySize, entries } = p.capabilities.keymap;
  const catalog = getCatalog(p);
  if (!catalog.actions.macro) return [];
  for (const { os, layer, data, unverified } of layers) {
    if (unverified && p.capabilities.keymap.strategy === "wholeLayer") continue;
    const count = Math.min(entries ?? Infinity, Math.floor(data.length / entrySize));
    for (let index = 0; index < count; index++) {
      const entry = decodeAction(catalog, data, index * entrySize, entrySize);
      if (entry.kind === "macro") refs.push({ os, layer, index, entry });
    }
  }
  return refs;
}

export async function verifyMacroBindings(session: Session, layers: StoredKeyLayer[], slot: number) {
  const p = session.profile;
  const spec = p.capabilities.macros;
  if (!spec) return;
  const refs = macroBindings(p, layers);
  if (!refs.length) return;
  const list = await readDeviceMacros(session, slot);
  const missing: string[] = [];
  const k = p.capabilities.keymap;
  let layout: ReturnType<typeof getLayout> | undefined;
  for (const { os, layer, index, entry } of refs) {
    const n = entry.slot ?? entry.macroIndex;
    const macro = spec.storage === "slots"
      ? list.find(m => m.slot === n && (entry.macroIndex == null || entry.macroIndex === m.definitionId))
      : n == null ? undefined : list[n];
    if (macro?.actions.length) continue;
    layout ??= getLayout(p);
    const key = layout?.keys.find(key => key.index === index)?.name || `#${index + 1}`;
    missing.push(`${k.systems[os]} · ${k.layers[layer]} · ${key} → M${n == null ? "?" : n + 1}`);
  }
  if (missing.length) throw new MissingMacroBindings(missing);
}
