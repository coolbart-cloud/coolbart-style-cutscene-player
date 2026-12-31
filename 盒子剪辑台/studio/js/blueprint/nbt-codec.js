/**
 * nbt-codec.js — WP36-1 轻量 NBT 解码（浏览器/Node 通用，无依赖）
 * 只把 NBT 结构解析为元数据对象；ByteArray/IntArray/LongArray 保留为原缓冲区视图，不复制/不展开为对象数组。
 */

function makeDecoder(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const td = new TextDecoder('utf-8');
  let p = 0;
  const readStr = () => {
    const n = dv.getUint16(p); p += 2;
    const s = td.decode(bytes.subarray(p, p + n)); p += n;
    return s;
  };
  const payload = (type) => {
    switch (type) {
      case 1: return dv.getInt8(p++);
      case 2: { const v = dv.getInt16(p); p += 2; return v; }
      case 3: { const v = dv.getInt32(p); p += 4; return v; }
      case 4: { const v = dv.getBigInt64(p); p += 8; return v; }
      case 5: { const v = dv.getFloat32(p); p += 4; return v; }
      case 6: { const v = dv.getFloat64(p); p += 8; return v; }
      case 7: { const n = dv.getInt32(p); p += 4; const v = bytes.subarray(p, p + n); p += n; return v; }
      case 8: return readStr();
      case 9: { const et = bytes[p++]; const n = dv.getInt32(p); p += 4; const a = new Array(n); for (let i = 0; i < n; i++) a[i] = payload(et); return a; }
      case 10: { const o = {}; for (;;) { const t = bytes[p++]; if (t === 0) break; const name = readStr(); o[name] = payload(t); } return o; }
      case 11: { const n = dv.getInt32(p); p += 4; const v = new Int32Array(n); for (let i = 0; i < n; i++) { v[i] = dv.getInt32(p); p += 4; } return v; }
      case 12: { const n = dv.getInt32(p); p += 4; const v = new BigInt64Array(n); for (let i = 0; i < n; i++) { v[i] = dv.getBigInt64(p); p += 8; } return v; }
      default: throw new Error('NBT 未知标签类型: ' + type + ' @' + p);
    }
  };
  const rootType = bytes[p++];
  const rootName = readStr();
  return { rootType, rootName, root: payload(rootType), consumed: () => p };
}

export function decodeNBT(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new Error('decodeNBT 需要 Uint8Array');
  return makeDecoder(bytes);
}

export async function gunzipIfNeeded(buffer) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (u8.length < 2 || u8[0] !== 0x1f || u8[1] !== 0x8b) return u8;
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前环境不支持 DecompressionStream，无法解压 gzip NBT');
  }
  const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export default { decodeNBT, gunzipIfNeeded };