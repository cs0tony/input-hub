import * as stylex from "@stylexjs/stylex";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  applyLight as sendLight, writeKeyColors as sendColors, readKeyColors as fetchColors,
  readPage, writePage, readColorPage, writeColorPage, readColorArea, writeColorArea,
  readLightSettings, readEffectColors, readLight, writeLight, defaultKeyTable, type ConnectResult,
} from "../../api/device";
import { actionNumber, decodeAction, getCatalog } from "../../keycatalog";
import { getLayout, getLightingEffects, type NormalizedKey } from "../../layouts";
import {
  decodeKeyColors, decodePage, hexToRgb, patchColors, patchLightPage, profileLight,
  rgbHex, storedLight, type LightState,
} from "../../lighting";
import { macModifierIcon, osModifierEntryIcon, osModifierEntryLabel, osModifierLabel, usageLabel } from "../../keycodes";
import { MAC_ICON_COMPONENTS, macKeycapSpec } from "../../macKeys";
import { useAppStore } from "../../store/appStore";
import { activeSlot, useProfileStore } from "../../store/profileStore";
import { vars } from "../../theme/tokens.stylex";
import KeyboardView from "../KeyboardView";
import Button from "../ui/Button";
import {
  ColorPickerCanvas,
  ColorPickerEyeDropper,
  ColorPickerPopover,
  ColorPickerSliderHue,
  ColorPickerTabs,
} from "../ui/ColorPicker";
import ScrollArea from "../ui/ScrollArea";
import SelectBox from "../ui/Select";
import Slider from "../ui/Slider";
import Switch from "../ui/Switch";
import { Busy, Hint, panelStyles } from "../ui/bits";
import { useSleepMinutes } from "./useSleepMinutes";

const styles = stylex.create({
  pickerRow: {
    display: "flex",
    alignItems: "center",
    gap: 8,
  },

  disabledPicker: {
    opacity: 0.35,
    pointerEvents: "none",
  },
});

export default function LightPanel({ session }: { session: ConnectResult }) {
  if (!session.profile.capabilities.lighting) {
    return <KeyboardView layout={getLayout(session.profile)} profileId={session.profile.id} />;
  }
  return <LightEditor session={session} />;
}

