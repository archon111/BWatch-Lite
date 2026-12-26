import test from "node:test";
import assert from "node:assert/strict";
import { createMessages } from "../src/danmaku/messages.js";
import { createDanmakuFilter } from "../src/danmaku/filter.js";
import { createSelfTracker } from "../src/danmaku/self.js";

function regular(id) {
  const metadata = [];
  metadata[15] = {extra: JSON.stringify({id_str:id})};
  return {cmd:"DANMU_MSG:4", info:[metadata,"demo",[1,"test"],[3,"example"]]};
}

function checkDuplicates() {
  const shown = [];
  const { handleDanmuCmd, danmakuHistory } = createMessages(String, item => shown.push(item.text));
  const sc = {cmd:"SUPER_CHAT_MESSAGE", data:{id:2, message:"sc", price:10}};
  handleDanmuCmd(regular("2"), 1);
  handleDanmuCmd(regular("2"), 1);
  handleDanmuCmd(regular("2"), 2);
  handleDanmuCmd(sc, 1);
  handleDanmuCmd(sc, 1);
  handleDanmuCmd(regular(""), 1);
  handleDanmuCmd(regular(""), 1);
  assert.deepEqual(shown, ["demo","demo","sc","demo","demo"]);
  assert.equal(danmakuHistory.length, 5);
  assert.equal(danmakuHistory[0].medal.level, 3);
}
test("同房同类型按消息 ID 去重，跨房、跨类型和缺少 ID 都保留", checkDuplicates);

test("异常 extra 回退到 ct，去重窗口 600 条，历史只留 260 条", () => {
  const { handleDanmuCmd, danmakuHistory } = createMessages(String, () => {});
  const msg = regular("a");
  msg.info[0][15].extra = "{";
  msg.info[9] = {ct:"old"};
  handleDanmuCmd(msg, 1);
  handleDanmuCmd(msg, 1);
  assert.equal(danmakuHistory.length, 1);
  for (let i=1; i<=600; i++) handleDanmuCmd(regular(i), 1);
  handleDanmuCmd(msg, 1);
  assert.equal(danmakuHistory.length, 260);
  assert.equal(danmakuHistory.at(-1).id, "old");
});

test("当前房、聚合勾选和醒目留言使用同一筛选规则", () => {
  const state = {watchingIds:[1,2], focusedRoomId:2, dmScope:"current", dmAggregateIds:[1,3]};
  const items = [1,2,3].flatMap(roomId => ["normal","sc"].map(type => ({roomId,type})));
  const filter = createDanmakuFilter(state);
  const shown = () => items.filter(filter.visibleMessages()).map(item => item.roomId);
  assert.deepEqual(shown(), [2,2]);
  state.dmScope = "all";
  assert.deepEqual(shown(), [1,1]);
  state.dmType = "sc";
  state.dmAggregateIds = null;
  assert.deepEqual(shown(), [1,2]);
  state.dmAggregateIds = [];
  assert.deepEqual(shown(), []);
});

test("自发标记先看用户，再按同房同文匹配一次，重复渲染保留标记", () => {
  const self = createSelfTracker(() => 1);
  const message = {text:"demo", roomId:1};
  self.recordSelfDanmaku(1, "demo");
  assert.equal(self.isSelfDanmakuItem({...message, uid:2}), false);
  assert.equal(self.isSelfDanmakuItem({...message, roomId:2}), false);
  assert.equal(self.isSelfDanmakuItem(message), true);
  assert.equal(self.isSelfDanmakuItem(message), true);
  assert.equal(self.isSelfDanmakuItem({text:"demo", roomId:1}), false);
});
