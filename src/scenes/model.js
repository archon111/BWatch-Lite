import { getVodCacheKey } from "../api/video.js";
import { VOD_SLOT_ID, mixKey } from "../layout/slots.js";
import { migrateMultiPreferences } from "../config.js";

//! src/scenes/model.js · 只保存勾选的字段。播放地址、登录信息、聊天草稿和发送目标不进入快照。
export const sceneFields = {
  layout: "排列方式与主副屏比例", positions: "位置、大小与锁定",
  rooms: "直播间列表", vod: "主站视频及分集", listen: "纯音频状态",
  mix: "音量、增益、人声增强与总线", priority: "音频优先及免避让", chat: "弹幕显示设置",
};
export const sceneStrategies = {
  listen: "保留纯音频", replace: "完全替换", merge: "合并观看", background: "额外直播转纯音频",
};
export const sceneKeys = Object.keys(sceneFields);
export const copyFields = (obj, keys) => Object.fromEntries(keys
  .filter(key => obj[key] !== undefined).map(key => [key, structuredClone(obj[key])]));
const videoIdentity = vod => vod ? getVodCacheKey(vod) + "/" + (vod.page || 1) : "";

export function createSceneModel({
  state, hasActiveVod, isRoomAudioOnly, getAudioPref, getStreamPref, getVisibleStageItems, onApplied,
}) {
  const director = state.director;
  function captureScene(fields = sceneKeys) {
    const data = {};
    const ids = [...state.watchingIds];
    if (hasActiveVod()) ids.push(VOD_SLOT_ID);
    const bySource = read => Object.fromEntries(ids.map(id => [id, read(id)]));
    if (fields.includes("layout")) {
      data.layout = {
        ...copyFields(state, ["layoutPreset", "layoutSubTab", "lastFocusPreset", "cols", "slots", "mainRoomId"]),
        director: copyFields(director, ["mode", "mains", "ratio", "layoutByCount", "subsOnly",
          "ratioByCount", "legacyRatio", "subTargetWidth", "subLastRow"]),
      };
    }
    if (fields.includes("positions")) {
      data.positions = copyFields(director, ["order", "locked", "grid", "canvas", "hiddenMains"]);
    }
    if (fields.includes("rooms")) data.rooms = [...state.watchingIds];
    if (fields.includes("vod")) {
      data.vod = hasActiveVod() ? copyFields(state.activeVod,
        ["bvid", "aid", "cid", "page", "totalPages", "title", "partTitle", "author"]) : null;
    }
    if (fields.includes("listen")) {
      data.listen = { occupy: state.audioOccupyScreen, sources: bySource(isRoomAudioOnly) };
    }
    if (fields.includes("mix")) {
      data.mix = {
        bus: copyFields(state, ["autoLevel", "levelTarget", "busLimit"]),
        sources: bySource(id => copyFields(getAudioPref(id), ["volume", "pan", "muted", "voiceDb", "skipLevel"])),
      };
    }
    if (fields.includes("priority")) {
      data.priority = {
        bus: copyFields(state, ["priorityRoom", "priorityIds", "audioOnlyExempt", "duckDepth"]),
        sources: bySource(id => getAudioPref(id).duckMode || "auto"),
      };
    }
    if (fields.includes("chat")) data.chat = copyFields(state, ["dmScope", "dmType", "dmAggregateIds"]);
    return data;
  }

  // 先计算候选列表。冲突确认之前，不修改任何播放器或场景历史。
  function scenePlan(data, strategy) {
    const targets = data.rooms ?? state.watchingIds;
    const extra = state.watchingIds.filter(id => !targets.includes(id));
    const retain = extra.filter(id => strategy === "merge" || strategy === "background" ||
      (strategy === "listen" && isRoomAudioOnly(id)));
    const ids = [...new Set([...targets, ...retain])];
    const video = "vod" in data ? data.vod : state.activeVod;
    return {
      ids, extra, video, strategy,
      conflict: !!state.activeVod && videoIdentity(state.activeVod) !== videoIdentity(video),
      signature: JSON.stringify([state.watchingIds, ids, videoIdentity(state.activeVod)]),
    };
  }

  function restoreSceneLayout(data, plan) {
    const visible = getVisibleStageItems();
    const layout = data.layout;
    const pos = data.positions;
    const old = pos?.order || layout?.director.mains || [];
    // 仅布局时优先匹配原房间，剩余位置依次分给当前画面。
    const spare = visible.filter(id => !old.includes(id));
    const map = new Map(old.map(id => [id, visible.includes(id) ? id : data.rooms ? null : spare.shift()]));
    const remap = ids => ids.map(id => map.has(id) ? map.get(id) : id).filter(id => visible.includes(id));
    if (layout) {
      const { director: saved, ...classic } = layout;
      Object.assign(state, classic);
      Object.assign(director, migrateMultiPreferences(structuredClone(saved), pos?.order));
      director.mains = remap(saved.mains);
      if (state.mainRoomId && !visible.includes(state.mainRoomId)) state.mainRoomId = visible[0] || null;
    }
    if (pos) {
      director.order = remap(pos.order);
      director.locked = remap(pos.locked);
      director.hiddenMains = pos.hiddenMains || [];
      for (const mode of ["grid", "canvas"]) {
        director[mode] = Object.fromEntries(old.filter(id => map.get(id) && pos[mode][id])
          .map(id => [map.get(id), pos[mode][id]]));
      }
    }
    if (plan.strategy === "merge" && plan.extra.length && director.mode) {
      director.mains = director.mains.filter(id => !plan.extra.includes(id));
      if (!director.mains.length) director.mains = visible.filter(id => !plan.extra.includes(id)).slice(0, 2);
    }
  }

  function applySceneData(snapshot, plan) {
    const data = structuredClone(snapshot);
    const changedVideo = videoIdentity(state.activeVod) !== videoIdentity(plan.video);
    state.watchingIds = [...plan.ids];
    if (changedVideo) {
      state.activeVod = structuredClone(plan.video);
      if (!state.activeVod) state.vodAudioOnly = false;
    }
    const ids = [...plan.ids];
    if (hasActiveVod()) ids.push(VOD_SLOT_ID);
    if (data.listen) state.audioOccupyScreen = data.listen.occupy;
    if (data.mix) Object.assign(state, data.mix.bus);
    if (data.priority) Object.assign(state, data.priority.bus);
    for (const id of ids) {
      if (id === VOD_SLOT_ID && plan.keepVideo) continue;
      const listen = data.listen?.sources[id];
      if (plan.strategy === "background" && plan.extra.includes(id)) getStreamPref(id).audioOnly = true;
      else if (listen !== undefined) {
        if (id === VOD_SLOT_ID) state.vodAudioOnly = listen;
        else getStreamPref(id).audioOnly = listen;
      }
      if (data.mix?.sources[id]) Object.assign(getAudioPref(id), { skipLevel: id === VOD_SLOT_ID }, data.mix.sources[id]);
      if (data.priority?.sources[id]) getAudioPref(id).duckMode = data.priority.sources[id];
    }
    if (data.chat) Object.assign(state, data.chat);
    if (Array.isArray(state.dmAggregateIds)) state.dmAggregateIds = state.dmAggregateIds.filter(id => plan.ids.includes(id));
    if (!plan.ids.includes(state.focusedRoomId)) state.focusedRoomId = plan.ids[0] || null;
    const pinned = mixKey(state.priorityRoom);
    if (pinned && !ids.includes(pinned)) state.priorityRoom = "";
    restoreSceneLayout(data, plan);
    onApplied?.({ changedVideo, ids, resetMix: !!data.mix });
  }

  return { captureScene, scenePlan, applySceneData, restoreSceneLayout };
}
