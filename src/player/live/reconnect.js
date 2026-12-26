import { isOffline } from "../../api/rooms.js";
import { escapeHtml } from "../../ui/format.js";

//! src/player/live/reconnect.js · 区分短暂断流和确认下播。异步返回后检查房间实例和本次加载序号。
export function createReconnect({
  activeInstances, interruptions, markInterrupted, scheduleReplacement, handleWatchedRoomOffline,
  fetchRoomInfo, getStreamPref, saveState, loadStreamIntoInstance,
}) {
  return async function handleStreamDisconnectOrError(roomId, reasonText) {
    const rid = Number(roomId);
    const instRecord = activeInstances.get(rid);
    if (!instRecord || instRecord.isHandlingDisconnect) return;
    instRecord.isHandlingDisconnect = true;
    // 先核对是否下播，避免立即补位定时器抢先执行。
    markInterrupted(rid, false, true);
    const startSeq = instRecord.loadSeq || 0;

    instRecord.timers.cancel("watchdog");

    try {
      try {
        const info = await fetchRoomInfo(rid);
        if (activeInstances.get(rid) !== instRecord || (instRecord.loadSeq || 0) !== startSeq ||
            !instRecord.isHandlingDisconnect) return;
        if (isOffline(info)) {
          handleWatchedRoomOffline(rid, info);
          return;
        }
      } catch (_) { }

      const curInst = activeInstances.get(rid);
      if (curInst !== instRecord || (curInst.loadSeq || 0) !== startSeq || !curInst.isHandlingDisconnect) return;
      const pending = interruptions.get(rid);
      if (pending) scheduleReplacement(rid, pending);

      curInst.reconnectAttempts = Number(curInst.reconnectAttempts || 0) + 1;
      const attempt = curInst.reconnectAttempts;

      const MAX_RECONNECT_ATTEMPTS = 5;
      if (attempt > MAX_RECONNECT_ATTEMPTS) {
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
      if (lines.length > 1) {
        const sPref = getStreamPref(rid);
        const rawIdx = Number(sPref.lineIdx);
        const curIdx = Number.isFinite(rawIdx) && rawIdx >= 0 ? rawIdx : 0;
        const nextIdx = (curIdx + 1) % lines.length;
        sPref.lineIdx = nextIdx;
        saveState();
        const nextLabel = lines[nextIdx]?.label || `线路 ${nextIdx + 1}`;
        switchHint = `正在自动切换至 [${nextLabel}] 并刷新`;
      }

      if (curInst.tipEl && curInst.subEl) {
        curInst.tipEl.style.display = "flex";
        curInst.subEl.textContent = `${reasonText}，${switchHint} (第 ${attempt} 次)…`;
      }

      const backoffMs =
        attempt <= 3 ? 1200 * attempt : Math.min(8000, 1500 * attempt);
      if (!await curInst.timers.wait("backoff", backoffMs)) return;

      const afterSleepInst = activeInstances.get(rid);
      if (afterSleepInst !== instRecord || (afterSleepInst.loadSeq || 0) !== startSeq ||
          !afterSleepInst.isHandlingDisconnect) return;

      afterSleepInst.isHandlingDisconnect = false;
      await loadStreamIntoInstance(rid, true, 0);
    } catch (_) {
      const errInst = activeInstances.get(rid);
      if (errInst && (errInst.loadSeq || 0) === startSeq) {
        errInst.isHandlingDisconnect = false;
      }
    }
  };
}
