import { normalizeSavedRooms } from "../config.js";
import { normalizeSearchMediaUrl } from "../api/search.js";

//! src/rooms/favorites.js · 维护本地收藏和监控基线，不改变网站上的关注关系。
export function buildSavedRoomPayload(item, notifyFlag) {
  return {
    room_id: Number(item.room_id),
    short_id: Number(item.short_id || 0),
    uid: Number(item.uid || 0),
    uname: item.uname || `主播_${item.room_id}`,
    face: normalizeSearchMediaUrl(item.face || ""),
    title: item.title || `直播间 ${item.room_id}`,
    area_name: item.area_name || "",
    live_status: Number(item.live_status) === 1 ? 1 : 0,
    online: Number(item.online || 0),
    cover: normalizeSearchMediaUrl(item.cover || ""),
    notify: Boolean(notifyFlag),
    autoWatch: false,
  };
}

export function createFavorites({ state, lastLiveStatusMap, fetchRoomInfo, onDetails }) {
  const roomInfoFetchPending = new Set();

  function getRoomDisplayName(roomId) {
    const rid = Number(roomId);
    const saved = state.savedRooms.find(
      (r) => Number(r.room_id) === rid || Number(r.short_id) === rid,
    );
    if (saved && saved.uname && !/^主播_\d+$/.test(saved.uname)) {
      return saved.uname;
    }
    if (!roomInfoFetchPending.has(rid)) {
      roomInfoFetchPending.add(rid);
      fetchRoomInfo(rid)
        .then((info) => {
          roomInfoFetchPending.delete(rid);
          if (!info || !info.uname || /^主播_\d+$/.test(info.uname)) return;
          const idx = state.savedRooms.findIndex(
            (r) =>
              Number(r.room_id) === info.room_id || Number(r.short_id) === rid,
          );
          if (idx >= 0) {
            state.savedRooms[idx] = Object.assign(
              {},
              state.savedRooms[idx],
              info,
            );
          } else {
            state.savedRooms.push(info);
          }
          state.savedRooms = normalizeSavedRooms(state.savedRooms);
          onDetails();
        })
        .catch(() => {
          roomInfoFetchPending.delete(rid);
        });
    }
    return saved?.uname || `直播间 ${rid}`;
  }

  function saveRoomInfo(info, notify) {
    const rid = Number(info.room_id || info.roomid || info.id || 0);
    if (!(rid > 0)) return;
    const idx = state.savedRooms.findIndex(r => Number(r.room_id ?? r.roomid ?? r.id) === rid);
    const previous = state.savedRooms[idx];
    const item = { ...previous, ...info, room_id: rid, notify, autoWatch: previous?.autoWatch ?? false };
    if (idx >= 0) state.savedRooms[idx] = item;
    else state.savedRooms.unshift(item);
    state.savedRooms = normalizeSavedRooms(state.savedRooms);
    lastLiveStatusMap.set(rid, info.live_status);
  }

  function addFavorite(item, append = false) {
    if (append) state.savedRooms.push(item);
    else state.savedRooms.unshift(item);
    state.savedRooms = normalizeSavedRooms(state.savedRooms);
    lastLiveStatusMap.set(Number(item.room_id), Number(item.live_status) === 1 ? 1 : 0);
  }

  function removeFavorite(rid) {
    state.savedRooms = state.savedRooms.filter((r, idx) => {
      const rawId = Number(r.room_id ?? r.roomid ?? r.id ?? 0);
      const itemKey = rawId || -(idx + 1);
      return itemKey !== rid && rawId !== rid;
    });
    if (rid > 0) lastLiveStatusMap.delete(rid);
  }

  function toggleAutoWatch(item) {
    item.autoWatch = !item.autoWatch;
    if (item.autoWatch) item.notify = true;
    state.savedRooms = normalizeSavedRooms(state.savedRooms);
  }

  return { getRoomDisplayName, saveRoomInfo, addFavorite, removeFavorite, toggleAutoWatch };
}
