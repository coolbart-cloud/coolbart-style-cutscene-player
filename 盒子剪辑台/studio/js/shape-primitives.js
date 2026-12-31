/**
 * shape-primitives.js
 * 独立非方形结构算法模块 — 纯函数，Node ESM，零依赖 three.js。
 * 只依赖 block-types.js 的 BlockType 枚举（用于默认方块类型）。
 *
 * 每个函数返回 Array<{x:number, y:number, z:number, type:number}>。
 * 所有坐标取整，自动去重。
 *
 * 包含 5 个基础几何体素生成函数：
 *   buildCircle       — 实心圆盘
 *   buildCylinder     — 圆柱体
 *   buildArch         — 拱门（立柱 + 半圆拱顶）
 *   buildPolygon      — 正多边形实心平面
 *   buildSpiralStairs — 螺旋楼梯
 */

import { BlockType } from './block-types.js?v=202612292140';

/**
 * pushBlock — 内部工具：将方块加入数组并去重
 * @param {Array} blocks - 目标数组
 * @param {Set} seen - 去重集合（key = "x,y,z"）
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {number} type
 */
function pushBlock(blocks, seen, x, y, z, type) {
  const key = `${x},${y},${z}`;
  if (seen.has(key)) return;
  seen.add(key);
  blocks.push({ x, y, z, type });
}

/**
 * buildCircle — 实心圆盘（单层，XZ 平面）
 * 使用圆方程 dx²+dz²≤r² 判断填充，等价于整数圆算法的填充版本。
 *
 * @param {number} xCenter - 圆心 X
 * @param {number} y - 所在高度层
 * @param {number} zCenter - 圆心 Z
 * @param {number} radius - 半径（整数）
 * @param {number} [blockType=BlockType.STONE] - 方块类型
 * @returns {Array<{x:number,y:number,z:number,type:number}>}
 */
export function buildCircle(xCenter, y, zCenter, radius, blockType = BlockType.STONE) {
  const cx = Math.round(xCenter);
  const cy = Math.round(y);
  const cz = Math.round(zCenter);
  const r = Math.round(radius);
  const blocks = [];
  const seen = new Set();
  const r2 = r * r;
  for (let dx = -r; dx <= r; dx++) {
    for (let dz = -r; dz <= r; dz++) {
      if (dx * dx + dz * dz <= r2) {
        pushBlock(blocks, seen, cx + dx, cy, cz + dz, blockType);
      }
    }
  }
  return blocks;
}

/**
 * buildCylinder — 圆柱体
 * 逐层调用 buildCircle 的填充逻辑。yMin 到 yMin+height-1。
 *
 * @param {number} xCenter - 圆心 X
 * @param {number} yMin - 起始高度
 * @param {number} zCenter - 圆心 Z
 * @param {number} radius - 半径
 * @param {number} height - 层数
 * @param {number} [blockType=BlockType.STONE] - 方块类型
 * @returns {Array<{x:number,y:number,z:number,type:number}>}
 */
export function buildCylinder(xCenter, yMin, zCenter, radius, height, blockType = BlockType.STONE) {
  const startY = Math.round(yMin);
  const h = Math.round(height);
  const blocks = [];
  const seen = new Set();
  for (let dy = 0; dy < h; dy++) {
    const layer = buildCircle(xCenter, startY + dy, zCenter, radius, blockType);
    for (const b of layer) {
      pushBlock(blocks, seen, b.x, b.y, b.z, b.type);
    }
  }
  return blocks;
}

/**
 * buildArch — 拱门（两侧立柱 + 半圆形顶部）
 * 拱门是"空心"的：只放置拱门结构本身的方块，内部留空。
 *
 * @param {number} xCenter - 拱门中心 X
 * @param {number} yMin - 底部高度
 * @param {number} zCenter - 拱门中心 Z
 * @param {number} width - 拱门总宽度（直径）
 * @param {number} height - 总高度
 * @param {number} [blockType=BlockType.STONE] - 方块类型
 * @param {'x'|'z'} [axis='x'] - 'x'=沿X开口（立柱在Z两侧），'z'=沿Z开口（立柱在X两侧）
 * @returns {Array<{x:number,y:number,z:number,type:number}>}
 */
