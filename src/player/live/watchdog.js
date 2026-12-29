//! src/player/live/watchdog.js · 首次起播容许等候 12 秒，播放中连续停滞 6 秒才进入重连。
export function startStreamWatchdog({
  activeInstances, rid, instRecord, loadSeq, getAudioPref, format, activeLineLabel,
  handleStreamDisconnectOrError, hidden = () => document.hidden,
}) {
  const { video: videoEl, tipEl: centerEl } = instRecord;
  let lastTime = Number(videoEl.currentTime) || 0;
  let stalledSec = 0;
  let healthySec = 0;

  instRecord.timers.every("watchdog", 2000, async () => {
    const curInst = activeInstances.get(rid);
    if (
      !curInst ||
      curInst !== instRecord ||
      curInst.loadSeq !== loadSeq
    ) {
      instRecord.timers.cancel("watchdog");
      return;
    }
    const curTime = Number(videoEl.currentTime) || 0;
    if (
      curInst.isHandlingDisconnect ||
      centerEl.dataset.autoplayBlocked === "1" ||
      videoEl.paused ||
      (hidden() && getAudioPref(rid).muted)
    ) {
      lastTime = curTime;
      healthySec = 0;
      stalledSec = 0;
      return;
    }

    if (curTime > lastTime + 0.05) {
      lastTime = curTime;
      stalledSec = 0;
      healthySec += 2;
      if (healthySec >= 6 && curInst.reconnectAttempts > 0) {
        curInst.reconnectAttempts = 0;
      }
      return;
    }

    healthySec = 0;
    stalledSec += 2;
    const timeoutSec = curTime <= 0 ? 12 : 6;
    if (stalledSec >= timeoutSec) {
      // 核查或退避期间可能自行恢复，原播放器仍需监控下一次停滞。
      stalledSec = 0;
      curInst.statusText = "画面卡顿";
      await handleStreamDisconnectOrError(
        rid,
        `[${format()} · ${activeLineLabel}] ${curTime <= 0 ? "连接超时" : "画面卡顿停滞"}`,
      );
    }
  });
}
