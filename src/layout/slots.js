//! src/layout/slots.js · 主站视频使用字符串槽位，直播使用数字房间号。
export const VOD_SLOT_ID = "vod";

export function mixKey(value) {
  return value === VOD_SLOT_ID ? VOD_SLOT_ID : Number(value) || 0;
}
