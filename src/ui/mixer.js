import { mixKey, VOD_SLOT_ID } from "../layout/slots.js";
import { escapeHtml } from "./format.js";

// 只改变显示。配置和场景仍保存均衡器使用的绝对电平（dBFS RMS）。
const LEVEL_TARGETS = [
  [-30, "轻柔（−6 dB）"], [-27, "偏轻（−3 dB）"], [-24, "标准（0 dB）"],
  [-21, "偏响（+3 dB）"], [-18, "较响（+6 dB）"],
];

function renderLevelTarget(target, expanded) {
  return `
    <div class="bw-level-settings">
      <label class="bw-bus-row">
        <span>目标音量<small>相对标准</small></span>
        <select class="bw-select sm" data-bus="levelTarget">
          ${LEVEL_TARGETS.map(([db, label]) =>
            `<option value="${db}" ${target === db ? "selected" : ""}>${label}</option>`).join("")}
        </select>
      </label>
      <div class="bw-hint">自动调高较轻的声音，调低过响的声音，让各路音量更接近。</div>
      <details ${expanded ? "open" : ""}>
        <summary>专业参数</summary>
        <div>目标电平 <b><span data-level-db>${target}</span> dBFS RMS</b></div>
        <div>平均时间 <b>约 3 秒</b></div>
        <div>每路补偿范围 <b>±12 dB</b></div>
        <p>0 dBFS 是满刻度。平均电平（RMS）低于满刻度，给突然的响声留出空间。目标越接近 0，通常越响。</p>
      </details>
    </div>`;
}

