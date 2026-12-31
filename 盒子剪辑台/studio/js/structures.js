/**
 * 场景模板库 - 程序化建筑/场景生成器
 * 每个生成器接收原点坐标和参数，返回方块数据数组
 * [{x, y, z, type}]
 */

import { BlockType } from './voxel.js?v=202612292140';

/* ============================================
   辅助函数
   ============================================ */

function addBlock(blocks, x, y, z, type) {
  blocks.push({ x, y, z, type });
}

/** 填充实心长方体 */
function fillBox(blocks, x1, y1, z1, x2, y2, z2, type) {
  const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
  const minZ = Math.min(z1, z2), maxZ = Math.max(z1, z2);
  for (let x = minX; x <= maxX; x++)
    for (let y = minY; y <= maxY; y++)
      for (let z = minZ; z <= maxZ; z++)
        addBlock(blocks, x, y, z, type);
}

/** 填充空心长方体（只有外壳） */
function fillHollowBox(blocks, x1, y1, z1, x2, y2, z2, type) {
  const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
  const minZ = Math.min(z1, z2), maxZ = Math.max(z1, z2);
  for (let x = minX; x <= maxX; x++)
    for (let y = minY; y <= maxY; y++)
      for (let z = minZ; z <= maxZ; z++) {
        if (x === minX || x === maxX || y === minY || y === maxY || z === minZ || z === maxZ)
          addBlock(blocks, x, y, z, type);
      }
}

/** 填充圆形区域（XZ平面） */
function fillCircle(blocks, cx, y, cz, radius, type, filled = true) {
  const r2 = radius * radius;
  for (let x = -radius; x <= radius; x++) {
    for (let z = -radius; z <= radius; z++) {
      const d2 = x * x + z * z;
      if (filled ? d2 <= r2 : (d2 <= r2 && d2 > (radius - 1) * (radius - 1))) {
        addBlock(blocks, cx + x, y, cz + z, type);
      }
    }
  }
}

/** 填充圆柱体 */
function fillCylinder(blocks, cx, y1, cz, radius, height, type, hollow = false) {
  for (let dy = 0; dy < height; dy++) {
    fillCircle(blocks, cx, y1 + dy, cz, radius, type, !hollow);
  }
}

/** 伪随机（基于坐标） */
function hash(x, z) {
  let h = x * 374761393 + z * 668265263;
  h = (h ^ (h >> 13)) * 1274126177;
  return ((h ^ (h >> 16)) & 0xffff) / 0xffff;
}

/* ============================================
   城堡生成器
   ============================================ */
export function generateCastle(ox, oy, oz, params = {}) {
  const { wallHeight = 7, towerHeight = 11, wallSize = 12 } = params;
  const blocks = [];
  const half = Math.floor(wallSize / 2);
  const gateHalfW = 2;
  const gateH = 5;

  // 四面城墙
  for (let i = -half; i <= half; i++) {
    for (let y = 0; y < wallHeight; y++) {
      // 北墙
      addBlock(blocks, ox + i, oy + y, oz - half, BlockType.STONE);
      // 南墙（留城门）
      if (Math.abs(i) > gateHalfW || y >= gateH) {
        addBlock(blocks, ox + i, oy + y, oz + half, BlockType.STONE);
      }
      // 西墙
      addBlock(blocks, ox - half, oy + y, oz + i, BlockType.STONE);
      // 东墙
      addBlock(blocks, ox + half, oy + y, oz + i, BlockType.STONE);
    }
  }

  // 垛口
  for (let i = -half; i <= half; i += 2) {
    addBlock(blocks, ox + i, oy + wallHeight, oz - half, BlockType.STONE);
    if (Math.abs(i) > gateHalfW) {
      addBlock(blocks, ox + i, oy + wallHeight, oz + half, BlockType.STONE);
    }
    addBlock(blocks, ox - half, oy + wallHeight, oz + i, BlockType.STONE);
    addBlock(blocks, ox + half, oy + wallHeight, oz + i, BlockType.STONE);
  }

  // 四角塔楼
  const corners = [[-half, -half], [-half, half], [half, -half], [half, half]];
  for (const [cx, cz] of corners) {
    for (let y = 0; y < towerHeight; y++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          // 顶部收窄
          if (y >= towerHeight - 2 && Math.abs(dx) + Math.abs(dz) > 1) continue;
          addBlock(blocks, ox + cx + dx, oy + y, oz + cz + dz, BlockType.STONE);
        }
      }
    }
    // 塔顶尖
    addBlock(blocks, ox + cx, oy + towerHeight, oz + cz, BlockType.STONE);
  }

  // 城门拱形装饰
  for (let y = gateH; y <= gateH + 1; y++) {
    addBlock(blocks, ox - gateHalfW, oy + y, oz + half, BlockType.STONE);
    addBlock(blocks, ox + gateHalfW, oy + y, oz + half, BlockType.STONE);
  }
  addBlock(blocks, ox, oy + gateH + 1, oz + half, BlockType.STONE);

  // 城内地面
  for (let x = -half + 1; x < half; x++) {
    for (let z = -half + 1; z < half; z++) {
      addBlock(blocks, ox + x, oy - 1, oz + z, BlockType.STONE);
    }
  }

  return blocks;
}

