/**
 * selection-extractor.js — WP36-4 选区提取：只从源蓝图读取选中选区块内的方块，不写世界。
 */
import { isAirType } from './atlas.js';

/**
 * @param {object} bp openBlueprint 返回对象
 * @param {{tiles?: Array<{tileX:number,tileZ:number}>, tileSize?: number, x0?:number, x1?:number, z0?:number, z1?:number}} selection
 * @returns {{blocks:Array<{x:number,y:number,z:number,type:any}>, stats:object}}
 */
export function extractSelection(bp, selection = {}) {
  const tileSize = selection.tileSize || 128;
  const rects = [];
  if (Array.isArray(selection.tiles)) {
    for (const t of selection.tiles) {
      const x0 = t.x0 != null ? t.x0 : t.tileX * tileSize;
      const z0 = t.z0 != null ? t.z0 : t.tileZ * tileSize;
      const x1 = t.x1 != null ? t.x1 : Math.min(bp.width, x0 + tileSize);
      const z1 = t.z1 != null ? t.z1 : Math.min(bp.length, z0 + tileSize);
      rects.push({ x0: Math.max(0, x0), z0: Math.max(0, z0), x1: Math.min(bp.width, x1), z1: Math.min(bp.length, z1) });
    }
  } else {
    const x0 = Math.max(0, selection.x0 || 0), z0 = Math.max(0, selection.z0 || 0);
    const x1 = Math.min(bp.width, selection.x1 != null ? selection.x1 : bp.width);
    const z1 = Math.min(bp.length, selection.z1 != null ? selection.z1 : bp.length);
    if (x1 > x0 && z1 > z0) rects.push({ x0, z0, x1, z1 });
  }
  if (rects.length === 0) throw new Error('选区为空');
  const blocks = [];
  let scanned = 0;
  for (const r of rects) {
    for (let z = r.z0; z < r.z1; z++) {
      for (let x = r.x0; x < r.x1; x++) {
        for (let y = 0; y < bp.height; y++) {
          scanned++;
          const t = bp.typeAt(x, y, z);
          if (!isAirType(t)) blocks.push({ x, y, z, type: t });
        }
      }
    }
  }
  return {
    blocks,
    stats: { rects: rects.length, scannedCells: scanned, nonAirBlocks: blocks.length, maxY: blocks.reduce((m, b) => Math.max(m, b.y), -1) },
  };
}

export default { extractSelection };