import { formatDurationSec } from "../../api/video.js";

//! src/player/vod/keys.js · 快进、快退和页面退出只绑定一次，事件触发时再读正在播放的分集。
export function bindVodKeys({ state, pageTimers, vodSlot }) {
  window.addEventListener("beforeunload", () => {
    try {
      vodSlot.current?.flushProgress?.();
    } catch (_) { }
  });

  const showSeekOsd = (rt, text) => {
    const host = rt.video?.parentElement;
    if (!host) return;
    let osd = host.querySelector(".bw-vod-seek-osd");
    if (!osd) {
      if (getComputedStyle(host).position === "static") {
        host.style.position = "relative";
      }
      osd = document.createElement("div");
      osd.className = "bw-vod-seek-osd";
      Object.assign(osd.style, {
        position: "absolute",
        top: "14%",
        left: "50%",
        transform: "translateX(-50%)",
        padding: "5px 12px",
        borderRadius: "6px",
        background: "rgba(0, 0, 0, 0.72)",
        color: "#fff",
        fontSize: "13px",
        fontWeight: "600",
        letterSpacing: "0.3px",
        pointerEvents: "none",
        zIndex: "30",
        transition: "opacity 0.18s ease",
        opacity: "0",
      });
      host.appendChild(osd);
    }
    osd.textContent = text;
    osd.style.opacity = "1";
    pageTimers.after("seekOsd", 850, () => { osd.style.opacity = "0"; });
  };

  window.addEventListener(
    "keydown",
    (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;

      const rt = vodSlot.current;
      if (!rt || rt.aborted || !rt.video || !rt.video.isConnected) return;
      if (typeof state !== "undefined" && state.vodUseEmbed) return;

      const active = document.activeElement;
      if (active) {
        const tag = active.tagName;
        if (tag === "TEXTAREA" || tag === "SELECT" || tag === "INPUT" || active.isContentEditable) {
          return;
        }
      }

      const dur =
        Number.isFinite(rt.video.duration) && rt.video.duration > 0
          ? rt.video.duration
          : rt.streamData?.duration || 0;
      if (!Number.isFinite(dur) || dur <= 0) return;

      e.preventDefault();
      e.stopPropagation();

      const step = e.shiftKey ? 15 : 5;
      const delta = e.key === "ArrowRight" ? step : -step;
      const now = Date.now();
      const baseTime =
        rt._pendingSeekTarget !== null && now - rt._pendingSeekAt < 400
          ? rt._pendingSeekTarget
          : rt.video.currentTime || 0;

      const targetTime = Math.max(0, Math.min(dur - 0.2, baseTime + delta));
      rt._pendingSeekTarget = targetTime;
      rt._pendingSeekAt = now;

      if (rt.dashPlayer && typeof rt.dashPlayer.seek === "function") {
        rt.dashPlayer.seek(targetTime);
      } else {
        rt.video.currentTime = targetTime;
      }

      if (rt.seekEl && !rt.seekEl.dataset.dragging) {
        rt.seekEl.value = String(
          Math.min(1000, Math.round((targetTime / dur) * 1000)),
        );
      }
      if (rt.timeLabel) {
        rt.timeLabel.textContent = `${formatDurationSec(targetTime)} / ${formatDurationSec(dur)}`;
      }

      const arrowIcon = delta > 0 ? "⏩" : "⏪";
      const sign = delta > 0 ? `+${delta}s` : `${delta}s`;
      showSeekOsd(rt, `${arrowIcon} ${sign}  (${formatDurationSec(targetTime)})`);
    },
    true,
  );
}
