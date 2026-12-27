import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { create } from "zustand";

// Small synthetic devices keep the profile tests independent of installed plugins.
export const bytes = (size, value = 0) => Array(size).fill(value);

function device(modelId, slots, keymap, features = {}) {
  return {
    id: "test:" + modelId, modelId, name: modelId, pluginId: "test", slots, layout: "test:layout",
    capabilities: {
      profile: { apply: true, initialKeymap: "device" },
      keymap: { systems: ["default"], layers: ["default", "fn"], slotStride: 1, ...keymap },
      settings: [],
      ...features,
    },
  };
}

export const seeded = device("local", 1, {
  strategy: "wholeLayer", entrySize: 3, layerBytes: 12, layers: ["default", "low", "high", "tap"],
  systems: ["windows", "macos"],
}, {
  profile: { initialKeymap: "defaults", apply: true },
  profileBytes: 32,
  fields: { osMode: 0, debounce: 3 },
  lighting: {
    storage: "profile", count: 4, layout: "planar", effectBytes: 15, effectStride: 3,
    profileBytes: 32, fields: { selection: 5, mode: 6 }, paramsOffset: 12, paramsStride: 2,
    offMode: 0, customMode: 4, customSelection: 2, speedShift: 3, colorMask: 7, skipColorTable: [0, 4],
  },
});
seeded.defaultKeymap = "defaults";

export const positions = device("positions", 3, {
  strategy: "positions", layerBytes: 16, entrySize: 4, layers: ["default", "low", "high"],
}, { slotNames: true, profile: { apply: false, initialKeymap: "device" } });

export const entries = device("entries", 4, {
  strategy: "singleEntry", layerBytes: 16, entrySize: 3, entries: 4, slotStride: 4,
}, {
  profileBytes: 20, profile: { apply: true, initialKeymap: "device", initialPage: true },
  lighting: {
    storage: "page", count: 4, profileBytes: 20, layout: "interleaved", speed: { min: 0, max: 6, invert: true },
    fields: { mode: 1, brightness: 3, speed: 4, direction: 5, colorMode: 6, rgb: 7 },
  },
  trigger: { strategy: "records", size: 36 },
});
entries.magnetic = true;

export const paged = device("paged", 1, {
  strategy: "pagedLayer", layerBytes: 24, entrySize: 4,
}, {
  lighting: {
    storage: "zone", count: 6, layout: "interleaved", speed: { min: 0, max: 2 }, responseFields: { 0: 91 },
    fields: { mode: 1, brightness: 2, speed: 3, direction: 4, rgb: 5, bg: 8, colorMode: 11, power: 12 },
  },
  trigger: { strategy: "bitmap", size: 7, pollRates: { 1: 500, 2: 1000 } },
});
paged.magnetic = true;

export const defaults = seeded.capabilities.keymap.systems.map((_, os) =>
  seeded.capabilities.keymap.layers.map((_, layer) => bytes(seeded.capabilities.keymap.layerBytes, os * 4 + layer)));

// Transpile only the imported production modules, mocking the Tauri boundary.
export function profileModules(invoke = () => { throw new Error("Unexpected I/O"); }, localResources = {}) {
  const modules = new Map([
    ["zustand", { create }],
    ["i18next", { default: { t: (key) => key } }],
    ["@tauri-apps/api/core", { invoke }],
    ["./plugins", localResources],
    ["./api/plugins", localResources],
    ["../layouts", { getLayout: () => ({ keys: [{ index: 1 }, { index: 3 }] }) }],
  ]);
  function loadModule(id, base = new URL("../src/", import.meta.url)) {
    if (modules.has(id)) return modules.get(id);
    assert.ok(id.startsWith("."), `Unexpected import: ${id}`);
    const url = new URL(`${id}.ts`, base);
    if (modules.has(url.href)) return modules.get(url.href);
    const { outputText } = ts.transpileModule(readFileSync(url, "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2021, module: ts.ModuleKind.CommonJS },
    });
    const exports = {};
    modules.set(url.href, exports);
    new Function("exports", "require", outputText)(exports, (request) => loadModule(request, url));
    return exports;
  }
  return loadModule;
}