/* ============================================
   房屋生成器
   ============================================ */
export function generateHouse(ox, oy, oz, params = {}) {
  const { width = 5, depth = 6, wallH = 4 } = params;
  const blocks = [];
  const hw = Math.floor(width / 2);
  const hd = Math.floor(depth / 2);

  // 墙壁
  fillHollowBox(blocks, ox - hw, oy, oz - hd, ox + hw, oy + wallH - 1, oz + hd, BlockType.WOOD);

  // 门（前面中间）
  // 清除门位置的方块
  const doorBlocks = new Set();
  for (let y = 0; y < 3; y++) {
    doorBlocks.add(`${ox},${oy + y},${oz + hd}`);
  }

  // 过滤掉门位置的方块
  const filtered = blocks.filter(b => !doorBlocks.has(`${b.x},${b.y},${b.z}`));
  filtered.length = 0; // 清空
  blocks.push(...filtered);

  // 重新生成墙壁（跳过门）
  blocks.length = 0;
  for (let x = -hw; x <= hw; x++) {
    for (let y = 0; y < wallH; y++) {
      for (let z = -hd; z <= hd; z++) {
        const isWall = x === -hw || x === hw || z === -hd || z === hd;
        if (!isWall) continue;
        // 跳过门
        if (z === hd && Math.abs(x) <= 1 && y < 3) continue;
        addBlock(blocks, ox + x, oy + y, oz + z, BlockType.WOOD);
      }
    }
  }

  // 屋顶（三角形）
  const roofBase = oy + wallH;
  const roofHalf = hw + 1;
  for (let layer = 0; layer <= roofHalf; layer++) {
    for (let z = -(hd + 1); z <= hd + 1; z++) {
      addBlock(blocks, ox - roofHalf + layer, roofBase + layer, oz + z, BlockType.WOOD);
      addBlock(blocks, ox + roofHalf - layer, roofBase + layer, oz + z, BlockType.WOOD);
    }
  }

  // 地板
  for (let x = -hw + 1; x < hw; x++) {
    for (let z = -hd + 1; z < hd; z++) {
      addBlock(blocks, ox + x, oy - 1, oz + z, BlockType.WOOD);
    }
  }

  return blocks;
}

/* ============================================
   村庄生成器（多栋房屋 + 小路）
   ============================================ */
