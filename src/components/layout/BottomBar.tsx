import * as stylex from "@stylexjs/stylex";
import { Check, ChevronDown, ChevronLeft } from "lucide-react";
import { readSlotNames, writeSlotName } from "../../api/device";

import { PromptDialog } from "../ui/Dialog";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../store/appStore";
import { useProfileStore } from "../../store/profileStore";
import { vars } from "../../theme/tokens.stylex";

// 始终编辑当前配置。来源预设只标明上次应用的来源，仍可再次应用。
const styles = stylex.create({
  bar: {
    display: "flex",
    alignItems: "center",
    gap: 14,
    height: 56,
    flexShrink: 0,
    paddingInline: 16,
    backgroundColor: vars.colorBg,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: vars.colorBorder,
  },
  back: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    color: vars.colorFg,
    fontSize: 13,
    padding: "6px 12px 6px 6px",
    borderRadius: vars.radiusSm,
    ":hover": { backgroundColor: vars.colorBgHover, color: vars.colorAccent },
  },
  name: {
    fontSize: 13,
    fontWeight: 600,
    color: vars.colorFgDim,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  dropWrap: { position: "relative", minWidth: 0 },
  dropBtn: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    appearance: "none",
    border: "none",
    backgroundColor: "transparent",
    color: vars.colorFg,
    fontSize: 13,
    fontWeight: 600,
    padding: "6px 10px",
    borderRadius: vars.radiusSm,
    cursor: "pointer",
    maxWidth: 260,
    overflow: "hidden",
    ":hover": { backgroundColor: vars.colorBgHover, color: vars.colorAccent },
  },
  dropName: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  menu: {
    position: "absolute",
    top: "calc(100% + 6px)",
    left: 0,
    zIndex: 95,
    minWidth: 220,
    width: "max-content",
    maxWidth: 360,
    maxHeight: 320,
    overflowY: "auto",
    backgroundColor: vars.colorBgPanel,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
    borderRadius: vars.radiusSm,
    padding: 4,
    boxShadow: "0 8px 24px rgba(0, 0, 0, 0.35)",
  },
  menuItem: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    appearance: "none",
    border: "none",
    width: "100%",
    textAlign: "left",
    backgroundColor: "transparent",
    color: vars.colorFg,
    fontSize: 13,
    padding: "7px 10px",
    borderRadius: vars.radiusSm,
    cursor: "pointer",
    ":hover": { backgroundColor: vars.colorBgHover },
  },
  itemActive: { color: vars.colorAccent, fontWeight: 600 },
  itemCurrent: { backgroundColor: vars.colorBgHover },
  itemSource: { backgroundColor: vars.colorBgRaised, fontWeight: 600 },
  sourceBadge: {
    marginInlineStart: "auto",
    flexShrink: 0,
    fontSize: 11,
    color: vars.colorAccent,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorAccent,
    borderRadius: vars.radiusPill,
    padding: "2px 8px",
  },
  itemName: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  itemBadge: { fontSize: 11, color: vars.colorFgDim, flexShrink: 0 },
  sep: { height: 1, backgroundColor: vars.colorBorder, margin: "4px 2px" },
  statusBusy: { fontSize: 12, color: vars.colorFgDim },
  statusError: { fontSize: 12, color: vars.colorDanger },
  // 系统模式以设备最后一次确认的 Profile 为准。
  deviceOsChip: (mismatch: boolean) => ({
    display: "inline-flex",
    alignItems: "center",
    flexShrink: 0,
    padding: "2px 8px",
    fontSize: 11,
    fontWeight: 600,
    borderRadius: vars.radiusPill,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: mismatch ? vars.colorWarning : vars.colorBorder,
    color: mismatch ? vars.colorWarning : vars.colorFgDim,
    backgroundColor: "transparent",
    cursor: "default",
    whiteSpace: "pre",
  }),
});

