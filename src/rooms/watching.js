//! src/rooms/watching.js · 观看列表同时决定聚焦、弹幕聚合和初始发送目标。
export const MAX_WATCHING = 12;

export function createWatching({ state, getRoomDisplayName, showToast, onChange }) {
  function addWatchingRoom(roomId) {
    const rid = Number(roomId);
    if (!rid) return;
    if (!state.watchingIds.includes(rid)) {
      if (state.watchingIds.length >= MAX_WATCHING) {
        showToast(`最多同时开启 ${MAX_WATCHING} 路直播流`, true);
        return;
      }
      state.watchingIds.push(rid);
    }
    if (!state.focusedRoomId) state.focusedRoomId = rid;
    if (state.dmSendRoomId == null) state.dmSendRoomId = rid;
    if (Array.isArray(state.dmAggregateIds) && !state.dmAggregateIds.includes(rid)) {
      state.dmAggregateIds.push(rid);
    }
    getRoomDisplayName(rid);
    onChange();
  }

  function removeWatchingRoom(roomId) {
    const rid = Number(roomId);
    state.watchingIds = state.watchingIds.filter((id) => Number(id) !== rid);
    if (Array.isArray(state.dmAggregateIds)) {
      state.dmAggregateIds = state.dmAggregateIds.filter((id) => Number(id) !== rid);
    }
    if (Number(state.mainRoomId) === rid) {
      state.mainRoomId = null;
      state.layoutPreset = "auto";
      state.layoutSubTab = "equal";
    }
    if (Number(state.focusedRoomId) === rid) {
      state.focusedRoomId = state.watchingIds[0] || null;
    }
    // 不把原发送目标改成其他房间。草稿的有效性由发送前检查决定。
    onChange(rid);
  }

  return { addWatchingRoom, removeWatchingRoom };
}
