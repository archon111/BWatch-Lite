import test from "node:test";
import assert from "node:assert/strict";
import { createWatching } from "../src/rooms/watching.js";
import { createFavorites } from "../src/rooms/favorites.js";
import { createInterruptions } from "../src/rooms/interruptions.js";
import { createLiveMonitor } from "../src/rooms/monitor.js";
import { fakeClock } from "./clock.js";

test("加入去重和上限，移除同步聚合与聚焦，保留原发送目标", () => {
  const state = { watchingIds:[], dmAggregateIds:[] };
  const {addWatchingRoom, removeWatchingRoom} = createWatching({
    state, onChange(){}, getRoomDisplayName(){}, showToast(){},
  });
  addWatchingRoom(1);
  for (let i=1; i<=13; i++) addWatchingRoom(i);
  assert.equal(state.watchingIds.length, 12);
  assert.equal(state.dmAggregateIds.length, 12);
  state.mainRoomId = 1;
  removeWatchingRoom("1");
  assert.equal(state.focusedRoomId, 2);
  assert.equal(state.mainRoomId, null);
  assert.equal(state.dmSendRoomId, 1);
  assert.ok(!state.dmAggregateIds.includes(1));
});

test("重新添加收藏保留自动观看，删除同步清理上次状态", () => {
  const state = {savedRooms:[{room_id:1, autoWatch:true}]};
  const lastLiveStatusMap = new Map();
  const favorites = createFavorites({state, lastLiveStatusMap});
  favorites.saveRoomInfo({room_id:1, live_status:1, autoWatch:false}, true);
  assert.equal(state.savedRooms.length, 1);
  assert.equal(state.savedRooms[0].autoWatch, true);
  assert.equal(lastLiveStatusMap.get(1), 1);
  favorites.removeFavorite(1);
  assert.equal(state.savedRooms.length, 0);
  assert.equal(lastLiveStatusMap.size, 0);
});

function setupBreak() {
  const clock = fakeClock();
  const director = {mode:"multi", mains:[1], order:[1,2,3,4,5,6], locked:[2], failover:"now"};
  const state = {watchingIds:director.order.slice(), savedRooms:[], director, offlineFill:true};
  const actions = [];
  const api = createInterruptions({
    state, clock, lastLiveStatusMap:new Map(),
    mainSelected:id => director.mains.includes(id), isPlayable:id => id > 3,
    swapSlots:(id,next) => actions.push([id,next]), syncComposer(){},
    notifyOffline(){}, onHold(){}, getRoomDisplayName:() => "demo",
    removeWatchingRoom:id => actions.push(id),
  });
  return { ...api, clock, director, actions, state };
}

test("核实期间不抢先补位，恢复时取消定时任务，临时中断只换位", () => {
  const api = setupBreak();
  api.markInterrupted(1, false, true);
  api.clock.tick(1);
  assert.deepEqual(api.actions, []);
  api.markInterrupted(1);
  api.clearInterruption(1);
  api.clock.tick(1);
  assert.deepEqual(api.actions, []);
  api.markInterrupted(1);
  api.clock.tick(1);
  assert.deepEqual(api.actions, [[1,4]]);
});

function checkReplacement() {
  const api = setupBreak();
  for (const live_status of [null, undefined, false, "", -1, 1]) {
    api.handleWatchedRoomOffline(1, {live_status});
  }
  assert.deepEqual(api.actions, []);
  api.markInterrupted(4);
  api.handleWatchedRoomOffline(1, {live_status:"2"}, new Set([1,5]));
  assert.deepEqual(api.director.mains, [6]);
  assert.deepEqual(api.actions, [1]);
}
test("状态未知时不移除，确认下播后跳过锁定、不可播、同批下播和中断的副屏", checkReplacement);

test("不补位时只留副屏，关闭自动退出后保留原房间并在销毁时取消重试", () => {
  const api = setupBreak();
  api.state.offlineFill = false;
  api.handleWatchedRoomOffline(1, {live_status:0});
  assert.equal(api.director.subsOnly, true);
  const held = setupBreak();
  held.state.autoCloseOffline = false;
  held.handleWatchedRoomOffline(1, {live_status:0});
  assert.deepEqual(held.actions, []);
  assert.ok(held.interruptions.get(1).offline);
  held.clearInterruption(1);
  assert.equal(held.clock.count(), 0);
});

function monitoring(fetchBatchRoomsStatus) {
  const state = {savedRooms:[], watchingIds:[1,2], notifyEnabled:true};
  const ended = [], opened = [], alerts = [];
  const activeInstances = new Map([[1,{}],[2,{}]]);
  const api = createLiveMonitor({
    state, activeInstances, lastLiveStatusMap:new Map(), fetchBatchRoomsStatus,
    isHidden:() => false, onChange(){}, showToast(){},
    handleWatchedRoomOffline:(id,info,ids) => ended.push([id,...ids]),
    triggerLiveStartAlert:item => alerts.push(item.room_id),
    addWatchingRoom:id => { opened.push(id); state.watchingIds.push(id); },
  });
  return {...api, state, activeInstances, ended, opened, alerts};
}

async function checkStalePoll() {
  let release;
  const api = monitoring(() => new Promise(resolve => { release = resolve; }));
  const a = api.checkLiveStatusChanges(false);
  assert.equal(a, api.checkLiveStatusChanges(false));
  await Promise.resolve();
  api.activeInstances.set(1, {});
  release(new Map([[1,{live_status:0}], [2,{live_status:2}]]));
  await a;
  assert.deepEqual(api.ended, [[2,1,2]]);
}
test("合并排队检查，过期响应不能关闭重开的实例，同批下播统一排除", checkStalePoll);

test("基线不重复报开播，用户关闭后本次开播不再自动加入", async () => {
  let status = 0;
  const api = monitoring(async () => new Map([[3, {live_status:status}]]));
  api.state.savedRooms = [{room_id:3, notify:true, autoWatch:true}];
  await api.checkLiveStatusChanges(true);
  assert.equal(api.baselineReady(), true);
  status = 1;
  await api.checkLiveStatusChanges(false);
  api.state.watchingIds = [1,2];
  await api.checkLiveStatusChanges(false);
  assert.deepEqual(api.opened, [3]);
  assert.deepEqual(api.alerts, [3]);
});
