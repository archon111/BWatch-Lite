import { getVodCacheKey, parseCollectionFromViewData } from "../../api/video.js";
import { VOD_SLOT_ID } from "../../layout/slots.js";
import { createVodPlayback } from "./playback.js";
import { createVodCleanup } from "./runtime.js";
import { createVodTile } from "./tile.js";

//! src/player/vod/index.js · 打开、切集、切换纯音频与关闭。合集缓存与快捷控共用。
export function createVodPlayer({
  state, sources, audio, focus, storage, videoApi, collection, pageTimers, saveState,
  showToast, renderSidebarContent, syncGridSlots, setMainSlot,
}) {
  const { vodSlot, hasActiveVod } = sources;
  const { syncMixTimer, applyRoomAudioState } = audio;
  const { vodDetailCache, fetchVodViewRaw, fetchVodDashAndSubtitles, fetchVodMp4FallbackUrls } = videoApi;
  const destroyVodPlayerRuntime = createVodCleanup({ vodSlot, pageTimers, audio });
  const { createVodTileWrapper, updateVodTileVisual } = createVodTile({
    state, sources, audio, pageTimers, saveState, renderSidebarContent, syncGridSlots, setMainSlot,
    toggleVodAudioOnly, startVodDashPlayback: (...args) => startVodDashPlayback(...args),
    destroyVodPlayerRuntime, closeVodSideBySide,
  });
  const startVodDashPlayback = createVodPlayback({
    state, vodSlot, storage, pageTimers, saveState, showToast, syncGridSlots, applyRoomAudioState,
    fetchVodDashAndSubtitles, fetchVodMp4FallbackUrls, destroyVodPlayerRuntime, updateVodTileVisual,
  });

  function toggleVodAudioOnly() {
    state.vodAudioOnly = !state.vodAudioOnly;
    saveState();
    syncGridSlots();
    if (
      state.activeTab === "layout" ||
      state.activeTab === "mixer" ||
      (state.activeTab === "rooms" && state.roomSubTab === "quick")
    ) {
      renderSidebarContent();
    }
  }

  async function ensureActiveVodCollectionLoaded() {
    if (!hasActiveVod()) return;
    const key = getVodCacheKey(state.activeVod);
    if (!key || vodDetailCache.has(key) || collection.loadingKey === key)
      return;

    collection.loadingKey = key;
    try {
      const d = await fetchVodViewRaw(state.activeVod);
      const parsed = parseCollectionFromViewData(d);
      vodDetailCache.set(key, parsed);
      if (parsed) {
        collection.section = parsed.defaultSectionIdx || 0;
      }
    } catch (_) {
      vodDetailCache.set(key, null);
    } finally {
      if (collection.loadingKey === key) {
        collection.loadingKey = "";
      }
      if (
        state.activeTab === "rooms" &&
        state.roomSubTab === "quick" &&
        state.quickSubTab === "vod"
      ) {
        renderSidebarContent();
      }
    }
  }

  function playVodSideBySide(vod, options = {}) {
    if (!vod || (!vod.bvid && !vod.aid)) return;
    const prevKey = getVodCacheKey(state.activeVod);
    const nextVod = {
      bvid: vod.bvid || "",
      aid: Number(vod.aid || 0),
      cid: Number(vod.cid || 0),
      title: vod.title || vod.bvid || `av${vod.aid}`,
      partTitle: vod.partTitle || "",
      totalPages: Number(vod.totalPages || 1),
      author: vod.author || state.activeVod?.author || "",
      pic: vod.pic || vod.cover || state.activeVod?.pic || "",
      page: Number(vod.page || 1),
    };
    const nextKey = getVodCacheKey(nextVod);

    state.activeVod = nextVod;
    if (prevKey !== nextKey && !options.keepSectionIdx) {
      const cached = vodDetailCache.get(nextKey);
      collection.section = cached ? cached.defaultSectionIdx || 0 : 0;
    }

    saveState();
    syncGridSlots();
    if (state.activeTab === "layout" || (state.activeTab === "rooms" && state.roomSubTab === "quick")) {
      renderSidebarContent();
    }
    ensureActiveVodCollectionLoaded();
    if (!options.silentToast) {
      showToast(`已同屏打开主站视频：${state.activeVod.title}`);
    }
  }

  function closeVodSideBySide() {
    if (focus.audioFocus === VOD_SLOT_ID) focus.audioFocus = null;
    destroyVodPlayerRuntime();
    document.getElementById("bw-vod-seek-preview-box")?.remove();
    state.activeVod = null;
    if (state.priorityRoom === VOD_SLOT_ID) {
      state.priorityRoom = "";
      syncMixTimer();
    }
    state.vodAudioOnly = false;
    collection.section = 0;
    if (state.mainRoomId === VOD_SLOT_ID) {
      state.mainRoomId = null;
      state.layoutPreset = "auto";
      state.layoutSubTab = "equal";
    }
    saveState();
    syncGridSlots();
    if (state.activeTab === "layout" || (state.activeTab === "rooms" && state.roomSubTab === "quick")) {
      renderSidebarContent();
    }
  }

  return {
    ensureActiveVodCollectionLoaded, playVodSideBySide, closeVodSideBySide, toggleVodAudioOnly,
    destroyVodPlayerRuntime, createVodTileWrapper, updateVodTileVisual, startVodDashPlayback,
  };
}
