import { isOffline } from "../api/rooms.js";
import { MAX_WATCHING } from "./watching.js";

//! src/rooms/monitor.js · 串行轮询。基线用于记录状态，后续变化才触发提醒。
function updateSavedDetails(saved, fresh, status) {
  if (Number(saved.live_status) === status && (!fresh.title || saved.title === fresh.title)) return false;
  saved.live_status = status;
  if (fresh.title) saved.title = fresh.title;
  if (fresh.area_name) saved.area_name = fresh.area_name;
  if (fresh.uname) saved.uname = fresh.uname;
  return true;
}

export function createLiveMonitor({
  state, activeInstances, lastLiveStatusMap, isHidden, fetchBatchRoomsStatus, fetchFollowingPage,
  triggerLiveStartAlert, addWatchingRoom, handleWatchedRoomOffline, showToast, onChange,
}) {
  let liveBaselineReady = false;
  let liveCheckTail = Promise.resolve();
  const pendingLiveChecks = new Map();
  const autoWatchedInSession = new Set();

  function checkLiveStatusChanges(isBaseline = false) {
    // 仅合并同类待执行检测，执行期间的新请求留到下一轮。
    if (pendingLiveChecks.has(isBaseline)) return pendingLiveChecks.get(isBaseline);

    const check = liveCheckTail.then(() => {
      pendingLiveChecks.delete(isBaseline);
      return runLiveStatusCheck(isBaseline);
    });
    pendingLiveChecks.set(isBaseline, check);
    liveCheckTail = check.catch((err) => console.warn("[BWatch] 开播状态检测失败", err));
    return check;
  }

  async function runLiveStatusCheck(isBaseline) {
    const watchingIds = (state.watchingIds || []).map(Number).filter(Boolean);
    const hasWatching = watchingIds.length > 0;
    const hasAutoWatch = (state.savedRooms || []).some((r) =>
      Boolean(r.autoWatch),
    );

    if (!state.notifyEnabled && !isBaseline && !hasWatching && !hasAutoWatch)
      return;
    if (
      isHidden() &&
      !state.notifyDesktop &&
      !isBaseline &&
      !hasWatching &&
      !hasAutoWatch
    ) {
      return;
    }

    const savedIds = state.savedRooms.map((r) => Number(r.room_id));
    const queryIds = [...new Set([...savedIds, ...watchingIds])];
    const observed = new Map(activeInstances);
    const statusMap = await fetchBatchRoomsStatus(queryIds);
    let savedDirty = false;

    const prevStatusSnapshot = new Map();
    for (const wid of watchingIds) {
      prevStatusSnapshot.set(wid, lastLiveStatusMap.get(wid));
    }

    for (const saved of state.savedRooms) {
      const rid = Number(saved.room_id);
      const fresh = statusMap.get(rid);
      if (!fresh) continue;

      const realRid = Number(fresh.room_id || rid);
      const prevStatus = lastLiveStatusMap.has(rid)
        ? Number(lastLiveStatusMap.get(rid))
        : saved.live_status !== undefined
          ? Number(saved.live_status)
          : undefined;
      const currStatus = Number(fresh.live_status);

      if (updateSavedDetails(saved, fresh, currStatus)) savedDirty = true;

      lastLiveStatusMap.set(rid, currStatus);
      if (realRid !== rid) lastLiveStatusMap.set(realRid, currStatus);

      if (currStatus !== 1) {
        autoWatchedInSession.delete(rid);
        autoWatchedInSession.delete(realRid);
        continue;
      }

      const justWentLive =
        !isBaseline &&
        liveBaselineReady &&
        prevStatus !== undefined &&
        prevStatus !== 1;
      const shouldNotify = Boolean(state.notifyEnabled && saved.notify);
      const shouldAutoWatch = Boolean(saved.autoWatch);

      const watchingSet = new Set((state.watchingIds || []).map(Number));
      if (watchingSet.has(rid) || watchingSet.has(realRid)) {
        autoWatchedInSession.add(rid);
        autoWatchedInSession.add(realRid);
      }

      if (justWentLive && shouldNotify) triggerLiveStartAlert(saved);
      if (
        shouldAutoWatch &&
        watchingSet.size < MAX_WATCHING &&
        !watchingSet.has(rid) &&
        !watchingSet.has(realRid) &&
        !autoWatchedInSession.has(rid) &&
        !autoWatchedInSession.has(realRid)
      ) {
        addWatchingRoom(rid);
        const updatedSet = new Set((state.watchingIds || []).map(Number));
        if (updatedSet.has(rid) || updatedSet.has(realRid)) {
          autoWatchedInSession.add(rid);
          autoWatchedInSession.add(realRid);
          showToast(`已自动将 ${saved.uname || `主播 ${rid}`} 加入导播画面`);
        }
      }
    }

    if (state.notifyAllFollowing) {
      try {
        const { list: liveFollowings } = await fetchFollowingPage(1);
        const liveSet = new Set(liveFollowings.map((x) => Number(x.room_id)));

        for (const item of liveFollowings) {
          const rid = Number(item.room_id);
          const prevStatus = lastLiveStatusMap.get(rid);
          lastLiveStatusMap.set(rid, 1);

          if (!isBaseline && liveBaselineReady && state.notifyEnabled) {
            const alreadyHandledBySaved = state.savedRooms.some(
              (s) => Number(s.room_id) === rid,
            );
            if (!alreadyHandledBySaved && prevStatus !== 1) {
              triggerLiveStartAlert(item);
            }
          }
        }

        for (const [rid, st] of lastLiveStatusMap.entries()) {
          if (st === 1 && !liveSet.has(rid) && !statusMap.has(rid)) {
            lastLiveStatusMap.set(rid, 0);
            autoWatchedInSession.delete(rid);
          }
        }
      } catch (_) { }
    }

    if (!isBaseline && hasWatching) {
      const autoClose = state.autoCloseOffline !== false;
      const ending = new Set(watchingIds.filter(id => isOffline(statusMap.get(id))));
      for (const wid of ending) {
        if (observed.get(wid) !== activeInstances.get(wid)) continue;
        const fresh = statusMap.get(wid);
        if (autoClose || prevStatusSnapshot.get(wid) === 1) {
          savedDirty = true;
          autoWatchedInSession.delete(wid);
          handleWatchedRoomOffline(wid, fresh, ending);
        }
      }
    }

    if (savedDirty) onChange();

    if (isBaseline && (queryIds.length === 0 || statusMap.size > 0)) {
      liveBaselineReady = true;
    }
  }

  return { checkLiveStatusChanges, baselineReady: () => liveBaselineReady };
}
