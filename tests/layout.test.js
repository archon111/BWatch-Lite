import { test } from "node:test";
import assert from "node:assert/strict";
import { layoutColumns, packSlots } from "../src/layout/arrange.js";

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

test("两列三屏的末行，直播与主站画面使用相同规则", () => {
  for (const [lastRow, x, width] of [["center", 25, 50], ["stretch", 0, 100], ["left", 0, 50]]) {
    const boxes = packSlots([1, 2, "vod"], stage, 0, 100, { mode: "custom", columns: 2, lastRow });
    assert.deepEqual(boxes.vod, [x, 50, width, 50]);
    assert.deepEqual(boxes[2], [50, 0, 50, 50]);
  }
});
