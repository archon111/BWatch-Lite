//! src/api/chat.js · 弹幕相关接口。发送前由调用方核对目标，这里只处理请求和响应。
export function createChatApi({ safeFetchJson, resolveRealRoomId, getCookie }) {
  const medalsState = {
    loaded: false,
    loading: false,
    ts: 0,
    items: [],
    wornMedal: null,
  };
  const emoticonsCache = new Map();

  async function fetchMyMedals(force = false) {
    if (!force && medalsState.loaded && Date.now() - medalsState.ts < 60000)
      return medalsState;
    if (medalsState.loading) return medalsState;
    medalsState.loading = true;

    try {
      const collected = [];
      const seenIds = new Set();
      let worn = null;

      for (let page = 1; page <= 3; page++) {
        const json = await safeFetchJson(
          `https://api.live.bilibili.com/xlive/app-ucenter/v1/fansMedal/panel?page=${page}&page_size=50`,
        );
        if (json.code !== 0) {
          if (page === 1) throw new Error(json.message || "获取粉丝勋章失败");
          break;
        }
        const d = json.data || {};
        const rawList = [
          ...(Array.isArray(d.special_list) ? d.special_list : []),
          ...(Array.isArray(d.list) ? d.list : []),
          ...(Array.isArray(d.items) ? d.items : []),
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
            target_name:
              anchor.nick_name || anchor.uname || m.target_name || "",
            wearing_status: Number(m.wearing_status || 0),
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
    const csrf = getCookie("bili_jct");
    if (!csrf) throw new Error("未检测到登录态（bili_jct）");
    const url = wear
      ? "https://api.live.bilibili.com/xlive/web-room/v1/fansMedal/wear"
      : "https://api.live.bilibili.com/xlive/web-room/v1/fansMedal/take_off";

    const body = new URLSearchParams({ csrf, csrf_token: csrf });
    if (wear) body.set("medal_id", String(medalId));

    const json = await safeFetchJson(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      },
      body: body.toString(),
    });
    if (json.code !== 0) throw new Error(json.message || "勋章操作失败");
    await fetchMyMedals(true);
  }

  async function fetchRoomEmoticons(roomId) {
    const realId = await resolveRealRoomId(roomId);
    const cached = emoticonsCache.get(realId);
    if (cached && Date.now() - cached.ts < 10 * 60 * 1000) return cached.pkgs;

    const json = await safeFetchJson(
      `https://api.live.bilibili.com/xlive/web-ucenter/v2/emoticon/GetEmoticons?platform=pc&room_id=${realId}`,
    );
    if (json.code !== 0) throw new Error(json.message || "获取表情失败");

    const rawPkgs = json.data?.data || [];
    const pkgs = rawPkgs
      .filter((p) => Array.isArray(p.emoticons) && p.emoticons.length > 0)
      .map((p) => ({
        pkg_id: Number(p.pkg_id),
        pkg_name: p.pkg_name || "表情包",
        pkg_type: Number(p.pkg_type || 0),
        emoticons: p.emoticons.map((e) => ({
          emoji: e.emoji || "",
          descript: e.descript || e.emoji || "",
          url: e.url || "",
          emoticon_unique: e.emoticon_unique || "",
          perm: Number(e.perm ?? 1),
        })),
      }));

    emoticonsCache.set(realId, { ts: Date.now(), pkgs });
    return pkgs;
  }

  async function postDanmaku(realId, msg, options = {}) {
    const csrf = getCookie("bili_jct");
    if (!csrf) throw new Error("请先在 B站 登录后再发送弹幕");

    const body = new URLSearchParams({
      bubble: "0",
      msg: String(msg),
      color: "16777215",
      mode: "1",
      fontsize: "25",
      rnd: String(Math.floor(Date.now() / 1000)),
      roomid: String(realId),
      csrf,
      csrf_token: csrf,
    });

    if (options.dmType === 1) {
      body.set("dm_type", "1");
      if (options.emoticonOptions) {
        body.set("emoticon_options", String(options.emoticonOptions));
      }
    }

    const json = await safeFetchJson("https://api.live.bilibili.com/msg/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      },
      body: body.toString(),
    });
    if (json.code !== 0)
      throw new Error(json.message || json.msg || "发送失败");
    return true;
  }

  function fetchDanmuInfo(query) {
    return safeFetchJson(
      `https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo?${query}`,
    );
  }

  return {
    medalsState, fetchMyMedals, wearOrTakeOffMedal, fetchRoomEmoticons,
    postDanmaku, fetchDanmuInfo,
  };
}