export function generateVillage(ox, oy, oz, params = {}) {
  const { houseCount = 4, spread = 12 } = params;
  const blocks = [];

  // 放置多栋房屋
  const positions = [
    [-spread, 0, -spread],
    [spread, 0, -spread],
    [-spread, 0, spread],
    [spread, 0, spread],
    [0, 0, -spread * 1.2],
    [0, 0, spread * 1.2],
    [-spread * 1.2, 0, 0],
    [spread * 1.2, 0, 0],
  ];

  for (let i = 0; i < Math.min(houseCount, positions.length); i++) {
    const [px, , pz] = positions[i];
    const houseBlocks = generateHouse(ox + px, oy, oz + pz, {
      width: 4 + (hash(px, pz) * 3 | 0),
      depth: 5 + (hash(pz, px) * 3 | 0),
      wallH: 3 + (hash(px + 1, pz) * 2 | 0),
    });
    blocks.push(...houseBlocks);
  }

  // 小路（连接房屋的碎石路）
  for (let i = 0; i < positions.length - 1; i += 2) {
    const [x1, , z1] = positions[i];
    const [x2, , z2] = positions[i + 1] || [0, 0, 0];
    // 简单的直线小路
    const steps = Math.max(Math.abs(x2 - x1), Math.abs(z2 - z1));
    for (let s = 0; s <= steps; s++) {
      const t = steps > 0 ? s / steps : 0;
      const sx = Math.round(x1 + (x2 - x1) * t);
      const sz = Math.round(z1 + (z2 - z1) * t);
      for (let w = -1; w <= 1; w++) {
        addBlock(blocks, ox + sx + w, oy - 1, oz + sz, BlockType.SAND);
        addBlock(blocks, ox + sx, oy - 1, oz + sz + w, BlockType.SAND);
      }
    }
  }

  // 中心水井
  fillCylinder(blocks, ox, oy, oz, 1, 2, BlockType.STONE, true);
  addBlock(blocks, ox, oy + 2, oz, BlockType.STONE);

  return blocks;
}

/* ============================================
   树木生成器
   ============================================ */
function generateTree(blocks, tx, ty, tz) {
  // 树干
  const trunkHeight = 4 + Math.floor(hash(tx, tz) * 3);
  for (let y = 0; y < trunkHeight; y++) {
    addBlock(blocks, tx, ty + y, tz, BlockType.WOOD);
  }
  // 树冠
  const canopyY = ty + trunkHeight;
  for (let dy = 0; dy <= 1; dy++) {
    const r = dy === 0 ? 2 : 1;
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (Math.abs(dx) === r && Math.abs(dz) === r && hash(tx + dx, tz + dz) > 0.5) continue;
        addBlock(blocks, tx + dx, canopyY + dy, tz + dz, BlockType.LEAVES);
      }
    }
  }
  // 顶部
  addBlock(blocks, tx, canopyY + 2, tz, BlockType.LEAVES);
}

/* ============================================
   森林生成器
   ============================================ */
export function generateForest(ox, oy, oz, params = {}) {
  const { radius = 15, density = 0.15 } = params;
  const blocks = [];

  // 草地地面
  for (let x = -radius; x <= radius; x++) {
    for (let z = -radius; z <= radius; z++) {
      if (x * x + z * z > radius * radius) continue;
      addBlock(blocks, ox + x, oy - 1, oz + z, BlockType.GRASS);
    }
  }

  // 随机放置树木
  for (let x = -radius + 2; x <= radius - 2; x++) {
    for (let z = -radius + 2; z <= radius - 2; z++) {
      if (x * x + z * z > (radius - 2) * (radius - 2)) continue;
      if (hash(ox + x, oz + z) > density) continue;

      // 树高 4-6
      const treeH = 4 + (hash(ox + x + 100, oz + z) * 3 | 0);

      // 树干
      for (let y = 0; y < treeH; y++) {
        addBlock(blocks, ox + x, oy + y, oz + z, BlockType.WOOD);
      }

      // 树冠
      const canopyY = oy + treeH;
      for (let dy = -1; dy <= 1; dy++) {
        const r = dy === 0 ? 2 : 1;
        for (let dx = -r; dx <= r; dx++) {
          for (let dz = -r; dz <= r; dz++) {
            if (Math.abs(dx) === r && Math.abs(dz) === r && dy !== 0) continue;
            if (dx === 0 && dz === 0 && dy < 1) continue; // 树干位置
            addBlock(blocks, ox + x + dx, canopyY + dy, oz + z + dz, BlockType.LEAVES);
          }
        }
      }
      // 顶部
      addBlock(blocks, ox + x, canopyY + 2, oz + z, BlockType.LEAVES);
    }
  }

  return blocks;
}

