/**
 * atlas.js — WP36-2 BlueprintAtlas：仅扫描为 2D 分区索引与俯视缩略图，不创建世界/Three 对象。
 * 产出可序列化 Atlas（tileSize 默认 128×128，与 16×16 世界区块对齐）。
 *
 * 预览增强（2026-12-31）：
 * - legacy .schematic 的数字 ID 通过 schematic-block-map 映射到本地 BlockType 后再着色，
 *   避免把石头/沙子/羊毛等直接丢进哈希色盘变成“随机彩虹”或整片单一紫块。
 * - 每个预览像素聚合该格内所有非空气顶面的平均颜色与平均高度，输出 shadedPixels（高度山体阴影）。
 * - 额外输出 legend / uniformTop / heightRange，供导入面板显示顶层材质占比与“顶层均一”说明。
 */

import { BlockType, BlockNames } from '../block-types.js';
import { mapBlockIdExtended } from '../schematic-block-map.js';

/** 本地 BlockType → 语义色（与 blueprint-preview.js 的预览色盘保持一致，统一用 #rrggbb 方便做高度阴影）。 */
const BLOCK_TYPE_COLORS = {
  [BlockType.STONE]: '#8a8a8a',
  [BlockType.GRASS]: '#5fa84a',
  [BlockType.DIRT]: '#8b6f47',
  [BlockType.SAND]: '#d8c58a',
  [BlockType.WOOD]: '#8a623c',
  [BlockType.LEAVES]: '#3f8a35',
  [BlockType.WATER]: '#3a7bc8',
  [BlockType.BRICK]: '#a0522d',
  [BlockType.ROOF]: '#8a3a3a',
  [BlockType.GLASS]: '#9dd3e6',
  [BlockType.WINDOW]: '#9dd3e6',
  [BlockType.DOOR]: '#8b6914',
  [BlockType.FIRE]: '#e8722a',
  [BlockType.FLOWER]: '#e26a8a',
  [BlockType.WHEAT]: '#d4b83a',
  [BlockType.PATH]: '#9c8a5a',
  [BlockType.TENT]: '#c8b88a',
  [BlockType.COBBLESTONE]: '#787878',
  [BlockType.STONE_BRICKS]: '#9a9a9a',
  [BlockType.MOSSY_COBBLESTONE]: '#5a7a4a',
  [BlockType.MOSSY_STONE_BRICKS]: '#6a8a5a',
  [BlockType.DEEPSLATE]: '#4a4a52',
  [BlockType.DEEPSLATE_BRICKS]: '#55555e',
  [BlockType.BLACKSTONE]: '#3a3a3e',
  [BlockType.BASALT]: '#4a4a52',
  [BlockType.ANDESITE]: '#8a8a8a',
  [BlockType.DIORITE]: '#c8c8c8',
  [BlockType.GRANITE]: '#9a6a5a',
  [BlockType.CALCITE]: '#e8e8e0',
  [BlockType.TUFF]: '#6a6a6a',
  [BlockType.OAK_PLANKS]: '#b08a4a',
  [BlockType.SPRUCE_PLANKS]: '#6a4a2a',
  [BlockType.BIRCH_PLANKS]: '#d4c88a',
  [BlockType.JUNGLE_PLANKS]: '#a07a4a',
  [BlockType.ACACIA_PLANKS]: '#c86a3a',
  [BlockType.DARK_OAK_PLANKS]: '#4a3a22',
  [BlockType.MANGROVE_PLANKS]: '#7a4a3a',
  [BlockType.CHERRY_PLANKS]: '#d8a8b0',
  [BlockType.BAMBOO_PLANKS]: '#c8d46a',
  [BlockType.CRIMSON_PLANKS]: '#8a3a4a',
  [BlockType.WARPED_PLANKS]: '#3a8a7a',
  [BlockType.OBSIDIAN]: '#2a1a3a',
  [BlockType.CRAFTING_TABLE]: '#8b6914',
  [BlockType.BOOKSHELF]: '#a07a3a',
  [BlockType.TNT]: '#c83a3a',
  [BlockType.FURNACE]: '#7a7a7a',
  [BlockType.CHEST]: '#a08a3a',
  [BlockType.QUARTZ_BLOCK]: '#e8e0d0',
  [BlockType.PRISMARINE]: '#4a9a8a',
  [BlockType.TERRACOTTA]: '#9a5a4a',
  [BlockType.MUD_BRICKS]: '#6a4a3a',
  [BlockType.BONE_BLOCK]: '#e8e4d0',
  [BlockType.SPONGE]: '#d4c83a',
  [BlockType.IRON_BLOCK]: '#d8d8d8',
  [BlockType.GOLD_BLOCK]: '#e8c83a',
  [BlockType.DIAMOND_BLOCK]: '#4ad8d0',
  [BlockType.EMERALD_BLOCK]: '#3ad85a',
  [BlockType.LAPIS_BLOCK]: '#3a5ac8',
  [BlockType.REDSTONE_BLOCK]: '#c82a2a',
  [BlockType.COAL_BLOCK]: '#2a2a2a',
  [BlockType.COPPER_BLOCK]: '#c87a4a',
  [BlockType.AMETHYST_BLOCK]: '#9a6ac8',
  [BlockType.GLOWSTONE]: '#e8d88a',
  [BlockType.WHITE_WOOL]: '#ece8df',
  [BlockType.RED_WOOL]: '#c83a3a',
  [BlockType.BLUE_WOOL]: '#3a5ac8',
  [BlockType.GREEN_WOOL]: '#3a9a4a',
  [BlockType.YELLOW_WOOL]: '#e8d83a',
  [BlockType.BLACK_WOOL]: '#2a2a2a',
  [BlockType.GRAVEL]: '#8a7a6a',
  [BlockType.CLAY]: '#9aa8c8',
  [BlockType.NETHERRACK]: '#6a2a2a',
  [BlockType.END_STONE]: '#d8d88a',
  [BlockType.SOUL_SAND]: '#5a4a3a',
  [BlockType.MOSS_BLOCK]: '#4a8a3a',
  [BlockType.OAK_STAIRS]: '#b08a4a',
  [BlockType.SPRUCE_STAIRS]: '#6a4a2a',
  [BlockType.BRICK_STAIRS]: '#a0522d',
  [BlockType.STONE_STAIRS]: '#8f8f8f',
  [BlockType.OAK_SLAB]: '#b08a4a',
  [BlockType.STONE_SLAB]: '#909090',
  [BlockType.BRICK_SLAB]: '#a0522d',
  [BlockType.OAK_FENCE]: '#b08a4a',
  [BlockType.SPRUCE_FENCE]: '#6a4a2a',
  [BlockType.STONE_BRICK_WALL]: '#8f8f8f',
  [BlockType.LADDER]: '#b08a4a',
  [BlockType.OAK_TRAPDOOR]: '#b08a4a',
  [BlockType.IRON_TRAPDOOR]: '#c8c8c8',
  [BlockType.OAK_FENCE_GATE]: '#b08a4a',
};

