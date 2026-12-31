// @deprecated 过期：被规则引擎(building-grammar.js) + 顺序构建管线(building-sequencer.js)替代，仅作参考，将于未来版本移除
/**
 * building-programmer.js — 算法模板方案生成器
 *
 * 输入 intent（类型/楼层数/尺寸/关键特征/材质偏好），输出一份完整的 Programme 数据。
 * 生成后调用 validateProgramme 自检；本模块纯数据、无副作用、不调用 LLM、不依赖浏览器。
 */

import { validateProgramme } from './building-schema.js?v=202612292140';

/* 常用 BlockType 数值（与 voxel.js BlockType 对齐，此处硬编码以保持本模块零依赖） */
const MAT = {
  STONE: 3,
  BRICK: 9,
  ROOF: 10,
  COBBLESTONE: 18,
  STONE_BRICKS: 19,
  OAK_PLANKS: 31,
  GLASS: 42,
  QUARTZ: 49,
  GLOWSTONE: 64,
  WHITE_WOOL: 65,
};

/* ================ 通用工具 ================ */

/**
 * 把 intent.footprint 规范化为 {x1,z1,x2,z2}。
 * 支持 {w,d} 或直接给 {x1,z1,x2,z2}。默认锚定原点。
 */
function normalizeFootprint(fp) {
  if (!fp) return { x1: 0, z1: 0, x2: 9, z2: 7 }; // 默认 10x8
  if (fp.x1 !== undefined && fp.x2 !== undefined) {
    return {
      x1: Math.min(fp.x1, fp.x2),
      z1: Math.min(fp.z1, fp.z2),
      x2: Math.max(fp.x1, fp.x2),
      z2: Math.max(fp.z1, fp.z2),
    };
  }
  const w = fp.w || 10;
  const d = fp.d || 8;
  return { x1: 0, z1: 0, x2: w - 1, z2: d - 1 };
}

/** 合并用户材质偏好与默认值 */
function resolvePalette(intent, defaults) {
  const p = (intent && intent.material_palette) || {};
  return {
    exterior: p.exterior ?? defaults.exterior,
    roof: p.roof ?? defaults.roof,
    floor: p.floor ?? defaults.floor,
    interior: p.interior ?? defaults.interior,
  };
}

/* ================ 1. 乡村小屋 house ================ */

