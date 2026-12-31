/**
 * shape-primitives-sequencer.js — 非方形原语 → V2 sequencer 适配层（P4 架构改造）
 *
 * 背景：
 *   shape-primitives.js 的 5 个原语（circle/cylinder/arch/polygon/spiral_stairs）
 *   返回 Array<{x,y,z,type:number}>，type 为 BlockType 数字；
 *   而 V2 sequencer（building-sequencer.js + seq-*.js）统一使用字符串方块类型
 *   （如 'stone'/'planks'/'stone_bricks'）。
 *   本模块是两者之间唯一的桥接层，解决类型不匹配，并提供：
 *     1. 数字 BlockType ↔ sequencer 字符串类型 的双向映射；
 *     2. 把 spatial-plan 中声明的原语 feature 落地为字符串类型方块；
 *     3. 从 spatial-plan 中提取原语 feature（shapeFeatures 数组 / shape_ 前缀房间）。
 *
 * 设计约束（只做加法 / 算法外置）：
 *   - 本文件不修改 shape-primitives.js，只调用其导出函数；
 *   - sequencer 文件（building-sequencer.js）只做"调用"，全部算法集中在此；
 *   - 纯函数，ESM，零项目依赖（仅依赖 block-types.js 与 shape-primitives.js）。
 */

import { BlockType } from './block-types.js?v=202612292140';
import {
  buildCircle,
  buildCylinder,
  buildArch,
  buildPolygon,
  buildSpiralStairs,
} from './shape-primitives.js?v=202612292140';

/* ================ 数字 BlockType ↔ sequencer 字符串类型 双向映射 ================ */

/**
 * SHAPE_TYPE_TABLE — 映射表（单一来源）。
 *
 * 每一项为 [BlockType 数字, sequencer 字符串类型]。
 * 字符串侧取值与 material-profiles.js / seq-*.js 中既有字面量逐字符一致
 * （'stone'/'cobblestone'/'planks'/'stone_bricks'/'oak_log' 等），
 * 保证原语方块能与 sequencer 其余阶段的方块被同一条渲染管线正确解释。
 */
const SHAPE_TYPE_TABLE = [
  [BlockType.STONE, 'stone'],
  [BlockType.COBBLESTONE, 'cobblestone'],
  [BlockType.STONE_BRICKS, 'stone_bricks'],
  [BlockType.MOSSY_COBBLESTONE, 'mossy_cobblestone'],
  [BlockType.MOSSY_STONE_BRICKS, 'mossy_stone_bricks'],
  [BlockType.BRICK, 'brick'],
  [BlockType.WOOD, 'oak_log'],
  [BlockType.OAK_PLANKS, 'planks'],
  [BlockType.GLASS, 'glass'],
  [BlockType.GLOWSTONE, 'glowstone'],
  [BlockType.DIRT, 'dirt'],
  [BlockType.FLOWER, 'flower'],
  [BlockType.WATER, 'water'],
  [BlockType.BOOKSHELF, 'bookshelf'],
  [BlockType.OBSIDIAN, 'obsidian'],
  [BlockType.OAK_STAIRS, 'oak_stairs'],
  [BlockType.STONE_STAIRS, 'stone_stairs'],
  [BlockType.OAK_SLAB, 'oak_slab'],
  [BlockType.STONE_SLAB, 'stone_slab'],
  [BlockType.OAK_FENCE, 'oak_fence'],
  [BlockType.STONE_BRICK_WALL, 'stone_brick_wall'],
];

/** NUM_TO_STR — 数字 BlockType → sequencer 字符串类型（由映射表推导） */
const NUM_TO_STR = Object.freeze(
  SHAPE_TYPE_TABLE.reduce((acc, [num, str]) => {
    acc[num] = str;
    return acc;
  }, {}),
);

/** STR_TO_NUM — sequencer 字符串类型 → 数字 BlockType（由映射表推导） */
const STR_TO_NUM = Object.freeze(
  SHAPE_TYPE_TABLE.reduce((acc, [num, str]) => {
    acc[str] = num;
    return acc;
  }, {}),
);

/** 未命中映射时的兜底字符串类型（与 sequencer 默认材料一致） */
export const DEFAULT_SHAPE_MATERIAL = 'stone';

/**
 * numberTypeToString — 单个数字 BlockType → sequencer 字符串类型。
 * 未命中映射表时回退到 DEFAULT_SHAPE_MATERIAL（'stone'）。
 *
 * @param {number} numType BlockType 数字
 * @returns {string} sequencer 字符串类型
 */
