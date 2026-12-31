/**
 * ground-expander.js — 9倍动态地皮统一模块
 *
 * 自建/AI 建筑地皮规则（与外部地图固定 400×400 干净地皮分开）：
 *   - 以建筑实际占地为中心，长宽各 ×3（面积 9 倍），建筑占中心 1/9；
 *   - 每次按当前建筑重新确定地皮范围（可扩可缩可移动，不再与历史地皮取并集）；
 *   - 封顶在影棚最大固定地皮 400×400 内；
 *   - 调用方先在写入建筑前调用 prepareDynamicGround：清空旧场景 → 重建干净动态地皮 → 再写建筑。
 */

import { BlockType } from './voxel.js?v=202612302610';
import { fillGroundBatch } from './world-batch.js?v=202612302610';
import {
  STUDIO_PLOT_SIZE, STUDIO_PLOT_BOUNDS, GROUND_EXPAND_FACTOR as PLOT_EXPAND_FACTOR,
  computeDynamicPlotBounds, boundsEqual, clampBoundsToPlot,
} from './studio-plot.js?v=202612302610';

/* ============================================================
   常量集中管理
   ============================================================ */

/** 每边扩展倍数：建筑宽×3、深×3 → 总面积9倍 */
export const GROUND_EXPAND_FACTOR = PLOT_EXPAND_FACTOR;

/** 地面Y坐标（与 studio.js STUDIO_GROUND_Y 一致） */
export const STUDIO_GROUND_Y = 14;

/** 区块尺寸（与 voxel.js CHUNK_SIZE 一致） */
export const CHUNK_SIZE = 16;

export { STUDIO_PLOT_SIZE, STUDIO_PLOT_BOUNDS };

/* ============================================================
   纯函数：computeBlockBounds
   ============================================================ */

export function computeBlockBounds(blocks) {
  if (!blocks || blocks.length === 0) return null;
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (const b of blocks) {
    if (b.x < minX) minX = b.x;
    if (b.x > maxX) maxX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.y > maxY) maxY = b.y;
    if (b.z < minZ) minZ = b.z;
    if (b.z > maxZ) maxZ = b.z;
  }
  if (minX === Infinity) return null;
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

/* ============================================================
   纯函数：computeExpansionBounds
   ============================================================ */

/**
 * 计算当前建筑应使用的 9 倍动态地皮范围（纯函数，不写入世界）。
 * 与旧“只扩不缩并集”不同：返回建筑当前应得的地皮，可缩小/移动；与当前相同则返回 null。
 */
export function computeExpansionBounds(buildingWidth, buildingDepth, originX, originZ, currentBounds) {
  const target = computeDynamicPlotBounds(buildingWidth, buildingDepth, originX, originZ, STUDIO_PLOT_BOUNDS);
  if (!currentBounds) return target;
  let current = currentBounds;
  try { current = clampBoundsToPlot(currentBounds, STUDIO_PLOT_BOUNDS); } catch (_e) { /* 保持原值比较 */ }
  if (boundsEqual(target, current)) return null;
  return target;
}

/* ============================================================
   完整实现：prepareDynamicGround / expandGround
   ============================================================ */

/**
 * 自建/AI 建筑写方块前的准备：按建筑实际占地计算 9 倍动态地皮，
 * 调 engine._resetStudioPlot 清空旧场景并铺一块干净动态地皮（建筑随后写入）。
 * @returns {{extended:number, groundBounds:{minX,maxX,minZ,maxZ}|null, reset:boolean, width?:number, length?:number}}
 */
