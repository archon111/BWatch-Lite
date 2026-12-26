import { gmFetchBuffer } from "../../api/http.js";

//! src/player/vod/bridge.js · 仅处理当前 DASH 清单登记的分片地址，其他请求使用浏览器原生实现。
export function installVodBridge(activeVodUrls) {
  const sharedTextDecoder = new TextDecoder("utf-8");
  const targetWin = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const OrigXHR = targetWin.XMLHttpRequest;
  const OVERRIDE_METHODS = new Set([
    "open",
    "setRequestHeader",
    "send",
    "abort",
    "addEventListener",
    "removeEventListener",
    "getAllResponseHeaders",
    "getResponseHeader",
    "overrideMimeType",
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
        const handler = once
          ? function onceWrapper(evt) {
            proxy.removeEventListener(type, onceWrapper);
            return fn.call(this, evt);
          }
          : fn;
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
          try { handler.call(proxy, eventObj); } catch (_) { }
        }
        for (const fn of [...(this._listeners[type] || [])]) {
          try { fn.call(proxy, eventObj); } catch (_) { }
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
        try { gmReq?.abort?.(); } catch (_) { }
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
            try { req?.abort?.(); } catch (_) { }
          } else {
            gmReq = req;
          }
        })
          .then((res) => {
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
          })
          .catch(() => {
            gmReq = null;
            if (aborted) return;
            this.readyState = 4;
            this.status = 0;
            this._emit("readystatechange");
            this._emit("error");
            this._emit("loadend");
          });
      },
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
          try { nativeXhr[prop] = value; } catch (_) { }
        }
        return true;
      },
    });
  }

  Object.assign(VodProxyXHR, {
    UNSENT: 0,
    OPENED: 1,
    HEADERS_RECEIVED: 2,
    LOADING: 3,
    DONE: 4,
  });
  VodProxyXHR.prototype = OrigXHR.prototype;
  targetWin.XMLHttpRequest = VodProxyXHR;
}
