import { formatDurationSec } from "../../api/video.js";

//! src/player/vod/timeline.js · 进度存储与时间轴。初始化就能保存，分片就绪后再绑定媒体回调。
export function prepareTimeline({ runtime, vod, streamData, storage, subOverlay, playBtn, resumeTimeSec }) {
  const { video: videoEl, seekEl, timeLabel } = runtime;
  const { loadVodProgressSec, upsertVodHistory, saveVodProgressSec } = storage;
  const savedSec = loadVodProgressSec(vod, streamData);
  upsertVodHistory(vod, streamData, savedSec, Number(streamData?.duration) || 0);
  const effectiveResumeSec =
    resumeTimeSec > 0 && Number.isFinite(resumeTimeSec)
      ? resumeTimeSec
      : savedSec;

  let lastProgressSaveAt = 0;
  runtime.flushProgress = () => {
    const cur = Number(videoEl?.currentTime) || 0;
    const dur =
      Number.isFinite(videoEl?.duration) && videoEl.duration > 0
        ? videoEl.duration
        : Number(streamData?.duration) || 0;
    if (cur > 0) {
      saveVodProgressSec(vod, streamData, cur, dur);
    }
  };

  function bindTimeline() {
    runtime.streamData = streamData;
    videoEl.ontimeupdate = () => {
      const cur = videoEl.currentTime || 0;
      const dur =
        Number.isFinite(videoEl.duration) && videoEl.duration > 0
          ? videoEl.duration
          : streamData.duration;
      if (seekEl && dur > 0 && !seekEl.dataset.dragging && !videoEl.seeking) {
        seekEl.value = String(Math.min(1000, Math.round((cur / dur) * 1000)));
      }
      if (timeLabel) {
        timeLabel.textContent = `${formatDurationSec(cur)} / ${formatDurationSec(dur)}`;
      }
      if (!videoEl.paused && cur > 3) {
        const now = Date.now();
        if (now - lastProgressSaveAt >= 3000) {
          lastProgressSaveAt = now;
          saveVodProgressSec(vod, streamData, cur, dur);
        }
      }
      if (subOverlay) {
        if (!runtime.subtitlesEnabled || runtime.cues.length === 0) {
          subOverlay.style.display = "none";
        } else {
          const cue = runtime.cues.find((c) => cur >= c.from && cur <= c.to);
          if (cue && cue.content) {
            subOverlay.textContent = cue.content;
            subOverlay.style.display = "block";
          } else {
            subOverlay.style.display = "none";
          }
        }
      }
    };
    videoEl.onplay = () => {
      if (playBtn) playBtn.textContent = "⏸";
    };
    videoEl.onpause = () => {
      if (playBtn) playBtn.textContent = "▶";
      runtime.flushProgress?.();
    };
  }

  return { effectiveResumeSec, bindTimeline };
}
