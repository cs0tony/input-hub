// Offline tests use deliberately nonstandard byte orders, offsets, key indices and effect values.
// No installed plugin, window, Tauri runtime or keyboard is needed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import * as jsx from "react/jsx-runtime";
import ts from "typescript";

function load(file, dependencies = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL("../src/" + file, import.meta.url), "utf8"), {
    fileName: file,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
    },
  });
  const exports = {};
  new Function("exports", "require", outputText)(exports, id => {
    if (!(id in dependencies)) throw new Error(file + " unexpected dependency: " + id);
    return dependencies[id];
  });
  return exports;
}

const catalog = {
  actions: {
    normal: ["usage", "modifiers", 11],
    macro: [81, "macroIndex", "modeOrCount"],
    fn: [44, "*", "*"],
  },
  usageMap: { 97: [44, 7, 2] },
  byteOrder: "little", countMode: 5, maxRepeat: 12,
};
const keys = [4, 5, 97].map((hidCode, index) => ({ hidCode, index, name: "K" + index, x: index, y: 0, w: 1, h: 1 }));
const layout = { widthUnits: 3, heightUnits: 1, keys };
const resources = { "fixture:board": layout, "fixture:catalog": catalog };
const plugin = {
  resourceById: key => resources[key],
  resource: (profile, key) => resources[profile.pluginId + ":" + key],
};
const actions = load("keycatalog.ts", { "./api/plugins": plugin });
const { encodeAction, decodeAction, actionNumber, actionBytes } = actions;
const raw = [255, 0, 1];
assert.equal(actionNumber(catalog, raw), 65791);
assert.deepEqual(actionBytes(catalog, 3, 65791), raw);
assert.deepEqual(actionBytes({}, 4, 0xff000001), [255, 0, 0, 1]);
assert.throws(() => actionBytes(catalog, 1, 256));
const wrapped = { kind: "macro", usage: 0, macroIndex: 6, mode: 5, count: 10 };
assert.deepEqual(encodeAction(catalog, 3, wrapped), [81, 6, 10]);
assert.deepEqual(decodeAction(catalog, [0, 81, 6, 10], 1, 3), wrapped);
assert.equal(decodeAction(catalog, [81, 6, 99], 0, 3).mode, 99);
assert.equal(decodeAction(catalog, [44, 7, 2], 0, 3).kind, "fn");
assert.equal(decodeAction(catalog, [45, 7, 2], 0, 3).kind, "none");
assert.equal(decodeAction(catalog, [45, 7], 0, 3).kind, "none");
assert.throws(() => encodeAction(catalog, 3, { kind: "fn", usage: 0 }));
assert.throws(() => encodeAction(catalog, 4, wrapped));
assert.throws(() => encodeAction(catalog, 3, { ...wrapped, count: -1 }));

const original = [4, 0, 11, 5, 0, 11, 44, 7, 2];
const profile = {
  id: "fixture:model", pluginId: "fixture", catalog: "catalog", layout: "fixture:board",
  capabilities: { keymap: { strategy: "wholeLayer", systems: ["default"], layers: ["default"], entrySize: 3, layerBytes: 9 } },
};
const session = { sessionId: 18, profile };
let calls = [];
const io = {
  async readLayerPage(...args) {
    calls.push(["readLayerPage", ...args]);
    return [44, 7, 2, 5, 0, 11, 4, 0, 11];
  },
  async writeLayer(...args) { calls.push(["writeLayer", ...args]); return true; },
};
const boards = load("layouts.ts", {
  "./api/device": io, "./api/plugins": plugin, "./keycatalog": actions,
});
resources["fixture:dynamic"] = { ...layout, resolve: { entries: 3, layer: 6 } };
const dynamic = { ...profile, layout: "fixture:dynamic" };
assert.equal(boards.getLayout(dynamic), null);
await boards.resolveLayout({ ...session, profile: dynamic });
assert.deepEqual(calls, [["readLayerPage", 18, 6, false]]);
assert.deepEqual(boards.getLayout(dynamic).keys.map(k => k.index), [2, 1, 0]);
assert.equal(boards.getLayout({ ...dynamic }), null);
assert.deepEqual(keys.map(k => k.index), [0, 1, 2]);
calls = [];

