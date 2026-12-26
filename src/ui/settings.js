//! src/ui/settings.js · 设置面板，复用监控、停靠和画面同步入口。
export function createSettingsPanel({
  state, QN_LABELS, saveState, playLiveAlertChime, requestDesktopNotifyPermission,
  triggerLiveStartAlert, startLiveMonitorLoop, syncGridSlots, setSidebarDock, checkLiveStatusChanges,
}) {
  return function renderSettingsTab(container) {
    const dockOpts = [
      { id: "left", label: "◧ 左侧吸附" },
      { id: "right", label: "◨ 右侧吸附" },
      { id: "top", label: "⬒ 顶部吸附" },
      { id: "bottom", label: "⬓ 底部吸附" },
    ];

    const autoCloseOffline = state.autoCloseOffline !== false;

    container.innerHTML = `
      <div class="bw-settings-grid">
        <div class="bw-card">
          <div class="bw-card-title">🔔 开播与下播提醒设置</div>
          <label class="bw-check-row">
            <span>启用开播实时提醒</span>
            <input type="checkbox" id="bw-cfg-notify" ${state.notifyEnabled ? "checked" : ""} />
          </label>
          <label class="bw-check-row">
            <span>在看主播下播后自动关闭画面并提醒</span>
            <input type="checkbox" id="bw-cfg-auto-close-offline" ${autoCloseOffline ? "checked" : ""} />
          </label>
          <label class="bw-check-row">多主屏下播后
            <select id="bw-cfg-offline-fill" class="bw-select sm" ${autoCloseOffline ? "" : "disabled"}>
              <option value="reduce">自动减少主屏</option>
              <option value="fill" ${state.offlineFill ? "selected" : ""}>优先副屏补位</option>
            </select>
          </label>
          <label class="bw-check-row">
            <span>发送浏览器桌面系统通知</span>
            <input type="checkbox" id="bw-cfg-desktop-notify" ${state.notifyDesktop ? "checked" : ""} />
          </label>
          <label class="bw-check-row">
            <span>开播/下播时播放柔和提示音</span>
            <input type="checkbox" id="bw-cfg-sound-notify" ${state.notifySound ? "checked" : ""} />
          </label>
          <label class="bw-check-row">
            <span>监控所有 B站已关注主播开播</span>
            <input type="checkbox" id="bw-cfg-all-following" ${state.notifyAllFollowing ? "checked" : ""} />
          </label>
          <label class="bw-check-row">
            <span>直播状态检测频率</span>
            <select id="bw-cfg-notify-sec" class="bw-select sm">
              ${[20, 30, 60].map((s) => `<option value="${s}" ${Number(state.notifyIntervalSec) === s ? "selected" : ""}>每 ${s} 秒</option>`).join("")}
            </select>
          </label>
          <div class="bw-row-gap">
            <button type="button" class="bw-mini-btn active" id="bw-btn-test-alert">发送测试开播提醒</button>
          </div>
        </div>

        <div class="bw-card">
          <div class="bw-card-title">侧边栏吸附位置</div>
          <div class="bw-seg-group">
            ${dockOpts
        .map(
          (d) => `
              <button class="bw-mini-btn ${state.sidebarDock === d.id ? "active" : ""}" data-set-dock-cfg="${d.id}">${d.label}</button>
            `,
        )
        .join("")}
          </div>
          <div class="bw-hint">提示：吸附顶部或底部时自动切换为横向导播坞，拖拽分隔边可自由缩放大小。</div>
        </div>

        <div class="bw-card">
          <div class="bw-card-title">音画与流媒体策略</div>
          <label class="bw-check-row">
            <span>默认首开清晰度</span>
            <select id="bw-cfg-qn" class="bw-select sm">
              ${[10000, 400, 250, 150].map((q) => `<option value="${q}" ${Number(state.defaultQn) === q ? "selected" : ""}>${QN_LABELS[q]}</option>`).join("")}
            </select>
          </label>
          <label class="bw-check-row">
            <span>避开 MCDN / P2P 节点（优先稳定高速 CDN）</span>
            <input type="checkbox" id="bw-cfg-mcdn" ${state.avoidMcdn ? "checked" : ""} />
          </label>
          <label class="bw-check-row">
            <span>纯音频画面仍占据画面网格槽位</span>
            <input type="checkbox" id="bw-cfg-ao-slot" ${state.audioOccupyScreen ? "checked" : ""} />
          </label>
        </div>
      </div>
    `;

    container
      .querySelector("#bw-cfg-notify")
      .addEventListener("change", (e) => {
        state.notifyEnabled = e.target.checked;
        saveState();
        if (state.notifyEnabled) startLiveMonitorLoop();
      });

    container
      .querySelector("#bw-cfg-auto-close-offline")
      .addEventListener("change", (e) => {
        state.autoCloseOffline = e.target.checked;
        container.querySelector("#bw-cfg-offline-fill").disabled = !e.target.checked;
        saveState();
      });

    container.querySelector("#bw-cfg-offline-fill").addEventListener("change", e => {
      state.offlineFill = e.target.value === "fill";
      saveState();
    });

    container
      .querySelector("#bw-cfg-desktop-notify")
      .addEventListener("change", async (e) => {
        if (e.target.checked) {
          const granted = await requestDesktopNotifyPermission();
          state.notifyDesktop = granted;
          e.target.checked = granted;
        } else {
          state.notifyDesktop = false;
        }
        saveState();
      });

    container
      .querySelector("#bw-cfg-sound-notify")
      .addEventListener("change", (e) => {
        state.notifySound = e.target.checked;
        saveState();
        if (state.notifySound) playLiveAlertChime();
      });

    container
      .querySelector("#bw-cfg-all-following")
      .addEventListener("change", (e) => {
        state.notifyAllFollowing = e.target.checked;
        saveState();
        if (state.notifyAllFollowing) checkLiveStatusChanges(true);
      });

    container
      .querySelector("#bw-cfg-notify-sec")
      .addEventListener("change", (e) => {
        state.notifyIntervalSec = Number(e.target.value);
        saveState();
        startLiveMonitorLoop();
      });

    container
      .querySelector("#bw-btn-test-alert")
      .addEventListener("click", async () => {
        if (state.notifyDesktop) await requestDesktopNotifyPermission();
        const sample = state.savedRooms[0] || {
          room_id: null,
          uname: "测试主播",
          face: "",
          title: "这是一条开播提醒预览。",
        };
        triggerLiveStartAlert(sample, true);
      });

    container.querySelectorAll("[data-set-dock-cfg]").forEach((b) => {
      b.addEventListener("click", () => {
        setSidebarDock(b.dataset.setDockCfg);
        renderSettingsTab(container);
      });
    });

    container.querySelector("#bw-cfg-qn").addEventListener("change", (e) => {
      state.defaultQn = Number(e.target.value);
      saveState();
    });

    container.querySelector("#bw-cfg-mcdn").addEventListener("change", (e) => {
      state.avoidMcdn = e.target.checked;
      saveState();
    });

    container
      .querySelector("#bw-cfg-ao-slot")
      .addEventListener("change", (e) => {
        state.audioOccupyScreen = e.target.checked;
        saveState();
        syncGridSlots();
      });
  };
}
