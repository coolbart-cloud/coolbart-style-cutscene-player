import { mapBlockState } from './schematic-importer.js?v=202612292140';
import { BlockType, CHUNK_HEIGHT } from './voxel.js?v=202612292140';
/* ============================================
   核心函数
   ============================================ */

/**
 * 调用服务端 API 生成建筑
 * @param {string} description - 口语化建筑描述
 * @param {string} scale - 建筑规模: tiny|small|medium|large|huge
 * @param {boolean} useProgramme - 是否使用两阶段生成
 * @returns {Promise<{structures:Array, stats:object, model:string}>}
 */
/**
 * 建筑规模分级 - 对应指数级尺寸和方块数差异
 */
export const BUILDING_SCALES = {
  tiny:   { x: 6,  y: 5,  z: 6,  label: '微型 - 家具/装饰', blockRange: '50~300方块' },
  small:  { x: 12, y: 10, z: 12, label: '小型 - 小屋/棚屋', blockRange: '300~1500方块' },
  medium: { x: 22, y: 16, z: 22, label: '中型 - 大房子/商店', blockRange: '1500~6000方块' },
  large:  { x: 36, y: 26, z: 36, label: '大型 - 城堡/教堂', blockRange: '6000~25000方块' },
  huge:   { x: 55, y: 40, z: 55, label: '巨型 - 宫殿/要塞', blockRange: '25000~80000方块' },
};

/**
 * AI 生成建筑的最大尺寸限制（世界尺寸）
 */
const AI_BUILDER_MAX_SIZE = { x: 64, y: 48, z: 64 };


export async function generateBuilding(description, scale = 'medium', useProgramme = false) {
  if (!description || !description.trim()) {
    throw new Error('请输入建筑描述');
  }
  const scaleInfo = BUILDING_SCALES[scale] || BUILDING_SCALES.medium;
  const resp = await fetch('/api/generate-building', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      description: description.trim(),
      scale: scale,
      maxSize: { x: scaleInfo.x, y: scaleInfo.y, z: scaleInfo.z },
      useProgramme: useProgramme,
    }),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error || `生成失败 (HTTP ${resp.status})`);
  }
  const data = await resp.json();
  if (!data.structures || !Array.isArray(data.structures)) {
    throw new Error('服务端返回格式错误');
  }
  return {
    structures: data.structures,
    stats: data.stats || {},
    model: data.model || '',
    programme: data.programme || null,
  };
}

export function parseBuildingJSON(jsonText) {
  if (!jsonText || typeof jsonText !== 'string') {
    throw new Error('空响应');
  }
  // 提取 JSON（LLM 可能包裹在 markdown 代码块中）
  let text = jsonText.trim();
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (jsonMatch) text = jsonMatch[0];

  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error('JSON 解析失败: ' + e.message);
  }
  if (!data.structures || !Array.isArray(data.structures)) {
    throw new Error('JSON 中缺少 structures 数组');
  }
  // 校验每条结构
  const valid = [];
  for (const s of data.structures) {
    if (!s || typeof s !== 'object') continue;
    if (!s.block || typeof s.block !== 'string') continue;
    const type = s.type === 'fill' ? 'fill' : 'setblock';
    const x = Math.floor(Number(s.x) || 0);
    const y = Math.floor(Number(s.y) || 0);
    const z = Math.floor(Number(s.z) || 0);
    if (x < 0 || y < 0 || z < 0) continue;
    if (type === 'fill') {
      const toX = Math.floor(Number(s.toX) || x);
      const toY = Math.floor(Number(s.toY) || y);
      const toZ = Math.floor(Number(s.toZ) || z);
      if (toX < x || toY < y || toZ < z) continue;
      // 尺寸钳制
      const cx = Math.min(toX, AI_BUILDER_MAX_SIZE.x - 1);
      const cy = Math.min(toY, AI_BUILDER_MAX_SIZE.y - 1);
      const cz = Math.min(toZ, AI_BUILDER_MAX_SIZE.z - 1);
      valid.push({ block: s.block, type: 'fill', x, y, z, toX: cx, toY: cy, toZ: cz });
    } else {
      if (x >= AI_BUILDER_MAX_SIZE.x || y >= AI_BUILDER_MAX_SIZE.y || z >= AI_BUILDER_MAX_SIZE.z) continue;
      valid.push({ block: s.block, type: 'setblock', x, y, z });
    }
  }
  if (valid.length === 0) {
    throw new Error('AI 未生成任何有效方块');
  }
  return { structures: valid };
}

