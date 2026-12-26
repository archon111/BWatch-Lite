import test from "node:test";
import assert from "node:assert/strict";
import { classifyAddInput } from "../src/ui/rooms/add.js";
import { resizeSidebar, createSidebar } from "../src/ui/sidebar.js";

function checkResize() {
  const original = {width:380, height:250};
  assert.deepEqual(resizeSidebar("left", original, 45, 20), {sidebarWidth:425});
  assert.deepEqual(resizeSidebar("right", original, 45, 20), {sidebarWidth:335});
  assert.deepEqual(resizeSidebar("top", original, 45, 20), {sidebarHeight:270});
  assert.deepEqual(resizeSidebar("bottom", original, 45, 20), {sidebarHeight:230});
  assert.deepEqual(resizeSidebar("left", original, -500, 0), {sidebarWidth:280});
  assert.deepEqual(resizeSidebar("bottom", original, 0, -500), {sidebarHeight:540});
}
test("停靠边缘决定尺寸增长方向，拖动不越过限制", checkResize);

function checkDisposal() {
  const state = {activeTab:"rooms", roomSubTab:"following"};
  const events = [];
  const render = createSidebar({
    state, stopMeters:() => events.push("stop"), closeComposerPopup:() => events.push("close"),
    disposeFollowing:() => events.push("dispose"),
    panels:{rooms:() => events.push("rooms"), layout:() => events.push("layout")},
  });
  const panel = {};
  render(panel);
  assert.deepEqual(events, ["stop","close","rooms"]);
  state.activeTab = "layout";
  render(panel);
  assert.deepEqual(events.slice(3), ["stop","close","dispose","layout"]);
  assert.equal(panel.className, "bw-sb-content tab-layout");
}
test("关注页内刷新保留分页，进入其他面板释放观察器、弹窗和电平任务", checkDisposal);

test("添加页区分数字直播间、视频编号和关键词", () => {
  assert.deepEqual(classifyAddInput(" 2 "), {kind:"room",roomId:2});
  assert.deepEqual(classifyAddInput("av2"), {kind:"vod",vodId:{bvid:null,aid:2}});
  assert.deepEqual(classifyAddInput(" demo "), {kind:"keyword",keyword:"demo"});
  assert.equal(classifyAddInput("").kind, "empty");
});
