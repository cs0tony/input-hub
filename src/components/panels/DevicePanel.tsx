import { useProfileBusy } from "./useProfileBusy";
import * as stylex from "@stylexjs/stylex";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { devStatus, enterBoot, factoryReset, reboot, writeUrl } from "../../api/device";
import type { ConnectResult } from "../../api/device";
import { firmwareLatest, openUrl, type FirmwareLatest } from "../../api/app";
import { useAppStore } from "../../store/appStore";
import { useProfileStore } from "../../store/profileStore";
import { vars } from "../../theme/tokens.stylex";
import Button from "../ui/Button";
import ScrollArea from "../ui/ScrollArea";
import SelectBox from "../ui/Select";
import Slider from "../ui/Slider";
import Switch from "../ui/Switch";
import ConfirmDialog from "../ui/Dialog";
import { Busy, Hint } from "../ui/bits";
import { useSleepMinutes, writeSetting } from "./useSleepMinutes";

const styles = stylex.create({
  // 内容容器：滚动改由外层 <ScrollArea>（Radix 悬浮滚动条）接管，
  // 这里只负责内边距与纵向排布，不再自带 flexGrow/overflowY
  page: {
    padding: 16,
    display: "flex",
    flexDirection: "column",
    gap: 20,
  },
  head: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 24 },
  nameBlock: { flexGrow: 1, textAlign: "center", paddingTop: 8 },
  name: { fontSize: 26, fontWeight: 800, color: vars.colorFg, letterSpacing: "0.04em" },
  meta: { fontSize: 12, color: vars.colorFgDim, marginTop: 6 },
  fw: { display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4, flexShrink: 0 },
  // 固件信息：固定 lineHeight，保证 12/14 两级字号在列内节奏一致
  fwLabel: { fontSize: 12, color: vars.colorFgDim, lineHeight: "20px" },
  fwValue: { fontSize: 14, fontWeight: 700, color: vars.colorFg, lineHeight: "20px" },
  actions: {
    display: "flex",
    justifyContent: "center",
    // 行内所有 label 与控件（SelectBox/Switch/Slider/input/Button）统一垂直居中，
    // 避免 flex 默认 stretch 导致固定高度控件贴顶、其余被拉伸而忽高忽低
    alignItems: "center",
    flexWrap: "wrap",
    gap: 12,
    paddingBlock: 8,
  },
  // SelectBox 对齐容器：让下拉控件在 actions 行内垂直居中，行本身的布局属性不动
  selectWrap: { display: "flex", alignItems: "center" },
  // actions 行内复用 meta 文案时抵消其 marginTop:6，保持与同行控件垂直居中
  metaInline: { marginTop: 0 },
});

