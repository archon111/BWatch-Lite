import { VOD_SLOT_ID } from "./slots.js";

//! src/layout/grid.js · 复用现有画面，在舞台和纯音频容器间移动。播放器的创建与释放由入口提供。
export function createGrid({
  state, classic, controls, stage, activeInstances, syncRoomPlayers, hasActiveVod,
  destroyVodPlayerRuntime, createVodTileWrapper, updateVodTileVisual,
  isRoomAudioOnly, loadStreamIntoInstance, syncMixTimer, saveState, renderSidebarContent,
}) {
  const director = state.director;
  const { getVisibleStageItems, getActivePreset, getEffectiveMainSlotId, pickSmartFocusPresetId } = classic;
  const { mainSelected, syncVisible } = controls;
  const { setupDirector, bindSlot } = stage;

  return function syncGridSlots() {
    const gridEl = document.getElementById("bw-grid");
    const audioPoolEl = document.getElementById("bw-audio-pool");
    if (!gridEl || !audioPoolEl) return;

    syncRoomPlayers();
    const visibleItems = getVisibleStageItems();
    if (director.mode) syncVisible(visibleItems);
    const effectiveMainSlot = getEffectiveMainSlotId(visibleItems);
    if (
      !director.mode &&
      state.mainRoomId !== null &&
      state.mainRoomId !== undefined &&
      effectiveMainSlot === null
    ) {
      state.mainRoomId = null;
      if (getActivePreset().mode === "focus") {
        state.layoutPreset = "auto";
        state.layoutSubTab = "equal";
      }
      saveState();
    } else if (!director.mode && effectiveMainSlot !== null && visibleItems.length > 1) {
      const curPreset = getActivePreset();
      const nextFocusId = pickSmartFocusPresetId(visibleItems.length);
      if (curPreset.mode !== "focus" || state.layoutPreset !== nextFocusId) {
        state.layoutPreset = nextFocusId;
        state.lastFocusPreset = nextFocusId;
        state.layoutSubTab = "focus";
        saveState();
      }
    }
    const preset = getActivePreset();
    const vodExists = hasActiveVod();

    const maxSlots =
      preset.slots > 0 ? preset.slots : Math.max(1, visibleItems.length);
    const slottedItems = director.mode ? visibleItems : visibleItems.slice(0, maxSlots);

    if (slottedItems.length === 0) {
      gridEl.style.gridTemplateColumns = "1fr";
      gridEl.style.gridTemplateRows = "1fr";
      const oldEmpty = gridEl.querySelector(".bw-empty-stage");
      if (!oldEmpty) {
        const emptyDiv = document.createElement("div");
        emptyDiv.className = "bw-empty-stage";
        emptyDiv.innerHTML = `
          <div class="bw-empty-icon">📺</div>
          <div class="bw-empty-title">${vodExists ? "主站视频正在纯音频后台播放" : "暂无正在观看的直播画面"}</div>
          <div class="bw-empty-sub">${vodExists ? "在侧边栏「快捷控 → 主站视频」或混音器可恢复画面" : "在侧边栏「直播间」中添加、关注开播或在「快捷控 → 主站视频」打开视频"}</div>
        `;
        gridEl.appendChild(emptyDiv);
      }
    } else {
      const emptyBox = gridEl.querySelector(".bw-empty-stage");
      if (emptyBox) emptyBox.remove();

      if (director.mode) {
        gridEl.style.gridTemplateColumns = "";
        gridEl.style.gridTemplateRows = "";
      } else if (slottedItems.length === 1) {
        gridEl.style.gridTemplateColumns = "1fr";
        gridEl.style.gridTemplateRows = "1fr";
      } else if (preset.mode === "focus") {
        gridEl.style.gridTemplateColumns = preset.gridCols;
        gridEl.style.gridTemplateRows = preset.gridRows;
      } else {
        const count = slottedItems.length;
        const cols =
          preset.cols > 0
            ? preset.cols
            : count <= 1
              ? 1
              : count <= 4
                ? 2
                : count <= 9
                  ? 3
                  : 4;
        const rows = Math.ceil(count / cols);
        gridEl.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
        gridEl.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;
      }
    }

    let vodTile = document.querySelector("[data-vod-tile]");
    const previousVodTile = vodTile;
    if (!vodExists) {
      if (vodTile) {
        destroyVodPlayerRuntime();
        vodTile.remove();
      }
      vodTile = null;
    } else {
      const vodKey = `${state.activeVod.bvid || ""}_${state.activeVod.aid || 0}_${state.activeVod.page || 1}_${state.vodUseEmbed ? "embed" : "dash"}`;
      if (!vodTile || vodTile.dataset.vodKey !== vodKey) {
        if (vodTile) {
          destroyVodPlayerRuntime();
          vodTile.remove();
        }
        vodTile = createVodTileWrapper(state.activeVod);
        vodTile.dataset.vodKey = vodKey;
      }
      updateVodTileVisual(vodTile);
    }

    if (previousVodTile !== vodTile) {
      if (state.vodUseEmbed && state.priorityRoom === VOD_SLOT_ID) {
        state.priorityRoom = "";
        syncMixTimer();
        saveState();
      }
      if (state.activeTab === "mixer") renderSidebarContent();
    }

    const vodVideo = vodTile?.querySelector(".bw-vod-video");
    const resumeVod = vodVideo && !vodVideo.paused && !vodVideo.ended;
    for (let idx = 0; idx < slottedItems.length; idx++) {
      const slotItem = slottedItems[idx];
      const isMain = director.mode ? mainSelected(slotItem) : slotItem === effectiveMainSlot && slottedItems.length > 1;
      const area =
        !director.mode && slottedItems.length > 1 &&
          preset.mode === "focus" &&
          preset.areas &&
          preset.areas[idx]
          ? preset.areas[idx]
          : null;

      if (slotItem === VOD_SLOT_ID && vodTile) {
        vodTile.classList.toggle("is-main", isMain);
        vodTile
          .querySelector(".bw-btn-vod-main")
          ?.classList.toggle("active", isMain);
        vodTile.style.gridColumn = area ? area.col : "auto";
        vodTile.style.gridRow = area ? area.row : "auto";
        bindSlot(vodTile, slotItem);
        if (vodTile.parentNode !== gridEl) gridEl.appendChild(vodTile);
        vodTile.style.order = idx;
      } else {
        const inst = activeInstances.get(Number(slotItem));
        if (inst) {
          const wasInAudioPool = inst.wrapper.parentNode === audioPoolEl;
          inst.wrapper.classList.toggle("is-main", isMain);
          inst.btnMain.classList.toggle("active", isMain);
          inst.wrapper.style.gridColumn = area ? area.col : "auto";
          inst.wrapper.style.gridRow = area ? area.row : "auto";
          bindSlot(inst.wrapper, slotItem);
          if (inst.wrapper.parentNode !== gridEl) gridEl.appendChild(inst.wrapper);
          inst.wrapper.style.order = idx;
          if (
            wasInAudioPool ||
            (inst.loadedAudioOnly != null && inst.loadedAudioOnly !== isRoomAudioOnly(Number(slotItem))) ||
            (inst.isLoadingStream && inst.inFlightAudioOnly !== isRoomAudioOnly(Number(slotItem)))
          ) {
            loadStreamIntoInstance(Number(slotItem), true);
          } else if (
            inst.video &&
            inst.video.paused &&
            (inst.player || inst.hls)
          ) {
            inst.video.play().catch(() => { });
          }
        }
      }
    }

    for (const [rid, inst] of activeInstances) {
      if (!slottedItems.includes(rid)) {
        inst.wrapper.classList.remove("is-main");
        inst.btnMain.classList.remove("active");
        inst.wrapper.style.gridColumn = "auto";
        inst.wrapper.style.gridRow = "auto";
        if (inst.wrapper.parentNode !== audioPoolEl) {
          audioPoolEl.appendChild(inst.wrapper);
        }
        if ((inst.loadedAudioOnly != null && inst.loadedAudioOnly !== isRoomAudioOnly(rid)) ||
            (inst.isLoadingStream && inst.inFlightAudioOnly !== isRoomAudioOnly(rid))) {
          loadStreamIntoInstance(rid, true);
        }
        if (inst.video && inst.video.paused && (inst.player || inst.hls)) {
          inst.video.play().catch(() => { });
        }
      }
    }

    if (vodTile && !slottedItems.includes(VOD_SLOT_ID)) {
      vodTile.classList.remove("is-main");
      vodTile.querySelector(".bw-btn-vod-main")?.classList.remove("active");
      vodTile.style.gridColumn = "auto";
      vodTile.style.gridRow = "auto";
      if (vodTile.parentNode !== audioPoolEl) {
        audioPoolEl.appendChild(vodTile);
      }
    }
    // 仅恢复因移动 DOM 而中断的播放，保留用户主动暂停的状态。
    if (resumeVod && vodVideo.paused) vodVideo.play().catch(() => { });
    setupDirector(gridEl, slottedItems);
    if (director.mode) saveState();
  };
}
