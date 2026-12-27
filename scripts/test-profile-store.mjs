// node scripts/test-profile-store.mjs。使用实际 Zustand store 和协议封装，所有 Tauri 命令仅在内存中模拟。
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { bytes, defaults, entries, paged, positions, profileModules, seeded } from "./profile-fixtures.mjs";

const calls = [];
const currents = new Map();
const presets = new Map();
const raw = bytes(seeded.capabilities.profileBytes);
let seq = 0, slot = 0, fail = "";
const commands = {
  dev_disconnect: () => {},
  profiles_reset_current: ({ deviceKey }) => {
    const prefix = `${deviceKey}/`;
    for (const key of currents.keys()) if (key.startsWith(prefix)) currents.delete(key);
  },
  profiles_clear_device: (args) => {
    commands.profiles_reset_current(args);
    presets.delete(args.deviceKey);
  },
  profiles_new: ({ name, osMode }) => ({
    id: String(++seq), name, osMode, profileBytes: [], layers: [], light: null, updatedMs: seq,
  }),
  profiles_get_current: ({ deviceKey, slot }) => currents.get(`${deviceKey}/${slot}`) ?? null,
  profiles_save_current: ({ deviceKey, slot, profile }) => { currents.set(`${deviceKey}/${slot}`, profile); },
  profiles_list: ({ deviceKey }) => [...(presets.get(deviceKey)?.values() ?? [])],
  profiles_save: ({ deviceKey, profile }) => {
    if (!presets.has(deviceKey)) presets.set(deviceKey, new Map());
    presets.get(deviceKey).set(profile.id, profile);
  },
  profiles_delete: ({ deviceKey, id }) => presets.get(deviceKey)?.delete(id),
};

const operations = {
  readProfile: () => raw,
  readEffectColors: () => bytes(15),
  readKeyColors: () => bytes(12),
  writeProfile: ({ bytes }) => { raw.splice(0, raw.length, ...bytes); return true; },
  setOsMode: ({ mode }) => { raw[0] = mode; return true; },
  writeEffectColors: () => true,
  writeKeyColors: () => true,
  writeLayer: () => true,
  readSlot: () => slot,
  readSlotNames: () => ["A", "B", "C"],
  writeSlot: ({ index }) => { slot = index; return true; },
  readPositions: ({ layer, positions }) =>
    positions.reverse().map((pos) => ({ pos, value: [slot, layer, pos, 0] })),
  readPage: () => bytes(20),
  readLayerPage: ({ layer, userLayer }) => {
    assert.equal(userLayer, true);
    return bytes(16, layer);
  },
  readColorPage: () => null,
  readTriggerPage: () => bytes(36),
  readKeymap: () => bytes(24),
  readLight: () => [91, ...bytes(12)],
  readPollRate: () => 1000,
  readColorArea: () => bytes(18),
};

async function invoke(name, args) {
  const device = name === "dev_execute";
  const key = device ? args.operation : name;
  calls.push(key);
  if (key === fail) throw new Error(`failed ${key}`);
  const command = (device ? operations : commands)[key];
  assert.ok(command, `Unexpected command: ${key}`);
  return structuredClone(await command(structuredClone(device ? args.args : args)));
}

const localResources = {
  getProfile(id) {
    if (id === receiver.profile.id) return receiver.profile;
    assert.equal(id, seeded.id);
    return seeded;
  },
  resource(profile, path) {
    assert.ok(profile === seeded || profile === receiver.profile);
    assert.equal(path, "defaults");
    calls.push("readDefaults");
    return defaults;
  },
};

const loadModule = profileModules(invoke, localResources);
const { useProfileStore, CURRENT_ID } = loadModule("./store/profileStore");
const get = useProfileStore.getState;
const current = () => get().currentProfile;
const session = (sessionId, profile, serialNumber) => ({ sessionId, serialNumber, profile });
const local = session(1, seeded, "one");
const receiver = session(7, {
  ...seeded, id: "test:wireless", modelId: "wireless", profileGroup: seeded.modelId,
});
const change = (value) => {
  raw[3] = value;
  return get().recordDeviceSettingChange(local, 3, value);
};
async function connect(device) {
  calls.length = 0;
  await get().load(device);
  assert.equal(get().error, "");
  assert.equal(current().id, CURRENT_ID);
  assert.equal(get().sourcePresetId, null);
}
function checkPassiveLoad() {
  const allowed = ["readProfile", "readEffectColors", "readKeyColors", "readDefaults"];
  assert.deepEqual(calls.filter((c) => !c.startsWith("profiles_") && !allowed.includes(c)), []);
}
async function decide(choice, target = null) {
  const source = get().profiles.find((p) => p.id === get().sourcePresetId);
  const result = target ? get().requestSwitch(local, target) : get().requestLeave(local);
  await setImmediate();
  const prompt = get().pendingUpdate;
  assert.equal(prompt?.name, source.name);
  assert.equal(prompt.switching, !!target);
  prompt.resolve(choice);
  const accepted = await result;
  assert.equal(get().pendingUpdate, null);
  return accepted;
}

