/**
 * 像素方块世界 - 体素引擎核心模块
 * 包含：方块定义、纹理图集、区块管理、世界生成、Coze 文字立墙
 */

import * as THREE from 'three';
import { SimplexNoise } from './noise.js?v=202612292140';

/* ============================================
   常量与配置
   ============================================ */
export const CHUNK_SIZE = 16;       // 区块XZ尺寸
export const CHUNK_HEIGHT = 256;    // 区块高度（支持完整导入大型建筑，最高218层+地面余量）
export const RENDER_DISTANCE = 4;   // 桌面端渲染距离（区块数）
export const MOBILE_RENDER_DISTANCE = 4; // 移动端渲染距离（与桌面端拉平）
export const SEA_LEVEL = 20;        // 海平面高度

/** 检测是否为移动端设备 */
export function isMobileDevice() {
  return /Android|iPhone|iPad|iPod|webOS/i.test(navigator.userAgent)
    || ('ontouchstart' in window && window.innerWidth < 1024);
}

/** 获取当前设备适用的渲染距离 */
export function getRenderDistance() {
  return isMobileDevice() ? MOBILE_RENDER_DISTANCE : RENDER_DISTANCE;
}

/* ============================================
   方块类型定义（已抽离至 block-types.js，此处 re-export 保持兼容）
   ============================================ */
import { BlockType, BlockNames } from './block-types.js?v=202612292140';
export { BlockType, BlockNames };

// 非固体方块（可穿过）
const NON_SOLID = new Set([BlockType.AIR, BlockType.WATER]);

// 方块是否为固体（用于碰撞检测）
export const isSolid = (type) => !NON_SOLID.has(type);

/* ============================================
   纹理图集系统
   每个方块面使用16x16像素贴图，排列在图集中
   ============================================ */
const TEX_SIZE = 16;         // 单个纹理尺寸
const ATLAS_COLS = 8;        // 图集列数
const ATLAS_ROWS = 8;        // 图集行数
const ATLAS_W = TEX_SIZE * ATLAS_COLS;  // 128px
const ATLAS_H = TEX_SIZE * ATLAS_ROWS;  // 128px

// 纹理索引定义
const TEX = {
  GRASS_TOP: 0, GRASS_SIDE: 1, DIRT: 2, STONE: 3, SAND: 4, WOOD_SIDE: 5, WOOD_TOP: 6, LEAVES: 7,
  WATER: 8, COZE_CYAN: 9, BRICK: 10, ROOF: 11, WINDOW: 12, DOOR: 13, FIRE: 14, FLOWER: 15,
  WHEAT: 16, PATH: 17, TENT: 18,
  COBBLESTONE: 19, STONE_BRICKS: 20, MOSSY_COBBLE: 21, MOSSY_STONE_BRICK: 22,
  DEEPSLATE: 23, DEEPSLATE_BRICKS: 24, BLACKSTONE: 25, BASALT: 26,
  ANDESITE: 27, DIORITE: 28, GRANITE: 29, CALCITE: 30, TUFF: 31,
  OAK_PLANKS: 32, SPRUCE_PLANKS: 33, BIRCH_PLANKS: 34, JUNGLE_PLANKS: 35,
  ACACIA_PLANKS: 36, DARK_OAK_PLANKS: 37, MANGROVE_PLANKS: 38, CHERRY_PLANKS: 39,
  BAMBOO_PLANKS: 40, CRIMSON_PLANKS: 41, WARPED_PLANKS: 42,
  GLASS: 43, OBSIDIAN: 44, CRAFTING_TABLE: 45, BOOKSHELF: 46,
  TNT: 47, FURNACE: 48, CHEST: 49, QUARTZ: 50,
  PRISMARINE: 51, TERRACOTTA: 52, MUD_BRICKS: 53, BONE: 54, SPONGE: 55,
  IRON: 56, GOLD: 57, DIAMOND: 58, EMERALD: 59,
  LAPIS: 60, REDSTONE: 61, COAL: 62, COPPER: 63,
};