/* ============================================
   石拱桥生成器
   ============================================ */
export function generateBridge(ox, oy, oz, params = {}) {
  const { length = 12, width = 3, archHeight = 4 } = params;
  const blocks = [];
  const halfL = Math.floor(length / 2);
  const halfW = Math.floor(width / 2);

  // 桥面
  for (let x = -halfL; x <= halfL; x++) {
    for (let z = -halfW; z <= halfW; z++) {
      addBlock(blocks, ox + x, oy + archHeight, oz + z, BlockType.STONE);
    }
  }

  // 桥栏杆
  for (let x = -halfL; x <= halfL; x++) {
    addBlock(blocks, ox + x, oy + archHeight + 1, oz - halfW, BlockType.STONE);
    addBlock(blocks, ox + x, oy + archHeight + 1, oz + halfW, BlockType.STONE);
  }

  // 拱形支撑
  for (let x = -halfL; x <= halfL; x++) {
    // 桥墩
    if (x === -halfL || x === halfL || x === 0) {
      for (let y = 0; y < archHeight; y++) {
        addBlock(blocks, ox + x, oy + y, oz - halfW, BlockType.STONE);
        addBlock(blocks, ox + x, oy + y, oz + halfW, BlockType.STONE);
      }
    }
  }

  // 拱形（半圆）
  const archRadius = Math.floor(length / 3);
  for (let angle = 0; angle <= Math.PI; angle += 0.15) {
    const ax = Math.round(Math.cos(angle) * archRadius);
    const ay = Math.round(Math.sin(angle) * archRadius);
    for (let z = -halfW; z <= halfW; z++) {
      addBlock(blocks, ox + ax, oy + ay, oz + z, BlockType.STONE);
    }
  }

  return blocks;
}

/* ============================================
   瞭望塔生成器
   ============================================ */
export function generateTower(ox, oy, oz, params = {}) {
  const { height = 15, radius = 2 } = params;
  const blocks = [];

  // 塔身（圆柱）
  for (let y = 0; y < height; y++) {
    fillCircle(blocks, ox, oy + y, oz, radius, BlockType.STONE, false);
    // 内部空心
    if (y > 0 && y < height - 1) {
      fillCircle(blocks, ox, oy + y, oz, radius - 1, BlockType.AIR, true);
    }
  }

  // 塔顶平台
  fillCircle(blocks, ox, oy + height, oz, radius + 1, BlockType.STONE, true);

  // 垛口
  for (let a = 0; a < Math.PI * 2; a += 0.5) {
    const dx = Math.round(Math.cos(a) * (radius + 1));
    const dz = Math.round(Math.sin(a) * (radius + 1));
    addBlock(blocks, ox + dx, oy + height + 1, oz + dz, BlockType.STONE);
  }

  // 螺旋楼梯（简化为中央柱）
  for (let y = 1; y < height; y++) {
    addBlock(blocks, ox, oy + y, oz, BlockType.WOOD);
  }

  return blocks;
}

/* ============================================
   营地生成器（篝火 + 帐篷）
   ============================================ */
