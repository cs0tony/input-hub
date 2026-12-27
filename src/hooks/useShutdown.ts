import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useProfileStore } from "../store/profileStore";

// Closing can arrive through native window controls, a tray action or the
// application menu. A pending preset question requires a user choice, so keep
// the window open. Do not treat an outstanding device write as a failed save.
async function flushBeforeClose(): Promise<boolean> {
  const profiles = useProfileStore;
  if (profiles.getState().pendingUpdate) return false;
  if (profiles.getState().busy) {
    await new Promise<void>((resolve) => {
      const off = profiles.subscribe((state) => {
        if (!state.busy || state.pendingUpdate) {
          off();
          resolve();
        }
      });
    });
  }
  if (profiles.getState().pendingUpdate) return false;
  const ok = await profiles.getState().flushEdits();
  const state = profiles.getState();
  return ok && !state.pendingUpdate && !state.busy;
}

export function useShutdown() {
  useEffect(() => {
    let mounted = true;
    let draining: Promise<boolean> | undefined;
    async function prepare(token: number | null) {
      if (!mounted || typeof token !== "number") return;
      // Freeze interaction while flushing, including blur-driven input commits.
      // Duplicate native close events share a single pending flush.
      document.body.inert = true;
      const flush = draining ??= flushBeforeClose().catch(() => false);
      const ok = await flush;
      try {
        if (mounted) await invoke("ui_shutdown_finish", { token, ok });
      } finally {
        if (draining === flush) {
          draining = undefined;
          document.body.inert = false;
        }
      }
    }
    const listener = listen<number>("prepare-shutdown", ({ payload }) => {
      void prepare(payload).catch(console.error);
    });
    // A native close immediately after launch can precede listener registration.
    void listener.then(() => invoke<number | null>("ui_shutdown_pending"))
      .then(prepare).catch(console.error);
    return () => {
      mounted = false;
      document.body.inert = false;
      void listener.then((off) => off());
    };
  }, []);
}
