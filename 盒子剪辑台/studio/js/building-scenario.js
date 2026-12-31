/**
 * js/building-scenario.js — L1 情景判定模块
 *
 * 纯算法：intent + worldState → scenario
 *
 * 坐标系约定（Minecraft 惯例）：
 *   X+ = 东，X- = 西
 *   Z+ = 南，Z- = 北
 *   Y  = 竖直方向（本模块不直接处理 Y，仅透传 groundY）
 *
 * orientation 约定：
 *   入口/正面朝向观察者，orientation 描述"进入建筑时所面向的方向"，
 *   即从观察者指向建筑中心的方向。
 *   例：观察者在建筑东侧 → 从东向西进入建筑 → orientation = 'west'。
 *
 * 所有函数均为纯函数：相同输入返回相同输出，无副作用，无 I/O，无随机性。
 */

/** 默认建筑 footprint（当 intent/options 未指定尺寸时使用） */
export const DEFAULT_BUILDING_SIZE = { width: 10, depth: 10 };
/** 默认最小间距（格） */
export const DEFAULT_MIN_DISTANCE = 4;
/** 默认地面 Y */
export const DEFAULT_GROUND_Y = 14;
/** 地基扩展倍数（3x3 = 9 倍面积） */
export const EXPANSION_FACTOR = 3;
/** 螺旋搜索最大圈数 */
export const MAX_SPIRAL_RADIUS = 8;

/**
 * 8 方向单位向量（顺序与螺旋搜索一致）
 * 索引对应 0=N, 1=NE, 2=E, 3=SE, 4=S, 5=SW, 6=W, 7=NW
 */
const SPIRAL_DIRECTIONS = [
  { dx: 0, dz: -1 }, // N
  { dx: 1, dz: -1 }, // NE
  { dx: 1, dz: 0 },  // E
  { dx: 1, dz: 1 },  // SE
  { dx: 0, dz: 1 },  // S
  { dx: -1, dz: 1 }, // SW
  { dx: -1, dz: 0 }, // W
  { dx: -1, dz: -1 },// NW
];

/**
 * 判定入口朝向。
 *
 * 计算观察者相对于建筑中心的方位，入口面朝向观察者。
 * orientation = 从观察者指向建筑中心的方向（进入时面朝的方向）。
 *
 * @param {{x:number,z:number}} observerPos 观察者/相机位置
 * @param {{x:number,z:number}} buildingCenter 建筑中心
 * @returns {'north'|'south'|'east'|'west'} 入口朝向
 */
export function computeOrientation(observerPos, buildingCenter) {
  if (!observerPos || !buildingCenter) return 'south';

  // 从观察者指向建筑中心的向量
  const dx = buildingCenter.x - observerPos.x;
  const dz = buildingCenter.z - observerPos.z;

  const ax = Math.abs(dx);
  const az = Math.abs(dz);

  // 退化情形（观察者与建筑中心重合）—— 默认朝南
  if (ax < 1e-6 && az < 1e-6) return 'south';

  // 取主导轴向：东西向分量占优 → 东/西；南北向分量占优 → 南/北
  if (ax >= az) {
    return dx > 0 ? 'east' : 'west';
  } else {
    return dz > 0 ? 'south' : 'north';
  }
}

/**
 * 两个 AABB 在 XZ 平面的分离间隙。
 * gap 为正表示两盒在该轴上的空隙格数；为负表示重叠格数。
 *
 * @returns {{gapX:number, gapZ:number}}
 */
function axisGap(c1, s1, c2, s2) {
  return {
    gapX: Math.abs(c1.x - c2.x) - (s1.width / 2) - (s2.width / 2),
    gapZ: Math.abs(c1.z - c2.z) - (s1.depth / 2) - (s2.depth / 2),
  };
}

/**
 * 碰撞检测（XZ 平面 AABB + 最小间距）。
 *
 * @param {{x:number,z:number}} proposedCenter 拟建建筑中心
 * @param {{width:number,depth:number}} buildingSize 拟建建筑尺寸
 * @param {Array<{x:number,z:number,width:number,depth:number}>} existingBuildings 已有建筑列表
 * @param {number} [minDistance=4] 最小间距（格）
 * @returns {{collides:boolean, nearestBuilding:object|null, distance:number, gapX:number, gapZ:number}}
 *   collides: 与任何已有建筑的间距小于 minDistance（含重叠）
 *   nearestBuilding: 距离最近的已有建筑（按边到边距离）
 *   distance: 与 nearestBuilding 的边到边距离（重叠时为 0）
 */
