import * as stylex from "@stylexjs/stylex";
import { join } from "@tauri-apps/api/path";
import { save } from "@tauri-apps/plugin-dialog";
import { Check } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  profileKey,
  profilesDownloadDir,
  profilesExportOfficial,
  profilesNew,
  profilesSave,
  type StoredProfile,
} from "../../api/profiles";
import { getDeviceImage } from "../../deviceImages";
import Button from "../ui/Button";
import { Dialog, dialogStyles } from "../ui/Dialog";
import { Busy } from "../ui/bits";
import { CURRENT_ID, useProfileStore } from "../../store/profileStore";
import type { ConnectResult } from "../../api/device";
import { exportDocument, importDocument, hasLayers } from "../../profileExchange";
import { useAppStore } from "../../store/appStore";
import { vars } from "../../theme/tokens.stylex";

// 当前配置只提供导出和另存为。预设独立管理，来源标记不表示内容仍与当前配置相同。
const styles = stylex.create({
  root: { display: "flex", flexDirection: "column", flexGrow: 1, minHeight: 0, gap: 12, padding: 16 },
  list: { display: "flex", flexDirection: "column", gap: 6, overflowY: "auto", flexGrow: 1, minHeight: 0 },
  item: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "10px 12px",
    borderRadius: vars.radiusSm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
  },
  current: { borderColor: vars.colorAccent, backgroundColor: vars.colorBgHover, color: vars.colorAccent },
  currentName: { color: vars.colorAccent, fontWeight: 600 },
  source: { borderColor: vars.colorBorderStrong, backgroundColor: vars.colorBgRaised },
  itemName: {
    flexGrow: 1,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontSize: 13,
    color: vars.colorFg,
  },
  sourceBadge: {
    fontSize: 11,
    fontWeight: 600,
    color: vars.colorAccent,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorAccent,
    borderRadius: vars.radiusPill,
    padding: "2px 8px",
    flexShrink: 0,
  },
  row: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" },
  thumb: { width: 64, height: 30, objectFit: "contain", objectPosition: "left center", flexShrink: 0 },
  notice: (error: boolean) => ({ fontSize: 13, color: error ? vars.colorDanger : vars.colorFg }),
});

