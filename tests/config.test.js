import test from "node:test";
import assert from "node:assert/strict";
import { createState } from "../src/config.js";

function checkLayoutMigration() {
  const presets = [{ id: "main-left-2", mode: "focus" }];
  const a = createState({}, presets);
  a.savedRooms.push({});
  a.director.mains.push(1);
  const b = createState(null, presets);
  assert.deepEqual(b.savedRooms, []);
  assert.deepEqual(b.director.mains, []);
  assert.equal(b.defaultQn, 10000);
  const old = {
    director: { pairDirection: "vertical" },
    savedDirector: { pairDirection: "vertical", layoutByCount: { 2: { mode: "horizontal" } } },
    scenes: [{ name: "示例" }], sceneSession: { dirty: false }, custom: 7,
    layoutPreset: "main-left-2", layoutSubTab: "focus",
  };
  const next = createState(old, presets);
  assert.deepEqual(next.director.layoutByCount[2], {mode:"vertical", lastRow:"stretch"});
  assert.equal(next.savedDirector.layoutByCount[2].mode, "horizontal");
  assert.ok(!("pairDirection" in next.director));
  assert.ok(!("pairDirection" in next.savedDirector));
  assert.equal(next.layoutPreset, "auto");
  assert.equal(createState({...old, mainRoomId:1}, presets).layoutPreset, "main-left-2");
  assert.deepEqual(next.scenes, old.scenes);
  assert.deepEqual(next.sceneSession, old.sceneSession);
  assert.equal(next.custom, 7);
  assert.deepEqual(createState(next, presets), next);
}

test("默认值互不共享，旧双屏方向迁移不覆盖已有偏好", checkLayoutMigration);

test("兼容旧收藏字段，合并提醒、自动观看与开播状态", () => {
  const state = createState({ savedRooms: [
    {roomid: "1", notify:false}, {id:1, autoWatch:true, live_status:1}, {id:2}, null,
  ]});
  assert.equal(state.savedRooms.length, 2);
  assert.deepEqual(state.savedRooms[0], {roomid:"1", room_id:1, notify:true, autoWatch:true, live_status:1});
  assert.equal(state.savedRooms[1].autoWatch, false);
});

test("坏字段单独回退，不抹掉有效混音设置", () => {
  const state = createState({sidebarDock:"?", quickSubTab:null, watchingIds:0, scenes:{},
    streamPrefs:[], priorityIds:"x", audioPrefs:{vod:{volume:0.4}}, dmAggregateIds:0,
    director:{mains:null, order:1, locked:{}, layoutByCount:"bad", grid:null}});
  assert.equal(state.sidebarDock, "left");
  assert.equal(state.quickSubTab, "rooms");
  assert.deepEqual(state.audioPrefs.vod, {volume:0.4});
  for (const list of [state.scenes,state.priorityIds,state.watchingIds,state.director.mains,state.director.locked,state.director.order]) {
    assert.deepEqual(list, []);
  }
  assert.deepEqual(state.streamPrefs,{});
  assert.deepEqual(state.director.layoutByCount,{});
  assert.deepEqual(state.director.grid,{});
  assert.equal(state.dmAggregateIds, null);
});

test("主副屏旧比例仅迁移到确切的原组合，不猜测缺失画面数", () => {
 const old={director:{mode:"multi",mains:[1,2],order:[1,2,3,4,5,6],ratio:70,scroll:true},
 savedDirector:{mode:"multi",mains:[1,2],ratio:65,scroll:false},
 scenes:[{data:{layout:{director:{mode:"multi",mains:[1,2],ratio:60}},positions:{order:[1,2,3,4]}}},
 {data:{layout:{director:{mode:"multi",mains:[1,2],ratio:55}}}}]};
 const next=createState(old);
 assert.deepEqual(next.director.ratioByCount,{"2/4":70});
 assert.equal(next.director.subTargetWidth,320);
 assert.equal(next.director.subLastRow,"center");
 assert.equal(next.savedDirector.legacyRatio,65);
 assert.deepEqual(next.savedDirector.ratioByCount,{});
 assert.deepEqual(next.scenes[0].data.layout.director.ratioByCount,{"2/2":60});
 assert.equal(next.scenes[1].data.layout.director.legacyRatio,55);
 assert.deepEqual(createState(next),next);
 const fresh=createState({});
 assert.deepEqual(fresh.director.ratioByCount,{});
 assert.equal(fresh.director.legacyRatio,null);
});

test("多主屏偏好坏字段独立恢复", () => {
 const d=createState({director:{ratioByCount:{"2/4":80,"throw":50,"3/1":-1},subTargetWidth:0,subLastRow:"bad"}}).director;
 assert.deepEqual(d.ratioByCount,{"2/4":80});
 assert.equal(d.subTargetWidth,320);
 assert.equal(d.subLastRow,"center");
});
