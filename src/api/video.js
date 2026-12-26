import { gmFetchText } from "./http.js";
import { stripHtmlTags } from "./search.js";

//! src/api/video.js · 主站视频与合集查询、音视频轨和字幕选择。
export function formatDurationSec(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return "0:00";
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  const s = Math.floor(n % 60);
  if (h > 0)
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function parseBvOrAid(input) {
  const raw = String(input || "").trim();
  const bvMatch = raw.match(/(BV[1-9A-HJ-NP-Za-km-z]{9,})/i);
  if (bvMatch) return { bvid: bvMatch[1], aid: null };
  const avMatch = raw.match(/(?:^|\b|av)(\d{1,12})(?:\b|$)/i);
  if (avMatch) return { bvid: null, aid: Number(avMatch[1]) };
  return null;
}

export function getVodCacheKey(vod) {
  if (!vod) return "";
  return vod.bvid ? String(vod.bvid) : `av${Number(vod.aid || 0)}`;
}

export function parseCollectionFromViewData(d) {
  if (!d || typeof d !== "object") return null;

  const season = d.ugc_season;
  if (
    season &&
    Array.isArray(season.sections) &&
    season.sections.length > 0
  ) {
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
              arc.duration || pageObj.duration || 0,
            ),
            page: Number(pageObj.page || 1),
          };
        }),
      };
    });

    const totalEpisodes = Number(
      season.ep_count ||
      sections.reduce((sum, s) => sum + s.episodes.length, 0),
    );
    const curAid = Number(d.aid || 0);
    const curBvid = String(d.bvid || "");
    let matchedSectionIdx = 0;
    let matchedEpPos = 0;

    sections.forEach((sec, sIdx) => {
      sec.episodes.forEach((ep, eIdx) => {
        if (
          (curBvid && ep.bvid === curBvid) ||
          (curAid && ep.aid === curAid)
        ) {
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
      sections,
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
            page: Number(p.page || idx + 1),
          })),
        },
      ],
    };
  }

  return null;
}

export async function fetchSubtitleCueBody(subUrl) {
  const cleanUrl = String(subUrl).startsWith("//")
    ? `https:${subUrl}`
    : subUrl;
  const rawText = await gmFetchText(cleanUrl);
  const json = JSON.parse(rawText);
  const body = Array.isArray(json.body) ? json.body : [];
  return body.map((c) => ({
    from: Number(c.from || 0),
    to: Number(c.to || 0),
    content: String(c.content || "").trim(),
  }));
}

