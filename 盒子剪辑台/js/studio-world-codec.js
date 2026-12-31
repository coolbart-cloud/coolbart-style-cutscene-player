/**
 * studio-world-codec.js — 影棚世界存档 v3 紧凑编码（读端统一入口）
 *
 * 背景：v2（JSON 五元组数组）在 512×512 内导入约 10 万方块后总体积会超过 localStorage 5MB，
 * 导致 _saveStudioData 写入失败并保留旧存档。v3 把垂直 RLE 列压成二进制（varint + base64），
 * 仍存放在 voxel_studio_data.blocks 字符串中，读端解码后仍是 v2 的 [x,z,yStart,yEnd,t] 数组，
 * 所有下游逻辑无需改坐标/方块语义。
 */

function writeVarint(out, value) {
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
}

function zigzag(n) {
  return (n << 1) ^ (n >> 31);
}

function unzigzag(u) {
  return (u >>> 1) ^ -(u & 1);
}

function readVarint(bytes, state) {
  let result = 0;
  let shift = 0;
  for (let i = 0; i < 5; i++) {
    if (state.pos >= bytes.length) throw new Error('v3 方块数据截断');
    const b = bytes[state.pos++];
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return result >>> 0;
    shift += 7;
  }
  throw new Error('v3 varint 过长');
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + chunk)));
  }
  if (typeof btoa === 'function') return btoa(binary);
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  throw new Error('当前环境缺少 base64 编码器');
}

function base64ToBytes(text) {
  if (typeof atob === 'function') {
    const bin = atob(text);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(text, 'base64'));
  throw new Error('当前环境缺少 base64 解码器');
}

/** 将 v2 五元组 run 列表编码为 v3 base64 字符串。 */
export function encodeRunsV3(runs) {
  const cols = new Map();
  for (const run of runs) {
    if (!Array.isArray(run) || run.length < 5) continue;
    const x = Math.trunc(run[0]), z = Math.trunc(run[1]);
    const y0 = Math.trunc(run[2]), y1 = Math.trunc(run[3]), t = Math.trunc(run[4]);
    if (![x, z, y0, y1, t].every(Number.isFinite)) continue;
    const key = z + ',' + x;
    let col = cols.get(key);
    if (!col) { col = { x, z, runs: [] }; cols.set(key, col); }
    col.runs.push([y0, y1, t]);
  }
  const columns = [...cols.values()].sort((a, b) => (a.z - b.z) || (a.x - b.x));
  const out = [];
  writeVarint(out, columns.length);
  let prevX = 0, prevZ = 0;
  for (const col of columns) {
    writeVarint(out, zigzag(col.x - prevX));
    writeVarint(out, zigzag(col.z - prevZ));
    prevX = col.x; prevZ = col.z;
    col.runs.sort((a, b) => a[0] - b[0]);
    writeVarint(out, col.runs.length);
    for (const [y0, y1, t] of col.runs) {
      writeVarint(out, y0);
      writeVarint(out, Math.max(0, y1 - y0));
      writeVarint(out, t);
    }
  }
  return bytesToBase64(Uint8Array.from(out));
}

/** 将 v3 base64 字符串解码回 v2 兼容的 [x,z,yStart,yEnd,t] 数组。 */
export function decodeRunsV3(text) {
  if (typeof text !== 'string' || !text) return [];
  const bytes = base64ToBytes(text);
  const state = { pos: 0 };
  const columnCount = readVarint(bytes, state);
  const runs = [];
  let x = 0, z = 0;
  for (let c = 0; c < columnCount; c++) {
    x += unzigzag(readVarint(bytes, state));
    z += unzigzag(readVarint(bytes, state));
    const n = readVarint(bytes, state);
    for (let i = 0; i < n; i++) {
      const y0 = readVarint(bytes, state);
      const len = readVarint(bytes, state);
      const t = readVarint(bytes, state);
      runs.push([x, z, y0, y0 + len, t]);
    }
  }
  return runs;
}

/**
 * 统一入口：兼容 v1（对象数组）、v2（五元组数组）、v3（base64 字符串）。
 * @param {object} data JSON.parse(localStorage['voxel_studio_data'])
 * @returns {Array} 方块 run 列表；v3/v2 返回五元组数组，v1 返回对象数组
 */
export function decodeStudioBlocks(data) {
  if (!data || data.blocks == null) return [];
  if (data.v === 3 && typeof data.blocks === 'string') return decodeRunsV3(data.blocks);
  if (Array.isArray(data.blocks)) return data.blocks;
  return [];
}

/** 生成 v3 存档对象（保留 equipment/groundBounds/camera 等元数据）。 */
export function encodeStudioWorldData(meta, runs) {
  const encoded = encodeRunsV3(runs);
  return {
    v: 3,
    encoding: 'rle-v3-b64',
    blocks: encoded,
    runCount: Array.isArray(runs) ? runs.length : 0,
    ...meta,
  };
}

export default { encodeRunsV3, decodeRunsV3, decodeStudioBlocks, encodeStudioWorldData };
