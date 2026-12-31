/**
 * interior-builder.js — 室内结构构造管线
 *
 * 串联完整构建流程，复用项目已有成熟模块：
 *   planInteriorSpace（空间规划）
 *     → buildWithSequencerV2（7 阶段结构：地基→墙→楼板→屋顶→门窗→室内→细部）
 *     → annotateDesignIntent（标注设计悬挑）
 *     → adaptForValidator（校验格式适配）
 *     → validateAndFix（校验修复）
 *     → filterValidatorSupports（过滤 validator 误加石柱）
 *     → furnishBuilding（放置家具，可选）
 *     → 再 validateAndFix + filterValidatorSupports（家具后仍合法）
 *
 * 纯 ESM 模块。方块格式统一为 { x, y, z, type }。
 */

import { planInteriorSpace } from './interior-planner.js?v=202612292140';
import { buildWithSequencerV2, buildWithSequencerV3 } from './building-sequencer.js?v=202612292140';
import { annotateDesignIntent, filterValidatorSupports, filterValidatorReportSemantic } from './structure-contract.js?v=202612292140';
import { adaptForValidator } from './sequencer-adapter.js?v=202612292140';
import { safeValidateAndFix } from './validator-guard.js?v=202612292140';
import { furnishBuilding } from './furniture-placer.js?v=202612292140';
import { furnishBuildingV2 } from './furniture-placer-v2.js?v=202612292140';
import { enhanceInterior } from './interior-designer.js?v=202612292140';
import { annotateLayerSemantics, buildValidatorProgramme } from './structural-semantics.js?v=202612292140';

const key = (x, y, z) => `${x},${y},${z}`;

/**
 * 构建完整室内结构。
 *
 * @param {object} opts
 * @param {string} [opts.buildingType='house']
 * @param {number} [opts.width=12]
 * @param {number} [opts.depth=10]
 * @param {number} [opts.seed=0]
 * @param {string} [opts.description='']
 * @param {boolean} [opts.furnish=true] 是否放置家具
 * @returns {object} { ok, blocks, blockCount, programme, rooms, stats, validation, furnishStats }
 */