const FALLBACK_BLOCK_COLOR = '#7b8794';
const FALLBACK_PALETTE = ['#7c8a95', '#8a806b', '#6f8878', '#8b7777', '#7d7f9a', '#9a8b6f', '#7d8c7d'];

/** 附魔等命名空间的英文方块名 → 中文短名（看不清的保留去下划线英文）。 */
const MC_NAME_ZH = {
  grass_block: '草方块', dirt: '泥土', stone: '石头', sand: '沙子', sandstone: '砂岩',
  water: '水', ice: '冰', packed_ice: '浮冰', blue_ice: '蓝冰',
  oak_planks: '橡木板', jungle_planks: '丛林木板', jungle_slab: '丛林台阶', jungle_stairs: '丛林楼梯',
  stone_bricks: '石砖', chiseled_stone_bricks: '雕纹石砖', stone_brick_stairs: '石砖楼梯',
  stone_brick_wall: '石砖墙', stone_brick_slab: '石砖台阶', smooth_stone: '平滑石头',
  cobblestone: '圆石', cobblestone_stairs: '圆石楼梯', cobblestone_slab: '圆石台阶',
  redstone_lamp: '红石灯', dark_oak_log: '深色橡木原木', stripped_dark_oak_log: '去皮深色橡木原木',
  dark_oak_trapdoor: '深色橡木活板门', dark_oak_door: '深色橡木门', barrel: '木桶', lectern: '讲台',
  torch: '火把', lantern: '灯笼', glass: '玻璃', glass_pane: '玻璃板', bricks: '红砖块',
  terracotta: '陶瓦', white_wool: '白色羊毛', red_wool: '红色羊毛', blue_wool: '蓝色羊毛',
  yellow_wool: '黄色羊毛', green_wool: '绿色羊毛', black_wool: '黑色羊毛',
  oak_leaves: '橡树树叶', oak_log: '橡木原木', oak_slab: '橡木台阶', oak_stairs: '橡木楼梯',
  oak_fence: '橡木栅栏', oak_door: '橡木门', oak_trapdoor: '橡木活板门',
  sandstone_slab: '砂岩台阶', sandstone_stairs: '砂岩楼梯', sandstones: '砂岩',
  gravel: '沙砾', clay: '粘土', snow_block: '雪块', snow: '雪', mossy_cobblestone: '苔石',
};

