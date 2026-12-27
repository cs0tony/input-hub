import { useProfileBusy } from "./useProfileBusy";
import * as stylex from "@stylexjs/stylex";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  readLayerPage, readMacroSlot, writeEntry, readKeymap, writeKeymap, writeMacroSlot,
} from "../../api/device";
import { decodeAction, encodeAction, getCatalog, type KeyEntry } from "../../keycatalog";
import type { ConnectResult } from "../../api/device";
import type { StoredMacro } from "../../api/profiles";
import { loadMacros, readDeviceMacros, readPhysicalSlots, sameActions } from "../../store/macroStore";
import { deserializeSlot, serializeSlot } from "../../macroformat";
import { getLayout, type NormalizedKey } from "../../layouts";
import { BASIC_KEYCODES, usageLabel } from "../../keycodes";
import { OS_WIN } from "../../profileApply";
import KeyboardView from "../KeyboardView";
import Button from "../ui/Button";
import ScrollArea from "../ui/ScrollArea";
import SelectBox from "../ui/Select";
import Switch from "../ui/Switch";
import { Busy, Hint, panelStyles } from "../ui/bits";
import { activeSlot, useProfileStore } from "../../store/profileStore";
import { vars } from "../../theme/tokens.stylex";

const styles = stylex.create({
  field: {
    minWidth: 130,
    maxWidth: "100%",
    padding: "7px 10px",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
    borderRadius: 8,
    backgroundColor: vars.colorBgRaised,
    color: vars.colorFg,
    fontSize: 13,
  },
  count: { width: 100, minWidth: 0 },
});

