/**
 * validator-guard.js — 校验器安全守卫（阶段1 P0-1）
 *
 * 围绕 building-validator.js 的 validateAndFix 提供三层防护，
 * 不修改 building-validator.js 内部逻辑，全部为外置包裹：
 *
 *   1. sanitizeBlocks     — 输入清洗：过滤 x/y/z 为 NaN/null/undefined 的方块
 *   2. validateWithTimeout — 超时保护：在 Worker 线程中运行 validateAndFix，
 *                            超时则终止线程并返回当前最佳结果，防止死循环挂死服务
 *   3. ensureEntrance      — 入口兜底：校验报告无入口时，自动在外墙开门洞并放置木门
 *
 * 便捷函数 safeValidateAndFix 串联以上三步：sanitize → validateWithTimeout → ensureEntrance。
 *
 * 纯 ESM 模块。方块格式 {x, y, z, type}。
 */

import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

/* ================ 常量 ================ */

/** 木门类型（与 block-types.js BlockType.DOOR 对齐） */
const DOOR_TYPE = 12;
/** 空气类型 */
const AIR_TYPE = 0;

/* ================ 工具 ================ */

function key(x, y, z) {
  return `${x},${y},${z}`;
}

/** 计算包围盒 */
function computeBounds(blocks) {
  if (!blocks || blocks.length === 0) return null;
  let xmin = Infinity, xmax = -Infinity;
  let ymin = Infinity, ymax = -Infinity;
  let zmin = Infinity, zmax = -Infinity;
  for (const b of blocks) {
    if (b.x < xmin) xmin = b.x;
    if (b.x > xmax) xmax = b.x;
    if (b.y < ymin) ymin = b.y;
    if (b.y > ymax) ymax = b.y;
    if (b.z < zmin) zmin = b.z;
    if (b.z > zmax) zmax = b.z;
  }
  return { xmin, xmax, ymin, ymax, zmin, zmax };
}

/* ================ 1. sanitizeBlocks ================ */

/**
 * 清洗方块数组：过滤掉 x/y/z 为 NaN、null、undefined 或非有限数的方块。
 *
 * NaN 坐标会导致 building-validator.js 中 checkStructuralSupport 的 while 循环
 * （solid.has(key(sx + runR, ...)) 对 NaN 始终命中同一 key）进入死循环。
 * 本函数在进入校验器前彻底清除这些脏数据。
 *
 * @param {Array} blocks 原始方块数组
 * @returns {{blocks: Array, filteredCount: number}} 干净数组 + 被过滤数量
 */
export function sanitizeBlocks(blocks) {
  if (!Array.isArray(blocks)) return { blocks: [], filteredCount: 0 };
  const clean = [];
  let filtered = 0;
  for (const b of blocks) {
    if (!b || b.x == null || b.y == null || b.z == null) { filtered++; continue; }
    if (typeof b.x !== 'number' || typeof b.y !== 'number' || typeof b.z !== 'number') { filtered++; continue; }
    if (!Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.z)) { filtered++; continue; }
    clean.push(b);
  }
  return { blocks: clean, filteredCount: filtered };
}

/* ================ 2. validateWithTimeout ================ */

/**
 * 在 Worker 线程中运行 validateAndFix，带超时保护。
 *
 * 超时（默认 8000ms）时终止 Worker 线程，返回 sanitize 后的原始方块
 * 作为"当前最佳结果"，并在 report 中标记 timeout 错误，绝不让调用方挂死。
 *
 * @param {Array} blocks 已清洗的方块数组
 * @param {object|null} programme 可选建筑方案
 * @param {number} [maxMs=8000] 超时毫秒数
 * @returns {Promise<{blocks: Array, report: object, timedOut?: boolean, workerError?: string}>}
 */
export function validateWithTimeout(blocks, programme = null, maxMs = 8000) {
  return new Promise((resolve) => {
    const worker = new Worker(new URL('./validator-worker.js', import.meta.url), {
      workerData: { blocks, programme },
    });

    const timer = setTimeout(() => {
      worker.terminate();
      resolve({
        blocks,
        timedOut: true,
        report: {
          issues: [{
            level: 'error',
            check: 'timeout',
            message: `validateAndFix 超时（>${maxMs}ms），已终止并返回清洗后原始方块`,
          }],
          warnings: [],
          air_ratio: 0,
          connectivity: { all_rooms_reachable: false, unreachable_rooms: [], entrance: null, reachable: new Set() },
          rounds_used: 0,
          unresolved: [],
        },
      });
    }, maxMs);

    worker.on('message', (result) => {
      clearTimeout(timer);
      if (result.ok) {
        resolve({ blocks: result.blocks, report: result.report, timedOut: false });
      } else {
        resolve({
          blocks,
          workerError: result.error,
          report: {
            issues: [{ level: 'error', check: 'worker_error', message: `校验器线程异常: ${result.error}` }],
            warnings: [],
            air_ratio: 0,
            connectivity: { all_rooms_reachable: false, unreachable_rooms: [], entrance: null, reachable: new Set() },
            rounds_used: 0,
            unresolved: [],
          },
        });
      }
    });

    worker.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        blocks,
        workerError: err?.message || String(err),
        report: {
          issues: [{ level: 'error', check: 'worker_error', message: `校验器线程启动失败: ${err?.message || err}` }],
          warnings: [],
          air_ratio: 0,
          connectivity: { all_rooms_reachable: false, unreachable_rooms: [], entrance: null, reachable: new Set() },
          rounds_used: 0,
          unresolved: [],
        },
      });
    });
  });
}

