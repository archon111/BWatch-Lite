import { ALL_PRESETS, EQUAL_PRESETS, FOCUS_PRESETS } from "../layout/presets.js";
import { escapeHtml } from "./format.js";

//! src/ui/layout.js · 将常规预设、导播控制台和场景栏放入布局页。
export function createLayoutPanel({ state, classic, saveState, syncGridSlots, renderDirector, renderScenes }) {
  const director = state.director;
  const { getEffectiveMainSlotId, getVisibleStageItems } = classic;
  return function renderLayoutTab(container) {
    const presets =
      state.layoutSubTab === "focus" ? FOCUS_PRESETS : EQUAL_PRESETS;
    const presetCards = presets
      .map((p) => {
        const boxesHtml = (p.boxes || [])
          .map(
            ([x, y, w, h], idx) => `
        <div class="bw-prev-box ${p.mode === "focus" && idx === 0 ? "main" : ""}"
             style="left:${x}%;top:${y}%;width:${w}%;height:${h}%;"></div>
      `,
          )
          .join("");
        return `
        <button class="bw-layout-card ${!director.mode && state.layoutPreset === p.id ? "active" : ""}" data-preset-id="${p.id}">
          <div class="bw-layout-preview">${boxesHtml}</div>
          <div class="bw-layout-name">${escapeHtml(p.name)}</div>
        </button>
      `;
      })
      .join("");

    container.innerHTML = `
      <div class="bw-subtabs">
        <button class="bw-subtab ${state.layoutSubTab === "equal" ? "active" : ""}" data-layout-sub="equal">等分分屏</button>
        <button class="bw-subtab ${state.layoutSubTab === "focus" ? "active" : ""}" data-layout-sub="focus">主看大屏</button>
      </div>
      <div class="bw-layout-grid">${presetCards}</div>
    `;

    renderDirector(container);
    renderScenes(container);
    container.querySelectorAll("[data-layout-sub]").forEach((b) => {
      b.addEventListener("click", () => {
        state.layoutSubTab = b.dataset.layoutSub;
        saveState();
        renderLayoutTab(container);
      });
    });

    container.querySelectorAll("[data-preset-id]").forEach((b) => {
      b.addEventListener("click", () => {
        director.mode = "";
        state.layoutPreset = b.dataset.presetId;
        const found = ALL_PRESETS.find((x) => x.id === state.layoutPreset);
        if (found && found.mode === "focus") {
          state.lastFocusPreset = found.id;
          if (!getEffectiveMainSlotId()) {
            const firstVisible = getVisibleStageItems()[0];
            if (firstVisible !== undefined) state.mainRoomId = firstVisible;
          }
        } else if (found && found.mode === "equal") {
          state.mainRoomId = null;
        }
        saveState();
        syncGridSlots();
        renderLayoutTab(container);
      });
    });
  };
}
