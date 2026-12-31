/**
 * stair-layout-v3.js — V3 比例锚定自适应楼梯布局算法
 *
 * 核心问题：V3 比例锚定后 stairStepsPerFloor=11（每级升1格），直跑楼梯需要
 * 楼梯井 2 格 + 跑道 10 格 = 12 格深度。但标准建筑 depth=12 时内部 z 仅
 * [1..10]，直跑楼梯放不下，导致 pickStairwellV3 返回 null——有二楼但
 * 没有楼梯，二楼无法到达。
 *
 * 本模块提供三种布局策略（按优先级尝试）：
 *   策略 A：直跑楼梯（straight）— 与 pickStairwellV3 一致，建筑深度足够时使用
 *   策略 B：L 型转弯楼梯（L）— 第一段沿 z 走半程，转弯 90° 沿 x 走完剩余
 *   策略 C：U 型转弯楼梯（U）— 两段平行沿 z，中间隔 1 格走廊，适用于极窄建筑
 *
 * 约束：
 *   - 所有台阶在建筑内部 [1,width-2] × [1,depth-2]
 *   - 避开内墙方块
 *   - 总级数 = scale.stairStepsPerFloor（比例锚定不降级）
 *   - 纯函数，零副作用，可独立测试
 *
 * 使用方式：
 *   import { planStairLayoutV3 } from './stair-layout-v3.js?v=202612292140';
 *   const layout = planStairLayoutV3(boundary, interiorWalls, scale);
 *   // layout 为 null 或 { stairwell, segments, totalSteps, layoutType }
 */

/* ================ 数据结构说明 ================ */

/**
 * @typedef {Object} Stairwell
 * @property {number} x1 - 楼梯井西边界（含）
 * @property {number} z1 - 楼梯井南边界（含）
 * @property {number} x2 - 楼梯井东边界（含）
 * @property {number} z2 - 楼梯井北边界（含）
 */

/**
 * @typedef {Object} Segment
 * @property {string} direction - '+z' | '-z' | '+x' | '-x'
 * @property {number} startX - 段起始 x
 * @property {number} startZ - 段起始 z
 * @property {number} length - 该段台阶数
 * @property {number} width - 垂直方向宽度（格数，1 或 2）
 * @property {number} fromY - 起始 Y（含）
 * @property {number} toY - 结束 Y（含）
 */

/**
 * @typedef {Object} StairLayout
 * @property {Stairwell} stairwell - 楼梯井 2×2 洞口
 * @property {Segment[]} segments - 台阶段数组
 * @property {number} totalSteps - 总台阶数（= stairStepsPerFloor）
 * @property {string} layoutType - 'straight' | 'L' | 'U'
 */

/* ================ 几何辅助函数 ================ */

/**
 * pointInFootprint — 判断 (x, z) 是否落在某段台阶的水平投影内。
 * 不考虑 Y，仅检查 x/z 范围。
 *
 * @param {number} x
 * @param {number} z
 * @param {Segment} seg
 * @returns {boolean}
 */
function pointInSegmentFootprint(x, z, seg) {
  for (let w = 0; w < seg.width; w++) {
    for (let i = 0; i < seg.length; i++) {
      let px, pz;
      switch (seg.direction) {
        case '+z': px = seg.startX + w; pz = seg.startZ + i; break;
        case '-z': px = seg.startX + w; pz = seg.startZ - i; break;
        case '+x': px = seg.startX + i; pz = seg.startZ + w; break;
        case '-x': px = seg.startX - i; pz = seg.startZ + w; break;
        default: return false;
      }
      if (px === x && pz === z) return true;
    }
  }
  return false;
}

/**
 * segmentBounds — 计算某段台阶的 x/z 极值范围。
 *
 * @param {Segment} seg
 * @returns {{xMin:number, xMax:number, zMin:number, zMax:number}}
 */