//! src/ui/mixer.js · 混音控制面板，播放节点和混音更新由入口提供。
export function createMixerPanel({
  state, sources, saveState, toggleVodAudioOnly, routeMixBus, resetLevel, updateMixer, syncMixTimer,
  applyRoomAudioState, syncGridSlots, getRoomDisplayName, meters,
}) {
  const director = state.director;
  const {
    activeInstances, hasActiveVod, getAudioPref, getStreamPref, isRoomAudioOnly, mixSource, mixSources,
  } = sources;
  const { startMixerMeters, stopMeters } = meters;

  return function renderMixerTab(container) {
    stopMeters();
    const hasVodNative = sources.canMix(VOD_SLOT_ID);
    if (state.watchingIds.length === 0 && !hasVodNative) {
      container.innerHTML = `<div class="bw-pop-loading">${hasActiveVod() ? "官方嵌入视频请使用播放器自带的音量控制" : "暂无正在播放的音频流"}</div>`;
      return;
    }

    const expanded = container.querySelector(".bw-level-settings details")?.open;
    const controls = `
      <div class="bw-card bw-bus-card">
        <div class="bw-mixer-head"><b class="bw-room-name">统一混音</b>
          <span class="bw-hint">仅 Web Audio 音源</span>
        </div>
        <div class="bw-mix-switches">
          <label title="以约 3 秒的平均电平自动补偿，最多 ±12 dB">
            <input type="checkbox" data-bus="autoLevel" ${state.autoLevel ? "checked" : ""}>自动响度均衡
          </label>
          <label title="限制多路叠加后的采样峰值，降低爆音风险">
            <input type="checkbox" data-bus="busLimit" ${state.busLimit ? "checked" : ""}>总线限幅
          </label>
        </div>
        ${state.autoLevel ? renderLevelTarget(Number(state.levelTarget), expanded) : ""}
        <label class="bw-bus-row" title="按音量检测发声，音乐也可能触发。主屏未指定或静音时不避让。">音源优先
          <select class="bw-select sm" data-bus="priorityRoom">
            <option value="">关闭</option>
            <option value="main">跟随第一主屏</option>
            <option value="all">跟随全部主屏</option>
            <option value="focus">跟随聚焦画面</option>
            ${director.mode ? director.mains.slice(1).map((_, i) => `<option value="slot:${i+1}">跟随主屏 ${i+2}</option>`).join("") : ""}
            ${state.priorityRoom === "multi" ? `<option value="multi">手动优先 · ${state.priorityIds.length} 路</option>` : ""}
            ${hasVodNative ? `<option value="${VOD_SLOT_ID}" ${state.priorityRoom === VOD_SLOT_ID ? "selected" : ""}>主站视频</option>` : ""}
            ${state.watchingIds.map(id => `<option value="${Number(id)}" ${Number(state.priorityRoom) === Number(id) ? "selected" : ""}>${escapeHtml(getRoomDisplayName(id))}</option>`).join("")}
          </select>
        </label>
        <label class="bw-room-level" title="只影响选择「跟随默认」的纯音频音源，恢复画面后按正常规则避让">
          <input type="checkbox" data-bus="audioOnlyExempt" ${state.audioOnlyExempt ? "checked" : ""}>纯音频默认免避让
        </label>
        ${state.priorityRoom ? `<label class="bw-bus-row">其他音源降低
          <select class="bw-select sm" data-bus="duckDepth">
            ${[6, 12, 18].map(db =>
              `<option value="${db}" ${state.duckDepth === db ? "selected" : ""}>${db} dB</option>`).join("")}
          </select></label>` : ""}
        ${state.busLimit ? '<div class="bw-bus-info bw-hint">等待总线音频</div>' : ""}
      </div>`;

    const ids = state.watchingIds.map(Number);
    if (hasVodNative) ids.unshift(VOD_SLOT_ID);
    const cards = ids
      .map((rid) => {
        const vod = rid === VOD_SLOT_ID;
        const roomName = vod ? state.activeVod.title : getRoomDisplayName(rid);
        const aPref = getAudioPref(rid);
        const audioOnly = vod ? Boolean(state.vodAudioOnly) : isRoomAudioOnly(rid);
        const pinned = state.priorityRoom === "multi" ? state.priorityIds.includes(rid) : mixKey(state.priorityRoom) === rid;
        const volPct = Math.round(aPref.volume * 100);
        const panVal = Math.round(aPref.pan * 100);

        return `
        <div class="bw-card bw-mixer-card">
          <div class="bw-mixer-head">
            <span class="bw-room-name">${vod ? '<span class="bw-badge-vod">主站视频</span>' : ""}${escapeHtml(roomName)}</span>
            ${state.autoLevel ? `<label class="bw-room-level"><input type="checkbox" data-level-room="${rid}" ${aPref.skipLevel ? "" : "checked"}>参与均衡</label>` : ""}
          </div>
          <div class="bw-slider-row">
            <span>增益 ${volPct}%</span>
            <input type="range" min="0" max="800" value="${volPct}" data-mix-vol="${rid}" />
          </div>
          <div class="bw-slider-row">
            <span>声像 ${panVal === 0 ? "居中" : panVal < 0 ? `左 ${Math.abs(panVal)}%` : `右 ${panVal}%`}</span>
            <input type="range" min="-100" max="100" value="${panVal}" data-mix-pan="${rid}" />
          </div>
          <label class="bw-slider-row" title="提升 2.6 kHz 附近的语音频段，适度降低低中频。调至 0 关闭">
            <span>人声增强 ${aPref.voiceDb ? `+${aPref.voiceDb} dB` : "关"}</span>
            <input type="range" min="0" max="12" step="1" value="${aPref.voiceDb}" data-mix-voice="${rid}" />
          </label>
          <div class="bw-duck-row">
            <select class="bw-select sm" data-duck-mode="${rid}" aria-label="避让设置" title="优先音源发声时，是否降低此音源音量">
              <option value="auto">跟随默认 · ${audioOnly && state.audioOnlyExempt ? "免避让" : "参与避让"}</option>
              <option value="exempt" ${aPref.duckMode === "exempt" ? "selected" : ""}>始终免避让</option>
              <option value="normal" ${aPref.duckMode === "normal" ? "selected" : ""}>始终参与避让</option>
            </select>
            <button type="button" class="bw-mini-btn ${pinned ? "active" : ""}" data-mix-priority="${rid}"
              aria-pressed="${pinned}" title="只改变音源优先级，不切换主屏">${pinned ? "取消优先" : "设为优先"}</button>
          </div>
          <div class="bw-audio-panel" data-mix-meter="${rid}">
            ${["输入", "输出"].map((label) => `
              <div class="bw-level" title="左右声道中较高的 RMS 电平（dBFS），刻度 −60 至 0">
                ${label}<div><i></i></div><output aria-live="off">—</output>
              </div>`).join("")}
            <div class="bw-audio-info"></div>
            <div class="bw-mix-info" hidden>
              <span class="bw-gain-badge" aria-live="off"></span>
              <span class="bw-priority-info"></span>
            </div>
          </div>
          <div class="bw-room-ops bw-ops-even">
            <button class="bw-mini-btn ${audioOnly ? "active" : ""}" data-mix-ao="${rid}">${audioOnly ? "恢复画面" : "纯音频"}</button>
            <button class="bw-mini-btn ${aPref.muted ? "danger" : ""}" data-mix-mute="${rid}">${aPref.muted ? "已静音" : "静音"}</button>
          </div>
        </div>
      `;
      })
      .join("");

    const scrollTop = container.scrollTop;
    container.innerHTML = `<div class="bw-mixer-grid">${controls}${cards}</div>`;
    container.scrollTop = scrollTop;
    startMixerMeters(container);

    const prioritySelect = container.querySelector('[data-bus="priorityRoom"]');
    if (![...prioritySelect.options].some(o => o.value === state.priorityRoom)) {
      prioritySelect.add(new Option("等待指定主屏", state.priorityRoom));
    }
    prioritySelect.value = state.priorityRoom;
    container.querySelectorAll("[data-mix-priority]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = mixKey(btn.dataset.mixPriority);
        const ids = state.priorityRoom === "multi" ? state.priorityIds : [mixKey(state.priorityRoom)].filter(Boolean);
        state.priorityIds = ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
        if (state.priorityIds.length > 1) prioritySelect.add(new Option("手动优先", "multi"));
        prioritySelect.value = state.priorityIds.length > 1 ? "multi" : String(state.priorityIds[0] || "");
        prioritySelect.dispatchEvent(new Event("change"));
      });
    });
    container.querySelectorAll("[data-duck-mode]").forEach((select) => {
      select.addEventListener("change", () => {
        const pref = getAudioPref(mixKey(select.dataset.duckMode));
        pref.duckMode = select.value;
        if (state.priorityRoom) updateMixer();
        saveState();
      });
    });

    container.querySelectorAll("[data-bus]").forEach((control) => {
      control.addEventListener("change", () => {
        const key = control.dataset.bus;
        state[key] = control.type === "checkbox" ? control.checked
          : key === "priorityRoom" ? control.value : Number(control.value);
        if (key === "levelTarget") {
          // 下一次均衡采样会读取新目标。原地更新说明，保留焦点和已展开的参数。
          container.querySelector("[data-level-db]").textContent = state.levelTarget;
          syncMixTimer();
          saveState();
          return;
        }
        routeMixBus();
        for (const [rid, inst] of mixSources()) {
          if (key === "autoLevel") resetLevel(inst);
          applyRoomAudioState(rid);
        }
        syncMixTimer();
        saveState();
        renderMixerTab(container);
      });
    });
    container.querySelectorAll("[data-level-room]").forEach((control) => {
      control.addEventListener("change", () => {
        const rid = mixKey(control.dataset.levelRoom);
        getAudioPref(rid).skipLevel = !control.checked;
        const inst = mixSource(rid);
        if (inst) resetLevel(inst);
        applyRoomAudioState(rid);
        saveState();
      });
    });

    container.querySelectorAll("[data-mix-voice]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const rid = mixKey(inp.dataset.mixVoice);
        const pref = getAudioPref(rid);
        pref.voiceDb = Number(inp.value);
        inp.previousElementSibling.textContent = pref.voiceDb
          ? `人声增强 +${pref.voiceDb} dB` : "人声增强 关";
        applyRoomAudioState(rid);
        saveState();
      });
    });

    container.querySelectorAll("[data-mix-ao]").forEach((b) => {
      b.addEventListener("click", () => {
        const key = b.dataset.mixAo;
        if (key === VOD_SLOT_ID) {
          toggleVodAudioOnly();
          return;
        }
        const rid = Number(key);
        const sPref = getStreamPref(rid);
        sPref.audioOnly = !isRoomAudioOnly(rid);
        saveState();
        syncGridSlots();
        renderMixerTab(container);
      });
    });

    container.querySelectorAll("[data-mix-mute]").forEach((b) => {
      b.addEventListener("click", () => {
        const key = mixKey(b.dataset.mixMute);
        const aPref = getAudioPref(key);
        aPref.muted = !aPref.muted;
        saveState();
        applyRoomAudioState(key);
        if (key === VOD_SLOT_ID) {
          const vodMuteBtn = document.querySelector("[data-vod-tile] .bw-vod-mutebtn");
          if (vodMuteBtn) vodMuteBtn.textContent = aPref.muted ? "🔇" : "🔊";
        } else {
          const inst = activeInstances.get(key);
          if (inst) inst.btnMute.textContent = aPref.muted ? "🔇" : "🔊";
        }
        renderMixerTab(container);
      });
    });

    container.querySelectorAll("[data-mix-vol]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const key = mixKey(inp.dataset.mixVol);
        const aPref = getAudioPref(key);
        aPref.volume = Number(inp.value) / 100;
        if (aPref.volume > 0 && aPref.muted) {
          aPref.muted = false;
          const mute = inp.closest(".bw-mixer-card").querySelector("[data-mix-mute]");
          mute.classList.remove("danger");
          mute.textContent = "静音";
          const tileMute = key === VOD_SLOT_ID
            ? document.querySelector("[data-vod-tile] .bw-vod-mutebtn")
            : activeInstances.get(key)?.btnMute;
          if (tileMute) tileMute.textContent = "🔊";
        }
        saveState();
        applyRoomAudioState(key);
        inp.previousElementSibling.textContent = `增益 ${inp.value}%`;
      });
    });

    container.querySelectorAll("[data-mix-pan]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const key = mixKey(inp.dataset.mixPan);
        const aPref = getAudioPref(key);
        aPref.pan = Number(inp.value) / 100;
        saveState();
        applyRoomAudioState(key);
        const v = Number(inp.value);
        inp.previousElementSibling.textContent = `声像 ${v === 0 ? "居中" : v < 0 ? `左 ${Math.abs(v)}%` : `右 ${v}%`}`;
      });
    });
  };
}