const COLOR_WORDS = [
  ['light_blue', '#6da9d2'], ['light_gray', '#9aa0a6'], ['white', '#ece8df'],
  ['orange', '#d98841'], ['magenta', '#b65a9e'], ['yellow', '#e2cf56'], ['lime', '#7eb84a'],
  ['pink', '#d894a3'], ['gray', '#777b80'], ['cyan', '#3f9a9a'], ['purple', '#7a5aa6'],
  ['blue', '#4566b0'], ['brown', '#7c5a3a'], ['green', '#4e8a47'], ['red', '#b54a44'],
  ['black', '#2f3136'],
];

export function colorForType(type) {
  if (type === null || type === undefined) return '#0b1220';
  const raw = String(type);
  const numeric = typeof type === 'number' || /^\d+$/.test(raw);
  if (numeric) {
    const bt = mapBlockIdExtended(Number(type));
    return BLOCK_TYPE_COLORS[bt] || FALLBACK_BLOCK_COLOR;
  }
  const s = raw.toLowerCase().replace(/^block\.minecraft:/, '').replace(/^minecraft:/, '');
  if (!s || /^(air|cave_air|void_air|structure_void)$/.test(s)) return '#0b1220';

  if (/wool|concrete|carpet|terracotta|stained_clay|hardened_clay/.test(s)) {
    for (const [word, color] of COLOR_WORDS) {
      if (s.includes(word)) return color;
    }
    if (/terracotta|stained_clay|hardened_clay/.test(s)) return '#9a5a4a';
  }
  if (/water|bubble_column|frosted_ice/.test(s)) return '#3a7bc8';
  if (/grass|moss|leaves|leaf|vine|kelp|bamboo|sapling|azalea/.test(s)) return '#5fa84a';
  if (/sandstone|sand/.test(s)) return '#d8c58a';
  if (/gravel/.test(s)) return '#8a7a6a';
  if (/dirt|podzol|mud|farmland/.test(s)) return '#8b6f47';
  if (/quartz/.test(s)) return '#e8e0d0';
  if (/stone|cobble|andesite|diorite|granite|deepslate|blackstone|basalt|tuff|calcite|prismarine|purpur/.test(s)) return '#8c929a';
  if (/brick|terracotta/.test(s)) return '#a5523f';
  if (/glass|window/.test(s)) return '#9dd3e6';
  if (/oak|spruce|birch|jungle|acacia|mangrove|cherry|crimson|warped|plank|log|wood|fence|trapdoor|chest|barrel|lectern|crafting_table|bookshelf|slab|stairs|door|bed/.test(s)) {
    if (/spruce|dark_oak/.test(s)) return '#6a4a2a';
    if (/birch/.test(s)) return '#d4c88a';
    if (/jungle|acacia/.test(s)) return '#b07a45';
    if (/cherry/.test(s)) return '#d8a8b0';
    return '#b08a4a';
  }
  if (/torch|lantern|glowstone|shroomlight|sea_lantern/.test(s)) return '#f0c862';
  if (/lava|fire|magma|redstone/.test(s)) return '#e06a32';
  if (/diamond|emerald|lapis|gold|iron|copper|amethyst|coal/.test(s)) return '#8fb8c8';
  if (/flower|poppy|dandelion|tulip|orchid|rose|wheat|crop/.test(s)) return '#d8b34a';

  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return FALLBACK_PALETTE[h % FALLBACK_PALETTE.length];
}

