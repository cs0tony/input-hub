import { useLayoutEffect } from "react";
import { useProfileStore } from "../../store/profileStore";

// 即时下发的面板在操作结束后才会更新当前配置。导航和预设切换须等到这一刻。
export function useProfileBusy(busy: boolean) {
  useLayoutEffect(() => {
    if (!busy) return;
    let done: () => void;
    const idle = new Promise<void>((resolve) => { done = resolve; });
    const unregister = useProfileStore.getState().registerFlush(() => idle);
    return () => {
      unregister();
      done();
    };
  }, [busy]);
}
