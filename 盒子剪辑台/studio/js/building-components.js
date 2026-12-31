// @deprecated 过期：被 seq-foundation.js / seq-walls.js / seq-floors.js 等顺序构建阶段文件替代，仅作参考，将于未来版本移除
/**
 * building-components.js — 体素建筑组件库
 *
 * 建立在 building-primitives.js 之上，提供墙、地板、楼梯、屋顶、门窗等建筑构件。
 * 约定同 primitives：纯函数，方块格式 {x, y, z, type}。
 * 其中 buildRoom 是组合器，是本文件内唯一允许调用其他组件函数的函数。
 */

import {
  fillBox,
  fillHollowBox,
  fillCircle,
  clearArea,
} from './building-primitives.js?v=202612292140';
import { BlockType } from './block-types.js?v=202612292140';

/** 楼梯方向 → 每级位移 */
const STEP_DIR = {
  'x+': [1, 0],
  'x-': [-1, 0],
  'z+': [0, 1],
  'z-': [0, -1],
};

/** 取整数范围 [min,max] */
function range(a, b) {
  return a <= b ? [a, b] : [b, a];
}

/**
 * buildWall — 构建一面墙（1格厚，可带厚度与开口）
 *
 * 方向判定：x1==x2 → 墙沿 Z 轴延伸，厚度在 X 方向扩展；z1==z2 → 墙沿 X 轴延伸，厚度在 Z 方向扩展。
 * 开口 openings：[{x, y, z, w, h, direction}]，在开口处留出空洞（y..y+h-1，沿墙宽 w 格）。
 * @returns {Array} 开口信息数组，供后续填充门/窗。
 */
export function buildWall(blocks, x1, y1, z1, x2, y2, z2, thickness, material, openings = []) {
  [x1, x2] = range(x1, x2);
  [y1, y2] = range(y1, y2);
  [z1, z2] = range(z1, z2);
  thickness = Math.max(1, thickness | 0);

  const alongZ = x1 === x2; // 墙沿 Z 轴 → 厚度扩展在 X
  const tMin = alongZ ? x1 : z1;
  const tMax = tMin + thickness - 1; // 厚度向 +方向扩展

  /** 判断某格是否落在任一开口空洞内 */
  const inOpening = (px, py, pz) => {
    for (const o of openings) {
      // 开口沿墙方向展开宽度 w，垂直墙方向占满厚度
      let ox1, ox2, oz1, oz2;
      if (alongZ) {
        // 墙沿 Z：开口宽沿 Z，x 占满厚度
        ox1 = tMin; ox2 = tMax;
        oz1 = o.z; oz2 = o.z + o.w - 1;
      } else {
        // 墙沿 X：开口宽沿 X，z 占满厚度
        ox1 = o.x; ox2 = o.x + o.w - 1;
        oz1 = tMin; oz2 = tMax;
      }
      if (
        px >= ox1 && px <= ox2 &&
        pz >= oz1 && pz <= oz2 &&
        py >= o.y && py <= o.y + o.h - 1
      ) return true;
    }
    return false;
  };

  // 先填充墙轴面（1格厚的基准面），厚度扩展格在下方补
  for (let x = x1; x <= x2; x++) {
    for (let y = y1; y <= y2; y++) {
      for (let z = z1; z <= z2; z++) {
        if (inOpening(x, y, z)) continue;
        blocks.push({ x, y, z, type: material });
      }
    }
  }
  // 厚度扩展格（轴线上每格向厚度方向补 thickness-1 格）
  if (alongZ) {
    for (let t = 1; t < thickness; t++) {
      const px = tMin + t;
      for (let y = y1; y <= y2; y++) {
        for (let z = z1; z <= z2; z++) {
          if (!inOpening(px, y, z)) blocks.push({ x: px, y, z, type: material });
        }
      }
    }
  } else {
    for (let t = 1; t < thickness; t++) {
      const pz = tMin + t;
      for (let x = x1; x <= x2; x++) {
        for (let y = y1; y <= y2; y++) {
          if (!inOpening(x, y, pz)) blocks.push({ x, y, z: pz, type: material });
        }
      }
    }
  }

  // 返回开口边界信息（规范化后的副本）
  return openings.map((o) => ({ ...o }));
}

/**
 * buildFloor — 在 y 高度铺一层楼板（1格厚）
 * holes：[{x, z, w, d}] 在这些位置留空（楼梯井等）。
 */