// 初次连接只读 Profile 和灯光，八张默认表来自本地资源；设备键位读取和写入均禁止。
await connect(local);
checkPassiveLoad();
assert.equal(current().layers.length, 8);
assert.ok(current().layers.every((l) => l.unverified && l.data[0] === l.os * 4 + l.layer));
assert.deepEqual(get().deviceShadow.layers, []);
assert.equal(calls.filter((key) => key === "readDefaults").length, 8);
const disk = () => currents.get(`${seeded.id}/0`);
assert.deepEqual(disk(), current());
assert.deepEqual(get().profiles, []);

await get().syncOsLayers(local, 0, [{ layer: 1, data: bytes(12, 42) }]);
const a = await get().createFromCurrent(local, "A");
const preset = () => presets.get(seeded.id).get(a.id);
assert.equal(get().sourcePresetId, a.id);
await change(4);
assert.equal(disk().profileBytes[3], 4);
assert.equal(preset().profileBytes[3], 0);
checkPassiveLoad();
get().endSession();
await connect(local);
checkPassiveLoad();
assert.ok(!calls.includes("readDefaults"));
assert.equal(current().layers.find((l) => l.os === 0 && l.layer === 1).data[0], 42);
assert.equal(await get().requestLeave(local), true);

// 预设应用只写已确认的活动层，来源名称变更不构成编辑，改回原值不提示。
const b = await get().createFromCurrent(local, "B");
assert.equal(await get().requestSwitch(local, a.id), true);
assert.equal(calls.filter((c) => c === "writeLayer").length, 1);
assert.equal(current().profileBytes[3], 0);
preset().name = "renamed";
await get().reload(local);
assert.equal(get().sourcePresetId, a.id);
await change(5);
await change(0);
assert.equal(await get().requestLeave(local), true);
await change(6);
assert.equal(await decide("cancel"), false);
assert.equal(await decide("skip"), true);
assert.equal(preset().profileBytes[3], 0);
assert.equal(disk().profileBytes[3], 6);
assert.equal(await decide("update"), true);
assert.equal(preset().name, "renamed");
assert.equal(preset().profileBytes[3], 6);

// 切换前先刷完面板修改。保存失败或取消留在原来源，跳过更新不改写原预设。
const off = get().registerFlush(() => change(7));
assert.equal(await decide("cancel", b.id), false);
off();
assert.equal(disk().profileBytes[3], 7);
fail = "profiles_save";
assert.equal(await decide("update", b.id), false);
assert.equal(get().sourcePresetId, a.id);
assert.equal(preset().profileBytes[3], 6);
fail = "";
assert.equal(await decide("skip", b.id), true);
assert.equal(preset().profileBytes[3], 6);
assert.equal(get().sourcePresetId, b.id);
assert.equal(current().profileBytes[3], 4);
await change(8);
assert.equal(await decide("update", a.id), true);
assert.equal(presets.get(seeded.id).get(b.id).profileBytes[3], 8);
assert.equal(current().profileBytes[3], 6);
await change(11);
assert.equal(await decide("skip", a.id), true);
assert.equal(current().profileBytes[3], 6);
assert.equal(preset().profileBytes[3], 6);

// 应用失败不提前切换来源；删除来源仅清标记，当前配置独立保留。
fail = "setOsMode";
assert.equal(await get().requestSwitch(local, b.id), false);
assert.equal(get().deviceShadow, null);
assert.equal(get().sourcePresetId, a.id);
assert.equal(disk().profileBytes[3], 6);
fail = "profiles_delete";
await assert.rejects(get().removeFromStore(local, a.id));
assert.equal(get().sourcePresetId, a.id);
fail = "";
await get().removeFromStore(local, a.id);
assert.equal(get().sourcePresetId, null);
assert.deepEqual(current(), disk());

