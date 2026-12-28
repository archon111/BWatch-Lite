import { VOD_SLOT_ID } from "./slots.js";
import { ALL_PRESETS, EQUAL_PRESETS } from "./presets.js";

//! src/layout/classic.js · 常规布局的显示顺序、主看位置和预设选择。
function isMainSlotMatch(slotId, mainVal) {
  if (slotId === VOD_SLOT_ID) return String(mainVal) === VOD_SLOT_ID;
  return Number(mainVal) > 0 && Number(slotId) === Number(mainVal);
}

export function createClassicLayout({
  state, focus, hasActiveVod, isRoomAudioOnly, getStreamPref, toggleMain, addWatchingRoom,
  saveState, syncGridSlots, renderSidebarContent, renderDanmakuHeaderOnly,
}) {
  const director = state.director;
  function getActivePreset() {
    if (state.layoutPreset === "custom") {
      return {
        id: "custom",
        name: "自定义列数",
        mode: "equal",
        cols: state.cols,
        slots: state.slots,
      };
    }
    return (
      ALL_PRESETS.find((p) => p.id === state.layoutPreset) || EQUAL_PRESETS[0]
    );
  }

  function getVisibleStageItems() {
    const items = [];
    for (const id of state.watchingIds) {
      const rid = Number(id);
      if (!rid) continue;
      if (state.audioOccupyScreen || !isRoomAudioOnly(rid)) {
        items.push(rid);
      }
    }
    if (hasActiveVod()) {
      if (state.audioOccupyScreen || !isRoomAudioOnly(VOD_SLOT_ID)) {
        items.push(VOD_SLOT_ID);
      }
    }

    if (items.length === 0) return [];
    const mainVal = state.mainRoomId;
    const mainIdx = items.findIndex((x) => isMainSlotMatch(x, mainVal));
    if (mainIdx > 0) {
      const [mainItem] = items.splice(mainIdx, 1);
      items.unshift(mainItem);
    }
    return items;
  }

  function getEffectiveMainSlotId(visibleItems = getVisibleStageItems()) {
    if (visibleItems.length === 0) return null;
    const mainVal = state.mainRoomId;
    if (mainVal === null || mainVal === undefined || mainVal === "") return null;
    const found = visibleItems.find((x) => isMainSlotMatch(x, mainVal));
    return found !== undefined ? found : null;
  }

  function pickSmartFocusPresetId(count) {
    const preferTop =
      state.layoutPreset === "main-top-2" ||
      state.layoutPreset === "main-top-3" ||
      state.lastFocusPreset === "main-top-2" ||
      state.lastFocusPreset === "main-top-3";

    if (count <= 2) return "main-left-1";
    if (count === 3) return preferTop ? "main-top-2" : "main-left-2";
    if (count === 4) return preferTop ? "main-top-3" : "main-left-3";
    if (count === 5) return "dual-left-3";
    if (count === 6) return "main-tl-5";
    if (count === 7) return "main-center-6";
    return "main-tl-8";
  }

  function clearMainSlot(resetToAuto = true) {
    state.mainRoomId = null;
    if (resetToAuto) {
      state.layoutPreset = "auto";
      state.layoutSubTab = "equal";
    }
    saveState();
    syncGridSlots();
    if (
      state.activeTab === "layout" ||
      (state.activeTab === "rooms" && state.roomSubTab === "quick")
    ) {
      renderSidebarContent();
    }
    if (state.activeTab === "danmaku") renderDanmakuHeaderOnly();
  }

  function setMainSlot(slotId, autoSwitchToFocusLayout = false) {
    if (director.mode && getVisibleStageItems().includes(slotId)) {
      toggleMain(slotId);
      return;
    }
    if (slotId === VOD_SLOT_ID) {
      if (!hasActiveVod()) return;
      state.mainRoomId = VOD_SLOT_ID;
      if (state.vodAudioOnly && !state.audioOccupyScreen) {
        state.vodAudioOnly = false;
      }
    } else {
      const rid = Number(slotId);
      if (!rid) return;
      if (!state.watchingIds.includes(rid)) {
        addWatchingRoom(rid);
      }
      state.mainRoomId = rid;
      state.focusedRoomId = rid;
      focus.audioFocus = rid;
      if (isRoomAudioOnly(rid) && !state.audioOccupyScreen) {
        getStreamPref(rid).audioOnly = false;
      }
    }

    if (
      !director.mode && autoSwitchToFocusLayout &&
      getVisibleStageItems().length > 1
    ) {
      const visibleCount = getVisibleStageItems().length;
      const targetFocusId = pickSmartFocusPresetId(visibleCount);
      state.layoutPreset = targetFocusId;
      state.lastFocusPreset = targetFocusId;
      state.layoutSubTab = "focus";
    }

    saveState();
    syncGridSlots();
    if (
      state.activeTab === "layout" ||
      (state.activeTab === "rooms" && state.roomSubTab === "quick")
    ) {
      renderSidebarContent();
    }
    if (state.activeTab === "danmaku") renderDanmakuHeaderOnly();
  }

  function setMainRoom(roomId, autoSwitchToFocusLayout = false) {
    setMainSlot(roomId, autoSwitchToFocusLayout);
  }

  return {
    getActivePreset, getVisibleStageItems, getEffectiveMainSlotId,
    pickSmartFocusPresetId, clearMainSlot, setMainSlot, setMainRoom,
  };
}
