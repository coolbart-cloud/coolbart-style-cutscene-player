/**
 * grammar-fallback.js — 规划驱动路径门/窗保底（阶段3 P2-1）
 *
 * 规划驱动（旧 building-terminals 架构）的教堂等建筑在某些 seed 下
 * 不生成门（doors=0）或窗（windows=0），导致连通性失败或建筑外观异常。
 *
 * 本模块在 grammar 生成 + 校验之后做后处理保底：
 *   1. ensureDoorsAndWindows(blocks, buildingType) — 检查门/窗数量，不足时自动添加
 *
 * 不修改 building-grammar.js / building-terminals.js 内部逻辑，纯外置后处理。
 *
 * 方块格式：{x, y, z, type}，type 为数字 BlockType。
 * 门：type=12 (DOOR)；窗：type=11 (WINDOW) 或 42 (GLASS)。
 */

/* ================ 常量 ================ */

const DOOR_TYPE = 12;
const WINDOW_TYPES = new Set([11, 42]);
const AIR_TYPE = 0;

/* ================ 工具 ================ */

function key(x, y, z) {
  return `${x},${y},${z}`;
}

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

function buildSolidMap(blocks) {
  const map = new Map();
  for (const b of blocks) {
    if (b.type === AIR_TYPE) continue;
    map.set(key(b.x, b.y, b.z), b.type);
  }
  return map;
}

/** 移除指定坐标的方块（返回新数组） */
function removeCell(blocks, x, y, z) {
  return blocks.filter((b) => !(b.x === x && b.y === y && b.z === z));
}

/** 设置指定坐标的方块（存在则改 type，否则 push） */
function setCell(blocks, x, y, z, type) {
  for (const b of blocks) {
    if (b.x === x && b.y === y && b.z === z) { b.type = type; return blocks; }
  }
  blocks.push({ x, y, z, type });
  return blocks;
}

/* ================ 门保底 ================ */

/**
 * 在建筑外墙添加一个门（2格高×1格宽）。
 * 策略：优先在已有空气洞口处放置门方块；否则在实心墙开门洞。
 *
 * @param {Array} blocks 方块数组
 * @param {object} bounds 包围盒
 * @param {Map} solid 固体映射
 * @returns {{blocks: Array, doorAdded: boolean, doorPos?: {x,y,z}}}
 */
