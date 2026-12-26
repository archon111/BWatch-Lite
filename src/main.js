import { createSettingsStore } from "./storage.js";
import { createTimers, restartMonitor } from "./timers.js";
import { createState, normalizeSavedRooms } from "./config.js";
import { createVodStorage } from "./vod-storage.js";
import { getCookie, gmFetchBuffer, safeFetchJson } from "./api/http.js";
import { createNavigation } from "./api/navigation.js";
import { createRoomApi, isOffline } from "./api/rooms.js";
import { createLiveSearch } from "./api/search.js";
import { createVideoApi, fetchSubtitleCueBody, formatDurationSec, getVodCacheKey, parseCollectionFromViewData } from "./api/video.js";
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
import { VOD_SLOT_ID, mixKey } from "./layout/slots.js";
import { createClassicLayout } from "./layout/classic.js";
import { createDirector } from "./layout/director.js";
import { directorBoxes } from "./layout/geometry.js";
import { createStage, stageSize } from "./layout/stage.js";
import { createGrid } from "./layout/grid.js";
import { createSceneModel } from "./scenes/model.js";
import { escapeHtml, formatAvatarUrl, formatTimeShort } from "./ui/format.js";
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

  const VOD_QN_LABELS = {
    120: "4K",
    116: "1080P60",
    112: "1080P高码",
    80: "1080P",
    74: "720P60",
    64: "720P",
    32: "480P",
    16: "360P",
  };

  const VOD_SPEED_OPTIONS = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0];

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
  const {
    loadVodProgressSec, saveVodProgressSec, loadVodHistoryList,
    saveVodHistoryList, upsertVodHistory, removeVodHistoryItem,
  } = createVodStorage();
  // 临时交互状态不进入存储或场景快照。
  const focus = { zoomSlot: null, canvasFront: null, audioFocus: null };
  const collection = { loadingKey: "", section: 0 };
  const activeInstances = new Map();
  let vodPlayerRuntime = null;
  let cancelSeekDrag = null;
  let audioCtx = null;
  let mixBus = null;

  const lastLiveStatusMap = new Map();
  const liveAlertLogs = [];

  const sharedTextDecoder = new TextDecoder("utf-8");
  const libLoadPromises = new Map();

  //! 接口只在导播页组装。播放器和界面共用导航缓存及真实房间号映射。
  const { getNavAndWbi, encWbi } = createNavigation(safeFetchJson);
  const { resolveRealRoomId, fetchRoomInfo, fetchFollowingPage, fetchBatchRoomsStatus } =
    createRoomApi(safeFetchJson);
  const searchLiveRooms = createLiveSearch({ safeFetchJson, encWbi, fetchBatchRoomsStatus });
  const fetchPlayStream = createStreamApi({ safeFetchJson, encWbi, resolveRealRoomId });
  const {
    vodDetailCache, fetchVodViewRaw, fetchVodById, searchMainSiteVideos,
    fetchVodDashAndSubtitles, fetchVodMp4FallbackUrls,
  } = createVideoApi({ safeFetchJson, encWbi });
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
    onHold: showOfflineTile,
    isPlayable: id => !isRoomAudioOnly(id) && (id === VOD_SLOT_ID
      ? hasActiveVod() && (state.vodUseEmbed || vodPlayerRuntime?.video?.readyState >= 2)
      : activeInstances.get(id)?.video.readyState >= 2),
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
    updateLayoutPicker: () => directorPanel.updateLayoutPicker(),
  });
  const directorPanel = createDirectorPanel({
    state, focus, controls, directorBoxes: getStageBoxes, paintDirector: stage.paintDirector,
    saveState, showToast, getVisibleStageItems, getRoomDisplayName, interruptions, scheduleReplacement,
  });
  const updateGrid = createGrid({
    state, classic, controls, stage, activeInstances, syncRoomPlayers, hasActiveVod,
    destroyVodPlayerRuntime, createVodTileWrapper, updateVodTileVisual,
    isRoomAudioOnly, loadStreamIntoInstance: (...args) => loadStreamIntoInstance(...args),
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
    applyRoomAudioState, createLevelTap, currentBus: () => mixBus, currentTime: () => audioCtx.currentTime,
  });
  const renderMixerTab = createMixerPanel({
    state, activeInstances, hasActiveVod, saveState, getAudioPref, getStreamPref, isRoomAudioOnly,
    toggleVodAudioOnly, mixSource, mixSources, routeMixBus, resetLevel, updateMixer, syncMixTimer,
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

  function renderSidebarContent() {
    renderPanel();
  }

  function syncGridSlots() {
    updateGrid();
  }

  function hasActiveVod() {
    return Boolean(
      state.activeVod && (state.activeVod.bvid || state.activeVod.aid),
    );
  }

  function saveState() {
    settings.schedule(state);
  }

  function getPageGlobal(name) {
    if (window[name]) return window[name];
    if (typeof unsafeWindow !== "undefined" && unsafeWindow[name])
      return unsafeWindow[name];
    return null;
  }

  function loadExternalLib(globalName, url) {
    const existing = getPageGlobal(globalName);
    if (existing) return Promise.resolve(existing);
    if (libLoadPromises.has(globalName)) return libLoadPromises.get(globalName);

    const promise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      script.async = true;
      script.onload = () => {
        const lib = getPageGlobal(globalName);
        if (lib) resolve(lib);
        else {
          libLoadPromises.delete(globalName);
          reject(new Error(`${globalName} 加载异常`));
        }
      };
      script.onerror = () => {
        libLoadPromises.delete(globalName);
        reject(new Error(`网络异常，无法加载 ${globalName}`));
      };
      document.head.appendChild(script);
    });

    libLoadPromises.set(globalName, promise);
    return promise;
  }

  function getAudioPref(roomId) {
    if (!state.audioPrefs[roomId]) {
      state.audioPrefs[roomId] = { volume: 1.0, pan: 0, muted: false };
    }
    const pref = state.audioPrefs[roomId];
    if (roomId === VOD_SLOT_ID && pref.skipLevel == null) pref.skipLevel = true;
    pref.voiceDb = Math.max(0, Math.min(12, Number(pref.voiceDb) || 0));
    return pref;
  }

  function getStreamPref(roomId) {
    if (!state.streamPrefs[roomId]) {
      state.streamPrefs[roomId] = { qn: null, lineIdx: -1, audioOnly: null };
    }
    return state.streamPrefs[roomId];
  }

  function isRoomAudioOnly(roomId) {
    if (roomId === VOD_SLOT_ID) return Boolean(state.vodAudioOnly);
    const sPref = getStreamPref(roomId);
    return typeof sPref.audioOnly === "boolean"
      ? sPref.audioOnly
      : Boolean(state.audioOnly);
  }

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

  function ensureAudioContext() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = new Ctx();
      audioCtx.addEventListener("statechange", () => {
        if (audioCtx && audioCtx.state === "running") {
          applyRoomAudioState(VOD_SLOT_ID);
          for (const rid of activeInstances.keys()) {
            applyRoomAudioState(rid);
          }
        }
      });
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => { });
    }
    return audioCtx;
  }

  function mixSource(id) {
    return id === VOD_SLOT_ID ? vodPlayerRuntime : activeInstances.get(id);
  }

  function* mixSources() {
    yield* activeInstances;
    if (vodPlayerRuntime && !vodPlayerRuntime.aborted) yield [VOD_SLOT_ID, vodPlayerRuntime];
  }

  // 通知音和无法接入 Web Audio 的直连媒体保持原路径。
  function getMixBus(ctx) {
    if (mixBus) return mixBus;
    const input = ctx.createGain();
    const output = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -4;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.12;
    // 压缩器存在起音时间和自动补偿，末端软限幅把采样峰值限制在 -1 dBFS 以内。
    const ceiling = 10 ** (-1 / 20);
    const guard = ctx.createWaveShaper();
    guard.curve = Float32Array.from({ length: 4097 }, (_, i) => {
      const x = i / 2048 - 1;
      const knee = 0.75;
      if (Math.abs(x) <= knee) return x;
      return Math.sign(x) * (knee + (ceiling - knee) *
        Math.tanh((Math.abs(x) - knee) / (ceiling - knee)));
    });
    limiter.connect(guard).connect(output);
    output.connect(ctx.destination);
    mixBus = { input, output, limiter };
    routeMixBus();
    return mixBus;
  }

  function routeMixBus() {
    if (!mixBus || mixBus.enabled === state.busLimit) return;
    mixBus.input.disconnect();
    mixBus.input.connect(state.busLimit ? mixBus.limiter : mixBus.output);
    mixBus.enabled = state.busLimit;
  }

  function priorityIds() {
    const mode = state.priorityRoom;
    const mains = director.mode ? director.mains : [mixKey(state.mainRoomId)];
    if (mode === "all") return mains;
    if (mode === "focus") return [focus.audioFocus ?? Number(state.focusedRoomId)];
    if (mode === "multi") return state.priorityIds;
    if (String(mode).startsWith("slot:")) return [mains[Number(mode.slice(5))]];
    return [mode === "main" ? mains[0] : mixKey(mode)];
  }

  function isDuckExempt(id) {
    const mode = getAudioPref(id).duckMode;
    if (mode === "exempt") return true;
    if (mode === "normal") return false;
    return state.audioOnlyExempt && isRoomAudioOnly(id);
  }

  function setMixDb(node, db, attack, release) {
    const value = 10 ** (db / 20);
    const now = node.context.currentTime;
    const current = node.gain.value;
    node.gain.cancelScheduledValues(now);
    node.gain.setTargetAtTime(value, now, value < current ? attack : release);
  }

  // 旁路采样，不串入播放链。分开测量左右声道，避免反相抵消。
  function createLevelTap(node) {
    const splitter = node.context.createChannelSplitter(2);
    const channels = [0, 1].map((index) => {
      const analyser = node.context.createAnalyser();
      analyser.fftSize = 2048;
      splitter.connect(analyser, index);
      return analyser;
    });
    node.connect(splitter);
    const samples = new Float32Array(channels[0].fftSize);
    return {
      readDb() {
        let maxPower = 0;
        for (const channel of channels) {
          channel.getFloatTimeDomainData(samples);
          let sum = 0;
          for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
          maxPower = Math.max(maxPower, sum / samples.length);
        }
        return 10 * Math.log10(maxPower);
      },
      close() {
        // 房间被移除时播放链可能已整体断开。
        try { node.disconnect(splitter); } catch (_) { }
        splitter.disconnect();
      },
    };
  }

  function resetLevel(inst) {
    inst.levelPower = 0;
    if (inst.autoGain) setMixDb(inst.autoGain, 0, 0.08, 0.2);
  }

  function resetRoomMix(inst) {
    inst.mixTap?.close();
    inst.mixTap = null;
    resetLevel(inst);
    inst.holdUntil = 0;
    inst.duckDepth = 0;
    if (inst.duckGain) setMixDb(inst.duckGain, 0, 0.04, 0.25);
  }

  // 在手动增益之后、自动补偿和避让之前测量，避免压低音量后均衡器反向抬升。
  function updateMixer() {
    if (audioCtx?.state !== "running") return;
    const priority = priorityIds();
    const now = audioCtx.currentTime;
    let duck = false;
    for (const [rid, inst] of mixSources()) {
      if (!inst.autoGain) continue;
      if (!priority.includes(rid)) inst.holdUntil = 0;
      const pref = getAudioPref(rid);
      const balance = state.autoLevel && !pref.skipLevel;
      const playing = !pref.muted && pref.volume > 0 && !inst.video.paused &&
        !inst.video.ended && !inst.video.seeking && !inst.video.muted && inst.video.readyState >= 2;
      if (!playing || (!balance && !priority.includes(rid))) {
        if (inst.mixTap) {
          inst.mixTap.close();
          inst.mixTap = null;
          inst.holdUntil = 0;
          if (!playing) resetLevel(inst);
        }
        continue;
      }
      if (!inst.mixTap) inst.mixTap = createLevelTap(inst.gainNode);
      const db = inst.mixTap.readDb();
      if (balance && db > -50) {
        // 约三秒的指数平均；安静时保持补偿，不持续放大底噪。
        const power = 10 ** (db / 10);
        inst.levelPower = inst.levelPower ? inst.levelPower * 0.967 + power * 0.033 : power;
        const delta = state.levelTarget - 10 * Math.log10(inst.levelPower);
        const desired = Math.max(-12, Math.min(12, delta));
        const current = 20 * Math.log10(inst.autoGain.gain.value);
        if (Math.abs(desired - current) > 0.5) setMixDb(inst.autoGain, desired, 0.18, 1.2);
      }
      if (priority.includes(rid)) {
        if (db > -36) inst.holdUntil = now + 0.45;
        duck = duck || now < inst.holdUntil;
      }
    }
    for (const [rid, inst] of mixSources()) {
      if (!inst.duckGain) continue;
      const depth = duck && !priority.includes(rid) && !isDuckExempt(rid) ? state.duckDepth : 0;
      if (inst.duckDepth !== depth) {
        inst.duckDepth = depth;
        setMixDb(inst.duckGain, -depth, 0.04, 0.3);
      }
    }
  }

  function syncMixTimer() {
    const needed = (activeInstances.size || vodPlayerRuntime) && (state.autoLevel || state.priorityRoom);
    if (needed && !pageTimers.has("mix")) pageTimers.every("mix", 100, updateMixer);
    if (!needed && pageTimers.has("mix")) {
      pageTimers.cancel("mix");
      for (const [, inst] of mixSources()) resetRoomMix(inst);
    }
  }

  function ensureWebAudioChain(instRecord, pref) {
    if (instRecord.hasWebAudio || !instRecord.video) return;
    const rawSrc = instRecord.video.currentSrc || instRecord.video.src || "";
    // 等待流绑定后再建图，避免在准备阶段把直连 MP4 接入跨域静音的音频链。
    if (!rawSrc.startsWith("blob:")) return;
    const ctx = ensureAudioContext();
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => { });
    }
    if (instRecord.video._bwAudioChain) {
      Object.assign(instRecord, { hasWebAudio: true }, instRecord.video._bwAudioChain);
      syncMixTimer();
      return;
    }

    const sourceNode = ctx.createMediaElementSource(instRecord.video);
    instRecord.video.volume = 1.0;
    instRecord.video.muted = false;
    const gainNode = ctx.createGain();
    const compressorNode = ctx.createDynamicsCompressor();
    const pannerNode = ctx.createStereoPanner();

    gainNode.gain.value = pref.muted ? 0 : pref.volume;
    // 仅在接近 -1 dBFS 破音边缘时做限幅，释放全部响度空间
    compressorNode.threshold.value = -1.0;
    compressorNode.knee.value = 1;
    compressorNode.ratio.value = 20;
    compressorNode.attack.value = 0.001;
    compressorNode.release.value = 0.08;
    pannerNode.pan.value = pref.pan;

    const chain = { sourceNode, gainNode, compressorNode, pannerNode };
    // 0 dB 时两个峰值滤波器均为直通。增强语音清晰度，不分离音轨。
    const presence = ctx.createBiquadFilter();
    presence.type = "peaking";
    presence.frequency.value = 2600;
    presence.Q.value = 0.75;
    const lowMid = ctx.createBiquadFilter();
    lowMid.type = "peaking";
    lowMid.frequency.value = 300;
    lowMid.Q.value = 0.9;
    chain.presence = presence;
    chain.lowMid = lowMid;
    sourceNode.connect(lowMid).connect(presence).connect(gainNode);
    chain.autoGain = ctx.createGain();
    chain.duckGain = ctx.createGain();
    gainNode.connect(chain.autoGain).connect(compressorNode).connect(chain.duckGain)
      .connect(pannerNode).connect(getMixBus(ctx).input);
    syncMixTimer();

    instRecord.video._bwAudioChain = chain;
    Object.assign(instRecord, { hasWebAudio: true }, chain);
  }

  function applyRoomAudioState(rid) {
    const target = mixSource(rid);
    const pref = getAudioPref(rid);
    if (!target || !target.video) return;

    const processing = pref.volume > 1 || pref.pan !== 0 ||
      pref.voiceDb > 0 || (state.autoLevel && !pref.skipLevel);
    const needsWebAudio = target.video._bwAudioChain || processing ||
      state.busLimit || state.priorityRoom ||
      (state.activeTab === "mixer" && !state.sidebarCollapsed);

    if (!target.hasWebAudio && needsWebAudio) {
      const ctx = ensureAudioContext();
      if (ctx.state === "running" || target.video._bwAudioChain) {
        ensureWebAudioChain(target, pref);
      }
    }

    if (target.hasWebAudio) {
      if (target.presence) {
        const now = target.presence.context.currentTime;
        target.presence.gain.setTargetAtTime(pref.voiceDb, now, 0.015);
        target.lowMid.gain.setTargetAtTime(-pref.voiceDb / 4, now, 0.015);
        // 仅为读表接入音频链时，避免压缩器的自动补偿改变原声。
        target.compressorNode.threshold.value = processing ? -1 : 0;
        target.compressorNode.ratio.value = processing ? 20 : 1;
      }
      if (target.gainNode)
        target.gainNode.gain.value = pref.muted ? 0 : pref.volume;
      if (target.pannerNode) target.pannerNode.pan.value = pref.pan;
    } else {
      target.video.muted = Boolean(pref.muted);
      target.video.volume = Math.max(0, Math.min(1, Number(pref.volume)));
    }
    if (pref.muted && priorityIds().includes(rid)) updateMixer();
  }

  function unlockAllMedia() {
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => { });
    }
    for (const [rid, inst] of activeInstances) {
      if (inst.video && inst.video.paused && (inst.player || inst.hls)) {
        inst.video
          .play()
          .then(() => {
            if (inst.tipEl && inst.tipEl.dataset.autoplayBlocked === "1") {
              inst.tipEl.style.display = isRoomAudioOnly(rid) ? "flex" : "none";
              inst.tipEl.dataset.autoplayBlocked = "0";
            }
          })
          .catch(() => { });
      }
    }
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

  //! 主站视频 DASH 流、外挂 CC 字幕、倍速与合集选集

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

  function destroyVodPlayerRuntime(reuseVideo = null) {
    cancelSeekDrag?.();
    pageTimers.cancel("seekOsd");
    document.querySelector(".bw-vod-seek-osd")?.remove();
    document.getElementById("bw-vod-seek-preview-box")?.remove();
    if (!vodPlayerRuntime) return;
    if (typeof vodPlayerRuntime.flushProgress === "function") {
      try {
        vodPlayerRuntime.flushProgress();
      } catch (_) { }
    }
    vodPlayerRuntime.aborted = true;
    resetRoomMix(vodPlayerRuntime);
    const oldVideo = vodPlayerRuntime.video;
    // 切换画质复用同一个媒体元素，不能再次创建 MediaElementSource。
    if (oldVideo !== reuseVideo && oldVideo?._bwAudioChain) {
      for (const node of Object.values(oldVideo._bwAudioChain)) node.disconnect();
    }
    if (
      typeof startVodDashPlayback === "function" &&
      typeof startVodDashPlayback._cleanupDash === "function"
    ) {
      try {
        startVodDashPlayback._cleanupDash();
      } catch (_) { }
      startVodDashPlayback._cleanupDash = null;
      vodPlayerRuntime.dashPlayer = null;
    } else if (vodPlayerRuntime.dashPlayer) {
      try {
        vodPlayerRuntime.dashPlayer.reset();
      } catch (_) { }
      vodPlayerRuntime.dashPlayer = null;
    }
    if (
      vodPlayerRuntime.mediaSource &&
      vodPlayerRuntime.mediaSource.readyState === "open"
    ) {
      try {
        vodPlayerRuntime.mediaSource.endOfStream();
      } catch (_) { }
    }
    if (vodPlayerRuntime.objectUrl) {
      try {
        URL.revokeObjectURL(vodPlayerRuntime.objectUrl);
      } catch (_) { }
    }
    if (vodPlayerRuntime.video) {
      try {
        vodPlayerRuntime.video.onerror = null;
        vodPlayerRuntime.video.onloadedmetadata = null;
        vodPlayerRuntime.video.pause();
        vodPlayerRuntime.video.removeAttribute("src");
        vodPlayerRuntime.video.load();
      } catch (_) { }
    }
    vodPlayerRuntime = null;
    syncMixTimer();
    if (priorityIds().includes(VOD_SLOT_ID)) updateMixer();
  }


  // 补充扫描文件末尾 256KB 的 sidx 索引（解决部分分P sidx 在文件尾部的问题）
  async function scanTailSidxRange(targetUrl) {
    if (!targetUrl) return "";
    try {
      const probe = await gmFetchBuffer(targetUrl, { Range: "bytes=0-0" });
      const m = (probe?.responseHeaders || "").match(/content-range:\s*bytes\s+0-0\/(\d+)/i);
      const totalBytes = m ? Number(m[1]) : 0;
      if (totalBytes <= 1048576) return "";

      const tailStart = Math.max(0, totalBytes - 262144);
      const tailRes = await gmFetchBuffer(targetUrl, {
        Range: `bytes=${tailStart}-${totalBytes - 1}`,
      });
      const buf = tailRes?.buffer;
      if (!buf || buf.byteLength < 16) return "";

      const view = new DataView(buf);
      for (let off = 0; off + 16 <= view.byteLength; off += 1) {
        if (
          view.getUint8(off + 4) === 0x73 && // s
          view.getUint8(off + 5) === 0x69 && // i
          view.getUint8(off + 6) === 0x64 && // d
          view.getUint8(off + 7) === 0x78    // x
        ) {
          const size = view.getUint32(off, false);
          const version = view.getUint8(off + 8);
          const flags =
            (view.getUint8(off + 9) << 16) |
            (view.getUint8(off + 10) << 8) |
            view.getUint8(off + 11);
          if (version <= 1 && flags === 0 && size >= 32 && off + size <= view.byteLength) {
            return `${tailStart + off}-${tailStart + off + size - 1}`;
          }
        }
      }
    } catch (_) { }
    return "";
  }

  async function startVodDashPlayback(vodTile, vod, resumeTimeSec = 0) {

    const videoEl = vodTile.querySelector(".bw-vod-video");
    destroyVodPlayerRuntime(videoEl);
    const tipEl = vodTile.querySelector(".bw-vod-tip");
    const subTipEl = tipEl?.querySelector(".bw-tip-box");
    const qnSel = vodTile.querySelector(".bw-vod-qn");
    const speedSel = vodTile.querySelector(".bw-vod-speed");
    const ccSel = vodTile.querySelector(".bw-vod-cc");
    const subOverlay = vodTile.querySelector(".bw-vod-subtitle");
    const seekEl = vodTile.querySelector(".bw-vod-seek");
    const timeLabel = vodTile.querySelector(".bw-vod-time");
    const playBtn = vodTile.querySelector(".bw-vod-playbtn");

    const runtime = {
      aborted: false,
      video: videoEl,
      seekEl,
      timeLabel,
      mediaSource: null,
      objectUrl: "",
      dashPlayer: null,
      cues: [],
      subtitlesEnabled: Boolean(state.vodSubtitleEnabled),
      hasWebAudio: false,
      _pendingSeekTarget: null,
      _pendingSeekAt: 0,
    };
    vodPlayerRuntime = runtime;

    if (tipEl && subTipEl) {
      tipEl.style.display = "flex";
      subTipEl.textContent = "正在解析主站视频流与 CC 字幕…";
    }

    const escapeXml = (str) =>
      String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&apos;");

    const parseMimeCodec = (mimeCodec, fallbackMime) => {
      const raw = String(mimeCodec || fallbackMime || "video/mp4");
      const [mimePart, ...rest] = raw.split(";");
      const mimeType = mimePart.trim() || fallbackMime;
      const codecMatch = rest
        .join(";")
        .match(/codecs\s*=\s*["']?([^"';]+)["']?/i);
      return {
        mimeType,
        codecs: codecMatch ? codecMatch[1].trim() : "",
      };
    };

    const probeMp4SegmentBaseWithFallback = async (track) => {
      const candidates = [
        track?.url,
        ...((track && track.backupUrls) || []),
      ].filter(Boolean);
      if (candidates.length === 0) {
        throw new Error("未获取到有效的媒体流地址");
      }

      const scanAtUrl = async (targetUrl, maxBytes) => {
        const res = await gmFetchBuffer(targetUrl, {
          Range: `bytes=0-${maxBytes - 1}`,
        });
        const buf = res?.buffer;
        if (!buf || buf.byteLength < 16) return null;
        const view = new DataView(buf);
        let offset = 0;
        let moovEnd = 0;
        while (offset + 8 <= view.byteLength) {
          let size = view.getUint32(offset, false);
          const type = String.fromCharCode(
            view.getUint8(offset + 4),
            view.getUint8(offset + 5),
            view.getUint8(offset + 6),
            view.getUint8(offset + 7),
          );
          if (size === 1) {
            if (offset + 16 > view.byteLength) break;
            const hi = view.getUint32(offset + 8, false);
            const lo = view.getUint32(offset + 12, false);
            size = hi * 4294967296 + lo;
          } else if (size === 0) {
            break;
          }
          if (size < 8) break;

          if (type === "moov") {
            moovEnd = offset + size;
          } else if (type === "sidx") {
            const sidxStart = offset;
            const sidxEnd = offset + size - 1;
            return {
              complete: true,
              initRange: `0-${sidxStart - 1}`,
              indexRange: `${sidxStart}-${sidxEnd}`,
            };
          } else if (type === "moof") {
            return {
              complete: true,
              initRange: moovEnd > 0 ? `0-${moovEnd - 1}` : "",
              indexRange: "",
            };
          }
          offset += size;
        }
        return {
          complete: false,
          initRange: moovEnd > 0 ? `0-${moovEnd - 1}` : "",
          indexRange: "",
        };
      };

      const hasPresetIndex = Boolean(track.indexRange && track.initialization);
      let lastErr = null;
      for (const candidateUrl of candidates) {
        try {
          if (hasPresetIndex) {
            await gmFetchBuffer(candidateUrl, { Range: "bytes=0-0" });
            return {
              url: candidateUrl,
              initRange: track.initialization,
              indexRange: track.indexRange,
            };
          }
          let result = await scanAtUrl(candidateUrl, 262144);
          if (result && !result.complete) {
            result = await scanAtUrl(candidateUrl, 1048576);
          }
          return {
            url: candidateUrl,
            initRange: result?.initRange || "",
            indexRange: result?.indexRange || "",
          };
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr || new Error("所有 CDN 节点均无法连接");
    };

    // 仅拦截注册进 activeVodUrls 的点播分片请求，转交 gmFetchBuffer 处理
    if (!startVodDashPlayback._xhrBridgeInstalled) {
      startVodDashPlayback._xhrBridgeInstalled = true;
      startVodDashPlayback._activeVodUrls = new Set();

      const targetWin = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
      const OrigXHR = targetWin.XMLHttpRequest;
      const OVERRIDE_METHODS = new Set([
        "open",
        "setRequestHeader",
        "send",
        "abort",
        "addEventListener",
        "removeEventListener",
        "getAllResponseHeaders",
        "getResponseHeader",
        "overrideMimeType",
      ]);

      function VodProxyXHR() {
        const nativeXhr = new OrigXHR();
        let intercepted = false;
        let reqUrl = "";
        let reqHeaders = {};
        let aborted = false;
        let gmReq = null;

        const proxy = {
          readyState: 0,
          status: 0,
          statusText: "",
          responseType: "",
          response: null,
          responseText: "",
          responseURL: "",
          timeout: 0,
          withCredentials: false,
          onreadystatechange: null,
          onload: null,
          onerror: null,
          onabort: null,
          onloadend: null,
          onprogress: null,
          ontimeout: null,
          _rawHeaders: "",
          _listeners: {},

          addEventListener(type, fn, options) {
            if (typeof fn !== "function") return;
            const once = typeof options === "object" && options !== null && Boolean(options.once);
            const handler = once
              ? function onceWrapper(evt) {
                proxy.removeEventListener(type, onceWrapper);
                return fn.call(this, evt);
              }
              : fn;
            if (!this._listeners[type]) this._listeners[type] = [];
            if (!this._listeners[type].includes(handler)) this._listeners[type].push(handler);
            if (!intercepted) nativeXhr.addEventListener(type, handler, options);
          },

          removeEventListener(type, fn, options) {
            if (this._listeners[type]) {
              this._listeners[type] = this._listeners[type].filter((item) => item !== fn);
            }
            if (!intercepted) nativeXhr.removeEventListener(type, fn, options);
          },

          _emit(type, ev = {}) {
            const eventObj = Object.assign({ target: proxy, currentTarget: proxy }, ev);
            const handler = this["on" + type];
            if (typeof handler === "function") {
              try { handler.call(proxy, eventObj); } catch (_) { }
            }
            for (const fn of [...(this._listeners[type] || [])]) {
              try { fn.call(proxy, eventObj); } catch (_) { }
            }
          },

          open(method, url, asyncFlag = true, user, pass) {
            reqUrl = String(url || "");
            reqHeaders = {};
            const cleanUrl = reqUrl.split("#")[0];
            intercepted = startVodDashPlayback._activeVodUrls.has(cleanUrl);
            if (!intercepted) {
              return nativeXhr.open(method, url, asyncFlag, user, pass);
            }
            this.readyState = 1;
            this._emit("readystatechange");
          },

          setRequestHeader(name, value) {
            if (!intercepted) return nativeXhr.setRequestHeader(name, value);
            reqHeaders[name] = value;
          },

          getAllResponseHeaders() {
            return intercepted ? this._rawHeaders : nativeXhr.getAllResponseHeaders();
          },

          getResponseHeader(name) {
            if (!intercepted) return nativeXhr.getResponseHeader(name);
            const target = String(name || "").toLowerCase();
            for (const line of (this._rawHeaders || "").split(/\r?\n/)) {
              const idx = line.indexOf(":");
              if (idx > 0 && line.slice(0, idx).trim().toLowerCase() === target) {
                return line.slice(idx + 1).trim();
              }
            }
            return null;
          },

          overrideMimeType(mime) {
            if (!intercepted) return nativeXhr.overrideMimeType(mime);
          },

          abort() {
            if (!intercepted) return nativeXhr.abort();
            aborted = true;
            try { gmReq?.abort?.(); } catch (_) { }
            gmReq = null;
            this.readyState = 4;
            this.status = 0;
            this._emit("abort");
            this._emit("loadend");
          },

          send(body) {
            if (!intercepted) return nativeXhr.send(body);
            aborted = false;
            gmFetchBuffer(reqUrl, reqHeaders, (req) => {
              if (aborted) {
                try { req?.abort?.(); } catch (_) { }
              } else {
                gmReq = req;
              }
            })
              .then((res) => {
                gmReq = null;
                if (aborted) return;
                const buf = res?.buffer || new ArrayBuffer(0);
                this._rawHeaders = res?.responseHeaders || "";
                this.readyState = 4;
                this.status = res?.status || (reqHeaders.Range || reqHeaders.range ? 206 : 200);
                this.statusText = this.status === 206 ? "Partial Content" : "OK";
                this.responseURL = reqUrl;
                if (this.responseType === "text" || this.responseType === "") {
                  this.responseText = sharedTextDecoder.decode(buf);
                  this.response = this.responseText;
                } else {
                  this.response = buf;
                }
                const progEv = { loaded: buf.byteLength, total: buf.byteLength, lengthComputable: true };
                this._emit("progress", progEv);
                this._emit("readystatechange");
                this._emit("load", progEv);
                this._emit("loadend", progEv);
              })
              .catch(() => {
                gmReq = null;
                if (aborted) return;
                this.readyState = 4;
                this.status = 0;
                this._emit("readystatechange");
                this._emit("error");
                this._emit("loadend");
              });
          },
        };

        return new Proxy(proxy, {
          get(target, prop) {
            if (intercepted || OVERRIDE_METHODS.has(prop)) {
              const val = target[prop];
              return typeof val === "function" ? val.bind(target) : val;
            }
            if (prop in nativeXhr) {
              const val = nativeXhr[prop];
              return typeof val === "function" ? val.bind(nativeXhr) : val;
            }
            return target[prop];
          },
          set(target, prop, value) {
            target[prop] = value;
            if (!intercepted && prop in nativeXhr) {
              try { nativeXhr[prop] = value; } catch (_) { }
            }
            return true;
          },
        });
      }

      Object.assign(VodProxyXHR, {
        UNSENT: 0,
        OPENED: 1,
        HEADERS_RECEIVED: 2,
        LOADING: 3,
        DONE: 4,
      });
      VodProxyXHR.prototype = OrigXHR.prototype;
      targetWin.XMLHttpRequest = VodProxyXHR;
    }

    if (!startVodDashPlayback._keybindInstalled) {
      startVodDashPlayback._keybindInstalled = true;

      const showSeekOsd = (rt, text) => {
        const host = rt.video?.parentElement;
        if (!host) return;
        let osd = host.querySelector(".bw-vod-seek-osd");
        if (!osd) {
          if (getComputedStyle(host).position === "static") {
            host.style.position = "relative";
          }
          osd = document.createElement("div");
          osd.className = "bw-vod-seek-osd";
          Object.assign(osd.style, {
            position: "absolute",
            top: "14%",
            left: "50%",
            transform: "translateX(-50%)",
            padding: "5px 12px",
            borderRadius: "6px",
            background: "rgba(0, 0, 0, 0.72)",
            color: "#fff",
            fontSize: "13px",
            fontWeight: "600",
            letterSpacing: "0.3px",
            pointerEvents: "none",
            zIndex: "30",
            transition: "opacity 0.18s ease",
            opacity: "0",
          });
          host.appendChild(osd);
        }
        osd.textContent = text;
        osd.style.opacity = "1";
        pageTimers.after("seekOsd", 850, () => { osd.style.opacity = "0"; });
      };

      window.addEventListener(
        "keydown",
        (e) => {
          if (e.ctrlKey || e.altKey || e.metaKey) return;
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;

          const rt = vodPlayerRuntime;
          if (!rt || rt.aborted || !rt.video || !rt.video.isConnected) return;
          if (typeof state !== "undefined" && state.vodUseEmbed) return;

          const active = document.activeElement;
          if (active) {
            const tag = active.tagName;
            if (tag === "TEXTAREA" || tag === "SELECT" || tag === "INPUT" || active.isContentEditable) {
              return;
            }
          }

          const dur =
            Number.isFinite(rt.video.duration) && rt.video.duration > 0
              ? rt.video.duration
              : rt.streamData?.duration || 0;
          if (!Number.isFinite(dur) || dur <= 0) return;

          e.preventDefault();
          e.stopPropagation();

          const step = e.shiftKey ? 15 : 5;
          const delta = e.key === "ArrowRight" ? step : -step;
          const now = Date.now();
          const baseTime =
            rt._pendingSeekTarget !== null && now - rt._pendingSeekAt < 400
              ? rt._pendingSeekTarget
              : rt.video.currentTime || 0;

          const targetTime = Math.max(0, Math.min(dur - 0.2, baseTime + delta));
          rt._pendingSeekTarget = targetTime;
          rt._pendingSeekAt = now;

          if (rt.dashPlayer && typeof rt.dashPlayer.seek === "function") {
            rt.dashPlayer.seek(targetTime);
          } else {
            rt.video.currentTime = targetTime;
          }

          if (rt.seekEl && !rt.seekEl.dataset.dragging) {
            rt.seekEl.value = String(
              Math.min(1000, Math.round((targetTime / dur) * 1000)),
            );
          }
          if (rt.timeLabel) {
            rt.timeLabel.textContent = `${formatDurationSec(targetTime)} / ${formatDurationSec(dur)}`;
          }

          const arrowIcon = delta > 0 ? "⏩" : "⏪";
          const sign = delta > 0 ? `+${delta}s` : `${delta}s`;
          showSeekOsd(rt, `${arrowIcon} ${sign}  (${formatDurationSec(targetTime)})`);
        },
        true,
      );
    }


    try {
      let dashLib = getPageGlobal("dashjs");
      if (!dashLib || !dashLib.MediaPlayer) {
        dashLib = await loadExternalLib(
          "dashjs",
          "https://cdn.jsdelivr.net/npm/dashjs@4.7.4/dist/dash.all.min.js",
        );
      }
      if (runtime.aborted) return;
      if (!dashLib || !dashLib.MediaPlayer) {
        throw new Error("dash.js 未能正常加载");
      }

      const streamData = await fetchVodDashAndSubtitles(vod, state.vodQn);
      if (runtime.aborted) return;
      const savedSec = loadVodProgressSec(vod, streamData);
      upsertVodHistory(vod, streamData, savedSec, Number(streamData?.duration) || 0);
      const effectiveResumeSec =
        resumeTimeSec > 0 && Number.isFinite(resumeTimeSec)
          ? resumeTimeSec
          : savedSec;

      let lastProgressSaveAt = 0;
      runtime.flushProgress = () => {
        const cur = Number(videoEl?.currentTime) || 0;
        const dur =
          Number.isFinite(videoEl?.duration) && videoEl.duration > 0
            ? videoEl.duration
            : Number(streamData?.duration) || 0;
        if (cur > 0) {
          saveVodProgressSec(vod, streamData, cur, dur);
        }
      };

      if (!startVodDashPlayback._unloadHookInstalled) {
        startVodDashPlayback._unloadHookInstalled = true;
        window.addEventListener("beforeunload", () => {
          try {
            vodPlayerRuntime?.flushProgress?.();
          } catch (_) { }
        });
      }

      if (qnSel) {
        qnSel.innerHTML = streamData.acceptQuality
          .map(
            (q) =>
              `<option value="${q}" ${Number(q) === streamData.currentQn ? "selected" : ""}>${VOD_QN_LABELS[q] || `${q}P`}</option>`,
          )
          .join("");
      }

      const initSpeed = Number(state.vodSpeed || 1.0);
      if (speedSel) {
        speedSel.innerHTML = VOD_SPEED_OPTIONS.map(
          (sp) =>
            `<option value="${sp}" ${sp === initSpeed ? "selected" : ""}>${sp.toFixed(sp % 1 === 0 ? 1 : 2)}x</option>`,
        ).join("");
      }
      videoEl.playbackRate = initSpeed;

      if (ccSel) {
        if (streamData.subtitleTracks.length === 0) {
          ccSel.innerHTML = `<option value="off">无CC字幕</option>`;
        } else {
          const matchedIdx = state.vodSubtitleLan
            ? streamData.subtitleTracks.findIndex(
              (t) => t.lan === state.vodSubtitleLan,
            )
            : -1;
          const activeSubIdx = matchedIdx >= 0 ? matchedIdx : 0;

          ccSel.innerHTML = [
            `<option value="off" ${!runtime.subtitlesEnabled ? "selected" : ""}>关闭字幕</option>`,
            ...streamData.subtitleTracks.map(
              (t, idx) =>
                `<option value="${idx}" ${runtime.subtitlesEnabled && idx === activeSubIdx ? "selected" : ""}>${escapeHtml(t.lanDoc)}</option>`,
            ),
          ].join("");

          if (runtime.subtitlesEnabled) {
            fetchSubtitleCueBody(streamData.subtitleTracks[activeSubIdx].url)
              .then((cues) => {
                if (!runtime.aborted) runtime.cues = cues;
              })
              .catch(() => { });
          }

          ccSel.onchange = async () => {
            if (ccSel.value === "off") {
              runtime.subtitlesEnabled = false;
              state.vodSubtitleEnabled = false;
              if (subOverlay) subOverlay.style.display = "none";
            } else {
              runtime.subtitlesEnabled = true;
              state.vodSubtitleEnabled = true;
              const track = streamData.subtitleTracks[Number(ccSel.value)];
              if (track) {
                state.vodSubtitleLan = track.lan || "";
                try {
                  runtime.cues = await fetchSubtitleCueBody(track.url);
                } catch (_) {
                  showToast("字幕加载失败", true);
                }
              }
            }
            saveState();
          };
        }
      }

      if (subTipEl) subTipEl.textContent = "正在探测可用 CDN 与关键帧索引…";

      const vTrack = streamData.videoTrack;
      const aTrack = streamData.audioTrack || null;

      const [vSeg, aSeg] = await Promise.all([
        probeMp4SegmentBaseWithFallback(vTrack),
        aTrack ? probeMp4SegmentBaseWithFallback(aTrack) : Promise.resolve(null),
      ]);
      if (runtime.aborted) return;

      runtime.streamData = streamData;
      videoEl.ontimeupdate = () => {
        const cur = videoEl.currentTime || 0;
        const dur =
          Number.isFinite(videoEl.duration) && videoEl.duration > 0
            ? videoEl.duration
            : streamData.duration;
        if (seekEl && dur > 0 && !seekEl.dataset.dragging && !videoEl.seeking) {
          seekEl.value = String(Math.min(1000, Math.round((cur / dur) * 1000)));
        }
        if (timeLabel) {
          timeLabel.textContent = `${formatDurationSec(cur)} / ${formatDurationSec(dur)}`;
        }
        if (!videoEl.paused && cur > 3) {
          const now = Date.now();
          if (now - lastProgressSaveAt >= 3000) {
            lastProgressSaveAt = now;
            saveVodProgressSec(vod, streamData, cur, dur);
          }
        }
        if (subOverlay) {
          if (!runtime.subtitlesEnabled || runtime.cues.length === 0) {
            subOverlay.style.display = "none";
          } else {
            const cue = runtime.cues.find((c) => cur >= c.from && cur <= c.to);
            if (cue && cue.content) {
              subOverlay.textContent = cue.content;
              subOverlay.style.display = "block";
            } else {
              subOverlay.style.display = "none";
            }
          }
        }
      };
      videoEl.onplay = () => {
        if (playBtn) playBtn.textContent = "⏸";
      };
      videoEl.onpause = () => {
        if (playBtn) playBtn.textContent = "▶";
        runtime.flushProgress?.();
      };

      // === 新增：补扫尾部 sidx，仍无索引则自动切换原生 MP4 流以支持拖动进度条 ===
      if (vSeg && !vSeg.indexRange) {
        vSeg.indexRange = await scanTailSidxRange(vSeg.url || vSeg.baseUrl || "");
      }
      if (aSeg && !aSeg.indexRange) {
        aSeg.indexRange = await scanTailSidxRange(aSeg.url || aSeg.baseUrl || "");
      }

      if (!vSeg?.indexRange || (aSeg && !aSeg.indexRange)) {
        const mp4Urls = await fetchVodMp4FallbackUrls(
          streamData.aid,
          streamData.bvid,
          streamData.cid,
          streamData.currentQn,
        );
        if (mp4Urls.length > 0 && !runtime.aborted) {
          if (videoEl._bwAudioChain) {
            if (tipEl && subTipEl) {
              tipEl.style.display = "flex";
              subTipEl.innerHTML = `
                <div>当前视频需降级 MP4 播放，但该窗口已启用混音链，直接播放会导致静音</div>
                <div style="margin-top:8px;">
                  <button type="button" class="bw-mini-btn active" id="bw-vod-fallback-embed">切换官方嵌入播放器</button>
                </div>
              `;
              subTipEl
                .querySelector("#bw-vod-fallback-embed")
                ?.addEventListener("click", () => {
                  state.vodUseEmbed = true;
                  saveState();
                  syncGridSlots();
                });
            }
            return;
          }

          let urlIdx = 0;
          const showMp4Err = () => {
            if (!tipEl || !subTipEl) return;
            tipEl.style.display = "flex";
            subTipEl.innerHTML = `
              <div>原生 MP4 降级流加载失败（可能是防盗链限制）</div>
              <div style="margin-top:8px;display:flex;gap:6px;justify-content:center;">
                <button type="button" class="bw-mini-btn" id="bw-vod-retry-dash">重试</button>
                <button type="button" class="bw-mini-btn active" id="bw-vod-fallback-embed">切换官方嵌入播放器</button>
              </div>
            `;
            subTipEl
              .querySelector("#bw-vod-retry-dash")
              ?.addEventListener("click", () => {
                startVodDashPlayback(vodTile, state.activeVod, videoEl.currentTime || 0);
              });
            subTipEl
              .querySelector("#bw-vod-fallback-embed")
              ?.addEventListener("click", () => {
                state.vodUseEmbed = true;
                saveState();
                syncGridSlots();
              });
          };

          videoEl.onerror = () => {
            urlIdx += 1;
            if (runtime.aborted) return;
            if (urlIdx < mp4Urls.length) {
              videoEl.src = mp4Urls[urlIdx];
              videoEl.load();
            } else {
              showMp4Err();
            }
          };
          videoEl.onloadedmetadata = () => {
            if (runtime.aborted) return;
            const dur = Number(videoEl.duration || 0);
            if (effectiveResumeSec > 0 && effectiveResumeSec < dur - 1) {
              videoEl.currentTime = effectiveResumeSec;
            }
            applyRoomAudioState(VOD_SLOT_ID);
            videoEl.play().catch((err) => {
              if (err?.name === "NotAllowedError" && tipEl && subTipEl) {
                tipEl.style.display = "flex";
                subTipEl.textContent = "点击页面任意处恢复播放";
              }
            });
            if (tipEl && !state.vodAudioOnly) {
              tipEl.style.display = "none";
            } else if (vodTile) {
              updateVodTileVisual(vodTile);
            }
          };
          videoEl.src = mp4Urls[0];
          videoEl.playbackRate = Number(state.vodSpeed || 1.0);
          return;
        }
      }
      // === 新增结束 ===

      videoEl.onerror = null;
      videoEl.onloadedmetadata = null;

      const vUrl = vSeg.url;
      const aUrl = aSeg ? aSeg.url : "";

      startVodDashPlayback._activeVodUrls.clear();
      if (vUrl) startVodDashPlayback._activeVodUrls.add(vUrl);
      if (aUrl) startVodDashPlayback._activeVodUrls.add(aUrl);

      const durSec = Math.max(1, Number(streamData.duration) || 1);
      const vMeta = parseMimeCodec(vTrack.mimeCodec, "video/mp4");
      const vBandwidth = Number(vTrack.bandwidth) || 2500000;
      const vWidth = Number(vTrack.width) || 1920;
      const vHeight = Number(vTrack.height) || 1080;
      const vFps = escapeXml(vTrack.frameRate || "30");

      const vSegXml =
        vSeg.indexRange && vSeg.initRange
          ? `<SegmentBase indexRange="${escapeXml(vSeg.indexRange)}" indexRangeExact="true"><Initialization range="${escapeXml(vSeg.initRange)}"/></SegmentBase>`
          : vSeg.initRange
            ? `<SegmentBase><Initialization range="${escapeXml(vSeg.initRange)}"/></SegmentBase>`
            : "";

      let audioSetXml = "";
      if (aTrack && aUrl) {
        const aMeta = parseMimeCodec(aTrack.mimeCodec, "audio/mp4");
        const aBandwidth = Number(aTrack.bandwidth) || 128000;
        const aSegXml =
          aSeg && aSeg.indexRange && aSeg.initRange
            ? `<SegmentBase indexRange="${escapeXml(aSeg.indexRange)}" indexRangeExact="true"><Initialization range="${escapeXml(aSeg.initRange)}"/></SegmentBase>`
            : aSeg && aSeg.initRange
              ? `<SegmentBase><Initialization range="${escapeXml(aSeg.initRange)}"/></SegmentBase>`
              : "";
        audioSetXml = `
    <AdaptationSet id="1" contentType="audio" mimeType="${escapeXml(aMeta.mimeType)}" ${aMeta.codecs ? `codecs="${escapeXml(aMeta.codecs)}"` : ""} subsegmentAlignment="true" startWithSAP="1">
      <Representation id="a0" bandwidth="${aBandwidth}">
        <BaseURL>${escapeXml(aUrl)}</BaseURL>
        ${aSegXml}
      </Representation>
    </AdaptationSet>`;
      }

      const mpdXml = `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" type="static" mediaPresentationDuration="PT${durSec.toFixed(3)}S" minBufferTime="PT2S">
  <Period id="0" start="PT0S">
    <AdaptationSet id="0" contentType="video" mimeType="${escapeXml(vMeta.mimeType)}" ${vMeta.codecs ? `codecs="${escapeXml(vMeta.codecs)}"` : ""} subsegmentAlignment="true" startWithSAP="1">
      <Representation id="v0" bandwidth="${vBandwidth}" width="${vWidth}" height="${vHeight}" frameRate="${vFps}">
        <BaseURL>${escapeXml(vUrl)}</BaseURL>
        ${vSegXml}
      </Representation>
    </AdaptationSet>${audioSetXml}
  </Period>
</MPD>`;

      const mpdBlob = new Blob([mpdXml], { type: "application/dash+xml" });
      const mpdUrl = URL.createObjectURL(mpdBlob);
      runtime.objectUrl = mpdUrl;

      const player = dashLib.MediaPlayer().create();
      runtime.dashPlayer = player;

      player.updateSettings({
        debug: {
          logLevel: dashLib.Debug.LOG_LEVEL_NONE,
        },
        streaming: {
          buffer: {
            fastSwitchEnabled: true,
            bufferTimeAtTopQuality: 20,
            bufferTimeAtTopQualityLongForm: 20,
            longFormContentDurationThreshold: 600,
            bufferToKeep: 15,
            bufferPruningInterval: 5,
            stableBufferTime: 15,
          },
          abr: {
            autoSwitchBitrate: {
              video: false,
              audio: false,
            },
          },
        },
      });

      const cleanupDash = () => {
        startVodDashPlayback._activeVodUrls?.clear();
        try {
          player.reset();
        } catch (_) { }
        try {
          URL.revokeObjectURL(mpdUrl);
        } catch (_) { }
      };
      startVodDashPlayback._cleanupDash = cleanupDash;

      player.on(dashLib.MediaPlayer.events.STREAM_INITIALIZED, () => {
        if (runtime.aborted) return;
        videoEl.playbackRate = Number(state.vodSpeed || 1.0);
        if (
          effectiveResumeSec > 0 &&
          Number.isFinite(effectiveResumeSec) &&
          effectiveResumeSec < durSec - 1
        ) {
          try {
            player.seek(effectiveResumeSec);
          } catch (_) { }
        }
        applyRoomAudioState(VOD_SLOT_ID);
        videoEl.play().catch(() => { });
        if (tipEl && !state.vodAudioOnly) {
          tipEl.style.display = "none";
        } else if (vodTile) {
          updateVodTileVisual(vodTile);
        }
      });

      player.on(dashLib.MediaPlayer.events.ERROR, (ev) => {
        if (runtime.aborted) return;
        const msg =
          ev?.error?.message ||
          (typeof ev?.error === "string" ? ev.error : "DASH 流加载或解码异常");
        if (tipEl && subTipEl) {
          tipEl.style.display = "flex";
          subTipEl.innerHTML = `
          <div>${escapeHtml(msg)}</div>
          <div style="margin-top:8px;display:flex;gap:6px;justify-content:center;">
            <button type="button" class="bw-mini-btn" id="bw-vod-retry-dash">重试直连</button>
            <button type="button" class="bw-mini-btn active" id="bw-vod-fallback-embed">切换官方嵌入播放器</button>
          </div>
        `;
          subTipEl
            .querySelector("#bw-vod-retry-dash")
            ?.addEventListener("click", () => {
              startVodDashPlayback(
                vodTile,
                state.activeVod,
                videoEl.currentTime || 0,
              );
            });
          subTipEl
            .querySelector("#bw-vod-fallback-embed")
            ?.addEventListener("click", () => {
              state.vodUseEmbed = true;
              saveState();
              syncGridSlots();
            });
        }
      });

      player.initialize(videoEl, mpdUrl, true);
    } catch (err) {
      if (runtime.aborted) return;
      if (tipEl && subTipEl) {
        tipEl.style.display = "flex";
        subTipEl.innerHTML = `
        <div>${escapeHtml(err.message || "直连加载失败")}</div>
        <div style="margin-top:8px;display:flex;gap:6px;justify-content:center;">
          <button type="button" class="bw-mini-btn" id="bw-vod-retry-dash">重试直连</button>
          <button type="button" class="bw-mini-btn active" id="bw-vod-fallback-embed">切换官方嵌入播放器</button>
        </div>
      `;
        subTipEl
          .querySelector("#bw-vod-retry-dash")
          ?.addEventListener("click", () => {
            startVodDashPlayback(
              vodTile,
              state.activeVod,
              videoEl.currentTime || 0,
            );
          });
        subTipEl
          .querySelector("#bw-vod-fallback-embed")
          ?.addEventListener("click", () => {
            state.vodUseEmbed = true;
            saveState();
            syncGridSlots();
          });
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

  function createVodTileWrapper(vod) {
    const wrapper = document.createElement("div");
    wrapper.className = "bw-tile bw-vod-tile";
    wrapper.dataset.vodTile = "1";

    const watchUrl = vod.bvid
      ? `https://www.bilibili.com/video/${encodeURIComponent(vod.bvid)}/`
      : `https://www.bilibili.com/video/av${Number(vod.aid)}/`;

    if (state.vodUseEmbed) {
      const params = new URLSearchParams({
        is_outside: "true",
        autoplay: "1",
        muted: "0",
        p: String(vod.page || 1),
      });
      if (vod.bvid) params.set("bvid", vod.bvid);
      else if (vod.aid) params.set("aid", String(vod.aid));
      const embedSrc = `https://player.bilibili.com/player.html?${params.toString()}`;

      wrapper.innerHTML = `
      <iframe
        class="bw-vod-iframe"
        src="${escapeHtml(embedSrc)}"
        scrolling="no"
        border="0"
        frameborder="no"
        framespacing="0"
        allowfullscreen="true"
        allow="autoplay; fullscreen; picture-in-picture"
      ></iframe>
      <div class="bw-tile-tip bw-vod-tip" style="display:none;"><div class="bw-tip-box"></div></div>
      <div class="bw-tile-hud">
        <div class="bw-tile-top">
          <div class="bw-tile-meta">
            <button type="button" class="bw-hud-btn bw-btn-vod-main" title="设为主看大屏">★ 主屏</button>
            <span class="bw-badge-vod">主站视频 · 嵌入</span>
            <span class="bw-tile-title" title="${escapeHtml(vod.title)}">${escapeHtml(vod.title)}</span>
          </div>
          <div class="bw-tile-actions">
            <button type="button" class="bw-hud-btn bw-btn-vod-mode" title="切回原生播放器（支持自定义倍速/CC字幕）">原生</button>
            <button type="button" class="bw-hud-btn bw-btn-vod-audio" title="切换纯音频/画面">纯音频</button>
            <a class="bw-hud-btn bw-vod-link" href="${escapeHtml(watchUrl)}" target="_blank" rel="noopener">主站 ↗</a>
            <button type="button" class="bw-hud-btn danger bw-btn-vod-close" title="关闭视频同屏">✕</button>
          </div>
        </div>
      </div>
    `;
    } else {
      wrapper.innerHTML = `
      <video class="bw-vod-video" playsinline autoplay></video>
      <div class="bw-vod-subtitle" style="display:none;"></div>
      <div class="bw-tile-tip bw-vod-tip" style="display:none;"><div class="bw-tip-box"></div></div>
      <div class="bw-tile-hud">
        <div class="bw-tile-top">
          <div class="bw-tile-meta">
            <button type="button" class="bw-hud-btn bw-btn-vod-main" title="设为主看大屏">★ 主屏</button>
            <span class="bw-badge-vod">主站视频</span>
            <span class="bw-tile-title" title="${escapeHtml(vod.title)}">${escapeHtml(vod.title)}</span>
            <span class="bw-tile-up">${escapeHtml(vod.author)}</span>
          </div>
          <div class="bw-tile-actions">
            <select class="bw-hud-select bw-vod-qn" title="切换视频画质"></select>
            <select class="bw-hud-select bw-vod-speed" title="播放倍速"></select>
            <select class="bw-hud-select bw-vod-cc" title="CC字幕开关与语言"></select>
            <button type="button" class="bw-hud-btn bw-btn-vod-audio" title="切换纯音频/画面">纯音频</button>
            <button type="button" class="bw-hud-btn bw-btn-vod-mode" title="切换官方嵌入播放器">嵌入</button>
            <a class="bw-hud-btn bw-vod-link" href="${escapeHtml(watchUrl)}" target="_blank" rel="noopener">主站 ↗</a>
            <button type="button" class="bw-hud-btn danger bw-btn-vod-close" title="关闭视频同屏">✕</button>
          </div>
        </div>
        <div class="bw-vod-bottom">
          <button type="button" class="bw-hud-btn bw-vod-playbtn" title="播放/暂停">⏸</button>
          <input type="range" class="bw-vod-seek" min="0" max="1000" value="0" />
          <span class="bw-vod-time">0:00 / 0:00</span>
          <button type="button" class="bw-hud-btn bw-vod-mutebtn" title="静音/取消静音">🔊</button>
        </div>
      </div>
    `;

      const videoEl = wrapper.querySelector(".bw-vod-video");
      const qnSel = wrapper.querySelector(".bw-vod-qn");
      const speedSel = wrapper.querySelector(".bw-vod-speed");
      const playBtn = wrapper.querySelector(".bw-vod-playbtn");
      const seekEl = wrapper.querySelector(".bw-vod-seek");
      const muteBtn = wrapper.querySelector(".bw-vod-mutebtn");
      if (muteBtn) muteBtn.textContent = getAudioPref(VOD_SLOT_ID).muted ? "🔇" : "🔊";

      videoEl.addEventListener("loadedmetadata", () => {
        if (vodPlayerRuntime?.video === videoEl) applyRoomAudioState(VOD_SLOT_ID);
      });
      for (const event of ["pause", "ended", "seeking"]) {
        videoEl.addEventListener(event, () => {
          if (vodPlayerRuntime?.video === videoEl && priorityIds().includes(VOD_SLOT_ID)) updateMixer();
        });
      }
      videoEl.addEventListener("click", () => {
        if (videoEl.paused) videoEl.play().catch(() => { });
        else videoEl.pause();
      });

      playBtn?.addEventListener("click", (e) => {
        e.stopPropagation();
        if (videoEl.paused) videoEl.play().catch(() => { });
        else videoEl.pause();
      });

      qnSel?.addEventListener("change", (e) => {
        e.stopPropagation();
        state.vodQn = Number(qnSel.value);
        saveState();
        const curPos = videoEl.currentTime || 0;
        startVodDashPlayback(wrapper, state.activeVod, curPos);
      });

      speedSel?.addEventListener("change", (e) => {
        e.stopPropagation();
        const sp = Number(speedSel.value || 1.0);
        state.vodSpeed = sp;
        videoEl.playbackRate = sp;
        saveState();
      });

      // 抬起与取消只会发生一个，任一结束时都要同时解除两个监听器。
      seekEl?.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        cancelSeekDrag?.();
        seekEl.dataset.dragging = "1";
        seekEl.dataset.pendingRatio = String(Number(seekEl.value) / 1000);
        const detach = () => {
          window.removeEventListener("pointerup", finish);
          window.removeEventListener("pointercancel", finish);
        };
        const finish = () => {
          detach();
          // 让本次 change 先读取拖动位置。
          pageTimers.after("seekEnd", 0, cancelSeekDrag);
        };
        cancelSeekDrag = () => {
          detach();
          pageTimers.cancel("seekEnd");
          delete seekEl.dataset.dragging;
          delete seekEl.dataset.pendingRatio;
          cancelSeekDrag = null;
        };
        window.addEventListener("pointerup", finish);
        window.addEventListener("pointercancel", finish);
      });

      seekEl?.addEventListener("input", (e) => {
        e.stopPropagation();
        const ratio = Number(seekEl.value) / 1000;
        seekEl.dataset.pendingRatio = String(ratio);
        const rt = vodPlayerRuntime;
        const dur =
          Number.isFinite(videoEl.duration) && videoEl.duration > 0
            ? videoEl.duration
            : rt?.streamData?.duration || 0;
        if (!Number.isFinite(dur) || dur <= 0) return;
        const previewSec = Math.max(0, Math.min(dur, ratio * dur));
        const timeEl = wrapper.querySelector(".bw-vod-time");
        if (timeEl) {
          timeEl.textContent = `${formatDurationSec(previewSec)} / ${formatDurationSec(dur)}`;
        }
      });

      seekEl?.addEventListener("change", async (e) => {
        e.stopPropagation();
        const ratio = seekEl.dataset.pendingRatio !== undefined
          ? Number(seekEl.dataset.pendingRatio)
          : Number(seekEl.value) / 1000;
        delete seekEl.dataset.dragging;
        delete seekEl.dataset.pendingRatio;
        seekEl.blur();

        const rt = vodPlayerRuntime;
        const dur =
          Number.isFinite(videoEl.duration) && videoEl.duration > 0
            ? videoEl.duration
            : rt?.streamData?.duration || 0;
        if (!rt || rt.aborted || !Number.isFinite(dur) || dur <= 0) return;

        const targetTime = Math.max(0, Math.min(dur - 0.5, ratio * dur));
        rt._pendingSeekTarget = targetTime;
        rt._pendingSeekAt = Date.now();
        if (rt.dashPlayer && typeof rt.dashPlayer.seek === "function") {
          rt.dashPlayer.seek(targetTime);
        } else {
          videoEl.currentTime = targetTime;
        }
        await videoEl.play().catch(() => { });
      });

      muteBtn?.addEventListener("click", (e) => {
        e.stopPropagation();
        const pref = getAudioPref(VOD_SLOT_ID);
        pref.muted = !pref.muted;
        saveState();
        applyRoomAudioState(VOD_SLOT_ID);
        muteBtn.textContent = pref.muted ? "🔇" : "🔊";
        if (state.activeTab === "mixer") renderSidebarContent();
      });

      if (seekEl && videoEl) {
        const seekHitArea = document.createElement("div");
        seekHitArea.style.cssText =
          "flex:1;min-width:60px;height:18px;display:flex;align-items:center;cursor:pointer;";
        seekEl.parentNode.insertBefore(seekHitArea, seekEl);
        seekHitArea.appendChild(seekEl);
        seekEl.style.width = "100%";

        document.getElementById("bw-vod-seek-preview-box")?.remove();
        const seekPreviewBox = document.createElement("div");
        seekPreviewBox.id = "bw-vod-seek-preview-box";
        seekPreviewBox.style.cssText =
          "position:fixed;transform:translate(-50%,-100%);padding:3px 8px;border-radius:4px;background:#11151f;border:1px solid #4ea8de;color:#fff;font-size:12px;font-weight:700;pointer-events:none;display:none;z-index:2147483647;";
        document.body.appendChild(seekPreviewBox);

        const getDur = () =>
          Number.isFinite(videoEl.duration) && videoEl.duration > 0
            ? videoEl.duration
            : vodPlayerRuntime?.streamData?.duration || 0;

        const updatePreview = (clientX) => {
          const host = document.fullscreenElement || document.body;
          if (seekPreviewBox.parentNode !== host) {
            host.appendChild(seekPreviewBox);
          }
          const r = seekEl.getBoundingClientRect();
          const dur = getDur();
          if (dur <= 0 || r.width <= 0) {
            seekPreviewBox.style.display = "none";
            return;
          }
          const ratio = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
          seekPreviewBox.textContent = formatDurationSec(
            Math.floor(ratio * dur),
          );
          seekPreviewBox.style.left = `${Math.max(28, Math.min(window.innerWidth - 28, clientX))}px`;
          seekPreviewBox.style.top = `${r.top - 8}px`;
          seekPreviewBox.style.display = "block";
        };

        seekHitArea.addEventListener(
          "pointermove",
          (e) => updatePreview(e.clientX),
          { passive: true },
        );
        seekHitArea.addEventListener(
          "mousemove",
          (e) => updatePreview(e.clientX),
          { passive: true },
        );
        seekHitArea.addEventListener("pointerleave", () => {
          seekPreviewBox.style.display = "none";
        });
        seekHitArea.addEventListener("mouseleave", () => {
          seekPreviewBox.style.display = "none";
        });

        // 点击上下透明缓冲带时也能直接跳转
        seekHitArea.addEventListener("pointerdown", (e) => {
          if (e.target !== seekHitArea) return;
          e.stopPropagation();
          const r = seekEl.getBoundingClientRect();
          const dur = getDur();
          if (dur <= 0 || r.width <= 0) return;
          const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
          seekEl.value = String(Math.round(ratio * 1000));
          seekEl.dispatchEvent(new Event("input", { bubbles: true }));
          seekEl.dispatchEvent(new Event("change", { bubbles: true }));
        });
      }

      startVodDashPlayback(wrapper, vod, 0);
    }

    wrapper
      .querySelector(".bw-btn-vod-main")
      ?.addEventListener("click", (e) => {
        e.stopPropagation();
        setMainSlot(VOD_SLOT_ID, true);
      });

    wrapper
      .querySelector(".bw-btn-vod-audio")
      ?.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleVodAudioOnly();
      });

    wrapper
      .querySelector(".bw-btn-vod-mode")
      ?.addEventListener("click", (e) => {
        e.stopPropagation();
        destroyVodPlayerRuntime();
        state.vodUseEmbed = !state.vodUseEmbed;
        saveState();
        syncGridSlots();
      });

    wrapper
      .querySelector(".bw-btn-vod-close")
      ?.addEventListener("click", (e) => {
        e.stopPropagation();
        closeVodSideBySide();
      });

    return wrapper;
  }

  function updateVodTileVisual(vodTile) {
    if (!vodTile || !state.activeVod) return;
    const ao = Boolean(state.vodAudioOnly);
    const btnAudio = vodTile.querySelector(".bw-btn-vod-audio");
    if (btnAudio) {
      btnAudio.classList.toggle("active", ao);
      btnAudio.textContent = ao ? "恢复画面" : "纯音频";
    }
    const tipEl = vodTile.querySelector(".bw-vod-tip");
    const subEl = tipEl?.querySelector(".bw-tip-box");
    if (tipEl && subEl) {
      if (ao) {
        tipEl.style.display = "flex";
        subEl.textContent = `🎧 纯音频后台播放中 · ${state.activeVod.title}`;
      } else if (
        !vodPlayerRuntime ||
        vodPlayerRuntime.video?.readyState >= 2 ||
        state.vodUseEmbed
      ) {
        tipEl.style.display = "none";
      }
    }
  }

  //! 开播提醒引擎

  function playLiveAlertChime() {
    if (!state.notifySound) return;
    try {
      const ctx = ensureAudioContext();
      const now = ctx.currentTime;
      const notes = [1046.5, 1318.5];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);
        gain.gain.setValueAtTime(0.001, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.14 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.3);
      });
    } catch (_) { }
  }

  async function requestDesktopNotifyPermission() {
    if (!("Notification" in window)) {
      showToast("当前浏览器不支持系统桌面通知", true);
      return false;
    }
    if (Notification.permission === "granted") return true;
    if (Notification.permission === "denied") {
      showToast("浏览器已拦截通知权限，请在地址栏左侧允许通知", true);
      return false;
    }
    const perm = await Notification.requestPermission();
    return perm === "granted";
  }

  function showInAppLiveBanner(alertObj) {
    let stack = document.getElementById("bw-alert-stack");
    if (!stack) {
      stack = document.createElement("div");
      stack.id = "bw-alert-stack";
      document.body.appendChild(stack);
    }
    stack.classList.toggle("dock-left-side", state.sidebarDock === "right");

    const card = document.createElement("div");
    card.className = "bw-live-alert-card";
    card.innerHTML = `
      <img class="bw-alert-avatar" src="${formatAvatarUrl(alertObj.face)}" alt="" />
      <div class="bw-alert-body">
        <div class="bw-alert-top">
          <span class="bw-badge-live">刚刚开播</span>
          <span class="bw-alert-name">${escapeHtml(alertObj.uname)}</span>
          <span class="bw-alert-time">${formatTimeShort(alertObj.ts)}</span>
        </div>
        <div class="bw-alert-title" title="${escapeHtml(alertObj.title)}">${escapeHtml(alertObj.title || "正在直播")}</div>
        <div class="bw-alert-btns">
          <button type="button" class="bw-mini-btn active" data-alert-watch>立即观看</button>
          <button type="button" class="bw-mini-btn" data-alert-main>★ 主屏打开</button>
          <button type="button" class="bw-mini-btn" data-alert-dismiss>关闭</button>
        </div>
      </div>
    `;

    // 卡片本身作为键。自动关闭、手动关闭与被新卡片挤出共用同一任务。
    const closeCard = () => {
      if (card.classList.contains("hiding")) return;
      card.classList.add("hiding");
      pageTimers.after(card, 200, () => card.remove());
    };

    if (!alertObj.room_id) {
      card.querySelector("[data-alert-watch]").remove();
      card.querySelector("[data-alert-main]").remove();
    }
    card.querySelector("[data-alert-watch]")?.addEventListener("click", () => {
      alertObj.read = true;
      updateUnreadAlertBadge();
      addWatchingRoom(alertObj.room_id);
      closeCard();
    });

    card.querySelector("[data-alert-main]")?.addEventListener("click", () => {
      alertObj.read = true;
      updateUnreadAlertBadge();
      setMainRoom(alertObj.room_id, true);
      closeCard();
    });

    card.querySelector("[data-alert-dismiss]").addEventListener("click", () => {
      alertObj.read = true;
      updateUnreadAlertBadge();
      closeCard();
    });

    stack.appendChild(card);
    while (stack.children.length > 4) {
      pageTimers.cancel(stack.firstElementChild);
      stack.firstElementChild.remove();
    }

    pageTimers.after(card, 12000, closeCard);
    card.addEventListener("mouseenter", () => {
      if (!card.classList.contains("hiding")) pageTimers.cancel(card);
    });
    card.addEventListener("mouseleave", () => {
      if (!card.classList.contains("hiding")) pageTimers.after(card, 5000, closeCard);
    });
  }

  function triggerLiveStartAlert(roomObj, isTest = false) {
    const rid = Number(roomObj.room_id);
    const alertObj = {
      id: `${Date.now()}_${rid}`,
      room_id: rid,
      uid: Number(roomObj.uid || 0),
      uname: roomObj.uname || `主播 ${rid}`,
      face: roomObj.face || "",
      title: roomObj.title || "开播啦！",
      area_name: roomObj.area_name || "",
      ts: Date.now(),
      read: false,
    };

    if (!isTest) {
      liveAlertLogs.unshift(alertObj);
      if (liveAlertLogs.length > 50) liveAlertLogs.pop();
      updateUnreadAlertBadge();
    }

    playLiveAlertChime();
    showInAppLiveBanner(alertObj);

    if (
      state.notifyDesktop &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      try {
        const n = new Notification(`🔴 ${alertObj.uname} 开播了！`, {
          body: alertObj.title || "点击立即加入多画面导播台",
          icon: formatAvatarUrl(alertObj.face, 128),
          tag: `bwatch_live_${rid}`,
        });
        n.onclick = () => {
          window.focus();
          alertObj.read = true;
          updateUnreadAlertBadge();
          if (rid) addWatchingRoom(rid);
          n.close();
        };
      } catch (_) { }
    }

    if (state.activeTab === "rooms") renderSidebarContent();
  }

  function updateUnreadAlertBadge() {
    const unread = liveAlertLogs.filter((x) => !x.read).length;
    const badge = document.getElementById("bw-nav-alert-badge");
    if (badge) {
      badge.style.display = unread > 0 ? "inline-block" : "none";
      badge.textContent = unread > 9 ? "9+" : String(unread);
    }
  }

  function notifyOffline(msg) {
    showToast(msg);

    if (state.notifySound && typeof playLiveAlertChime === "function") {
      try {
        playLiveAlertChime();
      } catch (_) { }
    }

    if (state.notifyDesktop) {
      try {
        if (typeof GM_notification === "function") {
          GM_notification({
            title: "BWatch 下播提醒",
            text: msg,
            timeout: 5000,
          });
        } else if (
          typeof Notification !== "undefined" &&
          Notification.permission === "granted"
        ) {
          new Notification("BWatch 下播提醒", { body: msg });
        }
      } catch (_) { }
    }
  }

  function showOfflineTile(rid) {
    const inst = activeInstances.get(rid);
    if (inst) {
      inst.reconnectAttempts = 0;
      inst.isHandlingDisconnect = false;
      if (inst.tipEl && inst.subEl) {
        inst.tipEl.style.display = "flex";
        inst.subEl.textContent = "主播已下播";
      }
    }
  }

  function startLiveMonitorLoop() {
    restartMonitor(pageTimers, state.notifyIntervalSec,
      () => checkLiveStatusChanges(!baselineReady()),
      () => checkLiveStatusChanges(false));
  }

  //! 播放器实例管理（断流重连上限见 MAX_RECONNECT_ATTEMPTS）

  function destroyMediaEngine(instRecord) {
    if (!instRecord) return;
    resetRoomMix(instRecord);
    instRecord.timers.cancel("hlsStall");
    if (instRecord.player) {
      const p = instRecord.player;
      instRecord.player = null;
      try { p.pause(); } catch (_) { }
      try { p.unload(); } catch (_) { }
      try { p.detachMediaElement(); } catch (_) { }
      try { p.destroy(); } catch (_) { }
    }
    if (instRecord.hls) {
      const h = instRecord.hls;
      instRecord.hls = null;
      try { h.destroy(); } catch (_) { }
    }
    if (instRecord.video) {
      try {
        instRecord.video.pause();
        instRecord.video.srcObject = null;
        instRecord.video.removeAttribute("src");
        instRecord.video.load();
      } catch (_) { }
    }
  }

  function destroyPlayerInstance(roomId, closeWs = true) {
    const rid = Number(roomId);
    const inst = activeInstances.get(rid);
    if (!inst) return;
    inst.loadSeq = (inst.loadSeq || 0) + 1;

    inst.timers.clearAll();
    destroyMediaEngine(inst);
    if (inst.hasWebAudio) {
      for (const node of Object.values(inst.video._bwAudioChain)) node.disconnect();
    }
    if (closeWs) disconnectRoomDanmaku(inst);
    if (inst.wrapper && inst.wrapper.parentNode) {
      inst.wrapper.parentNode.removeChild(inst.wrapper);
    }
    activeInstances.delete(rid);
    if (Number(state.priorityRoom) === rid) {
      state.priorityRoom = "";
      saveState();
    }
    syncMixTimer();
  }

  async function handleStreamDisconnectOrError(roomId, reasonText) {
    const rid = Number(roomId);
    const instRecord = activeInstances.get(rid);
    if (!instRecord || instRecord.isHandlingDisconnect) return;
    instRecord.isHandlingDisconnect = true;
    // 先核对是否下播，避免立即补位定时器抢先执行。
    markInterrupted(rid, false, true);
    const startSeq = instRecord.loadSeq || 0;

    instRecord.timers.cancel("watchdog");

    try {
      try {
        const info = await fetchRoomInfo(rid);
        if (activeInstances.get(rid) !== instRecord || (instRecord.loadSeq || 0) !== startSeq ||
            !instRecord.isHandlingDisconnect) return;
        if (isOffline(info)) {
          handleWatchedRoomOffline(rid, info);
          return;
        }
      } catch (_) { }

      const curInst = activeInstances.get(rid);
      if (curInst !== instRecord || (curInst.loadSeq || 0) !== startSeq || !curInst.isHandlingDisconnect) return;
      const pending = interruptions.get(rid);
      if (pending) scheduleReplacement(rid, pending);

      curInst.reconnectAttempts = Number(curInst.reconnectAttempts || 0) + 1;
      const attempt = curInst.reconnectAttempts;

      const MAX_RECONNECT_ATTEMPTS = 5;
      if (attempt > MAX_RECONNECT_ATTEMPTS) {
        curInst.isHandlingDisconnect = false;
        curInst.statusText = "重连失败";
        if (curInst.tipEl && curInst.subEl) {
          curInst.tipEl.style.display = "flex";
          curInst.subEl.innerHTML = `
            <div>${escapeHtml(reasonText)}，已连续重连 ${MAX_RECONNECT_ATTEMPTS} 次失败</div>
            <div style="margin-top:8px;">
              <button type="button" class="bw-mini-btn active bw-btn-retry-live">立即重连</button>
            </div>
          `;
          curInst.subEl.querySelector(".bw-btn-retry-live")?.addEventListener("click", (e) => {
            e.stopPropagation();
            curInst.reconnectAttempts = 0;
            curInst.isHandlingDisconnect = false;
            loadStreamIntoInstance(rid, true, 0);
          });
        }
        return;
      }

      const lines = curInst.streamInfo?.lines || [];
      let switchHint = "正在刷新重连";
      if (lines.length > 1) {
        const sPref = getStreamPref(rid);
        const rawIdx = Number(sPref.lineIdx);
        const curIdx = Number.isFinite(rawIdx) && rawIdx >= 0 ? rawIdx : 0;
        const nextIdx = (curIdx + 1) % lines.length;
        sPref.lineIdx = nextIdx;
        saveState();
        const nextLabel = lines[nextIdx]?.label || `线路 ${nextIdx + 1}`;
        switchHint = `正在自动切换至 [${nextLabel}] 并刷新`;
      }

      if (curInst.tipEl && curInst.subEl) {
        curInst.tipEl.style.display = "flex";
        curInst.subEl.textContent = `${reasonText}，${switchHint} (第 ${attempt} 次)…`;
      }

      const backoffMs =
        attempt <= 3 ? 1200 * attempt : Math.min(8000, 1500 * attempt);
      if (!await curInst.timers.wait("backoff", backoffMs)) return;

      const afterSleepInst = activeInstances.get(rid);
      if (afterSleepInst !== instRecord || (afterSleepInst.loadSeq || 0) !== startSeq ||
          !afterSleepInst.isHandlingDisconnect) return;

      afterSleepInst.isHandlingDisconnect = false;
      await loadStreamIntoInstance(rid, true, 0);
    } catch (_) {
      const errInst = activeInstances.get(rid);
      if (errInst && (errInst.loadSeq || 0) === startSeq) {
        errInst.isHandlingDisconnect = false;
      }
    }
  }

  async function startHlsPlayback(
    videoEl,
    streamUrl,
    activeLineLabel,
    centerEl,
    subEl,
    instRecord,
  ) {
    const sequence = instRecord.loadSeq;
    destroyMediaEngine(instRecord);
    const HlsLib = await loadExternalLib(
      "Hls",
      "https://cdn.jsdelivr.net/npm/hls.js@1.5.15/dist/hls.min.js",
    );
    // 等待库加载期间可能换过线路，旧请求不能给新播放器绑定卡顿恢复任务。
    if (activeInstances.get(instRecord.roomId) !== instRecord || instRecord.loadSeq !== sequence) return;
    if (HlsLib && HlsLib.isSupported()) {
      const hls = new HlsLib({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 12,
        maxBufferLength: 20,
        maxMaxBufferLength: 36,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 6,
        manifestLoadingTimeOut: 10000,
        manifestLoadingMaxRetry: 4,
        fragLoadingTimeOut: 12000,
        fragLoadingMaxRetry: 6,
        fragLoadingRetryDelay: 500,
        xhrSetup: (xhr) => {
          xhr.withCredentials = false;
        },
      });
      instRecord.hls = hls;

      const clearStallTimer = () => instRecord.timers.cancel("hlsStall");
      const onWaiting = () => {
        instRecord.timers.after("hlsStall", 1800, () => {
          if (!videoEl || instRecord.hls !== hls) return;
          if (
            Number.isFinite(hls.liveSyncPosition) &&
            hls.liveSyncPosition > 0
          ) {
            try {
              videoEl.currentTime = hls.liveSyncPosition;
              videoEl.play().catch(() => { });
            } catch (_) { }
          }
        });
      };

      const onPlaying = () => {
        clearStallTimer();
        if (centerEl && centerEl.dataset.autoplayBlocked !== "1") {
          centerEl.style.display = isRoomAudioOnly(instRecord.roomId)
            ? "flex"
            : "none";
        }
      };

      videoEl.addEventListener("waiting", onWaiting);
      videoEl.addEventListener("playing", onPlaying);

      hls.on(HlsLib.Events.DESTROYING, () => {
        clearStallTimer();
        videoEl.removeEventListener("waiting", onWaiting);
        videoEl.removeEventListener("playing", onPlaying);
      });

      hls.on(HlsLib.Events.ERROR, (_event, data) => {
        if (!data || instRecord.hls !== hls) return;

        if (
          data.details === HlsLib.ErrorDetails.FRAG_LOAD_ERROR ||
          data.details === HlsLib.ErrorDetails.FRAG_LOAD_TIMEOUT
        ) {
          try {
            hls.startLoad();
          } catch (_) { }
          return;
        }

        if (data.fatal) {
          clearStallTimer();
          if (data.type === HlsLib.ErrorTypes.NETWORK_ERROR) {
            try {
              hls.startLoad();
              return;
            } catch (_) { }
          } else if (data.type === HlsLib.ErrorTypes.MEDIA_ERROR) {
            try {
              hls.recoverMediaError();
              return;
            } catch (_) { }
          }

          instRecord.statusText = "线路异常";
          try {
            hls.destroy();
          } catch (_) { }
          if (instRecord.hls === hls) instRecord.hls = null;
          handleStreamDisconnectOrError(
            instRecord.roomId,
            `[HLS · ${activeLineLabel}] 拉流中断 (${data.details || data.type})`,
          );
        }
      });

      hls.loadSource(streamUrl);
      hls.attachMedia(videoEl);
    } else if (videoEl.canPlayType("application/vnd.apple.mpegurl")) {
      videoEl.src = streamUrl;
    } else {
      throw new Error("当前浏览器不支持 HLS 播放");
    }
  }

  function createTileWrapper(roomId) {
    const rid = Number(roomId);
    const saved = state.savedRooms.find((r) => Number(r.room_id) === rid);
    const title = saved?.title || `直播间 ${rid}`;
    const uname = saved?.uname || "";
    const isNotified = saved ? Boolean(saved.notify) : true;

    const wrapper = document.createElement("div");
    wrapper.className = "bw-tile";
    wrapper.dataset.roomId = String(rid);

    wrapper.innerHTML = `
      <video playsinline autoplay></video>
      <div class="bw-tile-tip" style="display:none;"><div class="bw-tip-box"></div></div>
      <div class="bw-tile-hud">
        <div class="bw-tile-top">
          <div class="bw-tile-meta">
            <button class="bw-hud-btn bw-btn-main" title="设为主看大屏">★ 主屏</button>
            <button class="bw-hud-btn bw-btn-notify ${isNotified ? "active" : ""}" title="开播提醒开关">🔔</button>
            <span class="bw-tile-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
            <span class="bw-tile-up">${escapeHtml(uname)}</span>
          </div>
          <div class="bw-tile-actions">
            <select class="bw-hud-select bw-sel-qn" title="切换清晰度"></select>
            <select class="bw-hud-select bw-sel-line" title="切换CDN线路"></select>
            <button class="bw-hud-btn bw-btn-audio" title="切换纯音频/画面">纯音频</button>
            <button class="bw-hud-btn bw-btn-mute" title="静音/取消静音">🔊</button>
            <button class="bw-hud-btn danger bw-btn-close" title="移出画面">✕</button>
          </div>
        </div>
      </div>
    `;

    const video = wrapper.querySelector("video");
    const tipEl = wrapper.querySelector(".bw-tile-tip");
    const subEl = tipEl.querySelector(".bw-tip-box");
    const btnMain = wrapper.querySelector(".bw-btn-main");
    const btnNotify = wrapper.querySelector(".bw-btn-notify");
    const selQn = wrapper.querySelector(".bw-sel-qn");
    const selLine = wrapper.querySelector(".bw-sel-line");
    const btnAudio = wrapper.querySelector(".bw-btn-audio");
    const btnMute = wrapper.querySelector(".bw-btn-mute");
    const btnClose = wrapper.querySelector(".bw-btn-close");
    btnMute.textContent = getAudioPref(rid).muted ? "🔇" : "🔊";

    video.addEventListener("loadedmetadata", () => {
      if (activeInstances.get(rid)?.video === video) applyRoomAudioState(rid);
    });
    video.addEventListener("playing", () => {
      const inst = activeInstances.get(rid);
      if (inst?.video === video) {
        clearInterruption(rid);
        updateTileAudioOnlyVisual(rid);
        inst.reconnectAttempts = 0;
        inst.isHandlingDisconnect = false;
      }
    });

    wrapper.addEventListener("click", () => {
      const changed = Number(state.focusedRoomId) !== rid;
      state.focusedRoomId = rid;
      focus.audioFocus = rid;
      saveState();
      if (state.activeTab === "danmaku") {
        if (changed && state.dmScope === "current") {
          renderSidebarContent();
        } else {
          renderDanmakuHeaderOnly();
        }
      }
    });

    btnMain.addEventListener("click", (e) => {
      e.stopPropagation();
      setMainRoom(rid, true);
    });

    btnNotify.addEventListener("click", async (e) => {
      e.stopPropagation();
      let target = state.savedRooms.find((r) => Number(r.room_id) === rid);
      if (!target) {
        try {
          target = await fetchRoomInfo(rid);
          state.savedRooms.unshift(target);
          state.savedRooms = normalizeSavedRooms(state.savedRooms);
        } catch (err) {
          return showToast(err.message || "操作失败", true);
        }
      }
      target.notify = !target.notify;
      saveState();
      btnNotify.classList.toggle("active", target.notify);
      showToast(
        target.notify
          ? `已开启 ${target.uname} 开播提醒`
          : `已关闭 ${target.uname} 开播提醒`,
      );
      if (state.activeTab === "rooms") renderSidebarContent();
    });

    selQn.addEventListener("change", (e) => {
      e.stopPropagation();
      const sPref = getStreamPref(rid);
      sPref.qn = Number(selQn.value);
      saveState();
      loadStreamIntoInstance(rid, true, 0);
    });

    selLine.addEventListener("change", (e) => {
      e.stopPropagation();
      const sPref = getStreamPref(rid);
      sPref.lineIdx = Number(selLine.value);
      saveState();
      loadStreamIntoInstance(rid, true, 0);
    });

    btnAudio.addEventListener("click", (e) => {
      e.stopPropagation();
      const sPref = getStreamPref(rid);
      sPref.audioOnly = !isRoomAudioOnly(rid);
      saveState();
      syncGridSlots();
      if (
        state.activeTab === "layout" ||
        state.activeTab === "mixer" ||
        (state.activeTab === "rooms" && state.roomSubTab === "quick")
      ) {
        renderSidebarContent();
      }
    });

    btnMute.addEventListener("click", (e) => {
      e.stopPropagation();
      const aPref = getAudioPref(rid);
      aPref.muted = !aPref.muted;
      saveState();
      applyRoomAudioState(rid);
      btnMute.textContent = aPref.muted ? "🔇" : "🔊";
      if (
        state.activeTab === "mixer" ||
        (state.activeTab === "rooms" && state.roomSubTab === "quick")
      ) {
        renderSidebarContent();
      }
    });

    btnClose.addEventListener("click", (e) => {
      e.stopPropagation();
      removeWatchingRoom(rid);
    });

    return {
      wrapper,
      video,
      tipEl,
      subEl,
      btnMain,
      btnNotify,
      selQn,
      selLine,
      btnAudio,
      btnMute,
    };
  }

  async function loadStreamIntoInstance(
    roomId,
    forceReload = false,
    delayMs = 0,
  ) {
    const rid = Number(roomId);
    const instRecord = activeInstances.get(rid);
    if (!instRecord) return;

    const sPref = getStreamPref(rid);
    const targetQn = Number(sPref.qn || state.defaultQn || 10000);
    const roomAudioOnly = isRoomAudioOnly(rid);
    const requestKey = `${targetQn}_${roomAudioOnly ? 1 : 0}`;

    if (
      !forceReload &&
      instRecord.loadedQn === targetQn &&
      instRecord.loadedAudioOnly === roomAudioOnly &&
      (instRecord.player || instRecord.hls)
    ) {
      return;
    }

    if (instRecord.isLoadingStream && instRecord.inFlightKey === requestKey) {
      return;
    }

    const loadSeq = (instRecord.loadSeq = (instRecord.loadSeq || 0) + 1);
    instRecord.isLoadingStream = true;
    instRecord.inFlightAudioOnly = roomAudioOnly;
    instRecord.inFlightKey = requestKey;
    instRecord.loadedQn = null;
    instRecord.loadedAudioOnly = null;
    instRecord.isHandlingDisconnect = false;

    // 切流只撤销媒体任务，弹幕连接随房间而非画质变化。
    instRecord.timers.cancel("backoff");
    instRecord.timers.cancel("stream");
    instRecord.timers.cancel("watchdog");

    // 切流前立即卸载旧引擎，释放 <video> 上的旧 MediaSource
    destroyMediaEngine(instRecord);

    const { video: videoEl, tipEl: centerEl, subEl } = instRecord;
    centerEl.dataset.autoplayBlocked = "0";
    centerEl.style.display = "flex";
    subEl.textContent = "正在连接直播流…";

    try {
      if (delayMs > 0) {
        if (!await instRecord.timers.wait("stream", delayMs)) return;
        if (!activeInstances.has(rid) || instRecord.loadSeq !== loadSeq) return;
      }

      const streamInfo = await fetchPlayStream(rid, targetQn, state);
      if (!activeInstances.has(rid) || instRecord.loadSeq !== loadSeq) return;

      instRecord.loadedQn = streamInfo.currentQn;
      instRecord.loadedAudioOnly = roomAudioOnly;
      instRecord.streamInfo = streamInfo;

      instRecord.selQn.innerHTML = streamInfo.acceptQn
        .map(
          (q) =>
            `<option value="${q}" ${q === streamInfo.currentQn ? "selected" : ""}>${QN_LABELS[q] || q}</option>`,
        )
        .join("");

      const lineIdx =
        sPref.lineIdx >= 0 && sPref.lineIdx < streamInfo.lines.length
          ? sPref.lineIdx
          : 0;
      instRecord.selLine.innerHTML = streamInfo.lines
        .map(
          (l, idx) =>
            `<option value="${idx}" ${idx === lineIdx ? "selected" : ""}>${escapeHtml(l.label)}</option>`,
        )
        .join("");

      if (state.activeTab === "rooms" && state.roomSubTab === "quick") {
        renderSidebarContent();
      }

      const chosenLine = streamInfo.lines[lineIdx];
      const activeLineLabel = chosenLine.label;
      let currentFormatTag =
        `${streamInfo.proto}/${streamInfo.fmtName}`.toUpperCase();

      applyRoomAudioState(rid);

      const startStreamWatchdog = () => {
        let lastTime = Number(videoEl.currentTime) || 0;
        let stalledSec = 0;
        let healthySec = 0;

        instRecord.timers.every("watchdog", 2000, async () => {
          const curInst = activeInstances.get(rid);
          if (
            !curInst ||
            curInst !== instRecord ||
            curInst.loadSeq !== loadSeq
          ) {
            instRecord.timers.cancel("watchdog");
            return;
          }
          if (curInst.isHandlingDisconnect || curInst.isLoadingStream) return;
          if (
            centerEl.dataset.autoplayBlocked === "1" ||
            videoEl.paused ||
            (document.hidden && getAudioPref(rid).muted)
          ) {
            stalledSec = 0;
            return;
          }

          const curTime = Number(videoEl.currentTime) || 0;
          if (curTime > lastTime + 0.05) {
            lastTime = curTime;
            stalledSec = 0;
            healthySec += 2;
            if (healthySec >= 6 && curInst.reconnectAttempts > 0) {
              curInst.reconnectAttempts = 0;
            }
            return;
          }

          healthySec = 0;
          stalledSec += 2;
          const timeoutSec = curTime <= 0 ? 12 : 6;
          if (stalledSec >= timeoutSec) {
            curInst.timers.cancel("watchdog");
            curInst.statusText = "画面卡顿";
            await handleStreamDisconnectOrError(
              rid,
              `[${currentFormatTag} · ${activeLineLabel}] ${curTime <= 0 ? "连接超时" : "画面卡顿停滞"}`,
            );
          }
        });
      };

      if (streamInfo.proto === "http_stream") {
        const MpegtsLib = await loadExternalLib(
          "mpegts",
          "https://cdn.jsdelivr.net/npm/mpegts.js@1.7.3/dist/mpegts.min.js",
        );
        if (!activeInstances.has(rid) || instRecord.loadSeq !== loadSeq) return;

        const player = MpegtsLib.createPlayer(
          {
            type: streamInfo.fmtName === "fmp4" ? "mp4" : "flv",
            isLive: true,
            url: chosenLine.url,
            hasVideo: !roomAudioOnly,
            hasAudio: true,
          },
          {
            enableWorker: true,
            enableStashBuffer: true,
            stashInitialSize: 256 * 1024,
            lazyLoad: false,
            liveBufferLatencyChasing: false,
            autoCleanupSourceBuffer: true,
            autoCleanupMaxBackwardDuration: 20,
            autoCleanupMinBackwardDuration: 10,
          },
        );

        let fellBackToHls = false;
        player.on(
          MpegtsLib.Events.ERROR,
          async (errType, errDetail, errInfo) => {
            if (!activeInstances.has(rid) || instRecord.loadSeq !== loadSeq)
              return;
            if (
              !fellBackToHls &&
              errDetail === "FormatUnsupported" &&
              streamInfo.fallbackHlsUrl
            ) {
              fellBackToHls = true;
              currentFormatTag = "HLS/FALLBACK";
              subEl.textContent = `FLV 不兼容，正自动切换至 HLS 模式 [${activeLineLabel}]...`;
              await startHlsPlayback(
                videoEl,
                streamInfo.fallbackHlsUrl,
                activeLineLabel,
                centerEl,
                subEl,
                instRecord,
              );
              if (activeInstances.get(rid) !== instRecord || instRecord.loadSeq !== loadSeq) return;
              videoEl.play().catch(() => { });
              return;
            }

            instRecord.statusText = "线路异常";
            const codeMsg = errInfo?.code ? ` (${errInfo.code})` : "";
            await handleStreamDisconnectOrError(
              rid,
              `[${currentFormatTag} · ${activeLineLabel}] 拉流中断: ${errDetail || errType}${codeMsg}`,
            );
          },
        );

        instRecord.player = player;
        player.attachMediaElement(videoEl);
        player.load();
      } else {
        await startHlsPlayback(
          videoEl,
          chosenLine.url,
          activeLineLabel,
          centerEl,
          subEl,
          instRecord,
        );
      }

      if (activeInstances.get(rid) !== instRecord || instRecord.loadSeq !== loadSeq) return;
      startStreamWatchdog();

      await videoEl.play().catch((err) => {
        if (err && err.name === "NotAllowedError") {
          centerEl.dataset.autoplayBlocked = "1";
          centerEl.style.display = "flex";
          subEl.textContent = "点击页面任意处恢复音频播放";
        } else if (err && err.name !== "AbortError") {
          console.warn(`[BWatch] 房间 ${roomId} 播放启动异常:`, err);
        }
      });

      if (centerEl.dataset.autoplayBlocked !== "1") {
        updateTileAudioOnlyVisual(rid);
      }

    } catch (err) {
      if (!activeInstances.has(rid) || instRecord.loadSeq !== loadSeq) return;
      instRecord.statusText = "线路不可用";
      // 本次加载已失败，先释放同一线路的请求标记，避免挡住重试。
      instRecord.isLoadingStream = false;
      await handleStreamDisconnectOrError(rid, `加载失败: ${err.message}`);
    } finally {
      if (instRecord.loadSeq === loadSeq) {
        instRecord.isLoadingStream = false;
        instRecord.inFlightKey = "";
      }
    }
  }

  function updateTileAudioOnlyVisual(rid) {
    const inst = activeInstances.get(Number(rid));
    if (!inst) return;
    const audioOnly = isRoomAudioOnly(rid);
    inst.btnAudio.classList.toggle("active", audioOnly);
    inst.btnAudio.textContent = audioOnly ? "恢复画面" : "纯音频";

    if (inst.tipEl.dataset.autoplayBlocked === "1" || interruptions.has(Number(rid))) return;

    if (audioOnly) {
      const saved = state.savedRooms.find(
        (r) => Number(r.room_id) === Number(rid),
      );
      inst.tipEl.style.display = "flex";
      inst.subEl.textContent = `🎧 纯音频后台监听中 · ${saved?.uname || rid}`;
    } else {
      inst.tipEl.style.display = "none";
    }
  }

  //! 同步播放资源和画面。由正常观看操作与场景切换共用。
  function syncRoomPlayers() {
    const watchSet = new Set(state.watchingIds.map(Number));
    for (const id of interruptions.keys()) if (!watchSet.has(id)) clearInterruption(id);
    if (state.priorityRoom === "multi") {
      state.priorityIds = state.priorityIds.filter(id => id === VOD_SLOT_ID ? hasActiveVod() && !state.vodUseEmbed : watchSet.has(id));
      if (state.priorityIds.length < 2) state.priorityRoom = String(state.priorityIds[0] || "");
    }
    for (const rid of [...activeInstances.keys()]) {
      if (!watchSet.has(rid)) {
        destroyPlayerInstance(rid, true);
      }
    }

    let newSpawnIndex = 0;
    for (const rid of state.watchingIds) {
      const id = Number(rid);
      if (!activeInstances.has(id)) {
        const ui = createTileWrapper(id);
        activeInstances.set(
          id,
          Object.assign(
            { roomId: id, timers: createTimers(), reconnectAttempts: 0, isHandlingDisconnect: false },
            ui,
          ),
        );
        const streamDelay = newSpawnIndex * 350;
        const wsDelay = 800 + newSpawnIndex * 400;
        newSpawnIndex++;
        loadStreamIntoInstance(id, false, streamDelay);
        connectRoomDanmakuWs(id, wsDelay);
      }
      updateTileAudioOnlyVisual(id);
    }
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