function segmentBounds(seg) {
  let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
  for (let w = 0; w < seg.width; w++) {
    for (let i = 0; i < seg.length; i++) {
      let px, pz;
      switch (seg.direction) {
        case '+z': px = seg.startX + w; pz = seg.startZ + i; break;
        case '-z': px = seg.startX + w; pz = seg.startZ - i; break;
        case '+x': px = seg.startX + i; pz = seg.startZ + w; break;
        case '-x': px = seg.startX - i; pz = seg.startZ + w; break;
        default: continue;
      }
      xMin = Math.min(xMin, px); xMax = Math.max(xMax, px);
      zMin = Math.min(zMin, pz); zMax = Math.max(zMax, pz);
    }
  }
  return { xMin, xMax, zMin, zMax };
}

/**
 * scoreConflicts — 计算楼梯井 + 所有台阶段内的内墙方块数（越小越好）。
 *
 * @param {Stairwell} stairwell
 * @param {Segment[]} segments
 * @param {Array<{x:number,y:number,z:number}>} interiorWalls
 * @returns {number} 冲突分数
 */
function scoreConflicts(stairwell, segments, interiorWalls) {
  let score = 0;
  for (const w of interiorWalls) {
    // 检查是否在楼梯井内
    if (w.x >= stairwell.x1 && w.x <= stairwell.x2 &&
        w.z >= stairwell.z1 && w.z <= stairwell.z2) {
      score++;
      continue;
    }
    // 检查是否在某段台阶内
    for (const seg of segments) {
      if (pointInSegmentFootprint(w.x, w.z, seg)) {
        score++;
        break;
      }
    }
  }
  return score;
}

/**
 * isWithinInterior — 检查楼梯井 + 所有台阶是否在建筑内部。
 *
 * @param {Stairwell} stairwell
 * @param {Segment[]} segments
 * @param {number} ix1 - 内部 x 下界（=1）
 * @param {number} ix2 - 内部 x 上界（=width-2）
 * @param {number} iz1 - 内部 z 下界（=1）
 * @param {number} iz2 - 内部 z 上界（=depth-2）
 * @returns {boolean}
 */
function isLayoutValid(stairwell, segments, ix1, ix2, iz1, iz2) {
  // 楼梯井
  if (stairwell.x1 < ix1 || stairwell.z1 < iz1 ||
      stairwell.x2 > ix2 || stairwell.z2 > iz2) return false;
  // 各段
  for (const seg of segments) {
    const b = segmentBounds(seg);
    if (b.xMin < ix1 || b.xMax > ix2 || b.zMin < iz1 || b.zMax > iz2) return false;
  }
  return true;
}

/* ================ 策略 A：直跑楼梯 ================ */

/**
 * tryStraightRun — 尝试直跑楼梯布局。
 *
 * 与 pickStairwellV3 相同的 4 个角落候选，台阶沿 z 方向直跑。
 * 仅当建筑深度足够容纳 stepRunCount 级跑道时成功。
 *
 * @param {number} width
 * @param {number} depth
 * @param {Array} interiorWalls
 * @param {number} stairStepsPerFloor
 * @param {number} ix1, ix2, iz1, iz2 - 内部边界
 * @returns {StairLayout | null}
 */
