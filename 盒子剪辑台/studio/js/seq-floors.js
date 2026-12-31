/**
 * seq-floors.js — 顺序构建管线 · 第 3 阶段：楼板与楼梯
 *
 * 本文件属于顺序构建管线的第 3 阶段。
 * 纯函数实现，ESM 模块，方块格式统一为 {x, y, z, type}（type 为字符串）。
 *
 * 工序语义（深化版）：墙体框架立起后铺楼面板：
 *   1. 一楼楼板 y=0：覆盖建筑内部 x:1..width-2，z:1..depth-2（planks），
 *      外墙位置不铺（已是防潮层/墙体）；
 *   2. 二楼楼板 y=4（仅当 boundary.height >= SECOND_FLOOR_HEIGHT_THRESHOLD，见 building-constants.js）：范围同一楼楼板；
 *   3. 楼梯井：二楼存在时，在内部角落留 2x2 洞口（一、二楼楼板都不铺方块），
 *      位置自适应避开 context.walls.interior 内墙；
 *   4. 楼梯：楼梯井旁建真阶梯（oak_stairs），沿 z 方向逐级上升
 *      （与内墙平行，避免与内墙冲突），y=0 升到 y=3，接入二楼楼板；
 *      台阶所占位置从一楼楼板中排除（不铺 planks，改铺 stairs）。
 *
 * 去重：本阶段跳过上一阶段已占用的位置（如 y=4 的 oak_log 横梁）。
 */

// [H1] 二楼阈值统一：从 building-constants.js 引入（追加）
import { SECOND_FLOOR_HEIGHT_THRESHOLD } from './building-constants.js?v=202612292140';
// [H6] 材料集中化：从 material-profiles.js 引入集中材料表（追加）
import { MATERIALS } from './material-profiles.js?v=202612292140';
// [V3-adaptive] 自适应楼梯布局算法（L 型 / U 型），从独立模块引入（追加）
import { planStairLayoutV3, getStepBlocks } from './stair-layout-v3.js?v=202612292140';

/**
 * 在候选角落中挑一个冲突最少的楼梯井位置。
 * hole 为 2x2 矩形（x: x1..x2, z: z1..z2）；台阶沿 z 方向走：
 * step k 的 x 落在 hole.x1..x2，z = stepZ0 + k*dirZ，y = k。
 *
 * @param {object} boundary {width, height, depth}
 * @param {Array<{x:number,y:number,z:number}>} interiorWalls 内墙方块列表
 * @returns {{x1:number,z1:number,x2:number,z2:number,stepZ0:number,dirZ:number} | null}
 */
