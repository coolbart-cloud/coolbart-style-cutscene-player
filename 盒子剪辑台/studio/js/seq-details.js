/**
 * seq-details.js — 顺序构建管线 · 第 7 阶段：细部装饰
 *
 * 本文件属于顺序构建管线的第 7 阶段（最后阶段）。
 * 纯函数实现，ESM 模块，方块格式统一为 {x, y, z, type}（type 为字符串）。
 *
 * 工序语义：主体建筑完成后加外观与氛围细节（不与前序阶段重复）：
 *   1. 入户台阶  入口门前 y=-1 处建 3 格宽台阶（若 context.openings.doors 存在）；
 *   2. 照明      室内四角近天花板处放荧石（glowstone），二楼同样布置；
 *   3. 楼梯围栏  楼梯井洞口边缘建栅栏（fence/wall），1 格高；
 *   4. 门侧栅栏  入口门两侧外墙边建 1 格高栅栏装饰；
 *   5. 屋檐补充  若 context.roof 无悬挑（平顶/未深化），在墙体顶部补 STAIRS 悬挑。
 *
 * 容错处理：
 *   - context.roof / context.openings 可能尚未写入（阶段 3 并行），
 *     用 context.walls.wallHeight 做默认值；
 *   - 装饰不阻挡通道（照明在高处、栅栏在边缘）。
 */

import { calculateLighting, placeLights, calculateLightingV2, calculateLightingV3 } from './lighting-system.js?v=202612292140';
// [H1] 二楼阈值统一：从 building-constants.js 引入（追加）
import { SECOND_FLOOR_HEIGHT_THRESHOLD } from './building-constants.js?v=202612292140';
// [H6] 材料集中化：从 material-profiles.js 引入集中材料表（追加）
import { MATERIALS } from './material-profiles.js?v=202612292140';

/**
 * 按建筑类型取装饰材料。
 * @param {string} buildingType
 * @returns {{eaveMaterial: string, stepMaterial: string, fenceMaterial: string}}
 */
function pickDetailMaterials(buildingType) {
  const t = String(buildingType || '').toLowerCase();
  if (t === 'castle' || t === 'church') {
    return {
      eaveMaterial: MATERIALS.common.stoneStairs,   // [H6] 原 'stone_stairs'
      stepMaterial: MATERIALS.common.stoneSlab,     // [H6] 原 'stone_slab'
      fenceMaterial: MATERIALS.common.stoneBrickWall, // [H6] 原 'stone_brick_wall'
    };
  }
  // house 及其它默认
  return {
    eaveMaterial: MATERIALS.common.oakStairs,  // [H6] 原 'oak_stairs'
    stepMaterial: MATERIALS.common.oakSlab,    // [H6] 原 'oak_slab'
    fenceMaterial: MATERIALS.common.oakFence,   // [H6] 原 'oak_fence'
  };
}

/**
 * buildDetails — 添加细部装饰。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks 上一阶段方块数组（不修改）
 * @param {object} context 上下文
 * @returns {{blocks: Array, context: object}}
 * @deprecated 过期：被 buildDetailsV2_2 替代（按房间照明+门窗避让+室外火把）。仅作参考，将于未来版本移除。
 */
