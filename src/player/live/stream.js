import { escapeHtml } from "../../ui/format.js";
import { destroyMediaEngine } from "./engine.js";
import { startStreamWatchdog } from "./watchdog.js";

//! src/player/live/stream.js · 选择画质和线路，优先直播引擎，格式不兼容时切到 HLS。
export function createLiveStream({
  state, sources, QN_LABELS, fetchPlayStream, loadExternalLib, startHlsPlayback, applyRoomAudioState,
  handleStreamDisconnectOrError, renderSidebarContent, updateTileAudioOnlyVisual,
}) {
  const { activeInstances, getAudioPref, getStreamPref, isRoomAudioOnly } = sources;

  return async function loadStreamIntoInstance(
    roomId,
    forceReload = false,
    delayMs = 0,
  ) {
    const rid = Number(roomId);
    const instRecord = activeInstances.get(rid);
    if (!instRecord) return;

    const sPref = getStreamPref(rid);
    const targetQn = Number(sPref.qn || state.defaultQn || 10000);
    const roomAudioOnly = isRoomAudioOnly(rid);
    const requestKey = `${targetQn}_${roomAudioOnly ? 1 : 0}`;

    if (
      !forceReload &&
      instRecord.loadedQn === targetQn &&
      instRecord.loadedAudioOnly === roomAudioOnly &&
      (instRecord.player || instRecord.hls)
    ) {
      return;
    }

    if (instRecord.isLoadingStream && instRecord.inFlightKey === requestKey) {
      return;
    }

    const loadSeq = (instRecord.loadSeq = (instRecord.loadSeq || 0) + 1);
    instRecord.isLoadingStream = true;
    instRecord.inFlightAudioOnly = roomAudioOnly;
    instRecord.inFlightKey = requestKey;
    instRecord.loadedQn = null;
    instRecord.loadedAudioOnly = null;
    instRecord.isHandlingDisconnect = false;

    // 切流只撤销媒体任务，弹幕连接随房间而非画质变化。
    instRecord.timers.cancel("backoff");
    instRecord.timers.cancel("stream");
    instRecord.timers.cancel("watchdog");

    // 切流前立即卸载旧引擎，释放 <video> 上的旧 MediaSource
    destroyMediaEngine(instRecord);

    const { video: videoEl, tipEl: centerEl, subEl } = instRecord;
    centerEl.dataset.autoplayBlocked = "0";
    centerEl.style.display = "flex";
    subEl.textContent = "正在连接直播流…";

    try {
      if (delayMs > 0) {
        if (!await instRecord.timers.wait("stream", delayMs)) return;
        if (!activeInstances.has(rid) || instRecord.loadSeq !== loadSeq) return;
      }

      const streamInfo = await fetchPlayStream(rid, targetQn, state);
      if (!activeInstances.has(rid) || instRecord.loadSeq !== loadSeq) return;

      instRecord.loadedQn = streamInfo.currentQn;
      instRecord.loadedAudioOnly = roomAudioOnly;
      instRecord.streamInfo = streamInfo;

      instRecord.selQn.innerHTML = streamInfo.acceptQn
        .map(
          (q) =>
            `<option value="${q}" ${q === streamInfo.currentQn ? "selected" : ""}>${QN_LABELS[q] || q}</option>`,
        )
        .join("");

      const lineIdx =
        sPref.lineIdx >= 0 && sPref.lineIdx < streamInfo.lines.length
          ? sPref.lineIdx
          : 0;
      instRecord.selLine.innerHTML = streamInfo.lines
        .map(
          (l, idx) =>
            `<option value="${idx}" ${idx === lineIdx ? "selected" : ""}>${escapeHtml(l.label)}</option>`,
        )
        .join("");

      if (state.activeTab === "rooms" && state.roomSubTab === "quick") {
        renderSidebarContent();
      }

      const chosenLine = streamInfo.lines[lineIdx];
      const activeLineLabel = chosenLine.label;
      let currentFormatTag =
        `${streamInfo.proto}/${streamInfo.fmtName}`.toUpperCase();

      applyRoomAudioState(rid);

      if (streamInfo.proto === "http_stream") {
        const MpegtsLib = await loadExternalLib(
          "mpegts",
          "https://cdn.jsdelivr.net/npm/mpegts.js@1.7.3/dist/mpegts.min.js",
        );
        if (!activeInstances.has(rid) || instRecord.loadSeq !== loadSeq) return;

        const player = MpegtsLib.createPlayer(
          {
            type: streamInfo.fmtName === "fmp4" ? "mp4" : "flv",
            isLive: true,
            url: chosenLine.url,
            hasVideo: !roomAudioOnly,
            hasAudio: true,
          },
          {
            enableWorker: true,
            enableStashBuffer: true,
            stashInitialSize: 256 * 1024,
            lazyLoad: false,
            liveBufferLatencyChasing: false,
            autoCleanupSourceBuffer: true,
            autoCleanupMaxBackwardDuration: 20,
            autoCleanupMinBackwardDuration: 10,
          },
        );

        let fellBackToHls = false;
        player.on(
          MpegtsLib.Events.ERROR,
          async (errType, errDetail, errInfo) => {
            if (!activeInstances.has(rid) || instRecord.loadSeq !== loadSeq)
              return;
            if (
              !fellBackToHls &&
              errDetail === "FormatUnsupported" &&
              streamInfo.fallbackHlsUrl
            ) {
              fellBackToHls = true;
              currentFormatTag = "HLS/FALLBACK";
              subEl.textContent = `FLV 不兼容，正自动切换至 HLS 模式 [${activeLineLabel}]...`;
              await startHlsPlayback(
                videoEl,
                streamInfo.fallbackHlsUrl,
                activeLineLabel,
                centerEl,
                subEl,
                instRecord,
              );
              if (activeInstances.get(rid) !== instRecord || instRecord.loadSeq !== loadSeq) return;
              videoEl.play().catch(() => { });
              return;
            }

            instRecord.statusText = "线路异常";
            const codeMsg = errInfo?.code ? ` (${errInfo.code})` : "";
            await handleStreamDisconnectOrError(
              rid,
              `[${currentFormatTag} · ${activeLineLabel}] 拉流中断: ${errDetail || errType}${codeMsg}`,
            );
          },
        );

        instRecord.player = player;
        player.attachMediaElement(videoEl);
        player.load();
      } else {
        await startHlsPlayback(
          videoEl,
          chosenLine.url,
          activeLineLabel,
          centerEl,
          subEl,
          instRecord,
        );
      }

      if (activeInstances.get(rid) !== instRecord || instRecord.loadSeq !== loadSeq) return;
      startStreamWatchdog({
        activeInstances, rid, instRecord, loadSeq, getAudioPref, activeLineLabel,
        format: () => currentFormatTag, handleStreamDisconnectOrError,
      });

      await videoEl.play().catch((err) => {
        if (err && err.name === "NotAllowedError") {
          centerEl.dataset.autoplayBlocked = "1";
          centerEl.style.display = "flex";
          subEl.textContent = "点击页面任意处恢复音频播放";
        } else if (err && err.name !== "AbortError") {
          console.warn(`[BWatch] 房间 ${roomId} 播放启动异常:`, err);
        }
      });

      if (centerEl.dataset.autoplayBlocked !== "1") {
        updateTileAudioOnlyVisual(rid);
      }

    } catch (err) {
      if (!activeInstances.has(rid) || instRecord.loadSeq !== loadSeq) return;
      instRecord.statusText = "线路不可用";
      // 本次加载已失败，先释放同一线路的请求标记，避免挡住重试。
      instRecord.isLoadingStream = false;
      await handleStreamDisconnectOrError(rid, `加载失败: ${err.message}`);
    } finally {
      if (instRecord.loadSeq === loadSeq) {
        instRecord.isLoadingStream = false;
        instRecord.inFlightKey = "";
      }
    }
  };
}
