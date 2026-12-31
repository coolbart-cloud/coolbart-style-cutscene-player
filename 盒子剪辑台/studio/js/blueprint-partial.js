/**
 * blueprint-partial.js — WP36-3/4 大蓝图分区选择到局部放置的纯逻辑层。
 * 只负责：按选中矩形提取区块方块、映射为影棚 BlockType、平移到目标原点并裁剪高度。
 * 不读写 localStorage，不触碰 Three.js，可在 Node 判据中直接验证。
 */
import { extractSelection } from './blueprint/selection-extractor.js';
import { mapBlockState } from './schematic-importer.js?v=202612302610';
import { BlockType, CHUNK_HEIGHT } from './voxel.js?v=202612302610';
import { STUDIO_PLOT_BOUNDS, STUDIO_PLOT_SIZE } from './studio-plot.js?v=202612302610';

export { STUDIO_PLOT_BOUNDS, STUDIO_PLOT_SIZE };

/** 超过该文件大小的蓝图走「先索引分区、再选窗口局部导入」，避免整图展开/清场。 */
export const PARTIAL_IMPORT_FILE_LIMIT = 65536;

/** 影棚单次从外部地图切分的最大窗口：200×200（窗口放在 400×400 固定干净地皮上）。 */
export const STUDIO_MAX_SIZE = 200;
/** 分区预览每格 100×100：2×2 格恰好是单次 200×200 窗口。 */
export const PREVIEW_TILE_SIZE = STUDIO_MAX_SIZE / 2;

export function shouldUsePartialImport(fileSize) {
  return Number.isFinite(fileSize) && fileSize > PARTIAL_IMPORT_FILE_LIMIT;
}

/**
 * 规范化矩形选区（可从 atlas 的 tile 列表或起止 tile 得到）。
 * @param {object} atlas
 * @param {{tileX0:number,tileZ0:number,tileX1:number,tileZ1:number}} tileRect
 * @returns {{tileX0:number,tileZ0:number,tileX1:number,tileZ1:number,x0:number,z0:number,x1:number,z1:number,width:number,length:number,tiles:Array}}
 */
// 分区图两次点击拉矩形：第一次落起点（进入拉框态），第二次落终点并完成；完成/全选/清空后再点击会另起新框。
export function stepTileSelection(state, tile) {
  const s = state || { start: null, end: null, selecting: false };
  const t = { tileX: tile.tileX, tileZ: tile.tileZ };
  if (!s.start || !s.selecting) return { start: t, end: t, selecting: true };
  return { start: s.start, end: t, selecting: false };
}

export function resolveTileRect(atlas, tileRect) {
  if (!atlas || !atlas.tiles) throw new Error('缺少 Atlas');
  const ax0 = Math.max(0, Math.min(tileRect.tileX0, tileRect.tileX1));
  const ax1 = Math.min(atlas.cols - 1, Math.max(tileRect.tileX0, tileRect.tileX1));
  const az0 = Math.max(0, Math.min(tileRect.tileZ0, tileRect.tileZ1));
  const az1 = Math.min(atlas.rows - 1, Math.max(tileRect.tileZ0, tileRect.tileZ1));
  if (ax0 > ax1 || az0 > az1) throw new Error('选区为空');
  const tiles = [];
  for (let tz = az0; tz <= az1; tz++) {
    for (let tx = ax0; tx <= ax1; tx++) tiles.push(atlas.tiles[tz * atlas.cols + tx]);
  }
  const first = tiles[0];
  let maxX1 = 0, maxZ1 = 0;
  for (const t of tiles) { maxX1 = Math.max(maxX1, t.x1); maxZ1 = Math.max(maxZ1, t.z1); }
  const x0 = first.x0, z0 = first.z0;
  return {
    tileX0: ax0, tileZ0: az0, tileX1: ax1, tileZ1: az1,
    x0, z0, x1: maxX1, z1: maxZ1,
    width: maxX1 - x0, length: maxZ1 - z0,
    tiles,
  };
}

/**
 * 把 atlas 选区转为可写入影棚世界的方块操作（坐标已平移到 origin）。
 * @param {object} bp openBlueprint 返回对象
 * @param {object} atlas buildAtlas 返回对象
 * @param {{tileX0:number,tileZ0:number,tileX1:number,tileZ1:number}} tileRect
 * @param {object} [options]
 * @returns {{ops:Array<{x:number,y:number,z:number,type:number}>, stats:object, bounds:object}}
 */
