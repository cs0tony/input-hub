import { invoke } from "@tauri-apps/api/core";
import { usePluginStore } from "../store/pluginStore";
import { openUrl } from "./app";
import type { DeviceProfile } from "./device";

export interface PluginInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  models: string[];
  enabled: boolean;
  error: string | null;
  devices: { name: string; group: string; connection: string; configurable: boolean }[];
  origin: {
    repository: string;
    tag: string | null;
    commit: string | null;
    installedAt: number;
    lastCheckedAt: number | null;
    updateAvailable: boolean;
  } | null;
}

const profiles = new Map<string, DeviceProfile>();
const assets = new Map<string, unknown>();
let generation = 0;

export function getProfile(id: string): DeviceProfile {
  const profile = profiles.get(id);
  if (!profile) throw new Error("Device unavailable");
  return profile;
}

export function resourceById<T>(key: string): T {
  if (!assets.has(key)) throw new Error(`Resource unavailable: ${key}`);
  return assets.get(key) as T;
}
export function resource<T>(profile: DeviceProfile, path: string): T {
  return resourceById<T>(`${profile.pluginId}:${path}`);
}

export async function cacheProfiles(list: DeviceProfile[]) {
  const current = generation;
  const requests = new Map<string, Set<string>>();
  for (const p of list) {
    const id = p.pluginId;
    const paths = requests.get(id) ?? new Set<string>();
    for (const path of [p.layout.slice(id.length + 1), p.image, p.background, p.catalog, p.defaultKeymap]) {
      if (path && !assets.has(`${id}:${path}`)) paths.add(path);
    }
    if (paths.size) requests.set(id, paths);
  }
  await Promise.all(
    [...requests].map(async ([id, paths]) => {
      const values = await invoke<Record<string, unknown>>("plugin_resources", { id, paths: [...paths] });
      if (current === generation) {
        for (const [key, value] of Object.entries(values)) assets.set(`${id}:${key}`, value);
      }
    }),
  );
  if (current !== generation) throw new Error("Plugins changed");
  for (const p of list) profiles.set(p.id, p);
}

export async function listPlugins() {
  const plugins = await invoke<PluginInfo[]>("plugin_list");
  usePluginStore.setState({ hasUpdates: plugins.some((p) => p.origin?.updateAvailable) });
  return plugins;
}
function invalidate(id: string) {
  generation++;
  for (const key of assets.keys()) if (key.startsWith(id + ":")) assets.delete(key);
  for (const [key, profile] of profiles) if (profile.pluginId === id) profiles.delete(key);
}

export async function installPlugin(path: string, replace = false) {
  const plugin = await invoke<PluginInfo>("plugin_install", { path, replace });
  invalidate(plugin.id);
}
export async function changePlugin(id: string, action: "enable" | "disable" | "remove") {
  await invoke("plugin_change", { id, action });
  invalidate(id);
}

export interface CommunityItem {
  repository: string;
  description: string;
  stars: number;
  updatedAt: string;
}
export interface PluginPreview {
  token: string;
  plugin: PluginInfo;
  replaces: string | null;
}
export const searchPlugins = (query: string, sort: "stars" | "updated", page: number, refresh = false) =>
  invoke<{ items: CommunityItem[]; hasMore: boolean; stale: boolean }>("plugin_search", {
    query, sort, page, refresh,
  });
export const previewPlugin = (repository: string, expectedId?: string) =>
  invoke<PluginPreview>("plugin_preview", { repository, expectedId });
export const cancelPlugin = (token: string) => invoke<void>("plugin_cancel", { token });
export async function confirmPlugin(token: string) {
  const plugin = await invoke<PluginInfo>("plugin_confirm", { token });
  invalidate(plugin.id);
}
export const openRepository = (repository: string) => openUrl(`https://github.com/${repository}`);

let checking: Promise<string[]> | null = null;
export function checkPluginUpdates(force: boolean): Promise<string[]> {
  if (checking) return checking;
  checking = invoke<string[]>("plugin_check_updates", { force })
    .then(async (errors) => {
      await listPlugins();
      usePluginStore.setState((s) => ({ revision: s.revision + 1 }));
      return errors;
    })
    .finally(() => { checking = null; });
  return checking;
}
