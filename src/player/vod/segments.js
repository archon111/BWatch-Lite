//! src/player/vod/segments.js · 探测初始化段和 sidx 索引，先用接口提供的范围，再查文件首尾。
export function createSegments(gmFetchBuffer) {
  // 补充扫描文件末尾 256KB 的 sidx 索引（解决部分分P sidx 在文件尾部的问题）
  async function scanTailSidxRange(targetUrl) {
    if (!targetUrl) return "";
    try {
      const probe = await gmFetchBuffer(targetUrl, { Range: "bytes=0-0" });
      const m = (probe?.responseHeaders || "").match(/content-range:\s*bytes\s+0-0\/(\d+)/i);
      const totalBytes = m ? Number(m[1]) : 0;
      if (totalBytes <= 1048576) return "";

      const tailStart = Math.max(0, totalBytes - 262144);
      const tailRes = await gmFetchBuffer(targetUrl, {
        Range: `bytes=${tailStart}-${totalBytes - 1}`,
      });
      const buf = tailRes?.buffer;
      if (!buf || buf.byteLength < 16) return "";

      const view = new DataView(buf);
      for (let off = 0; off + 16 <= view.byteLength; off += 1) {
        if (
          view.getUint8(off + 4) === 0x73 && // s
          view.getUint8(off + 5) === 0x69 && // i
          view.getUint8(off + 6) === 0x64 && // d
          view.getUint8(off + 7) === 0x78    // x
        ) {
          const size = view.getUint32(off, false);
          const version = view.getUint8(off + 8);
          const flags =
            (view.getUint8(off + 9) << 16) |
            (view.getUint8(off + 10) << 8) |
            view.getUint8(off + 11);
          if (version <= 1 && flags === 0 && size >= 32 && off + size <= view.byteLength) {
            return `${tailStart + off}-${tailStart + off + size - 1}`;
          }
        }
      }
    } catch (_) { }
    return "";
  }

  async function probeMp4SegmentBaseWithFallback(track) {
    const candidates = [
      track?.url,
      ...((track && track.backupUrls) || []),
    ].filter(Boolean);
    if (candidates.length === 0) {
      throw new Error("未获取到有效的媒体流地址");
    }

    const scanAtUrl = async (targetUrl, maxBytes) => {
      const res = await gmFetchBuffer(targetUrl, {
        Range: `bytes=0-${maxBytes - 1}`,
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
          view.getUint8(offset + 7),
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
            indexRange: `${sidxStart}-${sidxEnd}`,
          };
        } else if (type === "moof") {
          return {
            complete: true,
            initRange: moovEnd > 0 ? `0-${moovEnd - 1}` : "",
            indexRange: "",
          };
        }
        offset += size;
      }
      return {
        complete: false,
        initRange: moovEnd > 0 ? `0-${moovEnd - 1}` : "",
        indexRange: "",
      };
    };

    const hasPresetIndex = Boolean(track.indexRange && track.initialization);
    let lastErr = null;
    for (const candidateUrl of candidates) {
      try {
        if (hasPresetIndex) {
          await gmFetchBuffer(candidateUrl, { Range: "bytes=0-0" });
          return {
            url: candidateUrl,
            initRange: track.initialization,
            indexRange: track.indexRange,
          };
        }
        let result = await scanAtUrl(candidateUrl, 262144);
        if (result && !result.complete) {
          result = await scanAtUrl(candidateUrl, 1048576);
        }
        return {
          url: candidateUrl,
          initRange: result?.initRange || "",
          indexRange: result?.indexRange || "",
        };
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error("所有 CDN 节点均无法连接");
  }

  return { probeMp4SegmentBaseWithFallback, scanTailSidxRange };
}