// 本地保存失败保留当前编辑，后续 flush 重试；旧会话写入不能覆盖新会话。
fail = "profiles_save_current";
await assert.rejects(change(9));
assert.equal(await get().requestLeave(local), false);
assert.equal(current().profileBytes[3], 9);
assert.equal(disk().profileBytes[3], 6);
fail = "";
assert.equal(await get().flushEdits(), true);
assert.equal(disk().profileBytes[3], 9);
assert.equal(get().error, "");

// 挂起第一笔落盘，第二笔已在内存生效，随后按提交次序持久化。
const saveCurrent = commands.profiles_save_current;
let resume;
const firstWrite = new Promise((resolve) => { resume = resolve; });
commands.profiles_save_current = async (args) => {
  if (args.profile.profileBytes[3] === 10) await firstWrite;
  saveCurrent(args);
};
const writes = [change(10), change(11)];
await setImmediate();
assert.equal(current().profileBytes[3], 11);
assert.equal(disk().profileBytes[3], 9);
resume();
await Promise.all(writes);
commands.profiles_save_current = saveCurrent;
assert.equal(disk().profileBytes[3], 11);

get().setLightPending(true);
const pending = get().flushEdits();
raw[3] = 2;
await connect(session(2, seeded, "two"));
assert.equal(await pending, false);
await get().recordDeviceSettingChange(local, 3, 99);
checkPassiveLoad();
assert.equal(current().profileBytes[3], 11);
assert.equal(get().deviceShadow.profileBytes[3], 2);
assert.equal(disk().profileBytes[3], 11);
assert.equal(currents.size, 1);
assert.equal(current().layers.find((l) => l.os === 0 && l.layer === 1).data[0], 42);

// 同型号的另一连接复用当前配置与预设，序列号和接口路径不影响存档。
await connect(receiver);
checkPassiveLoad();
assert.equal(current().profileBytes[3], 11);
assert.ok(get().profiles.some((p) => p.id === b.id));
await get().recordDeviceSettingChange(receiver, 3, 12);
const wirelessPreset = await get().createFromCurrent(receiver, "wireless");
assert.equal(disk().profileBytes[3], 12);
assert.equal(currents.size, 1);
await connect(local);
checkPassiveLoad();
assert.ok(get().profiles.some((p) => p.id === wirelessPreset.id));
assert.equal(current().profileBytes[3], 12);
await get().invalidateCurrent(local);
checkPassiveLoad();
assert.equal(disk().profileBytes[3], 2);
assert.ok(current().layers.every((l) => l.unverified));

// Mac：默认层编辑后，重选原预设只恢复已编辑的层；返回主页只写本地。
raw[0] = 1;
const mac = session(6, seeded, "mac");
await connect(mac);
const macDefault = await get().createFromCurrent(mac, "mac-default");
const app = loadModule("./store/appStore").useAppStore;
app.setState({ session: mac, tab: "keymap" });
const macLayer = () => current().layers.find((l) => l.os === 1 && l.layer === 0);
await get().syncOsLayers(mac, 1, [{ layer: 0, data: bytes(12, 13) }]);
await app.getState().setTab("device");
assert.equal(get().pendingUpdate, null);
assert.equal(app.getState().tab, "device");
const reset = get().requestSwitch(mac, macDefault.id);
await setImmediate();
get().pendingUpdate.resolve("skip");
assert.ok(await reset);
assert.equal(macLayer().data[0], 4);
assert.equal(calls.filter((c) => c === "writeLayer").length, 1);
assert.equal(current().layers.filter((l) => l.unverified).length, 7);
assert.ok(await get().requestLeave(mac));
await get().syncOsLayers(mac, 1, [{ layer: 0, data: bytes(12, 18) }]);
for (const choice of ["cancel", "skip"]) {
  const leaving = app.getState().disconnect();
  await setImmediate();
  assert.equal(get().pendingUpdate.switching, false);
  get().pendingUpdate.resolve(choice);
  await leaving;
  assert.equal(app.getState().session, choice === "cancel" ? mac : null);
}
assert.equal(calls.filter((c) => c === "dev_disconnect").length, 1);
raw[3] = 31;
await connect(mac);
checkPassiveLoad();
assert.equal(current().osMode, 1);
assert.equal(macLayer().data[0], 18);
assert.equal(get().deviceShadow.profileBytes[3], 31);
assert.notEqual(current().profileBytes[3], 31);
await get().invalidateCurrent(mac);
assert.ok(macLayer().unverified);
assert.equal(current().profileBytes[3], 31);
assert.ok(get().profiles.some((p) => p.id === macDefault.id));
assert.equal(disk().profileBytes[3], 31);

