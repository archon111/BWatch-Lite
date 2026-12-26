import { resizeSidebar } from "./sidebar.js";

//! src/ui/shell.js · 页面骨架、停靠、缩放和全局交互。在独立导播页挂载一次。
export function createShell({
  state, saveState, renderSidebarContent, syncGridSlots, paintDirector, startMixerMeters,
  popups, unlockAllMedia,
}) {
  const director = state.director;

  function applyShellDockClasses() {
    const app = document.getElementById("bw-app");
    if (!app) return;
    app.dataset.dock = state.sidebarDock;
    app.dataset.collapsed = state.sidebarCollapsed ? "1" : "0";
    app.style.setProperty("--sb-w", `${state.sidebarWidth}px`);
    app.style.setProperty("--sb-h", `${state.sidebarHeight}px`);

    const collapseBtn = document.getElementById("bw-btn-collapse");
    if (collapseBtn) {
      const arrows = {
        left: state.sidebarCollapsed ? "›" : "‹",
        right: state.sidebarCollapsed ? "‹" : "›",
        top: state.sidebarCollapsed ? "▼" : "▲",
        bottom: state.sidebarCollapsed ? "▲" : "▼",
      };
      collapseBtn.textContent = arrows[state.sidebarDock] || "‹";
      collapseBtn.title = state.sidebarCollapsed ? "展开面板" : "收起面板";
    }

    document.querySelectorAll("[data-set-dock]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.setDock === state.sidebarDock);
    });

    document.querySelectorAll("[data-main-tab]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mainTab === state.activeTab);
    });
  }

  function setSidebarDock(dock) {
    if (!["left", "right", "top", "bottom"].includes(dock)) return;
    state.sidebarDock = dock;
    state.sidebarCollapsed = false;
    saveState();
    applyShellDockClasses();
    if (popups.active()) {
      const pop = document.getElementById("bw-composer-popup");
      if (pop) {
        pop.classList.toggle("open-down", state.sidebarDock === "top");
        pop.classList.toggle("open-up", state.sidebarDock !== "top");
      }
    }
  }

  function injectStylesAndMountShell(styles) {
    const style = document.createElement("style");
    style.textContent = styles;
    document.head.appendChild(style);

    document.body.innerHTML = `
      <div id="bw-app" class="bw-app" data-dock="${state.sidebarDock}" data-collapsed="${state.sidebarCollapsed ? "1" : "0"}">
        <aside id="bw-sidebar" class="bw-sidebar">
          <div class="bw-sb-header">
            <div class="bw-header-right">
              <div class="bw-dock-switcher" title="切换侧边栏吸附边缘">
                <button class="bw-dock-btn" data-set-dock="left" title="吸附左侧">◧</button>
                <button class="bw-dock-btn" data-set-dock="right" title="吸附右侧">◨</button>
                <button class="bw-dock-btn" data-set-dock="top" title="吸附顶部">⬒</button>
                <button class="bw-dock-btn" data-set-dock="bottom" title="吸附底部">⬓</button>
              </div>
              <button id="bw-btn-collapse" class="bw-collapse-btn" title="收起/展开侧边栏">‹</button>
            </div>
            <div class="bw-nav-tabs">
              <button class="bw-nav-btn" data-main-tab="rooms">
                <span class="bw-nav-ico">📺</span>
                <span class="bw-nav-label">直播间</span>
                <span id="bw-nav-alert-badge" class="bw-nav-badge" style="display:none;">0</span>
              </button>
              <button class="bw-nav-btn" data-main-tab="danmaku">
                <span class="bw-nav-ico">💬</span>
                <span class="bw-nav-label">弹幕</span>
              </button>
              <button class="bw-nav-btn" data-main-tab="layout">
                <span class="bw-nav-ico">⊞</span>
                <span class="bw-nav-label">布局</span>
              </button>
              <button class="bw-nav-btn" data-main-tab="mixer">
                <span class="bw-nav-ico">🎚️</span>
                <span class="bw-nav-label">混音</span>
              </button>
              <button class="bw-nav-btn" data-main-tab="settings">
                <span class="bw-nav-ico">⚙️</span>
                <span class="bw-nav-label">设置</span>
              </button>
            </div>
          </div>
          <div id="bw-sb-content" class="bw-sb-content"></div>
          <div id="bw-resizer" class="bw-resizer"></div>
        </aside>

        <main class="bw-stage">
          <div id="bw-grid" class="bw-grid"></div>
        </main>
        <div id="bw-audio-pool" class="bw-audio-pool"></div>
      </div>
    `;

    document.querySelectorAll("[data-main-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeTab = btn.dataset.mainTab;
        if (state.sidebarCollapsed) state.sidebarCollapsed = false;
        saveState();
        applyShellDockClasses();
        renderSidebarContent();
      });
    });

    document.querySelectorAll("[data-set-dock]").forEach((btn) => {
      btn.addEventListener("click", () => setSidebarDock(btn.dataset.setDock));
    });

    const refreshMeters = () => startMixerMeters(document.getElementById("bw-sb-content"));
    document.addEventListener("visibilitychange", refreshMeters);
    document.getElementById("bw-btn-collapse").addEventListener("click", () => {
      state.sidebarCollapsed = !state.sidebarCollapsed;
      refreshMeters();
      saveState();
      applyShellDockClasses();
    });

    const resizer = document.getElementById("bw-resizer");
    resizer.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      resizer.setPointerCapture(e.pointerId);
      resizer.classList.add("dragging");
      const dock = state.sidebarDock;
      const startX = e.clientX;
      const startY = e.clientY;
      const original = { width: state.sidebarWidth, height: state.sidebarHeight };
      const onMove = (ev) => {
        Object.assign(state, resizeSidebar(dock, original, ev.clientX - startX, ev.clientY - startY));
        applyShellDockClasses();
      };

      const onUp = () => {
        resizer.classList.remove("dragging");
        resizer.removeEventListener("pointermove", onMove);
        resizer.removeEventListener("pointerup", onUp);
        resizer.removeEventListener("pointercancel", onUp);
        saveState();
      };

      resizer.addEventListener("pointermove", onMove);
      resizer.addEventListener("pointerup", onUp);
      resizer.addEventListener("pointercancel", onUp);
    });

    document.addEventListener("click", (e) => {
      if (popups.active() && !e.target.closest(".bw-dm-composer-pane")) {
        popups.closeComposerPopup();
      }
      const aggMenu = document.getElementById("bw-dm-agg-menu");
      if (aggMenu && !e.target.closest("#bw-dm-agg-wrap")) {
        aggMenu.style.display = "none";
      }
      unlockAllMedia();
    });

    applyShellDockClasses();
    renderSidebarContent();
    syncGridSlots();
    const stage = document.getElementById("bw-grid");
    new ResizeObserver(() => {
      if (director.mode && stage.querySelector(".bw-divider")) paintDirector(stage);
    }).observe(stage);
  }

  return { injectStylesAndMountShell, setSidebarDock };
}
