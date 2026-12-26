import { VOD_SLOT_ID, mixKey } from "./slots.js";

//! src/layout/director.js · 主屏顺序、音频占位与调度。只把仍在播放的隐藏画面记作待恢复主屏。
export function syncDirector(director, ids, active) {
  const keep = list => list.filter(id => ids.includes(id));
  director.order = [...new Set([...keep(director.order), ...ids])];
  director.locked = keep(director.locked);
  // 纯音频暂时不占画面，恢复时仍按之前的主屏顺序排列。关闭的房间不保留。
  const hidden = (director.hiddenMains || []).filter(item => active(item.id));
  director.mains.forEach((id, index) => {
    if (!ids.includes(id) && active(id) && !hidden.some(item => item.id === id)) {
      hidden.push({ id, index });
    }
  });
  director.mains = keep(director.mains);
  director.hiddenMains = hidden.filter(item => !ids.includes(item.id));
  for (const { id, index } of hidden) {
    if (ids.includes(id) && !director.mains.includes(id)) director.mains.splice(index, 0, id);
  }
  if (director.mains.length || !ids.length) director.subsOnly = false;
  if (!director.mains.length && !director.subsOnly) director.mains = director.order.slice(0, 2);
  for (const mode of ["grid", "canvas"]) {
    const boxes = director[mode];
    for (const key of Object.keys(boxes)) if (!ids.includes(mixKey(key))) delete boxes[key];
  }
}

export function createDirector({
  state, focus, hasActiveVod, getEffectiveMainSlotId, saveState, syncGridSlots,
  renderSidebarContent, showToast, interruptions, scheduleReplacement,
}) {
  const director = state.director;

  function syncVisible(ids) {
    if (focus.audioFocus === VOD_SLOT_ID && !hasActiveVod()) focus.audioFocus = null;
    const active = id => id === VOD_SLOT_ID ? hasActiveVod() : state.watchingIds.includes(id);
    syncDirector(director, ids, active);
    if (!ids.includes(focus.zoomSlot)) focus.zoomSlot = null;
  }

  function mainSelected(id) {
    return director.mode ? director.mains.includes(id) : getEffectiveMainSlotId() === id;
  }

  function refreshDirector() {
    saveState();
    syncGridSlots();
    if (["layout", "rooms", "mixer"].includes(state.activeTab)) renderSidebarContent();
  }

  function toggleMain(id) {
    if (director.locked.includes(id)) return showToast("请先解锁画面");
    if (director.mains.includes(id)) {
      if (director.mains.length === 1) return showToast("至少保留一路主屏");
      director.mains = director.mains.filter(x => x !== id);
    } else {
      director.mains.push(id);
      if (interruptions.has(id)) scheduleReplacement(id, interruptions.get(id));
    }
    refreshDirector();
  }

  function swapSlots(a, b) {
    if (a === b || ![a,b].every(id => director.order.includes(id))) return;
    if ([a,b].some(id => director.locked.includes(id))) return showToast("请先解锁画面");
    const swap = id => id === a ? b : id === b ? a : id;
    director.order = director.order.map(swap);
    director.mains = director.mains.map(swap);
    if (director.mode !== "multi") {
      const boxes = director[director.mode];
      [boxes[a], boxes[b]] = [boxes[b], boxes[a]];
    }
    focus.zoomSlot = null;
    refreshDirector();
  }

  return { syncVisible, mainSelected, refreshDirector, toggleMain, swapSlots };
}
