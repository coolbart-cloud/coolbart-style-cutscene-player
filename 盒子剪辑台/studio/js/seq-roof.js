/**
 * seq-roof.js — 顺序构建管线 · 第 4 阶段：屋顶结构
 *
 * 本文件属于顺序构建管线的第 4 阶段。
 * 纯函数实现，ESM 模块，方块格式统一为 {x, y, z, type}（type 为字符串）。
 *
 * 工序语义（深化版）：墙体与楼板完成后，在墙体顶部（y = wallHeight + 1）
 * 加盖屋顶。根据 buildingType 选择屋顶风格：
 *   - house  → 双坡屋顶（gable）：调用 roof-builder.buildGableRoof，
 *              沿长轴（X）方向屋脊，两侧坡面用 STAIRS 逐层收窄；
 *   - castle → 平顶（flat）+ 城垛（crenellations）：先铺 stone 平板，
 *              再在边缘每隔 1 格立 1 格高 stone_bricks 城垛；
 *   - church → 四坡屋顶（hip）：调用 roof-builder.buildHipRoof，
 *              四面向中间逐层收窄；
 *   - 默认   → 双坡屋顶（gable）。
 *
 * 屋檐悬挑：屋顶 footprint 比墙体外扩 1 格（x:-1..width, z:-1..depth），
 * 与地基基座对齐，形成屋檐挑出。
 *
 * 调用方式：roof-builder.js 的 resolveParams 在传入 blockType/stairType/slabType
 * 时直接使用传入值（默认才用数字 BlockType）。因此这里传入字符串类型
 * （'planks'/'oak_stairs'/'oak_slab' 等），与 sequencer 的字符串类型体系一致，
 * 无需做数字↔字符串转换。
 *
 * 纯函数：不修改输入 blocks，返回新数组。
 */

import { buildGableRoof, buildHipRoof, buildFlatRoof, buildHollowGableRoof, buildHollowHipRoof } from './roof-builder.js?v=202612292140';
// [H6] 材料集中化：从 material-profiles.js 引入集中材料表（追加）
import { MATERIALS } from './material-profiles.js?v=202612292140';

/**
 * 按建筑类型选屋顶风格名。
 * @param {string} buildingType
 * @returns {'gable'|'flat'|'hip'}
 */
function pickRoofStyle(buildingType) {
  const t = String(buildingType || '').toLowerCase();
  if (t === 'castle') return 'flat';
  if (t === 'church') return 'hip';
  // house 及其它默认 → gable
  return 'gable';
}

/**
 * 为 castle 在平顶边缘生成城垛（crenellations）。
 * 边缘每隔 1 格立 1 格高 stone_bricks 垛口，中间留缺口。
 *
 * @param {number} width 建筑宽（x:0..width-1）
 * @param {number} depth 建筑深（z:0..depth-1）
 * @param {number} y 城垛所在层（平顶之上一层）
 * @returns {Array<{x:number,y:number,z:number,type:string}>}
 */
function buildCrenellations(width, depth, y) {
  const merlons = [];
  // 南/北边缘：x:0..width-1，偶数位立垛
  for (let x = 0; x <= width - 1; x++) {
    if (x % 2 === 0) {
      merlons.push({ x, y, z: 0, type: MATERIALS.common.stoneBricks, crenellation: true });
      merlons.push({ x, y, z: depth - 1, type: MATERIALS.common.stoneBricks, crenellation: true });
    }
  }
  // 西/东边缘：z:1..depth-2（角点已由南北边缘覆盖，去重），奇数位立垛
  for (let z = 1; z <= depth - 2; z++) {
    if (z % 2 === 1) {
      merlons.push({ x: 0, y, z, type: MATERIALS.common.stoneBricks, crenellation: true });
      merlons.push({ x: width - 1, y, z, type: MATERIALS.common.stoneBricks, crenellation: true });
    }
  }
  return merlons;
}