const lights = load("lighting.ts");
const page = {
  storage: "page", profileBytes: 11, speed: { min: 0, max: 8, invert: true }, brightness: { min: 0, max: 80 },
  fields: { mode: 2, brightness: 1, speed: 4, direction: 0, colorMode: 5, rgb: 7 },
  effects: [41, 42], labels: { en: { 41: "Pulse", 42: "Paint" } }, customMode: 42,
  layout: "interleaved", count: 3,
};
const bytes = [3, 20, 41, 88, 3, 0, 99, 34, 55, 255, 40];
const decoded = lights.decodePage(page, bytes);
assert.deepEqual(decoded, { effect: 41, brightness: 20, speed: 5, direction: 3, singleColor: true, color: "#2237ff" });
assert.equal(lights.decodePage(page, bytes.slice(1)), null);
assert.deepEqual(lights.patchLightPage(page, bytes, { ...decoded, color: "#101112", speed: 7 }),
  [3, 20, 41, 88, 1, 0, 99, 16, 17, 18, 40]);
assert.equal(bytes[4], 3);
const zone = {
  ...page, storage: "zone", profileBytes: undefined, responseFields: { 3: 88 },
  fields: { ...page.fields, bg: 11, power: 10 }, maxDirection: 2,
};
assert.equal(lights.decodePage(zone, bytes), null);
const zoneData = [...bytes, 1, 2, 3];
assert.equal(lights.decodePage(zone, zoneData).direction, 0);
assert.deepEqual(lights.decodePage(zone, zoneData).bg, [1, 2, 3]);
assert.equal(lights.decodePage({ ...zone, responseFields: { 3: 4 } }, zoneData), null);
const packed = {
  storage: "profile", fields: { mode: 1 }, profileBytes: 9, effectBytes: 12, effectStride: 6,
  paramsOffset: 3, paramsStride: 4, speedShift: 3, colorMask: 7,
};
const current = {
  profileBytes: [0, 1, 0, 0, 0, 0, 0, 9, 27],
  ledEffect: [0, 0, 0, 0, 0, 0, 12, 19, 129, 0, 0, 0],
};
assert.deepEqual(lights.storedLight(packed, current), {
  effect: 1, brightness: 9, speed: 3, direction: 0, singleColor: true, mixing: true, color: "#0c1381",
});
for (const format of ["planar", "interleaved"]) {
  const spec = { ...page, layout: format };
  const colors = new Map([[0, "#ff0000"], [2, "#012345"]]);
  const encoded = lights.patchColors(spec, Array(9).fill(9), colors, true);
  assert.deepEqual(encoded, format === "planar" ? [255, 0, 1, 0, 0, 35, 0, 0, 69] : [255, 0, 0, 0, 0, 0, 1, 35, 69]);
  assert.deepEqual(lights.decodeKeyColors(spec, encoded), colors);
  assert.deepEqual(lights.patchColors(spec, encoded, new Map(), false), encoded);
  assert.throws(() => lights.patchColors(spec, encoded, new Map([[3, "#192837"]]), false));
  assert.equal(lights.decodeKeyColors(spec, [1]), null);
}

