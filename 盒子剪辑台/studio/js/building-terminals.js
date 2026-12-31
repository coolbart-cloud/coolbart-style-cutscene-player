/**
 * building-terminals.js — 终端符号适配层（阶段4）
 *
 * 把文法引擎（building-grammar.js）产出的终端放置请求
 * { box, terminal, material?, params? } 连接到组件库
 * （building-components.js / building-primitives.js），生成实际体素方块。
 *
 * 处理顺序（由 TERMINAL_PRIORITY 控制）：
 *   第1批 结构：fill / floor / ceiling / pillar / wall
 *   第2批 开口：door / window（buildDoor/buildWindow 内部会清除墙面上已有方块）
 *   第3批 楼梯：stairs（实心台阶覆盖楼板）
 *   第4批 屋顶：roof_flat / roof_gabled / roof_hip（位于最上层）
 *
 * 纯函数，方块格式 { x, y, z, type }，type 为 BlockType 数字值。
 */

import { BlockType } from './block-types.js?v=202612292140';
import { boxMax } from './building-box.js?v=202612292140';
import {
  buildWall,
  buildFloor,
  buildStairs,
  buildRoof,
  buildDoor,
  buildWindow,
} from './building-components.js?v=202612292140';
import { fillBox } from './building-primitives.js?v=202612292140';
import { buildGableRoof, buildHipRoof, buildFlatRoof, buildPyramidRoof, buildTowerRoof } from './roof-builder.js?v=202612292140';
import { buildCircle, buildCylinder, buildArch, buildPolygon, buildSpiralStairs } from './shape-primitives.js?v=202612292140';

/* ============================================
   默认材质（request.material 缺省时使用）
   注意：数值以 voxel.js 的 BlockType 枚举为准
   ============================================ */
const DEFAULT_MATERIAL = {
  wall: BlockType.STONE,           // 3
  floor: BlockType.OAK_PLANKS,     // 31（任务所称 WOOD_PLANKS 的实际枚举值）
  ceiling: BlockType.OAK_PLANKS,  // 31
  fill: BlockType.STONE,           // 3
  pillar: BlockType.STONE_BRICKS, // 19
  door: BlockType.DOOR,            // 12
  stairs: BlockType.COBBLESTONE,  // 18
  roof_flat: BlockType.STONE_BRICKS, // 19
  roof_gabled: BlockType.COBBLESTONE, // 18
  roof_hip: BlockType.COBBLESTONE,    // 18
};

/**
 * 终端处理优先级：数字越小越早处理
 * 结构先行 → 开口随后（清除墙块）→ 楼梯 → 屋顶最后
 */
const TERMINAL_PRIORITY = {
  air: 0,
  fill: 1,
  floor: 1,
  ceiling: 1,
  pillar: 1,
  wall: 1,
  door: 2,
  window: 2,
  stairs: 3,
  roof_flat: 4,
  roof_gabled: 4,
  roof_hip: 4,
  roof_gable_advanced: 4,
  roof_hip_advanced: 4,
  roof_flat_advanced: 4,
  roof_pyramid_advanced: 4,
  roof_tower_advanced: 4,
  circle: 4,
  cylinder: 4,
  arch: 4,
  polygon: 4,
  spiral_stairs: 3,
};

/** 提取盒子的 origin/size/max，供 handler 统一使用 */
function boxCoords(box) {
  const max = boxMax(box);
  return {
    ox: box.origin.x,
    oy: box.origin.y,
    oz: box.origin.z,
    dx: box.size.dx,
    dy: box.size.dy,
    dz: box.size.dz,
    mx: max.x,
    my: max.y,
    mz: max.z,
  };
}

/**
 * inferWallDirection — 根据盒子尺寸推断墙面朝向
 * dx==1 → 墙沿 Z 轴延伸（东西墙）→ 'x+'
 * dz==1 → 墙沿 X 轴延伸（南北墙）→ 'z+'
 * 都不是（厚盒）→ 默认 'x+'
 * @param {object} box
 * @returns {'x+'|'x-'|'z+'|'z-'}
 */
export function inferWallDirection(box) {
  if (box.size.dx === 1) return 'x+';
  if (box.size.dz === 1) return 'z+';
  return 'x+';
}

/**
 * inferStairsDirection — 推断楼梯爬升方向（简化实现）
 * 不掌握建筑整体包围盒，默认朝 'x+'；调用方可通过 request.params.direction 覆盖。
 * @param {object} box
 * @returns {'x+'|'x-'|'z+'|'z-'}
 */
export function inferStairsDirection(box) {
  return 'x+';
}

