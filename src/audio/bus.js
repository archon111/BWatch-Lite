//! src/audio/bus.js · 所有可处理的媒体共用一条总线，限幅开关只改变总线内部的连接。
export function createBus(state) {
  let mixBus = null;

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

  return { getMixBus, routeMixBus, currentBus: () => mixBus };
}