export function generateHouseProgramme(intent = {}) {
  const fp = normalizeFootprint(intent.footprint);
  const H = 4; // 层高
  const pal = resolvePalette(intent, {
    exterior: MAT.OAK_PLANKS,
    roof: MAT.BRICK,
    floor: MAT.OAK_PLANKS,
    interior: MAT.OAK_PLANKS,
  });

  // 首层：客厅(5x4) + 厨房(4x3) + 餐厅/玄关(6x4)，楼梯西北角
  const floor0 = {
    level: 0,
    y_base: 0,
    height: H,
    rooms: [
      { x: 4, z: 0, w: 5, d: 4, name: 'living', openings: [] },
      { x: 0, z: 3, w: 4, d: 3, name: 'kitchen', openings: [] },
      { x: 4, z: 4, w: 6, d: 4, name: 'dining', openings: [] },
    ],
    interior_walls: [
      { x1: 4, z1: 3, x2: 4, z2: 4 },   // 客厅/厨房分界
      { x1: 4, z1: 4, x2: 9, z2: 4 },   // 客厅/餐厅分界
    ],
    openings: [
      // 前墙（z=z2=7，z+）：1门+2窗
      { x: 4, y: 0, z: fp.z2, w: 1, h: 2, direction: 'z+', type: 'door' },
      { x: 1, y: 2, z: fp.z2, w: 2, h: 2, direction: 'z+', type: 'window' },
      { x: 7, y: 2, z: fp.z2, w: 2, h: 2, direction: 'z+', type: 'window' },
      // 左墙（x=x1=0，x-）：2窗
      { x: fp.x1, y: 2, z: 2, w: 1, h: 2, direction: 'x-', type: 'window' },
      { x: fp.x1, y: 2, z: 5, w: 1, h: 2, direction: 'x-', type: 'window' },
      // 右墙（x=x2=9，x+）：2窗
      { x: fp.x2, y: 2, z: 2, w: 1, h: 2, direction: 'x+', type: 'window' },
      { x: fp.x2, y: 2, z: 5, w: 1, h: 2, direction: 'x+', type: 'window' },
      // 后墙（z=z1=0，z-）：1窗
      { x: 4, y: 2, z: fp.z1, w: 2, h: 2, direction: 'z-', type: 'window' },
      // 内墙门：dining ↔ living（墙 z=4, x=4..9）
      { x: 6, y: 0, z: 4, w: 1, h: 2, direction: 'z+', type: 'door' },
      // 内墙门：kitchen ↔ living（墙 x=4, z=3..4）
      { x: 4, y: 0, z: 3, w: 1, h: 2, direction: 'x+', type: 'door' },
    ],
    stairs: { x: 0, y: 0, z: 0, direction: 'x+', height: H },
  };

  // 二层：主卧(5x4) + 次卧(4x3) + 卫生间(2x2) + 走廊(7x4)
  const floor1 = {
    level: 1,
    y_base: H,
    height: H,
    rooms: [
      { x: 0, z: 0, w: 5, d: 4, name: 'master_bedroom', openings: [] },
      { x: 5, z: 0, w: 4, d: 3, name: 'bedroom2', openings: [] },
      { x: 7, z: 4, w: 2, d: 2, name: 'bathroom', openings: [] },
      { x: 0, z: 4, w: 7, d: 4, name: 'hallway', openings: [] },
    ],
    interior_walls: [
      { x1: 5, z1: 0, x2: 5, z2: 3 },
      { x1: 0, z1: 4, x2: 6, z2: 4 },
    ],
    openings: [
      { x: 1, y: 2, z: fp.z1, w: 2, h: 2, direction: 'z-', type: 'window' },
      { x: 7, y: 2, z: fp.z1, w: 2, h: 2, direction: 'z-', type: 'window' },
      { x: fp.x2, y: 2, z: 2, w: 1, h: 2, direction: 'x+', type: 'window' },
      { x: fp.x2, y: 2, z: 6, w: 1, h: 2, direction: 'x+', type: 'window' },
      // 内墙门：master_bedroom ↔ hallway（墙 z=4, x=0..6）—— 楼梯出口在master内，此门让楼梯连通hallway
      { x: 2, y: 0, z: 4, w: 1, h: 2, direction: 'z+', type: 'door' },
      // 内墙门：master_bedroom ↔ bedroom2（墙 x=5, z=0..3）
      { x: 5, y: 0, z: 1, w: 1, h: 2, direction: 'x+', type: 'door' },
    ],
    stairs: null,
  };

  const roofHeight = Math.max(2, Math.round((fp.x2 - fp.x1 + 1) / 3));

  return {
    type: 'house',
    style: (intent && intent.style) || 'country',
    footprint: fp,
    floors: [floor0, floor1],
    roof: { type: 'gabled', height: roofHeight, material: pal.roof, overhang: 1 },
    foundation: { depth: 1, material: MAT.STONE },
    materials: pal,
    decorations: [
      { type: 'torch', x: 3, y: 2, z: fp.z2 - 1, direction: 'z+' },
      { type: 'torch', x: 5, y: 2, z: fp.z2 - 1, direction: 'z+' },
    ],
  };
}

/* ================ 2. 城堡 castle ================ */

