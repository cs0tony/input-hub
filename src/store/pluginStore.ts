import { create } from "zustand";

// The navigation badge and an already open plugin page share background check results.
export const usePluginStore = create(() => ({ hasUpdates: false, revision: 0 }));
