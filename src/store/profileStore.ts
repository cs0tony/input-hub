// 每台键盘的每个板载槽各有一份自动保存的当前配置，命名预设只在用户明确保存时更新。
// sourcePresetId 只在本次交互中有效，不把上一次选择当成重新连接时的应用命令。
import { create } from "zustand";
import i18next from "i18next";
import { readSlotNames, writeSlot, type ConnectResult as Session } from "../api/device";
import {
  profileKey,
  profilesClearDevice,
  profilesDelete,
  profilesGetCurrent,
  profilesList,
  profilesNew,
  profilesResetCurrent,
  profilesSave,
  profilesSaveCurrent,
  type StoredKeyLayer,
  type StoredProfile,
} from "../api/profiles";
import { CURRENT_ID, OS_WIN } from "../profileApply";
import { MissingMacroBindings } from "./macroStore";
import { sameProfileContent } from "./profileContent";
import {
  applyToDevice,
  asCurrent,
  activeSlot as selectedSlot,
  mergeAppliedShadow,
  mergeLight,
  patchOsByte,
  restoreCurrent,
} from "./profileDevice";

export { CURRENT_ID };

type Choice = "cancel" | "skip" | "update";
interface PendingUpdate {
  name: string;
  switching: boolean;
  resolve: (choice: Choice) => void;
}

interface ProfileState {
  sessionId: number | null;
  profiles: StoredProfile[];
  currentProfile: StoredProfile | null;
  sourcePresetId: string | null;
  deviceShadow: StoredProfile | null;
  deviceSlotIndex: number | null;
  deviceSlotNames: string[];
  revision: number;
  loaded: boolean;
  busy: string;
  error: string;
  lightPending: boolean;
  missingBindings: string[];
  pendingUpdate: PendingUpdate | null;
  load: (session: Session) => Promise<void>;
  reload: (session: Session) => Promise<void>;
  endSession: () => void;
  requestLeave: (session: Session) => Promise<boolean>;
  requestSwitch: (session: Session, id: string) => Promise<boolean>;
  flushEdits: () => Promise<boolean>;
  registerFlush: (fn: () => Promise<void>) => () => void;
  setLightPending: (pending: boolean) => void;
  setDeviceSlotName: (index: number, name: string) => void;
  switchDeviceSlot: (session: Session, index: number) => Promise<void>;
  createFromCurrent: (session: Session, name: string) => Promise<StoredProfile | null>;
  removeFromStore: (session: Session, id: string) => Promise<void>;
  clearLocalData: (session: Session) => Promise<void>;
  invalidateCurrent: (session: Session) => Promise<void>;
  recordLightChange: (session: Session, light: Record<string, number>, table?: number[]) => Promise<void>;
  recordKeyColorsChange: (session: Session, colors: number[]) => Promise<void>;
  recordKeyLayerChange: (
    session: Session,
    layer: number,
    bytes: number[],
  ) => Promise<void>;
  recordDeviceSettingChange: (session: Session, field: number, value: number) => Promise<void>;
  recordTriggerChange: (session: Session, bytes: number[]) => Promise<void>;
  recordPollRateChange: (session: Session, hz: number) => Promise<void>;
  syncOsLayers: (session: Session, os: number, entries: Array<{ layer: number; data: number[] }>) => Promise<void>;
  recordPositionLayer: (session: Session, slot: number, layer: number, bytes: number[]) => Promise<void>;
}

export async function activeSlot(session: Session) {
  const slot = await selectedSlot(session);
  const state = useProfileStore.getState();
  if (state.sessionId === session.sessionId && state.deviceSlotIndex != null && slot !== state.deviceSlotIndex) {
    throw new Error(i18next.t("common.readFailed"));
  }
  return slot;
}

function replaceLayers(profile: StoredProfile, entries: StoredKeyLayer[]) {
  const kept = profile.layers.filter((l) => !entries.some((e) => l.os === e.os && l.layer === e.layer));
  return { ...profile, layers: [...kept, ...structuredClone(entries)] };
}

const emptySession = {
  sessionId: null,
  profiles: [],
  currentProfile: null,
  sourcePresetId: null,
  deviceShadow: null,
  deviceSlotIndex: null,
  deviceSlotNames: [],
  missingBindings: [],
  pendingUpdate: null,
  loaded: false,
  lightPending: false,
  busy: "",
  error: "",
};