function materialLabel(type) {
  const raw = String(type);
  if (typeof type === 'number' || /^\d+$/.test(raw)) {
    const bt = mapBlockIdExtended(Number(type));
    return BlockNames[bt] || ('方块#' + bt);
  }
  const s = raw.toLowerCase().replace(/^block\.minecraft:/, '').replace(/^minecraft:/, '');
  return MC_NAME_ZH[s] || s.replace(/_/g, ' ');
}

const AIR_RE = /^(minecraft:)?(air|cave_air|void_air)$/;
export function isAirType(t) {
  if (t === null || t === undefined || t === 0 || t === '0') return true;
  return AIR_RE.test(String(t));
}

function hexToRgb(hex) {
  const s = String(hex || '');
  const m = /^#([0-9a-f]{6})$/i.exec(s);
  if (!m) return [123, 135, 148];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r, g, b) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

function shadeRgb(rgb, f) {
  return rgbToHex(rgb[0] * f, rgb[1] * f, rgb[2] * f);
}

function jsonRunChars(x, z, y0, y1, type) {
  return String(x).length + String(z).length + String(y0).length + String(y1).length + String(type).length + 7;
}

export function buildAtlas(bp, options = {}) {
  const tileSize = Math.max(16, (options.tileSize || 128));
  const previewSize = Math.max(32, Math.min(512, options.previewSize || 256));
  const { width, height, length } = bp;
  if (!(width > 0 && height > 0 && length > 0)) throw new Error('蓝图尺寸非法');
  const cols = Math.ceil(width / tileSize);
  const rows = Math.ceil(length / tileSize);
  const tiles = new Array(cols * rows);
  for (let tz = 0; tz < rows; tz++) for (let tx = 0; tx < cols; tx++) {
    tiles[tz * cols + tx] = {
      tileX: tx, tileZ: tz,
      x0: tx * tileSize, z0: tz * tileSize,
      x1: Math.min(width, (tx + 1) * tileSize), z1: Math.min(length, (tz + 1) * tileSize),
      nonAir: 0, runs: 0, estBytes: 0, previewRuns: 0,
    };
  }
  const scale = Math.max(width, length) / previewSize;
  const pw = Math.max(1, Math.ceil(width / scale));
  const ph = Math.max(1, Math.ceil(length / scale));
  const count = new Uint32Array(pw * ph);
  const sumR = new Float64Array(pw * ph);
  const sumG = new Float64Array(pw * ph);
  const sumB = new Float64Array(pw * ph);
  const sumH = new Float64Array(pw * ph);
  const topMap = new Map();

  let processedColumns = 0;
  let totalBlocks = 0;
  let totalRuns = 0;
  let minNonAirY = Infinity, maxNonAirY = -Infinity;
  let topMinY = Infinity, topMaxY = -Infinity;
  let topColumns = 0;
  const started = Date.now();

  for (let z = 0; z < length; z++) {
    for (let x = 0; x < width; x++) {
      const tile = tiles[Math.floor(z / tileSize) * cols + Math.floor(x / tileSize)];
      let runStart = -1, runType = null, topY = -1, topType = null;
      for (let y = 0; y < height; y++) {
        const t = bp.typeAt(x, y, z);
        if (!isAirType(t)) {
          totalBlocks++;
          tile.nonAir++;
          topY = y; topType = t;
          if (y < minNonAirY) minNonAirY = y;
          if (y > maxNonAirY) maxNonAirY = y;
          if (runStart === -1) { runStart = y; runType = t; }
          else if (t !== runType) {
            tile.runs++; totalRuns++;
            tile.estBytes += jsonRunChars(x, z, runStart, y - 1, runType);
            runStart = y; runType = t;
          }
        } else if (runStart !== -1) {
          tile.runs++; totalRuns++;
          tile.estBytes += jsonRunChars(x, z, runStart, topY, runType);
          tile.previewRuns++;
          runStart = -1; runType = null;
        }
      }
      if (runStart !== -1) {
        tile.runs++; totalRuns++;
        tile.estBytes += jsonRunChars(x, z, runStart, topY, runType);
        tile.previewRuns++;
      }
      if (topType !== null) {
        const ppx = Math.min(pw - 1, Math.floor(x / scale));
        const ppz = Math.min(ph - 1, Math.floor(z / scale));
        const pi = ppz * pw + ppx;
        const c = colorForType(topType);
        const rgb = hexToRgb(c);
        count[pi]++;
        sumR[pi] += rgb[0];
        sumG[pi] += rgb[1];
        sumB[pi] += rgb[2];
        sumH[pi] += topY;
        topColumns++;
        if (topY < topMinY) topMinY = topY;
        if (topY > topMaxY) topMaxY = topY;
        const label = materialLabel(topType);
        const rec = topMap.get(label);
        if (rec) rec.count++;
        else topMap.set(label, { label, color: c, count: 1 });
      }
      processedColumns++;
      if (options.onProgress && processedColumns % 4096 === 0) {
        options.onProgress({ processedColumns, totalColumns: width * length, tileCount: tiles.length });
      }
      if (options.signal && options.signal.aborted) throw new Error('aborted');
    }
  }

  const basePixels = new Array(pw * ph).fill('#0b1220');
  const heights = new Array(pw * ph).fill(0);
  const baseRgb = new Array(pw * ph);
  for (let i = 0; i < count.length; i++) {
    if (count[i] > 0) {
      const c = count[i];
      const rgb = [sumR[i] / c, sumG[i] / c, sumB[i] / c];
      baseRgb[i] = rgb;
      basePixels[i] = rgbToHex(rgb[0], rgb[1], rgb[2]);
      heights[i] = sumH[i] / c;
    }
  }

  const heightRange = topColumns > 0 ? Math.max(0, topMaxY - topMinY) : 0;
  const shadedPixels = basePixels.slice();
  if (heightRange > 0) {
    const hAt = (px, pz, fb) => {
      if (px < 0 || px >= pw || pz < 0 || pz >= ph) return fb;
      const j = pz * pw + px;
      return count[j] > 0 ? heights[j] : fb;
    };
    for (let pz = 0; pz < ph; pz++) {
      for (let px = 0; px < pw; px++) {
        const i = pz * pw + px;
        if (count[i] === 0) continue;
        const h = heights[i];
        const hl = hAt(px - 1, pz, h), hr = hAt(px + 1, pz, h);
        const hu = hAt(px, pz - 1, h), hd = hAt(px, pz + 1, h);
        // 左上方光照：左上更高→更亮，右下更高→更暗；限制在 ±32% 内避免过曝。
        const shade = Math.max(0.68, Math.min(1.32, 1 + ((hl - hr) / heightRange) * 1.35 + ((hu - hd) / heightRange) * 1.35));
        if (Math.abs(shade - 1) > 0.002) shadedPixels[i] = shadeRgb(baseRgb[i], shade);
      }
    }
  }

  const topColumnsSafe = Math.max(1, topColumns);
  const legend = [...topMap.values()].sort((a, b) => b.count - a.count).slice(0, 6).map((m) => ({
    label: m.label, color: m.color, count: m.count, pct: +(m.count / topColumnsSafe * 100).toFixed(1),
  }));

  const preview = {
    width: pw, height: ph, scale,
    pixels: basePixels,
    shadedPixels,
    heights,
    heightRange,
    legend,
    uniformTop: heightRange === 0 && (legend.length === 0 || legend[0].pct >= 99),
  };
  return {
    version: 2,
    source: { width, height, length, format: bp.format, origin: bp.origin || { x: 0, y: 0, z: 0 } },
    tileSize,
    cols, rows,
    tiles,
    totals: {
      nonAir: totalBlocks, runs: totalRuns,
      estJsonBytes: tiles.reduce((s, t) => s + t.estBytes, 0),
      minY: Number.isFinite(minNonAirY) ? minNonAirY : 0,
      maxY: Number.isFinite(maxNonAirY) ? maxNonAirY : 0,
      topMinY: topColumns > 0 ? topMinY : 0,
      topMaxY: topColumns > 0 ? topMaxY : 0,
      topColumns,
      topMaterials: legend,
    },
    preview,
    indexMs: Date.now() - started,
  };
}

export default { buildAtlas, colorForType, isAirType };