// 每种方块的面纹理映射 { top, side, bottom }
const BLOCK_TEXTURES = {
  [BlockType.GRASS]: { top: TEX.GRASS_TOP, side: TEX.GRASS_SIDE, bottom: TEX.DIRT },
  [BlockType.DIRT]: { top: TEX.DIRT, side: TEX.DIRT, bottom: TEX.DIRT },
  [BlockType.STONE]: { top: TEX.STONE, side: TEX.STONE, bottom: TEX.STONE },
  [BlockType.SAND]: { top: TEX.SAND, side: TEX.SAND, bottom: TEX.SAND },
  [BlockType.WOOD]: { top: TEX.WOOD_TOP, side: TEX.WOOD_SIDE, bottom: TEX.WOOD_TOP },
  [BlockType.LEAVES]: { top: TEX.LEAVES, side: TEX.LEAVES, bottom: TEX.LEAVES },
  [BlockType.WATER]: { top: TEX.WATER, side: TEX.WATER, bottom: TEX.WATER },
  [BlockType.COZE_CYAN]: { top: TEX.COZE_CYAN, side: TEX.COZE_CYAN, bottom: TEX.COZE_CYAN },
  [BlockType.BRICK]: { top: TEX.BRICK, side: TEX.BRICK, bottom: TEX.BRICK },
  [BlockType.ROOF]: { top: TEX.ROOF, side: TEX.ROOF, bottom: TEX.ROOF },
  [BlockType.WINDOW]: { top: TEX.WINDOW, side: TEX.WINDOW, bottom: TEX.WINDOW },
  [BlockType.DOOR]: { top: TEX.DOOR, side: TEX.DOOR, bottom: TEX.DOOR },
  [BlockType.FIRE]: { top: TEX.FIRE, side: TEX.FIRE, bottom: TEX.FIRE },
  [BlockType.FLOWER]: { top: TEX.FLOWER, side: TEX.FLOWER, bottom: TEX.FLOWER },
  [BlockType.WHEAT]: { top: TEX.WHEAT, side: TEX.WHEAT, bottom: TEX.WHEAT },
  [BlockType.PATH]: { top: TEX.PATH, side: TEX.PATH, bottom: TEX.PATH },
  [BlockType.TENT]: { top: TEX.TENT, side: TEX.TENT, bottom: TEX.TENT },
  [BlockType.COBBLESTONE]: { top: TEX.COBBLESTONE, side: TEX.COBBLESTONE, bottom: TEX.COBBLESTONE },
  [BlockType.STONE_BRICKS]: { top: TEX.STONE_BRICKS, side: TEX.STONE_BRICKS, bottom: TEX.STONE_BRICKS },
  [BlockType.MOSSY_COBBLESTONE]: { top: TEX.MOSSY_COBBLE, side: TEX.MOSSY_COBBLE, bottom: TEX.MOSSY_COBBLE },
  [BlockType.MOSSY_STONE_BRICKS]: { top: TEX.MOSSY_STONE_BRICK, side: TEX.MOSSY_STONE_BRICK, bottom: TEX.MOSSY_STONE_BRICK },
  [BlockType.DEEPSLATE]: { top: TEX.DEEPSLATE, side: TEX.DEEPSLATE, bottom: TEX.DEEPSLATE },
  [BlockType.DEEPSLATE_BRICKS]: { top: TEX.DEEPSLATE_BRICKS, side: TEX.DEEPSLATE_BRICKS, bottom: TEX.DEEPSLATE_BRICKS },
  [BlockType.BLACKSTONE]: { top: TEX.BLACKSTONE, side: TEX.BLACKSTONE, bottom: TEX.BLACKSTONE },
  [BlockType.BASALT]: { top: TEX.BASALT, side: TEX.BASALT, bottom: TEX.BASALT },
  [BlockType.ANDESITE]: { top: TEX.ANDESITE, side: TEX.ANDESITE, bottom: TEX.ANDESITE },
  [BlockType.DIORITE]: { top: TEX.DIORITE, side: TEX.DIORITE, bottom: TEX.DIORITE },
  [BlockType.GRANITE]: { top: TEX.GRANITE, side: TEX.GRANITE, bottom: TEX.GRANITE },
  [BlockType.CALCITE]: { top: TEX.CALCITE, side: TEX.CALCITE, bottom: TEX.CALCITE },
  [BlockType.TUFF]: { top: TEX.TUFF, side: TEX.TUFF, bottom: TEX.TUFF },
  [BlockType.OAK_PLANKS]: { top: TEX.OAK_PLANKS, side: TEX.OAK_PLANKS, bottom: TEX.OAK_PLANKS },
  [BlockType.SPRUCE_PLANKS]: { top: TEX.SPRUCE_PLANKS, side: TEX.SPRUCE_PLANKS, bottom: TEX.SPRUCE_PLANKS },
  [BlockType.BIRCH_PLANKS]: { top: TEX.BIRCH_PLANKS, side: TEX.BIRCH_PLANKS, bottom: TEX.BIRCH_PLANKS },
  [BlockType.JUNGLE_PLANKS]: { top: TEX.JUNGLE_PLANKS, side: TEX.JUNGLE_PLANKS, bottom: TEX.JUNGLE_PLANKS },
  [BlockType.ACACIA_PLANKS]: { top: TEX.ACACIA_PLANKS, side: TEX.ACACIA_PLANKS, bottom: TEX.ACACIA_PLANKS },
  [BlockType.DARK_OAK_PLANKS]: { top: TEX.DARK_OAK_PLANKS, side: TEX.DARK_OAK_PLANKS, bottom: TEX.DARK_OAK_PLANKS },
  [BlockType.MANGROVE_PLANKS]: { top: TEX.MANGROVE_PLANKS, side: TEX.MANGROVE_PLANKS, bottom: TEX.MANGROVE_PLANKS },
  [BlockType.CHERRY_PLANKS]: { top: TEX.CHERRY_PLANKS, side: TEX.CHERRY_PLANKS, bottom: TEX.CHERRY_PLANKS },
  [BlockType.BAMBOO_PLANKS]: { top: TEX.BAMBOO_PLANKS, side: TEX.BAMBOO_PLANKS, bottom: TEX.BAMBOO_PLANKS },
  [BlockType.CRIMSON_PLANKS]: { top: TEX.CRIMSON_PLANKS, side: TEX.CRIMSON_PLANKS, bottom: TEX.CRIMSON_PLANKS },
  [BlockType.WARPED_PLANKS]: { top: TEX.WARPED_PLANKS, side: TEX.WARPED_PLANKS, bottom: TEX.WARPED_PLANKS },
  [BlockType.GLASS]: { top: TEX.GLASS, side: TEX.GLASS, bottom: TEX.GLASS },
  [BlockType.OBSIDIAN]: { top: TEX.OBSIDIAN, side: TEX.OBSIDIAN, bottom: TEX.OBSIDIAN },
  [BlockType.CRAFTING_TABLE]: { top: TEX.CRAFTING_TABLE, side: TEX.CRAFTING_TABLE, bottom: TEX.CRAFTING_TABLE },
  [BlockType.BOOKSHELF]: { top: TEX.BOOKSHELF, side: TEX.BOOKSHELF, bottom: TEX.BOOKSHELF },
  [BlockType.TNT]: { top: TEX.TNT, side: TEX.TNT, bottom: TEX.TNT },
  [BlockType.FURNACE]: { top: TEX.FURNACE, side: TEX.FURNACE, bottom: TEX.FURNACE },
  [BlockType.CHEST]: { top: TEX.CHEST, side: TEX.CHEST, bottom: TEX.CHEST },
  [BlockType.QUARTZ_BLOCK]: { top: TEX.QUARTZ, side: TEX.QUARTZ, bottom: TEX.QUARTZ },
  [BlockType.PRISMARINE]: { top: TEX.PRISMARINE, side: TEX.PRISMARINE, bottom: TEX.PRISMARINE },
  [BlockType.TERRACOTTA]: { top: TEX.TERRACOTTA, side: TEX.TERRACOTTA, bottom: TEX.TERRACOTTA },
  [BlockType.MUD_BRICKS]: { top: TEX.MUD_BRICKS, side: TEX.MUD_BRICKS, bottom: TEX.MUD_BRICKS },
  [BlockType.BONE_BLOCK]: { top: TEX.BONE, side: TEX.BONE, bottom: TEX.BONE },
  [BlockType.SPONGE]: { top: TEX.SPONGE, side: TEX.SPONGE, bottom: TEX.SPONGE },
  [BlockType.IRON_BLOCK]: { top: TEX.IRON, side: TEX.IRON, bottom: TEX.IRON },
  [BlockType.GOLD_BLOCK]: { top: TEX.GOLD, side: TEX.GOLD, bottom: TEX.GOLD },
  [BlockType.DIAMOND_BLOCK]: { top: TEX.DIAMOND, side: TEX.DIAMOND, bottom: TEX.DIAMOND },
  [BlockType.EMERALD_BLOCK]: { top: TEX.EMERALD, side: TEX.EMERALD, bottom: TEX.EMERALD },
  [BlockType.LAPIS_BLOCK]: { top: TEX.LAPIS, side: TEX.LAPIS, bottom: TEX.LAPIS },
  [BlockType.REDSTONE_BLOCK]: { top: TEX.REDSTONE, side: TEX.REDSTONE, bottom: TEX.REDSTONE },
  [BlockType.COAL_BLOCK]: { top: TEX.COAL, side: TEX.COAL, bottom: TEX.COAL },
  [BlockType.COPPER_BLOCK]: { top: TEX.COPPER, side: TEX.COPPER, bottom: TEX.COPPER },
  [BlockType.AMETHYST_BLOCK]: { top: TEX.DIAMOND, side: TEX.DIAMOND, bottom: TEX.DIAMOND },
  [BlockType.GLOWSTONE]: { top: TEX.SAND, side: TEX.SAND, bottom: TEX.SAND },
  [BlockType.WHITE_WOOL]: { top: TEX.OAK_PLANKS, side: TEX.OAK_PLANKS, bottom: TEX.OAK_PLANKS },
  [BlockType.RED_WOOL]: { top: TEX.OAK_PLANKS, side: TEX.OAK_PLANKS, bottom: TEX.OAK_PLANKS },
  [BlockType.BLUE_WOOL]: { top: TEX.OAK_PLANKS, side: TEX.OAK_PLANKS, bottom: TEX.OAK_PLANKS },
  [BlockType.GREEN_WOOL]: { top: TEX.OAK_PLANKS, side: TEX.OAK_PLANKS, bottom: TEX.OAK_PLANKS },
  [BlockType.YELLOW_WOOL]: { top: TEX.OAK_PLANKS, side: TEX.OAK_PLANKS, bottom: TEX.OAK_PLANKS },
  [BlockType.BLACK_WOOL]: { top: TEX.OAK_PLANKS, side: TEX.OAK_PLANKS, bottom: TEX.OAK_PLANKS },
  [BlockType.GRAVEL]: { top: TEX.COBBLESTONE, side: TEX.COBBLESTONE, bottom: TEX.COBBLESTONE },
  [BlockType.CLAY]: { top: TEX.STONE, side: TEX.STONE, bottom: TEX.STONE },
  [BlockType.NETHERRACK]: { top: TEX.BRICK, side: TEX.BRICK, bottom: TEX.BRICK },
  [BlockType.END_STONE]: { top: TEX.SAND, side: TEX.SAND, bottom: TEX.SAND },
  [BlockType.SOUL_SAND]: { top: TEX.DIRT, side: TEX.DIRT, bottom: TEX.DIRT },
  [BlockType.MOSS_BLOCK]: { top: TEX.GRASS_TOP, side: TEX.GRASS_SIDE, bottom: TEX.DIRT },
  [BlockType.OAK_STAIRS]: { top: TEX.OAK_PLANKS, side: TEX.OAK_PLANKS, bottom: TEX.OAK_PLANKS },
  [BlockType.SPRUCE_STAIRS]: { top: TEX.SPRUCE_PLANKS, side: TEX.SPRUCE_PLANKS, bottom: TEX.SPRUCE_PLANKS },
  [BlockType.BRICK_STAIRS]: { top: TEX.BRICK, side: TEX.BRICK, bottom: TEX.BRICK },
  [BlockType.STONE_STAIRS]: { top: TEX.STONE_BRICKS, side: TEX.STONE_BRICKS, bottom: TEX.STONE_BRICKS },
  [BlockType.OAK_SLAB]: { top: TEX.OAK_PLANKS, side: TEX.OAK_PLANKS, bottom: TEX.OAK_PLANKS },
  [BlockType.STONE_SLAB]: { top: TEX.STONE_BRICKS, side: TEX.STONE_BRICKS, bottom: TEX.STONE_BRICKS },
  [BlockType.BRICK_SLAB]: { top: TEX.BRICK, side: TEX.BRICK, bottom: TEX.BRICK },
  [BlockType.OAK_FENCE]: { top: TEX.OAK_PLANKS, side: TEX.OAK_PLANKS, bottom: TEX.OAK_PLANKS },
  [BlockType.SPRUCE_FENCE]: { top: TEX.SPRUCE_PLANKS, side: TEX.SPRUCE_PLANKS, bottom: TEX.SPRUCE_PLANKS },
  [BlockType.STONE_BRICK_WALL]: { top: TEX.STONE_BRICKS, side: TEX.STONE_BRICKS, bottom: TEX.STONE_BRICKS },
  [BlockType.LADDER]: { top: TEX.OAK_PLANKS, side: TEX.OAK_PLANKS, bottom: TEX.OAK_PLANKS },
  [BlockType.OAK_TRAPDOOR]: { top: TEX.OAK_PLANKS, side: TEX.OAK_PLANKS, bottom: TEX.OAK_PLANKS },
  [BlockType.IRON_TRAPDOOR]: { top: TEX.IRON, side: TEX.IRON, bottom: TEX.IRON },
  [BlockType.OAK_FENCE_GATE]: { top: TEX.OAK_PLANKS, side: TEX.OAK_PLANKS, bottom: TEX.OAK_PLANKS },
};

