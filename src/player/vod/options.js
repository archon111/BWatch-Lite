import { escapeHtml } from "../../ui/format.js";
import { fetchSubtitleCueBody } from "../../api/video.js";

//! src/player/vod/options.js · 按本次解析结果填充画质、倍速和字幕选择。
const VOD_QN_LABELS = {
  120: "4K",
  116: "1080P60",
  112: "1080P高码",
  80: "1080P",
  74: "720P60",
  64: "720P",
  32: "480P",
  16: "360P",
};

const VOD_SPEED_OPTIONS = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0];

export function configureVod({ state, runtime, streamData, showToast, saveState, vodTile, subOverlay }) {
  const videoEl = runtime.video;
  const qnSel = vodTile.querySelector(".bw-vod-qn");
  const speedSel = vodTile.querySelector(".bw-vod-speed");
  const ccSel = vodTile.querySelector(".bw-vod-cc");
  runtime.ccSel = ccSel;
  if (qnSel) {
    qnSel.innerHTML = streamData.acceptQuality
      .map(
        (q) =>
          `<option value="${q}" ${Number(q) === streamData.currentQn ? "selected" : ""}>${VOD_QN_LABELS[q] || `${q}P`}</option>`,
      )
      .join("");
  }

  const initSpeed = Number(state.vodSpeed || 1.0);
  if (speedSel) {
    speedSel.innerHTML = VOD_SPEED_OPTIONS.map(
      (sp) =>
        `<option value="${sp}" ${sp === initSpeed ? "selected" : ""}>${sp.toFixed(sp % 1 === 0 ? 1 : 2)}x</option>`,
    ).join("");
  }
  videoEl.playbackRate = initSpeed;

  if (ccSel) {
    if (streamData.subtitleTracks.length === 0) {
      ccSel.innerHTML = `<option value="off">无CC字幕</option>`;
    } else {
      const matchedIdx = state.vodSubtitleLan
        ? streamData.subtitleTracks.findIndex(
          (t) => t.lan === state.vodSubtitleLan,
        )
        : -1;
      const activeSubIdx = matchedIdx >= 0 ? matchedIdx : 0;

      ccSel.innerHTML = [
        `<option value="off" ${!runtime.subtitlesEnabled ? "selected" : ""}>关闭字幕</option>`,
        ...streamData.subtitleTracks.map(
          (t, idx) =>
            `<option value="${idx}" ${runtime.subtitlesEnabled && idx === activeSubIdx ? "selected" : ""}>${escapeHtml(t.lanDoc)}</option>`,
        ),
      ].join("");

      if (runtime.subtitlesEnabled) {
        fetchSubtitleCueBody(streamData.subtitleTracks[activeSubIdx].url)
          .then((cues) => {
            if (!runtime.aborted) runtime.cues = cues;
          })
          .catch(() => { });
      }

      ccSel.onchange = async () => {
        if (ccSel.value === "off") {
          runtime.subtitlesEnabled = false;
          state.vodSubtitleEnabled = false;
          if (subOverlay) subOverlay.style.display = "none";
        } else {
          runtime.subtitlesEnabled = true;
          state.vodSubtitleEnabled = true;
          const track = streamData.subtitleTracks[Number(ccSel.value)];
          if (track) {
            state.vodSubtitleLan = track.lan || "";
            try {
              const cues = await fetchSubtitleCueBody(track.url);
              if (runtime.aborted) return;
              runtime.cues = cues;
            } catch (_) {
              if (runtime.aborted) return;
              showToast("字幕加载失败", true);
            }
          }
        }
        saveState();
      };
    }
  }
}