function addDoor(blocks, bounds, solid) {
  const doorY = bounds.ymin + 1;
  const doorTopY = bounds.ymin + 2;

  // 四面墙：[fixedAxis, fixedVal, rangeMin, rangeMax, inwardDx, inwardDz]
  const faces = [
    { fixed: 'x', val: bounds.xmin, rMin: bounds.zmin + 1, rMax: bounds.zmax - 1, iDx: 1, iDz: 0 },
    { fixed: 'x', val: bounds.xmax, rMin: bounds.zmin + 1, rMax: bounds.zmax - 1, iDx: -1, iDz: 0 },
    { fixed: 'z', val: bounds.zmin, rMin: bounds.xmin + 1, rMax: bounds.xmax - 1, iDx: 0, iDz: 1 },
    { fixed: 'z', val: bounds.zmax, rMin: bounds.xmin + 1, rMax: bounds.xmax - 1, iDx: 0, iDz: -1 },
  ];

  // 第一轮：找已有空气洞口（validator 可能已开墙洞），在洞口放门
  for (const face of faces) {
    for (let a = face.rMin; a <= face.rMax; a++) {
      let x, z;
      if (face.fixed === 'x') { x = face.val; z = a; } else { x = a; z = face.val; }

      const k1 = key(x, doorY, z);
      const k2 = key(x, doorTopY, z);
      // 两个位置都是空气（已有洞口），且内侧一格也是空气
      if (!solid.has(k1) && !solid.has(k2)) {
        const innerX = x + face.iDx, innerZ = z + face.iDz;
        if (!solid.has(key(innerX, doorY, innerZ))) {
          // 在洞口底部放置门方块
          const newBlocks = setCell([...blocks], x, doorY, z, DOOR_TYPE);
          return { blocks: newBlocks, doorAdded: true, doorPos: { x, y: doorY, z } };
        }
      }
    }
  }

  // 第二轮：在实心墙上开门洞
  for (const face of faces) {
    for (let a = face.rMin; a <= face.rMax; a++) {
      let x, z;
      if (face.fixed === 'x') { x = face.val; z = a; } else { x = a; z = face.val; }

      const k1 = key(x, doorY, z);
      const k2 = key(x, doorTopY, z);
      // 需要这两个位置都是实体（实心墙）
      if (!solid.has(k1) || !solid.has(k2)) continue;
      // 内侧必须是空气
      const innerX = x + face.iDx, innerZ = z + face.iDz;
      if (solid.has(key(innerX, doorY, innerZ))) continue;

      // 开门洞：移除两个实体方块，放置门
      let newBlocks = removeCell(blocks, x, doorY, z);
      newBlocks = removeCell(newBlocks, x, doorTopY, z);
      newBlocks = setCell(newBlocks, x, doorY, z, DOOR_TYPE);
      return { blocks: newBlocks, doorAdded: true, doorPos: { x, y: doorY, z } };
    }
  }

  // 第三轮（激进保底）：前两轮都失败时，直接在外墙开洞并清除内侧通道
  // 适用于建筑内部完全实心、无空气空间的极端情况
  {
    // 选最长的一面墙
    let bestFace = null;
    let bestLen = 0;
    for (const face of faces) {
      const len = face.rMax - face.rMin + 1;
      if (len > bestLen) { bestLen = len; bestFace = face; }
    }
    if (bestFace) {
      const mid = Math.floor((bestFace.rMin + bestFace.rMax) / 2);
      let x, z;
      if (bestFace.fixed === 'x') { x = bestFace.val; z = mid; } else { x = mid; z = bestFace.val; }
      // 清除外墙2格高
      let newBlocks = removeCell(blocks, x, doorY, z);
      newBlocks = removeCell(newBlocks, x, doorTopY, z);
      // 清除内侧3格深的通道（创建入口空间）
      for (let d = 1; d <= 3; d++) {
        const cx = x + bestFace.iDx * d;
        const cz = z + bestFace.iDz * d;
        newBlocks = removeCell(newBlocks, cx, doorY, cz);
        newBlocks = removeCell(newBlocks, cx, doorTopY, cz);
        newBlocks = removeCell(newBlocks, cx, doorTopY + 1, cz);
      }
      // 放置门方块
      newBlocks = setCell(newBlocks, x, doorY, z, DOOR_TYPE);
      return { blocks: newBlocks, doorAdded: true, doorPos: { x, y: doorY, z }, aggressive: true };
    }
  }

  return { blocks, doorAdded: false };
}

/* ================ 窗保底 ================ */

/**
 * 在建筑外墙添加窗户。
 * 在指定高度的实心墙上，将实体方块替换为玻璃（type=42）。
 *
 * @param {Array} blocks 方块数组
 * @param {object} bounds 包围盒
 * @param {Map} solid 固体映射
 * @param {number} windowY 窗户底部 Y 坐标
 * @param {number} count 要添加的窗户数量
 * @returns {{blocks: Array, windowsAdded: number}}
 */