export function generateCamp(ox, oy, oz) {
  const blocks = [];

  // 篝火（石头围一圈 + 木头）
  const firePositions = [
    [-1, 0], [1, 0], [0, -1], [0, 1],
    [-1, -1], [1, -1], [-1, 1], [1, 1]
  ];
  for (const [dx, dz] of firePositions) {
    addBlock(blocks, ox + dx, oy, oz + dz, BlockType.STONE);
  }
  addBlock(blocks, ox, oy + 1, oz, BlockType.WOOD);
  addBlock(blocks, ox - 1, oy + 1, oz, BlockType.WOOD);
  addBlock(blocks, ox + 1, oy + 1, oz, BlockType.WOOD);
  addBlock(blocks, ox, oy + 1, oz - 1, BlockType.WOOD);

  // 帐篷（用木头和树叶搭建的三角结构）
  const tentOffsets = [[5, 0], [-5, 0], [0, 5]];
  for (const [tx, tz] of tentOffsets) {
    // 帐篷框架
    for (let y = 0; y < 3; y++) {
      addBlock(blocks, ox + tx, oy + y, oz + tz, BlockType.WOOD);
      addBlock(blocks, ox + tx + 1, oy + y, oz + tz, BlockType.WOOD);
      addBlock(blocks, ox + tx - 1, oy + y, oz + tz, BlockType.WOOD);
    }
    // 帐篷顶（树叶覆盖）
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        addBlock(blocks, ox + tx + dx, oy + 3, oz + tz + dz, BlockType.LEAVES);
        if (Math.abs(dx) < 2) {
          addBlock(blocks, ox + tx + dx, oy + 4, oz + tz + dz, BlockType.LEAVES);
        }
      }
    }
  }

  // 地面（碎石/泥土）
  for (let x = -7; x <= 7; x++) {
    for (let z = -7; z <= 7; z++) {
      if (x * x + z * z <= 49) {
        addBlock(blocks, ox + x, oy - 1, oz + z, BlockType.DIRT);
      }
    }
  }

  return blocks;
}

/* ============================================
   生成器注册表 - 通过名称查找生成器
   ============================================ */
function generateRocks(ox, oy, oz) {
  const blocks = [];
  addBlock(blocks, ox, oy + 1, oz, BlockType.STONE);
  addBlock(blocks, ox + 1, oy + 1, oz, BlockType.STONE);
  addBlock(blocks, ox, oy + 1, oz + 1, BlockType.STONE);
  addBlock(blocks, ox, oy + 2, oz, BlockType.STONE);
  addBlock(blocks, ox + 3, oy + 1, oz + 2, BlockType.STONE);
  addBlock(blocks, ox + 3, oy + 2, oz + 2, BlockType.STONE);
  addBlock(blocks, ox - 2, oy + 1, oz - 3, BlockType.DIRT);
  addBlock(blocks, ox - 2, oy + 1, oz - 2, BlockType.STONE);
  return blocks;
}

function generateFlowers(ox, oy, oz) {
  const blocks = [];
  for (let x = -2; x <= 2; x++) {
    for (let z = -2; z <= 2; z++) {
      if ((x + z + 2) % 2 === 0) {
        addBlock(blocks, ox + x, oy + 1, oz + z, BlockType.FLOWER);
      }
    }
  }
  return blocks;
}

function generatePond(ox, oy, oz) {
  const blocks = [];
  fillCircle(blocks, ox, oy + 1, oz, 2, BlockType.WATER, true);
  for (let x = -3; x <= 3; x++) {
    for (let z = -3; z <= 3; z++) {
      const d = x * x + z * z;
      if (d >= 7 && d <= 9) {
        addBlock(blocks, ox + x, oy + 1, oz + z, BlockType.SAND);
      }
    }
  }
  return blocks;
}

function generateBonfire(ox, oy, oz) {
  const blocks = [];
  addBlock(blocks, ox, oy + 1, oz - 1, BlockType.STONE);
  addBlock(blocks, ox, oy + 1, oz + 1, BlockType.STONE);
  addBlock(blocks, ox - 1, oy + 1, oz, BlockType.STONE);
  addBlock(blocks, ox + 1, oy + 1, oz, BlockType.STONE);
  addBlock(blocks, ox - 1, oy + 1, oz - 1, BlockType.WOOD);
  addBlock(blocks, ox + 1, oy + 1, oz + 1, BlockType.WOOD);
  addBlock(blocks, ox, oy + 2, oz, BlockType.FIRE);
  addBlock(blocks, ox, oy + 3, oz, BlockType.FIRE);
  return blocks;
}