export function generateCastleProgramme(intent = {}) {
  const fp = normalizeFootprint(intent.footprint || { w: 16, d: 16 });
  const H = 5;
  const pal = resolvePalette(intent, {
    exterior: MAT.STONE_BRICKS,
    roof: MAT.COBBLESTONE,
    floor: MAT.COBBLESTONE,
    interior: MAT.STONE_BRICKS,
  });

  // 四角楼（3x3）+ 中央主塔（5x5），内院留空
  const floor0 = {
    level: 0,
    y_base: 0,
    height: H,
    rooms: [
      { x: 0, z: 0, w: 3, d: 3, name: 'tower_nw', openings: [] },
      { x: fp.x2 - 2, z: 0, w: 3, d: 3, name: 'tower_ne', openings: [] },
      { x: 0, z: fp.z2 - 2, w: 3, d: 3, name: 'tower_sw', openings: [] },
      { x: fp.x2 - 2, z: fp.z2 - 2, w: 3, d: 3, name: 'tower_se', openings: [] },
      { x: 6, z: 6, w: 5, d: 5, name: 'keep', openings: [] },
    ],
    interior_walls: [],
    openings: [
      // 城门：前墙（z=z2）中央，宽3高4
      { x: 7, y: 0, z: fp.z2, w: 3, h: 4, direction: 'z+', type: 'door' },
      // 各角楼外窗
      { x: fp.x1, y: 2, z: 1, w: 1, h: 2, direction: 'x-', type: 'window' },
      { x: fp.x2, y: 2, z: 1, w: 1, h: 2, direction: 'x+', type: 'window' },
      { x: 1, y: 2, z: fp.z1, w: 1, h: 2, direction: 'z-', type: 'window' },
      { x: fp.x2 - 1, y: 2, z: fp.z1, w: 1, h: 2, direction: 'z-', type: 'window' },
    ],
    stairs: null,
  };

  // 垛口（merlons）装饰：沿屋顶边缘每隔1格突出1格
  const decorations = [];
  const topY = H;
  for (let x = fp.x1; x <= fp.x2; x += 2) {
    decorations.push({ type: 'merlon', x, y: topY, z: fp.z1, direction: 'z-' });
    decorations.push({ type: 'merlon', x, y: topY, z: fp.z2, direction: 'z+' });
  }
  for (let z = fp.z1; z <= fp.z2; z += 2) {
    decorations.push({ type: 'merlon', x: fp.x1, y: topY, z, direction: 'x-' });
    decorations.push({ type: 'merlon', x: fp.x2, y: topY, z, direction: 'x+' });
  }

  return {
    type: 'castle',
    style: (intent && intent.style) || 'fortified',
    footprint: fp,
    floors: [floor0],
    roof: { type: 'flat', height: 1, material: pal.roof, overhang: 0 },
    foundation: { depth: 2, material: MAT.STONE },
    materials: pal,
    decorations,
  };
}

/* ================ 3. 塔楼 tower ================ */

export function generateTowerProgramme(intent = {}) {
  const fp = normalizeFootprint(intent.footprint || { w: 7, d: 7 });
  const H = 4;
  const pal = resolvePalette(intent, {
    exterior: MAT.COBBLESTONE,
    roof: MAT.STONE_BRICKS,
    floor: MAT.COBBLESTONE,
    interior: MAT.COBBLESTONE,
  });

  // 每层整层为一个房间（中央螺旋楼梯沿墙绕行，每层转90°）
  const floors = [];
  const stairDirs = ['x+', 'z+', 'x-', 'z-'];
  const stairStarts = [
    { x: 1, z: 1 },
    { x: 4, z: 1 },
    { x: 4, z: 4 },
    { x: 1, z: 4 },
  ];

  for (let i = 0; i < 3; i++) {
    const openings = [];
    if (i === 0) {
      // 底层：门 + 2窗
      openings.push({ x: 3, y: 0, z: fp.z2, w: 1, h: 2, direction: 'z+', type: 'door' });
      openings.push({ x: 1, y: 2, z: fp.z1, w: 1, h: 2, direction: 'z-', type: 'window' });
      openings.push({ x: 5, y: 2, z: fp.z1, w: 1, h: 2, direction: 'z-', type: 'window' });
    } else {
      openings.push({ x: fp.x1, y: 2, z: 2, w: 1, h: 2, direction: 'x-', type: 'window' });
      openings.push({ x: fp.x2, y: 2, z: 4, w: 1, h: 2, direction: 'x+', type: 'window' });
    }

    floors.push({
      level: i,
      y_base: i * H,
      height: H,
      rooms: [
        { x: fp.x1, z: fp.z1, w: fp.x2 - fp.x1 + 1, d: fp.z2 - fp.z1 + 1, name: `floor_${i}`, openings: [] },
      ],
      interior_walls: [],
      openings,
      stairs: {
        x: stairStarts[i].x,
        y: i * H,
        z: stairStarts[i].z,
        direction: stairDirs[i],
        height: H,
      },
    });
  }

  return {
    type: 'tower',
    style: (intent && intent.style) || 'keep',
    footprint: fp,
    floors,
    roof: { type: 'spire', height: 4, material: pal.roof, overhang: 0 },
    foundation: { depth: 2, material: MAT.STONE },
    materials: pal,
    decorations: [
      { type: 'merlon', x: fp.x1, y: 3 * H, z: fp.z1, direction: 'z-' },
      { type: 'merlon', x: fp.x2, y: 3 * H, z: fp.z2, direction: 'z+' },
    ],
  };
}

