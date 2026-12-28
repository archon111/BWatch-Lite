import test from "node:test";
import assert from "node:assert/strict";
import { createSegments } from "../src/player/vod/segments.js";
import { buildManifest } from "../src/player/vod/manifest.js";
import { releaseRuntime } from "../src/player/vod/runtime.js";
import { prepareTimeline } from "../src/player/vod/timeline.js";

test("主地址失败时使用备用分片，并保留预设初始化和索引范围", async () => {
  const {probeMp4SegmentBaseWithFallback} = createSegments(async url=>{
    if (url === "first") throw Error("offline");
    return {buffer:new ArrayBuffer(1)};
  });
  const result = await probeMp4SegmentBaseWithFallback({
    url:"first",backupUrls:["backup"],initialization:"0-99",indexRange:"100-159",
  });
  assert.deepEqual(result,{url:"backup",initRange:"0-99",indexRange:"100-159"});
});

test("DASH 清单使用实际选中的地址，转义特殊字符，无音轨只生成视频", () => {
  const data = {videoTrack:{mimeCodec:'video/mp4; codecs="avc1"'}, duration:75.5};
  const v = {url:"clip?a=1&b=2",initRange:"0-9",indexRange:"10-49"};
  const {mpdXml} = buildManifest(data,v,null);
  assert.ok(mpdXml.includes("clip?a=1&amp;b=2"));
  assert.ok(mpdXml.includes('indexRange="10-49"'));
  assert.ok(mpdXml.includes("PT75.500S"));
  assert.ok(!mpdXml.includes('contentType="audio"'));
  data.audioTrack = {bandwidth:1234};
  const full = buildManifest(data,v,{url:"audio",initRange:"0-4",indexRange:"5-30"});
  assert.ok(full.mpdXml.includes('bandwidth="1234"'));
  assert.ok(full.mpdXml.includes('indexRange="5-30"'));
});

test("换画质保留同一个音频链，关闭则断开，两个路径均保存进度并释放播放", () => {
  for (const reuse of [true,false]) {
    const events = [];
    const video = {
      _bwAudioChain:{sourceNode:{disconnect(){events.push("disconnect");}}},
      pause(){events.push("pause");},removeAttribute(){},load(){},
    };
    const runtime = {
      video, flushProgress(){events.push("flush");},
      dashPlayer:{reset(){events.push("reset");}},mixTap:{close(){events.push("tap");}},
    };
    releaseRuntime(runtime,reuse ? video : null);
    assert.ok(runtime.aborted);
    assert.equal(runtime.dashPlayer,null);
    assert.deepEqual(events, reuse ? ["flush","tap","reset","pause"] :
      ["flush","tap","disconnect","reset","pause"]);
  }
});

test("换画质后旧时间轴不会继续写入复用元素的播放位置", () => {
  const saved = [];
  const video = {currentTime:14, duration:60, pause(){}, removeAttribute(){}, load(){}};
  const runtime = {video, ccSel:{onchange(){}}};
  const storage = {
    loadVodProgressSec:()=>10, upsertVodHistory(){},
    saveVodProgressSec:(_vod, _stream, value)=>saved.push(value),
  };
  const timeline = prepareTimeline({runtime, storage, streamData:{duration:60}, resumeTimeSec:14});
  assert.equal(timeline.effectiveResumeSec,14);
  timeline.bindTimeline();
  releaseRuntime(runtime,video);
  video.currentTime = 26;
  video.onpause?.();
  video.ontimeupdate?.();
  assert.deepEqual(saved,[14]);
  assert.equal(runtime.ccSel.onchange,null);
});
