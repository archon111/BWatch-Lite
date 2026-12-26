import { buildWsPacket, parseWsBuffer } from "./protocol.js";

//! src/danmaku/socket.js · 每个观看实例管理连接、心跳和重试。实际房间号用于排除重复连接。
export function createRoomSockets({
  state, activeInstances, resolveRealRoomId, getNavAndWbi, encWbi, fetchDanmuInfo,
  handleDanmuCmd, getCurrentUserUid, openSocket = url => new WebSocket(url),
}) {
  const decoder = new TextDecoder();
  const activeRoomWsMap = new Map(); // realId -> WebSocket

  function disconnectRoomDanmaku(inst) {
    inst.wsDestroyed = true;
    inst.wsSeq = (inst.wsSeq || 0) + 1;
    inst.wsConnecting = false;
    for (const key of ["heartbeat", "wsDelay", "wsRetry"]) inst.timers.cancel(key);
    const ws = inst.ws;
    if (!ws) return;
    if (activeRoomWsMap.get(inst.wsRealId) === ws) activeRoomWsMap.delete(inst.wsRealId);
    inst.ws = null;
    closeSocket(ws);
  }

  function closeSocket(ws) {
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
    try { ws.close(); } catch (_) { }
  }

  async function connectRoomDanmakuWs(roomId, delayMs = 0) {
    const rid = Number(roomId);
    const inst = activeInstances.get(rid);
    if (!inst || inst.wsDestroyed || inst.ws || inst.wsConnecting) return;

    inst.timers.cancel("wsRetry");

    const seq = (inst.wsSeq = (inst.wsSeq || 0) + 1);
    inst.wsConnecting = true;
    const isStale = () =>
      inst.wsDestroyed ||
      activeInstances.get(rid) !== inst ||
      inst.wsSeq !== seq ||
      !state.watchingIds.some((x) => Number(x) === rid);

    try {
      if (delayMs > 0) {
        if (!await inst.timers.wait("wsDelay", delayMs)) return;
        if (isStale()) return;
      }

      const realId = await resolveRealRoomId(rid);
      if (isStale()) return;
      const nav = await getNavAndWbi().catch(() => ({ isLogin: false }));
      if (isStale()) return;
      const qs = await encWbi({ id: realId, type: 0 });
      if (isStale()) return;
      const json = await fetchDanmuInfo(qs);
      if (isStale()) return;

      // 全局兜底：同一真实房间号只允许保留 1 条活跃 WS
      const prevGlobalWs = activeRoomWsMap.get(realId);
      if (prevGlobalWs) {
        closeSocket(prevGlobalWs);
        activeRoomWsMap.delete(realId);
      }

      const token = json.data?.token || "";
      const hostInfo = json.data?.host_list?.[0] || {
        host: "broadcastlv.chat.bilibili.com",
        wss_port: 443,
      };

      const ws = openSocket(
        `wss://${hostInfo.host}:${hostInfo.wss_port}/sub`,
      );
      ws.binaryType = "arraybuffer";
      inst.ws = ws;
      inst.wsRealId = realId;
      inst.wsConnecting = false;
      activeRoomWsMap.set(realId, ws);

      ws.onopen = () => {
        if (isStale() || inst.ws !== ws || activeRoomWsMap.get(realId) !== ws) {
          ws.close();
          return;
        }
        const uid = nav.isLogin ? getCurrentUserUid() : 0;
        ws.send(
          buildWsPacket(7, {
            uid,
            roomid: realId,
            protover: 2,
            platform: "web",
            type: 2,
            key: token,
          }),
        );
        inst.timers.every("heartbeat", 30000, () => {
          if (inst.ws === ws && ws.readyState === 1) {
            ws.send(buildWsPacket(2));
          }
        });
      };

      ws.onmessage = (ev) => {
        if (isStale() || inst.ws !== ws || activeRoomWsMap.get(realId) !== ws)
          return;
        if (ev.data instanceof ArrayBuffer) {
          parseWsBuffer(ev.data, packet => handleDanmuCmd(packet, rid), decoder);
        }
      };

      ws.onclose = () => {
        if (activeRoomWsMap.get(realId) === ws) {
          activeRoomWsMap.delete(realId);
        }
        if (inst.ws === ws) {
          inst.timers.cancel("heartbeat");
          inst.ws = null;
          if (!isStale()) {
            connectRoomDanmakuWs(rid, 3000);
          }
        }
      };
    } catch (_) {
      if (activeInstances.get(rid) === inst && inst.wsSeq === seq) {
        inst.wsConnecting = false;
        if (!isStale()) {
          inst.timers.after("wsRetry", 5000, () => connectRoomDanmakuWs(rid, 0));
        }
      }
    }
  }

  return { connectRoomDanmakuWs, disconnectRoomDanmaku };
}