function tryStraightRun(width, depth, interiorWalls, stairStepsPerFloor, ix1, ix2, iz1, iz2) {
  const stepRunCount = stairStepsPerFloor - 1;

  // 4 个角落候选（与 pickStairwellV3 一致）
  const corners = [
    // SE: hole x:width-3..width-2, z:1..2, 台阶 +z
    { x1: width - 3, z1: 1, x2: width - 2, z2: 2, stepZ0: 3, dirZ: 1 },
    // SW: hole x:1..2, z:1..2, 台阶 +z
    { x1: 1, z1: 1, x2: 2, z2: 2, stepZ0: 3, dirZ: 1 },
    // NE: hole x:width-3..width-2, z:depth-3..depth-2, 台阶 -z
    { x1: width - 3, z1: depth - 3, x2: width - 2, z2: depth - 2, stepZ0: depth - 4, dirZ: -1 },
    // NW: hole x:1..2, z:depth-3..depth-2, 台阶 -z
    { x1: 1, z1: depth - 3, x2: 2, z2: depth - 2, stepZ0: depth - 4, dirZ: -1 },
  ];

  let best = null;
  let bestScore = Infinity;

  for (const c of corners) {
    const stairwell = { x1: c.x1, z1: c.z1, x2: c.x2, z2: c.z2 };
    const direction = c.dirZ === 1 ? '+z' : '-z';
    const seg = {
      direction,
      startX: c.x1,
      startZ: c.stepZ0,
      length: stairStepsPerFloor,
      width: 2,
      fromY: 0,
      toY: stairStepsPerFloor - 1,
    };

    if (!isLayoutValid(stairwell, [seg], ix1, ix2, iz1, iz2)) continue;

    const score = scoreConflicts(stairwell, [seg], interiorWalls);
    if (score < bestScore) {
      bestScore = score;
      best = { stairwell, segments: [seg], totalSteps: stairStepsPerFloor, layoutType: 'straight' };
    }
  }

  return best;
}

/* ================ 策略 B：L 型转弯楼梯 ================ */

/**
 * tryLShape — 尝试 L 型转弯楼梯布局。
 *
 * 楼梯井 2×2 在角落。第一段沿 z 方向走 ceil(n/2) 级，转弯 90° 后
 * 第二段沿 x 方向走 floor(n/2) 级。第二段宽度为 1（仅转弯通道一格宽），
 * 以最小化深度需求。
 *
 * @returns {StairLayout | null}
 */
function tryLShape(width, depth, interiorWalls, stairStepsPerFloor, ix1, ix2, iz1, iz2) {
  const n1 = Math.ceil(stairStepsPerFloor / 2);  // 第一段级数
  const n2 = stairStepsPerFloor - n1;              // 第二段级数

  // 4 个角落的 L 型配置
  // 每个配置：楼梯井 + 第一段（沿 z）+ 第二段（沿 x，转入室内）
  const candidates = [];

  // SW 角：x:1..2, z:1..2，段1 +z，段2 +x
  {
    const stairwell = { x1: 1, z1: 1, x2: 2, z2: 2 };
    const seg1 = { direction: '+z', startX: 1, startZ: 3, length: n1, width: 2, fromY: 0, toY: n1 - 1 };
    const turnZ = 3 + n1 - 1; // 第一段末级 z
    const seg2 = { direction: '+x', startX: 3, startZ: turnZ, length: n2, width: 1, fromY: n1, toY: stairStepsPerFloor - 1 };
    candidates.push({ stairwell, segments: [seg1, seg2] });
  }

  // SE 角：x:width-3..width-2, z:1..2，段1 +z，段2 -x
  {
    const stairwell = { x1: width - 3, z1: 1, x2: width - 2, z2: 2 };
    const seg1 = { direction: '+z', startX: width - 3, startZ: 3, length: n1, width: 2, fromY: 0, toY: n1 - 1 };
    const turnZ = 3 + n1 - 1;
    const seg2 = { direction: '-x', startX: width - 4, startZ: turnZ, length: n2, width: 1, fromY: n1, toY: stairStepsPerFloor - 1 };
    candidates.push({ stairwell, segments: [seg1, seg2] });
  }

  // NW 角：x:1..2, z:depth-3..depth-2，段1 -z，段2 +x
  {
    const stairwell = { x1: 1, z1: depth - 3, x2: 2, z2: depth - 2 };
    const seg1 = { direction: '-z', startX: 1, startZ: depth - 4, length: n1, width: 2, fromY: 0, toY: n1 - 1 };
    const turnZ = depth - 4 - (n1 - 1); // 第一段末级 z
    const seg2 = { direction: '+x', startX: 3, startZ: turnZ, length: n2, width: 1, fromY: n1, toY: stairStepsPerFloor - 1 };
    candidates.push({ stairwell, segments: [seg1, seg2] });
  }

  // NE 角：x:width-3..width-2, z:depth-3..depth-2，段1 -z，段2 -x
  {
    const stairwell = { x1: width - 3, z1: depth - 3, x2: width - 2, z2: depth - 2 };
    const seg1 = { direction: '-z', startX: width - 3, startZ: depth - 4, length: n1, width: 2, fromY: 0, toY: n1 - 1 };
    const turnZ = depth - 4 - (n1 - 1);
    const seg2 = { direction: '-x', startX: width - 4, startZ: turnZ, length: n2, width: 1, fromY: n1, toY: stairStepsPerFloor - 1 };
    candidates.push({ stairwell, segments: [seg1, seg2] });
  }

  let best = null;
  let bestScore = Infinity;

  for (const c of candidates) {
    if (!isLayoutValid(c.stairwell, c.segments, ix1, ix2, iz1, iz2)) continue;
    const score = scoreConflicts(c.stairwell, c.segments, interiorWalls);
    if (score < bestScore) {
      bestScore = score;
      best = { stairwell: c.stairwell, segments: c.segments, totalSteps: stairStepsPerFloor, layoutType: 'L' };
    }
  }

  return best;
}

