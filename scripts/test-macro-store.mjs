// Exercise the production codecs and preset switcher with an in-memory device.
import assert from "node:assert/strict";
import { bytes, profileModules } from "./profile-fixtures.mjs";

const cache = new Map();
const banks = new Map();
let slot = 0, unreadable = false, globalBank;
const commands = [], presets = [];
const macroWrites = () => commands.filter(op => op.startsWith("writeMacro"));
let catalog;
const load = profileModules(async (name, args) => {
  if (name === "macros_list" || name === "macros_save") {
    const key = [args.deviceKey, args.slot].join("/");
    if (name === "macros_save") cache.set(key, structuredClone(args.macros));
    return structuredClone(cache.get(key) ?? []);
  }
  if (name === "profiles_new") return { ...args, id: "test-preset", updatedMs: 1 };
  if (name === "profiles_save") return presets.push(structuredClone(args.profile));
  if (name === "profiles_save_current") {
    assert.ok(!("macros" in args.profile));
    return;
  }
  assert.equal(name, "dev_execute");
  const { operation: op, args: data } = args;
  commands.push(op);
  if (unreadable && op.startsWith("readMacro")) throw new Error("offline");
  switch (op) {
    case "readSlot": return slot;
    case "readLayerPage": return bytes(8);
    case "readMacroBank": return globalBank;
    case "readMacroSlot": return banks.get(data.slot);
    case "writeMacroBank": globalBank = data.data; return true;
    case "writeMacroSlot": banks.set(data.slot, data.data); return true;
    case "writeKeymap": case "writeEntry": case "writeLayer": return true;
    default: throw new Error(op);
  }
}, { resource: () => catalog });
const { arrangeMacroImport, saveMacros, loadMacros, MissingMacroBindings } = load("./store/macroStore");
const { applyToDevice } = load("./store/profileDevice");
const { useProfileStore } = load("./store/profileStore");
const { serializeSlot } = load("./macroformat");
const { exportDocument, importDocument } = load("./profileExchange");
const { sameProfileContent } = load("./store/profileContent");

function device(storage, strategy, extra) {
  return {
    sessionId: 8, profile: {
      id: "fixture:" + storage, pluginId: "fixture", modelId: storage, catalog: "actions",
      slots: storage === "directory" ? 4 : 1,
      capabilities: {
        keymap: { strategy, entrySize: 4, entries: 2, layerBytes: 8, systems: ["OS"], layers: ["Base"], slotStride: 1 },
        profile: { apply: true, initialKeymap: "device" },
        macros: { storage, slots: 3, blockBytes: 128, ...extra },
      },
    },
  };
}
const record = { size: 5, state: [0, 0, 1], down: 1, kind: [0, 1, 3], delay: [1, "le"], key: 3 };
const global = device("global", "wholeLayer", { record, encoding: "utf8", directoryStride: 4, lengthOffset: 2 });
const directory = device("directory", "singleEntry", {
  record: { ...record, last: [4, 7, 1] }, dataOffset: 10, emptyOffset: 6, marker: [0, 1, 0, 0], directoryStride: 2,
});
const physical = device("slots", "pagedLayer", {
  record, dataOffset: 6, idOffset: 0, lengthOffset: 1, triggerOffset: 2, repeatOffset: 3,
  repeatMode: 1, maxTrigger: 3, definitions: 10, duplicateMask: 128,
});
const makeMacro = key => ({
  name: "Key " + key, actions: [0, 1].map(action => ({ action, key, keyType: 0, delayMs: 15 })),
});
const empty = { name: "", actions: [] };
const preset = (entry) => ({
  id: "base", name: "preset", osMode: 0, profileBytes: [], light: null, updatedMs: 1,
  layers: [{ os: 0, layer: 0, data: [...bytes(4), ...entry] }],
});
const bound = preset([81, 2, 1, 3]);
const normal = preset([0, 0, 0, 0]);
catalog = { actions: { macro: [81, "macroIndex", "mode", "count"] } };