export function prepareDynamicGround(blocks, world, engine = null, originX = 0, originZ = 0) {
  if (!world) return { extended: 0, groundBounds: null, reset: false };
  if (!blocks || blocks.length === 0) return { extended: 0, groundBounds: null, reset: false };
  const worldBlocks = blocks.map(b => ({
    x: originX + b.x,
    y: STUDIO_GROUND_Y + b.y,
    z: originZ + b.z,
  }));
  const bounds = computeBlockBounds(worldBlocks);
  if (!bounds) return { extended: 0, groundBounds: null, reset: false };
  const bw = bounds.maxX - bounds.minX + 1;
  const bd = bounds.maxZ - bounds.minZ + 1;

  if (engine && typeof engine._resetStudioPlot === 'function') {
    // 建筑原点夹到固定最大地皮内，避免建筑本体越界
    let ox = originX, oz = originZ;
    if (bw <= STUDIO_PLOT_SIZE) {
      if (bounds.minX < STUDIO_PLOT_BOUNDS.minX) ox += STUDIO_PLOT_BOUNDS.minX - bounds.minX;
      else if (bounds.maxX > STUDIO_PLOT_BOUNDS.maxX) ox -= bounds.maxX - STUDIO_PLOT_BOUNDS.maxX;
    }
    if (bd <= STUDIO_PLOT_SIZE) {
      if (bounds.minZ < STUDIO_PLOT_BOUNDS.minZ) oz += STUDIO_PLOT_BOUNDS.minZ - bounds.minZ;
      else if (bounds.maxZ > STUDIO_PLOT_BOUNDS.maxZ) oz -= bounds.maxZ - STUDIO_PLOT_BOUNDS.maxZ;
    }
    const plot = computeDynamicPlotBounds(bw, bd, ox + bounds.minX - originX, oz + bounds.minZ - originZ, STUDIO_PLOT_BOUNDS);
    const r = engine._resetStudioPlot(plot, 'dynamic');
    return {
      extended: r.columns || 0,
      groundBounds: r.bounds,
      reset: true,
      width: r.width,
      length: r.length,
      shiftedOriginX: ox,
      shiftedOriginZ: oz,
    };
  }

  // 无 engine 的降级路径：仅铺地皮并更新 world.ensureChunkAt
  const expanded = computeDynamicPlotBounds(bw, bd, bounds.minX, bounds.minZ, STUDIO_PLOT_BOUNDS);
  const minCx = Math.floor(expanded.minX / CHUNK_SIZE);
  const maxCx = Math.floor(expanded.maxX / CHUNK_SIZE);
  const minCz = Math.floor(expanded.minZ / CHUNK_SIZE);
  const maxCz = Math.floor(expanded.maxZ / CHUNK_SIZE);
  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      if (typeof world.ensureChunkAt === 'function') world.ensureChunkAt(cx * CHUNK_SIZE, cz * CHUNK_SIZE);
    }
  }
  const extended = fillGroundBatch(world, expanded, STUDIO_GROUND_Y);
  return { extended, groundBounds: expanded, reset: false };
}

/**
 * 兼容旧签名：建筑写入后调用。若调用方已先 prepareDynamicGround，则当前地皮已匹配，返回 extended:0；
 * 否则只补地皮（不清除已有建筑）。
 */
export function expandGround(blocks, world, engine = null, originX = 0, originZ = 0) {
  if (!world) return { extended: 0, groundBounds: null };
  if (!blocks || blocks.length === 0) return { extended: 0, groundBounds: null };

  const worldBlocks = blocks.map(b => ({
    x: originX + b.x,
    y: STUDIO_GROUND_Y + b.y,
    z: originZ + b.z,
  }));
  const bounds = computeBlockBounds(worldBlocks);
  if (!bounds) return { extended: 0, groundBounds: null };

  const buildingWidth = bounds.maxX - bounds.minX + 1;
  const buildingDepth = bounds.maxZ - bounds.minZ + 1;
  const buildingOriginX = bounds.minX;
  const buildingOriginZ = bounds.minZ;

  const currentBounds = (engine && engine._currentGroundBounds) ? engine._currentGroundBounds : null;
  const expanded = computeExpansionBounds(buildingWidth, buildingDepth, buildingOriginX, buildingOriginZ, currentBounds);
  if (!expanded) {
    return { extended: 0, groundBounds: currentBounds };
  }

  const minCx = Math.floor(expanded.minX / CHUNK_SIZE);
  const maxCx = Math.floor(expanded.maxX / CHUNK_SIZE);
  const minCz = Math.floor(expanded.minZ / CHUNK_SIZE);
  const maxCz = Math.floor(expanded.maxZ / CHUNK_SIZE);
  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      if (typeof world.ensureChunkAt === 'function') {
        world.ensureChunkAt(cx * CHUNK_SIZE, cz * CHUNK_SIZE);
      }
    }
  }
  const extended = fillGroundBatch(world, expanded, STUDIO_GROUND_Y);
  if (engine && typeof engine._updateGroundBounds === 'function') {
    engine._updateGroundBounds(expanded);
  }
  return { extended, groundBounds: expanded };
}
