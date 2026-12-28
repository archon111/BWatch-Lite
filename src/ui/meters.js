import { mixKey } from "../layout/slots.js";
import { isMixPlaying } from "../audio/mixer.js";

// 读取均衡节点的实际增益。输入与输出的差值还包含手动增益、压缩和避让。
function updateGainBadge(badge, gain) {
  let text = "", direction = "";
  if (Number.isFinite(gain) && gain > 0) {
    const db = 20 * Math.log10(gain);
    const amount = Math.abs(db).toFixed(1);
    if (amount === "0.0") {
      text = "无补偿 0.0 dB";
    } else if (db > 0) {
      text = `自动调高 +${amount} dB`;
      direction = "up";
    } else {
      text = `自动调低 −${amount} dB`;
      direction = "down";
    }
  }
  if (badge.textContent === text) return;
  badge.textContent = text;
  badge.dataset.direction = direction;
}

//! src/ui/meters.js · 混音面板只读电平，关闭或隐藏面板时释放采样节点。
export function createMeters({
  state, pageTimers, getAudioPref, mixSource, priorityIds, isDuckExempt,
  applyRoomAudioState, createLevelTap, currentBus, currentTime,
}) {
  let stopMixerMeters = null;

  function startMixerMeters(container) {
    stopMixerMeters?.();
    if (state.activeTab !== "mixer" || state.sidebarCollapsed || document.hidden) return;
    const cards = Array.from(container.querySelectorAll("[data-mix-meter]"), (panel) => {
      const rid = mixKey(panel.dataset.mixMeter);
      applyRoomAudioState(rid);
      return {
        rid,
        info: panel.querySelector(".bw-audio-info"),
        mix: panel.querySelector(".bw-mix-info"),
        badge: panel.querySelector(".bw-gain-badge"),
        priority: panel.querySelector(".bw-priority-info"),
        rows: Array.from(panel.querySelectorAll(".bw-level"), (row) => ({
          bar: row.querySelector("i"), text: row.querySelector("output"),
        })),
      };
    });
    if (!cards.length) return;
    const busInfo = container.querySelector(".bw-bus-info");
    let busTap;
    const release = (card) => {
      card.taps?.forEach((tap) => tap.close());
      card.taps = null;
    };
    function update() {
      const mixBus = currentBus();
      if (busInfo && mixBus && state.busLimit) {
        if (!busTap) busTap = createLevelTap(mixBus.output);
        const db = busTap.readDb();
        const reduction = Math.abs(mixBus.limiter.reduction);
        const status = `总输出 ${db < -60 ? "< −60" : db.toFixed(1)} dBFS · 压缩衰减 ${reduction.toFixed(1)} dB`;
        if (busInfo.textContent !== status) busInfo.textContent = status;
      }
      for (const card of cards) {
        const inst = mixSource(card.rid);
        const video = inst?.video;
        const chain = video?._bwAudioChain;
        if (card.chain !== chain) {
          release(card);
          card.chain = chain;
          if (chain) card.taps = [createLevelTap(chain.sourceNode), createLevelTap(chain.pannerNode)];
        }
        const ready = video && video.readyState >= 1;
        const running = chain?.gainNode.context.state === "running";
        let status;
        if (!ready) status = "等待音频";
        else if (!chain && !(video.currentSrc || video.src).startsWith("blob:")) {
          status = `原生音量 ×${(video.muted ? 0 : video.volume).toFixed(2)} · 上限 100% · 不支持增强和总线处理`;
        } else if (!running) status = "音频未就绪 · 点击页面启用";
        else {
          const gain = chain.gainNode.gain.value;
          const reduction = Math.abs(chain.compressorNode.reduction);
          status = `Web Audio · 增益 ×${gain.toFixed(2)} · 压缩衰减 ${reduction.toFixed(1)} dB`;
        }
        card.info.classList.toggle("limited", ready && !running);
        if (card.info.textContent !== status) card.info.textContent = status;
        const pref = running && state.autoLevel ? getAudioPref(card.rid) : null;
        const balancing = pref && !pref.skipLevel && isMixPlaying(video, pref);
        updateGainBadge(card.badge, balancing ? chain.autoGain.gain.value : null);
        let priority = "";
        if (running && state.priorityRoom) {
          if (priorityIds().includes(card.rid)) {
            priority = inst.holdUntil > currentTime() ? "优先发声中" : "优先音源";
          } else if (isDuckExempt(card.rid)) {
            priority = "免避让";
          } else {
            const db = 20 * Math.log10(chain.duckGain.gain.value);
            if (db < -0.1) priority = `避让 ${db.toFixed(1)} dB`;
          }
        }
        if (card.priority.textContent !== priority) card.priority.textContent = priority;
        const hidden = !priority && !card.badge.textContent;
        if (card.mix.hidden !== hidden) card.mix.hidden = hidden;
        card.rows.forEach(({ bar, text }, i) => {
          const db = ready && running ? card.taps[i].readDb() : null;
          const pct = db === null ? 0 : Math.max(0, Math.min(100, (db + 60) * 100 / 60));
          bar.style.width = `${pct.toFixed(1)}%`;
          const value = db === null ? "—" : db < -60 ? "< −60 dB" : `${db.toFixed(1)} dB`;
          if (text.textContent !== value) text.textContent = value;
        });
      }
    }
    pageTimers.every("meters", 80, update);
    stopMixerMeters = () => {
      pageTimers.cancel("meters");
      busTap?.close();
      cards.forEach(release);
      stopMixerMeters = null;
    };
    update();
  }

  return { startMixerMeters, stopMeters: () => stopMixerMeters?.() };
}