export async function buildInteriorStructure({
  buildingType = 'house',
  width = 12,
  depth = 10,
  seed = 0,
  description = '',
  furnish = true,
  maxFloors = 2,
  style = null,
  useV2Furniture = true,
} = {}) {
  // 1. 空间规划
  const programme = planInteriorSpace({ buildingType, width, depth, seed, description, maxFloors });

  // 2. 7 阶段结构构建
  const seq = buildWithSequencerV2(programme, { verbose: false });
  let blocks = seq.blocks;

  // 2.5 由 sequencer context 推导 validator programme：
  //   planInteriorSpace 返回的是 spatialPlan（顶层无 floors[] 数组），
  //   不能直接作为 validator programme；改用 buildValidatorProgramme(seq.context)
  //   得到 { type, floors: [{y_base, height}] }，让 checkStructuralSupport
  //   按真实楼板层高计算 roofZoneY，不再回退到 bounds.ymax - 3 硬编码。
  const validatorProgramme = buildValidatorProgramme(seq.context);

  // 3. 标注设计悬挑
  const annotatedDesign = annotateDesignIntent(blocks, seq.context);
  const annotated = annotateLayerSemantics(annotatedDesign, seq.context);

  // 4. 校验格式适配
  const forValidation = adaptForValidator(annotated);

  // 5. 校验修复（P0-1：safeValidateAndFix = 清洗 + 超时保护 + 入口兜底）
  const validated = await safeValidateAndFix(forValidation, validatorProgramme);

  // 6. 过滤 validator 误加的石柱（保留设计悬挑）
  const filtered = filterValidatorSupports(annotated, validated.blocks);
  blocks = filtered.blocks;

  // 6.1 降级地基层/屋顶层的 structural_support 误报（P0-1）
  const reportFiltered = filterValidatorReportSemantic(validated.report, annotated);

  // 6.5 室内设计强化：添加横梁/墙裙/顶角线/隔断/地板材质等结构元素
  const designed = enhanceInterior(blocks, programme);
  blocks = designed.blocks;
  const designStats = designed.designStats;

  // 记录结构阶段的方块坐标，用于后续精确识别「真正新增」的家具方块
  const baseSet = new Set(blocks.map((b) => key(b.x, b.y, b.z)));

  // 7. 家具放置
  let rawFurniture = [];
  let furnishStats = null;
  if (furnish) {
    // === v2 家具路径（优先）：直接使用 programme.rooms，不 flood-fill ===
    let furnished = null;
    let v2Error = null;
    if (useV2Furniture) {
      try {
        furnished = furnishBuildingV2(blocks, {
          trace: null,
          buildingType,
          programme,
          style,
          seed,
          furnish: true,
        });
      } catch (e) {
        v2Error = e;
      }
    }
    // v2 失败或未启用 → 回退到现有 v1 路径
    if (!furnished) {
      furnished = furnishBuilding(blocks, {
        trace: null,
        buildingType,
        intentRooms: programme.rooms,
        furnish: true,
      });
    }
    rawFurniture = furnished.furnitureBlocks || [];
    blocks = furnished.blocks;

    // 8. 家具放置后再校验一次，确保仍合法（P0-1：使用 safeValidateAndFix）
    //    家具只追加非承重方块，结构层高语义不变，沿用结构阶段的 validatorProgramme
    const forValidation2 = adaptForValidator(blocks);
    const validated2 = await safeValidateAndFix(forValidation2, validatorProgramme);
    // 二次过滤：以「含家具的方块」为真值，去掉 validator 误加石柱
    const filtered2 = filterValidatorSupports(blocks, validated2.blocks);
    blocks = filtered2.blocks;

    const placedCount = (furnished.placedSummary || [])
      .reduce((s, p) => s + (p.placed || 0), 0);

    // 精确统计最终 blocks 中真正存在的家具方块（坐标命中最终集合，且非结构方块）
    const finalSet = new Set(blocks.map((b) => key(b.x, b.y, b.z)));
    const furnitureInFinal = rawFurniture.filter(
      (fb) => finalSet.has(key(fb.x, fb.y, fb.z)) && !baseSet.has(key(fb.x, fb.y, fb.z)),
    );

    furnishStats = {
      placedFurnitureCount: placedCount,
      furnitureBlockCount: furnitureInFinal.length,
      roomsDetected: (furnished.rooms || []).length,
      warnings: furnished.warnings || [],
      furnisher: furnished.designStats ? 'v2' : 'v1',
      v2Stats: furnished.designStats || null,
    };
  }

  // 9. 统计各类型方块数量
  const blockTypeCount = {};
  for (const b of blocks) {
    blockTypeCount[b.type] = (blockTypeCount[b.type] || 0) + 1;
  }

  const report = reportFiltered.report || {};
  return {
    ok: true,
    blocks,
    blockCount: blocks.length,
    programme,
    rooms: programme.rooms,
    stats: {
      stageStats: seq.stageStats,
      blockTypeCount,
    },
    validation: {
      issues: report.issues || [],
      warnings: report.warnings || [],
      air_ratio: report.air_ratio,
      connectivity: report.connectivity,
      rounds_used: report.rounds_used,
    },
    furnishStats,
    designStats,
  };
}

/**
 * 构建完整室内结构（V3 比例锚定版本）。
 *
 * 与 V2 版本的区别：
 *   - planInteriorSpace 传入 floorHeight: 11（门高8 → 层高11 的比例锚定推导）
 *   - buildWithSequencerV2 → buildWithSequencerV3（比例锚定结构构建）
 *
 * @param {object} opts
 * @param {string} [opts.buildingType='house']
 * @param {number} [opts.width=12]
 * @param {number} [opts.depth=10]
 * @param {number} [opts.seed=0]
 * @param {string} [opts.description='']
 * @param {boolean} [opts.furnish=true] 是否放置家具
 * @returns {object} 同 buildInteriorStructure 返回结构
 */