function pickStairwell(boundary, interiorWalls) {
  const { width, depth } = boundary;
  const candidates = [
    // 东南角：hole x:width-3..width-2, z:1..2，台阶向 +z 走（z:3..6）
    { x1: width - 3, z1: 1, x2: width - 2, z2: 2, stepZ0: 3, dirZ: 1 },
    // 西南角：hole x:1..2, z:1..2，台阶向 +z 走
    { x1: 1, z1: 1, x2: 2, z2: 2, stepZ0: 3, dirZ: 1 },
    // 东北角：hole x:width-3..width-2, z:depth-3..depth-2，台阶向 -z 走
    { x1: width - 3, z1: depth - 3, x2: width - 2, z2: depth - 2, stepZ0: depth - 4, dirZ: -1 },
    // 西北角：hole x:1..2, z:depth-3..depth-2，台阶向 -z 走
    { x1: 1, z1: depth - 3, x2: 2, z2: depth - 2, stepZ0: depth - 4, dirZ: -1 },
  ];

  let best = null;
  let bestScore = Infinity;
  for (const c of candidates) {
    // 几何合法性：hole 落在内部区域
    if (c.x1 < 1 || c.z1 < 1 || c.x2 > width - 2 || c.z2 > depth - 2) continue;
    // 台阶走 4 级必须落在内部 z 区间
    const zLo = Math.min(c.stepZ0, c.stepZ0 + c.dirZ * 3);
    const zHi = Math.max(c.stepZ0, c.stepZ0 + c.dirZ * 3);
    if (zLo < 1 || zHi > depth - 2) continue;

    // 冲突打分：hole 矩形内 + 台阶列（x:hole.x1..x2, z:step 区间）内的内墙方块数
    let score = 0;
    for (const w of interiorWalls) {
      const inHole = w.x >= c.x1 && w.x <= c.x2 && w.z >= c.z1 && w.z <= c.z2;
      const inStepColumn =
        w.x >= c.x1 && w.x <= c.x2 && w.z >= zLo && w.z <= zHi;
      if (inHole || inStepColumn) score++;
    }
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/**
 * buildFloors — 铺设楼面板 + 楼梯井 + 阶梯楼梯。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks 上一阶段方块数组（不修改）
 * @param {object} context 上下文，需含 boundary: { width, height, depth }
 * @returns {{blocks: Array, context: object}}
 * @deprecated 过期：被 buildFloorsV3 替代（V3比例锚定管线）。仅作兼容保留，将于未来版本移除。
 */
export function buildFloors(blocks, context) {
  const { width, height, depth } = context.boundary;
  const material = MATERIALS.common.planks; // [H6] 原字面量 'planks'，值不变
  const hasSecondFloor = height >= SECOND_FLOOR_HEIGHT_THRESHOLD; // [H1] 统一阈值

  // 上一阶段已占用位置（防潮层、横梁等），本阶段跳过
  const occupied = new Set();
  for (const b of blocks) occupied.add(`${b.x},${b.y},${b.z}`);

  const added = [];
  const interiorWalls = (context.walls && context.walls.interior) || [];

  // 楼梯井：仅二楼存在时需要
  const stairwell = hasSecondFloor
    ? pickStairwell(context.boundary, interiorWalls)
    : null;

  // hole 矩形（一、二楼楼板都留空）
  const inHole = (x, z) =>
    !!stairwell &&
    x >= stairwell.x1 && x <= stairwell.x2 &&
    z >= stairwell.z1 && z <= stairwell.z2;

  // 台阶列（仅一楼 y=0 楼板留空，改铺 stairs）
  let stepZLo = 0;
  let stepZHi = 0;
  if (stairwell) {
    stepZLo = Math.min(stairwell.stepZ0, stairwell.stepZ0 + stairwell.dirZ * 3);
    stepZHi = Math.max(stairwell.stepZ0, stairwell.stepZ0 + stairwell.dirZ * 3);
  }
  const inStepRun = (x, z) =>
    !!stairwell &&
    x >= stairwell.x1 && x <= stairwell.x2 &&
    z >= stepZLo && z <= stepZHi;

  // 铺一层楼板：y=0 跳过 hole + 台阶列；y=4 只跳过 hole
  const addSlab = (y) => {
    for (let x = 1; x <= width - 2; x++) {
      for (let z = 1; z <= depth - 2; z++) {
        if (inHole(x, z)) continue; // 楼梯井留空
        if (y === 0 && inStepRun(x, z)) continue; // 台阶列留空（改铺 stairs）
        const key = `${x},${y},${z}`;
        if (occupied.has(key)) continue; // 横梁等已占用
        added.push({ x, y, z, type: material });
        occupied.add(key);
      }
    }
  };

  // 一楼楼板 y=0
  addSlab(0);
  const levels = [{ y: 0, type: 'ground' }];

  // 二楼楼板 y=4
  if (hasSecondFloor) {
    addSlab(4);
    levels.push({ y: 4, type: 'second' });
  }

  // 真阶梯楼梯：楼梯井旁，沿 z 方向 y=0 逐级上升到 y=3（oak_stairs）
  const stairwells = [];
  if (stairwell) {
    stairwells.push({
      x1: stairwell.x1, z1: stairwell.z1,
      x2: stairwell.x2, z2: stairwell.z2,
      stepX1: stairwell.x1, stepX2: stairwell.x2,
      stepZ1: stepZLo, stepZ2: stepZHi,
      fromY: 0, toY: 4,
    });
    for (let k = 0; k <= 3; k++) {
      const sz = stairwell.stepZ0 + stairwell.dirZ * k;
      const sy = k;
      for (let x = stairwell.x1; x <= stairwell.x2; x++) {
        const key = `${x},${sy},${sz}`;
        if (occupied.has(key)) continue;
        added.push({ x, y: sy, z: sz, type: MATERIALS.common.oakStairs }); // [H6] 原 'oak_stairs'
        occupied.add(key);
      }
    }
  }

  const nextContext = {
    ...context,
    floors: {
      material,
      levels,
      stairwells,
    },
  };

  return { blocks: [...blocks, ...added], context: nextContext };
}

/* ================ [H4] tower 专用多层楼板（追加，不修改上方任何函数） ================ */

/**
 * extractTowerFloorLevels — 从 context.rooms 提取所有不同的楼层 Y 坐标。
 *
 * tower 的每一层是一个【垂直堆叠】的房间（floor_core / floor_interior），
 * 其 box.origin.y 即该层楼板位置（见 tower.json tower_body → tower_floor
 * → floor_slab/floor_interior 的竖向切分）。实测 height=14 的 tower
 * 提取出 y=[2,5,8] 三层。
 *
 * @param {Array} rooms - context.rooms
 * @returns {Array<number>} 升序去重的 Y 层列表（仅保留 y>0）
 */
function extractTowerFloorLevels(rooms) {
  const set = new Set();
  for (const r of rooms || []) {
    const y = Number(r && r.y);
    if (Number.isFinite(y) && y > 0) set.add(y);
  }
  return [...set].sort((a, b) => a - b);
}

/**
 * inferTowerFloorLevels — 当 rooms 没有明确多层信息时的兜底推断：
 * 按建筑高度每 4 格一层，返回 [4, 8, 12, ...]（< height-1）。
 *
 * @param {number} height - 建筑总高度
 * @returns {Array<number>}
 */
function inferTowerFloorLevels(height) {
  const levels = [];
  for (let y = 4; y < height - 1; y += 4) levels.push(y);
  return levels;
}

/**
 * buildFloorsTower — tower 专用楼板阶段：为每一层（竖向堆叠）建楼板。
 *
 * 背景（复盘 P1）：buildFloors 只建 y=0 与 y=4 两层（普通房屋），
 * 不认识 tower 的 3-5 层竖向分层，导致 tower 与 modern 逐阶段方块数几乎全同。
 *
 * 本函数（只做加法，不修改 buildFloors / pickStairwell）：
 *   1. 一楼楼板 y=0：范围 x:1..width-2, z:1..depth-2（与 buildFloors 一致）；
 *   2. tower 各层楼板：从 context.rooms 提取所有不同 Y 层（实测 [2,5,8]），
 *      在每个 Y 层铺一层内部楼板（同一楼范围），楼梯井角落留 2x2 洞口；
 *   3. 若 rooms 无多层信息（所有房间 y 相同或为空），按 height 推断 [4,8,12,...]；
 *   4. 楼梯井旁建真阶梯（oak_stairs），楼梯井洞口在所有楼层贯通。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks 上一阶段方块数组（不修改）
 * @param {object} context 上下文，需含 boundary: { width, height, depth }、rooms: []
 * @returns {{blocks: Array, context: object}}
 */
export function buildFloorsTower(blocks, context) {
  const { width, height, depth } = context.boundary;
  const material = MATERIALS.common.planks; // [H6] 原字面量 'planks'，值不变

  // 上一阶段已占用位置（防潮层、横梁、外墙等），本阶段跳过
  const occupied = new Set();
  for (const b of blocks) occupied.add(`${b.x},${b.y},${b.z}`);

  const added = [];
  const interiorWalls = (context.walls && context.walls.interior) || [];

  // 楼层 Y 层：优先用 rooms 的多层信息，否则按 height 推断
  let levels = extractTowerFloorLevels(context.rooms);
  if (levels.length < 2) {
    levels = inferTowerFloorLevels(height);
  }

  // 楼梯井：有上层楼板时需要（复用 pickStairwell，与 buildFloors 一致的角落选址）
  const stairwell = levels.length > 0
    ? pickStairwell(context.boundary, interiorWalls)
    : null;

  // hole 矩形（所有楼层楼板都留空，形成贯通的楼梯井）
  const inHole = (x, z) =>
    !!stairwell &&
    x >= stairwell.x1 && x <= stairwell.x2 &&
    z >= stairwell.z1 && z <= stairwell.z2;

  // 台阶列（仅一楼 y=0 楼板留空，改铺 stairs）
  let stepZLo = 0;
  let stepZHi = 0;
  if (stairwell) {
    stepZLo = Math.min(stairwell.stepZ0, stairwell.stepZ0 + stairwell.dirZ * 3);
    stepZHi = Math.max(stairwell.stepZ0, stairwell.stepZ0 + stairwell.dirZ * 3);
  }
  const inStepRun = (x, z) =>
    !!stairwell &&
    x >= stairwell.x1 && x <= stairwell.x2 &&
    z >= stepZLo && z <= stepZHi;

  // 铺一层楼板：y=0 跳过 hole + 台阶列；上层只跳过 hole
  const addSlab = (y) => {
    for (let x = 1; x <= width - 2; x++) {
      for (let z = 1; z <= depth - 2; z++) {
        if (inHole(x, z)) continue; // 楼梯井留空
        if (y === 0 && inStepRun(x, z)) continue; // 台阶列留空（改铺 stairs）
        const key = `${x},${y},${z}`;
        if (occupied.has(key)) continue; // 横梁/外墙等已占用
        added.push({ x, y, z, type: material });
        occupied.add(key);
      }
    }
  };

  // 一楼楼板 y=0
  addSlab(0);
  const outLevels = [{ y: 0, type: 'ground' }];

  // tower 各层楼板（rooms 提取出的 Y 层）
  for (const y of levels) {
    addSlab(y);
    outLevels.push({ y, type: 'tower_floor' });
  }

  // 真阶梯楼梯：楼梯井旁，沿 z 方向 y=0 升到 y=3（oak_stairs）
  // 更高楼层间由贯通的楼梯井洞口（hole）提供竖向通道。
  const stairwells = [];
  if (stairwell) {
    const topY = levels.length ? levels[levels.length - 1] : 4;
    stairwells.push({
      x1: stairwell.x1, z1: stairwell.z1,
      x2: stairwell.x2, z2: stairwell.z2,
      stepX1: stairwell.x1, stepX2: stairwell.x2,
      stepZ1: stepZLo, stepZ2: stepZHi,
      fromY: 0, toY: topY,
    });
    for (let k = 0; k <= 3; k++) {
      const sz = stairwell.stepZ0 + stairwell.dirZ * k;
      const sy = k;
      for (let x = stairwell.x1; x <= stairwell.x2; x++) {
        const key = `${x},${sy},${sz}`;
        if (occupied.has(key)) continue;
        added.push({ x, y: sy, z: sz, type: MATERIALS.common.oakStairs }); // [H6] 原 'oak_stairs'
        occupied.add(key);
      }
    }
  }

  const nextContext = {
    ...context,
    floors: {
      material,
      levels: outLevels,
      stairwells,
    },
  };

  return { blocks: [...blocks, ...added], context: nextContext };
}

/* ================ [V3] 比例感知楼板与楼梯阶段（追加，不修改上方任何函数） ================ */

/**
 * buildFloorsV3 — 比例锚定版楼板与楼梯。
 *
 * 与 buildFloors 结构一致，区别在于竖向尺寸从 context.scale 读取：
 *   - hasSecondFloor = context.scale.hasSecondFloor（不再用 height >= THRESHOLD）
 *   - 楼层楼板：遍历 context.scale.floorLevels 数组铺设所有楼层
 *       · y=0（一楼）跳过楼梯井洞口 + 台阶列
 *       · y=floorLevels[i]（i>=1）只跳过楼梯井洞口
 *   - 楼梯：y=0 升到 y=floorHeight-1，共 stairStepsPerFloor 级
 *   - stairwells 记录 fromY:0, toY:scale.floorHeight
 *
 * 降级兼容：若 context.scale 不存在，直接委托给原 buildFloors。
 * pickStairwell 复用（不修改），楼梯井选址逻辑不变。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks 上一阶段方块数组（不修改）
 * @param {object} context 上下文，需含 boundary: { width, height, depth }、
 *                         可选 scale（由 scale-anchor.js computeScale 产出）
 * @returns {{blocks: Array, context: object}}
 */
export function buildFloorsV3(blocks, context) {
  // 降级兼容：无 scale 时委托原 V2 实现
  if (!context || !context.scale) {
    return buildFloors(blocks, context);
  }

  const { width, depth } = context.boundary;
  const material = MATERIALS.common.planks;
  const scale = context.scale;
  const floorHeight = scale.floorHeight;
  const stairStepsPerFloor = scale.stairStepsPerFloor;
  const hasSecondFloor = scale.hasSecondFloor;

  // 上一阶段已占用位置（防潮层、横梁等），本阶段跳过
  const occupied = new Set();
  for (const b of blocks) occupied.add(`${b.x},${b.y},${b.z}`);

  const added = [];
  const interiorWalls = (context.walls && context.walls.interior) || [];

  // [V3] 台阶跑格数 = stairStepsPerFloor - 1（长楼梯，默认 10 格）。
  const stepRunCount = Math.max(1, stairStepsPerFloor - 1);

  // [V3-adaptive] 楼梯井：有二楼时调用自适应布局算法（替代 pickStairwellV3）。
  // planStairLayoutV3 内部依次尝试直跑→L 型→U 型，返回最优布局或 null。
  // 无 scale 分支理论上走不到（函数顶部已降级到 buildFloors），此处保留原调用作防御。
  const stairLayout = hasSecondFloor
    ? (context.scale
        ? planStairLayoutV3(context.boundary, interiorWalls, scale)
        : null)
    : null;

  // 从自适应布局提取旧格式 stairwell（兼容下方 inHole / inStepRun 逻辑）。
  // 直跑时补充 stepZ0/dirZ；L/U 型时 stepZ0/dirZ 为占位（inStepRun 不使用）。
  let stairwell = null;
  if (stairLayout) {
    stairwell = {
      x1: stairLayout.stairwell.x1,
      z1: stairLayout.stairwell.z1,
      x2: stairLayout.stairwell.x2,
      z2: stairLayout.stairwell.z2,
    };
    if (stairLayout.layoutType === 'straight' && stairLayout.segments.length > 0) {
      const seg0 = stairLayout.segments[0];
      stairwell.stepZ0 = seg0.startZ;
      stairwell.dirZ = seg0.direction === '+z' ? 1 : -1;
    } else {
      // L/U 型：占位值，实际台阶铺设走多段循环
      stairwell.stepZ0 = 0;
      stairwell.dirZ = 1;
    }
  } else if (hasSecondFloor && !context.scale) {
    stairwell = pickStairwell(context.boundary, interiorWalls);
  }

  // hole 矩形（所有楼层楼板都留空，形成贯通的楼梯井）
  const inHole = (x, z) =>
    !!stairwell &&
    x >= stairwell.x1 && x <= stairwell.x2 &&
    z >= stairwell.z1 && z <= stairwell.z2;

  // 台阶列（仅一楼 y=0 楼板留空，改铺 stairs）
  // stepRunCount 已上移至 stairwell 选址之前
  let stepZLo = 0;
  let stepZHi = 0;
  if (stairwell && stairLayout && stairLayout.layoutType === 'straight') {
    stepZLo = Math.min(stairwell.stepZ0, stairwell.stepZ0 + stairwell.dirZ * stepRunCount);
    stepZHi = Math.max(stairwell.stepZ0, stairwell.stepZ0 + stairwell.dirZ * stepRunCount);
  }
  const inStepRun = (x, z) =>
    !!stairwell && stairLayout && stairLayout.layoutType === 'straight' &&
    x >= stairwell.x1 && x <= stairwell.x2 &&
    z >= stepZLo && z <= stepZHi;

  // [V3-adaptive] 多段台阶投影检测（L 型 / U 型）。
  // 展开所有 segments 的水平投影，判断 (x, z) 是否落在任何段的台阶格内。
  const multiSegmentBlocks = stairLayout && stairLayout.layoutType !== 'straight'
    ? getStepBlocks(stairLayout)
    : [];
  const multiSegmentSet = new Set();
  for (const b of multiSegmentBlocks) multiSegmentSet.add(`${b.x},${b.z}`);
  const inMultiSegmentRun = (x, z) => multiSegmentSet.has(`${x},${z}`);

  // 铺一层楼板：所有楼层都跳过 hole + 台阶列（直跑）+ 多段台阶投影（L/U）。
  // 关键修复：原逻辑只有 y===0 跳过台阶列，上层楼板会盖在楼梯上方形成“封顶”，
  // 玩家爬到上段台阶时头顶被楼板挡住（例如 z=12 的台阶顶面之上正好是上层楼板），
  // 导致模拟玩家无法真正走到二层。楼梯跑上方必须贯通留空。
  const addSlab = (y) => {
    for (let x = 1; x <= width - 2; x++) {
      for (let z = 1; z <= depth - 2; z++) {
        if (inHole(x, z)) continue; // 楼梯井留空
        if (inStepRun(x, z)) continue; // 直跑台阶列留空（一楼改铺 stairs，上层留作楼梯净空）
        if (inMultiSegmentRun(x, z)) continue; // [V3-adaptive] L/U 型台阶投影留空
        const key = `${x},${y},${z}`;
        if (occupied.has(key)) continue; // 横梁等已占用
        added.push({ x, y, z, type: material });
        occupied.add(key);
      }
    }
  };

  // [V3] 遍历 scale.floorLevels 铺设所有楼层楼板
  // floorLevels 形如 [0, floorHeight, 2*floorHeight, ...]
  const levels = [];
  const floorLevels = Array.isArray(scale.floorLevels) ? scale.floorLevels : [0];
  for (let i = 0; i < floorLevels.length; i++) {
    const y = floorLevels[i];
    addSlab(y);
    levels.push({ y, type: i === 0 ? 'ground' : 'upper' });
  }

  // 真阶梯楼梯：楼梯井旁铺设 oak_stairs，y=0 升到 y=floorHeight-1
  // [V3] 共 stairStepsPerFloor 级，不再硬编码 k<=3
  const stairwells = [];
  if (stairwell) {
    // [V3-adaptive] 记录布局类型和段信息
    const layoutType = stairLayout ? stairLayout.layoutType : 'straight';
    const segInfo = stairLayout ? stairLayout.segments : null;

    stairwells.push({
      x1: stairwell.x1, z1: stairwell.z1,
      x2: stairwell.x2, z2: stairwell.z2,
      stepX1: stairwell.x1, stepX2: stairwell.x2,
      stepZ1: stepZLo, stepZ2: stepZHi,
      fromY: 0, toY: floorHeight,
      layoutType,        // [V3-adaptive] 'straight' | 'L' | 'U'
      segments: segInfo, // [V3-adaptive] 多段台阶参数
    });

    if (layoutType === 'straight') {
      // [V3] 直跑楼梯：沿 z 方向逐级上升（原有逻辑，保持不变）
      for (let k = 0; k < stairStepsPerFloor; k++) {
        const sz = stairwell.stepZ0 + stairwell.dirZ * k;
        const sy = k;
        for (let x = stairwell.x1; x <= stairwell.x2; x++) {
          const key = `${x},${sy},${sz}`;
          if (occupied.has(key)) continue;
          added.push({ x, y: sy, z: sz, type: MATERIALS.common.oakStairs });
          occupied.add(key);
        }
      }
    } else {
      // [V3-adaptive] L 型 / U 型：按 segments 数组铺设多段楼梯
      const stepBlocks = getStepBlocks(stairLayout);
      for (const b of stepBlocks) {
        const key = `${b.x},${b.y},${b.z}`;
        if (occupied.has(key)) continue;
        added.push({ x: b.x, y: b.y, z: b.z, type: MATERIALS.common.oakStairs });
        occupied.add(key);
      }
    }
  }

  const nextContext = {
    ...context,
    floors: {
      material,
      levels,
      stairwells,
      scaleSource: 'V3', // [V3] 标记尺寸来源为 scale-anchor
    },
  };

  return { blocks: [...blocks, ...added], context: nextContext };
}

/* ================ [V3] 比例锚定楼梯井选址（追加，不修改上方 pickStairwell） ================ */

/**
 * pickStairwellV3 — V3 比例锚定版楼梯井选址。
 *
 * 与 pickStairwell 的逻辑完全一致（候选角落、hole 几何校验、内墙冲突打分），
 * 唯一区别：台阶走格数由参数 stepRunCount 决定，不再硬编码 4 级（k=0..3）。
 *
 * 台阶沿 z 方向：buildFloorsV3 实际铺设 k=0..stairStepsPerFloor-1，
 * 末级在 stepZ0 + dirZ*(stairStepsPerFloor-1)；stepRunCount 传入的正是
 * stairStepsPerFloor-1，故最远台阶位移 = stepZ0 + dirZ*stepRunCount。
 * 台阶 z 范围必须完整落在内部区间 [1, depth-2]，否则该候选角落被淘汰。
 * （与 buildFloorsV3 第 391-392 行 stepZLo/stepZHi 的计算口径一致。）
 *
 * @param {object} boundary {width, height, depth}
 * @param {Array<{x:number,y:number,z:number}>} interiorWalls 内墙方块列表
 * @param {number} stepRunCount 台阶最远位移格数（= stairStepsPerFloor - 1）
 * @returns {{x1:number,z1:number,x2:number,z2:number,stepZ0:number,dirZ:number} | null}
 */
export function pickStairwellV3(boundary, interiorWalls, stepRunCount) {
  const { width, depth } = boundary;
  const run = Math.max(1, stepRunCount | 0);
  const candidates = [
    // 东南角：hole x:width-3..width-2, z:1..2，台阶向 +z 走
    { x1: width - 3, z1: 1, x2: width - 2, z2: 2, stepZ0: 3, dirZ: 1 },
    // 西南角：hole x:1..2, z:1..2，台阶向 +z 走
    { x1: 1, z1: 1, x2: 2, z2: 2, stepZ0: 3, dirZ: 1 },
    // 东北角：hole x:width-3..width-2, z:depth-3..depth-2，台阶向 -z 走
    { x1: width - 3, z1: depth - 3, x2: width - 2, z2: depth - 2, stepZ0: depth - 4, dirZ: -1 },
    // 西北角：hole x:1..2, z:depth-3..depth-2，台阶向 -z 走
    { x1: 1, z1: depth - 3, x2: 2, z2: depth - 2, stepZ0: depth - 4, dirZ: -1 },
  ];

  let best = null;
  let bestScore = Infinity;
  for (const c of candidates) {
    // 几何合法性：hole 落在内部区域
    if (c.x1 < 1 || c.z1 < 1 || c.x2 > width - 2 || c.z2 > depth - 2) continue;
    // 台阶最远位移 = stepZ0 + dirZ*run（与实际铺设循环 k=0..stairStepsPerFloor-1 对齐）
    const zLo = Math.min(c.stepZ0, c.stepZ0 + c.dirZ * run);
    const zHi = Math.max(c.stepZ0, c.stepZ0 + c.dirZ * run);
    if (zLo < 1 || zHi > depth - 2) continue;

    // 冲突打分：hole 矩形内 + 台阶列（x:hole.x1..x2, z:step 区间）内的内墙方块数
    let score = 0;
    for (const w of interiorWalls) {
      const inHole = w.x >= c.x1 && w.x <= c.x2 && w.z >= c.z1 && w.z <= c.z2;
      const inStepColumn =
        w.x >= c.x1 && w.x <= c.x2 && w.z >= zLo && w.z <= zHi;
      if (inHole || inStepColumn) score++;
    }
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}
