//! src/player/vod/manifest.js · 用已经探测成功的媒体分片生成本次播放的 DASH 清单。
const escapeXml = (str) =>
  String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const parseMimeCodec = (mimeCodec, fallbackMime) => {
  const raw = String(mimeCodec || fallbackMime || "video/mp4");
  const [mimePart, ...rest] = raw.split(";");
  const mimeType = mimePart.trim() || fallbackMime;
  const codecMatch = rest
    .join(";")
    .match(/codecs\s*=\s*["']?([^"';]+)["']?/i);
  return {
    mimeType,
    codecs: codecMatch ? codecMatch[1].trim() : "",
  };
};

export function buildManifest(streamData, vSeg, aSeg) {
  const { videoTrack: vTrack, audioTrack: aTrack } = streamData;
  const vUrl = vSeg.url;
  const aUrl = aSeg ? aSeg.url : "";
  const durSec = Math.max(1, Number(streamData.duration) || 1);
  const vMeta = parseMimeCodec(vTrack.mimeCodec, "video/mp4");
  const vBandwidth = Number(vTrack.bandwidth) || 2500000;
  const vWidth = Number(vTrack.width) || 1920;
  const vHeight = Number(vTrack.height) || 1080;
  const vFps = escapeXml(vTrack.frameRate || "30");

  const vSegXml =
    vSeg.indexRange && vSeg.initRange
      ? `<SegmentBase indexRange="${escapeXml(vSeg.indexRange)}" indexRangeExact="true"><Initialization range="${escapeXml(vSeg.initRange)}"/></SegmentBase>`
      : vSeg.initRange
        ? `<SegmentBase><Initialization range="${escapeXml(vSeg.initRange)}"/></SegmentBase>`
        : "";

  let audioSetXml = "";
  if (aTrack && aUrl) {
    const aMeta = parseMimeCodec(aTrack.mimeCodec, "audio/mp4");
    const aBandwidth = Number(aTrack.bandwidth) || 128000;
    const aSegXml =
      aSeg && aSeg.indexRange && aSeg.initRange
        ? `<SegmentBase indexRange="${escapeXml(aSeg.indexRange)}" indexRangeExact="true"><Initialization range="${escapeXml(aSeg.initRange)}"/></SegmentBase>`
        : aSeg && aSeg.initRange
          ? `<SegmentBase><Initialization range="${escapeXml(aSeg.initRange)}"/></SegmentBase>`
          : "";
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