/** 伪随机数生成器（基于坐标，用于纹理像素变化） */
function hash(x, y) {
  let h = x * 374761393 + y * 668265263;
  h = (h ^ (h >> 13)) * 1274126177;
  return ((h ^ (h >> 16)) & 0xff) / 255;
}

/** 在 canvas 上绘制单个16x16纹理 */
function drawTexture(ctx, index, drawFn) {
  const col = index % ATLAS_COLS;
  const row = Math.floor(index / ATLAS_COLS);
  const x = col * TEX_SIZE;
  const y = row * TEX_SIZE;
  ctx.save();
  ctx.translate(x, y);
  drawFn(ctx);
  ctx.restore();
}

/** 填充基础色并添加噪声像素 */
function fillNoisy(ctx, baseR, baseG, baseB, noiseAmount = 20) {
  for (let py = 0; py < TEX_SIZE; py++) {
    for (let px = 0; px < TEX_SIZE; px++) {
      const n = (hash(px, py) - 0.5) * noiseAmount;
      const r = Math.max(0, Math.min(255, baseR + n));
      const g = Math.max(0, Math.min(255, baseG + n));
      const b = Math.max(0, Math.min(255, baseB + n));
      ctx.fillStyle = `rgb(${r|0},${g|0},${b|0})`;
      ctx.fillRect(px, py, 1, 1);
    }
  }
}

