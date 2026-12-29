import test from "node:test";
import assert from "node:assert/strict";
import { createSources } from "../src/player/sources.js";
import { createLiveStream } from "../src/player/live/stream.js";
import { createReconnect } from "../src/player/live/reconnect.js";
import { createRoomApi } from "../src/api/rooms.js";
import { setImmediate as flush } from "node:timers/promises";
import { createHls } from "../src/player/live/hls.js";
import { destroyMediaEngine } from "../src/player/live/engine.js";
import { createTimers } from "../src/timers.js";
import { fakeClock } from "./clock.js";

function fixture({request, singleLine = false} = {}) {
  const state = {audioPrefs:{}, streamPrefs:{}};
  const sources = createSources(state);
  const clock = fakeClock();
  const video = Object.assign(new EventTarget(), {
    pause(){}, removeAttribute(){}, load(){ this.currentTime = 0; }, play:async()=>{}, currentTime:0,
    paused:false,
  });
  const inst = {
    roomId:1, video, timers:createTimers(clock), selQn:{}, selLine:{},
    tipEl:{style:{},dataset:{}}, subEl:{},
  };
  sources.activeInstances.set(1,inst);
  const urls = [];
  const errors = [];
  const lib = {
    Events:{ERROR:"error"},
    createPlayer({url}) {
      return {
        on(event,callback){ this[event] = callback; },
        attachMediaElement(){}, load(){ urls.push(url); },
        pause(){}, unload(){}, detachMediaElement(){}, destroy(){},
      };
    },
  };
  const recovered = [];
  const disconnect = request && createReconnect({
    ...sources, interruptions:new Map(), markInterrupted(){}, saveState(){},
    onRecovered:id=>recovered.push(id),
    fetchRoomInfo:createRoomApi(request).fetchRoomInfo,
    handleWatchedRoomOffline:()=>errors.push("offline"),
    loadStreamIntoInstance:(...args)=>load(...args),
  });
  const load = createLiveStream({
    state, sources, QN_LABELS:{}, loadExternalLib:async()=>lib,
    fetchPlayStream:async()=>({
      currentQn:10000,acceptQn:[10000],proto:"http_stream",fmtName:"flv",
      lines:[{url:"first",label:"a"},{url:"second",label:"b"}].slice(0,singleLine ? 1 : 2),
    }),
    applyRoomAudioState(){}, updateTileAudioOnlyVisual(){},
    handleStreamDisconnectOrError:disconnect || ((_,msg)=>errors.push(msg)),
  });
  return {sources,inst,clock,load,urls,errors,recovered};
}

const room = status => ({code:0, data:{room_info:{live_status:status}}});

function recovery(t, request = async()=>room(1), singleLine = true) {
  globalThis.document = {hidden:false};
  t.after(()=>{ delete globalThis.document; });
  const f = fixture({request, singleLine});
  const tick = async ms => { f.clock.tick(ms); await flush(); };
  return {...f, tick};
}

test("核查无响应先提示，超时后自动刷新，迟到的下播结果无效", async t => {
  let reply, signal;
  const {inst,load,tick,urls,errors} = recovery(t, (_,options)=>new Promise(resolve=>{
    signal = options?.signal;
    reply = resolve;
  }));
  await load(1);
  inst.video.currentTime = 2;
  await tick(8000);
  assert.equal(inst.tipEl.style.display,"flex");
  assert.match(inst.subEl.textContent,/检查|核查/);
  await tick(4000);
  assert.equal(signal?.aborted,true);
  await tick(1200);
  assert.deepEqual(urls,["first","first"]);
  reply(room(0));
  await flush();
  assert.deepEqual(errors,[]);
  assert.ok(inst.timers.has("watchdog"));
});

test("手动刷新撤销旧核查，关闭房间后没有遗留重试", async t => {
  const signals = [];
  const {inst,load,tick,urls,sources} = recovery(t, (_,options)=>{
    signals.push(options?.signal);
    return new Promise(()=>{});
  });
  await load(1);
  await tick(12000);
  await load(1,true);
  await tick(12000);
  sources.activeInstances.delete(1);
  inst.timers.clearAll();
  await tick(10000);
  assert.deepEqual(signals.map(s=>s?.aborted),[true,true]);
  assert.equal(urls.length,2);
});

test("确认下播后停止监控，不再自动重载", async t => {
  const {load,tick,errors,urls} = recovery(t,async()=>room(0));
  await load(1);
  await tick(12000);
  await tick(30000);
  assert.deepEqual(errors,["offline"]);
  assert.equal(urls.length,1);
});

