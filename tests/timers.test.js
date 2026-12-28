import test from "node:test";
import assert from "node:assert/strict";
import { createTimers, restartMonitor } from "../src/timers.js";
import { fakeClock } from "./clock.js";

test("同名任务只保留一个，不会取消另一个房间的任务", () => {
  const clock = fakeClock(), a = createTimers(clock), b = createTimers(clock);
  const calls = [];
  a.every("watch", 2, () => calls.push("old"));
  a.every("watch", 3, () => calls.push("a"));
  b.every("watch", 4, () => calls.push("b"));
  clock.tick(6);
  a.clearAll();
  clock.tick(3);
  assert.deepEqual(calls, ["a","b","a","b"]);
  b.clearAll();
  assert.equal(clock.count(), 0);
});

test("单次回调能安全续约，销毁能解除等待", async () => {
  const clock = fakeClock(), timers = createTimers(clock);
  let count = 0;
  timers.after("retry", 1, () => {
    assert.equal(timers.has("retry"), false);
    timers.after("retry", 1, () => count++);
  });
  const first = timers.wait("stream", 1);
  const second = timers.wait("stream", 2);
  clock.tick(2);
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.equal(count, 1);
  const last = timers.wait("ws", 5000);
  timers.clearAll();
  assert.equal(await last, false);
  assert.equal(clock.count(), 0);
});

test("重启监控只保留一次首轮和一个周期，最短 15 秒", () => {
  const clock = fakeClock(), timers = createTimers(clock);
  const calls = [];
  for (let i = 0; i < 10; i++) restartMonitor(timers, 5, () => calls.push("first"), () => calls.push("poll"));
  assert.equal(clock.count(), 2);
  clock.tick(3499);
  assert.deepEqual(calls, []);
  clock.tick(1);
  assert.deepEqual(calls, ["first"]);
  clock.tick(11500);
  assert.deepEqual(calls, ["first","poll"]);
  restartMonitor(timers, "bad", () => {}, () => calls.push("next"));
  clock.tick(29999);
  assert.equal(calls.length, 2);
  clock.tick(1);
  assert.equal(calls[2], "next");
});