/** 创建纹理图集 Canvas */
function createAtlasCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  // 草地顶部 - 绿色带深绿斑点
  drawTexture(ctx, TEX.GRASS_TOP, (c) => {
    fillNoisy(c, 90, 160, 50, 30);
  });

  // 草地侧面 - 上部绿色，下部泥土色
  drawTexture(ctx, TEX.GRASS_SIDE, (c) => {
    fillNoisy(c, 134, 96, 67, 20);
    for (let py = 0; py < 4; py++) {
      for (let px = 0; px < TEX_SIZE; px++) {
        const n = (hash(px + 100, py + 100) - 0.5) * 30;
        const g = Math.max(0, Math.min(255, 140 + n));
        c.fillStyle = `rgb(${(70+n/2)|0},${g|0},${(40+n/3)|0})`;
        c.fillRect(px, py, 1, 1);
      }
    }
  });

  // 泥土
  drawTexture(ctx, TEX.DIRT, (c) => { fillNoisy(c, 134, 96, 67, 25); });

  // 石头
  drawTexture(ctx, TEX.STONE, (c) => {
    fillNoisy(c, 128, 128, 128, 25);
    for (let i = 0; i < 4; i++) {
      const sx = (hash(i, 42) * 14) | 0;
      const sy = (hash(i, 73) * 14) | 0;
      c.fillStyle = 'rgba(80,80,80,0.6)';
      c.fillRect(sx, sy, 2, 1);
      c.fillRect(sx + 1, sy + 1, 1, 1);
    }
  });

  // 沙子
  drawTexture(ctx, TEX.SAND, (c) => { fillNoisy(c, 220, 200, 130, 20); });

  // 木头侧面
  drawTexture(ctx, TEX.WOOD_SIDE, (c) => {
    fillNoisy(c, 120, 80, 50, 15);
    for (let px = 0; px < TEX_SIZE; px++) {
      if (hash(px, 999) > 0.6) {
        for (let py = 0; py < TEX_SIZE; py++) {
          c.fillStyle = 'rgba(80,55,30,0.4)';
          c.fillRect(px, py, 1, 1);
        }
      }
    }
  });

  // 木头顶部 - 年轮
  drawTexture(ctx, TEX.WOOD_TOP, (c) => {
    fillNoisy(c, 160, 120, 70, 15);
    const cx = 8, cy = 8;
    for (let py = 0; py < TEX_SIZE; py++) {
      for (let px = 0; px < TEX_SIZE; px++) {
        const dist = Math.sqrt((px - cx) ** 2 + (py - cy) ** 2);
        if ((dist | 0) % 3 === 0) {
          c.fillStyle = 'rgba(90,60,30,0.5)';
          c.fillRect(px, py, 1, 1);
        }
      }
    }
  });

  // 树叶
  drawTexture(ctx, TEX.LEAVES, (c) => {
    for (let py = 0; py < TEX_SIZE; py++) {
      for (let px = 0; px < TEX_SIZE; px++) {
        const n = hash(px + 50, py + 50);
        if (n > 0.15) {
          const v = 30 + (hash(px, py) * 40) | 0;
          c.fillStyle = `rgb(${(30+n*20)|0},${(100+v)|0},${(30+n*10)|0})`;
          c.fillRect(px, py, 1, 1);
        }
      }
    }
  });

  // 水
  drawTexture(ctx, TEX.WATER, (c) => {
    fillNoisy(c, 50, 130, 220, 15);
    for (let py = 2; py < TEX_SIZE; py += 4) {
      for (let px = 0; px < TEX_SIZE; px++) {
        const offset = ((hash(py, px + 200) * 3) | 0) - 1;
        const bx = px + offset;
        if (bx >= 0 && bx < TEX_SIZE) {
          c.fillStyle = 'rgba(80,170,255,0.4)';
          c.fillRect(bx, py, 1, 1);
        }
      }
    }
  });

  // === Coze 品牌粉色纹理 (#F46B95) ===
  drawTexture(ctx, TEX.COZE_CYAN, (c) => {
    fillNoisy(c, 244, 107, 149, 10);
  });

  // 砖块
  drawTexture(ctx, TEX.BRICK, (c) => {
    fillNoisy(c, 150, 70, 55, 18);
    for (let row = 0; row < 4; row++) {
      const yy = row * 4 + ((row % 2) ? 2 : 0);
      for (let px = 0; px < TEX_SIZE; px++) {
        c.fillStyle = 'rgba(230,220,210,0.18)';
        c.fillRect(px, yy, 1, 1);
      }
    }
    for (let col = 0; col < TEX_SIZE; col += 4) {
      for (let py = 0; py < TEX_SIZE; py++) {
        c.fillStyle = 'rgba(230,220,210,0.18)';
        c.fillRect(col, py, 1, 1);
      }
    }
  });

  // 屋顶瓦片
  drawTexture(ctx, TEX.ROOF, (c) => {
    fillNoisy(c, 165, 60, 40, 18);
    for (let row = 0; row < TEX_SIZE; row += 4) {
      const off = (row % 8) ? 2 : 0;
      for (let px = off; px < TEX_SIZE; px += 4) {
        c.fillStyle = 'rgba(120,30,20,0.55)';
        c.fillRect(px, row, 2, 2);
      }
    }
  });

  // 窗户（玻璃）
  drawTexture(ctx, TEX.WINDOW, (c) => {
    fillNoisy(c, 140, 200, 230, 8);
    c.fillStyle = 'rgba(90,70,40,0.9)';
    c.fillRect(0, 0, TEX_SIZE, 2);
    c.fillRect(0, TEX_SIZE - 2, TEX_SIZE, 2);
    c.fillRect(0, 0, 2, TEX_SIZE);
    c.fillRect(TEX_SIZE - 2, 0, 2, TEX_SIZE);
    c.fillRect(7, 2, 2, TEX_SIZE - 4);
    c.fillRect(2, 7, TEX_SIZE - 4, 2);
  });

  // 门
  drawTexture(ctx, TEX.DOOR, (c) => {
    fillNoisy(c, 150, 105, 60, 15);
    for (let px = 0; px < TEX_SIZE; px++) {
      if (hash(px, 301) > 0.55) {
        c.fillStyle = 'rgba(100,65,30,0.5)';
        c.fillRect(px, 0, 1, TEX_SIZE);
      }
    }
    c.fillStyle = 'rgba(60,40,20,0.7)';
    c.fillRect(10, 6, 3, 3);
  });

  // 火焰/篝火
  drawTexture(ctx, TEX.FIRE, (c) => {
    for (let py = 0; py < TEX_SIZE; py++) {
      for (let px = 0; px < TEX_SIZE; px++) {
        const n = hash(px + 40, py + 40);
        const r = 255;
        const g = 60 + (n * 160) | 0;
        const b = (n * 60) | 0;
        c.fillStyle = `rgb(${r},${g},${b})`;
        c.fillRect(px, py, 1, 1);
      }
    }
  });

  // 花（绿底点缀花朵）
  drawTexture(ctx, TEX.FLOWER, (c) => {
    fillNoisy(c, 70, 150, 50, 20);
    for (let i = 0; i < 5; i++) {
      const fx = (hash(i, 87) * 14) | 0;
      const fy = (hash(i, 33) * 14) | 0;
      c.fillStyle = i % 2 ? '#ff4d6d' : '#ffd23f';
      c.fillRect(fx, fy, 2, 2);
    }
  });

  // 小麦
  drawTexture(ctx, TEX.WHEAT, (c) => {
    fillNoisy(c, 160, 130, 60, 18);
    for (let px = 0; px < TEX_SIZE; px += 3) {
      c.fillStyle = 'rgba(240,200,90,0.7)';
      c.fillRect(px, 2, 1, TEX_SIZE - 4);
      c.fillRect(px - 1, 4, 1, 2);
      c.fillRect(px + 1, 5, 1, 3);
    }
  });

  // 路径（石板）
  drawTexture(ctx, TEX.PATH, (c) => {
    fillNoisy(c, 155, 150, 140, 22);
    for (let i = 0; i < 6; i++) {
      const sx = (hash(i, 17) * 12) | 0;
      const sy = (hash(i, 71) * 12) | 0;
      c.fillStyle = 'rgba(90,85,80,0.5)';
      c.fillRect(sx, sy, 3, 3);
    }
  });

  // 帐篷（帆布）
  drawTexture(ctx, TEX.TENT, (c) => {
    fillNoisy(c, 210, 195, 160, 14);
    for (let py = 0; py < TEX_SIZE; py++) {
      if (py % 3 === 0) {
        for (let px = 0; px < TEX_SIZE; px++) {
          c.fillStyle = 'rgba(150,130,100,0.25)';
          c.fillRect(px, py, 1, 1);
        }
      }
    }
  });


  // ===== 新增方块纹理 (TEX 19-63) =====
  const drawBrickTex = (c, r, g, b, mR, mG, mB) => {
    fillNoisy(c, r, g, b, 15);
    c.fillStyle = "rgb(" + mR + "," + mG + "," + mB + ")";
    for (let py = 0; py < TEX_SIZE; py += 4) {
      c.fillRect(0, py, TEX_SIZE, 1);
      const off = (py / 4) % 2 === 0 ? 0 : 4;
      for (let px = off; px < TEX_SIZE; px += 8) c.fillRect(px, py, 1, 4);
    }
  };
  const drawPlankTex = (c, r, g, b) => {
    fillNoisy(c, r, g, b, 12);
    c.fillStyle = "rgba(0,0,0,0.15)";
    for (let py = 0; py < TEX_SIZE; py += 4) c.fillRect(0, py, TEX_SIZE, 1);
    for (let px = 3; px < TEX_SIZE; px += 8) { c.fillRect(px, 0, 1, 4); c.fillRect(px + 4, 4, 1, 4); c.fillRect(px, 8, 1, 4); c.fillRect(px + 4, 12, 1, 4); }
  };
  const drawMetalTex = (c, r, g, b, hl) => {
    fillNoisy(c, r, g, b, 10);
    c.fillStyle = "rgba(" + hl + ",0.3)";
    c.fillRect(0, 0, TEX_SIZE, 2); c.fillRect(0, 0, 2, TEX_SIZE);
    c.fillStyle = "rgba(0,0,0,0.2)";
    c.fillRect(0, TEX_SIZE - 2, TEX_SIZE, 2); c.fillRect(TEX_SIZE - 2, 0, 2, TEX_SIZE);
  };

  drawTexture(ctx, TEX.COBBLESTONE, (c) => { fillNoisy(c, 120, 120, 120, 30); c.fillStyle = "rgba(60,60,60,0.3)"; for (let i = 0; i < 8; i++) { c.fillRect((i * 7) % 16, (i * 11) % 16, 3, 2); } });
  drawTexture(ctx, TEX.STONE_BRICKS, (c) => { drawBrickTex(c, 140, 140, 140, 100, 100, 100); });
  drawTexture(ctx, TEX.MOSSY_COBBLE, (c) => { fillNoisy(c, 100, 115, 95, 25); c.fillStyle = "rgba(40,80,30,0.4)"; for (let i = 0; i < 6; i++) c.fillRect((i*5)%16, (i*7)%16, 4, 3); });
  drawTexture(ctx, TEX.MOSSY_STONE_BRICK, (c) => { drawBrickTex(c, 120, 135, 110, 90, 100, 85); });
  drawTexture(ctx, TEX.DEEPSLATE, (c) => { fillNoisy(c, 50, 50, 55, 20); });
  drawTexture(ctx, TEX.DEEPSLATE_BRICKS, (c) => { drawBrickTex(c, 60, 60, 65, 40, 40, 45); });
  drawTexture(ctx, TEX.BLACKSTONE, (c) => { fillNoisy(c, 35, 30, 35, 15); });
  drawTexture(ctx, TEX.BASALT, (c) => { fillNoisy(c, 70, 65, 70, 20); c.fillStyle = "rgba(40,35,40,0.3)"; for (let px = 0; px < TEX_SIZE; px += 3) c.fillRect(px, 0, 1, TEX_SIZE); });
  drawTexture(ctx, TEX.ANDESITE, (c) => { fillNoisy(c, 155, 155, 155, 18); });
  drawTexture(ctx, TEX.DIORITE, (c) => { fillNoisy(c, 200, 200, 200, 15); });
  drawTexture(ctx, TEX.GRANITE, (c) => { fillNoisy(c, 170, 120, 100, 20); });
  drawTexture(ctx, TEX.CALCITE, (c) => { fillNoisy(c, 230, 225, 210, 10); });
  drawTexture(ctx, TEX.TUFF, (c) => { fillNoisy(c, 105, 105, 115, 20); });
  drawTexture(ctx, TEX.OAK_PLANKS, (c) => { drawPlankTex(c, 176, 136, 80); });
  drawTexture(ctx, TEX.SPRUCE_PLANKS, (c) => { drawPlankTex(c, 112, 80, 48); });
  drawTexture(ctx, TEX.BIRCH_PLANKS, (c) => { drawPlankTex(c, 216, 200, 152); });
  drawTexture(ctx, TEX.JUNGLE_PLANKS, (c) => { drawPlankTex(c, 160, 112, 64); });
  drawTexture(ctx, TEX.ACACIA_PLANKS, (c) => { drawPlankTex(c, 192, 112, 64); });
  drawTexture(ctx, TEX.DARK_OAK_PLANKS, (c) => { drawPlankTex(c, 80, 56, 32); });
  drawTexture(ctx, TEX.MANGROVE_PLANKS, (c) => { drawPlankTex(c, 128, 64, 48); });
  drawTexture(ctx, TEX.CHERRY_PLANKS, (c) => { drawPlankTex(c, 216, 160, 168); });
  drawTexture(ctx, TEX.BAMBOO_PLANKS, (c) => { drawPlankTex(c, 200, 184, 96); });
  drawTexture(ctx, TEX.CRIMSON_PLANKS, (c) => { drawPlankTex(c, 128, 32, 64); });
  drawTexture(ctx, TEX.WARPED_PLANKS, (c) => { drawPlankTex(c, 48, 96, 128); });
  drawTexture(ctx, TEX.GLASS, (c) => { c.fillStyle = "rgba(160,216,240,0.4)"; c.fillRect(0, 0, TEX_SIZE, TEX_SIZE); c.strokeStyle = "rgba(200,230,250,0.6)"; c.strokeRect(0.5, 0.5, 15, 15); c.fillStyle = "rgba(255,255,255,0.3)"; c.fillRect(2, 2, 4, 1); c.fillRect(2, 2, 1, 4); });
  drawTexture(ctx, TEX.OBSIDIAN, (c) => { fillNoisy(c, 20, 10, 35, 12); c.fillStyle = "rgba(80,40,120,0.3)"; for (let i = 0; i < 4; i++) c.fillRect((i*6)%16, (i*9)%16, 2, 2); });
  drawTexture(ctx, TEX.CRAFTING_TABLE, (c) => { fillNoisy(c, 138, 96, 48, 10); c.fillStyle = "rgba(80,50,20,0.5)"; c.fillRect(0, 0, TEX_SIZE, 2); c.fillRect(2, 4, 3, 8); c.fillRect(11, 4, 3, 8); });
  drawTexture(ctx, TEX.BOOKSHELF, (c) => { fillNoisy(c, 138, 96, 48, 8); c.fillStyle = "#8B4513"; c.fillRect(0, 0, TEX_SIZE, 3); c.fillRect(0, 13, TEX_SIZE, 3); const bc = ["#c0392b","#2980b9","#27ae60","#f39c12","#8e44ad","#16a085"]; for (let i = 0; i < 5; i++) { c.fillStyle = bc[i % 6]; c.fillRect(i * 3 + 1, 3, 2, 10); } });
  drawTexture(ctx, TEX.TNT, (c) => { c.fillStyle = "#c03030"; c.fillRect(0, 0, TEX_SIZE, TEX_SIZE); c.fillStyle = "#f0f0f0"; c.fillRect(0, 6, TEX_SIZE, 4); c.fillStyle = "#202020"; c.font = "bold 6px monospace"; c.fillText("TNT", 2, 10); });
  drawTexture(ctx, TEX.FURNACE, (c) => { fillNoisy(c, 90, 90, 90, 10); c.fillStyle = "#404040"; c.fillRect(3, 6, 10, 8); c.fillStyle = "#ff6a1a"; c.fillRect(5, 9, 6, 4); });
  drawTexture(ctx, TEX.CHEST, (c) => { fillNoisy(c, 138, 96, 48, 8); c.fillStyle = "#6b4423"; c.fillRect(0, 0, TEX_SIZE, 2); c.fillRect(0, 7, TEX_SIZE, 1); c.fillStyle = "#d4af37"; c.fillRect(7, 3, 2, 5); });
  drawTexture(ctx, TEX.QUARTZ, (c) => { fillNoisy(c, 232, 224, 208, 8); c.fillStyle = "rgba(180,170,150,0.2)"; c.fillRect(0, 7, TEX_SIZE, 1); c.fillRect(7, 0, 1, 7); c.fillRect(3, 8, 1, 8); });
  drawTexture(ctx, TEX.PRISMARINE, (c) => { fillNoisy(c, 64, 128, 128, 18); c.fillStyle = "rgba(30,80,80,0.3)"; for (let i = 0; i < 5; i++) c.fillRect((i*5)%16, (i*3)%16, 3, 2); });
  drawTexture(ctx, TEX.TERRACOTTA, (c) => { fillNoisy(c, 160, 96, 64, 15); });
  drawTexture(ctx, TEX.MUD_BRICKS, (c) => { drawBrickTex(c, 112, 96, 88, 85, 72, 65); });
  drawTexture(ctx, TEX.BONE, (c) => { fillNoisy(c, 224, 216, 192, 10); c.fillStyle = "rgba(180,170,140,0.25)"; for (let py = 0; py < TEX_SIZE; py += 5) c.fillRect(0, py, TEX_SIZE, 1); });
  drawTexture(ctx, TEX.SPONGE, (c) => { fillNoisy(c, 200, 176, 80, 20); c.fillStyle = "rgba(120,100,40,0.4)"; for (let i = 0; i < 8; i++) c.fillRect((i*4+1)%16, (i*6+2)%16, 2, 2); });
  drawTexture(ctx, TEX.IRON, (c) => { drawMetalTex(c, 216, 216, 216, "255,255,255"); });
  drawTexture(ctx, TEX.GOLD, (c) => { drawMetalTex(c, 240, 208, 64, "255,240,120"); });
  drawTexture(ctx, TEX.DIAMOND, (c) => { drawMetalTex(c, 80, 224, 208, "160,255,240"); });
  drawTexture(ctx, TEX.EMERALD, (c) => { drawMetalTex(c, 48, 208, 96, "120,255,160"); });
  drawTexture(ctx, TEX.LAPIS, (c) => { drawMetalTex(c, 32, 64, 160, "80,120,220"); });
  drawTexture(ctx, TEX.REDSTONE, (c) => { drawMetalTex(c, 192, 32, 32, "255,80,80"); });
  drawTexture(ctx, TEX.COAL, (c) => { drawMetalTex(c, 32, 32, 32, "60,60,60"); });
  drawTexture(ctx, TEX.COPPER, (c) => { drawMetalTex(c, 184, 112, 64, "220,160,100"); });
  return canvas;
}