/**
 * buildRoof — 在墙体顶部加盖屋顶。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks 上一阶段方块数组（不修改）
 * @param {object} context 上下文，需含 boundary:{width,height,depth}、buildingType、
 *        walls.wallHeight
 * @returns {{blocks: Array, context: object}}
 * @deprecated 过期：被 buildRoofV2 替代（空心屋顶）。仅作参考，将于未来版本移除。
 */
export function buildRoof(blocks, context) {
  const { width, depth } = context.boundary;
  const wallHeight = (context.walls && context.walls.wallHeight) != null
    ? context.walls.wallHeight
    : (context.boundary.height - 1);

  const style = pickRoofStyle(context.buildingType);

  // 屋顶起始层：墙体顶部之上一格
  const yMin = wallHeight + 1;
  // 屋檐悬挑 1 格：footprint 比墙体外扩 1 格
  const xMin = -1;
  const xMax = width;      // 墙体到 width-1，悬挑到 width
  const zMin = -1;
  const zMax = depth;      // 墙体到 depth-1，悬挑到 depth

  let added = [];
  let roofMaterials = {};

  if (style === 'gable') {
    // house：双坡屋顶，木构材料
    roofMaterials = { blockType: MATERIALS.common.planks, stairType: MATERIALS.common.oakStairs, slabType: MATERIALS.common.oakSlab }; // [H6] 原 planks/oak_stairs/oak_slab
    added = buildGableRoof({ xMin, yMin, zMin, xMax, zMax, ...roofMaterials });
  } else if (style === 'hip') {
    // church：四坡屋顶，石构材料
    roofMaterials = { blockType: MATERIALS.common.stoneBricks, stairType: MATERIALS.common.stoneStairs, slabType: MATERIALS.common.stoneSlab }; // [H6] 原 stone_bricks/stone_stairs/stone_slab
    added = buildHipRoof({ xMin, yMin, zMin, xMax, zMax, ...roofMaterials });
  } else {
    // castle：平顶 + 城垛
    roofMaterials = { blockType: MATERIALS.common.stone, slabType: MATERIALS.common.stoneSlab }; // [H6] 原 stone/stone_slab
    // 平顶贴合墙体 footprint（不外扩，城堡平顶直接坐落在墙上）
    added = buildFlatRoof({
      xMin: 0, yMin, zMin: 0, xMax: width - 1, zMax: depth - 1,
      ...roofMaterials,
    });
    // 城垛：平顶之上一层（yMin+1）
    const merlons = buildCrenellations(width, depth, yMin + 1);
    added = added.concat(merlons);
  }

  // 屋顶最高 y
  let topY = yMin;
  for (const b of added) {
    if (b.y > topY) topY = b.y;
  }

  const nextContext = {
    ...context,
    roof: {
      style,
      yMin,
      topY,
      materials: roofMaterials,
      footprint: { xMin, xMax, zMin, zMax },
      blocks: added,
    },
  };

  return { blocks: [...blocks, ...added], context: nextContext };
}

/* =========================================================================
 * buildRoofV2 — 空心化屋顶版本（只做加法，不修改上方 buildRoof）
 *
 * 与 buildRoof 逻辑结构相同，但：
 *   - house  → 调用 buildHollowGableRoof（空心双坡，带阁楼空间）
 *   - church → 调用 buildHollowHipRoof（空心四坡）
 *   - castle → 仍用 buildFlatRoof（平顶无需空心化）+ 城垛
 *
 * 返回格式与 buildRoof 完全一致：{ blocks, context }。
 * ========================================================================= */

/**
 * buildRoofV2 — 空心化屋顶加盖。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks 上一阶段方块数组（不修改）
 * @param {object} context 上下文，需含 boundary:{width,height,depth}、buildingType、
 *        walls.wallHeight
 * @returns {{blocks: Array, context: object}}
 */
