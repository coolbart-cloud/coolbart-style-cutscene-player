/**
 * world-batch.js — 影棚世界批量写入辅助
 *
 * 背景：Studio 旧世界写入适配器会把每次 world.setBlock 同步到 v4 真值世界，
 * 而 v4World.setBlock 会立即重建所在区块网格。蓝图导入、清场、9 倍地基填充
 * 若逐块调用 setBlock，会触发 N 次区块重建（区块数多时明显卡死）。
 *
 * 本模块统一把批量操作收口到 World.buildStructureInstant：
 *   - 有 buildStructureInstant：一次写入并在末尾按受影响区块（含边界邻块）重建一次
 *   - 无 buildStructureInstant：退回逐块 setBlock，并补一次受影响区块重建
 */
import { BlockType, CHUNK_SIZE } from './voxel.js?v=202612302500';

/**
 * 批量写入方块。
 * @param {object} world
 * @param {Array<{x:number,y:number,z:number,type?:number,blockType?:number}>} blocks
 * @returns {number} 写入操作的方块数
 */
export function applyWorldBatch(world, blocks) {
  if (!world || !Array.isArray(blocks) || blocks.length === 0) return 0;
  if (typeof world.buildStructureInstant === 'function') {
    world.buildStructureInstant(blocks);
    return blocks.length;
  }

  const dirty = new Set();
  let count = 0;
  for (const b of blocks) {
    if (!b) continue;
    const type = b.type !== undefined ? b.type : b.blockType;
    if (type === undefined) continue;
    world.setBlock(b.x, b.y, b.z, type);
    count++;
    if (typeof world._rebuildChunk === 'function' && world.chunks && typeof world.chunks.has === 'function') {
      const cx = Math.floor(b.x / CHUNK_SIZE);
      const cz = Math.floor(b.z / CHUNK_SIZE);
      dirty.add(world.chunkKey ? world.chunkKey(cx, cz) : cx + ',' + cz);
      const lx = ((Math.floor(b.x) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const lz = ((Math.floor(b.z) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      if (lx === 0) dirty.add(world.chunkKey ? world.chunkKey(cx - 1, cz) : (cx - 1) + ',' + cz);
      if (lx === CHUNK_SIZE - 1) dirty.add(world.chunkKey ? world.chunkKey(cx + 1, cz) : (cx + 1) + ',' + cz);
      if (lz === 0) dirty.add(world.chunkKey ? world.chunkKey(cx, cz - 1) : cx + ',' + (cz - 1));
      if (lz === CHUNK_SIZE - 1) dirty.add(world.chunkKey ? world.chunkKey(cx, cz + 1) : cx + ',' + (cz + 1));
    }
  }
  if (typeof world._rebuildChunk === 'function') {
    for (const key of dirty) world._rebuildChunk(key);
  }
  return count;
}

/**
 * 清除区域内地表以上的非空气方块（批量）。
 * @param {object} world
 * @param {{minX:number,maxX:number,minY:number,maxY:number,minZ:number,maxZ:number}} rect
 * @param {object} [options]
 * @param {boolean} [options.skipWater=true] true 时保留 WATER
 * @returns {Array<{x:number,y:number,z:number,prev:number}>} 被清除方块及原值
 */
export function clearRegionBatch(world, rect, options = {}) {
  const { skipWater = true } = options;
  if (!world || !rect) return [];
  const { minX, maxX, minY, maxY, minZ, maxZ } = rect;
  if (![minX, maxX, minY, maxY, minZ, maxZ].every(Number.isFinite)) return [];
  const removed = [];
  const ops = [];
  for (let wy = minY; wy <= maxY; wy++) {
    for (let wz = minZ; wz <= maxZ; wz++) {
      for (let wx = minX; wx <= maxX; wx++) {
        const prev = world.getBlock(wx, wy, wz);
        if (prev === 0 || prev === BlockType.AIR) continue;
        if (skipWater && prev === BlockType.WATER) continue;
        removed.push({ x: wx, y: wy, z: wz, prev });
        ops.push({ x: wx, y: wy, z: wz, type: BlockType.AIR });
      }
    }
  }
  if (ops.length > 0) applyWorldBatch(world, ops);
  return removed;
}

/**
 * 批量填充扩展地基：仅将 AIR 地面格补成 GRASS，其下一格补成 DIRT。
 * @param {object} world
 * @param {{minX:number,maxX:number,minZ:number,maxZ:number}} bounds
 * @param {number} [groundY=14]
 * @returns {number} 被填充的地面列数
 */
export function fillGroundBatch(world, bounds, groundY = 14) {
  if (!world || !bounds) return 0;
  const { minX, maxX, minZ, maxZ } = bounds;
  if (![minX, maxX, minZ, maxZ].every(Number.isFinite)) return 0;
  const ops = [];
  let filled = 0;
  for (let gx = minX; gx <= maxX; gx++) {
    for (let gz = minZ; gz <= maxZ; gz++) {
      if (world.getBlock(gx, groundY, gz) === BlockType.AIR) {
        ops.push({ x: gx, y: groundY, z: gz, type: BlockType.GRASS });
        ops.push({ x: gx, y: groundY - 1, z: gz, type: BlockType.DIRT });
        filled++;
      }
    }
  }
  if (ops.length > 0) applyWorldBatch(world, ops);
  return filled;
}