/* ================ 4. 教堂 church ================ */

export function generateChurchProgramme(intent = {}) {
  const fp = normalizeFootprint(intent.footprint || { w: 12, d: 18 });
  const H = 6; // 中殿高（取 schema 上限）
  const pal = resolvePalette(intent, {
    exterior: MAT.STONE_BRICKS,
    roof: MAT.ROOF,
    floor: MAT.STONE_BRICKS,
    interior: MAT.STONE_BRICKS,
  });

  const floor0 = {
    level: 0,
    y_base: 0,
    height: H,
    rooms: [
      // 中殿（长向 Z）
      { x: 0, z: 5, w: 12, d: 8, name: 'nave', openings: [] },
      // 钟楼（入口端 Z-）
      { x: 4, z: 0, w: 3, d: 3, name: 'belfry', openings: [] },
      // 后殿（远端 Z+，半圆形近似为矩形段）
      { x: 3, z: 13, w: 6, d: 4, name: 'apse', openings: [] },
    ],
    interior_walls: [],
    openings: [
      // 正门（z=z1，z-）
      { x: 5, y: 0, z: fp.z1, w: 1, h: 2, direction: 'z-', type: 'door' },
      // 高侧窗：两侧高处各3窗
      { x: fp.x1, y: 3, z: 6, w: 1, h: 2, direction: 'x-', type: 'window' },
      { x: fp.x1, y: 3, z: 9, w: 1, h: 2, direction: 'x-', type: 'window' },
      { x: fp.x1, y: 3, z: 11, w: 1, h: 2, direction: 'x-', type: 'window' },
      { x: fp.x2, y: 3, z: 6, w: 1, h: 2, direction: 'x+', type: 'window' },
      { x: fp.x2, y: 3, z: 9, w: 1, h: 2, direction: 'x+', type: 'window' },
      { x: fp.x2, y: 3, z: 11, w: 1, h: 2, direction: 'x+', type: 'window' },
    ],
    stairs: null,
  };

  return {
    type: 'church',
    style: (intent && intent.style) || 'gothic',
    footprint: fp,
    floors: [floor0],
    roof: { type: 'gabled', height: 3, material: pal.roof, overhang: 1 },
    foundation: { depth: 1, material: MAT.STONE },
    materials: pal,
    decorations: [
      // 钟楼尖顶
      { type: 'spire', x: 5, y: H, z: 1, direction: 'up' },
      { type: 'torch', x: 0, y: 2, z: 8, direction: 'x+' },
      { type: 'torch', x: 11, y: 2, z: 8, direction: 'x-' },
    ],
  };
}

/* ================ 5. 现代建筑 modern ================ */

