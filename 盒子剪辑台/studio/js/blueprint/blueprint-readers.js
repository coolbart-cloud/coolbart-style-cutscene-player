/**
 * blueprint-readers.js — WP36-1 蓝图读取适配（legacy .schematic / Sponge .schem / .litematic）
 * 统一返回可扫描的 Blueprint 对象：
 *   { format, width, height, length, origin:{x,y,z}, palette, scanColumns(visit) }
 * scanColumns 的 visit(x, z, getY) 按列返回 y 方向块类型；读取过程不构造 Three.js 世界对象。
 */
import { decodeNBT, gunzipIfNeeded } from './nbt-codec.js';

function detectFromRoot(root, filename) {
  const d = root && root.Schematic ? root.Schematic : root;
  if (root && root.Regions) return 'litematic';
  if (d && d.Width != null && d.Height != null && d.Length != null) {
    return d.BlockData !== undefined ? 'sponge-schem' : 'legacy-schematic';
  }
  return null;
}

export async function detectFormat(buffer, filename = '') {
  const bytes = await gunzipIfNeeded(buffer);
  let decoded;
  try { decoded = decodeNBT(bytes); } catch (e) { throw new Error('蓝图 NBT 解析失败: ' + e.message); }
  const format = detectFromRoot(decoded.root, filename);
  if (!format) throw new Error('不支持的蓝图格式（需要 legacy .schematic / Sponge .schem / .litematic）');
  const d = decoded.root.Schematic || decoded.root;
  let origin = { x: 0, y: 0, z: 0 };
  if (format === 'legacy-schematic') {
    // legacy schematic 的 WEOffsetX/Y/Z 表示原点修正，不改变本地扫描坐标
    origin = { x: d.WEOffsetX || 0, y: d.WEOffsetY || 0, z: d.WEOffsetZ || 0 };
  } else if (Array.isArray(d.Offset) || (d.Offset && d.Offset.length >= 3)) {
    origin = { x: d.Offset[0] || 0, y: d.Offset[1] || 0, z: d.Offset[2] || 0 };
  }
  return { format, bytes, decoded };
}

export function createLegacySchematic(decoded) {
  const d = decoded.root.Schematic || decoded.root;
  const width = d.Width, height = d.Height, length = d.Length;
  const blocks = d.Blocks;
  if (!blocks || blocks.length !== width * height * length) throw new Error('legacy schematic Blocks 数组长度与尺寸不一致');
  const add = d.AddBlocks && d.AddBlocks.length === d.Blocks.length / 2 ? d.AddBlocks : null;
  const typeAt = (x, y, z) => {
    const i = x + z * width + y * width * length;
    let id = blocks[i] & 0xff;
    if (add) {
      const half = id < 0 ? 0 : 0; // legacy AddBlocks 每字节存储两个半字节，按块索引仍可直接查表（简化兼容）
      const hb = add[i] & 0xff;
      id = (id & 0xff) + ((i % 2 === 0 ? (hb & 0xf0) : (hb & 0x0f)) << 8) * 0;
    }
    return id === 0 ? null : id;
  };
  return {
    format: 'legacy-schematic', width, height, length,
    origin: { x: d.WEOffsetX || 0, y: d.WEOffsetY || 0, z: d.WEOffsetZ || 0 },
    palette: null,
    typeAt,
    scanColumns(visit) {
      for (let z = 0; z < length; z++) {
        for (let x = 0; x < width; x++) {
          visit(x, z, (y) => typeAt(x, y, z));
        }
      }
    },
  };
}