/** 创建 Three.js 纹理 */
export function createBlockTexture() {
  const canvas = createAtlasCanvas();
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  return texture;
}

/** 获取方块预览颜色（用于物品栏显示） */
export function getBlockColor(type) {
  const colors = {
    [BlockType.GRASS]: '#5a9e32',
    [BlockType.DIRT]: '#866043',
    [BlockType.STONE]: '#808080',
    [BlockType.SAND]: '#dccc82',
    [BlockType.WOOD]: '#78503a',
    [BlockType.LEAVES]: '#2d6e1e',
    [BlockType.WATER]: '#3388dd',
    [BlockType.COZE_CYAN]: '#F46B95',
    [BlockType.BRICK]: '#964b3c',
    [BlockType.ROOF]: '#a53c28',
    [BlockType.WINDOW]: '#8cc8e6',
    [BlockType.DOOR]: '#96693c',
    [BlockType.FIRE]: '#ff6a1a',
    [BlockType.FLOWER]: '#6ac84a',
    [BlockType.WHEAT]: '#e0c060',
    [BlockType.PATH]: '#9b968e',
    [BlockType.TENT]: '#d2c3a0',
    [BlockType.COBBLESTONE]: '#7a7a7a',
    [BlockType.STONE_BRICKS]: '#9a9a9a',
    [BlockType.MOSSY_COBBLESTONE]: '#6a7a6a',
    [BlockType.MOSSY_STONE_BRICKS]: '#8a9a8a',
    [BlockType.DEEPSLATE]: '#3a3a3a',
    [BlockType.DEEPSLATE_BRICKS]: '#454545',
    [BlockType.BLACKSTONE]: '#2a2a2a',
    [BlockType.BASALT]: '#505050',
    [BlockType.ANDESITE]: '#a0a0a0',
    [BlockType.DIORITE]: '#d0d0d0',
    [BlockType.GRANITE]: '#b08070',
    [BlockType.CALCITE]: '#e8e4d8',
    [BlockType.TUFF]: '#707078',
    [BlockType.OAK_PLANKS]: '#b08850',
    [BlockType.SPRUCE_PLANKS]: '#705030',
    [BlockType.BIRCH_PLANKS]: '#d8c898',
    [BlockType.JUNGLE_PLANKS]: '#a07040',
    [BlockType.ACACIA_PLANKS]: '#c07040',
    [BlockType.DARK_OAK_PLANKS]: '#503820',
    [BlockType.MANGROVE_PLANKS]: '#804030',
    [BlockType.CHERRY_PLANKS]: '#d8a0a8',
    [BlockType.BAMBOO_PLANKS]: '#c8b860',
    [BlockType.CRIMSON_PLANKS]: '#802040',
    [BlockType.WARPED_PLANKS]: '#306080',
    [BlockType.GLASS]: '#a0d8f0',
    [BlockType.OBSIDIAN]: '#1a0a2a',
    [BlockType.CRAFTING_TABLE]: '#8a6030',
    [BlockType.BOOKSHELF]: '#8a6030',
    [BlockType.TNT]: '#c03030',
    [BlockType.FURNACE]: '#606060',
    [BlockType.CHEST]: '#8a6030',
    [BlockType.QUARTZ_BLOCK]: '#e8e0d0',
    [BlockType.PRISMARINE]: '#408080',
    [BlockType.TERRACOTTA]: '#a06040',
    [BlockType.MUD_BRICKS]: '#706058',
    [BlockType.BONE_BLOCK]: '#e0d8c0',
    [BlockType.SPONGE]: '#c8b050',
    [BlockType.IRON_BLOCK]: '#d8d8d8',
    [BlockType.GOLD_BLOCK]: '#f0d040',
    [BlockType.DIAMOND_BLOCK]: '#50e0d0',
    [BlockType.EMERALD_BLOCK]: '#30d060',
    [BlockType.LAPIS_BLOCK]: '#2040a0',
    [BlockType.REDSTONE_BLOCK]: '#c02020',
    [BlockType.COAL_BLOCK]: '#202020',
    [BlockType.COPPER_BLOCK]: '#b87040',
    [BlockType.AMETHYST_BLOCK]: '#9060c0',
    [BlockType.GLOWSTONE]: '#e0c040',
    [BlockType.WHITE_WOOL]: '#e8e8e8',
    [BlockType.RED_WOOL]: '#c03030',
    [BlockType.BLUE_WOOL]: '#3040c0',
    [BlockType.GREEN_WOOL]: '#30a030',
    [BlockType.YELLOW_WOOL]: '#e0d030',
    [BlockType.BLACK_WOOL]: '#202020',
    [BlockType.GRAVEL]: '#807060',
    [BlockType.CLAY]: '#a0a0b0',
    [BlockType.NETHERRACK]: '#803020',
    [BlockType.END_STONE]: '#d8d090',
    [BlockType.SOUL_SAND]: '#605040',
    [BlockType.MOSS_BLOCK]: '#508040',
  };
  return colors[type] || '#ff00ff';
}

