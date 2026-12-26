import { createTimers } from "./timers.js";

//! src/storage.js · 脚本设置沿用原键，首次变更开启 150 ms 写入窗口，后续修改不会延迟写入。
const STORAGE_KEY = "bwatch_monitor_ui_v3";

export function createSettingsStore({ getValue, setValue, onSaved, clock }) {
  const timers = createTimers(clock);
  let pending = null;

  function flush() {
    timers.cancel("save");
    if (!pending) return;
    setValue(STORAGE_KEY, pending);
    pending = null;
    onSaved?.();
  }

  return {
    load: () => getValue(STORAGE_KEY, {}),
    schedule(state) {
      pending = state;
      if (!timers.has("save")) timers.after("save", 150, flush);
    },
    flush,
  };
}
