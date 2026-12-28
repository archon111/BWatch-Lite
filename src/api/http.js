//! src/api/http.js · JSON 请求和油猴媒体请求。只在函数调用时访问网络。
export function gmFetchBuffer(url, headers = {}, onHandle = null) {
  return new Promise((resolve, reject) => {
    if (typeof GM_xmlhttpRequest !== "function") {
      reject(new Error("当前脚本管理器未启用 GM_xmlhttpRequest"));
      return;
    }
    const reqHeaders = Object.assign(
      { Referer: "https://www.bilibili.com/" },
      headers,
    );
    const req = GM_xmlhttpRequest({
      method: "GET",
      url,
      headers: reqHeaders,
      timeout: 120000,
      responseType: "arraybuffer",
      onload: (res) => {
        if (res.status >= 200 && res.status < 300 && res.response) {
          resolve({
            buffer: res.response,
            status: res.status,
            responseHeaders: res.responseHeaders || "",
          });
        } else {
          reject(new Error(`媒体分片请求失败 (HTTP ${res.status})`));
        }
      },
      onerror: (err) => {
        const detail = err?.error || err?.statusText || "连接被重置或跨域受限";
        reject(new Error(`媒体分片网络连接失败 (${detail})`));
      },
      ontimeout: () => reject(new Error("媒体分片请求超时")),
    });
    if (typeof onHandle === "function") onHandle(req);
  });
}

export function gmFetchText(url, headers = {}) {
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
          Origin: "https://www.bilibili.com",
        },
        headers,
      ),
      onload: (res) => {
        if (res.status >= 200 && res.status < 300) {
          resolve(res.responseText || "");
        } else {
          reject(new Error(`跨域请求失败 (HTTP ${res.status})`));
        }
      },
      onerror: () => reject(new Error("跨域网络错误")),
      ontimeout: () => reject(new Error("跨域请求超时")),
    });
  });
}

export async function safeFetchJson(url, options = {}, request = fetch) {
  const headers = Object.assign(
    { Accept: "application/json, text/plain, */*" },
    options.headers || {},
  );
  const fetchOpts = Object.assign({}, options, {
    credentials: "include",
    headers,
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
    if (
      res.status === 412 ||
      trimmed.includes("412") ||
      trimmed.includes("security")
    ) {
      throw new Error(
        `触发 B站 安全风控 [${shortPath}] (HTTP 412)，请稍候重试`,
      );
    }
    if (trimmed.startsWith("<!DOCTYPE") || trimmed.startsWith("<html")) {
      throw new Error(
        `[${shortPath}] 返回了网页而非数据 (HTTP ${res.status})，可能请求过快或登录已过期`,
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

export function getCookie(name) {
  const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : "";
}
