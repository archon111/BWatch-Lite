import test from "node:test";
import assert from "node:assert/strict";
import { createState } from "../src/config.js";
import { createSceneModel } from "../src/scenes/model.js";
import { createSceneSession } from "../src/scenes/session.js";

function fixture() {
  const state = createState({watchingIds:[1,2], director:{mode:"multi",mains:[1],order:[1,2]}});
  const model = createSceneModel({
    state, hasActiveVod:() => !!state.activeVod,
    isRoomAudioOnly:id => !!state.streamPrefs[id]?.audioOnly,
    getStreamPref:id => state.streamPrefs[id] ??= {},
    getAudioPref:id => state.audioPrefs[id] ??= {},
    getVisibleStageItems:() => state.watchingIds,
  });
  return { state, model };
}

test("选择字段且深复制，排除发送目标、临时播放信息与场景历史", () => {
  const {state,model} = fixture();
  state.activeVod = {aid:3,page:2,temporary:"omit"};
  state.dmSendRoomId = 2;
  state.dmScope = "all";
  state.sceneSession = {origin:{extra:"omit"}};
  const data = model.captureScene(["positions","vod","chat"]);
  state.director.order.reverse();
  assert.deepEqual(data.positions.order,[1,2]);
  assert.deepEqual(data.vod,{aid:3,page:2});
  assert.deepEqual(data.chat,{dmScope:"all",dmType:"normal",dmAggregateIds:null});
  assert.deepEqual(Object.keys(data),["positions","vod","chat"]);
});

test("预览四种策略和分集冲突不会替换播放列表", () => {
  const {state,model} = fixture();
  state.activeVod = {aid:1,page:2};
  state.streamPrefs[2] = {audioOnly:true};
  const before = structuredClone(state);
  for (const [strategy, ids] of [
    ["listen",[3,2]],["merge",[3,1,2]],["background",[3,1,2]],["replace",[3]],
  ]) {
    const plan = model.scenePlan({rooms:[3],vod:{aid:1,page:1}},strategy);
    assert.deepEqual(plan.ids, ids);
    assert.equal(plan.conflict, true);
  }
  assert.deepEqual(state,before);
});

test("仅位置场景先匹配仍存在的画面，锁定和画布坐标跟随剩余位置", () => {
  const {state, model} = fixture();
  state.director.locked = [1];
  state.director.canvas = {1:[5,5,40,40]};
  const data = model.captureScene(["positions"]);
  state.watchingIds = [2,3];
  model.applySceneData(data, model.scenePlan(data,"replace"));
  assert.deepEqual(state.director.order,[3,2]);
  assert.deepEqual(state.director.locked,[3]);
  state.director.canvas[3][0] = 35;
  assert.equal(data.positions.canvas[1][0],5);
});

test("取消场景不变，返回保留临时修改，恢复进入前结束历史", () => {
  const {state,model} = fixture();
  let accept = false;
  const session = createSceneSession({
    state, model, refreshScenes(){}, showToast(){}, onExit(){},
    confirmScene(data,strategy,apply) {
      if (accept) apply(model.scenePlan(data,strategy));
    },
  });
  const make = (id,ratio) => {
    const data = model.captureScene(["layout"]);
    data.layout.director.ratio = ratio;
    return {id, name:"demo"+id, fields:["layout"], data};
  };
  const a = make(1,50), b = make(2,60);
  state.scenes.push(a,b);
  const before = structuredClone(state);
  session.switchScene("use",a);
  assert.deepEqual(state,before);
  accept = true;
  session.switchScene("use",a);
  state.director.ratio = 80;
  session.switchScene("use",b);
  assert.equal(state.director.ratio,60);
  session.switchScene("back");
  assert.equal(state.director.ratio,80);
  assert.equal(a.data.layout.director.ratio,50);
  session.switchScene("origin");
  assert.equal(state.director.ratio,70);
  assert.equal(state.sceneSession,null);
});

test("手调比例、新副屏设置及旧值按布局场景隔离，未选布局不覆盖", () => {
  const {state,model}=fixture();
  state.director.ratioByCount={"1/1":75};
  state.director.subTargetWidth=330;
  state.director.subLastRow="left";
  const scene=model.captureScene(["layout"]);
  const without=model.captureScene(["chat"]);
  assert.deepEqual(scene.layout.director.ratioByCount,{"1/1":75});
  assert.equal(scene.layout.director.subTargetWidth,330);
  state.director.ratioByCount["1/1"]=60;
  assert.equal(scene.layout.director.ratioByCount["1/1"],75);
  model.applySceneData(without,model.scenePlan(without,"replace"));
  assert.equal(state.director.ratioByCount["1/1"],60);
  model.applySceneData(scene,model.scenePlan(scene,"replace"));
  assert.equal(state.director.ratioByCount["1/1"],75);
  const old={layout:{director:{mode:"multi",mains:[1],ratio:67}}};
  model.applySceneData(old,model.scenePlan(old,"replace"));
  assert.deepEqual(state.director.ratioByCount,{});
  assert.equal(state.director.legacyRatio,67);
});
