import test from "node:test";
import assert from "node:assert/strict";
import { createComposer } from "../src/danmaku/composer.js";
import { createState } from "../src/config.js";

test("新配置和旧版自动记录的房间默认跟随聚焦，明确固定的目标保持不变", () => {
  assert.equal(createState().dmFollow, true);
  const saved = {watchingIds:[1,2], focusedRoomId:2, dmSendRoomId:3};
  const state = createState(saved);
  const app = createComposer({state, interruptions:new Map()});
  assert.equal(app.getDmSendRoomId(), 2);
  state.focusedRoomId = 1;
  assert.equal(app.getDmSendRoomId(), 1);
  const fixed = createComposer({state:createState({...saved, dmFollow:false}), interruptions:new Map()});
  assert.equal(fixed.getDmSendRoomId(), 3);
  assert.equal(fixed.canSendTo(3), false);
});

function setupComposer() {
  const state = {watchingIds:[1,2], focusedRoomId:1, dmFollow:true};
  const interruptions = new Map();
  const sent = [];
  const api = createComposer({
    state, interruptions, resolveRealRoomId:async id => id + 10,
    postDanmaku:async (id, text) => sent.push([id,text]),
  });
  return { ...api, state, interruptions, sent };
}

test("跟随聚焦只影响新草稿，原房间移除后禁止改投", async () => {
  const app = setupComposer();
  app.updateDraft("demo");
  app.state.focusedRoomId = 2;
  assert.equal(app.getDmSendRoomId(), 1);
  await app.sendLiveDanmaku(1, "demo");
  assert.deepEqual(app.sent, [[11, "demo"]]);
  app.state.watchingIds = [2];
  assert.equal(app.canSendTo(app.getDmSendRoomId()), false);
  await assert.rejects(app.sendLiveDanmaku(1, "demo"), /暂停/);
  assert.equal(app.sent.length, 1);
  assert.equal(app.draft.text, "demo");
  app.updateDraft("");
  assert.equal(app.getDmSendRoomId(), 2);
});

test("解析短号期间断流，文字与表情都不得发出", async () => {
  const app = setupComposer();
  app.state.dmFollow = false;
  app.state.dmSendRoomId = 2;
  assert.equal(app.getDmSendRoomId(), 2);
  const a = app.sendLiveDanmaku(2, "demo");
  const b = app.sendLiveDanmaku(2, "face", {dmType:1});
  app.interruptions.set(2, {});
  await assert.rejects(a, /暂停/);
  await assert.rejects(b, /暂停/);
  assert.deepEqual(app.sent, []);
});

test("等待表情房号时跟随目标切换，原房间仍在观看也要取消发送", async () => {
  const app = setupComposer();
  const pending = app.sendLiveDanmaku(1, "face", {dmType:1});
  app.state.focusedRoomId = 2;
  await assert.rejects(pending, /暂停/);
  assert.deepEqual(app.sent, []);
});