// @deprecated 被 buildDetailsV2_2 替代，V1原始版本未接入生产管线
export function buildDetails(blocks, context) {
  const { width, height, depth } = context.boundary;
  const { eaveMaterial, stepMaterial, fenceMaterial } = pickDetailMaterials(context.buildingType);

  // 上一阶段已占用位置（墙体、楼板、屋顶、地基等），本阶段跳过
  const occupied = new Set();
  for (const b of blocks) occupied.add(`${b.x},${b.y},${b.z}`);

  const added = [];
  const eaves = [];
  const steps = [];
  const lights = [];
  const fences = [];

  /**
   * 尝试放置一个装饰方块：跳过已占用位置。
   */
  const tryPlace = (x, y, z, type, category) => {
    const key = `${x},${y},${z}`;
    if (occupied.has(key)) return null;
    const block = { x, y, z, type, category };
    added.push(block);
    occupied.add(key);
    return block;
  };

  /* ---------- 确定墙体高度与屋顶信息 ---------- */
  const wallHeight = (context.walls && context.walls.wallHeight) != null
    ? context.walls.wallHeight
    : height - 1;
  const eaveY = wallHeight + 1;

  // 检查屋顶是否已有悬挑（footprint 外扩 1 格）
  const roofHasOverhang = !!(
    context.roof &&
    context.roof.footprint &&
    context.roof.footprint.xMin === -1 &&
    context.roof.footprint.zMin === -1
  );

  /* ---------- 1. 屋檐补充（仅当屋顶无悬挑时） ---------- */
  if (!roofHasOverhang) {
    // 西/东方向悬挑：x=-1 和 x=width，z:0..depth-1，y=eaveY
    for (let z = 0; z <= depth - 1; z++) {
      const b1 = tryPlace(-1, eaveY, z, eaveMaterial, 'eave');
      if (b1) eaves.push(b1);
      const b2 = tryPlace(width, eaveY, z, eaveMaterial, 'eave');
      if (b2) eaves.push(b2);
    }
    // 南/北方向悬挑：z=-1 和 z=depth，x:1..width-2（角点去重）
    for (let x = 1; x <= width - 2; x++) {
      const b1 = tryPlace(x, eaveY, -1, eaveMaterial, 'eave');
      if (b1) eaves.push(b1);
      const b2 = tryPlace(x, eaveY, depth, eaveMaterial, 'eave');
      if (b2) eaves.push(b2);
    }
  }

  /* ---------- 2. 入户台阶：入口门前 y=0 处建 3 格宽台阶（slab 材料） ---------- */
  // 基座 y=-1 已由地基铺满 stone，台阶建在 y=0 层（门外侧），从地面 y=-1 上到 y=0
  const doors = (context.openings && context.openings.doors) || [];
  for (const door of doors) {
    // 门在南墙（z=0）或北墙（z=depth-1）：在门外 y=0 建台阶
    if (door.z === 0 || door.z === depth - 1) {
      const stepZ = door.z === 0 ? -1 : depth;
      // 门宽 1 格，台阶建 3 格宽（door.x-1, door.x, door.x+1）
      for (let dx = -1; dx <= 1; dx++) {
        const b = tryPlace(door.x + dx, 0, stepZ, stepMaterial, 'door_step');
        if (b) steps.push(b);
      }
    }
    // 门在西墙（x=0）或东墙（x=width-1）：在门外 y=0 建台阶
    else if (door.x === 0 || door.x === width - 1) {
      const stepX = door.x === 0 ? -1 : width;
      for (let dz = -1; dz <= 1; dz++) {
        const b = tryPlace(stepX, 0, door.z + dz, stepMaterial, 'door_step');
        if (b) steps.push(b);
      }
    }
  }

  // 如果没有门（openings 未深化），在南墙中间位置建一组默认台阶
  if (doors.length === 0) {
    const centerX = Math.round(width / 2);
    for (let dx = -1; dx <= 1; dx++) {
      const b = tryPlace(centerX + dx, 0, -1, stepMaterial, 'default_step');
      if (b) steps.push(b);
    }
  }

  /* ---------- 3. 照明：室内四角近天花板处放荧石 ---------- */
  // 一楼照明：y = wallHeight - 1（接近天花板），四个内角
  const lightY1 = wallHeight - 1;
  const cornerPts = [
    { x: 1, z: 1 },
    { x: width - 2, z: 1 },
    { x: 1, z: depth - 2 },
    { x: width - 2, z: depth - 2 },
  ];
  for (const pt of cornerPts) {
    const b = tryPlace(pt.x, lightY1, pt.z, MATERIALS.common.glowstone, 'light');
    if (b) lights.push(b);
  }

  // 二楼照明：如果有二楼楼板（height>=THRESHOLD），在二楼四角附近也放照明
  const hasSecondFloor = height >= SECOND_FLOOR_HEIGHT_THRESHOLD; // [H1] 统一阈值
  if (hasSecondFloor) {
    // 二楼照明位置：近二楼天花板（y=height-2）
    const secondLightY = height - 2;
    for (const pt of cornerPts) {
      const b = tryPlace(pt.x, secondLightY, pt.z, MATERIALS.common.glowstone, 'light_2f');
      if (b) lights.push(b);
    }
  }

  /* ---------- 4. 楼梯围栏：楼梯井洞口边缘建栅栏 ---------- */
  const stairwells = (context.floors && context.floors.stairwells) || [];
  for (const sw of stairwells) {
    // 在楼梯井的南侧（z=sw.z1-1）和东侧（x=sw.x2+1）建围栏，y=5（二楼楼板之上）
    // 围栏沿洞口边缘，1 格高
    for (let x = sw.x1; x <= sw.x2; x++) {
      const b = tryPlace(x, 5, sw.z1 - 1, fenceMaterial, 'stair_rail');
      if (b) fences.push(b);
    }
    for (let z = sw.z1; z <= sw.z2; z++) {
      const b = tryPlace(sw.x2 + 1, 5, z, fenceMaterial, 'stair_rail');
      if (b) fences.push(b);
    }
  }

  /* ---------- 5. 门侧栅栏装饰：入口门两侧外墙边建 1 格高栅栏 ---------- */
  for (const door of doors) {
    if (door.z === 0) {
      // 南墙入口：在门的左右两侧外墙边建栅栏
      tryPlace(door.x - 2, 1, 0, fenceMaterial, 'entrance_fence');
      tryPlace(door.x + 2, 1, 0, fenceMaterial, 'entrance_fence');
    }
  }

  // 如果没有门，在南墙中间默认入口两侧建栅栏装饰
  if (doors.length === 0) {
    const centerX = Math.round(width / 2);
    tryPlace(centerX - 2, 1, 0, fenceMaterial, 'entrance_fence');
    tryPlace(centerX + 2, 1, 0, fenceMaterial, 'entrance_fence');
  }

  const nextContext = {
    ...context,
    details: {
      eaves,
      steps,
      lights,
      fences,
      eaveY,
      wallHeight,
      roofHasOverhang,
    },
  };

  return { blocks: [...blocks, ...added], context: nextContext };
}

/* ================ V2：独立照明系统（追加，不修改上方 buildDetails） ================ */