export function numberTypeToString(numType) {
  if (typeof numType === 'string') return numType; // 已是字符串则原样返回（幂等）
  return NUM_TO_STR[numType] || DEFAULT_SHAPE_MATERIAL;
}

/**
 * stringTypeToNumber — sequencer 字符串类型 → 数字 BlockType。
 * 未命中映射表时回退到 BlockType.STONE（=3）。
 *
 * @param {string} strType sequencer 字符串类型
 * @returns {number} BlockType 数字
 */
export function stringTypeToNumber(strType) {
  if (typeof strType === 'number') return strType; // 已是数字则原样返回（幂等）
  return STR_TO_NUM[strType] != null ? STR_TO_NUM[strType] : BlockType.STONE;
}

/**
 * convertBlocksToStringTypes — 把 shape-primitives 输出的数字 type 方块
 * 转换为 sequencer 字符串 type 方块（不修改输入数组）。
 *
 * @param {Array<{x:number,y:number,z:number,type:number}>} blocks 原语输出（数字 type）
 * @returns {Array<{x:number,y:number,z:number,type:string}>} 字符串 type 新数组
 */
export function convertBlocksToStringTypes(blocks) {
  return (blocks || []).map((b) => ({
    x: b.x,
    y: b.y,
    z: b.z,
    type: numberTypeToString(b.type),
  }));
}

/* ================ 原语 feature → 方块落地 ================ */

/**
 * 原语 feature 统一格式：
 * {
 *   kind: 'circle' | 'cylinder' | 'arch' | 'polygon' | 'spiral_stairs',
 *   position: { x:number, y:number, z:number },   // 圆心/拱门中心；circle/polygon 的 y=所在层，其余 y=底高
 *   params: object,   // 各原语私有参数（见下方 KIND_DISPATCH）
 *   material: string, // sequencer 字符串材料，如 'stone'/'cobblestone'
 * }
 */

/**
 * KIND_DISPATCH — kind → 原语调用闭包。
 * 闭包签名：(feature) => Array<{x,y,z,type:number}>
 * 由 position 与 params 组装原语入参；material 经 stringTypeToNumber 转为 BlockType。
 */
const KIND_DISPATCH = {
  circle(f) {
    const { x, y, z } = f.position;
    const p = f.params || {};
    return buildCircle(x, y, z, p.radius != null ? p.radius : 2, stringTypeToNumber(f.material));
  },
  cylinder(f) {
    const { x, y, z } = f.position;
    const p = f.params || {};
    return buildCylinder(
      x, y, z,
      p.radius != null ? p.radius : 2,
      p.height != null ? p.height : 4,
      stringTypeToNumber(f.material),
    );
  },
  arch(f) {
    const { x, y, z } = f.position;
    const p = f.params || {};
    return buildArch(
      x, y, z,
      p.width != null ? p.width : 3,
      p.height != null ? p.height : 4,
      stringTypeToNumber(f.material),
      p.axis === 'z' ? 'z' : 'x',
    );
  },
  polygon(f) {
    const { x, y, z } = f.position;
    const p = f.params || {};
    return buildPolygon(
      x, y, z,
      p.radius != null ? p.radius : 2,
      p.sides != null ? p.sides : 6,
      p.rotation != null ? p.rotation : 0,
      stringTypeToNumber(f.material),
    );
  },
  spiral_stairs(f) {
    const { x, y, z } = f.position;
    const p = f.params || {};
    return buildSpiralStairs(
      x, y, z,
      p.radius != null ? p.radius : 2,
      p.height != null ? p.height : 4,
      p.steps != null ? p.steps : 8,
      stringTypeToNumber(f.material),
    );
  },
};

/**
 * applyShapeFeatures — 把一组原语 feature 落地为字符串类型方块，追加到现有 blocks。
 * 不修改输入 blocks，返回新数组。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks 现有 sequencer 方块（字符串 type）
 * @param {object} context sequencer 上下文（当前未使用，保留用于未来按建筑类型选料）
 * @param {Array<object>} features 原语 feature 数组（格式见上方说明）
 * @returns {Array<{x:number,y:number,z:number,type:string}>} 合并后的新方块数组
 */