/* ============================================
   各终端 handler（内部函数）
   ============================================ */

/** 墙：薄墙走 buildWall；厚盒（dx>1 且 dz>1）退化为实心填充 */
function handleWall(blocks, request) {
  const { ox, oy, oz, dx, dy, dz, my, mz } = boxCoords(request.box);
  const material = request.material ?? DEFAULT_MATERIAL.wall;
  if (dx === 1) {
    // 厚度在 X，墙沿 Z 轴延伸：x1==x2
    buildWall(blocks, ox, oy, oz, ox, my, mz, 1, material);
  } else if (dz === 1) {
    // 厚度在 Z，墙沿 X 轴延伸：z1==z2
    buildWall(blocks, ox, oy, oz, ox + dx - 1, my, oz, 1, material);
  } else {
    // 不是薄墙：简化为实心填充
    fillBox(blocks, ox, oy, oz, ox + dx - 1, my, mz, material);
  }
}

/** 楼板：在 oy 高度铺 1 格厚 */
function handleFloor(blocks, request) {
  const { ox, oz, dx, dz, mz } = boxCoords(request.box);
  const material = request.material ?? DEFAULT_MATERIAL.floor;
  // buildFloor 签名：(blocks, x1, z1, x2, z2, y, material, holes)
  buildFloor(blocks, ox, oz, ox + dx - 1, mz, request.box.origin.y, material);
}

/** 天花板：一层实心板 */
function handleCeiling(blocks, request) {
  const { ox, oy, oz, dx, mz } = boxCoords(request.box);
  const material = request.material ?? DEFAULT_MATERIAL.ceiling;
  fillBox(blocks, ox, oy, oz, ox + dx - 1, oy, mz, material);
}

/** 实心填充 */
function handleFill(blocks, request) {
  const { ox, oy, oz, dx, dy, dz, my, mz } = boxCoords(request.box);
  const material = request.material ?? DEFAULT_MATERIAL.fill;
  fillBox(blocks, ox, oy, oz, ox + dx - 1, oy + dy - 1, oz + dz - 1, material);
}

/** 柱子：1×1 盒子整根填；大于 1×1 时取中心点落 1 格宽柱 */
function handlePillar(blocks, request) {
  const { ox, oy, oz, dx, dz, my } = boxCoords(request.box);
  const material = request.material ?? DEFAULT_MATERIAL.pillar;
  let cx = ox;
  let cz = oz;
  if (!(dx === 1 && dz === 1)) {
    cx = Math.round(ox + (dx - 1) / 2);
    cz = Math.round(oz + (dz - 1) / 2);
  }
  fillBox(blocks, cx, oy, cz, cx, my, cz, material);
}

/** 空气：不放置任何方块 */
function handleAir() {
  // no-op
}

/** 门：在墙面上，buildDoor 会清除门位已有墙块 */
function handleDoor(blocks, request) {
  const { ox, oy, oz } = boxCoords(request.box);
  const direction = inferWallDirection(request.box);
  const material = request.material ?? DEFAULT_MATERIAL.door;
  buildDoor(blocks, ox, oy, oz, direction, material);
}

/** 窗：位于墙面中部，宽沿墙方向（封顶 2 格），高 2 格 */
function handleWindow(blocks, request) {
  const { ox, oy, oz, dx, dy, dz } = boxCoords(request.box);
  const direction = inferWallDirection(request.box);
  const alongZ = direction === 'x+' || direction === 'x-';
  const alongLength = alongZ ? dz : dx;
  const width = Math.min(2, alongLength);
  const height = Math.min(2, dy - 1);
  // 窗在墙面中部
  const y = oy + Math.floor(dy / 2) - 1;
  // 沿墙方向居中
  let wx = ox;
  let wz = oz;
  if (alongZ) {
    wz = oz + Math.floor((dz - width) / 2);
  } else {
    wx = ox + Math.floor((dx - width) / 2);
  }
  buildWindow(blocks, wx, y, wz, direction, width, height);
}

/** 楼梯：从盒子 origin 起爬 height 级 */
function handleStairs(blocks, request) {
  const { ox, oy, oz, dy } = boxCoords(request.box);
  const direction =
    (request.params && request.params.direction) || inferStairsDirection(request.box);
  const material = request.material ?? DEFAULT_MATERIAL.stairs;
  buildStairs(blocks, ox, oy, oz, direction, dy, material);
}

