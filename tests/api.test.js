import test from "node:test";
import assert from "node:assert/strict";
import { createRoomApi } from "../src/api/rooms.js";
import { createNavigation } from "../src/api/navigation.js";
import { createVideoApi } from "../src/api/video.js";
import { createStreamApi } from "../src/api/stream.js";
import { createChatApi } from "../src/api/chat.js";
import { createLiveSearch } from "../src/api/search.js";
import { safeFetchJson } from "../src/api/http.js";

const ok = data => ({ code: 0, data });
const encode = async params => new URLSearchParams(params).toString();

async function checkResponses(endpoint) {
  for (const body of ["", "<html>", "{bad"]) {
    await assert.rejects(safeFetchJson(endpoint + "?hidden=1", {},
      async () => new Response(body)), err => err.message.includes("/test") && !err.message.includes("hidden"));
  }
  assert.deepEqual(await safeFetchJson(endpoint, {},
    async () => new Response("  [1]  ")), [1]);
}
test("空响应和错误网页不会被当作 JSON，也不回显查询参数", () =>
  checkResponses("https://example.invalid/test"));

test("短号解析复用详情，批量查询每组 30 个，错误组和不明确的状态留空", async () => {
  const chunks = [];
  const api = createRoomApi(async url => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/getInfoByRoom")) {
      return ok({room_info:{room_id:41, short_id:1, live_status:"1"}});
    }
    const ids = searchParams.getAll("room_ids");
    chunks.push(ids.length);
    if (ids.length === 30) throw Error("offline");
    return ok({by_room_ids:{
      31:{room_id:42, short_id:3, live_status:"2"}, 32:{live_status:null}, 33:{live_status:false},
    }});
  });
  assert.equal((await api.fetchRoomInfo(1)).live_status, 1);
  assert.equal(await api.resolveRealRoomId(1), 41);
  const map = await api.fetchBatchRoomsStatus([...Array.from({length:33}, (_,i) => i+1), "31"]);
  assert.deepEqual(chunks, [30,3]);
  assert.deepEqual([...map.keys()], [42,31,3]);
  assert.equal(map.get(3).live_status, 2);
});

test("关注请求沿用十条分页，空页停止，显式 has_more 优先", async () => {
  const api = createRoomApi(async url => {
    const q = new URL(url).searchParams;
    assert.equal(q.get("page_size"), "10");
    const n = +q.get("page");
    if (n === 1) return ok({list:[{roomid:1},{room_id:2, live_status:0}], total_page:2});
    if (n === 2) return ok({rooms:[{roomid:2, live_status:"1"}], has_more:"0", totalPage:3});
    if (n === 3) return ok({list:[], has_more:1});
    return {code:-1, message:"offline"};
  });
  const first = await api.fetchFollowingPage(1);
  assert.deepEqual(first.list.map(x => x.room_id), [1]);
  assert.equal(first.hasMore, true);
  assert.equal((await api.fetchFollowingPage(2)).hasMore, false);
  assert.equal((await api.fetchFollowingPage(3)).hasMore, false);
  await assert.rejects(api.fetchFollowingPage(4), /offline/);
});

test("导航并发共用一次请求，缺少图片信息时仍构造排序后的查询", async () => {
  let calls = 0;
  const nav = createNavigation(async () => { calls++; return ok({}); });
  await Promise.all([nav.getNavAndWbi(), nav.getNavAndWbi()]);
  assert.match(await nav.encWbi({z:2, a:"a b"}), /^a=a%20b&wts=\d+&z=2$/);
  assert.equal(calls, 1);
});

test("搜索合并短号与真实号，保留用户头像和更新后的开播状态", async () => {
  const search = createLiveSearch({
    safeFetchJson: async url => ok({result:url.includes("live_user")
      ? [{roomid:1, uface:"//example.invalid/pic"}] : [{roomid:2, title:"<em>test</em>"}]}),
    encWbi:encode, fetchBatchRoomsStatus: async () => new Map([[1,{room_id:2, live_status:1}]]),
  });
  const hits = await search("test");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].face, "https://example.invalid/pic");
  assert.equal(hits[0].title, "test");
  assert.equal(hits[0].live_status, 1);
});

test("直播保留 FLV 优先、可选线路排序及 HLS 后备", async () => {
  const stream = (protocol_name, format_name) => ({protocol_name, format:[{format_name, codec:[{
    base_url:"/"+format_name, url_info:[{host:"https://mcdn.invalid"}, {host:"https://a.invalid"}],
  }]}]});
  const fetchStream = createStreamApi({
    safeFetchJson:async () => ok({playurl_info:{playurl:{stream:[
      stream("http_hls","ts"),stream("http_stream","flv"),
    ]}}}), encWbi:encode, resolveRealRoomId:async id => id,
  });
  const choice = await fetchStream(1, 400, {avoidMcdn:true});
  assert.equal(choice.lines[0].url, "https://a.invalid/flv");
  assert.equal(choice.fallbackHlsUrl, "https://a.invalid/ts");
  assert.equal((await fetchStream(1, 400, {})).lines[0].url, "https://mcdn.invalid/flv");
});

test("视频保持选集和清晰度，优选 AVC 与高带宽音轨，字幕失败仍能播放", async () => {
  const api = createVideoApi({encWbi:encode, safeFetchJson:async url => {
    if (url.includes("/view?")) return ok({aid:1,pages:[{cid:2},{cid:3}]});
    if (!url.includes("/playurl?")) throw Error("offline");
    return ok({dash:{
      video:[{id:80, codecid:12}, {id:80, codecid:7, base_url:"video"}],
      audio:[{bandwidth:1},{bandwidth:2,base_url:"audio"}],
    }});
  }});
  const item = await api.fetchVodDashAndSubtitles({aid:1,page:2}, 80);
  assert.equal(item.cid, 3);
  assert.equal(item.videoTrack.url, "video");
  assert.equal(item.audioTrack.url, "audio");
  assert.deepEqual(item.subtitleTracks, []);
});

test("模拟弹幕请求保留文字和表情参数，业务失败向上返回", async () => {
  const sent = [];
  const api = createChatApi({
    resolveRealRoomId: async id => id, getCookie: () => "mock",
    safeFetchJson: async (url, options) => {
      assert.equal(new URL(url).pathname, "/msg/send");
      assert.equal(options.method, "POST");
      sent.push(new URLSearchParams(options.body));
      return sent.length === 1 ? ok({}) : {code:1, message:"offline"};
    },
  });
  await api.postDanmaku(2, "a&b");
  await assert.rejects(api.postDanmaku(3, "face", {dmType:1, emoticonOptions:"demo"}), /offline/);
  assert.equal(sent[0].get("msg"), "a&b");
  assert.equal(sent[0].get("roomid"), "2");
  assert.equal(sent[0].has("dm_type"), false);
  assert.equal(sent[1].get("dm_type"), "1");
  assert.equal(sent[1].get("emoticon_options"), "demo");
});
