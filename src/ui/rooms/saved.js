import { escapeHtml, formatAvatarUrl } from "../format.js";

//! src/ui/rooms/saved.js · 收藏列表、搜索筛选与开播提醒开关。
export function createSavedPanel({
  state, activeInstances, favorites, saveState, showToast, mainSelected,
  addWatchingRoom, removeWatchingRoom,
}) {
  let roomFilterKeyword = "";
  let roomStatusFilter = "all";

  function savedListHtml() {
    const kw = roomFilterKeyword.trim().toLowerCase();
    const filtered = state.savedRooms.filter((r) => {
      if (
        roomStatusFilter === "watching" &&
        !state.watchingIds.includes(Number(r.room_id))
      )
        return false;
      if (roomStatusFilter === "live" && Number(r.live_status) !== 1)
        return false;
      if (
        kw &&
        !String(r.uname).toLowerCase().includes(kw) &&
        !String(r.title).toLowerCase().includes(kw) &&
        !String(r.room_id).includes(kw)
      )
        return false;
      return true;
    });

    return filtered.length === 0
        ? `<div class="bw-pop-loading">暂无符合条件的主播，点击「+ 添加」或「关注开播」添加</div>`
        : `<div class="bw-room-grid">` +
        filtered
          .map((r, idx) => {
            const rawRid = r.room_id ?? r.roomid ?? r.id ?? "";
            const rid = Number(rawRid) || -(idx + 1);
            const matchRid = Number(rawRid) || 0;
            const watching = state.watchingIds.includes(matchRid);
            const isLive = Number(r.live_status ?? r.liveStatus ?? 0) === 1;
            const isMain =
              mainSelected(matchRid) && watching;
            return `
            <div class="bw-room-card ${watching ? "watching" : ""}">
              <div class="bw-room-head">
                <img class="bw-avatar" src="${formatAvatarUrl(r.face)}" alt="" />
                <div class="bw-room-info">
                  <div class="bw-room-name">
                    ${escapeHtml(r.uname)}
                    ${isLive ? '<span class="bw-badge-live">LIVE</span>' : '<span class="bw-badge-off">未播</span>'}
                    ${isMain ? '<span class="bw-badge-main">主屏</span>' : ""}
                  </div>
                  <div class="bw-room-title">${escapeHtml(r.title || `房间 ${matchRid || rid}`)}</div>
            </div>
              </div>
              <div class="bw-room-ops bw-ops-saved">
                <button type="button" class="bw-mini-btn ${r.notify ? "notify-on" : ""}" data-notify-room="${rid}" title="${r.notify ? "已开启开播提醒（点击关闭）" : "开启开播提醒"}">🔔</button>
                <button type="button" class="bw-mini-btn ${r.autoWatch ? "active" : ""}" data-autowatch-room="${rid}" title="${r.autoWatch ? "已开启：开播自动加入导播画面" : "开启开播自动上屏"}">⚡</button>
                <button type="button" class="bw-mini-btn ${watching ? "active" : ""}" data-watch-room="${rid}">${watching ? "在看" : "观看"}</button>
                <button type="button" class="bw-mini-btn danger" data-del-room="${rid}" title="移除">✕</button>
              </div>
            </div>
          `;
          })
          .join("") +
        `</div>`;

  }

  return function renderSaved(container, subTabsHtml, renderRoomsTab) {
    const existing = container.querySelector("#bw-room-filter");
    if (existing && existing === document.activeElement) {
      // 开播轮询也会刷新侧栏。保留正在编辑的输入框，顶部按钮由 tabs.js 重新绑定。
      container.querySelector(".bw-subtabs").outerHTML = subTabsHtml.trim();
      refreshList(container, renderRoomsTab);
      return;
    }
    container.innerHTML = `
      ${subTabsHtml}
      <div class="bw-filter-bar">
        <input type="text" id="bw-room-filter" class="bw-input sm" placeholder="筛选主播 / 标题 / 房号…" value="${escapeHtml(roomFilterKeyword)}" />
        <button class="bw-mini-btn ${roomStatusFilter === "all" ? "active" : ""}" data-status-f="all">全部</button>
        <button class="bw-mini-btn ${roomStatusFilter === "live" ? "active" : ""}" data-status-f="live">在播</button>
        <button class="bw-mini-btn ${roomStatusFilter === "watching" ? "active" : ""}" data-status-f="watching">在看</button>
      </div>
      ${savedListHtml()}
    `;

    const fInput = container.querySelector("#bw-room-filter");
    let composing = false;
    function applyFilter() {
      if (roomFilterKeyword === fInput.value) return;
      roomFilterKeyword = fInput.value;
      refreshList(container, renderRoomsTab);
    }
    fInput.addEventListener("compositionstart", () => { composing = true; });
    fInput.addEventListener("compositionend", () => {
      composing = false;
      applyFilter();
    });
    fInput.addEventListener("input", (event) => {
      if (!composing && !event.isComposing) applyFilter();
    });
    container.querySelectorAll("[data-status-f]").forEach((b) => {
      b.addEventListener("click", () => {
        roomStatusFilter = b.dataset.statusF;
        renderRoomsTab(container);
      });
    });
    bindCards(container, renderRoomsTab);
  };

  function refreshList(container, renderRoomsTab) {
    container.querySelector(".bw-filter-bar").nextElementSibling.outerHTML = savedListHtml();
    bindCards(container, renderRoomsTab);
  }

  function bindCards(container, renderRoomsTab) {
    container.querySelectorAll("[data-notify-room]").forEach((b) => {
      b.addEventListener("click", () => {
        const rid = Number(b.dataset.notifyRoom);
        const item = state.savedRooms.find((r) => Number(r.room_id) === rid);
        if (!item) return;
        item.notify = !item.notify;
        saveState();
        const inst = activeInstances.get(rid);
        if (inst && inst.btnNotify)
          inst.btnNotify.classList.toggle("active", item.notify);
        showToast(
          item.notify
            ? `已开启 ${item.uname} 开播提醒`
            : `已关闭 ${item.uname} 开播提醒`,
        );
        renderRoomsTab(container);
      });
    });
    container.querySelectorAll("[data-autowatch-room]").forEach((btn, i) => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const rid = Number(btn.dataset.autowatchRoom);
        const card = btn.closest(".bw-room-card");
        const unameText =
          card
            ?.querySelector(".bw-room-name")
            ?.firstChild?.textContent?.trim() || `房间 ${rid}`;

        let item =
          state.savedRooms.find(
            (r) =>
              Number.isFinite(rid) &&
              rid > 0 &&
              (Number(r.room_id) === rid ||
                Number(r.roomid) === rid ||
                Number(r.id) === rid ||
                Number(r.short_id) === rid),
          ) ||
          state.savedRooms.find(
            (r) => unameText && String(r.uname || "").trim() === unameText,
          ) ||
          state.savedRooms[i];

        if (!item && rid > 0) {
          item = {
            room_id: rid,
            uname: unameText,
            title:
              card?.querySelector(".bw-room-title")?.textContent?.trim() ||
              "",
            face: card?.querySelector("img.bw-avatar")?.src || "",
            live_status: card?.querySelector(".bw-badge-live") ? 1 : 0,
            notify: true,
            autoWatch: false,
          };
          state.savedRooms.unshift(item);
        }

        if (!item) {
          showToast("无法识别该直播间编号", true);
          return;
        }

        favorites.toggleAutoWatch(item);
        saveState();
        btn.classList.toggle("active", item.autoWatch);
        showToast(
          item.autoWatch
            ? `已开启 ${item.uname || unameText} 开播自动上屏`
            : `已关闭 ${item.uname || unameText} 开播自动上屏`,
        );
        renderRoomsTab(container);
      });
    });
    container.querySelectorAll("[data-watch-room]").forEach((b) => {
      b.addEventListener("click", () => {
        const rid = Number(b.dataset.watchRoom);
        if (state.watchingIds.includes(rid)) removeWatchingRoom(rid);
        else addWatchingRoom(rid);
      });
    });
    container.querySelectorAll("[data-del-room]").forEach((b) => {
      b.addEventListener("click", () => {
        const rid = Number(b.dataset.delRoom);
        favorites.removeFavorite(rid);
        if (rid > 0) {
          removeWatchingRoom(rid);
        } else {
          saveState();
          renderRoomsTab(container);
        }
      });
    });
  }
}