export function generateModernProgramme(intent = {}) {
  const fp = normalizeFootprint(intent.footprint || { w: 12, d: 10 });
  const H = 4;
  const pal = resolvePalette(intent, {
    exterior: MAT.QUARTZ,
    roof: MAT.STONE,
    floor: MAT.QUARTZ,
    interior: MAT.QUARTZ,
  });

  // 首层：开放式平面（少内墙）
  const floor0 = {
    level: 0,
    y_base: 0,
    height: H,
    rooms: [
      { x: 0, z: 0, w: 12, d: 10, name: 'open_plan', openings: [] },
    ],
    interior_walls: [],
    openings: [
      // 前门
      { x: 5, y: 0, z: fp.z2, w: 1, h: 2, direction: 'z+', type: 'door' },
      // 前墙大面积玻璃窗（4格宽落地窗）
      { x: 1, y: 1, z: fp.z2, w: 4, h: 3, direction: 'z+', type: 'window' },
      { x: 7, y: 1, z: fp.z2, w: 4, h: 3, direction: 'z+', type: 'window' },
      // 侧墙玻璃
      { x: fp.x1, y: 1, z: 3, w: 3, h: 3, direction: 'x-', type: 'window' },
      { x: fp.x2, y: 1, z: 3, w: 3, h: 3, direction: 'x+', type: 'window' },
    ],
    stairs: { x: 1, y: 0, z: 1, direction: 'z+', height: H },
  };

  // 二层：卧室 + 卫生间
  const floor1 = {
    level: 1,
    y_base: H,
    height: H,
    rooms: [
      { x: 0, z: 0, w: 8, d: 8, name: 'bedroom', openings: [] },
      { x: 9, z: 0, w: 3, d: 3, name: 'bathroom', openings: [] },
    ],
    interior_walls: [{ x1: 8, z1: 0, x2: 8, z2: 3 }],
    openings: [
      { x: 2, y: 1, z: fp.z2, w: 4, h: 3, direction: 'z+', type: 'window' },
      { x: 9, y: 1, z: fp.z2, w: 2, h: 2, direction: 'z+', type: 'window' },
      // 内墙门：bedroom ↔ bathroom（墙 x=8, z=0..3）
      { x: 8, y: 0, z: 1, w: 1, h: 2, direction: 'x+', type: 'door' },
    ],
    stairs: null,
  };

  return {
    type: 'modern',
    style: (intent && intent.style) || 'minimal',
    footprint: fp,
    floors: [floor0, floor1],
    roof: { type: 'flat', height: 1, material: pal.roof, overhang: 0 },
    foundation: { depth: 1, material: MAT.STONE },
    materials: pal,
    decorations: [
      { type: 'torch', x: 0, y: 2, z: fp.z2 - 1, direction: 'z+' },
      { type: 'torch', x: fp.x2, y: 2, z: fp.z2 - 1, direction: 'z+' },
    ],
  };
}

/* ================ 6. 通用入口 generateProgramme ================ */

const GENERATORS = {
  house: generateHouseProgramme,
  castle: generateCastleProgramme,
  tower: generateTowerProgramme,
  church: generateChurchProgramme,
  modern: generateModernProgramme,
};

/**
 * 根据 intent.type 分发到对应生成器，生成后自检。
 * 校验失败仅 console.warn，不抛异常（调用方决定是否采用）。
 */
export function generateProgramme(intent = {}) {
  const type = intent && intent.type;
  let gen = GENERATORS[type];
  if (!gen) {
    console.warn(`[programmer] 未知建筑类型 "${type}"，回退到 house`);
    gen = generateHouseProgramme;
  }
  const programme = gen(intent);
  const result = validateProgramme(programme);
  if (!result.valid) {
    console.warn(`[programmer] ${programme.type} 方案校验未通过:`, result.errors);
  }
  if (result.warnings.length) {
    console.warn(`[programmer] ${programme.type} 方案警告:`, result.warnings);
  }
  return programme;
}
