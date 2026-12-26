import { createTimers } from "../timers.js";
import { isOffline } from "../api/rooms.js";

//! src/rooms/interruptions.js · 断流先核实。临时故障可换位，明确下播才按配置移除。
export function createInterruptions({
  state, lastLiveStatusMap, mainSelected, isPlayable, swapSlots, syncComposer,
  fetchRoomInfo, reload, notifyOffline, onHold, removeWatchingRoom, getRoomDisplayName, clock,
}) {
  const director = state.director;
  const interruptions = new Map();

  function clearInterruption(id) {
    const entry = interruptions.get(id);
    if (!entry) return;
    entry.timers.clearAll();
    interruptions.delete(id);
    syncComposer();
  }

  function replacementSlot(excluded = new Set()) {
    return director.order.find(id => !mainSelected(id) && !director.locked.includes(id) &&
      !excluded.has(id) && !interruptions.has(id) && isPlayable(id));
  }

  function scheduleReplacement(id, entry) {
    entry.timers.cancel("replacement");
    if (!director.mode || director.failover === "hold" || !mainSelected(id) || director.locked.includes(id)) return;
    const delay = director.failover === "now" ? 0 : director.seconds * 1000;
    const remaining = Math.max(0, entry.start + delay - Date.now());
    entry.timers.after("replacement", remaining, () => {
      if (interruptions.get(id) !== entry || !director.mode || !mainSelected(id) || director.locked.includes(id)) return;
      const next = replacementSlot();
      if (next) swapSlots(id, next);
    });
  }

  function markInterrupted(id, offline = false, checking = false) {
    let entry = interruptions.get(id);
    if (!entry) {
      entry = { timers: createTimers(clock), start: Date.now(), wasMain: !!director.mode && mainSelected(id) };
      interruptions.set(id, entry);
      syncComposer();
    }
    if (!checking) scheduleReplacement(id, entry);
    if (!offline || entry.offline || !director.mode || !(entry.wasMain || mainSelected(id))) return;
    entry.offline = true;
    const retry = async () => {
      try {
        const info = await fetchRoomInfo(id);
        if (interruptions.get(id) !== entry) return;
        if (Number(info?.live_status) === 1) {
          entry.offline = false;
          reload(id);
          return;
        }
      } catch (_) { }
      if (interruptions.get(id) === entry) entry.timers.after("retry", 30000, retry);
    };
    entry.timers.after("retry", 30000, retry);
  }

  function handleWatchedRoomOffline(roomId, roomInfo, ending = new Set()) {
    const rid = Number(roomId);
    if (!state.watchingIds.includes(rid) || !isOffline(roomInfo)) return;
    const autoClose = state.autoCloseOffline !== false;
    if (!autoClose) {
      if (interruptions.get(rid)?.offline) return;
      markInterrupted(rid, true);
    }
    const saved = state.savedRooms.find((r) => Number(r.room_id) === rid);
    if (saved) {
      saved.live_status = 0;
    }
    lastLiveStatusMap.set(rid, 0);

    const name = roomInfo?.uname || saved?.uname || getRoomDisplayName(rid);
    const msg = autoClose
      ? `主播 ${name} 已下播，已自动关闭直播间`
      : `主播 ${name} 已下播`;
    notifyOffline(msg);

    if (autoClose) {
      clearInterruption(rid);
      if (director.mode === "multi" && director.mains.includes(rid)) {
        const next = state.offlineFill && replacementSlot(ending);
        if (next) {
          director.mains[director.mains.indexOf(rid)] = next;
        } else if (director.mains.length === 1) {
          // 最后一路主屏退出时，不能让初始化逻辑把副屏（含锁定画面）提升为主屏。
          director.subsOnly = true;
        }
      }
      removeWatchingRoom(rid);
    } else {
      onHold(rid);
    }
  }

  return {
    interruptions, markInterrupted, clearInterruption, scheduleReplacement, handleWatchedRoomOffline,
  };
}
