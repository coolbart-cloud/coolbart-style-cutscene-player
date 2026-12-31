/**
 * roof-builder.js
 * 独立屋顶算法模块 — 纯函数，Node ESM，零依赖 three.js。
 * 只依赖 block-types.js 的 BlockType 枚举（用于默认方块类型）。
 *
 * 每个函数接受参数对象 {xMin, yMin, zMin, xMax, zMax, blockType, stairType, slabType}，
 * 返回 Array<{x, y, z, type}>。
 *
 * 核心改进：坡面边缘使用 STAIRS 方块（stairType），而非实心 blockType，
 * 逐层收窄形成真正的坡顶截面（三角形/金字塔），不再是"实心盒子换名字"。
 */

import { BlockType } from './block-types.js?v=202612292140';

/**
 * clamp — 数值钳制（内部使用，不 export）
 * @param {number} v
 * @param {number} min
 * @param {number} max
 */
function clamp(v, min, max) {
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

/**
 * resolveParams — 规范化参数，提供默认方块类型并校正范围
 * @param {object} p
 */
function resolveParams(p) {
  let xMin = Math.round(p.xMin);
  let xMax = Math.round(p.xMax);
  let zMin = Math.round(p.zMin);
  let zMax = Math.round(p.zMax);
  if (xMin > xMax) [xMin, xMax] = [xMax, xMin];
  if (zMin > zMax) [zMin, zMax] = [zMax, zMin];
  return {
    xMin,
    yMin: Math.round(p.yMin),
    zMin,
    xMax,
    zMax,
    blockType: p.blockType != null ? p.blockType : BlockType.BRICK,
    stairType: p.stairType != null ? p.stairType : BlockType.BRICK_STAIRS,
    slabType: p.slabType != null ? p.slabType : BlockType.BRICK_SLAB,
  };
}

/**
 * buildGableRoof — 双坡屋顶（人字形屋顶）
 * 屋脊沿 X 轴方向，坡面在 Z 方向两侧向中间逐层收窄。
 * 坡面边缘使用 STAIRS 方块，中间实心；屋脊按宽度用 SLAB 或对向 STAIRS。
 *
 * @param {object} p
 * @returns {Array<{x:number,y:number,z:number,type:number}>}
 */
export function buildGableRoof(p) {
  const { xMin, yMin, zMin, xMax, zMax, blockType, stairType, slabType } = resolveParams(p);
  const blocks = [];

  for (let L = 0; ; L++) {
    const y = yMin + L;
    const zLo = zMin + L;
    const zHi = zMax - L;
    if (zLo > zHi) break;
    const zWidth = zHi - zLo + 1;

    for (let x = xMin; x <= xMax; x++) {
      for (let z = zLo; z <= zHi; z++) {
        let type;
        if (zWidth === 1) {
          // 屋脊单格宽 → 用台阶封顶
          type = slabType;
        } else if (z === zLo || z === zHi) {
          // 坡面边缘 → 用楼梯方块（形成真正的坡面）
          type = stairType;
        } else {
          type = blockType;
        }
        blocks.push({ x, y, z, type });
      }
    }
  }
  return blocks;
}

/**
 * buildHipRoof — 四坡屋顶
 * 四面向中间逐层收窄（X 与 Z 各收 1 格），坡面边缘用 STAIRS。
 * 顶部小面积用 SLAB 封顶；收为单格时用 blockType 尖点。
 *
 * @param {object} p
 * @returns {Array<{x:number,y:number,z:number,type:number}>}
 */
export function buildHipRoof(p) {
  const { xMin, yMin, zMin, xMax, zMax, blockType, stairType, slabType } = resolveParams(p);
  const blocks = [];

  for (let L = 0; ; L++) {
    const y = yMin + L;
    const xLo = xMin + L;
    const xHi = xMax - L;
    const zLo = zMin + L;
    const zHi = zMax - L;
    if (xLo > xHi || zLo > zHi) break;
    const xWidth = xHi - xLo + 1;
    const zWidth = zHi - zLo + 1;

    // 顶部小面积封顶
    if (xWidth <= 2 || zWidth <= 2) {
      for (let x = xLo; x <= xHi; x++) {
        for (let z = zLo; z <= zHi; z++) {
          const type = (xWidth === 1 && zWidth === 1) ? blockType : slabType;
          blocks.push({ x, y, z, type });
        }
      }
      continue;
    }

    // 坡面层：四周边缘 STAIRS，内部实心
    for (let x = xLo; x <= xHi; x++) {
      for (let z = zLo; z <= zHi; z++) {
        const isEdge = (x === xLo || x === xHi || z === zLo || z === zHi);
        blocks.push({ x, y, z, type: isEdge ? stairType : blockType });
      }
    }
  }
  return blocks;
}

/**
 * buildFlatRoof — 平顶
 * yMin 层铺一层 blockType 楼板；四周最外圈用 slabType 做装饰线脚；
 * 四角用 blockType 做矮墩。
 *
 * @param {object} p
 * @returns {Array<{x:number,y:number,z:number,type:number}>}
 */
export function buildFlatRoof(p) {
  const { xMin, yMin, zMin, xMax, zMax, blockType, slabType } = resolveParams(p);
  const blocks = [];

  for (let x = xMin; x <= xMax; x++) {
    for (let z = zMin; z <= zMax; z++) {
      const isEdge = (x === xMin || x === xMax || z === zMin || z === zMax);
      blocks.push({ x, y: yMin, z, type: isEdge ? slabType : blockType });
    }
  }

  // 四角矮墩
  const corners = [[xMin, zMin], [xMin, zMax], [xMax, zMin], [xMax, zMax]];
  for (const [cx, cz] of corners) {
    blocks.push({ x: cx, y: yMin + 1, z: cz, type: blockType });
  }
  return blocks;
}

/**
 * buildPyramidRoof — 金字塔尖顶
 * 四面向中间收窄直到一点；坡面边缘用 STAIRS，最顶端 1 格用 blockType。
 * 偶数宽度 footprint 收敛到 2×2 后，补一个中心顶尖块。
 *
 * @param {object} p
 * @returns {Array<{x:number,y:number,z:number,type:number}>}
 */
export function buildPyramidRoof(p) {
  const { xMin, yMin, zMin, xMax, zMax, blockType, stairType } = resolveParams(p);
  const blocks = [];
  const cx = Math.round((xMin + xMax) / 2);
  const cz = Math.round((zMin + zMax) / 2);

  let y = yMin;
  let L = 0;
  while (true) {
    const xLo = xMin + L;
    const xHi = xMax - L;
    const zLo = zMin + L;
    const zHi = zMax - L;
    if (xLo > xHi || zLo > zHi) break;
    const xWidth = xHi - xLo + 1;
    const zWidth = zHi - zLo + 1;

    if (xWidth === 1 && zWidth === 1) {
      // 收敛为单格尖点
      blocks.push({ x: xLo, y, z: zLo, type: blockType });
      return blocks;
    }

    for (let x = xLo; x <= xHi; x++) {
      for (let z = zLo; z <= zHi; z++) {
        const isEdge = (x === xLo || x === xHi || z === zLo || z === zHi);
        blocks.push({ x, y, z, type: isEdge ? stairType : blockType });
      }
    }
    y++;
    L++;
  }

  // 偶数宽度：最后一层为 2×2 小层，补一个中心顶尖块（坐落在小层之上）
  blocks.push({ x: cx, y, z: cz, type: blockType });
  return blocks;
}

/**
 * buildTowerRoof — 塔楼尖顶
 * 适用于小面积 footprint（如 5×5 或更小）。
 * 先快速收窄形成坡面（STAIRS），再继续堆叠中心柱形成细高塔尖（blockType）。
 *
 * @param {object} p
 * @returns {Array<{x:number,y:number,z:number,type:number}>}
 */
export function buildTowerRoof(p) {
  const { xMin, yMin, zMin, xMax, zMax, blockType, stairType } = resolveParams(p);
  const blocks = [];
  const cx = Math.round((xMin + xMax) / 2);
  const cz = Math.round((zMin + zMax) / 2);
  const maxDim = Math.max(xMax - xMin + 1, zMax - zMin + 1);

  // Phase 1: 坡面快速收窄
  let y = yMin;
  let L = 0;
  while (true) {
    const xLo = xMin + L;
    const xHi = xMax - L;
    const zLo = zMin + L;
    const zHi = zMax - L;
    if (xLo > xHi || zLo > zHi) break;
    const xWidth = xHi - xLo + 1;
    const zWidth = zHi - zLo + 1;

    if (xWidth === 1 && zWidth === 1) {
      blocks.push({ x: xLo, y, z: zLo, type: blockType });
      y++;
      break;
    }

    for (let x = xLo; x <= xHi; x++) {
      for (let z = zLo; z <= zHi; z++) {
        const isEdge = (x === xLo || x === xHi || z === zLo || z === zHi);
        blocks.push({ x, y, z, type: isEdge ? stairType : blockType });
      }
    }
    y++;
    L++;
  }

  // Phase 2: 中心柱塔尖（钳制高度，避免过高）
  const spireHeight = clamp(Math.round(maxDim * 0.8), 3, 12);
  for (let k = 0; k < spireHeight; k++) {
    blocks.push({ x: cx, y: y + k, z: cz, type: blockType });
  }
  return blocks;
}

/* =========================================================================
 * 空心屋顶系列（V2）——只做加法，不修改上方任何旧函数。
 * 旧函数 buildGableRoof / buildHipRoof 等保留不动，用于对比与兼容。
 *
 * 空心架构核心：坡面外壳（STAIRS 实心）+ 两端山墙（三角形 blockType）
 * + 内部阁楼空间（空气，不放置方块），可选阁楼地板（SLAB）。
 * ========================================================================= */

/**
 * buildHollowGableRoof — 空心双坡屋顶
 * 屋脊沿 X 轴方向，坡面在 Z 方向两侧。
 * 架构 = 两侧坡面（STAIRS 外壳）+ 前后山墙（三角形 blockType 墙）
 *       + 内部阁楼空间（空气）+ yMin 层阁楼地板（SLAB）。
 *
 * @param {object} p {xMin,yMin,zMin,xMax,zMax,blockType,stairType,slabType}
 * @returns {Array<{x:number,y:number,z:number,type:any}>}
 */
export function buildHollowGableRoof(p) {
  const { xMin, yMin, zMin, xMax, zMax, blockType, stairType, slabType } = resolveParams(p);
  const blocks = [];
  const placed = new Set();

  const tryPush = (x, y, z, type) => {
    const key = `${x},${y},${z}`;
    if (placed.has(key)) return;
    placed.add(key);
    blocks.push({ x, y, z, type });
  };

  for (let L = 0; ; L++) {
    const y = yMin + L;
    const zLo = zMin + L;
    const zHi = zMax - L;
    if (zLo > zHi) break;

    if (zLo === zHi) {
      // 屋脊层：整行 X 用 slabType 封顶
      for (let x = xMin; x <= xMax; x++) {
        tryPush(x, y, zLo, slabType);
      }
      continue;
    }

    // 坡面：z=zLo 与 z=zHi 整行 X 放 stairType（坡面外壳，实心）
    for (let x = xMin; x <= xMax; x++) {
      tryPush(x, y, zLo, stairType);
      tryPush(x, y, zHi, stairType);
    }

    // 山墙：x=xMin 与 x=xMax 两端，z 从 zLo+1 到 zHi-1 放 blockType
    // （z=zLo/zHi 已由坡面 stairs 覆盖，角点去重）
    for (let z = zLo + 1; z <= zHi - 1; z++) {
      tryPush(xMin, y, z, blockType);
      tryPush(xMax, y, z, blockType);
    }
    // 内部（xMin<x<xMax 且 zLo<z<zHi）不放置任何方块 —— 阁楼空气空间
  }

  // 阁楼地板：yMin 层（屋顶最底层），xMin<x<xMax 且 zMin<z<zMax 区域放 slabType
  for (let x = xMin + 1; x <= xMax - 1; x++) {
    for (let z = zMin + 1; z <= zMax - 1; z++) {
      tryPush(x, yMin, z, slabType);
    }
  }

  return blocks;
}

/**
 * buildHollowHipRoof — 空心四坡屋顶
 * 四面向中间逐层收窄，四面都是坡面（STAIRS 外壳），内部空心。
 * 无山墙（四面均为坡面）。顶部小面积用 slabType 封顶。
 *
 * @param {object} p {xMin,yMin,zMin,xMax,zMax,blockType,stairType,slabType}
 * @returns {Array<{x:number,y:number,z:number,type:any}>}
 */
export function buildHollowHipRoof(p) {
  const { xMin, yMin, zMin, xMax, zMax, blockType, stairType, slabType } = resolveParams(p);
  const blocks = [];
  const placed = new Set();

  const tryPush = (x, y, z, type) => {
    const key = `${x},${y},${z}`;
    if (placed.has(key)) return;
    placed.add(key);
    blocks.push({ x, y, z, type });
  };

  for (let L = 0; ; L++) {
    const y = yMin + L;
    const xLo = xMin + L;
    const xHi = xMax - L;
    const zLo = zMin + L;
    const zHi = zMax - L;
    if (xLo > xHi || zLo > zHi) break;
    const xWidth = xHi - xLo + 1;
    const zWidth = zHi - zLo + 1;

    // 顶部小面积封顶（slabType）
    if (xWidth <= 2 || zWidth <= 2) {
      for (let x = xLo; x <= xHi; x++) {
        for (let z = zLo; z <= zHi; z++) {
          tryPush(x, y, z, slabType);
        }
      }
      continue;
    }

    // 坡面：z=zLo 整行 X
    for (let x = xLo; x <= xHi; x++) {
      tryPush(x, y, zLo, stairType);
    }
    // 坡面：z=zHi 整行 X
    for (let x = xLo; x <= xHi; x++) {
      tryPush(x, y, zHi, stairType);
    }
    // 坡面：x=xLo 整行 Z（z=zLo/zHi 角点已放置，去重）
    for (let z = zLo + 1; z <= zHi - 1; z++) {
      tryPush(xLo, y, z, stairType);
    }
    // 坡面：x=xHi 整行 Z
    for (let z = zLo + 1; z <= zHi - 1; z++) {
      tryPush(xHi, y, z, stairType);
    }
    // 内部（xLo<x<xHi 且 zLo<z<zHi）不放置任何方块 —— 阁楼空气空间
  }

  return blocks;
}
