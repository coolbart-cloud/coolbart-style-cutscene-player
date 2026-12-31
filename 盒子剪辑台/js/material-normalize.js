/**
 * material-normalize.js — 外部服装「去贴图纯色化」统一关卡
 *
 * 背景：
 *   现行皮肤换色体系只认纯色材质的 `material.color`（characters.js setSkin）。
 *   外部 glb（Soldier 贴图型 / Xbot 纯色型）进来时贴图原样保留，换色通道改不到贴图。
 *   本关卡在服装 wrapper 挂载前统一过一遍：把贴图型材质归一成纯色 Lambert 口径，
 *   几何网格、骨骼绑定、显隐一概不动。
 *
 * 关键约束（踩过的坑）：
 *   ① bind-pipeline 用 SkeletonUtils.clone，wrapper 与 glb 池**共享 geometry/material**。
 *      因此不能原地改共享材质（会剥掉池里源模型的贴图，污染下一次复用）；
 *      这里先 `material.clone()` 出一份 wrapper 私有材质，再在克隆上去贴图、改纯色。
 *   ② 贴图主色取离屏 canvas 平均色（忽略全透明像素）；采样失败回退材质当前 color。
 *   ③ 只剥离颜色/法线/粗糙度/金属度/AO/自发光等贴图通道，保留 transparent/opacity，
 *      不 dispose 任何池资源。
 *   ④ 归一后的 mesh 在 userData 登记 partition 与 defaultColor，供换肤分区着色回退。
 */
import * as THREE from 'three';

const SOLID_FALLBACK = 0x808080;

/** 读材质当前基色 hex；取不到回退中性灰。 */
function hexOf(color) {
  return (color && typeof color.getHex === 'function') ? color.getHex() : SOLID_FALLBACK;
}

/**
 * 采样贴图主色：画到 ≤32px 离屏 canvas 求不透明像素平均 RGB。
 * 跨域/解码失败时静默回退 fallbackHex，不阻断挂载。
 */
function sampleDominantHex(texture, fallbackHex) {
  try {
    const img = texture && texture.image;
    if (!img) return fallbackHex;
    const w = img.width || img.videoWidth || 0;
    const h = img.height || img.videoHeight || 0;
    if (!w || !h) return fallbackHex;
    const c = document.createElement('canvas');
    c.width = Math.min(w, 32);
    c.height = Math.min(h, 32);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
    }
    if (!n) return fallbackHex;
    return ((Math.round(r / n) << 16) | (Math.round(g / n) << 8) | Math.round(b / n));
  } catch (e) {
    return fallbackHex;
  }
}

/**
 * 归一单个材质：克隆私有材质 → 去贴图通道 → 纯色。
 * @param {THREE.Material} mat 源材质（来自 glb 池，不原地改）
 * @returns {THREE.Material} wrapper 私有纯色材质
 */
export function normalizeMaterialToSolid(mat) {
  if (!mat) return mat;
  const fallback = hexOf(mat.color);
  const hex = mat.map ? sampleDominantHex(mat.map, fallback) : fallback;

  const solid = mat.clone();
  solid.map = null;
  solid.alphaMap = null;
  solid.normalMap = null;
  solid.roughnessMap = null;
  solid.metalnessMap = null;
  solid.aoMap = null;
  solid.emissiveMap = null;
  if (solid.color) solid.color.setHex(hex);
  // 自发光贴图剥离后，自发光基色一并归零，避免残留辉光把纯色洗白。
  if (solid.emissive) solid.emissive.setHex(0x000000);
  solid.userData = Object.assign({}, mat.userData, { normalizedSolid: true, sourceHex: hex });
  return solid;
}

/**
 * 遍历对象下全部 Mesh，逐材质归一为纯色，并登记换肤分区信息。
 * @param {THREE.Object3D} root 服装 wrapper
 * @param {string} partition 换肤分区标记（默认 'armor'）
 * @returns {THREE.Mesh[]} 被归一的 mesh 列表
 */
export function normalizeObjectToSolid(root, partition = 'armor') {
  const meshes = [];
  if (!root) return meshes;
  // 组级分区标记：站位同步/换肤遍历按 wrapper 整组识别，不必下钻到 Mesh。
  root.userData.partition = partition;
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    meshes.push(obj);
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const solids = mats.map(normalizeMaterialToSolid);
    obj.material = Array.isArray(obj.material) ? solids : solids[0];
    obj.userData.partition = partition;
    const first = solids[0];
    obj.userData.defaultColor = (first && first.color) ? first.color.getHex() : SOLID_FALLBACK;
  });
  return meshes;
}
