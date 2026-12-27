import { listen } from "@tauri-apps/api/event";
import * as stylex from "@stylexjs/stylex";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import Button from "./components/ui/Button";
import { Dialog } from "./components/ui/Dialog";
import { getAppSettings } from "./api/app";
import { checkPluginUpdates } from "./api/plugins";
import BottomBar from "./components/layout/BottomBar";
import ErrorBoundary from "./components/ErrorBoundary";
import NavBar from "./components/layout/NavBar";
import Sidebar from "./components/layout/Sidebar";
import TitleBar from "./components/layout/TitleBar";
import AppSettingsPanel from "./components/panels/AppSettingsPanel";
import PluginManager from "./components/panels/PluginManager";
import DevicePanel from "./components/panels/DevicePanel";
import DevicePicker from "./components/panels/DevicePicker";
import KeymapPanel from "./components/panels/KeymapPanel";
import { useShutdown } from "./hooks/useShutdown";
import { invoke } from "@tauri-apps/api/core";
import LightPanel from "./components/panels/LightPanel";
import MacroPanel from "./components/panels/MacroPanel";
import TriggerPanel from "./components/panels/TriggerPanel";
import { useAppStore } from "./store/appStore";
import { useProfileStore } from "./store/profileStore";
import ProfileManagerPanel from "./components/panels/ProfileManagerPanel";
import { applyLanguage, applyTheme, type ThemeMode } from "./theme/theme";
import { vars } from "./theme/tokens.stylex";

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

const styles = stylex.create({
  root: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    backgroundColor: vars.colorBg,
    color: vars.colorFg,
  },
  body: {
    display: "flex",
    flexGrow: 1,
    minHeight: 0,
  },
  content: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    minWidth: 0,
    minHeight: 0,
    // 设备详情各 tab（灯光/键位/磁轴/触发/设备/键盘设置）滚动已改由面板内
    // <ScrollArea>（Radix 悬浮滚动条）接管；这里仍是宏面板页面级与主层
    // tab（未进入设备前）超高时的兜底整页滚动
    overflowY: "auto",
  },
});

