import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { buildWsPacket, parseWsBuffer } from "../src/danmaku/protocol.js";
import { createRoomSockets } from "../src/danmaku/socket.js";
import { createTimers } from "../src/timers.js";
import { fakeClock } from "./clock.js";

function frame(payload, version = 0) {
  const bytes = new Uint8Array(16 + payload.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, bytes.length);
  view.setUint16(4, 16);
  view.setUint16(6, version);
  view.setUint32(8, 5);
  bytes.set(payload, 16);
  return bytes;
}

test("拼包和压缩包按序解析，跳过非消息、损坏 JSON 和不完整尾包", async () => {
  const first = frame(new TextEncoder().encode('{"cmd":"甲"}'));
  const second = frame(new TextEncoder().encode('{"cmd":"乙"}'));
  const bytes = new Uint8Array([...new Uint8Array(buildWsPacket(2)), ...first,
    ...frame([0]), ...frame(deflateSync(second), 2), ...first.slice(0, 17)]);
  const received = [];
  await parseWsBuffer(bytes.buffer, msg => received.push(msg.cmd));
  assert.deepEqual(received, ["甲","乙"]);
});

function setupSockets() {
  const clock = fakeClock();
  const sockets = [], sent = [], received = [];
  const activeInstances = new Map([1,2].map(id => [id, {timers:createTimers(clock)}]));
  const api = createRoomSockets({
    activeInstances, state:{watchingIds:[1,2]},
    resolveRealRoomId:async () => 1, getNavAndWbi:async () => ({}),
    encWbi:async () => "", fetchDanmuInfo:async () => ({}),
    handleDanmuCmd:(msg,id) => received.push([id,msg.cmd]),
    openSocket() {
      const ws = {readyState:1, close(){this.readyState=3;},
        send(data){sent.push(new DataView(data).getUint32(8));}};
      sockets.push(ws);
      return ws;
    },
  });
  return {...api, activeInstances, sockets, sent, received, clock};
}

test("重复连接只握手一次，心跳和重连等待随房间释放", async () => {
  const api = setupSockets();
  const inst = api.activeInstances.get(1);
  await Promise.all([api.connectRoomDanmakuWs(1), api.connectRoomDanmakuWs(1)]);
  assert.equal(api.sockets.length, 1);
  const ws = api.sockets[0];
  ws.onopen();
  ws.onmessage({data:frame(new TextEncoder().encode('{"cmd":"ok"}')).buffer});
  assert.deepEqual(api.received, [[1,"ok"]]);
  api.clock.tick(30000);
  assert.deepEqual(api.sent, [7,2]);
  ws.onclose();
  assert.equal(inst.timers.has("heartbeat"), false);
  assert.equal(inst.timers.has("wsDelay"), true);
  api.disconnectRoomDanmaku(inst);
  assert.equal(api.clock.count(), 0);
});

test("连接发起后移除房间，迟到的接口结果不再创建连接", async () => {
  const api = setupSockets();
  const pending = api.connectRoomDanmakuWs(1);
  api.disconnectRoomDanmaku(api.activeInstances.get(1));
  await pending;
  assert.equal(api.sockets.length, 0);
});

test("短号和真实号指向同一房间时，旧连接不能留下心跳或影响新连接", async () => {
  const api = setupSockets();
  await api.connectRoomDanmakuWs(1);
  api.sockets[0].onopen();
  await api.connectRoomDanmakuWs(2);
  api.sockets[1].onopen();
  assert.equal(api.clock.count(), 1);
  assert.equal(api.sockets[0].readyState, 3);
  api.disconnectRoomDanmaku(api.activeInstances.get(1));
  api.clock.tick(30000);
  assert.deepEqual(api.sent, [7,7,2]);
});

test("解压途中移除房间，旧连接的消息不能进入历史", async () => {
  const api = setupSockets();
  await api.connectRoomDanmakuWs(1);
  const msg = frame(new TextEncoder().encode('{"cmd":"late"}'));
  const data = frame(deflateSync(msg), 2).buffer;
  const done = api.sockets[0].onmessage({data});
  assert.ok(done instanceof Promise, "必须等解压完成后才能判断是否丢弃旧消息");
  api.disconnectRoomDanmaku(api.activeInstances.get(1));
  await done;
  assert.deepEqual(api.received, []);
});
