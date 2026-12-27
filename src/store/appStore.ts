// 全局应用状态：扫描结果 / 会话 / 页签 / 消息
import { create } from "zustand";
import { useProfileStore } from "./profileStore";
import i18next from "i18next";
import { devConnect, devDisconnect, devScan, type ConnectResult, type ScanCandidate } from "../api/device";

export type Tab = "home" | "light" | "keymap" | "macros" | "trigger" | "device" | "profiles" | "settings" | "plugins";
type PluginTab = "installed" | "community";

interface AppState {
  candidates: ScanCandidate[];
  session: ConnectResult | null;
  scanning: boolean;
  connecting: boolean;
  message: string;
  tab: Tab;
  pluginTab: PluginTab;
  pluginLocalMenu: boolean;
  setPluginTab: (pluginTab: PluginTab) => void;
  openPlugins: (pluginTab?: PluginTab, localMenu?: boolean) => void;
  /** 最近一次连接失败的候选（用于「重试」） */
  lastCandidate: ScanCandidate | null;
  /** 连接失败（常见于 macOS 输入监控权限被拒），DevicePicker 据此显示引导 */
  connectFailed: boolean;
  scan: () => Promise<void>;
  connect: (c: ScanCandidate) => Promise<void>;
  disconnect: (showMessage?: boolean) => Promise<void>;
  setTab: (t: Tab) => void;
  setMessage: (m: string) => void;
  handleDeviceError: (sessionId: number) => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  candidates: [],
  session: null,
  scanning: false,
  connecting: false,
  message: "",
  tab: "home",
  pluginTab: "installed",
  pluginLocalMenu: false,
  setPluginTab: (pluginTab) => set({ pluginTab }),
  openPlugins: (pluginTab = "installed", pluginLocalMenu = false) => {
    if (!get().session && !get().connecting) set({ tab: "plugins", pluginTab, pluginLocalMenu });
  },
  lastCandidate: null,
  connectFailed: false,

  scan: async () => {
    if (get().scanning || get().connecting || get().session) return;
    set({ scanning: true });
    try {
      const devices = await devScan();
      // 空状态提示由 DevicePicker 的专用空状态块渲染，这里只保留错误信息
      set({ candidates: devices });
    } catch (e) {
      set({ message: `${i18next.t("picker.scanFailed")}: ${e}` });
    } finally {
      set({ scanning: false });
    }
  },

  connect: async (c) => {
    set({ connecting: true, message: "", connectFailed: false, lastCandidate: c });
    try {
      const result = await devConnect(c.profile.id, c.info.path);
      const fw = result.status.firmware ? `（${result.status.firmware}）` : "";
      set({
        session: result,
        tab: result.profile.capabilities.lighting ? "light" : "keymap",
        message:
          i18next.t("picker.connected", {
            interpolation: { escapeValue: false },
            name: c.profile.name,
          }) + fw,
      });
    } catch (e) {
      set({ message: `${i18next.t("picker.connectFailed")}: ${e}`, connectFailed: true });
    } finally {
      set({ connecting: false });
    }
  },

  disconnect: async (showMessage = true) => {
    const s = get().session;
    if (s) {
      if (!(await useProfileStore.getState().requestLeave(s)) || get().session !== s) return;
      useProfileStore.getState().endSession();
      await devDisconnect(s.sessionId).catch(() => void 0);
      if (get().session !== s) return;
    }
    set({
      session: null,
      tab: "home",
      connectFailed: false,
      message: showMessage ? i18next.t("picker.disconnected") : "",
    });
  },

  // 切换普通面板只处理尚在防抖中的编辑，不结束本次预设选择。
  setTab: async (tab) => {
    const { session, tab: from } = get();
    if (tab === from) return;
    if (session) {
      const state = useProfileStore.getState();
      if (state.busy || state.pendingUpdate || !(await state.flushEdits())) return;
      if (get().session !== session || get().tab !== from) return;
    }
    set({ tab, pluginLocalMenu: false });
  },
  setMessage: (message) => set({ message }),

  handleDeviceError: (sessionId) => {
    const s = get().session;
    if (s && s.sessionId === sessionId) {
      void devDisconnect(sessionId).catch(() => {});
      useProfileStore.getState().endSession();
      set({
        session: null,
        tab: "home",
        message: i18next.t("picker.deviceLost"),
      });
    }
  },
}));
