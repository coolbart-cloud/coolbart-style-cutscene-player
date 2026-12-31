/**
 * terrain-query.js — WO-02 地形查询（Observer Rules / Arnis 地面管线思路的最小只读接口）
 *
 * 约定：返回的 groundTop 是“最高实心地面方块所在的 y 坐标”，建筑本地坐标平面以
 * y=-1 为名义基座层（平地时地面方块顶在 y=-1，楼板 y=0 落在其上）。
 * 支持：
 *   - { heights: number[][], originX=0, originZ=0, defaultHeight=-1 }  heights[z - originZ][x - originX]
 *   - { heightAt(x,z) } 或直接传函数
 *   - { samples: [{x,z,y|topY}] }
 * 非法/缺失统一返回 flatGroundY = -1。
 */

export const FLAT_GROUND_Y = -1;

function toFinite(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeTerrain(terrain) {
  if (!terrain) return null;
  if (typeof terrain === 'function') return { heightAt: terrain };
  if (typeof terrain === 'object') {
    if (typeof terrain.heightAt === 'function') return terrain;
    const heights = Array.isArray(terrain.heights) ? terrain.heights : null;
    const samples = Array.isArray(terrain.samples) ? terrain.samples : null;
    if (heights || samples) return terrain;
  }
  return null;
}

export function getGroundHeight(terrain, x, z, fallback = FLAT_GROUND_Y) {
  if (!terrain) return fallback;
  try {
    if (typeof terrain === 'function') {
      const v = Number(terrain(x, z));
      return Number.isFinite(v) ? v : fallback;
    }
    if (typeof terrain.heightAt === 'function') {
      const v = Number(terrain.heightAt(x, z));
      return Number.isFinite(v) ? v : fallback;
    }
    if (Array.isArray(terrain.heights)) {
      const ox = toFinite(terrain.originX, 0);
      const oz = toFinite(terrain.originZ, 0);
      const col = Math.round(x - ox);
      const row = Math.round(z - oz);
      const r = terrain.heights[row];
      if (Array.isArray(r)) {
        const v = Number(r[col]);
        if (Number.isFinite(v)) return v;
      }
      return toFinite(terrain.defaultHeight, fallback);
    }
    if (Array.isArray(terrain.samples)) {
      for (const s of terrain.samples) {
        if (s && Math.round(s.x) === Math.round(x) && Math.round(s.z) === Math.round(z)) {
          const v = Number(s.y != null ? s.y : s.topY);
          return Number.isFinite(v) ? v : fallback;
        }
      }
      return toFinite(terrain.defaultHeight, fallback);
    }
  } catch (e) {
    return fallback;
  }
  return fallback;
}

export default { FLAT_GROUND_Y, normalizeTerrain, getGroundHeight };