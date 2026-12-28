import { test } from "node:test";
import assert from "node:assert/strict";
import { createVodStorage } from "../src/vod-storage.js";

const progress = "bw_vod_progress_v1";
const history = "bw_vod_history_v1";
const vod = {bvid:"example", page:2};
function library() {
  const data = new Map();
  const open = () => createVodStorage(() => ({
    getItem: key => data.get(key), setItem: (key, value) => data.set(key,value),
  }));
  return { data, open };
}

test("旧进度优先按 cid 读取，分集独立，历史按合集合并", () => {
  const {data,open} = library();
  data.set(progress, JSON.stringify({example_p3:{t:23,dur:100}}));
  assert.equal(open().loadVodProgressSec(vod, {cid:3}),23);
  assert.equal(open().loadVodProgressSec(vod),0);
  open().saveVodProgressSec(vod, {}, 19.5,100);
  assert.equal(open().loadVodProgressSec(vod),19);
  open().saveVodProgressSec(vod, {cid:3}, 96,100);
  assert.equal(open().loadVodProgressSec(vod,{cid:3}),0);
  assert.equal(open().loadVodHistoryList().length,1);
  assert.equal(open().loadVodHistoryList()[0].cid,3);
  open().saveVodProgressSec(vod, {}, 3,100);
  assert.equal(open().loadVodProgressSec(vod),0);
  open().removeVodHistoryItem("example");
  assert.deepEqual(open().loadVodHistoryList(),[]);
});

test("历史 20 项，进度 100 项，存储异常不会中断播放", () => {
  const {data,open} = library();
  data.set(history, "{");
  data.set(progress, "null");
  assert.equal(open().loadVodProgressSec(vod),0);
  assert.deepEqual(open().loadVodHistoryList(),[]);
  const store = open();
  for (let aid=1; aid<=102; aid++) store.saveVodProgressSec({aid}, {}, 10, 200);
  assert.equal(Object.keys(JSON.parse(data.get(progress))).length,100);
  assert.equal(store.loadVodHistoryList().length,20);
  assert.equal(store.loadVodHistoryList()[0].seriesKey,"av102");
  const denied = createVodStorage(() => {throw Error("unavailable")});
  denied.saveVodProgressSec(vod, {}, 20,100);
  assert.equal(denied.loadVodProgressSec(vod),0);
  assert.deepEqual(denied.loadVodHistoryList(),[]);
});
