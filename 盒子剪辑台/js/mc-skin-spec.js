/**
 * mc-skin-spec.js — 第111轮 W2：Minecraft 64×64 classic 皮肤盒面 UV 真值（纯数据/纯函数）。
 *
 * 不 import three / DOM，Node 判据可直接校验。浏览器侧几何 UV 写入与本模块同源，
 * Python 生成器 tools/mc-skins/generate_skins.py 的面布局也必须与这里一致。
 *
 * 区域元组 [u, v, w, h, d]：u/v 为该盒图集左上角；w/h/d 为盒宽/高/厚（px）。
 * 面在区域内的排布（Minecraft 标准）：
 *   right=(u,       v+d, d, h)  front=(u+d,     v+d, w, h)
 *   left =(u+d+w,   v+d, d, h)  back =(u+d+w+d, v+d, w, h)
 *   top  =(u+d,     v,   w, d)  bottom=(u+d+w,  v,   w, d)
 *
 * 四肢在 76 关节骨骼上按肘/膝 6+6px 拆成两段；上段保留 top 盖，下段保留 bottom 盖，
 * 关节内侧的隐藏盖复用相邻边像素，避免采样到别的盒。
 */

export const MC_TEX_SIZE = 64;
export const MC_PX_METERS = 0.0625; // 1 MC px = 1/16 m；总高 32px = 2.0m

/** 基底（不透明）层区域。 */
export const BASE_REGIONS = Object.freeze({
  head: Object.freeze([0, 0, 8, 8, 8]),
  body: Object.freeze([16, 16, 8, 12, 4]),
  armR: Object.freeze([40, 16, 4, 12, 4]),
  legR: Object.freeze([0, 16, 4, 12, 4]),
  armL: Object.freeze([32, 48, 4, 12, 4]),
  legL: Object.freeze([16, 48, 4, 12, 4]),
});

/** overlay（帽/外套/袖边/裤边）第二层区域；几何外扩，透明像素 alphaTest 丢弃。 */
export const OVERLAY_REGIONS = Object.freeze({
  head: Object.freeze([32, 0, 8, 8, 8]),
  body: Object.freeze([16, 32, 8, 12, 4]),
  armR: Object.freeze([40, 32, 4, 12, 4]),
  legR: Object.freeze([0, 32, 4, 12, 4]),
  armL: Object.freeze([48, 48, 4, 12, 4]),
  legL: Object.freeze([0, 48, 4, 12, 4]),
});

/** BoxGeometry 材质组顺序：+x, -x, +y, -y, +z, -z。 */
export const FACE_KEYS = Object.freeze(['right', 'left', 'top', 'bottom', 'front', 'back']);

/**
 * 返回一个盒区域六个面的像素矩形 {right,left,top,bottom,front,back}，
 * 每个矩形为 [x, y, w, h]（图集左上原点）。
 * @param {readonly number[]} region [u,v,w,h,d]
 */
export function faceRects(region) {
  const [u, v, w, h, d] = region;
  return {
    right: [u, v + d, d, h],
    front: [u + d, v + d, w, h],
    left: [u + d + w, v + d, d, h],
    back: [u + d + w + d, v + d, w, h],
    top: [u + d, v, w, d],
    bottom: [u + d + w, v, w, d],
  };
}

/**
 * 四肢 6+6 分段的面矩形。
 * @param {readonly number[]} region 完整 12px 四肢区域
 * @param {'upper'|'lower'} slice 上段（肩→肘 / 髋→膝）或下段（肘→腕 / 膝→踝）
 * @returns {Record<string, number[]>} 六面像素矩形（h=6；隐藏盖为正尺寸复用矩形）
 */
export function limbSliceRects(region, slice) {
  const full = faceRects(region);
  const rowOff = slice === 'upper' ? 0 : 6;
  const out = {};
  for (const key of ['right', 'front', 'left', 'back']) {
    const [x, y, w] = full[key]; // 侧面 h=12
    out[key] = [x, y + rowOff, w, 6];
  }
  // 可见端盖：上段取 top，下段取 bottom；关节内盖藏在两段重叠处，复用对侧端盖 UV，
  // 保证 UV 矩形尺寸合法（端盖顶点按 w×d 采样），实际不可见。
  if (slice === 'upper') {
    out.top = full.top;
    out.bottom = full.top;
  } else {
    out.bottom = full.bottom;
    out.top = full.bottom;
  }
  return out;
}

/**
 * 像素矩形 → 归一化 UV 四角（three.js 默认 texture.flipY=true 口径）。
 * 返回 BoxGeometry 单面 4 顶点顺序（左上、右上、左下、右下）对应的两组 v。
 * @param {number[]} rect [x,y,w,h]
 * @param {number} [texH]
 */
export function rectUV(rect, texW = MC_TEX_SIZE, texH = MC_TEX_SIZE) {
  const [x, y, w, h] = rect;
  const u0 = x / texW;
  const u1 = (x + w) / texW;
  const vTop = 1 - y / texH;
  const vBottom = 1 - (y + h) / texH;
  return [
    [u0, vTop],
    [u1, vTop],
    [u0, vBottom],
    [u1, vBottom],
  ];
}

/** 便捷：某盒（或四肢分段）六面的 UV 四角，按 FACE_KEYS 顺序。 */
export function boxUVs(region, slice = null) {
  const rects = slice ? limbSliceRects(region, slice) : faceRects(region);
  const out = {};
  for (const key of FACE_KEYS) out[key] = rectUV(rects[key]);
  return out;
}
