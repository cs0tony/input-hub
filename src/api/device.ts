// 设备命令封装：前端只发操作，全部逻辑在 Rust 层（见 src-tauri/src/device/）
import { invoke } from "@tauri-apps/api/core";

import { resolveLayout } from "../layouts";
import { cacheProfiles, resource, getProfile } from "./plugins";

export interface Capabilities {
  keymap: {
    strategy: "wholeLayer" | "singleEntry" | "pagedLayer" | "positions";
    entrySize: number;
    layerBytes: number;
    slotStride: number;
    layers: string[];
    systems: string[];
    [key: string]: any;
  };
  lighting?: { [key: string]: any };
  macros?: {
    storage: "global" | "directory" | "slots";
    slots: number;
    blockBytes: number;
    [key: string]: any;
  };
  trigger?: { [key: string]: any };
  settings: string[];
  [key: string]: any;
}

export interface DeviceProfile {
  id: string;
  name: string;
  vid: number;
  pid: number;
  pluginId: string;
  modelId: string;
  /** Compatible connections share this model's local data. HID and resources still use id. */
  profileGroup?: string | null;
  slots: number;
  capabilities: Capabilities;
  image?: string;
  background?: string;
  defaultKeymap?: string;
  catalog?: string;
  firmwareUrl?: string;
  connection: string;
  configurable: boolean;
  layout: string;
  productNameMatch?: string;
  magnetic: boolean;
  usagePage?: number;
  usage?: number;
  inputReportId?: number;
  outputReportId?: number;
  featureReportId?: number;
}

export interface HidDeviceInfo {
  path: string;
  vendorId: number;
  productId: number;
  serialNumber: string;
  productName: string;
  manufacturer: string;
  usagePage: number;
  usage: number;
  interfaceNumber: number;
}

export interface ScanCandidate {
  info: HidDeviceInfo;
  profile: DeviceProfile;
}

export interface DeviceStatus {
  firmware?: string | null;
  raw?: unknown;
}

export interface ConnectResult {
  sessionId: number;
  serialNumber?: string | null;
  profile: DeviceProfile;
  status: DeviceStatus;
}

export interface ZoneLight {
  mode: number;
  brightness: number;
  speed: number;
  fg: [number, number, number];
  bg: [number, number, number];
  direction: number;
  fullColor: number;
  power: number;
}

export interface LightSettings {
  mode: number;
  brightness: number;
  speed: number;
  color: number;
  debounce: number;
}
export interface DeviceSettings {
  osMode: number;
  reportRate: number;
  winLock: number;
  keyLock: number;
  tapRaw: number;
  sleepUnits: number;
}
export interface PositionEntry {
  pos: number;
  value: [number, number, number, number];
}

export async function devScan() {
  const list = await invoke<ScanCandidate[]>("dev_scan");
  await cacheProfiles(list.map((c) => c.profile));
  return list;
}
export async function devConnect(profileId: string, path: string) {
  const result = await invoke<ConnectResult>("dev_connect", { profileId, path });
  try {
    await cacheProfiles([result.profile]);
    await resolveLayout(result);
    return result;
  } catch (e) {
    await devDisconnect(result.sessionId);
    throw e;
  }
}
export const devDisconnect = (id: number) => invoke<void>("dev_disconnect", { id });
export const devStatus = (id: number) => execute<DeviceStatus>(id, "status");

export async function defaultKeyTable(id: string, os: number, layer: number): Promise<number[]> {
  const profile = getProfile(id);
  const data = profile.defaultKeymap && resource<number[][][]>(profile, profile.defaultKeymap)?.[os]?.[layer];
  if (!data || data.length !== profile.capabilities.keymap.layerBytes) throw new Error("Missing default layer");
  return [...data];
}

// Only operations declared by the connected device can be dispatched.
const execute = <T>(id: number, operation: string, args: Record<string, unknown> = {}) =>
  invoke<T>("dev_execute", { id, operation, args });

export const readProfile = (id: number) => execute<number[] | null>(id, "readProfile");
export const writeProfile = (id: number, bytes: number[]) => execute<boolean>(id, "writeProfile", { bytes });
export const readEffectColors = (id: number) => execute<number[] | null>(id, "readEffectColors");
export const writeEffectColors = (id: number, effect: number[]) =>
  execute<boolean>(id, "writeEffectColors", { effect });
export const readKeyColors = (id: number) => execute<number[] | null>(id, "readKeyColors");
export const writeKeyColors = (id: number, colors: number[], profile?: number[], activate = true) =>
  execute<boolean>(id, "writeKeyColors", { colors, activate, profile: profile ?? null });
export const applyLight = (
  id: number,
  light: { mode: number; brightness: number; speed: number; colorMode: number },
  rgb: [number, number, number],
  profile?: number[],
  ledEffect?: number[],
) =>
  execute<boolean>(id, "applyLight", {
    mode: light.mode,
    brightness: light.brightness,
    speed: light.speed,
    colorMode: light.colorMode,
    rgb,
    profile: profile ?? null,
    ledEffect: ledEffect ?? null,
  });
