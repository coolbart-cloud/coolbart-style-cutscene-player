/**
 * mc-skin-import.js — 第111轮 W2：Minecraft 皮肤位图加载 / 64×32 旧格式规范化 / 纹理构建。
 *
 * 口径：
 *  - 现代 Java 皮肤 64×64 RGBA；旧版 64×32 只有右腿/右臂基底，左腿/左臂由水平镜像补出，
 *    旧格式也没有躯干/四肢的第二层（overlay），对应区域保持透明。
 *  - 不批量下载 Mojang/玩家皮肤；只加载本项目 models/skins 或用户显式指定的同源 URL。
 *  - 纹理 NearestFilter、关 mipmap、sRGB，保证像素风不渗色。
 *
 * 盒面 UV 真值在 ./mc-skin-spec.js（Node 可测），本模块只负责浏览器图像侧。
 */
import * as THREE from 'three';
import { MC_TEX_SIZE, BASE_REGIONS, OVERLAY_REGIONS } from './mc-skin-spec.js?v=202612292140';

/** 兼容旧导出名：区域规格以 mc-skin-spec 为单一真源。 */
export const MC_SKIN_SPEC = Object.freeze({
  width: MC_TEX_SIZE,
  height: MC_TEX_SIZE,
  base: BASE_REGIONS,
  overlay: OVERLAY_REGIONS,
});

function flipRegion(ctx, src, sx, sy, w, h, dx, dy) {
  ctx.save();
  ctx.translate(dx + w, dy);
  ctx.scale(-1, 1);
  ctx.drawImage(src, sx, sy, w, h, 0, 0, w, h);
  ctx.restore();
}

/**
 * 把任意已解码皮肤图像规范化为 64×64 canvas。
 * @param {HTMLImageElement|HTMLCanvasElement} img
 * @returns {HTMLCanvasElement}
 */
export function normalizeMcSkin(img) {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const canvas = document.createElement('canvas');
  canvas.width = MC_TEX_SIZE;
  canvas.height = MC_TEX_SIZE;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  if (w === MC_TEX_SIZE && h === MC_TEX_SIZE) {
    ctx.drawImage(img, 0, 0);
    return canvas;
  }

  if (w === MC_TEX_SIZE && h === 32) {
    // 上半部分（头/躯干/右臂/右腿）原样复制。
    ctx.drawImage(img, 0, 0, MC_TEX_SIZE, 32, 0, 0, MC_TEX_SIZE, 32);
    // 左腿 = 右腿水平镜像：源 (0,16,4,12) → 目标 (16,48)。
    flipRegion(ctx, img, 0, 16, 4, 12, 16, 48);
    // 左臂 = 右臂水平镜像：源 (40,16,4,12) → 目标 (32,48)。
    flipRegion(ctx, img, 40, 16, 4, 12, 32, 48);
    return canvas;
  }

  // 非标准尺寸：最近邻缩放到 64×64（可能错位，仅保证不崩；正规皮肤应是 64×64/64×32）。
  ctx.drawImage(img, 0, 0, w, h, 0, 0, MC_TEX_SIZE, MC_TEX_SIZE);
  return canvas;
}

/**
 * 加载皮肤 URL 并规范化为 canvas；任何失败（404/解码失败/非浏览器）返回 null，
 * 由调用方回退 MC_DEFAULT 纯色材质，不阻断角色生成。
 * @param {string} url
 * @returns {Promise<HTMLCanvasElement|null>}
 */
export function loadMcSkinCanvas(url) {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined' || !url) { resolve(null); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try { resolve(normalizeMcSkin(img)); }
      catch (e) { console.warn('[mc-skin] 规范化失败:', url, e && e.message); resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** 由规范化 canvas 构建像素风 CanvasTexture。 */
export function createMcSkinTexture(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

const textureCache = new Map();

/**
 * 按皮肤 id 加载 models/skins/<id>.png 纹理（进程内缓存 Promise）。
 * @param {string} skinId
 * @param {{baseUrl?:string}} [opts]
 * @returns {Promise<THREE.Texture|null>}
 */
export function loadMcSkinTexture(skinId, opts = {}) {
  if (!skinId) return Promise.resolve(null);
  const baseUrl = opts.baseUrl || 'models/skins/';
  const url = `${baseUrl}${encodeURIComponent(skinId)}.png`;
  if (textureCache.has(url)) return textureCache.get(url);
  const p = (async () => {
    const canvas = await loadMcSkinCanvas(url);
    if (!canvas) return null;
    return createMcSkinTexture(canvas);
  })();
  textureCache.set(url, p);
  // 失败不缓存为永久拒绝之外的状态：null 也缓存，避免反复 404；换皮重试由新 id 触发。
  return p;
}

/**
 * @deprecated 旧占位 API：历史上恒返回 null 且无调用方。保留为异步包装，
 * 新代码请用 loadMcSkinTexture / normalizeMcSkin。
 */
export async function parseMcSkinImage(source) {
  if (typeof source === 'string') {
    const canvas = await loadMcSkinCanvas(source);
    return canvas ? createMcSkinTexture(canvas) : null;
  }
  if (source && typeof source === 'object' && source.width) {
    try { return createMcSkinTexture(normalizeMcSkin(source)); } catch { return null; }
  }
  return null;
}
