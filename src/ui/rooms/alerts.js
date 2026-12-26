import { escapeHtml, formatAvatarUrl, formatTimeShort } from "../format.js";

//! src/ui/rooms/alerts.js · 本次会话的开播提醒、未读状态和手动检测。
export function createAlertsPanel({
  state, liveAlertLogs, setMainRoom, showToast, updateUnreadAlertBadge,
  renderSidebarContent, addWatchingRoom, checkLiveStatusChanges,
}) {
  return function renderAlerts(container, subTabsHtml) {
    liveAlertLogs.forEach((x) => {
      x.read = true;
    });
    updateUnreadAlertBadge();

    const headerBar = `
      <div class="bw-filter-bar">
        <span class="bw-hint" style="flex:1;">监控中：${state.savedRooms.filter((r) => r.notify).length} 位收藏主播${state.notifyAllFollowing ? " + 全部B站关注" : ""}</span>
        <button class="bw-mini-btn" id="bw-alert-check-now">立即检测</button>
        <button class="bw-mini-btn" id="bw-alert-clear">清空</button>
      </div>
    `;

    const logsHtml =
      liveAlertLogs.length === 0
        ? `<div class="bw-pop-loading">暂无新的开播动态。当收藏或关注的主播开播时，这里和桌面会立即通知你。</div>`
        : `<div class="bw-room-grid">` +
        liveAlertLogs
          .map(
            (a) => `
          <div class="bw-room-card">
            <div class="bw-room-head">
              <img class="bw-avatar" src="${formatAvatarUrl(a.face)}" alt="" />
              <div class="bw-room-info">
                <div class="bw-room-name">${escapeHtml(a.uname)} <span class="bw-badge-live">${formatTimeShort(a.ts)} 开播</span></div>
                <div class="bw-room-title">${escapeHtml(a.title)}</div>
              </div>
            </div>
            <div class="bw-room-ops bw-ops-even">
              <button class="bw-mini-btn active" data-log-watch="${a.room_id}">观看</button>
              <button class="bw-mini-btn" data-log-main="${a.room_id}">主屏</button>
            </div>
          </div>
        `,
          )
          .join("") +
        `</div>`;

    container.innerHTML = `${subTabsHtml}${headerBar}${logsHtml}`;

    container
      .querySelector("#bw-alert-check-now")
      .addEventListener("click", async () => {
        showToast("正在检测最新开播状态…");
        await checkLiveStatusChanges(false);
        renderSidebarContent();
      });

    container
      .querySelector("#bw-alert-clear")
      .addEventListener("click", () => {
        liveAlertLogs.length = 0;
        renderSidebarContent();
      });

    container.querySelectorAll("[data-log-watch]").forEach((b) => {
      b.addEventListener("click", () =>
        addWatchingRoom(Number(b.dataset.logWatch)),
      );
    });
    container.querySelectorAll("[data-log-main]").forEach((b) => {
      b.addEventListener("click", () =>
        setMainRoom(Number(b.dataset.logMain), true),
      );
    });
  };
}
