/**
 * furniture-rules.js — 房间家具规则加载与查询
 * 纯 ESM 模块，零浏览器依赖（仅 Node fs/path/url）。
 * 运行：Node 环境
 *
 * 导出：
 *   loadRoomRules(path?)      加载并缓存规则JSON
 *   getRoomRule(roomType)     返回该房间类型规则对象 {name, furniture}，未知类型返回 null
 *   getAllRoomTypes()        返回所有房间类型 id
 *   getFurnitureList(roomType, roomSize?)  返回该房间应放置的家具清单（可按房间尺寸过滤 min_size）
 *   getPriorityOrder()        返回优先级排序映射 {high:0, medium:1, low:2}
 *   sortByPriority(list)     按 priority 排序（high 在前），返回新数组
 */

import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_RULES_PATH = join(__dirname, '..', 'data', 'furniture', 'room-furniture-rules.json');

/** 优先级排序映射：数值越小越先放置 */
const PRIORITY_ORDER = Object.freeze({ high: 0, medium: 1, low: 2 });

let _rules = null;
let _rulesPath = null;

/**
 * 加载并缓存规则JSON。
 * @param {string} [path] 可选，规则JSON路径；不传则使用默认路径。
 *                        已缓存且未显式传 path 时直接返回缓存。
 * @returns {object} 解析后的规则对象
 */
export function loadRoomRules(path) {
  const target = path || DEFAULT_RULES_PATH;
  // 显式传 path 一律重新加载；未传 path 且已加载过默认路径则命中缓存
  if (!path && _rules && _rulesPath === DEFAULT_RULES_PATH) {
    return _rules;
  }
  const raw = readFileSync(target, 'utf-8');
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || !parsed.rooms || typeof parsed.rooms !== 'object') {
    throw new Error('loadRoomRules: 规则文件缺少 rooms 对象');
  }
  _rules = parsed;
  _rulesPath = target;
  return _rules;
}

/** 确保规则已加载（懒加载默认路径） */
function ensureLoaded() {
  if (!_rules) {
    loadRoomRules();
  }
  return _rules;
}

/**
 * 返回该房间类型的规则对象（含 name 和 furniture 数组）。
 * @param {string} roomType
 * @returns {{name:string, furniture:Array}|null} 未知房间类型返回 null
 */
export function getRoomRule(roomType) {
  const rules = ensureLoaded();
  const room = rules.rooms[roomType];
  if (!room) return null;
  return { name: room.name, furniture: room.furniture };
}

/** 返回所有房间类型 id */
export function getAllRoomTypes() {
  const rules = ensureLoaded();
  return Object.keys(rules.rooms);
}

/**
 * 判断某条家具配置是否能放进给定尺寸的房间。
 * 无 min_size 限制直接通过；有 min_size 时要求房间 w/d 均不小于 min_size，
 * 并允许旋转等价（w、d 互换后仍满足即视为可容纳）。
 */
function fitsSize(f, size) {
  if (!f.min_size) return true;
  const mw = f.min_size.w;
  const md = f.min_size.d;
  return (size.w >= mw && size.d >= md) || (size.w >= md && size.d >= mw);
}

/**
 * 返回该房间应放置的家具清单。
 * @param {string} roomType
 * @param {{w:number, d:number}} [roomSize] 房间尺寸；提供后过滤掉 min_size 不满足的家具
 * @returns {Array<{id:string, count:number, placement:string, priority:string, min_size?:{w:number,d:number}, requires?:string}>}
 *          未知房间类型返回空数组
 */
export function getFurnitureList(roomType, roomSize) {
  const rule = getRoomRule(roomType);
  if (!rule) return [];
  let list = rule.furniture.map((f) => ({ ...f }));
  if (roomSize && typeof roomSize.w === 'number' && typeof roomSize.d === 'number') {
    list = list.filter((f) => fitsSize(f, roomSize));
  }
  return list;
}

/** 返回优先级排序映射 {high:0, medium:1, low:2} */
export function getPriorityOrder() {
  return { ...PRIORITY_ORDER };
}

/**
 * 按 priority 排序（high 先），返回新数组，不修改入参。
 * 未知 priority 排在最后。
 */
export function sortByPriority(furnitureList) {
  return [...furnitureList].sort((a, b) => {
    const pa = PRIORITY_ORDER[a.priority] ?? 99;
    const pb = PRIORITY_ORDER[b.priority] ?? 99;
    return pa - pb;
  });
}
