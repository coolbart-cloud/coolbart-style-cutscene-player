// ============================================================
// furniture-adaptive.js — 家具尺寸自适应算法模块（P1）
//
// 核心思路：
//   房间尺寸由模板规划决定，家具尺寸固定，两者原本没有联动。
//   本模块提供三级降级策略，让大家具在小房间里也能放下：
//     1. 标准尺寸直接放置
//     2. 失败 → 切换到更小的变体家具
//     3. 再失败 → 按比例缩大家具方块布局
//
// 纯算法模块（依赖家具目录解析变体模板）。
// ============================================================

import { getFurnitureV2 } from './furniture-catalog-v2.js?v=202612292140';

/* ============================================================
 * 家具变体映射表
 * 大件 → 更小的同类替代（基于 furniture-catalog-v2.json 实际尺寸）
 * 键：原始家具 id；值：更小变体 id，或 null（无变体，走缩放）
 * ============================================================ */
const VARIANT_MAP = Object.freeze({
  // —— 坐具 ——
  'sofa': 'armchair',          // 3×2 → 1×1（任务指定：沙发→单人椅）
  'loveseat': 'armchair',      // 2×2 → 1×1
  'bench': 'chair',            // 3×1 → 1×2
  'pew': 'chair',              // 3×1 → 1×2

  // —— 桌台/台面 ——
  'dining_table': 'table',     // 3×2 → 2×2（任务指定）
  'coffee_table': 'side_table',// 2×2 → 1×1
  'console_table': 'side_table', // 3×1 → 1×1
  'bar_table': 'table',        // 3×1 → 2×2
  'picnic_table': 'table',     // 3×3 → 2×2
  'tv_stand': 'side_table',    // 3×1 → 1×1
  'dresser': 'cabinet',        // 3×1 → 2×1

  // —— 床 ——
  'bed': null,                 // 任务指定：床无变体，用缩放
  'bunk_bed': 'single_bed',    // 2×3 → 1×2（上下铺有更小替代）

  // —— 储物 ——
  'wardrobe': 'chest',         // 2×1 → 1×1（任务指定）
  'bookshelf': 'shelf_unit',   // 2×1 → 2×1（任务指定：大书架→小架子）
  'cabinet': 'chest',          // 2×1 → 1×1
  'shelf_unit': 'chest',       // 2×1 → 1×1
  'bathroom_cabinet': 'chest', // 2×1 → 1×1
  'fridge': 'chest',           // 1×1 → 1×1（任务指定：冰箱→箱子）
  'filing_cabinet': 'chest',   // 1×1 → 1×1

  // —— 厨房/卫浴 ——
  'kitchen_counter': null,    // 任务指定：用缩放
  'bathtub': null,             // 任务指定：用缩放

  // —— 大件软装 ——
  'rug': 'rug_small',          // 3×3 → 2×2（soft）

  // —— 结构件：无变体，走缩放 ——
  'fireplace': null,           // 壁炉是墙体结构
  'altar': null,                // 祭坛是仪式结构
});

/* ============================================================
 * a) createScaledTemplate — 生成缩放后的家具模板
 * ============================================================ */

/**
 * 按宽深比例缩放家具模板。
 * blocks 中的 dx 按 scaleW 缩放取整，dz 按 scaleD 缩放取整，dy 保持不变。
 * 缩放后可能多个方块落到同一坐标，按 (dx,dy,dz) 去重（保留先到者）。
 *
 * @param {object} template 原始家具模板 {id, size:{w,d,h}, blocks:[{dx,dy,dz,type}], soft?, ...}
 * @param {number} scaleW 宽度缩放比例（0.4–1.0）
 * @param {number} scaleD 深度缩放比例（0.4–1.0）
 * @returns {object} 新模板对象，id 追加 "_scaled" 后缀
 */
export function createScaledTemplate(template, scaleW, scaleD) {
  // 深拷贝基础属性（不直接改原模板）
  const out = {
    id: template.id + '_scaled',
    name: template.name ? template.name + '（缩小）' : undefined,
    size: { w: template.size.w, d: template.size.d, h: template.size.h },
    blocks: [],
    rotatable: template.rotatable !== false,
    category: template.category,
    styleTags: Array.isArray(template.styleTags) ? [...template.styleTags] : undefined,
    wallMount: template.wallMount,
    spawners: [], // 缩放后的家具不再触发子道具（位置已不准）
  };
  if (template.soft) out.soft = true;

  // 缩放每个方块的 dx / dz，dy 不变
  const seen = new Set();
  let maxDx = 0;
  let maxDz = 0;

  for (const b of template.blocks) {
    const ndx = Math.round(b.dx * scaleW);
    const ndz = Math.round(b.dz * scaleD);
    const ndy = b.dy;

    // 去重：同一 (dx, dy, dz) 只保留一个方块
    const key = ndx + ',' + ndy + ',' + ndz;
    if (seen.has(key)) continue;
    seen.add(key);

    out.blocks.push({ dx: ndx, dy: ndy, dz: ndz, type: b.type });
    if (ndx > maxDx) maxDx = ndx;
    if (ndz > maxDz) maxDz = ndz;
  }

  // 重算包围盒尺寸
  out.size.w = maxDx + 1;
  out.size.d = maxDz + 1;
  // h 不变（高度不缩放）

  return out;
}

