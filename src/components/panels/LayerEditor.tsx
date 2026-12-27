import * as stylex from "@stylexjs/stylex";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  defaultKeyTable, writeLayer, setOsMode, writeField,
} from "../../api/device";
import type { ConnectResult } from "../../api/device";
import type { StoredKeyLayer, StoredMacro, StoredProfile } from "../../api/profiles";
import {
  OS_WIN, equalBytes,
} from "../../profileApply";
import { getLayout, type NormalizedKey } from "../../layouts";
import { actionNumber, actionBytes, encodeAction, decodeAction, getCatalog, type CatalogKey } from "../../keycatalog";
import { MAC_ICON_COMPONENTS, macKeycapSpec } from "../../macKeys";
import { BASIC_KEYCODES, USAGE_MODIFIER_LABELS, eventCodeToUsage, usageLabel } from "../../keycodes";
import { useProfileStore } from "../../store/profileStore";
import { loadMacros, readDeviceMacros, sameActions } from "../../store/macroStore";
import KeyboardView from "../KeyboardView";
import Button from "../ui/Button";
import ConfirmDialog, { Dialog, dialogStyles } from "../ui/Dialog";
import ScrollArea from "../ui/ScrollArea";
import SelectBox from "../ui/Select";
import Slider from "../ui/Slider";
import Switch from "../ui/Switch";
import { Busy, Hint, panelStyles } from "../ui/bits";
import { vars } from "../../theme/tokens.stylex";
import type { ReactNode } from "react";

const PURE_MODIFIER_CODES = new Set([
  "ControlLeft",
  "ControlRight",
  "ShiftLeft",
  "ShiftRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
]);

