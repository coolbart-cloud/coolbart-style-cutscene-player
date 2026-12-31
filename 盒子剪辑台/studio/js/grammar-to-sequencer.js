/**
 * grammar-to-sequencer.js — 规划驱动接入 V2 sequencer（阶段4 P2-2）
 *
 * 将 grammar 引擎的输出（trace/terminals）转换为 spatial-plan 格式，
 * 然后调用 V2 sequencer 的 7 阶段顺序构建管线生成建筑结构。
 *
 * 封装完整 V2 管线：
 *   grammarOutputToSpatialPlanV2_1 → buildWithSequencerV2
 *   → annotateDesignIntent → adaptForValidator
 *   → safeValidateAndFix → filterValidatorSupports → filterValidatorReport
 *
 * 纯外置模块，不修改 building-grammar.js / building-terminals.js。
 * server-grammar.mjs 在 useSequencer=true 时调用本模块。
 */

import { grammarOutputToSpatialPlanV2_1, buildWithSequencerV2, grammarOutputToSpatialPlanV3, buildWithSequencerV3 } from './building-sequencer.js?v=202612292140';
import { annotateDesignIntent, filterValidatorSupports, filterValidatorReportSemantic } from './structure-contract.js?v=202612292140';
import { adaptForValidator } from './sequencer-adapter.js?v=202612292140';
import { safeValidateAndFix } from './validator-guard.js?v=202612292140';
import { annotateLayerSemantics, buildValidatorProgramme } from './structural-semantics.js?v=202612292140';

/**
 * 用 V2 sequencer 管线构建建筑（替代 placeTerminals 旧路径）。
 *
 * @param {object} gen grammar 引擎 generate() 返回值（含 terminals/trace/warnings）
 * @param {object} params { ruleFile|buildingType, width, height, depth, seed }
 * @returns {Promise<{
 *   blocks: Array,
 *   report: object,
 *   seqResult: object,
 *   filterStats: object,
 *   spatialPlan: object,
 *   sanitized: object,
 *   timedOut: boolean,
 *   entranceAdded: boolean
 * }>}
 */
export async function grammarToSequencerBuild(gen, params) {
  const p = params || {};

  // 1. grammar 输出 → spatial-plan（V2.1 扩展房间标签）
  const spatialPlan = grammarOutputToSpatialPlanV2_1(gen, p);

  // 2. V2 sequencer 7 阶段构建
  const seqResult = buildWithSequencerV2(spatialPlan, { verbose: false });

  // 3. 结构契约：标注设计悬挑
  const annotatedDesign = annotateDesignIntent(seqResult.blocks, seqResult.context);
  const annotated = annotateLayerSemantics(annotatedDesign, seqResult.context);

  // 4. 适配 validator（字符串类型 → 数字 BlockType）
  const forValidation = adaptForValidator(annotated);

  // 5. P0-1：安全校验（清洗 + 超时 + 入口兜底）
  // 传入由 sequencer context 推导的 validator programme，让 checkStructuralSupport
  // 能按真实楼板层高计算 roofZoneY，不再回退到 bounds.ymax - 3 硬编码。
  const validatorProgramme = buildValidatorProgramme(seqResult.context);
  const validated = await safeValidateAndFix(forValidation, validatorProgramme);

  // 6. 过滤 validator 误加的石柱
  const filtered = filterValidatorSupports(annotated, validated.blocks);

  // 7. P0-1：降级地基层/屋顶层 structural_support 误报
  const reportFiltered = filterValidatorReportSemantic(validated.report, annotated);

  return {
    blocks: filtered.blocks,
    report: reportFiltered.report,
    seqResult,
    filterStats: {
      removedColumns: filtered.removedColumns,
      totalColumns: filtered.totalColumns,
      restoredOverwrites: filtered.restoredOverwrites,
    },
    spatialPlan,
    sanitized: validated.sanitized,
    timedOut: validated.timedOut,
    entranceAdded: validated.entranceAdded,
  };
}

/**
 * 用 V3 比例锚定 sequencer 管线构建建筑（追加版本，原 grammarToSequencerBuild 保留不动）。
 *
 * 与 V2 版本的区别：
 *   - grammarOutputToSpatialPlanV2_1 → grammarOutputToSpatialPlanV3（比例锚定空间规划）
 *   - buildWithSequencerV2 → buildWithSequencerV3（比例锚定结构构建）
 *
 * @param {object} gen grammar 引擎 generate() 返回值（含 terminals/trace/warnings）
 * @param {object} params { ruleFile|buildingType, width, height, depth, seed }
 * @returns {Promise<object>} 同 grammarToSequencerBuild 返回结构
 */
export async function grammarToSequencerBuildV3(gen, params) {
  const p = params || {};

  // 1. grammar 输出 → spatial-plan（V3 比例锚定）
  const spatialPlan = grammarOutputToSpatialPlanV3(gen, p);

  // 2. V3 sequencer 构建（比例锚定管线）
  const seqResult = buildWithSequencerV3(spatialPlan, { verbose: false });

  // 3. 结构契约：标注设计悬挑
  const annotatedDesign = annotateDesignIntent(seqResult.blocks, seqResult.context);
  const annotated = annotateLayerSemantics(annotatedDesign, seqResult.context);

  // 4. 适配 validator（字符串类型 → 数字 BlockType）
  const forValidation = adaptForValidator(annotated);

  // 5. 安全校验（清洗 + 超时 + 入口兜底）
  const validatorProgramme = buildValidatorProgramme(seqResult.context);
  const validated = await safeValidateAndFix(forValidation, validatorProgramme);

  // 6. 过滤 validator 误加的石柱
  const filtered = filterValidatorSupports(annotated, validated.blocks);

  // 7. 降级地基层/屋顶层 structural_support 误报
  const reportFiltered = filterValidatorReportSemantic(validated.report, annotated);

  return {
    blocks: filtered.blocks,
    report: reportFiltered.report,
    seqResult,
    filterStats: {
      removedColumns: filtered.removedColumns,
      totalColumns: filtered.totalColumns,
      restoredOverwrites: filtered.restoredOverwrites,
    },
    spatialPlan,
    sanitized: validated.sanitized,
    timedOut: validated.timedOut,
    entranceAdded: validated.entranceAdded,
  };
}

export default { grammarToSequencerBuild, grammarToSequencerBuildV3 };