/* ============================================================
 * b) findBestScale — 计算最佳缩放比例
 * ============================================================ */

/**
 * 判断家具能否放进指定房间宽深，并给出缩放比例。
 *
 * @param {object} template 家具模板（含 size.w, size.d）
 * @param {number} roomW 房间可用宽度（方块数）
 * @param {number} roomD 房间可用深度（方块数）
 * @returns {{scaleW:number, scaleD:number, fits:boolean}}
 *          scaleW/scaleD 在 0.4–1.0 之间；fits=false 表示即使缩到最小仍放不下
 */
export function findBestScale(template, roomW, roomD) {
  const tw = template.size.w;
  const td = template.size.d;

  // 标准尺寸直接放得下
  if (tw <= roomW && td <= roomD) {
    return { scaleW: 1, scaleD: 1, fits: true };
  }

  // 计算需要的缩放比例
  let scaleW = Math.min(1, roomW / tw);
  let scaleD = Math.min(1, roomD / td);

  // 最低缩放下限（低于 0.4 家具就没意义了）
  const MIN_SCALE = 0.4;
  if (scaleW < MIN_SCALE) scaleW = MIN_SCALE;
  if (scaleD < MIN_SCALE) scaleD = MIN_SCALE;

  // 用下限缩放后实际占用多大
  const scaledW = Math.max(1, Math.ceil(tw * scaleW));
  const scaledD = Math.max(1, Math.ceil(td * scaleD));

  // 缩放后仍超出极小房间 → 放不下
  if (scaledW > roomW || scaledD > roomD) {
    return { scaleW, scaleD, fits: false };
  }

  return { scaleW, scaleD, fits: true };
}

/* ============================================================
 * c) getSmallerVariant — 查询更小变体家具 id
 * ============================================================ */

/**
 * 返回指定家具的更小变体 id。
 * 内置变体映射表；无变体或已是最小件时返回 null。
 *
 * @param {string} furnitureId
 * @returns {string|null} 变体家具 id，或 null
 */
export function getSmallerVariant(furnitureId) {
  if (!furnitureId) return null;
  // 已带 _scaled 后缀的不查变体（缩放件不再降级）
  if (furnitureId.endsWith('_scaled')) return null;
  return VARIANT_MAP[furnitureId] ?? null;
}

/* ============================================================
 * d) adaptivePlaceFurniture — 三级降级放置
 * ============================================================ */

/**
 * 自适应放置一件家具。三级降级策略：
 *   1. 标准尺寸 → 调用 tryPlaceFn
 *   2. 失败 → 更小变体家具 → 调用 tryPlaceFn
 *   3. 变体失败 → 缩放家具 → 调用 tryPlaceFn
 * 全部失败返回 { success: false }。
 *
 * @param {object} template 原始家具模板
 * @param {object} room 内部房间对象 {x1,y1,z1,x2,z2,floorY,w,d,h,type,...}
 * @param {number} absX 放置锚点 X（最小角）
 * @param {number} absZ 放置锚点 Z
 * @param {number} rotation 0/90/180/270
 * @param {object} ctx 放置上下文 {occupied, structureOcc, ...}
 * @param {function} tryPlaceFn 原始放置函数 tryPlaceFurniture(template, room, absX, absZ, rotation, ctx)
 * @returns {{success:boolean, blocks?:Array, footprint?:Array, isSoft?:boolean, strategy?:string}}
 *          strategy: 'standard' | 'variant' | 'scaled' | 'none'
 */
export function adaptivePlaceFurniture(template, room, absX, absZ, rotation, ctx, tryPlaceFn) {
  // —— 第 1 级：标准尺寸直接放置 ——
  const stdRes = tryPlaceFn(template, room, absX, absZ, rotation, ctx);
  if (stdRes.success) {
    return { ...stdRes, strategy: 'standard' };
  }

  // —— 第 2 级：更小变体家具 ——
  const variantId = getSmallerVariant(template.id);
  if (variantId) {
    const variantTpl = getFurnitureV2(variantId);
    if (variantTpl) {
      // 变体尺寸更小，同位置尝试（旋转保持一致）
      const varRes = tryPlaceFn(variantTpl, room, absX, absZ, rotation, ctx);
      if (varRes.success) {
        return { ...varRes, strategy: 'variant', variant: variantId };
      }
    }
  }

  // —— 第 3 级：缩放家具 ——
  const scale = findBestScale(template, room.w, room.d);
  if (scale.fits) {
    const scaledTpl = createScaledTemplate(template, scale.scaleW, scale.scaleD);
    // 缩放后的家具尺寸 ≤ 房间尺寸，同位置应能放下
    const scaRes = tryPlaceFn(scaledTpl, room, absX, absZ, rotation, ctx);
    if (scaRes.success) {
      return { ...scaRes, strategy: 'scaled', scaleW: scale.scaleW, scaleD: scale.scaleD };
    }
  }

  // —— 全部失败 ——
  return { success: false, strategy: 'none' };
}

/* ============================================================
 * 默认导出
 * ============================================================ */
export default {
  createScaledTemplate,
  findBestScale,
  getSmallerVariant,
  adaptivePlaceFurniture,
};
