/**
 * blueprint-preview.js — 蓝图导入 2D 预览（算法外置，只做加法）
 *
 * 功能：在选择 .schematic/.schem/.litematic 文件后，立即在 Canvas 上绘制
 *       俯视图（XZ平面）+ 正视图（XY平面），让用户在导入前看到建筑轮廓。
 *
 * 设计：
 * - 纯 2D Canvas，不依赖 Three.js
 * - 按实际尺寸等比缩放，不拉伸不压缩
 * - 自动判断 blocks 是否已映射（.schem/.litematic 已是 BlockType，.schematic 是原始MC ID）
 * - 颜色按方块大类区分（石头/木头/玻璃/矿石/植物等）
 *
 * 依赖：block-types.js（BlockType 枚举），schematic-block-map.js（mapBlockIdExtended）
 */

import { BlockType } from './block-types.js?v=202612292140';
import { mapBlockIdExtended } from './schematic-block-map.js?v=202612292140';

/* ============================================
   方块类型 → 预览颜色映射
   按视觉大类分组，便于快速识别建筑结构
   ============================================ */
const BLOCK_COLORS = {
  // 基础
  [BlockType.STONE]: '#8a8a8a',
  [BlockType.GRASS]: '#5fa84a',
  [BlockType.DIRT]: '#8b6f47',
  [BlockType.SAND]: '#d4c56a',
  [BlockType.WOOD]: '#6b4f2a',
  [BlockType.LEAVES]: '#3a7d2c',
  [BlockType.WATER]: '#3a7bc8',
  [BlockType.BRICK]: '#a0522d',
  [BlockType.GLASS]: '#a8d8ea',
  [BlockType.WINDOW]: '#a8d8ea',
  [BlockType.DOOR]: '#8b6914',
  [BlockType.FIRE]: '#e8722a',
  [BlockType.FLOWER]: '#e84a7a',
  [BlockType.WHEAT]: '#d4b83a',
  [BlockType.PATH]: '#9c8a5a',
  // 石头类
  [BlockType.COBBLESTONE]: '#7a7a7a',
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
  // 木板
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
  // 建筑类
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
  // 矿物块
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
  // 羊毛
  [BlockType.WHITE_WOOL]: '#e8e8e8',
  [BlockType.RED_WOOL]: '#c83a3a',
  [BlockType.BLUE_WOOL]: '#3a5ac8',
  [BlockType.GREEN_WOOL]: '#3ac83a',
  [BlockType.YELLOW_WOOL]: '#e8d83a',
  [BlockType.BLACK_WOOL]: '#2a2a2a',
  // 自然/特殊
  [BlockType.GRAVEL]: '#8a7a6a',
  [BlockType.CLAY]: '#9aa8c8',
  [BlockType.NETHERRACK]: '#6a2a2a',
  [BlockType.END_STONE]: '#d8d88a',
  [BlockType.SOUL_SAND]: '#5a4a3a',
  [BlockType.MOSS_BLOCK]: '#4a8a3a',
  // 楼梯/台阶/栅栏等
  [BlockType.OAK_STAIRS]: '#b08a4a',
  [BlockType.SPRUCE_STAIRS]: '#6a4a2a',
  [BlockType.BRICK_STAIRS]: '#a0522d',
  [BlockType.STONE_STAIRS]: '#9a9a9a',
  [BlockType.OAK_SLAB]: '#b08a4a',
  [BlockType.STONE_SLAB]: '#9a9a9a',
  [BlockType.BRICK_SLAB]: '#a0522d',
  [BlockType.OAK_FENCE]: '#b08a4a',
  [BlockType.SPRUCE_FENCE]: '#6a4a2a',
  [BlockType.STONE_BRICK_WALL]: '#9a9a9a',
  [BlockType.LADDER]: '#b08a4a',
  [BlockType.OAK_TRAPDOOR]: '#b08a4a',
  [BlockType.IRON_TRAPDOOR]: '#d8d8d8',
  [BlockType.OAK_FENCE_GATE]: '#b08a4a',
  [BlockType.ROOF]: '#8a3a3a',
  [BlockType.TENT]: '#c8b88a',
  [BlockType.COZE_CYAN]: '#3ae0e0',
};

