// ============================================================
// furniture-catalog.js — 影棚家具目录数据层
// 纯 ESM 模块，零浏览器依赖，零 three 依赖，零项目依赖。
// ============================================================

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// ---------- 目录缓存 ----------
let _catalogCache = null;

function resolveCatalogPath(p) {
  if (!p) {
    return fileURLToPath(new URL('../data/furniture/furniture-catalog.json', import.meta.url));
  }
  // 绝对路径（POSIX 或 Windows 盘符）直接使用
  if (/^([a-zA-Z]:[\\/]|\/)/.test(p)) return p;
  return fileURLToPath(new URL(p, import.meta.url));
}

/**
 * 加载并缓存家具目录 JSON。
 * @param {string} [path] 可选路径；相对路径相对于本文件解析，缺省为 ../data/furniture/furniture-catalog.json
 * @returns {Array<object>} 家具模板数组
 */
export function loadCatalog(path) {
  const resolved = resolveCatalogPath(path);
  if (_catalogCache && _catalogCache.path === resolved) {
    return _catalogCache.data;
  }
  const raw = readFileSync(resolved, 'utf8');
  const json = JSON.parse(raw);
  const list = Array.isArray(json) ? json : (json.furniture || []);
  _catalogCache = { path: resolved, data: list };
  return list;
}

function ensureLoaded() {
  if (!_catalogCache) loadCatalog();
  return _catalogCache.data;
}

/** 深拷贝（纯数据对象，JSON 往返即可） */
function deepCopy(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * 按 id 取家具模板。
 * @param {string} id 家具 id
 * @returns {object|null} 模板对象的深拷贝；未找到返回 null
 */
export function getFurniture(id) {
  const found = ensureLoaded().find((f) => f.id === id);
  return found ? deepCopy(found) : null;
}

/**
 * 取全部家具模板（深拷贝数组）。
 * @returns {Array<object>}
 */
export function getAllFurniture() {
  return ensureLoaded().map(deepCopy);
}

/**
 * 按分类筛选家具（深拷贝数组）。
 * @param {string} category seating/surface/storage/appliance/decor/lighting
 * @returns {Array<object>}
 */
export function getFurnitureByCategory(category) {
  return ensureLoaded()
    .filter((f) => f.category === category)
    .map(deepCopy);
}

/**
 * 列出全部家具 id。
 * @returns {Array<string>}
 */
export function listFurnitureIds() {
  return ensureLoaded().map((f) => f.id);
}

/**
 * 旋转家具模板。dy（高度）不变，仅在 dx/dz 平面内旋转。
 *  - 90°:  (dx, dz) → (dz, w-1-dx)，交换 w/d
 *  - 180°: (dx, dz) → (w-1-dx, d-1-dz)
 *  - 270°: (dx, dz) → (d-1-dz, dx)，交换 w/d
 * @param {object} template 原始家具模板
 * @param {number} rotation 0/90/180/270 度
 * @returns {object} 新模板对象；不修改原模板
 */
export function reorientFurniture(template, rotation) {
  const out = deepCopy(template);
  const rot = (((rotation % 360) + 360) % 360);
  if (rot === 0) return out;

  const w = template.size.w;
  const d = template.size.d;
  let newW = w;
  let newD = d;

  out.blocks = template.blocks.map((b) => {
    const dx = b.dx;
    const dz = b.dz;
    let ndx;
    let ndz;
    if (rot === 90) {
      ndx = dz;
      ndz = w - 1 - dx;
      newW = d;
      newD = w;
    } else if (rot === 180) {
      ndx = w - 1 - dx;
      ndz = d - 1 - dz;
    } else { // 270
      ndx = d - 1 - dz;
      ndz = dx;
      newW = d;
      newD = w;
    }
    return { dx: ndx, dy: b.dy, dz: ndz, type: b.type };
  });

  out.size = { w: newW, d: newD, h: template.size.h };
  return out;
}