export function checkCollision(proposedCenter, buildingSize, existingBuildings, minDistance = DEFAULT_MIN_DISTANCE) {
  const empty = { collides: false, nearestBuilding: null, distance: Infinity, gapX: 0, gapZ: 0 };
  if (!Array.isArray(existingBuildings) || existingBuildings.length === 0) return empty;

  let collides = false;
  let nearestBuilding = null;
  let nearestDistance = Infinity;
  let nearestGapX = 0;
  let nearestGapZ = 0;

  for (const ex of existingBuildings) {
    const size = { width: ex.width, depth: ex.depth };
    const { gapX, gapZ } = axisGap(proposedCenter, buildingSize, ex, size);

    // 在两个轴向上都不足 minDistance → 视为碰撞（间距过近）
    const thisCollides = gapX < minDistance && gapZ < minDistance;
    if (thisCollides) collides = true;

    // 边到边距离：两轴间隙取正，再欧氏合成
    const dist = Math.sqrt(Math.max(0, gapX) ** 2 + Math.max(0, gapZ) ** 2);
    if (dist < nearestDistance) {
      nearestDistance = dist;
      nearestBuilding = ex;
      nearestGapX = gapX;
      nearestGapZ = gapZ;
    }
  }

  return {
    collides,
    nearestBuilding,
    distance: nearestBuilding ? nearestDistance : Infinity,
    gapX: nearestGapX,
    gapZ: nearestGapZ,
  };
}

/**
 * 在初始位置周围做螺旋（方形环）搜索，找到第一个不碰撞的位置。
 *
 * @param {{x:number,z:number}} origin 初始位置（影棚原点）
 * @param {{width:number,depth:number}} buildingSize
 * @param {Array} existingBuildings
 * @param {number} minDistance
 * @returns {{x:number,z:number}, found:boolean}
 */
function spiralSearch(origin, buildingSize, existingBuildings, minDistance) {
  const step = Math.max(buildingSize.width, buildingSize.depth) + minDistance;

  for (let r = 1; r <= MAX_SPIRAL_RADIUS; r++) {
    for (const dir of SPIRAL_DIRECTIONS) {
      const candidate = {
        x: origin.x + dir.dx * r * step,
        z: origin.z + dir.dz * r * step,
      };
      const { collides } = checkCollision(candidate, buildingSize, existingBuildings, minDistance);
      if (!collides) {
        return { position: candidate, found: true };
      }
    }
  }
  return { position: { x: origin.x, z: origin.z }, found: false };
}

/**
 * 主函数：根据 intent + worldState 计算放置位置与朝向。
 *
 * @param {object} intent 意图对象（本模块仅读取尺寸相关字段，不强制结构）
 * @param {object} worldState 世界状态
 * @param {object} [options]
 * @param {{width:number,depth:number}} [options.buildingSize] 覆盖默认 footprint
 * @param {number} [options.minDistance] 覆盖默认最小间距
 * @param {{x:number,z:number}} [options.origin] 覆盖默认影棚原点 (0,0)
 * @returns {object} scenario 中间对象（footprintXZ / orientation / collisionAvoid）
 */
export function findPlacement(intent, worldState, options = {}) {
  const ws = worldState || {};
  const groundY = typeof ws.groundY === 'number' ? ws.groundY : DEFAULT_GROUND_Y;

  const buildingSize = options.buildingSize || intent?.size || DEFAULT_BUILDING_SIZE;
  const minDistance = options.minDistance ?? DEFAULT_MIN_DISTANCE;
  const origin = options.origin || { x: 0, z: 0 };

  // 初始 footprint 即影棚原点
  let footprintXZ = { x: origin.x, z: origin.z };
  let collisionAvoid = false;

  const existingBuildings = Array.isArray(ws.existingBuildings) ? ws.existingBuildings : [];

  // 朝向：观察者存在 → 朝向观察者；否则默认 south
  const orientation = computeOrientation(ws.observerPos, footprintXZ);

  // 碰撞检测与螺旋避让
  if (existingBuildings.length > 0) {
    const initial = checkCollision(footprintXZ, buildingSize, existingBuildings, minDistance);
    if (initial.collides) {
      const result = spiralSearch(footprintXZ, buildingSize, existingBuildings, minDistance);
      footprintXZ = result.position;
      collisionAvoid = result.found;
    }
  }

  return {
    groundY,
    footprintXZ,
    orientation,
    expansionFactor: EXPANSION_FACTOR,
    collisionAvoid,
    buildingSize,
    minDistance,
  };
}

/**
 * 对外主入口：返回完整 scenario 对象（契约字段）。
 *
 * @param {object} intent
 * @param {object} worldState
 * @param {object} [options]
 * @returns {{
 *   groundY:number,
 *   footprintXZ:{x:number,z:number},
 *   orientation:'north'|'south'|'east'|'west',
 *   expansionFactor:number,
 *   collisionAvoid:boolean
 * }}
 */
export function computeScenario(intent, worldState, options = {}) {
  const placement = findPlacement(intent, worldState, options);
  return {
    groundY: placement.groundY,
    footprintXZ: placement.footprintXZ,
    orientation: placement.orientation,
    expansionFactor: placement.expansionFactor,
    collisionAvoid: placement.collisionAvoid,
  };
}
