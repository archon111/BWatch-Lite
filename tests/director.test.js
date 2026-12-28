import test from "node:test";
import assert from "node:assert/strict";
import { directorBoxes, resizeGrid, canvasBox } from "../src/layout/geometry.js";
import { syncDirector } from "../src/layout/director.js";
import { createState } from "../src/config.js";

const size = {width:1600, height:900};

test("网格第一次转画布复制坐标，后续切换分别保留，按主屏数量恢复排列", () => {
  const d = createState({}).director;
  d.order = [1,2];
  d.mains = [1,2];
  d.mode = "grid";
  d.grid = {1:[0,0,35,100],2:[35,0,65,100]};
  d.mode = "canvas";
  directorBoxes(d, size)[1][0] = 10;
  d.mode = "grid";
  assert.deepEqual(directorBoxes(d, size)[1], [0,0,35,100]);
  d.mode = "multi";
  d.layoutByCount[2] = {mode:"horizontal"};
  assert.deepEqual(directorBoxes(d, size)[2], [50,0,50,100]);
  d.mode = "canvas";
  assert.deepEqual(directorBoxes(d, size)[1], [10,0,35,100]);
});

test("首次从画布进网格按位置排序，新增画面拆分最大区域", () => {
  const d = {order:[1,2],mains:[1,2],mode:"grid",grid:{},canvas:{1:[60,0,25,20],2:[15,0,20,20]}};
  const boxes = directorBoxes(d, size);
  assert.deepEqual(boxes[2].slice(0,2), [0,0]);
  d.order.push(3);
  d.mains.push(3);
  const after = Object.values(directorBoxes(d, size));
  assert.equal(after.length, 3);
  assert.equal(after.reduce((sum, [, , w,h]) => sum + w*h, 0), 10000);
});

test("网格两侧同时移动，遇锁定或过小则拒绝，画布拖动限制在舞台内", () => {
  const grid = {1:[0,0,50,100],2:[50,0,50,100]};
  const d = {order:[1,2], locked:[]};
  assert.deepEqual(resizeGrid(d,grid,1,12.3,0), {1:[0,0,62.5,100],2:[62.5,0,37.5,100]});
  assert.equal(resizeGrid(d,grid,1,45,0), null);
  d.locked.push(2);
  assert.equal(resizeGrid(d,grid,1,5,0), null);
  assert.equal(grid[1][2], 50);
  assert.deepEqual(canvasBox([10,20,40,20],90,-70,false), [60,0,40,20]);
  assert.deepEqual(canvasBox([10,20,40,20],90,-70,true), [10,20,90,12]);
});

test("暂时纯音频保留主屏位置，关闭后清理旧坐标和锁定", () => {
  const d = {order:[1,2,"vod"], mains:[1,2,"vod"], locked:[2], canvas:{2:[0,0,25,25]}, grid:{}};
  const active = new Set([1,2,"vod"]);
  syncDirector(d, [1,"vod"], id => active.has(id));
  assert.deepEqual(d.hiddenMains, [{id:2,index:1}]);
  assert.deepEqual(d.locked, []);
  assert.deepEqual(d.canvas, {});
  syncDirector(d,[1,2,"vod"],id => active.has(id));
  assert.deepEqual(d.mains,[1,2,"vod"]);
  active.delete(2);
  syncDirector(d,[1,"vod"],id => active.has(id));
  assert.deepEqual(d.hiddenMains, []);
});
