import { escapeHtml } from "../../ui/format.js";
import { VOD_SLOT_ID } from "../../layout/slots.js";
import { bindSeek } from "./seek.js";

//! src/player/vod/tile.js · 原生视频与官方嵌入复用画面控制。嵌入视频自行管理播放和音量。
export function createVodTile({
  state, sources, audio, pageTimers, saveState, renderSidebarContent, syncGridSlots, setMainSlot,
  toggleVodAudioOnly, startVodDashPlayback, destroyVodPlayerRuntime, closeVodSideBySide,
}) {
  const { getAudioPref, vodSlot } = sources;
  const { updateMixer, priorityIds, applyRoomAudioState } = audio;

  function createVodTileWrapper(vod) {
    const wrapper = document.createElement("div");
    wrapper.className = "bw-tile bw-vod-tile";
    wrapper.dataset.vodTile = "1";

    const watchUrl = vod.bvid
      ? `https://www.bilibili.com/video/${encodeURIComponent(vod.bvid)}/`
      : `https://www.bilibili.com/video/av${Number(vod.aid)}/`;

    if (state.vodUseEmbed) {
      const params = new URLSearchParams({
        is_outside: "true",
        autoplay: "1",
        muted: "0",
        p: String(vod.page || 1),
      });
      if (vod.bvid) params.set("bvid", vod.bvid);
      else if (vod.aid) params.set("aid", String(vod.aid));
      const embedSrc = `https://player.bilibili.com/player.html?${params.toString()}`;

      wrapper.innerHTML = `
      <iframe
        class="bw-vod-iframe"
        src="${escapeHtml(embedSrc)}"
        scrolling="no"
        border="0"
        frameborder="no"
        framespacing="0"
        allowfullscreen="true"
        allow="autoplay; fullscreen; picture-in-picture"
      ></iframe>
      <div class="bw-tile-tip bw-vod-tip" style="display:none;"><div class="bw-tip-box"></div></div>
      <div class="bw-tile-hud">
        <div class="bw-tile-top">
          <div class="bw-tile-meta">
            <button type="button" class="bw-hud-btn bw-btn-vod-main" title="设为主看大屏">★ 主屏</button>
            <span class="bw-badge-vod">主站视频 · 嵌入</span>
            <span class="bw-tile-title" title="${escapeHtml(vod.title)}">${escapeHtml(vod.title)}</span>
          </div>
          <div class="bw-tile-actions">
            <button type="button" class="bw-hud-btn bw-btn-vod-mode" title="切回原生播放器（支持自定义倍速/CC字幕）">原生</button>
            <button type="button" class="bw-hud-btn bw-btn-vod-audio" title="切换纯音频/画面">纯音频</button>
            <a class="bw-hud-btn bw-vod-link" href="${escapeHtml(watchUrl)}" target="_blank" rel="noopener">主站 ↗</a>
            <button type="button" class="bw-hud-btn danger bw-btn-vod-close" title="关闭视频同屏">✕</button>
          </div>
        </div>
      </div>
    `;
    } else {
      wrapper.innerHTML = `
      <video class="bw-vod-video" playsinline autoplay></video>
      <div class="bw-vod-subtitle" style="display:none;"></div>
      <div class="bw-tile-tip bw-vod-tip" style="display:none;"><div class="bw-tip-box"></div></div>
      <div class="bw-tile-hud">
        <div class="bw-tile-top">
          <div class="bw-tile-meta">
            <button type="button" class="bw-hud-btn bw-btn-vod-main" title="设为主看大屏">★ 主屏</button>
            <span class="bw-badge-vod">主站视频</span>
            <span class="bw-tile-title" title="${escapeHtml(vod.title)}">${escapeHtml(vod.title)}</span>
            <span class="bw-tile-up">${escapeHtml(vod.author)}</span>
          </div>
          <div class="bw-tile-actions">
            <select class="bw-hud-select bw-vod-qn" title="切换视频画质"></select>
            <select class="bw-hud-select bw-vod-speed" title="播放倍速"></select>
            <select class="bw-hud-select bw-vod-cc" title="CC字幕开关与语言"></select>
            <button type="button" class="bw-hud-btn bw-btn-vod-audio" title="切换纯音频/画面">纯音频</button>
            <button type="button" class="bw-hud-btn bw-btn-vod-mode" title="切换官方嵌入播放器">嵌入</button>
            <a class="bw-hud-btn bw-vod-link" href="${escapeHtml(watchUrl)}" target="_blank" rel="noopener">主站 ↗</a>
            <button type="button" class="bw-hud-btn danger bw-btn-vod-close" title="关闭视频同屏">✕</button>
          </div>
        </div>
        <div class="bw-vod-bottom">
          <button type="button" class="bw-hud-btn bw-vod-playbtn" title="播放/暂停">⏸</button>
          <input type="range" class="bw-vod-seek" min="0" max="1000" value="0" />
          <span class="bw-vod-time">0:00 / 0:00</span>
          <button type="button" class="bw-hud-btn bw-vod-mutebtn" title="静音/取消静音">🔊</button>
        </div>
      </div>
    `;

      const videoEl = wrapper.querySelector(".bw-vod-video");
      const qnSel = wrapper.querySelector(".bw-vod-qn");
      const speedSel = wrapper.querySelector(".bw-vod-speed");
      const playBtn = wrapper.querySelector(".bw-vod-playbtn");
      const seekEl = wrapper.querySelector(".bw-vod-seek");
      const muteBtn = wrapper.querySelector(".bw-vod-mutebtn");
      if (muteBtn) muteBtn.textContent = getAudioPref(VOD_SLOT_ID).muted ? "🔇" : "🔊";

      videoEl.addEventListener("loadedmetadata", () => {
        if (vodSlot.current?.video === videoEl) applyRoomAudioState(VOD_SLOT_ID);
      });
      for (const event of ["pause", "ended", "seeking"]) {
        videoEl.addEventListener(event, () => {
          if (vodSlot.current?.video === videoEl && priorityIds().includes(VOD_SLOT_ID)) updateMixer();
        });
      }
      videoEl.addEventListener("click", () => {
        if (videoEl.paused) videoEl.play().catch(() => { });
        else videoEl.pause();
      });

      playBtn?.addEventListener("click", (e) => {
        e.stopPropagation();
        if (videoEl.paused) videoEl.play().catch(() => { });
        else videoEl.pause();
      });

      qnSel?.addEventListener("change", (e) => {
        e.stopPropagation();
        state.vodQn = Number(qnSel.value);
        saveState();
        const curPos = videoEl.currentTime || 0;
        startVodDashPlayback(wrapper, state.activeVod, curPos);
      });

      speedSel?.addEventListener("change", (e) => {
        e.stopPropagation();
        const sp = Number(speedSel.value || 1.0);
        state.vodSpeed = sp;
        videoEl.playbackRate = sp;
        saveState();
      });
      bindSeek({ vodSlot, wrapper, seekEl, videoEl, pageTimers });

      muteBtn?.addEventListener("click", (e) => {
        e.stopPropagation();
        const pref = getAudioPref(VOD_SLOT_ID);
        pref.muted = !pref.muted;
        saveState();
        applyRoomAudioState(VOD_SLOT_ID);
        muteBtn.textContent = pref.muted ? "🔇" : "🔊";
        if (state.activeTab === "mixer") renderSidebarContent();
      });

      startVodDashPlayback(wrapper, vod, 0);
    }

    wrapper
      .querySelector(".bw-btn-vod-main")
      ?.addEventListener("click", (e) => {
        e.stopPropagation();
        setMainSlot(VOD_SLOT_ID, true);
      });

    wrapper
      .querySelector(".bw-btn-vod-audio")
      ?.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleVodAudioOnly();
      });

    wrapper
      .querySelector(".bw-btn-vod-mode")
      ?.addEventListener("click", (e) => {
        e.stopPropagation();
        destroyVodPlayerRuntime();
        state.vodUseEmbed = !state.vodUseEmbed;
        saveState();
        syncGridSlots();
      });

    wrapper
      .querySelector(".bw-btn-vod-close")
      ?.addEventListener("click", (e) => {
        e.stopPropagation();
        closeVodSideBySide();
      });

    return wrapper;
  }

  function updateVodTileVisual(vodTile) {
    if (!vodTile || !state.activeVod) return;
    const ao = Boolean(state.vodAudioOnly);
    const btnAudio = vodTile.querySelector(".bw-btn-vod-audio");
    if (btnAudio) {
      btnAudio.classList.toggle("active", ao);
      btnAudio.textContent = ao ? "恢复画面" : "纯音频";
    }
    const tipEl = vodTile.querySelector(".bw-vod-tip");
    const subEl = tipEl?.querySelector(".bw-tip-box");
    if (tipEl && subEl) {
      if (ao) {
        tipEl.style.display = "flex";
        subEl.textContent = `🎧 纯音频后台播放中 · ${state.activeVod.title}`;
      } else if (
        !vodSlot.current ||
        vodSlot.current.video?.readyState >= 2 ||
        state.vodUseEmbed
      ) {
        tipEl.style.display = "none";
      }
    }
  }

  return { createVodTileWrapper, updateVodTileVisual };
}
