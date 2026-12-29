import { normalizeSavedRooms } from "../../config.js";
import { escapeHtml } from "../../ui/format.js";

//! src/player/live/tiles.js · 直播卡片、画质线路选择和纯音频提示。
export function createLiveTiles({
  state, sources, focus, interruptions, clearInterruption, fetchRoomInfo, showToast, saveState,
  applyRoomAudioState, renderSidebarContent, renderDanmakuHeaderOnly, setMainRoom,
  loadStreamIntoInstance, syncGridSlots, removeWatchingRoom,
}) {
  const { activeInstances, getAudioPref, getStreamPref, isRoomAudioOnly } = sources;

  function createTileWrapper(roomId) {
    const rid = Number(roomId);
    const saved = state.savedRooms.find((r) => Number(r.room_id) === rid);
    const title = saved?.title || `直播间 ${rid}`;
    const uname = saved?.uname || "";
    const isNotified = saved ? Boolean(saved.notify) : true;

    const wrapper = document.createElement("div");
    wrapper.className = "bw-tile";
    wrapper.dataset.roomId = String(rid);

    wrapper.innerHTML = `
      <video playsinline autoplay></video>
      <div class="bw-tile-tip" style="display:none;"><div class="bw-tip-box"></div></div>
      <div class="bw-tile-hud">
        <div class="bw-tile-top">
          <div class="bw-tile-meta">
            <button class="bw-hud-btn bw-btn-main" title="设为主看大屏">★ 主屏</button>
            <button class="bw-hud-btn bw-btn-notify ${isNotified ? "active" : ""}" title="开播提醒开关">🔔</button>
            <span class="bw-tile-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
            <span class="bw-tile-up">${escapeHtml(uname)}</span>
          </div>
          <div class="bw-tile-actions">
            <select class="bw-hud-select bw-sel-qn" title="切换清晰度"></select>
            <select class="bw-hud-select bw-sel-line" title="切换CDN线路"></select>
            <button class="bw-hud-btn bw-btn-audio" title="切换纯音频/画面">纯音频</button>
            <button class="bw-hud-btn bw-btn-mute" title="静音/取消静音">🔊</button>
            <button class="bw-hud-btn danger bw-btn-close" title="移出画面">✕</button>
          </div>
        </div>
      </div>
    `;

    const video = wrapper.querySelector("video");
    const tipEl = wrapper.querySelector(".bw-tile-tip");
    const subEl = tipEl.querySelector(".bw-tip-box");
    const btnMain = wrapper.querySelector(".bw-btn-main");
    const btnNotify = wrapper.querySelector(".bw-btn-notify");
    const selQn = wrapper.querySelector(".bw-sel-qn");
    const selLine = wrapper.querySelector(".bw-sel-line");
    const btnAudio = wrapper.querySelector(".bw-btn-audio");
    const btnMute = wrapper.querySelector(".bw-btn-mute");
    const btnClose = wrapper.querySelector(".bw-btn-close");
    btnMute.textContent = getAudioPref(rid).muted ? "🔇" : "🔊";

    video.addEventListener("loadedmetadata", () => {
      if (activeInstances.get(rid)?.video === video) applyRoomAudioState(rid);
    });
    video.addEventListener("playing", () => {
      const inst = activeInstances.get(rid);
      // 重连中要核实进度。停监控后，旧事件不能覆盖下播或手动重试提示。
      if (inst?.video !== video || inst.isHandlingDisconnect || !inst.timers.has("watchdog")) return;
      showPlayingTile(rid);
    });

    wrapper.addEventListener("click", () => {
      const changed = Number(state.focusedRoomId) !== rid;
      state.focusedRoomId = rid;
      focus.audioFocus = rid;
      saveState();
      if (state.activeTab === "danmaku") {
        if (changed && state.dmScope === "current") {
          renderSidebarContent();
        } else {
          renderDanmakuHeaderOnly();
        }
      }
    });

    btnMain.addEventListener("click", (e) => {
      e.stopPropagation();
      setMainRoom(rid, true);
    });

    btnNotify.addEventListener("click", async (e) => {
      e.stopPropagation();
      let target = state.savedRooms.find((r) => Number(r.room_id) === rid);
      if (!target) {
        try {
          target = await fetchRoomInfo(rid);
          state.savedRooms.unshift(target);
          state.savedRooms = normalizeSavedRooms(state.savedRooms);
        } catch (err) {
          return showToast(err.message || "操作失败", true);
        }
      }
      target.notify = !target.notify;
      saveState();
      btnNotify.classList.toggle("active", target.notify);
      showToast(
        target.notify
          ? `已开启 ${target.uname} 开播提醒`
          : `已关闭 ${target.uname} 开播提醒`,
      );
      if (state.activeTab === "rooms") renderSidebarContent();
    });

    selQn.addEventListener("change", (e) => {
      e.stopPropagation();
      const sPref = getStreamPref(rid);
      sPref.qn = Number(selQn.value);
      saveState();
      loadStreamIntoInstance(rid, true, 0);
    });

    selLine.addEventListener("change", (e) => {
      e.stopPropagation();
      const sPref = getStreamPref(rid);
      sPref.lineIdx = Number(selLine.value);
      saveState();
      loadStreamIntoInstance(rid, true, 0);
    });

    btnAudio.addEventListener("click", (e) => {
      e.stopPropagation();
      const sPref = getStreamPref(rid);
      sPref.audioOnly = !isRoomAudioOnly(rid);
      saveState();
      syncGridSlots();
      if (
        state.activeTab === "layout" ||
        state.activeTab === "mixer" ||
        (state.activeTab === "rooms" && state.roomSubTab === "quick")
      ) {
        renderSidebarContent();
      }
    });

    btnMute.addEventListener("click", (e) => {
      e.stopPropagation();
      const aPref = getAudioPref(rid);
      aPref.muted = !aPref.muted;
      saveState();
      applyRoomAudioState(rid);
      btnMute.textContent = aPref.muted ? "🔇" : "🔊";
      if (
        state.activeTab === "mixer" ||
        (state.activeTab === "rooms" && state.roomSubTab === "quick")
      ) {
        renderSidebarContent();
      }
    });

    btnClose.addEventListener("click", (e) => {
      e.stopPropagation();
      removeWatchingRoom(rid);
    });

    return {
      wrapper,
      video,
      tipEl,
      subEl,
      btnMain,
      btnNotify,
      selQn,
      selLine,
      btnAudio,
      btnMute,
    };
  }

  function showPlayingTile(rid) {
    clearInterruption(rid);
    updateTileAudioOnlyVisual(rid);
  }

  function updateTileAudioOnlyVisual(rid) {
    const inst = activeInstances.get(Number(rid));
    if (!inst) return;
    const audioOnly = isRoomAudioOnly(rid);
    inst.btnAudio.classList.toggle("active", audioOnly);
    inst.btnAudio.textContent = audioOnly ? "恢复画面" : "纯音频";

    if (inst.tipEl.dataset.autoplayBlocked === "1" || interruptions.has(Number(rid))) return;

    if (audioOnly) {
      const saved = state.savedRooms.find(
        (r) => Number(r.room_id) === Number(rid),
      );
      inst.tipEl.style.display = "flex";
      inst.subEl.textContent = `🎧 纯音频后台监听中 · ${saved?.uname || rid}`;
    } else {
      inst.tipEl.style.display = "none";
    }
  }

  function showOfflineTile(rid) {
    const inst = activeInstances.get(rid);
    if (inst) {
      inst.timers.cancel("roomCheck");
      inst.timers.cancel("backoff");
      inst.timers.cancel("watchdog");
      inst.reconnectAttempts = 0;
      inst.isHandlingDisconnect = false;
      if (inst.tipEl && inst.subEl) {
        inst.tipEl.style.display = "flex";
        inst.subEl.textContent = "主播已下播";
      }
    }
  }

  return { createTileWrapper, updateTileAudioOnlyVisual, showOfflineTile, showPlayingTile };
}
