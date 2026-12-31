/**
 * building-primitives.js — 体素建筑底层几何填充原语
 *
 * 设计约定：
 * - 所有函数均为纯函数，输入参数 + blocks 数组，输出追加到 blocks 数组末尾。
 * - 唯一例外是 clearArea：它是“删除”操作，返回过滤后的新数组，不修改传入数组。
 * - 每个方块格式统一为 { x, y, z, type }，type 为 BlockType 枚举的数字值（由调用方传入）。
 * - 坐标系统：y 为高度方向，x/z 为水平方向；所有范围包含边界点。
 */

/** 规范化坐标，返回 [min, max] */
function normRange(a, b) {
  return a <= b ? [a, b] : [b, a];
}

/**
 * fillBox — 填充实心长方体（包含所有边界点）
 * @param {Array} blocks 输出数组，追加 {x,y,z,type}
 * @param {number} type  BlockType 数字值
 */
export function fillBox(blocks, x1, y1, z1, x2, y2, z2, type) {
  [x1, x2] = normRange(x1, x2);
  [y1, y2] = normRange(y1, y2);
  [z1, z2] = normRange(z1, z2);
  for (let x = x1; x <= x2; x++) {
    for (let y = y1; y <= y2; y++) {
      for (let z = z1; z <= z2; z++) {
        blocks.push({ x, y, z, type });
      }
    }
  }
}

/**
 * fillHollowBox — 填充空心长方体外壳（1格厚）
 * 只填充位于 6 个面上的方块，内部全空。
 */
export function fillHollowBox(blocks, x1, y1, z1, x2, y2, z2, type) {
  [x1, x2] = normRange(x1, x2);
  [y1, y2] = normRange(y1, y2);
  [z1, z2] = normRange(z1, z2);
  for (let x = x1; x <= x2; x++) {
    for (let y = y1; y <= y2; y++) {
      for (let z = z1; z <= z2; z++) {
        // 位于任意一个面上即属于外壳
        const onFace =
          x === x1 || x === x2 ||
          y === y1 || y === y2 ||
          z === z1 || z === z2;
        if (onFace) blocks.push({ x, y, z, type });
      }
    }
  }
}

/**
 * fillCircle — 在 XZ 平面 y 高度填充圆形
 * @param {number} radius 半径（格）
 * @param {boolean} filled true=实心圆；false=只填充1格厚的圆环边
 * 使用距离公式 (x-cx)^2 + (z-cz)^2 <= radius^2
 */
export function fillCircle(blocks, cx, y, cz, radius, type, filled = true) {
  const r2 = radius * radius;
  const innerR2 = (radius - 1) * (radius - 1);
  const xMin = Math.floor(cx - radius);
  const xMax = Math.ceil(cx + radius);
  const zMin = Math.floor(cz - radius);
  const zMax = Math.ceil(cz + radius);
  for (let x = xMin; x <= xMax; x++) {
    for (let z = zMin; z <= zMax; z++) {
      const d2 = (x - cx) * (x - cx) + (z - cz) * (z - cz);
      if (d2 > r2) continue;
      // filled=false 时只保留最外一圈（距离 > radius-1）
      if (!filled && d2 > innerR2) {
        blocks.push({ x, y, z, type });
      } else if (filled) {
        blocks.push({ x, y, z, type });
      }
    }
  }
}

/**
 * fillCylinder — 填充圆柱体
 * @param {number} y1     起始高度
 * @param {number} height 层数（y1 .. y1+height-1）
 * @param {boolean} hollow true=只填充1格厚外壁，内部空
 */
export function fillCylinder(blocks, cx, y1, cz, radius, height, type, hollow = false) {
  for (let layer = 0; layer < height; layer++) {
    fillCircle(blocks, cx, y1 + layer, cz, radius, type, !hollow);
  }
}

/**
 * fillRing — 在 XZ 平面 y 高度填充环形
 * 条件：innerR < 距离 <= outerR
 */
export function fillRing(blocks, cx, y, cz, innerR, outerR, type) {
  const inner2 = innerR * innerR;
  const outer2 = outerR * outerR;
  const xMin = Math.floor(cx - outerR);
  const xMax = Math.ceil(cx + outerR);
  const zMin = Math.floor(cz - outerR);
  const zMax = Math.ceil(cz + outerR);
  for (let x = xMin; x <= xMax; x++) {
    for (let z = zMin; z <= zMax; z++) {
      const d2 = (x - cx) * (x - cx) + (z - cz) * (z - cz);
      if (d2 > inner2 && d2 <= outer2) {
        blocks.push({ x, y, z, type });
      }
    }
  }
}

/**
 * clearArea — 移除位于长方体内的所有方块
 * 注意：这是删除操作，返回过滤后的新数组，不修改传入数组。
 */
export function clearArea(blocks, x1, y1, z1, x2, y2, z2) {
  [x1, x2] = normRange(x1, x2);
  [y1, y2] = normRange(y1, y2);
  [z1, z2] = normRange(z1, z2);
  return blocks.filter((b) => {
    const inside =
      b.x >= x1 && b.x <= x2 &&
      b.y >= y1 && b.y <= y2 &&
      b.z >= z1 && b.z <= z2;
    return !inside;
  });
}

/**
 * hash — 坐标伪随机函数，返回 0~1 的浮点数
 * 用于装饰变化（同一坐标永远得到同一结果）。
 */
export function hash(x, z) {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
}