function getTexUV(texIndex) {
  const col = texIndex % ATLAS_COLS;
  const row = Math.floor(texIndex / ATLAS_COLS);
  const u0 = col / ATLAS_COLS;
  const u1 = (col + 1) / ATLAS_COLS;
  const v0 = row / ATLAS_ROWS;
  const v1 = (row + 1) / ATLAS_ROWS;
  return { u0, v0, u1, v1 };
}

/* ============================================
   六个面的几何定义
   ============================================ */
const FACES = [
  { dir: [1, 0, 0], face: 'side', corners: [
    { pos: [1, 0, 0], uv: [0, 0] }, { pos: [1, 1, 0], uv: [0, 1] },
    { pos: [1, 1, 1], uv: [1, 1] }, { pos: [1, 0, 1], uv: [1, 0] },
  ]},
  { dir: [-1, 0, 0], face: 'side', corners: [
    { pos: [0, 0, 1], uv: [0, 0] }, { pos: [0, 1, 1], uv: [0, 1] },
    { pos: [0, 1, 0], uv: [1, 1] }, { pos: [0, 0, 0], uv: [1, 0] },
  ]},
  { dir: [0, 1, 0], face: 'top', corners: [
    { pos: [0, 1, 0], uv: [0, 0] }, { pos: [0, 1, 1], uv: [0, 1] },
    { pos: [1, 1, 1], uv: [1, 1] }, { pos: [1, 1, 0], uv: [1, 0] },
  ]},
  { dir: [0, -1, 0], face: 'bottom', corners: [
    { pos: [0, 0, 1], uv: [0, 0] }, { pos: [0, 0, 0], uv: [0, 1] },
    { pos: [1, 0, 0], uv: [1, 1] }, { pos: [1, 0, 1], uv: [1, 0] },
  ]},
  { dir: [0, 0, 1], face: 'side', corners: [
    { pos: [1, 0, 1], uv: [0, 0] }, { pos: [1, 1, 1], uv: [0, 1] },
    { pos: [0, 1, 1], uv: [1, 1] }, { pos: [0, 0, 1], uv: [1, 0] },
  ]},
  { dir: [0, 0, -1], face: 'side', corners: [
    { pos: [0, 0, 0], uv: [0, 0] }, { pos: [0, 1, 0], uv: [0, 1] },
    { pos: [1, 1, 0], uv: [1, 1] }, { pos: [1, 0, 0], uv: [1, 0] },
  ]},
];

/* ============================================
   区块类 (Chunk)
   ============================================ */
export class Chunk {
  constructor(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.blocks = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * CHUNK_HEIGHT);
    this.mesh = null;
    this.waterMesh = null;
    this.dirty = true;
  }

  getBlock(lx, ly, lz) {
    if (lx < 0 || lx >= CHUNK_SIZE || lz < 0 || lz >= CHUNK_SIZE || ly < 0 || ly >= CHUNK_HEIGHT) {
      return BlockType.AIR;
    }
    return this.blocks[lx + lz * CHUNK_SIZE + ly * CHUNK_SIZE * CHUNK_SIZE];
  }

  setBlock(lx, ly, lz, type) {
    if (lx < 0 || lx >= CHUNK_SIZE || lz < 0 || lz >= CHUNK_SIZE || ly < 0 || ly >= CHUNK_HEIGHT) return;
    this.blocks[lx + lz * CHUNK_SIZE + ly * CHUNK_SIZE * CHUNK_SIZE] = type;
    this.dirty = true;
  }

  buildMesh(getWorldBlock, material, waterMaterial) {
    const blocks = this.blocks;
    const occupied = [];
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i] !== 0) occupied.push(i);
    }
    if (occupied.length === 0) {
      this._disposeMesh();
      this.dirty = false;
      return;
    }

    const wx0 = this.cx * CHUNK_SIZE;
    const wz0 = this.cz * CHUNK_SIZE;
    const CHUNK_AREA = CHUNK_SIZE * CHUNK_SIZE;

    const sPositions = [];
    const sNormals = [];
    const sUvs = [];
    const sIndices = [];
    let sVc = 0;

    const wPositions = [];
    const wNormals = [];
    const wUvs = [];
    const wIndices = [];
    let wVc = 0;

    // 只遍历实际非空气方块（读取型存档里绝大多数高度是空的，避免 650 区块 × 65k 空体素循环）
    for (let oi = 0; oi < occupied.length; oi++) {
      const idx = occupied[oi];
      const blockType = blocks[idx];
      const lx = idx % CHUNK_SIZE;
      const lz = Math.floor(idx / CHUNK_SIZE) % CHUNK_SIZE;
      const ly = Math.floor(idx / CHUNK_AREA);
      if (blockType === BlockType.AIR) continue;

      const texMapping = BLOCK_TEXTURES[blockType];
      if (!texMapping) continue;

      const isWater = blockType === BlockType.WATER;
      let positions, normals, uvs, indices, vertexCount;
      if (isWater) {
        positions = wPositions; normals = wNormals; uvs = wUvs; indices = wIndices; vertexCount = wVc;
      } else {
        positions = sPositions; normals = sNormals; uvs = sUvs; indices = sIndices; vertexCount = sVc;
      }

      for (const face of FACES) {
        const nx = lx + face.dir[0];
        const ny = ly + face.dir[1];
        const nz = lz + face.dir[2];

        let neighborType;
        if (nx >= 0 && nx < CHUNK_SIZE && nz >= 0 && nz < CHUNK_SIZE && ny >= 0 && ny < CHUNK_HEIGHT) {
          neighborType = blocks[nx + nz * CHUNK_SIZE + ny * CHUNK_AREA];
        } else {
          neighborType = getWorldBlock(wx0 + nx, ny, wz0 + nz);
        }

        if (neighborType !== BlockType.AIR && neighborType !== BlockType.WATER) continue;

        const texIdx = texMapping[face.face];
        const { u0, v0, u1, v1 } = getTexUV(texIdx);

        for (const corner of face.corners) {
          positions.push(lx + corner.pos[0], ly + corner.pos[1], lz + corner.pos[2]);
          normals.push(face.dir[0], face.dir[1], face.dir[2]);
          uvs.push(u0 + corner.uv[0] * (u1 - u0), v0 + corner.uv[1] * (v1 - v0));
        }

        indices.push(
          vertexCount, vertexCount + 1, vertexCount + 2,
          vertexCount, vertexCount + 2, vertexCount + 3
        );
        vertexCount += 4;
      }

      if (isWater) { wVc = vertexCount; } else { sVc = vertexCount; }
    }

    this._disposeMesh();

    if (sPositions.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(sPositions, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(sNormals, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(sUvs, 2));
      geo.setIndex(sIndices);
      geo.computeBoundingSphere();
      this.mesh = new THREE.Mesh(geo, material);
      this.mesh.position.set(wx0, 0, wz0);
    }

    if (wPositions.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(wPositions, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(wNormals, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(wUvs, 2));
      geo.setIndex(wIndices);
      geo.computeBoundingSphere();
      this.waterMesh = new THREE.Mesh(geo, waterMaterial);
      this.waterMesh.position.set(wx0, 0, wz0);
    }

    this.dirty = false;
  }

  _disposeMesh() {
    if (this.mesh) {
      this.mesh.geometry.dispose();
      if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
      this.mesh = null;
    }
    if (this.waterMesh) {
      this.waterMesh.geometry.dispose();
      if (this.waterMesh.parent) this.waterMesh.parent.remove(this.waterMesh);
      this.waterMesh = null;
    }
  }

  dispose() {
    this._disposeMesh();
  }
}

/* ============================================
   世界类 (World)
   ============================================ */
export class World {
  constructor(scene, seed = 12345) {
    this.scene = scene;
    this.seed = seed;
    this.noise = new SimplexNoise(seed);
    this.treeNoise = new SimplexNoise(seed + 777);
    this.chunks = new Map();
    this.material = null;
    this.pendingChunks = [];
    this.renderDistance = RENDER_DISTANCE;
    this.revision = 0;
  }

