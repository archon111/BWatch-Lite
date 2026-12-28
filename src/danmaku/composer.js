//! src/danmaku/composer.js · 输入第一字时锁定原房间。解析房号后再次检查，失效时保留草稿。
export function createComposer({ state, interruptions, resolveRealRoomId, postDanmaku }) {
  const draft = { room: 0, text: "", busy: false };

  function canSendTo(id) {
    return !!id && state.watchingIds.includes(id) && !interruptions.has(id);
  }

  function getDmSendRoomId() {
    if (draft.text) return draft.room;
    const watching = (state.watchingIds || []).map(Number).filter(Boolean);
    if (watching.length === 0) return 0;
    const sendId = Number(state.dmSendRoomId);
    if (!state.dmFollow && sendId) return sendId;
    const focused = Number(state.focusedRoomId);
    if (focused && watching.includes(focused)) return focused;
    const main = Number(state.mainRoomId);
    if (main && watching.includes(main)) return main;
    return watching[0];
  }

  function updateDraft(text) {
    if (!draft.text) draft.room = getDmSendRoomId();
    draft.text = text;
  }

  async function sendLiveDanmaku(roomId, msg, options = {}) {
    const realId = await resolveRealRoomId(roomId);
    if (!canSendTo(roomId) || roomId !== getDmSendRoomId()) {
      throw new Error("原直播间不可用或发送目标已切换，已暂停发送");
    }
    return postDanmaku(realId, msg, options);
  }

  return { draft, canSendTo, getDmSendRoomId, updateDraft, sendLiveDanmaku };
}