const styles = stylex.create({

  root: { display: "flex", flexDirection: "row", gap: 16, padding: 16 },
  sidebar: { width: 230, flexShrink: 0, display: "flex", flexDirection: "column", gap: 10 },
  osRow: { display: "flex", gap: 6, alignItems: "center" },

  osSeg: {
    display: "flex",
    alignItems: "center",
    borderRadius: vars.radiusPill,
    backgroundColor: vars.colorBgRaised,
    padding: "2px",
    width: "100%",
  },
  osSegItem: (active: boolean) => ({
    appearance: "none",
    border: "none",
    backgroundColor: "transparent",
    borderRadius: vars.radiusPill,
    flex: 1,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    padding: "7px 0",
    fontSize: 12,
    fontWeight: 600,
    cursor: "pointer",
    color: active ? vars.colorAccent : vars.colorFgDim,
    outline: "none",
    ":active": { boxShadow: vars.pressRing },
  }),
  item: (active: boolean) => ({
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "8px 10px",
    borderRadius: vars.radiusSm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: active ? vars.colorAccent : vars.colorBorder,
    backgroundColor: active ? vars.colorBgHover : vars.colorBgPanel,
    cursor: "pointer",
  }),
  itemName: { flexGrow: 1, fontSize: 13, color: vars.colorFg, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  macroCleanup: { display: "flex", flexDirection: "column", gap: 8, margin: "4px 0 8px" },
  macroRemoveList: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    maxHeight: 220,
    overflowY: "auto",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
    borderRadius: vars.radiusSm,
    padding: 8,
  },
  macroRemoveRow: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    fontSize: 13,
    color: vars.colorFg,
    cursor: "pointer",
  },
  macroRemoveName: { flexGrow: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  dots: { position: "relative", flexShrink: 0 },
  dotsBtn: {
    display: "inline-flex",
    padding: 4,
    borderRadius: vars.radiusSm,
    color: vars.colorFgDim,
    backgroundColor: "transparent",
    borderWidth: 0,
    cursor: "pointer",
    ":hover": { backgroundColor: vars.colorBgHover, color: vars.colorFg },
  },
  menu: {
    position: "absolute",
    right: 0,
    top: 26,
    zIndex: 30,
    minWidth: 120,
    backgroundColor: vars.colorBgPanel,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
    borderRadius: vars.radiusSm,
    padding: 4,
    boxShadow: "0 8px 24px rgba(0,0,0,.35)",
  },
  menuItem: {
    display: "block",
    width: "100%",
    textAlign: "left",
    fontSize: 12,
    padding: "6px 10px",
    borderRadius: vars.radiusSm,
    color: vars.colorFg,
    backgroundColor: "transparent",
    borderWidth: 0,
    cursor: "pointer",
    ":hover": { backgroundColor: vars.colorBgHover },
  },

  keyMenuMask: { position: "fixed", inset: 0, zIndex: 90 },
  keyMenu: {
    position: "fixed",
    zIndex: 91,
    minWidth: 160,
    display: "flex",
    flexDirection: "column",
    backgroundColor: vars.colorBgPanel,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
    borderRadius: vars.radiusSm,
    padding: 4,
    boxShadow: "0 8px 24px rgba(0, 0, 0, 0.35)",
  },
  keyMenuItem: {
    display: "block",
    width: "100%",
    textAlign: "left",
    appearance: "none",
    border: "none",
    backgroundColor: "transparent",
    color: vars.colorFg,
    fontSize: 12,
    padding: "6px 10px",
    borderRadius: vars.radiusSm,
    cursor: "pointer",
    ":hover": { backgroundColor: vars.colorBgHover },
  },

  comboMods: { display: "flex", flexWrap: "wrap", gap: 12, marginTop: 14 },
  comboMod: { display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: vars.colorFg, cursor: "pointer" },
  main: { display: "flex", flexDirection: "column", flexGrow: 1, minWidth: 0, gap: 12 },
  toolbar: { display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" },
  layerTab: (active: boolean) => ({
    padding: "5px 14px",
    fontSize: 12,
    fontWeight: 600,
    borderRadius: vars.radiusSm,
    borderWidth: 0,
    color: active ? vars.colorAccent : vars.colorFgDim,
    backgroundColor: active ? vars.colorBgHover : "transparent",
    cursor: "pointer",
  }),
  card: {
    display: "flex",
    flexDirection: "column",
    gap: 10,
    padding: 14,
    borderRadius: vars.radiusMd,
    backgroundColor: vars.colorBgPanel,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
  },
  catRow: { display: "flex", flexWrap: "wrap", gap: 6 },
  keyBtn: {
    fontSize: 12,
    padding: "4px 10px",
    borderRadius: vars.radiusSm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
    backgroundColor: "transparent",
    color: vars.colorFg,
    cursor: "pointer",
    ":hover": { borderColor: vars.colorAccent, color: vars.colorAccent },
  },
  bindRow: { display: "flex", alignItems: "center", gap: 10, margin: "10px 0" },
  bindLabel: { fontSize: 13, color: vars.colorFgDim, width: 52, flexShrink: 0 },
});

interface Props {
  session: ConnectResult;
}

export default function LayerEditor({ session }: Props) {
  const { t, i18n } = useTranslation();
  const id = session.sessionId;
  const { profile } = session;
  const bank = useProfileStore(s => s.deviceSlotIndex) ?? 0;
  const layout = getLayout(profile);
  const { keymap, macros: macroStorage } = profile.capabilities;
  const { entrySize, layerBytes } = keymap;
  const catalog = getCatalog(profile);
  const { tap, maxRepeat = 1, countMode = 1, macNames = {}, mediaMenu = [], shortcutMenu = [] } = catalog;
  const modes = (catalog.modes ?? []).map(m => ({ value: String(m.value), label: t(m.label) }));
  const canBind = !!(macroStorage && catalog.actions.macro && modes.length);
  const catalogByName = (name: string) => catalog.keys?.find(key => key.name === name);
  const catalogLabel = (key: CatalogKey) => {
    const labels = catalog.translations;
    const label = labels?.[i18n.resolvedLanguage || i18n.language]?.[key.name] ?? labels?.en?.[key.name];
    if (typeof label === "string") return label;
    return key.i18nKey ? t(key.i18nKey, { defaultValue: key.label }) : key.label;
  };
  const categories = catalog.categories ?? {};
  const categoryKeys = (name: string): CatalogKey[] => {
    if (name === "basic" && !categories.basic && catalog.actions.normal) {
      return BASIC_KEYCODES.map(({ usage, label }) => ({
        name: String(usage), label: usage === 0 ? t("keymap.disabledKey") : label,
        raw: actionNumber(catalog, encodeAction(catalog, entrySize, { kind: "normal", usage, modifiers: 0 })),
      }));
    }
    return categories[name] ?? [];
  };

  const [draft, setDraft] = useState<StoredProfile | null>(() => useProfileStore.getState().currentProfile);
  const macMode = keymap.systems[draft?.osMode ?? 0] === "macos";
  const activeSystem = useProfileStore(s => s.currentProfile?.osMode);
  useEffect(() => {
    setDraft(useProfileStore.getState().currentProfile);
  }, [activeSystem]);
  const [layer, setLayer] = useState(0);
  const [selectedKey, setSelectedKey] = useState<NormalizedKey | null>(null);
  const [category, setCategory] = useState<string>("basic");
  const [macros, setMacros] = useState<StoredMacro[]>([]);

  const [bindMacro, setBindMacro] = useState<number | null>(null);

  const [keyMenu, setKeyMenu] = useState<{ key: NormalizedKey; x: number; y: number } | null>(null);

  const [menuMacroOpen, setMenuMacroOpen] = useState(false);
  const [menuMacroIdx, setMenuMacroIdx] = useState(0);
  const [menuMacroMode, setMenuMacroMode] = useState(1);
  const [menuMacroCount, setMenuMacroCount] = useState(1);
  const [combineOpen, setCombineOpen] = useState(false);

  const [comboCapture, setComboCapture] = useState<{
    usage: number | null;
    ctrl: boolean;
    shift: boolean;
    alt: boolean;
    win: boolean;
  }>({ usage: null, ctrl: false, shift: false, alt: false, win: false });
  const [mediaOpen, setMediaOpen] = useState(false);
  const [mediaPick, setMediaPick] = useState(mediaMenu[0]);
  const [shortcutOpen, setShortcutOpen] = useState(false);
  const [shortcutPick, setShortcutPick] = useState(shortcutMenu[0]);
  const [bindMode, setBindMode] = useState(1);
  const [bindCount, setBindCount] = useState(1);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");

  const [restoreConfirm, setRestoreConfirm] = useState(false);

  const pendingLayerWrites = useRef(new Map<string, number[]>());
  const layerWriteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushPromiseRef = useRef<Promise<void> | null>(null);
  const pendingTap = useRef<number | null>(null);
  const modeOrRestore = useRef<Promise<void> | null>(null);

  useEffect(() => {
    const unregister = useProfileStore.getState().registerFlush(async () => {
      if (modeOrRestore.current) await modeOrRestore.current;
      await flushPendingLayerWrites();
    });
    return () => {
      unregister();
      if (layerWriteTimer.current !== null) clearTimeout(layerWriteTimer.current);
    };

  }, [id]);

  useEffect(() => {
    if (!canBind) return;
    let cancelled = false;
    setBusy(t("macro.reading"));
    void loadMacros(session, bank).then(({ list, readError }) => {
      if (cancelled) return;
      setMacros(list);
      if (readError) setMsg(`${t("macro.autoReadFailed")}: ${readError}`);
    }).catch(e => { if (!cancelled) setMsg(String(e)); })
      .finally(() => { if (!cancelled) setBusy(""); });
    return () => { cancelled = true; };
  }, [id, bank, canBind]);

  function layerData(os: number, ly: number): number[] {
    if (!draft) return [];
    const found = draft.layers.find((l) => l.os === os && l.layer === ly);
    if (found) return found.data;
    return [];
  }
  function setLayerData(os: number, ly: number, data: number[]) {
    if (!draft || busy) return;
    const layers = [...draft.layers];
    const idx = layers.findIndex((l) => l.os === os && l.layer === ly);
    const entry: StoredKeyLayer = { os, layer: ly, data };
    if (idx >= 0) layers[idx] = entry;
    else layers.push(entry);
    setDraft({ ...draft, layers });

    pendingLayerWrites.current.set(`${os}:${ly}`, data);
    scheduleWrite();
  }

  function scheduleWrite() {
    if (layerWriteTimer.current !== null) clearTimeout(layerWriteTimer.current);
    layerWriteTimer.current = setTimeout(() => {
      layerWriteTimer.current = null;
      void flushPendingLayerWrites().catch((e) => setMsg(String(e)));
    }, 600);
  }

  async function sendLayer(os: number, ly: number, data: number[]) {
    if (data.length !== layerBytes || !await writeLayer(id, os, ly, data)) {
      throw new Error(t("kb.layerWriteFailed"));
    }
    await useProfileStore.getState().syncOsLayers(session, os, [{ layer: ly, data }]);
  }

  // Flush the debounce queue in order before changing mode, saving or navigating away.
  function flushPendingLayerWrites(): Promise<void> {
    if (flushPromiseRef.current) return flushPromiseRef.current;
    const run = Promise.resolve().then(async () => {
      let failed: unknown;
      while (pendingLayerWrites.current.size || pendingTap.current !== null) {
        if (layerWriteTimer.current !== null) clearTimeout(layerWriteTimer.current);
        layerWriteTimer.current = null;
        const state = useProfileStore.getState();
        if (state.sessionId !== id) return;
        try {
          const next = pendingLayerWrites.current.entries().next();
          if (!next.done) {
            const [key, data] = next.value;
            pendingLayerWrites.current.delete(key);
            const [os, ly] = key.split(":").map(Number);
            await sendLayer(os, ly, data);
          } else if (pendingTap.current !== null) {
            const raw = pendingTap.current;
            pendingTap.current = null;
            const bytes = state.deviceShadow?.profileBytes;
            if (!tap || !await writeField(id, tap.field, raw, bytes?.length ? bytes : undefined)) {
              throw new Error(t("common.writeFailed"));
            }
            await state.recordDeviceSettingChange(session, tap.field, raw);
          }
        } catch (e) {
          failed = e;
        }
      }
      if (failed) {
        setDraft(useProfileStore.getState().currentProfile);
        throw failed;
      }
    }).finally(() => { flushPromiseRef.current = null; });
    flushPromiseRef.current = run;
    return run;
  }

  function currentEntry(key: NormalizedKey) {
    const data = layerData(draft?.osMode ?? OS_WIN, layer);
    const start = entrySize * key.index;
    if (start < 0 || data.length < start + entrySize) return null;
    const raw = actionNumber(catalog, data.slice(start, start + entrySize));
    return {
      ...decodeAction(catalog, data, start, entrySize), raw,
    };
  }

  function assignEntry(raw: number) {
    if (!draft || !selectedKey || busy) return;
    const os = draft.osMode;
    const data = [...layerData(os, layer)];
    const start = selectedKey.index * entrySize;
    if (data.length !== layerBytes || start < 0 || start + entrySize > data.length) {
      setMsg(t("kb.layerMissing"));
      return;
    }
    data.splice(start, entrySize, ...actionBytes(catalog, entrySize, raw));
    setLayerData(os, layer, data);
  }

  async function assignMacro(index: number, mode: number, count: number) {
    if (busy) return;
    setBusy(t("macro.reading"));
    try {
      const live = await readDeviceMacros(session, bank);
      if (!live[index]?.actions.length || !sameActions(macros[index], live[index])) {
        setMacros(live);
        setMsg(t("kb.macroNotOnDevice"));
        return;
      }
      assignEntry(macroEntryRaw(index, mode, count));
    } catch (error) {
      setMsg(String(error));
    } finally {
      setBusy("");
    }
  }

  async function restoreDefaults() {
    if (!draft) return;
    const os = draft.osMode;
    const ly = layer;
    setRestoreConfirm(false);
    if (layerData(os, ly).length !== layerBytes) throw new Error(t("kb.layerMissing"));
    setBusy(t("kb.saving"));
    try {
      await flushPendingLayerWrites();
      const table = await defaultKeyTable(profile.id, os, ly);
      if (table.length !== layerBytes) throw new Error(t("common.readFailed"));
      await sendLayer(os, ly, table);
      setMsg(t("kb.restored"));
    } finally {
      setDraft(useProfileStore.getState().currentProfile);
      setBusy("");
    }
  }

  async function switchOsMode(nextOs: number) {
    if (busy || !draft || draft.osMode === nextOs) return;
    setBusy(t("kb.applying"));
    try {
      await flushPendingLayerWrites();
      if (!await setOsMode(id, nextOs)) throw new Error(t("kb.osSwitchFailed"));
      const state = useProfileStore.getState();
      await state.syncOsLayers(session, nextOs, []);
      for (const l of state.currentProfile?.layers ?? []) {
        if (l.os !== nextOs || l.unverified || l.data.length !== layerBytes) continue;
        const known = state.deviceShadow?.layers.find((s) => s.os === nextOs && s.layer === l.layer);
        if (!known || !equalBytes(known.data, l.data)) await sendLayer(nextOs, l.layer, l.data);
      }
      setMsg("");
    } finally {
      setDraft(useProfileStore.getState().currentProfile);
      setBusy("");
    }
  }

  function runAction(action: () => Promise<void>) {
    if (modeOrRestore.current || busy) return;
    const job = action().finally(() => { modeOrRestore.current = null; });

    modeOrRestore.current = job;
    void job.catch((e) => setMsg(e instanceof Error ? e.message : String(e)));
  }

  const tapRaw = tap ? draft?.profileBytes[tap.field] ?? 0 : 0;
  const tapEnabled = !!tap && !!(tapRaw & tap.enable);
  const tapDelay = tap ? Math.max(1, tapRaw >> tap.delayShift) : 1;
  function patchTap(enabled: boolean, delay: number) {
    if (!draft || busy || !tap) return;
    if (draft.profileBytes[tap.field] === undefined) {
      setMsg(t("kb.needSnapshot"));
      return;
    }
    const bytes = [...draft.profileBytes];
    const mask = tap.enable | (tap.maxDelay << tap.delayShift);
    const updated = (enabled ? tap.enable : 0) | (Math.max(1, Math.min(tap.maxDelay, delay)) << tap.delayShift);
    bytes[tap.field] = (bytes[tap.field] & ~mask) | updated;
    setDraft({ ...draft, profileBytes: bytes });
    pendingTap.current = bytes[tap.field];
    scheduleWrite();
  }

  const macroEntryRaw = (macroIndex: number, mode: number, count: number) =>
    actionNumber(catalog, encodeAction(catalog, entrySize, { kind: "macro", usage: 0, mode, count, macroIndex }));

  function catalogHit(entry: { raw: number }): CatalogKey | undefined {
    return catalog.keys?.find((key) => key.raw === entry.raw);
  }

  function menuKeyOption(name: string): { value: string; label: string } {
    const shown = macMode ? (macNames[name] ?? name) : name;
    const hit = catalogByName(shown);
    return { value: name, label: hit ? catalogLabel(hit) : name };
  }

  function entryLabel(k: NormalizedKey): string | undefined {
    const e = currentEntry(k);
    if (!e) return undefined;
    if (e.kind === "macro") {
      const idx = e.macroIndex ?? -1;
      const m = macros[idx];

      return m ? `M:${m.name}` : t("kb.macroMissing", { n: idx + 1 });
    }
    if (e.kind === "normal" && !e.modifiers && !e.usage) return undefined;

    if (catalog.knob === e.raw) return t("kb.knobMode");
    if (e.kind === "normal" && !e.modifiers && catalog.labels?.[e.usage] !== undefined) {
      return catalog.labels?.[e.usage];
    }
    if (e.kind === "normal" && !e.modifiers && USAGE_MODIFIER_LABELS[e.usage] !== undefined) {

      return USAGE_MODIFIER_LABELS[e.usage][macMode ? 1 : 0];
    }
    const hit = catalogHit(e);

    if (hit) return catalogLabel(hit);
    if (e.kind === "normal") return usageLabel(e.usage);

    return undefined;
  }

  function keycapIcon(k: NormalizedKey): ReactNode {
    if (!macMode) return undefined;
    const e = currentEntry(k);
    if (!e || e.kind === "macro") return undefined;
    const spec = macKeycapSpec(e, catalogHit(e)?.label ?? usageLabel(e.usage), profile);
    if (!spec) return undefined;
    return spec.icons.map((name, i) => {
      const Icon = MAC_ICON_COMPONENTS[name];
      return <Icon key={`${name}-${i}`} size={11} weight="bold" />;
    });
  }

  function keycapText(k: NormalizedKey): string {
    const label = entryLabel(k) ?? "";
    if (!macMode) return label;
    const e = currentEntry(k);
    if (!e || e.kind === "macro") return label;
    const spec = macKeycapSpec(e, catalogHit(e)?.label ?? usageLabel(e.usage), profile);
    if (!spec) return label;
    return spec.trail ?? "";
  }

  useEffect(() => {
    if (layer === tap?.layer && category === "fn") setCategory("basic");
  }, [layer, category, tap?.layer]);

  useEffect(() => {
    if (!keyMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setKeyMenu(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keyMenu]);

  useEffect(() => {
    if (!combineOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || PURE_MODIFIER_CODES.has(e.code)) return;
      const usage = eventCodeToUsage(e.code);
      if (usage === null) return;
      e.preventDefault();
      setComboCapture((c) => ({ ...c, usage }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [combineOpen]);
  const categoryTabs: { id: string; label: string }[] = [
    { id: "basic", label: t("kb.catBasic") },
    { id: "media", label: t("kb.catMedia") },
    { id: "macro", label: t("kb.catMacro") },
    ...(layer !== tap?.layer ? [{ id: "fn", label: t("kb.catFn") }] : []),
    { id: "special", label: t("kb.catSpecial") },
    { id: "light", label: t("kb.catLight") },
    { id: "mac", label: t("kb.catMac") },
  ].filter(({ id }) => id === "macro" ? canBind : categoryKeys(id).length > 0);

  return (
    <ScrollArea>
      <div {...stylex.props(styles.root)}>

        <div {...stylex.props(styles.main)}>
          {draft && (
            <>
              <div {...stylex.props(styles.toolbar)}>
                {keymap.systems.length > 1 && <div {...stylex.props(styles.osSeg)} role="radiogroup" style={{ maxWidth: 260 }}>
                  {keymap.systems.map((m, os) => {
                    return (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={draft.osMode === os}
                        {...stylex.props(styles.osSegItem(draft.osMode === os))}
                        onClick={() => runAction(() => switchOsMode(os))}
                        title={t("kb.osSwitchTip")}
                      >
                        {m === "windows" ? "⊞ Windows" : m === "macos" ? "macOS" : m}
                      </button>
                    );
                  })}
                </div>}
                {profile.defaultKeymap && <Button size="sm" onClick={() => setRestoreConfirm(true)} disabled={!!busy}>
                  {t("kb.restoreDefaults")}
                </Button>}
                {busy && <Busy>{busy}</Busy>}
                {msg && <Hint>{msg}</Hint>}
              </div>
              <div {...stylex.props(styles.toolbar)}>
                {keymap.layers.map((name, ly) => (
                  <button key={ly} {...stylex.props(styles.layerTab(layer === ly))} onClick={() => setLayer(ly)}>
                    {t(`kb.layer${ly}`, { defaultValue: name })}
                  </button>
                ))}
                {tap && <label {...stylex.props(styles.toolbar)}>
                  <Switch checked={tapEnabled} onCheckedChange={(v) => patchTap(v, Math.max(tapDelay, tap.defaultDelay ?? 1))} />
                  <span style={{ fontSize: 12, color: vars.colorFgDim }}>{t("kb.tapEnable")}</span>
                </label>}
                {tap && tapEnabled && (
                  <>
                    <span style={{ fontSize: 12, color: vars.colorFgDim }}>{t("kb.tapDelay")}</span>
                    <Slider min={1} max={tap.maxDelay} value={tapDelay} onChange={(v) => patchTap(true, v)} />
                    <span style={{ fontSize: 12, color: vars.colorFgDim }}>{tapDelay}ms</span>
                  </>
                )}
              </div>

              {draft.layers.find((l) => l.os === draft.osMode && l.layer === layer)?.unverified && (
                <Hint>{t("profile.unverifiedLayer")}</Hint>
              )}
              <KeyboardView
                layout={layout}
                profileId={session.profile.id}

                keyLabel={(k) => keycapText(k)}

                keyIcon={keycapIcon}
                selectedKey={selectedKey?.index ?? null}
                onKeyClick={(k) => setSelectedKey(k)}
                onKeyContext={(k, at) => {
                  setSelectedKey(k);
                  setKeyMenu({ key: k, x: at.x, y: at.y });
                }}
              />
              {keyMenu && (
                <>
                  <div
                    {...stylex.props(styles.keyMenuMask)}
                    onClick={() => setKeyMenu(null)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setKeyMenu(null);
                    }}
                  />
                  <div
                    {...stylex.props(styles.keyMenu)}
                    style={{

                      left: Math.max(8, Math.min(keyMenu.x, window.innerWidth - 168)),
                      top: Math.max(8, Math.min(keyMenu.y, window.innerHeight - 188)),
                    }}
                  >
                    {[
                      { hide: catalog.reset === undefined, label: t("kb.menuDefault"), act: () => assignEntry(catalog.reset!) },
                      {
                        hide: !canBind, label: t("kb.menuMacro"),
                        act: () => {

                          if (!macros.some(m => m.actions.length)) {
                            setMsg(t("kb.noMacros"));
                            return;
                          }
                          setMenuMacroIdx(macros.findIndex(m => m.actions.length > 0));
                          setMenuMacroMode(countMode);
                          setMenuMacroCount(1);
                          setMenuMacroOpen(true);
                        },
                      },
                      {
                        hide: !catalog.actions.normal?.includes("modifiers"), label: t("kb.menuCombine"),
                        act: () => {

                          setComboCapture({ usage: null, ctrl: false, shift: false, alt: false, win: false });
                          setCombineOpen(true);
                        },
                      },
                      {
                        hide: !mediaMenu.length, label: t("kb.menuMedia"),
                        act: () => {
                          setMediaPick(mediaMenu[0]);
                          setMediaOpen(true);
                        },
                      },
                      {
                        hide: !shortcutMenu.length, label: t("kb.menuShortcut"),
                        act: () => {
                          setShortcutPick(shortcutMenu[0]);
                          setShortcutOpen(true);
                        },
                      },
                    ].filter(item => !item.hide).map((it) => (
                      <button
                        key={it.label}
                        {...stylex.props(styles.keyMenuItem)}
                        onClick={() => {
                          it.act();
                          setKeyMenu(null);
                        }}
                      >
                        {it.label}
                      </button>
                    ))}
                  </div>
                </>
              )}

              <div {...stylex.props(styles.card)}>
                <div {...stylex.props(styles.catRow)}>
                  {categoryTabs.map((c) => (
                    <button key={c.id} {...stylex.props(styles.layerTab(category === c.id))} onClick={() => setCategory(c.id)}>
                      {c.label}
                    </button>
                  ))}
                </div>
                {selectedKey ? (
                  <div {...stylex.props(styles.catRow)}>
                    {category === "macro" &&
                      (!macros.some(m => m.actions.length) ? (
                        <Hint>{t("kb.noMacros")}</Hint>
                      ) : (
                        macros.map((m, idx) => !m.actions.length ? null : (
                          <button
                            key={idx}
                            {...stylex.props(styles.keyBtn)}
                            onClick={() => {

                              if (!selectedKey) {
                                setMsg(t("kb.bindNeedKey"));
                                return;
                              }
                              const existing = currentEntry(selectedKey);
                              const sameMacro = existing?.kind === "macro" && existing.macroIndex === idx;
                              setBindMode(sameMacro && existing.mode !== undefined && modes.some(m => m.value === String(existing.mode)) ? existing.mode : countMode);
                              setBindCount(sameMacro ? Math.min(maxRepeat, Math.max(1, existing.count ?? 1)) : 1);
                              setBindMacro(idx);
                            }}
                            onContextMenu={(e) => {

                              e.preventDefault();
                              if (!selectedKey) {
                                setMsg(t("kb.bindNeedKey"));
                                return;
                              }
                              void assignMacro(idx, countMode, 1);
                            }}
                          >
                            {m.name}
                          </button>
                        ))
                      ))}
                    {category !== "macro" && categoryKeys(category).filter((key) =>
                      !(macMode ? catalog.hiddenMac : catalog.hiddenWindows)?.includes(key.name)
                    ).map((k) => {
                        const label = catalogLabel(k);

                        const spec = category === "mac" && macKeycapSpec({
                          raw: k.raw,
                          ...decodeAction(catalog, actionBytes(catalog, entrySize, k.raw), 0, entrySize),
                        }, label, profile);
                        return (
                          <button key={k.name} {...stylex.props(styles.keyBtn)} onClick={() => assignEntry(k.raw)}>
                            {spec ? (
                              <span style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
                                {spec.icons.map((name, i) => {
                                  const Icon = MAC_ICON_COMPONENTS[name];
                                  return <Icon key={`${name}-${i}`} size={12} weight="bold" />;
                                })}
                                {spec.trail ? <span>{spec.trail}</span> : null}
                              </span>
                            ) : (
                              label
                            )}
                          </button>
                        );
                      })}
                  </div>
                ) : null}
                {selectedKey && (
                  <Hint>
                    {t("keymap.selected", { name: selectedKey.name, index: selectedKey.index })} →{" "}
                    {entryLabel(selectedKey) ?? t("kb.noMapping")}
                  </Hint>
                )}
              </div>
            </>
          )}

          {busy && !draft && <Busy>{busy}</Busy>}
        </div>

        <Dialog
          open={bindMacro !== null}
          onOpenChange={(o) => !o && setBindMacro(null)}
          title={t("kb.bindTitle", { name: bindMacro !== null ? (macros[bindMacro]?.name ?? "") : "" })}
          size="sm"
          footer={
            <>
              <Button onClick={() => setBindMacro(null)}>{t("common.cancel")}</Button>
              <Button
                variant="primary"
                onClick={() => {
                  if (bindMacro !== null) void assignMacro(bindMacro, bindMode, bindMode === countMode ? bindCount : 1);
                  setBindMacro(null);
                }}
              >
                {t("common.confirm")}
              </Button>
            </>
          }
        >
          <div {...stylex.props(styles.bindRow)}>
            <span {...stylex.props(styles.bindLabel)}>{t("kb.bindType")}</span>
            <SelectBox
              value={String(bindMode)}
              options={modes}
              onChange={(v) => setBindMode(Number(v))}
            />
          </div>
          {bindMode === countMode && (
            <div {...stylex.props(styles.bindRow)}>
              <span {...stylex.props(styles.bindLabel)}>{t("kb.bindCycles")}</span>
              <input
                {...stylex.props(dialogStyles.input)}
                type="number"
                min={1}
                max={maxRepeat}
                value={bindCount}
                onChange={(e) =>
                  setBindCount(Math.min(maxRepeat, Math.max(1, Math.round(Number(e.target.value) || 1))))
                }
              />
            </div>
          )}
        </Dialog>
        <Dialog
          open={menuMacroOpen}
          onOpenChange={(o) => !o && setMenuMacroOpen(false)}
          title={t("kb.bindTitle", { name: macros[menuMacroIdx]?.name ?? "" })}
          size="sm"
          footer={
            <>
              <Button onClick={() => setMenuMacroOpen(false)}>{t("common.cancel")}</Button>
              <Button
                variant="primary"
                onClick={() => {

                  const m = macros[menuMacroIdx];
                  if (!m || m.actions.length === 0) {
                    setMsg(t("kb.macroNotOnDevice"));
                    return;
                  }
                  void assignMacro(menuMacroIdx, menuMacroMode, menuMacroMode === countMode ? menuMacroCount : 1);
                  setMenuMacroOpen(false);
                }}
              >
                {t("common.confirm")}
              </Button>
            </>
          }
        >
          <div {...stylex.props(styles.bindRow)}>
            <span {...stylex.props(styles.bindLabel)}>{t("kb.macroPick")}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <SelectBox
                value={String(menuMacroIdx)}
                options={macros.flatMap((m, i) => m.actions.length ? [{ value: String(i), label: m.name }] : [])}
                onChange={(v) => setMenuMacroIdx(Number(v))}
              />
            </div>
          </div>
          <div {...stylex.props(styles.bindRow)}>
            <span {...stylex.props(styles.bindLabel)}>{t("kb.bindType")}</span>
            <SelectBox
              value={String(menuMacroMode)}
              options={modes}
              onChange={(v) => setMenuMacroMode(Number(v))}
            />
          </div>
          {menuMacroMode === countMode && (
            <div {...stylex.props(styles.bindRow)}>
              <span {...stylex.props(styles.bindLabel)}>{t("kb.bindCycles")}</span>
              <input
                {...stylex.props(dialogStyles.input)}
                type="number"
                min={1}
                max={maxRepeat}
                value={menuMacroCount}
                onChange={(e) =>
                  setMenuMacroCount(Math.min(maxRepeat, Math.max(1, Math.round(Number(e.target.value) || 1))))
                }
              />
            </div>
          )}
        </Dialog>
        <Dialog
          open={combineOpen}
          onOpenChange={(o) => !o && setCombineOpen(false)}
          title={t("kb.combineTitle")}
          description={t("kb.combinePressTip")}
          size="sm"
          footer={
            <>
              <Button onClick={() => setCombineOpen(false)}>{t("common.cancel")}</Button>
              <Button
                variant="primary"
                disabled={comboCapture.usage === null}
                onClick={() => {
                  if (comboCapture.usage === null) return;
                  const para =
                    (comboCapture.ctrl ? 1 : 0) |
                    (comboCapture.shift ? 2 : 0) |
                    (comboCapture.alt ? 4 : 0) |
                    (comboCapture.win ? 8 : 0);
                  const normal = encodeAction(catalog, entrySize, {
                    kind: "normal", modifiers: para, usage: comboCapture.usage,
                  });
                  const raw = actionNumber(catalog, normal);
                  assignEntry(macMode ? catalog.macRemap?.[raw] ?? raw : raw);
                  setCombineOpen(false);
                }}
              >
                {t("common.confirm")}
              </Button>
            </>
          }
        >
          <div {...stylex.props(styles.bindRow)}>
            <span {...stylex.props(styles.bindLabel)}>{t("kb.comboSelect")}</span>
            <input
              {...stylex.props(dialogStyles.input)}
              readOnly
              value={comboCapture.usage !== null ? usageLabel(comboCapture.usage) : ""}
            />
          </div>
          <div {...stylex.props(styles.comboMods)}>
            {([
              ["shift", "Shift"],
              ["ctrl", "Ctrl"],
              ["win", "Win/Cmd"],
              ["alt", "Alt/Opt"],
            ] as const).map(([field, label]) => (
              <label key={field} {...stylex.props(styles.comboMod)}>
                <input
                  type="checkbox"
                  checked={comboCapture[field]}
                  onChange={(e) => setComboCapture({ ...comboCapture, [field]: e.target.checked })}
                />
                {label}
              </label>
            ))}
          </div>
        </Dialog>
        <Dialog
          open={mediaOpen}
          onOpenChange={(o) => !o && setMediaOpen(false)}
          title={t("kb.mediaTitle")}
          size="sm"
          footer={
            <>
              <Button onClick={() => setMediaOpen(false)}>{t("common.cancel")}</Button>
              <Button
                variant="primary"
                onClick={() => {
                  const hit = catalogByName(mediaPick);
                  if (hit) assignEntry(hit.raw);
                  setMediaOpen(false);
                }}
              >
                {t("common.confirm")}
              </Button>
            </>
          }
        >
          <div {...stylex.props(styles.bindRow)}>
            <span {...stylex.props(styles.bindLabel)}>{t("kb.selectKey")}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <SelectBox
                value={mediaPick}
                options={mediaMenu.map(menuKeyOption)}
                onChange={(v) => setMediaPick(v)}
              />
            </div>
          </div>
        </Dialog>
        <Dialog
          open={shortcutOpen}
          onOpenChange={(o) => !o && setShortcutOpen(false)}
          title={t("kb.shortcutTitle")}
          size="sm"
          footer={
            <>
              <Button onClick={() => setShortcutOpen(false)}>{t("common.cancel")}</Button>
              <Button
                variant="primary"
                onClick={() => {
                  const targetName =
                    macMode ? (macNames[shortcutPick] ?? shortcutPick) : shortcutPick;
                  const hit = catalogByName(targetName);
                  if (hit) assignEntry(hit.raw);
                  setShortcutOpen(false);
                }}
              >
                {t("common.confirm")}
              </Button>
            </>
          }
        >
          <div {...stylex.props(styles.bindRow)}>
            <span {...stylex.props(styles.bindLabel)}>{t("kb.selectKey")}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <SelectBox
                value={shortcutPick}
                options={shortcutMenu.map(menuKeyOption)}
                onChange={(v) => setShortcutPick(v)}
              />
            </div>
          </div>
        </Dialog>
        <ConfirmDialog
          open={restoreConfirm}
          onOpenChange={setRestoreConfirm}
          title={t("kb.restoreTitle")}
          body={t("kb.restoreBody", {
            os: macMode ? "Mac" : "Windows",
            layer: t(`kb.layer${layer}`, { defaultValue: keymap.layers[layer] }),
          })}
          confirmLabel={t("kb.restoreConfirm")}
          cancelLabel={t("common.cancel")}
          onConfirm={() => runAction(restoreDefaults)}
        />
      </div>
    </ScrollArea>
  );
}