/* ================ 策略 C：U 型转弯楼梯 ================ */

/**
 * tryUShape — 尝试 U 型（折返）楼梯布局。
 *
 * 两段平行沿 z 方向，中间隔 1 格走廊。第一段 +z 走半程，
 * 折返后第二段 -z 走完剩余。两段均为 2 格宽。
 * 适用于 L 型也放不下的极窄建筑（宽度足够但深度不足）。
 *
 * @returns {StairLayout | null}
 */
function tryUShape(width, depth, interiorWalls, stairStepsPerFloor, ix1, ix2, iz1, iz2) {
  const n1 = Math.ceil(stairStepsPerFloor / 2);
  const n2 = stairStepsPerFloor - n1;

  const candidates = [];

  // SW 角：段1 +z (x:1..2)，段2 -z (x:4..5)，中间 x=3 走廊
  {
    const stairwell = { x1: 1, z1: 1, x2: 2, z2: 2 };
    const seg1 = { direction: '+z', startX: 1, startZ: 3, length: n1, width: 2, fromY: 0, toY: n1 - 1 };
    const turnZ = 3 + n1 - 1;
    const seg2 = { direction: '-z', startX: 4, startZ: turnZ, length: n2, width: 2, fromY: n1, toY: stairStepsPerFloor - 1 };
    candidates.push({ stairwell, segments: [seg1, seg2] });
  }

  // SE 角：段1 +z (x:width-3..width-2)，段2 -z (x:width-6..width-5)，中间走廊
  {
    const stairwell = { x1: width - 3, z1: 1, x2: width - 2, z2: 2 };
    const seg1 = { direction: '+z', startX: width - 3, startZ: 3, length: n1, width: 2, fromY: 0, toY: n1 - 1 };
    const turnZ = 3 + n1 - 1;
    const seg2 = { direction: '-z', startX: width - 6, startZ: turnZ, length: n2, width: 2, fromY: n1, toY: stairStepsPerFloor - 1 };
    candidates.push({ stairwell, segments: [seg1, seg2] });
  }

  // NW 角
  {
    const stairwell = { x1: 1, z1: depth - 3, x2: 2, z2: depth - 2 };
    const seg1 = { direction: '-z', startX: 1, startZ: depth - 4, length: n1, width: 2, fromY: 0, toY: n1 - 1 };
    const turnZ = depth - 4 - (n1 - 1);
    const seg2 = { direction: '+z', startX: 4, startZ: turnZ - (n2 - 1), length: n2, width: 2, fromY: n1, toY: stairStepsPerFloor - 1 };
    // 注意：NW U 型第二段 +z，从 turnZ-(n2-1) 走到 turnZ
    candidates.push({ stairwell, segments: [seg1, seg2] });
  }

  // NE 角
  {
    const stairwell = { x1: width - 3, z1: depth - 3, x2: width - 2, z2: depth - 2 };
    const seg1 = { direction: '-z', startX: width - 3, startZ: depth - 4, length: n1, width: 2, fromY: 0, toY: n1 - 1 };
    const turnZ = depth - 4 - (n1 - 1);
    const seg2 = { direction: '+z', startX: width - 6, startZ: turnZ - (n2 - 1), length: n2, width: 2, fromY: n1, toY: stairStepsPerFloor - 1 };
    candidates.push({ stairwell, segments: [seg1, seg2] });
  }

  let best = null;
  let bestScore = Infinity;

  for (const c of candidates) {
    if (!isLayoutValid(c.stairwell, c.segments, ix1, ix2, iz1, iz2)) continue;
    const score = scoreConflicts(c.stairwell, c.segments, interiorWalls);
    if (score < bestScore) {
      bestScore = score;
      best = { stairwell: c.stairwell, segments: c.segments, totalSteps: stairStepsPerFloor, layoutType: 'U' };
    }
  }

  return best;
}