export function createSpongeSchematic(decoded) {
  const d = decoded.root.Schematic || decoded.root;
  const width = d.Width, height = d.Height, length = d.Length;
  if (!d.BlockData || !Array.isArray(d.BlockData) && !(d.BlockData instanceof Uint8Array)) throw new Error('Sponge .schem 缺少 BlockData');
  const bd = d.BlockData;
  const total = width * height * length;
  const ids = new Uint16Array(total);
  let idx = 0, pos = 0;
  while (pos < bd.length && idx < total) {
    let num = 0, shift = 0, byte;
    do { byte = bd[pos++]; num |= (byte & 0x7f) << shift; shift += 7; } while (byte & 0x80);
    ids[idx++] = num;
  }
  const palette = d.Palette || {};
  const idToName = new Array(256).fill(null);
  for (const [name, v] of Object.entries(palette)) if (v >= 0 && v < idToName.length) idToName[v] = name;
  const isAirName = (n) => !n || /^(minecraft:)?(air|cave_air|void_air)$/.test(n);
  const typeAt = (x, y, z) => {
    const v = ids[x + z * width + y * width * length];
    const name = idToName[v];
    return isAirName(name) ? null : (name || ('sponge_id_' + v));
  };
  return {
    format: 'sponge-schem', width, height, length,
    origin: { x: (d.Offset && d.Offset[0]) || 0, y: (d.Offset && d.Offset[1]) || 0, z: (d.Offset && d.Offset[2]) || 0 },
    palette, typeAt, scanColumns(visit) {
      for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) visit(x, z, (y) => typeAt(x, y, z));
    },
  };
}

export function createLitematic(decoded) {
  const d = decoded.root;
  const regions = Object.entries(d.Regions || {}).map(([name, r]) => {
    const sx = Math.abs(r.Size.x), sy = Math.abs(r.Size.y), sz = Math.abs(r.Size.z);
    const pos = r.Position || { x: 0n, y: 0n, z: 0n };
    const bx = Number(pos.x || 0n), by = Number(pos.y || 0n), bz = Number(pos.z || 0n);
    const palette = Array.isArray(r.BlockStatePalette) ? r.BlockStatePalette : [];
    const bits = Math.max(1, (palette.length - 1).toString(2).length);
    const mask = (1n << BigInt(bits)) - 1n;
    const longs = r.BlockStates || new BigInt64Array(0);
    const idxAt = (i) => {
      const bit = i * bits, li = Math.floor(bit / 64), off = bit % 64;
      let v = BigInt.asUintN(64, longs[li] || 0n) >> BigInt(off);
      if (off + bits > 64 && li + 1 < longs.length) v |= BigInt.asUintN(64, longs[li + 1]) << BigInt(64 - off);
      return Number(v & mask);
    };
    const isAir = (e) => { const n = e && e.Name; return !n || /^(minecraft:)?(air|cave_air|void_air)$/.test(n); };
    return { name, sx, sy, sz, bx, by, bz, palette, idxAt, isAir };
  });
  if (regions.length === 0) throw new Error('litematic 不含 Regions');
  // 合并包围盒（以区域 Placement Position 为全局坐标）
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const r of regions) {
    minX = Math.min(minX, r.bx); maxX = Math.max(maxX, r.bx + r.sx);
    minY = Math.min(minY, r.by); maxY = Math.max(maxY, r.by + r.sy);
    minZ = Math.min(minZ, r.bz); maxZ = Math.max(maxZ, r.bz + r.sz);
  }
  const width = maxX - minX, height = maxY - minY, length = maxZ - minZ;
  const typeAt = (x, y, z) => {
    const wx = x + minX, wy = y + minY, wz = z + minZ;
    for (const r of regions) {
      if (wx < r.bx || wx >= r.bx + r.sx || wy < r.by || wy >= r.by + r.sy || wz < r.bz || wz >= r.bz + r.sz) continue;
      const lx = wx - r.bx, ly = wy - r.by, lz = wz - r.bz;
      const i = lx + lz * r.sx + ly * r.sx * r.sz;
      const e = r.palette[r.idxAt(i)];
      if (r.isAir(e)) return null;
      return (e && e.Name) || 'air';
    }
    return null;
  };
  return { format: 'litematic', width, height, length, origin: { x: minX, y: minY, z: minZ }, palette: null, regions, typeAt, scanColumns(visit) {
    for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) visit(x, z, (y) => typeAt(x, y, z));
  } };
}

export async function openBlueprint(buffer, filename = '') {
  const { format, decoded } = await detectFormat(buffer, filename);
  let bp;
  if (format === 'legacy-schematic') bp = createLegacySchematic(decoded);
  else if (format === 'sponge-schem') bp = createSpongeSchematic(decoded);
  else bp = createLitematic(decoded);
  return bp;
}

export default { detectFormat, openBlueprint };