/** 屋顶通用实现：flat / gabled / hip */
function handleRoof(blocks, request, roofType) {
  const { ox, oy, oz, dx, dz, mx, mz } = boxCoords(request.box);
  const material =
    request.material ??
    (roofType === 'flat'
      ? DEFAULT_MATERIAL.roof_flat
      : DEFAULT_MATERIAL.roof_gabled);
  // 坡顶至少 2 格才能形成坡度
  const height = roofType === 'flat' ? request.box.size.dy : Math.max(2, request.box.size.dy);
  buildRoof(
    blocks,
    { x1: ox, z1: oz, x2: mx, z2: mz, y: oy },
    roofType,
    height,
    material,
    1,
  );
}

/**
 * 根据 blockType 推断配套的 stairType / slabType。
 * 砖(9) → 砖楼梯(79) / 砖台阶(83)
 * 石砖(19) / 圆石(18) → 石楼梯(80) / 石台阶(82)
 * 其余默认砖楼梯/砖台阶。
 */
function pickRoofAccessories(blockType) {
  if (blockType === BlockType.BRICK) {
    return { stairType: BlockType.BRICK_STAIRS, slabType: BlockType.BRICK_SLAB };
  }
  if (blockType === BlockType.STONE_BRICKS || blockType === BlockType.COBBLESTONE) {
    return { stairType: BlockType.STONE_STAIRS, slabType: BlockType.STONE_SLAB };
  }
  return { stairType: BlockType.BRICK_STAIRS, slabType: BlockType.BRICK_SLAB };
}

/**
 * handleRoofAdvanced — 高级屋顶终端：接入独立 roof-builder.js 算法，
 * 坡面使用 STAIRS 方块，而非实心 fillBox。
 * @param {Array<{x,y,z,type}>} blocks
 * @param {object} request
 * @param {'gable'|'hip'|'flat'} kind
 */
function handleRoofAdvanced(blocks, request, kind = 'gable') {
  const { ox, oy, oz, mx, mz } = boxCoords(request.box);
  const blockType = request.material ?? BlockType.COBBLESTONE;
  const { stairType, slabType } = pickRoofAccessories(blockType);
  const params = {
    xMin: ox,
    yMin: oy,
    zMin: oz,
    xMax: mx,
    zMax: mz,
    blockType,
    stairType,
    slabType,
  };
  let generated;
  if (kind === 'hip') {
    generated = buildHipRoof(params);
  } else if (kind === 'flat') {
    generated = buildFlatRoof(params);
  } else {
    generated = buildGableRoof(params);
  }
  for (const b of generated) blocks.push(b);
}

/** 金字塔尖顶：四面向中收窄到一点，坡面用 STAIRS */
function handleRoofPyramidAdvanced(blocks, request) {
  const { ox, oy, oz, mx, mz } = boxCoords(request.box);
  const blockType = request.material ?? BlockType.COBBLESTONE;
  const { stairType } = pickRoofAccessories(blockType);
  const generated = buildPyramidRoof({ xMin: ox, yMin: oy, zMin: oz, xMax: mx, zMax: mz, blockType, stairType });
  for (const b of generated) blocks.push(b);
}

/** 塔楼尖顶：坡面快速收窄 + 中心柱塔尖 */
function handleRoofTowerAdvanced(blocks, request) {
  const { ox, oy, oz, mx, mz } = boxCoords(request.box);
  const blockType = request.material ?? BlockType.COBBLESTONE;
  const { stairType } = pickRoofAccessories(blockType);
  const generated = buildTowerRoof({ xMin: ox, yMin: oy, zMin: oz, xMax: mx, zMax: mz, blockType, stairType });
  for (const b of generated) blocks.push(b);
}

/** 实心圆盘：在盒子底层铺一个圆面 */
function handleCircle(blocks, request) {
  const { ox, oy, oz, dx, dz } = boxCoords(request.box);
  const blockType = request.material ?? BlockType.STONE;
  const radius = Math.max(1, Math.floor(Math.min(dx, dz) / 2));
  const xCenter = ox + Math.floor(dx / 2);
  const zCenter = oz + Math.floor(dz / 2);
  const generated = buildCircle(xCenter, oy, zCenter, radius, blockType);
  for (const b of generated) blocks.push(b);
}

/** 圆柱体：从盒子底部起堆 height 层高圆柱 */
function handleCylinder(blocks, request) {
  const { ox, oy, oz, dx, dy, dz } = boxCoords(request.box);
  const blockType = request.material ?? BlockType.STONE;
  const radius = Math.max(1, Math.floor(Math.min(dx, dz) / 2));
  const xCenter = ox + Math.floor(dx / 2);
  const zCenter = oz + Math.floor(dz / 2);
  const height = Math.max(1, dy);
  const generated = buildCylinder(xCenter, oy, zCenter, radius, height, blockType);
  for (const b of generated) blocks.push(b);
}

