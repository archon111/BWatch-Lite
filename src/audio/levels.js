//! src/audio/levels.js · 采样与增益复位。混音器和面板各自持有并释放自己的采样器。
export function setMixDb(node, db, attack, release) {
  const value = 10 ** (db / 20);
  const now = node.context.currentTime;
  const current = node.gain.value;
  node.gain.cancelScheduledValues(now);
  node.gain.setTargetAtTime(value, now, value < current ? attack : release);
}

// 旁路采样，不串入播放链。分开测量左右声道，避免反相抵消。
export function createLevelTap(node) {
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

export function resetLevel(inst) {
  inst.levelPower = 0;
  if (inst.autoGain) setMixDb(inst.autoGain, 0, 0.08, 0.2);
}

export function resetRoomMix(inst) {
  inst.mixTap?.close();
  inst.mixTap = null;
  resetLevel(inst);
  inst.holdUntil = 0;
  inst.duckDepth = 0;
  if (inst.duckGain) setMixDb(inst.duckGain, 0, 0.04, 0.25);
}

// 只在彻底移除媒体元素时断开。换画质复用元素时仅调用 resetRoomMix。
export function disconnectAudioChain(video) {
  if (!video?._bwAudioChain) return;
  for (const node of Object.values(video._bwAudioChain)) node.disconnect();
}
