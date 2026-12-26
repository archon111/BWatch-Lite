//! src/danmaku/messages.js · 解析命令 → 按房间和消息类型去重 → 存历史 → 通知界面。
function readMessageId(info) {
  try {
    const raw = info[0]?.[15]?.extra;
    const extra = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (extra?.id_str) return String(extra.id_str);
  } catch (_) { }
  return String(info[9]?.ct || "");
}

export function createMessages(getRoomDisplayName, enqueueDanmuRender) {
  const danmakuHistory = [];
  const scHistory = [];
  const seenDanmakuIds = new Set();
  const seenDanmakuQueue = [];

  function isDuplicateDanmaku(key) {
    if (!key) return false;
    if (seenDanmakuIds.has(key)) return true;
    seenDanmakuIds.add(key);
    seenDanmakuQueue.push(key);
    if (seenDanmakuQueue.length > 600) {
      const oldest = seenDanmakuQueue.shift();
      seenDanmakuIds.delete(oldest);
    }
    return false;
  }

  function append(item) {
    if (item.type === "sc") {
      scHistory.push(item);
      if (scHistory.length > 80) scHistory.shift();
    }
    danmakuHistory.push(item);
    if (danmakuHistory.length > 260) danmakuHistory.shift();
    enqueueDanmuRender(item);
  }

  function handleDanmuCmd(packet, roomId) {
    const cmd = String(packet.cmd || "");
    const roomLabel = getRoomDisplayName(roomId);
    const rid = Number(roomId);

    if (cmd.startsWith("DANMU_MSG") && Array.isArray(packet.info)) {
      const info = packet.info;
      const msgId = readMessageId(info);
      if (msgId && isDuplicateDanmaku(`dm_${rid}_${msgId}`)) return;

      const text = String(info[1] || "");
      const uid = Number(info[2]?.[0] || 0);
      const uname = String(info[2]?.[1] || "观众");
      const medal =
        Array.isArray(info[3]) && info[3].length >= 2
          ? { level: info[3][0], name: info[3][1] }
          : null;
      const stickerUrl = info[0]?.[13]?.url || "";

      const item = {
        id: msgId || `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: "normal",
        roomId: rid,
        roomLabel,
        uid,
        uname,
        text,
        medal,
        stickerUrl,
        ts: Date.now(),
      };
      append(item);
    } else if (cmd === "SUPER_CHAT_MESSAGE" && packet.data) {
      const d = packet.data;
      const scId = d.id ? `sc_${rid}_${d.id}` : "";
      if (scId && isDuplicateDanmaku(scId)) return;

      const item = {
        id: scId || `sc_${Date.now()}`,
        type: "sc",
        roomId: rid,
        roomLabel,
        uname: d.user_info?.uname || "观众",
        text: d.message || "",
        price: Number(d.price || 0),
        bgColor: d.background_bottom_color || "#2a60b2",
        ts: Date.now(),
      };
      append(item);
    }
  }

  return { handleDanmuCmd, danmakuHistory };
}
