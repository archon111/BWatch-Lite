//! src/player/libraries.js · 同名解码库共用一次加载，失败时允许下次重试。
const libLoadPromises = new Map();

export function getPageGlobal(name) {
  if (window[name]) return window[name];
  if (typeof unsafeWindow !== "undefined" && unsafeWindow[name])
    return unsafeWindow[name];
  return null;
}

export function loadExternalLib(globalName, url) {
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