/**
 * 判断 schematic 的 blocks 是否已映射为 BlockType
 * @param {object} schematic
 * @returns {boolean}
 */
function _isBlocksAlreadyMapped(schematic) {
  return typeof schematic?.format === 'string' &&
    (schematic.format.indexOf('schem') === 0 || schematic.format === 'litematic');
}

/**
 * 将方块原始ID转为本地 BlockType（自动判断是否已映射）
 * @param {object} schematic
 * @param {number} rawId
 * @returns {number} BlockType
 */
function _toBlockType(schematic, rawId) {
  if (_isBlocksAlreadyMapped(schematic)) return rawId;
  return mapBlockIdExtended(rawId);
}

/**
 * 获取方块颜色（带默认回退）
 * @param {number} blockType
 * @returns {string} CSS颜色
 */
function _getBlockColor(blockType) {
  return BLOCK_COLORS[blockType] || '#6a6a6a';
}

/**
 * 渲染蓝图预览：俯视图（XZ平面）+ 正视图（XY平面）
 *
 * @param {HTMLCanvasElement} canvas - 目标Canvas元素（建议宽高比 2:1，上半俯视图下半正视图）
 * @param {object} schematic - parseBlueprint 返回的 schematic 对象
 * @param {object} [options] - 选项
 * @param {string} [options.bgColor='#0f172a'] - 背景色
 * @param {string} [options.gridColor='#1e293b'] - 网格线颜色
 * @param {string} [options.outlineColor='#4a9eff'] - 外轮廓颜色
 * @param {number} [options.padding=8] - 内边距（像素）
 * @param {boolean} [options.showLabels=true] - 是否显示标注文字
 * @returns {{w:number,h:number,nonAir:number,topDims:string,frontDims:string}|null} 预览统计，失败返回null
 */
