//! src/danmaku/self.js · 有用户信息时按身份判断，否则只消费一次近期同房同文记录。
export function createSelfTracker(getCurrentUserUid) {
  const recentSelfDanmaku = [];

  function recordSelfDanmaku(roomId, text) {
    const now = Date.now();
    while (recentSelfDanmaku.length > 0 && now - recentSelfDanmaku[0].ts > 8000) {
      recentSelfDanmaku.shift();
    }
    recentSelfDanmaku.push({
      roomId: Number(roomId),
      text: String(text || "").trim(),
      ts: now,
      consumed: false,
    });
  }

  function isSelfDanmakuItem(item) {
    if (!item) return false;
    if (typeof item._isSelf === "boolean") return item._isSelf;
    if (item.isSelf) {
      item._isSelf = true;
      return true;
    }

    const myUid = getCurrentUserUid();
    const itemUid = Number(item.uid || 0);
    if (myUid && itemUid > 0) {
      item._isSelf = itemUid === myUid;
      return item._isSelf;
    }

    const now = Date.now();
    const rid = Number(item.roomId);
    const txt = String(item.text || item.msg || "").trim();
    if (!txt) {
      item._isSelf = false;
      return false;
    }

    const matchedEntry = recentSelfDanmaku.find(
      (x) =>
        !x.consumed &&
        x.roomId === rid &&
        x.text === txt &&
        now - x.ts <= 8000,
    );
    if (matchedEntry) {
      matchedEntry.consumed = true;
      item._isSelf = true;
      return true;
    }

    item._isSelf = false;
    return false;
  }

  return { recordSelfDanmaku, isSelfDanmakuItem };
}
