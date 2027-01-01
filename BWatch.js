// ==UserScript==
// @name         BWatch Lite - B站多路直播导播台
// @namespace    https://live.bilibili.com/
// @version      3.17.6
// @updateURL    https://raw.githubusercontent.com/archon111/BWatch-Lite/main/BWatch.js
// @downloadURL  https://raw.githubusercontent.com/archon111/BWatch-Lite/main/BWatch.js
// @description  B站多路直播导播台（入口：https://live.bilibili.com/bwatch），支持主站视频DASH原生流播放（倍速/CC字幕/画质/主屏/纯音频/合集选集）与多路直播导播
// @match        https://live.bilibili.com/*
// @connect      bilibili.com
// @connect      hdslb.com
// @connect      bilivideo.com
// @connect      bilivideo.cn
// @connect      bilivideo.net
// @connect      acgvideo.com
// @connect      szbdyd.com
// @connect      yirujs.com
// @connect      akamaized.net
// @grant        GM_notification
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @run-at       document-start
// ==/UserScript==
(() => {
  // src/timers.js
  //! src/timers.js · 每个页面、房间或临时视图各持有自己的任务表。同名替换只影响当前所有者。
  function createTimers(clock = globalThis) {
    const jobs = /* @__PURE__ */ new Map();
    function cancel(name) {
      const job = jobs.get(name);
      if (!job) return;
      jobs.delete(name);
      if (job.repeat) clock.clearInterval(job.id);
      else clock.clearTimeout(job.id);
      job.onCancel?.();
    }
    function start(name, ms, callback, repeat, onCancel) {
      cancel(name);
      const job = { repeat, onCancel };
      const fire = () => {
        if (jobs.get(name) !== job) return;
        if (!repeat) jobs.delete(name);
        callback();
      };
      job.id = repeat ? clock.setInterval(fire, ms) : clock.setTimeout(fire, ms);
      jobs.set(name, job);
    }
    return {
      has: (name) => jobs.has(name),
      after: (name, ms, fn) => start(name, ms, fn, false),
      every: (name, ms, fn) => start(name, ms, fn, true),
      wait(name, ms) {
        return new Promise((resolve) => start(name, ms, () => resolve(true), false, () => resolve(false)));
      },
      cancel,
      clearAll() {
        for (const name of jobs.keys()) cancel(name);
      }
    };
  }
  //! 关闭开播提醒后，正在观看的房间仍需要检测下播。具体是否发请求由状态检查决定。
  function restartMonitor(timers, seconds, first, poll) {
    const period = Number(seconds);
    const interval = Number.isFinite(period) && period > 0 ? Math.max(15, period) : 30;
    timers.after("initialCheck", 3500, first);
    timers.every("livePoll", interval * 1e3, poll);
  }

  // src/storage.js
  //! src/storage.js · 脚本设置沿用原键，首次变更开启 150 ms 写入窗口，后续修改不会延迟写入。
  var STORAGE_KEY = "bwatch_monitor_ui_v3";
  function createSettingsStore({ getValue, setValue, onSaved, clock }) {
    const timers = createTimers(clock);
    let pending = null;
    function flush() {
      timers.cancel("save");
      if (!pending) return;
      setValue(STORAGE_KEY, pending);
      pending = null;
      onSaved?.();
    }
    return {
      load: () => getValue(STORAGE_KEY, {}),
      schedule(state) {
        pending = state;
        if (!timers.has("save")) timers.after("save", 150, flush);
      },
      flush
    };
  }

  // src/config.js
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
      defaultQn: 1e4,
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
      vodSpeed: 1,
      vodQn: 80,
      vodSubtitleEnabled: true,
      vodSubtitleLan: "",
      vodUseEmbed: false
    };
  }
  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  //! 旧版只保存双屏方向。当前导播和手动保存的导播布局共用这条迁移规则。
  var validRatio = (n) => typeof n === "number" && Number.isFinite(n) && n >= 30 && n <= 90;
  function originalRatioKey(config, snapshotOrder) {
    const order = Array.isArray(snapshotOrder) ? snapshotOrder : config.order;
    const mains = config.mains;
    if (!Array.isArray(order) || !Array.isArray(mains) || !mains.length || new Set(order).size !== order.length || new Set(mains).size !== mains.length || !mains.every((id) => order.includes(id)) || order.length <= mains.length) return null;
    return mains.length + "/" + (order.length - mains.length);
  }
  function migrateMultiPreferences(config, snapshotOrder) {
    const next = { ...config };
    const hadMap = isRecord(config.ratioByCount);
    next.ratioByCount = Object.fromEntries(Object.entries(hadMap ? config.ratioByCount : {}).filter(([key, ratio]) => /^[1-9]\d*\/[1-9]\d*$/.test(key) && validRatio(ratio)));
    next.legacyRatio = validRatio(config.legacyRatio) ? config.legacyRatio : null;
    if (!hadMap && validRatio(config.ratio)) {
      const key = originalRatioKey(config, snapshotOrder);
      if (key) next.ratioByCount[key] = config.ratio;
      else next.legacyRatio = config.ratio;
    }
    const target = config.subTargetWidth;
    next.subTargetWidth = typeof target === "number" && Number.isFinite(target) && target >= 1 && target <= 2560 ? target : 320;
    next.subLastRow = ["center", "left", "stretch"].includes(config.subLastRow) ? config.subLastRow : "center";
    return next;
  }
  function migrateSceneLayout(data) {
    if (!isRecord(data?.layout?.director)) return data;
    return { ...data, layout: { ...data.layout, director: migrateMultiPreferences(data.layout.director, data.positions?.order) } };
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
  function createState(saved, presets = []) {
    const state = Object.assign(defaults(), isRecord(saved) ? saved : {});
    const director = {
      mode: "",
      mains: [],
      order: [],
      locked: [],
      ratio: 70,
      scroll: false,
      failover: "hold",
      seconds: 60,
      grid: {},
      canvas: {},
      ...migrateLayouts(isRecord(state.director) ? state.director : {})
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
    state.scenes = state.scenes.map((scene) => isRecord(scene?.data?.layout?.director) ? { ...scene, data: migrateSceneLayout(scene.data) } : scene);
    if (isRecord(state.sceneSession)) {
      const session = { ...state.sceneSession };
      for (const key of ["origin", "baseline"]) if (session[key]) session[key] = migrateSceneLayout(session[key]);
      if (isRecord(session.previous)) session.previous = {
        ...session.previous,
        data: migrateSceneLayout(session.previous.data),
        baseline: migrateSceneLayout(session.previous.baseline)
      };
      state.sceneSession = session;
    }
    for (const key of ["audioPrefs", "streamPrefs"]) {
      if (!isRecord(state[key])) state[key] = {};
    }
    if (!["left", "right", "top", "bottom"].includes(state.sidebarDock)) state.sidebarDock = "left";
    if (!["rooms", "vod"].includes(state.quickSubTab)) state.quickSubTab = "rooms";
    if (!Array.isArray(state.dmAggregateIds)) state.dmAggregateIds = null;
    if (state.mainRoomId === null && presets.some((p) => p.id === state.layoutPreset && p.mode === "focus")) {
      state.layoutPreset = "auto";
      state.layoutSubTab = "equal";
    }
    state.savedRooms = normalizeSavedRooms(state.savedRooms);
    return state;
  }
  function normalizeSavedRooms(rooms) {
    const mergedMap = /* @__PURE__ */ new Map();
    const result = [];
    for (const r of Array.isArray(rooms) ? rooms : []) {
      if (!r || typeof r !== "object") continue;
      const rid = Number(r.room_id ?? r.roomid ?? r.id ?? 0);
      const item = Object.assign({}, r, {
        room_id: rid > 0 ? rid : r.room_id,
        notify: typeof r.notify === "boolean" ? r.notify : true,
        autoWatch: typeof r.autoWatch === "boolean" ? r.autoWatch : false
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

  // src/vod-storage.js
  //! src/vod-storage.js · 主站进度按分集保存，最近观看按合集去重。
  function createVodStorage(getStorage = () => localStorage) {
    const VOD_PROGRESS_STORAGE_KEY = "bw_vod_progress_v1";
    function readProgress() {
      try {
        const value = JSON.parse(getStorage().getItem(VOD_PROGRESS_STORAGE_KEY));
        if (value && typeof value === "object" && !Array.isArray(value)) return value;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
      return {};
    }
    function getVodProgressKey(vod, streamData) {
      const id = vod?.bvid || (vod?.aid ? `av${vod.aid}` : "");
      const part = vod?.cid || streamData?.cid || vod?.page || 1;
      return id ? `${id}_p${part}` : "";
    }
    function loadVodProgressSec(vod, streamData) {
      try {
        const key = getVodProgressKey(vod, streamData);
        if (!key) return 0;
        const map = readProgress();
        const item = map[key];
        if (!item || !Number.isFinite(item.t) || item.t <= 3) return 0;
        if (item.dur > 0 && item.t >= item.dur - Math.min(8, item.dur * 0.05)) {
          return 0;
        }
        return item.t;
      } catch (_) {
        return 0;
      }
    }
    function saveVodProgressSec(vod, streamData, curSec, durSec) {
      try {
        const key = getVodProgressKey(vod, streamData);
        if (!key || !Number.isFinite(curSec)) return;
        const map = readProgress();
        const endMargin = durSec > 0 ? Math.min(8, durSec * 0.05) : 8;
        if (curSec <= 3 || durSec > 0 && curSec >= durSec - endMargin) {
          delete map[key];
        } else {
          map[key] = {
            t: Math.floor(curSec),
            dur: Number.isFinite(durSec) ? Math.floor(durSec) : 0,
            updatedAt: Date.now()
          };
          const keys = Object.keys(map);
          if (keys.length > 100) {
            keys.sort((a, b) => (map[a]?.updatedAt || 0) - (map[b]?.updatedAt || 0)).slice(0, keys.length - 100).forEach((oldKey) => delete map[oldKey]);
          }
        }
        getStorage().setItem(VOD_PROGRESS_STORAGE_KEY, JSON.stringify(map));
        upsertVodHistory(vod, streamData, curSec, durSec);
      } catch (_) {
      }
    }
    const VOD_HISTORY_STORAGE_KEY = "bw_vod_history_v1";
    function getVodSeriesKey(vod) {
      if (vod?.bvid) return String(vod.bvid);
      if (vod?.aid) return `av${vod.aid}`;
      return "";
    }
    function loadVodHistoryList() {
      try {
        const list = JSON.parse(getStorage().getItem(VOD_HISTORY_STORAGE_KEY) || "[]");
        return Array.isArray(list) ? list : [];
      } catch (_) {
        return [];
      }
    }
    function saveVodHistoryList(list) {
      try {
        getStorage().setItem(
          VOD_HISTORY_STORAGE_KEY,
          JSON.stringify(list.slice(0, 20))
        );
      } catch (_) {
      }
    }
    function upsertVodHistory(vod, streamData, curSec = 0, durSec = 0) {
      try {
        const seriesKey = getVodSeriesKey(vod);
        if (!seriesKey) return;
        const list = loadVodHistoryList();
        const idx = list.findIndex((item) => item.seriesKey === seriesKey);
        const prev = idx >= 0 ? list[idx] : {};
        const cid = vod?.cid || streamData?.cid || prev.cid || 0;
        const page = Number(vod?.page || streamData?.page || prev.page || 1);
        const partTitle = vod?.partTitle || vod?.part || streamData?.partTitle || prev.partTitle || "";
        const title = vod?.title || streamData?.title || prev.title || seriesKey;
        const author = vod?.author || vod?.owner?.name || streamData?.author || prev.author || "";
        const cover = vod?.cover || vod?.pic || prev.cover || "";
        const totalPages = Math.max(
          1,
          Number(
            vod?.totalPages || vod?.videos || (Array.isArray(vod?.pages) ? vod.pages.length : 0) || prev.totalPages || vod?.page || 1
          ) || 1
        );
        const validCur = Number.isFinite(curSec) && curSec > 0 ? Math.floor(curSec) : prev.lastSec || 0;
        const validDur = Number.isFinite(durSec) && durSec > 0 ? Math.floor(durSec) : prev.durSec || 0;
        const entry = {
          seriesKey,
          bvid: vod?.bvid || prev.bvid || "",
          aid: vod?.aid || prev.aid || 0,
          cid,
          page,
          totalPages,
          partTitle,
          title,
          author,
          cover,
          lastSec: validCur,
          durSec: validDur,
          updatedAt: Date.now(),
          vodSnapshot: {
            ...prev.vodSnapshot || {},
            ...vod || {},
            cid,
            page,
            partTitle,
            title,
            author,
            cover
          }
        };
        if (idx >= 0) list.splice(idx, 1);
        list.unshift(entry);
        saveVodHistoryList(list);
      } catch (_) {
      }
    }
    function removeVodHistoryItem(seriesKey) {
      const next = loadVodHistoryList().filter((it) => it.seriesKey !== seriesKey);
      saveVodHistoryList(next);
    }
    return {
      loadVodProgressSec,
      saveVodProgressSec,
      loadVodHistoryList,
      saveVodHistoryList,
      upsertVodHistory,
      removeVodHistoryItem
    };
  }

  // src/api/http.js
  //! src/api/http.js · JSON 请求和油猴媒体请求。只在函数调用时访问网络。
  function gmFetchBuffer(url, headers = {}, onHandle = null) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== "function") {
        reject(new Error("当前脚本管理器未启用 GM_xmlhttpRequest"));
        return;
      }
      const reqHeaders = Object.assign(
        { Referer: "https://www.bilibili.com/" },
        headers
      );
      const req = GM_xmlhttpRequest({
        method: "GET",
        url,
        headers: reqHeaders,
        timeout: 12e4,
        responseType: "arraybuffer",
        onload: (res) => {
          if (res.status >= 200 && res.status < 300 && res.response) {
            resolve({
              buffer: res.response,
              status: res.status,
              responseHeaders: res.responseHeaders || ""
            });
          } else {
            reject(new Error(`媒体分片请求失败 (HTTP ${res.status})`));
          }
        },
        onerror: (err) => {
          const detail = err?.error || err?.statusText || "连接被重置或跨域受限";
          reject(new Error(`媒体分片网络连接失败 (${detail})`));
        },
        ontimeout: () => reject(new Error("媒体分片请求超时"))
      });
      if (typeof onHandle === "function") onHandle(req);
    });
  }
  function gmFetchText(url, headers = {}) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== "function") {
        reject(new Error("当前脚本管理器未启用 GM_xmlhttpRequest"));
        return;
      }
      GM_xmlhttpRequest({
        method: "GET",
        url,
        headers: Object.assign(
          {
            Referer: "https://www.bilibili.com/",
            Origin: "https://www.bilibili.com"
          },
          headers
        ),
        onload: (res) => {
          if (res.status >= 200 && res.status < 300) {
            resolve(res.responseText || "");
          } else {
            reject(new Error(`跨域请求失败 (HTTP ${res.status})`));
          }
        },
        onerror: () => reject(new Error("跨域网络错误")),
        ontimeout: () => reject(new Error("跨域请求超时"))
      });
    });
  }
  async function safeFetchJson(url, options = {}, request = fetch) {
    const headers = Object.assign(
      { Accept: "application/json, text/plain, */*" },
      options.headers || {}
    );
    const fetchOpts = Object.assign({}, options, {
      credentials: "include",
      headers
    });
    const shortPath = (() => {
      try {
        return new URL(url).pathname;
      } catch (_) {
        return String(url).slice(0, 60);
      }
    })();
    const res = await request(url, fetchOpts);
    const rawText = await res.text();
    const trimmed = rawText.trim();
    if (!trimmed) {
      throw new Error(`[${shortPath}] 返回空内容 (HTTP ${res.status})`);
    }
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
      if (res.status === 404) {
        throw new Error(`接口不存在或已变更 [${shortPath}] (HTTP 404)`);
      }
      if (res.status === 412 || trimmed.includes("412") || trimmed.includes("security")) {
        throw new Error(
          `触发 B站 安全风控 [${shortPath}] (HTTP 412)，请稍候重试`
        );
      }
      if (trimmed.startsWith("<!DOCTYPE") || trimmed.startsWith("<html")) {
        throw new Error(
          `[${shortPath}] 返回了网页而非数据 (HTTP ${res.status})，可能请求过快或登录已过期`
        );
      }
      throw new Error(`[${shortPath}] 响应格式异常 (HTTP ${res.status})`);
    }
    try {
      return JSON.parse(trimmed);
    } catch (_) {
      throw new Error(`[${shortPath}] JSON 解析失败 (HTTP ${res.status})`);
    }
  }
  function getCookie(name) {
    const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return m ? decodeURIComponent(m[1]) : "";
  }

  // src/api/navigation.js
  //! src/api/navigation.js · 同一页面复用导航结果和正在进行的请求。
  function md5(str) {
    function cmn(q, a2, b2, x, s, t) {
      a2 = (a2 + q | 0) + (x + t | 0) | 0;
      return (a2 << s | a2 >>> 32 - s) + b2 | 0;
    }
    function ff(a2, b2, c2, d2, x, s, t) {
      return cmn(b2 & c2 | ~b2 & d2, a2, b2, x, s, t);
    }
    function gg(a2, b2, c2, d2, x, s, t) {
      return cmn(b2 & d2 | c2 & ~d2, a2, b2, x, s, t);
    }
    function hh(a2, b2, c2, d2, x, s, t) {
      return cmn(b2 ^ c2 ^ d2, a2, b2, x, s, t);
    }
    function ii(a2, b2, c2, d2, x, s, t) {
      return cmn(c2 ^ (b2 | ~d2), a2, b2, x, s, t);
    }
    const bytes = new TextEncoder().encode(str);
    const n = bytes.length;
    const words = new Int32Array((n + 8 >>> 6) + 1 << 4);
    for (let i = 0; i < n; i++) words[i >> 2] |= bytes[i] << (i % 4 << 3);
    words[n >> 2] |= 128 << (n % 4 << 3);
    words[words.length - 2] = n << 3;
    words[words.length - 1] = n >>> 29;
    let a = 1732584193, b = -271733879, c = -1732584194, d = 271733878;
    for (let i = 0; i < words.length; i += 16) {
      const oa = a, ob = b, oc = c, od = d;
      a = ff(a, b, c, d, words[i], 7, -680876936);
      d = ff(d, a, b, c, words[i + 1], 12, -389564586);
      c = ff(c, d, a, b, words[i + 2], 17, 606105819);
      b = ff(b, c, d, a, words[i + 3], 22, -1044525330);
      a = ff(a, b, c, d, words[i + 4], 7, -176418897);
      d = ff(d, a, b, c, words[i + 5], 12, 1200080426);
      c = ff(c, d, a, b, words[i + 6], 17, -1473231341);
      b = ff(b, c, d, a, words[i + 7], 22, -45705983);
      a = ff(a, b, c, d, words[i + 8], 7, 1770035416);
      d = ff(d, a, b, c, words[i + 9], 12, -1958414417);
      c = ff(c, d, a, b, words[i + 10], 17, -42063);
      b = ff(b, c, d, a, words[i + 11], 22, -1990404162);
      a = ff(a, b, c, d, words[i + 12], 7, 1804603682);
      d = ff(d, a, b, c, words[i + 13], 12, -40341101);
      c = ff(c, d, a, b, words[i + 14], 17, -1502002290);
      b = ff(b, c, d, a, words[i + 15], 22, 1236535329);
      a = gg(a, b, c, d, words[i + 1], 5, -165796510);
      d = gg(d, a, b, c, words[i + 6], 9, -1069501632);
      c = gg(c, d, a, b, words[i + 11], 14, 643717713);
      b = gg(b, c, d, a, words[i], 20, -373897302);
      a = gg(a, b, c, d, words[i + 5], 5, -701558691);
      d = gg(d, a, b, c, words[i + 10], 9, 38016083);
      c = gg(c, d, a, b, words[i + 15], 14, -660478335);
      b = gg(b, c, d, a, words[i + 4], 20, -405537848);
      a = gg(a, b, c, d, words[i + 9], 5, 568446438);
      d = gg(d, a, b, c, words[i + 14], 9, -1019803690);
      c = gg(c, d, a, b, words[i + 3], 14, -187363961);
      b = gg(b, c, d, a, words[i + 8], 20, 1163531501);
      a = gg(a, b, c, d, words[i + 13], 5, -1444681467);
      d = gg(d, a, b, c, words[i + 2], 9, -51403784);
      c = gg(c, d, a, b, words[i + 7], 14, 1735328473);
      b = gg(b, c, d, a, words[i + 12], 20, -1926607734);
      a = hh(a, b, c, d, words[i + 5], 4, -378558);
      d = hh(d, a, b, c, words[i + 8], 11, -2022574463);
      c = hh(c, d, a, b, words[i + 11], 16, 1839030562);
      b = hh(b, c, d, a, words[i + 14], 23, -35309556);
      a = hh(a, b, c, d, words[i + 1], 4, -1530992060);
      d = hh(d, a, b, c, words[i + 4], 11, 1272893353);
      c = hh(c, d, a, b, words[i + 7], 16, -155497632);
      b = hh(b, c, d, a, words[i + 10], 23, -1094730640);
      a = hh(a, b, c, d, words[i + 13], 4, 681279174);
      d = hh(d, a, b, c, words[i], 11, -358537222);
      c = hh(c, d, a, b, words[i + 3], 16, -722521979);
      b = hh(b, c, d, a, words[i + 6], 23, 76029189);
      a = hh(a, b, c, d, words[i + 9], 4, -640364487);
      d = hh(d, a, b, c, words[i + 12], 11, -421815835);
      c = hh(c, d, a, b, words[i + 15], 16, 530742520);
      b = hh(b, c, d, a, words[i + 2], 23, -995338651);
      a = ii(a, b, c, d, words[i], 6, -198630844);
      d = ii(d, a, b, c, words[i + 7], 10, 1126891415);
      c = ii(c, d, a, b, words[i + 14], 15, -1416354905);
      b = ii(b, c, d, a, words[i + 5], 21, -57434055);
      a = ii(a, b, c, d, words[i + 12], 6, 1700485571);
      d = ii(d, a, b, c, words[i + 3], 10, -1894986606);
      c = ii(c, d, a, b, words[i + 10], 15, -1051523);
      b = ii(b, c, d, a, words[i + 1], 21, -2054922799);
      a = ii(a, b, c, d, words[i + 8], 6, 1873313359);
      d = ii(d, a, b, c, words[i + 15], 10, -30611744);
      c = ii(c, d, a, b, words[i + 6], 15, -1560198380);
      b = ii(b, c, d, a, words[i + 13], 21, 1309151649);
      a = ii(a, b, c, d, words[i + 4], 6, -145523070);
      d = ii(d, a, b, c, words[i + 11], 10, -1120210379);
      c = ii(c, d, a, b, words[i + 2], 15, 718787259);
      b = ii(b, c, d, a, words[i + 9], 21, -343485551);
      a = a + oa | 0;
      b = b + ob | 0;
      c = c + oc | 0;
      d = d + od | 0;
    }
    return [a, b, c, d].map((x) => {
      let s = "";
      for (let j = 0; j < 4; j++)
        s += (x >>> j * 8 & 255).toString(16).padStart(2, "0");
      return s;
    }).join("");
  }
  function createNavigation(safeFetchJson2) {
    let wbiCache = null;
    let wbiPendingPromise = null;
    async function getNavAndWbi() {
      if (wbiCache && Date.now() - wbiCache.ts < 10 * 60 * 1e3) return wbiCache;
      if (wbiPendingPromise) return wbiPendingPromise;
      wbiPendingPromise = (async () => {
        try {
          const json = await safeFetchJson2(
            "https://api.bilibili.com/x/web-interface/nav"
          );
          const data = json.data || {};
          const imgUrl = data.wbi_img?.img_url || "";
          const subUrl = data.wbi_img?.sub_url || "";
          const imgKey = imgUrl.slice(
            imgUrl.lastIndexOf("/") + 1,
            imgUrl.lastIndexOf(".")
          );
          const subKey = subUrl.slice(
            subUrl.lastIndexOf("/") + 1,
            subUrl.lastIndexOf(".")
          );
          const rawKey = imgKey + subKey;
          const tab = [
            46,
            47,
            18,
            2,
            53,
            8,
            23,
            32,
            15,
            50,
            10,
            31,
            58,
            3,
            45,
            35,
            27,
            43,
            5,
            49,
            33,
            9,
            42,
            19,
            29,
            28,
            14,
            39,
            12,
            38,
            41,
            13,
            37,
            48,
            7,
            16,
            24,
            55,
            40,
            61,
            26,
            17,
            0,
            1,
            60,
            51,
            30,
            4,
            22,
            25,
            54,
            21,
            56,
            59,
            6,
            63,
            57,
            62,
            11,
            36,
            20,
            34,
            44,
            52
          ];
          const mixinKey = rawKey.length >= 64 ? tab.map((n) => rawKey[n]).join("").slice(0, 32) : "";
          wbiCache = {
            ts: Date.now(),
            mixinKey,
            isLogin: Boolean(data.isLogin),
            uname: data.uname || "",
            face: data.face || ""
          };
          return wbiCache;
        } finally {
          wbiPendingPromise = null;
        }
      })();
      return wbiPendingPromise;
    }
    async function encWbi(params) {
      let mixinKey = "";
      try {
        const nav = await getNavAndWbi();
        mixinKey = nav.mixinKey;
      } catch (_) {
      }
      const wts = Math.round(Date.now() / 1e3);
      const all = Object.assign({}, params, { wts });
      const chrFilter = /[!'()*]/g;
      const query = Object.keys(all).sort().map(
        (k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(all[k]).replace(chrFilter, ""))}`
      ).join("&");
      if (!mixinKey) return query;
      const wRid = md5(query + mixinKey);
      return `${query}&w_rid=${wRid}`;
    }
    return { getNavAndWbi, encWbi };
  }

  // src/api/rooms.js
  //! src/api/rooms.js · 接口只接受明确的状态。未知值交给监控层跳过。
  function liveStatus(value) {
    return [0, 1, 2, "0", "1", "2"].includes(value) ? Number(value) : void 0;
  }
  function isOffline(info) {
    const status = liveStatus(info?.live_status);
    return status === 0 || status === 2;
  }
  function followingPageInfo(data, page, rawCount) {
    const more = data?.has_more;
    const pages = Number(data?.totalPage ?? data?.total_page);
    const liveCount = Number(data?.live_count ?? NaN);
    const hasMore = rawCount > 0 && (more != null ? Boolean(Number(more)) : !pages || page < pages);
    return { hasMore, liveCount };
  }
  function createRoomApi(safeFetchJson2) {
    const realRoomIdCache = /* @__PURE__ */ new Map();
    async function resolveRealRoomId(roomId) {
      const rid = Number(roomId);
      if (!rid) return rid;
      if (realRoomIdCache.has(rid)) return realRoomIdCache.get(rid);
      try {
        const json = await safeFetchJson2(
          `https://api.bilibili.com/room/v1/Room/room_init?id=${rid}`
        );
        const realId = Number(json.data?.room_id || rid);
        realRoomIdCache.set(rid, realId);
        realRoomIdCache.set(realId, realId);
        return realId;
      } catch (_) {
        return rid;
      }
    }
    async function fetchRoomInfo(roomId, { signal } = {}) {
      const json = await safeFetchJson2(
        `https://api.live.bilibili.com/xlive/web-room/v1/index/getInfoByRoom?room_id=${roomId}`,
        { signal }
      );
      if (json.code !== 0 || !json.data)
        throw new Error(json.message || "获取直播间信息失败");
      const r = json.data.room_info || {};
      const a = json.data.anchor_info?.base_info || {};
      const realId = Number(r.room_id || roomId);
      realRoomIdCache.set(Number(roomId), realId);
      realRoomIdCache.set(realId, realId);
      if (r.short_id) realRoomIdCache.set(Number(r.short_id), realId);
      return {
        room_id: realId,
        short_id: Number(r.short_id || 0),
        uid: Number(r.uid || 0),
        uname: a.uname || `主播_${realId}`,
        face: a.face || "",
        title: r.title || `直播间 ${realId}`,
        area_name: r.area_name || "",
        live_status: liveStatus(r.live_status),
        online: Number(r.online || 0),
        cover: r.cover || r.keyframe || "",
        notify: true,
        autoWatch: false
      };
    }
    async function fetchFollowingPage(page) {
      const url = `https://api.live.bilibili.com/xlive/web-ucenter/user/following?page=${page}&page_size=10&ignoreRecord=1&hit_ab=true`;
      const json = await safeFetchJson2(url);
      if (json.code !== 0) {
        throw new Error(json.message || "获取关注列表失败，请确认已登录 B站");
      }
      const rawItems = Array.isArray(json.data?.list) ? json.data.list : Array.isArray(json.data?.rooms) ? json.data.rooms : [];
      const list = rawItems.filter(
        (item) => item.live_status === void 0 || Number(item.live_status) === 1
      ).map((item) => {
        const rid = Number(item.roomid || item.room_id);
        if (rid) realRoomIdCache.set(rid, rid);
        return {
          room_id: rid,
          uid: Number(item.uid || 0),
          uname: item.uname || "",
          face: item.face || "",
          title: item.title || "",
          area_name: item.area_name || "",
          live_status: 1,
          online: Number(item.online || 0)
        };
      }).filter((x) => Boolean(x.room_id));
      return { list, ...followingPageInfo(json.data, page, rawItems.length) };
    }
    async function fetchBatchRoomsStatus(roomIds) {
      const uniqueIds = [...new Set(roomIds.map(Number).filter(Boolean))];
      const resultMap = /* @__PURE__ */ new Map();
      if (uniqueIds.length === 0) return resultMap;
      for (let i = 0; i < uniqueIds.length; i += 30) {
        const chunk = uniqueIds.slice(i, i + 30);
        const qs = chunk.map((id) => `room_ids=${id}`).join("&");
        try {
          const json = await safeFetchJson2(
            `https://api.live.bilibili.com/xlive/web-room/v1/index/getRoomBaseInfo?req_biz=web_room_componet&${qs}`
          );
          if (json.code !== 0) continue;
          const byRoom = json.data?.by_room_ids || {};
          for (const key of Object.keys(byRoom)) {
            const info = byRoom[key];
            if (liveStatus(info?.live_status) === void 0) continue;
            const rid = Number(info.room_id || key);
            const item = {
              room_id: rid,
              uid: Number(info.uid || 0),
              uname: info.uname || "",
              title: info.title || "",
              area_name: info.area_name || "",
              cover: info.cover || "",
              live_status: liveStatus(info.live_status)
            };
            resultMap.set(rid, item);
            const queryKey = Number(key);
            if (queryKey && queryKey !== rid) {
              resultMap.set(queryKey, item);
            }
            const shortId = Number(info.short_id || 0);
            if (shortId && shortId !== rid) {
              resultMap.set(shortId, item);
            }
          }
        } catch (_) {
        }
      }
      return resultMap;
    }
    return {
      resolveRealRoomId,
      fetchRoomInfo,
      fetchFollowingPage,
      fetchBatchRoomsStatus
    };
  }

  // src/api/search.js
  //! src/api/search.js · 合并用户与直播间两类搜索结果，按最新开播状态排序。
  function stripHtmlTags(str) {
    return String(str || "").replace(/<[^>]*>/g, "");
  }
  function normalizeSearchMediaUrl(url) {
    const raw = String(url || "").trim();
    if (!raw) return "";
    if (raw.startsWith("//")) return `https:${raw}`;
    return raw.replace(/^http:/i, "https:");
  }
  function createLiveSearch({ safeFetchJson: safeFetchJson2, encWbi, fetchBatchRoomsStatus }) {
    return async function searchLiveRooms(keyword) {
      const q = String(keyword || "").trim();
      if (!q) return [];
      const fetchType = async (searchType) => {
        const qs = await encWbi({
          search_type: searchType,
          keyword: q,
          page: 1,
          page_size: 16
        });
        const json = await safeFetchJson2(
          `https://api.bilibili.com/x/web-interface/wbi/search/type?${qs}`
        );
        if (json.code !== 0) {
          throw new Error(json.message || `直播搜索(${searchType})失败`);
        }
        return Array.isArray(json.data?.result) ? json.data.result : [];
      };
      const [userRes, roomRes] = await Promise.allSettled([
        fetchType("live_user"),
        fetchType("live_room")
      ]);
      if (userRes.status === "rejected" && roomRes.status === "rejected") {
        throw userRes.reason || roomRes.reason || new Error("直播间搜索失败");
      }
      const merged = /* @__PURE__ */ new Map();
      const upsertRoom = (item, source) => {
        const rid = Number(item?.roomid || item?.room_id || 0);
        if (!rid) return;
        const isLive = Number(item?.live_status) === 1 || item?.is_live === true || Number(item?.is_live) === 1;
        const uname = stripHtmlTags(item?.uname || "");
        const title = stripHtmlTags(item?.title || "");
        const face = normalizeSearchMediaUrl(item?.uface || item?.face || "");
        const cover = normalizeSearchMediaUrl(
          item?.cover || item?.user_cover || ""
        );
        const area = stripHtmlTags(item?.cate_name || item?.area_name || "");
        const online = Number(item?.online || 0);
        const uid = Number(item?.uid || 0);
        if (!merged.has(rid)) {
          merged.set(rid, {
            room_id: rid,
            short_id: 0,
            uid,
            uname: uname || `主播_${rid}`,
            face,
            title,
            area_name: area,
            cover,
            live_status: isLive ? 1 : 0,
            online,
            _order: merged.size
          });
        } else {
          const cur = merged.get(rid);
          if (!cur.uid && uid) cur.uid = uid;
          if ((!cur.uname || /^主播_\d+$/.test(cur.uname)) && uname) {
            cur.uname = uname;
          }
          if (source === "live_user" && face) cur.face = face;
          else if (!cur.face && face) cur.face = face;
          if (!cur.title && title) cur.title = title;
          if (!cur.cover && cover) cur.cover = cover;
          if (!cur.area_name && area) cur.area_name = area;
          if (online > cur.online) cur.online = online;
          if (isLive) cur.live_status = 1;
        }
      };
      if (userRes.status === "fulfilled") {
        userRes.value.forEach((item) => upsertRoom(item, "live_user"));
      }
      if (roomRes.status === "fulfilled") {
        roomRes.value.forEach((item) => upsertRoom(item, "live_room"));
      }
      const list = [...merged.values()].slice(0, 24);
      if (list.length > 0) {
        const statusMap = await fetchBatchRoomsStatus(list.map((x) => x.room_id));
        for (const item of list) {
          const fresh = statusMap.get(item.room_id);
          if (!fresh) continue;
          if (fresh.room_id > 0 && fresh.room_id !== item.room_id) {
            item.short_id = item.room_id;
            item.room_id = fresh.room_id;
          }
          if (fresh.uname) item.uname = fresh.uname;
          if (fresh.title) item.title = fresh.title;
          if (fresh.area_name) item.area_name = fresh.area_name;
          if (fresh.cover) item.cover = normalizeSearchMediaUrl(fresh.cover);
          item.live_status = Number(fresh.live_status) === 1 ? 1 : 0;
        }
      }
      const finalMap = /* @__PURE__ */ new Map();
      for (const item of list) {
        if (!finalMap.has(item.room_id)) {
          finalMap.set(item.room_id, item);
        } else {
          const cur = finalMap.get(item.room_id);
          if (!cur.face && item.face) cur.face = item.face;
          if (!cur.title && item.title) cur.title = item.title;
          if (!cur.area_name && item.area_name) cur.area_name = item.area_name;
          if (item.online > cur.online) cur.online = item.online;
          if (item.live_status === 1) cur.live_status = 1;
        }
      }
      return [...finalMap.values()].sort((a, b) => {
        if (a.live_status !== b.live_status) return b.live_status - a.live_status;
        if (a.online !== b.online) return b.online - a.online;
        return a._order - b._order;
      });
    };
  }

  // src/api/video.js
  //! src/api/video.js · 主站视频与合集查询、音视频轨和字幕选择。
  function formatDurationSec(sec) {
    const n = Number(sec);
    if (!Number.isFinite(n) || n <= 0) return "0:00";
    const h = Math.floor(n / 3600);
    const m = Math.floor(n % 3600 / 60);
    const s = Math.floor(n % 60);
    if (h > 0)
      return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return `${m}:${String(s).padStart(2, "0")}`;
  }
  function parseBvOrAid(input) {
    const raw = String(input || "").trim();
    const bvMatch = raw.match(/(BV[1-9A-HJ-NP-Za-km-z]{9,})/i);
    if (bvMatch) return { bvid: bvMatch[1], aid: null };
    const avMatch = raw.match(/(?:^|\b|av)(\d{1,12})(?:\b|$)/i);
    if (avMatch) return { bvid: null, aid: Number(avMatch[1]) };
    return null;
  }
  function getVodCacheKey(vod) {
    if (!vod) return "";
    return vod.bvid ? String(vod.bvid) : `av${Number(vod.aid || 0)}`;
  }
  function parseCollectionFromViewData(d) {
    if (!d || typeof d !== "object") return null;
    const season = d.ugc_season;
    if (season && Array.isArray(season.sections) && season.sections.length > 0) {
      const sections = season.sections.map((sec, sIdx) => {
        const episodes = Array.isArray(sec.episodes) ? sec.episodes : [];
        return {
          index: sIdx,
          title: sec.title || `第 ${sIdx + 1} 部分`,
          episodes: episodes.map((ep, eIdx) => {
            const arc = ep.arc || {};
            const pageObj = ep.page || {};
            return {
              index: eIdx,
              bvid: ep.bvid || arc.bvid || "",
              aid: Number(ep.aid || arc.aid || 0),
              cid: Number(ep.cid || pageObj.cid || 0),
              title: ep.title || arc.title || `第 ${eIdx + 1} 集`,
              duration: formatDurationSec(
                arc.duration || pageObj.duration || 0
              ),
              page: Number(pageObj.page || 1)
            };
          })
        };
      });
      const totalEpisodes = Number(
        season.ep_count || sections.reduce((sum, s) => sum + s.episodes.length, 0)
      );
      const curAid = Number(d.aid || 0);
      const curBvid = String(d.bvid || "");
      let matchedSectionIdx = 0;
      let matchedEpPos = 0;
      sections.forEach((sec, sIdx) => {
        sec.episodes.forEach((ep, eIdx) => {
          if (curBvid && ep.bvid === curBvid || curAid && ep.aid === curAid) {
            matchedSectionIdx = sIdx;
            matchedEpPos = eIdx + 1;
          }
        });
      });
      return {
        kind: "season",
        title: season.title || d.title || "合集",
        totalCount: totalEpisodes,
        currentPos: matchedEpPos,
        defaultSectionIdx: matchedSectionIdx,
        sections
      };
    }
    const pages = Array.isArray(d.pages) ? d.pages : [];
    if (pages.length > 1) {
      return {
        kind: "pages",
        title: d.title || "分P视频",
        totalCount: pages.length,
        currentPos: 1,
        defaultSectionIdx: 0,
        sections: [
          {
            index: 0,
            title: "分P列表",
            episodes: pages.map((p, idx) => ({
              index: idx,
              bvid: d.bvid || "",
              aid: Number(d.aid || 0),
              cid: Number(p.cid || 0),
              title: p.part || `P${idx + 1}`,
              duration: formatDurationSec(p.duration || 0),
              page: Number(p.page || idx + 1)
            }))
          }
        ]
      };
    }
    return null;
  }
  async function fetchSubtitleCueBody(subUrl) {
    const cleanUrl = String(subUrl).startsWith("//") ? `https:${subUrl}` : subUrl;
    const rawText = await gmFetchText(cleanUrl);
    const json = JSON.parse(rawText);
    const body = Array.isArray(json.body) ? json.body : [];
    return body.map((c) => ({
      from: Number(c.from || 0),
      to: Number(c.to || 0),
      content: String(c.content || "").trim()
    }));
  }
  function createVideoApi({ safeFetchJson: safeFetchJson2, encWbi }) {
    const vodDetailCache = /* @__PURE__ */ new Map();
    async function fetchVodViewRaw(vod) {
      const qs = vod.bvid ? `bvid=${encodeURIComponent(vod.bvid)}` : `aid=${encodeURIComponent(String(vod.aid))}`;
      const json = await safeFetchJson2(
        `https://api.bilibili.com/x/web-interface/view?${qs}`
      );
      if (json.code !== 0 || !json.data) {
        throw new Error(json.message || "未找到该主站视频");
      }
      return json.data;
    }
    async function fetchVodById(idObj) {
      const d = await fetchVodViewRaw(idObj);
      const item = {
        bvid: d.bvid || "",
        aid: Number(d.aid || 0),
        cid: Number(d.cid || d.pages?.[0]?.cid || 0),
        title: d.title || "",
        author: d.owner?.name || "",
        pic: d.pic || "",
        duration: formatDurationSec(d.duration),
        page: 1
      };
      const key = getVodCacheKey(item);
      if (key) {
        vodDetailCache.set(key, parseCollectionFromViewData(d));
      }
      return item;
    }
    async function searchMainSiteVideos(keyword) {
      const q = String(keyword || "").trim();
      if (!q) return [];
      const parsedId = parseBvOrAid(q);
      if (parsedId && (parsedId.bvid || /^av\d+$/i.test(q) || /^\d+$/.test(q))) {
        try {
          const single = await fetchVodById(parsedId);
          return [single];
        } catch (_) {
        }
      }
      const qs = await encWbi({
        search_type: "video",
        keyword: q,
        page: 1,
        page_size: 16
      });
      const json = await safeFetchJson2(
        `https://api.bilibili.com/x/web-interface/wbi/search/type?${qs}`
      );
      if (json.code !== 0) {
        throw new Error(json.message || "主站视频搜索失败");
      }
      const list = Array.isArray(json.data?.result) ? json.data.result : [];
      return list.filter((item) => item && (item.bvid || item.aid)).map((item) => ({
        bvid: item.bvid || "",
        aid: Number(item.aid || 0),
        cid: 0,
        title: stripHtmlTags(item.title || ""),
        author: item.author || item.uname || "",
        pic: item.pic || "",
        duration: String(item.duration || ""),
        page: 1
      }));
    }
    async function fetchVodDashAndSubtitles(vod, targetQn) {
      const viewData = await fetchVodViewRaw(vod);
      const pages = Array.isArray(viewData.pages) ? viewData.pages : [];
      const pageIdx = Math.max(0, Number(vod.page || 1) - 1);
      const targetPage = pages[pageIdx] || pages[0] || {};
      const cid = Number(vod.cid || targetPage.cid || viewData.cid || 0);
      const aid = Number(viewData.aid || vod.aid || 0);
      const bvid = viewData.bvid || vod.bvid || "";
      if (!cid) throw new Error("无法获取视频分P编号 (cid)");
      const qn = Number(targetQn || 80);
      const playParams = {
        cid,
        qn,
        fnval: 16,
        fnver: 0,
        fourk: 1
      };
      if (bvid) playParams.bvid = bvid;
      else playParams.avid = aid;
      const qs = await encWbi(playParams);
      const playJson = await safeFetchJson2(
        `https://api.bilibili.com/x/player/wbi/playurl?${qs}`
      );
      if (playJson.code !== 0 || !playJson.data) {
        throw new Error(playJson.message || "获取主站视频流地址失败");
      }
      const dash = playJson.data.dash;
      if (!dash || !Array.isArray(dash.video) || dash.video.length === 0) {
        throw new Error("该视频未返回 DASH 流，可点击右上角「嵌入」播放");
      }
      const acceptQuality = Array.isArray(playJson.data.accept_quality) ? playJson.data.accept_quality.filter((q) => Number(q) <= 120) : [...new Set(dash.video.map((v) => Number(v.id)))].sort((a, b) => b - a);
      const sortedVideos = [...dash.video].sort((a, b) => {
        const aAvc = Number(a.codecid) === 7 ? 0 : 1;
        const bAvc = Number(b.codecid) === 7 ? 0 : 1;
        if (aAvc !== bAvc) return aAvc - bAvc;
        return Number(b.id) - Number(a.id);
      });
      let chosenVideo = sortedVideos.find(
        (v) => Number(v.id) === qn && Number(v.codecid) === 7
      ) || sortedVideos.find((v) => Number(v.id) === qn) || sortedVideos.find((v) => Number(v.id) <= qn && Number(v.codecid) === 7) || sortedVideos[0];
      const sortedAudios = Array.isArray(dash.audio) ? [...dash.audio].sort(
        (a, b) => Number(b.bandwidth || 0) - Number(a.bandwidth || 0)
      ) : [];
      const chosenAudio = sortedAudios[0] || null;
      let subtitleTracks = [];
      try {
        const subQs = await encWbi({ aid, cid });
        const subJson = await safeFetchJson2(
          `https://api.bilibili.com/x/player/wbi/v2?${subQs}`
        );
        const rawSubs = subJson.data?.subtitle?.subtitles || viewData.subtitle?.list || [];
        subtitleTracks = rawSubs.filter((s) => s && s.subtitle_url).map((s) => ({
          id: String(s.id || s.lan),
          lan: s.lan || "",
          lanDoc: s.lan_doc || s.lan || "中文字幕",
          url: String(s.subtitle_url).replace(/^http:/, "https:")
        }));
      } catch (_) {
      }
      const getSegBase = (track) => {
        const sb = track?.SegmentBase || track?.segment_base || {};
        return {
          initialization: sb.Initialization || sb.initialization || "",
          indexRange: sb.indexRange || sb.index_range || ""
        };
      };
      const vSb = getSegBase(chosenVideo);
      const aSb = chosenAudio ? getSegBase(chosenAudio) : { initialization: "", indexRange: "" };
      return {
        aid,
        bvid,
        cid,
        page: Number(targetPage.page || vod.page || 1),
        totalPages: pages.length || 1,
        title: viewData.title || vod.title || bvid || `av${aid}`,
        partTitle: targetPage.part || vod.partTitle || "",
        author: viewData.owner?.name || vod.author || "",
        cover: viewData.pic || vod.pic || vod.cover || "",
        duration: Number(dash.duration || viewData.duration || 0),
        currentQn: Number(chosenVideo.id || qn),
        acceptQuality,
        videoTrack: {
          url: chosenVideo.baseUrl || chosenVideo.base_url,
          backupUrls: chosenVideo.backupUrl || chosenVideo.backup_url || [],
          mimeCodec: `${chosenVideo.mimeType || chosenVideo.mime_type || "video/mp4"}; codecs="${chosenVideo.codecs || "avc1.640028"}"`,
          bandwidth: Number(chosenVideo.bandwidth || 25e5),
          width: Number(chosenVideo.width || 1920),
          height: Number(chosenVideo.height || 1080),
          frameRate: String(
            chosenVideo.frameRate || chosenVideo.frame_rate || "30"
          ),
          initialization: vSb.initialization,
          indexRange: vSb.indexRange
        },
        audioTrack: chosenAudio ? {
          url: chosenAudio.baseUrl || chosenAudio.base_url,
          backupUrls: chosenAudio.backupUrl || chosenAudio.backup_url || [],
          mimeCodec: `${chosenAudio.mimeType || chosenAudio.mime_type || "audio/mp4"}; codecs="${chosenAudio.codecs || "mp4a.40.2"}"`,
          bandwidth: Number(chosenAudio.bandwidth || 128e3),
          initialization: aSb.initialization,
          indexRange: aSb.indexRange
        } : null,
        subtitleTracks
      };
    }
    async function fetchVodMp4FallbackUrls(aid, bvid, cid, qn) {
      try {
        const params = { cid, qn, fnval: 1, fnver: 0, fourk: 1 };
        if (bvid) params.bvid = bvid;
        else params.avid = aid;
        const qs = await encWbi(params);
        const json = await safeFetchJson2(`https://api.bilibili.com/x/player/wbi/playurl?${qs}`);
        const durl = json?.data?.durl;
        if (Array.isArray(durl) && durl[0]?.url) {
          return [durl[0].url, ...durl[0].backup_url || []].filter(Boolean);
        }
      } catch (_) {
      }
      return [];
    }
    return {
      vodDetailCache,
      fetchVodViewRaw,
      fetchVodById,
      searchMainSiteVideos,
      fetchVodDashAndSubtitles,
      fetchVodMp4FallbackUrls
    };
  }

  // src/api/stream.js
  //! src/api/stream.js · 从直播播放信息中选择清晰度、线路和 HLS 后备地址。
  function formatHostLabel(hostUrl, idx) {
    try {
      const hostname = new URL(hostUrl).hostname;
      const shortName = hostname.split(".")[0];
      const tag = shortName.length > 16 ? `${shortName.slice(0, 16)}…` : shortName;
      return `线路 ${idx + 1} · ${tag}`;
    } catch (_) {
      return `线路 ${idx + 1}`;
    }
  }
  function createStreamApi({ safeFetchJson: safeFetchJson2, encWbi, resolveRealRoomId }) {
    return async function fetchPlayStream(roomId, targetQn, preferences) {
      const realId = await resolveRealRoomId(roomId);
      const qn = Number(targetQn || preferences.defaultQn || 1e4);
      const baseParams = {
        room_id: realId,
        protocol: "0,1",
        format: "0,1,2",
        codec: "0,1",
        qn,
        platform: "web",
        ptype: 8
      };
      let json = null;
      try {
        const qsFull = await encWbi(
          Object.assign({}, baseParams, { dolby: 5, panorama: 1 })
        );
        json = await safeFetchJson2(
          `https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?${qsFull}`
        );
      } catch (_) {
        const qsBasic = await encWbi(baseParams);
        json = await safeFetchJson2(
          `https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?${qsBasic}`
        );
      }
      if (json.code !== 0 || !json.data)
        throw new Error(json.message || "获取流地址失败");
      const playurl = json.data.playurl_info?.playurl;
      if (!playurl || !Array.isArray(playurl.stream) || playurl.stream.length === 0) {
        throw new Error("当前直播间未开播或无可用流");
      }
      const candidates = [];
      for (const st of playurl.stream) {
        const proto = st.protocol_name;
        for (const fmt of st.format || []) {
          const fmtName = fmt.format_name;
          for (const cdc of fmt.codec || []) {
            const baseUrl = cdc.base_url;
            let urlInfos = [...cdc.url_info || []];
            if (preferences.avoidMcdn) {
              urlInfos.sort((a, b) => {
                const aMcdn = /mcdn|szbdyd|p2p/i.test(a.host) ? 1 : 0;
                const bMcdn = /mcdn|szbdyd|p2p/i.test(b.host) ? 1 : 0;
                return aMcdn - bMcdn;
              });
            }
            const lines = urlInfos.map((u, idx) => ({
              label: formatHostLabel(u.host, idx),
              url: `${u.host}${baseUrl}${u.extra || ""}`
            }));
            if (lines.length > 0) {
              let priority = 10;
              if (proto === "http_stream" && fmtName === "flv") priority = 1;
              else if (proto === "http_stream" && fmtName === "fmp4")
                priority = 2;
              else if (proto === "http_hls" && fmtName === "fmp4") priority = 3;
              else if (proto === "http_hls" && fmtName === "ts") priority = 4;
              candidates.push({
                priority,
                proto,
                fmtName,
                codecName: cdc.codec_name,
                currentQn: Number(cdc.current_qn || qn),
                acceptQn: cdc.accept_qn || [1e4, 400, 250, 150],
                lines
              });
            }
          }
        }
      }
      candidates.sort((a, b) => a.priority - b.priority);
      if (candidates.length === 0) throw new Error("未解析到有效播放线路");
      const hlsFallback = candidates.find((c) => c.proto === "http_hls");
      candidates[0].fallbackHlsUrl = hlsFallback?.lines?.[0]?.url || "";
      return candidates[0];
    };
  }

  // src/api/chat.js
  //! src/api/chat.js · 弹幕相关接口。发送前由调用方核对目标，这里只处理请求和响应。
  function createChatApi({ safeFetchJson: safeFetchJson2, resolveRealRoomId, getCookie: getCookie2 }) {
    const medalsState = {
      loaded: false,
      loading: false,
      ts: 0,
      items: [],
      wornMedal: null
    };
    const emoticonsCache = /* @__PURE__ */ new Map();
    async function fetchMyMedals(force = false) {
      if (!force && medalsState.loaded && Date.now() - medalsState.ts < 6e4)
        return medalsState;
      if (medalsState.loading) return medalsState;
      medalsState.loading = true;
      try {
        const collected = [];
        const seenIds = /* @__PURE__ */ new Set();
        let worn = null;
        for (let page = 1; page <= 3; page++) {
          const json = await safeFetchJson2(
            `https://api.live.bilibili.com/xlive/app-ucenter/v1/fansMedal/panel?page=${page}&page_size=50`
          );
          if (json.code !== 0) {
            if (page === 1) throw new Error(json.message || "获取粉丝勋章失败");
            break;
          }
          const d = json.data || {};
          const rawList = [
            ...Array.isArray(d.special_list) ? d.special_list : [],
            ...Array.isArray(d.list) ? d.list : [],
            ...Array.isArray(d.items) ? d.items : []
          ];
          for (const entry of rawList) {
            const m = entry.medal || entry;
            const anchor = entry.anchor_info || {};
            const medalId = Number(m.medal_id || 0);
            if (!medalId || seenIds.has(medalId)) continue;
            seenIds.add(medalId);
            const item = {
              medal_id: medalId,
              medal_name: m.medal_name || "",
              level: Number(m.level || 1),
              target_id: Number(m.target_id || anchor.uid || 0),
              target_name: anchor.nick_name || anchor.uname || m.target_name || "",
              wearing_status: Number(m.wearing_status || 0)
            };
            if (item.wearing_status === 1) worn = item;
            collected.push(item);
          }
          const totalPage = Number(d.page_info?.total_page || 1);
          if (page >= totalPage || rawList.length === 0) break;
        }
        medalsState.items = collected;
        medalsState.wornMedal = worn;
        medalsState.loaded = true;
        medalsState.ts = Date.now();
      } finally {
        medalsState.loading = false;
      }
      return medalsState;
    }
    async function wearOrTakeOffMedal(medalId, wear = true) {
      const csrf = getCookie2("bili_jct");
      if (!csrf) throw new Error("未检测到登录态（bili_jct）");
      const url = wear ? "https://api.live.bilibili.com/xlive/web-room/v1/fansMedal/wear" : "https://api.live.bilibili.com/xlive/web-room/v1/fansMedal/take_off";
      const body = new URLSearchParams({ csrf, csrf_token: csrf });
      if (wear) body.set("medal_id", String(medalId));
      const json = await safeFetchJson2(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"
        },
        body: body.toString()
      });
      if (json.code !== 0) throw new Error(json.message || "勋章操作失败");
      await fetchMyMedals(true);
    }
    async function fetchRoomEmoticons(roomId) {
      const realId = await resolveRealRoomId(roomId);
      const cached = emoticonsCache.get(realId);
      if (cached && Date.now() - cached.ts < 10 * 60 * 1e3) return cached.pkgs;
      const json = await safeFetchJson2(
        `https://api.live.bilibili.com/xlive/web-ucenter/v2/emoticon/GetEmoticons?platform=pc&room_id=${realId}`
      );
      if (json.code !== 0) throw new Error(json.message || "获取表情失败");
      const rawPkgs = json.data?.data || [];
      const pkgs = rawPkgs.filter((p) => Array.isArray(p.emoticons) && p.emoticons.length > 0).map((p) => ({
        pkg_id: Number(p.pkg_id),
        pkg_name: p.pkg_name || "表情包",
        pkg_type: Number(p.pkg_type || 0),
        emoticons: p.emoticons.map((e) => ({
          emoji: e.emoji || "",
          descript: e.descript || e.emoji || "",
          url: e.url || "",
          emoticon_unique: e.emoticon_unique || "",
          perm: Number(e.perm ?? 1)
        }))
      }));
      emoticonsCache.set(realId, { ts: Date.now(), pkgs });
      return pkgs;
    }
    async function postDanmaku(realId, msg, options = {}) {
      const csrf = getCookie2("bili_jct");
      if (!csrf) throw new Error("请先在 B站 登录后再发送弹幕");
      const body = new URLSearchParams({
        bubble: "0",
        msg: String(msg),
        color: "16777215",
        mode: "1",
        fontsize: "25",
        rnd: String(Math.floor(Date.now() / 1e3)),
        roomid: String(realId),
        csrf,
        csrf_token: csrf
      });
      if (options.dmType === 1) {
        body.set("dm_type", "1");
        if (options.emoticonOptions) {
          body.set("emoticon_options", String(options.emoticonOptions));
        }
      }
      const json = await safeFetchJson2("https://api.live.bilibili.com/msg/send", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"
        },
        body: body.toString()
      });
      if (json.code !== 0)
        throw new Error(json.message || json.msg || "发送失败");
      return true;
    }
    function fetchDanmuInfo(query) {
      return safeFetchJson2(
        `https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo?${query}`
      );
    }
    return {
      medalsState,
      fetchMyMedals,
      wearOrTakeOffMedal,
      fetchRoomEmoticons,
      postDanmaku,
      fetchDanmuInfo
    };
  }

  // src/rooms/favorites.js
  //! src/rooms/favorites.js · 维护本地收藏和监控基线，不改变网站上的关注关系。
  function buildSavedRoomPayload(item, notifyFlag) {
    return {
      room_id: Number(item.room_id),
      short_id: Number(item.short_id || 0),
      uid: Number(item.uid || 0),
      uname: item.uname || `主播_${item.room_id}`,
      face: normalizeSearchMediaUrl(item.face || ""),
      title: item.title || `直播间 ${item.room_id}`,
      area_name: item.area_name || "",
      live_status: Number(item.live_status) === 1 ? 1 : 0,
      online: Number(item.online || 0),
      cover: normalizeSearchMediaUrl(item.cover || ""),
      notify: Boolean(notifyFlag),
      autoWatch: false
    };
  }
  function createFavorites({ state, lastLiveStatusMap, fetchRoomInfo, onDetails }) {
    const roomInfoFetchPending = /* @__PURE__ */ new Set();
    function getRoomDisplayName(roomId) {
      const rid = Number(roomId);
      const saved = state.savedRooms.find(
        (r) => Number(r.room_id) === rid || Number(r.short_id) === rid
      );
      if (saved && saved.uname && !/^主播_\d+$/.test(saved.uname)) {
        return saved.uname;
      }
      if (!roomInfoFetchPending.has(rid)) {
        roomInfoFetchPending.add(rid);
        fetchRoomInfo(rid).then((info) => {
          roomInfoFetchPending.delete(rid);
          if (!info || !info.uname || /^主播_\d+$/.test(info.uname)) return;
          const idx = state.savedRooms.findIndex(
            (r) => Number(r.room_id) === info.room_id || Number(r.short_id) === rid
          );
          if (idx >= 0) {
            state.savedRooms[idx] = Object.assign(
              {},
              state.savedRooms[idx],
              info
            );
          } else {
            state.savedRooms.push(info);
          }
          state.savedRooms = normalizeSavedRooms(state.savedRooms);
          onDetails();
        }).catch(() => {
          roomInfoFetchPending.delete(rid);
        });
      }
      return saved?.uname || `直播间 ${rid}`;
    }
    function saveRoomInfo(info, notify) {
      const rid = Number(info.room_id || info.roomid || info.id || 0);
      if (!(rid > 0)) return;
      const idx = state.savedRooms.findIndex((r) => Number(r.room_id ?? r.roomid ?? r.id) === rid);
      const previous = state.savedRooms[idx];
      const item = { ...previous, ...info, room_id: rid, notify, autoWatch: previous?.autoWatch ?? false };
      if (idx >= 0) state.savedRooms[idx] = item;
      else state.savedRooms.unshift(item);
      state.savedRooms = normalizeSavedRooms(state.savedRooms);
      lastLiveStatusMap.set(rid, info.live_status);
    }
    function addFavorite(item, append = false) {
      if (append) state.savedRooms.push(item);
      else state.savedRooms.unshift(item);
      state.savedRooms = normalizeSavedRooms(state.savedRooms);
      lastLiveStatusMap.set(Number(item.room_id), Number(item.live_status) === 1 ? 1 : 0);
    }
    function removeFavorite(rid) {
      state.savedRooms = state.savedRooms.filter((r, idx) => {
        const rawId = Number(r.room_id ?? r.roomid ?? r.id ?? 0);
        const itemKey = rawId || -(idx + 1);
        return itemKey !== rid && rawId !== rid;
      });
      if (rid > 0) lastLiveStatusMap.delete(rid);
    }
    function toggleAutoWatch(item) {
      item.autoWatch = !item.autoWatch;
      if (item.autoWatch) item.notify = true;
      state.savedRooms = normalizeSavedRooms(state.savedRooms);
    }
    return { getRoomDisplayName, saveRoomInfo, addFavorite, removeFavorite, toggleAutoWatch };
  }

  // src/rooms/watching.js
  //! src/rooms/watching.js · 观看列表同时决定聚焦、弹幕聚合和初始发送目标。
  var MAX_WATCHING = 12;
  function createWatching({ state, getRoomDisplayName, showToast, onChange }) {
    function addWatchingRoom(roomId) {
      const rid = Number(roomId);
      if (!rid) return;
      if (!state.watchingIds.includes(rid)) {
        if (state.watchingIds.length >= MAX_WATCHING) {
          showToast(`最多同时开启 ${MAX_WATCHING} 路直播流`, true);
          return;
        }
        state.watchingIds.push(rid);
      }
      if (!state.focusedRoomId) state.focusedRoomId = rid;
      if (state.dmSendRoomId == null) state.dmSendRoomId = rid;
      if (Array.isArray(state.dmAggregateIds) && !state.dmAggregateIds.includes(rid)) {
        state.dmAggregateIds.push(rid);
      }
      getRoomDisplayName(rid);
      onChange();
    }
    function removeWatchingRoom(roomId) {
      const rid = Number(roomId);
      state.watchingIds = state.watchingIds.filter((id) => Number(id) !== rid);
      if (Array.isArray(state.dmAggregateIds)) {
        state.dmAggregateIds = state.dmAggregateIds.filter((id) => Number(id) !== rid);
      }
      if (Number(state.mainRoomId) === rid) {
        state.mainRoomId = null;
        state.layoutPreset = "auto";
        state.layoutSubTab = "equal";
      }
      if (Number(state.focusedRoomId) === rid) {
        state.focusedRoomId = state.watchingIds[0] || null;
      }
      onChange(rid);
    }
    return { addWatchingRoom, removeWatchingRoom };
  }

  // src/rooms/interruptions.js
  //! src/rooms/interruptions.js · 断流先核实。临时故障可换位，明确下播才按配置移除。
  function createInterruptions({
    state,
    lastLiveStatusMap,
    mainSelected,
    isPlayable,
    swapSlots,
    syncComposer,
    fetchRoomInfo,
    reload,
    notifyOffline,
    onHold,
    removeWatchingRoom,
    getRoomDisplayName,
    clock
  }) {
    const director = state.director;
    const interruptions = /* @__PURE__ */ new Map();
    function clearInterruption(id) {
      const entry = interruptions.get(id);
      if (!entry) return;
      entry.timers.clearAll();
      interruptions.delete(id);
      syncComposer();
    }
    function replacementSlot(excluded = /* @__PURE__ */ new Set()) {
      return director.order.find((id) => !mainSelected(id) && !director.locked.includes(id) && !excluded.has(id) && !interruptions.has(id) && isPlayable(id));
    }
    function scheduleReplacement(id, entry) {
      entry.timers.cancel("replacement");
      if (!director.mode || director.failover === "hold" || !mainSelected(id) || director.locked.includes(id)) return;
      const delay = director.failover === "now" ? 0 : director.seconds * 1e3;
      const remaining = Math.max(0, entry.start + delay - Date.now());
      entry.timers.after("replacement", remaining, () => {
        if (interruptions.get(id) !== entry || !director.mode || !mainSelected(id) || director.locked.includes(id)) return;
        const next = replacementSlot();
        if (next) swapSlots(id, next);
      });
    }
    function markInterrupted(id, offline = false, checking = false) {
      let entry = interruptions.get(id);
      if (!entry) {
        entry = { timers: createTimers(clock), start: Date.now(), wasMain: !!director.mode && mainSelected(id) };
        interruptions.set(id, entry);
        syncComposer();
      }
      if (!checking) scheduleReplacement(id, entry);
      if (!offline || entry.offline || !director.mode || !(entry.wasMain || mainSelected(id))) return;
      entry.offline = true;
      const retry = async () => {
        try {
          const info = await fetchRoomInfo(id);
          if (interruptions.get(id) !== entry) return;
          if (Number(info?.live_status) === 1) {
            entry.offline = false;
            reload(id);
            return;
          }
        } catch (_) {
        }
        if (interruptions.get(id) === entry) entry.timers.after("retry", 3e4, retry);
      };
      entry.timers.after("retry", 3e4, retry);
    }
    function handleWatchedRoomOffline(roomId, roomInfo, ending = /* @__PURE__ */ new Set()) {
      const rid = Number(roomId);
      if (!state.watchingIds.includes(rid) || !isOffline(roomInfo)) return;
      const autoClose = state.autoCloseOffline !== false;
      if (!autoClose) {
        if (interruptions.get(rid)?.offline) return;
        markInterrupted(rid, true);
      }
      const saved = state.savedRooms.find((r) => Number(r.room_id) === rid);
      if (saved) {
        saved.live_status = 0;
      }
      lastLiveStatusMap.set(rid, 0);
      const name = roomInfo?.uname || saved?.uname || getRoomDisplayName(rid);
      const msg = autoClose ? `主播 ${name} 已下播，已自动关闭直播间` : `主播 ${name} 已下播`;
      notifyOffline(msg);
      if (autoClose) {
        clearInterruption(rid);
        if (director.mode === "multi" && director.mains.includes(rid)) {
          const next = state.offlineFill && replacementSlot(ending);
          if (next) {
            director.mains[director.mains.indexOf(rid)] = next;
          } else if (director.mains.length === 1) {
            director.subsOnly = true;
          }
        }
        removeWatchingRoom(rid);
      } else {
        onHold(rid);
      }
    }
    return {
      interruptions,
      markInterrupted,
      clearInterruption,
      scheduleReplacement,
      handleWatchedRoomOffline
    };
  }

  // src/rooms/monitor.js
  //! src/rooms/monitor.js · 串行轮询。基线用于记录状态，后续变化才触发提醒。
  function updateSavedDetails(saved, fresh, status) {
    if (Number(saved.live_status) === status && (!fresh.title || saved.title === fresh.title)) return false;
    saved.live_status = status;
    if (fresh.title) saved.title = fresh.title;
    if (fresh.area_name) saved.area_name = fresh.area_name;
    if (fresh.uname) saved.uname = fresh.uname;
    return true;
  }
  function createLiveMonitor({
    state,
    activeInstances,
    lastLiveStatusMap,
    isHidden,
    fetchBatchRoomsStatus,
    fetchFollowingPage,
    triggerLiveStartAlert,
    addWatchingRoom,
    handleWatchedRoomOffline,
    showToast,
    onChange
  }) {
    let liveBaselineReady = false;
    let liveCheckTail = Promise.resolve();
    const pendingLiveChecks = /* @__PURE__ */ new Map();
    const autoWatchedInSession = /* @__PURE__ */ new Set();
    function checkLiveStatusChanges(isBaseline = false) {
      if (pendingLiveChecks.has(isBaseline)) return pendingLiveChecks.get(isBaseline);
      const check = liveCheckTail.then(() => {
        pendingLiveChecks.delete(isBaseline);
        return runLiveStatusCheck(isBaseline);
      });
      pendingLiveChecks.set(isBaseline, check);
      liveCheckTail = check.catch((err) => console.warn("[BWatch] 开播状态检测失败", err));
      return check;
    }
    async function runLiveStatusCheck(isBaseline) {
      const watchingIds = (state.watchingIds || []).map(Number).filter(Boolean);
      const hasWatching = watchingIds.length > 0;
      const hasAutoWatch = (state.savedRooms || []).some(
        (r) => Boolean(r.autoWatch)
      );
      if (!state.notifyEnabled && !isBaseline && !hasWatching && !hasAutoWatch)
        return;
      if (isHidden() && !state.notifyDesktop && !isBaseline && !hasWatching && !hasAutoWatch) {
        return;
      }
      const savedIds = state.savedRooms.map((r) => Number(r.room_id));
      const queryIds = [.../* @__PURE__ */ new Set([...savedIds, ...watchingIds])];
      const observed = new Map(activeInstances);
      const statusMap = await fetchBatchRoomsStatus(queryIds);
      let savedDirty = false;
      const prevStatusSnapshot = /* @__PURE__ */ new Map();
      for (const wid of watchingIds) {
        prevStatusSnapshot.set(wid, lastLiveStatusMap.get(wid));
      }
      for (const saved of state.savedRooms) {
        const rid = Number(saved.room_id);
        const fresh = statusMap.get(rid);
        if (!fresh) continue;
        const realRid = Number(fresh.room_id || rid);
        const prevStatus = lastLiveStatusMap.has(rid) ? Number(lastLiveStatusMap.get(rid)) : saved.live_status !== void 0 ? Number(saved.live_status) : void 0;
        const currStatus = Number(fresh.live_status);
        if (updateSavedDetails(saved, fresh, currStatus)) savedDirty = true;
        lastLiveStatusMap.set(rid, currStatus);
        if (realRid !== rid) lastLiveStatusMap.set(realRid, currStatus);
        if (currStatus !== 1) {
          autoWatchedInSession.delete(rid);
          autoWatchedInSession.delete(realRid);
          continue;
        }
        const justWentLive = !isBaseline && liveBaselineReady && prevStatus !== void 0 && prevStatus !== 1;
        const shouldNotify = Boolean(state.notifyEnabled && saved.notify);
        const shouldAutoWatch = Boolean(saved.autoWatch);
        const watchingSet = new Set((state.watchingIds || []).map(Number));
        if (watchingSet.has(rid) || watchingSet.has(realRid)) {
          autoWatchedInSession.add(rid);
          autoWatchedInSession.add(realRid);
        }
        if (justWentLive && shouldNotify) triggerLiveStartAlert(saved);
        if (shouldAutoWatch && watchingSet.size < MAX_WATCHING && !watchingSet.has(rid) && !watchingSet.has(realRid) && !autoWatchedInSession.has(rid) && !autoWatchedInSession.has(realRid)) {
          addWatchingRoom(rid);
          const updatedSet = new Set((state.watchingIds || []).map(Number));
          if (updatedSet.has(rid) || updatedSet.has(realRid)) {
            autoWatchedInSession.add(rid);
            autoWatchedInSession.add(realRid);
            showToast(`已自动将 ${saved.uname || `主播 ${rid}`} 加入导播画面`);
          }
        }
      }
      if (state.notifyAllFollowing) {
        try {
          const { list: liveFollowings } = await fetchFollowingPage(1);
          const liveSet = new Set(liveFollowings.map((x) => Number(x.room_id)));
          for (const item of liveFollowings) {
            const rid = Number(item.room_id);
            const prevStatus = lastLiveStatusMap.get(rid);
            lastLiveStatusMap.set(rid, 1);
            if (!isBaseline && liveBaselineReady && state.notifyEnabled) {
              const alreadyHandledBySaved = state.savedRooms.some(
                (s) => Number(s.room_id) === rid
              );
              if (!alreadyHandledBySaved && prevStatus !== 1) {
                triggerLiveStartAlert(item);
              }
            }
          }
          for (const [rid, st] of lastLiveStatusMap.entries()) {
            if (st === 1 && !liveSet.has(rid) && !statusMap.has(rid)) {
              lastLiveStatusMap.set(rid, 0);
              autoWatchedInSession.delete(rid);
            }
          }
        } catch (_) {
        }
      }
      if (!isBaseline && hasWatching) {
        const autoClose = state.autoCloseOffline !== false;
        const ending = new Set(watchingIds.filter((id) => isOffline(statusMap.get(id))));
        for (const wid of ending) {
          if (observed.get(wid) !== activeInstances.get(wid)) continue;
          const fresh = statusMap.get(wid);
          if (autoClose || prevStatusSnapshot.get(wid) === 1) {
            savedDirty = true;
            autoWatchedInSession.delete(wid);
            handleWatchedRoomOffline(wid, fresh, ending);
          }
        }
      }
      if (savedDirty) onChange();
      if (isBaseline && (queryIds.length === 0 || statusMap.size > 0)) {
        liveBaselineReady = true;
      }
    }
    return { checkLiveStatusChanges, baselineReady: () => liveBaselineReady };
  }

  // src/danmaku/protocol.js
  //! src/danmaku/protocol.js · 打包握手和心跳，按顺序解包普通与压缩消息。
  function buildWsPacket(op, bodyObj) {
    const bodyBytes = bodyObj ? new TextEncoder().encode(JSON.stringify(bodyObj)) : new Uint8Array(0);
    const totalLen = 16 + bodyBytes.length;
    const buf = new ArrayBuffer(totalLen);
    const view = new DataView(buf);
    view.setUint32(0, totalLen);
    view.setUint16(4, 16);
    view.setUint16(6, 1);
    view.setUint32(8, op);
    view.setUint32(12, 1);
    new Uint8Array(buf, 16).set(bodyBytes);
    return buf;
  }
  async function decompressZlib(bytes) {
    if (typeof DecompressionStream === "undefined") return null;
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
    return new Response(stream).arrayBuffer();
  }
  async function parseWsBuffer(arrayBuf, onPacket, decoder = new TextDecoder()) {
    const bytes = new Uint8Array(arrayBuf);
    const view = new DataView(arrayBuf);
    let offset = 0;
    while (offset + 16 <= bytes.length) {
      const packetLen = view.getUint32(offset);
      const headerLen = view.getUint16(offset + 4);
      const protoVer = view.getUint16(offset + 6);
      const op = view.getUint32(offset + 8);
      if (headerLen < 16 || packetLen < headerLen || offset + packetLen > bytes.length) break;
      const bodySlice = bytes.subarray(offset + headerLen, offset + packetLen);
      if (op === 5) {
        if (protoVer === 2) {
          try {
            const inflated = await decompressZlib(bodySlice);
            if (inflated) await parseWsBuffer(inflated, onPacket, decoder);
          } catch (_) {
          }
        } else if (protoVer === 0) {
          try {
            const text = decoder.decode(bodySlice);
            const json = JSON.parse(text);
            onPacket(json);
          } catch (_) {
          }
        }
      }
      offset += packetLen;
    }
  }

  // src/danmaku/socket.js
  //! src/danmaku/socket.js · 每个观看实例管理连接、心跳和重试。实际房间号用于排除重复连接。
  function createRoomSockets({
    state,
    activeInstances,
    resolveRealRoomId,
    getNavAndWbi,
    encWbi,
    fetchDanmuInfo,
    handleDanmuCmd,
    getCurrentUserUid,
    openSocket = (url) => new WebSocket(url)
  }) {
    const decoder = new TextDecoder();
    const owners = /* @__PURE__ */ new Map();
    function disconnectRoomDanmaku(inst) {
      inst.wsDestroyed = true;
      inst.wsSeq = (inst.wsSeq || 0) + 1;
      inst.wsConnecting = false;
      for (const key of ["heartbeat", "wsDelay", "wsRetry"]) inst.timers.cancel(key);
      const ws = inst.ws;
      if (!ws) return;
      if (owners.get(inst.wsRealId) === inst) owners.delete(inst.wsRealId);
      inst.ws = null;
      closeSocket(ws);
    }
    function closeSocket(ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      try {
        ws.close();
      } catch (_) {
      }
    }
    async function connectRoomDanmakuWs(roomId, delayMs = 0) {
      const rid = Number(roomId);
      const inst = activeInstances.get(rid);
      if (!inst || inst.wsDestroyed || inst.ws || inst.wsConnecting) return;
      inst.timers.cancel("wsRetry");
      const seq = inst.wsSeq = (inst.wsSeq || 0) + 1;
      inst.wsConnecting = true;
      const isStale = () => inst.wsDestroyed || activeInstances.get(rid) !== inst || inst.wsSeq !== seq || !state.watchingIds.some((x) => Number(x) === rid);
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
        const previous = owners.get(realId);
        if (previous && previous !== inst) disconnectRoomDanmaku(previous);
        const token = json.data?.token || "";
        const hostInfo = json.data?.host_list?.[0] || {
          host: "broadcastlv.chat.bilibili.com",
          wss_port: 443
        };
        const ws = openSocket(
          `wss://${hostInfo.host}:${hostInfo.wss_port}/sub`
        );
        ws.binaryType = "arraybuffer";
        inst.ws = ws;
        inst.wsRealId = realId;
        inst.wsConnecting = false;
        owners.set(realId, inst);
        const isCurrent = () => !isStale() && inst.ws === ws && owners.get(realId) === inst;
        ws.onopen = () => {
          if (!isCurrent()) {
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
              key: token
            })
          );
          inst.timers.every("heartbeat", 3e4, () => {
            if (inst.ws === ws && ws.readyState === 1) {
              ws.send(buildWsPacket(2));
            }
          });
        };
        ws.onmessage = (ev) => {
          if (!isCurrent() || !(ev.data instanceof ArrayBuffer)) return;
          return parseWsBuffer(ev.data, (packet) => {
            if (isCurrent()) handleDanmuCmd(packet, rid);
          }, decoder);
        };
        ws.onclose = () => {
          if (inst.ws === ws) {
            if (owners.get(realId) === inst) owners.delete(realId);
            inst.timers.cancel("heartbeat");
            inst.ws = null;
            if (!isStale()) {
              connectRoomDanmakuWs(rid, 3e3);
            }
          }
        };
      } catch (_) {
        if (activeInstances.get(rid) === inst && inst.wsSeq === seq) {
          inst.wsConnecting = false;
          if (!isStale()) {
            inst.timers.after("wsRetry", 5e3, () => connectRoomDanmakuWs(rid, 0));
          }
        }
      }
    }
    return { connectRoomDanmakuWs, disconnectRoomDanmaku };
  }

  // src/danmaku/messages.js
  //! src/danmaku/messages.js · 解析命令 → 按房间和消息类型去重 → 存历史 → 通知界面。
  function readMessageId(info) {
    try {
      const raw = info[0]?.[15]?.extra;
      const extra = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (extra?.id_str) return String(extra.id_str);
    } catch (_) {
    }
    return String(info[9]?.ct || "");
  }
  function createMessages(getRoomDisplayName, enqueueDanmuRender) {
    const danmakuHistory = [];
    const scHistory = [];
    const seenDanmakuIds = /* @__PURE__ */ new Set();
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
        const medal = Array.isArray(info[3]) && info[3].length >= 2 ? { level: info[3][0], name: info[3][1] } : null;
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
          ts: Date.now()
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
          ts: Date.now()
        };
        append(item);
      }
    }
    return { handleDanmuCmd, danmakuHistory };
  }

  // src/danmaku/filter.js
  //! src/danmaku/filter.js · 每批消息只计算一次聚合范围，历史列表和实时追加共用。
  function createDanmakuFilter(state) {
    function getDmAggregateRoomSet() {
      const watching = (state.watchingIds || []).map(Number).filter(Boolean);
      if (!Array.isArray(state.dmAggregateIds)) {
        return new Set(watching);
      }
      return new Set(
        state.dmAggregateIds.map(Number).filter((id) => watching.includes(id))
      );
    }
    function visibleMessages(aggregate = getDmAggregateRoomSet()) {
      const fallback = Number(state.mainRoomId) || state.watchingIds[0] || 0;
      const target = Number(state.focusedRoomId || fallback);
      return (dm) => {
        if (state.dmType === "sc" && dm.type !== "sc") return false;
        if (state.dmScope === "current") return !target || Number(dm.roomId) === target;
        return aggregate.has(Number(dm.roomId));
      };
    }
    return { getDmAggregateRoomSet, visibleMessages };
  }

  // src/danmaku/self.js
  //! src/danmaku/self.js · 有用户信息时按身份判断，否则只消费一次近期同房同文记录。
  function createSelfTracker(getCurrentUserUid) {
    const recentSelfDanmaku = [];
    function recordSelfDanmaku(roomId, text) {
      const now = Date.now();
      while (recentSelfDanmaku.length > 0 && now - recentSelfDanmaku[0].ts > 8e3) {
        recentSelfDanmaku.shift();
      }
      recentSelfDanmaku.push({
        roomId: Number(roomId),
        text: String(text || "").trim(),
        ts: now,
        consumed: false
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
        (x) => !x.consumed && x.roomId === rid && x.text === txt && now - x.ts <= 8e3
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

  // src/danmaku/composer.js
  //! src/danmaku/composer.js · 输入第一字时锁定原房间。解析房号后再次检查，失效时保留草稿。
  function createComposer({ state, interruptions, resolveRealRoomId, postDanmaku }) {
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

  // src/layout/presets.js
  //! src/layout/presets.js · 常规等分与主看大屏的预览和舞台规格。
  var EQUAL_PRESETS = [
    {
      id: "auto",
      name: "智能等分",
      mode: "equal",
      cols: 0,
      slots: 0,
      boxes: [
        [0, 0, 50, 50],
        [50, 0, 50, 50],
        [0, 50, 50, 50],
        [50, 50, 50, 50]
      ]
    },
    {
      id: "eq-1x1",
      name: "1×1 单屏",
      mode: "equal",
      cols: 1,
      slots: 1,
      boxes: [[0, 0, 100, 100]]
    },
    {
      id: "eq-1x2",
      name: "1×2 左右等分",
      mode: "equal",
      cols: 2,
      slots: 2,
      boxes: [
        [0, 0, 50, 100],
        [50, 0, 50, 100]
      ]
    },
    {
      id: "eq-2x1",
      name: "2×1 上下等分",
      mode: "equal",
      cols: 1,
      slots: 2,
      boxes: [
        [0, 0, 100, 50],
        [0, 50, 100, 50]
      ]
    },
    {
      id: "eq-2x2",
      name: "2×2 四分屏",
      mode: "equal",
      cols: 2,
      slots: 4,
      boxes: [
        [0, 0, 50, 50],
        [50, 0, 50, 50],
        [0, 50, 50, 50],
        [50, 50, 50, 50]
      ]
    },
    {
      id: "eq-2x3",
      name: "2×3 六分屏",
      mode: "equal",
      cols: 3,
      slots: 6,
      boxes: [
        [0, 0, 33.3, 50],
        [33.3, 0, 33.3, 50],
        [66.6, 0, 33.4, 50],
        [0, 50, 33.3, 50],
        [33.3, 50, 33.3, 50],
        [66.6, 50, 33.4, 50]
      ]
    },
    {
      id: "eq-3x3",
      name: "3×3 九分屏",
      mode: "equal",
      cols: 3,
      slots: 9,
      boxes: [
        [0, 0, 33.3, 33.3],
        [33.3, 0, 33.3, 33.3],
        [66.6, 0, 33.4, 33.3],
        [0, 33.3, 33.3, 33.3],
        [33.3, 33.3, 33.3, 33.3],
        [66.6, 33.3, 33.4, 33.3],
        [0, 66.6, 33.3, 33.4],
        [33.3, 66.6, 33.3, 33.4],
        [66.6, 66.6, 33.4, 33.4]
      ]
    },
    {
      id: "eq-3x4",
      name: "3×4 十二屏",
      mode: "equal",
      cols: 4,
      slots: 12,
      boxes: [
        [0, 0, 25, 33.3],
        [25, 0, 25, 33.3],
        [50, 0, 25, 33.3],
        [75, 0, 25, 33.3],
        [0, 33.3, 25, 33.3],
        [25, 33.3, 25, 33.3],
        [50, 33.3, 25, 33.3],
        [75, 33.3, 25, 33.3],
        [0, 66.6, 25, 33.4],
        [25, 66.6, 25, 33.4],
        [50, 66.6, 25, 33.4],
        [75, 66.6, 25, 33.4]
      ]
    }
  ];
  var FOCUS_PRESETS = [
    {
      id: "main-left-1",
      name: "二画面 · 左主右副",
      mode: "focus",
      slots: 2,
      gridCols: "2fr 1fr",
      gridRows: "1fr",
      areas: [
        { col: "1 / 2", row: "1 / 2" },
        { col: "2 / 3", row: "1 / 2" }
      ],
      boxes: [
        [0, 0, 66, 100],
        [66, 0, 34, 100]
      ]
    },
    {
      id: "main-left-2",
      name: "三画面 · 左主右二",
      mode: "focus",
      slots: 3,
      gridCols: "2fr 1fr",
      gridRows: "repeat(2, minmax(0, 1fr))",
      areas: [
        { col: "1 / 2", row: "1 / 3" },
        { col: "2 / 3", row: "1 / 2" },
        { col: "2 / 3", row: "2 / 3" }
      ],
      boxes: [
        [0, 0, 66, 100],
        [66, 0, 34, 50],
        [66, 50, 34, 50]
      ]
    },
    {
      id: "main-top-2",
      name: "三画面 · 上主下二",
      mode: "focus",
      slots: 3,
      gridCols: "repeat(2, minmax(0, 1fr))",
      gridRows: "2fr 1fr",
      areas: [
        { col: "1 / 3", row: "1 / 2" },
        { col: "1 / 2", row: "2 / 3" },
        { col: "2 / 3", row: "2 / 3" }
      ],
      boxes: [
        [0, 0, 100, 66],
        [0, 66, 50, 34],
        [50, 66, 50, 34]
      ]
    },
    {
      id: "main-left-3",
      name: "四画面 · 左主右三",
      mode: "focus",
      slots: 4,
      gridCols: "2.2fr 1fr",
      gridRows: "repeat(3, minmax(0, 1fr))",
      areas: [
        { col: "1 / 2", row: "1 / 4" },
        { col: "2 / 3", row: "1 / 2" },
        { col: "2 / 3", row: "2 / 3" },
        { col: "2 / 3", row: "3 / 4" }
      ],
      boxes: [
        [0, 0, 68, 100],
        [68, 0, 32, 33.3],
        [68, 33.3, 32, 33.3],
        [68, 66.6, 32, 33.4]
      ]
    },
    {
      id: "main-top-3",
      name: "四画面 · 上主下三",
      mode: "focus",
      slots: 4,
      gridCols: "repeat(3, minmax(0, 1fr))",
      gridRows: "2fr 1fr",
      areas: [
        { col: "1 / 4", row: "1 / 2" },
        { col: "1 / 2", row: "2 / 3" },
        { col: "2 / 3", row: "2 / 3" },
        { col: "3 / 4", row: "2 / 3" }
      ],
      boxes: [
        [0, 0, 100, 66],
        [0, 66, 33.3, 34],
        [33.3, 66, 33.3, 34],
        [66.6, 66, 33.4, 34]
      ]
    },
    {
      id: "dual-left-3",
      name: "五画面 · 左二右三",
      mode: "focus",
      slots: 5,
      gridCols: "1.5fr 1fr",
      gridRows: "repeat(6, minmax(0, 1fr))",
      areas: [
        { col: "1 / 2", row: "1 / 4" },
        { col: "1 / 2", row: "4 / 7" },
        { col: "2 / 3", row: "1 / 3" },
        { col: "2 / 3", row: "3 / 5" },
        { col: "2 / 3", row: "5 / 7" }
      ],
      boxes: [
        [0, 0, 60, 50],
        [0, 50, 60, 50],
        [60, 0, 40, 33.3],
        [60, 33.3, 40, 33.3],
        [60, 66.6, 40, 33.4]
      ]
    },
    {
      id: "main-tl-5",
      name: "六画面 · 大主副",
      mode: "focus",
      slots: 6,
      gridCols: "repeat(3, minmax(0, 1fr))",
      gridRows: "repeat(3, minmax(0, 1fr))",
      areas: [
        { col: "1 / 3", row: "1 / 3" },
        { col: "3 / 4", row: "1 / 2" },
        { col: "3 / 4", row: "2 / 3" },
        { col: "1 / 2", row: "3 / 4" },
        { col: "2 / 3", row: "3 / 4" },
        { col: "3 / 4", row: "3 / 4" }
      ],
      boxes: [
        [0, 0, 66.6, 66.6],
        [66.6, 0, 33.4, 33.3],
        [66.6, 33.3, 33.4, 33.3],
        [0, 66.6, 33.3, 33.4],
        [33.3, 66.6, 33.3, 33.4],
        [66.6, 66.6, 33.4, 33.4]
      ]
    },
    {
      id: "main-center-6",
      name: "七画面 · 居中大主屏",
      mode: "focus",
      slots: 7,
      gridCols: "1fr 2fr 1fr",
      gridRows: "repeat(3, minmax(0, 1fr))",
      areas: [
        { col: "2 / 3", row: "1 / 4" },
        { col: "1 / 2", row: "1 / 2" },
        { col: "3 / 4", row: "1 / 2" },
        { col: "1 / 2", row: "2 / 3" },
        { col: "3 / 4", row: "2 / 3" },
        { col: "1 / 2", row: "3 / 4" },
        { col: "3 / 4", row: "3 / 4" }
      ],
      boxes: [
        [25, 0, 50, 100],
        [0, 0, 25, 33.3],
        [75, 0, 25, 33.3],
        [0, 33.3, 25, 33.3],
        [75, 33.3, 25, 33.3],
        [0, 66.6, 25, 33.4],
        [75, 66.6, 25, 33.4]
      ]
    },
    {
      id: "main-tl-8",
      name: "九画面 · 大主屏",
      mode: "focus",
      slots: 9,
      gridCols: "repeat(4, minmax(0, 1fr))",
      gridRows: "repeat(3, minmax(0, 1fr))",
      areas: [
        { col: "1 / 3", row: "1 / 3" },
        { col: "3 / 4", row: "1 / 2" },
        { col: "4 / 5", row: "1 / 2" },
        { col: "3 / 4", row: "2 / 3" },
        { col: "4 / 5", row: "2 / 3" },
        { col: "1 / 2", row: "3 / 4" },
        { col: "2 / 3", row: "3 / 4" },
        { col: "3 / 4", row: "3 / 4" },
        { col: "4 / 5", row: "3 / 4" }
      ],
      boxes: [
        [0, 0, 50, 66.6],
        [50, 0, 25, 33.3],
        [75, 0, 25, 33.3],
        [50, 33.3, 25, 33.3],
        [75, 33.3, 25, 33.3],
        [0, 66.6, 25, 33.4],
        [25, 66.6, 25, 33.4],
        [50, 66.6, 25, 33.4],
        [75, 66.6, 25, 33.4]
      ]
    }
  ];
  var ALL_PRESETS = [...EQUAL_PRESETS, ...FOCUS_PRESETS];

  // src/layout/slots.js
  //! src/layout/slots.js · 主站视频使用字符串槽位，直播使用数字房间号。
  var VOD_SLOT_ID = "vod";
  function mixKey(value) {
    return value === VOD_SLOT_ID ? VOD_SLOT_ID : Number(value) || 0;
  }

  // src/layout/classic.js
  //! src/layout/classic.js · 常规布局的显示顺序、主看位置和预设选择。
  function isMainSlotMatch(slotId, mainVal) {
    if (slotId === VOD_SLOT_ID) return String(mainVal) === VOD_SLOT_ID;
    return Number(mainVal) > 0 && Number(slotId) === Number(mainVal);
  }
  function createClassicLayout({
    state,
    focus,
    hasActiveVod,
    isRoomAudioOnly,
    getStreamPref,
    toggleMain,
    addWatchingRoom,
    saveState,
    syncGridSlots,
    renderSidebarContent,
    renderDanmakuHeaderOnly
  }) {
    const director = state.director;
    function getActivePreset() {
      if (state.layoutPreset === "custom") {
        return {
          id: "custom",
          name: "自定义列数",
          mode: "equal",
          cols: state.cols,
          slots: state.slots
        };
      }
      return ALL_PRESETS.find((p) => p.id === state.layoutPreset) || EQUAL_PRESETS[0];
    }
    function getVisibleStageItems() {
      const items = [];
      for (const id of state.watchingIds) {
        const rid = Number(id);
        if (!rid) continue;
        if (state.audioOccupyScreen || !isRoomAudioOnly(rid)) {
          items.push(rid);
        }
      }
      if (hasActiveVod()) {
        if (state.audioOccupyScreen || !isRoomAudioOnly(VOD_SLOT_ID)) {
          items.push(VOD_SLOT_ID);
        }
      }
      if (items.length === 0) return [];
      const mainVal = state.mainRoomId;
      const mainIdx = items.findIndex((x) => isMainSlotMatch(x, mainVal));
      if (mainIdx > 0) {
        const [mainItem] = items.splice(mainIdx, 1);
        items.unshift(mainItem);
      }
      return items;
    }
    function getEffectiveMainSlotId(visibleItems = getVisibleStageItems()) {
      if (visibleItems.length === 0) return null;
      const mainVal = state.mainRoomId;
      if (mainVal === null || mainVal === void 0 || mainVal === "") return null;
      const found = visibleItems.find((x) => isMainSlotMatch(x, mainVal));
      return found !== void 0 ? found : null;
    }
    function pickSmartFocusPresetId(count) {
      const preferTop = state.layoutPreset === "main-top-2" || state.layoutPreset === "main-top-3" || state.lastFocusPreset === "main-top-2" || state.lastFocusPreset === "main-top-3";
      if (count <= 2) return "main-left-1";
      if (count === 3) return preferTop ? "main-top-2" : "main-left-2";
      if (count === 4) return preferTop ? "main-top-3" : "main-left-3";
      if (count === 5) return "dual-left-3";
      if (count === 6) return "main-tl-5";
      if (count === 7) return "main-center-6";
      return "main-tl-8";
    }
    function clearMainSlot(resetToAuto = true) {
      state.mainRoomId = null;
      if (resetToAuto) {
        state.layoutPreset = "auto";
        state.layoutSubTab = "equal";
      }
      saveState();
      syncGridSlots();
      if (state.activeTab === "layout" || state.activeTab === "rooms" && state.roomSubTab === "quick") {
        renderSidebarContent();
      }
      if (state.activeTab === "danmaku") renderDanmakuHeaderOnly();
    }
    function setMainSlot(slotId, autoSwitchToFocusLayout = false) {
      if (director.mode && getVisibleStageItems().includes(slotId)) {
        toggleMain(slotId);
        return;
      }
      if (slotId === VOD_SLOT_ID) {
        if (!hasActiveVod()) return;
        state.mainRoomId = VOD_SLOT_ID;
        if (state.vodAudioOnly && !state.audioOccupyScreen) {
          state.vodAudioOnly = false;
        }
      } else {
        const rid = Number(slotId);
        if (!rid) return;
        if (!state.watchingIds.includes(rid)) {
          addWatchingRoom(rid);
        }
        state.mainRoomId = rid;
        state.focusedRoomId = rid;
        focus.audioFocus = rid;
        if (isRoomAudioOnly(rid) && !state.audioOccupyScreen) {
          getStreamPref(rid).audioOnly = false;
        }
      }
      if (!director.mode && autoSwitchToFocusLayout && getVisibleStageItems().length > 1) {
        const visibleCount = getVisibleStageItems().length;
        const targetFocusId = pickSmartFocusPresetId(visibleCount);
        state.layoutPreset = targetFocusId;
        state.lastFocusPreset = targetFocusId;
        state.layoutSubTab = "focus";
      }
      saveState();
      syncGridSlots();
      if (state.activeTab === "layout" || state.activeTab === "rooms" && state.roomSubTab === "quick") {
        renderSidebarContent();
      }
      if (state.activeTab === "danmaku") renderDanmakuHeaderOnly();
    }
    function setMainRoom(roomId, autoSwitchToFocusLayout = false) {
      setMainSlot(roomId, autoSwitchToFocusLayout);
    }
    return {
      getActivePreset,
      getVisibleStageItems,
      getEffectiveMainSlotId,
      pickSmartFocusPresetId,
      clearMainSlot,
      setMainSlot,
      setMainRoom
    };
  }

  // src/layout/director.js
  //! src/layout/director.js · 主屏顺序、音频占位与调度。只把仍在播放的隐藏画面记作待恢复主屏。
  function syncDirector(director, ids, active) {
    const keep = (list) => list.filter((id) => ids.includes(id));
    director.order = [.../* @__PURE__ */ new Set([...keep(director.order), ...ids])];
    director.locked = keep(director.locked);
    const hidden = (director.hiddenMains || []).filter((item) => active(item.id));
    director.mains.forEach((id, index) => {
      if (!ids.includes(id) && active(id) && !hidden.some((item) => item.id === id)) {
        hidden.push({ id, index });
      }
    });
    director.mains = keep(director.mains);
    director.hiddenMains = hidden.filter((item) => !ids.includes(item.id));
    for (const { id, index } of hidden) {
      if (ids.includes(id) && !director.mains.includes(id)) director.mains.splice(index, 0, id);
    }
    if (director.mains.length || !ids.length) director.subsOnly = false;
    if (!director.mains.length && !director.subsOnly) director.mains = director.order.slice(0, 2);
    for (const mode of ["grid", "canvas"]) {
      const boxes = director[mode];
      for (const key of Object.keys(boxes)) if (!ids.includes(mixKey(key))) delete boxes[key];
    }
  }
  function createDirector({
    state,
    focus,
    hasActiveVod,
    getEffectiveMainSlotId,
    saveState,
    syncGridSlots,
    renderSidebarContent,
    showToast,
    interruptions,
    scheduleReplacement
  }) {
    const director = state.director;
    function syncVisible(ids) {
      if (focus.audioFocus === VOD_SLOT_ID && !hasActiveVod()) focus.audioFocus = null;
      const active = (id) => id === VOD_SLOT_ID ? hasActiveVod() : state.watchingIds.includes(id);
      syncDirector(director, ids, active);
      if (!ids.includes(focus.zoomSlot)) focus.zoomSlot = null;
    }
    function mainSelected(id) {
      return director.mode ? director.mains.includes(id) : getEffectiveMainSlotId() === id;
    }
    function refreshDirector() {
      saveState();
      syncGridSlots();
      if (["layout", "rooms", "mixer"].includes(state.activeTab)) renderSidebarContent();
    }
    function toggleMain(id) {
      if (director.locked.includes(id)) return showToast("请先解锁画面");
      if (director.mains.includes(id)) {
        if (director.mains.length === 1) return showToast("至少保留一路主屏");
        director.mains = director.mains.filter((x) => x !== id);
      } else {
        director.mains.push(id);
        if (interruptions.has(id)) scheduleReplacement(id, interruptions.get(id));
      }
      refreshDirector();
    }
    function swapSlots(a, b) {
      if (a === b || ![a, b].every((id) => director.order.includes(id))) return;
      if ([a, b].some((id) => director.locked.includes(id))) return showToast("请先解锁画面");
      const swap = (id) => id === a ? b : id === b ? a : id;
      director.order = director.order.map(swap);
      director.mains = director.mains.map(swap);
      if (director.mode !== "multi") {
        const boxes = director[director.mode];
        [boxes[a], boxes[b]] = [boxes[b], boxes[a]];
      }
      focus.zoomSlot = null;
      refreshDirector();
    }
    return { syncVisible, mainSelected, refreshDirector, toggleMain, swapSlots };
  }

  // src/layout/arrange.js
  //! src/layout/arrange.js · 只计算画面坐标，不读写 DOM。舞台宽高为像素，区域和结果均为百分比。
  function layoutColumns(count, stage, height = 100, pref = {}) {
    if (count < 2) return count;
    if (pref.mode === "horizontal") return count;
    if (pref.mode === "vertical") return 1;
    if (pref.mode === "custom" && Number.isInteger(pref.columns)) {
      return Math.min(count, Math.max(1, pref.columns));
    }
    //! 在当前区域寻找最大 16:9 画面。得分相同时保留较多列，避免双屏方向变化。
    const available = stage.height * height / 100;
    let columns = 1, best = 0;
    for (let n = 1; n <= count; n++) {
      const score = Math.min(stage.width / n, available / Math.ceil(count / n) * 16 / 9);
      if (score >= best) {
        best = score;
        columns = n;
      }
    }
    return columns;
  }
  function packSlots(ids, stage, top = 0, height = 100, pref = {}) {
    if (!ids.length) return {};
    const columns = layoutColumns(ids.length, stage, height, pref);
    const rows = Math.ceil(ids.length / columns);
    return Object.fromEntries(ids.map((id, index) => {
      const row = Math.floor(index / columns);
      const cells = Math.min(columns, ids.length - row * columns);
      //! 末行铺满时按实际画面数分宽。等大居中时把剩余宽度平分给两侧。
      const width = 100 / (["left", "center"].includes(pref.lastRow) ? columns : cells);
      const offset = pref.lastRow === "center" ? (columns - cells) * width / 2 : 0;
      return [id, [offset + index % columns * width, top + row * height / rows, width, height / rows]];
    }));
  }

  // src/layout/geometry.js
  //! src/layout/geometry.js · 舞台尺寸由调用者提供。网格与画布只在第一次使用时互相转换。
  function mainLayout(director) {
    return director.layoutByCount?.[director.mains.length] || { mode: "auto", lastRow: "stretch" };
  }
  function ratioKey(d) {
    return d.mains.length + "/" + d.order.filter((id) => !d.mains.includes(id)).length;
  }
  var clampNumber = (value, fallback, lo, hi) => {
    const n = Number(value);
    return Number.isFinite(n) && n >= lo ? Math.min(hi, n) : fallback;
  };
  var cellGap = (w, h) => Math.min(6, Math.max(0, w) / 2, Math.max(0, h) / 2);
  var fittedWidth = (w, h) => Math.min(w - cellGap(w, h), (h - cellGap(w, h)) * 16 / 9);
  function mainWidths(ids, size, ratio, pref) {
    const boxes = packSlots(ids, size, 0, ratio, pref);
    return ids.map((id) => {
      const [, , w, h] = boxes[id];
      return fittedWidth(w * size.width / 100, h * size.height / 100);
    });
  }
  function subArrangement(ids, size, ratio, target) {
    if (!ids.length) return { columns: 0, rows: 0, width: 0 };
    const candidates = ids.map((_, index) => {
      const columns = index + 1, rows = Math.ceil(ids.length / columns);
      return { columns, rows, width: fittedWidth(
        size.width / columns,
        size.height * (100 - ratio) / 100 / rows
      ) };
    });
    const best = Math.max(...candidates.map((x) => x.width));
    const threshold = best < target ? best - 1e-6 : Math.max(target, best * 0.95);
    return candidates.filter((x) => x.width >= threshold).sort((a, b) => a.rows - b.rows || b.width - a.width || a.columns * a.rows - b.columns * b.rows || b.columns - a.columns)[0];
  }
  function computeMultiLayout(d, size) {
    size = {
      width: Math.max(0.01, Number(size?.width) || 1280),
      height: Math.max(0.01, Number(size?.height) || 720)
    };
    const mains = d.mains || [], subs = (d.order || []).filter((id) => !mains.includes(id));
    const pref = mainLayout(d);
    const key = ratioKey(d), hasManual = Object.hasOwn(d.ratioByCount || {}, key);
    const requestedRatio = hasManual ? clampNumber(d.ratioByCount[key], 70, 30, 90) : null;
    const reference = requestedRatio ?? 70;
    const target = clampNumber(d.subTargetWidth, 320, 1, 2560);
    let actualRatio = !mains.length ? 0 : !subs.length ? 100 : reference;
    if (mains.length && subs.length) {
      const originalWidths = mainWidths(mains, size, reference, pref);
      if (!hasManual || subArrangement(subs, size, reference, target).width < target) {
        for (let candidate = Math.floor(reference); candidate >= 30; candidate--) {
          const widths = mainWidths(mains, size, candidate, pref);
          if (widths.some((w, i) => w < originalWidths[i] - 1)) continue;
          actualRatio = candidate;
          if (hasManual && subArrangement(subs, size, candidate, target).width >= target) break;
        }
      }
    }
    const sub = subArrangement(subs, size, actualRatio, target);
    const boxes = {
      ...packSlots(mains, size, 0, actualRatio, pref),
      ...packSlots(
        subs,
        size,
        actualRatio,
        100 - actualRatio,
        { mode: "custom", columns: sub.columns, lastRow: d.subLastRow || "center" }
      )
    };
    return {
      boxes,
      requestedRatio,
      actualRatio,
      subColumns: sub.columns,
      subRows: sub.rows,
      effectiveSubWidth: sub.width,
      targetWidth: target
    };
  }
  function directorBoxes(d, size) {
    if (d.mode === "multi") return computeMultiLayout(d, size).boxes;
    const subs = d.order.filter((id) => !d.mains.includes(id));
    const split = !d.mains.length ? 0 : subs.length ? d.ratio : 100;
    const auto = {
      ...packSlots(d.mains, size, 0, split, d.mode === "multi" ? mainLayout(d) : {}),
      ...packSlots(subs, size, split, 100 - split)
    };
    const boxes = d[d.mode];
    if (!Object.keys(boxes).length) {
      const old = d.mode === "canvas" ? d.grid : d.canvas;
      if (d.order.every((id) => old[id]) && d.mode === "canvas") return d.canvas = structuredClone(old);
      if (d.mode === "grid" && d.order.every((id) => old[id])) {
        const sorted = [...d.order].sort((a, b) => old[a][1] - old[b][1] || old[a][0] - old[b][0]);
        return d.grid = packSlots(sorted, size);
      }
      return d[d.mode] = auto;
    }
    for (const id of d.order) {
      if (boxes[id]) continue;
      if (d.mode === "canvas") boxes[id] = auto[id];
      else {
        const box = Object.values(boxes).sort((a, b) => b[2] * b[3] - a[2] * a[3])[0];
        const [x, y, w, h] = box;
        if (w >= h) {
          box[2] /= 2;
          boxes[id] = [x + w / 2, y, w / 2, h];
        } else {
          box[3] /= 2;
          boxes[id] = [x, y + h / 2, w, h / 2];
        }
      }
    }
    return boxes;
  }
  function canvasBox([x, y, w, h], dx, dy, resizing) {
    const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
    return resizing ? [x, y, clamp(w + dx, 12, 100 - x), clamp(h + dy, 12, 100 - y)] : [clamp(x + dx, 0, 100 - w), clamp(y + dy, 0, 100 - h), w, h];
  }
  function resizeGrid(d, before, id, dx, dy) {
    const next = structuredClone(before);
    for (const axis of [0, 1]) {
      let edge = before[id][axis] + before[id][axis + 2];
      if (edge >= 99.999) edge = before[id][axis];
      if (edge < 1e-3) continue;
      const delta = Math.round((axis ? dy : dx) * 2) / 2;
      for (const key of d.order) {
        const r = next[key];
        if (Math.abs(r[axis] - edge) < 1e-3) {
          r[axis] += delta;
          r[axis + 2] -= delta;
        } else if (Math.abs(r[axis] + r[axis + 2] - edge) < 1e-3) r[axis + 2] += delta;
        else continue;
        if (r[axis + 2] < 6 || d.locked.includes(key)) return null;
      }
    }
    return next;
  }

  // src/layout/stage.js
  //! src/layout/stage.js · 舞台尺寸、指针拖动和 DOM 定位，画面和缩略图共用 placeSlot。
  function stageSize() {
    const stage = document.getElementById("bw-grid");
    return { width: stage?.clientWidth || 1280, height: stage?.clientHeight || 720 };
  }
  function placeSlot(el, [x, y, w, h], size = null, scale = 1) {
    const gap = (size ? Math.min(6, w * size.width / 200, h * size.height / 200) : 6) * scale;
    el.style.left = `calc(${x}% + ${gap / 2}px)`;
    el.style.top = `calc(${y}% + ${gap / 2}px)`;
    el.style.width = `calc(${w}% - ${gap}px)`;
    el.style.height = `calc(${h}% - ${gap}px)`;
  }
  function paintLayoutPreview(map, boxes, size) {
    if (!map) return;
    map.style.aspectRatio = `${size.width} / ${size.height}`;
    map.style.marginInline = "auto";
    map.style.width = `min(100%, ${Math.max(1, 260 * size.width / size.height)}px)`;
    const scale = map.clientWidth / (size.width || 1);
    for (const thumb of map.querySelectorAll("[data-thumb]")) {
      const box = boxes[mixKey(thumb.dataset.thumb)];
      if (box) placeSlot(thumb, box, size, scale);
    }
  }
  function setRequestedRatio(d, value) {
    if (!d.mains.length || d.order.length === d.mains.length) return;
    const ratio = Math.max(30, Math.min(90, Math.round(value)));
    if (!Number.isFinite(ratio)) return;
    (d.ratioByCount ||= {})[ratioKey(d)] = ratio;
    d.ratio = ratio;
  }
  function trackPointer(e, move, finish) {
    e.preventDefault();
    e.stopPropagation();
    const end = (ev) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      finish(ev);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }
  function createStage({ director, focus, controls, directorBoxes: directorBoxes2, updateLayoutPicker }) {
    const { refreshDirector, swapSlots } = controls;
    function dragSlot(e, id, resizing = false) {
      const d = director;
      if (e.button || focus.zoomSlot || d.locked.includes(id) || e.target.closest("button,select,input")) return;
      const stage = document.getElementById("bw-grid");
      const rect = stage.getBoundingClientRect();
      const before = structuredClone(directorBoxes2());
      focus.canvasFront = id;
      trackPointer(e, (ev) => {
        const dx = (ev.clientX - e.clientX) * 100 / rect.width;
        const dy = (ev.clientY - e.clientY) * 100 / rect.height;
        if (d.mode === "canvas") {
          d.canvas[id] = canvasBox(before[id], dx, dy, resizing);
        } else if (resizing && d.mode === "grid") {
          const next = resizeGrid(d, before, id, dx, dy);
          if (!next) return;
          d.grid = next;
        } else return;
        paintDirector(stage);
      }, (ev) => {
        if (!resizing && d.mode !== "canvas" && ev.type === "pointerup") {
          const dest = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-stage-slot]");
          if (dest) swapSlots(id, mixKey(dest.dataset.stageSlot));
        } else refreshDirector();
      });
    }
    function paintDirector(stage) {
      if (!stage?.clientWidth || !stage.clientHeight) return;
      const d = director, size = stageSize();
      const layout = d.mode === "multi" ? computeMultiLayout(d, size) : null;
      const boxes = layout?.boxes || directorBoxes2();
      const subs = d.order.filter((id) => !d.mains.includes(id));
      for (const tile of stage.querySelectorAll("[data-stage-slot]")) {
        const id = mixKey(tile.dataset.stageSlot);
        tile.hidden = !!focus.zoomSlot && focus.zoomSlot !== id;
        tile.style.zIndex = d.mode === "canvas" && focus.canvasFront === id ? 3 : 1;
        const box = focus.zoomSlot ? [0, 0, 100, 100] : boxes[id];
        if (box) placeSlot(tile, box, layout ? size : null);
      }
      const divider = stage.querySelector(".bw-divider");
      if (divider) {
        divider.hidden = !!focus.zoomSlot || !layout || !d.mains.length || !subs.length;
        divider.style.top = (layout?.actualRatio ?? d.ratio) + "%";
      }
      if (layout) {
        updateLayoutPicker(layout);
        paintLayoutPreview(document.querySelector(".bw-map"), boxes, size);
      }
    }
    function setupDirector(stage, ids) {
      const d = director;
      stage.classList.toggle("bw-directed", !!d.mode && ids.length > 0);
      let divider = stage.querySelector(".bw-divider");
      if (!d.mode || !ids.length) {
        divider?.remove();
        focus.zoomSlot = null;
        return;
      }
      if (!divider) {
        divider = document.createElement("div");
        divider.className = "bw-divider";
        divider.onpointerdown = (e) => {
          const rect = stage.getBoundingClientRect();
          trackPointer(e, (ev) => {
            setRequestedRatio(d, (ev.clientY - rect.top) * 100 / rect.height);
            paintDirector(stage);
          }, refreshDirector);
        };
        stage.append(divider);
      }
      paintDirector(stage);
    }
    function bindSlot(tile, id) {
      const d = director;
      if (!tile.dataset.stageSlot) {
        tile.dataset.stageSlot = id;
        tile.addEventListener("click", () => {
          focus.audioFocus = id;
        });
        tile.addEventListener("dblclick", (e) => {
          if (!d.mode || e.target.closest("input,button,select,a")) return;
          focus.zoomSlot = focus.zoomSlot === id ? null : id;
          refreshDirector();
        });
        const top = tile.querySelector(".bw-tile-top");
        if (top) top.onpointerdown = (e) => {
          if (d.mode) dragSlot(e, id);
        };
      }
      tile.querySelector(".bw-size")?.remove();
      if (!d.mode) {
        tile.hidden = false;
        for (const key of ["left", "top", "width", "height", "zIndex"]) tile.style[key] = "";
      } else if (d.mode !== "multi" && !focus.zoomSlot && !d.locked.includes(id)) {
        const grip = document.createElement("div");
        grip.className = "bw-size";
        grip.onpointerdown = (e) => dragSlot(e, id, true);
        tile.append(grip);
      }
    }
    return { paintDirector, setupDirector, bindSlot };
  }

  // src/layout/grid.js
  //! src/layout/grid.js · 复用现有画面，在舞台和纯音频容器间移动。播放器的创建与释放由入口提供。
  function createGrid({
    state,
    classic,
    controls,
    stage,
    activeInstances,
    syncRoomPlayers,
    hasActiveVod,
    destroyVodPlayerRuntime,
    createVodTileWrapper,
    updateVodTileVisual,
    isRoomAudioOnly,
    loadStreamIntoInstance,
    syncMixTimer,
    saveState,
    renderSidebarContent
  }) {
    const director = state.director;
    const { getVisibleStageItems, getActivePreset, getEffectiveMainSlotId, pickSmartFocusPresetId } = classic;
    const { mainSelected, syncVisible } = controls;
    const { setupDirector, bindSlot } = stage;
    return function syncGridSlots() {
      const gridEl = document.getElementById("bw-grid");
      const audioPoolEl = document.getElementById("bw-audio-pool");
      if (!gridEl || !audioPoolEl) return;
      syncRoomPlayers();
      const visibleItems = getVisibleStageItems();
      if (director.mode) syncVisible(visibleItems);
      const effectiveMainSlot = getEffectiveMainSlotId(visibleItems);
      if (!director.mode && state.mainRoomId !== null && state.mainRoomId !== void 0 && effectiveMainSlot === null) {
        state.mainRoomId = null;
        if (getActivePreset().mode === "focus") {
          state.layoutPreset = "auto";
          state.layoutSubTab = "equal";
        }
        saveState();
      } else if (!director.mode && effectiveMainSlot !== null && visibleItems.length > 1) {
        const curPreset = getActivePreset();
        const nextFocusId = pickSmartFocusPresetId(visibleItems.length);
        if (curPreset.mode !== "focus" || state.layoutPreset !== nextFocusId) {
          state.layoutPreset = nextFocusId;
          state.lastFocusPreset = nextFocusId;
          state.layoutSubTab = "focus";
          saveState();
        }
      }
      const preset = getActivePreset();
      const vodExists = hasActiveVod();
      const maxSlots = preset.slots > 0 ? preset.slots : Math.max(1, visibleItems.length);
      const slottedItems = director.mode ? visibleItems : visibleItems.slice(0, maxSlots);
      if (slottedItems.length === 0) {
        gridEl.style.gridTemplateColumns = "1fr";
        gridEl.style.gridTemplateRows = "1fr";
        const oldEmpty = gridEl.querySelector(".bw-empty-stage");
        if (!oldEmpty) {
          const emptyDiv = document.createElement("div");
          emptyDiv.className = "bw-empty-stage";
          emptyDiv.innerHTML = `
          <div class="bw-empty-icon">📺</div>
          <div class="bw-empty-title">${vodExists ? "主站视频正在纯音频后台播放" : "暂无正在观看的直播画面"}</div>
          <div class="bw-empty-sub">${vodExists ? "在侧边栏「快捷控 → 主站视频」或混音器可恢复画面" : "在侧边栏「直播间」中添加、关注开播或在「快捷控 → 主站视频」打开视频"}</div>
        `;
          gridEl.appendChild(emptyDiv);
        }
      } else {
        const emptyBox = gridEl.querySelector(".bw-empty-stage");
        if (emptyBox) emptyBox.remove();
        if (director.mode) {
          gridEl.style.gridTemplateColumns = "";
          gridEl.style.gridTemplateRows = "";
        } else if (slottedItems.length === 1) {
          gridEl.style.gridTemplateColumns = "1fr";
          gridEl.style.gridTemplateRows = "1fr";
        } else if (preset.mode === "focus") {
          gridEl.style.gridTemplateColumns = preset.gridCols;
          gridEl.style.gridTemplateRows = preset.gridRows;
        } else {
          const count = slottedItems.length;
          const cols = preset.cols > 0 ? preset.cols : count <= 1 ? 1 : count <= 4 ? 2 : count <= 9 ? 3 : 4;
          const rows = Math.ceil(count / cols);
          gridEl.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
          gridEl.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;
        }
      }
      let vodTile = document.querySelector("[data-vod-tile]");
      const previousVodTile = vodTile;
      if (!vodExists) {
        if (vodTile) {
          destroyVodPlayerRuntime();
          vodTile.remove();
        }
        vodTile = null;
      } else {
        const vodKey = `${state.activeVod.bvid || ""}_${state.activeVod.aid || 0}_${state.activeVod.page || 1}_${state.vodUseEmbed ? "embed" : "dash"}`;
        if (!vodTile || vodTile.dataset.vodKey !== vodKey) {
          if (vodTile) {
            destroyVodPlayerRuntime();
            vodTile.remove();
          }
          vodTile = createVodTileWrapper(state.activeVod);
          vodTile.dataset.vodKey = vodKey;
        }
        updateVodTileVisual(vodTile);
      }
      if (previousVodTile !== vodTile) {
        if (state.vodUseEmbed && state.priorityRoom === VOD_SLOT_ID) {
          state.priorityRoom = "";
          syncMixTimer();
          saveState();
        }
        if (state.activeTab === "mixer") renderSidebarContent();
      }
      const vodVideo = vodTile?.querySelector(".bw-vod-video");
      const resumeVod = vodVideo && !vodVideo.paused && !vodVideo.ended;
      for (let idx = 0; idx < slottedItems.length; idx++) {
        const slotItem = slottedItems[idx];
        const isMain = director.mode ? mainSelected(slotItem) : slotItem === effectiveMainSlot && slottedItems.length > 1;
        const area = !director.mode && slottedItems.length > 1 && preset.mode === "focus" && preset.areas && preset.areas[idx] ? preset.areas[idx] : null;
        if (slotItem === VOD_SLOT_ID && vodTile) {
          vodTile.classList.toggle("is-main", isMain);
          vodTile.querySelector(".bw-btn-vod-main")?.classList.toggle("active", isMain);
          vodTile.style.gridColumn = area ? area.col : "auto";
          vodTile.style.gridRow = area ? area.row : "auto";
          bindSlot(vodTile, slotItem);
          if (vodTile.parentNode !== gridEl) gridEl.appendChild(vodTile);
          vodTile.style.order = idx;
        } else {
          const inst = activeInstances.get(Number(slotItem));
          if (inst) {
            const wasInAudioPool = inst.wrapper.parentNode === audioPoolEl;
            inst.wrapper.classList.toggle("is-main", isMain);
            inst.btnMain.classList.toggle("active", isMain);
            inst.wrapper.style.gridColumn = area ? area.col : "auto";
            inst.wrapper.style.gridRow = area ? area.row : "auto";
            bindSlot(inst.wrapper, slotItem);
            if (inst.wrapper.parentNode !== gridEl) gridEl.appendChild(inst.wrapper);
            inst.wrapper.style.order = idx;
            if (wasInAudioPool || inst.loadedAudioOnly != null && inst.loadedAudioOnly !== isRoomAudioOnly(Number(slotItem)) || inst.isLoadingStream && inst.inFlightAudioOnly !== isRoomAudioOnly(Number(slotItem))) {
              loadStreamIntoInstance(Number(slotItem), true);
            } else if (inst.video && inst.video.paused && (inst.player || inst.hls)) {
              inst.video.play().catch(() => {
              });
            }
          }
        }
      }
      for (const [rid, inst] of activeInstances) {
        if (!slottedItems.includes(rid)) {
          inst.wrapper.classList.remove("is-main");
          inst.btnMain.classList.remove("active");
          inst.wrapper.style.gridColumn = "auto";
          inst.wrapper.style.gridRow = "auto";
          if (inst.wrapper.parentNode !== audioPoolEl) {
            audioPoolEl.appendChild(inst.wrapper);
          }
          if (inst.loadedAudioOnly != null && inst.loadedAudioOnly !== isRoomAudioOnly(rid) || inst.isLoadingStream && inst.inFlightAudioOnly !== isRoomAudioOnly(rid)) {
            loadStreamIntoInstance(rid, true);
          }
          if (inst.video && inst.video.paused && (inst.player || inst.hls)) {
            inst.video.play().catch(() => {
            });
          }
        }
      }
      if (vodTile && !slottedItems.includes(VOD_SLOT_ID)) {
        vodTile.classList.remove("is-main");
        vodTile.querySelector(".bw-btn-vod-main")?.classList.remove("active");
        vodTile.style.gridColumn = "auto";
        vodTile.style.gridRow = "auto";
        if (vodTile.parentNode !== audioPoolEl) {
          audioPoolEl.appendChild(vodTile);
        }
      }
      if (resumeVod && vodVideo.paused) vodVideo.play().catch(() => {
      });
      setupDirector(gridEl, slottedItems);
      if (director.mode) saveState();
    };
  }

  // src/scenes/model.js
  //! src/scenes/model.js · 只保存勾选的字段。播放地址、登录信息、聊天草稿和发送目标不进入快照。
  var sceneFields = {
    layout: "排列方式与主副屏比例",
    positions: "位置、大小与锁定",
    rooms: "直播间列表",
    vod: "主站视频及分集",
    listen: "纯音频状态",
    mix: "音量、增益、人声增强与总线",
    priority: "音频优先及免避让",
    chat: "弹幕显示设置"
  };
  var sceneStrategies = {
    listen: "保留纯音频",
    replace: "完全替换",
    merge: "合并观看",
    background: "额外直播转纯音频"
  };
  var sceneKeys = Object.keys(sceneFields);
  var copyFields = (obj, keys) => Object.fromEntries(keys.filter((key) => obj[key] !== void 0).map((key) => [key, structuredClone(obj[key])]));
  var videoIdentity = (vod) => vod ? getVodCacheKey(vod) + "/" + (vod.page || 1) : "";
  function createSceneModel({
    state,
    hasActiveVod,
    isRoomAudioOnly,
    getAudioPref,
    getStreamPref,
    getVisibleStageItems,
    onApplied
  }) {
    const director = state.director;
    function captureScene(fields = sceneKeys) {
      const data = {};
      const ids = [...state.watchingIds];
      if (hasActiveVod()) ids.push(VOD_SLOT_ID);
      const bySource = (read) => Object.fromEntries(ids.map((id) => [id, read(id)]));
      if (fields.includes("layout")) {
        data.layout = {
          ...copyFields(state, ["layoutPreset", "layoutSubTab", "lastFocusPreset", "cols", "slots", "mainRoomId"]),
          director: copyFields(director, [
            "mode",
            "mains",
            "ratio",
            "layoutByCount",
            "subsOnly",
            "ratioByCount",
            "legacyRatio",
            "subTargetWidth",
            "subLastRow"
          ])
        };
      }
      if (fields.includes("positions")) {
        data.positions = copyFields(director, ["order", "locked", "grid", "canvas", "hiddenMains"]);
      }
      if (fields.includes("rooms")) data.rooms = [...state.watchingIds];
      if (fields.includes("vod")) {
        data.vod = hasActiveVod() ? copyFields(
          state.activeVod,
          ["bvid", "aid", "cid", "page", "totalPages", "title", "partTitle", "author"]
        ) : null;
      }
      if (fields.includes("listen")) {
        data.listen = { occupy: state.audioOccupyScreen, sources: bySource(isRoomAudioOnly) };
      }
      if (fields.includes("mix")) {
        data.mix = {
          bus: copyFields(state, ["autoLevel", "levelTarget", "busLimit"]),
          sources: bySource((id) => copyFields(getAudioPref(id), ["volume", "pan", "muted", "voiceDb", "skipLevel"]))
        };
      }
      if (fields.includes("priority")) {
        data.priority = {
          bus: copyFields(state, ["priorityRoom", "priorityIds", "audioOnlyExempt", "duckDepth"]),
          sources: bySource((id) => getAudioPref(id).duckMode || "auto")
        };
      }
      if (fields.includes("chat")) data.chat = copyFields(state, ["dmScope", "dmType", "dmAggregateIds"]);
      return data;
    }
    function scenePlan(data, strategy) {
      const targets = data.rooms ?? state.watchingIds;
      const extra = state.watchingIds.filter((id) => !targets.includes(id));
      const retain = extra.filter((id) => strategy === "merge" || strategy === "background" || strategy === "listen" && isRoomAudioOnly(id));
      const ids = [.../* @__PURE__ */ new Set([...targets, ...retain])];
      const video = "vod" in data ? data.vod : state.activeVod;
      return {
        ids,
        extra,
        video,
        strategy,
        conflict: !!state.activeVod && videoIdentity(state.activeVod) !== videoIdentity(video),
        signature: JSON.stringify([state.watchingIds, ids, videoIdentity(state.activeVod)])
      };
    }
    function restoreSceneLayout(data, plan) {
      const visible = getVisibleStageItems();
      const layout = data.layout;
      const pos = data.positions;
      const old = pos?.order || layout?.director.mains || [];
      const spare = visible.filter((id) => !old.includes(id));
      const map = new Map(old.map((id) => [id, visible.includes(id) ? id : data.rooms ? null : spare.shift()]));
      const remap = (ids) => ids.map((id) => map.has(id) ? map.get(id) : id).filter((id) => visible.includes(id));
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
          director[mode] = Object.fromEntries(old.filter((id) => map.get(id) && pos[mode][id]).map((id) => [map.get(id), pos[mode][id]]));
        }
      }
      if (plan.strategy === "merge" && plan.extra.length && director.mode) {
        director.mains = director.mains.filter((id) => !plan.extra.includes(id));
        if (!director.mains.length) director.mains = visible.filter((id) => !plan.extra.includes(id)).slice(0, 2);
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
        else if (listen !== void 0) {
          if (id === VOD_SLOT_ID) state.vodAudioOnly = listen;
          else getStreamPref(id).audioOnly = listen;
        }
        if (data.mix?.sources[id]) Object.assign(getAudioPref(id), { skipLevel: id === VOD_SLOT_ID }, data.mix.sources[id]);
        if (data.priority?.sources[id]) getAudioPref(id).duckMode = data.priority.sources[id];
      }
      if (data.chat) Object.assign(state, data.chat);
      if (Array.isArray(state.dmAggregateIds)) state.dmAggregateIds = state.dmAggregateIds.filter((id) => plan.ids.includes(id));
      if (!plan.ids.includes(state.focusedRoomId)) state.focusedRoomId = plan.ids[0] || null;
      const pinned = mixKey(state.priorityRoom);
      if (pinned && !ids.includes(pinned)) state.priorityRoom = "";
      restoreSceneLayout(data, plan);
      onApplied?.({ changedVideo, ids, resetMix: !!data.mix });
    }
    return { captureScene, scenePlan, applySceneData, restoreSceneLayout };
  }

  // src/player/sources.js
  //! src/player/sources.js · 同一套来源查询供舞台、混音、计时和控制面板使用。
  function createSources(state, activeInstances = /* @__PURE__ */ new Map()) {
    const vodSlot = { current: null, cancelSeekDrag: null };
    function hasActiveVod() {
      return Boolean(
        state.activeVod && (state.activeVod.bvid || state.activeVod.aid)
      );
    }
    function getAudioPref(roomId) {
      if (!state.audioPrefs[roomId]) {
        state.audioPrefs[roomId] = { volume: 1, pan: 0, muted: false };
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
      return typeof sPref.audioOnly === "boolean" ? sPref.audioOnly : Boolean(state.audioOnly);
    }
    function mixSource(id) {
      return id === VOD_SLOT_ID ? vodSlot.current : activeInstances.get(id);
    }
    function canMix(id) {
      if (id === VOD_SLOT_ID) return hasActiveVod() && !state.vodUseEmbed;
      return state.watchingIds.some((value) => Number(value) === id);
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
      activeInstances,
      vodSlot,
      hasActiveVod,
      getAudioPref,
      getStreamPref,
      isRoomAudioOnly,
      canMix,
      isPlayable,
      mixSource,
      mixSources
    };
  }

  // src/audio/levels.js
  //! src/audio/levels.js · 采样与增益复位。混音器和面板各自持有并释放自己的采样器。
  function setMixDb(node, db, attack, release) {
    const value = 10 ** (db / 20);
    const now = node.context.currentTime;
    const current = node.gain.value;
    node.gain.cancelScheduledValues(now);
    node.gain.setTargetAtTime(value, now, value < current ? attack : release);
  }
  function createLevelTap(node) {
    const splitter = node.context.createChannelSplitter(2);
    const channels = [0, 1].map((index) => {
      const analyser = node.context.createAnalyser();
      analyser.fftSize = 2048;
      splitter.connect(analyser, index);
      return analyser;
    });
    node.connect(splitter);
    const samples = new Float32Array(channels[0].fftSize);
    return {
      readDb() {
        let maxPower = 0;
        for (const channel of channels) {
          channel.getFloatTimeDomainData(samples);
          let sum = 0;
          for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
          maxPower = Math.max(maxPower, sum / samples.length);
        }
        return 10 * Math.log10(maxPower);
      },
      close() {
        try {
          node.disconnect(splitter);
        } catch (_) {
        }
        splitter.disconnect();
      }
    };
  }
  function resetLevel(inst) {
    inst.levelPower = 0;
    if (inst.autoGain) setMixDb(inst.autoGain, 0, 0.08, 0.2);
  }
  function resetRoomMix(inst) {
    inst.mixTap?.close();
    inst.mixTap = null;
    resetLevel(inst);
    inst.holdUntil = 0;
    inst.duckDepth = 0;
    if (inst.duckGain) setMixDb(inst.duckGain, 0, 0.04, 0.25);
  }
  function disconnectAudioChain(video) {
    if (!video?._bwAudioChain) return;
    for (const node of Object.values(video._bwAudioChain)) node.disconnect();
  }

  // src/player/libraries.js
  //! src/player/libraries.js · 同名解码库共用一次加载，失败时允许下次重试。
  var libLoadPromises = /* @__PURE__ */ new Map();
  function getPageGlobal(name) {
    if (window[name]) return window[name];
    if (typeof unsafeWindow !== "undefined" && unsafeWindow[name])
      return unsafeWindow[name];
    return null;
  }
  function loadExternalLib(globalName, url) {
    const existing = getPageGlobal(globalName);
    if (existing) return Promise.resolve(existing);
    if (libLoadPromises.has(globalName)) return libLoadPromises.get(globalName);
    const promise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      script.async = true;
      script.onload = () => {
        const lib = getPageGlobal(globalName);
        if (lib) resolve(lib);
        else {
          libLoadPromises.delete(globalName);
          reject(new Error(`${globalName} 加载异常`));
        }
      };
      script.onerror = () => {
        libLoadPromises.delete(globalName);
        reject(new Error(`网络异常，无法加载 ${globalName}`));
      };
      document.head.appendChild(script);
    });
    libLoadPromises.set(globalName, promise);
    return promise;
  }

  // src/player/live/engine.js
  //! src/player/live/engine.js · 切流只卸载解码器和临时采样，保留视频元素与弹幕连接。
  function destroyMediaEngine(instRecord) {
    if (!instRecord) return;
    resetRoomMix(instRecord);
    instRecord.timers.cancel("hlsStall");
    if (instRecord.player) {
      const p = instRecord.player;
      instRecord.player = null;
      try {
        p.pause();
      } catch (_) {
      }
      try {
        p.unload();
      } catch (_) {
      }
      try {
        p.detachMediaElement();
      } catch (_) {
      }
      try {
        p.destroy();
      } catch (_) {
      }
    }
    if (instRecord.hls) {
      const h = instRecord.hls;
      instRecord.hls = null;
      try {
        h.destroy();
      } catch (_) {
      }
    }
    if (instRecord.video) {
      try {
        instRecord.video.pause();
        instRecord.video.srcObject = null;
        instRecord.video.removeAttribute("src");
        instRecord.video.load();
      } catch (_) {
      }
    }
  }

  // src/ui/format.js
  //! src/ui/format.js · 界面文本、缩略图、表情和时间的通用格式。
  function escapeHtml(str) {
    return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function formatAvatarUrl(url, size = 96) {
    if (!url) return "https://i0.hdslb.com/bfs/face/member/noface.jpg";
    const clean = String(url).replace(/^http:/, "https:");
    if (clean.includes("hdslb.com") && !clean.includes("@")) {
      return `${clean}@${size}w_${size}h_1c_1s.webp`;
    }
    return clean;
  }
  function formatCoverUrl(url) {
    if (!url) return "https://i0.hdslb.com/bfs/archive/layer/noface.jpg";
    const clean = String(url).replace(/^http:/, "https:");
    if (clean.includes("hdslb.com") && !clean.includes("@")) {
      return `${clean}@320w_200h_1c.webp`;
    }
    return clean;
  }
  function formatStickerUrl(url) {
    if (!url) return "";
    const clean = String(url).replace(/^http:/, "https:");
    if (clean.includes("hdslb.com") && !clean.includes("@")) {
      return `${clean}@96h.webp`;
    }
    return clean;
  }
  function formatTimeShort(ts) {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
  }
  function formatOnlineCount(num) {
    const n = Number(num || 0);
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n >= 1e4) return `${(n / 1e4).toFixed(n >= 1e5 ? 0 : 1)}万`;
    return String(n);
  }

  // src/player/live/tiles.js
  //! src/player/live/tiles.js · 直播卡片、画质线路选择和纯音频提示。
  function createLiveTiles({
    state,
    sources,
    focus,
    interruptions,
    clearInterruption,
    fetchRoomInfo,
    showToast,
    saveState,
    applyRoomAudioState,
    renderSidebarContent,
    renderDanmakuHeaderOnly,
    setMainRoom,
    loadStreamIntoInstance,
    syncGridSlots,
    removeWatchingRoom
  }) {
    const { activeInstances, getAudioPref, getStreamPref, isRoomAudioOnly } = sources;
    function createTileWrapper(roomId) {
      const rid = Number(roomId);
      const saved = state.savedRooms.find((r) => Number(r.room_id) === rid);
      const title = saved?.title || `直播间 ${rid}`;
      const uname = saved?.uname || "";
      const isNotified = saved ? Boolean(saved.notify) : true;
      const wrapper = document.createElement("div");
      wrapper.className = "bw-tile";
      wrapper.dataset.roomId = String(rid);
      wrapper.innerHTML = `
      <video playsinline autoplay></video>
      <div class="bw-tile-tip" style="display:none;"><div class="bw-tip-box"></div></div>
      <div class="bw-tile-hud">
        <div class="bw-tile-top">
          <div class="bw-tile-meta">
            <button class="bw-hud-btn bw-btn-main" title="设为主看大屏">★ 主屏</button>
            <button class="bw-hud-btn bw-btn-notify ${isNotified ? "active" : ""}" title="开播提醒开关">🔔</button>
            <span class="bw-tile-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
            <span class="bw-tile-up">${escapeHtml(uname)}</span>
          </div>
          <div class="bw-tile-actions">
            <select class="bw-hud-select bw-sel-qn" title="切换清晰度"></select>
            <select class="bw-hud-select bw-sel-line" title="切换CDN线路"></select>
            <button class="bw-hud-btn bw-btn-audio" title="切换纯音频/画面">纯音频</button>
            <button class="bw-hud-btn bw-btn-mute" title="静音/取消静音">🔊</button>
            <button class="bw-hud-btn danger bw-btn-close" title="移出画面">✕</button>
          </div>
        </div>
      </div>
    `;
      const video = wrapper.querySelector("video");
      const tipEl = wrapper.querySelector(".bw-tile-tip");
      const subEl = tipEl.querySelector(".bw-tip-box");
      const btnMain = wrapper.querySelector(".bw-btn-main");
      const btnNotify = wrapper.querySelector(".bw-btn-notify");
      const selQn = wrapper.querySelector(".bw-sel-qn");
      const selLine = wrapper.querySelector(".bw-sel-line");
      const btnAudio = wrapper.querySelector(".bw-btn-audio");
      const btnMute = wrapper.querySelector(".bw-btn-mute");
      const btnClose = wrapper.querySelector(".bw-btn-close");
      btnMute.textContent = getAudioPref(rid).muted ? "🔇" : "🔊";
      video.addEventListener("loadedmetadata", () => {
        if (activeInstances.get(rid)?.video === video) applyRoomAudioState(rid);
      });
      video.addEventListener("playing", () => {
        const inst = activeInstances.get(rid);
        if (inst?.video !== video || inst.isHandlingDisconnect || !inst.timers.has("watchdog")) return;
        showPlayingTile(rid);
      });
      wrapper.addEventListener("click", () => {
        const changed = Number(state.focusedRoomId) !== rid;
        state.focusedRoomId = rid;
        focus.audioFocus = rid;
        saveState();
        if (state.activeTab === "danmaku") {
          if (changed && state.dmScope === "current") {
            renderSidebarContent();
          } else {
            renderDanmakuHeaderOnly();
          }
        }
      });
      btnMain.addEventListener("click", (e) => {
        e.stopPropagation();
        setMainRoom(rid, true);
      });
      btnNotify.addEventListener("click", async (e) => {
        e.stopPropagation();
        let target = state.savedRooms.find((r) => Number(r.room_id) === rid);
        if (!target) {
          try {
            target = await fetchRoomInfo(rid);
            state.savedRooms.unshift(target);
            state.savedRooms = normalizeSavedRooms(state.savedRooms);
          } catch (err) {
            return showToast(err.message || "操作失败", true);
          }
        }
        target.notify = !target.notify;
        saveState();
        btnNotify.classList.toggle("active", target.notify);
        showToast(
          target.notify ? `已开启 ${target.uname} 开播提醒` : `已关闭 ${target.uname} 开播提醒`
        );
        if (state.activeTab === "rooms") renderSidebarContent();
      });
      selQn.addEventListener("change", (e) => {
        e.stopPropagation();
        const sPref = getStreamPref(rid);
        sPref.qn = Number(selQn.value);
        saveState();
        loadStreamIntoInstance(rid, true, 0);
      });
      selLine.addEventListener("change", (e) => {
        e.stopPropagation();
        const sPref = getStreamPref(rid);
        sPref.lineIdx = Number(selLine.value);
        saveState();
        loadStreamIntoInstance(rid, true, 0);
      });
      btnAudio.addEventListener("click", (e) => {
        e.stopPropagation();
        const sPref = getStreamPref(rid);
        sPref.audioOnly = !isRoomAudioOnly(rid);
        saveState();
        syncGridSlots();
        if (state.activeTab === "layout" || state.activeTab === "mixer" || state.activeTab === "rooms" && state.roomSubTab === "quick") {
          renderSidebarContent();
        }
      });
      btnMute.addEventListener("click", (e) => {
        e.stopPropagation();
        const aPref = getAudioPref(rid);
        aPref.muted = !aPref.muted;
        saveState();
        applyRoomAudioState(rid);
        btnMute.textContent = aPref.muted ? "🔇" : "🔊";
        if (state.activeTab === "mixer" || state.activeTab === "rooms" && state.roomSubTab === "quick") {
          renderSidebarContent();
        }
      });
      btnClose.addEventListener("click", (e) => {
        e.stopPropagation();
        removeWatchingRoom(rid);
      });
      return {
        wrapper,
        video,
        tipEl,
        subEl,
        btnMain,
        btnNotify,
        selQn,
        selLine,
        btnAudio,
        btnMute
      };
    }
    function showPlayingTile(rid) {
      clearInterruption(rid);
      updateTileAudioOnlyVisual(rid);
    }
    function updateTileAudioOnlyVisual(rid) {
      const inst = activeInstances.get(Number(rid));
      if (!inst) return;
      const audioOnly = isRoomAudioOnly(rid);
      inst.btnAudio.classList.toggle("active", audioOnly);
      inst.btnAudio.textContent = audioOnly ? "恢复画面" : "纯音频";
      if (inst.tipEl.dataset.autoplayBlocked === "1" || interruptions.has(Number(rid))) return;
      if (audioOnly) {
        const saved = state.savedRooms.find(
          (r) => Number(r.room_id) === Number(rid)
        );
        inst.tipEl.style.display = "flex";
        inst.subEl.textContent = `🎧 纯音频后台监听中 · ${saved?.uname || rid}`;
      } else {
        inst.tipEl.style.display = "none";
      }
    }
    function showOfflineTile(rid) {
      const inst = activeInstances.get(rid);
      if (inst) {
        inst.timers.cancel("roomCheck");
        inst.timers.cancel("backoff");
        inst.timers.cancel("watchdog");
        inst.reconnectAttempts = 0;
        inst.isHandlingDisconnect = false;
        if (inst.tipEl && inst.subEl) {
          inst.tipEl.style.display = "flex";
          inst.subEl.textContent = "主播已下播";
        }
      }
    }
    return { createTileWrapper, updateTileAudioOnlyVisual, showOfflineTile, showPlayingTile };
  }

  // src/player/live/reconnect.js
  //! src/player/live/reconnect.js · 区分短暂断流和确认下播。异步返回后检查房间实例和本次加载序号。
  function createReconnect({
    activeInstances,
    interruptions,
    markInterrupted,
    scheduleReplacement,
    handleWatchedRoomOffline,
    fetchRoomInfo,
    getStreamPref,
    saveState,
    loadStreamIntoInstance,
    onRecovered
  }) {
    return async function handleStreamDisconnectOrError(roomId, reasonText) {
      const rid = Number(roomId);
      const curInst = activeInstances.get(rid);
      if (!curInst || curInst.isHandlingDisconnect) return;
      curInst.isHandlingDisconnect = true;
      const { timers, video, loadSeq } = curInst;
      const startTime = Number(video?.currentTime) || 0;
      const isCurrent = () => activeInstances.get(rid) === curInst && curInst.loadSeq === loadSeq && curInst.isHandlingDisconnect;
      function resumed() {
        if (!video || video.paused || video.seeking || !(video.currentTime > startTime + 0.05)) return false;
        curInst.isHandlingDisconnect = false;
        onRecovered(rid);
        return true;
      }
      markInterrupted(rid, false, true);
      if (curInst.tipEl && curInst.subEl) {
        curInst.tipEl.style.display = "flex";
        curInst.subEl.textContent = `${reasonText}，正在检查直播状态…`;
      }
      try {
        const controller = new AbortController();
        let info;
        try {
          info = await Promise.race([
            fetchRoomInfo(rid, { signal: controller.signal }),
            timers.wait("roomCheck", 4e3).then(() => void 0)
          ]);
        } catch (_) {
        } finally {
          controller.abort();
          if (isCurrent()) timers.cancel("roomCheck");
        }
        if (!isCurrent()) return;
        if (isOffline(info)) {
          timers.cancel("watchdog");
          handleWatchedRoomOffline(rid, info);
          return;
        }
        if (resumed()) return;
        const pending = interruptions.get(rid);
        if (pending) scheduleReplacement(rid, pending);
        curInst.reconnectAttempts = Number(curInst.reconnectAttempts || 0) + 1;
        const attempt = curInst.reconnectAttempts;
        const MAX_RECONNECT_ATTEMPTS = 5;
        if (attempt > MAX_RECONNECT_ATTEMPTS) {
          timers.cancel("watchdog");
          curInst.isHandlingDisconnect = false;
          curInst.statusText = "重连失败";
          if (curInst.tipEl && curInst.subEl) {
            curInst.tipEl.style.display = "flex";
            curInst.subEl.innerHTML = `
            <div>${escapeHtml(reasonText)}，已连续重连 ${MAX_RECONNECT_ATTEMPTS} 次失败</div>
            <div style="margin-top:8px;">
              <button type="button" class="bw-mini-btn active bw-btn-retry-live">立即重连</button>
            </div>
          `;
            curInst.subEl.querySelector(".bw-btn-retry-live")?.addEventListener("click", (e) => {
              e.stopPropagation();
              curInst.reconnectAttempts = 0;
              curInst.isHandlingDisconnect = false;
              loadStreamIntoInstance(rid, true, 0);
            });
          }
          return;
        }
        const lines = curInst.streamInfo?.lines || [];
        let switchHint = "正在刷新重连";
        let nextIdx;
        if (lines.length > 1) {
          const sPref = getStreamPref(rid);
          const rawIdx = Number(sPref.lineIdx);
          const curIdx = Number.isFinite(rawIdx) && rawIdx >= 0 ? rawIdx : 0;
          nextIdx = (curIdx + 1) % lines.length;
          const nextLabel = lines[nextIdx]?.label || `线路 ${nextIdx + 1}`;
          switchHint = `正在自动切换至 [${nextLabel}] 并刷新`;
        }
        if (curInst.tipEl && curInst.subEl) {
          curInst.tipEl.style.display = "flex";
          curInst.subEl.textContent = `${reasonText}，${switchHint} (第 ${attempt} 次)…`;
        }
        const backoffMs = attempt <= 3 ? 1200 * attempt : Math.min(8e3, 1500 * attempt);
        if (!await timers.wait("backoff", backoffMs) || !isCurrent() || resumed()) return;
        if (nextIdx !== void 0) {
          getStreamPref(rid).lineIdx = nextIdx;
          saveState();
        }
        curInst.isHandlingDisconnect = false;
        await loadStreamIntoInstance(rid, true, 0);
      } catch (_) {
        if (isCurrent()) curInst.isHandlingDisconnect = false;
      }
    };
  }

  // src/player/live/hls.js
  //! src/player/live/hls.js · HLS 初始化、媒体错误和卡顿恢复。引擎销毁时解绑媒体事件。
  function createHls({ activeInstances, loadExternalLib: loadExternalLib2, isRoomAudioOnly, handleStreamDisconnectOrError }) {
    return async function startHlsPlayback(videoEl, streamUrl, activeLineLabel, centerEl, subEl, instRecord) {
      const sequence = instRecord.loadSeq;
      destroyMediaEngine(instRecord);
      const HlsLib = await loadExternalLib2(
        "Hls",
        "https://cdn.jsdelivr.net/npm/hls.js@1.5.15/dist/hls.min.js"
      );
      if (activeInstances.get(instRecord.roomId) !== instRecord || instRecord.loadSeq !== sequence) return;
      if (HlsLib && HlsLib.isSupported()) {
        const hls = new HlsLib({
          enableWorker: true,
          lowLatencyMode: false,
          backBufferLength: 12,
          maxBufferLength: 20,
          maxMaxBufferLength: 36,
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 6,
          manifestLoadingTimeOut: 1e4,
          manifestLoadingMaxRetry: 4,
          fragLoadingTimeOut: 12e3,
          fragLoadingMaxRetry: 6,
          fragLoadingRetryDelay: 500,
          xhrSetup: (xhr) => {
            xhr.withCredentials = false;
          }
        });
        instRecord.hls = hls;
        const clearStallTimer = () => instRecord.timers.cancel("hlsStall");
        const onWaiting = () => {
          instRecord.timers.after("hlsStall", 1800, () => {
            if (!videoEl || instRecord.hls !== hls) return;
            if (Number.isFinite(hls.liveSyncPosition) && hls.liveSyncPosition > 0) {
              try {
                videoEl.currentTime = hls.liveSyncPosition;
                videoEl.play().catch(() => {
                });
              } catch (_) {
              }
            }
          });
        };
        const onPlaying = () => {
          clearStallTimer();
          if (instRecord.isHandlingDisconnect || !instRecord.timers.has("watchdog")) return;
          if (centerEl && centerEl.dataset.autoplayBlocked !== "1") {
            centerEl.style.display = isRoomAudioOnly(instRecord.roomId) ? "flex" : "none";
          }
        };
        videoEl.addEventListener("waiting", onWaiting);
        videoEl.addEventListener("playing", onPlaying);
        hls.on(HlsLib.Events.DESTROYING, () => {
          clearStallTimer();
          videoEl.removeEventListener("waiting", onWaiting);
          videoEl.removeEventListener("playing", onPlaying);
        });
        hls.on(HlsLib.Events.ERROR, (_event, data) => {
          if (!data || instRecord.hls !== hls) return;
          if (data.details === HlsLib.ErrorDetails.FRAG_LOAD_ERROR || data.details === HlsLib.ErrorDetails.FRAG_LOAD_TIMEOUT) {
            try {
              hls.startLoad();
            } catch (_) {
            }
            return;
          }
          if (data.fatal) {
            clearStallTimer();
            if (data.type === HlsLib.ErrorTypes.NETWORK_ERROR) {
              try {
                hls.startLoad();
                return;
              } catch (_) {
              }
            } else if (data.type === HlsLib.ErrorTypes.MEDIA_ERROR) {
              try {
                hls.recoverMediaError();
                return;
              } catch (_) {
              }
            }
            instRecord.statusText = "线路异常";
            try {
              hls.destroy();
            } catch (_) {
            }
            if (instRecord.hls === hls) instRecord.hls = null;
            handleStreamDisconnectOrError(
              instRecord.roomId,
              `[HLS · ${activeLineLabel}] 拉流中断 (${data.details || data.type})`
            );
          }
        });
        hls.loadSource(streamUrl);
        hls.attachMedia(videoEl);
      } else if (videoEl.canPlayType("application/vnd.apple.mpegurl")) {
        videoEl.src = streamUrl;
      } else {
        throw new Error("当前浏览器不支持 HLS 播放");
      }
    };
  }

  // src/player/live/watchdog.js
  //! src/player/live/watchdog.js · 首次起播容许等候 12 秒，播放中连续停滞 6 秒才进入重连。
  function startStreamWatchdog({
    activeInstances,
    rid,
    instRecord,
    loadSeq,
    getAudioPref,
    format,
    activeLineLabel,
    handleStreamDisconnectOrError,
    hidden = () => document.hidden
  }) {
    const { video: videoEl, tipEl: centerEl } = instRecord;
    let lastTime = Number(videoEl.currentTime) || 0;
    let stalledSec = 0;
    let healthySec = 0;
    instRecord.timers.every("watchdog", 2e3, async () => {
      const curInst = activeInstances.get(rid);
      if (!curInst || curInst !== instRecord || curInst.loadSeq !== loadSeq) {
        instRecord.timers.cancel("watchdog");
        return;
      }
      const curTime = Number(videoEl.currentTime) || 0;
      if (curInst.isHandlingDisconnect || centerEl.dataset.autoplayBlocked === "1" || videoEl.paused || hidden() && getAudioPref(rid).muted) {
        lastTime = curTime;
        healthySec = 0;
        stalledSec = 0;
        return;
      }
      if (curTime > lastTime + 0.05) {
        lastTime = curTime;
        stalledSec = 0;
        healthySec += 2;
        if (healthySec >= 6 && curInst.reconnectAttempts > 0) {
          curInst.reconnectAttempts = 0;
        }
        return;
      }
      healthySec = 0;
      stalledSec += 2;
      const timeoutSec = curTime <= 0 ? 12 : 6;
      if (stalledSec >= timeoutSec) {
        stalledSec = 0;
        curInst.statusText = "画面卡顿";
        await handleStreamDisconnectOrError(
          rid,
          `[${format()} · ${activeLineLabel}] ${curTime <= 0 ? "连接超时" : "画面卡顿停滞"}`
        );
      }
    });
  }

  // src/player/live/stream.js
  //! src/player/live/stream.js · 选择画质和线路，优先直播引擎，格式不兼容时切到 HLS。
  function createLiveStream({
    state,
    sources,
    QN_LABELS,
    fetchPlayStream,
    loadExternalLib: loadExternalLib2,
    startHlsPlayback,
    applyRoomAudioState,
    handleStreamDisconnectOrError,
    renderSidebarContent,
    updateTileAudioOnlyVisual
  }) {
    const { activeInstances, getAudioPref, getStreamPref, isRoomAudioOnly } = sources;
    return async function loadStreamIntoInstance(roomId, forceReload = false, delayMs = 0) {
      const rid = Number(roomId);
      const instRecord = activeInstances.get(rid);
      if (!instRecord) return;
      const sPref = getStreamPref(rid);
      const targetQn = Number(sPref.qn || state.defaultQn || 1e4);
      const roomAudioOnly = isRoomAudioOnly(rid);
      const requestKey = `${targetQn}_${roomAudioOnly ? 1 : 0}_${sPref.lineIdx}`;
      if (!forceReload && instRecord.loadedQn === targetQn && instRecord.loadedAudioOnly === roomAudioOnly && (instRecord.player || instRecord.hls)) {
        return;
      }
      if (instRecord.isLoadingStream && instRecord.inFlightKey === requestKey) {
        return;
      }
      const loadSeq = instRecord.loadSeq = (instRecord.loadSeq || 0) + 1;
      const isCurrent = () => activeInstances.get(rid) === instRecord && instRecord.loadSeq === loadSeq;
      instRecord.isLoadingStream = true;
      instRecord.inFlightAudioOnly = roomAudioOnly;
      instRecord.inFlightKey = requestKey;
      instRecord.loadedQn = null;
      instRecord.loadedAudioOnly = null;
      instRecord.isHandlingDisconnect = false;
      instRecord.timers.cancel("roomCheck");
      instRecord.timers.cancel("backoff");
      instRecord.timers.cancel("stream");
      instRecord.timers.cancel("watchdog");
      destroyMediaEngine(instRecord);
      const { video: videoEl, tipEl: centerEl, subEl } = instRecord;
      centerEl.dataset.autoplayBlocked = "0";
      centerEl.style.display = "flex";
      subEl.textContent = "正在连接直播流…";
      try {
        if (delayMs > 0) {
          if (!await instRecord.timers.wait("stream", delayMs)) return;
          if (!isCurrent()) return;
        }
        const streamInfo = await fetchPlayStream(rid, targetQn, state);
        if (!isCurrent()) return;
        instRecord.loadedQn = streamInfo.currentQn;
        instRecord.loadedAudioOnly = roomAudioOnly;
        instRecord.streamInfo = streamInfo;
        instRecord.selQn.innerHTML = streamInfo.acceptQn.map(
          (q) => `<option value="${q}" ${q === streamInfo.currentQn ? "selected" : ""}>${QN_LABELS[q] || q}</option>`
        ).join("");
        const lineIdx = sPref.lineIdx >= 0 && sPref.lineIdx < streamInfo.lines.length ? sPref.lineIdx : 0;
        instRecord.selLine.innerHTML = streamInfo.lines.map(
          (l, idx) => `<option value="${idx}" ${idx === lineIdx ? "selected" : ""}>${escapeHtml(l.label)}</option>`
        ).join("");
        if (state.activeTab === "rooms" && state.roomSubTab === "quick") {
          renderSidebarContent();
        }
        const chosenLine = streamInfo.lines[lineIdx];
        const activeLineLabel = chosenLine.label;
        let currentFormatTag = `${streamInfo.proto}/${streamInfo.fmtName}`.toUpperCase();
        applyRoomAudioState(rid);
        if (streamInfo.proto === "http_stream") {
          const MpegtsLib = await loadExternalLib2(
            "mpegts",
            "https://cdn.jsdelivr.net/npm/mpegts.js@1.7.3/dist/mpegts.min.js"
          );
          if (!isCurrent()) return;
          const player = MpegtsLib.createPlayer(
            {
              type: streamInfo.fmtName === "fmp4" ? "mp4" : "flv",
              isLive: true,
              url: chosenLine.url,
              hasVideo: !roomAudioOnly,
              hasAudio: true
            },
            {
              enableWorker: true,
              enableStashBuffer: true,
              stashInitialSize: 256 * 1024,
              lazyLoad: false,
              liveBufferLatencyChasing: false,
              autoCleanupSourceBuffer: true,
              autoCleanupMaxBackwardDuration: 20,
              autoCleanupMinBackwardDuration: 10
            }
          );
          let fellBackToHls = false;
          player.on(
            MpegtsLib.Events.ERROR,
            async (errType, errDetail, errInfo) => {
              if (!isCurrent() || instRecord.player !== player) return;
              if (!fellBackToHls && errDetail === "FormatUnsupported" && streamInfo.fallbackHlsUrl) {
                fellBackToHls = true;
                currentFormatTag = "HLS/FALLBACK";
                subEl.textContent = `FLV 不兼容，正自动切换至 HLS 模式 [${activeLineLabel}]...`;
                await startHlsPlayback(
                  videoEl,
                  streamInfo.fallbackHlsUrl,
                  activeLineLabel,
                  centerEl,
                  subEl,
                  instRecord
                );
                if (!isCurrent()) return;
                videoEl.play().catch(() => {
                });
                return;
              }
              instRecord.statusText = "线路异常";
              const codeMsg = errInfo?.code ? ` (${errInfo.code})` : "";
              await handleStreamDisconnectOrError(
                rid,
                `[${currentFormatTag} · ${activeLineLabel}] 拉流中断: ${errDetail || errType}${codeMsg}`
              );
            }
          );
          instRecord.player = player;
          player.attachMediaElement(videoEl);
          player.load();
        } else {
          await startHlsPlayback(
            videoEl,
            chosenLine.url,
            activeLineLabel,
            centerEl,
            subEl,
            instRecord
          );
        }
        if (!isCurrent()) return;
        instRecord.isLoadingStream = false;
        startStreamWatchdog({
          activeInstances,
          rid,
          instRecord,
          loadSeq,
          getAudioPref,
          activeLineLabel,
          format: () => currentFormatTag,
          handleStreamDisconnectOrError
        });
        await videoEl.play().catch((err) => {
          if (!isCurrent() || instRecord.isHandlingDisconnect) return;
          if (err && err.name === "NotAllowedError") {
            centerEl.dataset.autoplayBlocked = "1";
            centerEl.style.display = "flex";
            subEl.textContent = "点击页面任意处恢复音频播放";
          } else if (err && err.name !== "AbortError") {
            console.warn(`[BWatch] 房间 ${roomId} 播放启动异常:`, err);
          }
        });
        if (isCurrent() && centerEl.dataset.autoplayBlocked !== "1") {
          updateTileAudioOnlyVisual(rid);
        }
      } catch (err) {
        if (!isCurrent()) return;
        instRecord.statusText = "线路不可用";
        instRecord.isLoadingStream = false;
        await handleStreamDisconnectOrError(rid, `加载失败: ${err.message}`);
      } finally {
        if (instRecord.loadSeq === loadSeq) {
          instRecord.isLoadingStream = false;
          instRecord.inFlightKey = "";
        }
      }
    };
  }

  // src/player/live/index.js
  //! src/player/live/index.js · 播放器实例管理（断流重连上限见 MAX_RECONNECT_ATTEMPTS）
  function createLivePlayer({
    state,
    sources,
    audio,
    focus,
    QN_LABELS,
    saveState,
    showToast,
    fetchRoomInfo,
    fetchPlayStream,
    interruptions,
    clearInterruption,
    markInterrupted,
    scheduleReplacement,
    handleWatchedRoomOffline,
    connectRoomDanmakuWs,
    disconnectRoomDanmaku,
    renderSidebarContent,
    renderDanmakuHeaderOnly,
    setMainRoom,
    syncGridSlots,
    removeWatchingRoom
  }) {
    const { activeInstances, getStreamPref, isRoomAudioOnly } = sources;
    const { applyRoomAudioState, syncMixTimer } = audio;
    const loadStreamIntoInstance = (...args) => live.loadStreamIntoInstance(...args);
    const { createTileWrapper, updateTileAudioOnlyVisual, showOfflineTile, showPlayingTile } = createLiveTiles({
      state,
      sources,
      focus,
      interruptions,
      clearInterruption,
      fetchRoomInfo,
      showToast,
      saveState,
      applyRoomAudioState,
      renderSidebarContent,
      renderDanmakuHeaderOnly,
      setMainRoom,
      loadStreamIntoInstance,
      syncGridSlots,
      removeWatchingRoom
    });
    const handleStreamDisconnectOrError = createReconnect({
      activeInstances,
      interruptions,
      markInterrupted,
      scheduleReplacement,
      handleWatchedRoomOffline,
      fetchRoomInfo,
      getStreamPref,
      saveState,
      loadStreamIntoInstance,
      onRecovered: showPlayingTile
    });
    const startHlsPlayback = createHls({
      activeInstances,
      loadExternalLib,
      isRoomAudioOnly,
      handleStreamDisconnectOrError
    });
    const live = {
      syncRoomPlayers,
      showOfflineTile,
      handleStreamDisconnectOrError,
      startHlsPlayback,
      loadStreamIntoInstance: createLiveStream({
        state,
        sources,
        QN_LABELS,
        fetchPlayStream,
        loadExternalLib,
        startHlsPlayback,
        applyRoomAudioState,
        handleStreamDisconnectOrError,
        renderSidebarContent,
        updateTileAudioOnlyVisual
      })
    };
    function destroyPlayerInstance(roomId, closeWs = true) {
      const rid = Number(roomId);
      const inst = activeInstances.get(rid);
      if (!inst) return;
      inst.loadSeq = (inst.loadSeq || 0) + 1;
      inst.timers.clearAll();
      destroyMediaEngine(inst);
      disconnectAudioChain(inst.video);
      if (closeWs) disconnectRoomDanmaku(inst);
      if (inst.wrapper && inst.wrapper.parentNode) {
        inst.wrapper.parentNode.removeChild(inst.wrapper);
      }
      activeInstances.delete(rid);
      if (Number(state.priorityRoom) === rid) {
        state.priorityRoom = "";
        saveState();
      }
      syncMixTimer();
    }
    //! 同步播放资源和画面。由正常观看操作与场景切换共用。
    function syncRoomPlayers() {
      const watchSet = new Set(state.watchingIds.map(Number));
      for (const id of interruptions.keys()) if (!watchSet.has(id)) clearInterruption(id);
      if (state.priorityRoom === "multi") {
        state.priorityIds = state.priorityIds.filter(sources.canMix);
        if (state.priorityIds.length < 2) state.priorityRoom = String(state.priorityIds[0] || "");
      }
      for (const rid of [...activeInstances.keys()]) {
        if (!watchSet.has(rid)) {
          destroyPlayerInstance(rid, true);
        }
      }
      let newSpawnIndex = 0;
      for (const rid of state.watchingIds) {
        const id = Number(rid);
        if (!activeInstances.has(id)) {
          const ui = createTileWrapper(id);
          activeInstances.set(
            id,
            Object.assign(
              { roomId: id, timers: createTimers(), reconnectAttempts: 0, isHandlingDisconnect: false },
              ui
            )
          );
          const streamDelay = newSpawnIndex * 350;
          const wsDelay = 800 + newSpawnIndex * 400;
          newSpawnIndex++;
          loadStreamIntoInstance(id, false, streamDelay);
          connectRoomDanmakuWs(id, wsDelay);
        }
        updateTileAudioOnlyVisual(id);
      }
    }
    return live;
  }

  // src/player/vod/keys.js
  //! src/player/vod/keys.js · 快进、快退和页面退出只绑定一次，事件触发时再读正在播放的分集。
  function bindVodKeys({ state, pageTimers, vodSlot }) {
    window.addEventListener("beforeunload", () => {
      try {
        vodSlot.current?.flushProgress?.();
      } catch (_) {
      }
    });
    const showSeekOsd = (rt, text) => {
      const host = rt.video?.parentElement;
      if (!host) return;
      let osd = host.querySelector(".bw-vod-seek-osd");
      if (!osd) {
        if (getComputedStyle(host).position === "static") {
          host.style.position = "relative";
        }
        osd = document.createElement("div");
        osd.className = "bw-vod-seek-osd";
        Object.assign(osd.style, {
          position: "absolute",
          top: "14%",
          left: "50%",
          transform: "translateX(-50%)",
          padding: "5px 12px",
          borderRadius: "6px",
          background: "rgba(0, 0, 0, 0.72)",
          color: "#fff",
          fontSize: "13px",
          fontWeight: "600",
          letterSpacing: "0.3px",
          pointerEvents: "none",
          zIndex: "30",
          transition: "opacity 0.18s ease",
          opacity: "0"
        });
        host.appendChild(osd);
      }
      osd.textContent = text;
      osd.style.opacity = "1";
      pageTimers.after("seekOsd", 850, () => {
        osd.style.opacity = "0";
      });
    };
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        const rt = vodSlot.current;
        if (!rt || rt.aborted || !rt.video || !rt.video.isConnected) return;
        if (typeof state !== "undefined" && state.vodUseEmbed) return;
        const active = document.activeElement;
        if (active) {
          const tag = active.tagName;
          if (tag === "TEXTAREA" || tag === "SELECT" || tag === "INPUT" || active.isContentEditable) {
            return;
          }
        }
        const dur = Number.isFinite(rt.video.duration) && rt.video.duration > 0 ? rt.video.duration : rt.streamData?.duration || 0;
        if (!Number.isFinite(dur) || dur <= 0) return;
        e.preventDefault();
        e.stopPropagation();
        const step = e.shiftKey ? 15 : 5;
        const delta = e.key === "ArrowRight" ? step : -step;
        const now = Date.now();
        const baseTime = rt._pendingSeekTarget !== null && now - rt._pendingSeekAt < 400 ? rt._pendingSeekTarget : rt.video.currentTime || 0;
        const targetTime = Math.max(0, Math.min(dur - 0.2, baseTime + delta));
        rt._pendingSeekTarget = targetTime;
        rt._pendingSeekAt = now;
        if (rt.dashPlayer && typeof rt.dashPlayer.seek === "function") {
          rt.dashPlayer.seek(targetTime);
        } else {
          rt.video.currentTime = targetTime;
        }
        if (rt.seekEl && !rt.seekEl.dataset.dragging) {
          rt.seekEl.value = String(
            Math.min(1e3, Math.round(targetTime / dur * 1e3))
          );
        }
        if (rt.timeLabel) {
          rt.timeLabel.textContent = `${formatDurationSec(targetTime)} / ${formatDurationSec(dur)}`;
        }
        const arrowIcon = delta > 0 ? "⏩" : "⏪";
        const sign = delta > 0 ? `+${delta}s` : `${delta}s`;
        showSeekOsd(rt, `${arrowIcon} ${sign}  (${formatDurationSec(targetTime)})`);
      },
      true
    );
  }

  // src/player/vod/bridge.js
  //! src/player/vod/bridge.js · 仅处理当前 DASH 清单登记的分片地址，其他请求使用浏览器原生实现。
  function installVodBridge(activeVodUrls) {
    const sharedTextDecoder = new TextDecoder("utf-8");
    const targetWin = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
    const OrigXHR = targetWin.XMLHttpRequest;
    const OVERRIDE_METHODS = /* @__PURE__ */ new Set([
      "open",
      "setRequestHeader",
      "send",
      "abort",
      "addEventListener",
      "removeEventListener",
      "getAllResponseHeaders",
      "getResponseHeader",
      "overrideMimeType"
    ]);
    function VodProxyXHR() {
      const nativeXhr = new OrigXHR();
      let intercepted = false;
      let reqUrl = "";
      let reqHeaders = {};
      let aborted = false;
      let gmReq = null;
      const proxy = {
        readyState: 0,
        status: 0,
        statusText: "",
        responseType: "",
        response: null,
        responseText: "",
        responseURL: "",
        timeout: 0,
        withCredentials: false,
        onreadystatechange: null,
        onload: null,
        onerror: null,
        onabort: null,
        onloadend: null,
        onprogress: null,
        ontimeout: null,
        _rawHeaders: "",
        _listeners: {},
        addEventListener(type, fn, options) {
          if (typeof fn !== "function") return;
          const once = typeof options === "object" && options !== null && Boolean(options.once);
          const handler = once ? function onceWrapper(evt) {
            proxy.removeEventListener(type, onceWrapper);
            return fn.call(this, evt);
          } : fn;
          if (!this._listeners[type]) this._listeners[type] = [];
          if (!this._listeners[type].includes(handler)) this._listeners[type].push(handler);
          if (!intercepted) nativeXhr.addEventListener(type, handler, options);
        },
        removeEventListener(type, fn, options) {
          if (this._listeners[type]) {
            this._listeners[type] = this._listeners[type].filter((item) => item !== fn);
          }
          if (!intercepted) nativeXhr.removeEventListener(type, fn, options);
        },
        _emit(type, ev = {}) {
          const eventObj = Object.assign({ target: proxy, currentTarget: proxy }, ev);
          const handler = this["on" + type];
          if (typeof handler === "function") {
            try {
              handler.call(proxy, eventObj);
            } catch (_) {
            }
          }
          for (const fn of [...this._listeners[type] || []]) {
            try {
              fn.call(proxy, eventObj);
            } catch (_) {
            }
          }
        },
        open(method, url, asyncFlag = true, user, pass) {
          reqUrl = String(url || "");
          reqHeaders = {};
          const cleanUrl = reqUrl.split("#")[0];
          intercepted = activeVodUrls.has(cleanUrl);
          if (!intercepted) {
            return nativeXhr.open(method, url, asyncFlag, user, pass);
          }
          this.readyState = 1;
          this._emit("readystatechange");
        },
        setRequestHeader(name, value) {
          if (!intercepted) return nativeXhr.setRequestHeader(name, value);
          reqHeaders[name] = value;
        },
        getAllResponseHeaders() {
          return intercepted ? this._rawHeaders : nativeXhr.getAllResponseHeaders();
        },
        getResponseHeader(name) {
          if (!intercepted) return nativeXhr.getResponseHeader(name);
          const target = String(name || "").toLowerCase();
          for (const line of (this._rawHeaders || "").split(/\r?\n/)) {
            const idx = line.indexOf(":");
            if (idx > 0 && line.slice(0, idx).trim().toLowerCase() === target) {
              return line.slice(idx + 1).trim();
            }
          }
          return null;
        },
        overrideMimeType(mime) {
          if (!intercepted) return nativeXhr.overrideMimeType(mime);
        },
        abort() {
          if (!intercepted) return nativeXhr.abort();
          aborted = true;
          try {
            gmReq?.abort?.();
          } catch (_) {
          }
          gmReq = null;
          this.readyState = 4;
          this.status = 0;
          this._emit("abort");
          this._emit("loadend");
        },
        send(body) {
          if (!intercepted) return nativeXhr.send(body);
          aborted = false;
          gmFetchBuffer(reqUrl, reqHeaders, (req) => {
            if (aborted) {
              try {
                req?.abort?.();
              } catch (_) {
              }
            } else {
              gmReq = req;
            }
          }).then((res) => {
            gmReq = null;
            if (aborted) return;
            const buf = res?.buffer || new ArrayBuffer(0);
            this._rawHeaders = res?.responseHeaders || "";
            this.readyState = 4;
            this.status = res?.status || (reqHeaders.Range || reqHeaders.range ? 206 : 200);
            this.statusText = this.status === 206 ? "Partial Content" : "OK";
            this.responseURL = reqUrl;
            if (this.responseType === "text" || this.responseType === "") {
              this.responseText = sharedTextDecoder.decode(buf);
              this.response = this.responseText;
            } else {
              this.response = buf;
            }
            const progEv = { loaded: buf.byteLength, total: buf.byteLength, lengthComputable: true };
            this._emit("progress", progEv);
            this._emit("readystatechange");
            this._emit("load", progEv);
            this._emit("loadend", progEv);
          }).catch(() => {
            gmReq = null;
            if (aborted) return;
            this.readyState = 4;
            this.status = 0;
            this._emit("readystatechange");
            this._emit("error");
            this._emit("loadend");
          });
        }
      };
      return new Proxy(proxy, {
        get(target, prop) {
          if (intercepted || OVERRIDE_METHODS.has(prop)) {
            const val = target[prop];
            return typeof val === "function" ? val.bind(target) : val;
          }
          if (prop in nativeXhr) {
            const val = nativeXhr[prop];
            return typeof val === "function" ? val.bind(nativeXhr) : val;
          }
          return target[prop];
        },
        set(target, prop, value) {
          target[prop] = value;
          if (!intercepted && prop in nativeXhr) {
            try {
              nativeXhr[prop] = value;
            } catch (_) {
            }
          }
          return true;
        }
      });
    }
    Object.assign(VodProxyXHR, {
      UNSENT: 0,
      OPENED: 1,
      HEADERS_RECEIVED: 2,
      LOADING: 3,
      DONE: 4
    });
    VodProxyXHR.prototype = OrigXHR.prototype;
    targetWin.XMLHttpRequest = VodProxyXHR;
  }

  // src/player/vod/segments.js
  //! src/player/vod/segments.js · 探测初始化段和 sidx 索引，先用接口提供的范围，再查文件首尾。
  function createSegments(gmFetchBuffer2) {
    async function scanTailSidxRange(targetUrl) {
      if (!targetUrl) return "";
      try {
        const probe = await gmFetchBuffer2(targetUrl, { Range: "bytes=0-0" });
        const m = (probe?.responseHeaders || "").match(/content-range:\s*bytes\s+0-0\/(\d+)/i);
        const totalBytes = m ? Number(m[1]) : 0;
        if (totalBytes <= 1048576) return "";
        const tailStart = Math.max(0, totalBytes - 262144);
        const tailRes = await gmFetchBuffer2(targetUrl, {
          Range: `bytes=${tailStart}-${totalBytes - 1}`
        });
        const buf = tailRes?.buffer;
        if (!buf || buf.byteLength < 16) return "";
        const view = new DataView(buf);
        for (let off = 0; off + 16 <= view.byteLength; off += 1) {
          if (view.getUint8(off + 4) === 115 && // s
          view.getUint8(off + 5) === 105 && // i
          view.getUint8(off + 6) === 100 && // d
          view.getUint8(off + 7) === 120) {
            const size = view.getUint32(off, false);
            const version = view.getUint8(off + 8);
            const flags = view.getUint8(off + 9) << 16 | view.getUint8(off + 10) << 8 | view.getUint8(off + 11);
            if (version <= 1 && flags === 0 && size >= 32 && off + size <= view.byteLength) {
              return `${tailStart + off}-${tailStart + off + size - 1}`;
            }
          }
        }
      } catch (_) {
      }
      return "";
    }
    async function probeMp4SegmentBaseWithFallback(track) {
      const candidates = [
        track?.url,
        ...track && track.backupUrls || []
      ].filter(Boolean);
      if (candidates.length === 0) {
        throw new Error("未获取到有效的媒体流地址");
      }
      const scanAtUrl = async (targetUrl, maxBytes) => {
        const res = await gmFetchBuffer2(targetUrl, {
          Range: `bytes=0-${maxBytes - 1}`
        });
        const buf = res?.buffer;
        if (!buf || buf.byteLength < 16) return null;
        const view = new DataView(buf);
        let offset = 0;
        let moovEnd = 0;
        while (offset + 8 <= view.byteLength) {
          let size = view.getUint32(offset, false);
          const type = String.fromCharCode(
            view.getUint8(offset + 4),
            view.getUint8(offset + 5),
            view.getUint8(offset + 6),
            view.getUint8(offset + 7)
          );
          if (size === 1) {
            if (offset + 16 > view.byteLength) break;
            const hi = view.getUint32(offset + 8, false);
            const lo = view.getUint32(offset + 12, false);
            size = hi * 4294967296 + lo;
          } else if (size === 0) {
            break;
          }
          if (size < 8) break;
          if (type === "moov") {
            moovEnd = offset + size;
          } else if (type === "sidx") {
            const sidxStart = offset;
            const sidxEnd = offset + size - 1;
            return {
              complete: true,
              initRange: `0-${sidxStart - 1}`,
              indexRange: `${sidxStart}-${sidxEnd}`
            };
          } else if (type === "moof") {
            return {
              complete: true,
              initRange: moovEnd > 0 ? `0-${moovEnd - 1}` : "",
              indexRange: ""
            };
          }
          offset += size;
        }
        return {
          complete: false,
          initRange: moovEnd > 0 ? `0-${moovEnd - 1}` : "",
          indexRange: ""
        };
      };
      const hasPresetIndex = Boolean(track.indexRange && track.initialization);
      let lastErr = null;
      for (const candidateUrl of candidates) {
        try {
          if (hasPresetIndex) {
            await gmFetchBuffer2(candidateUrl, { Range: "bytes=0-0" });
            return {
              url: candidateUrl,
              initRange: track.initialization,
              indexRange: track.indexRange
            };
          }
          let result = await scanAtUrl(candidateUrl, 262144);
          if (result && !result.complete) {
            result = await scanAtUrl(candidateUrl, 1048576);
          }
          return {
            url: candidateUrl,
            initRange: result?.initRange || "",
            indexRange: result?.indexRange || ""
          };
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr || new Error("所有 CDN 节点均无法连接");
    }
    return { probeMp4SegmentBaseWithFallback, scanTailSidxRange };
  }

  // src/player/vod/manifest.js
  //! src/player/vod/manifest.js · 用已经探测成功的媒体分片生成本次播放的 DASH 清单。
  var escapeXml = (str) => String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  var parseMimeCodec = (mimeCodec, fallbackMime) => {
    const raw = String(mimeCodec || fallbackMime || "video/mp4");
    const [mimePart, ...rest] = raw.split(";");
    const mimeType = mimePart.trim() || fallbackMime;
    const codecMatch = rest.join(";").match(/codecs\s*=\s*["']?([^"';]+)["']?/i);
    return {
      mimeType,
      codecs: codecMatch ? codecMatch[1].trim() : ""
    };
  };
  function buildManifest(streamData, vSeg, aSeg) {
    const { videoTrack: vTrack, audioTrack: aTrack } = streamData;
    const vUrl = vSeg.url;
    const aUrl = aSeg ? aSeg.url : "";
    const durSec = Math.max(1, Number(streamData.duration) || 1);
    const vMeta = parseMimeCodec(vTrack.mimeCodec, "video/mp4");
    const vBandwidth = Number(vTrack.bandwidth) || 25e5;
    const vWidth = Number(vTrack.width) || 1920;
    const vHeight = Number(vTrack.height) || 1080;
    const vFps = escapeXml(vTrack.frameRate || "30");
    const vSegXml = vSeg.indexRange && vSeg.initRange ? `<SegmentBase indexRange="${escapeXml(vSeg.indexRange)}" indexRangeExact="true"><Initialization range="${escapeXml(vSeg.initRange)}"/></SegmentBase>` : vSeg.initRange ? `<SegmentBase><Initialization range="${escapeXml(vSeg.initRange)}"/></SegmentBase>` : "";
    let audioSetXml = "";
    if (aTrack && aUrl) {
      const aMeta = parseMimeCodec(aTrack.mimeCodec, "audio/mp4");
      const aBandwidth = Number(aTrack.bandwidth) || 128e3;
      const aSegXml = aSeg && aSeg.indexRange && aSeg.initRange ? `<SegmentBase indexRange="${escapeXml(aSeg.indexRange)}" indexRangeExact="true"><Initialization range="${escapeXml(aSeg.initRange)}"/></SegmentBase>` : aSeg && aSeg.initRange ? `<SegmentBase><Initialization range="${escapeXml(aSeg.initRange)}"/></SegmentBase>` : "";
      audioSetXml = `
<AdaptationSet id="1" contentType="audio" mimeType="${escapeXml(aMeta.mimeType)}" ${aMeta.codecs ? `codecs="${escapeXml(aMeta.codecs)}"` : ""} subsegmentAlignment="true" startWithSAP="1">
  <Representation id="a0" bandwidth="${aBandwidth}">
    <BaseURL>${escapeXml(aUrl)}</BaseURL>
    ${aSegXml}
  </Representation>
</AdaptationSet>`;
    }
    const mpdXml = `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" type="static" mediaPresentationDuration="PT${durSec.toFixed(3)}S" minBufferTime="PT2S">
  <Period id="0" start="PT0S">
<AdaptationSet id="0" contentType="video" mimeType="${escapeXml(vMeta.mimeType)}" ${vMeta.codecs ? `codecs="${escapeXml(vMeta.codecs)}"` : ""} subsegmentAlignment="true" startWithSAP="1">
  <Representation id="v0" bandwidth="${vBandwidth}" width="${vWidth}" height="${vHeight}" frameRate="${vFps}">
    <BaseURL>${escapeXml(vUrl)}</BaseURL>
    ${vSegXml}
  </Representation>
</AdaptationSet>${audioSetXml}
  </Period>
</MPD>`;
    return { mpdXml, durSec };
  }

  // src/player/vod/timeline.js
  //! src/player/vod/timeline.js · 进度存储与时间轴。初始化就能保存，分片就绪后再绑定媒体回调。
  function prepareTimeline({ runtime, vod, streamData, storage, subOverlay, playBtn, resumeTimeSec }) {
    const { video: videoEl, seekEl, timeLabel } = runtime;
    const { loadVodProgressSec, upsertVodHistory, saveVodProgressSec } = storage;
    const savedSec = loadVodProgressSec(vod, streamData);
    upsertVodHistory(vod, streamData, savedSec, Number(streamData?.duration) || 0);
    const effectiveResumeSec = resumeTimeSec > 0 && Number.isFinite(resumeTimeSec) ? resumeTimeSec : savedSec;
    let lastProgressSaveAt = 0;
    runtime.flushProgress = () => {
      const cur = Number(videoEl?.currentTime) || 0;
      const dur = Number.isFinite(videoEl?.duration) && videoEl.duration > 0 ? videoEl.duration : Number(streamData?.duration) || 0;
      if (cur > 0) {
        saveVodProgressSec(vod, streamData, cur, dur);
      }
    };
    function bindTimeline() {
      runtime.streamData = streamData;
      videoEl.ontimeupdate = () => {
        const cur = videoEl.currentTime || 0;
        const dur = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : streamData.duration;
        if (seekEl && dur > 0 && !seekEl.dataset.dragging && !videoEl.seeking) {
          seekEl.value = String(Math.min(1e3, Math.round(cur / dur * 1e3)));
        }
        if (timeLabel) {
          timeLabel.textContent = `${formatDurationSec(cur)} / ${formatDurationSec(dur)}`;
        }
        if (!videoEl.paused && cur > 3) {
          const now = Date.now();
          if (now - lastProgressSaveAt >= 3e3) {
            lastProgressSaveAt = now;
            saveVodProgressSec(vod, streamData, cur, dur);
          }
        }
        if (subOverlay) {
          if (!runtime.subtitlesEnabled || runtime.cues.length === 0) {
            subOverlay.style.display = "none";
          } else {
            const cue = runtime.cues.find((c) => cur >= c.from && cur <= c.to);
            if (cue && cue.content) {
              subOverlay.textContent = cue.content;
              subOverlay.style.display = "block";
            } else {
              subOverlay.style.display = "none";
            }
          }
        }
      };
      videoEl.onplay = () => {
        if (playBtn) playBtn.textContent = "⏸";
      };
      videoEl.onpause = () => {
        if (playBtn) playBtn.textContent = "▶";
        runtime.flushProgress?.();
      };
    }
    return { effectiveResumeSec, bindTimeline };
  }

  // src/player/vod/options.js
  //! src/player/vod/options.js · 按本次解析结果填充画质、倍速和字幕选择。
  var VOD_QN_LABELS = {
    120: "4K",
    116: "1080P60",
    112: "1080P高码",
    80: "1080P",
    74: "720P60",
    64: "720P",
    32: "480P",
    16: "360P"
  };
  var VOD_SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  function configureVod({ state, runtime, streamData, showToast, saveState, vodTile, subOverlay }) {
    const videoEl = runtime.video;
    const qnSel = vodTile.querySelector(".bw-vod-qn");
    const speedSel = vodTile.querySelector(".bw-vod-speed");
    const ccSel = vodTile.querySelector(".bw-vod-cc");
    runtime.ccSel = ccSel;
    if (qnSel) {
      qnSel.innerHTML = streamData.acceptQuality.map(
        (q) => `<option value="${q}" ${Number(q) === streamData.currentQn ? "selected" : ""}>${VOD_QN_LABELS[q] || `${q}P`}</option>`
      ).join("");
    }
    const initSpeed = Number(state.vodSpeed || 1);
    if (speedSel) {
      speedSel.innerHTML = VOD_SPEED_OPTIONS.map(
        (sp) => `<option value="${sp}" ${sp === initSpeed ? "selected" : ""}>${sp.toFixed(sp % 1 === 0 ? 1 : 2)}x</option>`
      ).join("");
    }
    videoEl.playbackRate = initSpeed;
    if (ccSel) {
      if (streamData.subtitleTracks.length === 0) {
        ccSel.innerHTML = `<option value="off">无CC字幕</option>`;
      } else {
        const matchedIdx = state.vodSubtitleLan ? streamData.subtitleTracks.findIndex(
          (t) => t.lan === state.vodSubtitleLan
        ) : -1;
        const activeSubIdx = matchedIdx >= 0 ? matchedIdx : 0;
        ccSel.innerHTML = [
          `<option value="off" ${!runtime.subtitlesEnabled ? "selected" : ""}>关闭字幕</option>`,
          ...streamData.subtitleTracks.map(
            (t, idx) => `<option value="${idx}" ${runtime.subtitlesEnabled && idx === activeSubIdx ? "selected" : ""}>${escapeHtml(t.lanDoc)}</option>`
          )
        ].join("");
        if (runtime.subtitlesEnabled) {
          fetchSubtitleCueBody(streamData.subtitleTracks[activeSubIdx].url).then((cues) => {
            if (!runtime.aborted) runtime.cues = cues;
          }).catch(() => {
          });
        }
        ccSel.onchange = async () => {
          if (ccSel.value === "off") {
            runtime.subtitlesEnabled = false;
            state.vodSubtitleEnabled = false;
            if (subOverlay) subOverlay.style.display = "none";
          } else {
            runtime.subtitlesEnabled = true;
            state.vodSubtitleEnabled = true;
            const track = streamData.subtitleTracks[Number(ccSel.value)];
            if (track) {
              state.vodSubtitleLan = track.lan || "";
              try {
                const cues = await fetchSubtitleCueBody(track.url);
                if (runtime.aborted) return;
                runtime.cues = cues;
              } catch (_) {
                if (runtime.aborted) return;
                showToast("字幕加载失败", true);
              }
            }
          }
          saveState();
        };
      }
    }
  }

  // src/player/vod/mp4.js
  //! src/player/vod/mp4.js · 缺少索引时的原生 MP4 降级。已绑定音频链的媒体需改用嵌入播放。
  function playMp4({
    state,
    runtime,
    vodTile,
    tipEl,
    subTipEl,
    mp4Urls,
    effectiveResumeSec,
    applyRoomAudioState,
    updateVodTileVisual,
    showPlaybackError
  }) {
    const videoEl = runtime.video;
    if (videoEl._bwAudioChain) {
      showPlaybackError("当前视频需降级 MP4 播放，但该窗口已启用混音链，直接播放会导致静音", "");
      return;
    }
    let urlIdx = 0;
    videoEl.onerror = () => {
      urlIdx += 1;
      if (runtime.aborted) return;
      if (urlIdx < mp4Urls.length) {
        videoEl.src = mp4Urls[urlIdx];
        videoEl.load();
      } else {
        showPlaybackError("原生 MP4 降级流加载失败（可能是防盗链限制）", "重试");
      }
    };
    videoEl.onloadedmetadata = () => {
      if (runtime.aborted) return;
      const dur = Number(videoEl.duration || 0);
      if (effectiveResumeSec > 0 && effectiveResumeSec < dur - 1) {
        videoEl.currentTime = effectiveResumeSec;
      }
      applyRoomAudioState(VOD_SLOT_ID);
      videoEl.play().catch((err) => {
        if (runtime.aborted) return;
        if (err?.name === "NotAllowedError" && tipEl && subTipEl) {
          tipEl.style.display = "flex";
          subTipEl.textContent = "点击页面任意处恢复播放";
        }
      });
      if (tipEl && !state.vodAudioOnly) {
        tipEl.style.display = "none";
      } else if (vodTile) {
        updateVodTileVisual(vodTile);
      }
    };
    videoEl.src = mp4Urls[0];
    videoEl.playbackRate = Number(state.vodSpeed || 1);
  }

  // src/player/vod/playback.js
  //! src/player/vod/playback.js · 主站播放流程。页面只安装一次键盘和分片处理，每次加载拥有独立实例。
  function createVodPlayback({
    state,
    vodSlot,
    storage,
    pageTimers,
    saveState,
    showToast,
    syncGridSlots,
    applyRoomAudioState,
    fetchVodDashAndSubtitles,
    fetchVodMp4FallbackUrls,
    destroyVodPlayerRuntime,
    updateVodTileVisual
  }) {
    const { probeMp4SegmentBaseWithFallback, scanTailSidxRange } = createSegments(gmFetchBuffer);
    const activeVodUrls = /* @__PURE__ */ new Set();
    let installed = false;
    return async function startVodDashPlayback(vodTile, vod, resumeTimeSec = 0) {
      const videoEl = vodTile.querySelector(".bw-vod-video");
      destroyVodPlayerRuntime(videoEl);
      const tipEl = vodTile.querySelector(".bw-vod-tip");
      const subTipEl = tipEl?.querySelector(".bw-tip-box");
      const subOverlay = vodTile.querySelector(".bw-vod-subtitle");
      const seekEl = vodTile.querySelector(".bw-vod-seek");
      const timeLabel = vodTile.querySelector(".bw-vod-time");
      const playBtn = vodTile.querySelector(".bw-vod-playbtn");
      const runtime = {
        aborted: false,
        activeVodUrls,
        video: videoEl,
        seekEl,
        timeLabel,
        mediaSource: null,
        objectUrl: "",
        dashPlayer: null,
        cues: [],
        subtitlesEnabled: Boolean(state.vodSubtitleEnabled),
        hasWebAudio: false,
        _pendingSeekTarget: null,
        _pendingSeekAt: 0
      };
      vodSlot.current = runtime;
      if (tipEl && subTipEl) {
        tipEl.style.display = "flex";
        subTipEl.textContent = "正在解析主站视频流与 CC 字幕…";
      }
      if (!installed) {
        installVodBridge(activeVodUrls);
        bindVodKeys({ state, pageTimers, vodSlot });
        installed = true;
      }
      function showPlaybackError(message, retryLabel = "重试直连") {
        if (runtime.aborted || !tipEl || !subTipEl) return;
        tipEl.style.display = "flex";
        subTipEl.innerHTML = `
        <div>${escapeHtml(message)}</div>
        <div style="margin-top:8px;display:flex;gap:6px;justify-content:center;">
          ${retryLabel ? `<button type="button" class="bw-mini-btn" id="bw-vod-retry-dash">${retryLabel}</button>` : ""}
          <button type="button" class="bw-mini-btn active" id="bw-vod-fallback-embed">切换官方嵌入播放器</button>
        </div>`;
        subTipEl.querySelector("#bw-vod-retry-dash")?.addEventListener("click", () => {
          startVodDashPlayback(vodTile, state.activeVod, videoEl.currentTime || 0);
        });
        subTipEl.querySelector("#bw-vod-fallback-embed")?.addEventListener("click", () => {
          state.vodUseEmbed = true;
          saveState();
          syncGridSlots();
        });
      }
      try {
        let dashLib = getPageGlobal("dashjs");
        if (!dashLib || !dashLib.MediaPlayer) {
          dashLib = await loadExternalLib(
            "dashjs",
            "https://cdn.jsdelivr.net/npm/dashjs@4.7.4/dist/dash.all.min.js"
          );
        }
        if (runtime.aborted) return;
        if (!dashLib || !dashLib.MediaPlayer) {
          throw new Error("dash.js 未能正常加载");
        }
        const streamData = await fetchVodDashAndSubtitles(vod, state.vodQn);
        if (runtime.aborted) return;
        const { effectiveResumeSec, bindTimeline } = prepareTimeline({
          runtime,
          vod,
          streamData,
          storage,
          subOverlay,
          playBtn,
          resumeTimeSec
        });
        configureVod({ state, runtime, streamData, showToast, saveState, vodTile, subOverlay });
        if (subTipEl) subTipEl.textContent = "正在探测可用 CDN 与关键帧索引…";
        const vTrack = streamData.videoTrack;
        const aTrack = streamData.audioTrack || null;
        const [vSeg, aSeg] = await Promise.all([
          probeMp4SegmentBaseWithFallback(vTrack),
          aTrack ? probeMp4SegmentBaseWithFallback(aTrack) : Promise.resolve(null)
        ]);
        if (runtime.aborted) return;
        bindTimeline();
        if (vSeg && !vSeg.indexRange) {
          vSeg.indexRange = await scanTailSidxRange(vSeg.url || vSeg.baseUrl || "");
          if (runtime.aborted) return;
        }
        if (aSeg && !aSeg.indexRange) {
          aSeg.indexRange = await scanTailSidxRange(aSeg.url || aSeg.baseUrl || "");
          if (runtime.aborted) return;
        }
        if (!vSeg?.indexRange || aSeg && !aSeg.indexRange) {
          const mp4Urls = await fetchVodMp4FallbackUrls(
            streamData.aid,
            streamData.bvid,
            streamData.cid,
            streamData.currentQn
          );
          if (runtime.aborted) return;
          if (mp4Urls.length > 0) {
            return playMp4({
              state,
              runtime,
              vodTile,
              tipEl,
              subTipEl,
              mp4Urls,
              effectiveResumeSec,
              applyRoomAudioState,
              updateVodTileVisual,
              showPlaybackError
            });
          }
        }
        videoEl.onerror = null;
        videoEl.onloadedmetadata = null;
        activeVodUrls.clear();
        if (vSeg.url) activeVodUrls.add(vSeg.url);
        if (aSeg?.url) activeVodUrls.add(aSeg.url);
        const { mpdXml, durSec } = buildManifest(streamData, vSeg, aSeg);
        const mpdBlob = new Blob([mpdXml], { type: "application/dash+xml" });
        const mpdUrl = URL.createObjectURL(mpdBlob);
        runtime.objectUrl = mpdUrl;
        const player = dashLib.MediaPlayer().create();
        runtime.dashPlayer = player;
        player.updateSettings({
          debug: {
            logLevel: dashLib.Debug.LOG_LEVEL_NONE
          },
          streaming: {
            buffer: {
              fastSwitchEnabled: true,
              bufferTimeAtTopQuality: 20,
              bufferTimeAtTopQualityLongForm: 20,
              longFormContentDurationThreshold: 600,
              bufferToKeep: 15,
              bufferPruningInterval: 5,
              stableBufferTime: 15
            },
            abr: {
              autoSwitchBitrate: {
                video: false,
                audio: false
              }
            }
          }
        });
        player.on(dashLib.MediaPlayer.events.STREAM_INITIALIZED, () => {
          if (runtime.aborted) return;
          videoEl.playbackRate = Number(state.vodSpeed || 1);
          if (effectiveResumeSec > 0 && Number.isFinite(effectiveResumeSec) && effectiveResumeSec < durSec - 1) {
            try {
              player.seek(effectiveResumeSec);
            } catch (_) {
            }
          }
          applyRoomAudioState(VOD_SLOT_ID);
          videoEl.play().catch(() => {
          });
          if (tipEl && !state.vodAudioOnly) {
            tipEl.style.display = "none";
          } else if (vodTile) {
            updateVodTileVisual(vodTile);
          }
        });
        player.on(dashLib.MediaPlayer.events.ERROR, (ev) => {
          if (runtime.aborted) return;
          const msg = ev?.error?.message || (typeof ev?.error === "string" ? ev.error : "DASH 流加载或解码异常");
          showPlaybackError(msg);
        });
        player.initialize(videoEl, mpdUrl, true);
      } catch (err) {
        showPlaybackError(err.message || "直连加载失败");
      }
    };
  }

  // src/player/vod/runtime.js
  //! src/player/vod/runtime.js · 每次播放单独持有进度、解码器和临时地址。换画质时保留原视频的音频链。
  function releaseRuntime(runtime, reuseVideo = null) {
    if (!runtime || runtime.aborted) return;
    if (typeof runtime.flushProgress === "function") {
      try {
        runtime.flushProgress();
      } catch (_) {
      }
    }
    runtime.aborted = true;
    if (runtime.video) {
      runtime.video.onerror = null;
      runtime.video.onloadedmetadata = null;
      runtime.video.ontimeupdate = null;
      runtime.video.onplay = null;
      runtime.video.onpause = null;
    }
    if (runtime.ccSel) runtime.ccSel.onchange = null;
    resetRoomMix(runtime);
    const oldVideo = runtime.video;
    if (oldVideo !== reuseVideo) disconnectAudioChain(oldVideo);
    runtime.activeVodUrls?.clear();
    if (runtime.dashPlayer) {
      try {
        runtime.dashPlayer.reset();
      } catch (_) {
      }
      runtime.dashPlayer = null;
    }
    if (runtime.mediaSource && runtime.mediaSource.readyState === "open") {
      try {
        runtime.mediaSource.endOfStream();
      } catch (_) {
      }
    }
    if (runtime.objectUrl) {
      try {
        URL.revokeObjectURL(runtime.objectUrl);
      } catch (_) {
      }
    }
    if (runtime.video) {
      try {
        runtime.video.pause();
        runtime.video.removeAttribute("src");
        runtime.video.load();
      } catch (_) {
      }
    }
  }
  function createVodCleanup({ vodSlot, pageTimers, audio }) {
    const { syncMixTimer, priorityIds, updateMixer } = audio;
    return function destroyVodPlayerRuntime(reuseVideo = null) {
      vodSlot.cancelSeekDrag?.();
      pageTimers.cancel("seekOsd");
      document.querySelector(".bw-vod-seek-osd")?.remove();
      document.getElementById("bw-vod-seek-preview-box")?.remove();
      if (!vodSlot.current) return;
      releaseRuntime(vodSlot.current, reuseVideo);
      vodSlot.current = null;
      syncMixTimer();
      if (priorityIds().includes(VOD_SLOT_ID)) updateMixer();
    };
  }

  // src/player/vod/seek.js
  //! src/player/vod/seek.js · 进度拖动、预览与扩大点击范围。拖动结束或实例销毁时释放全局监听。
  function bindSeek({ vodSlot, wrapper, seekEl, videoEl, pageTimers }) {
    seekEl?.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      vodSlot.cancelSeekDrag?.();
      seekEl.dataset.dragging = "1";
      seekEl.dataset.pendingRatio = String(Number(seekEl.value) / 1e3);
      const detach = () => {
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
      };
      const finish = () => {
        detach();
        pageTimers.after("seekEnd", 0, vodSlot.cancelSeekDrag);
      };
      vodSlot.cancelSeekDrag = () => {
        detach();
        pageTimers.cancel("seekEnd");
        delete seekEl.dataset.dragging;
        delete seekEl.dataset.pendingRatio;
        vodSlot.cancelSeekDrag = null;
      };
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    });
    seekEl?.addEventListener("input", (e) => {
      e.stopPropagation();
      const ratio = Number(seekEl.value) / 1e3;
      seekEl.dataset.pendingRatio = String(ratio);
      const rt = vodSlot.current;
      const dur = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : rt?.streamData?.duration || 0;
      if (!Number.isFinite(dur) || dur <= 0) return;
      const previewSec = Math.max(0, Math.min(dur, ratio * dur));
      const timeEl = wrapper.querySelector(".bw-vod-time");
      if (timeEl) {
        timeEl.textContent = `${formatDurationSec(previewSec)} / ${formatDurationSec(dur)}`;
      }
    });
    seekEl?.addEventListener("change", async (e) => {
      e.stopPropagation();
      const ratio = seekEl.dataset.pendingRatio !== void 0 ? Number(seekEl.dataset.pendingRatio) : Number(seekEl.value) / 1e3;
      delete seekEl.dataset.dragging;
      delete seekEl.dataset.pendingRatio;
      seekEl.blur();
      const rt = vodSlot.current;
      const dur = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : rt?.streamData?.duration || 0;
      if (!rt || rt.aborted || !Number.isFinite(dur) || dur <= 0) return;
      const targetTime = Math.max(0, Math.min(dur - 0.5, ratio * dur));
      rt._pendingSeekTarget = targetTime;
      rt._pendingSeekAt = Date.now();
      if (rt.dashPlayer && typeof rt.dashPlayer.seek === "function") {
        rt.dashPlayer.seek(targetTime);
      } else {
        videoEl.currentTime = targetTime;
      }
      await videoEl.play().catch(() => {
      });
    });
    if (seekEl && videoEl) {
      const seekHitArea = document.createElement("div");
      seekHitArea.style.cssText = "flex:1;min-width:60px;height:18px;display:flex;align-items:center;cursor:pointer;";
      seekEl.parentNode.insertBefore(seekHitArea, seekEl);
      seekHitArea.appendChild(seekEl);
      seekEl.style.width = "100%";
      document.getElementById("bw-vod-seek-preview-box")?.remove();
      const seekPreviewBox = document.createElement("div");
      seekPreviewBox.id = "bw-vod-seek-preview-box";
      seekPreviewBox.style.cssText = "position:fixed;transform:translate(-50%,-100%);padding:3px 8px;border-radius:4px;background:#11151f;border:1px solid #4ea8de;color:#fff;font-size:12px;font-weight:700;pointer-events:none;display:none;z-index:2147483647;";
      document.body.appendChild(seekPreviewBox);
      const getDur = () => Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : vodSlot.current?.streamData?.duration || 0;
      const updatePreview = (clientX) => {
        const host = document.fullscreenElement || document.body;
        if (seekPreviewBox.parentNode !== host) {
          host.appendChild(seekPreviewBox);
        }
        const r = seekEl.getBoundingClientRect();
        const dur = getDur();
        if (dur <= 0 || r.width <= 0) {
          seekPreviewBox.style.display = "none";
          return;
        }
        const ratio = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
        seekPreviewBox.textContent = formatDurationSec(
          Math.floor(ratio * dur)
        );
        seekPreviewBox.style.left = `${Math.max(28, Math.min(window.innerWidth - 28, clientX))}px`;
        seekPreviewBox.style.top = `${r.top - 8}px`;
        seekPreviewBox.style.display = "block";
      };
      seekHitArea.addEventListener(
        "pointermove",
        (e) => updatePreview(e.clientX),
        { passive: true }
      );
      seekHitArea.addEventListener(
        "mousemove",
        (e) => updatePreview(e.clientX),
        { passive: true }
      );
      seekHitArea.addEventListener("pointerleave", () => {
        seekPreviewBox.style.display = "none";
      });
      seekHitArea.addEventListener("mouseleave", () => {
        seekPreviewBox.style.display = "none";
      });
      seekHitArea.addEventListener("pointerdown", (e) => {
        if (e.target !== seekHitArea) return;
        e.stopPropagation();
        const r = seekEl.getBoundingClientRect();
        const dur = getDur();
        if (dur <= 0 || r.width <= 0) return;
        const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
        seekEl.value = String(Math.round(ratio * 1e3));
        seekEl.dispatchEvent(new Event("input", { bubbles: true }));
        seekEl.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }
  }

  // src/player/vod/tile.js
  //! src/player/vod/tile.js · 原生视频与官方嵌入复用画面控制。嵌入视频自行管理播放和音量。
  function createVodTile({
    state,
    sources,
    audio,
    pageTimers,
    saveState,
    renderSidebarContent,
    syncGridSlots,
    setMainSlot,
    toggleVodAudioOnly,
    startVodDashPlayback,
    destroyVodPlayerRuntime,
    closeVodSideBySide
  }) {
    const { getAudioPref, vodSlot } = sources;
    const { updateMixer, priorityIds, applyRoomAudioState } = audio;
    function createVodTileWrapper(vod) {
      const wrapper = document.createElement("div");
      wrapper.className = "bw-tile bw-vod-tile";
      wrapper.dataset.vodTile = "1";
      const watchUrl = vod.bvid ? `https://www.bilibili.com/video/${encodeURIComponent(vod.bvid)}/` : `https://www.bilibili.com/video/av${Number(vod.aid)}/`;
      if (state.vodUseEmbed) {
        const params = new URLSearchParams({
          is_outside: "true",
          autoplay: "1",
          muted: "0",
          p: String(vod.page || 1)
        });
        if (vod.bvid) params.set("bvid", vod.bvid);
        else if (vod.aid) params.set("aid", String(vod.aid));
        const embedSrc = `https://player.bilibili.com/player.html?${params.toString()}`;
        wrapper.innerHTML = `
      <iframe
        class="bw-vod-iframe"
        src="${escapeHtml(embedSrc)}"
        scrolling="no"
        border="0"
        frameborder="no"
        framespacing="0"
        allowfullscreen="true"
        allow="autoplay; fullscreen; picture-in-picture"
      ></iframe>
      <div class="bw-tile-tip bw-vod-tip" style="display:none;"><div class="bw-tip-box"></div></div>
      <div class="bw-tile-hud">
        <div class="bw-tile-top">
          <div class="bw-tile-meta">
            <button type="button" class="bw-hud-btn bw-btn-vod-main" title="设为主看大屏">★ 主屏</button>
            <span class="bw-badge-vod">主站视频 · 嵌入</span>
            <span class="bw-tile-title" title="${escapeHtml(vod.title)}">${escapeHtml(vod.title)}</span>
          </div>
          <div class="bw-tile-actions">
            <button type="button" class="bw-hud-btn bw-btn-vod-mode" title="切回原生播放器（支持自定义倍速/CC字幕）">原生</button>
            <button type="button" class="bw-hud-btn bw-btn-vod-audio" title="切换纯音频/画面">纯音频</button>
            <a class="bw-hud-btn bw-vod-link" href="${escapeHtml(watchUrl)}" target="_blank" rel="noopener">主站 ↗</a>
            <button type="button" class="bw-hud-btn danger bw-btn-vod-close" title="关闭视频同屏">✕</button>
          </div>
        </div>
      </div>
    `;
      } else {
        wrapper.innerHTML = `
      <video class="bw-vod-video" playsinline autoplay></video>
      <div class="bw-vod-subtitle" style="display:none;"></div>
      <div class="bw-tile-tip bw-vod-tip" style="display:none;"><div class="bw-tip-box"></div></div>
      <div class="bw-tile-hud">
        <div class="bw-tile-top">
          <div class="bw-tile-meta">
            <button type="button" class="bw-hud-btn bw-btn-vod-main" title="设为主看大屏">★ 主屏</button>
            <span class="bw-badge-vod">主站视频</span>
            <span class="bw-tile-title" title="${escapeHtml(vod.title)}">${escapeHtml(vod.title)}</span>
            <span class="bw-tile-up">${escapeHtml(vod.author)}</span>
          </div>
          <div class="bw-tile-actions">
            <select class="bw-hud-select bw-vod-qn" title="切换视频画质"></select>
            <select class="bw-hud-select bw-vod-speed" title="播放倍速"></select>
            <select class="bw-hud-select bw-vod-cc" title="CC字幕开关与语言"></select>
            <button type="button" class="bw-hud-btn bw-btn-vod-audio" title="切换纯音频/画面">纯音频</button>
            <button type="button" class="bw-hud-btn bw-btn-vod-mode" title="切换官方嵌入播放器">嵌入</button>
            <a class="bw-hud-btn bw-vod-link" href="${escapeHtml(watchUrl)}" target="_blank" rel="noopener">主站 ↗</a>
            <button type="button" class="bw-hud-btn danger bw-btn-vod-close" title="关闭视频同屏">✕</button>
          </div>
        </div>
        <div class="bw-vod-bottom">
          <button type="button" class="bw-hud-btn bw-vod-playbtn" title="播放/暂停">⏸</button>
          <input type="range" class="bw-vod-seek" min="0" max="1000" value="0" />
          <span class="bw-vod-time">0:00 / 0:00</span>
          <button type="button" class="bw-hud-btn bw-vod-mutebtn" title="静音/取消静音">🔊</button>
        </div>
      </div>
    `;
        const videoEl = wrapper.querySelector(".bw-vod-video");
        const qnSel = wrapper.querySelector(".bw-vod-qn");
        const speedSel = wrapper.querySelector(".bw-vod-speed");
        const playBtn = wrapper.querySelector(".bw-vod-playbtn");
        const seekEl = wrapper.querySelector(".bw-vod-seek");
        const muteBtn = wrapper.querySelector(".bw-vod-mutebtn");
        if (muteBtn) muteBtn.textContent = getAudioPref(VOD_SLOT_ID).muted ? "🔇" : "🔊";
        videoEl.addEventListener("loadedmetadata", () => {
          if (vodSlot.current?.video === videoEl) applyRoomAudioState(VOD_SLOT_ID);
        });
        for (const event of ["pause", "ended", "seeking"]) {
          videoEl.addEventListener(event, () => {
            if (vodSlot.current?.video === videoEl && priorityIds().includes(VOD_SLOT_ID)) updateMixer();
          });
        }
        videoEl.addEventListener("click", () => {
          if (videoEl.paused) videoEl.play().catch(() => {
          });
          else videoEl.pause();
        });
        playBtn?.addEventListener("click", (e) => {
          e.stopPropagation();
          if (videoEl.paused) videoEl.play().catch(() => {
          });
          else videoEl.pause();
        });
        qnSel?.addEventListener("change", (e) => {
          e.stopPropagation();
          state.vodQn = Number(qnSel.value);
          saveState();
          const curPos = videoEl.currentTime || 0;
          startVodDashPlayback(wrapper, state.activeVod, curPos);
        });
        speedSel?.addEventListener("change", (e) => {
          e.stopPropagation();
          const sp = Number(speedSel.value || 1);
          state.vodSpeed = sp;
          videoEl.playbackRate = sp;
          saveState();
        });
        bindSeek({ vodSlot, wrapper, seekEl, videoEl, pageTimers });
        muteBtn?.addEventListener("click", (e) => {
          e.stopPropagation();
          const pref = getAudioPref(VOD_SLOT_ID);
          pref.muted = !pref.muted;
          saveState();
          applyRoomAudioState(VOD_SLOT_ID);
          muteBtn.textContent = pref.muted ? "🔇" : "🔊";
          if (state.activeTab === "mixer") renderSidebarContent();
        });
        startVodDashPlayback(wrapper, vod, 0);
      }
      wrapper.querySelector(".bw-btn-vod-main")?.addEventListener("click", (e) => {
        e.stopPropagation();
        setMainSlot(VOD_SLOT_ID, true);
      });
      wrapper.querySelector(".bw-btn-vod-audio")?.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleVodAudioOnly();
      });
      wrapper.querySelector(".bw-btn-vod-mode")?.addEventListener("click", (e) => {
        e.stopPropagation();
        destroyVodPlayerRuntime();
        state.vodUseEmbed = !state.vodUseEmbed;
        saveState();
        syncGridSlots();
      });
      wrapper.querySelector(".bw-btn-vod-close")?.addEventListener("click", (e) => {
        e.stopPropagation();
        closeVodSideBySide();
      });
      return wrapper;
    }
    function updateVodTileVisual(vodTile) {
      if (!vodTile || !state.activeVod) return;
      const ao = Boolean(state.vodAudioOnly);
      const btnAudio = vodTile.querySelector(".bw-btn-vod-audio");
      if (btnAudio) {
        btnAudio.classList.toggle("active", ao);
        btnAudio.textContent = ao ? "恢复画面" : "纯音频";
      }
      const tipEl = vodTile.querySelector(".bw-vod-tip");
      const subEl = tipEl?.querySelector(".bw-tip-box");
      if (tipEl && subEl) {
        if (ao) {
          tipEl.style.display = "flex";
          subEl.textContent = `🎧 纯音频后台播放中 · ${state.activeVod.title}`;
        } else if (!vodSlot.current || vodSlot.current.video?.readyState >= 2 || state.vodUseEmbed) {
          tipEl.style.display = "none";
        }
      }
    }
    return { createVodTileWrapper, updateVodTileVisual };
  }

  // src/player/vod/index.js
  //! src/player/vod/index.js · 打开、切集、切换纯音频与关闭。合集缓存与快捷控共用。
  function createVodPlayer({
    state,
    sources,
    audio,
    focus,
    storage,
    videoApi,
    collection,
    pageTimers,
    saveState,
    showToast,
    renderSidebarContent,
    syncGridSlots,
    setMainSlot
  }) {
    const { vodSlot, hasActiveVod } = sources;
    const { syncMixTimer, applyRoomAudioState } = audio;
    const { vodDetailCache, fetchVodViewRaw, fetchVodDashAndSubtitles, fetchVodMp4FallbackUrls } = videoApi;
    const destroyVodPlayerRuntime = createVodCleanup({ vodSlot, pageTimers, audio });
    const { createVodTileWrapper, updateVodTileVisual } = createVodTile({
      state,
      sources,
      audio,
      pageTimers,
      saveState,
      renderSidebarContent,
      syncGridSlots,
      setMainSlot,
      toggleVodAudioOnly,
      startVodDashPlayback: (...args) => startVodDashPlayback(...args),
      destroyVodPlayerRuntime,
      closeVodSideBySide
    });
    const startVodDashPlayback = createVodPlayback({
      state,
      vodSlot,
      storage,
      pageTimers,
      saveState,
      showToast,
      syncGridSlots,
      applyRoomAudioState,
      fetchVodDashAndSubtitles,
      fetchVodMp4FallbackUrls,
      destroyVodPlayerRuntime,
      updateVodTileVisual
    });
    function toggleVodAudioOnly() {
      state.vodAudioOnly = !state.vodAudioOnly;
      saveState();
      syncGridSlots();
      if (state.activeTab === "layout" || state.activeTab === "mixer" || state.activeTab === "rooms" && state.roomSubTab === "quick") {
        renderSidebarContent();
      }
    }
    async function ensureActiveVodCollectionLoaded() {
      if (!hasActiveVod()) return;
      const key = getVodCacheKey(state.activeVod);
      if (!key || vodDetailCache.has(key) || collection.loadingKey === key)
        return;
      collection.loadingKey = key;
      try {
        const d = await fetchVodViewRaw(state.activeVod);
        const parsed = parseCollectionFromViewData(d);
        vodDetailCache.set(key, parsed);
        if (parsed) {
          collection.section = parsed.defaultSectionIdx || 0;
        }
      } catch (_) {
        vodDetailCache.set(key, null);
      } finally {
        if (collection.loadingKey === key) {
          collection.loadingKey = "";
        }
        if (state.activeTab === "rooms" && state.roomSubTab === "quick" && state.quickSubTab === "vod") {
          renderSidebarContent();
        }
      }
    }
    function playVodSideBySide(vod, options = {}) {
      if (!vod || !vod.bvid && !vod.aid) return;
      const prevKey = getVodCacheKey(state.activeVod);
      const nextVod = {
        bvid: vod.bvid || "",
        aid: Number(vod.aid || 0),
        cid: Number(vod.cid || 0),
        title: vod.title || vod.bvid || `av${vod.aid}`,
        partTitle: vod.partTitle || "",
        totalPages: Number(vod.totalPages || 1),
        author: vod.author || state.activeVod?.author || "",
        pic: vod.pic || vod.cover || state.activeVod?.pic || "",
        page: Number(vod.page || 1)
      };
      const nextKey = getVodCacheKey(nextVod);
      state.activeVod = nextVod;
      if (prevKey !== nextKey && !options.keepSectionIdx) {
        const cached = vodDetailCache.get(nextKey);
        collection.section = cached ? cached.defaultSectionIdx || 0 : 0;
      }
      saveState();
      syncGridSlots();
      if (state.activeTab === "layout" || state.activeTab === "rooms" && state.roomSubTab === "quick") {
        renderSidebarContent();
      }
      ensureActiveVodCollectionLoaded();
      if (!options.silentToast) {
        showToast(`已同屏打开主站视频：${state.activeVod.title}`);
      }
    }
    function closeVodSideBySide() {
      if (focus.audioFocus === VOD_SLOT_ID) focus.audioFocus = null;
      destroyVodPlayerRuntime();
      document.getElementById("bw-vod-seek-preview-box")?.remove();
      state.activeVod = null;
      if (state.priorityRoom === VOD_SLOT_ID) {
        state.priorityRoom = "";
        syncMixTimer();
      }
      state.vodAudioOnly = false;
      collection.section = 0;
      if (state.mainRoomId === VOD_SLOT_ID) {
        state.mainRoomId = null;
        state.layoutPreset = "auto";
        state.layoutSubTab = "equal";
      }
      saveState();
      syncGridSlots();
      if (state.activeTab === "layout" || state.activeTab === "rooms" && state.roomSubTab === "quick") {
        renderSidebarContent();
      }
    }
    return {
      ensureActiveVodCollectionLoaded,
      playVodSideBySide,
      closeVodSideBySide,
      toggleVodAudioOnly,
      destroyVodPlayerRuntime,
      createVodTileWrapper,
      updateVodTileVisual,
      startVodDashPlayback
    };
  }

  // src/audio/bus.js
  //! src/audio/bus.js · 所有可处理的媒体共用一条总线，限幅开关只改变总线内部的连接。
  function createBus(state) {
    let mixBus = null;
    function getMixBus(ctx) {
      if (mixBus) return mixBus;
      const input = ctx.createGain();
      const output = ctx.createGain();
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -4;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 1e-3;
      limiter.release.value = 0.12;
      const ceiling = 10 ** (-1 / 20);
      const guard = ctx.createWaveShaper();
      guard.curve = Float32Array.from({ length: 4097 }, (_, i) => {
        const x = i / 2048 - 1;
        const knee = 0.75;
        if (Math.abs(x) <= knee) return x;
        return Math.sign(x) * (knee + (ceiling - knee) * Math.tanh((Math.abs(x) - knee) / (ceiling - knee)));
      });
      limiter.connect(guard).connect(output);
      output.connect(ctx.destination);
      mixBus = { input, output, limiter };
      routeMixBus();
      return mixBus;
    }
    function routeMixBus() {
      if (!mixBus || mixBus.enabled === state.busLimit) return;
      mixBus.input.disconnect();
      mixBus.input.connect(state.busLimit ? mixBus.limiter : mixBus.output);
      mixBus.enabled = state.busLimit;
    }
    return { getMixBus, routeMixBus, currentBus: () => mixBus };
  }

  // src/audio/mixer.js
  function isMixPlaying(video, pref) {
    return !pref.muted && pref.volume > 0 && !video.paused && !video.ended && !video.seeking && !video.muted && video.readyState >= 2;
  }
  //! src/audio/mixer.js · 优先级、自动均衡和避让。每次计算读取当前的播放实例。
  function createMixer({ state, sources, focus, pageTimers, currentContext }) {
    const { mixSources, activeInstances, vodSlot, getAudioPref, isRoomAudioOnly } = sources;
    const director = state.director;
    function priorityIds() {
      const mode = state.priorityRoom;
      const mains = director.mode ? director.mains : [mixKey(state.mainRoomId)];
      if (mode === "all") return mains;
      if (mode === "focus") return [focus.audioFocus ?? Number(state.focusedRoomId)];
      if (mode === "multi") return state.priorityIds;
      if (String(mode).startsWith("slot:")) return [mains[Number(mode.slice(5))]];
      return [mode === "main" ? mains[0] : mixKey(mode)];
    }
    function isDuckExempt(id) {
      const mode = getAudioPref(id).duckMode;
      if (mode === "exempt") return true;
      if (mode === "normal") return false;
      return state.audioOnlyExempt && isRoomAudioOnly(id);
    }
    function updateMixer() {
      const audioCtx = currentContext();
      if (audioCtx?.state !== "running") return;
      const priority = priorityIds();
      const now = audioCtx.currentTime;
      let duck = false;
      for (const [rid, inst] of mixSources()) {
        if (!inst.autoGain) continue;
        if (!priority.includes(rid)) inst.holdUntil = 0;
        const pref = getAudioPref(rid);
        const balance = state.autoLevel && !pref.skipLevel;
        const playing = isMixPlaying(inst.video, pref);
        if (!playing || !balance && !priority.includes(rid)) {
          if (inst.mixTap) {
            inst.mixTap.close();
            inst.mixTap = null;
            inst.holdUntil = 0;
            if (!playing) resetLevel(inst);
          }
          continue;
        }
        if (!inst.mixTap) inst.mixTap = createLevelTap(inst.gainNode);
        const db = inst.mixTap.readDb();
        if (balance && db > -50) {
          const power = 10 ** (db / 10);
          inst.levelPower = inst.levelPower ? inst.levelPower * 0.967 + power * 0.033 : power;
          const delta = state.levelTarget - 10 * Math.log10(inst.levelPower);
          const desired = Math.max(-12, Math.min(12, delta));
          const current = 20 * Math.log10(inst.autoGain.gain.value);
          if (Math.abs(desired - current) > 0.5) setMixDb(inst.autoGain, desired, 0.18, 1.2);
        }
        if (priority.includes(rid)) {
          if (db > -36) inst.holdUntil = now + 0.45;
          duck = duck || now < inst.holdUntil;
        }
      }
      for (const [rid, inst] of mixSources()) {
        if (!inst.duckGain) continue;
        const depth = duck && !priority.includes(rid) && !isDuckExempt(rid) ? state.duckDepth : 0;
        if (inst.duckDepth !== depth) {
          inst.duckDepth = depth;
          setMixDb(inst.duckGain, -depth, 0.04, 0.3);
        }
      }
    }
    function syncMixTimer() {
      const needed = (activeInstances.size || vodSlot.current) && (state.autoLevel || state.priorityRoom);
      if (needed && !pageTimers.has("mix")) pageTimers.every("mix", 100, updateMixer);
      if (!needed && pageTimers.has("mix")) {
        pageTimers.cancel("mix");
        for (const [, inst] of mixSources()) resetRoomMix(inst);
      }
    }
    return { priorityIds, isDuckExempt, updateMixer, syncMixTimer };
  }

  // src/audio/index.js
  //! src/audio/index.js · 首次需要增强时才建立音频上下文。一个媒体元素只连接一次。
  function browserContext() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    return new Ctx();
  }
  function createAudio({ state, sources, focus, pageTimers, createContext = browserContext }) {
    const { activeInstances, mixSource, getAudioPref, isRoomAudioOnly } = sources;
    let audioCtx = null;
    const bus = createBus(state);
    const { getMixBus } = bus;
    const mixer = createMixer({ state, sources, focus, pageTimers, currentContext: () => audioCtx });
    const { priorityIds, updateMixer, syncMixTimer } = mixer;
    function ensureAudioContext() {
      if (!audioCtx) {
        audioCtx = createContext();
        audioCtx.addEventListener("statechange", () => {
          if (audioCtx && audioCtx.state === "running") {
            applyRoomAudioState(VOD_SLOT_ID);
            for (const rid of activeInstances.keys()) {
              applyRoomAudioState(rid);
            }
          }
        });
      }
      if (audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {
        });
      }
      return audioCtx;
    }
    function ensureWebAudioChain(instRecord, pref) {
      if (instRecord.hasWebAudio || !instRecord.video) return;
      const rawSrc = instRecord.video.currentSrc || instRecord.video.src || "";
      if (!rawSrc.startsWith("blob:")) return;
      const ctx = ensureAudioContext();
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {
        });
      }
      if (instRecord.video._bwAudioChain) {
        Object.assign(instRecord, { hasWebAudio: true }, instRecord.video._bwAudioChain);
        syncMixTimer();
        return;
      }
      const sourceNode = ctx.createMediaElementSource(instRecord.video);
      instRecord.video.volume = 1;
      instRecord.video.muted = false;
      const gainNode = ctx.createGain();
      const compressorNode = ctx.createDynamicsCompressor();
      const pannerNode = ctx.createStereoPanner();
      gainNode.gain.value = pref.muted ? 0 : pref.volume;
      compressorNode.threshold.value = -1;
      compressorNode.knee.value = 1;
      compressorNode.ratio.value = 20;
      compressorNode.attack.value = 1e-3;
      compressorNode.release.value = 0.08;
      pannerNode.pan.value = pref.pan;
      const chain = { sourceNode, gainNode, compressorNode, pannerNode };
      const presence = ctx.createBiquadFilter();
      presence.type = "peaking";
      presence.frequency.value = 2600;
      presence.Q.value = 0.75;
      const lowMid = ctx.createBiquadFilter();
      lowMid.type = "peaking";
      lowMid.frequency.value = 300;
      lowMid.Q.value = 0.9;
      chain.presence = presence;
      chain.lowMid = lowMid;
      sourceNode.connect(lowMid).connect(presence).connect(gainNode);
      chain.autoGain = ctx.createGain();
      chain.duckGain = ctx.createGain();
      gainNode.connect(chain.autoGain).connect(compressorNode).connect(chain.duckGain).connect(pannerNode).connect(getMixBus(ctx).input);
      syncMixTimer();
      instRecord.video._bwAudioChain = chain;
      Object.assign(instRecord, { hasWebAudio: true }, chain);
    }
    function applyRoomAudioState(rid) {
      const target = mixSource(rid);
      const pref = getAudioPref(rid);
      if (!target || !target.video) return;
      const processing = pref.volume > 1 || pref.pan !== 0 || pref.voiceDb > 0 || state.autoLevel && !pref.skipLevel;
      const needsWebAudio = target.video._bwAudioChain || processing || state.busLimit || state.priorityRoom || state.activeTab === "mixer" && !state.sidebarCollapsed;
      if (!target.hasWebAudio && needsWebAudio) {
        const ctx = ensureAudioContext();
        if (ctx.state === "running" || target.video._bwAudioChain) {
          ensureWebAudioChain(target, pref);
        }
      }
      if (target.hasWebAudio) {
        if (target.presence) {
          const now = target.presence.context.currentTime;
          target.presence.gain.setTargetAtTime(pref.voiceDb, now, 0.015);
          target.lowMid.gain.setTargetAtTime(-pref.voiceDb / 4, now, 0.015);
          target.compressorNode.threshold.value = processing ? -1 : 0;
          target.compressorNode.ratio.value = processing ? 20 : 1;
        }
        if (target.gainNode)
          target.gainNode.gain.value = pref.muted ? 0 : pref.volume;
        if (target.pannerNode) target.pannerNode.pan.value = pref.pan;
      } else {
        target.video.muted = Boolean(pref.muted);
        target.video.volume = Math.max(0, Math.min(1, Number(pref.volume)));
      }
      if (pref.muted && priorityIds().includes(rid)) updateMixer();
    }
    function unlockAllMedia() {
      if (audioCtx && audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {
        });
      }
      for (const [rid, inst] of activeInstances) {
        if (inst.video && inst.video.paused && (inst.player || inst.hls)) {
          inst.video.play().then(() => {
            if (inst.tipEl && inst.tipEl.dataset.autoplayBlocked === "1") {
              inst.tipEl.style.display = isRoomAudioOnly(rid) ? "flex" : "none";
              inst.tipEl.dataset.autoplayBlocked = "0";
            }
          }).catch(() => {
          });
        }
      }
    }
    return {
      ...mixer,
      currentBus: bus.currentBus,
      routeMixBus: bus.routeMixBus,
      currentTime: () => audioCtx.currentTime,
      ensureAudioContext,
      applyRoomAudioState,
      unlockAllMedia
    };
  }

  // src/ui/notifications.js
  //! src/ui/notifications.js · 页面提醒和系统通知。提示音借用同一个音频上下文，独立于节目总线。
  function createNotifications({
    state,
    pageTimers,
    liveAlertLogs,
    ensureAudioContext,
    showToast,
    renderSidebarContent,
    setMainRoom,
    addWatchingRoom
  }) {
    function playLiveAlertChime() {
      if (!state.notifySound) return;
      try {
        const ctx = ensureAudioContext();
        const now = ctx.currentTime;
        const notes = [1046.5, 1318.5];
        notes.forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "sine";
          osc.frequency.setValueAtTime(freq, now + idx * 0.14);
          gain.gain.setValueAtTime(1e-3, now + idx * 0.14);
          gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.14 + 0.02);
          gain.gain.exponentialRampToValueAtTime(1e-4, now + idx * 0.14 + 0.28);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + idx * 0.14);
          osc.stop(now + idx * 0.14 + 0.3);
        });
      } catch (_) {
      }
    }
    async function requestDesktopNotifyPermission() {
      if (!("Notification" in window)) {
        showToast("当前浏览器不支持系统桌面通知", true);
        return false;
      }
      if (Notification.permission === "granted") return true;
      if (Notification.permission === "denied") {
        showToast("浏览器已拦截通知权限，请在地址栏左侧允许通知", true);
        return false;
      }
      const perm = await Notification.requestPermission();
      return perm === "granted";
    }
    function showInAppLiveBanner(alertObj) {
      let stack = document.getElementById("bw-alert-stack");
      if (!stack) {
        stack = document.createElement("div");
        stack.id = "bw-alert-stack";
        document.body.appendChild(stack);
      }
      stack.classList.toggle("dock-left-side", state.sidebarDock === "right");
      const card = document.createElement("div");
      card.className = "bw-live-alert-card";
      card.innerHTML = `
      <img class="bw-alert-avatar" src="${formatAvatarUrl(alertObj.face)}" alt="" />
      <div class="bw-alert-body">
        <div class="bw-alert-top">
          <span class="bw-badge-live">刚刚开播</span>
          <span class="bw-alert-name">${escapeHtml(alertObj.uname)}</span>
          <span class="bw-alert-time">${formatTimeShort(alertObj.ts)}</span>
        </div>
        <div class="bw-alert-title" title="${escapeHtml(alertObj.title)}">${escapeHtml(alertObj.title || "正在直播")}</div>
        <div class="bw-alert-btns">
          <button type="button" class="bw-mini-btn active" data-alert-watch>立即观看</button>
          <button type="button" class="bw-mini-btn" data-alert-main>★ 主屏打开</button>
          <button type="button" class="bw-mini-btn" data-alert-dismiss>关闭</button>
        </div>
      </div>
    `;
      const closeCard = () => {
        if (card.classList.contains("hiding")) return;
        card.classList.add("hiding");
        pageTimers.after(card, 200, () => card.remove());
      };
      if (!alertObj.room_id) {
        card.querySelector("[data-alert-watch]").remove();
        card.querySelector("[data-alert-main]").remove();
      }
      card.querySelector("[data-alert-watch]")?.addEventListener("click", () => {
        alertObj.read = true;
        updateUnreadAlertBadge();
        addWatchingRoom(alertObj.room_id);
        closeCard();
      });
      card.querySelector("[data-alert-main]")?.addEventListener("click", () => {
        alertObj.read = true;
        updateUnreadAlertBadge();
        setMainRoom(alertObj.room_id, true);
        closeCard();
      });
      card.querySelector("[data-alert-dismiss]").addEventListener("click", () => {
        alertObj.read = true;
        updateUnreadAlertBadge();
        closeCard();
      });
      stack.appendChild(card);
      while (stack.children.length > 4) {
        pageTimers.cancel(stack.firstElementChild);
        stack.firstElementChild.remove();
      }
      pageTimers.after(card, 12e3, closeCard);
      card.addEventListener("mouseenter", () => {
        if (!card.classList.contains("hiding")) pageTimers.cancel(card);
      });
      card.addEventListener("mouseleave", () => {
        if (!card.classList.contains("hiding")) pageTimers.after(card, 5e3, closeCard);
      });
    }
    function triggerLiveStartAlert(roomObj, isTest = false) {
      const rid = Number(roomObj.room_id);
      const alertObj = {
        id: `${Date.now()}_${rid}`,
        room_id: rid,
        uid: Number(roomObj.uid || 0),
        uname: roomObj.uname || `主播 ${rid}`,
        face: roomObj.face || "",
        title: roomObj.title || "开播啦！",
        area_name: roomObj.area_name || "",
        ts: Date.now(),
        read: false
      };
      if (!isTest) {
        liveAlertLogs.unshift(alertObj);
        if (liveAlertLogs.length > 50) liveAlertLogs.pop();
        updateUnreadAlertBadge();
      }
      playLiveAlertChime();
      showInAppLiveBanner(alertObj);
      if (state.notifyDesktop && "Notification" in window && Notification.permission === "granted") {
        try {
          const n = new Notification(`🔴 ${alertObj.uname} 开播了！`, {
            body: alertObj.title || "点击立即加入多画面导播台",
            icon: formatAvatarUrl(alertObj.face, 128),
            tag: `bwatch_live_${rid}`
          });
          n.onclick = () => {
            window.focus();
            alertObj.read = true;
            updateUnreadAlertBadge();
            if (rid) addWatchingRoom(rid);
            n.close();
          };
        } catch (_) {
        }
      }
      if (state.activeTab === "rooms") renderSidebarContent();
    }
    function updateUnreadAlertBadge() {
      const unread = liveAlertLogs.filter((x) => !x.read).length;
      const badge = document.getElementById("bw-nav-alert-badge");
      if (badge) {
        badge.style.display = unread > 0 ? "inline-block" : "none";
        badge.textContent = unread > 9 ? "9+" : String(unread);
      }
    }
    function notifyOffline(msg) {
      showToast(msg);
      if (state.notifySound && typeof playLiveAlertChime === "function") {
        try {
          playLiveAlertChime();
        } catch (_) {
        }
      }
      if (state.notifyDesktop) {
        try {
          if (typeof GM_notification === "function") {
            GM_notification({
              title: "BWatch 下播提醒",
              text: msg,
              timeout: 5e3
            });
          } else if (typeof Notification !== "undefined" && Notification.permission === "granted") {
            new Notification("BWatch 下播提醒", { body: msg });
          }
        } catch (_) {
        }
      }
    }
    return {
      playLiveAlertChime,
      requestDesktopNotifyPermission,
      triggerLiveStartAlert,
      updateUnreadAlertBadge,
      notifyOffline,
      showInAppLiveBanner
    };
  }

  // src/ui/director.js
  //! src/ui/director.js · 排列选择器、缩略图与导播操作面板。
  function createDirectorPanel({
    state,
    focus,
    controls,
    directorBoxes: directorBoxes2,
    paintDirector,
    saveState,
    showToast,
    getVisibleStageItems,
    getRoomDisplayName,
    interruptions,
    scheduleReplacement
  }) {
    const director = state.director;
    const { mainSelected, syncVisible, refreshDirector, toggleMain, swapSlots } = controls;
    function updateLayoutPicker(layout = computeMultiLayout(director, stageSize())) {
      const picker = document.getElementById("bw-layout-picker");
      if (!picker || director.mode !== "multi") return;
      const ids = director.mains;
      const count = ids.length;
      const subs = director.order.length - count;
      const height = layout.actualRatio;
      const panel = picker.closest(".bw-director");
      const slider = panel.querySelector("[data-main-ratio]");
      if (slider) {
        slider.value = layout.requestedRatio ?? layout.actualRatio;
        const actual = layout.actualRatio.toFixed(0) + "%";
        panel.querySelector("[data-ratio-text]").textContent = layout.requestedRatio === null ? "智能 " + actual : layout.requestedRatio + "%" + (layout.requestedRatio === layout.actualRatio ? "" : " · 实际 " + actual);
        panel.querySelector('[data-do="ratio-auto"]').disabled = layout.requestedRatio === null;
      }
      const subInfo = panel.querySelector("[data-sub-info]");
      if (subInfo) subInfo.textContent = layout.subRows + " 行 × " + layout.subColumns + " 列 · 约 " + Math.round(layout.effectiveSubWidth) + " px" + (layout.effectiveSubWidth < layout.targetWidth ? "（空间受限）" : "");
      for (const btn of panel.querySelectorAll("[data-sub-align]"))
        btn.classList.toggle("active", btn.dataset.subAlign === director.subLastRow);
      const pref = mainLayout(director);
      const size = stageSize();
      const autoCols = layoutColumns(count, size, height);
      const cols = layoutColumns(count, size, height, pref);
      const key = [count, subs, autoCols, cols, pref.mode, pref.lastRow].join("/");
      if (picker.dataset.layout === key) return;
      picker.dataset.layout = key;
      const summary = `<div class="bw-d-row"><b>主屏排列</b><span>主屏 ${count} · 副屏 ${subs}</span></div>`;
      if (!count) {
        picker.innerHTML = summary + (subs ? '<div class="bw-hint">当前仅有副屏，可选择画面设为主屏</div>' : "");
        return;
      }
      const choices = [
        ["auto", "自动", autoCols],
        ["horizontal", count === 2 ? "左右" : "横排", count],
        ["vertical", count === 2 ? "上下" : "竖排", 1]
      ];
      for (let n = 2; n < count && n <= 4; n++) choices.push(["custom", n + " 列", n]);
      if (pref.mode === "custom" && cols > 4 && cols < count) choices.push(["custom", cols + " 列", cols]);
      const cards = choices.map(([mode, label, columns]) => {
        const selected = mode === pref.mode && columns === cols;
        const boxes = packSlots(ids, size, 0, 100, { mode: "custom", columns, lastRow: pref.lastRow });
        const cells = Object.values(boxes).map(([x, y, w, h]) => `<i style="left:${x}%;top:${y}%;width:${w}%;height:${h}%"></i>`).join("");
        return `<button type="button" data-arrange="${mode}" data-cols="${columns}" aria-pressed="${selected}" ${count < 2 ? "disabled" : ""}>
        <span aria-hidden="true">${cells}</span>${label}</button>`;
      }).join("");
      const options = ids.map((_, i) => `<option value="${i + 1}" ${cols === i + 1 ? "selected" : ""}>${i + 1} 列</option>`).join("");
      const align = [["stretch", "自动铺满"], ["center", "等大居中"], ["left", "等大靠左"]].map(([value, label]) => `<button type="button" class="bw-mini-btn ${pref.lastRow === value ? "active" : ""}" data-align="${value}">${label}</button>`).join("");
      picker.innerHTML = summary + `<div class="bw-arrangements">${cards}</div>` + (count === 1 ? '<div class="bw-hint">将另一画面设为主屏即可选择排列</div>' : `<label class="bw-d-row">每行列数 <select class="bw-select sm" data-columns>${options}</select>
          <span>${Math.ceil(count / cols)} 行 × ${cols} 列</span></label>
         ${count % cols ? `<div class="bw-d-row">末行 ${align}</div>` : ""}`);
    }
    function setMainLayout(mode, columns, lastRow = mainLayout(director).lastRow) {
      const count = director.mains.length;
      if (director.mode !== "multi" || count < 2) return;
      if (mode === "custom" && columns === 1) mode = "vertical";
      if (mode === "custom" && columns === count) mode = "horizontal";
      director.layoutByCount[count] = { mode, lastRow, columns: mode === "custom" ? columns : void 0 };
      saveState();
      paintDirector(document.getElementById("bw-grid"));
    }
    function renderDirector(container) {
      const d = director;
      if (d.mode) syncVisible(getVisibleStageItems());
      const panel = document.createElement("section");
      panel.className = "bw-director";
      container.prepend(panel);
      const names = { multi: "多主屏", grid: "网格", canvas: "自由画布" };
      const label = (id) => escapeHtml(id === VOD_SLOT_ID ? state.activeVod?.title || "主站视频" : getRoomDisplayName(id));
      const button = (text, key, active = false) => `<button class="bw-mini-btn ${active ? "active" : ""}" data-do="${key}">${text}</button>`;
      panel.innerHTML = `<div class="bw-d-row"><b>导播控制台</b>${d.mode ? button("退出导播", "exit") : ""}</div>
      <div class="bw-d-row">${Object.entries(names).map(([key, text]) => button(text, key, d.mode === key)).join("")}</div>`;
      if (d.mode) {
        const size = stageSize(), layout = d.mode === "multi" ? computeMultiLayout(d, size) : null;
        const boxes = layout?.boxes || directorBoxes2();
        if (d.mode === "multi") panel.innerHTML += '<div id="bw-layout-picker"></div>';
        panel.innerHTML += `<div class="bw-map">${d.order.map((id) => `<button data-thumb="${id}" class="${mainSelected(id) ? "major" : ""}" title="${label(id)}">${d.locked.includes(id) ? "🔒" : mainSelected(id) ? "★ " : ""}${label(id)}</button>`).join("")}</div>
        <div class="bw-hint">拖动或依次点击两个缩略图换位${d.mode === "multi" ? "" : " · 拖动画面右下角调整大小"}</div>
        ${state.sceneSession ? "" : `<div class="bw-d-row">${button("保存布局", "save")}${state.savedDirector ? button("恢复布局", "load") : ""}</div>`}
        ${layout && d.mains.length && d.order.length > d.mains.length ? `<label class="bw-d-row">主屏 <output data-ratio-text></output><input data-main-ratio type="range" min="30" max="90" value="${layout.requestedRatio ?? layout.actualRatio}"></label><div class="bw-d-row">${button("恢复自动", "ratio-auto")}${d.legacyRatio != null ? button("应用旧比例 " + d.legacyRatio + "%", "ratio-legacy") : ""}</div>` : ""}
        ${layout && d.order.length > d.mains.length ? `<label class="bw-d-row">副屏目标宽度 <input data-sub-target type="number" min="1" max="2560" value="${d.subTargetWidth}" style="width:72px"> px</label><div class="bw-hint" data-sub-info></div><div class="bw-d-row">副屏末行 ${[["center", "等大居中"], ["left", "等大靠左"], ["stretch", "自动铺满"]].map(([value, label2]) => `<button class="bw-mini-btn" data-sub-align="${value}">${label2}</button>`).join("")}</div>` : ""}
        ${layout ? "" : button("重新排列", "pack")}
        <div class="bw-d-row">断流<select class="bw-select sm" data-policy>
          <option value="hold">原位重连</option><option value="wait">超时补位</option><option value="now">立即补位</option></select>
          ${d.failover === "wait" ? `<input type="number" min="1" max="3600" value="${d.seconds}" style="width:55px"> 秒` : ""}</div>
        ${focus.zoomSlot ? button("恢复全部画面", "restore") : ""}
        ${d.order.length ? "" : "添加直播间或主站视频后可调度画面"}
        ${[...d.mains, ...d.order.filter((id) => !mainSelected(id))].map((id) => `
          <div class="bw-d-room" data-room-key="${id}">
            <span>${mainSelected(id) ? "★ " + (d.mains.indexOf(id) + 1) : "副"} · ${label(id)}</span>
            <div class="bw-d-row">${button(mainSelected(id) ? "移至副屏" : "设为主屏", "main", mainSelected(id))}
            ${button(d.locked.includes(id) ? "解锁" : "锁定", "lock")}
            ${button(id === focus.zoomSlot ? "恢复" : "放大", "zoom")}
            <select class="bw-select sm" aria-label="交换画面"><option value="">换位</option>
            ${d.order.filter((x) => x !== id).map((x) => `<option value="${x}">${label(x)}</option>`).join("")}</select></div>
          </div>`).join("")}`;
        if (layout) {
          updateLayoutPicker(layout);
          paintLayoutPreview(panel.querySelector(".bw-map"), boxes, size);
        }
        let start;
        for (const thumb of panel.querySelectorAll("[data-thumb]")) {
          const id = mixKey(thumb.dataset.thumb);
          if (!layout) placeSlot(thumb, boxes[id]);
          thumb.onpointerdown = (e) => trackPointer(e, () => {
          }, (ev) => {
            const dest = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-thumb]");
            if (dest && ev.type === "pointerup" && dest !== thumb) swapSlots(id, mixKey(dest.dataset.thumb));
          });
          thumb.onclick = () => {
            if (start && start !== id) return swapSlots(start, id);
            start = start ? null : id;
            thumb.classList.toggle("picked", !!start);
          };
        }
        const slider = panel.querySelector("[data-main-ratio]");
        if (slider) {
          slider.oninput = () => {
            setRequestedRatio(d, Number(slider.value));
            paintDirector(document.getElementById("bw-grid"));
          };
          slider.onchange = refreshDirector;
        }
        panel.querySelector("[data-policy]").value = d.failover;
        panel.onchange = (e) => {
          if (e.target.matches("[data-sub-target]")) {
            const value = Number(e.target.value);
            d.subTargetWidth = Number.isFinite(value) && value >= 1 && value <= 2560 ? Math.round(value) : 320;
            e.target.value = d.subTargetWidth;
            saveState();
            paintDirector(document.getElementById("bw-grid"));
            return;
          }
          if (e.target.matches("[data-columns]")) return setMainLayout("custom", Number(e.target.value));
          if (e.target.closest("[data-room-key]")) return swapSlots(mixKey(e.target.closest("[data-room-key]").dataset.roomKey), mixKey(e.target.value));
          if (e.target.matches("[data-policy]")) d.failover = e.target.value;
          else if (e.target.type === "number") d.seconds = Math.min(3600, Math.max(1, Number(e.target.value)));
          else return;
          for (const [id, entry] of interruptions) scheduleReplacement(id, entry);
          refreshDirector();
        };
      }
      panel.onclick = (e) => {
        const choice = e.target.closest("[data-arrange]");
        if (choice) return setMainLayout(choice.dataset.arrange, Number(choice.dataset.cols));
        if (e.target.dataset.subAlign) {
          d.subLastRow = e.target.dataset.subAlign;
          saveState();
          paintDirector(document.getElementById("bw-grid"));
          return;
        }
        if (e.target.dataset.align) {
          const pref = mainLayout(director);
          return setMainLayout(pref.mode, pref.columns, e.target.dataset.align);
        }
        const action = e.target.dataset.do;
        if (!action) return;
        if (action === "ratio-auto" || action === "ratio-legacy") {
          if (action === "ratio-auto") delete d.ratioByCount[ratioKey(d)];
          else if (d.legacyRatio != null) {
            setRequestedRatio(d, d.legacyRatio);
            d.legacyRatio = null;
          }
          refreshDirector();
          return;
        }
        if (action === "save") {
          state.savedDirector = structuredClone(d);
          showToast("已保存当前布局");
        }
        if (action === "load") {
          const saved = structuredClone(state.savedDirector);
          const count = saved.mains.length;
          const prefs = d.layoutByCount;
          if (saved.mode === "multi" && count > 1) {
            prefs[count] = saved.layoutByCount[count] || { mode: "auto", lastRow: "stretch" };
          }
          Object.assign(d, { subsOnly: false }, saved, { layoutByCount: prefs });
        }
        const id = mixKey(e.target.closest("[data-room-key]")?.dataset.roomKey);
        focus.zoomSlot = action === "zoom" && focus.zoomSlot !== id ? id : null;
        if (names[action]) d.mode = action;
        if (action === "exit") d.mode = "";
        if (action === "main") return toggleMain(id);
        if (action === "lock") {
          d.locked = d.locked.includes(id) ? d.locked.filter((x) => x !== id) : [...d.locked, id];
          if (interruptions.has(id)) scheduleReplacement(id, interruptions.get(id));
        }
        if (action === "pack") d[d.mode] = packSlots(d.order, stageSize());
        refreshDirector();
      };
    }
    return { renderDirector, updateLayoutPicker };
  }

  // src/scenes/session.js
  //! src/scenes/session.js · 进入场景前的原始状态和上一场景各保留一份，历史不嵌套。
  function createSceneSession({ state, model, confirmScene, onExit, refreshScenes, showToast }) {
    const { captureScene, applySceneData, restoreSceneLayout } = model;
    const sceneLibrary = state.scenes;
    const sceneById = (id) => sceneLibrary.find((item) => item.id === id);
    function sceneChanged(item) {
      return JSON.stringify(captureScene(item.fields)) !== JSON.stringify(state.sceneSession?.baseline);
    }
    function switchScene(action, item) {
      const session = state.sceneSession;
      if (action === "exit") {
        const daily = session.origin;
        restoreSceneLayout({ layout: daily.layout, positions: daily.positions }, {});
        state.sceneSession = null;
        onExit();
        refreshScenes();
        return;
      }
      const previous = action === "back" ? session.previous : null;
      const restore = action === "origin";
      const target = restore ? null : previous ? sceneById(previous.id) : item;
      if (!restore && !target) return;
      const data = restore ? session.origin : previous ? previous.data : target.data;
      const strategy = restore || previous || !data.rooms ? "replace" : target.strategy;
      confirmScene(data, strategy, (plan) => {
        const current = captureScene();
        const origin = session?.origin || current;
        const last = session && session.id !== target?.id ? { id: session.id, data: current, baseline: session.baseline } : session?.previous;
        applySceneData(data, plan);
        state.sceneSession = restore ? null : {
          id: target.id,
          origin,
          previous: last || null,
          baseline: previous ? previous.baseline : captureScene(target.fields)
        };
        refreshScenes();
        showToast(restore ? "已恢复进入前状态" : "已应用场景 · " + target.name);
      });
    }
    function storeScene(existing, copy, label, keys, strategy) {
      const data = captureScene(keys);
      if (existing) Object.assign(data, copyFields(existing.data, keys));
      const entry = existing || { id: state.sceneSerial = (state.sceneSerial || 0) + 1 };
      Object.assign(entry, { name: label, fields: keys, strategy, data });
      if (!existing) sceneLibrary.push(entry);
      const session = state.sceneSession;
      if (session && copy) {
        session.previous = { id: session.id, data: captureScene(), baseline: session.baseline };
        session.id = entry.id;
        session.baseline = structuredClone(data);
      } else if (session && existing) {
        for (const ref of [session, session.previous]) {
          if (ref?.id === entry.id) ref.baseline = { ...structuredClone(data), ...copyFields(ref.baseline, keys) };
        }
      }
    }
    function saveChanges(active) {
      active.data = captureScene(active.fields);
      state.sceneSession.baseline = structuredClone(active.data);
    }
    function removeScene(item) {
      if (!item || state.sceneSession?.id === item.id) return;
      if (state.sceneSession?.previous?.id === item.id) state.sceneSession.previous = null;
      const index = sceneLibrary.indexOf(item);
      if (index !== -1) sceneLibrary.splice(index, 1);
    }
    return { sceneById, sceneChanged, switchScene, storeScene, saveChanges, removeScene };
  }

  // src/ui/scenes.js
  //! src/ui/scenes.js · 冲突确认、场景编辑和管理。仅在确认后调用切换操作。
  function createScenePanel({
    state,
    model,
    onExit,
    saveState,
    showToast,
    getRoomDisplayName,
    renderSidebarContent
  }) {
    const sceneLibrary = state.scenes;
    const { scenePlan } = model;
    const { sceneById, sceneChanged, switchScene, storeScene, removeScene, saveChanges } = createSceneSession({ state, model, confirmScene, onExit, refreshScenes, showToast });
    function refreshScenes() {
      saveState();
      if (state.activeTab === "layout") renderSidebarContent();
    }
    function sceneDialog(title, body) {
      const dialog = document.createElement("dialog");
      dialog.className = "bw-scene-dialog";
      dialog.innerHTML = `<div class="bw-d-row"><b>${escapeHtml(title)}</b>
      <button type="button" class="bw-mini-btn" data-dismiss aria-label="关闭">✕</button></div>${body}`;
      document.body.appendChild(dialog);
      dialog.querySelector("[data-dismiss]").onclick = () => dialog.close();
      dialog.addEventListener("close", () => dialog.remove(), { once: true });
      dialog.addEventListener("click", (e) => e.stopPropagation());
      dialog.showModal();
      return dialog;
    }
    function confirmScene(data, strategy, apply) {
      const plan = scenePlan(data, strategy);
      const overflow = plan.ids.length > MAX_WATCHING;
      if (!overflow && !plan.conflict) return apply(plan);
      const videoName = (vod) => vod ? escapeHtml(vod.title || getVodCacheKey(vod)) + " · P" + (vod.page || 1) : "关闭视频";
      const dialog = sceneDialog("场景切换冲突", `
      ${overflow ? `<p>合并后共 ${plan.ids.length} 路直播，含纯音频。请选择最多 ${MAX_WATCHING} 路。</p>
        <div class="bw-scene-choices">${plan.ids.map((id, i) => `<label><input type="checkbox" data-keep="${id}" ${i < MAX_WATCHING ? "checked" : ""}>
          ${plan.extra.includes(id) ? "当前" : "场景"} · ${escapeHtml(getRoomDisplayName(id))}</label>`).join("")}</div>` : ""}
      ${plan.conflict ? `<p>主站视频仅有一个播放位置，请选择要保留的内容。</p>
        <label><input type="radio" name="video" checked> 场景 · ${videoName(plan.video)}</label>
        <label><input type="radio" name="video" data-keep-video> 当前 · ${videoName(state.activeVod)}</label>` : ""}
      <div class="bw-d-row"><b data-count></b><button class="bw-mini-btn" data-cancel>取消</button>
        <button class="bw-primary-btn" data-confirm>确认切换</button></div>`);
      const selected = () => overflow ? [...dialog.querySelectorAll("[data-keep]:checked")].map((el) => Number(el.dataset.keep)) : plan.ids;
      const ok = dialog.querySelector("[data-confirm]");
      dialog.onchange = () => {
        const n = selected().length;
        dialog.querySelector("[data-count]").textContent = "已选 " + n + " 路直播";
        ok.disabled = n > MAX_WATCHING;
      };
      dialog.onchange();
      dialog.querySelector("[data-cancel]").onclick = () => dialog.close();
      ok.onclick = () => {
        if (scenePlan(data, strategy).signature !== plan.signature) {
          dialog.close();
          showToast("播放列表已变化，请重新选择场景", true);
          return;
        }
        plan.ids = selected();
        plan.keepVideo = !!dialog.querySelector("[data-keep-video]:checked");
        if (plan.keepVideo) plan.video = state.activeVod;
        dialog.close();
        apply(plan);
      };
    }
    function editScene(item = null, copy = false) {
      const fields = item?.fields || sceneKeys.slice(0, 2);
      const dialog = sceneDialog(item && !copy ? "编辑场景" : "新建场景", `
      <form>
        <label>场景名称 <input class="bw-input" name="label" required maxlength="32" autocomplete="off"
          placeholder="例如 比赛双视角" value="${escapeHtml(copy ? "" : item?.name)}"></label>
        <div class="bw-d-row">${["仅布局", "观看场景", "完整场景"].map((name2, i) => `<button type="button" class="bw-mini-btn" data-scope="${[2, 5, 8][i]}">${name2}</button>`).join("")}</div>
        <div class="bw-scene-choices">${sceneKeys.map((key) => `<label><input type="checkbox" value="${key}" ${fields.includes(key) ? "checked" : ""}>${sceneFields[key]}</label>`).join("")}</div>
        <label data-strategy>场景外的直播间
          <select class="bw-select" name="strategy">${Object.entries(sceneStrategies).map(([key, label]) => `<option value="${key}">${label}</option>`).join("")}</select>
        </label>
        <p class="bw-hint">${item && !copy ? "已勾选的原内容保持不变，新增项目取自当前播放。取消勾选会移除对应内容。" : "保存当前勾选的内容。"} 场景仅保存在本地，不保存弹幕草稿和发送目标。</p>
        <p role="alert"></p>
        <button class="bw-primary-btn" type="submit">${item && !copy ? "保存设置" : "保存场景"}</button>
      </form>`);
      const form = dialog.querySelector("form");
      const name = form.elements.label;
      const strategy = form.elements.strategy;
      strategy.value = item?.strategy || "listen";
      const checks = [...form.querySelectorAll('input[type="checkbox"]')];
      const selected = () => checks.filter((el) => el.checked).map((el) => el.value);
      const reflect = () => {
        const keys = selected();
        form.querySelector("[data-strategy]").hidden = !keys.includes("rooms");
        for (const btn of form.querySelectorAll("[data-scope]")) {
          btn.classList.toggle("active", keys.join() === sceneKeys.slice(0, Number(btn.dataset.scope)).join());
        }
      };
      form.onchange = reflect;
      form.querySelectorAll("[data-scope]").forEach((btn) => {
        btn.onclick = () => {
          checks.forEach((el, i) => {
            el.checked = i < Number(btn.dataset.scope);
          });
          reflect();
        };
      });
      reflect();
      name.focus();
      form.onsubmit = (e) => {
        e.preventDefault();
        const label = name.value.trim();
        const keys = selected();
        const error = form.querySelector('[role="alert"]');
        if (!label || !keys.length) {
          error.textContent = "请填写名称并勾选至少一项";
          return;
        }
        const existing = copy ? null : item;
        if (sceneLibrary.some((s) => s !== existing && s.name === label)) {
          error.textContent = "已有同名场景，请换一个名称";
          return;
        }
        storeScene(existing, copy, label, keys, strategy.value);
        dialog.close();
        refreshScenes();
        showToast("已保存场景 · " + label);
      };
    }
    function manageScenes() {
      const dialog = sceneDialog("管理场景", sceneLibrary.map((item, index) => `<div class="bw-scene-item"><b>${escapeHtml(item.name)}</b>
        <span class="bw-hint">${item.fields.map((key) => sceneFields[key]).join("、")}</span>
        <div class="bw-d-row">
          <button class="bw-mini-btn" data-edit="${index}">编辑名称和范围</button>
          <button class="bw-mini-btn danger" data-delete="${index}" ${state.sceneSession?.id === item.id ? "disabled" : ""}>删除</button>
          ${state.sceneSession?.id === item.id ? "请先退出当前场景再删除" : ""}
        </div></div>`).join(""));
      dialog.onclick = (e) => {
        const { edit, delete: remove } = e.target.dataset;
        if (edit !== void 0) {
          dialog.close();
          editScene(sceneLibrary[edit]);
        }
        if (remove !== void 0) {
          const item = sceneLibrary[remove];
          if (!item || state.sceneSession?.id === item.id || !window.confirm("删除场景「" + item.name + "」？")) return;
          removeScene(item);
          dialog.close();
          refreshScenes();
          if (sceneLibrary.length) manageScenes();
        }
      };
    }
    function renderScenes(container) {
      const session = state.sceneSession;
      const active = sceneById(session?.id);
      const previous = sceneById(session?.previous?.id);
      const bar = document.createElement("section");
      bar.className = "bw-scenes";
      bar.innerHTML = `<div class="bw-d-row"><b>观看场景</b>
        <button class="bw-mini-btn" data-scene="new">＋ 新建</button>
        ${sceneLibrary.length ? '<button class="bw-mini-btn" data-scene="manage">管理</button>' : ""}
      </div>
      ${sceneLibrary.length ? `<div class="bw-d-row">${sceneLibrary.map((item, i) => `<button class="bw-mini-btn ${active === item ? "active" : ""}" data-use="${i}" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</button>`).join("")}</div>` : ""}
      ${active ? `<div class="bw-d-row"><b>${escapeHtml(active.name)} <span data-dirty></span></b>
        <button class="bw-mini-btn" data-scene="save">保存修改</button>
        <button class="bw-mini-btn" data-scene="copy">另存为</button>
        <button class="bw-mini-btn" data-scene="reset">重新应用</button></div>
        <div class="bw-d-row">
          ${previous ? `<button class="bw-mini-btn" data-scene="back" title="${escapeHtml(previous.name)}">返回上一场景</button>` : ""}
          <button class="bw-mini-btn" data-scene="exit" title="保留当前播放，恢复日常排列">退出场景</button>
          <button class="bw-mini-btn" data-scene="origin">恢复进入前状态</button>
        </div>` : ""}`;
      bar.onclick = (e) => {
        const { scene, use } = e.target.dataset;
        if (use !== void 0 && sceneLibrary[use] !== active) switchScene("use", sceneLibrary[use]);
        if (scene === "new") editScene();
        if (scene === "manage") manageScenes();
        if (!active) return;
        if (scene === "save") {
          saveChanges(active);
          refreshScenes();
          showToast("已保存修改 · " + active.name);
        }
        if (scene === "copy") editScene(active, true);
        if (["reset", "exit", "back", "origin"].includes(scene)) switchScene(scene, active);
      };
      container.prepend(bar);
      updateSceneIndicator();
    }
    function updateSceneIndicator() {
      const el = document.querySelector(".bw-scenes [data-dirty]");
      const item = sceneById(state.sceneSession?.id);
      if (el && item) el.textContent = sceneChanged(item) ? "● 已修改" : "";
    }
    return { renderScenes, updateSceneIndicator };
  }

  // src/ui/layout.js
  //! src/ui/layout.js · 将常规预设、导播控制台和场景栏放入布局页。
  function createLayoutPanel({ state, classic, saveState, syncGridSlots, renderDirector, renderScenes }) {
    const director = state.director;
    const { getEffectiveMainSlotId, getVisibleStageItems } = classic;
    return function renderLayoutTab(container) {
      const presets = state.layoutSubTab === "focus" ? FOCUS_PRESETS : EQUAL_PRESETS;
      const presetCards = presets.map((p) => {
        const boxesHtml = (p.boxes || []).map(
          ([x, y, w, h], idx) => `
        <div class="bw-prev-box ${p.mode === "focus" && idx === 0 ? "main" : ""}"
             style="left:${x}%;top:${y}%;width:${w}%;height:${h}%;"></div>
      `
        ).join("");
        return `
        <button class="bw-layout-card ${!director.mode && state.layoutPreset === p.id ? "active" : ""}" data-preset-id="${p.id}">
          <div class="bw-layout-preview">${boxesHtml}</div>
          <div class="bw-layout-name">${escapeHtml(p.name)}</div>
        </button>
      `;
      }).join("");
      container.innerHTML = `
      <div class="bw-subtabs">
        <button class="bw-subtab ${state.layoutSubTab === "equal" ? "active" : ""}" data-layout-sub="equal">等分分屏</button>
        <button class="bw-subtab ${state.layoutSubTab === "focus" ? "active" : ""}" data-layout-sub="focus">主看大屏</button>
      </div>
      <div class="bw-layout-grid">${presetCards}</div>
    `;
      renderDirector(container);
      renderScenes(container);
      container.querySelectorAll("[data-layout-sub]").forEach((b) => {
        b.addEventListener("click", () => {
          state.layoutSubTab = b.dataset.layoutSub;
          saveState();
          renderLayoutTab(container);
        });
      });
      container.querySelectorAll("[data-preset-id]").forEach((b) => {
        b.addEventListener("click", () => {
          director.mode = "";
          state.layoutPreset = b.dataset.presetId;
          const found = ALL_PRESETS.find((x) => x.id === state.layoutPreset);
          if (found && found.mode === "focus") {
            state.lastFocusPreset = found.id;
            if (!getEffectiveMainSlotId()) {
              const firstVisible = getVisibleStageItems()[0];
              if (firstVisible !== void 0) state.mainRoomId = firstVisible;
            }
          } else if (found && found.mode === "equal") {
            state.mainRoomId = null;
          }
          saveState();
          syncGridSlots();
          renderLayoutTab(container);
        });
      });
    };
  }

  // src/ui/popups.js
  //! src/ui/popups.js · 弹幕输入区的表情和勋章弹窗。
  var QUICK_EMOJIS = [
    "😀",
    "😂",
    "🤣",
    "😍",
    "🥰",
    "😎",
    "🤔",
    "😭",
    "😡",
    "😱",
    "👍",
    "👏",
    "🙏",
    "🔥",
    "❤️",
    "🎉",
    "💯",
    "👀",
    "🤝",
    "💪",
    "✨",
    "🎵",
    "💤",
    "🥳",
    "🥹",
    "🫡",
    "🫠",
    "🤡",
    "🐶",
    "🐱"
  ];
  function createPopups({
    state,
    showToast,
    getRoomDisplayName,
    recordSelfDanmaku,
    composer,
    chatApi
  }) {
    const { canSendTo, getDmSendRoomId, sendLiveDanmaku } = composer;
    const { medalsState, fetchMyMedals, wearOrTakeOffMedal, fetchRoomEmoticons } = chatApi;
    let activePopupType = null;
    let activeEmoticonTab = "emoji";
    let medalFilterKeyword = "";
    function closeComposerPopup() {
      activePopupType = null;
      const pop = document.getElementById("bw-composer-popup");
      if (pop) {
        pop.style.display = "none";
        pop.innerHTML = "";
      }
    }
    async function openComposerPopup(type) {
      const pop = document.getElementById("bw-composer-popup");
      if (!pop) return;
      if (activePopupType === type && pop.style.display !== "none") {
        closeComposerPopup();
        return;
      }
      activePopupType = type;
      pop.style.display = "flex";
      pop.classList.toggle("open-down", state.sidebarDock === "top");
      pop.classList.toggle("open-up", state.sidebarDock !== "top");
      if (type === "emoticon") {
        await renderEmoticonPopupContent();
      } else if (type === "medal") {
        await renderMedalPopupContent();
      }
    }
    async function renderEmoticonPopupContent() {
      const pop = document.getElementById("bw-composer-popup");
      if (!pop || activePopupType !== "emoticon") return;
      const targetRid = getDmSendRoomId();
      pop.innerHTML = `<div class="bw-pop-loading">正在加载房间表情包…</div>`;
      let pkgs = [];
      if (targetRid) {
        try {
          pkgs = await fetchRoomEmoticons(targetRid);
        } catch (_) {
        }
      }
      if (activePopupType !== "emoticon") return;
      const allTabs = [
        { key: "emoji", name: "emoji", pkg_type: 0, emoticons: QUICK_EMOJIS },
        ...pkgs.map((p) => ({
          key: `pkg_${p.pkg_id}`,
          name: p.pkg_name,
          pkg_type: p.pkg_type,
          emoticons: p.emoticons
        }))
      ];
      if (!allTabs.some((t) => t.key === activeEmoticonTab)) {
        activeEmoticonTab = "emoji";
      }
      const currentTabObj = allTabs.find((t) => t.key === activeEmoticonTab) || allTabs[0];
      const tabsHtml = allTabs.map(
        (t) => `
      <button type="button" class="bw-pop-tab ${t.key === activeEmoticonTab ? "active" : ""}" data-emo-tab="${escapeHtml(t.key)}">
        ${escapeHtml(t.name)}
      </button>
    `
      ).join("");
      let gridHtml = "";
      if (currentTabObj.key === "emoji") {
        gridHtml = `<div class="bw-emo-grid is-emoji">` + currentTabObj.emoticons.map(
          (ch) => `
        <button type="button" class="bw-emo-cell is-emoji" data-emo-char="${escapeHtml(ch)}">${ch}</button>
      `
        ).join("") + `</div>`;
      } else {
        gridHtml = `<div class="bw-emo-grid is-sticker">` + currentTabObj.emoticons.map((item, idx) => {
          const hasImg = Boolean(item.url);
          const locked = item.perm === 0;
          const imgTag = hasImg ? `<img class="bw-emo-img" src="${formatStickerUrl(item.url)}" alt="${escapeHtml(item.emoji)}" loading="lazy" />` : `<span class="bw-emo-fallback-txt">${escapeHtml(item.emoji)}</span>`;
          return `
          <button type="button" class="bw-emo-cell is-sticker ${locked ? "locked" : ""}" data-sticker-idx="${idx}" title="${escapeHtml(item.descript || item.emoji)}${locked ? "（需解锁）" : ""}">
            ${imgTag}
            <span class="bw-emo-label">${escapeHtml(item.emoji)}</span>
          </button>
        `;
        }).join("") + `</div>`;
      }
      pop.innerHTML = `
      <div class="bw-pop-tabs">${tabsHtml}</div>
      <div class="bw-pop-body">${gridHtml}</div>
    `;
      pop.querySelectorAll("[data-emo-tab]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          activeEmoticonTab = btn.dataset.emoTab;
          renderEmoticonPopupContent();
        });
      });
      pop.querySelectorAll("[data-emo-char]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const input = document.getElementById("bw-dm-input");
          if (input) {
            input.value += btn.dataset.emoChar;
            input.dispatchEvent(new Event("input"));
            input.focus();
          }
        });
      });
      pop.querySelectorAll("[data-sticker-idx]").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          const item = currentTabObj.emoticons[Number(btn.dataset.stickerIdx)];
          if (!item) return;
          if (currentTabObj.pkg_type === 1 && /^\[.+\]$/.test(item.emoji)) {
            const input = document.getElementById("bw-dm-input");
            if (input) {
              input.value += item.emoji;
              input.dispatchEvent(new Event("input"));
              input.focus();
            }
            return;
          }
          if (!canSendTo(targetRid) || targetRid !== getDmSendRoomId()) {
            showToast("请先选择目标直播间", true);
            return;
          }
          try {
            const isRoomEmoticon = Boolean(item.emoticon_unique);
            const payload = isRoomEmoticon ? item.emoticon_unique : item.emoji;
            await sendLiveDanmaku(targetRid, payload, {
              dmType: isRoomEmoticon ? 1 : 0
            });
            recordSelfDanmaku(targetRid, item.emoji);
            const roomLabel = `${getRoomDisplayName(targetRid)} (${targetRid})`;
            showToast(`已发送表情【${item.emoji}】到【${roomLabel}】`);
          } catch (err) {
            showToast(err.message || "表情发送失败", true);
          }
        });
      });
    }
    async function renderMedalPopupContent(forceRefresh = false) {
      const pop = document.getElementById("bw-composer-popup");
      if (!pop || activePopupType !== "medal") return;
      if (!medalsState.loaded || forceRefresh) {
        pop.innerHTML = `<div class="bw-pop-loading">正在加载粉丝勋章列表…</div>`;
        try {
          await fetchMyMedals(forceRefresh);
        } catch (err) {
          if (activePopupType !== "medal") return;
          pop.innerHTML = `<div class="bw-pop-error">${escapeHtml(err.message || "加载失败")}</div>`;
          return;
        }
      }
      if (activePopupType !== "medal") return;
      const kw = medalFilterKeyword.trim().toLowerCase();
      const filtered = medalsState.items.filter(
        (m) => !kw || m.medal_name.toLowerCase().includes(kw) || m.target_name.toLowerCase().includes(kw)
      );
      const wornBar = medalsState.wornMedal ? `
        <div class="bw-medal-worn-bar">
          <span>当前佩戴：<b>${escapeHtml(medalsState.wornMedal.medal_name)} Lv.${medalsState.wornMedal.level}</b>（${escapeHtml(medalsState.wornMedal.target_name)}）</span>
          <button type="button" class="bw-mini-btn" id="bw-medal-takeoff">卸下</button>
        </div>
      ` : `<div class="bw-medal-worn-bar"><span>当前未佩戴粉丝牌</span></div>`;
      const listHtml = filtered.length === 0 ? `<div class="bw-pop-loading">暂无匹配的粉丝勋章</div>` : filtered.map(
        (m) => `
          <div class="bw-medal-row ${m.wearing_status === 1 ? "wearing" : ""}" data-wear-id="${m.medal_id}">
            <div class="bw-medal-left">
              <span class="bw-medal-badge">${escapeHtml(m.medal_name)} <b>${m.level}</b></span>
              <span class="bw-medal-anchor">${escapeHtml(m.target_name)}</span>
            </div>
            <span class="bw-medal-action">${m.wearing_status === 1 ? "佩戴中" : "佩戴"}</span>
          </div>
        `
      ).join("");
      pop.innerHTML = `
      <div class="bw-medal-toolbar">
        <input type="text" id="bw-medal-search" class="bw-input sm" placeholder="搜索粉丝牌或主播…" value="${escapeHtml(medalFilterKeyword)}" />
        <button type="button" class="bw-mini-btn" id="bw-medal-refresh">刷新</button>
      </div>
      ${wornBar}
      <div class="bw-pop-body">${listHtml}</div>
    `;
      const searchInput = pop.querySelector("#bw-medal-search");
      if (searchInput) {
        searchInput.addEventListener("click", (e) => e.stopPropagation());
        searchInput.addEventListener("input", (e) => {
          medalFilterKeyword = e.target.value;
          renderMedalPopupContent(false);
          const nextInput = document.getElementById("bw-medal-search");
          if (nextInput) {
            nextInput.focus();
            nextInput.setSelectionRange(
              nextInput.value.length,
              nextInput.value.length
            );
          }
        });
      }
      const refreshBtn = pop.querySelector("#bw-medal-refresh");
      if (refreshBtn) {
        refreshBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          renderMedalPopupContent(true);
        });
      }
      const takeoffBtn = pop.querySelector("#bw-medal-takeoff");
      if (takeoffBtn) {
        takeoffBtn.addEventListener("click", async (e) => {
          e.stopPropagation();
          try {
            await wearOrTakeOffMedal(0, false);
            showToast("已卸下粉丝牌");
            renderMedalPopupContent(false);
          } catch (err) {
            showToast(err.message, true);
          }
        });
      }
      pop.querySelectorAll("[data-wear-id]").forEach((row) => {
        row.addEventListener("click", async (e) => {
          e.stopPropagation();
          const mid = Number(row.dataset.wearId);
          try {
            await wearOrTakeOffMedal(mid, true);
            showToast("粉丝牌佩戴成功");
            renderMedalPopupContent(false);
          } catch (err) {
            showToast(err.message, true);
          }
        });
      });
    }
    return { openComposerPopup, closeComposerPopup, renderEmoticonPopupContent, active: () => activePopupType };
  }

  // src/ui/danmaku.js
  //! src/ui/danmaku.js · 弹幕历史、实时批量渲染、聚合选择与输入区。
  function createDanmakuPanel({
    state,
    focus,
    saveState,
    showToast,
    getRoomDisplayName,
    danmakuHistory,
    filter,
    tracker,
    composer,
    popups
  }) {
    const { getDmAggregateRoomSet, visibleMessages } = filter;
    const { isSelfDanmakuItem, recordSelfDanmaku } = tracker;
    const { draft, canSendTo, getDmSendRoomId, updateDraft, sendLiveDanmaku } = composer;
    const { openComposerPopup, renderEmoticonPopupContent } = popups;
    let pendingDmBatch = [];
    let dmRafScheduled = false;
    function renderDanmuItemHtml(item) {
      if (item.type === "sc") {
        return `
        <div class="bw-dm-sc" style="border-left-color:${escapeHtml(item.bgColor || "#3b82f6")};">
          <div class="bw-dm-sc-head">
            <span>${escapeHtml(item.uname)} · ¥${item.price}</span>
            <span class="bw-dm-room-tag">${escapeHtml(item.roomLabel)}</span>
          </div>
          <div class="bw-dm-sc-body">${escapeHtml(item.text)}</div>
        </div>
      `;
      }
      const medalHtml = item.medal ? `<span class="bw-dm-medal">${escapeHtml(item.medal.name)} ${item.medal.level}</span>` : "";
      const stickerHtml = item.stickerUrl ? `<img class="bw-dm-sticker" src="${formatStickerUrl(item.stickerUrl)}" alt="${escapeHtml(item.text)}" loading="lazy" />` : `<span class="bw-dm-text">${escapeHtml(item.text)}</span>`;
      const roomTag = state.dmScope === "all" ? `<span class="bw-dm-room-tag">[${escapeHtml(item.roomLabel)}]</span>` : "";
      const selfCls = isSelfDanmakuItem(item) ? " is-self" : "";
      return `
      <div class="bw-dm-row${selfCls}">
        ${roomTag}${medalHtml}<span class="bw-dm-user">${escapeHtml(item.uname)}:</span>${stickerHtml}
      </div>
    `;
    }
    function syncComposer() {
      const sel = document.getElementById("bw-dm-send-room-select");
      if (!sel) return;
      const id = getDmSendRoomId();
      const valid = canSendTo(id);
      const locked = !!draft.text;
      const label = id ? getRoomDisplayName(id) + " (" + id + ")" : "未选择";
      sel.replaceChildren(new Option("跟随聚焦", "follow"));
      for (const rid of state.watchingIds) sel.add(new Option(getRoomDisplayName(rid) + " (" + rid + ")", rid));
      if (locked || !valid || state.dmFollow) {
        sel.add(new Option((!valid ? "暂停 · " : locked ? "草稿锁定 · " : "跟随 · ") + label, "current"));
        sel.value = "current";
      } else sel.value = String(id);
      sel.disabled = locked;
      sel.title = valid ? "发送至 " + label : "原目标不可用，保留草稿。清空后可重新选房";
      document.getElementById("bw-dm-send").disabled = draft.busy || !valid;
    }
    function enqueueDanmuRender(item) {
      if (state.activeTab !== "danmaku") return;
      pendingDmBatch.push(item);
      if (dmRafScheduled) return;
      dmRafScheduled = true;
      requestAnimationFrame(() => {
        dmRafScheduled = false;
        const listEl = document.getElementById("bw-dm-list");
        if (!listEl) {
          pendingDmBatch = [];
          return;
        }
        const visible = visibleMessages();
        const isNearBottom = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 64;
        const fragHtml = [];
        for (const dm of pendingDmBatch) {
          if (visible(dm)) fragHtml.push(renderDanmuItemHtml(dm));
        }
        pendingDmBatch = [];
        if (fragHtml.length > 0) {
          listEl.insertAdjacentHTML("beforeend", fragHtml.join(""));
          while (listEl.children.length > 150) {
            listEl.removeChild(listEl.firstElementChild);
          }
          if (isNearBottom) {
            listEl.scrollTop = listEl.scrollHeight;
          }
        }
      });
    }
    function renderDanmakuHeaderOnly() {
      const fallbackMain = Number(state.mainRoomId) || state.watchingIds[0] || 0;
      const targetRid = Number(state.focusedRoomId || fallbackMain);
      const sel = document.getElementById("bw-dm-room-select");
      if (sel) {
        sel.innerHTML = state.watchingIds.map((id) => {
          const label = `${getRoomDisplayName(id)} (${id})`;
          return `<option value="${id}" ${Number(id) === targetRid ? "selected" : ""}>${escapeHtml(label)}</option>`;
        }).join("") || `<option value="">未选择直播间</option>`;
      }
      const aggBtn = document.getElementById("bw-dm-agg-btn");
      if (aggBtn) {
        const watchingCount = state.watchingIds.length;
        const selectedCount = getDmAggregateRoomSet().size;
        aggBtn.textContent = watchingCount === 0 ? "暂无直播间 ▾" : `聚合 (${selectedCount}/${watchingCount}) ▾`;
      }
      syncComposer();
    }
    function renderDanmakuTab(container) {
      const fallbackMain = Number(state.mainRoomId) || state.watchingIds[0] || 0;
      const targetRid = Number(state.focusedRoomId || fallbackMain);
      const sendTargetRid = getDmSendRoomId();
      const aggSet = getDmAggregateRoomSet();
      const roomOpts = state.watchingIds.map((id) => {
        const label = `${getRoomDisplayName(id)} (${id})`;
        return `<option value="${id}" ${Number(id) === targetRid ? "selected" : ""}>${escapeHtml(label)}</option>`;
      }).join("") || `<option value="">未选择直播间</option>`;
      const sendRoomOpts = state.watchingIds.map((id) => {
        const label = `${getRoomDisplayName(id)} (${id})`;
        return `<option value="${id}" ${Number(id) === sendTargetRid ? "selected" : ""}>${escapeHtml(label)}</option>`;
      }).join("") || `<option value="">未选择直播间</option>`;
      const aggItemsHtml = state.watchingIds.length === 0 ? `<div class="bw-pop-loading" style="padding:12px 8px;">暂无正在观看的直播间</div>` : state.watchingIds.map((id) => {
        const rid = Number(id);
        const checked = aggSet.has(rid) ? "checked" : "";
        const label = `${getRoomDisplayName(rid)} (${rid})`;
        return `
                <label class="bw-dm-agg-item">
                  <input type="checkbox" value="${rid}" ${checked} />
                  <span title="${escapeHtml(label)}">${escapeHtml(label)}</span>
                </label>
              `;
      }).join("");
      const topSelectorHtml = state.dmScope === "all" ? `
          <div class="bw-dm-agg-wrap" id="bw-dm-agg-wrap">
            <button type="button" id="bw-dm-agg-btn" class="bw-select sm bw-dm-agg-btn">
              ${state.watchingIds.length === 0 ? "暂无直播间 ▾" : `聚合 (${aggSet.size}/${state.watchingIds.length}) ▾`}
            </button>
            <div id="bw-dm-agg-menu" class="bw-dm-agg-menu" style="display:none;">
              <div class="bw-dm-agg-actions">
                <button type="button" class="bw-mini-btn" id="bw-dm-agg-all">全选</button>
                <button type="button" class="bw-mini-btn" id="bw-dm-agg-none">清空</button>
              </div>
              <div class="bw-dm-agg-list">${aggItemsHtml}</div>
            </div>
          </div>
        ` : `<select id="bw-dm-room-select" class="bw-select sm">${roomOpts}</select>`;
      const filteredDms = danmakuHistory.filter(visibleMessages(aggSet)).slice(-120);
      const listHtml = filteredDms.map(renderDanmuItemHtml).join("");
      container.innerHTML = `
      <div class="bw-dm-stream-pane">
        <div class="bw-dm-top">
          ${topSelectorHtml}
          <div class="bw-dm-pills">
            <button class="bw-mini-btn ${state.dmScope === "current" ? "active" : ""}" data-dm-scope="current">当前房</button>
            <button class="bw-mini-btn ${state.dmScope === "all" ? "active" : ""}" data-dm-scope="all">聚合</button>
            <button class="bw-mini-btn ${state.dmType === "sc" ? "active" : ""}" id="bw-dm-sc-toggle">仅SC</button>
          </div>
        </div>
        <div id="bw-dm-list" class="bw-dm-list">${listHtml}</div>
      </div>

      <div class="bw-dm-composer-pane">
        <div id="bw-composer-popup" class="bw-composer-popup" style="display:none;"></div>
        <div class="bw-composer-tools">
          <button type="button" class="bw-tool-btn" id="bw-btn-medal">🏅 粉丝牌</button>
          <button type="button" class="bw-tool-btn" id="bw-btn-emo">😊 表情</button>
          <select id="bw-dm-send-room-select" class="bw-select sm bw-dm-send-select" title="选择发送弹幕的目标直播间">${sendRoomOpts}</select>
        </div>
        <div class="bw-composer-input-row">
          <input type="text" id="bw-dm-input" class="bw-input" maxlength="40" placeholder="输入弹幕内容（回车发送）…" />
          <button type="button" id="bw-dm-send" class="bw-primary-btn">发送</button>
        </div>
      </div>
    `;
      const listEl = container.querySelector("#bw-dm-list");
      if (listEl) listEl.scrollTop = listEl.scrollHeight;
      const popupEl = container.querySelector("#bw-composer-popup");
      popupEl.addEventListener("click", (e) => e.stopPropagation());
      popupEl.addEventListener("pointerdown", (e) => e.stopPropagation());
      const roomSel = container.querySelector("#bw-dm-room-select");
      if (roomSel) {
        roomSel.addEventListener("change", (e) => {
          const nextRid = Number(e.target.value);
          state.focusedRoomId = nextRid;
          focus.audioFocus = nextRid;
          saveState();
          renderDanmakuTab(container);
        });
      }
      const aggWrap = container.querySelector("#bw-dm-agg-wrap");
      const aggBtn = container.querySelector("#bw-dm-agg-btn");
      const aggMenu = container.querySelector("#bw-dm-agg-menu");
      if (aggWrap && aggBtn && aggMenu) {
        const refreshAggregatedListOnly = () => {
          const nextSet = getDmAggregateRoomSet();
          aggBtn.textContent = state.watchingIds.length === 0 ? "暂无直播间 ▾" : `聚合 (${nextSet.size}/${state.watchingIds.length}) ▾`;
          if (listEl) {
            const nextHtml = danmakuHistory.filter(visibleMessages(nextSet)).slice(-120).map(renderDanmuItemHtml).join("");
            listEl.innerHTML = nextHtml;
            listEl.scrollTop = listEl.scrollHeight;
          }
        };
        aggWrap.addEventListener("click", (e) => e.stopPropagation());
        aggBtn.addEventListener("click", () => {
          const isOpen = aggMenu.style.display !== "none";
          aggMenu.style.display = isOpen ? "none" : "flex";
        });
        aggMenu.querySelector("#bw-dm-agg-all")?.addEventListener("click", () => {
          state.dmAggregateIds = state.watchingIds.map(Number).filter(Boolean);
          saveState();
          aggMenu.querySelectorAll('input[type="checkbox"]').forEach((cb) => cb.checked = true);
          refreshAggregatedListOnly();
        });
        aggMenu.querySelector("#bw-dm-agg-none")?.addEventListener("click", () => {
          state.dmAggregateIds = [];
          saveState();
          aggMenu.querySelectorAll('input[type="checkbox"]').forEach((cb) => cb.checked = false);
          refreshAggregatedListOnly();
        });
        aggMenu.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
          cb.addEventListener("change", () => {
            const checkedIds = [
              ...aggMenu.querySelectorAll('input[type="checkbox"]:checked')
            ].map((el) => Number(el.value));
            state.dmAggregateIds = checkedIds;
            saveState();
            refreshAggregatedListOnly();
          });
        });
      }
      const sendRoomSel = container.querySelector("#bw-dm-send-room-select");
      if (sendRoomSel) {
        sendRoomSel.addEventListener("change", (e) => {
          if (draft.text || e.target.value === "current") return syncComposer();
          state.dmFollow = e.target.value === "follow";
          if (!state.dmFollow) state.dmSendRoomId = Number(e.target.value);
          syncComposer();
          saveState();
          if (popups.active() === "emoticon") {
            renderEmoticonPopupContent();
          }
        });
      }
      container.querySelectorAll("[data-dm-scope]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.dmScope = btn.dataset.dmScope;
          saveState();
          renderDanmakuTab(container);
        });
      });
      container.querySelector("#bw-dm-sc-toggle").addEventListener("click", () => {
        state.dmType = state.dmType === "sc" ? "normal" : "sc";
        saveState();
        renderDanmakuTab(container);
      });
      container.querySelector("#bw-btn-medal").addEventListener("click", (e) => {
        e.stopPropagation();
        openComposerPopup("medal");
      });
      container.querySelector("#bw-btn-emo").addEventListener("click", (e) => {
        e.stopPropagation();
        openComposerPopup("emoticon");
      });
      const inputEl = container.querySelector("#bw-dm-input");
      const sendBtn = container.querySelector("#bw-dm-send");
      inputEl.value = draft.text;
      inputEl.addEventListener("input", () => {
        updateDraft(inputEl.value);
        syncComposer();
      });
      syncComposer();
      const doSend = async () => {
        if (draft.busy) return;
        const rid = draft.room;
        const txt = inputEl.value.trim();
        if (!txt) return;
        if (!canSendTo(rid)) return showToast("原直播间不可用，草稿已保留", true);
        draft.busy = true;
        syncComposer();
        try {
          await sendLiveDanmaku(rid, txt);
          recordSelfDanmaku(rid, txt);
          if (draft.room === rid && draft.text.trim() === txt) {
            draft.text = "";
            const currentInput = document.getElementById("bw-dm-input");
            if (currentInput) currentInput.value = "";
          }
          const dmListEl = document.getElementById("bw-dm-list");
          if (dmListEl) {
            requestAnimationFrame(() => {
              dmListEl.scrollTop = dmListEl.scrollHeight;
            });
          }
          const roomLabel = `${getRoomDisplayName(rid)} (${rid})`;
          showToast(`已发送弹幕到【${roomLabel}】`);
        } catch (err) {
          showToast(err.message || "发送失败", true);
        } finally {
          draft.busy = false;
          syncComposer();
          inputEl.focus();
        }
      };
      sendBtn.addEventListener("click", doSend);
      inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.isComposing) doSend();
      });
    }
    return { renderDanmakuTab, renderDanmakuHeaderOnly, syncComposer, enqueueDanmuRender };
  }

  // src/ui/rooms/add.js
  //! src/ui/rooms/add.js · 添加页输入分类、搜索分组和操作。请求序号只在此页使用。
  function parseRoomId(input) {
    const match = String(input).trim().match(/(?:live\.bilibili\.com\/)?(\d+)/);
    return match ? Number(match[1]) : null;
  }
  function classifyAddInput(rawInput) {
    const raw = String(rawInput || "").trim();
    if (!raw) return { kind: "empty" };
    if (/^\d+$/.test(raw) || /^(?:https?:\/\/)?(?:www\.)?live\.bilibili\.com\/\d+/i.test(raw)) {
      const rid = parseRoomId(raw);
      if (rid > 0) return { kind: "room", roomId: rid };
    }
    const bvMatch = raw.match(
      /^(?:https?:\/\/(?:www\.|m\.)?bilibili\.com\/video\/)?(BV[1-9A-HJ-NP-Za-km-z]{9,})(?:[/?#].*)?$/i
    );
    if (bvMatch) {
      return { kind: "vod", vodId: { bvid: bvMatch[1], aid: null } };
    }
    const avMatch = raw.match(
      /^(?:https?:\/\/(?:www\.|m\.)?bilibili\.com\/video\/)?av(\d{1,12})(?:[/?#].*)?$/i
    );
    if (avMatch) {
      return { kind: "vod", vodId: { bvid: null, aid: Number(avMatch[1]) } };
    }
    return { kind: "keyword", keyword: raw };
  }
  function createAddPanel({
    state,
    activeInstances,
    favorites,
    saveState,
    showToast,
    renderSidebarContent,
    fetchRoomInfo,
    searchLiveRooms,
    fetchVodById,
    searchMainSiteVideos,
    playVodSideBySide,
    addWatchingRoom,
    removeWatchingRoom
  }) {
    const addSearchState = {
      keyword: "",
      mode: "idle",
      // "idle" | "keyword" | "vod-direct"
      searching: false,
      hasSearched: false,
      liveResults: [],
      vodResults: [],
      liveError: "",
      vodError: "",
      alsoNotify: true,
      alsoWatch: true,
      collapsed: {
        live: false,
        vod: false
      }
    };
    let addSearchSeq = 0;
    return function renderAdd(container, subTabsHtml, renderRoomsTab) {
      const {
        keyword,
        mode,
        searching,
        hasSearched,
        liveResults,
        vodResults,
        liveError,
        vodError,
        alsoNotify,
        alsoWatch,
        collapsed
      } = addSearchState;
      const buildGroupHeadHtml = (groupKey, label, count, extraHtml = "") => {
        const isCollapsed = Boolean(collapsed[groupKey]);
        return `
        <button type="button" class="bw-search-group-head ${isCollapsed ? "collapsed" : ""}" data-srch-toggle="${groupKey}" aria-expanded="${!isCollapsed}">
          <span class="bw-search-group-title">
            <span class="bw-search-caret">${isCollapsed ? "▸" : "▾"}</span>
            <span>${label}</span>
            <span class="bw-search-count">${count}</span>
            ${extraHtml}
          </span>
          <span class="bw-search-toggle-txt">${isCollapsed ? "展开" : "折叠"}</span>
        </button>
      `;
      };
      const renderLiveCardHtml = (r, idx) => {
        const rid = Number(r.room_id);
        const isLive = Number(r.live_status) === 1;
        const watching = state.watchingIds.includes(rid);
        const savedItem = state.savedRooms.find(
          (s) => Number(s.room_id ?? s.roomid ?? s.id ?? 0) === rid
        );
        const isFollowed = Boolean(savedItem);
        const notifyOn = Boolean(savedItem?.notify);
        const onlineTxt = formatOnlineCount(r.online);
        const metaParts = [
          `房号 ${rid}`,
          r.area_name || "",
          isLive && onlineTxt ? `人气 ${onlineTxt}` : ""
        ].filter(Boolean);
        return `
        <div class="bw-room-card bw-qk-card ${watching ? "watching" : ""}">
          <div class="bw-room-head">
            <img class="bw-avatar" src="${formatAvatarUrl(r.face)}" alt="" loading="lazy" />
            <div class="bw-room-info">
              <div class="bw-room-name">
                <span>${escapeHtml(r.uname)}</span>
                ${isLive ? '<span class="bw-badge-live">LIVE</span>' : '<span class="bw-badge-off">未播</span>'}
                ${isFollowed ? '<span class="bw-badge-saved">已收藏</span>' : ""}
              </div>
              <div class="bw-room-title" title="${escapeHtml(r.title || "")}">${escapeHtml(r.title || `直播间 ${rid}`)}</div>
              <div class="bw-room-meta">${metaParts.map((m) => `<span>${escapeHtml(m)}</span>`).join("")}</div>
            </div>
          </div>
          <div class="bw-room-ops">
            <button type="button" class="bw-mini-btn ${isFollowed ? "follow-on" : ""}" data-srch-follow-idx="${idx}" title="仅加入或移出脚本本地收藏列表">${isFollowed ? "✓ 已关注" : "关注"}</button>
            <button type="button" class="bw-mini-btn ${notifyOn ? "notify-on" : ""}" data-srch-notify-idx="${idx}" title="开启开播提醒（会自动加入脚本本地收藏）">${notifyOn ? "🔔 已提醒" : "🔔 开播提醒"}</button>
            <button type="button" class="bw-mini-btn ${watching ? "active" : ""}" data-srch-watch-idx="${idx}">${watching ? "观看中" : "观看"}</button>
          </div>
        </div>
      `;
      };
      const renderVodCardHtml = (v, idx) => {
        const metaParts = [v.author || "", v.duration || "", v.bvid || ""].filter(Boolean);
        return `
        <div class="bw-vod-item bw-qk-card">
          <div class="bw-room-head">
            <img class="bw-vod-thumb" src="${formatCoverUrl(normalizeSearchMediaUrl(v.pic))}" alt="" loading="lazy" />
            <div class="bw-room-info">
              <div class="bw-vod-title" title="${escapeHtml(v.title)}">${escapeHtml(v.title)}</div>
              <div class="bw-room-meta">${metaParts.map((m) => `<span>${escapeHtml(m)}</span>`).join("")}</div>
            </div>
          </div>
          <div class="bw-room-ops bw-vod-ops">
            <button type="button" class="bw-mini-btn active" data-srch-vod-idx="${idx}">同屏观看</button>
          </div>
        </div>
      `;
      };
      let resultsAreaHtml = "";
      if (searching) {
        resultsAreaHtml = `<div class="bw-pop-loading">正在检索直播间与主站视频…</div>`;
      } else if (hasSearched) {
        const alerts = [];
        const groupsHtml = [];
        if (mode === "vod-direct") {
          if (vodResults.length === 0) {
            alerts.push(
              vodError ? `未获取到视频：${vodError}` : "未找到对应的主站视频，已隐藏空分组。"
            );
          } else {
            groupsHtml.push(`
            <div class="bw-search-group">
              ${buildGroupHeadHtml("vod", "主站视频（直达）", vodResults.length)}
              ${collapsed.vod ? "" : `<div class="bw-vod-list">${vodResults.map(renderVodCardHtml).join("")}</div>`}
            </div>
          `);
          }
        } else {
          if (liveResults.length > 0) {
            const liveCount = liveResults.filter(
              (r) => Number(r.live_status) === 1
            ).length;
            const liveExtra = liveCount > 0 ? `<span class="bw-badge-live">在播 ${liveCount}</span>` : "";
            groupsHtml.push(`
            <div class="bw-search-group">
              ${buildGroupHeadHtml("live", "直播间 / 主播", liveResults.length, liveExtra)}
              ${collapsed.live ? "" : `<div class="bw-room-grid">${liveResults.map(renderLiveCardHtml).join("")}</div>`}
            </div>
          `);
          } else {
            alerts.push(
              liveError ? `直播间分组已隐藏（搜索失败：${liveError}）` : "未找到匹配的直播间 / 主播，已隐藏该空分组。"
            );
          }
          if (vodResults.length > 0) {
            groupsHtml.push(`
            <div class="bw-search-group">
              ${buildGroupHeadHtml("vod", "主站视频", vodResults.length)}
              ${collapsed.vod ? "" : `<div class="bw-vod-list">${vodResults.map(renderVodCardHtml).join("")}</div>`}
            </div>
          `);
          } else {
            alerts.push(
              vodError ? `主站视频分组已隐藏（搜索失败：${vodError}）` : "未找到匹配的主站视频，已隐藏该空分组。"
            );
          }
        }
        const alertHtml = alerts.length ? `<div class="bw-search-alert">${alerts.map((msg) => `<div>⚠ ${escapeHtml(msg)}</div>`).join("")}</div>` : "";
        resultsAreaHtml = `${alertHtml}${groupsHtml.join("")}`;
      }
      container.innerHTML = `
      ${subTabsHtml}
      <div class="bw-card">
        <div class="bw-card-title">添加直播间 / 搜索直播与视频</div>
        <div class="bw-row-gap">
          <input type="text" id="bw-add-room-input" class="bw-input" placeholder="关键词搜直播/视频，或输入房号/直播链接/BV号直达…" value="${escapeHtml(keyword)}" />
          <button type="button" id="bw-add-room-btn" class="bw-primary-btn" ${searching ? "disabled" : ""}>${searching ? "处理中…" : "搜索/添加"}</button>
          ${keyword || hasSearched ? `<button type="button" id="bw-add-clear-btn" class="bw-mini-btn" title="清空关键词与搜索结果">清空</button>` : ""}
        </div>
        <label class="bw-check-row">
          <span>直达添加房号后立即开启「开播提醒」</span>
          <input type="checkbox" id="bw-add-also-notify" ${alsoNotify ? "checked" : ""} />
        </label>
        <label class="bw-check-row">
          <span>直达添加房号后立即加入导播画面</span>
          <input type="checkbox" id="bw-add-also-watch" ${alsoWatch ? "checked" : ""} />
        </label>
        <div class="bw-hint">纯数字房号/直播链接直接加入本地收藏；BV/av 号直达主站视频；搜索结果的「关注 / 开播提醒」仅写入脚本本地收藏列表。</div>
      </div>
      ${resultsAreaHtml}
    `;
      const input = container.querySelector("#bw-add-room-input");
      const btn = container.querySelector("#bw-add-room-btn");
      const notifyChk = container.querySelector("#bw-add-also-notify");
      const watchChk = container.querySelector("#bw-add-also-watch");
      input?.addEventListener("input", (e) => {
        addSearchState.keyword = e.target.value;
      });
      notifyChk?.addEventListener("change", (e) => {
        addSearchState.alsoNotify = e.target.checked;
      });
      watchChk?.addEventListener("change", (e) => {
        addSearchState.alsoWatch = e.target.checked;
      });
      container.querySelector("#bw-add-clear-btn")?.addEventListener("click", () => {
        addSearchSeq++;
        addSearchState.keyword = "";
        addSearchState.mode = "idle";
        addSearchState.searching = false;
        addSearchState.hasSearched = false;
        addSearchState.liveResults = [];
        addSearchState.vodResults = [];
        addSearchState.liveError = "";
        addSearchState.vodError = "";
        addSearchState.collapsed = { live: false, vod: false };
        renderRoomsTab(container);
        container.querySelector("#bw-add-room-input")?.focus();
      });
      const doAddOrSearch = async () => {
        const raw = input.value.trim();
        addSearchState.keyword = raw;
        const parsed = classifyAddInput(raw);
        if (parsed.kind === "empty") {
          return showToast("请输入关键词、房间号、直播间链接或 BV/av 号", true);
        }
        if (parsed.kind === "room") {
          const rid = parsed.roomId;
          const nextAlsoNotify = Boolean(notifyChk?.checked);
          const nextAlsoWatch = Boolean(watchChk?.checked);
          addSearchState.alsoNotify = nextAlsoNotify;
          addSearchState.alsoWatch = nextAlsoWatch;
          btn.disabled = true;
          btn.textContent = "处理中…";
          try {
            const info = await fetchRoomInfo(rid);
            favorites.saveRoomInfo(info, nextAlsoNotify);
            state.roomSubTab = "saved";
            saveState();
            if (nextAlsoWatch) addWatchingRoom(info.room_id);
            else renderSidebarContent();
            showToast(`已添加：${info.uname}`);
          } catch (err) {
            showToast(err.message || "添加失败", true);
          } finally {
            if (btn.isConnected) {
              btn.disabled = false;
              btn.textContent = "搜索/添加";
            }
          }
          return;
        }
        const seq = ++addSearchSeq;
        addSearchState.searching = true;
        addSearchState.hasSearched = true;
        addSearchState.liveResults = [];
        addSearchState.vodResults = [];
        addSearchState.liveError = "";
        addSearchState.vodError = "";
        addSearchState.collapsed = { live: false, vod: false };
        if (parsed.kind === "vod") {
          addSearchState.mode = "vod-direct";
          renderRoomsTab(container);
          try {
            const single = await fetchVodById(parsed.vodId);
            if (seq !== addSearchSeq) return;
            addSearchState.vodResults = single ? [single] : [];
          } catch (err) {
            if (seq !== addSearchSeq) return;
            addSearchState.vodError = err.message || "获取视频信息失败";
          } finally {
            if (seq === addSearchSeq) {
              addSearchState.searching = false;
              if (state.activeTab === "rooms" && state.roomSubTab === "add") {
                renderRoomsTab(container);
              }
            }
          }
          return;
        }
        addSearchState.mode = "keyword";
        renderRoomsTab(container);
        const [liveRes, vodRes] = await Promise.allSettled([
          searchLiveRooms(parsed.keyword),
          searchMainSiteVideos(parsed.keyword)
        ]);
        if (seq !== addSearchSeq) return;
        if (liveRes.status === "fulfilled") {
          addSearchState.liveResults = liveRes.value;
        } else {
          addSearchState.liveError = liveRes.reason?.message || "直播间搜索失败";
        }
        if (vodRes.status === "fulfilled") {
          addSearchState.vodResults = vodRes.value;
        } else {
          addSearchState.vodError = vodRes.reason?.message || "主站视频搜索失败";
        }
        addSearchState.searching = false;
        if (state.activeTab === "rooms" && state.roomSubTab === "add") {
          renderRoomsTab(container);
        }
      };
      btn?.addEventListener("click", doAddOrSearch);
      input?.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.isComposing) doAddOrSearch();
      });
      container.querySelectorAll("[data-srch-toggle]").forEach((b) => {
        b.addEventListener("click", () => {
          const key = b.dataset.srchToggle;
          if (!key) return;
          addSearchState.collapsed[key] = !addSearchState.collapsed[key];
          renderRoomsTab(container);
        });
      });
      container.querySelectorAll("[data-srch-follow-idx]").forEach((b) => {
        b.addEventListener("click", () => {
          const item = addSearchState.liveResults[Number(b.dataset.srchFollowIdx)];
          if (!item) return;
          const rid = Number(item.room_id);
          const idx = state.savedRooms.findIndex(
            (r) => Number(r.room_id ?? r.roomid ?? r.id ?? 0) === rid
          );
          if (idx >= 0) {
            favorites.removeFavorite(rid);
            const inst = activeInstances.get(rid);
            if (inst?.btnNotify) inst.btnNotify.classList.toggle("active", false);
            showToast(`已从本地收藏移除：${item.uname}`);
          } else {
            favorites.addFavorite(buildSavedRoomPayload(item, false));
            showToast(`已加入本地收藏：${item.uname}`);
          }
          saveState();
          renderRoomsTab(container);
        });
      });
      container.querySelectorAll("[data-srch-notify-idx]").forEach((b) => {
        b.addEventListener("click", () => {
          const item = addSearchState.liveResults[Number(b.dataset.srchNotifyIdx)];
          if (!item) return;
          const rid = Number(item.room_id);
          let exist = state.savedRooms.find(
            (r) => Number(r.room_id ?? r.roomid ?? r.id ?? 0) === rid
          );
          if (exist) {
            exist.notify = !exist.notify;
            showToast(
              exist.notify ? `已开启 ${exist.uname || item.uname} 开播提醒` : `已关闭 ${exist.uname || item.uname} 开播提醒`
            );
          } else {
            exist = buildSavedRoomPayload(item, true);
            favorites.addFavorite(exist);
            showToast(`已加入本地收藏并开启 ${item.uname} 开播提醒`);
          }
          const inst = activeInstances.get(rid);
          if (inst?.btnNotify) {
            inst.btnNotify.classList.toggle("active", Boolean(exist.notify));
          }
          saveState();
          renderRoomsTab(container);
        });
      });
      container.querySelectorAll("[data-srch-watch-idx]").forEach((b) => {
        b.addEventListener("click", () => {
          const item = addSearchState.liveResults[Number(b.dataset.srchWatchIdx)];
          if (!item) return;
          const rid = Number(item.room_id);
          if (state.watchingIds.includes(rid)) removeWatchingRoom(rid);
          else addWatchingRoom(rid);
        });
      });
      container.querySelectorAll("[data-srch-vod-idx]").forEach((b) => {
        b.addEventListener("click", () => {
          const item = addSearchState.vodResults[Number(b.dataset.srchVodIdx)];
          if (item) playVodSideBySide(item);
        });
      });
    };
  }

  // src/ui/rooms/saved.js
  //! src/ui/rooms/saved.js · 收藏列表、搜索筛选与开播提醒开关。
  function createSavedPanel({
    state,
    activeInstances,
    favorites,
    saveState,
    showToast,
    mainSelected,
    addWatchingRoom,
    removeWatchingRoom
  }) {
    let roomFilterKeyword = "";
    let roomStatusFilter = "all";
    function savedListHtml() {
      const kw = roomFilterKeyword.trim().toLowerCase();
      const filtered = state.savedRooms.filter((r) => {
        if (roomStatusFilter === "watching" && !state.watchingIds.includes(Number(r.room_id)))
          return false;
        if (roomStatusFilter === "live" && Number(r.live_status) !== 1)
          return false;
        if (kw && !String(r.uname).toLowerCase().includes(kw) && !String(r.title).toLowerCase().includes(kw) && !String(r.room_id).includes(kw))
          return false;
        return true;
      });
      return filtered.length === 0 ? `<div class="bw-pop-loading">暂无符合条件的主播，点击「+ 添加」或「关注开播」添加</div>` : `<div class="bw-room-grid">` + filtered.map((r, idx) => {
        const rawRid = r.room_id ?? r.roomid ?? r.id ?? "";
        const rid = Number(rawRid) || -(idx + 1);
        const matchRid = Number(rawRid) || 0;
        const watching = state.watchingIds.includes(matchRid);
        const isLive = Number(r.live_status ?? r.liveStatus ?? 0) === 1;
        const isMain = mainSelected(matchRid) && watching;
        return `
            <div class="bw-room-card ${watching ? "watching" : ""}">
              <div class="bw-room-head">
                <img class="bw-avatar" src="${formatAvatarUrl(r.face)}" alt="" />
                <div class="bw-room-info">
                  <div class="bw-room-name">
                    ${escapeHtml(r.uname)}
                    ${isLive ? '<span class="bw-badge-live">LIVE</span>' : '<span class="bw-badge-off">未播</span>'}
                    ${isMain ? '<span class="bw-badge-main">主屏</span>' : ""}
                  </div>
                  <div class="bw-room-title">${escapeHtml(r.title || `房间 ${matchRid || rid}`)}</div>
            </div>
              </div>
              <div class="bw-room-ops bw-ops-saved">
                <button type="button" class="bw-mini-btn ${r.notify ? "notify-on" : ""}" data-notify-room="${rid}" title="${r.notify ? "已开启开播提醒（点击关闭）" : "开启开播提醒"}">🔔</button>
                <button type="button" class="bw-mini-btn ${r.autoWatch ? "active" : ""}" data-autowatch-room="${rid}" title="${r.autoWatch ? "已开启：开播自动加入导播画面" : "开启开播自动上屏"}">⚡</button>
                <button type="button" class="bw-mini-btn ${watching ? "active" : ""}" data-watch-room="${rid}">${watching ? "在看" : "观看"}</button>
                <button type="button" class="bw-mini-btn danger" data-del-room="${rid}" title="移除">✕</button>
              </div>
            </div>
          `;
      }).join("") + `</div>`;
    }
    return function renderSaved(container, subTabsHtml, renderRoomsTab) {
      const existing = container.querySelector("#bw-room-filter");
      if (existing && existing === document.activeElement) {
        container.querySelector(".bw-subtabs").outerHTML = subTabsHtml.trim();
        refreshList(container, renderRoomsTab);
        return;
      }
      container.innerHTML = `
      ${subTabsHtml}
      <div class="bw-filter-bar">
        <input type="text" id="bw-room-filter" class="bw-input sm" placeholder="筛选主播 / 标题 / 房号…" value="${escapeHtml(roomFilterKeyword)}" />
        <button class="bw-mini-btn ${roomStatusFilter === "all" ? "active" : ""}" data-status-f="all">全部</button>
        <button class="bw-mini-btn ${roomStatusFilter === "live" ? "active" : ""}" data-status-f="live">在播</button>
        <button class="bw-mini-btn ${roomStatusFilter === "watching" ? "active" : ""}" data-status-f="watching">在看</button>
      </div>
      ${savedListHtml()}
    `;
      const fInput = container.querySelector("#bw-room-filter");
      let composing = false;
      function applyFilter() {
        if (roomFilterKeyword === fInput.value) return;
        roomFilterKeyword = fInput.value;
        refreshList(container, renderRoomsTab);
      }
      fInput.addEventListener("compositionstart", () => {
        composing = true;
      });
      fInput.addEventListener("compositionend", () => {
        composing = false;
        applyFilter();
      });
      fInput.addEventListener("input", (event) => {
        if (!composing && !event.isComposing) applyFilter();
      });
      container.querySelectorAll("[data-status-f]").forEach((b) => {
        b.addEventListener("click", () => {
          roomStatusFilter = b.dataset.statusF;
          renderRoomsTab(container);
        });
      });
      bindCards(container, renderRoomsTab);
    };
    function refreshList(container, renderRoomsTab) {
      container.querySelector(".bw-filter-bar").nextElementSibling.outerHTML = savedListHtml();
      bindCards(container, renderRoomsTab);
    }
    function bindCards(container, renderRoomsTab) {
      container.querySelectorAll("[data-notify-room]").forEach((b) => {
        b.addEventListener("click", () => {
          const rid = Number(b.dataset.notifyRoom);
          const item = state.savedRooms.find((r) => Number(r.room_id) === rid);
          if (!item) return;
          item.notify = !item.notify;
          saveState();
          const inst = activeInstances.get(rid);
          if (inst && inst.btnNotify)
            inst.btnNotify.classList.toggle("active", item.notify);
          showToast(
            item.notify ? `已开启 ${item.uname} 开播提醒` : `已关闭 ${item.uname} 开播提醒`
          );
          renderRoomsTab(container);
        });
      });
      container.querySelectorAll("[data-autowatch-room]").forEach((btn, i) => {
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const rid = Number(btn.dataset.autowatchRoom);
          const card = btn.closest(".bw-room-card");
          const unameText = card?.querySelector(".bw-room-name")?.firstChild?.textContent?.trim() || `房间 ${rid}`;
          let item = state.savedRooms.find(
            (r) => Number.isFinite(rid) && rid > 0 && (Number(r.room_id) === rid || Number(r.roomid) === rid || Number(r.id) === rid || Number(r.short_id) === rid)
          ) || state.savedRooms.find(
            (r) => unameText && String(r.uname || "").trim() === unameText
          ) || state.savedRooms[i];
          if (!item && rid > 0) {
            item = {
              room_id: rid,
              uname: unameText,
              title: card?.querySelector(".bw-room-title")?.textContent?.trim() || "",
              face: card?.querySelector("img.bw-avatar")?.src || "",
              live_status: card?.querySelector(".bw-badge-live") ? 1 : 0,
              notify: true,
              autoWatch: false
            };
            state.savedRooms.unshift(item);
          }
          if (!item) {
            showToast("无法识别该直播间编号", true);
            return;
          }
          favorites.toggleAutoWatch(item);
          saveState();
          btn.classList.toggle("active", item.autoWatch);
          showToast(
            item.autoWatch ? `已开启 ${item.uname || unameText} 开播自动上屏` : `已关闭 ${item.uname || unameText} 开播自动上屏`
          );
          renderRoomsTab(container);
        });
      });
      container.querySelectorAll("[data-watch-room]").forEach((b) => {
        b.addEventListener("click", () => {
          const rid = Number(b.dataset.watchRoom);
          if (state.watchingIds.includes(rid)) removeWatchingRoom(rid);
          else addWatchingRoom(rid);
        });
      });
      container.querySelectorAll("[data-del-room]").forEach((b) => {
        b.addEventListener("click", () => {
          const rid = Number(b.dataset.delRoom);
          favorites.removeFavorite(rid);
          if (rid > 0) {
            removeWatchingRoom(rid);
          } else {
            saveState();
            renderRoomsTab(container);
          }
        });
      });
    }
  }

  // src/rooms/following.js
  //! src/rooms/following.js · 一个关注页持有一个分页器。重试沿用原页码，退出后丢弃迟到的响应。
  function createFollowingPager(fetchFollowingPage) {
    const rooms = /* @__PURE__ */ new Map();
    let disposed = false;
    const pager = {
      rooms,
      page: 0,
      loading: false,
      hasMore: true,
      error: "",
      dispose() {
        disposed = true;
      },
      async loadMore() {
        if (disposed || pager.loading || !pager.hasMore) return [];
        pager.loading = true;
        pager.error = "";
        try {
          const result = await fetchFollowingPage(pager.page + 1);
          if (disposed) return [];
          const batch = /* @__PURE__ */ new Map();
          for (const room of result.list) {
            if (!rooms.has(room.room_id)) batch.set(room.room_id, room);
          }
          for (const [rid, room] of batch) rooms.set(rid, room);
          pager.page++;
          pager.hasMore = result.hasMore && !(result.liveCount >= 0 && rooms.size >= result.liveCount);
          return [...batch.values()];
        } catch (err) {
          if (!disposed) pager.error = err.message || "获取关注列表失败";
          return [];
        } finally {
          pager.loading = false;
        }
      }
    };
    return pager;
  }

  // src/ui/rooms/following.js
  //! src/ui/rooms/following.js · 保持已加载卡片和滚动位置，离开此页时断开观察器。
  function createFollowingPanel({
    state,
    favorites,
    saveState,
    showToast,
    renderSidebarContent,
    fetchFollowingPage,
    addWatchingRoom,
    removeWatchingRoom
  }) {
    let followingView = null;
    function disposeFollowing() {
      if (!followingView) return;
      followingView.dispose();
      followingView.observer.disconnect();
      followingView = null;
    }
    function renderFollowingTab(container, subTabsHtml) {
      if (followingView) {
        followingView.refresh(subTabsHtml);
        return;
      }
      const view = followingView = createFollowingPager(fetchFollowingPage);
      const { rooms } = view;
      container.innerHTML = `${subTabsHtml}
      <div class="bw-room-grid"></div>
      <div class="bw-follow-footer">
        <span></span>
        <button type="button" class="bw-mini-btn active">加载更多</button>
      </div>`;
      const grid = container.querySelector(".bw-room-grid");
      const footer = container.querySelector(".bw-follow-footer");
      const status = footer.querySelector("span");
      const button = footer.querySelector("button");
      function renderCard(r) {
        const watching = state.watchingIds.includes(r.room_id);
        const savedItem = state.savedRooms.find(
          (s) => Number(s.room_id) === r.room_id
        );
        const notifyOn = Boolean(savedItem?.notify);
        return `
        <div class="bw-room-card ${watching ? "watching" : ""}">
          <div class="bw-room-head">
            <img class="bw-avatar" loading="lazy" src="${escapeHtml(formatAvatarUrl(r.face))}" alt="" />
            <div class="bw-room-info">
              <div class="bw-room-name">${escapeHtml(r.uname)} <span class="bw-badge-live">LIVE</span></div>
              <div class="bw-room-title">${escapeHtml(r.title)}</div>
            </div>
          </div>
          <div class="bw-room-ops bw-ops-even">
            <button class="bw-mini-btn ${notifyOn ? "notify-on" : ""}" data-pin-follow="${r.room_id}" title="切换开播提醒">${notifyOn ? "🔔 已设" : "🔔 提醒"}</button>
            <button class="bw-mini-btn ${watching ? "active" : ""}" data-toggle-follow="${r.room_id}">${watching ? "观看中" : "观看"}</button>
          </div>
        </div>
      `;
      }
      view.refresh = (tabs) => {
        const top = container.scrollTop;
        container.querySelector(".bw-subtabs").outerHTML = tabs;
        grid.innerHTML = Array.from(rooms.values(), renderCard).join("");
        container.scrollTop = top;
      };
      grid.addEventListener("click", (event) => {
        const button2 = event.target.closest("[data-pin-follow], [data-toggle-follow]");
        if (!button2) return;
        const rid = Number(button2.dataset.pinFollow || button2.dataset.toggleFollow);
        const item = rooms.get(rid);
        if (!item) return;
        if (button2.dataset.pinFollow) {
          const exist = state.savedRooms.find(
            (s) => Number(s.room_id) === rid
          );
          if (exist) {
            exist.notify = !exist.notify;
            showToast(
              exist.notify ? `已开启 ${exist.uname} 开播提醒` : `已关闭 ${exist.uname} 开播提醒`
            );
          } else {
            favorites.addFavorite({ notify: true, autoWatch: false, ...item });
            showToast(`已开启 ${item.uname} 开播提醒`);
          }
          saveState();
          renderSidebarContent();
        } else {
          if (!state.savedRooms.some((s) => Number(s.room_id) === rid)) {
            favorites.addFavorite({ notify: true, autoWatch: false, ...item }, true);
          }
          if (state.watchingIds.includes(rid)) removeWatchingRoom(rid);
          else addWatchingRoom(rid);
        }
      });
      function updateFooter() {
        const count = `已加载 ${rooms.size} 个直播间`;
        status.textContent = view.error || (view.loading ? "正在加载关注直播间…" : view.hasMore ? count : rooms.size ? `${count} · 已到底` : "当前暂无关注主播开播");
        button.hidden = view.loading || !view.hasMore;
        button.textContent = view.error ? "重试" : "加载更多";
      }
      async function loadMore() {
        if (view !== followingView || view.loading || !view.hasMore) return;
        view.observer.disconnect();
        const pending = view.loadMore();
        updateFooter();
        const batch = await pending;
        if (view !== followingView) return;
        grid.insertAdjacentHTML("beforeend", batch.map(renderCard).join(""));
        updateFooter();
        if (batch.length && view.hasMore) view.observer.observe(footer);
      }
      button.addEventListener("click", loadMore);
      view.observer = new IntersectionObserver((entries) => {
        if (footer.isConnected && entries.some((entry) => entry.isIntersecting)) loadMore();
      }, { root: container, rootMargin: "0px 0px 160px 0px" });
      container.scrollTop = 0;
      loadMore();
    }
    return { renderFollowingTab, disposeFollowing };
  }

  // src/ui/rooms/alerts.js
  //! src/ui/rooms/alerts.js · 本次会话的开播提醒、未读状态和手动检测。
  function createAlertsPanel({
    state,
    liveAlertLogs,
    setMainRoom,
    showToast,
    updateUnreadAlertBadge,
    renderSidebarContent,
    addWatchingRoom,
    checkLiveStatusChanges
  }) {
    return function renderAlerts(container, subTabsHtml) {
      liveAlertLogs.forEach((x) => {
        x.read = true;
      });
      updateUnreadAlertBadge();
      const headerBar = `
      <div class="bw-filter-bar">
        <span class="bw-hint" style="flex:1;">监控中：${state.savedRooms.filter((r) => r.notify).length} 位收藏主播${state.notifyAllFollowing ? " + 全部B站关注" : ""}</span>
        <button class="bw-mini-btn" id="bw-alert-check-now">立即检测</button>
        <button class="bw-mini-btn" id="bw-alert-clear">清空</button>
      </div>
    `;
      const logsHtml = liveAlertLogs.length === 0 ? `<div class="bw-pop-loading">暂无新的开播动态。当收藏或关注的主播开播时，这里和桌面会立即通知你。</div>` : `<div class="bw-room-grid">` + liveAlertLogs.map(
        (a) => `
          <div class="bw-room-card">
            <div class="bw-room-head">
              <img class="bw-avatar" src="${formatAvatarUrl(a.face)}" alt="" />
              <div class="bw-room-info">
                <div class="bw-room-name">${escapeHtml(a.uname)} <span class="bw-badge-live">${formatTimeShort(a.ts)} 开播</span></div>
                <div class="bw-room-title">${escapeHtml(a.title)}</div>
              </div>
            </div>
            <div class="bw-room-ops bw-ops-even">
              <button class="bw-mini-btn active" data-log-watch="${a.room_id}">观看</button>
              <button class="bw-mini-btn" data-log-main="${a.room_id}">主屏</button>
            </div>
          </div>
        `
      ).join("") + `</div>`;
      container.innerHTML = `${subTabsHtml}${headerBar}${logsHtml}`;
      container.querySelector("#bw-alert-check-now").addEventListener("click", async () => {
        showToast("正在检测最新开播状态…");
        await checkLiveStatusChanges(false);
        renderSidebarContent();
      });
      container.querySelector("#bw-alert-clear").addEventListener("click", () => {
        liveAlertLogs.length = 0;
        renderSidebarContent();
      });
      container.querySelectorAll("[data-log-watch]").forEach((b) => {
        b.addEventListener(
          "click",
          () => addWatchingRoom(Number(b.dataset.logWatch))
        );
      });
      container.querySelectorAll("[data-log-main]").forEach((b) => {
        b.addEventListener(
          "click",
          () => setMainRoom(Number(b.dataset.logMain), true)
        );
      });
    };
  }

  // src/ui/rooms/history.js
  //! src/ui/rooms/history.js · 最近观看、续播与历史记录操作。
  function createHistoryPanel({
    state,
    saveState,
    ensureActiveVodCollectionLoaded,
    startVodDashPlayback,
    playVodSideBySide,
    syncGridSlots,
    renderSidebarContent,
    loadVodHistoryList,
    saveVodHistoryList,
    removeVodHistoryItem
  }) {
    return function renderVodRecentHistory(containerEl, searchInputEl, searchBtnEl) {
      if (!containerEl) return;
      const list = loadVodHistoryList();
      if (list.length === 0) {
        containerEl.innerHTML = `
        <div style="text-align:center;color:#8b95a5;font-size:12px;line-height:1.7;padding:28px 14px;">
          输入关键词、BV号或 av号搜索主站视频，点击「同屏」即可边看直播边看视频（支持倍速与CC字幕）
        </div>
      `;
        return;
      }
      const rowsHtml = list.map((item) => {
        const isMultiPart = item.totalPages > 1 || item.page > 1 || Boolean(item.partTitle);
        const epTag = isMultiPart ? `P${item.page}${item.partTitle ? ` · ${escapeHtml(item.partTitle)}` : ""}` : "";
        const timeTag = item.lastSec > 3 ? `${formatDurationSec(item.lastSec)}${item.durSec > 0 ? ` / ${formatDurationSec(item.durSec)}` : ""}` : "刚刚开始";
        return `
          <div class="bw-vod-hist-item" data-series="${escapeHtml(item.seriesKey)}">
            <div class="bw-vod-hist-info">
              <div class="bw-vod-hist-title" title="${escapeHtml(item.title)}">
                ${escapeHtml(item.title)}
              </div>
              ${epTag ? `<div class="bw-vod-hist-ep" title="${epTag}">${epTag}</div>` : ""}
              <div class="bw-vod-hist-meta">
                <span class="bw-vod-hist-time">⏱ ${timeTag}</span>
                ${item.author ? `<span class="bw-vod-hist-author" title="${escapeHtml(item.author)}">${escapeHtml(item.author)}</span>` : ""}
              </div>
            </div>
            <div class="bw-vod-hist-ops">
              <button type="button" class="bw-mini-btn active bw-vod-hist-play" data-series="${escapeHtml(item.seriesKey)}">继续播放</button>
              ${item.bvid || item.aid ? `<button type="button" class="bw-mini-btn bw-vod-hist-parts" data-series="${escapeHtml(item.seriesKey)}" title="展开视频/合集分P列表">选集</button>` : ""}
              <button type="button" class="bw-mini-btn danger bw-vod-hist-del" data-series="${escapeHtml(item.seriesKey)}" title="移除记录">✕</button>
            </div>
          </div>
        `;
      }).join("");
      containerEl.innerHTML = `
      <div class="bw-vod-hist-box">
        <div class="bw-vod-hist-headbar">
          <span class="bw-vod-hist-headbar-title">最近播放 (${list.length})</span>
          <button type="button" class="bw-vod-hist-clear">清空</button>
        </div>
        ${rowsHtml}
      </div>
    `;
      containerEl.querySelectorAll(".bw-vod-hist-play").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const key = btn.dataset.series;
          const target = loadVodHistoryList().find((it) => it.seriesKey === key);
          if (!target) return;
          const nextVod = {
            ...target.vodSnapshot || {},
            bvid: target.bvid,
            aid: target.aid,
            cid: target.cid,
            page: target.page,
            partTitle: target.partTitle,
            totalPages: target.totalPages,
            title: target.title,
            author: target.author,
            cover: target.cover
          };
          const prevVodKey = document.querySelector("[data-vod-tile]")?.dataset.vodKey || "";
          state.activeVod = nextVod;
          saveState();
          syncGridSlots();
          if (typeof ensureActiveVodCollectionLoaded === "function") {
            ensureActiveVodCollectionLoaded();
          }
          if (typeof renderSidebarContent === "function") {
            renderSidebarContent();
          }
          const existingTile = document.querySelector("[data-vod-tile]");
          if (existingTile && prevVodKey && existingTile.dataset.vodKey === prevVodKey && typeof startVodDashPlayback === "function") {
            startVodDashPlayback(existingTile, nextVod, target.lastSec || 0);
          }
        });
      });
      containerEl.querySelectorAll(".bw-vod-hist-parts").forEach((btn) => {
        btn.addEventListener("click", () => {
          const seriesKey = btn.dataset.series || "";
          const target = list.find((it) => it.seriesKey === seriesKey);
          if (!target) return;
          const nextVod = {
            bvid: target.bvid || "",
            aid: target.aid || 0,
            cid: target.cid || 0,
            page: target.page || 1,
            partTitle: target.partTitle || "",
            title: target.title || "",
            author: target.author || "",
            pic: target.cover || target.vodSnapshot?.pic || "",
            duration: target.durSec || target.vodSnapshot?.duration || 0,
            totalPages: target.totalPages || 1
          };
          if (typeof playVodSideBySide === "function") {
            playVodSideBySide(nextVod);
          }
        });
      });
      containerEl.querySelectorAll(".bw-vod-hist-del").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          removeVodHistoryItem(btn.dataset.series);
          renderVodRecentHistory(containerEl, searchInputEl, searchBtnEl);
        });
      });
      containerEl.querySelector(".bw-vod-hist-clear")?.addEventListener("click", (e) => {
        e.stopPropagation();
        saveVodHistoryList([]);
        renderVodRecentHistory(containerEl, searchInputEl, searchBtnEl);
      });
    };
  }

  // src/ui/rooms/video.js
  //! src/ui/rooms/video.js · 主站快捷控、搜索与合集选集。合集加载状态与播放器共享。
  function createVideoPanel({
    state,
    collection,
    hasActiveVod,
    saveState,
    classic,
    toggleVodAudioOnly,
    ensureActiveVodCollectionLoaded,
    renderVodRecentHistory,
    playVodSideBySide,
    closeVodSideBySide,
    mainSelected,
    loadVodHistoryList,
    vodDetailCache,
    searchMainSiteVideos
  }) {
    const director = state.director;
    const { getEffectiveMainSlotId, clearMainSlot, setMainSlot } = classic;
    let vodSearchResults = [];
    let vodSearching = false;
    let vodSearchError = "";
    return function renderQuickVideo(container, subTabsHtml, renderRoomsTab, quickMenuHtml) {
      if (hasActiveVod()) ensureActiveVodCollectionLoaded();
      let activeVodCard = "";
      let currentEpisodes = [];
      if (hasActiveVod()) {
        const activeKey = getVodCacheKey(state.activeVod);
        const col = vodDetailCache.get(activeKey);
        const isLoadingCol = collection.loadingKey === activeKey && !vodDetailCache.has(activeKey);
        const vodIsMain = mainSelected(VOD_SLOT_ID);
        const vodAo = Boolean(state.vodAudioOnly);
        let collectionHtml = "";
        if (isLoadingCol) {
          collectionHtml = `<div class="bw-vod-col-loading">正在读取合集与选集列表…</div>`;
        } else if (col && Array.isArray(col.sections) && col.sections.length > 0) {
          const safeSecIdx = Math.min(
            Math.max(0, collection.section),
            col.sections.length - 1
          );
          const curSection = col.sections[safeSecIdx];
          currentEpisodes = curSection?.episodes || [];
          const sectionTabsHtml = col.sections.length > 1 ? `<div class="bw-vod-sec-tabs">` + col.sections.map(
            (sec, idx) => `
              <button type="button" class="bw-mini-btn ${idx === safeSecIdx ? "active" : ""}" data-vod-sec="${idx}">
                ${escapeHtml(sec.title)}
              </button>
            `
          ).join("") + `</div>` : "";
          const epRowsHtml = currentEpisodes.map((ep, idx) => {
            const isPlaying = state.activeVod.bvid && ep.bvid === state.activeVod.bvid && Number(state.activeVod.page || 1) === Number(ep.page || 1) || !state.activeVod.bvid && ep.aid && Number(ep.aid) === Number(state.activeVod.aid) && Number(state.activeVod.page || 1) === Number(ep.page || 1);
            return `
            <button type="button" class="bw-vod-ep-row ${isPlaying ? "active" : ""}" data-vod-ep-idx="${idx}">
              <span class="bw-vod-ep-title">${isPlaying ? "▶ " : ""}${escapeHtml(ep.title)}</span>
              <span class="bw-vod-ep-dur">${escapeHtml(ep.duration || "")}</span>
            </button>
          `;
          }).join("");
          const displayPos = col.kind === "pages" ? Number(state.activeVod.page || 1) : col.currentPos;
          collectionHtml = `
          <div class="bw-vod-col-box">
            <div class="bw-vod-col-head">
              <span class="bw-vod-col-title">${escapeHtml(col.title)}</span>
              <span class="bw-hint">${displayPos ? `${displayPos}/` : ""}${col.totalCount}集</span>
            </div>
            ${sectionTabsHtml}
            <div class="bw-vod-ep-list">${epRowsHtml}</div>
          </div>
        `;
        }
        activeVodCard = `
        <div class="bw-card bw-vod-active-card">
          <div class="bw-card-title">正在同屏播放主站视频</div>
          <div class="bw-vod-active-title">${escapeHtml(state.activeVod.title)}</div>
          <div class="bw-hint">${escapeHtml(state.activeVod.author || "")} ${state.activeVod.bvid ? `· ${escapeHtml(state.activeVod.bvid)}` : ""}</div>
          <div class="bw-room-ops bw-ops-vod-active">
            <button type="button" class="bw-mini-btn ${vodIsMain ? "active" : ""}" id="bw-vod-main-btn">${vodIsMain ? "★ 主屏" : "主屏"}</button>
            <button type="button" class="bw-mini-btn ${vodAo ? "active" : ""}" id="bw-vod-ao-btn">${vodAo ? "纯音频" : "画面"}</button>
            <button type="button" class="bw-mini-btn danger" id="bw-vod-close-btn" title="关闭视频同屏">✕</button>
          </div>
          ${collectionHtml}
        </div>
      `;
      }
      const hasHistory = loadVodHistoryList().length > 0;
      const resultsHtml = vodSearching ? `<div class="bw-pop-loading">正在搜索 B站主站视频…</div>` : vodSearchError ? `<div class="bw-pop-error">${escapeHtml(vodSearchError)}</div>` : vodSearchResults.length === 0 ? hasHistory ? `<div id="bw-vod-recent-mount"></div>` : `<div class="bw-pop-loading">输入关键词、BV号或 av号搜索主站视频，点击「同屏」即可边看直播边看视频（支持倍速与CC字幕）</div>` : `<div class="bw-vod-list">` + vodSearchResults.map(
        (v, idx) => `
              <div class="bw-vod-item">
                <div class="bw-vod-head">
                  <img class="bw-vod-thumb" src="${formatCoverUrl(v.pic)}" alt="" loading="lazy" />
                  <div class="bw-room-info">
                    <div class="bw-vod-title" title="${escapeHtml(v.title)}">${escapeHtml(v.title)}</div>
                    <div class="bw-vod-meta">${escapeHtml(v.author)}${v.duration ? ` · ${escapeHtml(v.duration)}` : ""}${v.bvid ? ` · ${escapeHtml(v.bvid)}` : ""}</div>
                  </div>
                </div>
                <div class="bw-vod-ops">
                  <button type="button" class="bw-mini-btn active" data-vod-play-idx="${idx}">同屏</button>
              </div>
                <button type="button" class="bw-mini-btn active" data-vod-play-idx="${idx}">同屏</button>
              </div>
            `
      ).join("") + `</div>`;
      container.innerHTML = `
      ${subTabsHtml}
      ${quickMenuHtml}
      <div class="bw-card">
        <div class="bw-row-gap">
          <input type="text" id="bw-vod-search-input" class="bw-input sm" placeholder="搜索主站视频或输入 BV/av 号…" value="${escapeHtml(state.vodKeyword || "")}" />
          <button type="button" id="bw-vod-search-btn" class="bw-primary-btn sm">搜索</button>
        </div>
      </div>
      ${activeVodCard}
      ${resultsHtml}
    `;
      const vodInput = container.querySelector("#bw-vod-search-input");
      const vodBtn = container.querySelector("#bw-vod-search-btn");
      const recentMount = container.querySelector("#bw-vod-recent-mount");
      if (recentMount) {
        renderVodRecentHistory(recentMount, vodInput, vodBtn);
      }
      const doVodSearch = async () => {
        const kw = vodInput.value.trim();
        state.vodKeyword = kw;
        saveState();
        if (!kw) {
          vodSearchResults = [];
          vodSearchError = "";
          renderRoomsTab(container);
          return;
        }
        vodSearching = true;
        vodSearchError = "";
        renderRoomsTab(container);
        try {
          vodSearchResults = await searchMainSiteVideos(kw);
        } catch (err) {
          vodSearchError = err.message || "搜索失败";
          vodSearchResults = [];
        } finally {
          vodSearching = false;
          renderRoomsTab(container);
        }
      };
      vodBtn?.addEventListener("click", doVodSearch);
      vodInput?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") doVodSearch();
      });
      container.querySelector("#bw-vod-main-btn")?.addEventListener("click", () => {
        if (!director.mode && getEffectiveMainSlotId() === VOD_SLOT_ID) clearMainSlot(true);
        else setMainSlot(VOD_SLOT_ID, true);
      });
      container.querySelector("#bw-vod-ao-btn")?.addEventListener("click", () => {
        toggleVodAudioOnly();
      });
      container.querySelector("#bw-vod-close-btn")?.addEventListener("click", () => {
        closeVodSideBySide();
      });
      container.querySelectorAll("[data-vod-sec]").forEach((b) => {
        b.addEventListener("click", () => {
          collection.section = Number(b.dataset.vodSec);
          renderRoomsTab(container);
        });
      });
      container.querySelectorAll("[data-vod-ep-idx]").forEach((b) => {
        b.addEventListener("click", () => {
          const ep = currentEpisodes[Number(b.dataset.vodEpIdx)];
          if (ep) {
            const col = vodDetailCache.get(getVodCacheKey(state.activeVod));
            const payload = col && col.kind === "pages" ? Object.assign({}, ep, {
              title: col.title || state.activeVod.title,
              partTitle: ep.title,
              totalPages: col.totalCount
            }) : ep;
            playVodSideBySide(payload, { keepSectionIdx: true });
          }
        });
      });
      container.querySelectorAll("[data-vod-play-idx]").forEach((b) => {
        b.addEventListener("click", () => {
          const item = vodSearchResults[Number(b.dataset.vodPlayIdx)];
          if (item) playVodSideBySide(item);
        });
      });
    };
  }

  // src/ui/rooms/quick.js
  //! src/ui/rooms/quick.js · 快捷控中的直播间画面、线路和主站控制条。
  function createQuickPanel({
    state,
    QN_LABELS,
    activeInstances,
    hasActiveVod,
    saveState,
    getAudioPref,
    getStreamPref,
    isRoomAudioOnly,
    classic,
    toggleVodAudioOnly,
    applyRoomAudioState,
    showToast,
    startVodDashPlayback,
    closeVodSideBySide,
    loadStreamIntoInstance,
    mainSelected,
    syncGridSlots,
    getRoomDisplayName,
    removeWatchingRoom
  }) {
    const director = state.director;
    const { getEffectiveMainSlotId, clearMainSlot, setMainSlot, setMainRoom } = classic;
    return function renderQuick(container, subTabsHtml, renderRoomsTab, quickMenuHtml) {
      const watchingList = state.watchingIds.map(Number).filter(Boolean);
      const allMuted = watchingList.length > 0 && watchingList.every((id) => Boolean(getAudioPref(id).muted));
      const hideAudioOnly = !state.audioOccupyScreen;
      const vodQuickRowHtml = hasActiveVod() ? (() => {
        const vodIsMain = mainSelected(VOD_SLOT_ID);
        const vodAo = Boolean(state.vodAudioOnly);
        return `
            <div class="bw-room-card watching bw-qk-card">
              <div class="bw-room-info">
                <div class="bw-room-name"><span class="bw-badge-vod">主站视频</span> ${escapeHtml(state.activeVod.title)}</div>
                <div class="bw-room-title">${escapeHtml(state.activeVod.author || "")}${state.activeVod.bvid ? ` · ${escapeHtml(state.activeVod.bvid)}` : ""}</div>
              </div>
              <div class="bw-room-ops">
                <button type="button" class="bw-mini-btn ${vodIsMain ? "active" : ""}" id="bw-qk-vod-main">${vodIsMain ? "★ 主屏" : "主屏"}</button>
                <button type="button" class="bw-mini-btn ${vodAo ? "active" : ""}" id="bw-qk-vod-ao">${vodAo ? "纯音频" : "画面"}</button>
                <button type="button" class="bw-mini-btn" id="bw-qk-vod-refresh" title="刷新视频流">↻</button>
                <button type="button" class="bw-mini-btn danger" id="bw-qk-vod-close" title="关闭视频">✕</button>
              </div>
            </div>
          `;
      })() : "";
      const quickRowsHtml = watchingList.length === 0 && !hasActiveVod() ? `<div class="bw-pop-loading">当前没有正在观看的直播间或主站视频</div>` : watchingList.map((rid) => {
        const name = getRoomDisplayName(rid);
        const isMain = mainSelected(rid);
        const ao = isRoomAudioOnly(rid);
        const inst = activeInstances.get(rid);
        const sPref = getStreamPref(rid);
        const info = inst?.streamInfo;
        const qnList = info?.acceptQn?.length ? info.acceptQn : [1e4, 400, 250, 150];
        const curQn = Number(
          sPref.qn || info?.currentQn || state.defaultQn || 1e4
        );
        const qnOpts = qnList.map(
          (q) => `<option value="${q}" ${Number(q) === curQn ? "selected" : ""}>${QN_LABELS[q] || q}</option>`
        ).join("");
        const lineIdx = info?.lines?.length ? sPref.lineIdx >= 0 && sPref.lineIdx < info.lines.length ? sPref.lineIdx : 0 : 0;
        const lineOpts = info?.lines?.length ? info.lines.map(
          (l, idx) => `<option value="${idx}" ${idx === lineIdx ? "selected" : ""}>${escapeHtml(l.label)}</option>`
        ).join("") : `<option value="0">默认线路</option>`;
        return `
            <div class="bw-room-card watching bw-qk-card">
              <div class="bw-room-info">
                <div class="bw-room-name">${escapeHtml(name)} (${rid})</div>
                <div class="bw-row-gap sm" style="margin-top:6px;">
                  <select class="bw-select sm" data-qk-qn="${rid}" title="切换清晰度">${qnOpts}</select>
                  <select class="bw-select sm" data-qk-line="${rid}" title="切换线路">${lineOpts}</select>
                </div>
              </div>
              <div class="bw-room-ops">
                <button type="button" class="bw-mini-btn ${isMain ? "active" : ""}" data-qk-main="${rid}">${isMain ? "★ 主屏" : "主屏"}</button>
                <button type="button" class="bw-mini-btn ${ao ? "active" : ""}" data-qk-ao="${rid}">${ao ? "纯音频" : "画面"}</button>
                <button type="button" class="bw-mini-btn" data-qk-refresh="${rid}" title="刷新直播流">↻</button>
                <button type="button" class="bw-mini-btn danger" data-qk-close="${rid}" title="关闭直播间">✕</button>
              </div>
            </div>
          `;
      }).join("");
      container.innerHTML = `
      ${subTabsHtml}
      ${quickMenuHtml}
      <div class="bw-card">
        <div class="bw-card-title">在看直播间快捷控制 (${watchingList.length})</div>
        <div class="bw-row-gap">
          <button type="button" class="bw-mini-btn ${allMuted ? "active" : ""}" id="bw-qk-mute-all">${allMuted ? "取消全部静音" : "全部静音"}</button>
          <button type="button" class="bw-mini-btn ${hideAudioOnly ? "active" : ""}" id="bw-qk-hide-ao">${hideAudioOnly ? "已隐藏纯音频" : "隐藏纯音频"}</button>
        </div>
      </div>
      <div class="bw-room-grid">${vodQuickRowHtml}${quickRowsHtml}</div>
    `;
      container.querySelector("#bw-qk-vod-main")?.addEventListener("click", () => {
        if (!director.mode && getEffectiveMainSlotId() === VOD_SLOT_ID) clearMainSlot(true);
        else setMainSlot(VOD_SLOT_ID, true);
      });
      container.querySelector("#bw-qk-vod-ao")?.addEventListener("click", () => {
        toggleVodAudioOnly();
      });
      container.querySelector("#bw-qk-vod-refresh")?.addEventListener("click", () => {
        const vodTile = document.querySelector("[data-vod-tile]");
        if (!vodTile || !state.activeVod) return;
        if (state.vodUseEmbed) {
          const iframe = vodTile.querySelector("iframe");
          if (iframe) iframe.src = iframe.src;
        } else {
          const vEl = vodTile.querySelector(".bw-vod-video");
          const curPos = vEl && Number.isFinite(vEl.currentTime) ? vEl.currentTime : 0;
          startVodDashPlayback(vodTile, state.activeVod, curPos);
        }
        showToast("已刷新主站视频流");
      });
      container.querySelector("#bw-qk-vod-close")?.addEventListener("click", () => {
        closeVodSideBySide();
      });
      container.querySelector("#bw-qk-mute-all")?.addEventListener("click", () => {
        const nextMute = !allMuted;
        for (const rid of watchingList) {
          getAudioPref(rid).muted = nextMute;
          applyRoomAudioState(rid);
          const inst = activeInstances.get(rid);
          if (inst) inst.btnMute.textContent = nextMute ? "🔇" : "🔊";
        }
        saveState();
        renderRoomsTab(container);
      });
      container.querySelector("#bw-qk-hide-ao")?.addEventListener("click", () => {
        state.audioOccupyScreen = !state.audioOccupyScreen;
        saveState();
        syncGridSlots();
        renderRoomsTab(container);
      });
      container.querySelectorAll("[data-qk-qn]").forEach((sel) => {
        sel.addEventListener("change", () => {
          const rid = Number(sel.dataset.qkQn);
          getStreamPref(rid).qn = Number(sel.value);
          saveState();
          loadStreamIntoInstance(rid, true, 0);
        });
      });
      container.querySelectorAll("[data-qk-line]").forEach((sel) => {
        sel.addEventListener("change", () => {
          const rid = Number(sel.dataset.qkLine);
          getStreamPref(rid).lineIdx = Number(sel.value);
          saveState();
          loadStreamIntoInstance(rid, true, 0);
        });
      });
      container.querySelectorAll("[data-qk-main]").forEach((b) => {
        b.addEventListener("click", () => {
          const rid = Number(b.dataset.qkMain);
          if (!director.mode && Number(getEffectiveMainSlotId()) === rid) clearMainSlot(true);
          else setMainRoom(rid, true);
          renderRoomsTab(container);
        });
      });
      container.querySelectorAll("[data-qk-ao]").forEach((b) => {
        b.addEventListener("click", () => {
          const rid = Number(b.dataset.qkAo);
          getStreamPref(rid).audioOnly = !isRoomAudioOnly(rid);
          saveState();
          syncGridSlots();
          renderRoomsTab(container);
        });
      });
      container.querySelectorAll("[data-qk-refresh]").forEach((b) => {
        b.addEventListener("click", () => {
          const rid = Number(b.dataset.qkRefresh);
          const inst = activeInstances.get(rid);
          if (inst) {
            inst.reconnectAttempts = 0;
            inst.isHandlingDisconnect = false;
            loadStreamIntoInstance(rid, true, 0);
            showToast(`已刷新直播间 (${rid})`);
          }
        });
      });
      container.querySelectorAll("[data-qk-close]").forEach((b) => {
        b.addEventListener("click", () => {
          removeWatchingRoom(Number(b.dataset.qkClose));
        });
      });
    };
  }

  // src/ui/rooms/tabs.js
  //! src/ui/rooms/tabs.js · 直播间子页统一分派。每次子页重绘后只绑定一次顶部按钮。
  function createRoomTabs({
    state,
    liveAlertLogs,
    saveState,
    renderSidebarContent,
    hasActiveVod,
    following,
    renderAdd,
    renderSaved,
    renderQuick,
    renderQuickVideo,
    renderAlerts
  }) {
    function bindRoomSubEvents(container) {
      container.querySelectorAll("[data-room-sub]").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (btn.dataset.roomSub === "following") following.disposeFollowing();
          state.roomSubTab = btn.dataset.roomSub;
          saveState();
          renderSidebarContent();
        });
      });
    }
    function renderRoomsTab(container) {
      state.savedRooms = normalizeSavedRooms(state.savedRooms);
      const unreadCount = liveAlertLogs.filter((x) => !x.read).length;
      const subTabsHtml = `
      <div class="bw-subtabs">
        <button class="bw-subtab ${state.roomSubTab === "saved" ? "active" : ""}" data-room-sub="saved">已收藏 (${state.savedRooms.length})</button>
        <button class="bw-subtab ${state.roomSubTab === "following" ? "active" : ""}" data-room-sub="following">关注开播</button>
        <button class="bw-subtab ${state.roomSubTab === "alerts" ? "active" : ""}" data-room-sub="alerts">🔔 提醒${unreadCount > 0 ? ` (${unreadCount})` : ""}</button>
        <button class="bw-subtab ${state.roomSubTab === "quick" ? "active" : ""}" data-room-sub="quick">快捷控 (${state.watchingIds.length})</button>
        <button class="bw-subtab ${state.roomSubTab === "add" ? "active" : ""}" data-room-sub="add">+ 添加</button>
      </div>
    `;
      if (state.roomSubTab === "following") {
        following.renderFollowingTab(container, subTabsHtml);
      } else if (state.roomSubTab === "add") renderAdd(container, subTabsHtml, renderRoomsTab);
      else if (state.roomSubTab === "alerts") renderAlerts(container, subTabsHtml);
      else if (state.roomSubTab === "quick") {
        const quickMenuHtml = `
        <div class="bw-subtabs sm">
          <button type="button" class="bw-subtab ${state.quickSubTab === "rooms" ? "active" : ""}" data-quick-sub="rooms">直播间控制 (${state.watchingIds.length})</button>
          <button type="button" class="bw-subtab ${state.quickSubTab === "vod" ? "active" : ""}" data-quick-sub="vod">主站视频${hasActiveVod() ? " · 同屏中" : ""}</button>
        </div>
      `;
        const render = state.quickSubTab === "vod" ? renderQuickVideo : renderQuick;
        render(container, subTabsHtml, renderRoomsTab, quickMenuHtml);
        container.querySelectorAll("[data-quick-sub]").forEach((b) => {
          b.addEventListener("click", () => {
            state.quickSubTab = b.dataset.quickSub;
            saveState();
            renderRoomsTab(container);
          });
        });
      } else renderSaved(container, subTabsHtml, renderRoomsTab);
      bindRoomSubEvents(container);
    }
    return renderRoomsTab;
  }

  // src/ui/meters.js
  function updateGainBadge(badge, gain) {
    let text = "", direction = "";
    if (Number.isFinite(gain) && gain > 0) {
      const db = 20 * Math.log10(gain);
      const amount = Math.abs(db).toFixed(1);
      if (amount === "0.0") {
        text = "无补偿 0.0 dB";
      } else if (db > 0) {
        text = `自动调高 +${amount} dB`;
        direction = "up";
      } else {
        text = `自动调低 −${amount} dB`;
        direction = "down";
      }
    }
    if (badge.textContent === text) return;
    badge.textContent = text;
    badge.dataset.direction = direction;
  }
  //! src/ui/meters.js · 混音面板只读电平，关闭或隐藏面板时释放采样节点。
  function createMeters({
    state,
    pageTimers,
    getAudioPref,
    mixSource,
    priorityIds,
    isDuckExempt,
    applyRoomAudioState,
    createLevelTap: createLevelTap2,
    currentBus,
    currentTime
  }) {
    let stopMixerMeters = null;
    function startMixerMeters(container) {
      stopMixerMeters?.();
      if (state.activeTab !== "mixer" || state.sidebarCollapsed || document.hidden) return;
      const cards = Array.from(container.querySelectorAll("[data-mix-meter]"), (panel) => {
        const rid = mixKey(panel.dataset.mixMeter);
        applyRoomAudioState(rid);
        return {
          rid,
          info: panel.querySelector(".bw-audio-info"),
          mix: panel.querySelector(".bw-mix-info"),
          badge: panel.querySelector(".bw-gain-badge"),
          priority: panel.querySelector(".bw-priority-info"),
          rows: Array.from(panel.querySelectorAll(".bw-level"), (row) => ({
            bar: row.querySelector("i"),
            text: row.querySelector("output")
          }))
        };
      });
      if (!cards.length) return;
      const busInfo = container.querySelector(".bw-bus-info");
      let busTap;
      const release = (card) => {
        card.taps?.forEach((tap) => tap.close());
        card.taps = null;
      };
      function update() {
        const mixBus = currentBus();
        if (busInfo && mixBus && state.busLimit) {
          if (!busTap) busTap = createLevelTap2(mixBus.output);
          const db = busTap.readDb();
          const reduction = Math.abs(mixBus.limiter.reduction);
          const status = `总输出 ${db < -60 ? "< −60" : db.toFixed(1)} dBFS · 压缩衰减 ${reduction.toFixed(1)} dB`;
          if (busInfo.textContent !== status) busInfo.textContent = status;
        }
        for (const card of cards) {
          const inst = mixSource(card.rid);
          const video = inst?.video;
          const chain = video?._bwAudioChain;
          if (card.chain !== chain) {
            release(card);
            card.chain = chain;
            if (chain) card.taps = [createLevelTap2(chain.sourceNode), createLevelTap2(chain.pannerNode)];
          }
          const ready = video && video.readyState >= 1;
          const running = chain?.gainNode.context.state === "running";
          let status;
          if (!ready) status = "等待音频";
          else if (!chain && !(video.currentSrc || video.src).startsWith("blob:")) {
            status = `原生音量 ×${(video.muted ? 0 : video.volume).toFixed(2)} · 上限 100% · 不支持增强和总线处理`;
          } else if (!running) status = "音频未就绪 · 点击页面启用";
          else {
            const gain = chain.gainNode.gain.value;
            const reduction = Math.abs(chain.compressorNode.reduction);
            status = `Web Audio · 增益 ×${gain.toFixed(2)} · 压缩衰减 ${reduction.toFixed(1)} dB`;
          }
          card.info.classList.toggle("limited", ready && !running);
          if (card.info.textContent !== status) card.info.textContent = status;
          const pref = running && state.autoLevel ? getAudioPref(card.rid) : null;
          const balancing = pref && !pref.skipLevel && isMixPlaying(video, pref);
          updateGainBadge(card.badge, balancing ? chain.autoGain.gain.value : null);
          let priority = "";
          if (running && state.priorityRoom) {
            if (priorityIds().includes(card.rid)) {
              priority = inst.holdUntil > currentTime() ? "优先发声中" : "优先音源";
            } else if (isDuckExempt(card.rid)) {
              priority = "免避让";
            } else {
              const db = 20 * Math.log10(chain.duckGain.gain.value);
              if (db < -0.1) priority = `避让 ${db.toFixed(1)} dB`;
            }
          }
          if (card.priority.textContent !== priority) card.priority.textContent = priority;
          const hidden = !priority && !card.badge.textContent;
          if (card.mix.hidden !== hidden) card.mix.hidden = hidden;
          card.rows.forEach(({ bar, text }, i) => {
            const db = ready && running ? card.taps[i].readDb() : null;
            const pct = db === null ? 0 : Math.max(0, Math.min(100, (db + 60) * 100 / 60));
            bar.style.width = `${pct.toFixed(1)}%`;
            const value = db === null ? "—" : db < -60 ? "< −60 dB" : `${db.toFixed(1)} dB`;
            if (text.textContent !== value) text.textContent = value;
          });
        }
      }
      pageTimers.every("meters", 80, update);
      stopMixerMeters = () => {
        pageTimers.cancel("meters");
        busTap?.close();
        cards.forEach(release);
        stopMixerMeters = null;
      };
      update();
    }
    return { startMixerMeters, stopMeters: () => stopMixerMeters?.() };
  }

  // src/ui/mixer.js
  var LEVEL_TARGETS = [
    [-30, "轻柔（−6 dB）"],
    [-27, "偏轻（−3 dB）"],
    [-24, "标准（0 dB）"],
    [-21, "偏响（+3 dB）"],
    [-18, "较响（+6 dB）"]
  ];
  function renderLevelTarget(target, expanded) {
    return `
    <div class="bw-level-settings">
      <label class="bw-bus-row">
        <span>目标音量<small>相对标准</small></span>
        <select class="bw-select sm" data-bus="levelTarget">
          ${LEVEL_TARGETS.map(([db, label]) => `<option value="${db}" ${target === db ? "selected" : ""}>${label}</option>`).join("")}
        </select>
      </label>
      <div class="bw-hint">自动调高较轻的声音，调低过响的声音，让各路音量更接近。</div>
      <details ${expanded ? "open" : ""}>
        <summary>专业参数</summary>
        <div>目标电平 <b><span data-level-db>${target}</span> dBFS RMS</b></div>
        <div>平均时间 <b>约 3 秒</b></div>
        <div>每路补偿范围 <b>±12 dB</b></div>
        <p>0 dBFS 是满刻度。平均电平（RMS）低于满刻度，给突然的响声留出空间。目标越接近 0，通常越响。</p>
      </details>
    </div>`;
  }
  //! src/ui/mixer.js · 混音控制面板，播放节点和混音更新由入口提供。
  function createMixerPanel({
    state,
    sources,
    saveState,
    toggleVodAudioOnly,
    routeMixBus,
    resetLevel: resetLevel2,
    updateMixer,
    syncMixTimer,
    applyRoomAudioState,
    syncGridSlots,
    getRoomDisplayName,
    meters
  }) {
    const director = state.director;
    const {
      activeInstances,
      hasActiveVod,
      getAudioPref,
      getStreamPref,
      isRoomAudioOnly,
      mixSource,
      mixSources
    } = sources;
    const { startMixerMeters, stopMeters } = meters;
    return function renderMixerTab(container) {
      stopMeters();
      const hasVodNative = sources.canMix(VOD_SLOT_ID);
      if (state.watchingIds.length === 0 && !hasVodNative) {
        container.innerHTML = `<div class="bw-pop-loading">${hasActiveVod() ? "官方嵌入视频请使用播放器自带的音量控制" : "暂无正在播放的音频流"}</div>`;
        return;
      }
      const expanded = container.querySelector(".bw-level-settings details")?.open;
      const controls = `
      <div class="bw-card bw-bus-card">
        <div class="bw-mixer-head"><b class="bw-room-name">统一混音</b>
          <span class="bw-hint">仅 Web Audio 音源</span>
        </div>
        <div class="bw-mix-switches">
          <label title="以约 3 秒的平均电平自动补偿，最多 ±12 dB">
            <input type="checkbox" data-bus="autoLevel" ${state.autoLevel ? "checked" : ""}>自动响度均衡
          </label>
          <label title="限制多路叠加后的采样峰值，降低爆音风险">
            <input type="checkbox" data-bus="busLimit" ${state.busLimit ? "checked" : ""}>总线限幅
          </label>
        </div>
        ${state.autoLevel ? renderLevelTarget(Number(state.levelTarget), expanded) : ""}
        <label class="bw-bus-row" title="按音量检测发声，音乐也可能触发。主屏未指定或静音时不避让。">音源优先
          <select class="bw-select sm" data-bus="priorityRoom">
            <option value="">关闭</option>
            <option value="main">跟随第一主屏</option>
            <option value="all">跟随全部主屏</option>
            <option value="focus">跟随聚焦画面</option>
            ${director.mode ? director.mains.slice(1).map((_, i) => `<option value="slot:${i + 1}">跟随主屏 ${i + 2}</option>`).join("") : ""}
            ${state.priorityRoom === "multi" ? `<option value="multi">手动优先 · ${state.priorityIds.length} 路</option>` : ""}
            ${hasVodNative ? `<option value="${VOD_SLOT_ID}" ${state.priorityRoom === VOD_SLOT_ID ? "selected" : ""}>主站视频</option>` : ""}
            ${state.watchingIds.map((id) => `<option value="${Number(id)}" ${Number(state.priorityRoom) === Number(id) ? "selected" : ""}>${escapeHtml(getRoomDisplayName(id))}</option>`).join("")}
          </select>
        </label>
        <label class="bw-room-level" title="只影响选择「跟随默认」的纯音频音源，恢复画面后按正常规则避让">
          <input type="checkbox" data-bus="audioOnlyExempt" ${state.audioOnlyExempt ? "checked" : ""}>纯音频默认免避让
        </label>
        ${state.priorityRoom ? `<label class="bw-bus-row">其他音源降低
          <select class="bw-select sm" data-bus="duckDepth">
            ${[6, 12, 18].map((db) => `<option value="${db}" ${state.duckDepth === db ? "selected" : ""}>${db} dB</option>`).join("")}
          </select></label>` : ""}
        ${state.busLimit ? '<div class="bw-bus-info bw-hint">等待总线音频</div>' : ""}
      </div>`;
      const ids = state.watchingIds.map(Number);
      if (hasVodNative) ids.unshift(VOD_SLOT_ID);
      const cards = ids.map((rid) => {
        const vod = rid === VOD_SLOT_ID;
        const roomName = vod ? state.activeVod.title : getRoomDisplayName(rid);
        const aPref = getAudioPref(rid);
        const audioOnly = vod ? Boolean(state.vodAudioOnly) : isRoomAudioOnly(rid);
        const pinned = state.priorityRoom === "multi" ? state.priorityIds.includes(rid) : mixKey(state.priorityRoom) === rid;
        const volPct = Math.round(aPref.volume * 100);
        const panVal = Math.round(aPref.pan * 100);
        return `
        <div class="bw-card bw-mixer-card">
          <div class="bw-mixer-head">
            <span class="bw-room-name">${vod ? '<span class="bw-badge-vod">主站视频</span>' : ""}${escapeHtml(roomName)}</span>
            ${state.autoLevel ? `<label class="bw-room-level"><input type="checkbox" data-level-room="${rid}" ${aPref.skipLevel ? "" : "checked"}>参与均衡</label>` : ""}
          </div>
          <div class="bw-slider-row">
            <span>增益 ${volPct}%</span>
            <input type="range" min="0" max="800" value="${volPct}" data-mix-vol="${rid}" />
          </div>
          <div class="bw-slider-row">
            <span>声像 ${panVal === 0 ? "居中" : panVal < 0 ? `左 ${Math.abs(panVal)}%` : `右 ${panVal}%`}</span>
            <input type="range" min="-100" max="100" value="${panVal}" data-mix-pan="${rid}" />
          </div>
          <label class="bw-slider-row" title="提升 2.6 kHz 附近的语音频段，适度降低低中频。调至 0 关闭">
            <span>人声增强 ${aPref.voiceDb ? `+${aPref.voiceDb} dB` : "关"}</span>
            <input type="range" min="0" max="12" step="1" value="${aPref.voiceDb}" data-mix-voice="${rid}" />
          </label>
          <div class="bw-duck-row">
            <select class="bw-select sm" data-duck-mode="${rid}" aria-label="避让设置" title="优先音源发声时，是否降低此音源音量">
              <option value="auto">跟随默认 · ${audioOnly && state.audioOnlyExempt ? "免避让" : "参与避让"}</option>
              <option value="exempt" ${aPref.duckMode === "exempt" ? "selected" : ""}>始终免避让</option>
              <option value="normal" ${aPref.duckMode === "normal" ? "selected" : ""}>始终参与避让</option>
            </select>
            <button type="button" class="bw-mini-btn ${pinned ? "active" : ""}" data-mix-priority="${rid}"
              aria-pressed="${pinned}" title="只改变音源优先级，不切换主屏">${pinned ? "取消优先" : "设为优先"}</button>
          </div>
          <div class="bw-audio-panel" data-mix-meter="${rid}">
            ${["输入", "输出"].map((label) => `
              <div class="bw-level" title="左右声道中较高的 RMS 电平（dBFS），刻度 −60 至 0">
                ${label}<div><i></i></div><output aria-live="off">—</output>
              </div>`).join("")}
            <div class="bw-audio-info"></div>
            <div class="bw-mix-info" hidden>
              <span class="bw-gain-badge" aria-live="off"></span>
              <span class="bw-priority-info"></span>
            </div>
          </div>
          <div class="bw-room-ops bw-ops-even">
            <button class="bw-mini-btn ${audioOnly ? "active" : ""}" data-mix-ao="${rid}">${audioOnly ? "恢复画面" : "纯音频"}</button>
            <button class="bw-mini-btn ${aPref.muted ? "danger" : ""}" data-mix-mute="${rid}">${aPref.muted ? "已静音" : "静音"}</button>
          </div>
        </div>
      `;
      }).join("");
      const scrollTop = container.scrollTop;
      container.innerHTML = `<div class="bw-mixer-grid">${controls}${cards}</div>`;
      container.scrollTop = scrollTop;
      startMixerMeters(container);
      const prioritySelect = container.querySelector('[data-bus="priorityRoom"]');
      if (![...prioritySelect.options].some((o) => o.value === state.priorityRoom)) {
        prioritySelect.add(new Option("等待指定主屏", state.priorityRoom));
      }
      prioritySelect.value = state.priorityRoom;
      container.querySelectorAll("[data-mix-priority]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = mixKey(btn.dataset.mixPriority);
          const ids2 = state.priorityRoom === "multi" ? state.priorityIds : [mixKey(state.priorityRoom)].filter(Boolean);
          state.priorityIds = ids2.includes(id) ? ids2.filter((x) => x !== id) : [...ids2, id];
          if (state.priorityIds.length > 1) prioritySelect.add(new Option("手动优先", "multi"));
          prioritySelect.value = state.priorityIds.length > 1 ? "multi" : String(state.priorityIds[0] || "");
          prioritySelect.dispatchEvent(new Event("change"));
        });
      });
      container.querySelectorAll("[data-duck-mode]").forEach((select) => {
        select.addEventListener("change", () => {
          const pref = getAudioPref(mixKey(select.dataset.duckMode));
          pref.duckMode = select.value;
          if (state.priorityRoom) updateMixer();
          saveState();
        });
      });
      container.querySelectorAll("[data-bus]").forEach((control) => {
        control.addEventListener("change", () => {
          const key = control.dataset.bus;
          state[key] = control.type === "checkbox" ? control.checked : key === "priorityRoom" ? control.value : Number(control.value);
          if (key === "levelTarget") {
            container.querySelector("[data-level-db]").textContent = state.levelTarget;
            syncMixTimer();
            saveState();
            return;
          }
          routeMixBus();
          for (const [rid, inst] of mixSources()) {
            if (key === "autoLevel") resetLevel2(inst);
            applyRoomAudioState(rid);
          }
          syncMixTimer();
          saveState();
          renderMixerTab(container);
        });
      });
      container.querySelectorAll("[data-level-room]").forEach((control) => {
        control.addEventListener("change", () => {
          const rid = mixKey(control.dataset.levelRoom);
          getAudioPref(rid).skipLevel = !control.checked;
          const inst = mixSource(rid);
          if (inst) resetLevel2(inst);
          applyRoomAudioState(rid);
          saveState();
        });
      });
      container.querySelectorAll("[data-mix-voice]").forEach((inp) => {
        inp.addEventListener("input", () => {
          const rid = mixKey(inp.dataset.mixVoice);
          const pref = getAudioPref(rid);
          pref.voiceDb = Number(inp.value);
          inp.previousElementSibling.textContent = pref.voiceDb ? `人声增强 +${pref.voiceDb} dB` : "人声增强 关";
          applyRoomAudioState(rid);
          saveState();
        });
      });
      container.querySelectorAll("[data-mix-ao]").forEach((b) => {
        b.addEventListener("click", () => {
          const key = b.dataset.mixAo;
          if (key === VOD_SLOT_ID) {
            toggleVodAudioOnly();
            return;
          }
          const rid = Number(key);
          const sPref = getStreamPref(rid);
          sPref.audioOnly = !isRoomAudioOnly(rid);
          saveState();
          syncGridSlots();
          renderMixerTab(container);
        });
      });
      container.querySelectorAll("[data-mix-mute]").forEach((b) => {
        b.addEventListener("click", () => {
          const key = mixKey(b.dataset.mixMute);
          const aPref = getAudioPref(key);
          aPref.muted = !aPref.muted;
          saveState();
          applyRoomAudioState(key);
          if (key === VOD_SLOT_ID) {
            const vodMuteBtn = document.querySelector("[data-vod-tile] .bw-vod-mutebtn");
            if (vodMuteBtn) vodMuteBtn.textContent = aPref.muted ? "🔇" : "🔊";
          } else {
            const inst = activeInstances.get(key);
            if (inst) inst.btnMute.textContent = aPref.muted ? "🔇" : "🔊";
          }
          renderMixerTab(container);
        });
      });
      container.querySelectorAll("[data-mix-vol]").forEach((inp) => {
        inp.addEventListener("input", () => {
          const key = mixKey(inp.dataset.mixVol);
          const aPref = getAudioPref(key);
          aPref.volume = Number(inp.value) / 100;
          if (aPref.volume > 0 && aPref.muted) {
            aPref.muted = false;
            const mute = inp.closest(".bw-mixer-card").querySelector("[data-mix-mute]");
            mute.classList.remove("danger");
            mute.textContent = "静音";
            const tileMute = key === VOD_SLOT_ID ? document.querySelector("[data-vod-tile] .bw-vod-mutebtn") : activeInstances.get(key)?.btnMute;
            if (tileMute) tileMute.textContent = "🔊";
          }
          saveState();
          applyRoomAudioState(key);
          inp.previousElementSibling.textContent = `增益 ${inp.value}%`;
        });
      });
      container.querySelectorAll("[data-mix-pan]").forEach((inp) => {
        inp.addEventListener("input", () => {
          const key = mixKey(inp.dataset.mixPan);
          const aPref = getAudioPref(key);
          aPref.pan = Number(inp.value) / 100;
          saveState();
          applyRoomAudioState(key);
          const v = Number(inp.value);
          inp.previousElementSibling.textContent = `声像 ${v === 0 ? "居中" : v < 0 ? `左 ${Math.abs(v)}%` : `右 ${v}%`}`;
        });
      });
    };
  }

  // src/ui/settings.js
  //! src/ui/settings.js · 设置面板，复用监控、停靠和画面同步入口。
  function createSettingsPanel({
    state,
    QN_LABELS,
    saveState,
    playLiveAlertChime,
    requestDesktopNotifyPermission,
    triggerLiveStartAlert,
    startLiveMonitorLoop,
    syncGridSlots,
    setSidebarDock,
    checkLiveStatusChanges
  }) {
    return function renderSettingsTab(container) {
      const dockOpts = [
        { id: "left", label: "◧ 左侧吸附" },
        { id: "right", label: "◨ 右侧吸附" },
        { id: "top", label: "⬒ 顶部吸附" },
        { id: "bottom", label: "⬓ 底部吸附" }
      ];
      const autoCloseOffline = state.autoCloseOffline !== false;
      container.innerHTML = `
      <div class="bw-settings-grid">
        <div class="bw-card">
          <div class="bw-card-title">🔔 开播与下播提醒设置</div>
          <label class="bw-check-row">
            <span>启用开播实时提醒</span>
            <input type="checkbox" id="bw-cfg-notify" ${state.notifyEnabled ? "checked" : ""} />
          </label>
          <label class="bw-check-row">
            <span>在看主播下播后自动关闭画面并提醒</span>
            <input type="checkbox" id="bw-cfg-auto-close-offline" ${autoCloseOffline ? "checked" : ""} />
          </label>
          <label class="bw-check-row">多主屏下播后
            <select id="bw-cfg-offline-fill" class="bw-select sm" ${autoCloseOffline ? "" : "disabled"}>
              <option value="reduce">自动减少主屏</option>
              <option value="fill" ${state.offlineFill ? "selected" : ""}>优先副屏补位</option>
            </select>
          </label>
          <label class="bw-check-row">
            <span>发送浏览器桌面系统通知</span>
            <input type="checkbox" id="bw-cfg-desktop-notify" ${state.notifyDesktop ? "checked" : ""} />
          </label>
          <label class="bw-check-row">
            <span>开播/下播时播放柔和提示音</span>
            <input type="checkbox" id="bw-cfg-sound-notify" ${state.notifySound ? "checked" : ""} />
          </label>
          <label class="bw-check-row">
            <span>监控所有 B站已关注主播开播</span>
            <input type="checkbox" id="bw-cfg-all-following" ${state.notifyAllFollowing ? "checked" : ""} />
          </label>
          <label class="bw-check-row">
            <span>直播状态检测频率</span>
            <select id="bw-cfg-notify-sec" class="bw-select sm">
              ${[20, 30, 60].map((s) => `<option value="${s}" ${Number(state.notifyIntervalSec) === s ? "selected" : ""}>每 ${s} 秒</option>`).join("")}
            </select>
          </label>
          <div class="bw-row-gap">
            <button type="button" class="bw-mini-btn active" id="bw-btn-test-alert">发送测试开播提醒</button>
          </div>
        </div>

        <div class="bw-card">
          <div class="bw-card-title">侧边栏吸附位置</div>
          <div class="bw-seg-group">
            ${dockOpts.map(
        (d) => `
              <button class="bw-mini-btn ${state.sidebarDock === d.id ? "active" : ""}" data-set-dock-cfg="${d.id}">${d.label}</button>
            `
      ).join("")}
          </div>
          <div class="bw-hint">提示：吸附顶部或底部时自动切换为横向导播坞，拖拽分隔边可自由缩放大小。</div>
        </div>

        <div class="bw-card">
          <div class="bw-card-title">音画与流媒体策略</div>
          <label class="bw-check-row">
            <span>默认首开清晰度</span>
            <select id="bw-cfg-qn" class="bw-select sm">
              ${[1e4, 400, 250, 150].map((q) => `<option value="${q}" ${Number(state.defaultQn) === q ? "selected" : ""}>${QN_LABELS[q]}</option>`).join("")}
            </select>
          </label>
          <label class="bw-check-row">
            <span>避开 MCDN / P2P 节点（优先稳定高速 CDN）</span>
            <input type="checkbox" id="bw-cfg-mcdn" ${state.avoidMcdn ? "checked" : ""} />
          </label>
          <label class="bw-check-row">
            <span>纯音频画面仍占据画面网格槽位</span>
            <input type="checkbox" id="bw-cfg-ao-slot" ${state.audioOccupyScreen ? "checked" : ""} />
          </label>
        </div>
      </div>
    `;
      container.querySelector("#bw-cfg-notify").addEventListener("change", (e) => {
        state.notifyEnabled = e.target.checked;
        saveState();
        if (state.notifyEnabled) startLiveMonitorLoop();
      });
      container.querySelector("#bw-cfg-auto-close-offline").addEventListener("change", (e) => {
        state.autoCloseOffline = e.target.checked;
        container.querySelector("#bw-cfg-offline-fill").disabled = !e.target.checked;
        saveState();
      });
      container.querySelector("#bw-cfg-offline-fill").addEventListener("change", (e) => {
        state.offlineFill = e.target.value === "fill";
        saveState();
      });
      container.querySelector("#bw-cfg-desktop-notify").addEventListener("change", async (e) => {
        if (e.target.checked) {
          const granted = await requestDesktopNotifyPermission();
          state.notifyDesktop = granted;
          e.target.checked = granted;
        } else {
          state.notifyDesktop = false;
        }
        saveState();
      });
      container.querySelector("#bw-cfg-sound-notify").addEventListener("change", (e) => {
        state.notifySound = e.target.checked;
        saveState();
        if (state.notifySound) playLiveAlertChime();
      });
      container.querySelector("#bw-cfg-all-following").addEventListener("change", (e) => {
        state.notifyAllFollowing = e.target.checked;
        saveState();
        if (state.notifyAllFollowing) checkLiveStatusChanges(true);
      });
      container.querySelector("#bw-cfg-notify-sec").addEventListener("change", (e) => {
        state.notifyIntervalSec = Number(e.target.value);
        saveState();
        startLiveMonitorLoop();
      });
      container.querySelector("#bw-btn-test-alert").addEventListener("click", async () => {
        if (state.notifyDesktop) await requestDesktopNotifyPermission();
        const sample = state.savedRooms[0] || {
          room_id: null,
          uname: "测试主播",
          face: "",
          title: "这是一条开播提醒预览。"
        };
        triggerLiveStartAlert(sample, true);
      });
      container.querySelectorAll("[data-set-dock-cfg]").forEach((b) => {
        b.addEventListener("click", () => {
          setSidebarDock(b.dataset.setDockCfg);
          renderSettingsTab(container);
        });
      });
      container.querySelector("#bw-cfg-qn").addEventListener("change", (e) => {
        state.defaultQn = Number(e.target.value);
        saveState();
      });
      container.querySelector("#bw-cfg-mcdn").addEventListener("change", (e) => {
        state.avoidMcdn = e.target.checked;
        saveState();
      });
      container.querySelector("#bw-cfg-ao-slot").addEventListener("change", (e) => {
        state.audioOccupyScreen = e.target.checked;
        saveState();
        syncGridSlots();
      });
    };
  }

  // src/ui/sidebar.js
  //! src/ui/sidebar.js · 停靠方向决定拖动增量。切换面板先清理前一个视图的临时资源。
  function resizeSidebar(dock, original, dx, dy) {
    if (dock === "left" || dock === "right") {
      const width = original.width + (dock === "left" ? dx : -dx);
      return { sidebarWidth: Math.max(280, Math.min(680, width)) };
    }
    if (dock === "top" || dock === "bottom") {
      const height = original.height + (dock === "top" ? dy : -dy);
      return { sidebarHeight: Math.max(150, Math.min(540, height)) };
    }
    return {};
  }
  function createSidebar({ state, panels, stopMeters, closeComposerPopup, disposeFollowing }) {
    return function renderSidebarContent(container = document.getElementById("bw-sb-content")) {
      stopMeters();
      closeComposerPopup();
      if (!container) return;
      if (state.activeTab !== "rooms" || state.roomSubTab !== "following") disposeFollowing();
      container.className = `bw-sb-content tab-${state.activeTab}`;
      if (Object.hasOwn(panels, state.activeTab)) panels[state.activeTab](container);
    };
  }

  // src/ui/shell.js
  //! src/ui/shell.js · 页面骨架、停靠、缩放和全局交互。在独立导播页挂载一次。
  function createShell({
    state,
    saveState,
    renderSidebarContent,
    syncGridSlots,
    paintDirector,
    startMixerMeters,
    popups,
    unlockAllMedia
  }) {
    const director = state.director;
    function applyShellDockClasses() {
      const app = document.getElementById("bw-app");
      if (!app) return;
      app.dataset.dock = state.sidebarDock;
      app.dataset.collapsed = state.sidebarCollapsed ? "1" : "0";
      app.style.setProperty("--sb-w", `${state.sidebarWidth}px`);
      app.style.setProperty("--sb-h", `${state.sidebarHeight}px`);
      const collapseBtn = document.getElementById("bw-btn-collapse");
      if (collapseBtn) {
        const arrows = {
          left: state.sidebarCollapsed ? "›" : "‹",
          right: state.sidebarCollapsed ? "‹" : "›",
          top: state.sidebarCollapsed ? "▼" : "▲",
          bottom: state.sidebarCollapsed ? "▲" : "▼"
        };
        collapseBtn.textContent = arrows[state.sidebarDock] || "‹";
        collapseBtn.title = state.sidebarCollapsed ? "展开面板" : "收起面板";
      }
      document.querySelectorAll("[data-set-dock]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.setDock === state.sidebarDock);
      });
      document.querySelectorAll("[data-main-tab]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.mainTab === state.activeTab);
      });
    }
    function setSidebarDock(dock) {
      if (!["left", "right", "top", "bottom"].includes(dock)) return;
      state.sidebarDock = dock;
      state.sidebarCollapsed = false;
      saveState();
      applyShellDockClasses();
      if (popups.active()) {
        const pop = document.getElementById("bw-composer-popup");
        if (pop) {
          pop.classList.toggle("open-down", state.sidebarDock === "top");
          pop.classList.toggle("open-up", state.sidebarDock !== "top");
        }
      }
    }
    function injectStylesAndMountShell(styles2) {
      const style = document.createElement("style");
      style.textContent = styles2;
      document.head.appendChild(style);
      document.body.innerHTML = `
      <div id="bw-app" class="bw-app" data-dock="${state.sidebarDock}" data-collapsed="${state.sidebarCollapsed ? "1" : "0"}">
        <aside id="bw-sidebar" class="bw-sidebar">
          <div class="bw-sb-header">
            <div class="bw-header-right">
              <div class="bw-dock-switcher" title="切换侧边栏吸附边缘">
                <button class="bw-dock-btn" data-set-dock="left" title="吸附左侧">◧</button>
                <button class="bw-dock-btn" data-set-dock="right" title="吸附右侧">◨</button>
                <button class="bw-dock-btn" data-set-dock="top" title="吸附顶部">⬒</button>
                <button class="bw-dock-btn" data-set-dock="bottom" title="吸附底部">⬓</button>
              </div>
              <button id="bw-btn-collapse" class="bw-collapse-btn" title="收起/展开侧边栏">‹</button>
            </div>
            <div class="bw-nav-tabs">
              <button class="bw-nav-btn" data-main-tab="rooms">
                <span class="bw-nav-ico">📺</span>
                <span class="bw-nav-label">直播间</span>
                <span id="bw-nav-alert-badge" class="bw-nav-badge" style="display:none;">0</span>
              </button>
              <button class="bw-nav-btn" data-main-tab="danmaku">
                <span class="bw-nav-ico">💬</span>
                <span class="bw-nav-label">弹幕</span>
              </button>
              <button class="bw-nav-btn" data-main-tab="layout">
                <span class="bw-nav-ico">⊞</span>
                <span class="bw-nav-label">布局</span>
              </button>
              <button class="bw-nav-btn" data-main-tab="mixer">
                <span class="bw-nav-ico">🎚️</span>
                <span class="bw-nav-label">混音</span>
              </button>
              <button class="bw-nav-btn" data-main-tab="settings">
                <span class="bw-nav-ico">⚙️</span>
                <span class="bw-nav-label">设置</span>
              </button>
            </div>
          </div>
          <div id="bw-sb-content" class="bw-sb-content"></div>
          <div id="bw-resizer" class="bw-resizer"></div>
        </aside>

        <main class="bw-stage">
          <div id="bw-grid" class="bw-grid"></div>
        </main>
        <div id="bw-audio-pool" class="bw-audio-pool"></div>
      </div>
    `;
      document.querySelectorAll("[data-main-tab]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.activeTab = btn.dataset.mainTab;
          if (state.sidebarCollapsed) state.sidebarCollapsed = false;
          saveState();
          applyShellDockClasses();
          renderSidebarContent();
        });
      });
      document.querySelectorAll("[data-set-dock]").forEach((btn) => {
        btn.addEventListener("click", () => setSidebarDock(btn.dataset.setDock));
      });
      const refreshMeters = () => startMixerMeters(document.getElementById("bw-sb-content"));
      document.addEventListener("visibilitychange", refreshMeters);
      document.getElementById("bw-btn-collapse").addEventListener("click", () => {
        state.sidebarCollapsed = !state.sidebarCollapsed;
        refreshMeters();
        saveState();
        applyShellDockClasses();
      });
      const resizer = document.getElementById("bw-resizer");
      resizer.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        resizer.setPointerCapture(e.pointerId);
        resizer.classList.add("dragging");
        const dock = state.sidebarDock;
        const startX = e.clientX;
        const startY = e.clientY;
        const original = { width: state.sidebarWidth, height: state.sidebarHeight };
        const onMove = (ev) => {
          Object.assign(state, resizeSidebar(dock, original, ev.clientX - startX, ev.clientY - startY));
          applyShellDockClasses();
        };
        const onUp = () => {
          resizer.classList.remove("dragging");
          resizer.removeEventListener("pointermove", onMove);
          resizer.removeEventListener("pointerup", onUp);
          resizer.removeEventListener("pointercancel", onUp);
          saveState();
        };
        resizer.addEventListener("pointermove", onMove);
        resizer.addEventListener("pointerup", onUp);
        resizer.addEventListener("pointercancel", onUp);
      });
      document.addEventListener("click", (e) => {
        if (popups.active() && !e.target.closest(".bw-dm-composer-pane")) {
          popups.closeComposerPopup();
        }
        const aggMenu = document.getElementById("bw-dm-agg-menu");
        if (aggMenu && !e.target.closest("#bw-dm-agg-wrap")) {
          aggMenu.style.display = "none";
        }
        unlockAllMedia();
      });
      applyShellDockClasses();
      renderSidebarContent();
      syncGridSlots();
      const stage = document.getElementById("bw-grid");
      new ResizeObserver(() => {
        if (director.mode && stage.querySelector(".bw-divider")) paintDirector(stage);
      }).observe(stage);
    }
    return { injectStylesAndMountShell, setSidebarDock };
  }

  // src/styles/shell.css
  var shell_default = '* { box-sizing: border-box; margin: 0; padding: 0; }\nhtml, body {\n  width: 100%; height: 100%; overflow: hidden;\n  background: #0b0e14; color: #e5e7eb;\n  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;\n  font-size: 13px;\n}\n\n.bw-app {\n  --sb-w: 376px;\n  --sb-h: 248px;\n  display: flex;\n  width: 100vw;\n  height: 100vh;\n  overflow: hidden;\n  background: #0b0e14;\n}\n.bw-app[data-dock="left"]   { flex-direction: row; }\n.bw-app[data-dock="right"]  { flex-direction: row-reverse; }\n.bw-app[data-dock="top"]    { flex-direction: column; }\n.bw-app[data-dock="bottom"] { flex-direction: column-reverse; }\n\n.bw-sidebar {\n  display: flex;\n  flex-direction: column;\n  background: #131722;\n  border-color: #232a3b;\n  border-style: solid;\n  border-width: 0;\n  flex-shrink: 0;\n  position: relative;\n  z-index: 20;\n  transition: width 0.16s ease, height 0.16s ease;\n}\n.bw-app[data-dock="left"] .bw-sidebar   { width: var(--sb-w); height: 100%; border-right-width: 1px; }\n.bw-app[data-dock="right"] .bw-sidebar  { width: var(--sb-w); height: 100%; border-left-width: 1px; }\n.bw-app[data-dock="top"] .bw-sidebar    { width: 100%; height: var(--sb-h); border-bottom-width: 1px; }\n.bw-app[data-dock="bottom"] .bw-sidebar { width: 100%; height: var(--sb-h); border-top-width: 1px; }\n\n.bw-app[data-dock="left"][data-collapsed="1"] .bw-sidebar,\n.bw-app[data-dock="right"][data-collapsed="1"] .bw-sidebar { width: 48px; }\n.bw-app[data-dock="top"][data-collapsed="1"] .bw-sidebar,\n.bw-app[data-dock="bottom"][data-collapsed="1"] .bw-sidebar { height: 46px; }\n.bw-app[data-collapsed="1"] .bw-sb-content { display: none !important; }\n.bw-app[data-dock="left"][data-collapsed="1"] .bw-sb-header,\n.bw-app[data-dock="right"][data-collapsed="1"] .bw-sb-header {\n  flex-direction: column; height: 100%; padding: 8px 4px; justify-content: flex-start; gap: 10px;\n}\n.bw-app[data-dock="left"][data-collapsed="1"] .bw-nav-tabs,\n.bw-app[data-dock="right"][data-collapsed="1"] .bw-nav-tabs { flex-direction: column; }\n.bw-app[data-dock="left"][data-collapsed="1"] .bw-nav-label,\n.bw-app[data-dock="right"][data-collapsed="1"] .bw-nav-label,\n.bw-app[data-dock="left"][data-collapsed="1"] .bw-nav-label,\n.bw-app[data-dock="right"][data-collapsed="1"] .bw-nav-label { display: none; }\n\n.bw-resizer { position: absolute; z-index: 30; background: transparent; }\n.bw-resizer:hover, .bw-resizer.dragging { background: #3b82f6; }\n.bw-app[data-dock="left"] .bw-resizer   { top: 0; right: -3px; width: 6px; height: 100%; cursor: ew-resize; }\n.bw-app[data-dock="right"] .bw-resizer  { top: 0; left: -3px; width: 6px; height: 100%; cursor: ew-resize; }\n.bw-app[data-dock="top"] .bw-resizer    { left: 0; bottom: -3px; width: 100%; height: 6px; cursor: ns-resize; }\n.bw-app[data-dock="bottom"] .bw-resizer { left: 0; top: -3px; width: 100%; height: 6px; cursor: ns-resize; }\n.bw-app[data-collapsed="1"] .bw-resizer { display: none; }\n\n.bw-sb-header {\n  display: flex; align-items: center; justify-content: space-between;\n  height: 46px; padding: 0 8px;\n  background: #10141e; border-bottom: 1px solid #232a3b;\n  flex-shrink: 0; gap: 4px;\n}\n\n/* 左右停靠时改为上下两行：第一行停靠/收起栏，第二行导航标签铺满 */\n.bw-app[data-dock="left"] .bw-sb-header,\n.bw-app[data-dock="right"] .bw-sb-header {\n  height: auto !important;\n  flex-direction: column;\n  align-items: stretch;\n  gap: 6px;\n  padding: 6px 8px;\n}\n\n.bw-app[data-dock="left"] .bw-header-right,\n.bw-app[data-dock="right"] .bw-header-right {\n  width: 100%;\n  justify-content: flex-end;\n}\n\n.bw-app[data-dock="left"] .bw-nav-tabs,\n.bw-app[data-dock="right"] .bw-nav-tabs {\n  width: 100%;\n  justify-content: space-between;\n}\n\n.bw-app[data-dock="left"] .bw-nav-btn,\n.bw-app[data-dock="right"] .bw-nav-btn {\n  flex: 1;\n  white-space: nowrap;\n}\n\n/* 侧边栏收起时，顶部展开按钮居中对齐下方竖排图标 */\n.bw-app[data-dock="left"][data-collapsed="1"] .bw-header-right,\n.bw-app[data-dock="right"][data-collapsed="1"] .bw-header-right {\n  justify-content: center;\n}\n\n.bw-nav-tabs { display: flex; align-items: center; gap: 2px; flex: 1; min-width: 0; }\n.bw-nav-btn {\n  position: relative;\n  display: flex; flex-direction: column; align-items: center; justify-content: center;\n  gap: 2px; padding: 4px 6px;\n  border: 1px solid transparent; border-radius: 7px;\n  background: transparent; color: #9ca3af; cursor: pointer; font-size: 11px;\n  flex: 1; max-width: 66px;\n}\n.bw-nav-btn:hover { background: #1c2233; color: #f3f4f6; }\n.bw-nav-btn.active { background: #1e2638; border-color: #2e3a54; color: #60a5fa; font-weight: 600; }\n.bw-nav-ico { font-size: 13px; line-height: 1; }\n.bw-nav-badge {\n  position: absolute; top: 2px; right: 4px;\n  background: #ef4444; color: #fff; font-size: 9px; font-weight: 700;\n  padding: 0 4px; border-radius: 8px; line-height: 14px;\n}\n\n.bw-header-right { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }\n.bw-dock-switcher {\n  display: flex; align-items: center;\n  background: #181e2c; border: 1px solid #262f45; border-radius: 6px; padding: 2px; gap: 1px;\n}\n.bw-dock-btn {\n  width: 20px; height: 20px; border: none; border-radius: 4px;\n  background: transparent; color: #9ca3af; cursor: pointer; font-size: 11px;\n  display: flex; align-items: center; justify-content: center;\n}\n.bw-dock-btn:hover { color: #fff; background: #263047; }\n.bw-dock-btn.active { background: #2563eb; color: #fff; }\n\n.bw-collapse-btn {\n  width: 24px; height: 26px; border: 1px solid #262f45; border-radius: 6px;\n  background: #181e2c; color: #cbd5e1; cursor: pointer; font-size: 14px; font-weight: 700;\n  display: flex; align-items: center; justify-content: center;\n}\n.bw-collapse-btn:hover { background: #263047; color: #fff; }\n\n.bw-sb-content {\n  flex: 1; min-height: 0; min-width: 0; padding: 10px;\n  overflow-y: auto; display: flex; flex-direction: column; gap: 10px;\n}\n\n.bw-app[data-dock="top"] .bw-sb-content.tab-danmaku,\n.bw-app[data-dock="bottom"] .bw-sb-content.tab-danmaku {\n  flex-direction: row; overflow: hidden; gap: 12px;\n}\n.bw-app[data-dock="top"] .bw-dm-composer-pane,\n.bw-app[data-dock="bottom"] .bw-dm-composer-pane {\n  width: 340px; flex-shrink: 0; justify-content: flex-end;\n  border-top: none; border-left: 1px solid #232a3b; padding-top: 0; padding-left: 12px;\n}\n.bw-app[data-dock="top"] .bw-room-grid,\n.bw-app[data-dock="bottom"] .bw-room-grid,\n.bw-app[data-dock="top"] .bw-vod-list,\n.bw-app[data-dock="bottom"] .bw-vod-list,\n.bw-app[data-dock="top"] .bw-mixer-grid,\n.bw-app[data-dock="bottom"] .bw-mixer-grid,\n.bw-app[data-dock="top"] .bw-settings-grid,\n.bw-app[data-dock="bottom"] .bw-settings-grid {\n  display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 8px;\n}\n.bw-app[data-dock="top"] .bw-layout-grid,\n.bw-app[data-dock="bottom"] .bw-layout-grid {\n  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));\n}\n';

  // src/styles/controls.css
  var controls_default = ".bw-subtabs { display: flex; gap: 4px; flex-shrink: 0; flex-wrap: wrap; }\n.bw-subtab {\n  flex: 1 1 auto; padding: 5px 4px; border-radius: 6px;\n  border: 1px solid #262f45; background: #181e2c; color: #9ca3af;\n  cursor: pointer; font-size: 10.5px; white-space: nowrap;\n}\n.bw-subtab.sm { padding: 5px 6px; }\n.bw-subtab.active { background: #1d4ed8; border-color: #3b82f6; color: #fff; font-weight: 600; }\n\n.bw-card {\n  background: #181e2c; border: 1px solid #262f45; border-radius: 8px; padding: 10px;\n  display: flex; flex-direction: column; gap: 8px;\n}\n.bw-card-title { font-weight: 600; color: #f3f4f6; font-size: 12px; }\n.bw-hint { font-size: 11px; color: #9ca3af; line-height: 1.45; }\n.bw-row-gap { display: flex; gap: 6px; align-items: center; }\n.bw-row-gap.sm { gap: 4px; }\n\n.bw-input, .bw-select {\n  width: 100%; background: #10141e; border: 1px solid #2a3349;\n  color: #f3f4f6; border-radius: 6px; padding: 7px 10px; font-size: 12px; outline: none;\n}\n.bw-input:focus, .bw-select:focus { border-color: #3b82f6; }\n.bw-input.sm, .bw-select.sm { padding: 5px 8px; }\n\n[data-qk-qn],\n[data-qk-line] {\n  width: auto !important;\n  height: 22px;\n  padding: 1px 4px !important;\n  font-size: 11px !important;\n  border-radius: 5px !important;\n  min-width: 0;\n}\n[data-qk-qn] {\n  flex: 0 0 auto;\n  max-width: 96px;\n}\n[data-qk-line] {\n  flex: 1;\n  max-width: none;\n}\n.bw-primary-btn {\n  background: #4f46e5; border: 1px solid #6366f1; color: #fff;\n  border-radius: 6px; padding: 7px 12px; font-size: 12px; font-weight: 600;\n  cursor: pointer; white-space: nowrap;\n}\n.bw-primary-btn.sm { padding: 5px 10px; font-size: 11px; }\n.bw-primary-btn:hover { background: #4338ca; }\n.bw-primary-btn:disabled { opacity: 0.5; cursor: not-allowed; }\n\n.bw-mini-btn {\n  background: #1c2333; border: 1px solid #2c364f; color: #cbd5e1;\n  border-radius: 5px; padding: 4px 7px; font-size: 11px; cursor: pointer; white-space: nowrap;\n}\n.bw-mini-btn:hover { background: #263047; color: #fff; }\n.bw-mini-btn.active { background: #1d4ed8; border-color: #3b82f6; color: #fff; }\n.bw-mini-btn.follow-on { background: #064e3b; border-color: #10b981; color: #a7f3d0; }\n.bw-mini-btn.notify-on { background: #78350f; border-color: #f59e0b; color: #fde68a; }\n.bw-mini-btn.danger:hover { background: #991b1b; border-color: #ef4444; color: #fff; }\n.bw-scenes, .bw-scene-item { display:grid; gap:8px; min-width:0; overflow-wrap:anywhere; padding-bottom:10px; border-bottom:1px solid #293750; flex:none; }\n.bw-scenes [data-use] { max-width:100%; overflow:hidden; text-overflow:ellipsis; }\n.bw-scenes [data-dirty] { color:#fbbf24; font-size:11px; }\n.bw-scene-dialog { margin:auto; background:#131b2b; color:#e2e8f0; border:1px solid #354767; border-radius:14px; width:min(450px,94vw); max-height:88vh; padding:18px; overflow:auto; box-shadow:0 16px 64px #0007; }\n.bw-scene-dialog::backdrop { background:#050812ac; }\n.bw-scene-dialog[open], .bw-scene-dialog form, .bw-scene-choices { display:grid; gap:12px; }\n.bw-scene-dialog > .bw-d-row { font-size:15px; }\n.bw-scene-dialog label:not([hidden]) { display:flex; gap:8px; align-items:center; overflow-wrap:anywhere; }\n.bw-scene-dialog .bw-input, .bw-scene-dialog .bw-select { flex:1; min-width:0; }\n.bw-scene-dialog input { accent-color:#3b82f6; }\n.bw-scene-dialog [role=alert] { color:#fca5a5; }\n.bw-scene-dialog [role=alert]:empty { display:none; }\n.bw-scene-choices { border-radius:8px; padding:12px; background:#0c1220; }\n.bw-scene-dialog button:disabled { opacity:.5; cursor:default; }\n";

  // src/styles/rooms.css
  var rooms_default = ".bw-filter-bar { display: flex; gap: 5px; align-items: center; flex-shrink: 0; flex-wrap: wrap; }\n.bw-filter-bar .bw-input { flex: 1; min-width: 120px; }\n.bw-follow-footer {\n  display: flex; align-items: center; justify-content: center; gap: 8px;\n  flex-shrink: 0; padding: 8px; color: #9ca3af; font-size: 12px;\n}\n.bw-room-grid, .bw-mixer-grid, .bw-settings-grid, .bw-vod-list { display: flex; flex-direction: column; gap: 8px; }\n.bw-room-card, .bw-vod-item {\n  display: flex; flex-direction: column; align-items: stretch; gap: 6px;\n  background: #181e2c; border: 1px solid #262f45; border-radius: 8px; padding: 8px;\n}\n.bw-room-head, .bw-vod-head {\n  display: flex; align-items: center; gap: 8px; min-width: 0;\n}\n.bw-room-card.watching { border-color: #2563eb; background: #172036; }\n.bw-room-card.bw-qk-card,\n.bw-vod-item.bw-qk-card {\n  flex-direction: column; align-items: stretch; gap: 6px;\n}\n.bw-room-head {\n  display: flex; align-items: center; gap: 8px; min-width: 0;\n}\n.bw-room-ops, .bw-vod-ops, .bw-vod-hist-ops {\n  display: flex; align-items: center; gap: 4px;\n  width: 100%; justify-content: flex-end; flex-wrap: nowrap;\n  padding-top: 6px; border-top: 1px solid rgba(148, 163, 184, 0.14);\n}\n.bw-room-card.watching .bw-room-ops,\n.bw-qk-card .bw-room-ops,\n.bw-vod-active-card .bw-room-ops {\n  border-top-color: rgba(59, 130, 246, 0.22);\n}\n/* 直播间控制（原逻辑保留，同时兼容 +添加 搜索卡片） */\n.bw-qk-card .bw-room-ops .bw-mini-btn:nth-child(1),\n.bw-qk-card .bw-room-ops .bw-mini-btn:nth-child(2) {\n  flex: 1; text-align: center;\n}\n.bw-qk-card .bw-room-ops .bw-mini-btn:nth-child(3),\n.bw-qk-card .bw-room-ops .bw-mini-btn:nth-child(4) {\n  padding: 4px 9px;\n}\n/* 关注开播 / 提醒记录 / 混音器：2 个按钮等分整行 */\n.bw-room-ops.bw-ops-even .bw-mini-btn {\n  flex: 1; text-align: center;\n}\n/* 已收藏：观看/在看主按钮拉伸，图标按钮定宽 */\n.bw-room-ops.bw-ops-saved [data-watch-room] {\n  flex: 1; text-align: center;\n}\n.bw-room-ops.bw-ops-saved [data-notify-room],\n.bw-room-ops.bw-ops-saved [data-autowatch-room] {\n  flex: 0 0 auto; padding: 4px 10px;\n}\n.bw-room-ops.bw-ops-saved [data-del-room] {\n  flex: 0 0 auto; padding: 4px 9px;\n}\n/* 正在同屏播放主站视频：主屏/画面等分，关闭定宽 */\n.bw-room-ops.bw-ops-vod-active .bw-mini-btn:nth-child(1),\n.bw-room-ops.bw-ops-vod-active .bw-mini-btn:nth-child(2) {\n  flex: 1; text-align: center;\n}\n.bw-room-ops.bw-ops-vod-active .bw-mini-btn:nth-child(3) {\n  flex: 0 0 auto; padding: 4px 9px;\n}\n/* 主站视频搜索结果：同屏按钮铺满 */\n.bw-vod-ops .bw-mini-btn {\n  flex: 1; text-align: center;\n}\n/* 最近播放历史卡片 */\n.bw-vod-hist-box { padding: 4px 0; display: flex; flex-direction: column; gap: 7px; }\n.bw-vod-hist-headbar { display: flex; align-items: center; justify-content: space-between; padding: 0 2px; }\n.bw-vod-hist-headbar-title { font-size: 12px; font-weight: 600; color: #cbd5e1; }\n.bw-vod-hist-clear { border: none; background: transparent; color: #7f8ea3; font-size: 11px; cursor: pointer; }\n.bw-vod-hist-clear:hover { color: #cbd5e1; }\n.bw-vod-hist-item {\n  display: flex; flex-direction: column; align-items: stretch; gap: 6px;\n  background: #181e2c; border: 1px solid #262f45; border-radius: 8px; padding: 8px;\n}\n.bw-vod-hist-info { min-width: 0; }\n.bw-vod-hist-title { font-size: 12px; font-weight: 600; color: #f3f4f6; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.bw-vod-hist-ep { font-size: 11px; color: #9aa7bd; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.bw-vod-hist-meta { display: flex; align-items: center; gap: 8px; flex-wrap: nowrap; margin-top: 4px; font-size: 11px; color: #7f8ea3; min-width: 0; }\n.bw-vod-hist-time { color: #7aa2f7; white-space: nowrap; flex-shrink: 0; }\n.bw-vod-hist-author { min-width: 0; flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.bw-vod-hist-ops .bw-vod-hist-play { flex: 1; text-align: center; font-weight: 600; }\n.bw-vod-hist-ops .bw-vod-hist-parts { flex: 0 0 auto; padding: 4px 12px; }\n.bw-vod-hist-ops .bw-vod-hist-del { flex: 0 0 auto; padding: 4px 9px; }\n.bw-qk-card .bw-room-ops.bw-vod-ops .bw-mini-btn {\n  flex: 0 0 auto; padding: 4px 12px;\n}\n.bw-avatar { width: 36px; height: 36px; border-radius: 50%; object-fit: cover; flex-shrink: 0; background: #0f172a; }\n.bw-vod-thumb { width: 68px; height: 42px; border-radius: 5px; object-fit: cover; flex-shrink: 0; background: #0f172a; }\n.bw-room-info { flex: 1; min-width: 0; }\n.bw-room-name { font-weight: 600; color: #f3f4f6; font-size: 12px; display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }\n.bw-room-title, .bw-vod-meta { font-size: 11px; color: #9ca3af; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px; }\n.bw-vod-title { font-weight: 600; color: #f3f4f6; font-size: 12px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; line-height: 1.35; }\n.bw-vod-active-card { border-color: #3b82f6; background: #172036; }\n.bw-vod-active-title { font-size: 12px; color: #e5e7eb; font-weight: 500; line-height: 1.4; }\n.bw-vod-col-loading { font-size: 11px; color: #9ca3af; padding: 4px 0; }\n.bw-vod-col-box {\n  display: flex; flex-direction: column; gap: 6px;\n  padding-top: 8px; border-top: 1px solid #26334d;\n}\n.bw-vod-col-head {\n  display: flex; justify-content: space-between; align-items: center; gap: 6px;\n}\n.bw-vod-col-title {\n  font-size: 12px; font-weight: 600; color: #93c5fd;\n  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;\n}\n.bw-vod-sec-tabs {\n  display: flex; gap: 4px; overflow-x: auto; padding-bottom: 2px;\n}\n.bw-vod-ep-list {\n  display: flex; flex-direction: column; gap: 4px;\n  max-height: 210px; overflow-y: auto; padding-right: 2px;\n}\n.bw-vod-ep-row {\n  display: flex; justify-content: space-between; align-items: center; gap: 8px;\n  width: 100%; text-align: left;\n  background: #111622; border: 1px solid #253047; color: #cbd5e1;\n  border-radius: 6px; padding: 6px 8px; font-size: 11px; cursor: pointer;\n}\n.bw-vod-ep-row:hover { border-color: #3b82f6; color: #fff; background: #182136; }\n.bw-vod-ep-row.active { border-color: #3b82f6; background: #1d4ed8; color: #fff; font-weight: 600; }\n.bw-vod-ep-title { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.bw-vod-ep-dur { color: #9ca3af; font-size: 10px; flex-shrink: 0; }\n.bw-vod-ep-row.active .bw-vod-ep-dur { color: #dbeafe; }\n\n.bw-badge-live { background: #dc2626; color: #fff; font-size: 9px; padding: 1px 4px; border-radius: 3px; }\n.bw-badge-off  { background: #334155; color: #94a3b8; font-size: 9px; padding: 1px 4px; border-radius: 3px; }\n.bw-badge-main { background: #d97706; color: #fff; font-size: 9px; padding: 1px 4px; border-radius: 3px; }\n.bw-badge-vod  { background: #0284c7; color: #fff; font-size: 9px; padding: 1px 5px; border-radius: 3px; flex-shrink: 0; }\n.bw-badge-saved { background: #065f46; color: #d1fae5; font-size: 9px; padding: 1px 4px; border-radius: 3px; }\n.bw-room-meta {\n  display: flex; flex-wrap: wrap; gap: 4px 8px;\n  font-size: 10px; color: #64748b; margin-top: 2px;\n}\n\n.bw-search-alert {\n  display: flex; flex-direction: column; gap: 4px;\n  padding: 8px 10px; border-radius: 8px;\n  background: rgba(120, 53, 15, 0.28); border: 1px solid rgba(245, 158, 11, 0.45);\n  color: #fde68a; font-size: 11px; line-height: 1.45;\n}\n.bw-search-group { display: flex; flex-direction: column; gap: 6px; }\n.bw-search-group-head {\n  display: flex; align-items: center; justify-content: space-between; gap: 8px;\n  width: 100%; padding: 6px 10px;\n  background: #141b29; border: 1px solid #263149; border-radius: 7px;\n  color: #e2e8f0; font-size: 12px; font-weight: 600;\n  cursor: pointer; text-align: left;\n}\n.bw-search-group-head:hover { border-color: #3b82f6; background: #192236; }\n.bw-search-group-head.collapsed { color: #94a3b8; }\n.bw-search-group-title { display: flex; align-items: center; gap: 6px; min-width: 0; }\n.bw-search-caret { font-size: 11px; color: #60a5fa; width: 10px; text-align: center; flex-shrink: 0; }\n.bw-search-count {\n  background: #1e293b; border: 1px solid #334155; color: #cbd5e1;\n  font-size: 10px; font-weight: 600; padding: 0 6px; border-radius: 999px; line-height: 16px;\n}\n.bw-search-toggle-txt { font-size: 11px; font-weight: 400; color: #94a3b8; flex-shrink: 0; }\n";

  // src/styles/danmaku.css
  var danmaku_default = '.bw-dm-stream-pane { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; gap: 6px; }\n .bw-dm-top { display: flex; gap: 6px; align-items: center; flex-shrink: 0; }\n .bw-dm-top .bw-select { flex: 1; min-width: 0; }\n.bw-dm-agg-wrap { position: relative; flex: 1; min-width: 0; }\n.bw-dm-agg-btn {\n  width: 100%; text-align: left; cursor: pointer;\n  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;\n}\n.bw-dm-agg-menu {\n  position: absolute; top: calc(100% + 4px); left: 0; right: 0; min-width: 190px;\n  background: #151a26; border: 1px solid #2e3852; border-radius: 8px;\n  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.55); z-index: 65;\n  flex-direction: column; overflow: hidden;\n}\n.bw-dm-agg-actions {\n  display: flex; gap: 6px; padding: 6px 8px;\n  background: #10141e; border-bottom: 1px solid #232a3b;\n}\n.bw-dm-agg-actions .bw-mini-btn { flex: 1; text-align: center; }\n.bw-dm-agg-list {\n  max-height: 190px; overflow-y: auto; padding: 6px;\n  display: flex; flex-direction: column; gap: 4px;\n}\n.bw-dm-agg-item {\n  display: flex; align-items: center; gap: 6px; padding: 5px 6px;\n  border-radius: 5px; background: #1b2232; font-size: 12px; color: #e5e7eb; cursor: pointer;\n}\n.bw-dm-agg-item:hover { background: #232c42; }\n.bw-dm-agg-item span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.bw-dm-agg-item input[type="checkbox"] { accent-color: #3b82f6; flex-shrink: 0; }\n .bw-dm-pills { display: flex; gap: 4px; flex-shrink: 0; }\n.bw-dm-list {\n  flex: 1; min-height: 0; overflow-y: auto;\n  background: #0f131c; border: 1px solid #232a3b; border-radius: 8px;\n  padding: 8px; display: flex; flex-direction: column; gap: 5px;\n}\n.bw-dm-row { font-size: 12px; line-height: 1.45; word-break: break-all; }\n.bw-dm-row.is-self {\n  padding: 4px 7px;\n  border: 1px solid #3b82f6;\n  border-left: 3px solid #60a5fa;\n  border-radius: 6px;\n  background: rgba(37, 99, 235, 0.16);\n  box-shadow: 0 0 0 1px rgba(96, 165, 250, 0.12) inset;\n}\n.bw-dm-room-tag { color: #60a5fa; font-size: 11px; margin-right: 4px; }\n.bw-dm-medal {\n  display: inline-block; background: #1e3a8a; border: 1px solid #3b82f6;\n  color: #dbeafe; font-size: 10px; padding: 0 4px; border-radius: 3px; margin-right: 4px;\n}\n.bw-dm-user { color: #93c5fd; margin-right: 5px; font-weight: 500; }\n.bw-dm-text { color: #e5e7eb; }\n.bw-dm-sticker { height: 28px; width: auto; vertical-align: middle; }\n.bw-dm-sc { background: #172036; border-left: 3px solid #3b82f6; border-radius: 5px; padding: 6px 8px; }\n.bw-dm-sc-head { display: flex; justify-content: space-between; font-size: 11px; font-weight: 600; color: #93c5fd; }\n.bw-dm-sc-body { font-size: 12px; color: #fff; margin-top: 3px; }\n\n.bw-dm-composer-pane {\n  position: relative; display: flex; flex-direction: column; gap: 6px;\n  padding-top: 6px; border-top: 1px solid #232a3b; flex-shrink: 0;\n}\n.bw-composer-tools { display: flex; gap: 6px; align-items: center; }\n.bw-dm-send-select { flex: 1; min-width: 0; height: 26px; padding: 2px 6px !important; font-size: 11px !important; }\n.bw-tool-btn {\n  background: #181e2c; border: 1px solid #2a3349; color: #e5e7eb;\n  border-radius: 6px; padding: 4px 10px; font-size: 12px; cursor: pointer;\n}\n.bw-tool-btn:hover { background: #232c42; border-color: #3b82f6; }\n.bw-composer-input-row { display: flex; gap: 6px; }\n\n.bw-composer-popup {\n  position: absolute; left: 0; right: 0; height: 260px;\n  background: #151a26; border: 1px solid #2e3852; border-radius: 10px;\n  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55); z-index: 60;\n  flex-direction: column; overflow: hidden;\n}\n.bw-composer-popup.open-up   { bottom: calc(100% + 6px); top: auto; }\n.bw-composer-popup.open-down { top: calc(100% + 6px); bottom: auto; }\n\n.bw-pop-tabs {\n  display: flex; gap: 4px; padding: 6px 8px;\n  background: #10141e; border-bottom: 1px solid #232a3b; overflow-x: auto; flex-shrink: 0;\n}\n.bw-pop-tab {\n  background: transparent; border: none; border-bottom: 2px solid transparent;\n  color: #9ca3af; padding: 4px 8px; font-size: 12px; cursor: pointer; white-space: nowrap;\n}\n.bw-pop-tab.active { color: #60a5fa; border-bottom-color: #3b82f6; font-weight: 600; }\n.bw-pop-body { flex: 1; min-height: 0; overflow-y: auto; padding: 8px; }\n.bw-pop-loading { padding: 24px 12px; text-align: center; color: #9ca3af; font-size: 12px; line-height: 1.5; }\n.bw-pop-error { padding: 24px 12px; text-align: center; color: #f87171; font-size: 12px; }\n\n.bw-emo-grid.is-emoji { display: grid; grid-template-columns: repeat(auto-fill, minmax(36px, 1fr)); gap: 4px; }\n.bw-emo-cell.is-emoji {\n  height: 36px; border: 1px solid transparent; border-radius: 6px;\n  background: #1b2232; font-size: 18px; cursor: pointer;\n  display: flex; align-items: center; justify-content: center;\n}\n.bw-emo-cell.is-emoji:hover { border-color: #3b82f6; background: #242e44; }\n\n.bw-emo-grid.is-sticker { display: grid; grid-template-columns: repeat(auto-fill, minmax(72px, 1fr)); gap: 6px; }\n.bw-emo-cell.is-sticker {\n  border: 1px solid #252e44; border-radius: 7px; background: #1b2232;\n  padding: 6px 4px 4px; cursor: pointer;\n  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; min-height: 62px;\n}\n.bw-emo-cell.is-sticker:hover { border-color: #3b82f6; background: #232d45; }\n.bw-emo-cell.is-sticker.locked { opacity: 0.55; }\n.bw-emo-img { height: 36px; width: auto; max-width: 100%; object-fit: contain; display: block; }\n.bw-emo-fallback-txt { font-size: 12px; color: #e5e7eb; padding: 6px 0; }\n.bw-emo-label { width: 100%; font-size: 10px; color: #9ca3af; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n\n.bw-medal-toolbar { display: flex; gap: 6px; padding: 6px 8px; background: #10141e; border-bottom: 1px solid #232a3b; }\n.bw-medal-worn-bar {\n  display: flex; justify-content: space-between; align-items: center; gap: 6px;\n  padding: 5px 8px; background: #182034; border-bottom: 1px solid #232a3b; font-size: 11px; color: #cbd5e1;\n}\n.bw-medal-worn-bar > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.bw-medal-worn-bar .bw-mini-btn { flex-shrink: 0; }\n.bw-medal-row {\n  display: flex; justify-content: space-between; align-items: center;\n  padding: 6px 8px; border-radius: 6px; cursor: pointer; margin-bottom: 4px;\n  background: #1b2232; border: 1px solid transparent;\n}\n.bw-medal-row:hover { border-color: #3b82f6; }\n.bw-medal-row.wearing { border-color: #2563eb; background: #172554; }\n.bw-medal-left { display: flex; align-items: center; gap: 6px; min-width: 0; }\n.bw-medal-badge { background: #1e3a8a; border: 1px solid #3b82f6; color: #fff; font-size: 11px; padding: 1px 6px; border-radius: 4px; white-space: nowrap; }\n.bw-medal-anchor { font-size: 12px; color: #d1d5db; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.bw-medal-action { font-size: 11px; color: #60a5fa; flex-shrink: 0; }\n';

  // src/styles/panels.css
  var panels_default = '.bw-layout-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }\n.bw-layout-card {\n  background: #181e2c; border: 1px solid #262f45; border-radius: 8px;\n  padding: 8px; cursor: pointer; display: flex; flex-direction: column; gap: 6px; align-items: center;\n}\n.bw-layout-card.active { border-color: #3b82f6; background: #172554; }\n.bw-layout-preview { position: relative; width: 100%; height: 54px; background: #0d111a; border-radius: 4px; overflow: hidden; }\n.bw-prev-box { position: absolute; border: 1px solid #334155; background: #1e293b; }\n.bw-prev-box.main { background: #1d4ed8; border-color: #60a5fa; }\n.bw-layout-name { font-size: 11px; color: #e5e7eb; }\n\n.bw-mixer-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; }\n.bw-mixer-head .bw-room-name { min-width: 0; overflow-wrap: anywhere; }\n.bw-bus-card { background: #141e30; border-color: #304665; }\n.bw-bus-row, .bw-mix-switches, .bw-mix-switches label, .bw-room-level {\n  display: flex; align-items: center; gap: 5px; font-size: 11px; color: #cbd5e1;\n}\n.bw-mix-switches { flex-wrap: wrap; justify-content: space-between; }\n.bw-bus-row .bw-select { width: 62%; margin-left: auto; min-width: 0; }\n.bw-level-settings { display: grid; gap: 4px; font-size: 11px; line-height: 1.5; color: #b5c2d6; }\n.bw-level-settings small { display: block; font-size: 10px; color: #9dacbf; }\n.bw-level-settings summary { color: #93c5fd; cursor: pointer; }\n.bw-level-settings details > div { display: flex; justify-content: space-between; margin-top: 4px; }\n.bw-level-settings b { color: #e5e7eb; font-weight: 500; font-variant-numeric: tabular-nums; }\n.bw-level-settings p { margin-top: 5px; }\n.bw-room-level { white-space: nowrap; }\n.bw-duck-row { display: flex; gap: 6px; }\n.bw-duck-row .bw-select { min-width: 0; flex: 1; }\n.bw-duck-row .bw-mini-btn { min-width: 76px; }\n.bw-mixer-grid input[type="checkbox"] { accent-color: #2dd4bf; margin: 0; }\n.bw-mix-info:not([hidden]) {\n  display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; color: #5eead4;\n}\n.bw-mix-info span:empty { display: none; }\n.bw-gain-badge {\n  padding: 2px 6px; border-radius: 5px; white-space: nowrap;\n  background: #27334a; color: #cbd5e1; font-weight: 600;\n}\n.bw-gain-badge[data-direction="up"] { color: #93c5fd; background: #172f51; }\n.bw-gain-badge[data-direction="down"] { color: #d8b4fe; background: #34254e; }\n.bw-slider-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 11px; color: #cbd5e1; }\n.bw-slider-row input[type="range"] { flex: 1; min-width: 0; accent-color: #3b82f6; }\n.bw-slider-row > span { flex: 0 0 94px; font-variant-numeric: tabular-nums; }\n.bw-slider-row input[data-mix-voice] { accent-color: #2dd4bf; }\n.bw-audio-panel {\n  display: grid; gap: 5px; padding: 8px; background: #101522; border-radius: 6px;\n  font-size: 11px; color: #b5c2d6; font-variant-numeric: tabular-nums;\n}\n.bw-level { display: grid; grid-template-columns: auto 1fr 60px; align-items: center; gap: 7px; }\n.bw-level > div { height: 6px; background: #27334a; border-radius: 3px; overflow: hidden; }\n.bw-level i { display: block; height: 100%; width: 0; background: #60a5fa; transition: width 80ms linear; }\n.bw-level + .bw-level i { background: #2dd4bf; }\n.bw-level output { text-align: right; }\n.bw-audio-info { color: #9dacbf; font-size: 10.5px; margin-top: 2px; }\n.bw-audio-info.limited { color: #fbbf24; }\n\n.bw-check-row {\n  display: flex; justify-content: space-between; align-items: center; gap: 8px;\n  font-size: 12px; color: #d1d5db; cursor: pointer;\n}\n.bw-seg-group { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; }\n';

  // src/styles/stage.css
  var stage_default = '.bw-stage { flex: 1; min-width: 0; min-height: 0; position: relative; background: #07090d; }\n.bw-grid { width: 100%; height: 100%; display: grid; gap: 4px; padding: 4px; }\n/* 导播坐标相对整个舞台计算，避免旧网格区域成为绝对定位的包含块。 */\n.bw-grid.bw-directed { display:block; position:relative; overflow:hidden; }\n.bw-directed > [data-stage-slot] { position:absolute; }\n.bw-directed [hidden] { display:none!important; }\n.bw-directed .bw-tile-top { cursor:grab; touch-action:none; }\n.bw-divider { position:absolute; z-index:6; width:100%; height:10px; transform:translateY(-50%); cursor:ns-resize; touch-action:none; }\n.bw-divider:after { content:""; display:block; margin:3px auto; width:56px; height:4px; border-radius:3px; background:#64748b; }\n.bw-divider:hover:after { background:#60a5fa; }\n.bw-size { position:absolute; right:0; bottom:0; width:18px; height:18px; z-index:20; cursor:nwse-resize; touch-action:none; background:linear-gradient(135deg,transparent 55%,#60a5fa 56%); }\n.bw-director { display:grid; flex:none; grid-template-columns:minmax(0,1fr); gap:9px; margin-bottom:16px; padding-bottom:14px; border-bottom:1px solid #334155; }\n.bw-d-row { display:flex; align-items:center; gap:5px; flex-wrap:wrap; }\n.bw-d-row b,.bw-d-row input[type=range] { flex:1; min-width:65px; }\n.bw-d-row .bw-select { width:auto; min-width:52px; max-width:56%; }\n#bw-layout-picker { display:grid; gap:8px; padding:10px; background:#141c2c; border:1px solid #293750; border-radius:8px; }\n#bw-layout-picker .bw-d-row span { font-size:11px; color:#a9bad5; margin-left:auto; }\n.bw-arrangements { display:grid; grid-template-columns:repeat(auto-fit,minmax(54px,1fr)); gap:5px; }\n.bw-arrangements button { padding:6px 4px 4px; background:#1b263a; color:#cbd5e1; border:1px solid #35455f; border-radius:6px; font-size:11px; cursor:pointer; }\n.bw-arrangements button:hover { border-color:#60a5fa; }\n.bw-arrangements button[aria-pressed=true] { background:#1d4ed8; color:white; border-color:#60a5fa; }\n.bw-arrangements button:disabled { opacity:.55; cursor:default; }\n.bw-arrangements span { display:block; position:relative; margin:0 auto 4px; width:100%; max-width:64px; height:32px; }\n.bw-arrangements i { position:absolute; background:currentColor; background-clip:content-box; padding:0.65px; opacity:.85; border-radius:2px; }\n.bw-d-room { display:grid; gap:6px; min-width:0; padding:8px; border-radius:7px; background:#171e2d; }\n.bw-d-room span { white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }\n.bw-d-room .bw-select { max-width:80px; }\n.bw-map { position:relative; aspect-ratio:1.8; background:#080e18; border-radius:8px; }\n.bw-map:empty { display:none; }\n.bw-map button { position:absolute; border:1px solid #425776; border-radius:5px; background:#1e304e; color:#dbeafe; font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; touch-action:none; cursor:grab; }\n.bw-map .major { border-color:#e2a13c; color:#fcd78a; background:#3a2d22; }\n.bw-map .picked,.bw-map button:hover { outline:2px solid #60a5fa; z-index:5; }\n.bw-empty-stage {\n  display: flex; flex-direction: column; align-items: center; justify-content: center;\n  gap: 8px; color: #64748b; text-align: center; padding: 20px;\n}\n.bw-empty-icon { font-size: 40px; }\n.bw-empty-title { font-size: 15px; color: #cbd5e1; font-weight: 600; }\n.bw-empty-sub { font-size: 12px; }\n';

  // src/styles/player.css
  var player_default = ".bw-tile {\n  position: relative; background: #000; border: 1px solid #1e293b; border-radius: 6px;\n  overflow: hidden; min-width: 0; min-height: 0;\n}\n.bw-tile.is-main { border: 2px solid #f59e0b; }\n.bw-tile video, .bw-vod-iframe { width: 100%; height: 100%; border: 0; display: block; background: #000; }\n.bw-tile video { object-fit: contain; }\n\n.bw-vod-subtitle {\n  position: absolute;\n  left: 50%;\n  bottom: 48px;\n  transform: translateX(-50%);\n  max-width: 82%;\n  padding: 5px 14px;\n  border-radius: 6px;\n  background: rgba(12, 14, 20, 0.82);\n  color: #ffffff;\n  font-size: clamp(16px, 2.1vw, 24px);\n  font-weight: 600;\n  line-height: 1.4;\n  text-align: center;\n  letter-spacing: 0.3px;\n  text-shadow:\n    0 1px 2px rgba(0, 0, 0, 0.95),\n    -1px -1px 0 rgba(0, 0, 0, 0.9),\n    1px -1px 0 rgba(0, 0, 0, 0.9),\n    -1px 1px 0 rgba(0, 0, 0, 0.9),\n    1px 1px 0 rgba(0, 0, 0, 0.9);\n  pointer-events: none;\n  z-index: 15;\n}\n\n.bw-tile-tip {\n  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;\n  background: rgba(9, 13, 22, 0.85); pointer-events: auto; z-index: 4; padding: 12px;\n}\n.bw-tip-box {\n   background: #182032; border: 1px solid #2e3b59; border-radius: 8px;\n   padding: 10px 14px; color: #e2e8f0; font-size: 12px; text-align: center;\n }\n\n .bw-tile-hud {\n   position: absolute; inset: 0; pointer-events: none; opacity: 0; transition: opacity 0.16s;\n   display: flex; flex-direction: column; justify-content: space-between;\n  background: linear-gradient(180deg, rgba(0, 0, 0, 0.78) 0%, transparent 32%, transparent 76%, rgba(0, 0, 0, 0.78) 100%);\n  padding: 8px; z-index: 8;\n}\n.bw-tile:hover .bw-tile-hud { opacity: 1; }\n.bw-tile-top { display: flex; flex-direction: column; align-items: stretch; gap: 5px; pointer-events: auto; }\n.bw-tile-meta { display: flex; align-items: center; gap: 6px; min-width: 0; width: 100%; }\n.bw-tile-title { font-weight: 600; color: #fff; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.bw-tile-up { font-size: 11px; color: #cbd5e1; white-space: nowrap; flex-shrink: 0; }\n.bw-tile-actions { display: flex; align-items: center; gap: 4px; width: 100%; flex-wrap: wrap; justify-content: flex-start; }\n\n .bw-vod-bottom {\n   display: flex; align-items: center; gap: 8px; pointer-events: auto;\n  display: flex; align-items: center; gap: 8px; pointer-events: auto;\n  padding: 2px 4px;\n}\n.bw-vod-seek { flex: 1; accent-color: #3b82f6; cursor: pointer; height: 4px; }\n.bw-vod-seek-wrap {\n  position: relative;\n  flex: 1;\n  display: flex;\n  align-items: center;\n}\n\n.bw-vod-seek-preview {\n  position: fixed;\n  transform: translate(-50%, -100%);\n  padding: 2px 7px;\n  border-radius: 4px;\n  background: rgba(15, 18, 26, 0.92);\n  border: 1px solid rgba(255, 255, 255, 0.16);\n  color: #ffffff;\n  font-size: 12px;\n  line-height: 1.3;\n  white-space: nowrap;\n  pointer-events: none;\n  display: none;\n  z-index: 9999;\n}\n.bw-vod-time { font-size: 11px; color: #e2e8f0; font-variant-numeric: tabular-nums; white-space: nowrap; }\n\n .bw-hud-btn, .bw-hud-select {\n   background: rgba(15, 23, 42, 0.86); border: 1px solid rgba(148, 163, 184, 0.35);\n   color: #f8fafc; border-radius: 5px; padding: 3px 7px; font-size: 11px; cursor: pointer;\n  text-decoration: none; white-space: nowrap;\n }\n .bw-hud-btn:hover, .bw-hud-select:hover { border-color: #60a5fa; background: #1e293b; }\n .bw-hud-btn.active { background: #d97706; border-color: #fbbf24; color: #fff; font-weight: 600; }\n .bw-hud-btn.danger:hover { background: #dc2626; border-color: #f87171; }\n\n.bw-audio-pool {\n  position: fixed; width: 1px; height: 1px; overflow: hidden; opacity: 0; pointer-events: none; left: -9999px;\n}\n";

  // src/styles/alerts.css
  var alerts_default = "#bw-alert-stack {\n  position: fixed; top: 14px; right: 14px; z-index: 99998;\n  display: flex; flex-direction: column; gap: 8px; width: 320px; pointer-events: none;\n}\n#bw-alert-stack.dock-left-side { right: auto; left: 14px; }\n.bw-live-alert-card {\n  pointer-events: auto;\n  display: flex; gap: 10px; align-items: flex-start;\n  background: #141b2d; border: 1px solid #3b82f6; border-left: 4px solid #ef4444;\n  border-radius: 10px; padding: 10px;\n  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.65);\n  animation: bwSlideIn 0.22s ease;\n}\n.bw-live-alert-card.hiding { opacity: 0; transform: translateY(-6px); transition: all 0.18s ease; }\n@keyframes bwSlideIn {\n  from { opacity: 0; transform: translateY(-10px); }\n  to   { opacity: 1; transform: translateY(0); }\n}\n.bw-alert-avatar { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; flex-shrink: 0; background: #0f172a; }\n.bw-alert-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }\n.bw-alert-top { display: flex; align-items: center; gap: 5px; }\n.bw-alert-name { font-weight: 700; color: #fff; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.bw-alert-time { font-size: 10px; color: #94a3b8; margin-left: auto; flex-shrink: 0; }\n.bw-alert-title { font-size: 11px; color: #cbd5e1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.bw-alert-btns { display: flex; gap: 4px; margin-top: 4px; padding-top: 6px; border-top: 1px solid rgba(59, 130, 246, 0.22); }\n.bw-alert-btns .bw-mini-btn:nth-child(1),\n.bw-alert-btns .bw-mini-btn:nth-child(2) { flex: 1; text-align: center; }\n.bw-alert-btns .bw-mini-btn:nth-child(3) { flex: 0 0 auto; padding: 4px 9px; }\n\n.bw-toast {\n  position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%) translateY(16px);\n  background: #1e293b; border: 1px solid #3b82f6; color: #f8fafc;\n  padding: 8px 16px; border-radius: 8px; font-size: 12px; z-index: 99999;\n  opacity: 0; pointer-events: none; transition: all 0.2s ease;\n}\n.bw-toast.error { border-color: #ef4444; background: #450a0a; }\n.bw-toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }\n";

  // src/styles/collapsed.css
  var collapsed_default = '/* 侧边栏收起后（左右停靠）：头部撑满全高，上方放展开+吸附按钮，下方 5 个图标等分平铺 */\n.bw-app[data-dock="left"][data-collapsed="1"] .bw-sb-header,\n.bw-app[data-dock="right"][data-collapsed="1"] .bw-sb-header {\n  height: 100% !important;\n  flex: 1;\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  padding: 8px 4px;\n  border-bottom: none;\n}\n\n/* 顶部控制区：展开按钮置顶，4 个吸附按钮竖排在下方 */\n.bw-app[data-dock="left"][data-collapsed="1"] .bw-header-right,\n.bw-app[data-dock="right"][data-collapsed="1"] .bw-header-right {\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  gap: 6px;\n  width: 100%;\n  padding-bottom: 8px;\n  border-bottom: 1px solid #232a3b;\n}\n\n.bw-app[data-dock="left"][data-collapsed="1"] #bw-btn-collapse,\n.bw-app[data-dock="right"][data-collapsed="1"] #bw-btn-collapse {\n  order: -1;\n  width: 32px;\n  height: 28px;\n}\n\n.bw-app[data-dock="left"][data-collapsed="1"] .bw-dock-switcher,\n.bw-app[data-dock="right"][data-collapsed="1"] .bw-dock-switcher {\n  display: flex !important;\n  flex-direction: column;\n  align-items: center;\n  gap: 3px;\n  padding: 3px;\n}\n\n.bw-app[data-dock="left"][data-collapsed="1"] .bw-dock-btn,\n.bw-app[data-dock="right"][data-collapsed="1"] .bw-dock-btn {\n  width: 26px;\n  height: 24px;\n  padding: 0;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n}\n\n/* 5 个主导航图标占满剩余高度并等分均匀分布 */\n.bw-app[data-dock="left"][data-collapsed="1"] .bw-nav-tabs,\n.bw-app[data-dock="right"][data-collapsed="1"] .bw-nav-tabs {\n  flex: 1;\n  width: 100%;\n  display: flex;\n  flex-direction: column;\n  justify-content: space-evenly;\n  align-items: center;\n  padding: 6px 0;\n}\n\n.bw-app[data-dock="left"][data-collapsed="1"] .bw-nav-btn,\n.bw-app[data-dock="right"][data-collapsed="1"] .bw-nav-btn {\n  flex: 0 0 auto;\n  position: relative;\n  width: 36px;\n  height: 36px;\n  padding: 0;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n}\n';

  // src/styles/index.js
  //! src/styles/index.js · 顺序与原有样式层叠一致，构建时 CSS 直接内嵌为文本。
  var styles = [shell_default, controls_default, rooms_default, danmaku_default, panels_default, stage_default, player_default, alerts_default, collapsed_default].join("\n");

  // src/main.js
  (function() {
    "use strict";
    //! BWatch.js 由 GitHub Actions 从源码构建。油猴里的临时修复请按模块路径移回 src/，避免更新时被覆盖。
    const isStandalonePage = /^\/bwatch\/?$/.test(location.pathname);
    if (!isStandalonePage) {
      const mountLauncher = () => {
        if (document.getElementById("bwatch-launcher")) return;
        const link = document.createElement("a");
        link.id = "bwatch-launcher";
        link.href = "https://live.bilibili.com/bwatch";
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "Monitor 导播台 ↗";
        Object.assign(link.style, {
          position: "fixed",
          right: "20px",
          bottom: "80px",
          zIndex: "99998",
          background: "#1d4ed8",
          color: "#fff",
          textDecoration: "none",
          borderRadius: "20px",
          padding: "8px 16px",
          fontSize: "13px",
          fontWeight: "600",
          border: "1px solid #3b82f6",
          boxShadow: "0 4px 14px rgba(0, 0, 0, 0.35)"
        });
        document.body.appendChild(link);
      };
      if (document.body) mountLauncher();
      else
        window.addEventListener("DOMContentLoaded", mountLauncher, {
          once: true
        });
      return;
    }
    //! 以下仅在 https://live.bilibili.com/bwatch 执行
    window.stop();
    document.documentElement.innerHTML = `
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <link rel="preconnect" href="https://api.live.bilibili.com" crossorigin />
      <link rel="preconnect" href="https://api.bilibili.com" crossorigin />
      <link rel="preconnect" href="https://player.bilibili.com" crossorigin />
      <link rel="preconnect" href="https://broadcastlv.chat.bilibili.com" />
      <title>BWatch Monitor</title>
    </head>
    <body></body>
  `;
    const QN_LABELS = {
      3e4: "杜比",
      2e4: "4K",
      1e4: "原画",
      400: "蓝光",
      250: "超清",
      150: "高清",
      80: "流畅"
    };
    const pageTimers = createTimers();
    const settings = createSettingsStore({
      getValue: GM_getValue,
      setValue: GM_setValue,
      onSaved() {
        if (state.sceneSession && state.activeTab === "layout") updateSceneIndicator();
      }
    });
    const state = createState(settings.load(), ALL_PRESETS);
    window.addEventListener("pagehide", settings.flush);
    const director = state.director;
    const storage = createVodStorage();
    const { loadVodHistoryList, saveVodHistoryList, removeVodHistoryItem } = storage;
    const focus = { zoomSlot: null, canvasFront: null, audioFocus: null };
    const collection = { loadingKey: "", section: 0 };
    const sources = createSources(state);
    const {
      activeInstances,
      getAudioPref,
      getStreamPref,
      isRoomAudioOnly,
      hasActiveVod,
      mixSource,
      mixSources
    } = sources;
    const audio = createAudio({ state, sources, focus, pageTimers });
    const {
      priorityIds,
      isDuckExempt,
      updateMixer,
      syncMixTimer,
      routeMixBus,
      applyRoomAudioState,
      unlockAllMedia,
      ensureAudioContext,
      currentBus,
      currentTime
    } = audio;
    const syncGridSlots = () => updateGrid();
    const renderSidebarContent = () => renderPanel();
    const lastLiveStatusMap = /* @__PURE__ */ new Map();
    const liveAlertLogs = [];
    const {
      playLiveAlertChime,
      requestDesktopNotifyPermission,
      triggerLiveStartAlert,
      updateUnreadAlertBadge,
      notifyOffline,
      showInAppLiveBanner
    } = createNotifications({
      state,
      pageTimers,
      liveAlertLogs,
      ensureAudioContext,
      showToast,
      renderSidebarContent,
      setMainRoom: (...args) => setMainRoom(...args),
      addWatchingRoom: (id) => addWatchingRoom(id)
    });
    //! 接口只在导播页组装。播放器和界面共用导航缓存及真实房间号映射。
    const { getNavAndWbi, encWbi } = createNavigation(safeFetchJson);
    const { resolveRealRoomId, fetchRoomInfo, fetchFollowingPage, fetchBatchRoomsStatus } = createRoomApi(safeFetchJson);
    const searchLiveRooms = createLiveSearch({ safeFetchJson, encWbi, fetchBatchRoomsStatus });
    const fetchPlayStream = createStreamApi({ safeFetchJson, encWbi, resolveRealRoomId });
    const videoApi = createVideoApi({ safeFetchJson, encWbi });
    const { vodDetailCache, fetchVodById, searchMainSiteVideos } = videoApi;
    const chatApi = createChatApi({ safeFetchJson, resolveRealRoomId, getCookie });
    //! 直播间只通过下面的回调刷新界面、调整播放和保存设置。
    const favorites = createFavorites({
      state,
      lastLiveStatusMap,
      fetchRoomInfo,
      onDetails() {
        saveState();
        renderDanmakuHeaderOnly();
        if (state.activeTab === "mixer" || state.activeTab === "rooms" && state.roomSubTab === "quick") {
          renderSidebarContent();
        }
      }
    });
    const { getRoomDisplayName } = favorites;
    const { addWatchingRoom, removeWatchingRoom } = createWatching({
      state,
      getRoomDisplayName,
      showToast,
      onChange(removed) {
        if (removed != null && focus.audioFocus === removed) focus.audioFocus = null;
        saveState();
        syncGridSlots();
        renderSidebarContent();
      }
    });
    const {
      interruptions,
      markInterrupted,
      clearInterruption,
      scheduleReplacement,
      handleWatchedRoomOffline
    } = createInterruptions({
      state,
      lastLiveStatusMap,
      mainSelected: (id) => controls.mainSelected(id),
      swapSlots: (a, b) => controls.swapSlots(a, b),
      syncComposer: () => syncComposer(),
      fetchRoomInfo,
      getRoomDisplayName,
      removeWatchingRoom,
      notifyOffline,
      reload: (id) => loadStreamIntoInstance(id, true, 0),
      onHold: (id) => live.showOfflineTile(id),
      isPlayable: sources.isPlayable
    });
    const { checkLiveStatusChanges, baselineReady } = createLiveMonitor({
      state,
      activeInstances,
      lastLiveStatusMap,
      fetchBatchRoomsStatus,
      fetchFollowingPage,
      triggerLiveStartAlert,
      addWatchingRoom,
      handleWatchedRoomOffline,
      showToast,
      isHidden: () => document.hidden,
      onChange() {
        saveState();
        if (state.activeTab === "rooms" && state.roomSubTab === "saved") renderSidebarContent();
      }
    });
    //! 弹幕接收和发送各自选择房间，聚合显示不会改变草稿目标。
    const filter = createDanmakuFilter(state);
    const tracker = createSelfTracker(getCurrentUserUid);
    const composer = createComposer({
      state,
      interruptions,
      resolveRealRoomId,
      postDanmaku: chatApi.postDanmaku
    });
    const { danmakuHistory, handleDanmuCmd } = createMessages(
      getRoomDisplayName,
      (item) => danmaku.enqueueDanmuRender(item)
    );
    const { connectRoomDanmakuWs, disconnectRoomDanmaku } = createRoomSockets({
      state,
      activeInstances,
      resolveRealRoomId,
      getNavAndWbi,
      encWbi,
      fetchDanmuInfo: chatApi.fetchDanmuInfo,
      getCurrentUserUid,
      handleDanmuCmd
    });
    const popups = createPopups({
      state,
      showToast,
      getRoomDisplayName,
      recordSelfDanmaku: tracker.recordSelfDanmaku,
      composer,
      chatApi
    });
    const danmaku = createDanmakuPanel({
      state,
      focus,
      saveState,
      showToast,
      getRoomDisplayName,
      danmakuHistory,
      filter,
      tracker,
      composer,
      popups
    });
    const { renderDanmakuHeaderOnly, syncComposer } = danmaku;
    //! 导播与场景。播放实例由 syncRoomPlayers 管理，拖动画面只更新坐标。
    const classic = createClassicLayout({
      state,
      focus,
      hasActiveVod,
      isRoomAudioOnly,
      getStreamPref,
      addWatchingRoom,
      toggleMain: (id) => controls.toggleMain(id),
      saveState,
      syncGridSlots,
      renderSidebarContent,
      renderDanmakuHeaderOnly
    });
    const { getEffectiveMainSlotId, getVisibleStageItems, setMainSlot, setMainRoom } = classic;
    const controls = createDirector({
      state,
      focus,
      hasActiveVod,
      getEffectiveMainSlotId,
      saveState,
      syncGridSlots,
      renderSidebarContent,
      showToast,
      interruptions,
      scheduleReplacement
    });
    const { mainSelected } = controls;
    const getStageBoxes = () => directorBoxes(director, stageSize());
    const stage = createStage({
      director,
      focus,
      controls,
      directorBoxes: getStageBoxes,
      updateLayoutPicker: (layout) => directorPanel.updateLayoutPicker(layout)
    });
    const directorPanel = createDirectorPanel({
      state,
      focus,
      controls,
      directorBoxes: getStageBoxes,
      paintDirector: stage.paintDirector,
      saveState,
      showToast,
      getVisibleStageItems,
      getRoomDisplayName,
      interruptions,
      scheduleReplacement
    });
    //! 媒体实例归播放器管理，同步舞台和切换场景时沿用同一组入口。
    const live = createLivePlayer({
      state,
      sources,
      audio,
      focus,
      QN_LABELS,
      saveState,
      showToast,
      fetchRoomInfo,
      fetchPlayStream,
      interruptions,
      clearInterruption,
      markInterrupted,
      scheduleReplacement,
      handleWatchedRoomOffline,
      connectRoomDanmakuWs,
      disconnectRoomDanmaku,
      renderSidebarContent,
      renderDanmakuHeaderOnly,
      setMainRoom,
      syncGridSlots,
      removeWatchingRoom
    });
    const { syncRoomPlayers } = live;
    const loadStreamIntoInstance = (...args) => live.loadStreamIntoInstance(...args);
    const {
      ensureActiveVodCollectionLoaded,
      playVodSideBySide,
      closeVodSideBySide,
      toggleVodAudioOnly,
      destroyVodPlayerRuntime,
      createVodTileWrapper,
      updateVodTileVisual,
      startVodDashPlayback
    } = createVodPlayer({
      state,
      sources,
      audio,
      focus,
      storage,
      videoApi,
      collection,
      pageTimers,
      saveState,
      showToast,
      renderSidebarContent,
      syncGridSlots,
      setMainSlot
    });
    const updateGrid = createGrid({
      state,
      classic,
      controls,
      stage,
      activeInstances,
      syncRoomPlayers,
      hasActiveVod,
      destroyVodPlayerRuntime,
      createVodTileWrapper,
      updateVodTileVisual,
      isRoomAudioOnly,
      loadStreamIntoInstance,
      syncMixTimer,
      saveState,
      renderSidebarContent
    });
    const model = createSceneModel({
      state,
      hasActiveVod,
      isRoomAudioOnly,
      getAudioPref,
      getStreamPref,
      getVisibleStageItems,
      onApplied: syncScenePlayback
    });
    const { renderScenes, updateSceneIndicator } = createScenePanel({
      state,
      model,
      saveState,
      showToast,
      getRoomDisplayName,
      renderSidebarContent,
      onExit() {
        focus.zoomSlot = focus.canvasFront = null;
        syncGridSlots();
      }
    });
    const renderLayoutTab = createLayoutPanel({
      state,
      classic,
      saveState,
      syncGridSlots,
      renderDirector: directorPanel.renderDirector,
      renderScenes
    });
    //! 直播间各子页各自保留筛选与查询状态，复用同一套观看入口。
    const following = createFollowingPanel({
      state,
      favorites,
      saveState,
      showToast,
      renderSidebarContent,
      fetchFollowingPage,
      addWatchingRoom,
      removeWatchingRoom
    });
    const renderVodRecentHistory = createHistoryPanel({
      state,
      saveState,
      ensureActiveVodCollectionLoaded,
      startVodDashPlayback,
      playVodSideBySide,
      syncGridSlots,
      renderSidebarContent,
      loadVodHistoryList,
      saveVodHistoryList,
      removeVodHistoryItem
    });
    const renderRoomsTab = createRoomTabs({
      state,
      liveAlertLogs,
      saveState,
      renderSidebarContent,
      hasActiveVod,
      following,
      renderAdd: createAddPanel({
        state,
        activeInstances,
        favorites,
        saveState,
        showToast,
        renderSidebarContent,
        fetchRoomInfo,
        searchLiveRooms,
        fetchVodById,
        searchMainSiteVideos,
        playVodSideBySide,
        addWatchingRoom,
        removeWatchingRoom
      }),
      renderSaved: createSavedPanel({
        state,
        activeInstances,
        favorites,
        saveState,
        showToast,
        mainSelected,
        addWatchingRoom,
        removeWatchingRoom
      }),
      renderAlerts: createAlertsPanel({
        state,
        liveAlertLogs,
        setMainRoom,
        showToast,
        updateUnreadAlertBadge,
        renderSidebarContent,
        addWatchingRoom,
        checkLiveStatusChanges
      }),
      renderQuick: createQuickPanel({
        state,
        QN_LABELS,
        activeInstances,
        hasActiveVod,
        saveState,
        getAudioPref,
        getStreamPref,
        isRoomAudioOnly,
        classic,
        toggleVodAudioOnly,
        applyRoomAudioState,
        showToast,
        startVodDashPlayback,
        closeVodSideBySide,
        loadStreamIntoInstance,
        mainSelected,
        syncGridSlots,
        getRoomDisplayName,
        removeWatchingRoom
      }),
      renderQuickVideo: createVideoPanel({
        state,
        collection,
        hasActiveVod,
        saveState,
        classic,
        toggleVodAudioOnly,
        ensureActiveVodCollectionLoaded,
        renderVodRecentHistory,
        playVodSideBySide,
        closeVodSideBySide,
        mainSelected,
        loadVodHistoryList,
        vodDetailCache,
        searchMainSiteVideos
      })
    });
    //! 侧栏只在挂载后开始渲染。读电平时取最新的音频上下文和总线。
    const meters = createMeters({
      state,
      pageTimers,
      getAudioPref,
      mixSource,
      priorityIds,
      isDuckExempt,
      applyRoomAudioState,
      createLevelTap,
      currentBus,
      currentTime
    });
    const renderMixerTab = createMixerPanel({
      state,
      sources,
      saveState,
      toggleVodAudioOnly,
      routeMixBus,
      resetLevel,
      updateMixer,
      syncMixTimer,
      applyRoomAudioState,
      syncGridSlots,
      getRoomDisplayName,
      meters
    });
    const { injectStylesAndMountShell, setSidebarDock } = createShell({
      state,
      saveState,
      renderSidebarContent,
      syncGridSlots,
      paintDirector: stage.paintDirector,
      startMixerMeters: meters.startMixerMeters,
      popups,
      unlockAllMedia
    });
    const renderSettingsTab = createSettingsPanel({
      state,
      QN_LABELS,
      saveState,
      playLiveAlertChime,
      requestDesktopNotifyPermission,
      triggerLiveStartAlert,
      startLiveMonitorLoop,
      syncGridSlots,
      setSidebarDock,
      checkLiveStatusChanges
    });
    const renderPanel = createSidebar({
      state,
      stopMeters: meters.stopMeters,
      closeComposerPopup: popups.closeComposerPopup,
      disposeFollowing: following.disposeFollowing,
      panels: {
        rooms: renderRoomsTab,
        danmaku: danmaku.renderDanmakuTab,
        layout: renderLayoutTab,
        mixer: renderMixerTab,
        settings: renderSettingsTab
      }
    });
    function saveState() {
      settings.schedule(state);
    }
    function showToast(text, isError = false) {
      let el = document.getElementById("bw-toast");
      if (!el) {
        el = document.createElement("div");
        el.id = "bw-toast";
        document.body.appendChild(el);
      }
      el.textContent = text;
      el.className = isError ? "bw-toast error show" : "bw-toast show";
      pageTimers.after("toast", 2500, () => el.classList.remove("show"));
    }
    function startLiveMonitorLoop() {
      restartMonitor(
        pageTimers,
        state.notifyIntervalSec,
        () => checkLiveStatusChanges(!baselineReady()),
        () => checkLiveStatusChanges(false)
      );
    }
    function syncScenePlayback({ ids, changedVideo, resetMix }) {
      if (changedVideo) {
        collection.section = 0;
        document.getElementById("bw-vod-seek-preview-box")?.remove();
      }
      if (!ids.includes(focus.audioFocus)) focus.audioFocus = null;
      focus.zoomSlot = focus.canvasFront = null;
      syncGridSlots();
      if (changedVideo && state.activeVod) ensureActiveVodCollectionLoaded();
      routeMixBus();
      for (const [id, inst] of mixSources()) {
        if (resetMix) resetLevel(inst);
        applyRoomAudioState(id);
        const mute = id === VOD_SLOT_ID ? document.querySelector(".bw-vod-mutebtn") : inst.btnMute;
        if (mute) mute.textContent = getAudioPref(id).muted ? "🔇" : "🔊";
      }
      syncMixTimer();
      updateMixer();
      syncComposer();
    }
    function getCurrentUserUid() {
      const m = document.cookie.match(/(?:^|;\s*)DedeUserID=(\d+)/);
      return m ? Number(m[1]) : 0;
    }
    //! src/main.js | mount BWatch
    injectStylesAndMountShell(styles);
    if (hasActiveVod()) ensureActiveVodCollectionLoaded();
    startLiveMonitorLoop();
  })();
})();
