import { resetRoomMix } from "../../audio/levels.js";

//! src/player/live/engine.js · 切流只卸载解码器和临时采样，保留视频元素与弹幕连接。
export function destroyMediaEngine(instRecord) {
  if (!instRecord) return;
  resetRoomMix(instRecord);
  instRecord.timers.cancel("hlsStall");
  if (instRecord.player) {
    const p = instRecord.player;
    instRecord.player = null;
    try { p.pause(); } catch (_) { }
    try { p.unload(); } catch (_) { }
    try { p.detachMediaElement(); } catch (_) { }
    try { p.destroy(); } catch (_) { }
  }
  if (instRecord.hls) {
    const h = instRecord.hls;
    instRecord.hls = null;
    try { h.destroy(); } catch (_) { }
  }
  if (instRecord.video) {
    try {
      instRecord.video.pause();
      instRecord.video.srcObject = null;
      instRecord.video.removeAttribute("src");
      instRecord.video.load();
    } catch (_) { }
  }
}