export const useProfileStore = create<ProfileState>((set, get) => {
  let generation = 0;
  let transitioning = false;
  let pendingSave: Promise<void> = Promise.resolve();
  let retrySave: (() => Promise<void>) | null = null;
  let lastSaveError = "";
  const flushers = new Set<() => Promise<void>>();
  const active = (session: Session) => get().sessionId === session.sessionId;

  // 先更新同一会话的内存内容，按修改顺序落盘，避免较早的异步保存覆盖较新的编辑。
  async function save(session: Session, profile: StoredProfile) {
    if (!active(session)) return;
    const version = generation;
    const key = String(get().deviceSlotIndex ?? 0);
    retrySave = () => save(session, profile);
    set({ currentProfile: profile });
    const write = pendingSave.then(() => profilesSaveCurrent(profileKey(session.profile), key, profile));
    pendingSave = write.catch(() => {});
    try {
      await write;
      if (version === generation && get().currentProfile === profile) {
        retrySave = null;
        if (lastSaveError && get().error === lastSaveError) set({ error: "" });
        lastSaveError = "";
      }
    } catch (e) {
      const error = `${i18next.t("profile.localSaveFailed")} ${e}`;
      if (version === generation) {
        lastSaveError = error;
        set({ error });
      }
      throw new Error(error);
    }
  }

  async function edit(session: Session, change: (p: StoredProfile) => StoredProfile) {
    if (!active(session)) return;
    const { currentProfile, deviceShadow } = get();
    if (!currentProfile) throw new Error(i18next.t("profile.localSaveFailed"));
    const next = change(currentProfile);
    if (deviceShadow) set({ deviceShadow: change(deviceShadow) });
    await save(session, { ...next, updatedMs: Date.now() });
  }

  function endSession() {
    generation++;
    get().pendingUpdate?.resolve("cancel");
    flushers.clear();
    retrySave = null;
    lastSaveError = "";
    transitioning = false;
    set(emptySession);
  }

  async function load(session: Session) {
    endSession();
    const version = generation;
    set({ sessionId: session.sessionId, busy: i18next.t("common.loading") });
    const { capabilities, slots } = session.profile;
    const id = profileKey(session.profile);
    try {
      await pendingSave;
      const [profiles, slot, names] = await Promise.all([
        profilesList(id),
        slots > 1 || capabilities.keymap.strategy === "positions" ? selectedSlot(session) : null,
        capabilities.slotNames ? readSlotNames(session.sessionId).catch(() => null) : null,
      ]);
      if (version !== generation) return;
      set({ profiles, deviceSlotIndex: slot, deviceSlotNames: names ?? [] });
      if (slots > 1 && slot === null) throw new Error(i18next.t("common.readFailed"));
      const cached = await profilesGetCurrent(id, String(slot ?? 0));
      if (version !== generation) return;
      const { current, shadow } = await restoreCurrent(session, slot ?? 0, cached);
      if (version !== generation) return;
      set({ currentProfile: current, deviceShadow: shadow, revision: get().revision + 1 });
      if (!cached || !sameProfileContent(cached, current)) await save(session, current);
    } catch (e) {
      if (version === generation) set({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      if (version === generation) set({ busy: "", loaded: true });
    }
  }

  async function flushEdits() {
    const version = generation;
    try {
      for (const flush of flushers) await flush();
      if (get().lightPending) {
        await new Promise<void>((done) => {
          const off = useProfileStore.subscribe((s) => {
            if (!s.lightPending) {
              off();
              done();
            }
          });
        });
      }
      await pendingSave;
      if (version !== generation) return false;
      if (retrySave) await retrySave();
      return version === generation;
    } catch (e) {
      if (version === generation) set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
  }

  // 仅在离开设备或应用另一份预设前比较最终内容。切换普通页签无需弹窗。
  async function transition(session: Session, targetId?: string) {
    if (!active(session) || transitioning || get().busy) return false;
    const version = generation;
    transitioning = true;
    try {
      if (!(await flushEdits()) || version !== generation) return false;
      const { currentProfile, sourcePresetId, profiles } = get();
      const source = profiles.find((p) => p.id === sourcePresetId);
      if (targetId && !profiles.some((p) => p.id === targetId)) return false;
      if (source && currentProfile && !sameProfileContent(currentProfile, source)) {
        const choice = await new Promise<Choice>((resolve) => {
          set({ pendingUpdate: { name: source.name, switching: !!targetId, resolve } });
        });
        if (version !== generation) return false;
        set({ pendingUpdate: null });
        if (choice === "cancel") return false;
        if (choice === "update") {
          set({ busy: i18next.t("kb.saving") });
          const updated = {
            ...structuredClone(currentProfile),
            id: source.id,
            name: source.name,
            updatedMs: Date.now(),
          };
          await profilesSave(profileKey(session.profile), updated);
          if (version !== generation) return false;
          set({ profiles: get().profiles.map((p) => (p.id === updated.id ? updated : p)) });
        }
      }
      if (!targetId) return true;
      const target = get().profiles.find((p) => p.id === targetId);
      if (!target) return false;
      set({ busy: i18next.t("kb.applying"), error: "" });
      const { deviceShadow, deviceSlotIndex } = get();
      let applied: StoredProfile;
      try {
        const desired = structuredClone(target);
        if (session.profile.capabilities.profile.initialKeymap === "defaults") {
          // 显式重选预设时，已用本应用接管的层可以恢复预设中的默认值。
          // 从未编辑过的层仍然跳过，避免因切换灯光预设重置一整把键盘。
          for (const layer of desired.layers) {
            if (
              layer.unverified &&
              currentProfile?.layers.some(
                (l) =>
                  l.os === layer.os &&
                  l.layer === layer.layer &&
                  !l.unverified &&
                  l.data.length === session.profile.capabilities.keymap.layerBytes,
              )
            ) {
              delete layer.unverified;
            }
          }
        }
        applied = await applyToDevice(session, desired, deviceShadow, deviceSlotIndex);
      } catch (e) {
        if (e instanceof MissingMacroBindings) {
          if (version === generation) set({ missingBindings: e.bindings });
          return false;
        }
        // 多步写入可能部分生效，不能再依赖先前的影子进行差量判断。
        if (version === generation) set({ deviceShadow: null });
        throw e;
      }
      if (version !== generation) return false;
      const current = asCurrent(applied);
      set({
        sourcePresetId: target.id,
        revision: get().revision + 1,
        deviceShadow:
          session.profile.capabilities.profile.initialKeymap === "defaults"
            ? mergeAppliedShadow(deviceShadow, applied)
            : structuredClone(applied),
      });
      await save(session, current);
      return version === generation;
    } catch (e) {
      if (version === generation) set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      if (version === generation) {
        transitioning = false;
        set({ busy: "" });
      }
    }
  }

  return {
    ...emptySession,
    revision: 0,
    load,
    endSession,
    flushEdits,
    registerFlush: (flush) => {
      flushers.add(flush);
      return () => {
        flushers.delete(flush);
      };
    },
    requestLeave: (session) => transition(session),
    requestSwitch: (session, id) => transition(session, id),
    setLightPending: (lightPending) => set({ lightPending }),

    reload: async (session) => {
      const profiles = await profilesList(profileKey(session.profile));
      if (!active(session)) return;
      const { sourcePresetId } = get();
      set({ profiles, sourcePresetId: profiles.some((p) => p.id === sourcePresetId) ? sourcePresetId : null });
    },

    createFromCurrent: async (session, name) => {
      if (!(await flushEdits()) || !active(session)) return null;
      const { currentProfile } = get();
      if (!currentProfile || !session.profile.capabilities.profile.apply) return null;
      const fresh = await profilesNew(name, currentProfile.osMode);
      const preset = { ...structuredClone(currentProfile), id: fresh.id, name, updatedMs: fresh.updatedMs };
      await profilesSave(profileKey(session.profile), preset);
      if (!active(session)) return null;
      set({ profiles: [...get().profiles, preset], sourcePresetId: preset.id, error: "" });
      return preset;
    },

    removeFromStore: async (session, id) => {
      if (id === CURRENT_ID) return;
      await profilesDelete(profileKey(session.profile), id);
      if (!active(session)) return;
      set((s) => ({
        profiles: s.profiles.filter((p) => p.id !== id),
        sourcePresetId: s.sourcePresetId === id ? null : s.sourcePresetId,
      }));
    },

    clearLocalData: async (session) => {
      await pendingSave;
      await profilesClearDevice(profileKey(session.profile));
      if (active(session)) await load(session);
    },
    invalidateCurrent: async (session) => {
      // 恢复出厂后设备可能立即重启。先清除全部槽的旧值，不依赖重新读取是否成功。
      await pendingSave;
      if (active(session)) retrySave = null;
      await profilesResetCurrent(profileKey(session.profile));
      if (active(session)) await load(session);
    },

    setDeviceSlotName: (index, name) => {
      const names = [...get().deviceSlotNames];
      names[index] = name;
      set({ deviceSlotNames: names });
    },
    switchDeviceSlot: async (session, index) => {
      if (
        !session.profile.capabilities.slotNames ||
        index < 0 ||
        index >= session.profile.slots ||
        index === get().deviceSlotIndex ||
        get().busy ||
        !(await flushEdits()) ||
        !active(session) ||
        get().busy
      )
        return;
      set({ busy: i18next.t("kb.applying"), error: "" });
      try {
        if (!(await writeSlot(session.sessionId, index))) throw new Error(i18next.t("common.writeFailed"));
        // 设备确认的槽位决定读取哪一份本地记录。切槽失败不能沿用上一槽的键位。
        if (!active(session)) return;
        await load(session);
        if (active(session) && get().deviceSlotIndex !== index) throw new Error(i18next.t("common.writeFailed"));
      } catch (e) {
        if (active(session)) set({ error: String(e), busy: "" });
      }
    },

    recordPositionLayer: async (session, slot, layer, data) => {
      if (get().deviceSlotIndex !== slot || session.profile.capabilities.keymap.strategy !== "positions") return;
      await edit(session, (p) => replaceLayers(p, [{ os: OS_WIN, layer, data }]));
    },

    recordLightChange: (session, light, table) =>
      edit(session, (p) => mergeLight(p, session.profile, light, table)),

    recordKeyColorsChange: (session, colors) =>
      edit(session, (p) => {
        const l = session.profile.capabilities.lighting;
        const profileBytes = [...p.profileBytes];
        const activate = l?.storage === "profile" && l.customMode != null;
        if (activate && profileBytes.length === l.profileBytes) {
          profileBytes[l.fields.selection] = l.customSelection;
          profileBytes[l.fields.mode] = l.customMode;
        }
        return {
          ...p,
          profileBytes,
          ledColors: [...colors],
          ...(activate ? { light: { ...p.light, mode: l.customMode } } : {}),
        };
      }),

    recordKeyLayerChange: async (session, layer, bytes) => {
      const k = session.profile.capabilities.keymap;
      if (!k.layers[layer] || bytes.length !== k.layerBytes) {
        throw new Error(i18next.t("common.readFailed"));
      }
      await edit(session, (p) => replaceLayers(p, [{ os: OS_WIN, layer, data: bytes }]));
    },

    recordDeviceSettingChange: (session, field, value) =>
      edit(session, (p) => {
        const c = session.profile.capabilities;
        const size = c.profileBytes;
        const profileBytes =
          c.sleep?.storage === "level" && !p.profileBytes.length ? new Array(size).fill(0) : [...p.profileBytes];
        if (!Number.isInteger(field) || field < 0 || field >= size || profileBytes.length !== size)
          throw new Error(i18next.t("profile.localSaveFailed"));
        profileBytes[field] = value;
        return {
          ...p,
          profileBytes,
          ...(field === c.fields?.debounce ? { light: { ...p.light, debounce: value } } : {}),
        };
      }),

    recordTriggerChange: (session, bytes) => edit(session, (p) => ({ ...p, triggerBytes: [...bytes] })),
    recordPollRateChange: (session, hz) => edit(session, (p) => ({ ...p, pollRateHz: hz })),

    syncOsLayers: (session, os, entries) =>
      edit(session, (p) => ({
        ...replaceLayers(
          p,
          entries.map((e) => ({ ...e, os })),
        ),
        osMode: os,
        profileBytes: patchOsByte(p.profileBytes, os, session.profile),
      })),
  };
});
