/**
 * mc-outfit.js — 第111轮 W1/W2：与 Minecraft 原版比例/UV 对齐的 MC 服装层。
 *
 * 边界（用户拍板口径）：
 *  - 默认 76 关节素体骨骼/pivot/动作/手部模块不动；MC 是 garment=mc 这一档“服装”。
 *  - 服装按 64×64 皮肤图集 UV 渲染（base + overlay 双层），不再是每段单色方盒；
 *    皮肤 PNG 缺失时回退 MC 经典分区纯色。
 *  - 穿 MC 时由 characters.setMcBaseHidden 统一隐藏全部素体网格（含手掌指节、脚趾），
 *    并临时隐藏 male/female O 链身体 wrapper；detach 按 body 状态恢复。
 *  - 四肢按肘/膝 6+6px 分段挂现有 pivot；关节内盖重叠，动作跟随不做蒙皮。
 *
 * 挂点：headPivot / bodyPivot / left|rightArmPivot / ForearmPivot / LegPivot / ShinPivot。
 * wrapper 仅作 _externals 登记句柄；mesh 直接挂 pivot，detach 走本模块闭包。
 */
import * as THREE from 'three';
import {
  MC_PX_METERS,
  BASE_REGIONS,
  OVERLAY_REGIONS,
  FACE_KEYS,
  boxUVs,
} from './mc-skin-spec.js?v=202612292140';
import { loadMcSkinTexture } from './mc-skin-import.js?v=202612292140';

/** 贴图缺失时的 MC 经典回退分区色。 */
const MC_DEFAULT = Object.freeze({
  head: 0xFFCC99,
  chest: 0x00AAAA,
  upperArm: 0x00AAAA,
  foreArm: 0x00AAAA,
  thigh: 0x3B3B98,
  shin: 0x3B3B98,
});

const PX = MC_PX_METERS; // 1 个皮肤 texel 的未缩放方块口径：1/16 格

/**
 * Java 版玩家视觉模型在原始 2 格模型外的官方缩放。
 * 碰撞箱仍是 1.8×0.6；服装盒体截面按视觉模型校准，纵向长度仍贴合 V4 pivot。
 */
export const MC_JAVA_VISUAL_SCALE = 0.9375;
export const MC_FIT_PX = PX * MC_JAVA_VISUAL_SCALE;

/**
 * 段表。
 * lenM 为该段实际几何长度（米）：四肢按现有 pivot 间距取 0.36/0.39，
 * 与原版 6px 视觉长度接近，保证肘膝弯曲时不断缝；躯干按髋—颈距离 0.72m。
 * 宽/深与 overlay 膨胀按官方 0.9375 视觉缩放；头高随头宽，cy 保持头盒底边接躯干顶。
 * cy 为相对 pivot 的中心 Y（下垂为 -Y，故上段中心约 -len/2）。
 */
const SEGMENTS = Object.freeze([
  { key: 'head',  pivot: 'headPivot',        region: 'head',  part: 'head',
    wPx: 8, hM: 8 * MC_FIT_PX, dPx: 8, cy: 0.144, overlayExpandPx: 1 },
  { key: 'body',  pivot: 'bodyPivot',        region: 'body',  part: 'chest',
    wPx: 8, hM: 0.72, dPx: 4, cy: 0.27, overlayExpandPx: 0.5 },

  { key: 'armRU', pivot: 'rightArmPivot',    region: 'armR', slice: 'upper', part: 'upperArm',
    wPx: 4, hM: 0.36, dPx: 4, cy: -0.18, overlayExpandPx: 0.5 },
  { key: 'armRL', pivot: 'rightForearmPivot', region: 'armR', slice: 'lower', part: 'foreArm',
    wPx: 4, hM: 0.36, dPx: 4, cy: -0.18, overlayExpandPx: 0.5 },
  { key: 'armLU', pivot: 'leftArmPivot',     region: 'armL', slice: 'upper', part: 'upperArm',
    wPx: 4, hM: 0.36, dPx: 4, cy: -0.18, overlayExpandPx: 0.5 },
  { key: 'armLL', pivot: 'leftForearmPivot', region: 'armL', slice: 'lower', part: 'foreArm',
    wPx: 4, hM: 0.36, dPx: 4, cy: -0.18, overlayExpandPx: 0.5 },

  { key: 'legRU', pivot: 'rightLegPivot',    region: 'legR', slice: 'upper', part: 'thigh',
    wPx: 4, hM: 0.39, dPx: 4, cy: -0.195, overlayExpandPx: 0.5 },
  { key: 'legRL', pivot: 'rightShinPivot',   region: 'legR', slice: 'lower', part: 'shin',
    wPx: 4, hM: 0.39, dPx: 4, cy: -0.195, overlayExpandPx: 0.5 },
  { key: 'legLU', pivot: 'leftLegPivot',     region: 'legL', slice: 'upper', part: 'thigh',
    wPx: 4, hM: 0.39, dPx: 4, cy: -0.195, overlayExpandPx: 0.5 },
  { key: 'legLL', pivot: 'leftShinPivot',    region: 'legL', slice: 'lower', part: 'shin',
    wPx: 4, hM: 0.39, dPx: 4, cy: -0.195, overlayExpandPx: 0.5 },
]);

/** 把盒面 UV 写入 BoxGeometry（BoxGeometry 每面 4 顶点，顺序与 FACE_KEYS 对齐）。 */
function applyBoxUV(geometry, region, slice) {
  const uvSet = boxUVs(region, slice || null);
  const uv = geometry.attributes.uv;
  if (!uv || uv.count < 24) return;
  FACE_KEYS.forEach((face, fi) => {
    const q = uvSet[face];
    for (let v = 0; v < 4; v++) uv.setXY(fi * 4 + v, q[v][0], q[v][1]);
  });
  uv.needsUpdate = true;
}

