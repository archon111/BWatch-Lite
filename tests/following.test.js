import test from "node:test";
import assert from "node:assert/strict";
import { createFollowingPager } from "../src/rooms/following.js";

function simulatedRoom(room_id) {
  return { room_id };
}

test("只请求一次在途页，失败重试同页，按去重后的数量停止", async () => {
  const pages = [];
  const pager = createFollowingPager(async n => {
    pages.push(n);
    if (pages.length === 2) throw Error("offline");
    const ids = n === 1 ? [1,1] : [1,2];
    return { list:ids.map(simulatedRoom), hasMore:true, liveCount:2 };
  });
  const first = pager.loadMore();
  assert.equal(pager.loading, true);
  assert.deepEqual(await pager.loadMore(), []);
  assert.equal((await first).length, 1);
  assert.deepEqual(await pager.loadMore(), []);
  assert.equal(pager.error, "offline");
  assert.equal(pager.page, 1);
  assert.equal((await pager.loadMore()).length, 1);
  assert.equal(pager.error, "");
  assert.deepEqual([...pager.rooms.keys()], [1,2]);
  assert.equal(pager.hasMore, false);
  await pager.loadMore();
  assert.deepEqual(pages, [1,2,2]);
});

test("整页重复留给手动继续，退出后的旧响应不得写入列表", async () => {
  const pager = createFollowingPager(async n => {
    const ids = n === 3 ? [2] : [1];
    return {list:ids.map(simulatedRoom), hasMore:true, liveCount:NaN};
  });
  await pager.loadMore();
  assert.deepEqual(await pager.loadMore(), []);
  assert.equal(pager.hasMore, true);
  const pending = pager.loadMore();
  pager.dispose();
  assert.deepEqual(await pending, []);
  assert.equal(pager.page, 2);
  assert.deepEqual([...pager.rooms.keys()], [1]);
});
