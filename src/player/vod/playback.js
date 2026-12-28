import { escapeHtml } from "../../ui/format.js";
import { VOD_SLOT_ID } from "../../layout/slots.js";
import { gmFetchBuffer } from "../../api/http.js";
import { getPageGlobal, loadExternalLib } from "../libraries.js";
import { bindVodKeys } from "./keys.js";
import { installVodBridge } from "./bridge.js";
import { createSegments } from "./segments.js";
import { buildManifest } from "./manifest.js";
import { prepareTimeline } from "./timeline.js";
import { configureVod } from "./options.js";
import { playMp4 } from "./mp4.js";

//! src/player/vod/playback.js · 主站播放流程。页面只安装一次键盘和分片处理，每次加载拥有独立实例。
export function createVodPlayback({
  state, vodSlot, storage, pageTimers, saveState, showToast, syncGridSlots, applyRoomAudioState,
  fetchVodDashAndSubtitles, fetchVodMp4FallbackUrls, destroyVodPlayerRuntime, updateVodTileVisual,
}) {
  const { probeMp4SegmentBaseWithFallback, scanTailSidxRange } = createSegments(gmFetchBuffer);
  const activeVodUrls = new Set();
  let installed = false;

  return async function startVodDashPlayback(vodTile, vod, resumeTimeSec = 0) {
    const videoEl = vodTile.querySelector(".bw-vod-video");
    destroyVodPlayerRuntime(videoEl);
    const tipEl = vodTile.querySelector(".bw-vod-tip");
    const subTipEl = tipEl?.querySelector(".bw-tip-box");
    const subOverlay = vodTile.querySelector(".bw-vod-subtitle");
    const seekEl = vodTile.querySelector(".bw-vod-seek");
    const timeLabel = vodTile.querySelector(".bw-vod-time");
    const playBtn = vodTile.querySelector(".bw-vod-playbtn");

    const runtime = {
      aborted: false, activeVodUrls,
      video: videoEl,
      seekEl,
      timeLabel,
      mediaSource: null,
      objectUrl: "",
      dashPlayer: null,
      cues: [],
      subtitlesEnabled: Boolean(state.vodSubtitleEnabled),
      hasWebAudio: false,
      _pendingSeekTarget: null,
      _pendingSeekAt: 0,
    };
    vodSlot.current = runtime;

    if (tipEl && subTipEl) {
      tipEl.style.display = "flex";
      subTipEl.textContent = "正在解析主站视频流与 CC 字幕…";
    }

    if (!installed) {
      installVodBridge(activeVodUrls);
      bindVodKeys({ state, pageTimers, vodSlot });
      installed = true;
    }

    function showPlaybackError(message, retryLabel = "重试直连") {
      if (runtime.aborted || !tipEl || !subTipEl) return;
      tipEl.style.display = "flex";
      subTipEl.innerHTML = `
        <div>${escapeHtml(message)}</div>
        <div style="margin-top:8px;display:flex;gap:6px;justify-content:center;">
          ${retryLabel ? `<button type="button" class="bw-mini-btn" id="bw-vod-retry-dash">${retryLabel}</button>` : ""}
          <button type="button" class="bw-mini-btn active" id="bw-vod-fallback-embed">切换官方嵌入播放器</button>
        </div>`;
      subTipEl.querySelector("#bw-vod-retry-dash")?.addEventListener("click", () => {
        startVodDashPlayback(vodTile, state.activeVod, videoEl.currentTime || 0);
      });
      subTipEl.querySelector("#bw-vod-fallback-embed")?.addEventListener("click", () => {
        state.vodUseEmbed = true;
        saveState();
        syncGridSlots();
      });
    }

    try {
      let dashLib = getPageGlobal("dashjs");
      if (!dashLib || !dashLib.MediaPlayer) {
        dashLib = await loadExternalLib(
          "dashjs",
          "https://cdn.jsdelivr.net/npm/dashjs@4.7.4/dist/dash.all.min.js",
        );
      }
      if (runtime.aborted) return;
      if (!dashLib || !dashLib.MediaPlayer) {
        throw new Error("dash.js 未能正常加载");
      }

      const streamData = await fetchVodDashAndSubtitles(vod, state.vodQn);
      if (runtime.aborted) return;
      const { effectiveResumeSec, bindTimeline } = prepareTimeline({
        runtime, vod, streamData, storage, subOverlay, playBtn, resumeTimeSec,
      });
      configureVod({ state, runtime, streamData, showToast, saveState, vodTile, subOverlay });

      if (subTipEl) subTipEl.textContent = "正在探测可用 CDN 与关键帧索引…";

      const vTrack = streamData.videoTrack;
      const aTrack = streamData.audioTrack || null;

      const [vSeg, aSeg] = await Promise.all([
        probeMp4SegmentBaseWithFallback(vTrack),
        aTrack ? probeMp4SegmentBaseWithFallback(aTrack) : Promise.resolve(null),
      ]);
      if (runtime.aborted) return;
      bindTimeline();

      // 文件头缺索引时补扫尾部，仍无结果则尝试原生 MP4。
      if (vSeg && !vSeg.indexRange) {
        vSeg.indexRange = await scanTailSidxRange(vSeg.url || vSeg.baseUrl || "");
        if (runtime.aborted) return;
      }
      if (aSeg && !aSeg.indexRange) {
        aSeg.indexRange = await scanTailSidxRange(aSeg.url || aSeg.baseUrl || "");
        if (runtime.aborted) return;
      }

      if (!vSeg?.indexRange || (aSeg && !aSeg.indexRange)) {
        const mp4Urls = await fetchVodMp4FallbackUrls(
          streamData.aid,
          streamData.bvid,
          streamData.cid,
          streamData.currentQn,
        );
        // 等待降级地址时可能已切换画质或关闭。旧实例不能重新登记地址和创建播放器。
        if (runtime.aborted) return;
        if (mp4Urls.length > 0) {
          return playMp4({
            state, runtime, vodTile, tipEl, subTipEl, mp4Urls, effectiveResumeSec,
            applyRoomAudioState, updateVodTileVisual, showPlaybackError,
          });
        }
      }

      videoEl.onerror = null;
      videoEl.onloadedmetadata = null;
      activeVodUrls.clear();
      if (vSeg.url) activeVodUrls.add(vSeg.url);
      if (aSeg?.url) activeVodUrls.add(aSeg.url);
      const { mpdXml, durSec } = buildManifest(streamData, vSeg, aSeg);
      const mpdBlob = new Blob([mpdXml], { type: "application/dash+xml" });
      const mpdUrl = URL.createObjectURL(mpdBlob);
      runtime.objectUrl = mpdUrl;

      const player = dashLib.MediaPlayer().create();
      runtime.dashPlayer = player;

      player.updateSettings({
        debug: {
          logLevel: dashLib.Debug.LOG_LEVEL_NONE,
        },
        streaming: {
          buffer: {
            fastSwitchEnabled: true,
            bufferTimeAtTopQuality: 20,
            bufferTimeAtTopQualityLongForm: 20,
            longFormContentDurationThreshold: 600,
            bufferToKeep: 15,
            bufferPruningInterval: 5,
            stableBufferTime: 15,
          },
          abr: {
            autoSwitchBitrate: {
              video: false,
              audio: false,
            },
          },
        },
      });

      player.on(dashLib.MediaPlayer.events.STREAM_INITIALIZED, () => {
        if (runtime.aborted) return;
        videoEl.playbackRate = Number(state.vodSpeed || 1.0);
        if (
          effectiveResumeSec > 0 &&
          Number.isFinite(effectiveResumeSec) &&
          effectiveResumeSec < durSec - 1
        ) {
          try {
            player.seek(effectiveResumeSec);
          } catch (_) { }
        }
        applyRoomAudioState(VOD_SLOT_ID);
        videoEl.play().catch(() => { });
        if (tipEl && !state.vodAudioOnly) {
          tipEl.style.display = "none";
        } else if (vodTile) {
          updateVodTileVisual(vodTile);
        }
      });

      player.on(dashLib.MediaPlayer.events.ERROR, (ev) => {
        if (runtime.aborted) return;
        const msg =
          ev?.error?.message ||
          (typeof ev?.error === "string" ? ev.error : "DASH 流加载或解码异常");
        showPlaybackError(msg);
      });
      player.initialize(videoEl, mpdUrl, true);
    } catch (err) {
      showPlaybackError(err.message || "直连加载失败");
    }
  };
}
