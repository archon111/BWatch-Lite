import { VOD_SLOT_ID } from "../layout/slots.js";

//! src/player/sources.js · 同一套来源查询供舞台、混音、计时和控制面板使用。
// 主站槽位在切换画质时更换实例。官方嵌入模式只有画面，没有可接入的音频实例。
export function createSources(state, activeInstances = new Map()) {
  const vodSlot = { current: null, cancelSeekDrag: null };

  function hasActiveVod() {
    return Boolean(
      state.activeVod && (state.activeVod.bvid || state.activeVod.aid),
    );
  }

  function getAudioPref(roomId) {
    if (!state.audioPrefs[roomId]) {
      state.audioPrefs[roomId] = { volume: 1.0, pan: 0, muted: false };
    }
    const pref = state.audioPrefs[roomId];
    if (roomId === VOD_SLOT_ID && pref.skipLevel == null) pref.skipLevel = true;
    pref.voiceDb = Math.max(0, Math.min(12, Number(pref.voiceDb) || 0));
    return pref;
  }

  function getStreamPref(roomId) {
    if (!state.streamPrefs[roomId]) {
      state.streamPrefs[roomId] = { qn: null, lineIdx: -1, audioOnly: null };
    }
    return state.streamPrefs[roomId];
  }

  function isRoomAudioOnly(roomId) {
    if (roomId === VOD_SLOT_ID) return Boolean(state.vodAudioOnly);
    const sPref = getStreamPref(roomId);
    return typeof sPref.audioOnly === "boolean"
      ? sPref.audioOnly
      : Boolean(state.audioOnly);
  }

  function mixSource(id) {
    return id === VOD_SLOT_ID ? vodSlot.current : activeInstances.get(id);
  }

  // 音量面板可以先于解码器显示。是否能补位则必须另看画面就绪状态。
  function canMix(id) {
    if (id === VOD_SLOT_ID) return hasActiveVod() && !state.vodUseEmbed;
    return state.watchingIds.some(value => Number(value) === id);
  }

  function isPlayable(id) {
    if (isRoomAudioOnly(id)) return false;
    if (id === VOD_SLOT_ID) {
      if (!hasActiveVod()) return false;
      if (state.vodUseEmbed) return true;
    }
    return mixSource(id)?.video?.readyState >= 2;
  }

  function* mixSources() {
    yield* activeInstances;
    if (vodSlot.current && !vodSlot.current.aborted) yield [VOD_SLOT_ID, vodSlot.current];
  }

  return {
    activeInstances, vodSlot, hasActiveVod, getAudioPref, getStreamPref,
    isRoomAudioOnly, canMix, isPlayable, mixSource, mixSources,
  };
}
