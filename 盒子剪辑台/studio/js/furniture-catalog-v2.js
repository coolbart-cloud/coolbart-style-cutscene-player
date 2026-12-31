// ============================================================
// furniture-catalog-v2.js — v2 家具目录数据层
// 纯 ESM 模块。加载 furniture-catalog-v2.json / furniture-sets.json /
// style-profiles.json，并提供风格应用与 spawner 展开。
// 复用 furniture-catalog.js 的 reorientFurniture（旋转逻辑不重复实现）。
// ============================================================

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { reorientFurniture } from './furniture-catalog.js?v=202612292140';

function resolve(p) {
  if (!p) return null;
  if (/^([a-zA-Z]:[\\/]|\/)/.test(p)) return p;
  return fileURLToPath(new URL(p, import.meta.url));
}

const CATALOG_PATH = resolve('../data/furniture/furniture-catalog-v2.json');
const SETS_PATH = resolve('../data/furniture/furniture-sets.json');
const STYLES_PATH = resolve('../data/furniture/style-profiles.json');

let _catalog = null;
let _sets = null;
let _styles = null;

function loadJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function ensureCatalog() {
  if (!_catalog) {
    _catalog = loadJson(CATALOG_PATH).furniture || [];
  }
  return _catalog;
}

function ensureSets() {
  if (!_sets) {
    _sets = loadJson(SETS_PATH).sets || [];
  }
  return _sets;
}

function ensureStyles() {
  if (!_styles) {
    _styles = loadJson(STYLES_PATH).styles || [];
  }
  return _styles;
}

function deepCopy(o) {
  return JSON.parse(JSON.stringify(o));
}

/**
 * 按 id 取 v2 家具模板（深拷贝）。
 * @param {string} id
 * @returns {object|null}
 */
export function getFurnitureV2(id) {
  const f = ensureCatalog().find((x) => x.id === id);
  return f ? deepCopy(f) : null;
}

/** 全部 v2 家具模板（深拷贝数组）。 */
export function getAllFurnitureV2() {
  return ensureCatalog().map(deepCopy);
}

/** 按分类筛选（深拷贝数组）。 */
export function getFurnitureByCategory(category) {
  return ensureCatalog().filter((f) => f.category === category).map(deepCopy);
}

/** 按风格标签筛选（深拷贝数组）。 */
export function getFurnitureByStyle(style) {
  return ensureCatalog()
    .filter((f) => Array.isArray(f.styleTags) && f.styleTags.includes(style))
    .map(deepCopy);
}

/* ---------------- 套装 ---------------- */

/** 按 id 取套装（深拷贝）。 */
export function getSet(id) {
  const s = ensureSets().find((x) => x.id === id);
  return s ? deepCopy(s) : null;
}

/** 全部套装（深拷贝数组）。 */
export function getAllSets() {
  return ensureSets().map(deepCopy);
}

/** 按适用房间类型筛选套装。 */
export function getSetsForRoomType(roomType) {
  return ensureSets()
    .filter((s) => Array.isArray(s.appliesTo) && s.appliesTo.includes(roomType))
    .map(deepCopy);
}

/* ---------------- 风格 ---------------- */

/** 按 id 取风格配置（深拷贝）。 */
export function getStyle(styleId) {
  const s = ensureStyles().find((x) => x.id === styleId);
  return s ? deepCopy(s) : null;
}

/** 全部风格（深拷贝数组）。 */
export function getAllStyles() {
  return ensureStyles().map(deepCopy);
}

/**
 * 按风格 palette 替换一组方块的 type。
 * palette = { 原始type字符串: 风格type数字 }。
 * 返回新数组（不修改入参）。
 * @param {Array<{x,y,z,type}>} blocks
 * @param {string} styleId
 * @returns {Array<{x,y,z,type}>}
 */
export function applyStylePalette(blocks, styleId) {
  const style = getStyle(styleId);
  if (!style || !style.palette) return blocks.map((b) => ({ ...b }));
  const out = [];
  for (const b of blocks) {
    const mapped = style.palette[String(b.type)];
    out.push({ ...b, type: typeof mapped === 'number' ? mapped : b.type });
  }
  return out;
}

/* ---------------- spawner ---------------- */

/**
 * 展开某家具的 spawner 子道具，返回放置列表。
 * 子道具相对于父家具的放置锚点 (x,y,z) 偏移，并按 facing 旋转。
 * @param {string} furnitureId 父家具 id
 * @param {number} x 父家具放置锚点（最小角，旋转0坐标）
 * @param {number} y 父家具放置 y（= room.floorY）
 * @param {number} z 父家具放置 z
 * @param {number} rotation 父家具旋转角度（0/90/180/270）
 * @returns {Array<{furnitureId,x,y,z,facing}>} 待放置子道具列表
 */
export function runSpawners(furnitureId, x, y, z, rotation = 0) {
  const tpl = getFurnitureV2(furnitureId);
  if (!tpl || !Array.isArray(tpl.spawners) || tpl.spawners.length === 0) return [];
  const result = [];
  for (const sp of tpl.spawners) {
    const child = getFurnitureV2(sp.furnitureId);
    if (!child) continue;
    // 把子道具 offset 绕父家具锚点旋转
    const off = rotateOffset(sp.offset, rotation);
    result.push({
      furnitureId: sp.furnitureId,
      x: x + off.dx,
      y: y + off.dy,
      z: z + off.dz,
      facing: sp.facing || 0,
    });
  }
  return result;
}

/**
 * 把局部偏移 (dx,dy,dz) 绕原点在 xz 平面旋转 rotation 度。
 * dy 不变。
 */
function rotateOffset(off, rotation) {
  const rot = (((rotation % 360) + 360) % 360);
  const dx = off.dx;
  const dz = off.dz;
  if (rot === 0) return { dx, dy: off.dy, dz };
  if (rot === 90) return { dx: dz, dy: off.dy, dz: -dx };
  if (rot === 180) return { dx: -dx, dy: off.dy, dz: -dz };
  return { dx: -dz, dy: off.dy, dz: dx }; // 270
}

// 重新导出 reorientFurniture，方便上层统一从本模块引用
export { reorientFurniture };

export default {
  getFurnitureV2,
  getAllFurnitureV2,
  getFurnitureByCategory,
  getFurnitureByStyle,
  getSet,
  getAllSets,
  getSetsForRoomType,
  getStyle,
  getAllStyles,
  applyStylePalette,
  runSpawners,
  reorientFurniture,
};