export function buildRoofV2(blocks, context) {
  // [P3-ARCH] modern 专用平顶露台（提前返回，完全不影响下方现有 if/else 链）
  // architecture：modern 建筑不再落入默认 gable 双坡，而是走 SLAB 露台地面 +
  // FENCE/GLASS 露台栏杆的现代平顶风格。此处为纯加法 guard clause。
  if (String(context.buildingType || '').toLowerCase() === 'modern') {
    const { width: mw, depth: md } = context.boundary;
    const mWallHeight = (context.walls && context.walls.wallHeight) != null
      ? context.walls.wallHeight
      : (context.boundary.height - 1);
    const mYMin = mWallHeight + 1;

    const modernMaterials = {
      slabType: (MATERIALS.modern && MATERIALS.modern.terraceSlab) || MATERIALS.common.quartzSlab || MATERIALS.common.stoneSlab,
      fenceType: (MATERIALS.modern && MATERIALS.modern.terraceRailing) || MATERIALS.common.glassPane || MATERIALS.common.glass,
      decorType: (MATERIALS.modern && MATERIALS.modern.terraceDecor) || MATERIALS.common.glowstone,
    };

    const mAdded = buildModernTerrace(mw, md, mYMin, modernMaterials);

    let mTopY = mYMin;
    for (const b of mAdded) {
      if (b.y > mTopY) mTopY = b.y;
    }

    const mNextContext = {
      ...context,
      roof: {
        style: 'modern_terrace',
        yMin: mYMin,
        topY: mTopY,
        materials: modernMaterials,
        footprint: { xMin: 0, xMax: mw - 1, zMin: 0, zMax: md - 1 },
        blocks: mAdded,
      },
    };

    return { blocks: [...blocks, ...mAdded], context: mNextContext };
  }

  const { width, depth } = context.boundary;
  const wallHeight = (context.walls && context.walls.wallHeight) != null
    ? context.walls.wallHeight
    : (context.boundary.height - 1);

  const style = pickRoofStyle(context.buildingType);

  const yMin = wallHeight + 1;
  const xMin = -1;
  const xMax = width;
  const zMin = -1;
  const zMax = depth;

  let added = [];
  let roofMaterials = {};

  if (style === 'gable') {
    // house：空心双坡屋顶，木构材料
    roofMaterials = { blockType: MATERIALS.common.planks, stairType: MATERIALS.common.oakStairs, slabType: MATERIALS.common.oakSlab }; // [H6] 原 planks/oak_stairs/oak_slab
    added = buildHollowGableRoof({ xMin, yMin, zMin, xMax, zMax, ...roofMaterials });
  } else if (style === 'hip') {
    // church：空心四坡屋顶，石构材料
    roofMaterials = { blockType: MATERIALS.common.stoneBricks, stairType: MATERIALS.common.stoneStairs, slabType: MATERIALS.common.stoneSlab }; // [H6] 原 stone_bricks/stone_stairs/stone_slab
    added = buildHollowHipRoof({ xMin, yMin, zMin, xMax, zMax, ...roofMaterials });
  } else {
    // castle：平顶 + 城垛（与 V1 相同，平顶无需空心化）
    roofMaterials = { blockType: MATERIALS.common.stone, slabType: MATERIALS.common.stoneSlab }; // [H6] 原 stone/stone_slab
    added = buildFlatRoof({
      xMin: 0, yMin, zMin: 0, xMax: width - 1, zMax: depth - 1,
      ...roofMaterials,
    });
    const merlons = buildCrenellations(width, depth, yMin + 1);
    added = added.concat(merlons);
  }

  let topY = yMin;
  for (const b of added) {
    if (b.y > topY) topY = b.y;
  }

  const nextContext = {
    ...context,
    roof: {
      style,
      yMin,
      topY,
      materials: roofMaterials,
      footprint: { xMin, xMax, zMin, zMax },
      blocks: added,
    },
  };

  return { blocks: [...blocks, ...added], context: nextContext };
}

/* =========================================================================
 * [P3-ARCH] modern 平顶露台屋顶（追加，不修改上方任何现有函数）
 *
 * 设计：
 *   - pickRoofStyleV2：在 pickRoofStyle 基础上增加 modern → 'modern_terrace'；
 *     其余类型完全委托给原 pickRoofStyle，保证 castle/church/house 行为不变。
 *   - buildModernTerrace：纯函数，生成露台地面（SLAB）+ 边缘栏杆（FENCE/GLASS）
 *     + 南侧中间 2 格入口缺口 + 四角装饰块。
 *
 * 调用方：buildRoofV2 顶部已对 buildingType==='modern' 做提前返回，
 *         直接调用 buildModernTerrace，不会落入 gable/hip/flat 分支。
 * ========================================================================= */