  init() {
    const texture = createBlockTexture();
    this.material = new THREE.MeshLambertMaterial({
      map: texture,
      side: THREE.FrontSide,
      transparent: false,
      depthWrite: true,
    });
    this.waterMaterial = new THREE.MeshLambertMaterial({
      map: texture,
      side: THREE.FrontSide,
      transparent: false,
      depthWrite: true,
    });
  }

  chunkKey(cx, cz) {
    return `${cx},${cz}`;
  }

  getBlock(wx, wy, wz) {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return BlockType.AIR;
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cz = Math.floor(wz / CHUNK_SIZE);
    const chunk = this.chunks.get(this.chunkKey(cx, cz));
    if (!chunk) return BlockType.AIR;
    const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    return chunk.getBlock(lx, wy, lz);
  }

  setBlock(wx, wy, wz, type) {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return;
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cz = Math.floor(wz / CHUNK_SIZE);
    const chunk = this.chunks.get(this.chunkKey(cx, cz));
    if (!chunk) return;
    const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    chunk.setBlock(lx, wy, lz, type);
    this.revision++;

    if (lx === 0) this._markDirty(cx - 1, cz);
    if (lx === CHUNK_SIZE - 1) this._markDirty(cx + 1, cz);
    if (lz === 0) this._markDirty(cx, cz - 1);
    if (lz === CHUNK_SIZE - 1) this._markDirty(cx, cz + 1);
  }

  _markDirty(cx, cz) {
    const chunk = this.chunks.get(this.chunkKey(cx, cz));
    if (chunk) chunk.dirty = true;
  }

  // ────────────── Coze 文字立墙（XY 平面，面朝南）──────────────
  // 每个字母 9×9 像素位图，立墙：row=Y(上→下), col=X(左→右)
  static LETTERS = {
    C: [[0,1,1,1,1,1,1,1,0],[1,0,0,0,0,0,0,0,1],[1,0,0,0,0,0,0,0,0],[1,0,0,0,0,0,0,0,0],[1,0,0,0,0,0,0,0,0],[1,0,0,0,0,0,0,0,0],[1,0,0,0,0,0,0,0,0],[1,0,0,0,0,0,0,0,1],[0,1,1,1,1,1,1,1,0]],
    o: [[0,1,1,1,1,1,1,1,0],[1,0,0,0,0,0,0,0,1],[1,0,0,0,0,0,0,0,1],[1,0,0,0,0,0,0,0,1],[1,0,0,0,0,0,0,0,1],[1,0,0,0,0,0,0,0,1],[1,0,0,0,0,0,0,0,1],[1,0,0,0,0,0,0,0,1],[0,1,1,1,1,1,1,1,0]],
    z: [[1,1,1,1,1,1,1,1,1],[0,1,0,0,0,0,0,0,0],[0,0,1,0,0,0,0,0,0],[0,0,0,1,0,0,0,0,0],[0,0,0,0,1,0,0,0,0],[0,0,0,0,0,1,0,0,0],[0,0,0,0,0,0,1,0,0],[0,0,0,0,0,0,0,1,0],[1,1,1,1,1,1,1,1,1]],
    e: [[1,1,1,1,1,1,1,1,1],[1,0,0,0,0,0,0,0,0],[1,0,0,0,0,0,0,0,0],[1,0,0,0,0,0,0,0,0],[1,1,1,1,1,1,1,1,0],[1,0,0,0,0,0,0,0,0],[1,0,0,0,0,0,0,0,0],[1,0,0,0,0,0,0,0,0],[1,1,1,1,1,1,1,1,1]],
  };
  static WORD = ['C','o','z','e'];
  static LETTER_SIZE = 9;
  static GAP = 2;
  static TEXT_GROUND_Y = 18;        // 沙质地面 Y（抬高4层）
  static TEXT_FLAT_RADIUS_X = 22;   // 平地 X 方向半径
  static TEXT_FLAT_RADIUS_Z = 10;   // 平地 Z 方向半径
  static TOTAL_W = 42;              // 9×4 + 2×3
  static TEXT_START_X = -21;        // -floor(42/2)
  static TEXT_BASE_Y = 19;          // 立墙底部 Y（在沙地上，跟随地面抬高）
  static TEXT_WALL_Z = 0;           // 立墙中心 Z
  static TEXT_WALL_DEPTH = 3;       // 立墙厚度

  /** 获取立墙文字方块（XY 平面） */
  _getTextBlock(wx, wy, wz) {
    // 立墙 Z 范围：中心 ± 1（3 格厚）
    const wallMinZ = World.TEXT_WALL_Z - 1;
    const wallMaxZ = World.TEXT_WALL_Z + 1;
    if (wz < wallMinZ || wz > wallMaxZ) return BlockType.AIR;

    // Y 范围：TEXT_BASE_Y ~ TEXT_BASE_Y + 8
    if (wy < World.TEXT_BASE_Y || wy > World.TEXT_BASE_Y + World.LETTER_SIZE - 1) return BlockType.AIR;

    const lx = wx - World.TEXT_START_X;
    const ly = wy - World.TEXT_BASE_Y;
    if (lx < 0 || ly < 0 || ly >= World.LETTER_SIZE) return BlockType.AIR;

    let off = 0;
    for (const ch of World.WORD) {
      if (lx >= off && lx < off + World.LETTER_SIZE) {
        return World.LETTERS[ch][ly][lx - off] ? BlockType.LEAVES : BlockType.AIR;
      }
      off += World.LETTER_SIZE + World.GAP;
    }
    return BlockType.AIR;
  }

  _isInTextZone(cx, cz) {
    const x0 = cx * CHUNK_SIZE, x1 = x0 + 15;
    const z0 = cz * CHUNK_SIZE, z1 = z0 + 15;
    const RX = World.TEXT_FLAT_RADIUS_X;
    const RZ = World.TEXT_FLAT_RADIUS_Z;
    return x1 >= -RX && x0 <= RX && z1 >= -RZ && z0 <= RZ;
  }

