import test from "node:test";
import assert from "node:assert/strict";
import { createSources } from "../src/player/sources.js";
import { createAudio } from "../src/audio/index.js";
import { createTimers } from "../src/timers.js";
import { fakeClock } from "./clock.js";

function setupMix() {
  const clock = fakeClock();
  const state = {
    audioPrefs:{}, streamPrefs:{}, director:{mode:"multi", mains:[1,"vod"]},
    priorityRoom:"all", audioOnlyExempt:true, autoLevel:false, levelTarget:-20, duckDepth:12,
    busLimit:false,
  };
  const sources = createSources(state, new Map());
  const context = {state:"running", currentTime:1, addEventListener(){}};
  const focus = {audioFocus:2};
  const audio = createAudio({state, sources, focus, pageTimers:createTimers(clock), createContext:()=>context});
  audio.ensureAudioContext();
  const gain = () => ({context, gain:{value:1, cancelScheduledValues(){}, setTargetAtTime(value){this.value=value;}}});
  function add(id, db) {
    const source = {
      video:{paused:false, readyState:3}, autoGain:gain(), duckGain:gain(), db,
      mixTap:{readDb:()=>source.db, close(){source.closed=true;}},
    };
    if (id === "vod") sources.vodSlot.current = source;
    else sources.activeInstances.set(id,source);
    return source;
  }
  return {state, sources, audio, add, clock};
}

test("主站和直播同时优先，优先发声结束后保持 450 毫秒再释放", () => {
  const {audio,add} = setupMix();
  const main = add(1,-70), vod = add("vod",-20), other = add(2,-30);
  audio.updateMixer();
  assert.equal(main.duckGain.gain.value,1);
  assert.equal(vod.duckGain.gain.value,1);
  assert.ok(Math.abs(other.duckGain.gain.value - 0.251189) < 0.00001);
  vod.db = -80;
  vod.duckGain.context.currentTime = 1.44;
  audio.updateMixer();
  assert.equal(other.duckDepth,12);
  vod.duckGain.context.currentTime = 1.46;
  audio.updateMixer();
  assert.equal(other.duckGain.gain.value,1);
});

test("纯音频默认免避让，手动设置优先于默认项", () => {
  const {state,sources, audio} = setupMix();
  state.audioOnly = true;
  assert.equal(audio.isDuckExempt(2),true);
  sources.getAudioPref(2).duckMode = "normal";
  assert.equal(audio.isDuckExempt(2),false);
  state.audioOnlyExempt = false;
  sources.getAudioPref("vod").duckMode = "exempt";
  assert.equal(audio.isDuckExempt("vod"),true);
  state.priorityRoom = "focus";
  assert.deepEqual(audio.priorityIds(),[2]);
  state.priorityRoom = "slot:1";
  assert.deepEqual(audio.priorityIds(),["vod"]);
});

test("均衡限制在正负 12 dB，主站默认跳过，停用后释放任务和采样", () => {
  const {state,audio,clock,add} = setupMix();
  state.autoLevel = true;
  const quiet = add(1,-40), loud = add(2,-5), vod = add("vod",-40);
  audio.syncMixTimer();
  audio.syncMixTimer();
  assert.equal(clock.count(),1);
  clock.tick(100);
  assert.ok(Math.abs(quiet.autoGain.gain.value - 3.98107) < 0.0001);
  assert.ok(Math.abs(loud.autoGain.gain.value - 0.25119) < 0.0001);
  assert.equal(vod.autoGain.gain.value,1);
  state.priorityRoom = "";
  state.autoLevel = false;
  audio.syncMixTimer();
  assert.equal(clock.count(),0);
  assert.ok(quiet.closed && loud.closed && vod.closed);
  assert.equal(quiet.autoGain.gain.value,1);
});

test("偏响档对两路分别补偿，暂停或静音时停止采样并复位", () => {
  const {state, sources, audio, add} = setupMix();
  Object.assign(state, {autoLevel:true, levelTarget:-21, priorityRoom:""});
  const quiet = add(1, -30), loud = add(2, -18);
  audio.updateMixer();
  assert.ok(Math.abs(quiet.autoGain.gain.value - 2.81838) < 0.00001); // +9 dB
  assert.ok(Math.abs(loud.autoGain.gain.value - 0.70795) < 0.00001); // −3 dB
  quiet.video.paused = true;
  sources.getAudioPref(2).muted = true;
  audio.updateMixer();
  for (const source of [quiet, loud]) {
    assert.equal(source.mixTap, null);
    assert.equal(source.autoGain.gain.value, 1);
  }
});

function checkNativeVolume() {
  const {sources,audio,add} = setupMix();
  const vod = add("vod",-20);
  vod.video.src = "demo.mp4";
  sources.getAudioPref("vod").volume = 3;
  audio.applyRoomAudioState("vod");
  assert.equal(vod.video.volume,1);
  assert.ok(!vod.video._bwAudioChain);
  assert.equal(sources.mixSource("vod"),vod);
  sources.vodSlot.current = null;
  assert.deepEqual([...sources.mixSources()],[]);
}
test("直连媒体保留原生音量上限，主站关闭后不再列入混音", checkNativeVolume);

function checkMixSources() {
  const {state, sources, add} = setupMix();
  state.watchingIds = [1];
  state.activeVod = {aid:1};
  state.vodUseEmbed = true;
  assert.ok(sources.isPlayable("vod"));
  assert.equal(sources.canMix("vod"),false);
  state.vodUseEmbed = false;
  assert.equal(sources.isPlayable("vod"),false);
  add("vod",-30);
  assert.ok(sources.isPlayable("vod"));
  state.vodAudioOnly = true;
  add(1,-30);
  sources.getStreamPref(1).audioOnly = true;
  for (const id of [1,"vod"]) {
    assert.equal(sources.isPlayable(id),false);
    assert.ok(sources.canMix(id));
  }
}
test("嵌入视频只供画面补位，纯音频保留可调音量但不参与补位", checkMixSources);