export default function BottomBar() {
  const { t } = useTranslation();
  const session = useAppStore((s) => s.session);
  const setTab = useAppStore((s) => s.setTab);
  const disconnect = useAppStore((s) => s.disconnect);
  const profiles = useProfileStore((s) => s.profiles);
  const sourcePresetId = useProfileStore((s) => s.sourcePresetId);
  const deviceSlotIndex = useProfileStore((s) => s.deviceSlotIndex);
  const deviceSlotNames = useProfileStore((s) => s.deviceSlotNames);
  const switchDeviceSlot = useProfileStore((s) => s.switchDeviceSlot);
  const setDeviceSlotName = useProfileStore((s) => s.setDeviceSlotName);
  const busy = useProfileStore((s) => s.busy);
  const error = useProfileStore((s) => s.error);
  const lightPending = useProfileStore((s) => s.lightPending);
  const requestSwitch = useProfileStore((s) => s.requestSwitch);
  const deviceShadow = useProfileStore((s) => s.deviceShadow);
  const currentOs = useProfileStore((s) => s.currentProfile?.osMode);
  const [open, setOpen] = useState(false);
  const [renameSlot, setRenameSlot] = useState(false);
  const [slotNameInput, setSlotNameInput] = useState("");
  const [slotError, setSlotError] = useState("");
  const [renamingSlot, setRenamingSlot] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  if (!session) return null;

  const systems = session.profile.capabilities.keymap.systems;
  const displayedOs = deviceShadow?.osMode ?? null;
  const systemName = displayedOs === null ? null : systems[displayedOs];

  const useBoardSlots = session.profile.capabilities.slotNames === true;
  const currentName = useBoardSlots
    ? deviceSlotIndex === null
      ? t("profile.deviceSlots")
      : deviceSlotNames[deviceSlotIndex] || t("profile.deviceSlot", { n: deviceSlotIndex + 1 })
    : t("profile.currentName");

  const pick = async (id: string) => {
    setOpen(false);
    await requestSwitch(session, id);
  };

  const renameDeviceSlot = async () => {
    if (deviceSlotIndex === null) return;
    const name = slotNameInput.trim();
    const byteLength = new TextEncoder().encode(name).length;
    if (!name || byteLength > session.profile.capabilities.slotNameBytes) {
      setSlotError(t("profile.slotNameInvalid", { max: session.profile.capabilities.slotNameBytes }));
      return;
    }
    setRenamingSlot(true);
    try {
      if (!(await writeSlotName(session.sessionId, deviceSlotIndex, name)))
        throw new Error(t("common.writeFailed"));
      const names = await readSlotNames(session.sessionId);
      if (!names || names[deviceSlotIndex] !== name) throw new Error(t("common.writeFailed"));
      setDeviceSlotName(deviceSlotIndex, name);
      setRenameSlot(false);
      setSlotError("");
    } catch (e) {
      setSlotError(String(e));
    } finally {
      setRenamingSlot(false);
    }
  };

  return (
    <nav {...stylex.props(styles.bar)}>
      <button
        {...stylex.props(styles.back)}
        onClick={() => void disconnect()}
        disabled={!!busy || lightPending}
        title={t("nav.back")}
      >
        <ChevronLeft size={17} />
        {t("nav.back")}
      </button>
      <span {...stylex.props(styles.name)}>{session.profile.name}</span>
      {!useBoardSlots && session.profile.slots > 1 && deviceSlotIndex !== null && (
        <span {...stylex.props(styles.itemBadge)}>{t("profile.deviceSlot", { n: deviceSlotIndex + 1 })}</span>
      )}
      <div {...stylex.props(styles.dropWrap)} ref={wrapRef}>
        <button
          {...stylex.props(styles.dropBtn)}
          data-no-drag
          disabled={!!busy || lightPending}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          title={useBoardSlots ? t("profile.deviceSlots") : t("profile.switchTip")}
        >
          <span {...stylex.props(styles.dropName)}>{currentName}</span>
          <ChevronDown size={14} />
        </button>
        {open && (
          <div {...stylex.props(styles.menu)} data-no-drag>
            {useBoardSlots ? (
              <>
                {Array.from({ length: session.profile.slots }, (_, index) => index).map((index) => (
                  <button
                    key={index}
                    {...stylex.props(styles.menuItem, deviceSlotIndex === index && styles.itemActive)}
                    onClick={() => {
                      setOpen(false);
                      void switchDeviceSlot(session, index);
                    }}
                  >
                    {deviceSlotNames[index] || t("profile.deviceSlot", { n: index + 1 })}
                  </button>
                ))}
                <div {...stylex.props(styles.sep)} />
                <button
                  {...stylex.props(styles.menuItem)}
                  disabled={deviceSlotIndex === null}
                  onClick={() => {
                    setOpen(false);
                    setSlotNameInput(deviceSlotNames[deviceSlotIndex ?? 0] || "");
                    setSlotError("");
                    setRenameSlot(true);
                  }}
                >
                  {t("profile.renameDeviceSlot")}
                </button>
              </>
            ) : (
              <>
                <button
                  {...stylex.props(styles.menuItem, styles.itemActive, styles.itemCurrent)}
                  aria-current="true"
                  onClick={() => setOpen(false)}
                >
                  <Check size={15} aria-hidden="true" />
                  {currentName}
                </button>
                {profiles.length > 0 && <div {...stylex.props(styles.sep)} />}
                {profiles.map((p) => (
                  <button
                    key={p.id}
                    {...stylex.props(styles.menuItem, sourcePresetId === p.id && styles.itemSource)}
                    onClick={() => void pick(p.id)}
                    title={p.name}
                  >
                    <span {...stylex.props(styles.itemName)}>{p.name}</span>
                    {sourcePresetId === p.id && (
                      <span {...stylex.props(styles.sourceBadge)}>{t("profile.sourcePreset")}</span>
                    )}
                  </button>
                ))}
              </>
            )}
            <div {...stylex.props(styles.sep)} />
            <button
              {...stylex.props(styles.menuItem)}
              onClick={() => {
                setOpen(false);
                setTab("profiles");
              }}
            >
              {useBoardSlots ? t("profile.exportCurrent") : t("profile.manage")}
            </button>
          </div>
        )}
      </div>
      {systems.length > 1 && systemName && (
        <span
          {...stylex.props(styles.deviceOsChip(currentOs != null && currentOs !== displayedOs))}
          title={t("kb.deviceRealOsTip")}
        >
          {systemName === "macos" ? "macOS" : systemName === "windows" ? "⊞ Windows" : systemName}
        </span>
      )}
      {(busy || lightPending) && <span {...stylex.props(styles.statusBusy)}>{busy || t("kb.applying")}</span>}
      {error && (
        <span role="alert" {...stylex.props(styles.statusError)}>
          {error}
        </span>
      )}
      <PromptDialog
        open={renameSlot}
        onOpenChange={(open) => !open && !renamingSlot && setRenameSlot(false)}
        title={t("profile.renameDeviceSlot")}
        byteLimit={session.profile.capabilities.slotNameBytes}
        value={slotNameInput}
        onValueChange={(v) => {
          setSlotNameInput(v);
          setSlotError("");
        }}
        error={slotError}
        confirmLabel={t("common.confirm")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => void renameDeviceSlot()}
        busy={renamingSlot}
      />
    </nav>
  );
}
