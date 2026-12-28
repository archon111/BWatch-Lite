// 只在导播测试中插入 src/main.js 的挂载点，阻止自动轮询和真实拉流。
const restartChecks = startLiveMonitorLoop;
startLiveMonitorLoop = () => {};
live.loadStreamIntoInstance = id => {
  const item = activeInstances.get(id);
  item.loadedAudioOnly = isRoomAudioOnly(id);
  item.loads = (item.loads || 0) + 1;
  Object.defineProperty(item.video, "readyState", { value: 3, configurable: true });
};
window.app = {state, director, activeInstances, interruptions, markInterrupted,
  restartChecks, showInAppLiveBanner, saveState, syncMixTimer, startHlsPlayback: live.startHlsPlayback,
  checkBalance() {
    // 混音面板关闭时也会采样。使用离线上下文，避免发出声音。
    const ctx = new OfflineAudioContext(2, 2048, 44100);
    const source = {gainNode:ctx.createGain(), autoGain:ctx.createGain(), video:{readyState:3}};
    const previous = activeInstances.get(1), clock = ensureAudioContext(), auto = state.autoLevel;
    try {
      Object.defineProperty(clock, "state", {value:"running", configurable:true});
      activeInstances.set(1, source);
      state.autoLevel = true;
      updateMixer();
      if (source.mixTap?.readDb() !== -Infinity) return false;
      source.video.paused = true;
      updateMixer();
      return source.mixTap === null;
    } finally {
      activeInstances.set(1, previous);
      delete clock.state;
      state.autoLevel = auto;
    }
  },
  clearInterruption, addWatchingRoom, removeWatchingRoom, syncGridSlots,
  handleStreamDisconnectOrError: live.handleStreamDisconnectOrError, handleWatchedRoomOffline, checkLiveStatusChanges,
  renderSidebarContent, directorBoxes: getStageBoxes};