export default function App() {
  const session = useAppStore((s) => s.session);
  const tab = useAppStore((s) => s.tab);
  useShutdown();
  const handleDeviceError = useAppStore((s) => s.handleDeviceError);
  const { t } = useTranslation();
  const pending = useProfileStore((s) => s.pendingUpdate);
  const missing = useProfileStore((s) => s.missingBindings);
  const dismissMissing = () => useProfileStore.setState({ missingBindings: [] });
  const revision = useProfileStore((s) => s.revision);
  const ready = useProfileStore((s) => s.loaded && s.sessionId === session?.sessionId);
  const applying = useProfileStore((s) => !!s.busy);
  const loadError = useProfileStore((s) => s.error);
  const hasCurrent = useProfileStore((s) => !!s.currentProfile);
  const detailKey = `${session?.sessionId}-${revision}`;

  useEffect(() => {
    // Rust tracks the daily deadline per repository across restarts.
    const check = () => void checkPluginUpdates(false).catch(() => {});
    check();
    const timer = setInterval(check, 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!session) return;
    const id = session.sessionId;
    const timer = setInterval(() => {
      void invoke<boolean>("dev_present", { id })
        .then((present) => {
          if (!present) handleDeviceError(id);
        })
        .catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [session, handleDeviceError]);

  // 设备详情页（灯光/改键/磁轴/设备）：顶部只有 title 栏，主导航在底部 BottomBar
  const inDetail = !!session && ["light", "keymap", "macros", "trigger", "device"].includes(tab);

  const sessionSessionId = session?.sessionId;
  useEffect(() => {
    // 等当前配置加载完成再挂载面板，避免各面板用默认值覆盖上次编辑。
    if (sessionSessionId && session) {
      void useProfileStore.getState().load(session);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionSessionId]);

  useEffect(() => {
    void (async () => {
      // 启动：读取 Rust 侧持久化设置 → 应用主题与语言
      try {
        const settings = await getAppSettings();
        applyTheme(settings.theme as ThemeMode);
        await applyLanguage(settings.language);
      } catch {
        applyTheme("dark");
      }
    })();

    const unlisteners: Array<Promise<() => void>> = [
      listen<{ sessionId: number; data: { type: string; os?: number } }>("device-live", ({ payload }) => {
        const currentSession = useAppStore.getState().session;
        const state = useProfileStore.getState();
        const os = payload.data?.os;
        if (
          payload.data?.type !== "system" ||
          !currentSession ||
          payload.sessionId !== currentSession.sessionId ||
          state.sessionId !== payload.sessionId ||
          !state.currentProfile ||
          state.busy ||
          os === undefined ||
          !Number.isInteger(os) ||
          !currentSession.profile.capabilities.keymap.systems[os] ||
          os === state.currentProfile.osMode
        )
          return;
        // A physical mode switch updates local state only. The device initiated the change.
        void state.syncOsLayers(currentSession, os, []).catch((e) => useAppStore.getState().setMessage(String(e)));
      }),
      listen<{ sessionId: number }>("device-error", (e) => {
        handleDeviceError(e.payload.sessionId);
      }),
    ];
    return () => {
      void Promise.all(unlisteners).then((fns) => fns.forEach((f) => f()));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div {...stylex.props(styles.root)}>
      <TitleBar />
      {IS_MAC && !inDetail && <NavBar />}
      {inDetail && <BottomBar />}
      <div {...stylex.props(styles.body)}>
        {session && tab !== "settings" && tab !== "profiles" && <Sidebar />}
        <main {...stylex.props(styles.content)} aria-busy={applying} {...(applying ? { inert: "" } : {})}>
          <ErrorBoundary>
            {session && !ready ? (
              <div>{t("common.loading")}</div>
            ) : session && !hasCurrent && tab !== "profiles" ? (
              <div>
                <p role="alert">{loadError || t("common.readFailed")}</p>
                <Button onClick={() => void useProfileStore.getState().load(session)}>{t("picker.retry")}</Button>
              </div>
            ) : tab === "settings" ? (
              <AppSettingsPanel />
            ) : tab === "plugins" ? (
              <PluginManager />
            ) : tab === "profiles" ? (
              session ? (
                <ProfileManagerPanel session={session} />
              ) : (
                <div />
              )
            ) : !session ? (
              <DevicePicker />
            ) : (
              <>
                {tab === "home" && <LightPanel key={detailKey} session={session} />}
                {tab === "light" && <LightPanel key={detailKey} session={session} />}
                {tab === "keymap" && <KeymapPanel key={detailKey} session={session} />}
                {tab === "macros" && <MacroPanel key={detailKey} session={session} />}
                {tab === "trigger" && <TriggerPanel key={detailKey} session={session} />}
                {tab === "device" && <DevicePanel key={detailKey} session={session} />}
              </>
            )}
          </ErrorBoundary>
        </main>
      </div>
      <Dialog
        open={missing.length > 0}
        onOpenChange={(open) => { if (!open) dismissMissing(); }}
        title={t("profile.missingMacros")}
        description={t("keymap.macroNotOnDevice")}
        footer={
          <>
            <Button onClick={dismissMissing}>{t("common.cancel")}</Button>
            <Button variant="primary" onClick={() => {
              dismissMissing();
              void useAppStore.getState().setTab("macros");
            }}>{t("nav.macros")}</Button>
          </>
        }
      >
        <ul style={{ maxHeight: "40vh", overflowY: "auto" }}>
          {missing.map((binding, index) => <li key={index}>{binding}</li>)}
        </ul>
      </Dialog>
      <Dialog
        open={!!pending}
        size="lg"
        onOpenChange={(open) => {
          if (!open) pending?.resolve("cancel");
        }}
        title={t("profile.updateTitle")}
        description={
          pending &&
          t(pending.switching ? "profile.updateOnSwitch" : "profile.updateOnLeave", { name: pending.name })
        }
        footer={
          <>
            <Button onClick={() => pending?.resolve("cancel")}>{t("common.cancel")}</Button>
            <Button onClick={() => pending?.resolve("skip")}>{t("profile.skipUpdate")}</Button>
            <Button variant="primary" onClick={() => pending?.resolve("update")}>
              {t("profile.updatePreset")}
            </Button>
          </>
        }
      />
    </div>
  );
}
