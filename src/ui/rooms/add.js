import { escapeHtml, formatAvatarUrl, formatCoverUrl, formatOnlineCount } from "../format.js";
import { normalizeSearchMediaUrl } from "../../api/search.js";
import { buildSavedRoomPayload } from "../../rooms/favorites.js";

//! src/ui/rooms/add.js · 添加页输入分类、搜索分组和操作。请求序号只在此页使用。
function parseRoomId(input) {
  const match = String(input)
    .trim()
    .match(/(?:live\.bilibili\.com\/)?(\d+)/);
  return match ? Number(match[1]) : null;
}

export function classifyAddInput(rawInput) {
  const raw = String(rawInput || "").trim();
  if (!raw) return { kind: "empty" };

  // 1. 纯数字房间号 / live.bilibili.com 直播间链接 -> 保留原直达添加逻辑
  if (
    /^\d+$/.test(raw) ||
    /^(?:https?:\/\/)?(?:www\.)?live\.bilibili\.com\/\d+/i.test(raw)
  ) {
    const rid = parseRoomId(raw);
    if (rid > 0) return { kind: "room", roomId: rid };
  }

  // 2. BV 号 / av 号 / 主站视频链接 -> 精确直达单个主站视频
  const bvMatch = raw.match(
    /^(?:https?:\/\/(?:www\.|m\.)?bilibili\.com\/video\/)?(BV[1-9A-HJ-NP-Za-km-z]{9,})(?:[/?#].*)?$/i,
  );
  if (bvMatch) {
    return { kind: "vod", vodId: { bvid: bvMatch[1], aid: null } };
  }
  const avMatch = raw.match(
    /^(?:https?:\/\/(?:www\.|m\.)?bilibili\.com\/video\/)?av(\d{1,12})(?:[/?#].*)?$/i,
  );
  if (avMatch) {
    return { kind: "vod", vodId: { bvid: null, aid: Number(avMatch[1]) } };
  }

  // 3. 其它文本 -> 并行关键词搜索直播间与主站视频
  return { kind: "keyword", keyword: raw };
}

export function createAddPanel({
  state, activeInstances, favorites, saveState, showToast, renderSidebarContent,
  fetchRoomInfo, searchLiveRooms, fetchVodById, searchMainSiteVideos,
  playVodSideBySide, addWatchingRoom, removeWatchingRoom,
}) {
  const addSearchState = {
    keyword: "",
    mode: "idle", // "idle" | "keyword" | "vod-direct"
    searching: false,
    hasSearched: false,
    liveResults: [],
    vodResults: [],
    liveError: "",
    vodError: "",
    alsoNotify: true,
    alsoWatch: true,
    collapsed: {
      live: false,
      vod: false,
    },
  };
  let addSearchSeq = 0;

  return function renderAdd(container, subTabsHtml, renderRoomsTab) {
    const {
      keyword,
      mode,
      searching,
      hasSearched,
      liveResults,
      vodResults,
      liveError,
      vodError,
      alsoNotify,
      alsoWatch,
      collapsed,
    } = addSearchState;

    const buildGroupHeadHtml = (groupKey, label, count, extraHtml = "") => {
      const isCollapsed = Boolean(collapsed[groupKey]);
      return `
        <button type="button" class="bw-search-group-head ${isCollapsed ? "collapsed" : ""}" data-srch-toggle="${groupKey}" aria-expanded="${!isCollapsed}">
          <span class="bw-search-group-title">
            <span class="bw-search-caret">${isCollapsed ? "▸" : "▾"}</span>
            <span>${label}</span>
            <span class="bw-search-count">${count}</span>
            ${extraHtml}
          </span>
          <span class="bw-search-toggle-txt">${isCollapsed ? "展开" : "折叠"}</span>
        </button>
      `;
    };

    const renderLiveCardHtml = (r, idx) => {
      const rid = Number(r.room_id);
      const isLive = Number(r.live_status) === 1;
      const watching = state.watchingIds.includes(rid);
      const savedItem = state.savedRooms.find(
        (s) => Number(s.room_id ?? s.roomid ?? s.id ?? 0) === rid,
      );
      const isFollowed = Boolean(savedItem);
      const notifyOn = Boolean(savedItem?.notify);
      const onlineTxt = formatOnlineCount(r.online);
      const metaParts = [
        `房号 ${rid}`,
        r.area_name || "",
        isLive && onlineTxt ? `人气 ${onlineTxt}` : "",
      ].filter(Boolean);

      return `
        <div class="bw-room-card bw-qk-card ${watching ? "watching" : ""}">
          <div class="bw-room-head">
            <img class="bw-avatar" src="${formatAvatarUrl(r.face)}" alt="" loading="lazy" />
            <div class="bw-room-info">
              <div class="bw-room-name">
                <span>${escapeHtml(r.uname)}</span>
                ${isLive ? '<span class="bw-badge-live">LIVE</span>' : '<span class="bw-badge-off">未播</span>'}
                ${isFollowed ? '<span class="bw-badge-saved">已收藏</span>' : ""}
              </div>
              <div class="bw-room-title" title="${escapeHtml(r.title || "")}">${escapeHtml(r.title || `直播间 ${rid}`)}</div>
              <div class="bw-room-meta">${metaParts.map((m) => `<span>${escapeHtml(m)}</span>`).join("")}</div>
            </div>
          </div>
          <div class="bw-room-ops">
            <button type="button" class="bw-mini-btn ${isFollowed ? "follow-on" : ""}" data-srch-follow-idx="${idx}" title="仅加入或移出脚本本地收藏列表">${isFollowed ? "✓ 已关注" : "关注"}</button>
            <button type="button" class="bw-mini-btn ${notifyOn ? "notify-on" : ""}" data-srch-notify-idx="${idx}" title="开启开播提醒（会自动加入脚本本地收藏）">${notifyOn ? "🔔 已提醒" : "🔔 开播提醒"}</button>
            <button type="button" class="bw-mini-btn ${watching ? "active" : ""}" data-srch-watch-idx="${idx}">${watching ? "观看中" : "观看"}</button>
          </div>
        </div>
      `;
    };

    const renderVodCardHtml = (v, idx) => {
      const metaParts = [v.author || "", v.duration || "", v.bvid || ""].filter(Boolean);
      return `
        <div class="bw-vod-item bw-qk-card">
          <div class="bw-room-head">
            <img class="bw-vod-thumb" src="${formatCoverUrl(normalizeSearchMediaUrl(v.pic))}" alt="" loading="lazy" />
            <div class="bw-room-info">
              <div class="bw-vod-title" title="${escapeHtml(v.title)}">${escapeHtml(v.title)}</div>
              <div class="bw-room-meta">${metaParts.map((m) => `<span>${escapeHtml(m)}</span>`).join("")}</div>
            </div>
          </div>
          <div class="bw-room-ops bw-vod-ops">
            <button type="button" class="bw-mini-btn active" data-srch-vod-idx="${idx}">同屏观看</button>
          </div>
        </div>
      `;
    };

    let resultsAreaHtml = "";
    if (searching) {
      resultsAreaHtml = `<div class="bw-pop-loading">正在检索直播间与主站视频…</div>`;
    } else if (hasSearched) {
      const alerts = [];
      const groupsHtml = [];

      if (mode === "vod-direct") {
        if (vodResults.length === 0) {
          alerts.push(
            vodError
              ? `未获取到视频：${vodError}`
              : "未找到对应的主站视频，已隐藏空分组。",
          );
        } else {
          groupsHtml.push(`
            <div class="bw-search-group">
              ${buildGroupHeadHtml("vod", "主站视频（直达）", vodResults.length)}
              ${collapsed.vod
              ? ""
              : `<div class="bw-vod-list">${vodResults.map(renderVodCardHtml).join("")}</div>`
            }
            </div>
          `);
        }
      } else {
        // 隐藏空分组并告警
        if (liveResults.length > 0) {
          const liveCount = liveResults.filter(
            (r) => Number(r.live_status) === 1,
          ).length;
          const liveExtra =
            liveCount > 0
              ? `<span class="bw-badge-live">在播 ${liveCount}</span>`
              : "";
          groupsHtml.push(`
            <div class="bw-search-group">
              ${buildGroupHeadHtml("live", "直播间 / 主播", liveResults.length, liveExtra)}
              ${collapsed.live
              ? ""
              : `<div class="bw-room-grid">${liveResults.map(renderLiveCardHtml).join("")}</div>`
            }
            </div>
          `);
        } else {
          alerts.push(
            liveError
              ? `直播间分组已隐藏（搜索失败：${liveError}）`
              : "未找到匹配的直播间 / 主播，已隐藏该空分组。",
          );
        }

        if (vodResults.length > 0) {
          groupsHtml.push(`
            <div class="bw-search-group">
              ${buildGroupHeadHtml("vod", "主站视频", vodResults.length)}
              ${collapsed.vod
              ? ""
              : `<div class="bw-vod-list">${vodResults.map(renderVodCardHtml).join("")}</div>`
            }
            </div>
          `);
        } else {
          alerts.push(
            vodError
              ? `主站视频分组已隐藏（搜索失败：${vodError}）`
              : "未找到匹配的主站视频，已隐藏该空分组。",
          );
        }
      }

      const alertHtml = alerts.length
        ? `<div class="bw-search-alert">${alerts.map((msg) => `<div>⚠ ${escapeHtml(msg)}</div>`).join("")}</div>`
        : "";
      resultsAreaHtml = `${alertHtml}${groupsHtml.join("")}`;
    }

    container.innerHTML = `
      ${subTabsHtml}
      <div class="bw-card">
        <div class="bw-card-title">添加直播间 / 搜索直播与视频</div>
        <div class="bw-row-gap">
          <input type="text" id="bw-add-room-input" class="bw-input" placeholder="关键词搜直播/视频，或输入房号/直播链接/BV号直达…" value="${escapeHtml(keyword)}" />
          <button type="button" id="bw-add-room-btn" class="bw-primary-btn" ${searching ? "disabled" : ""}>${searching ? "处理中…" : "搜索/添加"}</button>
          ${keyword || hasSearched ? `<button type="button" id="bw-add-clear-btn" class="bw-mini-btn" title="清空关键词与搜索结果">清空</button>` : ""}
        </div>
        <label class="bw-check-row">
          <span>直达添加房号后立即开启「开播提醒」</span>
          <input type="checkbox" id="bw-add-also-notify" ${alsoNotify ? "checked" : ""} />
        </label>
        <label class="bw-check-row">
          <span>直达添加房号后立即加入导播画面</span>
          <input type="checkbox" id="bw-add-also-watch" ${alsoWatch ? "checked" : ""} />
        </label>
        <div class="bw-hint">纯数字房号/直播链接直接加入本地收藏；BV/av 号直达主站视频；搜索结果的「关注 / 开播提醒」仅写入脚本本地收藏列表。</div>
      </div>
      ${resultsAreaHtml}
    `;

    const input = container.querySelector("#bw-add-room-input");
    const btn = container.querySelector("#bw-add-room-btn");
    const notifyChk = container.querySelector("#bw-add-also-notify");
    const watchChk = container.querySelector("#bw-add-also-watch");

    input?.addEventListener("input", (e) => {
      addSearchState.keyword = e.target.value;
    });
    notifyChk?.addEventListener("change", (e) => {
      addSearchState.alsoNotify = e.target.checked;
    });
    watchChk?.addEventListener("change", (e) => {
      addSearchState.alsoWatch = e.target.checked;
    });

    container.querySelector("#bw-add-clear-btn")?.addEventListener("click", () => {
      addSearchSeq++;
      addSearchState.keyword = "";
      addSearchState.mode = "idle";
      addSearchState.searching = false;
      addSearchState.hasSearched = false;
      addSearchState.liveResults = [];
      addSearchState.vodResults = [];
      addSearchState.liveError = "";
      addSearchState.vodError = "";
      addSearchState.collapsed = { live: false, vod: false };
      renderRoomsTab(container);
      container.querySelector("#bw-add-room-input")?.focus();
    });

    const doAddOrSearch = async () => {
      const raw = input.value.trim();
      addSearchState.keyword = raw;
      const parsed = classifyAddInput(raw);
      if (parsed.kind === "empty") {
        return showToast("请输入关键词、房间号、直播间链接或 BV/av 号", true);
      }

      // A. 纯数字房间号 / live.bilibili.com 链接：保留原直达添加逻辑
      if (parsed.kind === "room") {
        const rid = parsed.roomId;
        const nextAlsoNotify = Boolean(notifyChk?.checked);
        const nextAlsoWatch = Boolean(watchChk?.checked);
        addSearchState.alsoNotify = nextAlsoNotify;
        addSearchState.alsoWatch = nextAlsoWatch;

        btn.disabled = true;
        btn.textContent = "处理中…";
        try {
          const info = await fetchRoomInfo(rid);
          favorites.saveRoomInfo(info, nextAlsoNotify);
          state.roomSubTab = "saved";
          saveState();

          if (nextAlsoWatch) addWatchingRoom(info.room_id);
          else renderSidebarContent();

          showToast(`已添加：${info.uname}`);
        } catch (err) {
          showToast(err.message || "添加失败", true);
        } finally {
          if (btn.isConnected) {
            btn.disabled = false;
            btn.textContent = "搜索/添加";
          }
        }
        return;
      }

      // B. BV 号 / av 号 / 主站视频链接：精确直达主站视频
      const seq = ++addSearchSeq;
      addSearchState.searching = true;
      addSearchState.hasSearched = true;
      addSearchState.liveResults = [];
      addSearchState.vodResults = [];
      addSearchState.liveError = "";
      addSearchState.vodError = "";
      addSearchState.collapsed = { live: false, vod: false };

      if (parsed.kind === "vod") {
        addSearchState.mode = "vod-direct";
        renderRoomsTab(container);
        try {
          const single = await fetchVodById(parsed.vodId);
          if (seq !== addSearchSeq) return;
          addSearchState.vodResults = single ? [single] : [];
        } catch (err) {
          if (seq !== addSearchSeq) return;
          addSearchState.vodError = err.message || "获取视频信息失败";
        } finally {
          if (seq === addSearchSeq) {
            addSearchState.searching = false;
            if (state.activeTab === "rooms" && state.roomSubTab === "add") {
              renderRoomsTab(container);
            }
          }
        }
        return;
      }

      // C. 关键词：并行搜索直播间与主站视频
      addSearchState.mode = "keyword";
      renderRoomsTab(container);

      const [liveRes, vodRes] = await Promise.allSettled([
        searchLiveRooms(parsed.keyword),
        searchMainSiteVideos(parsed.keyword),
      ]);
      if (seq !== addSearchSeq) return;

      if (liveRes.status === "fulfilled") {
        addSearchState.liveResults = liveRes.value;
      } else {
        addSearchState.liveError = liveRes.reason?.message || "直播间搜索失败";
      }

      if (vodRes.status === "fulfilled") {
        addSearchState.vodResults = vodRes.value;
      } else {
        addSearchState.vodError = vodRes.reason?.message || "主站视频搜索失败";
      }

      addSearchState.searching = false;
      if (state.activeTab === "rooms" && state.roomSubTab === "add") {
        renderRoomsTab(container);
      }
    };

    btn?.addEventListener("click", doAddOrSearch);
    input?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) doAddOrSearch();
    });

    // 分组折叠 / 展开
    container.querySelectorAll("[data-srch-toggle]").forEach((b) => {
      b.addEventListener("click", () => {
        const key = b.dataset.srchToggle;
        if (!key) return;
        addSearchState.collapsed[key] = !addSearchState.collapsed[key];
        renderRoomsTab(container);
      });
    });

    // 「关注」按钮：仅加入或移出脚本本地收藏列表（notify 默认保持 false）
    container.querySelectorAll("[data-srch-follow-idx]").forEach((b) => {
      b.addEventListener("click", () => {
        const item = addSearchState.liveResults[Number(b.dataset.srchFollowIdx)];
        if (!item) return;
        const rid = Number(item.room_id);
        const idx = state.savedRooms.findIndex(
          (r) => Number(r.room_id ?? r.roomid ?? r.id ?? 0) === rid,
        );
        if (idx >= 0) {
          favorites.removeFavorite(rid);
          const inst = activeInstances.get(rid);
          if (inst?.btnNotify) inst.btnNotify.classList.toggle("active", false);
          showToast(`已从本地收藏移除：${item.uname}`);
        } else {
          favorites.addFavorite(buildSavedRoomPayload(item, false));
          showToast(`已加入本地收藏：${item.uname}`);
        }
        saveState();
        renderRoomsTab(container);
      });
    });

    // 「开播提醒」按钮：未收藏时自动加入脚本本地收藏列表并开启提醒
    container.querySelectorAll("[data-srch-notify-idx]").forEach((b) => {
      b.addEventListener("click", () => {
        const item = addSearchState.liveResults[Number(b.dataset.srchNotifyIdx)];
        if (!item) return;
        const rid = Number(item.room_id);
        let exist = state.savedRooms.find(
          (r) => Number(r.room_id ?? r.roomid ?? r.id ?? 0) === rid,
        );
        if (exist) {
          exist.notify = !exist.notify;
          showToast(
            exist.notify
              ? `已开启 ${exist.uname || item.uname} 开播提醒`
              : `已关闭 ${exist.uname || item.uname} 开播提醒`,
          );
        } else {
          exist = buildSavedRoomPayload(item, true);
          favorites.addFavorite(exist);
          showToast(`已加入本地收藏并开启 ${item.uname} 开播提醒`);
        }
        const inst = activeInstances.get(rid);
        if (inst?.btnNotify) {
          inst.btnNotify.classList.toggle("active", Boolean(exist.notify));
        }
        saveState();
        renderRoomsTab(container);
      });
    });

    // 「观看」按钮：切换是否加入导播画面
    container.querySelectorAll("[data-srch-watch-idx]").forEach((b) => {
      b.addEventListener("click", () => {
        const item = addSearchState.liveResults[Number(b.dataset.srchWatchIdx)];
        if (!item) return;
        const rid = Number(item.room_id);
        if (state.watchingIds.includes(rid)) removeWatchingRoom(rid);
        else addWatchingRoom(rid);
      });
    });

    // 主站视频「同屏观看」
    container.querySelectorAll("[data-srch-vod-idx]").forEach((b) => {
      b.addEventListener("click", () => {
        const item = addSearchState.vodResults[Number(b.dataset.srchVodIdx)];
        if (item) playVodSideBySide(item);
      });
    });
  };
}
