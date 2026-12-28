import { formatDurationSec } from "../../api/video.js";

//! src/player/vod/seek.js · 进度拖动、预览与扩大点击范围。拖动结束或实例销毁时释放全局监听。
export function bindSeek({ vodSlot, wrapper, seekEl, videoEl, pageTimers }) {
  // 抬起与取消只会发生一个，任一结束时都要同时解除两个监听器。
  seekEl?.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    vodSlot.cancelSeekDrag?.();
    seekEl.dataset.dragging = "1";
    seekEl.dataset.pendingRatio = String(Number(seekEl.value) / 1000);
    const detach = () => {
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    const finish = () => {
      detach();
      // 让本次 change 先读取拖动位置。
      pageTimers.after("seekEnd", 0, vodSlot.cancelSeekDrag);
    };
    vodSlot.cancelSeekDrag = () => {
      detach();
      pageTimers.cancel("seekEnd");
      delete seekEl.dataset.dragging;
      delete seekEl.dataset.pendingRatio;
      vodSlot.cancelSeekDrag = null;
    };
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  });

  seekEl?.addEventListener("input", (e) => {
    e.stopPropagation();
    const ratio = Number(seekEl.value) / 1000;
    seekEl.dataset.pendingRatio = String(ratio);
    const rt = vodSlot.current;
    const dur =
      Number.isFinite(videoEl.duration) && videoEl.duration > 0
        ? videoEl.duration
        : rt?.streamData?.duration || 0;
    if (!Number.isFinite(dur) || dur <= 0) return;
    const previewSec = Math.max(0, Math.min(dur, ratio * dur));
    const timeEl = wrapper.querySelector(".bw-vod-time");
    if (timeEl) {
      timeEl.textContent = `${formatDurationSec(previewSec)} / ${formatDurationSec(dur)}`;
    }
  });

  seekEl?.addEventListener("change", async (e) => {
    e.stopPropagation();
    const ratio = seekEl.dataset.pendingRatio !== undefined
      ? Number(seekEl.dataset.pendingRatio)
      : Number(seekEl.value) / 1000;
    delete seekEl.dataset.dragging;
    delete seekEl.dataset.pendingRatio;
    seekEl.blur();

    const rt = vodSlot.current;
    const dur =
      Number.isFinite(videoEl.duration) && videoEl.duration > 0
        ? videoEl.duration
        : rt?.streamData?.duration || 0;
    if (!rt || rt.aborted || !Number.isFinite(dur) || dur <= 0) return;

    const targetTime = Math.max(0, Math.min(dur - 0.5, ratio * dur));
    rt._pendingSeekTarget = targetTime;
    rt._pendingSeekAt = Date.now();
    if (rt.dashPlayer && typeof rt.dashPlayer.seek === "function") {
      rt.dashPlayer.seek(targetTime);
    } else {
      videoEl.currentTime = targetTime;
    }
    await videoEl.play().catch(() => { });
  });

  if (seekEl && videoEl) {
    const seekHitArea = document.createElement("div");
    seekHitArea.style.cssText =
      "flex:1;min-width:60px;height:18px;display:flex;align-items:center;cursor:pointer;";
    seekEl.parentNode.insertBefore(seekHitArea, seekEl);
    seekHitArea.appendChild(seekEl);
    seekEl.style.width = "100%";

    document.getElementById("bw-vod-seek-preview-box")?.remove();
    const seekPreviewBox = document.createElement("div");
    seekPreviewBox.id = "bw-vod-seek-preview-box";
    seekPreviewBox.style.cssText =
      "position:fixed;transform:translate(-50%,-100%);padding:3px 8px;border-radius:4px;background:#11151f;border:1px solid #4ea8de;color:#fff;font-size:12px;font-weight:700;pointer-events:none;display:none;z-index:2147483647;";
    document.body.appendChild(seekPreviewBox);

    const getDur = () =>
      Number.isFinite(videoEl.duration) && videoEl.duration > 0
        ? videoEl.duration
        : vodSlot.current?.streamData?.duration || 0;

    const updatePreview = (clientX) => {
      const host = document.fullscreenElement || document.body;
      if (seekPreviewBox.parentNode !== host) {
        host.appendChild(seekPreviewBox);
      }
      const r = seekEl.getBoundingClientRect();
      const dur = getDur();
      if (dur <= 0 || r.width <= 0) {
        seekPreviewBox.style.display = "none";
        return;
      }
      const ratio = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
      seekPreviewBox.textContent = formatDurationSec(
        Math.floor(ratio * dur),
      );
      seekPreviewBox.style.left = `${Math.max(28, Math.min(window.innerWidth - 28, clientX))}px`;
      seekPreviewBox.style.top = `${r.top - 8}px`;
      seekPreviewBox.style.display = "block";
    };

    seekHitArea.addEventListener(
      "pointermove",
      (e) => updatePreview(e.clientX),
      { passive: true },
    );
    seekHitArea.addEventListener(
      "mousemove",
      (e) => updatePreview(e.clientX),
      { passive: true },
    );
    seekHitArea.addEventListener("pointerleave", () => {
      seekPreviewBox.style.display = "none";
    });
    seekHitArea.addEventListener("mouseleave", () => {
      seekPreviewBox.style.display = "none";
    });

    // 点击上下透明缓冲带时也能直接跳转
    seekHitArea.addEventListener("pointerdown", (e) => {
      if (e.target !== seekHitArea) return;
      e.stopPropagation();
      const r = seekEl.getBoundingClientRect();
      const dur = getDur();
      if (dur <= 0 || r.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      seekEl.value = String(Math.round(ratio * 1000));
      seekEl.dispatchEvent(new Event("input", { bubbles: true }));
      seekEl.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
}
