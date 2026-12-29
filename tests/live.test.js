import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import { fakeClock } from "./clock.js";
import { createTimers } from "../src/timers.js";
import { createReconnect } from "../src/player/live/reconnect.js";
import { destroyMediaEngine } from "../src/player/live/engine.js";
import { startStreamWatchdog } from "../src/player/live/watchdog.js";

function setupLive() {
  const clock = fakeClock();
  const inst = {timers:createTimers(clock), loadSeq:1, streamInfo:{lines:[{},{}]}};
  const activeInstances = new Map([[1, inst]]);
  const pref = {lineIdx:0};
  const events = [];
  const disconnect = createReconnect({
    activeInstances, getStreamPref:()=>pref, saveState(){}, interruptions:new Map(),
    markInterrupted(){}, fetchRoomInfo:async()=>({live_status:1}),
    handleWatchedRoomOffline:()=>events.push("offline"),
    loadStreamIntoInstance:id=>events.push(id),
  });
  return {clock,inst,pref,events,disconnect,activeInstances};
}

test("相同断流只排一次，轮换线路并退避五次，第六次交给手动重试", async () => {
  const {clock,inst,events,pref,disconnect} = setupLive();
  for (const [i,ms] of [1200,2400,3600,6000,7500].entries()) {
    const pending = disconnect(1,"test");
    await disconnect(1,"duplicate");
    await flush();
    assert.equal(clock.count(),1);
    clock.tick(ms-1);
    assert.equal(events.length,i);
    clock.tick(1);
    await pending;
    assert.equal(pref.lineIdx,(i+1)%2);
    assert.equal(events.length,i+1);
  }
  await disconnect(1,"test");
  assert.equal(inst.statusText,"重连失败");
  assert.equal(clock.count(),0);
  assert.equal(events.length,5);
});

test("退避期间换流或同房重开，旧操作不得拉起新画面", async () => {
  for (const remove of [false,true]) {
    const {clock,inst,activeInstances,events,disconnect} = setupLive();
    const pending = disconnect(1,"test");
    await flush();
    assert.equal(clock.count(),1);
    if (remove) activeInstances.set(1,{...inst});
    else inst.loadSeq++;
    clock.tick(1200);
    await pending;
    assert.deepEqual(events,[]);
  }
});

test("切流卸载旧引擎并撤销卡顿恢复，保留心跳和媒体元素", () => {
  const {inst,clock} = setupLive();
  const events = [];
  inst.timers.every("heartbeat",100,()=>events.push("beat"));
  inst.timers.after("hlsStall",50,()=>events.push("stale"));
  inst.video = {pause(){},removeAttribute(){},load(){events.push("reset");}};
  inst.player = {
    pause(){throw Error("already paused");}, unload(){events.push("unload");},
    detachMediaElement(){events.push("detach");}, destroy(){events.push("destroy");},
  };
  inst.hls = {destroy(){events.push("hls");}};
  destroyMediaEngine(inst);
  clock.tick(100);
  assert.deepEqual(events,["unload","detach","destroy","hls","reset","beat"]);
  assert.equal(inst.player,null);
  assert.equal(inst.hls,null);
});

test("卡顿监视只在播放时计数，正常播放六秒清除重试次数", () => {
  const {clock,inst,activeInstances,events} = setupLive();
  inst.reconnectAttempts = 3;
  inst.video = {paused:true,currentTime:0};
  inst.tipEl = {dataset:{}};
  startStreamWatchdog({
    activeInstances, rid:1, instRecord:inst, loadSeq:1, hidden:()=>false,
    getAudioPref:()=>({muted:false}), format:()=>"test", activeLineLabel:"demo",
    handleStreamDisconnectOrError:id=>events.push(id),
  });
  clock.tick(14000);
  assert.deepEqual(events,[]);
  inst.video.paused = false;
  for (let i=0;i<3;i++) {
    inst.video.currentTime += 2;
    clock.tick(2000);
  }
  assert.equal(inst.reconnectAttempts,0);
  clock.tick(5999);
  assert.deepEqual(events,[]);
  clock.tick(1);
  assert.deepEqual(events,[1]);
  assert.ok(inst.timers.has("watchdog"));
});
