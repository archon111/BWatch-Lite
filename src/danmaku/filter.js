//! src/danmaku/filter.js · 每批消息只计算一次聚合范围，历史列表和实时追加共用。
export function createDanmakuFilter(state) {
  function getDmAggregateRoomSet() {
    const watching = (state.watchingIds || []).map(Number).filter(Boolean);
    if (!Array.isArray(state.dmAggregateIds)) {
      return new Set(watching);
    }
    return new Set(
      state.dmAggregateIds.map(Number).filter((id) => watching.includes(id)),
    );
  }

  function visibleMessages(aggregate = getDmAggregateRoomSet()) {
    const fallback = Number(state.mainRoomId) || state.watchingIds[0] || 0;
    const target = Number(state.focusedRoomId || fallback);
    return dm => {
      if (state.dmType === "sc" && dm.type !== "sc") return false;
      if (state.dmScope === "current") return !target || Number(dm.roomId) === target;
      return aggregate.has(Number(dm.roomId));
    };
  }

  return { getDmAggregateRoomSet, visibleMessages };
}