export default function DevicePanel({ session }: { session: ConnectResult }) {
  const { t } = useTranslation();
  const { profile, sessionId: id } = session;
  const { fields, settings, debounce: delay, reportRates } = profile.capabilities;
  const enabled = (name: string) => settings?.includes(name);
  const disconnect = useAppStore((s) => s.disconnect);
  const bytes = useProfileStore((s) => s.currentProfile?.profileBytes);
  const field = (name: string) => bytes?.[fields?.[name]] ?? null;
  const [firmware, setFirmware] = useState(session.status.firmware ?? null);
  const [fwLatest, setFwLatest] = useState<FirmwareLatest | null>(null);
  const [confirmFw, setConfirmFw] = useState(false);
  const [confirmFactory, setConfirmFactory] = useState(false);
  const [confirmClearLocal, setConfirmClearLocal] = useState(false);
  const [webKeyUrl, setWebKeyUrl] = useState("https://");
  const [busy, setBusy] = useState("");
  useProfileBusy(!!busy);
  const [localMsg, setLocalMsg] = useState("");
  const [debounceDraft, setDebounceDraft] = useState<number | null>(null);
  const debounce = debounceDraft ?? field("debounce");
  const [sleepDraft, setSleepDraft] = useState<number | null>(null);
  const { config: sleep, sleepMinutes, writeSleepMinutes, neverSleeps, writeNeverSleeps, units, writeLevel } = useSleepMinutes(session);
  const sleepShown = sleepDraft ?? sleepMinutes;
  const reportRate = field("reportRate");
  const fwUrl = profile.firmwareUrl;
  const fwHasUpdate = !!(fwLatest?.version && firmware != null && fwLatest.version !== firmware);

  useEffect(() => {
    if (!fwUrl) return;
    let active = true;
    firmwareLatest(fwUrl)
      .then((latest) => { if (active) setFwLatest(latest); })
      .catch((e) => console.error("firmware check failed", e));
    return () => { active = false; };
  }, [fwUrl]);

  async function run(
    operation: () => Promise<unknown>,
    message = t("devicePanel.settingApplied"),
    pending = t("common.apply"),
  ) {
    if (busy) return;
    setBusy(pending);
    setLocalMsg("");
    try {
      await operation();
      if (message) setLocalMsg(message);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setLocalMsg(reason.startsWith(t("profile.localSaveFailed")) ? reason : `${t("common.writeFailed")}: ${reason}`);
    } finally {
      setBusy("");
      setSleepDraft(null);
      setDebounceDraft(null);
    }
  }

  async function refreshInfo() {
    setBusy(t("devicePanel.refreshInfo"));
    try {
      const { firmware: value } = await devStatus(id);
      setFirmware(value ?? null);
      setLocalMsg(t("devicePanel.firmwareIs", { version: value ?? "?" }));
    } catch (error) {
      setLocalMsg(`${t("common.readFailed")}: ${error}`);
    } finally {
      setBusy("");
    }
  }

  function doFactoryReset() {
    return run(async () => {
      if (!(await factoryReset(id))) throw new Error(t("common.writeFailed"));
      await useProfileStore.getState().invalidateCurrent(session);
    }, t("devicePanel.factorySent"), t("devicePanel.factoryReset"));
  }

  function doClearLocal() {
    return run(
      () => useProfileStore.getState().clearLocalData(session),
      t("devicePanel.clearLocalDone"), t("devicePanel.clearLocalData"),
    );
  }

  const hex4 = (v: number) => v.toString(16).padStart(4, "0");
  const duration = (seconds: number) => seconds === 0
    ? t("devicePanel.noSleep")
    : seconds % 60
      ? t("devicePanel.sleepSeconds", { m: seconds })
      : t("devicePanel.sleepMinutes", { m: seconds / 60 });

  return (
    <ScrollArea>
      <div {...stylex.props(styles.page)}>
        <div {...stylex.props(styles.head)}>
          <span {...stylex.props(styles.fwLabel)}>{profile.connection.toUpperCase()}</span>
          <div {...stylex.props(styles.nameBlock)}>
            <div {...stylex.props(styles.name)}>{profile.name}</div>
            <div {...stylex.props(styles.meta)}>
              {hex4(profile.vid)}:{hex4(profile.pid)} · {profile.modelId}
            </div>
          </div>
          <div {...stylex.props(styles.fw)}>
            <span {...stylex.props(styles.fwLabel)}>{t("devicePanel.firmware")}</span>
            <span {...stylex.props(styles.fwValue)}>{firmware ?? "—"}</span>
          </div>
        </div>

        {enabled("debounce") && delay && (
          <div {...stylex.props(styles.actions)}>
            <span {...stylex.props(styles.fwLabel)}>{t("devicePanel.debounceTitle")}</span>
            <Slider
              min={delay.min}
              max={delay.max}
              step={delay.step}
              value={debounce ?? delay.min}
              disabled={debounce === null || !!busy}
              onChange={setDebounceDraft}
              onCommit={(v) => void run(() => writeSetting(session, "debounce", v),
                v >= delay.threshold ? t("devicePanel.officeMode") : t("devicePanel.gameMode"))}
            />
            <span {...stylex.props(styles.meta, styles.metaInline)}>
              {debounce === null
                ? t("devicePanel.debounceUnknown")
                : debounce >= delay.threshold ? t("devicePanel.officeMode") : t("devicePanel.gameMode")}
            </span>
          </div>
        )}

        {(sleep || enabled("winLock") || enabled("keyLock")) && (
          <div {...stylex.props(styles.actions)}>
            {sleep && (
              <>
                <span {...stylex.props(styles.fwLabel)}>{t("devicePanel.sleepTime")}</span>
                {sleep.options ? (
                  <div {...stylex.props(styles.selectWrap)}>
                    <SelectBox
                      value={units === null ? "" : String(units)}
                      placeholder={t("devicePanel.sleepUnknown")}
                      disabled={!!busy}
                      options={sleep.options.map((n) => ({ value: String(n), label: duration(n * sleep.unitSeconds) }))}
                      onChange={(v) => void run(() => writeLevel(Number(v)))}
                    />
                  </div>
                ) : (
                  <>
                    <Slider
                      min={sleep.minMinutes}
                      max={sleep.maxMinutes}
                      step={sleep.stepMinutes}
                      value={sleepShown ?? sleep.minMinutes}
                      disabled={sleepShown === null || !!neverSleeps || !!busy}
                      onChange={setSleepDraft}
                      onCommit={(m) => void run(() => writeSleepMinutes(m))}
                    />
                    <span {...stylex.props(styles.meta, styles.metaInline)}>
                      {neverSleeps ? t("devicePanel.neverSleeps") : sleepShown === null
                        ? t("devicePanel.sleepUnknown") : duration(sleepShown * 60)}
                    </span>
                  </>
                )}
                {enabled("neverSleeps") && (
                  <>
                    <span {...stylex.props(styles.fwLabel)}>{t("devicePanel.neverSleeps")}</span>
                    <Switch checked={!!neverSleeps} disabled={neverSleeps === null || !!busy}
                      onCheckedChange={(v) => void run(() => writeNeverSleeps(v))} />
                  </>
                )}
              </>
            )}
            {(["winLock", "keyLock"] as const).filter(enabled).map((name) => (
              <span key={name} {...stylex.props(styles.actions)}>
                <span {...stylex.props(styles.fwLabel)}>{t(`devicePanel.${name}`)}</span>
                <Switch checked={!!field(name)} disabled={field(name) === null || !!busy}
                  onCheckedChange={(v) => void run(() => writeSetting(session, name, Number(v)))} />
              </span>
            ))}
          </div>
        )}

        {(enabled("reportRate") || enabled("webKey")) && (
          <div {...stylex.props(styles.actions)}>
            {enabled("reportRate") && reportRates && (
              <>
                <span {...stylex.props(styles.fwLabel)}>{t("devicePanel.reportRate")}</span>
                <div {...stylex.props(styles.selectWrap)}>
                  <SelectBox
                    value={reportRate === null ? "" : String(reportRate)}
                    disabled={reportRate === null || !!busy}
                    options={reportRates.map((hz: number, index: number) => ({
                      value: String(index), label: `${hz} Hz`,
                    }))}
                    onChange={(v) => void run(() => writeSetting(session, "reportRate", Number(v)))}
                  />
                </div>
              </>
            )}
            {enabled("webKey") && (
              <>
                <span {...stylex.props(styles.fwLabel)}>{t("devicePanel.webKey")}</span>
                <input
                  value={webKeyUrl}
                  onChange={(e) => setWebKeyUrl(e.target.value)}
                  placeholder="https://…"
                  style={{ fontSize: 12, padding: "4px 8px", borderRadius: 6, width: 220 }}
                />
                <Button size="sm" disabled={!!busy || !/^https?:\/\/.+/.test(webKeyUrl)}
                  onClick={() => void run(() => writeUrl(id, webKeyUrl), t("devicePanel.webKeySent"))}>
                  {t("common.apply")}
                </Button>
              </>
            )}
          </div>
        )}

        <div {...stylex.props(styles.actions)}>
          {profile.capabilities.supportsStatus && (
            <Button onClick={() => void refreshInfo()} disabled={!!busy}>
              {t("devicePanel.refreshInfo")}
            </Button>
          )}
          {enabled("reboot") && (
            <Button onClick={() => void run(() => reboot(id), t("devicePanel.resetSent"), t("devicePanel.reset"))}
              disabled={!!busy}>
              {t("devicePanel.reset")}
            </Button>
          )}
          {enabled("factoryReset") && (
            <Button variant="danger" onClick={() => setConfirmFactory(true)} disabled={!!busy}>
              {t("devicePanel.factoryReset")}
            </Button>
          )}
          <Button variant="danger" onClick={() => setConfirmClearLocal(true)} disabled={!!busy}>
            {t("devicePanel.clearLocalData")}
          </Button>
          {enabled("enterBoot") && (
            <Button variant="danger" disabled={!!busy}
              onClick={() => void run(() => enterBoot(id), t("devicePanel.bootSent"), t("devicePanel.enterBoot"))}>
              {t("devicePanel.enterBoot")}
            </Button>
          )}
          {fwUrl && (
            <Button
              onClick={() => (fwHasUpdate ? setConfirmFw(true) : setLocalMsg(t("devicePanel.fwNoUpdate")))}
              disabled={!!busy}
            >
              {t("devicePanel.fwUpdate")}（
              {fwHasUpdate
                ? t("devicePanel.fwNewVersion", { version: fwLatest!.version })
                : t("devicePanel.fwNoUpdate")}
              ）
            </Button>
          )}
          <Button disabled={!!busy} onClick={() => void disconnect()}>{t("common.disconnect")}</Button>
        </div>

        <div {...stylex.props(styles.actions)}>
          {busy && <Busy>{busy}</Busy>}
          {localMsg && <Hint>{localMsg}</Hint>}
        </div>

        <ConfirmDialog
          open={confirmFactory}
          onOpenChange={setConfirmFactory}
          title={t("devicePanel.factoryReset")}
          body={t("devicePanel.confirmFactory")}
          confirmLabel={t("common.confirm")}
          cancelLabel={t("common.cancel")}
          danger
          onConfirm={() => void doFactoryReset()}
        />

        <ConfirmDialog
          open={confirmClearLocal}
          onOpenChange={setConfirmClearLocal}
          title={t("devicePanel.clearLocalData")}
          body={t("devicePanel.confirmClearLocal")}
          confirmLabel={t("common.confirm")}
          cancelLabel={t("common.cancel")}
          danger
          onConfirm={() => void doClearLocal()}
        />

        {/* 弹窗只在 fwHasUpdate 时可开，onConfirm 里仍判空兜底 */}
        <ConfirmDialog
          open={confirmFw}
          onOpenChange={setConfirmFw}
          title={t("devicePanel.fwUpdate")}
          body={t("devicePanel.fwNewVersion", { version: fwLatest?.version ?? "" })}
          confirmLabel={t("common.confirm")}
          cancelLabel={t("common.cancel")}
          onConfirm={() => {
            if (!fwLatest?.url) return;
            openUrl(fwLatest.url)
              .then(() => setLocalMsg(t("devicePanel.fwDownloading")))
              .catch((e) => setLocalMsg(`${t("common.writeFailed")}: ${e}`));
          }}
        />
      </div>
    </ScrollArea>
  );
}