/**
 * buildDetailsV2 — 细部装饰 V2：与 buildDetails 工序一致，但照明改用独立照明系统。
 *
 * 与 buildDetails 的差异：
 *   - 照明阶段从"建筑四角放荧石"改为"按房间规划光源"（lighting-system.js）；
 *   - 每个房间至少 1 个光源，大房间（面积>25）2 个；楼梯井旁补火把；
 *   - 若 context.rooms 为空（未走 V2 空间规划），回退到旧四角照明逻辑，保证兼容。
 *
 * 其余工序（屋檐、入户台阶、楼梯围栏、门侧栅栏）与 buildDetails 完全一致。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks 上一阶段方块数组（不修改）
 * @param {object} context 上下文
 * @returns {{blocks: Array, context: object}}
 * @deprecated 过期：被 buildDetailsV2_2 替代（门窗避让+室外火把）。仅作参考，将于未来版本移除。
 */
// @deprecated 被 buildDetailsV2_2 替代，V2中间版本未接入生产管线
export function buildDetailsV2(blocks, context) {
  const { width, height, depth } = context.boundary;
  const { eaveMaterial, stepMaterial, fenceMaterial } = pickDetailMaterials(context.buildingType);

  // 上一阶段已占用位置（墙体、楼板、屋顶、地基等），本阶段跳过
  const occupied = new Set();
  for (const b of blocks) occupied.add(`${b.x},${b.y},${b.z}`);

  const added = [];
  const eaves = [];
  const steps = [];
  const lights = [];
  const fences = [];

  /**
   * 尝试放置一个装饰方块：跳过已占用位置。
   */
  const tryPlace = (x, y, z, type, category) => {
    const key = `${x},${y},${z}`;
    if (occupied.has(key)) return null;
    const block = { x, y, z, type, category };
    added.push(block);
    occupied.add(key);
    return block;
  };

  /* ---------- 确定墙体高度与屋顶信息 ---------- */
  const wallHeight = (context.walls && context.walls.wallHeight) != null
    ? context.walls.wallHeight
    : height - 1;
  const eaveY = wallHeight + 1;

  // 检查屋顶是否已有悬挑（footprint 外扩 1 格）
  const roofHasOverhang = !!(
    context.roof &&
    context.roof.footprint &&
    context.roof.footprint.xMin === -1 &&
    context.roof.footprint.zMin === -1
  );

  /* ---------- 1. 屋檐补充（仅当屋顶无悬挑时） ---------- */
  if (!roofHasOverhang) {
    for (let z = 0; z <= depth - 1; z++) {
      const b1 = tryPlace(-1, eaveY, z, eaveMaterial, 'eave');
      if (b1) eaves.push(b1);
      const b2 = tryPlace(width, eaveY, z, eaveMaterial, 'eave');
      if (b2) eaves.push(b2);
    }
    for (let x = 1; x <= width - 2; x++) {
      const b1 = tryPlace(x, eaveY, -1, eaveMaterial, 'eave');
      if (b1) eaves.push(b1);
      const b2 = tryPlace(x, eaveY, depth, eaveMaterial, 'eave');
      if (b2) eaves.push(b2);
    }
  }

  /* ---------- 2. 入户台阶 ---------- */
  const doors = (context.openings && context.openings.doors) || [];
  for (const door of doors) {
    if (door.z === 0 || door.z === depth - 1) {
      const stepZ = door.z === 0 ? -1 : depth;
      for (let dx = -1; dx <= 1; dx++) {
        const b = tryPlace(door.x + dx, 0, stepZ, stepMaterial, 'door_step');
        if (b) steps.push(b);
      }
    } else if (door.x === 0 || door.x === width - 1) {
      const stepX = door.x === 0 ? -1 : width;
      for (let dz = -1; dz <= 1; dz++) {
        const b = tryPlace(stepX, 0, door.z + dz, stepMaterial, 'door_step');
        if (b) steps.push(b);
      }
    }
  }
  if (doors.length === 0) {
    const centerX = Math.round(width / 2);
    for (let dx = -1; dx <= 1; dx++) {
      const b = tryPlace(centerX + dx, 0, -1, stepMaterial, 'default_step');
      if (b) steps.push(b);
    }
  }

  /* ---------- 3. 照明：按房间规划（V2 核心改动） ---------- */
  const rooms = context.rooms || [];
  const stairwells = (context.floors && context.floors.stairwells) || [];

  if (rooms.length > 0) {
    // V2 路径：独立照明系统
    const lightingPlan = calculateLighting(
      rooms,
      context.boundary,
      context.walls || {},
      stairwells,
    );
    const result = placeLights(blocks, lightingPlan);
    for (const lb of result.added) {
      added.push(lb);
      occupied.add(`${lb.x},${lb.y},${lb.z}`);
      lights.push(lb);
    }
  } else {
    // 回退路径：与旧 buildDetails 完全一致的四角照明
    const lightY1 = wallHeight - 1;
    const cornerPts = [
      { x: 1, z: 1 },
      { x: width - 2, z: 1 },
      { x: 1, z: depth - 2 },
      { x: width - 2, z: depth - 2 },
    ];
    for (const pt of cornerPts) {
      const b = tryPlace(pt.x, lightY1, pt.z, MATERIALS.common.glowstone, 'light');
      if (b) lights.push(b);
    }
    const hasSecondFloor = height >= SECOND_FLOOR_HEIGHT_THRESHOLD; // [H1] 统一阈值
    if (hasSecondFloor) {
      const secondLightY = height - 2;
      for (const pt of cornerPts) {
        const b = tryPlace(pt.x, secondLightY, pt.z, MATERIALS.common.glowstone, 'light_2f');
        if (b) lights.push(b);
      }
    }
  }

  /* ---------- 4. 楼梯围栏 ---------- */
  for (const sw of stairwells) {
    for (let x = sw.x1; x <= sw.x2; x++) {
      const b = tryPlace(x, 5, sw.z1 - 1, fenceMaterial, 'stair_rail');
      if (b) fences.push(b);
    }
    for (let z = sw.z1; z <= sw.z2; z++) {
      const b = tryPlace(sw.x2 + 1, 5, z, fenceMaterial, 'stair_rail');
      if (b) fences.push(b);
    }
  }

  /* ---------- 5. 门侧栅栏装饰 ---------- */
  for (const door of doors) {
    if (door.z === 0) {
      tryPlace(door.x - 2, 1, 0, fenceMaterial, 'entrance_fence');
      tryPlace(door.x + 2, 1, 0, fenceMaterial, 'entrance_fence');
    }
  }
  if (doors.length === 0) {
    const centerX = Math.round(width / 2);
    tryPlace(centerX - 2, 1, 0, fenceMaterial, 'entrance_fence');
    tryPlace(centerX + 2, 1, 0, fenceMaterial, 'entrance_fence');
  }

  const nextContext = {
    ...context,
    details: {
      eaves,
      steps,
      lights,
      fences,
      eaveY,
      wallHeight,
      roofHasOverhang,
      lightingMode: rooms.length > 0 ? 'per_room' : 'legacy_corner',
    },
  };

  return { blocks: [...blocks, ...added], context: nextContext };
}

