// Exercise the real device picker without a Tauri window or HID device.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import * as jsx from "react/jsx-runtime";
import ts from "typescript";

const source = readFileSync(new URL("../src/components/panels/DevicePicker.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  fileName: "DevicePicker.tsx",
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function mount(settings, settingsError = false, plugins = [{ enabled: true }]) {
  let cleanup;
  let empty = null;
  const navigation = [];
  let scans = 0;
  const intervals = [];
  const cleared = [];
  const state = {
    candidates: [], scanning: false, connecting: false, message: "", connectFailed: false, lastCandidate: null,
    scan: async () => { scans++; },
    openPlugins: (...args) => navigation.push(args), connect() {}, setMessage() {},
  };
  const useAppStore = Object.assign((selector) => selector(state), { getState: () => state });
  const dependencies = {
    "react/jsx-runtime": jsx,
    react: {
      useState: () => [empty, (value) => { empty = value; }],
      useEffect: (effect) => { cleanup ??= effect(); },
    },
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "@stylexjs/stylex": { create: (styles) => styles, props: () => ({}) },
    "lucide-react": { Keyboard: "keyboard", RefreshCw: "refresh-icon", ShieldAlert: "shield" },
    "../../api/plugins": { listPlugins: async () => plugins },
    "../../api/app": {
      getAppSettings: () => settingsError ? Promise.reject(new Error("settings unavailable")) : Promise.resolve(settings),
      openInputMonitoringSettings() {},
    },
    "../../deviceImages": { getDeviceImage: () => null },
    "../../store/appStore": { useAppStore },
    "../../theme/tokens.stylex": { vars: {} },
    "../ui/Button": { default: "button" },
    "../ui/bits": { Busy: "busy", Hint: "hint" },
  };
  const exports = {};
  new Function("exports", "require", "setInterval", "clearInterval", compiled)(
    exports,
    (id) => {
      if (!(id in dependencies)) throw new Error(`Unexpected dependency: ${id}`);
      return dependencies[id];
    },
    (callback, delay) => {
      const id = intervals.length + 1;
      intervals.push({ id, callback, delay });
      return id;
    },
    (id) => { cleared.push(id); },
  );
  const root = exports.default();
  function nodes(element) {
    if (Array.isArray(element)) return element.flatMap(nodes);
    return element?.props ? [element, ...nodes(element.props.children)] : [];
  }
  const refresh = nodes(root).find((node) => node.type === "button" && node.props.title === "common.refresh");
  assert.ok(refresh, "Manual refresh button should remain available");
  return {
    get scans() { return scans; },
    intervals,
    cleared,
    navigation,
    click: (label) => nodes(exports.default()).find((node) => node.props.children === label).props.onClick(),
    refresh: () => refresh.props.onClick(),
    unmount: () => cleanup?.(),
  };
}

for (const items of [[], [{ enabled: false }]]) {
  const picker = mount({ autoScanDevices: true, autoScanIntervalSeconds: 5 }, false, items);
  await setImmediate();
  assert.equal(picker.scans, 0);
  assert.equal(picker.intervals.length, 0);
  picker.click("plugins.browse");
  picker.click("plugins.local");
  assert.deepEqual(picker.navigation, [["community"], ["installed", true]]);
  picker.unmount();
}

const off = mount({ autoScanDevices: false, autoScanIntervalSeconds: 17 });
await setImmediate();
assert.equal(off.scans, 1, "Opening the picker scans once even when automatic scanning is off");
assert.deepEqual(off.intervals, []);
off.refresh();
assert.equal(off.scans, 2, "Manual refresh still scans");
off.unmount();

const on = mount({ autoScanDevices: true, autoScanIntervalSeconds: 17 });
await setImmediate();
assert.equal(on.scans, 1);
assert.equal(on.intervals.length, 1);
assert.equal(on.intervals[0].delay, 17_000);
on.intervals[0].callback();
assert.equal(on.scans, 2, "The scheduled callback scans again");
on.refresh();
assert.equal(on.scans, 3);
on.unmount();
assert.deepEqual(on.cleared, [on.intervals[0].id], "Leaving the picker stops automatic scanning");

const unavailable = mount(null, true);
await setImmediate();
assert.equal(unavailable.scans, 1, "A settings read failure should not prevent the initial scan");
assert.equal(unavailable.intervals.length, 0);
unavailable.unmount();

for (const [seconds, expected] of [[1, 3_000], [999, 300_000]]) {
  const invalid = mount({ autoScanDevices: true, autoScanIntervalSeconds: seconds });
  await setImmediate();
  assert.equal(invalid.intervals[0].delay, expected, "The picker should bound stored scan intervals");
  invalid.unmount();
}

console.log("Device picker scan scheduling checks passed.");
