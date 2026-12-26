import { escapeHtml } from "../format.js";
import { formatDurationSec } from "../../api/video.js";

//! src/ui/rooms/history.js · 最近观看、续播与历史记录操作。
export function createHistoryPanel({
  state, saveState, ensureActiveVodCollectionLoaded, startVodDashPlayback,
  playVodSideBySide, syncGridSlots, renderSidebarContent, loadVodHistoryList,
  saveVodHistoryList, removeVodHistoryItem,
}) {
  return function renderVodRecentHistory(containerEl, searchInputEl, searchBtnEl) {
    if (!containerEl) return;
    const list = loadVodHistoryList();

    if (list.length === 0) {
      containerEl.innerHTML = `
        <div style="text-align:center;color:#8b95a5;font-size:12px;line-height:1.7;padding:28px 14px;">
          输入关键词、BV号或 av号搜索主站视频，点击「同屏」即可边看直播边看视频（支持倍速与CC字幕）
        </div>
      `;
      return;
    }

    const rowsHtml = list
      .map((item) => {
        const isMultiPart =
          item.totalPages > 1 || item.page > 1 || Boolean(item.partTitle);
        const epTag = isMultiPart
          ? `P${item.page}${item.partTitle ? ` · ${escapeHtml(item.partTitle)}` : ""}`
          : "";
        const timeTag =
          item.lastSec > 3
            ? `${formatDurationSec(item.lastSec)}${item.durSec > 0 ? ` / ${formatDurationSec(item.durSec)}` : ""}`
            : "刚刚开始";

        return `
          <div class="bw-vod-hist-item" data-series="${escapeHtml(item.seriesKey)}">
            <div class="bw-vod-hist-info">
              <div class="bw-vod-hist-title" title="${escapeHtml(item.title)}">
                ${escapeHtml(item.title)}
              </div>
              ${epTag
            ? `<div class="bw-vod-hist-ep" title="${epTag}">${epTag}</div>`
            : ""
          }
              <div class="bw-vod-hist-meta">
                <span class="bw-vod-hist-time">⏱ ${timeTag}</span>
                ${item.author
            ? `<span class="bw-vod-hist-author" title="${escapeHtml(item.author)}">${escapeHtml(item.author)}</span>`
            : ""
          }
              </div>
            </div>
            <div class="bw-vod-hist-ops">
              <button type="button" class="bw-mini-btn active bw-vod-hist-play" data-series="${escapeHtml(item.seriesKey)}">继续播放</button>
              ${item.bvid || item.aid
            ? `<button type="button" class="bw-mini-btn bw-vod-hist-parts" data-series="${escapeHtml(item.seriesKey)}" title="展开视频/合集分P列表">选集</button>`
            : ""
          }
              <button type="button" class="bw-mini-btn danger bw-vod-hist-del" data-series="${escapeHtml(item.seriesKey)}" title="移除记录">✕</button>
            </div>
          </div>
        `;
      })
      .join("");

    containerEl.innerHTML = `
      <div class="bw-vod-hist-box">
        <div class="bw-vod-hist-headbar">
          <span class="bw-vod-hist-headbar-title">最近播放 (${list.length})</span>
          <button type="button" class="bw-vod-hist-clear">清空</button>
        </div>
        ${rowsHtml}
      </div>
    `;

    containerEl.querySelectorAll(".bw-vod-hist-play").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const key = btn.dataset.series;
        const target = loadVodHistoryList().find((it) => it.seriesKey === key);
        if (!target) return;

        const nextVod = {
          ...(target.vodSnapshot || {}),
          bvid: target.bvid,
          aid: target.aid,
          cid: target.cid,
          page: target.page,
          partTitle: target.partTitle,
          totalPages: target.totalPages,
          title: target.title,
          author: target.author,
          cover: target.cover,
        };
        const prevVodKey =
          document.querySelector("[data-vod-tile]")?.dataset.vodKey || "";
        state.activeVod = nextVod;
        saveState();
        syncGridSlots();
        if (typeof ensureActiveVodCollectionLoaded === "function") {
          ensureActiveVodCollectionLoaded();
        }
        if (typeof renderSidebarContent === "function") {
          renderSidebarContent();
        }

        const existingTile = document.querySelector("[data-vod-tile]");
        if (
          existingTile &&
          prevVodKey &&
          existingTile.dataset.vodKey === prevVodKey &&
          typeof startVodDashPlayback === "function"
        ) {
          startVodDashPlayback(existingTile, nextVod, target.lastSec || 0);
        }
      });
    });

    containerEl.querySelectorAll(".bw-vod-hist-parts").forEach((btn) => {
      btn.addEventListener("click", () => {
        const seriesKey = btn.dataset.series || "";
        const target = list.find((it) => it.seriesKey === seriesKey);
        if (!target) return;
        const nextVod = {
          bvid: target.bvid || "",
          aid: target.aid || 0,
          cid: target.cid || 0,
          page: target.page || 1,
          partTitle: target.partTitle || "",
          title: target.title || "",
          author: target.author || "",
          pic: target.cover || target.vodSnapshot?.pic || "",
          duration: target.durSec || target.vodSnapshot?.duration || 0,
          totalPages: target.totalPages || 1,
        };
        if (typeof playVodSideBySide === "function") {
          playVodSideBySide(nextVod);
        }
      });
    });

    containerEl.querySelectorAll(".bw-vod-hist-del").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        removeVodHistoryItem(btn.dataset.series);
        renderVodRecentHistory(containerEl, searchInputEl, searchBtnEl);
      });
    });

    containerEl
      .querySelector(".bw-vod-hist-clear")
      ?.addEventListener("click", (e) => {
        e.stopPropagation();
        saveVodHistoryList([]);
        renderVodRecentHistory(containerEl, searchInputEl, searchBtnEl);
      });
  };
}