export function buildArch(xCenter, yMin, zCenter, width, height, blockType = BlockType.STONE, axis = 'x') {
  const cx = Math.round(xCenter);
  const cy0 = Math.round(yMin);
  const cz = Math.round(zCenter);
  const r = Math.floor(Math.round(width) / 2);
  const h = Math.round(height);
  // 半圆拱顶占 r+1 层（从拱脚线到顶端），立柱高度 = 总高 - 半圆层数
  const pillarHeight = h - (r + 1);
  const springY = cy0 + pillarHeight; // 拱脚线高度

  const blocks = [];
  const seen = new Set();

  // 两侧立柱
  for (let y = cy0; y < springY; y++) {
    if (axis === 'x') {
      pushBlock(blocks, seen, cx, y, cz - r, blockType);
      pushBlock(blocks, seen, cx, y, cz + r, blockType);
    } else {
      pushBlock(blocks, seen, cx - r, y, cz, blockType);
      pushBlock(blocks, seen, cx + r, y, cz, blockType);
    }
  }

  // 半圆形拱顶（上半圆轮廓，floor 取整保证曲率向内收）
  for (let dy = 0; dy <= r; dy++) {
    const y = springY + dy;
    if (y >= cy0 + h) break;
    const dz = Math.floor(Math.sqrt(Math.max(0, r * r - dy * dy)));
    if (axis === 'x') {
      if (dz === 0) {
        pushBlock(blocks, seen, cx, y, cz, blockType);
      } else {
        pushBlock(blocks, seen, cx, y, cz - dz, blockType);
        pushBlock(blocks, seen, cx, y, cz + dz, blockType);
      }
    } else {
      if (dz === 0) {
        pushBlock(blocks, seen, cx, y, cz, blockType);
      } else {
        pushBlock(blocks, seen, cx - dz, y, cz, blockType);
        pushBlock(blocks, seen, cx + dz, y, cz, blockType);
      }
    }
  }

  return blocks;
}

/**
 * buildPolygon — 正多边形实心平面（单层，XZ 平面）
 * 使用逐点射线法判断点在多边形内并填充。
 *
 * @param {number} xCenter - 中心 X
 * @param {number} y - 所在高度层
 * @param {number} zCenter - 中心 Z
 * @param {number} radius - 外接圆半径
 * @param {number} sides - 边数（3=三角形, 4=正方形, 5=五边形, 6=六边形...）
 * @param {number} [rotation=0] - 旋转角度（弧度）
 * @param {number} [blockType=BlockType.STONE] - 方块类型
 * @returns {Array<{x:number,y:number,z:number,type:number}>}
 */
export function buildPolygon(xCenter, y, zCenter, radius, sides, rotation = 0, blockType = BlockType.STONE) {
  const cx = Math.round(xCenter);
  const cy = Math.round(y);
  const cz = Math.round(zCenter);
  const r = Math.round(radius);
  const n = Math.round(sides);
  const rot = rotation;

  // 计算多边形顶点（浮点坐标用于射线判断）
  const vertices = [];
  for (let i = 0; i < n; i++) {
    const angle = rot + (2 * Math.PI * i) / n;
    vertices.push({
      x: cx + r * Math.cos(angle),
      z: cz + r * Math.sin(angle),
    });
  }

  // 射线法判断点是否在多边形内
  function pointInPolygon(px, pz) {
    let inside = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const vi = vertices[i];
      const vj = vertices[j];
      if ((vi.z > pz) !== (vj.z > pz) &&
          px < ((vj.x - vi.x) * (pz - vi.z)) / (vj.z - vi.z) + vi.x) {
        inside = !inside;
      }
    }
    return inside;
  }

  const blocks = [];
  const seen = new Set();
  // 扫描包围盒内所有整数格点
  for (let dx = -r; dx <= r; dx++) {
    for (let dz = -r; dz <= r; dz++) {
      const px = cx + dx;
      const pz = cz + dz;
      if (pointInPolygon(px, pz)) {
        pushBlock(blocks, seen, px, cy, pz, blockType);
      }
    }
  }
  return blocks;
}

/**
 * buildSpiralStairs — 螺旋楼梯
 * steps 级，每级绕中心旋转 2π/steps 弧度，总升高 height。
 * 踏步从中心延伸到外缘（radius≥2 时放中点+外缘两个踏步）。
 *
 * @param {number} xCenter - 中心 X
 * @param {number} yMin - 起始高度
 * @param {number} zCenter - 中心 Z
 * @param {number} radius - 楼梯半径
 * @param {number} height - 总升高
 * @param {number} steps - 级数
 * @param {number} [blockType=BlockType.STONE] - 方块类型
 * @returns {Array<{x:number,y:number,z:number,type:number}>}
 */
export function buildSpiralStairs(xCenter, yMin, zCenter, radius, height, steps, blockType = BlockType.STONE) {
  const cx = Math.round(xCenter);
  const cy0 = Math.round(yMin);
  const cz = Math.round(zCenter);
  const r = Math.max(1, Math.round(radius));
  const h = Math.round(height);
  const s = Math.round(steps);

  const blocks = [];
  const seen = new Set();

  for (let i = 0; i < s; i++) {
    const angle = (i * 2 * Math.PI) / s;
    const y = cy0 + Math.floor((i * h) / s);
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    // 外缘踏步
    const ox = cx + Math.round(r * cosA);
    const oz = cz + Math.round(r * sinA);
    pushBlock(blocks, seen, ox, y, oz, blockType);

    // 中部踏步（radius ≥ 2 时）
    if (r >= 2) {
      const mx = cx + Math.round((r / 2) * cosA);
      const mz = cz + Math.round((r / 2) * sinA);
      pushBlock(blocks, seen, mx, y, mz, blockType);
    }

    // 中心柱方块
    pushBlock(blocks, seen, cx, y, cz, blockType);
  }

  return blocks;
}