// Exercise actual panel callbacks and the flush hook, without any window or device.
const state = {
  sessionId: session.sessionId,
  currentProfile: { osMode: 0, profileBytes: bytes, layers: [{ os: 0, layer: 0, data: original }] },
  registerFlush(callback) { state.flush = callback; return () => {}; },
  async syncOsLayers(_, os, layers) { calls.push(["persist", os, layers[0].data]); },
  setLightPending(value) { state.lightPending = value; },
  async recordLightChange(_, change) { calls.push(["recordLight", change]); },
  async recordKeyColorsChange(_, colors) { calls.push(["recordColors", colors]); },
};
const dependencies = {
  "react/jsx-runtime": jsx,
  "react-i18next": { useTranslation: () => ({ t: id => id, i18n: { language: "en" } }) },
  "@stylexjs/stylex": { create: s => s, props: () => ({}) },
  "../../api/device": io, "../../api/profiles": load("api/profiles.ts", { "@tauri-apps/api/core": {} }),
  "../../keycatalog": actions, "../../layouts": boards, "../../lighting": lights,
  "../../keycodes": load("keycodes.ts"), "../../macKeys": {},
  "../../profileApply": { OS_WIN: 0, OS_MAC: 1 },
  "../../store/macroStore": {},
  "../../store/profileStore": {
    useProfileStore: Object.assign(selector => selector(state), { getState: () => state }),
    activeSlot: async () => 2,
  },
  "../../store/appStore": { useAppStore: selector => selector({ setMessage() {} }) },
  "../../theme/tokens.stylex": { vars: {} },
  "./useSleepMinutes": { useSleepMinutes: () => ({}) },
  "../KeyboardView": { default: "board" }, "../ui/Button": { default: "button" },
  "../ui/Slider": { default: "slider" }, "../ui/Switch": { default: "switch" },
  "../ui/Dialog": { default: "dialog", Dialog: "dialog", dialogStyles: {} },
  "../ui/Select": { default: "select" }, "../ui/ScrollArea": { default: "scroll" },
  "../ui/bits": { panelStyles: {}, Hint: "hint", Busy: "busy" },
  "../ui/ColorPicker": new Proxy({}, { get: (_, name) => name }),
};

function mount(file, wrapper = false) {
  const hooks = [];
  let cursor = 0;
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in hooks)) hooks[i] = typeof initial === "function" ? initial() : initial;
      return [hooks[i], next => { hooks[i] = typeof next === "function" ? next(hooks[i]) : next; }];
    },
    useRef: current => react.useState({ current })[0],
    useEffect(effect) {
      const i = cursor++;
      if (!(i in hooks)) hooks[i] = effect();
    },
  };
  const component = load("components/panels/" + file + ".tsx", { ...dependencies, react }).default;
  function nodes(node) {
    if (Array.isArray(node)) return node.flatMap(nodes);
    return node?.props && node.props.open !== false ? [node, ...nodes(node.props.children)] : [];
  }
  return (type, text) => {
    cursor = 0;
    const root = component({ session });
    const all = nodes(wrapper ? root.type(root.props) : root);
    const element = all.find(el => el.type === type && (!text || el.props.children === text));
    assert.ok(element, "Missing " + type + " " + (text ?? ""));
    return element.props;
  };
}

const findKey = mount("LayerEditor");
findKey("board").onKeyClick(keys[0]);
findKey("button", "C").onClick();
assert.deepEqual(calls, []);
await state.flush();
const expectedLayer = [6, 0, 11, ...original.slice(3)];
assert.deepEqual(calls, [["writeLayer", 18, 0, 0, expectedLayer], ["persist", 0, expectedLayer]]);
assert.equal(original[0], 4);

// Plugin labels belong to a catalog, never to the application-wide translation namespace.
catalog.keys = [{ name: "special", raw: actionNumber(catalog, [4, 0, 11]), label: "Default" }];
catalog.translations = { en: { special: "Alternate" } };
assert.equal(mount("LayerEditor")("board").keyLabel(keys[0]), "Alternate");

profile.capabilities.lighting = page;
Object.assign(io, {
  async readPage(id, slot) { calls.push(["readPage", id, slot]); return bytes; },
  async writePage(...args) { calls.push(["writePage", ...args]); },
  async readColorPage(id, slot) { calls.push(["readColors", id, slot]); return Array(9).fill(7); },
  async writeColorPage(...args) { calls.push(["writeColors", ...args]); },
});
calls = [];
const findLight = mount("LightPanel", true);
findLight("board");
assert.equal(findLight("select").options[1].label, "Paint");
assert.deepEqual(calls, []);
findLight("select").onChange("42");
await state.flush();
await setImmediate();
assert.deepEqual(calls.map(c => c[0]), ["readPage", "writePage", "recordLight"]);
assert.deepEqual(calls[1], ["writePage", 18, 2, [3, 20, 42, ...bytes.slice(3)]]);
assert.equal(state.lightPending, false);
console.log("Keyboard layouts, JSON key actions, light tables and panel writes passed.");