/* ================ V2.1：楼板避让照明（追加，不修改上方 buildDetailsV2） ================ */

/**
 * buildDetailsV2_1 — 细部装饰 V2.1：与 buildDetailsV2 完全一致，
 * 唯一区别是照明阶段改用 calculateLightingV2（带楼板避让 + 火把边界修正）。
 *
 * 其余工序（屋檐、入户台阶、楼梯围栏、门侧栅栏）与 buildDetailsV2 完全一致。
 *
 * @param {Array} blocks 上一阶段方块数组
 * @param {object} context 上下文
 * @returns {{blocks: Array, context: object}}
 * @deprecated 过期：被 buildDetailsV2_2 替代（门窗避让+室外火把）。仅作参考，将于未来版本移除。
 */
// @deprecated 零调用，未接入生产管线（STAGES_V2 使用 buildDetailsV2_2）
export function buildDetailsV2_1(blocks, context) {
  const { width, height, depth } = context.boundary;
  const { eaveMaterial, stepMaterial, fenceMaterial } = pickDetailMaterials(context.buildingType);

  // 上一阶段已占用位置
  const occupied = new Set();
  for (const b of blocks) occupied.add(`${b.x},${b.y},${b.z}`);

  const added = [];
  const eaves = [];
  const steps = [];
  const lights = [];
  const fences = [];

  const tryPlace = (x, y, z, type, category) => {
    const key = `${x},${y},${z}`;
    if (occupied.has(key)) return null;
    const block = { x, y, z, type, category };
    added.push(block);
    occupied.add(key);
    return block;
  };

  /* ---------- 墙体高度与屋顶信息 ---------- */
  const wallHeight = (context.walls && context.walls.wallHeight) != null
    ? context.walls.wallHeight
    : height - 1;
  const eaveY = wallHeight + 1;

  const roofHasOverhang = !!(
    context.roof &&
    context.roof.footprint &&
    context.roof.footprint.xMin === -1 &&
    context.roof.footprint.zMin === -1
  );

  /* ---------- 1. 屋檐补充 ---------- */
  if (!roofHasOverhang) {
    for (let z = 0; z <= depth - 1; z++) {
      const b1 = tryPlace(-1, eaveY, z, eaveMaterial, 'eave');
      if (b1) eaves.push(b1);
      const b2 = tryPlace(width, eaveY, z, eaveMaterial, 'eave');
      if (b2) eaves.push(b2);
    }
    for (let x = 1; x <= width - 2; x++) {
      const b1 = tryPlace(x, eaveY, -1, eaveMaterial, 'eave');
      if (b1) eaves.push(b1);
      const b2 = tryPlace(x, eaveY, depth, eaveMaterial, 'eave');
      if (b2) eaves.push(b2);
    }
  }

  /* ---------- 2. 入户台阶 ---------- */
  const doors = (context.openings && context.openings.doors) || [];
  for (const door of doors) {
    if (door.z === 0 || door.z === depth - 1) {
      const stepZ = door.z === 0 ? -1 : depth;
      for (let dx = -1; dx <= 1; dx++) {
        const b = tryPlace(door.x + dx, 0, stepZ, stepMaterial, 'door_step');
        if (b) steps.push(b);
      }
    } else if (door.x === 0 || door.x === width - 1) {
      const stepX = door.x === 0 ? -1 : width;
      for (let dz = -1; dz <= 1; dz++) {
        const b = tryPlace(stepX, 0, door.z + dz, stepMaterial, 'door_step');
        if (b) steps.push(b);
      }
    }
  }
  if (doors.length === 0) {
    const centerX = Math.round(width / 2);
    for (let dx = -1; dx <= 1; dx++) {
      const b = tryPlace(centerX + dx, 0, -1, stepMaterial, 'default_step');
      if (b) steps.push(b);
    }
  }

  /* ---------- 3. 照明：V2.1 楼板避让（核心改动） ---------- */
  const rooms = context.rooms || [];
  const stairwells = (context.floors && context.floors.stairwells) || [];

  if (rooms.length > 0) {
    // V2.1 路径：calculateLightingV2 带楼板避让
    const floorLevels = (context.floors && context.floors.levels)
      ? context.floors.levels.map(l => l.y)
      : [];
    const lightingPlan = calculateLightingV2(
      rooms,
      context.boundary,
      context.walls || {},
      stairwells,
      floorLevels,
    );
    const result = placeLights(blocks, lightingPlan);
    for (const lb of result.added) {
      added.push(lb);
      occupied.add(`${lb.x},${lb.y},${lb.z}`);
      lights.push(lb);
    }
  } else {
    // 回退路径：与旧 buildDetails 完全一致的四角照明
    const lightY1 = wallHeight - 1;
    const cornerPts = [
      { x: 1, z: 1 },
      { x: width - 2, z: 1 },
      { x: 1, z: depth - 2 },
      { x: width - 2, z: depth - 2 },
    ];
    for (const pt of cornerPts) {
      const b = tryPlace(pt.x, lightY1, pt.z, MATERIALS.common.glowstone, 'light');
      if (b) lights.push(b);
    }
    const hasSecondFloor = height >= SECOND_FLOOR_HEIGHT_THRESHOLD; // [H1] 统一阈值
    if (hasSecondFloor) {
      const secondLightY = height - 2;
      for (const pt of cornerPts) {
        const b = tryPlace(pt.x, secondLightY, pt.z, MATERIALS.common.glowstone, 'light_2f');
        if (b) lights.push(b);
      }
    }
  }

  /* ---------- 4. 楼梯围栏 ---------- */
  for (const sw of stairwells) {
    for (let x = sw.x1; x <= sw.x2; x++) {
      const b = tryPlace(x, 5, sw.z1 - 1, fenceMaterial, 'stair_rail');
      if (b) fences.push(b);
    }
    for (let z = sw.z1; z <= sw.z2; z++) {
      const b = tryPlace(sw.x2 + 1, 5, z, fenceMaterial, 'stair_rail');
      if (b) fences.push(b);
    }
  }

  /* ---------- 5. 门侧栅栏装饰 ---------- */
  for (const door of doors) {
    if (door.z === 0) {
      tryPlace(door.x - 2, 1, 0, fenceMaterial, 'entrance_fence');
      tryPlace(door.x + 2, 1, 0, fenceMaterial, 'entrance_fence');
    }
  }
  if (doors.length === 0) {
    const centerX = Math.round(width / 2);
    tryPlace(centerX - 2, 1, 0, fenceMaterial, 'entrance_fence');
    tryPlace(centerX + 2, 1, 0, fenceMaterial, 'entrance_fence');
  }

  const nextContext = {
    ...context,
    details: {
      eaves,
      steps,
      lights,
      fences,
      eaveY,
      wallHeight,
      roofHasOverhang,
      lightingMode: rooms.length > 0 ? 'per_room_v2_1' : 'legacy_corner',
    },
  };

  return { blocks: [...blocks, ...added], context: nextContext };
}

