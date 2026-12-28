//! src/danmaku/protocol.js · 打包握手和心跳，按顺序解包普通与压缩消息。
export function buildWsPacket(op, bodyObj) {
  const bodyBytes = bodyObj
    ? new TextEncoder().encode(JSON.stringify(bodyObj))
    : new Uint8Array(0);
  const totalLen = 16 + bodyBytes.length;
  const buf = new ArrayBuffer(totalLen);
  const view = new DataView(buf);
  view.setUint32(0, totalLen);
  view.setUint16(4, 16);
  view.setUint16(6, 1);
  view.setUint32(8, op);
  view.setUint32(12, 1);
  new Uint8Array(buf, 16).set(bodyBytes);
  return buf;
}

async function decompressZlib(bytes) {
  if (typeof DecompressionStream === "undefined") return null;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Response(stream).arrayBuffer();
}

export async function parseWsBuffer(arrayBuf, onPacket, decoder = new TextDecoder()) {
  const bytes = new Uint8Array(arrayBuf);
  const view = new DataView(arrayBuf);
  let offset = 0;

  while (offset + 16 <= bytes.length) {
    const packetLen = view.getUint32(offset);
    const headerLen = view.getUint16(offset + 4);
    const protoVer = view.getUint16(offset + 6);
    const op = view.getUint32(offset + 8);
    if (headerLen < 16 || packetLen < headerLen || offset + packetLen > bytes.length) break;

    const bodySlice = bytes.subarray(offset + headerLen, offset + packetLen);
    if (op === 5) {
      if (protoVer === 2) {
        try {
          const inflated = await decompressZlib(bodySlice);
          if (inflated) await parseWsBuffer(inflated, onPacket, decoder);
        } catch (_) { }
      } else if (protoVer === 0) {
        try {
          const text = decoder.decode(bodySlice);
          const json = JSON.parse(text);
          onPacket(json);
        } catch (_) { }
      }
    }
    offset += packetLen;
  }
}
