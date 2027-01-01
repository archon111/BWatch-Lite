import { createSettingsStore } from "./storage.js";
import { createTimers, restartMonitor } from "./timers.js";
import { createState } from "./config.js";
import { createVodStorage } from "./vod-storage.js";
import { getCookie, safeFetchJson } from "./api/http.js";
import { createNavigation } from "./api/navigation.js";
import { createRoomApi } from "./api/rooms.js";
import { createLiveSearch } from "./api/search.js";
import { createVideoApi } from "./api/video.js";
import { createStreamApi } from "./api/stream.js";
import { createChatApi } from "./api/chat.js";
import { createFavorites } from "./rooms/favorites.js";
import { createWatching } from "./rooms/watching.js";
import { createInterruptions } from "./rooms/interruptions.js";
import { createLiveMonitor } from "./rooms/monitor.js";
import { createRoomSockets } from "./danmaku/socket.js";
import { createMessages } from "./danmaku/messages.js";
import { createDanmakuFilter } from "./danmaku/filter.js";
import { createSelfTracker } from "./danmaku/self.js";
import { createComposer } from "./danmaku/composer.js";
import { ALL_PRESETS } from "./layout/presets.js";
import { VOD_SLOT_ID } from "./layout/slots.js";
import { createClassicLayout } from "./layout/classic.js";
import { createDirector } from "./layout/director.js";
import { directorBoxes } from "./layout/geometry.js";
import { createStage, stageSize } from "./layout/stage.js";
import { createGrid } from "./layout/grid.js";
import { createSceneModel } from "./scenes/model.js";
import { createSources } from "./player/sources.js";
import { createLivePlayer } from "./player/live/index.js";
import { createVodPlayer } from "./player/vod/index.js";
import { createAudio } from "./audio/index.js";
import { resetLevel, createLevelTap } from "./audio/levels.js";
import { createNotifications } from "./ui/notifications.js";
import { createDirectorPanel } from "./ui/director.js";
import { createScenePanel } from "./ui/scenes.js";
import { createLayoutPanel } from "./ui/layout.js";
import { createPopups } from "./ui/popups.js";
import { createDanmakuPanel } from "./ui/danmaku.js";
import { createAddPanel } from "./ui/rooms/add.js";
import { createSavedPanel } from "./ui/rooms/saved.js";
import { createFollowingPanel } from "./ui/rooms/following.js";
import { createAlertsPanel } from "./ui/rooms/alerts.js";
import { createHistoryPanel } from "./ui/rooms/history.js";
import { createVideoPanel } from "./ui/rooms/video.js";
import { createQuickPanel } from "./ui/rooms/quick.js";
import { createRoomTabs } from "./ui/rooms/tabs.js";
import { createMeters } from "./ui/meters.js";
import { createMixerPanel } from "./ui/mixer.js";
import { createSettingsPanel } from "./ui/settings.js";
import { createSidebar } from "./ui/sidebar.js";
import { createShell } from "./ui/shell.js";
import { styles } from "./styles/index.js";

