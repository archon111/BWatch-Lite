import { normalizeSavedRooms } from "../../config.js";

//! src/ui/rooms/tabs.js · 直播间子页只在这里分派。关注页自行保留卡片和重新绑定顶部按钮。
export function createRoomTabs({
  state, liveAlertLogs, saveState, renderSidebarContent, hasActiveVod, following,
  renderAdd, renderSaved, renderQuick, renderQuickVideo, renderAlerts,
}) {
  function bindRoomSubEvents(container) {
    container.querySelectorAll("[data-room-sub]").forEach((btn) => {
      btn.addEventListener("click", () => {
        // 再次点击「关注开播」时从首页刷新。
        if (btn.dataset.roomSub === "following") following.disposeFollowing();
        state.roomSubTab = btn.dataset.roomSub;
        saveState();
        renderSidebarContent();
      });
    });
  }

  function renderRoomsTab(container) {
    state.savedRooms = normalizeSavedRooms(state.savedRooms);
    const unreadCount = liveAlertLogs.filter((x) => !x.read).length;
    const subTabsHtml = `
      <div class="bw-subtabs">
        <button class="bw-subtab ${state.roomSubTab === "saved" ? "active" : ""}" data-room-sub="saved">已收藏 (${state.savedRooms.length})</button>
        <button class="bw-subtab ${state.roomSubTab === "following" ? "active" : ""}" data-room-sub="following">关注开播</button>
        <button class="bw-subtab ${state.roomSubTab === "alerts" ? "active" : ""}" data-room-sub="alerts">🔔 提醒${unreadCount > 0 ? ` (${unreadCount})` : ""}</button>
        <button class="bw-subtab ${state.roomSubTab === "quick" ? "active" : ""}" data-room-sub="quick">快捷控 (${state.watchingIds.length})</button>
        <button class="bw-subtab ${state.roomSubTab === "add" ? "active" : ""}" data-room-sub="add">+ 添加</button>
      </div>
    `;

    if (state.roomSubTab === "following") {
      following.renderFollowingTab(container, subTabsHtml, bindRoomSubEvents);
    } else if (state.roomSubTab === "add") renderAdd(container, subTabsHtml, renderRoomsTab);
    else if (state.roomSubTab === "alerts") renderAlerts(container, subTabsHtml);
    else if (state.roomSubTab === "quick") {
      const quickMenuHtml = `
        <div class="bw-subtabs sm">
          <button type="button" class="bw-subtab ${state.quickSubTab === "rooms" ? "active" : ""}" data-quick-sub="rooms">直播间控制 (${state.watchingIds.length})</button>
          <button type="button" class="bw-subtab ${state.quickSubTab === "vod" ? "active" : ""}" data-quick-sub="vod">主站视频${hasActiveVod() ? " · 同屏中" : ""}</button>
        </div>
      `;
      const render = state.quickSubTab === "vod" ? renderQuickVideo : renderQuick;
      render(container, subTabsHtml, renderRoomsTab, quickMenuHtml);
      container.querySelectorAll("[data-quick-sub]").forEach((b) => {
        b.addEventListener("click", () => {
          state.quickSubTab = b.dataset.quickSub;
          saveState();
          renderRoomsTab(container);
        });
      });
    } else renderSaved(container, subTabsHtml, renderRoomsTab);
    bindRoomSubEvents(container);
  }

  return renderRoomsTab;
}
