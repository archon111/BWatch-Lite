//! src/rooms/following.js · 一个关注页持有一个分页器。重试沿用原页码，退出后丢弃迟到的响应。
export function createFollowingPager(fetchFollowingPage) {
  const rooms = new Map();
  let disposed = false;
  const pager = {
    rooms, page: 0, loading: false, hasMore: true, error: "",
    dispose() { disposed = true; },
    async loadMore() {
      if (disposed || pager.loading || !pager.hasMore) return [];
      pager.loading = true;
      pager.error = "";
      try {
        const result = await fetchFollowingPage(pager.page + 1);
        if (disposed) return [];
        const batch = new Map();
        for (const room of result.list) {
          if (!rooms.has(room.room_id)) batch.set(room.room_id, room);
        }
        for (const [rid, room] of batch) rooms.set(rid, room);
        pager.page++;
        pager.hasMore = result.hasMore &&
          !(result.liveCount >= 0 && rooms.size >= result.liveCount);
        return [...batch.values()];
      } catch (err) {
        if (!disposed) pager.error = err.message || "获取关注列表失败";
        return [];
      } finally {
        pager.loading = false;
      }
    },
  };
  return pager;
}