(function () {
  "use strict";

  //! BWatch.js 由 GitHub Actions 从源码构建。油猴里的临时修复请按模块路径移回 src/，避免更新时被覆盖。
  const isStandalonePage = /^\/bwatch\/?$/.test(location.pathname);

  if (!isStandalonePage) {
    const mountLauncher = () => {
      if (document.getElementById("bwatch-launcher")) return;
      const link = document.createElement("a");
      link.id = "bwatch-launcher";
      link.href = "https://live.bilibili.com/bwatch";
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "Monitor 导播台 ↗";
      Object.assign(link.style, {
        position: "fixed",
        right: "20px",
        bottom: "80px",
        zIndex: "99998",
        background: "#1d4ed8",
        color: "#fff",
        textDecoration: "none",
        borderRadius: "20px",
        padding: "8px 16px",
        fontSize: "13px",
        fontWeight: "600",
        border: "1px solid #3b82f6",
        boxShadow: "0 4px 14px rgba(0, 0, 0, 0.35)",
      });
      document.body.appendChild(link);
    };

    if (document.body) mountLauncher();
    else
      window.addEventListener("DOMContentLoaded", mountLauncher, {
        once: true,
      });
    return;
  }

  //! 以下仅在 https://live.bilibili.com/bwatch 执行

  window.stop();
  document.documentElement.innerHTML = `
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <link rel="preconnect" href="https://api.live.bilibili.com" crossorigin />
      <link rel="preconnect" href="https://api.bilibili.com" crossorigin />
      <link rel="preconnect" href="https://player.bilibili.com" crossorigin />
      <link rel="preconnect" href="https://broadcastlv.chat.bilibili.com" />
      <title>BWatch Monitor</title>
    </head>
    <body></body>
  `;

  const QN_LABELS = {
    30000: "杜比",
    20000: "4K",
    10000: "原画",
    400: "蓝光",
    250: "超清",
    150: "高清",
    80: "流畅",
  };

  const pageTimers = createTimers();
  const settings = createSettingsStore({
    getValue: GM_getValue,
    setValue: GM_setValue,
    onSaved() {
      if (state.sceneSession && state.activeTab === "layout") updateSceneIndicator();
    },
  });
  const state = createState(settings.load(), ALL_PRESETS);
  window.addEventListener("pagehide", settings.flush);
  const director = state.director;
  const storage = createVodStorage();
  const { loadVodHistoryList, saveVodHistoryList, removeVodHistoryItem } = storage;
  // 临时交互状态不进入存储或场景快照。
  const focus = { zoomSlot: null, canvasFront: null, audioFocus: null };
  const collection = { loadingKey: "", section: 0 };
  const sources = createSources(state);
  const {
    activeInstances, getAudioPref, getStreamPref, isRoomAudioOnly, hasActiveVod, mixSource, mixSources,
  } = sources;
  const audio = createAudio({ state, sources, focus, pageTimers });
  const {
    priorityIds, isDuckExempt, updateMixer, syncMixTimer, routeMixBus, applyRoomAudioState,
    unlockAllMedia, ensureAudioContext, currentBus, currentTime,
  } = audio;

  // 先传递回调，等舞台和侧栏都组装完毕后再调用。
  const syncGridSlots = () => updateGrid();
  const renderSidebarContent = () => renderPanel();
  const lastLiveStatusMap = new Map();
  const liveAlertLogs = [];
  const {
    playLiveAlertChime, requestDesktopNotifyPermission, triggerLiveStartAlert,
    updateUnreadAlertBadge, notifyOffline, showInAppLiveBanner,
  } = createNotifications({
    state, pageTimers, liveAlertLogs, ensureAudioContext, showToast, renderSidebarContent,
    setMainRoom: (...args) => setMainRoom(...args), addWatchingRoom: id => addWatchingRoom(id),
  });

  //! 接口只在导播页组装。播放器和界面共用导航缓存及真实房间号映射。
  const { getNavAndWbi, encWbi } = createNavigation(safeFetchJson);
  const { resolveRealRoomId, fetchRoomInfo, fetchFollowingPage, fetchBatchRoomsStatus } =
    createRoomApi(safeFetchJson);
  const searchLiveRooms = createLiveSearch({ safeFetchJson, encWbi, fetchBatchRoomsStatus });
  const fetchPlayStream = createStreamApi({ safeFetchJson, encWbi, resolveRealRoomId });
  const videoApi = createVideoApi({ safeFetchJson, encWbi });
  const { vodDetailCache, fetchVodById, searchMainSiteVideos } = videoApi;
  const chatApi = createChatApi({ safeFetchJson, resolveRealRoomId, getCookie });

  //! 直播间只通过下面的回调刷新界面、调整播放和保存设置。
  const favorites = createFavorites({
    state, lastLiveStatusMap, fetchRoomInfo,
    onDetails() {
      saveState();
      renderDanmakuHeaderOnly();
      if (state.activeTab === "mixer" || (state.activeTab === "rooms" && state.roomSubTab === "quick")) {
        renderSidebarContent();
      }
    },
  });
  const { getRoomDisplayName } = favorites;
  const { addWatchingRoom, removeWatchingRoom } = createWatching({
    state, getRoomDisplayName, showToast,
    onChange(removed) {
      if (removed != null && focus.audioFocus === removed) focus.audioFocus = null;
      saveState();
      syncGridSlots();
      renderSidebarContent();
    },
  });
  const {
    interruptions, markInterrupted, clearInterruption, scheduleReplacement, handleWatchedRoomOffline,
  } = createInterruptions({
    state, lastLiveStatusMap,
    mainSelected: id => controls.mainSelected(id),
    swapSlots: (a, b) => controls.swapSlots(a, b),
    syncComposer: () => syncComposer(),
    fetchRoomInfo, getRoomDisplayName, removeWatchingRoom, notifyOffline,
    reload: id => loadStreamIntoInstance(id, true, 0),
    onHold: id => live.showOfflineTile(id),
    isPlayable: sources.isPlayable,
  });
  const { checkLiveStatusChanges, baselineReady } = createLiveMonitor({
    state, activeInstances, lastLiveStatusMap, fetchBatchRoomsStatus, fetchFollowingPage,
    triggerLiveStartAlert, addWatchingRoom, handleWatchedRoomOffline, showToast,
    isHidden: () => document.hidden,
    onChange() {
      saveState();
      if (state.activeTab === "rooms" && state.roomSubTab === "saved") renderSidebarContent();
    },
  });

  //! 弹幕接收和发送各自选择房间，聚合显示不会改变草稿目标。
  const filter = createDanmakuFilter(state);
  const tracker = createSelfTracker(getCurrentUserUid);
  const composer = createComposer({
    state, interruptions, resolveRealRoomId, postDanmaku: chatApi.postDanmaku,
  });
  const { danmakuHistory, handleDanmuCmd } = createMessages(
    getRoomDisplayName, item => danmaku.enqueueDanmuRender(item),
  );
  const { connectRoomDanmakuWs, disconnectRoomDanmaku } = createRoomSockets({
    state, activeInstances, resolveRealRoomId, getNavAndWbi, encWbi,
    fetchDanmuInfo: chatApi.fetchDanmuInfo, getCurrentUserUid, handleDanmuCmd,
  });
  const popups = createPopups({
    state, showToast, getRoomDisplayName, recordSelfDanmaku: tracker.recordSelfDanmaku, composer, chatApi,
  });
  const danmaku = createDanmakuPanel({
    state, focus, saveState, showToast, getRoomDisplayName, danmakuHistory,
    filter, tracker, composer, popups,
  });
  const { renderDanmakuHeaderOnly, syncComposer } = danmaku;

  //! 导播与场景。播放实例由 syncRoomPlayers 管理，拖动画面只更新坐标。
  const classic = createClassicLayout({
    state, focus, hasActiveVod, isRoomAudioOnly, getStreamPref, addWatchingRoom,
    toggleMain: id => controls.toggleMain(id), saveState, syncGridSlots, renderSidebarContent,
    renderDanmakuHeaderOnly,
  });
  const { getEffectiveMainSlotId, getVisibleStageItems, setMainSlot, setMainRoom } = classic;
  const controls = createDirector({
    state, focus, hasActiveVod, getEffectiveMainSlotId, saveState, syncGridSlots,
    renderSidebarContent, showToast, interruptions, scheduleReplacement,
  });
  const { mainSelected } = controls;
  const getStageBoxes = () => directorBoxes(director, stageSize());
  const stage = createStage({
    director, focus, controls, directorBoxes: getStageBoxes,
    updateLayoutPicker: layout => directorPanel.updateLayoutPicker(layout),
  });
  const directorPanel = createDirectorPanel({
    state, focus, controls, directorBoxes: getStageBoxes, paintDirector: stage.paintDirector,
    saveState, showToast, getVisibleStageItems, getRoomDisplayName, interruptions, scheduleReplacement,
  });

  //! 媒体实例归播放器管理，同步舞台和切换场景时沿用同一组入口。
  const live = createLivePlayer({
    state, sources, audio, focus, QN_LABELS, saveState, showToast, fetchRoomInfo, fetchPlayStream,
    interruptions, clearInterruption, markInterrupted, scheduleReplacement, handleWatchedRoomOffline,
    connectRoomDanmakuWs, disconnectRoomDanmaku, renderSidebarContent, renderDanmakuHeaderOnly,
    setMainRoom, syncGridSlots, removeWatchingRoom,
  });
  const { syncRoomPlayers } = live;
  const loadStreamIntoInstance = (...args) => live.loadStreamIntoInstance(...args);
  const {
    ensureActiveVodCollectionLoaded, playVodSideBySide, closeVodSideBySide, toggleVodAudioOnly,
    destroyVodPlayerRuntime, createVodTileWrapper, updateVodTileVisual, startVodDashPlayback,
  } = createVodPlayer({
    state, sources, audio, focus, storage, videoApi, collection, pageTimers, saveState,
    showToast, renderSidebarContent, syncGridSlots, setMainSlot,
  });

  const updateGrid = createGrid({
    state, classic, controls, stage, activeInstances, syncRoomPlayers, hasActiveVod,
    destroyVodPlayerRuntime, createVodTileWrapper, updateVodTileVisual,
    isRoomAudioOnly, loadStreamIntoInstance,
    syncMixTimer, saveState, renderSidebarContent,
  });
  const model = createSceneModel({
    state, hasActiveVod, isRoomAudioOnly, getAudioPref, getStreamPref,
    getVisibleStageItems, onApplied: syncScenePlayback,
  });
  const { renderScenes, updateSceneIndicator } = createScenePanel({
    state, model, saveState, showToast, getRoomDisplayName, renderSidebarContent,
    onExit() {
      focus.zoomSlot = focus.canvasFront = null;
      syncGridSlots();
    },
  });
  const renderLayoutTab = createLayoutPanel({
    state, classic, saveState, syncGridSlots, renderDirector: directorPanel.renderDirector, renderScenes,
  });

  //! 直播间各子页各自保留筛选与查询状态，复用同一套观看入口。
  const following = createFollowingPanel({
    state, favorites, saveState, showToast, renderSidebarContent, fetchFollowingPage,
    addWatchingRoom, removeWatchingRoom,
  });
  const renderVodRecentHistory = createHistoryPanel({
    state, saveState, ensureActiveVodCollectionLoaded, startVodDashPlayback,
    playVodSideBySide, syncGridSlots, renderSidebarContent, loadVodHistoryList,
    saveVodHistoryList, removeVodHistoryItem,
  });
  const renderRoomsTab = createRoomTabs({
    state, liveAlertLogs, saveState, renderSidebarContent, hasActiveVod, following,
    renderAdd: createAddPanel({
      state, activeInstances, favorites, saveState, showToast, renderSidebarContent,
      fetchRoomInfo, searchLiveRooms, fetchVodById, searchMainSiteVideos,
      playVodSideBySide, addWatchingRoom, removeWatchingRoom,
    }),
    renderSaved: createSavedPanel({
      state, activeInstances, favorites, saveState, showToast, mainSelected,
      addWatchingRoom, removeWatchingRoom,
    }),
    renderAlerts: createAlertsPanel({
      state, liveAlertLogs, setMainRoom, showToast, updateUnreadAlertBadge,
      renderSidebarContent, addWatchingRoom, checkLiveStatusChanges,
    }),
    renderQuick: createQuickPanel({
      state, QN_LABELS, activeInstances, hasActiveVod, saveState, getAudioPref, getStreamPref,
      isRoomAudioOnly, classic, toggleVodAudioOnly, applyRoomAudioState, showToast,
      startVodDashPlayback, closeVodSideBySide, loadStreamIntoInstance, mainSelected,
      syncGridSlots, getRoomDisplayName, removeWatchingRoom,
    }),
    renderQuickVideo: createVideoPanel({
      state, collection, hasActiveVod, saveState, classic, toggleVodAudioOnly,
      ensureActiveVodCollectionLoaded, renderVodRecentHistory, playVodSideBySide, closeVodSideBySide,
      mainSelected, loadVodHistoryList, vodDetailCache, searchMainSiteVideos,
    }),
  });

  //! 侧栏只在挂载后开始渲染。读电平时取最新的音频上下文和总线。
  const meters = createMeters({
    state, pageTimers, getAudioPref, mixSource, priorityIds, isDuckExempt,
    applyRoomAudioState, createLevelTap, currentBus, currentTime,
  });
  const renderMixerTab = createMixerPanel({
    state, sources, saveState, toggleVodAudioOnly, routeMixBus, resetLevel, updateMixer, syncMixTimer,
    applyRoomAudioState, syncGridSlots, getRoomDisplayName, meters,
  });
  const { injectStylesAndMountShell, setSidebarDock } = createShell({
    state, saveState, renderSidebarContent, syncGridSlots, paintDirector: stage.paintDirector,
    startMixerMeters: meters.startMixerMeters, popups, unlockAllMedia,
  });
  const renderSettingsTab = createSettingsPanel({
    state, QN_LABELS, saveState, playLiveAlertChime, requestDesktopNotifyPermission,
    triggerLiveStartAlert, startLiveMonitorLoop, syncGridSlots, setSidebarDock, checkLiveStatusChanges,
  });
  const renderPanel = createSidebar({
    state, stopMeters: meters.stopMeters, closeComposerPopup: popups.closeComposerPopup,
    disposeFollowing: following.disposeFollowing,
    panels: {
      rooms: renderRoomsTab, danmaku: danmaku.renderDanmakuTab, layout: renderLayoutTab,
      mixer: renderMixerTab, settings: renderSettingsTab,
    },
  });

  function saveState() {
    settings.schedule(state);
  }

  function showToast(text, isError = false) {
    let el = document.getElementById("bw-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "bw-toast";
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.className = isError ? "bw-toast error show" : "bw-toast show";
    pageTimers.after("toast", 2500, () => el.classList.remove("show"));
  }

  function startLiveMonitorLoop() {
    restartMonitor(pageTimers, state.notifyIntervalSec,
      () => checkLiveStatusChanges(!baselineReady()),
      () => checkLiveStatusChanges(false));
  }

  function syncScenePlayback({ ids, changedVideo, resetMix }) {
    if (changedVideo) {
      collection.section = 0;
      document.getElementById("bw-vod-seek-preview-box")?.remove();
    }
    if (!ids.includes(focus.audioFocus)) focus.audioFocus = null;
    focus.zoomSlot = focus.canvasFront = null;
    syncGridSlots();
    if (changedVideo && state.activeVod) ensureActiveVodCollectionLoaded();
    routeMixBus();
    for (const [id, inst] of mixSources()) {
      if (resetMix) resetLevel(inst);
      applyRoomAudioState(id);
      const mute = id === VOD_SLOT_ID ? document.querySelector(".bw-vod-mutebtn") : inst.btnMute;
      if (mute) mute.textContent = getAudioPref(id).muted ? "🔇" : "🔊";
    }
    syncMixTimer();
    updateMixer();
    syncComposer();
  }

  function getCurrentUserUid() {
    const m = document.cookie.match(/(?:^|;\s*)DedeUserID=(\d+)/);
    return m ? Number(m[1]) : 0;
  }

  //! src/main.js | mount BWatch
  injectStylesAndMountShell(styles);
  if (hasActiveVod()) ensureActiveVodCollectionLoaded();
  startLiveMonitorLoop();
})();