export function composePartialPlacement(bp, atlas, tileRect, options = {}) {
  const originX = Math.round(Number(options.originX) || 0);
  const originY = Math.round(Number.isFinite(Number(options.originY)) ? Number(options.originY) : 14);
  const originZ = Math.round(Number(options.originZ) || 0);
  const maxHeight = Math.max(1, Math.min(CHUNK_HEIGHT, options.maxHeight || CHUNK_HEIGHT));
  const mapper = options.mapState || mapBlockState;
  let r;
  if (options.sourceRect) {
    // 地图式连续选框：直接接受源坐标下的任意矩形（x0/z0 为起点，width/length 为边长）。
    const sr = options.sourceRect;
    const x0 = Math.max(0, Math.min(bp.width, Math.round(Number(sr.x0) || 0)));
    const z0 = Math.max(0, Math.min(bp.length, Math.round(Number(sr.z0) || 0)));
    const x1 = Math.max(0, Math.min(bp.width, Math.round((Number(sr.x0) || 0) + (Number(sr.width) || 0))));
    const z1 = Math.max(0, Math.min(bp.length, Math.round((Number(sr.z0) || 0) + (Number(sr.length) || 0))));
    if (x1 <= x0 || z1 <= z0) throw new Error('选区为空');
    r = { x0, z0, x1, z1, width: x1 - x0, length: z1 - z0, tiles: [] };
  } else {
    r = resolveTileRect(atlas, tileRect);
  }
  // 若提供硬边界：先求目标矩形与边界交集，再只扫描/提取界内对应的源区域。
  // 否则从整张地图全选后导入会先遍历数百万乃至数千万个源体素，最后才在写入阶段剔除越界块。
  let sx0 = r.x0, sx1 = r.x1, sz0 = r.z0, sz1 = r.z1;
  let outBounds = { originX, originY, originZ, width: r.width, height: bp.height, length: r.length };
  let boundsClipped = false;
  const mb = options.maxBounds;
  if (mb) {
    const tx0 = Math.max(originX, mb.minX);
    const tx1 = Math.min(originX + r.width - 1, mb.maxX);
    const tz0 = Math.max(originZ, mb.minZ);
    const tz1 = Math.min(originZ + r.length - 1, mb.maxZ);
    const maxLabel = `${mb.maxX - mb.minX + 1}×${mb.maxZ - mb.minZ + 1}`;
    if (tx0 > tx1 || tz0 > tz1) throw new Error(`目标区域完全超出影棚最大边界（${maxLabel}）`);
    boundsClipped = tx0 !== originX || tx1 !== originX + r.width - 1 || tz0 !== originZ || tz1 !== originZ + r.length - 1;
    sx0 = r.x0 + (tx0 - originX);
    sx1 = r.x0 + (tx1 - originX) + 1; // extractSelection 的 x1 为开区间
    sz0 = r.z0 + (tz0 - originZ);
    sz1 = r.z0 + (tz1 - originZ) + 1;
    outBounds = {
      originX: tx0, originY, originZ: tz0,
      width: tx1 - tx0 + 1, height: bp.height, length: tz1 - tz0 + 1,
    };
  }
  const { blocks } = extractSelection(bp, { x0: sx0, z0: sz0, x1: sx1, z1: sz1 });
  const ops = [];
  let clipped = 0, mappedAir = 0;
  const placedChunks = new Set();
  for (const b of blocks) {
    const wy = originY + b.y;
    if (wy < 0 || wy >= maxHeight) { clipped++; continue; }
    const type = mapper(b.type);
    if (type === BlockType.AIR || type === 0) { mappedAir++; continue; }
    const wx = originX + (b.x - r.x0);
    const wz = originZ + (b.z - r.z0);
    ops.push({ x: wx, y: wy, z: wz, type });
    placedChunks.add(Math.floor(wx / 16) + ',' + Math.floor(wz / 16));
  }
  return {
    ops,
    stats: {
      sourceNonAir: blocks.length,
      placed: ops.length,
      clipped,
      skippedAir: mappedAir,
      width: outBounds.width,
      height: bp.height,
      length: outBounds.length,
      sourceX0: sx0,
      sourceZ0: sz0,
      boundsClipped,
      rebuiltChunks: placedChunks.size,
    },
    bounds: outBounds,
  };
}

// 影棚固定干净地皮：400×400（以原点为中心 -200..199）。外部地图导入先重置为这块地皮；
// 单次地图切分窗口仍封顶 200×200，默认居中放置在固定地皮中心。
export const STUDIO_MAX_BOUNDS = STUDIO_PLOT_BOUNDS;

export function clipPlacementToBounds(placed, maxBounds = STUDIO_MAX_BOUNDS) {
  const b = placed.bounds;
  const x1 = b.originX + b.width - 1;
  const z1 = b.originZ + b.length - 1;
  const cx0 = Math.max(b.originX, maxBounds.minX);
  const cx1 = Math.min(x1, maxBounds.maxX);
  const cz0 = Math.max(b.originZ, maxBounds.minZ);
  const cz1 = Math.min(z1, maxBounds.maxZ);
  if (cx0 > cx1 || cz0 > cz1) {
    const maxLabel = `${maxBounds.maxX - maxBounds.minX + 1}×${maxBounds.maxZ - maxBounds.minZ + 1}`;
    throw new Error(`目标区域完全超出影棚最大边界（${maxLabel}）`);
  }
  const ops = placed.ops.filter(o => o.x >= cx0 && o.x <= cx1 && o.z >= cz0 && o.z <= cz1);
  const clippedByBounds = placed.ops.length - ops.length;
  return {
    ...placed,
    ops,
    stats: { ...placed.stats, placed: ops.length, clippedByBounds },
    bounds: {
      ...b,
      originX: cx0,
      originZ: cz0,
      width: cx1 - cx0 + 1,
      length: cz1 - cz0 + 1,
      clippedByBounds,
    },
  };
}
export default { shouldUsePartialImport, resolveTileRect, composePartialPlacement, STUDIO_MAX_SIZE, STUDIO_MAX_BOUNDS, STUDIO_PLOT_SIZE, STUDIO_PLOT_BOUNDS, PREVIEW_TILE_SIZE, clipPlacementToBounds };
