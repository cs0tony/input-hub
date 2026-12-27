// 运行 node scripts/test-profile-ui.mjs。只渲染组件返回的元素并执行其事件，不连接设备或写文件。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import * as jsx from "react/jsx-runtime";
import ts from "typescript";
import { bytes, positions, profileModules, seeded } from "./profile-fixtures.mjs";

const load = profileModules();
const exchange = load("./profileExchange");
const { CURRENT_ID } = load("./profileApply");
const session = { sessionId: 1, profile: seeded };
const store = (state) => Object.assign((selector) => selector(state), { getState: () => state });
const snapshot = (id, value) => ({
  id, name: id, osMode: 0, profileBytes: bytes(seeded.capabilities.profileBytes), light: null,
  ledColors: bytes(12), ledEffect: bytes(15),
  layers: Array.from({ length: 8 }, (_, i) => ({
    os: Math.floor(i / 4), layer: i % 4, data: bytes(12, value), unverified: i === 0,
  })),
});
const exported = [];
const switches = [];
let savedAs;
const profiles = {
  currentProfile: snapshot(CURRENT_ID, 1),
  profiles: [snapshot("other", 2), snapshot("source", 3)],
  sourcePresetId: "source",
  deviceSlotIndex: 1,
  deviceSlotNames: ["A", "B", "C"],
  async requestSwitch(_, id) { switches.push(id); return false; },
  async createFromCurrent(_, name) { savedAs = name; return snapshot(name, 1); },
  async flushEdits() { return true; },
};

const mocks = {
  "react/jsx-runtime": jsx,
  "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
  "@stylexjs/stylex": { create: (styles) => styles, props: () => ({}) },
  "lucide-react": { Check: "check", ChevronDown: "down", ChevronLeft: "left" },
  "@tauri-apps/api/path": { join: (_, name) => name },
  "@tauri-apps/plugin-dialog": { save: ({ defaultPath }) => defaultPath },
  "../../api/profiles": {
    profileKey: load("./api/profiles").profileKey,
    profilesDownloadDir: async () => "",
    profilesExportOfficial: async (_, content) => exported.push(JSON.parse(content)),
  },
  "../../store/profileStore": { CURRENT_ID, useProfileStore: store(profiles) },
  "../../store/appStore": { useAppStore: store({ session, setMessage() {} }) },
  "../../api/device": {},
  "../../profileApply": load("./profileApply"),
  "../../profileExchange": exchange,
  "../../deviceImages": { getDeviceImage: () => null },
  "../../layouts": { getLayout: () => ({ keys: [{ index: 1 }, { index: 3 }] }) },
  "../../theme/tokens.stylex": { vars: {} },
  "../ui/Button": { default: "button" },
  "../ui/bits": { Busy: "busy" },
  "../ui/Dialog": { Dialog: "dialog", PromptDialog: "prompt", dialogStyles: {} },
};

// 用项目的 TS 编译器加载真实 TSX，替换设备接口和 hooks，按翻译键查找操作，避免依赖文案或 CSS 类名。
function mount(path) {
  const source = readFileSync(new URL(`../src/components/${path}.tsx`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2021, module: ts.ModuleKind.CommonJS },
  });
  let cursor = 0;
  const state = [];
  const react = {
    useRef: (current) => ({ current }), useEffect() {},
    useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = initial;
      return [state[index], (next) => {
        state[index] = typeof next === "function" ? next(state[index]) : next;
      }];
    },
  };
  const exports = {};
  new Function("exports", "require", outputText)(exports, (id) => id === "react" ? react : mocks[id]);
  function render() {
    cursor = 0;
    return exports.default({ session });
  }
  function nodes(element) {
    if (Array.isArray(element)) return element.flatMap(nodes);
    if (element?.props?.open === false) return [];
    if (!element?.props) return [element];
    return [element, ...nodes(element.props.children), ...nodes(element.props.footer)];
  }
  const find = (type, label, root = render()) => nodes(root).filter((n) =>
    n?.type === type && (!label || nodes(n).includes(label)));
  async function click(button) {
    assert.ok(button && !button.props.disabled, "应存在可用按钮");
    button.props.onClick();
    await setImmediate();
  }
  return { find, click, buttons: (key, root) => find("button", key, root) };
}

const bar = mount("layout/BottomBar");
await bar.click(bar.buttons("profile.currentName")[0]);
const current = bar.buttons("profile.currentName").find((b) => b.props["aria-current"]);
assert.equal(bar.buttons("profile.sourcePreset").length, 1);
assert.equal(bar.buttons("profile.sourcePreset")[0].key, "source");
await bar.click(current);
assert.deepEqual(switches, []);
await bar.click(bar.buttons("profile.currentName")[0]);
await bar.click(bar.buttons("profile.sourcePreset")[0]);
assert.deepEqual(switches, ["source"]);

const panel = mount("panels/ProfileManagerPanel");
const currentRow = () => panel.find("div", "profile.currentName").find((row) => row.props["aria-current"]);
const sourceRow = () => panel.find("div", "profile.sourcePreset").find((row) => row.key === "source");
assert.ok(currentRow() && sourceRow());
await panel.click(panel.buttons("profile.saveAs")[0]);
const input = panel.find("input").find((n) => n.props.type !== "file");
input.props.onChange({ target: { value: "copy" } });
await panel.click(panel.buttons("common.confirm")[0]);
assert.equal(savedAs, "copy");