// 位置表：按位置补空洞、保留独立槽位、忽略旧槽回包、禁止另存为预设。
const boardSlots = session(3, positions);
await connect(boardSlots);
assert.equal(current().layers.length, 3);
assert.deepEqual(current().layers[2].data, [...bytes(4), 0, 2, 1, 0, ...bytes(4), 0, 2, 3, 0]);
assert.equal(await get().createFromCurrent(boardSlots, "unsupported"), null);
await get().switchDeviceSlot(boardSlots, 1);
await get().recordPositionLayer(boardSlots, 0, 2, bytes(16, 99));
assert.equal(currents.get(`${positions.id}/1`).layers[2].data[4], 1);
assert.equal(currents.get(`${positions.id}/0`).layers[2].data[4], 0);

// 单项写入按板载槽选择层；跨槽拒绝写入。按页写入的两层键位、回报率和触发数据随当前配置恢复。
const singleEntry = session(4, entries);
await connect(singleEntry);
assert.deepEqual(current().layers.map((l) => l.data[0]), [4, 5]);
assert.equal(current().light.speed, 6);
await get().recordLightChange(singleEntry, { mode: 3, brightness: 9, speed: 4, singleColor: 1, color: 0x102030 });
assert.deepEqual(current().profileBytes.slice(0, 10), [0, 3, 0, 9, 2, 0, 0, 16, 32, 48]);
const pagePreset = await get().createFromCurrent(singleEntry, "singleEntry");
slot = 2;
assert.equal(await get().requestSwitch(singleEntry, pagePreset.id), false);
assert.ok(!calls.some((c) => c.startsWith("write")));
const byPage = session(5, paged);
await connect(byPage);
await get().recordKeyLayerChange(byPage, 1, bytes(24, 23));
await get().recordPollRateChange(byPage, 500);
await get().recordTriggerChange(byPage, bytes(7, 17));
await connect(byPage);
assert.equal(current().layers.find((l) => l.layer === 1).data[0], 23);
assert.equal(current().pollRateHz, 500);
assert.equal(current().triggerBytes[0], 17);
assert.ok(calls.every((c) => c.startsWith("profiles_")));
await get().createFromCurrent(byPage, "byPage");
await get().recordLightChange(byPage, { brightness: 1, color: 0, rgb: 0 });
await get().recordLightChange(byPage, { brightness: 0, color: 0, rgb: 0 });
assert.ok(await get().requestLeave(byPage));
// 灯光模式参数、效果表和逐键颜色应使用各自声明的字段位置。
await connect(local);
await get().recordLightChange(local, { mode: 2, brightness: 4, speed: 2, color: 6, rgb: 0x112233 });
assert.equal(current().profileBytes[6], 2);
assert.deepEqual(current().profileBytes.slice(16, 18), [4, 22]);
assert.deepEqual(current().ledEffect.slice(6, 9), [17, 34, 51]);
await get().recordKeyColorsChange(local, bytes(12, 42));
assert.deepEqual(current().profileBytes.slice(5, 7), [2, 4]);
assert.deepEqual(disk().ledColors, bytes(12, 42));
checkPassiveLoad();

// 从接收器清除本地数据后，主连接也只剩重新读取的当前配置，其他型号的预设不受影响。
await connect(receiver);
assert.ok(get().profiles.some((p) => p.id === wirelessPreset.id));
await get().clearLocalData(receiver);
assert.equal(get().error, "");
assert.deepEqual(get().profiles, []);
assert.deepEqual(current().ledColors, bytes(12));
checkPassiveLoad();
await connect(local);
assert.deepEqual(get().profiles, []);
assert.deepEqual(current().ledColors, bytes(12));
assert.ok(presets.get(entries.id).has(pagePreset.id));
checkPassiveLoad();
console.log("Profile store checks passed.");
