import test from "node:test";
import assert from "node:assert/strict";
import { createSources } from "../src/player/sources.js";
import { createLiveStream } from "../src/player/live/stream.js";
import { createHls } from "../src/player/live/hls.js";
import { destroyMediaEngine } from "../src/player/live/engine.js";
import { createTimers } from "../src/timers.js";
import { fakeClock } from "./clock.js";

function fixture() {
  const state = {audioPrefs:{}, streamPrefs:{}};
  const sources = createSources(state);
  const clock = fakeClock();
  const video = Object.assign(new EventTarget(), {
    pause(){}, removeAttribute(){}, load(){}, play:async()=>{}, currentTime:0,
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
  const load = createLiveStream({
    state, sources, QN_LABELS:{}, loadExternalLib:async()=>lib,
    fetchPlayStream:async()=>({
      currentQn:10000,acceptQn:[10000],proto:"http_stream",fmtName:"flv",
      lines:[{url:"first",label:"a"},{url:"second",label:"b"}],
    }),
    applyRoomAudioState(){}, updateTileAudioOnlyVisual(){},
    handleStreamDisconnectOrError:(_,msg)=>errors.push(msg),
  });
  return {sources,inst,clock,load,urls,errors};
}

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
