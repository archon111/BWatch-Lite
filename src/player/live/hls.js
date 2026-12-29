import { destroyMediaEngine } from "./engine.js";

//! src/player/live/hls.js · HLS 初始化、媒体错误和卡顿恢复。引擎销毁时解绑媒体事件。
export function createHls({ activeInstances, loadExternalLib, isRoomAudioOnly, handleStreamDisconnectOrError }) {
  return async function startHlsPlayback(
    videoEl,
    streamUrl,
    activeLineLabel,
    centerEl,
    subEl,
    instRecord,
  ) {
    const sequence = instRecord.loadSeq;
    destroyMediaEngine(instRecord);
    const HlsLib = await loadExternalLib(
      "Hls",
      "https://cdn.jsdelivr.net/npm/hls.js@1.5.15/dist/hls.min.js",
    );
    // 等待库加载期间可能换过线路，旧请求不能给新播放器绑定卡顿恢复任务。
    if (activeInstances.get(instRecord.roomId) !== instRecord || instRecord.loadSeq !== sequence) return;
    if (HlsLib && HlsLib.isSupported()) {
      const hls = new HlsLib({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 12,
        maxBufferLength: 20,
        maxMaxBufferLength: 36,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 6,
        manifestLoadingTimeOut: 10000,
        manifestLoadingMaxRetry: 4,
        fragLoadingTimeOut: 12000,
        fragLoadingMaxRetry: 6,
        fragLoadingRetryDelay: 500,
        xhrSetup: (xhr) => {
          xhr.withCredentials = false;
        },
      });
      instRecord.hls = hls;

      const clearStallTimer = () => instRecord.timers.cancel("hlsStall");
      const onWaiting = () => {
        instRecord.timers.after("hlsStall", 1800, () => {
          if (!videoEl || instRecord.hls !== hls) return;
          if (
            Number.isFinite(hls.liveSyncPosition) &&
            hls.liveSyncPosition > 0
          ) {
            try {
              videoEl.currentTime = hls.liveSyncPosition;
              videoEl.play().catch(() => { });
            } catch (_) { }
          }
        });
      };

      const onPlaying = () => {
        clearStallTimer();
        if (instRecord.isHandlingDisconnect || !instRecord.timers.has("watchdog")) return;
        if (centerEl && centerEl.dataset.autoplayBlocked !== "1") {
          centerEl.style.display = isRoomAudioOnly(instRecord.roomId)
            ? "flex"
            : "none";
        }
      };

      videoEl.addEventListener("waiting", onWaiting);
      videoEl.addEventListener("playing", onPlaying);

      hls.on(HlsLib.Events.DESTROYING, () => {
        clearStallTimer();
        videoEl.removeEventListener("waiting", onWaiting);
        videoEl.removeEventListener("playing", onPlaying);
      });

      hls.on(HlsLib.Events.ERROR, (_event, data) => {
        if (!data || instRecord.hls !== hls) return;

        if (
          data.details === HlsLib.ErrorDetails.FRAG_LOAD_ERROR ||
          data.details === HlsLib.ErrorDetails.FRAG_LOAD_TIMEOUT
        ) {
          try {
            hls.startLoad();
          } catch (_) { }
          return;
        }

        if (data.fatal) {
          clearStallTimer();
          if (data.type === HlsLib.ErrorTypes.NETWORK_ERROR) {
            try {
              hls.startLoad();
              return;
            } catch (_) { }
          } else if (data.type === HlsLib.ErrorTypes.MEDIA_ERROR) {
            try {
              hls.recoverMediaError();
              return;
            } catch (_) { }
          }

          instRecord.statusText = "线路异常";
          try {
            hls.destroy();
          } catch (_) { }
          if (instRecord.hls === hls) instRecord.hls = null;
          handleStreamDisconnectOrError(
            instRecord.roomId,
            `[HLS · ${activeLineLabel}] 拉流中断 (${data.details || data.type})`,
          );
        }
      });

      hls.loadSource(streamUrl);
      hls.attachMedia(videoEl);
    } else if (videoEl.canPlayType("application/vnd.apple.mpegurl")) {
      videoEl.src = streamUrl;
    } else {
      throw new Error("当前浏览器不支持 HLS 播放");
    }
  };
}