/**
 * pickRoofStyleV2 — 在 pickRoofStyle 基础上为 modern 增加 'modern_terrace'。
 *
 * 不修改原 pickRoofStyle：castle→flat, church→hip, 其他→gable 均原样保留；
 * 仅当 buildingType === 'modern' 时返回 'modern_terrace'。
 *
 * @param {string} buildingType
 * @returns {'gable'|'flat'|'hip'|'modern_terrace'}
 */
export function pickRoofStyleV2(buildingType) {
  const t = String(buildingType || '').toLowerCase();
  if (t === 'modern') return 'modern_terrace';
  return pickRoofStyle(t);
}

/**
 * buildModernTerrace — modern 平顶露台方块生成器（纯函数）。
 *
 * 布局：
 *   1. 露台地面（yMin）：SLAB 覆盖整个建筑 footprint（x:0..width-1, z:0..depth-1）。
 *   2. 露台栏杆（yMin+1）：沿四周边缘放置 FENCE/GLASS，
 *      南侧（z=depth-1）中间留 2 格宽缺口作为露台入口。
 *   3. 四角装饰（yMin+2）：若 materials.decorType 存在，在四角立柱顶放置装饰块。
 *
 * @param {number} width 建筑宽（x:0..width-1）
 * @param {number} depth 建筑深（z:0..depth-1）
 * @param {number} yMin 露台地面起始层（墙体顶部之上一格）
 * @param {{slabType:string, fenceType:string, decorType?:string}} materials
 * @returns {Array<{x:number,y:number,z:number,type:string}>}
 */
export function buildModernTerrace(width, depth, yMin, materials) {
  const out = [];
  const slabType = materials.slabType || 'stone_slab';
  const fenceType = materials.fenceType || 'oak_fence';
  const decorType = materials.decorType || null;

  // 1. 露台地面：yMin 层铺满 SLAB
  for (let x = 0; x < width; x++) {
    for (let z = 0; z < depth; z++) {
      out.push({ x, y: yMin, z, type: slabType, terraceFloor: true });
    }
  }

  // 2. 入口缺口：南侧（z=depth-1）中间 2 格宽
  //    entranceCenter = Math.floor(width / 2)，缺口覆盖 [ec-1, ec]
  const ec = Math.floor(width / 2);
  const entranceXs = new Set([ec - 1, ec].filter((v) => v >= 0 && v <= width - 1));

  // 2a. 北边缘（z=0）：全栏杆
  for (let x = 0; x < width; x++) {
    out.push({ x, y: yMin + 1, z: 0, type: fenceType, railing: true });
  }
  // 2b. 南边缘（z=depth-1）：跳过入口缺口
  for (let x = 0; x < width; x++) {
    if (entranceXs.has(x)) continue;
    out.push({ x, y: yMin + 1, z: depth - 1, type: fenceType, railing: true });
  }
  // 2c. 西边缘（x=0）：z:1..depth-2（角点已由南北覆盖，去重）
  for (let z = 1; z <= depth - 2; z++) {
    out.push({ x: 0, y: yMin + 1, z, type: fenceType, railing: true });
  }
  // 2d. 东边缘（x=width-1）：z:1..depth-2
  for (let z = 1; z <= depth - 2; z++) {
    out.push({ x: width - 1, y: yMin + 1, z, type: fenceType, railing: true });
  }

  // 3. 四角装饰（yMin+2）
  if (decorType) {
    const corners = [
      { x: 0, z: 0 },
      { x: width - 1, z: 0 },
      { x: 0, z: depth - 1 },
      { x: width - 1, z: depth - 1 },
    ];
    for (const c of corners) {
      out.push({ x: c.x, y: yMin + 2, z: c.z, type: decorType, terraceDecor: true });
    }
  }

  return out;
}