function generateFlag(ox, oy, oz) {
  const blocks = [];
  for (let i = 1; i <= 5; i++) addBlock(blocks, ox, oy + i, oz, BlockType.WOOD);
  addBlock(blocks, ox + 1, oy + 4, oz, BlockType.BRICK);
  addBlock(blocks, ox + 2, oy + 4, oz, BlockType.BRICK);
  addBlock(blocks, ox + 1, oy + 5, oz, BlockType.BRICK);
  return blocks;
}

function generateChest(ox, oy, oz) {
  const blocks = [];
  addBlock(blocks, ox, oy + 1, oz, BlockType.WOOD);
  addBlock(blocks, ox + 1, oy + 1, oz, BlockType.WOOD);
  addBlock(blocks, ox, oy + 1, oz + 1, BlockType.WOOD);
  addBlock(blocks, ox + 1, oy + 1, oz + 1, BlockType.WOOD);
  addBlock(blocks, ox, oy + 2, oz, BlockType.TENT);
  addBlock(blocks, ox + 1, oy + 2, oz, BlockType.TENT);
  addBlock(blocks, ox, oy + 2, oz + 1, BlockType.TENT);
  addBlock(blocks, ox + 1, oy + 2, oz + 1, BlockType.TENT);
  return blocks;
}

function generateThrone(ox, oy, oz) {
  const blocks = [];
  addBlock(blocks, ox, oy + 1, oz, BlockType.TENT);
  addBlock(blocks, ox + 1, oy + 1, oz, BlockType.TENT);
  addBlock(blocks, ox, oy + 2, oz - 1, BlockType.TENT);
  addBlock(blocks, ox + 1, oy + 2, oz - 1, BlockType.TENT);
  addBlock(blocks, ox, oy + 3, oz - 1, BlockType.TENT);
  addBlock(blocks, ox + 1, oy + 3, oz - 1, BlockType.TENT);
  addBlock(blocks, ox - 1, oy + 1, oz, BlockType.WOOD);
  addBlock(blocks, ox + 2, oy + 1, oz, BlockType.WOOD);
  addBlock(blocks, ox - 1, oy + 2, oz, BlockType.WOOD);
  addBlock(blocks, ox + 2, oy + 2, oz, BlockType.WOOD);
  return blocks;
}

function generateSignpost(ox, oy, oz) {
  const blocks = [];
  for (let i = 1; i <= 3; i++) addBlock(blocks, ox, oy + i, oz, BlockType.WOOD);
  addBlock(blocks, ox, oy + 3, oz + 1, BlockType.WOOD);
  addBlock(blocks, ox, oy + 4, oz + 1, BlockType.WOOD);
  addBlock(blocks, ox, oy + 3, oz - 1, BlockType.WOOD);
  return blocks;
}

export const STRUCTURE_GENERATORS = {
  castle: generateCastle,
  house: generateHouse,
  village: generateVillage,
  forest: generateForest,
  bridge: generateBridge,
  tower: generateTower,
  camp: generateCamp,
  rocks: generateRocks,
  flowers: generateFlowers,
  pond: generatePond,
  bonfire: generateBonfire,
  flag: generateFlag,
  chest: generateChest,
  throne: generateThrone,
  signpost: generateSignpost,
};

/**
 * 通过名称生成场景
 * @param {string} name - 场景名称
 * @param {number} x, y, z - 原点坐标
 * @param {object} params - 参数
 * @returns {Array<{x,y,z,type}>}
 */
export function generateStructure(name, x, y, z, params = {}) {
  const gen = STRUCTURE_GENERATORS[name];
  if (!gen) {
    console.warn(`Unknown structure: ${name}`);
    return [];
  }
  return gen(x, y, z, params);
}
