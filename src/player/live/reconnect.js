import { isOffline } from "../../api/rooms.js";
import { escapeHtml } from "../../ui/format.js";

//! src/player/live/reconnect.js · 区分短暂断流和确认下播。异步返回后检查房间实例和本次加载序号。
export function createReconnect({
  activeInstances, interruptions, markInterrupted, scheduleReplacement, handleWatchedRoomOffline,
  fetchRoomInfo, getStreamPref, saveState, loadStreamIntoInstance, onRecovered,
}) {
  return async function handleStreamDisconnectOrError(roomId, reasonText) {
    const rid = Number(roomId);
    const curInst = activeInstances.get(rid);
    if (!curInst || curInst.isHandlingDisconnect) return;
    curInst.isHandlingDisconnect = true;
    const { timers, video, loadSeq } = curInst;
    const startTime = Number(video?.currentTime) || 0;
    const isCurrent = () => activeInstances.get(rid) === curInst &&
      curInst.loadSeq === loadSeq && curInst.isHandlingDisconnect;

    function resumed() {
      if (!video || video.paused || video.seeking || !(video.currentTime > startTime + 0.05)) return false;
      curInst.isHandlingDisconnect = false;
      onRecovered(rid);
      return true;
    }

    // 先核对是否下播，避免立即补位定时器抢先执行。
    markInterrupted(rid, false, true);
    if (curInst.tipEl && curInst.subEl) {
      curInst.tipEl.style.display = "flex";
      curInst.subEl.textContent = `${reasonText}，正在检查直播状态…`;
    }

    try {
      // 超时和切流都要结束等待并撤销请求。只有明确的下播结果才能关闭房间。
      const controller = new AbortController();
      let info;
      try {
        info = await Promise.race([
          fetchRoomInfo(rid, { signal: controller.signal }),
          timers.wait("roomCheck", 4000).then(() => undefined),
        ]);
      } catch (_) {
        // 请求失败时沿用断流重试。
      } finally {
        controller.abort();
        if (isCurrent()) timers.cancel("roomCheck");
      }
      if (!isCurrent()) return;
      if (isOffline(info)) {
        timers.cancel("watchdog");
        handleWatchedRoomOffline(rid, info);
        return;
      }
      if (resumed()) return;
      const pending = interruptions.get(rid);
      if (pending) scheduleReplacement(rid, pending);

      curInst.reconnectAttempts = Number(curInst.reconnectAttempts || 0) + 1;
      const attempt = curInst.reconnectAttempts;

      const MAX_RECONNECT_ATTEMPTS = 5;
      if (attempt > MAX_RECONNECT_ATTEMPTS) {
        timers.cancel("watchdog");
        curInst.isHandlingDisconnect = false;
        curInst.statusText = "重连失败";
        if (curInst.tipEl && curInst.subEl) {
          curInst.tipEl.style.display = "flex";
          curInst.subEl.innerHTML = `
            <div>${escapeHtml(reasonText)}，已连续重连 ${MAX_RECONNECT_ATTEMPTS} 次失败</div>
            <div style="margin-top:8px;">
              <button type="button" class="bw-mini-btn active bw-btn-retry-live">立即重连</button>
            </div>
          `;
          curInst.subEl.querySelector(".bw-btn-retry-live")?.addEventListener("click", (e) => {
            e.stopPropagation();
            curInst.reconnectAttempts = 0;
            curInst.isHandlingDisconnect = false;
            loadStreamIntoInstance(rid, true, 0);
          });
        }
        return;
      }

      const lines = curInst.streamInfo?.lines || [];
      let switchHint = "正在刷新重连";
      let nextIdx;
      if (lines.length > 1) {
        const sPref = getStreamPref(rid);
        const rawIdx = Number(sPref.lineIdx);
        const curIdx = Number.isFinite(rawIdx) && rawIdx >= 0 ? rawIdx : 0;
        nextIdx = (curIdx + 1) % lines.length;
        const nextLabel = lines[nextIdx]?.label || `线路 ${nextIdx + 1}`;
        switchHint = `正在自动切换至 [${nextLabel}] 并刷新`;
      }

      if (curInst.tipEl && curInst.subEl) {
        curInst.tipEl.style.display = "flex";
        curInst.subEl.textContent = `${reasonText}，${switchHint} (第 ${attempt} 次)…`;
      }

      const backoffMs =
        attempt <= 3 ? 1200 * attempt : Math.min(8000, 1500 * attempt);
      if (!await timers.wait("backoff", backoffMs) || !isCurrent() || resumed()) return;
      if (nextIdx !== undefined) {
        getStreamPref(rid).lineIdx = nextIdx;
        saveState();
      }
      curInst.isHandlingDisconnect = false;
      await loadStreamIntoInstance(rid, true, 0);
    } catch (_) {
      if (isCurrent()) curInst.isHandlingDisconnect = false;
    }
  };
}