function LightEditor({ session }: { session: ConnectResult }) {
  const { t, i18n } = useTranslation();
  const { sessionId: id, profile } = session;
  const lighting = profile.capabilities.lighting!;
  const { storage, customMode, offMode } = lighting;
  const layout = getLayout(profile);
  const setMessage = useAppStore((s) => s.setMessage);

  const { config: sleep, sleepMinutes, writeSleepMinutes } = useSleepMinutes(session);

  const [sleepDraft, setSleepDraft] = useState<number | null>(null);
  const sleepShown = sleepDraft ?? sleepMinutes;
  useEffect(() => {
    if (sleepDraft !== null && sleepMinutes === sleepDraft) setSleepDraft(null);
  }, [sleepDraft, sleepMinutes]);

  const currentProfile = useProfileStore((st) => st.currentProfile);
  const currentSystem = currentProfile?.osMode ?? 0;
  const macMode = profile.capabilities.keymap.systems[currentSystem] === "macos";

  const [defaultTable, setDefaultTable] = useState<number[] | null>(null);
  useEffect(() => {
    setDefaultTable(null);
    if (!profile.defaultKeymap) return;
    let alive = true;

    defaultKeyTable(session.profile.id, currentSystem, 0)
      .then((tbl) => {
        if (alive && tbl.length === profile.capabilities.keymap.layerBytes) setDefaultTable(tbl);
      })
      .catch(() => {
        if (alive) setDefaultTable(null);
      });
    return () => {
      alive = false;
    };
  }, [id, profile, currentSystem]);

  const [light, setLight] = useState<LightState | null>(null);
  const [paintColor, setPaintColor] = useState("#ff0000");
  const [keyColors, setKeyColors] = useState<Map<number, string>>(new Map());
  const [busy, setBusy] = useState("");
  const [localMsg, setLocalMsg] = useState("");
  const latestLight = useRef<LightState | null>(null);
  const pendingLight = useRef<LightState | null>(null);
  const applyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const applyingLight = useRef(false);

  const pendingLightNeedsColorTable = useRef(false);

  const lastNonOffEffect = useRef<number | null>(null);
  const keyColorsRef = useRef<Map<number, string>>(new Map());
  const pendingKeyColors = useRef<{ changes: Map<number, string>; clearAll: boolean } | null>(null);
  const writingKeyColors = useRef(false);

  const keyColorsLoadedRef = useRef(false);
  const writingSleep = useRef(false);

  const keyColorsReadTokenRef = useRef(0);

  useEffect(() => {
    const state = useProfileStore.getState();
    let alive = true;
    function restore() {
      const { sessionId, currentProfile } = useProfileStore.getState();
      if (!alive || sessionId !== id || !currentProfile) return;
      const colors = decodeKeyColors(lighting, currentProfile.ledColors);
      if (colors) showKeyColors(colors);
      const saved = storedLight(lighting, currentProfile);
      if (saved) {
        latestLight.current = saved;
        setLight(saved);
        setBusy("");
      } else {
        void loadLightOnly().catch(() => setLocalMsg(t("light.readFailed")));
      }
    }
    let unsubscribe: (() => void) | undefined;
    if (state.lightPending) {
      setBusy(t("common.loading"));
      unsubscribe = useProfileStore.subscribe((s) => {
        if (s.lightPending) return;
        unsubscribe?.();
        restore();
      });
    } else {
      restore();
    }
    const unregister = state.registerFlush(async () => {
      if (pendingLight.current) commitLightChange();
    });
    return () => {
      alive = false;
      unsubscribe?.();
      unregister();
      keyColorsReadTokenRef.current += 1;
      if (applyTimer.current) clearTimeout(applyTimer.current);
      applyTimer.current = null;
      const current = useProfileStore.getState();
      if (current.sessionId !== id || current.revision !== state.revision) return;

      if (pendingLight.current) void flushPendingLight();
      if (pendingKeyColors.current) void flushPendingKeyColors();
    };
  }, [id]);

  useEffect(() => {
    if (light && light.effect !== offMode) lastNonOffEffect.current = light.effect;
  }, [light?.effect]);

  async function loadLightOnly() {
    setBusy(t("common.readFromDevice"));
    try {
      const light = await readLightFromDevice();
      if (light) {
        latestLight.current = light;
        setLight(light);
        setLocalMsg("");
      } else {
        setLocalMsg(t("light.readFailed"));
      }
    } finally {
      setBusy("");
    }
  }

  async function loadAll() {
    setBusy(t("common.readFromDevice"));
    setLight(null);
    latestLight.current = null;
    let preview = light;
    try {
      const slotIndex = storage === "page" ? await activeSlot(session) : undefined;
      const next = await readLightFromDevice(slotIndex);
      if (!next) throw new Error(t("light.readFailed"));

      preview = next;
      await readKeyColors(slotIndex);
      setLocalMsg("");
    } catch (e) {
      setLocalMsg(`${t("common.readFailed")}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      latestLight.current = preview;
      setLight(preview);
      setBusy("");
    }
  }

  async function applySleep(n: number) {
    writingSleep.current = true;
    useProfileStore.getState().setLightPending(true);
    setBusy(t("common.apply"));
    try {
      await writeSleepMinutes(n);
      setLocalMsg(t("devicePanel.settingApplied"));
    } catch (e) {
      setSleepDraft(null);
      setLocalMsg(e instanceof Error ? e.message : String(e));
    } finally {
      writingSleep.current = false;
      continuePendingWrites();
    }
  }

  async function readLightFromDevice(slotIndex?: number): Promise<LightState | null> {
    if (storage === "page") {
      return decodePage(lighting, await readPage(id, slotIndex ?? await activeSlot(session)));
    }
    if (storage === "zone") {
      return decodePage(lighting, await readLight(id, lighting.side ?? false));
    }
    if (storage === "profile") {
      const p = await readLightSettings(id);
      if (!p) return null;
      const table = lighting.effectBytes ? await readEffectColors(id) : null;
      return profileLight(lighting, p.mode, p.brightness, p.speed, p.color, table);
    }
    return null;
  }

  function showKeyColors(colors: Map<number, string>) {
    keyColorsRef.current = colors;
    keyColorsLoadedRef.current = true;
    setKeyColors(colors);
  }

  async function readKeyColors(slotIndex?: number, isStale?: () => boolean) {
    const bytes = storage === "page" ? await readColorPage(id, slotIndex ?? await activeSlot(session))
      : storage === "profile" ? await fetchColors(id)
      : storage === "zone" ? await readColorArea(id, lighting.area ?? 0)
      : null;
    if (isStale?.()) return;
    const colors = decodeKeyColors(lighting, bytes);
    if (!colors) throw new Error(t("light.readFailed"));
    showKeyColors(colors);
  }

  async function applyLight(cur: LightState, withColorTable = false): Promise<boolean> {
    let sentTable: number[] | undefined;
    const colorMode = cur.mixing ? lighting.mixColor : 0;
    try {
      if (storage === "profile") {
        const shadow = useProfileStore.getState().deviceShadow;
        const profileBytes = shadow?.profileBytes;
        let table: number[] | undefined;
        if (withColorTable && lighting.effectBytes && !lighting.skipColorTable?.includes(cur.effect)) {
          const base = shadow?.ledEffect ?? await readEffectColors(id);
          if (!base || base.length !== lighting.effectBytes) throw new Error(t("light.readFailed"));
          table = base;
        }
        const result = await sendLight(
          id,
          { mode: cur.effect, brightness: cur.brightness, speed: cur.speed, colorMode },
          hexToRgb(cur.color),
          profileBytes?.length === lighting.profileBytes ? profileBytes : undefined,
          table,
        );
        if (!result) throw new Error(t("common.writeFailed"));
        sentTable = table;
      } else if (storage === "page") {
        const slot = await activeSlot(session);
        const page = await readPage(id, slot);
        if (!page) throw new Error(t("light.readFailed"));
        await writePage(id, slot, patchLightPage(lighting, page, cur));
      } else if (storage === "zone") {
        await writeLight(id, {
          mode: cur.effect,
          brightness: cur.brightness,
          speed: cur.speed,
          fg: hexToRgb(cur.color),
          bg: cur.bg ?? [0, 0, 0],
          direction: cur.direction,
          fullColor: Number(!!cur.fullColor),
          power: cur.power ?? lighting.powerOn,
        }, lighting.side ?? false);
      } else {
        return false;
      }

      const rgb = parseInt(cur.color.slice(1), 16);
      await useProfileStore.getState().recordLightChange(session, {
        mode: cur.effect,
        brightness: cur.brightness,
        speed: cur.speed,

        color: storage === "profile" ? colorMode : rgb,

        ...(storage !== "profile" || sentTable ? { rgb } : {}),
        direction: cur.direction,

        singleColor: storage === "zone" ? Number(!!cur.fullColor) : Number(cur.singleColor),
        ...(cur.bg ? { bgR: cur.bg[0], bgG: cur.bg[1], bgB: cur.bg[2] } : {}),
        ...(cur.power !== undefined ? { power: cur.power } : {}),
      },sentTable);
      setLocalMsg(t("light.applied"));
      setMessage("");
      return true;
    } catch (e) {
      setLocalMsg(e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  function continuePendingWrites() {
    const store = useProfileStore.getState();
    if (store.sessionId !== id || applyingLight.current || writingKeyColors.current || writingSleep.current) return;
    if (applyTimer.current) return;
    if (pendingLight.current) void flushPendingLight();
    else if (pendingKeyColors.current) void flushPendingKeyColors();
    else {
      setBusy("");
      store.setLightPending(false);
    }
  }

  async function flushPendingLight() {
    if (applyingLight.current || writingKeyColors.current || writingSleep.current) return;
    if (!pendingLight.current) {
      if (pendingKeyColors.current) void flushPendingKeyColors();
      return;
    }
    applyingLight.current = true;
    const next = pendingLight.current;
    pendingLight.current = null;

    const needsColorTable = pendingLightNeedsColorTable.current;
    pendingLightNeedsColorTable.current = false;
    try {
      const ok = await applyLight(next, needsColorTable);
      if (!ok) pendingLightNeedsColorTable.current = needsColorTable;
    } finally {
      applyingLight.current = false;
      continuePendingWrites();
    }
  }

  function queueLightChange(patch: Partial<LightState>, immediate = false) {
    const current = latestLight.current;
    if (!current) return;
    const next = { ...current, ...patch };
    latestLight.current = next;
    setLight(next);
    pendingLight.current = next;
    if (patch.effect !== undefined || patch.color !== undefined) {
      pendingLightNeedsColorTable.current = true;
    }
    useProfileStore.getState().setLightPending(true);
    setBusy(t("light.applyLight"));
    if (applyTimer.current) clearTimeout(applyTimer.current);
    applyTimer.current = null;
    applyTimer.current = setTimeout(() => {
      applyTimer.current = null;
      void flushPendingLight();
    }, immediate ? 0 : 100);
  }

  function commitLightChange() {
    if (applyTimer.current) clearTimeout(applyTimer.current);
    applyTimer.current = null;

    void flushPendingLight();
  }

  function paintKey(k: NormalizedKey) {
    if (!keyColorsLoadedRef.current || k.index < 0 || k.index >= lighting.count) return;

    const prev = keyColorsRef.current.get(k.index);
    const toggleOff = lighting.togglePaint && prev !== undefined && prev.toLowerCase() === paintColor.toLowerCase();
    const next = new Map(keyColorsRef.current);
    if (toggleOff) next.delete(k.index); // 从 Map 删除 = 序列化时该键补零 = 写全零熄灭
    else next.set(k.index, paintColor);
    keyColorsRef.current = next;
    setKeyColors(next);

    queueKeyColorChange(new Map([[k.index, toggleOff ? "#000000" : paintColor]]), false);
  }

  function clearKeyColors() {
    if (!keyColorsLoadedRef.current) return;
    const empty = new Map<number, string>();
    keyColorsRef.current = empty;
    setKeyColors(empty);
    queueKeyColorChange(new Map(), true);
  }

  function queueKeyColorChange(changes: Map<number, string>, clearAll: boolean) {
    const previous = pendingKeyColors.current;
    const merged = clearAll ? new Map<number, string>() : new Map(previous?.changes);
    for (const [index, color] of changes) merged.set(index, color);
    pendingKeyColors.current = { changes: merged, clearAll: clearAll || !!previous?.clearAll };
    useProfileStore.getState().setLightPending(true);
    setBusy(t("light.writeKeyColors"));
    void flushPendingKeyColors();
  }

  async function flushPendingKeyColors() {
    if (writingKeyColors.current || applyingLight.current || writingSleep.current || pendingLight.current
      || !pendingKeyColors.current) return;
    const pending = pendingKeyColors.current;
    pendingKeyColors.current = null;
    writingKeyColors.current = true;
    setBusy(t("light.writeKeyColors"));
    try {
      await writeKeyColors(pending.changes, pending.clearAll);
    } finally {
      writingKeyColors.current = false;
      continuePendingWrites();
    }
  }

  async function writeKeyColors(changes: Map<number, string>, clearAll: boolean) {
    try {
      let next: number[];
      if (storage === "profile") {
        const shadow = useProfileStore.getState().deviceShadow?.profileBytes;
        const bytes = new Array<number>(lighting.count * 3).fill(0);
        next = patchColors(lighting, bytes, keyColorsRef.current, false);
        if (!(await sendColors(id, next, shadow?.length === lighting.profileBytes ? shadow : undefined))) {
          throw new Error(t("common.writeFailed"));
        }
      } else {
        // Only modify the selected keys if the device exposes the table independently.
        const slot = storage === "page" ? await activeSlot(session) : lighting.area ?? 0;
        const bytes = storage === "page" ? await readColorPage(id, slot) : await readColorArea(id, slot);
        if (!bytes) throw new Error(t("light.readFailed"));
        next = patchColors(lighting, bytes, changes, clearAll);
        if (storage === "page") {
          await writeColorPage(id, next, slot);
        } else if (!(await writeColorArea(id, slot, next))) {
          throw new Error(t("common.writeFailed"));
        }
      }
      await useProfileStore.getState().recordKeyColorsChange(session, next);
      const current = latestLight.current;
      if (storage === "zone" && current && current.effect !== customMode && !pendingLight.current) {
        const active = { ...current, effect: customMode };
        latestLight.current = active;
        setLight(active);
        if (!(await applyLight(active))) throw new Error(t("common.writeFailed"));
      }
      setLocalMsg(t("light.keyColorsWritten"));
    } catch (e) {
      setLocalMsg(e instanceof Error ? e.message : String(e));
    }
  }

  const layoutEffects = getLightingEffects(profile);
  const effectList: number[] = layoutEffects?.map((entry) => entry.value) ?? lighting.effects;
  const effectLabel = (value: number): string =>
    layoutEffects?.find((entry) => entry.value === value)?.name
    ?? lighting.labels?.[i18n.resolvedLanguage || i18n.language]?.[value]
    ?? lighting.labels?.en?.[value] ?? String(value);

  const notLoaded = light === null;
  const isCustomMode = !!light && (lighting.paintModes ?? [customMode]).includes(light.effect);

  useEffect(() => {
    if (!isCustomMode || keyColorsLoadedRef.current) return;
    const token = ++keyColorsReadTokenRef.current;
    const stale = () => token !== keyColorsReadTokenRef.current;
    setBusy(t("common.readFromDevice"));
    void readKeyColors(undefined, stale)
      .catch(() => {
        if (!stale()) setLocalMsg(t("light.readFailed"));
      })
      .finally(() => {
        if (!stale() && !useProfileStore.getState().lightPending) setBusy("");
      });
    return () => {
      keyColorsReadTokenRef.current += 1;
    };
  }, [id, isCustomMode]);

  const effect = light?.effect;
  const entry = layoutEffects?.find((e) => e.value === effect);
  const hideEditControls = offMode != null && effect === offMode;
  const showBrightness = !hideEditControls && !lighting.hideBrightness?.includes(effect) && entry?.brightness !== false;
  const showSpeed = !hideEditControls && !lighting.hideSpeed?.includes(effect) && entry?.speed !== false;
  const directionPills: { value: number; key: string }[] =
    (effect != null && lighting.directionOptions?.[effect])
    || (lighting.directions?.[entry?.direction ?? ""] ?? []).map((key: string, value: number) => ({ value, key }));
  const showDirection = !hideEditControls && directionPills.length > 0;
  const showMulticolor = lighting.multicolor && entry?.color === true;
  const showColorPicker = !hideEditControls && !lighting.hideColor?.includes(effect)
    && !isCustomMode && entry?.color !== false;
  const showFullColor = storage === "zone" && !!light && !isCustomMode;
  const pickerDisabled = showMulticolor && light?.singleColor === false;
  const showMixing = lighting.mixColor != null && !!light;

  function toggleBacklight(on: boolean) {
    const firstOn = effectList.find((v) => v !== offMode);
    const restored = lastNonOffEffect.current ?? firstOn;
    if (on && (restored === undefined || restored === offMode)) return;
    queueLightChange({ effect: on ? restored : offMode }, true);
  }

  function defaultEntry(index: number) {
    const { entrySize } = profile.capabilities.keymap;
    if (!defaultTable || index < 0 || defaultTable.length < entrySize * (index + 1)) return null;
    const raw = actionNumber(getCatalog(profile), defaultTable.slice(index * entrySize, (index + 1) * entrySize));
    return { ...decodeAction(getCatalog(profile), defaultTable, index * entrySize, entrySize), raw };
  }

  function keycapName(k: NormalizedKey): string | undefined {
    const e = defaultEntry(k.index);
    const fromTable = e ? osModifierEntryLabel(e, macMode) : undefined;
    if (fromTable !== undefined) return fromTable;
    if (macMode && e) {
      const spec = macKeycapSpec(e, e.kind === "normal" ? usageLabel(e.usage) : undefined, profile);
      if (spec) return spec.trail ?? "";
    }
    return osModifierLabel(k.name, macMode);
  }

  function keycapMacIcon(k: NormalizedKey): ReactNode {
    if (!macMode) return undefined;
    const e = defaultEntry(k.index);
    const modifierIcon = (e && osModifierEntryIcon(e)) || macModifierIcon(k.name);
    if (modifierIcon) {
      const Icon = MAC_ICON_COMPONENTS[modifierIcon];
      return <Icon size={11} weight="bold" />;
    }
    if (e) {
      const spec = macKeycapSpec(e, e.kind === "normal" ? usageLabel(e.usage) : undefined, profile);
      if (spec) {
        return spec.icons.map((name, i) => {
          const Icon = MAC_ICON_COMPONENTS[name];
          return <Icon key={`${name}-${i}`} size={11} weight="bold" />;
        });
      }
    }
    return undefined;
  }

  const pickerBody = (
    <>
      <ColorPickerCanvas />
      <div {...stylex.props(styles.pickerRow)}>
        <ColorPickerEyeDropper title={t("common.eyedropper")} />
        <ColorPickerSliderHue />
      </div>
      <ColorPickerTabs />
    </>
  );

  return (
    <ScrollArea>
      <div {...stylex.props(panelStyles.page)}>
        <div {...stylex.props(panelStyles.card)}>
          <div {...stylex.props(panelStyles.row)}>
            {lighting.backlightSwitch && (
              <label {...stylex.props(panelStyles.row)}>
                <Switch
                  checked={(light?.effect ?? offMode) !== offMode}
                  disabled={notLoaded}
                  onCheckedChange={toggleBacklight}
                />
                <span {...stylex.props(panelStyles.label)}>{t("light.backlight")}</span>
              </label>
            )}
            {lighting.powerOn != null && (
              <label {...stylex.props(panelStyles.row)}>
                <Switch
                  checked={(light?.power ?? lighting.powerOn) === lighting.powerOn}
                  disabled={notLoaded}
                  onCheckedChange={(v) => queueLightChange({ power: v ? lighting.powerOn : lighting.powerOff }, true)}
                />
                <span {...stylex.props(panelStyles.label)}>{t("light.power")}</span>
              </label>
            )}
            <span {...stylex.props(panelStyles.label)}>{t("light.effect")}</span>
            <SelectBox
              value={String(light?.effect ?? "")}
              options={effectList.map((e) => ({
                value: String(e),
                label: effectLabel(e),
              }))}
              onChange={(v) => {
                const effect = Number(v);

                queueLightChange({ effect, ...lighting.defaults?.[effect] }, true);
              }}
              disabled={notLoaded}
            />
            {!hideEditControls && (
              <>
                {showBrightness && (
                  <>
                    <span {...stylex.props(panelStyles.label)}>{t("light.brightness")}</span>
                    <Slider
                      min={lighting.brightness.min}
                      max={lighting.brightness.max}
                      value={(light?.brightness ?? 0) + (lighting.brightness.displayOffset ?? 0)}
                      disabled={notLoaded}
                      onChange={(v) => queueLightChange({ brightness: v - (lighting.brightness.displayOffset ?? 0) })}
                      onCommit={commitLightChange} />
                  </>
                )}
                {showSpeed && (
                  <>
                    <span {...stylex.props(panelStyles.label)}>{t("light.speed")}</span>
                    <Slider
                      min={lighting.speed.min}
                      max={lighting.speed.max}
                      value={(light?.speed ?? 0) + (lighting.speed.displayOffset ?? 0)}
                      disabled={notLoaded}
                      onChange={(v) => queueLightChange({ speed: v - (lighting.speed.displayOffset ?? 0) })}
                      onCommit={commitLightChange} />
                  </>
                )}
                {showDirection && directionPills && (
                  <>
                    <span {...stylex.props(panelStyles.label)}>{t("light.direction")}</span>
                    <span {...stylex.props(panelStyles.row)}>
                      {directionPills.map((pill) => (
                        <Button
                          key={pill.value}
                          size="sm"
                          variant={(light?.direction ?? 0) === pill.value ? "primary" : "secondary"}
                          disabled={notLoaded}
                          onClick={() => queueLightChange({ direction: pill.value })}>
                          {t(pill.key)}
                        </Button>
                      ))}
                    </span>
                  </>
                )}
                {lighting.sleepMinutes && sleep && (
                  <>
                    <span {...stylex.props(panelStyles.label)}>
                      {t("devicePanel.sleepTime")}
                      {sleepShown !== null &&
                        ` · ${sleepShown > 0 ? t("devicePanel.sleepMinutes", { m: sleepShown }) : t("devicePanel.noSleep")}`}
                    </span>
                    <Slider
                      min={sleep.minMinutes}
                      max={sleep.maxMinutes}
                      step={sleep.stepMinutes}
                      value={sleepShown ?? 0}
                      disabled={notLoaded || sleepShown === null || !!busy}
                      onChange={(v) => setSleepDraft(v)}
                      onCommit={(v) => void applySleep(v)}
                    />
                  </>
                )}
              </>
            )}
            {showColorPicker && (
              <>
                {showMulticolor && (
                  <label {...stylex.props(panelStyles.row)}>
                    <Switch
                      checked={light?.singleColor === false}
                      onCheckedChange={(v) => queueLightChange({ singleColor: !v })}
                    />
                    <span {...stylex.props(panelStyles.label)}>{t("light.multicolor")}</span>
                  </label>
                )}
                {showFullColor && (
                  <label {...stylex.props(panelStyles.row)}>
                    <Switch
                      checked={light?.fullColor === true}
                      disabled={notLoaded}
                      onCheckedChange={(v) => queueLightChange({ fullColor: v })}
                    />
                    <span {...stylex.props(panelStyles.label)}>{t("light.fullColor")}</span>
                  </label>
                )}
                <span {...stylex.props(panelStyles.label)}>
                  {t(storage === "zone" ? "light.fgColor" : "light.color")}
                </span>
                <span {...stylex.props(pickerDisabled && styles.disabledPicker)}>
                  <ColorPickerPopover
                    value={light?.color ?? "#ff0000"}
                    disabled={notLoaded || pickerDisabled}
                    onChange={(hex) =>
                      queueLightChange(storage === "zone" ? { color: hex } : { color: hex, singleColor: true })}
                    onCommit={commitLightChange}>
                    {pickerBody}
                  </ColorPickerPopover>
                </span>
                {showFullColor && (
                  <>
                    <span {...stylex.props(panelStyles.label)}>{t("light.bgColor")}</span>
                    <ColorPickerPopover
                      value={light?.bg ? rgbHex(light.bg[0], light.bg[1], light.bg[2]) : "#000000"}
                      disabled={notLoaded}
                      onChange={(hex) => queueLightChange({ bg: hexToRgb(hex) })}
                      onCommit={commitLightChange}>
                      {pickerBody}
                    </ColorPickerPopover>
                  </>
                )}
                {showMixing && (
                  <label {...stylex.props(panelStyles.row)}>
                    <Switch
                      checked={light?.mixing ?? false}
                      onCheckedChange={(v) => queueLightChange({ mixing: v })}
                    />
                    <span {...stylex.props(panelStyles.label)}>{t("light.mixing")}</span>
                  </label>
                )}
              </>
            )}
            <Button onClick={() => void loadAll()} disabled={!currentProfile || !!busy}>
              {t("common.readFromDevice")}
            </Button>
          </div>

          {notLoaded && (
            <div {...stylex.props(panelStyles.row)}>
              <Hint>{t("light.notLoadedHint")}</Hint>
            </div>
          )}
          {isCustomMode && (
            <div {...stylex.props(panelStyles.row)}>
              <span {...stylex.props(panelStyles.label)}>{t("light.paintMode")}</span>
              <span title={t("light.paintHint")}>
                <ColorPickerPopover value={paintColor} onChange={setPaintColor}>
                  {pickerBody}
                </ColorPickerPopover>
              </span>
              <Button onClick={clearKeyColors}>{t("light.clearCanvas")}</Button>
            </div>
          )}

          <div {...stylex.props(panelStyles.row)}>
            {busy && <Busy>{busy}</Busy>}
            {localMsg && <Hint>{localMsg}</Hint>}
          </div>
        </div>

        <KeyboardView
          layout={layout}
          profileId={session.profile.id}
          keyColor={(k) => isCustomMode ? keyColors.get(k.index) : undefined}
          keyLabel={keycapName}
          keyIcon={keycapMacIcon}

          onKeyClick={isCustomMode ? paintKey : undefined}
        />
      </div>
    </ScrollArea>
  );
}
