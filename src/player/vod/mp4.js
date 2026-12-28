import { VOD_SLOT_ID } from "../../layout/slots.js";

//! src/player/vod/mp4.js · 缺少索引时的原生 MP4 降级。已绑定音频链的媒体需改用嵌入播放。
export function playMp4({
  state, runtime, vodTile, tipEl, subTipEl, mp4Urls, effectiveResumeSec, applyRoomAudioState,
  updateVodTileVisual, showPlaybackError,
}) {
  const videoEl = runtime.video;
  if (videoEl._bwAudioChain) {
    showPlaybackError("当前视频需降级 MP4 播放，但该窗口已启用混音链，直接播放会导致静音", "");
    return;
  }

  let urlIdx = 0;
  videoEl.onerror = () => {
    urlIdx += 1;
    if (runtime.aborted) return;
    if (urlIdx < mp4Urls.length) {
      videoEl.src = mp4Urls[urlIdx];
      videoEl.load();
    } else {
      showPlaybackError("原生 MP4 降级流加载失败（可能是防盗链限制）", "重试");
    }
  };
  videoEl.onloadedmetadata = () => {
    if (runtime.aborted) return;
    const dur = Number(videoEl.duration || 0);
    if (effectiveResumeSec > 0 && effectiveResumeSec < dur - 1) {
      videoEl.currentTime = effectiveResumeSec;
    }
    applyRoomAudioState(VOD_SLOT_ID);
    videoEl.play().catch((err) => {
      if (runtime.aborted) return;
      if (err?.name === "NotAllowedError" && tipEl && subTipEl) {
        tipEl.style.display = "flex";
        subTipEl.textContent = "点击页面任意处恢复播放";
      }
    });
    if (tipEl && !state.vodAudioOnly) {
      tipEl.style.display = "none";
    } else if (vodTile) {
      updateVodTileVisual(vodTile);
    }
  };
  videoEl.src = mp4Urls[0];
  videoEl.playbackRate = Number(state.vodSpeed || 1.0);
}