export function buildFloor(blocks, x1, z1, x2, z2, y, material, holes = []) {
  [x1, x2] = range(x1, x2);
  [z1, z2] = range(z1, z2);
  const inHole = (px, pz) => {
    for (const h of holes) {
      if (px >= h.x && px <= h.x + h.w - 1 && pz >= h.z && pz <= h.z + h.d - 1) return true;
    }
    return false;
  };
  for (let x = x1; x <= x2; x++) {
    for (let z = z1; z <= z2; z++) {
      if (inHole(x, z)) continue;
      blocks.push({ x, y, z, type: material });
    }
  }
}

/**
 * buildStairs — 真正的阶梯状楼梯
 * 第 i 级：在 (x+dx*i, y..y+i, z+dz*i) 放置自下而上的实心柱（含支撑），
 * 即每级台阶升高1格。
 * @returns {{topX:number, topY:number, topZ:number}} 楼梯顶部坐标
 */
export function buildStairs(blocks, x, y, z, direction, height, material) {
  const [dx, dz] = STEP_DIR[direction] || [1, 0];
  for (let i = 0; i < height; i++) {
    const sx = x + dx * i;
    const sz = z + dz * i;
    // 从 y 到 y+i 的实心柱（第 i 级高度为 i+1 格，下方自然形成支撑）
    for (let yy = y; yy <= y + i; yy++) {
      blocks.push({ x: sx, y: yy, z: sz, type: material });
    }
  }
  return {
    topX: x + dx * (height - 1),
    topY: y + height - 1,
    topZ: z + dz * (height - 1),
  };
}

/**
 * buildRoof — 在 footprint 上方构建屋顶
 * @param {{x1:number,z1:number,x2:number,z2:number,y?:number}} footprint 底面范围
 * @param {'flat'|'gabled'|'hip'|'pyramid'|'spire'} type 屋顶形式
 * @param {number} height 层数 / 厚度
 * @param {number} material BlockType 数字值
 * @param {number} overhang 屋檐超出 footprint 的格数
 */
export function buildRoof(blocks, footprint, type, height, material, overhang = 1) {
  let [fx1, fx2] = range(footprint.x1, footprint.x2);
  let [fz1, fz2] = range(footprint.z1, footprint.z2);
  const baseY = footprint.y || 0;

  // 屋檐外挑
  fx1 -= overhang; fx2 += overhang;
  fz1 -= overhang; fz2 += overhang;

  switch (type) {
    case 'flat': {
      // 平顶：一层实心板（overhang 即边缘）
      fillBox(blocks, fx1, baseY, fz1, fx2, baseY + height - 1, fz2, material);
      break;
    }
    case 'gabled': {
      // 双坡：沿 X 轴方向逐层收窄 Z 宽度，形成三角形山墙
      for (let L = 0; L < height; L++) {
        const [z1, z2] = range(fz1 + L, fz2 - L);
        if (z1 > z2) break;
        fillBox(blocks, fx1, baseY + L, z1, fx2, baseY + L, z2, material);
      }
      break;
    }
    case 'hip':
    case 'pyramid': {
      // 四坡 / 尖顶：每升高1格，X 与 Z 各收1格，逐层收为一点
      for (let L = 0; L < height; L++) {
        const x1 = fx1 + L, x2 = fx2 - L;
        const z1 = fz1 + L, z2 = fz2 - L;
        if (x1 > x2 || z1 > z2) break;
        fillBox(blocks, x1, baseY + L, z1, x2, baseY + L, z2, material);
      }
      break;
    }
    case 'spire': {
      // 塔尖：逐层收窄到1格宽后，继续堆叠中心柱形成细高塔尖
      const cx = Math.round((fx1 + fx2) / 2);
      const cz = Math.round((fz1 + fz2) / 2);
      for (let L = 0; L < height; L++) {
        const x1 = fx1 + L, x2 = fx2 - L;
        const z1 = fz1 + L, z2 = fz2 - L;
        if (x1 <= x2 && z1 <= z2) {
          fillBox(blocks, x1, baseY + L, z1, x2, baseY + L, z2, material);
        } else {
          blocks.push({ x: cx, y: baseY + L, z: cz, type: material });
        }
      }
      break;
    }
    default:
      throw new Error(`buildRoof: unknown roof type "${type}"`);
  }
}

/**
 * buildDoor — 在 (x,z) 处放置一扇门（默认高2格，可参数化）
 * 先清除门位上的已有方块，再放置 doorHeight 个 DOOR 方块。
 * direction 记录门的朝向（'x+'|'x-'|'z+'|'z-'）。
 *
 * [V3 追加 doorHeight 参数] 默认 2 保持旧行为；传 8 则门高 8 格。
 */
