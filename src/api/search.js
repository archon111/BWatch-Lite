//! src/api/search.js · 合并用户与直播间两类搜索结果，按最新开播状态排序。
export function stripHtmlTags(str) {
  return String(str || "").replace(/<[^>]*>/g, "");
}

export function normalizeSearchMediaUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return "";
  if (raw.startsWith("//")) return `https:${raw}`;
  return raw.replace(/^http:/i, "https:");
}

export function createLiveSearch({ safeFetchJson, encWbi, fetchBatchRoomsStatus }) {
  return async function searchLiveRooms(keyword) {
    const q = String(keyword || "").trim();
    if (!q) return [];

    const fetchType = async (searchType) => {
      const qs = await encWbi({
        search_type: searchType,
        keyword: q,
        page: 1,
        page_size: 16,
      });
      const json = await safeFetchJson(
        `https://api.bilibili.com/x/web-interface/wbi/search/type?${qs}`,
      );
      if (json.code !== 0) {
        throw new Error(json.message || `直播搜索(${searchType})失败`);
      }
      return Array.isArray(json.data?.result) ? json.data.result : [];
    };

    const [userRes, roomRes] = await Promise.allSettled([
      fetchType("live_user"),
      fetchType("live_room"),
    ]);

    if (userRes.status === "rejected" && roomRes.status === "rejected") {
      throw userRes.reason || roomRes.reason || new Error("直播间搜索失败");
    }

    const merged = new Map();
    const upsertRoom = (item, source) => {
      const rid = Number(item?.roomid || item?.room_id || 0);
      if (!rid) return;
      const isLive =
        Number(item?.live_status) === 1 ||
        item?.is_live === true ||
        Number(item?.is_live) === 1;
      const uname = stripHtmlTags(item?.uname || "");
      const title = stripHtmlTags(item?.title || "");
      const face = normalizeSearchMediaUrl(item?.uface || item?.face || "");
      const cover = normalizeSearchMediaUrl(
        item?.cover || item?.user_cover || "",
      );
      const area = stripHtmlTags(item?.cate_name || item?.area_name || "");
      const online = Number(item?.online || 0);
      const uid = Number(item?.uid || 0);

      if (!merged.has(rid)) {
        merged.set(rid, {
          room_id: rid,
          short_id: 0,
          uid,
          uname: uname || `主播_${rid}`,
          face,
          title,
          area_name: area,
          cover,
          live_status: isLive ? 1 : 0,
          online,
          _order: merged.size,
        });
      } else {
        const cur = merged.get(rid);
        if (!cur.uid && uid) cur.uid = uid;
        if ((!cur.uname || /^主播_\d+$/.test(cur.uname)) && uname) {
          cur.uname = uname;
        }
        if (source === "live_user" && face) cur.face = face;
        else if (!cur.face && face) cur.face = face;
        if (!cur.title && title) cur.title = title;
        if (!cur.cover && cover) cur.cover = cover;
        if (!cur.area_name && area) cur.area_name = area;
        if (online > cur.online) cur.online = online;
        if (isLive) cur.live_status = 1;
      }
    };

    if (userRes.status === "fulfilled") {
      userRes.value.forEach((item) => upsertRoom(item, "live_user"));
    }
    if (roomRes.status === "fulfilled") {
      roomRes.value.forEach((item) => upsertRoom(item, "live_room"));
    }

    const list = [...merged.values()].slice(0, 24);
    if (list.length > 0) {
      const statusMap = await fetchBatchRoomsStatus(list.map((x) => x.room_id));
      for (const item of list) {
        const fresh = statusMap.get(item.room_id);
        if (!fresh) continue;
        if (fresh.room_id > 0 && fresh.room_id !== item.room_id) {
          item.short_id = item.room_id;
          item.room_id = fresh.room_id;
        }
        if (fresh.uname) item.uname = fresh.uname;
        if (fresh.title) item.title = fresh.title;
        if (fresh.area_name) item.area_name = fresh.area_name;
        if (fresh.cover) item.cover = normalizeSearchMediaUrl(fresh.cover);
        item.live_status = Number(fresh.live_status) === 1 ? 1 : 0;
      }
    }

    // 合并短号还原为真实房号后可能出现的重复项
    const finalMap = new Map();
    for (const item of list) {
      if (!finalMap.has(item.room_id)) {
        finalMap.set(item.room_id, item);
      } else {
        const cur = finalMap.get(item.room_id);
        if (!cur.face && item.face) cur.face = item.face;
        if (!cur.title && item.title) cur.title = item.title;
        if (!cur.area_name && item.area_name) cur.area_name = item.area_name;
        if (item.online > cur.online) cur.online = item.online;
        if (item.live_status === 1) cur.live_status = 1;
      }
    }

    return [...finalMap.values()].sort((a, b) => {
      if (a.live_status !== b.live_status) return b.live_status - a.live_status;
      if (a.online !== b.online) return b.online - a.online;
      return a._order - b._order;
    });
  };
}
