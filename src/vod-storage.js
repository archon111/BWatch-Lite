//! src/vod-storage.js · 主站进度按分集保存，最近观看按合集去重。
// 在读写时才访问 localStorage。浏览器禁用站点存储时，获取对象本身也可能抛错。
export function createVodStorage(getStorage = () => localStorage) {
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

      if (curSec <= 3 || (durSec > 0 && curSec >= durSec - endMargin)) {
        delete map[key];
      } else {
        map[key] = {
          t: Math.floor(curSec),
          dur: Number.isFinite(durSec) ? Math.floor(durSec) : 0,
          updatedAt: Date.now(),
        };
        const keys = Object.keys(map);
        if (keys.length > 100) {
          keys
            .sort((a, b) => (map[a]?.updatedAt || 0) - (map[b]?.updatedAt || 0))
            .slice(0, keys.length - 100)
            .forEach((oldKey) => delete map[oldKey]);
        }
      }
      getStorage().setItem(VOD_PROGRESS_STORAGE_KEY, JSON.stringify(map));
      upsertVodHistory(vod, streamData, curSec, durSec);
    } catch (_) { }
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
        JSON.stringify(list.slice(0, 20)),
      );
    } catch (_) { }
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
      const partTitle =
        vod?.partTitle ||
        vod?.part ||
        streamData?.partTitle ||
        prev.partTitle ||
        "";
      const title = vod?.title || streamData?.title || prev.title || seriesKey;
      const author =
        vod?.author ||
        vod?.owner?.name ||
        streamData?.author ||
        prev.author ||
        "";
      const cover = vod?.cover || vod?.pic || prev.cover || "";
      const totalPages = Math.max(
        1,
        Number(
          vod?.totalPages ||
          vod?.videos ||
          (Array.isArray(vod?.pages) ? vod.pages.length : 0) ||
          prev.totalPages ||
          vod?.page ||
          1,
        ) || 1,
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
          ...(prev.vodSnapshot || {}),
          ...(vod || {}),
          cid,
          page,
          partTitle,
          title,
          author,
          cover,
        },
      };

      if (idx >= 0) list.splice(idx, 1);
      list.unshift(entry);
      saveVodHistoryList(list);
    } catch (_) { }
  }

  function removeVodHistoryItem(seriesKey) {
    const next = loadVodHistoryList().filter((it) => it.seriesKey !== seriesKey);
    saveVodHistoryList(next);
  }

  return {
    loadVodProgressSec, saveVodProgressSec, loadVodHistoryList,
    saveVodHistoryList, upsertVodHistory, removeVodHistoryItem,
  };
}
