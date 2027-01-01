//! src/config.js · 每次初始化都创建新数组和对象，已保存配置可以保留额外字段。
function defaults() {
  return {
    activeTab: "rooms",
    roomSubTab: "saved",
    quickSubTab: "rooms",
    layoutSubTab: "equal",
    layoutPreset: "auto",
    lastFocusPreset: "main-left-2",
    audioOccupyScreen: false,
    mainRoomId: null,
    sidebarDock: "left",
    sidebarWidth: 376,
    sidebarHeight: 248,
    sidebarCollapsed: false,
    cols: 2,
    slots: 4,
    audioOnly: false,
    avoidMcdn: true,
    keepDanmuBackground: false,
    defaultQn: 10000,
    dmScope: "current",
    dmType: "normal",
    focusedRoomId: null,
    dmAggregateIds: null,
    dmFollow: true,
    dmSendRoomId: null,
    notifyEnabled: true,
    notifyDesktop: true,
    notifySound: true,
    notifyAllFollowing: false,
    notifyIntervalSec: 30,
    autoCloseOffline: true,
    offlineFill: false,
    savedRooms: [],
    watchingIds: [],
    audioPrefs: {},
    autoLevel: false,
    levelTarget: -24,
    busLimit: false,
    priorityRoom: "",
    audioOnlyExempt: false,
    duckDepth: 12,
    streamPrefs: {},
    vodKeyword: "",
    activeVod: null,
    vodAudioOnly: false,
    vodSpeed: 1.0,
    vodQn: 80,
    vodSubtitleEnabled: true,
    vodSubtitleLan: "",
    vodUseEmbed: false,
  };
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

//! 旧版只保存双屏方向。当前导播和手动保存的导播布局共用这条迁移规则。
const validRatio = n => typeof n === "number" && Number.isFinite(n) && n >= 30 && n <= 90;

function originalRatioKey(config, snapshotOrder) {
  const order = Array.isArray(snapshotOrder) ? snapshotOrder : config.order;
  const mains = config.mains;
  if (!Array.isArray(order) || !Array.isArray(mains) || !mains.length ||
    new Set(order).size !== order.length || new Set(mains).size !== mains.length ||
    !mains.every(id=>order.includes(id)) || order.length <= mains.length) return null;
  return mains.length + "/" + (order.length-mains.length);
}

export function migrateMultiPreferences(config, snapshotOrder) {
  const next = {...config};
  const hadMap = isRecord(config.ratioByCount);
  next.ratioByCount = Object.fromEntries(Object.entries(hadMap ? config.ratioByCount : {})
    .filter(([key,ratio])=>/^[1-9]\d*\/[1-9]\d*$/.test(key) && validRatio(ratio)));
  next.legacyRatio = validRatio(config.legacyRatio) ? config.legacyRatio : null;
  // Only an actually stored legacy value is migrated. Fresh defaults are not manual requests.
  if (!hadMap && validRatio(config.ratio)) {
    const key = originalRatioKey(config,snapshotOrder);
    if (key) next.ratioByCount[key]=config.ratio;
    else next.legacyRatio=config.ratio;
  }
  const target=config.subTargetWidth;
  next.subTargetWidth=typeof target==="number" && Number.isFinite(target) && target>=1 && target<=2560 ? target : 320;
  next.subLastRow=["center","left","stretch"].includes(config.subLastRow) ? config.subLastRow : "center";
  return next;
}

export function migrateSceneLayout(data) {
  if (!isRecord(data?.layout?.director)) return data;
  return {...data,layout:{...data.layout,director:migrateMultiPreferences(data.layout.director,data.positions?.order)}};
}

function migrateLayouts(config) {
  const next = migrateMultiPreferences(config);
  next.layoutByCount = isRecord(next.layoutByCount) ? { ...next.layoutByCount } : {};
  if (next.pairDirection && !next.layoutByCount[2]) {
    next.layoutByCount[2] = { mode: next.pairDirection, lastRow: "stretch" };
  }
  delete next.pairDirection;
  return next;
}

export function createState(saved, presets = []) {
  const state = Object.assign(defaults(), isRecord(saved) ? saved : {});
  const director = {
    mode: "", mains: [], order: [], locked: [], ratio: 70, scroll: false,
    failover: "hold", seconds: 60, grid: {}, canvas: {},
    ...migrateLayouts(isRecord(state.director) ? state.director : {}),
  };
  state.director = director;
  if (state.savedDirector) {
    state.savedDirector = isRecord(state.savedDirector) ? migrateLayouts(state.savedDirector) : null;
  }
  for (const key of ["mains", "order", "locked"]) {
    if (!Array.isArray(director[key])) director[key] = [];
  }
  for (const key of ["grid", "canvas"]) {
    if (!isRecord(director[key])) director[key] = {};
  }
  for (const key of ["priorityIds", "watchingIds", "scenes"]) {
    if (!Array.isArray(state[key])) state[key] = [];
  }
  state.scenes = state.scenes.map(scene => isRecord(scene?.data?.layout?.director) ?
    {...scene,data:migrateSceneLayout(scene.data)} : scene);
  if (isRecord(state.sceneSession)) {
    const session = {...state.sceneSession};
    for (const key of ["origin","baseline"]) if (session[key]) session[key]=migrateSceneLayout(session[key]);
    if (isRecord(session.previous)) session.previous={...session.previous,
      data:migrateSceneLayout(session.previous.data),
      baseline:migrateSceneLayout(session.previous.baseline)};
    state.sceneSession=session;
  }
  for (const key of ["audioPrefs", "streamPrefs"]) {
    if (!isRecord(state[key])) state[key] = {};
  }
  if (!["left", "right", "top", "bottom"].includes(state.sidebarDock)) state.sidebarDock = "left";
  if (!["rooms", "vod"].includes(state.quickSubTab)) state.quickSubTab = "rooms";
  if (!Array.isArray(state.dmAggregateIds)) state.dmAggregateIds = null;
  if (state.mainRoomId === null && presets.some(p => p.id === state.layoutPreset && p.mode === "focus")) {
    state.layoutPreset = "auto";
    state.layoutSubTab = "equal";
  }
  state.savedRooms = normalizeSavedRooms(state.savedRooms);
  return state;
}

export function normalizeSavedRooms(rooms) {
  const mergedMap = new Map();
  const result = [];
  for (const r of Array.isArray(rooms) ? rooms : []) {
    if (!r || typeof r !== "object") continue;
    const rid = Number(r.room_id ?? r.roomid ?? r.id ?? 0);
    const item = Object.assign({}, r, {
      room_id: rid > 0 ? rid : r.room_id,
      notify: typeof r.notify === "boolean" ? r.notify : true,
      autoWatch: typeof r.autoWatch === "boolean" ? r.autoWatch : false,
    });
    if (rid > 0) {
      if (!mergedMap.has(rid)) {
        mergedMap.set(rid, item);
        result.push(item);
      } else {
        const exist = mergedMap.get(rid);
        exist.notify = Boolean(exist.notify || item.notify);
        exist.autoWatch = Boolean(exist.autoWatch || item.autoWatch);
        if (!exist.uname && item.uname) exist.uname = item.uname;
        if (!exist.title && item.title) exist.title = item.title;
        if (!exist.face && item.face) exist.face = item.face;
        if (!exist.area_name && item.area_name)
          exist.area_name = item.area_name;
        if (Number(item.live_status) === 1) exist.live_status = 1;
      }
    } else {
      result.push(item);
    }
  }
  return result;
}