/* ================ V2.2：门窗避让照明（追加，不修改上方 buildDetailsV2_1） ================ */

/**
 * buildDetailsV2_2 — 细部装饰 V2.2：与 buildDetailsV2_1 工序一致，
 * 唯一区别是照明阶段改用 calculateLightingV3（门窗避让 + 室外门口火把）。
 *
 * 与 V2.1 的区别：
 *   - 照明 XZ 位置避开墙上门窗（防止光源与门窗重叠）；
 *   - 室外门口两侧自动放置火把（torch），提升入口照明与氛围；
 *   - 大房间双灯、楼板避让、楼梯井火把等 V2/V2.1 特性全部保留。
 *
 * 其余工序（屋檐、入户台阶、楼梯围栏、门侧栅栏）与 buildDetailsV2_1 完全一致。
 */
export function buildDetailsV2_2(blocks, context) {
  const { width, height, depth } = context.boundary;
  const { eaveMaterial, stepMaterial, fenceMaterial } = pickDetailMaterials(context.buildingType);

  const occupied = new Set();
  for (const b of blocks) occupied.add(`${b.x},${b.y},${b.z}`);

  const added = [];
  const eaves = [];
  const steps = [];
  const lights = [];
  const fences = [];

  const tryPlace = (x, y, z, type, category) => {
    const key = `${x},${y},${z}`;
    if (occupied.has(key)) return null;
    const block = { x, y, z, type, category };
    added.push(block);
    occupied.add(key);
    return block;
  };

  /* ---------- 墙体高度与屋顶信息 ---------- */
  const wallHeight = (context.walls && context.walls.wallHeight) != null
    ? context.walls.wallHeight
    : height - 1;
  const eaveY = wallHeight + 1;

  const roofHasOverhang = !!(
    context.roof &&
    context.roof.footprint &&
    context.roof.footprint.xMin === -1 &&
    context.roof.footprint.zMin === -1
  );

  /* ---------- 1. 屋檐补充 ---------- */
  if (!roofHasOverhang) {
    for (let z = 0; z <= depth - 1; z++) {
      const b1 = tryPlace(-1, eaveY, z, eaveMaterial, 'eave');
      if (b1) eaves.push(b1);
      const b2 = tryPlace(width, eaveY, z, eaveMaterial, 'eave');
      if (b2) eaves.push(b2);
    }
    for (let x = 1; x <= width - 2; x++) {
      const b1 = tryPlace(x, eaveY, -1, eaveMaterial, 'eave');
      if (b1) eaves.push(b1);
      const b2 = tryPlace(x, eaveY, depth, eaveMaterial, 'eave');
      if (b2) eaves.push(b2);
    }
  }

  /* ---------- 2. 入户台阶 ---------- */
  const doors = (context.openings && context.openings.doors) || [];
  for (const door of doors) {
    if (door.z === 0 || door.z === depth - 1) {
      const stepZ = door.z === 0 ? -1 : depth;
      for (let dx = -1; dx <= 1; dx++) {
        const b = tryPlace(door.x + dx, 0, stepZ, stepMaterial, 'door_step');
        if (b) steps.push(b);
      }
    } else if (door.x === 0 || door.x === width - 1) {
      const stepX = door.x === 0 ? -1 : width;
      for (let dz = -1; dz <= 1; dz++) {
        const b = tryPlace(stepX, 0, door.z + dz, stepMaterial, 'door_step');
        if (b) steps.push(b);
      }
    }
  }
  if (doors.length === 0) {
    const centerX = Math.round(width / 2);
    for (let dx = -1; dx <= 1; dx++) {
      const b = tryPlace(centerX + dx, 0, -1, stepMaterial, 'default_step');
      if (b) steps.push(b);
    }
  }

  /* ---------- 3. 照明：V2.2 门窗避让 + 室外火把（核心改动） ---------- */
  const rooms = context.rooms || [];
  const stairwells = (context.floors && context.floors.stairwells) || [];

  if (rooms.length > 0) {
    // V2.2 路径：calculateLightingV3 带门窗避让 + 室外门口火把
    const floorLevels = (context.floors && context.floors.levels)
      ? context.floors.levels.map(l => l.y)
      : [];
    const lightingPlan = calculateLightingV3(
      rooms,
      context.boundary,
      context.walls || {},
      stairwells,
      floorLevels,
      context.openings || {},  // 门窗位置（V3 新增参数）
    );
    const result = placeLights(blocks, lightingPlan);
    for (const lb of result.added) {
      added.push(lb);
      occupied.add(`${lb.x},${lb.y},${lb.z}`);
      lights.push(lb);
    }
  } else {
    // 回退路径：与旧 buildDetails 完全一致的四角照明
    const lightY1 = wallHeight - 1;
    const cornerPts = [
      { x: 1, z: 1 },
      { x: width - 2, z: 1 },
      { x: 1, z: depth - 2 },
      { x: width - 2, z: depth - 2 },
    ];
    for (const pt of cornerPts) {
      const b = tryPlace(pt.x, lightY1, pt.z, MATERIALS.common.glowstone, 'light');
      if (b) lights.push(b);
    }
    const hasSecondFloor = height >= SECOND_FLOOR_HEIGHT_THRESHOLD; // [H1] 统一阈值
    if (hasSecondFloor) {
      const secondLightY = height - 2;
      for (const pt of cornerPts) {
        const b = tryPlace(pt.x, secondLightY, pt.z, MATERIALS.common.glowstone, 'light_2f');
        if (b) lights.push(b);
      }
    }
  }

  /* ---------- 4. 楼梯围栏 ---------- */
  for (const sw of stairwells) {
    for (let x = sw.x1; x <= sw.x2; x++) {
      const b = tryPlace(x, 5, sw.z1 - 1, fenceMaterial, 'stair_rail');
      if (b) fences.push(b);
    }
    for (let z = sw.z1; z <= sw.z2; z++) {
      const b = tryPlace(sw.x2 + 1, 5, z, fenceMaterial, 'stair_rail');
      if (b) fences.push(b);
    }
  }

  /* ---------- 5. 门侧栅栏装饰 ---------- */
  for (const door of doors) {
    if (door.z === 0) {
      tryPlace(door.x - 2, 1, 0, fenceMaterial, 'entrance_fence');
      tryPlace(door.x + 2, 1, 0, fenceMaterial, 'entrance_fence');
    }
  }
  if (doors.length === 0) {
    const centerX = Math.round(width / 2);
    tryPlace(centerX - 2, 1, 0, fenceMaterial, 'entrance_fence');
    tryPlace(centerX + 2, 1, 0, fenceMaterial, 'entrance_fence');
  }

  const nextContext = {
    ...context,
    details: {
      eaves,
      steps,
      lights,
      fences,
      eaveY,
      wallHeight,
      roofHasOverhang,
      lightingMode: rooms.length > 0 ? 'per_room_v2_2' : 'legacy_corner',
    },
  };

  return { blocks: [...blocks, ...added], context: nextContext };
}