export default function BindingEditor({ session }: { session: ConnectResult }) {
  const { t } = useTranslation();
  const { sessionId: id, profile } = session;
  const { keymap, macros: storage } = profile.capabilities;
  const { layers, entrySize, layerBytes, slotStride } = keymap;
  const single = keymap.strategy === "singleEntry";
  const layout = getLayout(profile);
  const catalog = getCatalog(profile);
  const { modes = [], countMode = 1, maxRepeat = 1 } = catalog;
  const canBind = !!storage && !!catalog.actions.macro && !!modes.length;
  const [layer, setLayer] = useState(0);
  const [entries, setEntries] = useState<Map<number, KeyEntry>>(new Map());
  const [selected, setSelected] = useState<NormalizedKey | null>(null);
  const [busy, setBusy] = useState("");
  useProfileBusy(!!busy);
  const [localMsg, setLocalMsg] = useState("");
  const bank = useProfileStore(s => s.deviceSlotIndex) ?? 0;
  const [macros, setMacros] = useState<StoredMacro[]>([]);
  const [macroChoice, setMacroChoice] = useState(0);
  const [bindMode, setBindMode] = useState(modes[0]?.value ?? 0);
  const [bindCount, setBindCount] = useState(1);
  const readSeq = useRef(0);
  const layerData = useRef<number[] | null>(null);

  async function selectedSlot() {
    const slot = await activeSlot(session);
    const current = useProfileStore.getState().deviceSlotIndex;
    if (current !== null && current !== slot) throw new Error(t("common.readFailed"));
    return slot;
  }

  async function readBlocks() {
    if (!storage || storage.storage !== "slots") throw new Error(t("keymap.notSupported"));
    const blocks: number[][] = [];
    for (let i = 0; i < storage.slots; i++) {
      const block = await readMacroSlot(id, i);
      if (block?.length !== storage.blockBytes) throw new Error(t("common.readFailed"));
      blocks.push(block);
    }
    return blocks;
  }

  function decodeSlots(blocks: number[][]): StoredMacro[] {
    const slots: StoredMacro[] = [];
    blocks.forEach((block, slot) => {
      const macro = deserializeSlot(block, slot, (n) => `Macro ${n}`, profile);
      if (macro) slots.push(macro);
      else if (block[storage?.lengthOffset ?? 0] !== 0) throw new Error(t("common.readFailed"));
    });
    return slots;
  }

  function choice(entry?: KeyEntry) {
    if (entry?.kind !== "macro") return macros.findIndex((m) => m.actions.length > 0);
    if (entry.macroIndex === undefined) return -1;
    return storage?.storage === "slots"
      ? macros.findIndex((macro, index) => (macro.definitionId ?? index) === entry.macroIndex)
      : entry.macroIndex < macros.length ? entry.macroIndex : -1;
  }

  useEffect(() => {
    if (!canBind || !storage) return;
    let cancelled = false;
    void loadMacros(session, bank).then(({ list, readError }) => {
      if (cancelled) return;
      setMacros(list);
      if (readError) setLocalMsg(`${t("macro.autoReadFailed")}: ${readError}`);
    }).catch(e => { if (!cancelled) setLocalMsg(String(e)); });
    return () => { cancelled = true; };
  }, [id, profile.id, canBind, bank]);

  function entryAt(data: number[], index: number) {
    return decodeAction(catalog, data, entrySize * index, entrySize);
  }

  function showLayer(bytes: number[], slots?: StoredMacro[] | null) {
    const map = new Map<number, KeyEntry>();
    for (const key of layout?.keys ?? []) {
      const entry = entryAt(bytes, key.index);
      if (entry.kind === "macro" && entry.slot !== undefined) {
        const bound = slots?.find(m => m.slot === entry.slot);
        if (bound) {
          entry.macroIndex = bound.definitionId ?? entry.slot;
          entry.mode = bound.slotTriggerType ?? modes[0]?.value;
          entry.count = bound.repeat ?? 1;
        }
      }
      map.set(key.index, entry);
    }
    layerData.current = bytes;
    setEntries(map);
  }

  async function readCompleteLayer(name: string) {
    const bytes = await readKeymap(id, name);
    if (bytes?.length !== layerBytes) throw new Error(t("common.readFailed"));
    return bytes;
  }

  async function refresh() {
    const seq = ++readSeq.current;
    if (!layout) return;
    setBusy(t("keymap.read"));
    try {
      const data = single
        ? await readLayerPage(id, (await selectedSlot()) * slotStride + layer, true)
        : await readCompleteLayer(layers[layer]);
      if (data?.length !== layerBytes) throw new Error(t("common.readFailed"));
      if (seq !== readSeq.current) return;
      const slots = storage?.storage === "slots" ? decodeSlots(await readBlocks()) : undefined;
      if (seq !== readSeq.current) return;
      showLayer(data, slots);
      setLocalMsg(t("keymap.readDone", { count: layout.keys.length }));
    } catch (e) {
      if (seq === readSeq.current) setLocalMsg(`${t("common.readFailed")}: ${e}`);
    } finally {
      if (seq === readSeq.current) setBusy("");
    }
  }

  useEffect(() => {
    setSelected(null);
    setLocalMsg("");
    const current = useProfileStore.getState().currentProfile;
    const data = current?.layers.find(l => l.os === OS_WIN && l.layer === layer)?.data;
    if (data && (single ? layout?.keys.every(k => data.length >= (k.index + 1) * entrySize)
      : data.length === layerBytes)) {
      showLayer(data);
      if (storage?.storage === "slots") {
        const seq = ++readSeq.current;
        setBusy(t("macro.reading"));
        void readPhysicalSlots(session).then(slots => {
          if (seq === readSeq.current) showLayer(data, slots);
        }).catch(e => {
          if (seq === readSeq.current) setLocalMsg(String(e));
        }).finally(() => { if (seq === readSeq.current) setBusy(""); });
      }
    } else {
      layerData.current = null;
      setEntries(new Map());
      void refresh();
    }
    return () => { readSeq.current++; };
  }, [id, profile.id, layer]);

  function chooseKey(key: NormalizedKey) {
    if (busy || !layerData.current) return;
    const entry = entries.get(key.index);
    setMacroChoice(choice(entry));
    setBindMode(entry?.mode ?? modes[0]?.value ?? 0);
    setBindCount(entry?.count ?? 1);
    setSelected(key);
  }

  // Count references across every layer before reusing or freeing a physical macro slot.
  async function references(current: number[]) {
    const counts = new Map<number, number>();
    for (let i = 0; i < layers.length; i++) {
      const bytes = i === layer ? current : await readCompleteLayer(layers[i]);
      for (let index = 0; index < Math.floor(bytes.length / entrySize); index++) {
        const entry = entryAt(bytes, index);
        if (entry.kind !== "macro" || entry.slot == null) continue;
        if (!storage || entry.slot >= storage.slots) throw new Error(t("keymap.invalidDeviceSlot"));
        counts.set(entry.slot, (counts.get(entry.slot) ?? 0) + 1);
      }
    }
    return counts;
  }

  function patch(data: number[], key: NormalizedKey, entry: KeyEntry) {
    const start = key.index * entrySize;
    if (start < 0 || start + entrySize > data.length) throw new Error(t("kb.layerMissing"));
    const bytes = encodeAction(catalog, entrySize, entry);
    const next = [...data];
    next.splice(start, bytes.length, ...bytes);
    return { next, bytes };
  }

  async function applyEntry(key: NormalizedKey, usage: number, macro?: StoredMacro) {
    if (busy || !layerData.current) return;
    setBusy(t(macro ? "keymap.writeMacro" : "keymap.write"));
    let sent = false;
    let orphanedSlot = false;
    try {
      let entry: KeyEntry = { kind: "normal", usage, modifiers: 0 };
      if (macro) {
        if (!storage || !macro.actions.length) throw new Error(t("keymap.macroEmpty"));
        if (!modes.some(m => m.value === bindMode) || (bindMode === countMode &&
          (!Number.isInteger(bindCount) || bindCount < 1 || bindCount > maxRepeat))) {
          throw new Error(t("keymap.modeInvalid"));
        }
        entry = { kind: "macro", usage: 0, macroIndex: macroChoice, mode: bindMode, count: bindCount };
      }
      let updated: number[];
      if (single) {
        const slot = await selectedSlot();
        if (macro && storage) {
          if (macroChoice >= storage.slots) throw new Error(t("keymap.macroIndexInvalid"));
          const actual = await readDeviceMacros(session, slot);
          if (!sameActions(macro, actual[macroChoice])) {
            throw new Error(t("keymap.macroNotOnDevice"));
          }
        }
        const { next, bytes } = patch(layerData.current, key, entry);
        await writeEntry(id, bytes, slot * slotStride + layer, key.index);
        updated = next;
      } else {
        const current = await readCompleteLayer(layers[layer]);
        const oldSlot = entryAt(current, key.index).slot;
        if (macro && storage) {
          const definitionId = macro.definitionId ?? macroChoice;
          const counts = await references(current);
          const blocks = await readBlocks();
          const occupied = decodeSlots(blocks);
          const slot = oldSlot !== undefined && counts.get(oldSlot) === 1 ? oldSlot
            : occupied.find(m => m.definitionId === definitionId && !counts.has(m.slot!))?.slot
              ?? blocks.findIndex((_, i) => !counts.has(i) && !occupied.some(m => m.slot === i));
          if (slot < 0) throw new Error(t("keymap.macroSlotsFull"));
          const desired = serializeSlot({
            ...macro, definitionId, repeat: bindMode === countMode ? bindCount : 1,
            slotTriggerType: bindMode, slotHeader: null,
          }, slot, profile);
          const duplicate = occupied.some(m => m.slot !== slot && m.definitionId === definitionId && counts.has(m.slot!));
          if (duplicate && storage.duplicateMask) desired[storage.idOffset ?? 0] |= storage.duplicateMask;
          entry = { ...entry, physicalUsage: key.hidCode, slot, macroIndex: definitionId };
          const { next } = patch(current, key, entry);
          const previous = blocks[slot];
          blocks[slot] = desired;
          decodeSlots(blocks);
          if (!await writeMacroSlot(id, slot, desired)) throw new Error(t("common.writeFailed"));
          try {
            await writeKeymap(id, layers[layer], next);
          } catch (error) {
            // A partial page write may have taken effect. Restore both original resources.
            try {
              await writeKeymap(id, layers[layer], current);
              if (!await writeMacroSlot(id, slot, previous)) throw new Error(t("common.writeFailed"));
            } catch (rollback) {
              throw new Error(`${error} · ${t("keymap.rollbackFailed")}: ${rollback}`);
            }
            throw error;
          }
          updated = next;
        } else {
          const { next } = patch(current, key, entry);
          const clear = oldSlot !== undefined && (await references(current)).get(oldSlot) === 1;
          if (clear) decodeSlots(await readBlocks());
          await writeKeymap(id, layers[layer], next);
          updated = next;
          if (clear && storage) {
            try {
              if (!await writeMacroSlot(id, oldSlot, new Array(storage.blockBytes).fill(0))) {
                throw new Error(t("common.writeFailed"));
              }
            } catch {
              orphanedSlot = true;
            }
          }
        }
      }
      sent = true;
      layerData.current = updated;
      setEntries(prev => new Map(prev).set(key.index, entry));
      await useProfileStore.getState().recordKeyLayerChange(session, layer, updated);
      setLocalMsg(macro ? t("keymap.macroBound", { key: key.name, macro: macro.name })
        : t(orphanedSlot ? "keymap.writtenOrphan" : "keymap.written", { key: key.name, value: usageLabel(usage) }));
    } catch (error) {
      setLocalMsg(`${t(sent ? "profile.localSaveFailed" : "common.writeFailed")}: ${error}`);
    } finally {
      setBusy("");
    }
  }

  function writeMacroBinding() {
    if (!selected || !macros[macroChoice]) return;
    return applyEntry(selected, 0, macros[macroChoice]);
  }

  function writeKey(key: NormalizedKey, usage: number) {
    return applyEntry(key, usage);
  }

  function keyLabel(key: NormalizedKey): string | undefined {
    const entry = entries.get(key.index);
    if (!entry || entry.kind === "none") return undefined;
    if (entry.kind === "fn") return "Fn";
    if (entry.kind === "macro") {
      const index = choice(entry);
      return index >= 0 ? `M:${macros[index].name}` : t("keymap.macro");
    }
    if (entry.kind === "combo") return t("keymap.combo");
    return usageLabel(entry.usage);
  }

  return (
    <ScrollArea>
      <div {...stylex.props(panelStyles.page)}>
        <div {...stylex.props(panelStyles.card)}>
          <div {...stylex.props(panelStyles.row)}>
            {layers.length === 2 && <label {...stylex.props(panelStyles.row)}>
              <Switch
                checked={layer === 1}
                disabled={!!busy}
                onCheckedChange={(v) => {
                  setLayer(Number(v));
                  setEntries(new Map());
                  setSelected(null);
                }}
              />
              <span {...stylex.props(panelStyles.label)}>{t("keymap.fnLayer")}</span>
            </label>}
            {layers.length > 2 && layers.map((name, index) => (
              <Button key={name} size="sm" disabled={!!busy}
                variant={index === layer ? "primary" : "secondary"}
                onClick={() => { setLayer(index); setSelected(null); }}>
                {name}
              </Button>
            ))}
            <Button onClick={() => void refresh()} disabled={!!busy}>
              {t("keymap.readKeymap")}
            </Button>
            {selected && (
              <Hint>
                {`${t("keymap.selected", { name: selected.name, index: selected.index })} → ${keyLabel(selected) ?? t("kb.noMapping")}`}
              </Hint>
            )}
          </div>

          {selected && (
            <>
              <div {...stylex.props(panelStyles.row)}>
                {BASIC_KEYCODES.map((kc) => (
                  <Button
                    key={kc.usage}
                    size="sm"
                    onClick={() => void writeKey(selected, kc.usage)}
                    disabled={!!busy}
                  >
                    {kc.usage === 0 ? t("keymap.disabledKey") : kc.label}
                  </Button>
                ))}
              </div>
              {canBind && <>
              <hr {...stylex.props(panelStyles.divider)} />
              <div {...stylex.props(panelStyles.row)}>
                <span {...stylex.props(panelStyles.label)}>{t("keymap.bindMacro")}</span>
                {macros.some((m) => m.actions.length > 0) ? (
                  <>
                    <SelectBox
                      value={macroChoice < 0 ? "" : String(macroChoice)}
                      options={macros.map((m, i) => ({ value: String(i), label: m.name, disabled: !m.actions.length }))}
                      onChange={(v) => setMacroChoice(Number(v))}
                      disabled={!!busy}
                      placeholder={t("keymap.chooseMacro")}
                      ariaLabel={t("keymap.chooseMacro")}
                    />
                    <SelectBox
                      value={String(bindMode)}
                      options={modes.map(m => ({value:String(m.value), label:t(m.label)}))}
                      onChange={(v) => setBindMode(Number(v))}
                      disabled={!!busy}
                      ariaLabel={t("keymap.triggerMode")}
                    />
                    {bindMode === countMode && (
                      <label {...stylex.props(panelStyles.row)}>
                        <span {...stylex.props(panelStyles.label)}>{t("macro.repeatLabel")}</span>
                        <input
                          {...stylex.props(styles.field, styles.count)}
                          type="number"
                          min={1}
                          max={maxRepeat}
                          value={bindCount}
                          onChange={(e) => setBindCount(Number(e.target.value))}
                          disabled={!!busy}
                        />
                      </label>
                    )}
                    <Button variant="primary" onClick={() => void writeMacroBinding()} disabled={!!busy || !macros[macroChoice]?.actions.length}>
                      {t("keymap.applyMacro")}
                    </Button>
                  </>
                ) : (
                  <Hint>{t("kb.noMacros")}</Hint>
                )}
              </div>
              </>}
            </>
          )}

          <div {...stylex.props(panelStyles.row)}>
            {busy && <Busy>{busy}</Busy>}
            {localMsg && <Hint>{localMsg}</Hint>}
          </div>
        </div>

        <KeyboardView
          layout={layout}
          profileId={session.profile.id}
          keyLabel={keyLabel}
          selectedKey={selected?.index ?? null}
          onKeyClick={chooseKey}
        />
      </div>
    </ScrollArea>
  );
}
