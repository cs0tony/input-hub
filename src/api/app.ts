// 应用级命令封装：设置 / 窗口控制 / 轻量模式 / 开机自启
import { invoke } from "@tauri-apps/api/core";

export interface AppSettings {
  theme: "dark" | "light" | "system";
  language: string;
  lightweightOnClose: boolean;
  lightweightDelaySec: number;
  autoScanDevices: boolean;
  autoScanIntervalSeconds: number;
  launchOnStartup: boolean;
}

export const getAppSettings = () => invoke<AppSettings>("get_app_settings");

export const updateAppSettings = (patch: Partial<AppSettings>) =>
  invoke<AppSettings>("update_app_settings", {
    theme: patch.theme ?? null,
    language: patch.language ?? null,
    lightweightOnClose: patch.lightweightOnClose ?? null,
    lightweightDelaySec: patch.lightweightDelaySec ?? null,
    autoScanDevices: patch.autoScanDevices ?? null,
    autoScanIntervalSeconds: patch.autoScanIntervalSeconds ?? null,
  });

// 自定义标题栏窗口控制（逻辑在 Rust 侧）
export const uiMinimize = () => invoke<void>("ui_minimize");
export const uiToggleMaximize = () => invoke<void>("ui_toggle_maximize");
export const uiClose = () => invoke<void>("ui_close");

// 轻量模式
export const enterLightweight = () => invoke<void>("enter_lightweight");
export const exitLightweight = () => invoke<void>("exit_lightweight");

// 开机自启
export const getAutostart = () => invoke<boolean>("get_autostart");
export const setAutostart = (enabled: boolean) =>
  invoke<boolean>("set_autostart", { enabled });

export const quitApp = () => invoke<void>("quit_app");

// macOS：打开「系统设置 → 隐私与安全性 → 输入监控」（连接被 TCC 拒绝后的引导）
export const openInputMonitoringSettings = () =>
  invoke<void>("open_input_monitoring_settings");

// 固件更新（查版本 + 系统浏览器下载，不自动刷写）
export interface FirmwareLatest {
  version: string;
  url: string;
}
export const firmwareLatest = (url: string) =>
  invoke<FirmwareLatest>("firmware_latest", { url });
export const openUrl = (url: string) => invoke<void>("open_url", { url });