// 刷写期间替换对象，旧闭包导出会读到旧值。当前配置和来源预设必须分别导出。
profiles.flushEdits = async () => {
  profiles.currentProfile = snapshot(CURRENT_ID, 10);
  profiles.profiles[1] = snapshot("source", 30);
  return true;
};
await panel.click(panel.buttons("kb.export", currentRow())[0]);
await panel.click(panel.buttons("kb.export", sourceRow())[0]);
assert.deepEqual(exported.map((e) => e.profile.layers[0].data[0]), [10, 30]);
assert.ok(exported.every((e) => e.profile.layers[0].unverified));
profiles.flushEdits = async () => false;
await panel.click(panel.buttons("kb.export", currentRow())[0]);
assert.equal(exported.length, 2);

session.profile = positions;
profiles.flushEdits = async () => true;
const slots = mount("layout/BottomBar");
await slots.click(slots.buttons("B")[0]);
assert.equal(slots.buttons("profile.renameDeviceSlot").length, 1);
assert.equal(slots.buttons("profile.exportCurrent").length, 1);
profiles.currentProfile.layers = [0, 1].map((layer) => ({ os: 0, layer, data: Array(16).fill(0) }));
const readOnly = mount("panels/ProfileManagerPanel");
for (const key of ["profile.saveAs", "profile.applyBack", "kb.import"]) {
  assert.equal(readOnly.buttons(key).length, 0);
}
assert.ok(readOnly.buttons("kb.export")[0].props.disabled);
profiles.currentProfile.layers.push({ os: 0, layer: 2, data: Array(15).fill(0) });
assert.ok(readOnly.buttons("kb.export")[0].props.disabled);
profiles.currentProfile.layers[2].data.push(42);
await readOnly.click(readOnly.buttons("kb.export")[0]);
assert.equal(exported[2].pluginId, positions.pluginId);
assert.equal(exported[2].deviceId, positions.modelId);
assert.deepEqual(exported[2].profile.layers, profiles.currentProfile.layers);
assert.throws(() => exchange.importDocument(positions, exported[2]));

// 同一型号的不同连接共用主型号 ID，原生文档必须同时匹配插件和主型号。
assert.deepEqual(exchange.importDocument(seeded, exported[0]).p.layers, exported[0].profile.layers);
assert.throws(() => exchange.importDocument(seeded, { ...exported[0], pluginId: "other" }));
assert.throws(() => exchange.importDocument(seeded, { ...exported[0], deviceId: "other" }));
const receiver = { ...seeded, id: "test:wireless", modelId: "wireless", profileGroup: seeded.modelId };
const alternate = { ...receiver, id: "test:alternate", modelId: "alternate" };
const shared = exchange.exportDocument(receiver, snapshot("receiver", 11), 1).content;
assert.equal(shared.deviceId, seeded.modelId);
for (const connection of [seeded, receiver, alternate]) {
  const imported = exchange.importDocument(connection, shared);
  assert.equal(imported.modelUnverified, false);
  assert.equal(imported.p.name, "receiver");
}
for (const deviceId of [receiver.modelId, alternate.modelId, undefined])
  assert.throws(() => exchange.importDocument(receiver, { ...shared, deviceId }));
for (const pluginId of ["other", undefined])
  assert.throws(() => exchange.importDocument(receiver, { ...shared, pluginId }));

// 未确认的键位层保留在原生文档中，宏绑定只占用键位记录。
const device = structuredClone(seeded);
device.capabilities.exchange = {
  format: "indexedBytes", extension: "fixture", layerPadding: 19, colorPadding: 21,
  fields: { layers: "tables", profileBytes: "main", ledEffect: "modes", ledColors: "pixels" },
};
const complete = snapshot("round-trip", 24);
complete.layers[0].data.splice(0, 3, 112, 2, 1);
const pending = exchange.exportDocument(device, complete, 1);
assert.equal(pending.extension, "json");
assert.deepEqual(exchange.importDocument(device, pending.content).p.layers, complete.layers);
for (const layer of complete.layers) delete layer.unverified;
assert.ok(!("macros" in pending.content.profile));
assert.throws(() => exchange.importDocument(device, {
  ...pending.content, profile: { ...pending.content.profile, macros: [] },
}));

// 完整的厂商格式使用声明的字段名及零填充长度。
complete.profileBytes[3] = 7;
complete.ledColors[11] = 255;
complete.ledEffect[0] = 91;
const indexed = exchange.exportDocument(device, complete, 1);
assert.equal(indexed.extension, "fixture");
assert.equal(indexed.official, true);
const encoded = JSON.parse(JSON.stringify(indexed.content));
assert.deepEqual(Object.values(encoded.tables[0][0]), [...complete.layers[0].data, ...bytes(7)]);
assert.deepEqual(Object.values(encoded.pixels), [...complete.ledColors, ...bytes(9)]);
const decoded = exchange.importDocument(device, encoded);
assert.equal(decoded.modelUnverified, true);
assert.ok(!("macros" in decoded.p));
assert.deepEqual(decoded.p.profileBytes, complete.profileBytes);
assert.deepEqual(decoded.p.layers, complete.layers);
assert.deepEqual(decoded.p.ledColors, complete.ledColors);
assert.deepEqual(decoded.p.ledEffect, complete.ledEffect);
// 即使具备完整的厂商字段，显式声明的陌生格式也不能走厂商导入路径。
assert.throws(() => exchange.importDocument(device, { ...encoded, ...shared, format: "foreign-profile" }));
encoded.tables[1][0][3] = 256;
assert.throws(() => exchange.importDocument(device, encoded));
console.log("Profile UI checks passed.");