export function buildDoor(blocks, x, y, z, direction, material = BlockType.DOOR, doorHeight = 2) {
  // 原地移除门位（y .. y+doorHeight-1）上已有的方块
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i];
    if (b.x === x && b.z === z) {
      for (let dy = 0; dy < doorHeight; dy++) {
        if (b.y === y + dy) {
          blocks.splice(i, 1);
          break;
        }
      }
    }
  }
  // 放置 doorHeight 格门方块（默认2格：y 与 y+1）
  for (let dy = 0; dy < doorHeight; dy++) {
    blocks.push({ x, y: y + dy, z, type: material });
  }
}

/**
 * buildWindow — 在墙上开窗洞并填充玻璃
 * 清除 width×height 洞口，填 GLASS，底部加1格木质窗台。
 * direction 决定墙面朝向（'x+'/'x-' → 墙沿 Z，窗宽沿 Z；'z+'/'z-' → 反之）。
 */
export function buildWindow(blocks, x, y, z, direction, width = 2, height = 2) {
  const alongZ = direction === 'x+' || direction === 'x-'; // 窗宽沿 Z
  const x1 = alongZ ? x : x;
  const x2 = alongZ ? x : x + width - 1;
  const z1 = alongZ ? z : z;
  const z2 = alongZ ? z + width - 1 : z;

  // 清除洞口已有方块（原地移除）
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i];
    if (
      b.x >= x1 && b.x <= x2 &&
      b.z >= z1 && b.z <= z2 &&
      b.y >= y && b.y <= y + height - 1
    ) blocks.splice(i, 1);
  }
  // 填充玻璃
  for (let xx = x1; xx <= x2; xx++) {
    for (let yy = y; yy <= y + height - 1; yy++) {
      for (let zz = z1; zz <= z2; zz++) {
        blocks.push({ x: xx, y: yy, z: zz, type: BlockType.GLASS });
      }
    }
  }
  // 底部窗台（木质，1格高）
  for (let xx = x1; xx <= x2; xx++) {
    for (let zz = z1; zz <= z2; zz++) {
      blocks.push({ x: xx, y: y - 1, z: zz, type: BlockType.WOOD });
    }
  }
}

/**
 * buildRoom — 组合器：构建一个完整房间
 * @param {{x:number,z:number,w:number,d:number,openings?:Array,interiorWalls?:Array,wallHeight?:number}} roomPlan
 *   openings: [{x, y, z, w, h, direction, type?('door'|'window')}]
 *   interiorWalls: [{x1,z1,x2,z2}] 内墙段
 * @param {number} floorY 地板高度
 */
export function buildRoom(blocks, roomPlan, floorY, wallMaterial, floorMaterial) {
  const { x, z, w, d, openings = [], interiorWalls = [] } = roomPlan;
  const wallHeight = roomPlan.wallHeight || 4;
  const wy1 = floorY + 1;
  const wy2 = floorY + wallHeight;

  // 1. 地板
  buildFloor(blocks, x, z, x + w - 1, z + d - 1, floorY, floorMaterial);

  // 2. 按开口朝向分配到四面外墙
  const wallOpenings = {
    north: openings.filter((o) => o.direction === 'z-'),
    south: openings.filter((o) => o.direction === 'z+'),
    west: openings.filter((o) => o.direction === 'x-'),
    east: openings.filter((o) => o.direction === 'x+'),
  };

  // 北墙（z）/ 南墙（z+d-1）：沿 X 轴
  buildWall(blocks, x, wy1, z, x + w - 1, wy2, z, 1, wallMaterial, wallOpenings.north);
  buildWall(blocks, x, wy1, z + d - 1, x + w - 1, wy2, z + d - 1, 1, wallMaterial, wallOpenings.south);
  // 西墙（x）/ 东墙（x+w-1）：沿 Z 轴
  buildWall(blocks, x, wy1, z, x, wy2, z + d - 1, 1, wallMaterial, wallOpenings.west);
  buildWall(blocks, x + w - 1, wy1, z, x + w - 1, wy2, z + d - 1, 1, wallMaterial, wallOpenings.east);

  // 3. 内墙段（无开口）
  for (const iw of interiorWalls) {
    buildWall(blocks, iw.x1, wy1, iw.z1, iw.x2, wy2, iw.z2, 1, wallMaterial, []);
  }

  // 4. 填充开口：门 or 窗
  for (const o of openings) {
    if (o.type === 'door') {
      buildDoor(blocks, o.x, o.y, o.z, o.direction);
    } else {
      buildWindow(blocks, o.x, o.y, o.z, o.direction, o.w || 2, o.h || 2);
    }
  }
}

/**
 * buildTorch — 在 (x,y,z) 贴墙放置火把（GLOWSTONE）
 * direction 指定贴哪面墙，调用方需预先把坐标算到墙面上。
 */
export function buildTorch(blocks, x, y, z, direction) {
  blocks.push({ x, y, z, type: BlockType.GLOWSTONE });
}
