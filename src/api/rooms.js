//! src/api/rooms.js · 接口只接受明确的状态。未知值交给监控层跳过。
export function liveStatus(value) {
  return [0, 1, 2, "0", "1", "2"].includes(value) ? Number(value) : undefined;
}

export function isOffline(info) {
  const status = liveStatus(info?.live_status);
  return status === 0 || status === 2;
}

function followingPageInfo(data, page, rawCount) {
  const more = data?.has_more;
  const pages = Number(data?.totalPage ?? data?.total_page);
  const liveCount = Number(data?.live_count ?? NaN);
  const hasMore = rawCount > 0 &&
    (more != null ? Boolean(Number(more)) : !pages || page < pages);
  return { hasMore, liveCount };
}

export function createRoomApi(safeFetchJson) {
  const realRoomIdCache = new Map();

  async function resolveRealRoomId(roomId) {
    const rid = Number(roomId);
    if (!rid) return rid;
    if (realRoomIdCache.has(rid)) return realRoomIdCache.get(rid);

    try {
      const json = await safeFetchJson(
        `https://api.bilibili.com/room/v1/Room/room_init?id=${rid}`,
      );
      const realId = Number(json.data?.room_id || rid);
      realRoomIdCache.set(rid, realId);
      realRoomIdCache.set(realId, realId);
      return realId;
    } catch (_) {
      return rid;
    }
  }

  async function fetchRoomInfo(roomId, { signal } = {}) {
    const json = await safeFetchJson(
      `https://api.live.bilibili.com/xlive/web-room/v1/index/getInfoByRoom?room_id=${roomId}`,
      { signal },
    );
    if (json.code !== 0 || !json.data)
      throw new Error(json.message || "获取直播间信息失败");

    const r = json.data.room_info || {};
    const a = json.data.anchor_info?.base_info || {};
    const realId = Number(r.room_id || roomId);
    realRoomIdCache.set(Number(roomId), realId);
    realRoomIdCache.set(realId, realId);
    if (r.short_id) realRoomIdCache.set(Number(r.short_id), realId);

    return {
      room_id: realId,
      short_id: Number(r.short_id || 0),
      uid: Number(r.uid || 0),
      uname: a.uname || `主播_${realId}`,
      face: a.face || "",
      title: r.title || `直播间 ${realId}`,
      area_name: r.area_name || "",
      live_status: liveStatus(r.live_status),
      online: Number(r.online || 0),
      cover: r.cover || r.keyframe || "",
      notify: true,
      autoWatch: false,
    };
  }

  async function fetchFollowingPage(page) {
    // 请求 50 条时接口会重复返回首页，使用实测可翻页的每页 10 条。
    const url =
      `https://api.live.bilibili.com/xlive/web-ucenter/user/following?page=${page}&page_size=10&ignoreRecord=1&hit_ab=true`;
    const json = await safeFetchJson(url);
    if (json.code !== 0) {
      throw new Error(json.message || "获取关注列表失败，请确认已登录 B站");
    }

    const rawItems = Array.isArray(json.data?.list)
      ? json.data.list
      : Array.isArray(json.data?.rooms)
        ? json.data.rooms
        : [];

    const list = rawItems
      .filter(
        (item) =>
          item.live_status === undefined || Number(item.live_status) === 1,
      )
      .map((item) => {
        const rid = Number(item.roomid || item.room_id);
        if (rid) realRoomIdCache.set(rid, rid);
        return {
          room_id: rid,
          uid: Number(item.uid || 0),
          uname: item.uname || "",
          face: item.face || "",
          title: item.title || "",
          area_name: item.area_name || "",
          live_status: 1,
          online: Number(item.online || 0),
        };
      })
      .filter((x) => Boolean(x.room_id));

    return { list, ...followingPageInfo(json.data, page, rawItems.length) };
  }

  async function fetchBatchRoomsStatus(roomIds) {
    const uniqueIds = [...new Set(roomIds.map(Number).filter(Boolean))];
    const resultMap = new Map();
    if (uniqueIds.length === 0) return resultMap;

    for (let i = 0; i < uniqueIds.length; i += 30) {
      const chunk = uniqueIds.slice(i, i + 30);
      const qs = chunk.map((id) => `room_ids=${id}`).join("&");
      try {
        const json = await safeFetchJson(
          `https://api.live.bilibili.com/xlive/web-room/v1/index/getRoomBaseInfo?req_biz=web_room_componet&${qs}`,
        );
        if (json.code !== 0) continue;
        const byRoom = json.data?.by_room_ids || {};
        for (const key of Object.keys(byRoom)) {
          const info = byRoom[key];
          if (liveStatus(info?.live_status) === undefined) continue;
          const rid = Number(info.room_id || key);
          const item = {
            room_id: rid,
            uid: Number(info.uid || 0),
            uname: info.uname || "",
            title: info.title || "",
            area_name: info.area_name || "",
            cover: info.cover || "",
            live_status: liveStatus(info.live_status),
          };
          resultMap.set(rid, item);
          const queryKey = Number(key);
          if (queryKey && queryKey !== rid) {
            resultMap.set(queryKey, item);
          }
          const shortId = Number(info.short_id || 0);
          if (shortId && shortId !== rid) {
            resultMap.set(shortId, item);
          }
        }
      } catch (_) { }
    }
    return resultMap;
  }

  return {
    resolveRealRoomId, fetchRoomInfo, fetchFollowingPage, fetchBatchRoomsStatus,
  };
}