/**
 * 计算建筑的边界和统计信息
 * @param {Array} structures - parseBuildingJSON 返回的 structures
 * @returns {{minX,maxX,minY,maxY,minZ,maxZ,width,height,depth,blockCount,fillCount,setblockCount}}
 */
export function getBuildingStats(structures) {
  let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1, minZ = Infinity, maxZ = -1;
  let blockCount = 0, fillCount = 0, setblockCount = 0;
  for (const s of structures) {
    if (s.type === 'fill') {
      fillCount++;
      const vol = (s.toX - s.x + 1) * (s.toY - s.y + 1) * (s.toZ - s.z + 1);
      blockCount += vol;
      minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.toX);
      minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.toY);
      minZ = Math.min(minZ, s.z); maxZ = Math.max(maxZ, s.toZ);
    } else {
      setblockCount++;
      blockCount++;
      minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
      minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y);
      minZ = Math.min(minZ, s.z); maxZ = Math.max(maxZ, s.z);
    }
  }
  if (blockCount === 0) {
    return { minX:0,maxX:0,minY:0,maxY:0,minZ:0,maxZ:0,width:0,height:0,depth:0,blockCount:0,fillCount:0,setblockCount:0 };
  }
  return {
    minX, maxX, minY, maxY, minZ, maxZ,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    depth: maxZ - minZ + 1,
    blockCount, fillCount, setblockCount,
  };
}

/**
 * 将 structures 展开为方块列表（用于写入 World）
 * @param {Array} structures
 * @param {number} originX - 世界 X 原点
 * @param {number} originY - 世界 Y 原点（地面高度）
 * @param {number} originZ - 世界 Z 原点
 * @returns {Array<{x,y,z,blockType}>} 方块列表
 */
export function buildingToBlocks(structures, originX = 0, originY = 14, originZ = 0) {
  const blocks = [];
  for (const s of structures) {
    const bt = mapBlockState(s.block);
    if (bt === BlockType.AIR) continue;
    if (s.type === 'fill') {
      for (let x = s.x; x <= s.toX; x++) {
        for (let y = s.y; y <= s.toY; y++) {
          for (let z = s.z; z <= s.toZ; z++) {
            blocks.push({ x: originX + x, y: originY + y, z: originZ + z, blockType: bt });
          }
        }
      }
    } else {
      blocks.push({ x: originX + s.x, y: originY + s.y, z: originZ + s.z, blockType: bt });
    }
  }
  return blocks;
}

/**
 * 直接将建筑写入 World（批量放置，自动重建区块）
 * @param {Array} structures
 * @param {object} world - World 实例
 * @param {number} originX
 * @param {number} originY
 * @param {number} originZ
 * @param {object} [options] - { skipAir:true, clearArea:false }
 * @returns {{placed:number, skipped:number}}
 */
export function writeBuildingToWorld(structures, world, originX = 0, originY = 14, originZ = 0, options = {}) {
  const blocks = buildingToBlocks(structures, originX, originY, originZ);
  let placed = 0, skipped = 0;
  const chunkKeys = new Set();

  // 【关键】先确保所有方块所在区块存在，否则setBlock不会真正写入数据
  if (typeof world._ensureChunksForBlocks === 'function') {
    world._ensureChunksForBlocks(blocks);
  } else if (typeof world.ensureChunkAt === 'function') {
    const needed = new Set();
    for (const b of blocks) {
      const key = Math.floor(b.x / 16) + ',' + Math.floor(b.z / 16);
      if (!needed.has(key)) { needed.add(key); world.ensureChunkAt(b.x, b.z); }
    }
  }

  for (const b of blocks) {
    if (b.y < 0 || b.y >= CHUNK_HEIGHT) { skipped++; continue; }
    world.setBlock(b.x, b.y, b.z, b.blockType);
    placed++;
    const cx = Math.floor(b.x / 16);
    const cz = Math.floor(b.z / 16);
    chunkKeys.add(cx + ',' + cz);
  }
  // 重建受影响的区块
  for (const key of chunkKeys) {
    if (typeof world._rebuildChunk === 'function') {
      world._rebuildChunk(key);
    }
  }
  return { placed, skipped };
}

/**
 * 从描述生成建筑名（用于保存到资产库）
 * @param {string} description
 * @returns {string}
 */
export function suggestBuildingName(description) {
  const clean = description.trim().replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '');
  const short = clean.length > 12 ? clean.substring(0, 12) : clean;
  const ts = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 12);
  return `AI_${short || 'building'}_${ts}`;
}