for (const session of [global, directory]) {
  slot = session === directory ? 2 : 0;
  await saveMacros(session, slot, [makeMacro(4), empty, makeMacro(7)]);
  const loaded = await loadMacros(session, slot);
  assert.equal(loaded.list[1].actions.length, 0);
  assert.deepEqual(loaded.list[2], makeMacro(7), "an empty position must not renumber the next macro");
  commands.length = 0;
  const reordered = loaded.list.map((m, slot) => ({ ...m, slot })).reverse();
  const draft = arrangeMacroImport(session.profile, [], reordered, 0, false);
  assert.equal(draft[1].actions.length, 0);
  assert.deepEqual(draft[2].actions, makeMacro(7).actions);
  const single = arrangeMacroImport(session.profile, draft, [makeMacro(11)], 1, true);
  assert.deepEqual(single[1].actions, makeMacro(11).actions);
  assert.deepEqual(single[2], draft[2]);
  assert.equal(draft[1].actions.length, 0);
  assert.throws(() => arrangeMacroImport(session.profile, [], [reordered[0], reordered[0], reordered[2]], 0, false));
  assert.deepEqual(commands, [], "importing a macro only prepares a draft");
  const original = structuredClone(bound);
  useProfileStore.setState({
    currentProfile: structuredClone(bound), sessionId: session.sessionId, profiles: [],
    sourcePresetId: null, deviceSlotIndex: slot, deviceShadow: null, missingBindings: [],
  });
  const get = useProfileStore.getState;
  const created = await get().createFromCurrent(session, "named");
  assert.ok(created && !("macros" in created));
  const doc = exportDocument(session.profile, created, 0);
  assert.ok(!("macros" in doc.content.profile));
  assert.deepEqual(importDocument(session.profile, doc.content).p.layers, original.layers);
  await saveMacros(session, slot, [makeMacro(4), empty, makeMacro(9)]);
  assert.ok(sameProfileContent(original, get().currentProfile));
  commands.length = 0;
  assert.equal(await get().requestSwitch(session, created.id), true, get().error + commands.join());
  assert.deepEqual(macroWrites(), []);
  assert.ok(commands.includes(session === directory ? "writeEntry" : "writeLayer"));
  assert.deepEqual((await loadMacros(session, slot)).list[2], makeMacro(9));

  unreadable = true;
  const fallback = await loadMacros(session, slot);
  assert.match(fallback.readError, /offline/);
  assert.deepEqual(fallback.list[2], makeMacro(9));
  commands.length = 0;
  await assert.rejects(applyToDevice(session, bound, null, slot), /offline/);
  assert.ok(commands.every(op => op.startsWith("read")));
  unreadable = false;
  await saveMacros(session, slot, [makeMacro(4), empty, empty]);
  commands.length = 0;
  const before = get().currentProfile;
  assert.equal(await get().requestSwitch(session, created.id), false);
  assert.equal(get().currentProfile, before);
  assert.match(get().missingBindings[0], /M3/);
  assert.ok(commands.every(op => op.startsWith("read")));
  commands.length = 0;
  await applyToDevice(session, normal, null, slot);
  assert.ok(commands.every(op => !op.includes("Macro")));
}
assert.ok(presets.every(p => !("macros" in p)));

// Device slot changes must select a different cache and cannot redirect a pending macro save.
slot = 1;
await saveMacros(directory, slot, [makeMacro(8), empty, makeMacro(10)]);
await assert.rejects(saveMacros(directory, 2, [empty, empty, empty]));
unreadable = true;
assert.equal((await loadMacros(directory, 1)).list[2].name, "Key 10");
assert.equal((await loadMacros(directory, 2)).list[2].actions.length, 0);
unreadable = false;

// A physical binding must exist and refer to the correct definition, even when its slot differs.
slot = 0;
catalog = { actions: { macro: [81, "physicalUsage", "slot", "macroIndex"] } };
banks.clear();
for (let i = 0; i < 3; ++i) banks.set(i, bytes(128));
banks.set(1, serializeSlot({ ...makeMacro(4), definitionId: 6 }, 1, physical.profile));
commands.length = 0;
await applyToDevice(physical, preset([81, 4, 1, 6]), null, 0);
assert.deepEqual(macroWrites(), []);
assert.ok(commands.includes("writeKeymap"));
commands.length = 0;
await assert.rejects(applyToDevice(physical, preset([81, 4, 1, 7]), null, 0), MissingMacroBindings);
await assert.rejects(applyToDevice(physical, preset([81, 4, 0, 6]), null, 0), MissingMacroBindings);
assert.ok(commands.every(op => op.startsWith("read")));
console.log("Macro storage, binding checks and zero macro writes during preset switches passed.");
