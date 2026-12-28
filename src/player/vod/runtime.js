import { disconnectAudioChain, resetRoomMix } from "../../audio/levels.js";
import { VOD_SLOT_ID } from "../../layout/slots.js";

//! src/player/vod/runtime.js · 每次播放单独持有进度、解码器和临时地址。换画质时保留原视频的音频链。
export function releaseRuntime(runtime, reuseVideo = null) {
  if (!runtime || runtime.aborted) return;
  if (typeof runtime.flushProgress === "function") {
    try {
      runtime.flushProgress();
    } catch (_) { }
  }
  runtime.aborted = true;
  // reset 和 pause 都可能触发媒体事件。先移除旧实例的处理函数，保留卡片本身的监听器。
  if (runtime.video) {
    runtime.video.onerror = null;
    runtime.video.onloadedmetadata = null;
    runtime.video.ontimeupdate = null;
    runtime.video.onplay = null;
    runtime.video.onpause = null;
  }
  if (runtime.ccSel) runtime.ccSel.onchange = null;
  resetRoomMix(runtime);
  const oldVideo = runtime.video;
  // 切换画质复用同一个媒体元素，不能再次创建 MediaElementSource。
  if (oldVideo !== reuseVideo) disconnectAudioChain(oldVideo);
  runtime.activeVodUrls?.clear();
  if (runtime.dashPlayer) {
    try {
      runtime.dashPlayer.reset();
    } catch (_) { }
    runtime.dashPlayer = null;
  }
  if (
    runtime.mediaSource &&
    runtime.mediaSource.readyState === "open"
  ) {
    try {
      runtime.mediaSource.endOfStream();
    } catch (_) { }
  }
  if (runtime.objectUrl) {
    try {
      URL.revokeObjectURL(runtime.objectUrl);
    } catch (_) { }
  }
  if (runtime.video) {
    try {
      runtime.video.pause();
      runtime.video.removeAttribute("src");
      runtime.video.load();
    } catch (_) { }
  }
}

export function createVodCleanup({ vodSlot, pageTimers, audio }) {
  const { syncMixTimer, priorityIds, updateMixer } = audio;
  return function destroyVodPlayerRuntime(reuseVideo = null) {
    vodSlot.cancelSeekDrag?.();
    pageTimers.cancel("seekOsd");
    document.querySelector(".bw-vod-seek-osd")?.remove();
    document.getElementById("bw-vod-seek-preview-box")?.remove();
    if (!vodSlot.current) return;
    releaseRuntime(vodSlot.current, reuseVideo);
    vodSlot.current = null;
    syncMixTimer();
    if (priorityIds().includes(VOD_SLOT_ID)) updateMixer();
  };
}
