import { escapeHtml, formatAvatarUrl } from "../format.js";
import { createFollowingPager } from "../../rooms/following.js";

//! src/ui/rooms/following.js · 保持已加载卡片和滚动位置，离开此页时断开观察器。
export function createFollowingPanel({
  state, favorites, saveState, showToast, renderSidebarContent, fetchFollowingPage,
  addWatchingRoom, removeWatchingRoom,
}) {
  let followingView = null;

  function disposeFollowing() {
    if (!followingView) return;
    followingView.dispose();
    followingView.observer.disconnect();
    followingView = null;
  }

  function renderFollowingTab(container, subTabsHtml, bindRoomSubEvents) {
    if (followingView) {
      followingView.refresh(subTabsHtml);
      return;
    }
    const view = followingView = createFollowingPager(fetchFollowingPage);
    const { rooms } = view;
    container.innerHTML = `${subTabsHtml}
      <div class="bw-room-grid"></div>
      <div class="bw-follow-footer">
        <span></span>
        <button type="button" class="bw-mini-btn active">加载更多</button>
      </div>`;
    bindRoomSubEvents(container);
    const grid = container.querySelector(".bw-room-grid");
    const footer = container.querySelector(".bw-follow-footer");
    const status = footer.querySelector("span");
    const button = footer.querySelector("button");
    function renderCard(r) {
      const watching = state.watchingIds.includes(r.room_id);
      const savedItem = state.savedRooms.find(
        (s) => Number(s.room_id) === r.room_id,
      );
      const notifyOn = Boolean(savedItem?.notify);
      return `
        <div class="bw-room-card ${watching ? "watching" : ""}">
          <div class="bw-room-head">
            <img class="bw-avatar" loading="lazy" src="${escapeHtml(formatAvatarUrl(r.face))}" alt="" />
            <div class="bw-room-info">
              <div class="bw-room-name">${escapeHtml(r.uname)} <span class="bw-badge-live">LIVE</span></div>
              <div class="bw-room-title">${escapeHtml(r.title)}</div>
            </div>
          </div>
          <div class="bw-room-ops bw-ops-even">
            <button class="bw-mini-btn ${notifyOn ? "notify-on" : ""}" data-pin-follow="${r.room_id}" title="切换开播提醒">${notifyOn ? "🔔 已设" : "🔔 提醒"}</button>
            <button class="bw-mini-btn ${watching ? "active" : ""}" data-toggle-follow="${r.room_id}">${watching ? "观看中" : "观看"}</button>
          </div>
        </div>
      `;
    }

    view.refresh = (tabs) => {
      const top = container.scrollTop;
      container.querySelector(".bw-subtabs").outerHTML = tabs;
      bindRoomSubEvents(container);
      grid.innerHTML = Array.from(rooms.values(), renderCard).join("");
      container.scrollTop = top;
    };

    grid.addEventListener("click", (event) => {
      const button = event.target.closest("[data-pin-follow], [data-toggle-follow]");
      if (!button) return;
      const rid = Number(button.dataset.pinFollow || button.dataset.toggleFollow);
      const item = rooms.get(rid);
      if (!item) return;
      if (button.dataset.pinFollow) {
        const exist = state.savedRooms.find(
          (s) => Number(s.room_id) === rid,
        );
        if (exist) {
          exist.notify = !exist.notify;
          showToast(
            exist.notify
              ? `已开启 ${exist.uname} 开播提醒`
              : `已关闭 ${exist.uname} 开播提醒`,
          );
        } else {
          favorites.addFavorite({ notify: true, autoWatch: false, ...item });
          showToast(`已开启 ${item.uname} 开播提醒`);
        }
        saveState();
        renderSidebarContent();
      } else {
        if (!state.savedRooms.some((s) => Number(s.room_id) === rid)) {
          favorites.addFavorite({ notify: true, autoWatch: false, ...item }, true);
        }
        if (state.watchingIds.includes(rid)) removeWatchingRoom(rid);
        else addWatchingRoom(rid);
      }
    });

    function updateFooter() {
      const count = `已加载 ${rooms.size} 个直播间`;
      status.textContent = view.error || (view.loading ? "正在加载关注直播间…"
        : view.hasMore ? count : rooms.size ? `${count} · 已到底` : "当前暂无关注主播开播");
      button.hidden = view.loading || !view.hasMore;
      button.textContent = view.error ? "重试" : "加载更多";
    }

    async function loadMore() {
      if (view !== followingView || view.loading || !view.hasMore) return;
      view.observer.disconnect();
      const pending = view.loadMore();
      updateFooter();
      const batch = await pending;
      if (view !== followingView) return;
      grid.insertAdjacentHTML("beforeend", batch.map(renderCard).join(""));
      updateFooter();
      // 没有新增直播间时只允许手动继续，避免连续扫描未开播的关注列表。
      if (batch.length && view.hasMore) view.observer.observe(footer);
    }

    button.addEventListener("click", loadMore);
    view.observer = new IntersectionObserver((entries) => {
      if (footer.isConnected && entries.some((entry) => entry.isIntersecting)) loadMore();
    }, { root: container, rootMargin: "0px 0px 160px 0px" });
    container.scrollTop = 0;
    loadMore();
  }

  return { renderFollowingTab, disposeFollowing };
}