export function applyShapeFeatures(blocks, context, features) {
  const result = Array.isArray(blocks) ? blocks.slice() : [];
  for (const f of features || []) {
    if (!f || !f.kind) continue;
    const dispatch = KIND_DISPATCH[f.kind];
    if (!dispatch) continue; // 未知 kind 跳过，不抛错（容错）
    let numericBlocks;
    try {
      numericBlocks = dispatch(f);
    } catch (e) {
      // 单个 feature 失败不影响整体管线
      continue;
    }
    const strBlocks = convertBlocksToStringTypes(numericBlocks);
    for (const b of strBlocks) result.push(b);
  }
  return result;
}

/* ================ 从 spatial-plan 提取原语 feature ================ */

/**
 * SHAPE_ROOM_PREFIX — 房间 type 前缀约定。
 * 若 room.type 以此前缀开头（如 'shape_circle'/'shape_arch'），
 * 则该房间被视为一个原语 feature。
 */
export const SHAPE_ROOM_PREFIX = 'shape_';

/**
 * deriveFeatureFromShapeRoom — 把一个 shape_ 前缀房间盒子推导为原语 feature。
 *
 * 位置：圆心取房间盒子中心（x + dx/2, z + dz/2）；
 *       circle/polygon 的 y = room.y（所在层），cylinder/arch/spiral_stairs 的 y = room.y（底高）。
 * 参数：半径取 min(dx,dz)/2 向下取整；高度取 dy。
 *
 * @param {object} room 房间对象 {type, x,y,z, dx,dy,dz (或 width,height,depth), material?}
 * @returns {object|null} 原语 feature；无法识别时返回 null
 */
export function deriveFeatureFromShapeRoom(room) {
  const t = String(room.type || '').toLowerCase();
  if (!t.startsWith(SHAPE_ROOM_PREFIX)) return null;
  const kind = t.slice(SHAPE_ROOM_PREFIX.length); // 'shape_circle' → 'circle'
  if (!KIND_DISPATCH[kind]) return null;

  // 兼容 dx/dy/dz 与 width/height/depth 两套字段
  const dx = room.dx != null ? room.dx : (room.width || 1);
  const dy = room.dy != null ? room.dy : (room.height || 1);
  const dz = room.dz != null ? room.dz : (room.depth || 1);

  const cx = room.x + Math.floor(dx / 2);
  const cz = room.z + Math.floor(dz / 2);
  const y = room.y != null ? room.y : 0;
  const radius = Math.max(1, Math.floor(Math.min(dx, dz) / 2));

  const params = {};
  if (kind === 'circle') params.radius = radius;
  else if (kind === 'cylinder') { params.radius = radius; params.height = Math.max(1, dy); }
  else if (kind === 'arch') { params.width = Math.max(1, dx); params.height = Math.max(1, dy); }
  else if (kind === 'polygon') { params.radius = radius; params.sides = 6; }
  else if (kind === 'spiral_stairs') { params.radius = radius; params.height = Math.max(1, dy); params.steps = Math.max(4, dy * 2); }

  return {
    kind,
    position: { x: cx, y, z: cz },
    params,
    material: room.material || DEFAULT_SHAPE_MATERIAL,
  };
}

/**
 * extractShapeFeatures — 从 spatialPlan 中提取原语 feature 数组。
 *
 * 提取顺序（两条路径，取并集，不修改 spatialPlan）：
 *   1. spatialPlan.shapeFeatures 数组：直接存放的标准 feature（首选，规则表/测试可直接构造）；
 *   2. spatialPlan.rooms 中 type 以 'shape_' 开头的房间：推导为 feature。
 *
 * @param {object} spatialPlan 空间规划对象
 * @returns {Array<object>} 原语 feature 数组
 */
export function extractShapeFeatures(spatialPlan) {
  const features = [];
  if (!spatialPlan) return features;

  // 路径 1：直接声明的 shapeFeatures 数组
  if (Array.isArray(spatialPlan.shapeFeatures)) {
    for (const f of spatialPlan.shapeFeatures) {
      if (f && f.kind && KIND_DISPATCH[f.kind]) features.push(f);
    }
  }

  // 路径 2：shape_ 前缀房间推导
  for (const room of spatialPlan.rooms || []) {
    const f = deriveFeatureFromShapeRoom(room);
    if (f) features.push(f);
  }

  return features;
}

export default {
  numberTypeToString,
  stringTypeToNumber,
  convertBlocksToStringTypes,
  applyShapeFeatures,
  extractShapeFeatures,
  deriveFeatureFromShapeRoom,
  DEFAULT_SHAPE_MATERIAL,
  SHAPE_ROOM_PREFIX,
};