function makeLayerMesh(seg, layer) {
  const expand = layer === 'overlay' ? (seg.overlayExpandPx || 0.5) * MC_FIT_PX : 0;
  const w = seg.wPx * MC_FIT_PX + expand;
  const h = seg.hM + expand;
  const d = seg.dPx * MC_FIT_PX + expand;
  const geometry = new THREE.BoxGeometry(w, h, d);
  const regionTable = layer === 'overlay' ? OVERLAY_REGIONS : BASE_REGIONS;
  applyBoxUV(geometry, regionTable[seg.region], seg.slice || null);

  const color = MC_DEFAULT[seg.part] ?? MC_DEFAULT.chest;
  const material = new THREE.MeshLambertMaterial({ color });
  if (layer === 'overlay') {
    // 皮肤 overlay 像素 alpha 仅 0/255：alphaTest 丢弃透明区，避免半透明排序问题。
    material.alphaTest = 0.5;
    material.visible = true;
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(0, seg.cy, 0);
  mesh.userData.partition = 'armor';
  mesh.userData.mcPart = seg.part;
  mesh.userData.mcLayer = layer;
  mesh.userData.mcRegion = seg.region;
  mesh.userData.defaultColor = color;
  if (layer === 'overlay') mesh.visible = false; // 纹理到达前不显示膨胀色盒
  return mesh;
}

function setVoxelBaseHidden(char, hidden) {
  if (typeof char.setMcBaseHidden === 'function') {
    char.setMcBaseHidden(hidden);
    return;
  }
  // 旧 characters.js 兜底（新方法不存在时）。
  if (hidden) {
    if (typeof char.setHeadPartsVisible === 'function') char.setHeadPartsVisible(false);
    if (typeof char.setVoxelLimbsVisible === 'function') char.setVoxelLimbsVisible(false);
  } else {
    if (typeof char.setHeadPartsVisible === 'function') char.setHeadPartsVisible(true);
    if (typeof char.setVoxelLimbsVisible === 'function') char.setVoxelLimbsVisible(true);
  }
}

/**
 * 构建 MC 服装。
 * @param {object} char VoxelCharacter
 * @returns {{wrapper: THREE.Group, meshes: THREE.Mesh[], applySkin:(id:string|null)=>void}}
 */
export function buildMcOutfit(char) {
  const wrapper = new THREE.Group();
  wrapper.name = 'mcOutfitWrapper';
  wrapper.userData.partition = 'armor';
  wrapper.userData.mc = true;

  const meshes = [];
  for (const seg of SEGMENTS) {
    const pivot = char[seg.pivot];
    if (!pivot) {
      console.warn(`[mc-outfit] 缺挂点 pivot: ${seg.pivot}`);
      continue;
    }
    const base = makeLayerMesh(seg, 'base');
    const overlay = makeLayerMesh(seg, 'overlay');
    pivot.add(base);
    pivot.add(overlay);
    meshes.push(base, overlay);
  }

  // 穿 MC：隐藏全部体素素体（头面/躯干/掌指/腿脚/脚趾）与可能在场的 O 链身体。
  setVoxelBaseHidden(char, true);
  const bodyWrapper = char.__cpBodyWrapper || null;
  const bodyWasActive = !!(char.__bodyRetarget || char.__cpBodyKind || bodyWrapper);
  if (bodyWrapper) bodyWrapper.visible = false;

  let skinToken = 0;

  function resetToColor() {
    for (const m of meshes) {
      const mat = m.material;
      if (!mat) continue;
      if (m.userData.mcLayer === 'overlay') { m.visible = false; continue; }
      mat.map = null;
      mat.color.setHex(m.userData.defaultColor);
      mat.needsUpdate = true;
    }
  }

  function applySkin(skinId) {
    const token = ++skinToken;
    if (!skinId) { resetToColor(); return; }
    loadMcSkinTexture(skinId).then((tex) => {
      if (token !== skinToken) return; // 快速换皮竞态：只认最后一次
      if (!tex) { resetToColor(); return; }
      for (const m of meshes) {
        const mat = m.material;
        if (!mat) continue;
        mat.map = tex;
        mat.color.setHex(0xffffff);
        mat.needsUpdate = true;
        if (m.userData.mcLayer === 'overlay') m.visible = true;
      }
    }).catch(() => { if (token === skinToken) resetToColor(); });
  }

  function detach() {
    skinToken++; // 作废未完成的异步换皮
    for (const m of meshes) {
      if (m.parent) m.parent.remove(m);
      if (m.geometry) m.geometry.dispose();
      // 纹理来自共享缓存，这里不 dispose；只释放本实例材质。
      if (m.material) m.material.dispose();
    }
    meshes.length = 0;
    setVoxelBaseHidden(char, false);
    if (bodyWasActive) {
      const w = char.__cpBodyWrapper;
      if (w) w.visible = true;
    }
  }

  wrapper.userData.mcMeshes = meshes;
  wrapper.userData.applySkin = applySkin;
  wrapper.userData.detach = detach;

  // 挂载后立即按当前皮肤尝试一次；attachExternal 还会经 setSkin 再放一次（缓存命中）。
  applySkin(char.skinName || null);

  return { wrapper, meshes, applySkin };
}

/** 当前支持的 MC 服装 kind（与宏 garment= 白名单对齐）。 */
export const MC_OUTFIT_KINDS = Object.freeze(['mc']);

/** 判断 kind 是否为内置 MC 服装（区别于 glb 盔甲）。 */
export function isMcOutfit(kind) {
  return MC_OUTFIT_KINDS.includes(kind);
}