/* ================ 3. ensureEntrance ================ */

/**
 * 入口兜底：如果校验报告显示无入口（connectivity.entrance === null），
 * 自动在首层外墙开一个 2 格高 × 1 格宽的门洞并放置木门。
 *
 * 策略：依次尝试 xmin → xmax → zmin → zmax 四面外墙，
 * 在每面墙的中段（避开角落）找一个有实体方块的位置，清除 (x,y,z) 和 (x,y+1,z)，
 * 然后在 (x,y,z) 放置木门（type=12）。
 *
 * @param {Array} blocks 校验后的方块数组
 * @param {object} report validateAndFix 返回的 report
 * @returns {{blocks: Array, entranceAdded: boolean, entrancePos?: {x,y,z}}}
 */
export function ensureEntrance(blocks, report) {
  // 已有入口 → 不做任何修改
  if (report && report.connectivity && report.connectivity.entrance) {
    return { blocks, entranceAdded: false };
  }

  const bounds = computeBounds(blocks);
  if (!bounds) return { blocks, entranceAdded: false };

  // 构建固体映射
  const solid = new Map();
  for (const b of blocks) {
    if (b.type === AIR_TYPE) continue;
    solid.set(key(b.x, b.y, b.z), b.type);
  }

  const doorY = bounds.ymin + 1; // 门底在地面层上方一格
  const doorTopY = bounds.ymin + 2; // 门洞高 2 格

  // 四面外墙候选：[fixedAxis, fixedVal, rangeAxis, rangeMin, rangeMax, inwardDir]
  const faces = [
    { fixed: 'x', val: bounds.xmin, rangeMin: bounds.zmin + 1, rangeMax: bounds.zmax - 1, inward: [1, 0] },
    { fixed: 'x', val: bounds.xmax, rangeMin: bounds.zmin + 1, rangeMax: bounds.zmax - 1, inward: [-1, 0] },
    { fixed: 'z', val: bounds.zmin, rangeMin: bounds.xmin + 1, rangeMax: bounds.xmax - 1, inward: [0, 1] },
    { fixed: 'z', val: bounds.zmax, rangeMin: bounds.xmin + 1, rangeMax: bounds.xmax - 1, inward: [0, -1] },
  ];

  for (const face of faces) {
    for (let a = face.rangeMin; a <= face.rangeMax; a++) {
      let x, z;
      if (face.fixed === 'x') { x = face.val; z = a; }
      else { x = a; z = face.val; }

      // 需要这两个位置都是实体（实心墙），才能开门洞
      const k1 = key(x, doorY, z);
      const k2 = key(x, doorTopY, z);
      if (!solid.has(k1) || !solid.has(k2)) continue;

      // 内侧一格必须是空气（确保门通向建筑内部）
      const [ix, iz] = face.inward;
      const innerX = x + ix, innerZ = z + iz;
      if (solid.has(key(innerX, doorY, innerZ))) continue;

      // 执行开门洞：从 blocks 中移除这两个位置的实体方块，然后放置木门
      const newBlocks = blocks.filter(
        (b) => !(b.x === x && b.y === doorY && b.z === z) &&
               !(b.x === x && b.y === doorTopY && b.z === z),
      );
      newBlocks.push({ x, y: doorY, z, type: DOOR_TYPE });

      return {
        blocks: newBlocks,
        entranceAdded: true,
        entrancePos: { x, y: doorY, z },
      };
    }
  }

  // 四面墙都找不到合适位置 → 返回原样
  return { blocks, entranceAdded: false };
}

/* ================ 便捷函数：safeValidateAndFix ================ */

/**
 * 安全校验入口：串联 sanitizeBlocks → validateWithTimeout → ensureEntrance。
 *
 * 这是三条路径（室内/一句话/规划驱动）统一使用的校验入口，
 * 替代直接调用 validateAndFix。
 *
 * @param {Array} blocks 原始方块数组（可能含 NaN）
 * @param {object|null} programme 可选建筑方案
 * @param {object} [options]
 * @param {number} [options.maxMs=8000] 超时毫秒
 * @param {boolean} [options.ensureEntry=true] 是否执行入口兜底
 * @returns {Promise<{blocks: Array, report: object, sanitized: object, timedOut: boolean, entranceAdded: boolean}>}
 */
export async function safeValidateAndFix(blocks, programme = null, options = {}) {
  const { maxMs = 8000, ensureEntry = true } = options;

  // 第一步：清洗
  const sanitized = sanitizeBlocks(blocks);

  // 第二步：超时校验
  const result = await validateWithTimeout(sanitized.blocks, programme, maxMs);

  // 第三步：入口兜底
  let finalBlocks = result.blocks;
  let entranceAdded = false;
  if (ensureEntry && !result.timedOut && !result.workerError) {
    const ensured = ensureEntrance(finalBlocks, result.report);
    finalBlocks = ensured.blocks;
    entranceAdded = ensured.entranceAdded;
  }

  return {
    blocks: finalBlocks,
    report: result.report,
    sanitized: { filteredCount: sanitized.filteredCount },
    timedOut: result.timedOut || false,
    workerError: result.workerError || null,
    entranceAdded,
  };
}

export default {
  sanitizeBlocks,
  validateWithTimeout,
  ensureEntrance,
  safeValidateAndFix,
};