export async function buildInteriorStructureV3({
  buildingType = 'house',
  width = 12,
  depth = 10,
  seed = 0,
  description = '',
  furnish = true,
  maxFloors = 2,
  style = null,
  useV2Furniture = true,
} = {}) {
  // 1. 空间规划（V3：传入 floorHeight=11，门高8 的比例锚定层高）
  const programme = planInteriorSpace({ buildingType, width, depth, seed, description, maxFloors, floorHeight: 11 });

  // 2. V3 比例锚定结构构建
  const seq = buildWithSequencerV3(programme, { verbose: false });
  let blocks = seq.blocks;

  const validatorProgramme = buildValidatorProgramme(seq.context);

  // 3. 标注设计悬挑
  const annotatedDesign = annotateDesignIntent(blocks, seq.context);
  const annotated = annotateLayerSemantics(annotatedDesign, seq.context);

  // 4. 校验格式适配
  const forValidation = adaptForValidator(annotated);

  // 5. 校验修复
  const validated = await safeValidateAndFix(forValidation, validatorProgramme);

  // 6. 过滤 validator 误加的石柱
  const filtered = filterValidatorSupports(annotated, validated.blocks);
  blocks = filtered.blocks;

  const reportFiltered = filterValidatorReportSemantic(validated.report, annotated);

  // 6.5 室内设计强化
  const designed = enhanceInterior(blocks, programme);
  blocks = designed.blocks;
  const designStats = designed.designStats;

  const baseSet = new Set(blocks.map((b) => key(b.x, b.y, b.z)));

  // 7. 家具放置
  let rawFurniture = [];
  let furnishStats = null;
  if (furnish) {
    let furnished = null;
    let v2Error = null;
    if (useV2Furniture) {
      try {
        furnished = furnishBuildingV2(blocks, {
          trace: null,
          buildingType,
          programme,
          style,
          seed,
          furnish: true,
        });
      } catch (e) {
        v2Error = e;
      }
    }
    if (!furnished) {
      furnished = furnishBuilding(blocks, {
        trace: null,
        buildingType,
        intentRooms: programme.rooms,
        furnish: true,
      });
    }
    rawFurniture = furnished.furnitureBlocks || [];
    blocks = furnished.blocks;

    const forValidation2 = adaptForValidator(blocks);
    const validated2 = await safeValidateAndFix(forValidation2, validatorProgramme);
    const filtered2 = filterValidatorSupports(blocks, validated2.blocks);
    blocks = filtered2.blocks;

    const placedCount = (furnished.placedSummary || [])
      .reduce((s, p) => s + (p.placed || 0), 0);

    const finalSet = new Set(blocks.map((b) => key(b.x, b.y, b.z)));
    const furnitureInFinal = rawFurniture.filter(
      (fb) => finalSet.has(key(fb.x, fb.y, fb.z)) && !baseSet.has(key(fb.x, fb.y, fb.z)),
    );

    furnishStats = {
      placedFurnitureCount: placedCount,
      furnitureBlockCount: furnitureInFinal.length,
      roomsDetected: (furnished.rooms || []).length,
      warnings: furnished.warnings || [],
      furnisher: furnished.designStats ? 'v2' : 'v1',
      v2Stats: furnished.designStats || null,
    };
  }

  // 9. 统计各类型方块数量
  const blockTypeCount = {};
  for (const b of blocks) {
    blockTypeCount[b.type] = (blockTypeCount[b.type] || 0) + 1;
  }

  const report = reportFiltered.report || {};
  return {
    ok: true,
    blocks,
    blockCount: blocks.length,
    programme,
    rooms: programme.rooms,
    stats: {
      stageStats: seq.stageStats,
      blockTypeCount,
    },
    validation: {
      issues: report.issues || [],
      warnings: report.warnings || [],
      air_ratio: report.air_ratio,
      connectivity: report.connectivity,
      rounds_used: report.rounds_used,
    },
    furnishStats,
    designStats,
  };
}

export default { buildInteriorStructure, buildInteriorStructureV3 };
