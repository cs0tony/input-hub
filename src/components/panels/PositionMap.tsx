import { useProfileBusy } from "./useProfileBusy";
import * as stylex from "@stylexjs/stylex";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { type ConnectResult } from "../../api/device";
import { decodeAction, getCatalog } from "../../keycatalog";
import { usageLabel } from "../../keycodes";
import { getLayout, type NormalizedKey } from "../../layouts";
import { OS_WIN } from "../../profileApply";
import { activeSlot, readPositionLayer } from "../../store/profileDevice";
import { useProfileStore } from "../../store/profileStore";
import { vars } from "../../theme/tokens.stylex";
import KeyboardView from "../KeyboardView";
import Button from "../ui/Button";
import ScrollArea from "../ui/ScrollArea";
import { Busy, Hint, panelStyles } from "../ui/bits";

const styles = stylex.create({
  // 只读徽标：仅图标不配文字（避免新增 13 语言翻译键），完整解释放原生 title 悬停
  lockBadge: {
    display: "inline-flex",
    alignItems: "center",
    color: vars.colorFgDim,
  },
});

function rawKeyValue(value: number[]): string {
  return `0x${value.map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

export default function PositionMap({ session }: { session: ConnectResult }) {
  const { t } = useTranslation();
  const id = session.sessionId;
  const layout = useMemo(() => getLayout(session.profile), [session.profile]);
  const { layers, entrySize } = session.profile.capabilities.keymap;
  const catalog = getCatalog(session.profile);
  const expected = session.profile.capabilities.keymap.layerBytes;
  // Firmware positions need not be contiguous. Unknown composite records stay visible in hex.
  function keyAt(bytes: number[] | undefined, position: number) {
    return bytes?.slice(position * entrySize, (position + 1) * entrySize);
  }
  function keyLabel(bytes: number[], fallback: string, disabled: string) {
    const entry = decodeAction(catalog, bytes, 0, entrySize);
    return entry.kind !== "normal" ? fallback : entry.usage === 0 ? disabled : usageLabel(entry.usage);
  }
  const [layer, setLayer] = useState(0);
  const slot = useProfileStore((s) => s.sessionId === id && s.loaded && !s.busy && s.currentProfile
    ? s.deviceSlotIndex : null);
  const data = useProfileStore((s) => slot !== null && s.sessionId === id && s.deviceSlotIndex === slot
    ? s.currentProfile?.layers.find((l) => l.os === OS_WIN && l.layer === layer && l.data.length === expected)?.data
    : undefined);
  const request = useRef(0);
  const [selected, setSelected] = useState<NormalizedKey | null>(null);
  const [busy, setBusy] = useState(false);
  useProfileBusy(!!busy);
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    if (slot === null || !layout?.keys.length) return;
    const seq = ++request.current;
    const revision = useProfileStore.getState().revision;
    const active = () => {
      const s = useProfileStore.getState();
      return seq === request.current && s.sessionId === id && s.deviceSlotIndex === slot
        && s.revision === revision && s.loaded && !s.busy;
    };
    setMessage("");
    setBusy(true);
    let saving = false;
    try {
      // 整层分批读，期间键盘也可能自行切槽。两端均确认原槽后才替换本地层。
      if (await activeSlot(session) !== slot) throw new Error(t("common.readFailed"));
      if (!active()) return;
      const bytes = await readPositionLayer(session, layer);
      if (!active()) return;
      if (bytes?.length !== expected || await activeSlot(session) !== slot) {
        throw new Error(t("common.readFailed"));
      }
      if (!active()) return;
      saving = true;
      await useProfileStore.getState().recordPositionLayer(session, slot, layer, bytes);
      if (active()) setMessage(t("keymap.readDone", { count: layout.keys.length }));
    } catch (error) {
      if (active()) setMessage(saving ? String(error) : t("common.readFailed"));
    } finally {
      if (seq === request.current) setBusy(false);
    }
  }, [id, slot, session, layer, layout, expected, t]);

  useEffect(() => {
    setMessage("");
    setBusy(false);
    setSelected(null);
    return () => { request.current++; };
  }, [refresh]);

  // 已有整层时只展示当前配置；初次缺层或手动刷新才发起实读。
  useEffect(() => {
    if (!data) void refresh();
  }, [data, refresh]);

  const selectedValue = selected ? keyAt(data, selected.index) : undefined;

  return (
    <ScrollArea>
      <div {...stylex.props(panelStyles.page)}>
        <div {...stylex.props(panelStyles.card)}>
          <div {...stylex.props(panelStyles.row)}>
            {layers.map((_, value) => (
              <Button
                key={value}
                variant={layer === value ? "primary" : "secondary"}
                size="sm"
                onClick={() => {
                  setLayer(value);
                  setSelected(null);
                }}
              >
                {value === 0 ? t("positionKeymap.defaultLayer") : `Fn${value}`}
              </Button>
            ))}
            <Button size="sm" disabled={busy || slot === null || !expected} onClick={() => void refresh()}>
              {t("keymap.readKeymap")}
            </Button>
            <span {...stylex.props(styles.lockBadge)} title={t("positionKeymap.readOnly")}>
              <Lock size={12} />
            </span>
            {busy && <Busy>{t("keymap.read")}</Busy>}
            {message && <Hint>{message}</Hint>}
          </div>
          {selected && (
            <div {...stylex.props(panelStyles.row)}>
              <span {...stylex.props(panelStyles.value)}>{selected.name}</span>
              <Hint>
                {t("positionKeymap.position", { position: selected.index })}
                {selectedValue && ` · ${keyLabel(selectedValue, selected.name, t("keymap.disabledKey"))} · ${rawKeyValue(selectedValue)}`}
              </Hint>
            </div>
          )}
        </div>

        <KeyboardView
          layout={layout}
          profileId={session.profile.id}
          selectedKey={selected?.index ?? null}
          keyLabel={(key) => {
            const value = keyAt(data, key.index);
            return value ? keyLabel(value, key.name, t("keymap.disabledKey")) : undefined;
          }}
          onKeyClick={setSelected}
        />
      </div>
    </ScrollArea>
  );
}
