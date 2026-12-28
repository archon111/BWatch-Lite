import test from "node:test";
import assert from "node:assert/strict";
import { createSettingsStore } from "../src/storage.js";
import { fakeClock } from "./clock.js";

test("沿用 v3，首次变更后 150ms 保存最新状态，成功后才通知界面", () => {
  const clock = fakeClock(), writes = [];
  const key = "bwatch_monitor_ui_v3";
  const store = createSettingsStore({
    clock,
    getValue: (name, fallback) => {
      assert.equal(name, key);
      assert.deepEqual(fallback, {});
      return { cols: 2 };
    },
    setValue: (name, state) => { assert.equal(name,key); writes.push(state.cols); },
    onSaved: () => writes.push("saved"),
  });
  const state = store.load();
  store.schedule(state);
  clock.tick(100);
  state.cols = 4;
  store.schedule(state);
  clock.tick(49);
  assert.equal(clock.count(),1);
  assert.deepEqual(writes, []);
  clock.tick(1);
  assert.deepEqual(writes, [4,"saved"]);
  state.cols = 1;
  store.schedule(state);
  store.flush();
  store.flush();
  clock.tick(300);
  assert.deepEqual(writes, [4,"saved",1,"saved"]);
});

test("写入失败不触发成功通知，下次可以重试", () => {
  const clock = fakeClock();
  let attempts = 0, saved = 0;
  const store = createSettingsStore({
    clock, setValue() { if (++attempts === 1) throw Error("busy"); },
    onSaved() { saved++; },
  });
  store.schedule({});
  assert.throws(() => store.flush(), /busy/);
  assert.equal(saved, 0);
  store.flush();
  assert.equal(saved, 1);
});