/* ================ 主入口 ================ */

/**
 * planStairLayoutV3 — 自适应楼梯布局主入口。
 *
 * 按优先级尝试三种策略：
 *   A. 直跑楼梯（建筑深度足够时首选）
 *   B. L 型转弯楼梯（直跑放不下时）
 *   C. U 型折返楼梯（L 型也放不下时）
 *
 * 三种都失败时返回 null（不勉强建出墙楼梯）。
 *
 * @param {object} boundary - { width, height, depth }
 * @param {Array<{x:number,y:number,z:number}>} interiorWalls - 内墙方块列表
 * @param {object} scale - scale-anchor.js computeScale 的返回值
 * @returns {StairLayout | null}
 */
export function planStairLayoutV3(boundary, interiorWalls, scale) {
  const { width, depth } = boundary;
  const walls = interiorWalls || [];
  const stairStepsPerFloor = scale.stairStepsPerFloor;

  // 内部边界（外墙不铺楼板，楼梯必须在内部）
  const ix1 = 1, ix2 = width - 2;
  const iz1 = 1, iz2 = depth - 2;

  // 内部空间太小，直接放弃
  if (ix2 < ix1 || iz2 < iz1) return null;

  // 策略 A：直跑
  const straight = tryStraightRun(width, depth, walls, stairStepsPerFloor, ix1, ix2, iz1, iz2);
  if (straight) return straight;

  // 策略 B：L 型
  const lShape = tryLShape(width, depth, walls, stairStepsPerFloor, ix1, ix2, iz1, iz2);
  if (lShape) return lShape;

  // 策略 C：U 型
  const uShape = tryUShape(width, depth, walls, stairStepsPerFloor, ix1, ix2, iz1, iz2);
  if (uShape) return uShape;

  return null;
}

/**
 * getStepBlocks — 从布局对象展开所有台阶方块坐标（不含材质）。
 * 供 buildFloorsV3 铺设楼梯时使用，也供单元测试验证。
 *
 * @param {StairLayout} layout
 * @returns {Array<{x:number,y:number,z:number}>}
 */
export function getStepBlocks(layout) {
  const blocks = [];
  for (const seg of layout.segments) {
    for (let i = 0; i < seg.length; i++) {
      const y = seg.fromY + i;
      for (let w = 0; w < seg.width; w++) {
        let x, z;
        switch (seg.direction) {
          case '+z': x = seg.startX + w; z = seg.startZ + i; break;
          case '-z': x = seg.startX + w; z = seg.startZ - i; break;
          case '+x': x = seg.startX + i; z = seg.startZ + w; break;
          case '-x': x = seg.startX - i; z = seg.startZ + w; break;
          default: continue;
        }
        blocks.push({ x, y, z });
      }
    }
  }
  return blocks;
}

export default { planStairLayoutV3, getStepBlocks };