  generateChunkData(chunk) {
    const { cx, cz } = chunk;

    // === 平坦草原地形（固定高度 y=14，表面 y=15） ===
    const GROUND_HEIGHT = 14;

    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        for (let y = 0; y <= GROUND_HEIGHT; y++) {
          let blockType = BlockType.AIR;
          if (y === GROUND_HEIGHT) {
            blockType = BlockType.GRASS;
          } else if (y > GROUND_HEIGHT - 3) {
            blockType = BlockType.DIRT;
          } else {
            blockType = BlockType.STONE;
          }
          chunk.setBlock(lx, y, lz, blockType);
        }
      }
    }

    // 少量点缀树木（不影响角色区域）
    this._generateTrees(chunk);
  }

  /** 在区块中生成树木 */
  _generateTrees(chunk) {
    const { cx, cz } = chunk;
    const wx0 = cx * CHUNK_SIZE;
    const wz0 = cz * CHUNK_SIZE;

    for (let lz = 2; lz < CHUNK_SIZE - 2; lz++) {
      for (let lx = 2; lx < CHUNK_SIZE - 2; lx++) {
        const wx = wx0 + lx;
        const wz = wz0 + lz;

        // 保留中心区域（-12到12）无树木，给角色活动空间
        if (wx >= -12 && wx <= 12 && wz >= -12 && wz <= 12) continue;

        const treeVal = this.treeNoise.noise2D(wx * 0.5, wz * 0.5);
        if (treeVal < 0.75) continue;

        let surfaceY = -1;
        for (let y = CHUNK_HEIGHT - 1; y >= 0; y--) {
          if (chunk.getBlock(lx, y, lz) === BlockType.GRASS) {
            surfaceY = y;
            break;
          }
        }
        if (surfaceY < 0 || surfaceY > CHUNK_HEIGHT - 10) continue;

        const trunkHeight = 3 + ((hash(wx, wz) * 3) | 0);
        for (let ty = 1; ty <= trunkHeight; ty++) {
          chunk.setBlock(lx, surfaceY + ty, lz, BlockType.WOOD);
        }

        const canopyY = surfaceY + trunkHeight;
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            for (let dz = -2; dz <= 2; dz++) {
              if (Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
              const bx = lx + dx;
              const bz = lz + dz;
              if (bx >= 0 && bx < CHUNK_SIZE && bz >= 0 && bz < CHUNK_SIZE) {
                if (chunk.getBlock(bx, canopyY + dy, bz) === BlockType.AIR) {
                  chunk.setBlock(bx, canopyY + dy, bz, BlockType.LEAVES);
                }
              }
            }
          }
        }
        for (let dx = -1; dx <= 1; dx++) {
          for (let dz = -1; dz <= 1; dz++) {
            if (Math.abs(dx) === 1 && Math.abs(dz) === 1) continue;
            const bx = lx + dx;
            const bz = lz + dz;
            if (bx >= 0 && bx < CHUNK_SIZE && bz >= 0 && bz < CHUNK_SIZE) {
              if (chunk.getBlock(bx, canopyY + 2, bz) === BlockType.AIR) {
                chunk.setBlock(bx, canopyY + 2, bz, BlockType.LEAVES);
              }
            }
          }
        }
      }
    }
  }

  update(playerX, playerZ) {
    const pcx = Math.floor(playerX / CHUNK_SIZE);
    const pcz = Math.floor(playerZ / CHUNK_SIZE);

    const neededChunks = new Set();
    const rd = this.renderDistance;
    for (let dx = -rd; dx <= rd; dx++) {
      for (let dz = -rd; dz <= rd; dz++) {
        if (dx * dx + dz * dz > rd * rd) continue;
        const cx = pcx + dx;
        const cz = pcz + dz;
        const key = this.chunkKey(cx, cz);
        neededChunks.add(key);

        if (!this.chunks.has(key)) {
          this.pendingChunks.push({ cx, cz, key });
        }
      }
    }

    for (const [key, chunk] of this.chunks) {
      if (!neededChunks.has(key)) {
        if (chunk.mesh) this.scene.remove(chunk.mesh);
        if (chunk.waterMesh) this.scene.remove(chunk.waterMesh);
        chunk.dispose();
        this.chunks.delete(key);
      }
    }

    const maxPerFrame = 2;
    let processed = 0;
    while (this.pendingChunks.length > 0 && processed < maxPerFrame) {
      const { cx, cz, key } = this.pendingChunks.shift();
      if (this.chunks.has(key)) continue;

      const chunk = new Chunk(cx, cz);
      this.generateChunkData(chunk);
      chunk.buildMesh((wx, wy, wz) => this.getBlock(wx, wy, wz), this.material, this.waterMaterial);
      this.chunks.set(key, chunk);

      if (chunk.mesh) this.scene.add(chunk.mesh);
      if (chunk.waterMesh) this.scene.add(chunk.waterMesh);
      processed++;
    }

    let rebuilt = 0;
    for (const [, chunk] of this.chunks) {
      if (chunk.dirty && rebuilt < 2) {
        if (chunk.mesh) this.scene.remove(chunk.mesh);
        if (chunk.waterMesh) this.scene.remove(chunk.waterMesh);
        chunk.buildMesh((wx, wy, wz) => this.getBlock(wx, wy, wz), this.material, this.waterMaterial);
        if (chunk.mesh && !chunk.mesh.parent) this.scene.add(chunk.mesh);
        if (chunk.waterMesh && !chunk.waterMesh.parent) this.scene.add(chunk.waterMesh);
        rebuilt++;
      }
    }
  }

  getSurfaceHeight(wx, wz) {
    for (let y = CHUNK_HEIGHT - 1; y >= 0; y--) {
      if (isSolid(this.getBlock(wx, y, wz))) {
        return y + 1;
      }
    }
    return 15; // 平坦草原默认表面高度
  }

  get pendingCount() {
    return this.pendingChunks.length;
  }

  /* ============================================
     批量方块操作 API（动画引擎用）
     ============================================ */

  /** 确保指定世界坐标处有区块存在 */
  ensureChunkAt(wx, wz) {
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cz = Math.floor(wz / CHUNK_SIZE);
    const key = this.chunkKey(cx, cz);
    if (!this.chunks.has(key)) {
      const chunk = new Chunk(cx, cz);
      this.generateChunkData(chunk);
      chunk.buildMesh((x, y, z) => this.getBlock(x, y, z), this.material, this.waterMaterial);
      this.chunks.set(key, chunk);
      if (chunk.mesh) this.scene.add(chunk.mesh);
      if (chunk.waterMesh) this.scene.add(chunk.waterMesh);
    }
    return key;
  }

  /** 确保一批方块所在的所有区块都存在 */
  _ensureChunksForBlocks(blocks) {
    const needed = new Set();
    for (const b of blocks) {
      const cx = Math.floor(b.x / CHUNK_SIZE);
      const cz = Math.floor(b.z / CHUNK_SIZE);
      const key = this.chunkKey(cx, cz);
      if (!needed.has(key)) {
        needed.add(key);
        this.ensureChunkAt(b.x, b.z);
      }
    }
  }

  /** 标记一批方块所在区块为脏 */
  _markDirtyForBlocks(blocks) {
    const dirtyChunks = new Set();
    for (const b of blocks) {
      const cx = Math.floor(b.x / CHUNK_SIZE);
      const cz = Math.floor(b.z / CHUNK_SIZE);
      dirtyChunks.add(this.chunkKey(cx, cz));
      // 边界相邻区块
      const lx = ((b.x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const lz = ((b.z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      if (lx === 0) dirtyChunks.add(this.chunkKey(cx - 1, cz));
      if (lx === CHUNK_SIZE - 1) dirtyChunks.add(this.chunkKey(cx + 1, cz));
      if (lz === 0) dirtyChunks.add(this.chunkKey(cx, cz - 1));
      if (lz === CHUNK_SIZE - 1) dirtyChunks.add(this.chunkKey(cx, cz + 1));
    }
    return dirtyChunks;
  }

  /** 重建指定区块的网格 */
  _rebuildChunk(key) {
    const chunk = this.chunks.get(key);
    if (!chunk) return;
    if (chunk.mesh) this.scene.remove(chunk.mesh);
    if (chunk.waterMesh) this.scene.remove(chunk.waterMesh);
    chunk.buildMesh((wx, wy, wz) => this.getBlock(wx, wy, wz), this.material, this.waterMaterial);
    if (chunk.mesh) this.scene.add(chunk.mesh);
    if (chunk.waterMesh) this.scene.add(chunk.waterMesh);
    this.revision++;
  }

  /**
   * 立即放置一批方块（无动画）
   * @param {Array<{x,y,z,type}>} blocks
   */
  buildStructureInstant(blocks) {
    if (!blocks || blocks.length === 0) return;
    this._ensureChunksForBlocks(blocks);
    // 直接批量写区块数据（不经 setBlock 逐块重建网格），写完按受影响区块（含边界邻块）重建一次
    for (const b of blocks) {
      const type = b.type !== undefined ? b.type : b.blockType;
      if (type === undefined || b.y < 0 || b.y >= CHUNK_HEIGHT) continue;
      const cx = Math.floor(b.x / CHUNK_SIZE);
      const cz = Math.floor(b.z / CHUNK_SIZE);
      const chunk = this.chunks.get(this.chunkKey(cx, cz));
      if (!chunk) continue;
      const lx = ((Math.floor(b.x) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const lz = ((Math.floor(b.z) % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      chunk.setBlock(lx, b.y, lz, type);
    }
    const dirtyKeys = this._markDirtyForBlocks(blocks);
    for (const key of dirtyKeys) {
      this._rebuildChunk(key);
    }
    this.revision++;
  }

  /**
   * 动画方式逐批放置方块（方块逐个"生长"效果）
   * @param {Array<{x,y,z,type}>} blocks
   * @param {number} batchSize - 每帧放置的方块数
   */
  buildStructureAnimated(blocks, batchSize = 60) {
    if (!blocks || blocks.length === 0) return;
    this._ensureChunksForBlocks(blocks);

    // 将方块分批存入队列
    if (!this._animQueue) this._animQueue = [];
    // 按从下到上的顺序排列，让建筑"从地面长出来"
    const sorted = [...blocks].sort((a, b) => a.y - b.y);
    this._animQueue.push(...sorted);
    this._animBatchSize = batchSize;
    this._animDirtyKeys = new Set();
  }

  /** 每帧调用：处理动画队列 */
  _updateBuildAnimation() {
    if (!this._animQueue || this._animQueue.length === 0) return;

    const batch = this._animQueue.splice(0, this._animBatchSize || 60);
    for (const b of batch) {
      this.setBlock(b.x, b.y, b.z, b.type);
    }

    // 标记脏区块
    const dirtyKeys = this._markDirtyForBlocks(batch);
    for (const key of dirtyKeys) {
      this._animDirtyKeys.add(key);
    }

    // 重建脏区块
    for (const key of this._animDirtyKeys) {
      this._rebuildChunk(key);
    }
    this._animDirtyKeys.clear();
  }

  /**
   * 清空世界中所有区块
   */
  clearAll() {
    for (const [key, chunk] of this.chunks) {
      if (chunk.mesh) this.scene.remove(chunk.mesh);
      if (chunk.waterMesh) this.scene.remove(chunk.waterMesh);
      chunk.dispose();
    }
    this.chunks.clear();
    this.pendingChunks.length = 0;
    if (this._animQueue) this._animQueue.length = 0;
  }
}