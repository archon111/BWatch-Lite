import { test } from "node:test";
import assert from "node:assert/strict";
import { layoutColumns, packSlots } from "../src/layout/arrange.js";
import { directorBoxes } from "../src/layout/geometry.js";

const stage = { width: 1280, height: 720 };

test("自动选择最大 16:9 画面，同分优先更多列", () => {
  assert.equal(layoutColumns(2, stage), 2);
  assert.equal(layoutColumns(2, { width: 480, height: 900 }), 1);
  assert.equal(layoutColumns(3, { width: 1, height: 720 }), 1);
  assert.equal(layoutColumns(3, stage), 2);
  assert.equal(layoutColumns(3, stage, 25), 3);
  assert.equal(layoutColumns(0, stage), 0);
  assert.deepEqual(packSlots([], stage), {});
});

test("方向、边界列数和主副屏百分比", () => {
  assert.equal(layoutColumns(3, stage, 100, { mode: "horizontal" }), 3);
  assert.equal(layoutColumns(3, stage, 100, { mode: "vertical" }), 1);
  for (const [columns, expected] of [[0, 1], [8, 3], [1.5, 2]]) {
    assert.equal(layoutColumns(3, stage, 100, { mode: "custom", columns }), expected);
  }
  assert.deepEqual(packSlots([1], stage, 70, 30)[1], [0, 70, 100, 30]);
});

function checkLastRow() {
  for (const [lastRow, x, width] of [["center", 25, 50], ["stretch", 0, 100], ["left", 0, 50]]) {
    const boxes = packSlots([1, 2, "vod"], stage, 0, 100, { mode: "custom", columns: 2, lastRow });
    assert.deepEqual(boxes.vod, [x, 50, width, 50]);
    assert.deepEqual(boxes[2], [50, 0, 50, 50]);
  }
}
test("两列三屏的末行，直播与主站画面使用相同规则", checkLastRow);

function multiFixture(subs, extras = {}) {
  return {
    mode: "multi", mains: [1, 2], order: Array.from({length: subs+2}, (_,i)=>i+1),
    ratio: 70, ratioByCount: {}, subTargetWidth: 320, subLastRow: "center",
    scroll: true, layoutByCount: {2:{mode:"horizontal"}}, ...extras,
  };
}

const wide = {width:1580,height:920};
const videoWidth = ([, , w, h], size) =>
  Math.min(w*size.width/100-6,(h*size.height/100-6)*16/9);
const firstRowCount = (boxes, firstId) =>
  Object.keys(boxes).filter(id => Number(id)>=Number(firstId) &&
    boxes[id][1] === boxes[firstId][1]).length;

function checkSmartGrid() {
  for (const [count, columns] of [[4,4], [6,3], [10,5]]) {
    const d = multiFixture(count);
    const boxes = directorBoxes(d, wide);
    assert.equal(firstRowCount(boxes,3), columns, String(count));
    assert.equal(Object.keys(boxes).length, count+2);
    assert.ok(videoWidth(boxes[1],wide)>=782, String(count));
    if (count === 10) assert.ok(videoWidth(boxes[3],wide)>=307 && videoWidth(boxes[3],wide)<320);
  }
}
test("副屏网格优先同排完整显示，并利用主屏留白", checkSmartGrid);

test("无滚动网格在各种可用尺寸下所有格子完整、不重叠", () => {
  for (const size of [wide,{width:480,height:900},{width:900,height:240},{width:1,height:1}]) {
    for (let subs=1;subs<=10;subs++) {
      const d=multiFixture(subs);
      const boxes=Object.values(directorBoxes(d,size));
      assert.equal(boxes.length,subs+2);
      for (const [x,y,w,h] of boxes) assert.ok(x>=0 && y>=0 && w>0 && h>0 && x+w<=100.00001 && y+h<=100.00001);
      for (let i=0;i<boxes.length;i++) for (let j=i+1;j<boxes.length;j++) {
        const [x,y,w,h]=boxes[i], [a,b,c,e]=boxes[j];
        assert.ok(Math.min(x+w,a+c)-Math.max(x,a)<=1e-6 ||
          Math.min(y+h,b+e)-Math.max(y,b)<=1e-6);
      }
    }
  }
});

test("手动比例同时保留设定值和足够时的实际画面", () => {
  const d=multiFixture(4,{ratioByCount:{"2/4":85},ratio:85});
  const before=structuredClone(d);
  const boxes=directorBoxes(d,wide);
  assert.ok(boxes[3][1]<85 && videoWidth(boxes[3],wide)>=320);
  assert.equal(videoWidth(boxes[1],wide),784);
  assert.deepEqual(d,before);
  const larger=directorBoxes(d,{width:1580,height:1400});
  assert.equal(larger[3][1],85);
});

test("自定义目标可达时优先满足，不为了少一行低于目标", () => {
 const boxes=directorBoxes(multiFixture(4,{subTargetWidth:400}),wide);
 assert.equal(firstRowCount(boxes,3),2);
 assert.ok(videoWidth(boxes[3],wide)>=400);
});

test("主屏末行铺满时保留每路主视频的实际宽度，不只保留最小主屏", () => {
 const size={width:400,height:1100};
 const d={...multiFixture(4),mains:[1,2,3],order:[1,2,3,4,5,6,7],
   layoutByCount:{3:{mode:"custom",columns:2,lastRow:"stretch"}}};
 const reference=packSlots(d.mains,size,0,70,d.layoutByCount[3]);
 const result=directorBoxes(d,size);
 for (const id of d.mains) assert.ok(videoWidth(result[id],size)>=videoWidth(reference[id],size)-1,String(id));
});
