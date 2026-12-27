// 配置文件/宏持久化 API（Rust 侧本地 JSON 存储，不触设备）
import { invoke } from "@tauri-apps/api/core";
import type { DeviceProfile } from "./device";

export interface StoredKeyLayer {
  os: number; // 0=WIN 1=MAC
  layer: number; // 0=默认 1=FN1 2=FN2 3=Tap
  data: number[];
  /** 尚未获设备确认的默认层，自动应用时跳过。 */
  unverified?: boolean;
}

export interface StoredProfile {
  id: string;
  name: string;
  osMode: number;
  profileBytes: number[];
  layers: StoredKeyLayer[];
  light: Record<string, number> | null;
  ledEffect?: number[] | null;
  ledColors?: number[] | null;
  triggerBytes?: number[] | null;
  pollRateHz?: number | null;
  updatedMs: number;
}

export interface StoredMacroAction {
  action: number; // 0=按下 1=弹起 -1=延迟
  keyType: number; // 0=普通键 1=修饰键 2=鼠标键 5=滚轮
  key: number;
  delayMs: number;
}

export interface StoredMacro {
  name: string;
  actions: StoredMacroAction[];
  definitionId?: number | null;
  slot?: number | null;
  /** 键位绑定时设置的设备宏槽重复次数。 */
  repeat?: number | null;
  slotTriggerType?: number | null;
  slotHeader?: number[] | null;
}

// 连接、资源查找仍用 profile.id。仅本地存档使用同型号的共享 ID。
export const profileKey = (profile: DeviceProfile) =>
  profile.profileGroup ? `${profile.pluginId}:${profile.profileGroup}` : profile.id;

// 当前配置按型号和板载槽区分，单槽设备传 "0"。
// 无记录时返回 null，存档损坏或不可读时抛错。
export const profilesGetCurrent = (deviceKey: string, slot: string) =>
  invoke<StoredProfile | null>("profiles_get_current", { deviceKey, slot });
export const profilesSaveCurrent = (deviceKey: string, slot: string, profile: StoredProfile) =>
  invoke<void>("profiles_save_current", { deviceKey, slot, profile });
// 仅在恢复出厂成功后清除该型号各槽的当前配置，保留命名预设和宏定义。
export const profilesResetCurrent = (deviceKey: string) =>
  invoke<void>("profiles_reset_current", { deviceKey });
export const profilesList = (deviceKey: string) =>
  invoke<StoredProfile[]>("profiles_list", { deviceKey });
export const profilesSave = (deviceKey: string, profile: StoredProfile) =>
  invoke<void>("profiles_save", { deviceKey, profile });
export const profilesDelete = (deviceKey: string, id: string) =>
  invoke<void>("profiles_delete", { deviceKey, id });
// 清除该设备的全部本地存档（不触设备）
export const profilesClearDevice = (deviceKey: string) =>
  invoke<void>("profiles_clear_device", { deviceKey });
export const profilesNew = (name: string, osMode: number) =>
  invoke<StoredProfile>("profiles_new", { name, osMode });
export const profilesExportOfficial = (dest: string, content: string) =>
  invoke<string>("profiles_export_official", { dest, content });
export const profilesDownloadDir = () =>
  invoke<string>("profiles_download_dir");
export const macrosList = (deviceKey: string, slot: number) =>
  invoke<StoredMacro[]>("macros_list", { deviceKey, slot });
export const macrosSave = (deviceKey: string, slot: number, macros: StoredMacro[]) =>
  invoke<void>("macros_save", { deviceKey, slot, macros });