export function createVideoApi({ safeFetchJson, encWbi }) {
  const vodDetailCache = new Map();

  async function fetchVodViewRaw(vod) {
    const qs = vod.bvid
      ? `bvid=${encodeURIComponent(vod.bvid)}`
      : `aid=${encodeURIComponent(String(vod.aid))}`;
    const json = await safeFetchJson(
      `https://api.bilibili.com/x/web-interface/view?${qs}`,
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
      page: 1,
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
      } catch (_) { }
    }

    const qs = await encWbi({
      search_type: "video",
      keyword: q,
      page: 1,
      page_size: 16,
    });
    const json = await safeFetchJson(
      `https://api.bilibili.com/x/web-interface/wbi/search/type?${qs}`,
    );
    if (json.code !== 0) {
      throw new Error(json.message || "主站视频搜索失败");
    }
    const list = Array.isArray(json.data?.result) ? json.data.result : [];
    return list
      .filter((item) => item && (item.bvid || item.aid))
      .map((item) => ({
        bvid: item.bvid || "",
        aid: Number(item.aid || 0),
        cid: 0,
        title: stripHtmlTags(item.title || ""),
        author: item.author || item.uname || "",
        pic: item.pic || "",
        duration: String(item.duration || ""),
        page: 1,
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
      fourk: 1,
    };
    if (bvid) playParams.bvid = bvid;
    else playParams.avid = aid;

    const qs = await encWbi(playParams);
    const playJson = await safeFetchJson(
      `https://api.bilibili.com/x/player/wbi/playurl?${qs}`,
    );
    if (playJson.code !== 0 || !playJson.data) {
      throw new Error(playJson.message || "获取主站视频流地址失败");
    }

    const dash = playJson.data.dash;
    if (!dash || !Array.isArray(dash.video) || dash.video.length === 0) {
      throw new Error("该视频未返回 DASH 流，可点击右上角「嵌入」播放");
    }

    const acceptQuality = Array.isArray(playJson.data.accept_quality)
      ? playJson.data.accept_quality.filter((q) => Number(q) <= 120)
      : [...new Set(dash.video.map((v) => Number(v.id)))].sort((a, b) => b - a);

    // 优先选择 H.264 (codecid === 7) 以确保所有浏览器 MSE 兼容性
    const sortedVideos = [...dash.video].sort((a, b) => {
      const aAvc = Number(a.codecid) === 7 ? 0 : 1;
      const bAvc = Number(b.codecid) === 7 ? 0 : 1;
      if (aAvc !== bAvc) return aAvc - bAvc;
      return Number(b.id) - Number(a.id);
    });

    let chosenVideo =
      sortedVideos.find(
        (v) => Number(v.id) === qn && Number(v.codecid) === 7,
      ) ||
      sortedVideos.find((v) => Number(v.id) === qn) ||
      sortedVideos.find((v) => Number(v.id) <= qn && Number(v.codecid) === 7) ||
      sortedVideos[0];

    const sortedAudios = Array.isArray(dash.audio)
      ? [...dash.audio].sort(
        (a, b) => Number(b.bandwidth || 0) - Number(a.bandwidth || 0),
      )
      : [];
    const chosenAudio = sortedAudios[0] || null;

    // 获取 CC 字幕列表
    let subtitleTracks = [];
    try {
      const subQs = await encWbi({ aid, cid });
      const subJson = await safeFetchJson(
        `https://api.bilibili.com/x/player/wbi/v2?${subQs}`,
      );
      const rawSubs =
        subJson.data?.subtitle?.subtitles || viewData.subtitle?.list || [];
      subtitleTracks = rawSubs
        .filter((s) => s && s.subtitle_url)
        .map((s) => ({
          id: String(s.id || s.lan),
          lan: s.lan || "",
          lanDoc: s.lan_doc || s.lan || "中文字幕",
          url: String(s.subtitle_url).replace(/^http:/, "https:"),
        }));
    } catch (_) { }

    const getSegBase = (track) => {
      const sb = track?.SegmentBase || track?.segment_base || {};
      return {
        initialization: sb.Initialization || sb.initialization || "",
        indexRange: sb.indexRange || sb.index_range || "",
      };
    };
    const vSb = getSegBase(chosenVideo);
    const aSb = chosenAudio
      ? getSegBase(chosenAudio)
      : { initialization: "", indexRange: "" };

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
        bandwidth: Number(chosenVideo.bandwidth || 2500000),
        width: Number(chosenVideo.width || 1920),
        height: Number(chosenVideo.height || 1080),
        frameRate: String(
          chosenVideo.frameRate || chosenVideo.frame_rate || "30",
        ),
        initialization: vSb.initialization,
        indexRange: vSb.indexRange,
      },
      audioTrack: chosenAudio
        ? {
          url: chosenAudio.baseUrl || chosenAudio.base_url,
          backupUrls: chosenAudio.backupUrl || chosenAudio.backup_url || [],
          mimeCodec: `${chosenAudio.mimeType || chosenAudio.mime_type || "audio/mp4"}; codecs="${chosenAudio.codecs || "mp4a.40.2"}"`,
          bandwidth: Number(chosenAudio.bandwidth || 128000),
          initialization: aSb.initialization,
          indexRange: aSb.indexRange,
        }
        : null,
      subtitleTracks,
    };
  }

  async function fetchVodMp4FallbackUrls(aid, bvid, cid, qn) {
    try {
      const params = { cid, qn, fnval: 1, fnver: 0, fourk: 1 };
      if (bvid) params.bvid = bvid;
      else params.avid = aid;
      const qs = await encWbi(params);
      const json = await safeFetchJson(`https://api.bilibili.com/x/player/wbi/playurl?${qs}`);
      const durl = json?.data?.durl;
      if (Array.isArray(durl) && durl[0]?.url) {
        return [durl[0].url, ...(durl[0].backup_url || [])].filter(Boolean);
      }
    } catch (_) { }
    return [];
  }

  return {
    vodDetailCache, fetchVodViewRaw, fetchVodById, searchMainSiteVideos,
    fetchVodDashAndSubtitles, fetchVodMp4FallbackUrls,
  };
}
