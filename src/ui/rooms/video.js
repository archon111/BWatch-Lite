import { escapeHtml, formatCoverUrl } from "../format.js";
import { getVodCacheKey } from "../../api/video.js";
import { VOD_SLOT_ID } from "../../layout/slots.js";

//! src/ui/rooms/video.js · 主站快捷控、搜索与合集选集。合集加载状态与播放器共享。
export function createVideoPanel({
  state, collection, hasActiveVod, saveState, classic, toggleVodAudioOnly,
  ensureActiveVodCollectionLoaded, renderVodRecentHistory, playVodSideBySide, closeVodSideBySide,
  mainSelected, loadVodHistoryList, vodDetailCache, searchMainSiteVideos,
}) {
  const director = state.director;
  const { getEffectiveMainSlotId, clearMainSlot, setMainSlot } = classic;
  let vodSearchResults = [];
  let vodSearching = false;
  let vodSearchError = "";

  return function renderQuickVideo(container, subTabsHtml, renderRoomsTab, quickMenuHtml) {
    if (hasActiveVod()) ensureActiveVodCollectionLoaded();

    let activeVodCard = "";
    let currentEpisodes = [];

    if (hasActiveVod()) {
      const activeKey = getVodCacheKey(state.activeVod);
      const col = vodDetailCache.get(activeKey);
      const isLoadingCol =
        collection.loadingKey === activeKey &&
        !vodDetailCache.has(activeKey);
      const vodIsMain = mainSelected(VOD_SLOT_ID);
      const vodAo = Boolean(state.vodAudioOnly);

      let collectionHtml = "";
      if (isLoadingCol) {
        collectionHtml = `<div class="bw-vod-col-loading">正在读取合集与选集列表…</div>`;
      } else if (
        col &&
        Array.isArray(col.sections) &&
        col.sections.length > 0
      ) {
        const safeSecIdx = Math.min(
          Math.max(0, collection.section),
          col.sections.length - 1,
        );
        const curSection = col.sections[safeSecIdx];
        currentEpisodes = curSection?.episodes || [];

        const sectionTabsHtml =
          col.sections.length > 1
            ? `<div class="bw-vod-sec-tabs">` +
            col.sections
              .map(
                (sec, idx) => `
              <button type="button" class="bw-mini-btn ${idx === safeSecIdx ? "active" : ""}" data-vod-sec="${idx}">
                ${escapeHtml(sec.title)}
              </button>
            `,
              )
              .join("") +
            `</div>`
            : "";

        const epRowsHtml = currentEpisodes
          .map((ep, idx) => {
            const isPlaying =
              (state.activeVod.bvid &&
                ep.bvid === state.activeVod.bvid &&
                Number(state.activeVod.page || 1) ===
                Number(ep.page || 1)) ||
              (!state.activeVod.bvid &&
                ep.aid &&
                Number(ep.aid) === Number(state.activeVod.aid) &&
                Number(state.activeVod.page || 1) === Number(ep.page || 1));
            return `
            <button type="button" class="bw-vod-ep-row ${isPlaying ? "active" : ""}" data-vod-ep-idx="${idx}">
              <span class="bw-vod-ep-title">${isPlaying ? "▶ " : ""}${escapeHtml(ep.title)}</span>
              <span class="bw-vod-ep-dur">${escapeHtml(ep.duration || "")}</span>
            </button>
          `;
          })
          .join("");

        const displayPos =
          col.kind === "pages"
            ? Number(state.activeVod.page || 1)
            : col.currentPos;

        collectionHtml = `
          <div class="bw-vod-col-box">
            <div class="bw-vod-col-head">
              <span class="bw-vod-col-title">${escapeHtml(col.title)}</span>
              <span class="bw-hint">${displayPos ? `${displayPos}/` : ""}${col.totalCount}集</span>
            </div>
            ${sectionTabsHtml}
            <div class="bw-vod-ep-list">${epRowsHtml}</div>
          </div>
        `;
      }

      activeVodCard = `
        <div class="bw-card bw-vod-active-card">
          <div class="bw-card-title">正在同屏播放主站视频</div>
          <div class="bw-vod-active-title">${escapeHtml(state.activeVod.title)}</div>
          <div class="bw-hint">${escapeHtml(state.activeVod.author || "")} ${state.activeVod.bvid ? `· ${escapeHtml(state.activeVod.bvid)}` : ""}</div>
          <div class="bw-room-ops bw-ops-vod-active">
            <button type="button" class="bw-mini-btn ${vodIsMain ? "active" : ""}" id="bw-vod-main-btn">${vodIsMain ? "★ 主屏" : "主屏"}</button>
            <button type="button" class="bw-mini-btn ${vodAo ? "active" : ""}" id="bw-vod-ao-btn">${vodAo ? "纯音频" : "画面"}</button>
            <button type="button" class="bw-mini-btn danger" id="bw-vod-close-btn" title="关闭视频同屏">✕</button>
          </div>
          ${collectionHtml}
        </div>
      `;
    }

    const hasHistory = loadVodHistoryList().length > 0;
    const resultsHtml = vodSearching
      ? `<div class="bw-pop-loading">正在搜索 B站主站视频…</div>`
      : vodSearchError
        ? `<div class="bw-pop-error">${escapeHtml(vodSearchError)}</div>`
        : vodSearchResults.length === 0
          ? hasHistory
            ? `<div id="bw-vod-recent-mount"></div>`
            : `<div class="bw-pop-loading">输入关键词、BV号或 av号搜索主站视频，点击「同屏」即可边看直播边看视频（支持倍速与CC字幕）</div>`
          : `<div class="bw-vod-list">` +
          vodSearchResults
            .map(
              (v, idx) => `
              <div class="bw-vod-item">
                <div class="bw-vod-head">
                  <img class="bw-vod-thumb" src="${formatCoverUrl(v.pic)}" alt="" loading="lazy" />
                  <div class="bw-room-info">
                    <div class="bw-vod-title" title="${escapeHtml(v.title)}">${escapeHtml(v.title)}</div>
                    <div class="bw-vod-meta">${escapeHtml(v.author)}${v.duration ? ` · ${escapeHtml(v.duration)}` : ""}${v.bvid ? ` · ${escapeHtml(v.bvid)}` : ""}</div>
                  </div>
                </div>
                <div class="bw-vod-ops">
                  <button type="button" class="bw-mini-btn active" data-vod-play-idx="${idx}">同屏</button>
              </div>
                <button type="button" class="bw-mini-btn active" data-vod-play-idx="${idx}">同屏</button>
              </div>
            `,
            )
            .join("") +
          `</div>`;

    container.innerHTML = `
      ${subTabsHtml}
      ${quickMenuHtml}
      <div class="bw-card">
        <div class="bw-row-gap">
          <input type="text" id="bw-vod-search-input" class="bw-input sm" placeholder="搜索主站视频或输入 BV/av 号…" value="${escapeHtml(state.vodKeyword || "")}" />
          <button type="button" id="bw-vod-search-btn" class="bw-primary-btn sm">搜索</button>
        </div>
      </div>
      ${activeVodCard}
      ${resultsHtml}
    `;

    const vodInput = container.querySelector("#bw-vod-search-input");
    const vodBtn = container.querySelector("#bw-vod-search-btn");
    const recentMount = container.querySelector("#bw-vod-recent-mount");
    if (recentMount) {
      renderVodRecentHistory(recentMount, vodInput, vodBtn);
    }
    const doVodSearch = async () => {
      const kw = vodInput.value.trim();
      state.vodKeyword = kw;
      saveState();
      if (!kw) {
        vodSearchResults = [];
        vodSearchError = "";
        renderRoomsTab(container);
        return;
      }
      vodSearching = true;
      vodSearchError = "";
      renderRoomsTab(container);
      try {
        vodSearchResults = await searchMainSiteVideos(kw);
      } catch (err) {
        vodSearchError = err.message || "搜索失败";
        vodSearchResults = [];
      } finally {
        vodSearching = false;
        renderRoomsTab(container);
      }
    };

    vodBtn?.addEventListener("click", doVodSearch);
    vodInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") doVodSearch();
    });

    container
      .querySelector("#bw-vod-main-btn")
      ?.addEventListener("click", () => {
        if (!director.mode && getEffectiveMainSlotId() === VOD_SLOT_ID) clearMainSlot(true);
        else setMainSlot(VOD_SLOT_ID, true);
      });

    container
      .querySelector("#bw-vod-ao-btn")
      ?.addEventListener("click", () => {
        toggleVodAudioOnly();
      });

    container
      .querySelector("#bw-vod-close-btn")
      ?.addEventListener("click", () => {
        closeVodSideBySide();
      });

    container.querySelectorAll("[data-vod-sec]").forEach((b) => {
      b.addEventListener("click", () => {
        collection.section = Number(b.dataset.vodSec);
        renderRoomsTab(container);
      });
    });

    container.querySelectorAll("[data-vod-ep-idx]").forEach((b) => {
      b.addEventListener("click", () => {
        const ep = currentEpisodes[Number(b.dataset.vodEpIdx)];
        if (ep) {
          const col = vodDetailCache.get(getVodCacheKey(state.activeVod));
          const payload =
            col && col.kind === "pages"
              ? Object.assign({}, ep, {
                title: col.title || state.activeVod.title,
                partTitle: ep.title,
                totalPages: col.totalCount,
              })
              : ep;
          playVodSideBySide(payload, { keepSectionIdx: true });
        }
      });
    });

    container.querySelectorAll("[data-vod-play-idx]").forEach((b) => {
      b.addEventListener("click", () => {
        const item = vodSearchResults[Number(b.dataset.vodPlayIdx)];
        if (item) playVodSideBySide(item);
      });
    });
  };
}