export function renderBlueprintPreview(canvas, schematic, options = {}) {
  if (!canvas || !schematic) return null;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const {
    bgColor = '#0f172a',
    gridColor = '#1e293b',
    outlineColor = '#4a9eff',
    padding = 8,
    showLabels = true,
  } = options;

  const { width, height, length, blocks } = schematic;
  if (!width || !height || !length || !blocks) return null;

  const W = canvas.width;
  const H = canvas.height;

  // 清空背景
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, W, H);

  // 计算非空气方块数
  let nonAir = 0;
  for (let i = 0; i < blocks.length; i++) {
    if ((blocks[i] & 0xff) !== 0) nonAir++;
  }
  if (nonAir === 0) {
    ctx.fillStyle = '#475569';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('（空蓝图）', W / 2, H / 2);
    return { w: width, h: height, nonAir: 0, topDims: '', frontDims: '' };
  }

  // 一次 O(总体积) 扫描同时求出俯视最高块与正视最前块，避免逐列嵌套扫描
  const topIdx = new Int32Array(width * length).fill(-1);
  const topYArr = new Int16Array(width * length).fill(-1);
  const frontIdx = new Int32Array(width * height).fill(-1);
  let minTopY = Infinity, maxTopY = -Infinity;
  for (let y = 0; y < height; y++) {
    const yBase = y * width * length;
    for (let z = 0; z < length; z++) {
      const zBase = yBase + z * width;
      for (let x = 0; x < width; x++) {
        const idx = zBase + x;
        if ((blocks[idx] & 0xff) === 0) continue;
        topIdx[z * width + x] = idx;           // y 递增覆盖，留下最高非空气方块
        topYArr[z * width + x] = y;
        if (y < minTopY) minTopY = y;
        if (y > maxTopY) maxTopY = y;
        const fk = y * width + x;
        if (frontIdx[fk] === -1) frontIdx[fk] = idx; // z 递增，只记录最前（最小 z）非空气方块
      }
    }
  }
  const topRange = Number.isFinite(minTopY) && Number.isFinite(maxTopY) ? Math.max(0, maxTopY - minTopY) : 0;
  const parseHex = (hex) => {
    const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return [106, 106, 106];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const shadeHex = (hex, f) => {
    const rgb = parseHex(hex);
    const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return `#${c(rgb[0] * f)}${c(rgb[1] * f)}${c(rgb[2] * f)}`;
  };

  // 布局：上半部分俯视图，下半部分正视图
  const halfH = Math.floor(H / 2);
  const viewPad = padding + 4;

  // ===== 俯视图（XZ平面）：每列(x,z)取最高非空气方块 =====
  {
    const topViewW = W - viewPad * 2;
    const topViewH = halfH - viewPad * 2;
    const scale = Math.min(topViewW / width, topViewH / length);
    const ox = viewPad + (topViewW - width * scale) / 2;
    const oz = viewPad + (topViewH - length * scale) / 2;

    for (let z = 0; z < length; z++) {
      for (let x = 0; x < width; x++) {
        const zi = z * width + x;
        const idx = topIdx[zi];
        if (idx < 0) continue;
        const bt = _toBlockType(schematic, blocks[idx]);
        let fill = _getBlockColor(bt);
        if (topRange > 0) {
          const y = topYArr[zi];
          const hy = (xx, zz) => {
            if (xx < 0 || xx >= width || zz < 0 || zz >= length) return y;
            const v = topYArr[zz * width + xx];
            return v >= 0 ? v : y;
          };
          const hl = hy(x - 1, z), hr = hy(x + 1, z), hu = hy(x, z - 1), hd = hy(x, z + 1);
          const shade = Math.max(0.68, Math.min(1.32, 1 + ((hl - hr) / topRange) * 1.35 + ((hu - hd) / topRange) * 1.35));
          if (Math.abs(shade - 1) > 0.002) fill = shadeHex(fill, shade);
        }
        ctx.fillStyle = fill;
        ctx.fillRect(
          Math.floor(ox + x * scale),
          Math.floor(oz + z * scale),
          Math.ceil(scale),
          Math.ceil(scale)
        );
      }
    }

    // 外轮廓
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = 1;
    ctx.strokeRect(ox, oz, width * scale, length * scale);

    // 标注
    if (showLabels) {
      ctx.fillStyle = '#64748b';
      ctx.font = '9px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('俯视图(XZ)', viewPad, viewPad + 8);
      ctx.textAlign = 'right';
      ctx.fillText(width + '×' + length, W - viewPad, viewPad + 8);
    }
  }

  // ===== 正视图（XY平面）：每行(x,y)取最前非空气方块（最大z） =====
  {
    const frontViewW = W - viewPad * 2;
    const frontViewH = halfH - viewPad * 2;
    const scale = Math.min(frontViewW / width, frontViewH / height);
    const ox = viewPad + (frontViewW - width * scale) / 2;
    const oy = halfH + viewPad + (frontViewH - height * scale); // Y轴向上，底部对齐

    // 逐列找最前非空气方块
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = frontIdx[y * width + x];
        if (idx < 0) continue;
        const bt = _toBlockType(schematic, blocks[idx]);
        ctx.fillStyle = _getBlockColor(bt);
        ctx.fillRect(
          Math.floor(ox + x * scale),
          Math.floor(oy + (height - y - 1) * scale),
          Math.ceil(scale),
          Math.ceil(scale)
        );
      }
    }

    // 外轮廓
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = 1;
    ctx.strokeRect(ox, oy, width * scale, height * scale);

    // 地面线
    ctx.strokeStyle = '#334155';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(ox, oy + height * scale);
    ctx.lineTo(ox + width * scale, oy + height * scale);
    ctx.stroke();
    ctx.setLineDash([]);

    // 标注
    if (showLabels) {
      ctx.fillStyle = '#64748b';
      ctx.font = '9px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('正视图(XY)', viewPad, halfH + viewPad + 8);
      ctx.textAlign = 'right';
      ctx.fillText(width + '×' + height, W - viewPad, halfH + viewPad + 8);
    }
  }

  return {
    w: width, h: height,
    nonAir,
    topDims: width + '×' + length,
    frontDims: width + '×' + height,
  };
}

/**
 * 便捷函数：在指定canvas上渲染蓝图预览并返回统计
 * 如果canvas不存在或渲染失败，静默返回null（不影响主流程）
 */
export function tryRenderBlueprintPreview(canvasId, schematic) {
  try {
    const canvas = typeof canvasId === 'string'
      ? document.getElementById(canvasId)
      : canvasId;
    if (!canvas) return null;
    return renderBlueprintPreview(canvas, schematic);
  } catch (e) {
    console.warn('[blueprint-preview] render failed:', e);
    return null;
  }
}
