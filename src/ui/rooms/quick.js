import { escapeHtml } from "../format.js";
import { VOD_SLOT_ID } from "../../layout/slots.js";

//! src/ui/rooms/quick.js · 快捷控中的直播间画面、线路和主站控制条。
export function createQuickPanel({
  state, QN_LABELS, activeInstances, hasActiveVod, saveState, getAudioPref, getStreamPref,
  isRoomAudioOnly, classic, toggleVodAudioOnly, applyRoomAudioState, showToast,
  startVodDashPlayback, closeVodSideBySide, loadStreamIntoInstance, mainSelected,
  syncGridSlots, getRoomDisplayName, removeWatchingRoom,
}) {
  const director = state.director;
  const { getEffectiveMainSlotId, clearMainSlot, setMainSlot, setMainRoom } = classic;
  return function renderQuick(container, subTabsHtml, renderRoomsTab, quickMenuHtml) {
    const watchingList = state.watchingIds.map(Number).filter(Boolean);
    const allMuted =
      watchingList.length > 0 &&
      watchingList.every((id) => Boolean(getAudioPref(id).muted));
    const hideAudioOnly = !state.audioOccupyScreen;

    const vodQuickRowHtml = hasActiveVod()
      ? (() => {
        const vodIsMain = mainSelected(VOD_SLOT_ID);
        const vodAo = Boolean(state.vodAudioOnly);
        return `
            <div class="bw-room-card watching bw-qk-card">
              <div class="bw-room-info">
                <div class="bw-room-name"><span class="bw-badge-vod">主站视频</span> ${escapeHtml(state.activeVod.title)}</div>
                <div class="bw-room-title">${escapeHtml(state.activeVod.author || "")}${state.activeVod.bvid ? ` · ${escapeHtml(state.activeVod.bvid)}` : ""}</div>
              </div>
              <div class="bw-room-ops">
                <button type="button" class="bw-mini-btn ${vodIsMain ? "active" : ""}" id="bw-qk-vod-main">${vodIsMain ? "★ 主屏" : "主屏"}</button>
                <button type="button" class="bw-mini-btn ${vodAo ? "active" : ""}" id="bw-qk-vod-ao">${vodAo ? "纯音频" : "画面"}</button>
                <button type="button" class="bw-mini-btn" id="bw-qk-vod-refresh" title="刷新视频流">↻</button>
                <button type="button" class="bw-mini-btn danger" id="bw-qk-vod-close" title="关闭视频">✕</button>
              </div>
            </div>
          `;
      })()
      : "";

    const quickRowsHtml =
      watchingList.length === 0 && !hasActiveVod()
        ? `<div class="bw-pop-loading">当前没有正在观看的直播间或主站视频</div>`
        : watchingList
          .map((rid) => {
            const name = getRoomDisplayName(rid);
            const isMain = mainSelected(rid);
            const ao = isRoomAudioOnly(rid);
            const inst = activeInstances.get(rid);
            const sPref = getStreamPref(rid);
            const info = inst?.streamInfo;

            const qnList = info?.acceptQn?.length
              ? info.acceptQn
              : [10000, 400, 250, 150];
            const curQn = Number(
              sPref.qn || info?.currentQn || state.defaultQn || 10000,
            );
            const qnOpts = qnList
              .map(
                (q) =>
                  `<option value="${q}" ${Number(q) === curQn ? "selected" : ""}>${QN_LABELS[q] || q}</option>`,
              )
              .join("");

            const lineIdx = info?.lines?.length
              ? sPref.lineIdx >= 0 && sPref.lineIdx < info.lines.length
                ? sPref.lineIdx
                : 0
              : 0;
            const lineOpts = info?.lines?.length
              ? info.lines
                .map(
                  (l, idx) =>
                    `<option value="${idx}" ${idx === lineIdx ? "selected" : ""}>${escapeHtml(l.label)}</option>`,
                )
                .join("")
              : `<option value="0">默认线路</option>`;

            return `
            <div class="bw-room-card watching bw-qk-card">
              <div class="bw-room-info">
                <div class="bw-room-name">${escapeHtml(name)} (${rid})</div>
                <div class="bw-row-gap sm" style="margin-top:6px;">
                  <select class="bw-select sm" data-qk-qn="${rid}" title="切换清晰度">${qnOpts}</select>
                  <select class="bw-select sm" data-qk-line="${rid}" title="切换线路">${lineOpts}</select>
                </div>
              </div>
              <div class="bw-room-ops">
                <button type="button" class="bw-mini-btn ${isMain ? "active" : ""}" data-qk-main="${rid}">${isMain ? "★ 主屏" : "主屏"}</button>
                <button type="button" class="bw-mini-btn ${ao ? "active" : ""}" data-qk-ao="${rid}">${ao ? "纯音频" : "画面"}</button>
                <button type="button" class="bw-mini-btn" data-qk-refresh="${rid}" title="刷新直播流">↻</button>
                <button type="button" class="bw-mini-btn danger" data-qk-close="${rid}" title="关闭直播间">✕</button>
              </div>
            </div>
          `;
          })
          .join("");

    container.innerHTML = `
      ${subTabsHtml}
      ${quickMenuHtml}
      <div class="bw-card">
        <div class="bw-card-title">在看直播间快捷控制 (${watchingList.length})</div>
        <div class="bw-row-gap">
          <button type="button" class="bw-mini-btn ${allMuted ? "active" : ""}" id="bw-qk-mute-all">${allMuted ? "取消全部静音" : "全部静音"}</button>
          <button type="button" class="bw-mini-btn ${hideAudioOnly ? "active" : ""}" id="bw-qk-hide-ao">${hideAudioOnly ? "已隐藏纯音频" : "隐藏纯音频"}</button>
        </div>
      </div>
      <div class="bw-room-grid">${vodQuickRowHtml}${quickRowsHtml}</div>
    `;

    container
      .querySelector("#bw-qk-vod-main")
      ?.addEventListener("click", () => {
        if (!director.mode && getEffectiveMainSlotId() === VOD_SLOT_ID) clearMainSlot(true);
        else setMainSlot(VOD_SLOT_ID, true);
      });

    container
      .querySelector("#bw-qk-vod-ao")
      ?.addEventListener("click", () => {
        toggleVodAudioOnly();
      });

    container
      .querySelector("#bw-qk-vod-refresh")
      ?.addEventListener("click", () => {
        const vodTile = document.querySelector("[data-vod-tile]");
        if (!vodTile || !state.activeVod) return;
        if (state.vodUseEmbed) {
          const iframe = vodTile.querySelector("iframe");
          if (iframe) iframe.src = iframe.src;
        } else {
          const vEl = vodTile.querySelector(".bw-vod-video");
          const curPos =
            vEl && Number.isFinite(vEl.currentTime) ? vEl.currentTime : 0;
          startVodDashPlayback(vodTile, state.activeVod, curPos);
        }
        showToast("已刷新主站视频流");
      });

    container
      .querySelector("#bw-qk-vod-close")
      ?.addEventListener("click", () => {
        closeVodSideBySide();
      });

    container
      .querySelector("#bw-qk-mute-all")
      ?.addEventListener("click", () => {
        const nextMute = !allMuted;
        for (const rid of watchingList) {
          getAudioPref(rid).muted = nextMute;
          applyRoomAudioState(rid);
          const inst = activeInstances.get(rid);
          if (inst) inst.btnMute.textContent = nextMute ? "🔇" : "🔊";
        }
        saveState();
        renderRoomsTab(container);
      });

    container
      .querySelector("#bw-qk-hide-ao")
      ?.addEventListener("click", () => {
        state.audioOccupyScreen = !state.audioOccupyScreen;
        saveState();
        syncGridSlots();
        renderRoomsTab(container);
      });

    container.querySelectorAll("[data-qk-qn]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const rid = Number(sel.dataset.qkQn);
        getStreamPref(rid).qn = Number(sel.value);
        saveState();
        loadStreamIntoInstance(rid, true, 0);
      });
    });

    container.querySelectorAll("[data-qk-line]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const rid = Number(sel.dataset.qkLine);
        getStreamPref(rid).lineIdx = Number(sel.value);
        saveState();
        loadStreamIntoInstance(rid, true, 0);
      });
    });

    container.querySelectorAll("[data-qk-main]").forEach((b) => {
      b.addEventListener("click", () => {
        const rid = Number(b.dataset.qkMain);
        if (!director.mode && Number(getEffectiveMainSlotId()) === rid) clearMainSlot(true);
        else setMainRoom(rid, true);
        renderRoomsTab(container);
      });
    });

    container.querySelectorAll("[data-qk-ao]").forEach((b) => {
      b.addEventListener("click", () => {
        const rid = Number(b.dataset.qkAo);
        getStreamPref(rid).audioOnly = !isRoomAudioOnly(rid);
        saveState();
        syncGridSlots();
        renderRoomsTab(container);
      });
    });

    container.querySelectorAll("[data-qk-refresh]").forEach((b) => {
      b.addEventListener("click", () => {
        const rid = Number(b.dataset.qkRefresh);
        const inst = activeInstances.get(rid);
        if (inst) {
          inst.reconnectAttempts = 0;
          inst.isHandlingDisconnect = false;
          loadStreamIntoInstance(rid, true, 0);
          showToast(`已刷新直播间 (${rid})`);
        }
      });
    });

    container.querySelectorAll("[data-qk-close]").forEach((b) => {
      b.addEventListener("click", () => {
        removeWatchingRoom(Number(b.dataset.qkClose));
      });
    });
  };
}