export { buildDetailsV2 as default };

/* ================ V3：比例锚定细部装饰（追加，不修改上方任何函数） ================ */

/**
 * buildDetailsV3 — 细部装饰 V3：比例锚定版本。
 *
 * 工序与 buildDetailsV2_2 一致（屋檐/入户台阶/照明/楼梯围栏/门侧栅栏），
 * 核心区别是所有竖向尺寸全部从 context.scale 读取，消除 V2_2 中的硬编码：
 *   - 楼梯围栏 Y：V2_2 硬编码 y=5 → V3 改为 scale.floorHeight（二楼楼板之上一格，y=11）；
 *   - 入户台阶：V2_2 仅单级 y=0 → V3 改为多级台阶，级数 = round(doorHeight/4)，
 *     宽度 = doorWidth + 2，从门外地面逐级上升到室内地面；
 *   - 门侧栅栏 Y：V2_2 硬编码 y=1 → V3 改为 scale.thresholdHeight；
 *   - 照明回退路径 Y：V2_2 用 wallHeight-1 / height-2 → V3 用 floorHeight-2 / 2*floorHeight-2。
 *
 * 降级兼容：若 context.scale 不存在（未走 V3 管线），直接委托 buildDetailsV2_2。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks 上一阶段方块数组（不修改）
 * @param {object} context 上下文（须含 context.scale，否则降级到 V2_2）
 * @returns {{blocks: Array, context: object}}
 */