function addWindows(blocks, bounds, solid, windowY, count) {
  let added = 0;
  let currentBlocks = [...blocks];

  // 四面墙
  const faces = [
    { fixed: 'x', val: bounds.xmin, rMin: bounds.zmin + 1, rMax: bounds.zmax - 1 },
    { fixed: 'x', val: bounds.xmax, rMin: bounds.zmin + 1, rMax: bounds.zmax - 1 },
    { fixed: 'z', val: bounds.zmin, rMin: bounds.xmin + 1, rMax: bounds.xmax - 1 },
    { fixed: 'z', val: bounds.zmax, rMin: bounds.xmin + 1, rMax: bounds.xmax - 1 },
  ];

  for (const face of faces) {
    if (added >= count) break;
    // 在墙面上均匀分布窗户：取中间位置开始，每隔几格放一个
    const range = face.rMax - face.rMin;
    if (range < 2) continue;
    const step = Math.max(2, Math.floor(range / count));
    for (let a = face.rMin + 1; a <= face.rMax - 1 && added < count; a += step) {
      let x, z;
      if (face.fixed === 'x') { x = face.val; z = a; } else { x = a; z = face.val; }

      const k = key(x, windowY, z);
      // 必须是实体墙（非空气、非门、非已有玻璃）
      if (!solid.has(k)) continue;
      const existingType = solid.get(k);
      if (existingType === DOOR_TYPE || WINDOW_TYPES.has(existingType)) continue;

      // 替换为玻璃
      currentBlocks = setCell(currentBlocks, x, windowY, z, 42);
      solid.set(k, 42); // 更新 solid map 供后续检查
      added++;
    }
  }

  return { blocks: currentBlocks, windowsAdded: added };
}

/* ================ 主入口 ================ */

/**
 * 规划驱动门/窗保底。
 *
 * 检查门方块（type=12）数量：
 *   - =0 → 自动在首层外墙添加 1 个门（2格高×1格宽）
 *
 * 检查窗户（type=11/42）数量：
 *   - =0 且建筑宽度>=6 → 在首层和二层各添加 2 个窗
 *
 * @param {Array} blocks 校验后的方块数组
 * @param {string} buildingType 建筑类型（house/castle/tower/church/modern）
 * @returns {{blocks: Array, doorsAdded: number, windowsAdded: number, initialDoors: number, initialWindows: number}}
 */
export function ensureDoorsAndWindows(blocks, buildingType = 'house') {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return { blocks, doorsAdded: 0, windowsAdded: 0, initialDoors: 0, initialWindows: 0 };
  }

  const bounds = computeBounds(blocks);
  if (!bounds) return { blocks, doorsAdded: 0, windowsAdded: 0, initialDoors: 0, initialWindows: 0 };

  const solid = buildSolidMap(blocks);

  // 统计现有门和窗
  let initialDoors = 0;
  let initialWindows = 0;
  for (const b of blocks) {
    if (b.type === DOOR_TYPE) initialDoors++;
    else if (WINDOW_TYPES.has(b.type)) initialWindows++;
  }

  let currentBlocks = blocks;
  let doorsAdded = 0;
  let windowsAdded = 0;

  // 门保底
  if (initialDoors === 0) {
    const doorResult = addDoor(currentBlocks, bounds, solid);
    if (doorResult.doorAdded) {
      currentBlocks = doorResult.blocks;
      doorsAdded = 1;
      // 更新 solid map
      solid.set(key(doorResult.doorPos.x, doorResult.doorPos.y, doorResult.doorPos.z), DOOR_TYPE);
    }
  }

  // 窗保底：宽度>=6 且无窗
  const buildingWidth = bounds.xmax - bounds.xmin + 1;
  if (initialWindows === 0 && buildingWidth >= 6) {
    // 首层窗（y=ymin+2，门上方）
    const groundWindows = addWindows(currentBlocks, bounds, solid, bounds.ymin + 2, 2);
    currentBlocks = groundWindows.blocks;
    windowsAdded += groundWindows.windowsAdded;

    // 二层窗（如果建筑足够高）
    const secondFloorY = bounds.ymin + 6; // 假设每层约4格高
    if (secondFloorY < bounds.ymax - 1) {
      const secondWindows = addWindows(currentBlocks, bounds, solid, secondFloorY, 2);
      currentBlocks = secondWindows.blocks;
      windowsAdded += secondWindows.windowsAdded;
    }
  }

  return {
    blocks: currentBlocks,
    doorsAdded,
    windowsAdded,
    initialDoors,
    initialWindows,
  };
}

export default { ensureDoorsAndWindows };
