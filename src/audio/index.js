import { VOD_SLOT_ID } from "../layout/slots.js";
import { createBus } from "./bus.js";
import { createMixer } from "./mixer.js";

//! src/audio/index.js · 首次需要增强时才建立音频上下文。一个媒体元素只连接一次。
function browserContext() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  return new Ctx();
}

export function createAudio({ state, sources, focus, pageTimers, createContext = browserContext }) {
  const { activeInstances, mixSource, getAudioPref, isRoomAudioOnly } = sources;
  let audioCtx = null;
  const bus = createBus(state);
  const { getMixBus } = bus;
  const mixer = createMixer({ state, sources, focus, pageTimers, currentContext: () => audioCtx });
  const { priorityIds, updateMixer, syncMixTimer } = mixer;

  function ensureAudioContext() {
    if (!audioCtx) {
      audioCtx = createContext();
      audioCtx.addEventListener("statechange", () => {
        if (audioCtx && audioCtx.state === "running") {
          applyRoomAudioState(VOD_SLOT_ID);
          for (const rid of activeInstances.keys()) {
            applyRoomAudioState(rid);
          }
        }
      });
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => { });
    }
    return audioCtx;
  }

  function ensureWebAudioChain(instRecord, pref) {
    if (instRecord.hasWebAudio || !instRecord.video) return;
    const rawSrc = instRecord.video.currentSrc || instRecord.video.src || "";
    // 等待流绑定后再建图，避免在准备阶段把直连 MP4 接入跨域静音的音频链。
    if (!rawSrc.startsWith("blob:")) return;
    const ctx = ensureAudioContext();
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => { });
    }
    if (instRecord.video._bwAudioChain) {
      Object.assign(instRecord, { hasWebAudio: true }, instRecord.video._bwAudioChain);
      syncMixTimer();
      return;
    }

    const sourceNode = ctx.createMediaElementSource(instRecord.video);
    instRecord.video.volume = 1.0;
    instRecord.video.muted = false;
    const gainNode = ctx.createGain();
    const compressorNode = ctx.createDynamicsCompressor();
    const pannerNode = ctx.createStereoPanner();

    gainNode.gain.value = pref.muted ? 0 : pref.volume;
    // 仅在接近 -1 dBFS 破音边缘时做限幅，释放全部响度空间
    compressorNode.threshold.value = -1.0;
    compressorNode.knee.value = 1;
    compressorNode.ratio.value = 20;
    compressorNode.attack.value = 0.001;
    compressorNode.release.value = 0.08;
    pannerNode.pan.value = pref.pan;

    const chain = { sourceNode, gainNode, compressorNode, pannerNode };
    // 0 dB 时两个峰值滤波器均为直通。增强语音清晰度，不分离音轨。
    const presence = ctx.createBiquadFilter();
    presence.type = "peaking";
    presence.frequency.value = 2600;
    presence.Q.value = 0.75;
    const lowMid = ctx.createBiquadFilter();
    lowMid.type = "peaking";
    lowMid.frequency.value = 300;
    lowMid.Q.value = 0.9;
    chain.presence = presence;
    chain.lowMid = lowMid;
    sourceNode.connect(lowMid).connect(presence).connect(gainNode);
    chain.autoGain = ctx.createGain();
    chain.duckGain = ctx.createGain();
    gainNode.connect(chain.autoGain).connect(compressorNode).connect(chain.duckGain)
      .connect(pannerNode).connect(getMixBus(ctx).input);
    syncMixTimer();

    instRecord.video._bwAudioChain = chain;
    Object.assign(instRecord, { hasWebAudio: true }, chain);
  }

  function applyRoomAudioState(rid) {
    const target = mixSource(rid);
    const pref = getAudioPref(rid);
    if (!target || !target.video) return;

    const processing = pref.volume > 1 || pref.pan !== 0 ||
      pref.voiceDb > 0 || (state.autoLevel && !pref.skipLevel);
    const needsWebAudio = target.video._bwAudioChain || processing ||
      state.busLimit || state.priorityRoom ||
      (state.activeTab === "mixer" && !state.sidebarCollapsed);

    if (!target.hasWebAudio && needsWebAudio) {
      const ctx = ensureAudioContext();
      if (ctx.state === "running" || target.video._bwAudioChain) {
        ensureWebAudioChain(target, pref);
      }
    }

    if (target.hasWebAudio) {
      if (target.presence) {
        const now = target.presence.context.currentTime;
        target.presence.gain.setTargetAtTime(pref.voiceDb, now, 0.015);
        target.lowMid.gain.setTargetAtTime(-pref.voiceDb / 4, now, 0.015);
        // 仅为读表接入音频链时，避免压缩器的自动补偿改变原声。
        target.compressorNode.threshold.value = processing ? -1 : 0;
        target.compressorNode.ratio.value = processing ? 20 : 1;
      }
      if (target.gainNode)
        target.gainNode.gain.value = pref.muted ? 0 : pref.volume;
      if (target.pannerNode) target.pannerNode.pan.value = pref.pan;
    } else {
      target.video.muted = Boolean(pref.muted);
      target.video.volume = Math.max(0, Math.min(1, Number(pref.volume)));
    }
    if (pref.muted && priorityIds().includes(rid)) updateMixer();
  }

  function unlockAllMedia() {
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => { });
    }
    for (const [rid, inst] of activeInstances) {
      if (inst.video && inst.video.paused && (inst.player || inst.hls)) {
        inst.video
          .play()
          .then(() => {
            if (inst.tipEl && inst.tipEl.dataset.autoplayBlocked === "1") {
              inst.tipEl.style.display = isRoomAudioOnly(rid) ? "flex" : "none";
              inst.tipEl.dataset.autoplayBlocked = "0";
            }
          })
          .catch(() => { });
      }
    }
  }

  return {
    ...mixer, currentBus: bus.currentBus, routeMixBus: bus.routeMixBus,
    currentTime: () => audioCtx.currentTime, ensureAudioContext, applyRoomAudioState, unlockAllMedia,
  };
}