/** 拱门：立柱+半圆拱顶，axis 由 params 或盒子尺寸推断 */
function handleArch(blocks, request) {
  const { ox, oy, oz, dx, dy, dz } = boxCoords(request.box);
  const blockType = request.material ?? BlockType.STONE;
  const xCenter = ox + Math.floor(dx / 2);
  const zCenter = oz + Math.floor(dz / 2);
  const width = Math.max(3, Math.min(dx, dz));
  const height = Math.max(3, dy);
  const axis = (request.params && request.params.axis) || (dx >= dz ? 'x' : 'z');
  const generated = buildArch(xCenter, oy, zCenter, width, height, blockType, axis);
  for (const b of generated) blocks.push(b);
}

/** 正多边形平面：边数和旋转由 params 控制 */
function handlePolygon(blocks, request) {
  const { ox, oy, oz, dx, dz } = boxCoords(request.box);
  const blockType = request.material ?? BlockType.STONE;
  const radius = Math.max(1, Math.floor(Math.min(dx, dz) / 2));
  const xCenter = ox + Math.floor(dx / 2);
  const zCenter = oz + Math.floor(dz / 2);
  const sides = (request.params && request.params.sides) || 6;
  const rotation = (request.params && request.params.rotation) || 0;
  const generated = buildPolygon(xCenter, oy, zCenter, radius, sides, rotation, blockType);
  for (const b of generated) blocks.push(b);
}

/** 螺旋楼梯：从盒子中心起螺旋上升 */
function handleSpiralStairs(blocks, request) {
  const { ox, oy, oz, dx, dy, dz } = boxCoords(request.box);
  const blockType = request.material ?? BlockType.COBBLESTONE;
  const radius = Math.max(1, Math.floor(Math.min(dx, dz) / 2));
  const xCenter = ox + Math.floor(dx / 2);
  const zCenter = oz + Math.floor(dz / 2);
  const height = Math.max(1, dy);
  const steps = (request.params && request.params.steps) || Math.max(8, height * 2);
  const generated = buildSpiralStairs(xCenter, oy, zCenter, radius, height, steps, blockType);
  for (const b of generated) blocks.push(b);
}

/* ============================================
   分发表与主入口
   ============================================ */

const HANDLERS = {
  wall: handleWall,
  floor: handleFloor,
  ceiling: handleCeiling,
  fill: handleFill,
  pillar: handlePillar,
  air: handleAir,
  door: handleDoor,
  window: handleWindow,
  stairs: handleStairs,
  roof_flat: (blocks, request) => handleRoof(blocks, request, 'flat'),
  roof_gabled: (blocks, request) => handleRoof(blocks, request, 'gabled'),
  roof_hip: (blocks, request) => handleRoof(blocks, request, 'hip'),
  roof_gable_advanced: (blocks, request) => handleRoofAdvanced(blocks, request, 'gable'),
  roof_hip_advanced: (blocks, request) => handleRoofAdvanced(blocks, request, 'hip'),
  roof_flat_advanced: (blocks, request) => handleRoofAdvanced(blocks, request, 'flat'),
  roof_pyramid_advanced: handleRoofPyramidAdvanced,
  roof_tower_advanced: handleRoofTowerAdvanced,
  circle: handleCircle,
  cylinder: handleCylinder,
  arch: handleArch,
  polygon: handlePolygon,
  spiral_stairs: handleSpiralStairs,
};

/**
 * placeTerminal — 处理单个终端请求（就地向 blocks 追加方块）
 * @param {Array<{x,y,z,type}>} blocks
 * @param {{box:object, terminal:string, material?:number, params?:object}} request
 */
export function placeTerminal(blocks, request) {
  const handler = HANDLERS[request.terminal];
  if (!handler) return; // 未知终端：静默忽略
  handler(blocks, request);
}

/**
 * placeTerminals — 主入口：接收终端请求数组，按优先级分批处理
 * 先结构 → 再开口（清除墙块）→ 楼梯 → 屋顶
 * @param {Array} terminalRequests
 * @returns {Array<{x,y,z,type}>} 合并后的方块数组
 */
export function placeTerminals(terminalRequests) {
  const blocks = [];
  const ordered = [...terminalRequests].sort((a, b) => {
    const pa = TERMINAL_PRIORITY[a.terminal] ?? 5;
    const pb = TERMINAL_PRIORITY[b.terminal] ?? 5;
    return pa - pb;
  });
  for (const request of ordered) {
    placeTerminal(blocks, request);
  }
  return blocks;
}