test("等待换线时播放已恢复，保留原线路，连续播放六秒才清空重试", async t => {
  const {load,clock,tick,inst,urls,recovered,sources} = recovery(t,async()=>room(1),false);
  const pref = sources.getStreamPref(1);
  pref.lineIdx = 0;
  await load(1);
  inst.video.currentTime = 1;
  await tick(8000);
  inst.video.currentTime = 2;
  await tick(1200);
  assert.deepEqual(recovered,[1]);
  assert.equal(pref.lineIdx,0);
  assert.deepEqual(urls,["first"]);
  clock.tick(800);
  inst.video.paused = true;
  clock.tick(2000);
  inst.video.paused = false;
  for (const attempts of [1,1,0]) {
    inst.video.currentTime += 2;
    clock.tick(2000);
    assert.equal(inst.reconnectAttempts,attempts);
  }
});

test("暂停、禁止自动播放和后台静音跳过监控，返回前台仍能恢复", async t => {
  const {load,tick,inst,urls,sources} = recovery(t);
  await load(1);
  inst.video.paused = true;
  await tick(14000);
  inst.video.paused = false;
  inst.tipEl.dataset.autoplayBlocked = "1";
  await tick(14000);
  inst.tipEl.dataset.autoplayBlocked = "0";
  document.hidden = sources.getAudioPref(1).muted = true;
  await tick(14000);
  assert.ok(!inst.isHandlingDisconnect);
  document.hidden = false;
  await tick(12000);
  await tick(1200);
  assert.equal(urls.length,2);
});

test("play 一直等待时仍在 12 秒检测起播超时，单线路也能重试", async t => {
  const {inst,load,tick,urls} = recovery(t);
  const {first,fail} = await holdFirstPlay(inst,load);
  await tick(11999);
  assert.ok(!inst.isHandlingDisconnect);
  await tick(1);
  assert.ok(inst.isHandlingDisconnect);
  inst.video.play = async()=>{};
  await tick(1200);
  assert.deepEqual(urls,["first","first"]);
  fail();
  await first;
  assert.equal(inst.tipEl.dataset.autoplayBlocked,"0");
});

test("play 等待期间引擎报错，单线路重试不会被同请求去重挡住", async t => {
  const {inst,load,tick,urls} = recovery(t);
  const {first,fail} = await holdFirstPlay(inst,load);
  const retry = inst.player.error("network");
  await flush();
  inst.video.play = async()=>{};
  await tick(1200);
  await retry;
  assert.equal(urls.length,2);
  fail();
  await first;
});

async function holdFirstPlay(inst, load) {
  let fail;
  const started = new Promise(resolve => {
    inst.video.play = () => new Promise((_, reject) => {
      fail = () => reject(Object.assign(Error("old"),{name:"NotAllowedError"}));
      resolve();
    });
  });
  const first = load(1);
  await started;
  return {fail,first};
}

test("首次播放还在等待时切换线路，保留最新选择，相同请求不重复启动", async () => {
  const {sources,inst,load,urls,errors} = fixture();
  const {fail,first} = await holdFirstPlay(inst,load);
  assert.deepEqual(urls,["first"]);
  inst.video.play = async()=>{};
  sources.getStreamPref(1).lineIdx = 1;
  await Promise.all([load(1,true), load(1,true)]);
  fail();
  await first;
  assert.deepEqual(urls,["first","second"]);
  assert.equal(inst.tipEl.dataset.autoplayBlocked,"0");
  assert.equal(inst.isLoadingStream,false);
  assert.deepEqual(errors,[]);
});

test("关闭后迟到的播放错误不再修改提示", async () => {
  const {sources,inst,load} = fixture();
  const {fail,first} = await holdFirstPlay(inst,load);
  sources.activeInstances.delete(1);
  inst.loadSeq++;
  destroyMediaEngine(inst);
  fail();
  await first;
  assert.equal(inst.tipEl.dataset.autoplayBlocked,"0");
});

test("HLS 持续等待才追赶直播进度，销毁后等待事件不再启动任务", async () => {
  const {sources,inst,clock} = fixture();
  class Hls {
    static Events = {DESTROYING:"destroying", ERROR:"error"};
    static isSupported() { return true; }
    liveSyncPosition = 24;
    on(event,fn) { this[event] = fn; }
    loadSource() {}
    attachMedia() {}
    destroy() { this.destroying(); }
  }
  const start = createHls({
    activeInstances:sources.activeInstances, loadExternalLib:async()=>Hls,
    isRoomAudioOnly:()=>false,
  });
  await start(inst.video,"stream","demo",inst.tipEl,inst.subEl,inst);
  inst.video.dispatchEvent(new Event("waiting"));
  clock.tick(1799);
  assert.equal(inst.video.currentTime,0);
  inst.video.dispatchEvent(new Event("playing"));
  assert.equal(clock.count(),0);
  inst.video.dispatchEvent(new Event("waiting"));
  clock.tick(1800);
  assert.equal(inst.video.currentTime,24);
  destroyMediaEngine(inst);
  inst.video.dispatchEvent(new Event("waiting"));
  assert.equal(clock.count(),0);
});
