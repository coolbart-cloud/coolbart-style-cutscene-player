/**
 * studio-plot.js — 影棚地皮规则纯函数。
 *
 * 两套规则分开：
 *   1. 外部地图/蓝图导入：固定 400×400 干净地皮（STUDIO_PLOT_BOUNDS），每次导入先清空旧场景。
 *   2. 自建建筑：以建筑实际占地为中心，长宽各扩为 3 倍（面积 9 倍，建筑占中心 1/9），
 *      按当前建筑重新确定地皮范围，不沿用历史地皮。
 * 所有地皮范围统一封顶在 400×400 内。
 */

export const STUDIO_PLOT_SIZE = 400;
export const STUDIO_PLOT_BOUNDS = Object.freeze({ minX: -200, maxX: 199, minZ: -200, maxZ: 199 });
export const GROUND_EXPAND_FACTOR = 3;

export function isValidBounds(b) {
  return !!b && ['minX', 'maxX', 'minZ', 'maxZ'].every((k) => Number.isFinite(b[k]))
    && b.minX <= b.maxX && b.minZ <= b.maxZ;
}

export function clampBoundsToPlot(bounds, limit = STUDIO_PLOT_BOUNDS) {
  if (!isValidBounds(bounds)) throw new Error('地皮范围非法');
  const out = {
    minX: Math.max(limit.minX, Math.round(bounds.minX)),
    maxX: Math.min(limit.maxX, Math.round(bounds.maxX)),
    minZ: Math.max(limit.minZ, Math.round(bounds.minZ)),
    maxZ: Math.min(limit.maxZ, Math.round(bounds.maxZ)),
  };
  if (out.minX > out.maxX || out.minZ > out.maxZ) throw new Error('地皮范围完全超出影棚固定地皮');
  return out;
}

export function boundsSize(bounds) {
  return {
    width: bounds.maxX - bounds.minX + 1,
    length: bounds.maxZ - bounds.minZ + 1,
    columns: (bounds.maxX - bounds.minX + 1) * (bounds.maxZ - bounds.minZ + 1),
  };
}

export function boundsEqual(a, b) {
  return !!a && !!b && a.minX === b.minX && a.maxX === b.maxX && a.minZ === b.minZ && a.maxZ === b.maxZ;
}

export function boundsContainPoint(bounds, x, z) {
  return x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
}

/** 固定外部导入地皮：居中的 400×400。 */
export function fixedPlotBounds() {
  return { ...STUDIO_PLOT_BOUNDS };
}

/**
 * 自建建筑动态地皮：建筑实际占地长宽各 ×3，面积 9 倍，建筑位于中心 1/9。
 * 传入 originX/originZ 为建筑最小角（左/南角），返回夹取到固定最大地皮内的范围。
 */
export function computeDynamicPlotBounds(buildingWidth, buildingDepth, originX, originZ, limit = STUDIO_PLOT_BOUNDS) {
  const w = Math.max(1, Math.round(Number(buildingWidth) || 1));
  const d = Math.max(1, Math.round(Number(buildingDepth) || 1));
  const ox = Math.round(Number(originX) || 0);
  const oz = Math.round(Number(originZ) || 0);
  const spanW = w * GROUND_EXPAND_FACTOR;
  const spanD = d * GROUND_EXPAND_FACTOR;
  const minX = Math.floor(ox + w / 2 - spanW / 2);
  const maxX = minX + spanW - 1;
  const minZ = Math.floor(oz + d / 2 - spanD / 2);
  const maxZ = minZ + spanD - 1;
  return clampBoundsToPlot({ minX, maxX, minZ, maxZ }, limit);
}
