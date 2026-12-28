import { mixKey } from "../layout/slots.js";
import { createLevelTap, resetLevel, resetRoomMix, setMixDb } from "./levels.js";

// 面板与实际采样共用播放条件，暂停或静音时不展示上一次的补偿量。
export function isMixPlaying(video, pref) {
  return !pref.muted && pref.volume > 0 && !video.paused &&
    !video.ended && !video.seeking && !video.muted && video.readyState >= 2;
}

//! src/audio/mixer.js · 优先级、自动均衡和避让。每次计算读取当前的播放实例。
export function createMixer({ state, sources, focus, pageTimers, currentContext }) {
  const { mixSources, activeInstances, vodSlot, getAudioPref, isRoomAudioOnly } = sources;
  const director = state.director;

  function priorityIds() {
    const mode = state.priorityRoom;
    const mains = director.mode ? director.mains : [mixKey(state.mainRoomId)];
    if (mode === "all") return mains;
    if (mode === "focus") return [focus.audioFocus ?? Number(state.focusedRoomId)];
    if (mode === "multi") return state.priorityIds;
    if (String(mode).startsWith("slot:")) return [mains[Number(mode.slice(5))]];
    return [mode === "main" ? mains[0] : mixKey(mode)];
  }

  function isDuckExempt(id) {
    const mode = getAudioPref(id).duckMode;
    if (mode === "exempt") return true;
    if (mode === "normal") return false;
    return state.audioOnlyExempt && isRoomAudioOnly(id);
  }

  // 在手动增益之后、自动补偿和避让之前测量，避免压低音量后均衡器反向抬升。
  function updateMixer() {
    const audioCtx = currentContext();
    if (audioCtx?.state !== "running") return;
    const priority = priorityIds();
    const now = audioCtx.currentTime;
    let duck = false;
    for (const [rid, inst] of mixSources()) {
      if (!inst.autoGain) continue;
      if (!priority.includes(rid)) inst.holdUntil = 0;
      const pref = getAudioPref(rid);
      const balance = state.autoLevel && !pref.skipLevel;
      const playing = isMixPlaying(inst.video, pref);
      if (!playing || (!balance && !priority.includes(rid))) {
        if (inst.mixTap) {
          inst.mixTap.close();
          inst.mixTap = null;
          inst.holdUntil = 0;
          if (!playing) resetLevel(inst);
        }
        continue;
      }
      if (!inst.mixTap) inst.mixTap = createLevelTap(inst.gainNode);
      const db = inst.mixTap.readDb();
      if (balance && db > -50) {
        // 约三秒的指数平均；安静时保持补偿，不持续放大底噪。
        const power = 10 ** (db / 10);
        inst.levelPower = inst.levelPower ? inst.levelPower * 0.967 + power * 0.033 : power;
        const delta = state.levelTarget - 10 * Math.log10(inst.levelPower);
        const desired = Math.max(-12, Math.min(12, delta));
        const current = 20 * Math.log10(inst.autoGain.gain.value);
        if (Math.abs(desired - current) > 0.5) setMixDb(inst.autoGain, desired, 0.18, 1.2);
      }
      if (priority.includes(rid)) {
        if (db > -36) inst.holdUntil = now + 0.45;
        duck = duck || now < inst.holdUntil;
      }
    }
    for (const [rid, inst] of mixSources()) {
      if (!inst.duckGain) continue;
      const depth = duck && !priority.includes(rid) && !isDuckExempt(rid) ? state.duckDepth : 0;
      if (inst.duckDepth !== depth) {
        inst.duckDepth = depth;
        setMixDb(inst.duckGain, -depth, 0.04, 0.3);
      }
    }
  }

  function syncMixTimer() {
    const needed = (activeInstances.size || vodSlot.current) && (state.autoLevel || state.priorityRoom);
    if (needed && !pageTimers.has("mix")) pageTimers.every("mix", 100, updateMixer);
    if (!needed && pageTimers.has("mix")) {
      pageTimers.cancel("mix");
      for (const [, inst] of mixSources()) resetRoomMix(inst);
    }
  }

  return { priorityIds, isDuckExempt, updateMixer, syncMixTimer };
}