export default function ProfileManagerPanel({ session }: { session: ConnectResult }) {
  const { t } = useTranslation();
  const setTab = useAppStore((s) => s.setTab);
  const setMessage = useAppStore((s) => s.setMessage);
  const profiles = useProfileStore((s) => s.profiles);
  const currentProfile = useProfileStore((s) => s.currentProfile);
  const sourcePresetId = useProfileStore((s) => s.sourcePresetId);
  const busy = useProfileStore((s) => s.busy);
  const error = useProfileStore((s) => s.error);
  const requestSwitch = useProfileStore((s) => s.requestSwitch);
  const createFromCurrent = useProfileStore((s) => s.createFromCurrent);
  const removeFromStore = useProfileStore((s) => s.removeFromStore);
  const [nameDialog, setNameDialog] = useState<
    { mode: "new"; value: string } | { mode: "rename"; value: string; profileId: string } | null
  >(null);
  const [nameBusy, setNameBusy] = useState(false);
  const [nameSubmitError, setNameSubmitError] = useState("");
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [unverifiedImport, setUnverifiedImport] = useState<StoredProfile | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const device = session.profile;
  const image = getDeviceImage(device.id);
  const readOnly = !device.capabilities.profile.apply;
  const exchange = device.capabilities.exchange;
  const missingLayers = readOnly && (!currentProfile || !hasLayers(device, currentProfile));
  const actionBusy = !!busy || nameBusy || exportingId !== null || deletingId !== null || importing;
  const enteredName = nameDialog?.value.trim() ?? "";
  const nameExists =
    !!enteredName &&
    profiles.some(
      (p) => p.name === enteredName && (nameDialog?.mode !== "rename" || p.id !== nameDialog.profileId),
    );

  async function applyAndBack(id: string) {
    setNotice(null);
    if (await requestSwitch(session, id)) setTab(device.capabilities.lighting ? "light" : "keymap");
  }

  async function latestProfile(id: string) {
    if (!(await useProfileStore.getState().flushEdits())) {
      throw new Error(useProfileStore.getState().error || t("common.writeFailed"));
    }
    const state = useProfileStore.getState();
    if (useAppStore.getState().session?.sessionId !== session.sessionId) return null;
    if (id === CURRENT_ID) {
      return state.currentProfile && { ...state.currentProfile, name: t("profile.currentName") };
    }
    return state.profiles.find((p) => p.id === id);
  }

  function openCreateDialog() {
    setNotice(null);
    setNameSubmitError("");
    const base = t("profile.newDefaultName");
    let name = base;
    let suffix = 2;
    while (profiles.some((p) => p.name === name)) name = `${base} ${suffix++}`;
    setNameDialog({ mode: "new", value: name });
  }

  async function submitNameDialog() {
    if (!nameDialog || !enteredName || nameExists || nameBusy) return;
    setNameBusy(true);
    setNameSubmitError("");
    try {
      if (nameDialog.mode === "new") {
        const created = await createFromCurrent(session, enteredName);
        if (!created) {
          const text = t("profile.createFailed");
          setNameSubmitError(text);
          setNotice({ text, error: true });
          setMessage(text);
          return;
        }
        setNotice({ text: t("profile.created", { name: enteredName }), error: false });
      } else {
        const profile = await latestProfile(nameDialog.profileId);
        if (!profile) return;
        if (profile.name !== enteredName) {
          await profilesSave(profileKey(session.profile), { ...profile, name: enteredName });
          await useProfileStore.getState().reload(session);
          const text = t("profile.renamed", { name: enteredName });
          setNotice({ text, error: false });
          setMessage(text);
        }
      }
      setNameDialog(null);
    } catch (error) {
      setNameSubmitError(`${error}`);
      setNotice({ text: `${error}`, error: true });
      setMessage(`${error}`);
    } finally {
      setNameBusy(false);
    }
  }

  async function exportProfile(id: string, idx: number) {
    if (exportingId !== null) return;
    setNotice(null);
    setExportingId(id);
    try {
      const p = await latestProfile(id);
      if (!p) return;
      if (readOnly && !hasLayers(device, p)) throw new Error(t("profile.incompleteLayers"));
      const { content, extension, official } = exportDocument(device, p, idx);
      const fileName = `${p.name.replace(/[\\/:*?"<>|]/g, "_").trim() || "profile"}.${extension}`;
      let defaultPath = fileName;
      try {
        defaultPath = await join(await profilesDownloadDir(), fileName);
      } catch {
        /* 下载目录不可用时让系统对话框选择默认目录 */
      }
      const selected = await save({
        title: t("kb.export"),
        defaultPath,
        filters: [{ name: official ? exchange.name : "Input Hub JSON", extensions: [extension] }],
      });
      if (selected === null) return;
      const dest = selected.toLowerCase().endsWith(`.${extension}`) ? selected : `${selected}.${extension}`;
      await profilesExportOfficial(dest, JSON.stringify(content, null, 2));
      const text = `${t("kb.exported", { dest })}${
        exchange && !official
          ? ` · ${t("profile.projectExportFallback")}`
          : ""
      }`;
      setNotice({ text, error: false });
      setMessage(text);
    } catch (error) {
      setNotice({ text: `${error}`, error: true });
      setMessage(`${error}`);
    } finally {
      setExportingId(null);
    }
  }

  async function deleteProfile(profile: StoredProfile) {
    if (deletingId !== null) return;
    setNotice(null);
    setDeletingId(profile.id);
    try {
      await removeFromStore(session, profile.id);
    } catch (error) {
      setNotice({ text: `${error}`, error: true });
    } finally {
      setDeletingId(null);
    }
  }

  async function saveImportedProfile(p: StoredProfile) {
    const fresh = await profilesNew(p.name, p.osMode);
    await profilesSave(profileKey(session.profile), { ...p, id: fresh.id, updatedMs: fresh.updatedMs });
    await useProfileStore.getState().reload(session);
    const text = t("profile.imported", { name: p.name });
    setNotice({ text, error: false });
    setMessage(text);
  }

  async function importProfile(file: File) {
    setNotice(null);
    setImporting(true);
    try {
      const obj: unknown = JSON.parse(await file.text());
      const { p, modelUnverified } = importDocument(device, obj);
      if (modelUnverified) setUnverifiedImport(p);
      else await saveImportedProfile(p);
    } catch (e) {
      setNotice({ text: `${e}`, error: true });
      setMessage(`${e}`);
    } finally {
      setImporting(false);
    }
  }

  async function confirmUnverifiedImport() {
    if (!unverifiedImport || importing) return;
    setImporting(true);
    try {
      await saveImportedProfile(unverifiedImport);
      setUnverifiedImport(null);
    } catch (e) {
      setNotice({ text: `${e}`, error: true });
      setMessage(`${e}`);
    } finally {
      setImporting(false);
    }
  }

  return (
    <div {...stylex.props(styles.root)}>
      {busy && <Busy>{busy}</Busy>}
      {!readOnly && (
        <div {...stylex.props(styles.row)}>
          <Button size="sm" onClick={openCreateDialog} disabled={actionBusy || !currentProfile}>
            {t("profile.saveAs")}
          </Button>
          <Button size="sm" onClick={() => fileRef.current?.click()} disabled={actionBusy}>
            {t("kb.import")}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept={exchange ? `.${exchange.extension},.json,application/json` : ".json,application/json"}
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importProfile(f);
              e.target.value = "";
            }}
          />
        </div>
      )}
      {!notice && error && (
        <div {...stylex.props(styles.notice(true))} role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div {...stylex.props(styles.notice(notice.error))} role={notice.error ? "alert" : "status"}>
          {notice.text}
        </div>
      )}

      <div {...stylex.props(styles.list)} title={readOnly ? undefined : t("profile.manageHint")}>
        <div {...stylex.props(styles.item, styles.current)} aria-current="true">
          {image && <img {...stylex.props(styles.thumb)} src={image} alt="" />}
          <Check size={15} aria-hidden="true" />
          <span {...stylex.props(styles.itemName, styles.currentName)}>{t("profile.currentName")}</span>
          <Button
            size="sm"
            onClick={() => void exportProfile(CURRENT_ID, 0)}
            disabled={actionBusy || !currentProfile || missingLayers}
          >
            {t("kb.export")}
          </Button>
        </div>
        {missingLayers && !busy && (
          <div {...stylex.props(styles.notice(false))}>{t("profile.incompleteLayers")}</div>
        )}
        {!readOnly &&
          profiles.map((p, i) => (
            <div key={p.id} {...stylex.props(styles.item, sourcePresetId === p.id && styles.source)}>
              {image && <img {...stylex.props(styles.thumb)} src={image} alt="" />}
              <span {...stylex.props(styles.itemName)} title={p.name}>
                {p.name}
              </span>
              {sourcePresetId === p.id && (
                <span {...stylex.props(styles.sourceBadge)}>{t("profile.sourcePreset")}</span>
              )}
              <Button size="sm" onClick={() => void applyAndBack(p.id)} disabled={actionBusy}>
                {t("profile.applyBack")}
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setNotice(null);
                  setNameSubmitError("");
                  setNameDialog({ mode: "rename", value: p.name, profileId: p.id });
                }}
                disabled={actionBusy}
              >
                {t("kb.rename")}
              </Button>
              <Button size="sm" onClick={() => void exportProfile(p.id, i)} disabled={actionBusy}>
                {t("kb.export")}
              </Button>
              <Button variant="danger" size="sm" onClick={() => void deleteProfile(p)} disabled={actionBusy}>
                {t("kb.delete")}
              </Button>
            </div>
          ))}
      </div>

      <Dialog
        open={nameDialog !== null}
        onOpenChange={(open) => !open && !nameBusy && setNameDialog(null)}
        title={nameDialog?.mode === "rename" ? t("kb.rename") : t("profile.saveAs")}
        description={t("profile.namePrompt")}
        size="sm"
        dismissable={!nameBusy}
        footer={
          <>
            <Button onClick={() => setNameDialog(null)} disabled={nameBusy}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={() => void submitNameDialog()}
              disabled={nameBusy || !enteredName || nameExists}
            >
              {t("common.confirm")}
            </Button>
          </>
        }
      >
        <input
          {...stylex.props(dialogStyles.input)}
          autoFocus
          aria-label={t("macro.name")}
          value={nameDialog?.value ?? ""}
          onChange={(e) => {
            setNameSubmitError("");
            setNameDialog((current) => current && { ...current, value: e.target.value });
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submitNameDialog();
          }}
          disabled={nameBusy}
        />
        <div {...stylex.props(dialogStyles.error)} role="status">
          {!enteredName ? t("profile.nameRequired") : nameExists ? t("profile.nameExists") : nameSubmitError}
        </div>
      </Dialog>
      {/* 导入模型未校验时的确认；保存期间不可关闭，成功才由 confirmUnverifiedImport 关闭 */}
      <Dialog
        open={unverifiedImport !== null}
        onOpenChange={(open) => !open && !importing && setUnverifiedImport(null)}
        title={t("profile.unverifiedImportTitle")}
        description={t("profile.unverifiedImportBody", { name: unverifiedImport?.name ?? "" })}
        size="sm"
        dismissable={!importing}
        footer={
          <>
            <Button disabled={importing} onClick={() => setUnverifiedImport(null)}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" disabled={importing} onClick={() => void confirmUnverifiedImport()}>
              {t("common.confirm")}
            </Button>
          </>
        }
      />
    </div>
  );
}
