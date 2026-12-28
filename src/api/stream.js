//! src/api/stream.js · 从直播播放信息中选择清晰度、线路和 HLS 后备地址。
function formatHostLabel(hostUrl, idx) {
  try {
    const hostname = new URL(hostUrl).hostname;
    const shortName = hostname.split(".")[0];
    const tag =
      shortName.length > 16 ? `${shortName.slice(0, 16)}…` : shortName;
    return `线路 ${idx + 1} · ${tag}`;
  } catch (_) {
    return `线路 ${idx + 1}`;
  }
}

export function createStreamApi({ safeFetchJson, encWbi, resolveRealRoomId }) {
  return async function fetchPlayStream(roomId, targetQn, preferences) {
    const realId = await resolveRealRoomId(roomId);
    const qn = Number(targetQn || preferences.defaultQn || 10000);

    const baseParams = {
      room_id: realId,
      protocol: "0,1",
      format: "0,1,2",
      codec: "0,1",
      qn,
      platform: "web",
      ptype: 8,
    };

    let json = null;
    try {
      const qsFull = await encWbi(
        Object.assign({}, baseParams, { dolby: 5, panorama: 1 }),
      );
      json = await safeFetchJson(
        `https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?${qsFull}`,
      );
    } catch (_) {
      const qsBasic = await encWbi(baseParams);
      json = await safeFetchJson(
        `https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?${qsBasic}`,
      );
    }

    if (json.code !== 0 || !json.data)
      throw new Error(json.message || "获取流地址失败");

    const playurl = json.data.playurl_info?.playurl;
    if (
      !playurl ||
      !Array.isArray(playurl.stream) ||
      playurl.stream.length === 0
    ) {
      throw new Error("当前直播间未开播或无可用流");
    }

    const candidates = [];
    for (const st of playurl.stream) {
      const proto = st.protocol_name;
      for (const fmt of st.format || []) {
        const fmtName = fmt.format_name;
        for (const cdc of fmt.codec || []) {
          const baseUrl = cdc.base_url;
          let urlInfos = [...(cdc.url_info || [])];
          if (preferences.avoidMcdn) {
            urlInfos.sort((a, b) => {
              const aMcdn = /mcdn|szbdyd|p2p/i.test(a.host) ? 1 : 0;
              const bMcdn = /mcdn|szbdyd|p2p/i.test(b.host) ? 1 : 0;
              return aMcdn - bMcdn;
            });
          }
          const lines = urlInfos.map((u, idx) => ({
            label: formatHostLabel(u.host, idx),
            url: `${u.host}${baseUrl}${u.extra || ""}`,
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
              acceptQn: cdc.accept_qn || [10000, 400, 250, 150],
              lines,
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
