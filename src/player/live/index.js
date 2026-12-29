import { disconnectAudioChain } from "../../audio/levels.js";
import { createTimers } from "../../timers.js";
import { loadExternalLib } from "../libraries.js";
import { destroyMediaEngine } from "./engine.js";
import { createLiveTiles } from "./tiles.js";
import { createReconnect } from "./reconnect.js";
import { createHls } from "./hls.js";
import { createLiveStream } from "./stream.js";

//! src/player/live/index.js · 播放器实例管理（断流重连上限见 MAX_RECONNECT_ATTEMPTS）
export function createLivePlayer({
  state, sources, audio, focus, QN_LABELS, saveState, showToast, fetchRoomInfo, fetchPlayStream,
  interruptions, clearInterruption, markInterrupted, scheduleReplacement, handleWatchedRoomOffline,
  connectRoomDanmakuWs, disconnectRoomDanmaku, renderSidebarContent, renderDanmakuHeaderOnly,
  setMainRoom, syncGridSlots, removeWatchingRoom,
}) {
  const { activeInstances, getStreamPref, isRoomAudioOnly } = sources;
  const { applyRoomAudioState, syncMixTimer } = audio;
  // 重试、卡片换线、上下屏都通过同一个加载入口。
  const loadStreamIntoInstance = (...args) => live.loadStreamIntoInstance(...args);
  const { createTileWrapper, updateTileAudioOnlyVisual, showOfflineTile, showPlayingTile } = createLiveTiles({
    state, sources, focus, interruptions, clearInterruption, fetchRoomInfo, showToast, saveState,
    applyRoomAudioState, renderSidebarContent, renderDanmakuHeaderOnly, setMainRoom,
    loadStreamIntoInstance, syncGridSlots, removeWatchingRoom,
  });
  const handleStreamDisconnectOrError = createReconnect({
    activeInstances, interruptions, markInterrupted, scheduleReplacement, handleWatchedRoomOffline,
    fetchRoomInfo, getStreamPref, saveState, loadStreamIntoInstance,
    onRecovered: showPlayingTile,
  });
  const startHlsPlayback = createHls({
    activeInstances, loadExternalLib, isRoomAudioOnly, handleStreamDisconnectOrError,
  });
  const live = {
    syncRoomPlayers, showOfflineTile, handleStreamDisconnectOrError, startHlsPlayback,
    loadStreamIntoInstance: createLiveStream({
      state, sources, QN_LABELS, fetchPlayStream, loadExternalLib, startHlsPlayback, applyRoomAudioState,
      handleStreamDisconnectOrError, renderSidebarContent, updateTileAudioOnlyVisual,
    }),
  };

  function destroyPlayerInstance(roomId, closeWs = true) {
    const rid = Number(roomId);
    const inst = activeInstances.get(rid);
    if (!inst) return;
    inst.loadSeq = (inst.loadSeq || 0) + 1;

    inst.timers.clearAll();
    destroyMediaEngine(inst);
    disconnectAudioChain(inst.video);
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

  //! 同步播放资源和画面。由正常观看操作与场景切换共用。
  function syncRoomPlayers() {
    const watchSet = new Set(state.watchingIds.map(Number));
    for (const id of interruptions.keys()) if (!watchSet.has(id)) clearInterruption(id);
    if (state.priorityRoom === "multi") {
      state.priorityIds = state.priorityIds.filter(sources.canMix);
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

  return live;
}
