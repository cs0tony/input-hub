// Exercise the real React hook with an isolated store and a simulated Tauri window.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import ts from "typescript";
import { create } from "zustand";

const file = new URL("../src/hooks/useShutdown.ts", import.meta.url);
const js = ts.transpileModule(readFileSync(file, "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2021, module: ts.ModuleKind.CommonJS },
}).outputText;
let cleanup, handler, startup = null;
const replies = [];
const document = { body: { inert: false } };
const profiles = create(() => ({ busy: "", pendingUpdate: null, flushEdits: async () => true }));
const modules = {
  react: { useEffect: (setup) => { cleanup = setup(); } },
  "@tauri-apps/api/core": {
    async invoke(command, data) {
      if (command === "ui_shutdown_pending") return startup;
      assert.equal(command, "ui_shutdown_finish");
      replies.push(data);
    },
  },
  "@tauri-apps/api/event": {
    async listen(name, onEvent) {
      assert.equal(name, "prepare-shutdown");
      handler = onEvent;
      return () => { if (handler === onEvent) handler = undefined; };
    },
  },
  "../store/profileStore": { useProfileStore: profiles },
};
const hooks = {};
new Function("require", "exports", "document", js)((id) => modules[id], hooks, document);

// A native close was pending before the initial React mount.
startup = 1;
hooks.useShutdown();
cleanup();
hooks.useShutdown();
await setImmediate();
assert.deepEqual(replies.splice(0), [{ token: 1, ok: true }]);

// No reply before both busy commands and the deferred save have finished.
let release, count = 0;
profiles.setState({
  busy: "applying",
  flushEdits: () => {
    count++;
    return new Promise((resolve) => { release = resolve; });
  },
});
handler({ payload: 2 });
handler({ payload: 3 });
await setImmediate();
assert.equal(document.body.inert, true);
assert.equal(count, 0);
profiles.setState({ busy: "" });
await setImmediate();
assert.equal(count, 1);
assert.equal(replies.length, 0);
release(true);
await setImmediate();
assert.deepEqual(replies.splice(0), [{ token: 2, ok: true }, { token: 3, ok: true }]);
assert.equal(document.body.inert, false);

// A failed save or an outstanding prompt must keep the window accessible.
profiles.setState({ flushEdits: async () => { throw new Error("write failed"); } });
handler({ payload: 4 });
await setImmediate();
profiles.setState({ pendingUpdate: {}, flushEdits: async () => true });
handler({ payload: 5 });
await setImmediate();
assert.deepEqual(replies, [{ token: 4, ok: false }, { token: 5, ok: false }]);
assert.equal(document.body.inert, false);
cleanup();
await setImmediate();
assert.equal(handler, undefined);
console.log("Shutdown handshake checks passed.");