export const readSettings = (id: number) => execute<DeviceSettings | null>(id, "readSettings");
export const readLightSettings = (id: number) => execute<LightSettings | null>(id, "readLightSettings");
export const writeField = (id: number, field: number, value: number, base?: number[]) =>
  execute<boolean>(id, "writeField", { field, value, base: base ?? null });
export const setOsMode = (id: number, mode: number) => execute<boolean>(id, "setOsMode", { mode });
export const writeLayer = (id: number, os: number, layer: number, keys: number[]) =>
  execute<boolean>(id, "writeLayer", { os, layer, keys });
export const writeUrl = (id: number, url: string) => execute<void>(id, "writeUrl", { url });
export const readMacroBank = (id: number) => execute<number[] | null>(id, "readMacroBank");
export const writeMacroBank = (id: number, data: number[]) => execute<boolean>(id, "writeMacroBank", { data });
export const factoryReset = (id: number, resetType = 0) => execute<boolean>(id, "factoryReset", { resetType });
export const readSlot = (id: number) => execute<number | null>(id, "readSlot");
export const readPage = (id: number, page: number) => execute<number[] | null>(id, "readPage", { page });
export const writePage = (id: number, page: number, data: number[]) =>
  execute<void>(id, "writePage", { page, data });
export const readLayerPage = (id: number, layer: number, userLayer: boolean) =>
  execute<number[] | null>(id, "readLayerPage", { layer, userLayer });
export const writeEntry = (id: number, entry: number[], layer: number, keyIndex: number) =>
  execute<void>(id, "writeEntry", { entry, layer, keyIndex });
export const readColorPage = (id: number, layer: number) =>
  execute<number[] | null>(id, "readColorPage", { layer });
export const writeColorPage = (id: number, colors: number[], layer: number) =>
  execute<void>(id, "writeColorPage", { colors, layer });
export const readTriggerPage = (id: number, layer: number) =>
  execute<number[] | null>(id, "readTriggerPage", { layer });
export const writeTriggerPage = (id: number, data: number[], layer: number) =>
  execute<void>(id, "writeTriggerPage", { data, layer });
export const startCalibration = (id: number) => execute<void>(id, "startCalibration");
export const endCalibration = (id: number) => execute<void>(id, "endCalibration");
export const reboot = (id: number) => execute<void>(id, "reboot");
export const enterBoot = (id: number) => execute<void>(id, "enterBoot");
export const readMacroSlot = (id: number, slot: number) => execute<number[] | null>(id, "readMacroSlot", { slot });
export const writeMacroSlot = (id: number, slot: number, data: number[]) =>
  execute<boolean>(id, "writeMacroSlot", { slot, data });
export const readLight = (id: number, side: boolean) => execute<number[] | null>(id, "readLight", { side });
export const writeLight = (id: number, light: ZoneLight, side: boolean) =>
  execute<void>(id, "writeLight", { light, side });
export const readColorArea = (id: number, area: number) => execute<number[] | null>(id, "readColorArea", { area });
export const initColors = (id: number, count: number) => execute<void>(id, "initColors", { count });
export const writeColorArea = (id: number, area: number, rgb: number[]) =>
  execute<boolean>(id, "writeColorArea", { area, rgb });
export const readKeymap = (id: number, layer: string, os = 0) =>
  execute<number[] | null>(id, "readKeymap", { layer, os });
export const writeKeymap = (id: number, layer: string, keys: number[]) =>
  execute<void>(id, "writeKeymap", { layer, keys });
export const readTravel = (id: number) => execute<number[] | null>(id, "readTravel");
export const readTrigger = (id: number, row: number, col: number) =>
  execute<number[] | null>(id, "readTrigger", { row, col });
export const readAnyCalibration = (id: number) => execute<boolean | null>(id, "readAnyCalibration");
export const setCalibration = (id: number, anyKey: boolean, start: boolean) =>
  execute<void>(id, "setCalibration", { anyKey, start });
export const writeTrigger = (id: number, payload: number[]) => execute<void>(id, "writeTrigger", { payload });
export const resetTrigger = (id: number) => execute<void>(id, "resetTrigger");
export const writePollRate = (id: number, rate: number) => execute<void>(id, "writePollRate", { rate });
export const readPollRate = (id: number) => execute<number | null>(id, "readPollRate");
export const writeSlot = (id: number, index: number) => execute<boolean>(id, "writeSlot", { index });
export const readSlotNames = (id: number) => execute<string[] | null>(id, "readSlotNames");
export const writeSlotName = (id: number, index: number, name: string) =>
  execute<boolean>(id, "writeSlotName", { index, name });
export const readPositions = (id: number, layer: number, positions: number[]) =>
  execute<PositionEntry[] | null>(id, "readPositions", { layer, positions });
export const readSleep = (id: number) => execute<number | null>(id, "readSleep");
export const writeSleep = (id: number, level: number) => execute<boolean>(id, "writeSleep", { level });