export function buildDetailsV3(blocks, context) {
  // 降级：无比例锚定时回退到 V2_2
  if (!context.scale) {
    return buildDetailsV2_2(blocks, context);
  }

  const scale = context.scale;
  // —— 全部竖向尺寸从 scale 读取（禁止硬编码） ——
  const floorHeight = scale.floorHeight;               // =11（层高）
  const doorHeight = scale.doorHeight;                 // =8（门高）
  const thresholdHeight = scale.thresholdHeight;       // =1（门槛高）
  const stairStepsPerFloor = scale.stairStepsPerFloor; // =11（每层楼梯级数，预留）
  const hasSecondFloor = !!scale.hasSecondFloor;

  const { width, height, depth } = context.boundary;
  const { eaveMaterial, stepMaterial, fenceMaterial } = pickDetailMaterials(context.buildingType);

  const occupied = new Set();
  for (const b of blocks) occupied.add(`${b.x},${b.y},${b.z}`);

  const added = [];
  const eaves = [];
  const steps = [];
  const lights = [];
  const fences = [];

  const tryPlace = (x, y, z, type, category) => {
    const key = `${x},${y},${z}`;
    if (occupied.has(key)) return null;
    const block = { x, y, z, type, category };
    added.push(block);
    occupied.add(key);
    return block;
  };

  /* ---------- 墙体高度与屋顶信息（与 V2_2 一致） ---------- */
  const wallHeight = (context.walls && context.walls.wallHeight) != null
    ? context.walls.wallHeight
    : height - 1;
  const eaveY = wallHeight + 1;

  const roofHasOverhang = !!(
    context.roof &&
    context.roof.footprint &&
    context.roof.footprint.xMin === -1 &&
    context.roof.footprint.zMin === -1
  );

  /* ---------- 1. 屋檐补充（与 V2_2 逻辑一致，eaveY 从 wallHeight 读取） ---------- */
  if (!roofHasOverhang) {
    for (let z = 0; z <= depth - 1; z++) {
      const b1 = tryPlace(-1, eaveY, z, eaveMaterial, 'eave');
      if (b1) eaves.push(b1);
      const b2 = tryPlace(width, eaveY, z, eaveMaterial, 'eave');
      if (b2) eaves.push(b2);
    }
    for (let x = 1; x <= width - 2; x++) {
      const b1 = tryPlace(x, eaveY, -1, eaveMaterial, 'eave');
      if (b1) eaves.push(b1);
      const b2 = tryPlace(x, eaveY, depth, eaveMaterial, 'eave');
      if (b2) eaves.push(b2);
    }
  }

  /* ---------- 2. 入户台阶（V3：多级比例锚定台阶） ---------- */
  // 地基在 y=-1，室内地面在 y=0。从门外地面逐级上升到门口：
  //   近门口一级在 y=0（门槛），向远离建筑方向每级降 1 格、进深 1 格。
  const doors = (context.openings && context.openings.doors) || [];
  const stepCount = Math.max(1, Math.round(doorHeight / 4)); // 门高8 → 2级
  const stepWidth = scale.doorWidth + 2;                    // 门宽两侧各延伸1格
  const stepHalf = Math.floor(stepWidth / 2);

  // 在给定固定轴位置铺一行 stepWidth 格台阶面（category 用于区分 door_step/default_step）
  const placeStepRow = (anchorX, anchorZ, fixedX, fixedZ, yPos, category) => {
    if (fixedX != null) {
      // 东西墙门：台阶面沿 z 方向铺开，以 door.z 为中心
      for (let dz = 0; dz < stepWidth; dz++) {
        const zPos = anchorZ - stepHalf + dz;
        const b = tryPlace(fixedX, yPos, zPos, stepMaterial, category);
        if (b) steps.push(b);
      }
    } else {
      // 南北墙门：台阶面沿 x 方向铺开，以 door.x 为中心
      for (let dx = 0; dx < stepWidth; dx++) {
        const xPos = anchorX - stepHalf + dx;
        const b = tryPlace(xPos, yPos, fixedZ, stepMaterial, category);
        if (b) steps.push(b);
      }
    }
  };

  for (const door of doors) {
    if (door.z === 0 || door.z === depth - 1) {
      // 南墙(z=0)：门外在 z=-1，向更负方向延伸；北墙(z=depth-1)：门外在 z=depth，向更正方向延伸
      const baseZ = door.z === 0 ? -1 : depth;
      const away = door.z === 0 ? -1 : 1;
      for (let i = 0; i < stepCount; i++) {
        const zPos = baseZ + away * i;
        const yPos = -i; // 近门 i=0 在 y=0，逐级下降到门外地面
        placeStepRow(door.x, null, null, zPos, yPos, 'door_step');
      }
    } else if (door.x === 0 || door.x === width - 1) {
      const baseX = door.x === 0 ? -1 : width;
      const away = door.x === 0 ? -1 : 1;
      for (let i = 0; i < stepCount; i++) {
        const xPos = baseX + away * i;
        const yPos = -i;
        placeStepRow(null, door.z, xPos, null, yPos, 'door_step');
      }
    }
  }

  // 无门时：南墙中间默认多级台阶
  if (doors.length === 0) {
    const centerX = Math.round(width / 2);
    for (let i = 0; i < stepCount; i++) {
      const zPos = -1 - i;
      const yPos = -i;
      placeStepRow(centerX, null, null, zPos, yPos, 'default_step');
    }
  }

  /* ---------- 3. 照明：calculateLightingV3（与 V2_2 一致），回退 Y 从 scale 推导 ---------- */
  const rooms = context.rooms || [];
  const stairwells = (context.floors && context.floors.stairwells) || [];

  if (rooms.length > 0) {
    // V3 路径：calculateLightingV3（门窗避让 + 室外门口火把）
    const floorLevels = (context.floors && context.floors.levels)
      ? context.floors.levels.map(l => l.y)
      : [];
    const lightingPlan = calculateLightingV3(
      rooms,
      context.boundary,
      context.walls || {},
      stairwells,
      floorLevels,
      context.openings || {},
    );
    const result = placeLights(blocks, lightingPlan);
    for (const lb of result.added) {
      added.push(lb);
      occupied.add(`${lb.x},${lb.y},${lb.z}`);
      lights.push(lb);
    }
  } else {
    // 回退路径：四角照明，Y 从 scale 推导（近天花板）
    const lightY1 = floorHeight - 2;              // 一楼近天花板
    const cornerPts = [
      { x: 1, z: 1 },
      { x: width - 2, z: 1 },
      { x: 1, z: depth - 2 },
      { x: width - 2, z: depth - 2 },
    ];
    for (const pt of cornerPts) {
      const b = tryPlace(pt.x, lightY1, pt.z, MATERIALS.common.glowstone, 'light');
      if (b) lights.push(b);
    }
    if (hasSecondFloor) {
      const secondLightY = 2 * floorHeight - 2;  // 二楼近天花板
      for (const pt of cornerPts) {
        const b = tryPlace(pt.x, secondLightY, pt.z, MATERIALS.common.glowstone, 'light_2f');
        if (b) lights.push(b);
      }
    }
  }

  /* ---------- 4. 楼梯围栏（V3：围栏 Y = floorHeight + 1，二楼楼板之上一格，1格高） ---------- */
  const stairRailY = floorHeight + 1;  // [V3-fix] 原为 floorHeight，与二楼楼板同层导致碰撞
  for (const sw of stairwells) {
    for (let x = sw.x1; x <= sw.x2; x++) {
      const b = tryPlace(x, stairRailY, sw.z1 - 1, fenceMaterial, 'stair_rail');
      if (b) fences.push(b);
    }
    for (let z = sw.z1; z <= sw.z2; z++) {
      const b = tryPlace(sw.x2 + 1, stairRailY, z, fenceMaterial, 'stair_rail');
      if (b) fences.push(b);
    }
  }

  /* ---------- 5. 门侧栅栏（V3：栅栏 Y = thresholdHeight，1格高装饰） ---------- */
  for (const door of doors) {
    if (door.z === 0) {
      tryPlace(door.x - 2, thresholdHeight, 0, fenceMaterial, 'entrance_fence');
      tryPlace(door.x + 2, thresholdHeight, 0, fenceMaterial, 'entrance_fence');
    }
  }
  if (doors.length === 0) {
    const centerX = Math.round(width / 2);
    tryPlace(centerX - 2, thresholdHeight, 0, fenceMaterial, 'entrance_fence');
    tryPlace(centerX + 2, thresholdHeight, 0, fenceMaterial, 'entrance_fence');
  }

  const nextContext = {
    ...context,
    details: {
      eaves,
      steps,
      lights,
      fences,
      eaveY,
      wallHeight,
      roofHasOverhang,
      lightingMode: rooms.length > 0 ? 'per_room_v3' : 'legacy_corner_v3',
      scaleSource: 'V3',
    },
  };

  return { blocks: [...blocks, ...added], context: nextContext };
}
