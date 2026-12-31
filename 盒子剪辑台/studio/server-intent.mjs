/**
 * server-intent.mjs — 一句话意图驱动建筑生成 API
 *
 * POST /api/intent-build
 * 请求体: { description, worldState?, seed? }
 *   description : 一句话自然语言描述（必填）
 *   worldState  : 世界状态对象（可选，透传给 L1 情景判定）
 *   seed        : 可选整数随机种子
 *
 * 全流程串联：
 *   L0 parseIntent        (description + LLM)      → intent
 *   L1 computeScenario    (intent + worldState)    → scenario
 *   L2 mapIntentToParams  (intent + mapping表)     → params
 *   规则引擎管线           (params.ruleFile)        → blocks
 *
 * 说明：sendJSON / readBody / getRules 未从 server.mjs 导出，本模块自带同名内部工具。
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createBox } from './js/building-box.js?v=202612292140';
import { loadRules, generate } from './js/building-grammar.js?v=202612292140';
import { placeTerminals } from './js/building-terminals.js?v=202612292140';
import { buildWithSequencer, grammarOutputToSpatialPlan } from './js/building-sequencer.js?v=202612292140';
import { validateAndFix } from './js/building-validator.js?v=202612292140';
import { parseIntent } from './js/building-intent.js?v=202612292140';
import { computeScenario } from './js/building-scenario.js?v=202612292140';
import { loadMappingData, mapIntentToParams } from './js/building-mapper.js?v=202612292140';
import { furnishBuilding } from './js/furniture-placer.js?v=202612292140';
// === P1-1 追加 import：V2 家具陈设（只做加法） ===
import { furnishBuildingV2 } from './js/furniture-placer-v2.js?v=202612292140';
import { adaptForValidator } from './js/sequencer-adapter.js?v=202612292140';
// === P0-1 校验器守卫追加 import（只做加法） ===
import { safeValidateAndFix } from './js/validator-guard.js?v=202612292140';
import { filterValidatorReport } from './js/structure-contract.js?v=202612292140';
// === P0-2 响应清洗追加 import（只做加法） ===
import { cleanBlocks } from './js/response-cleaner.js?v=202612292140';
// === V2 管线追加 import（只做加法，不修改上方任何现有 import） ===
import { buildWithSequencerV2, grammarOutputToSpatialPlanV2 } from './js/building-sequencer.js?v=202612292140'; // @deprecated 悬空import：grammarOutputToSpatialPlanV2 未使用（buildWithSequencerV2 仍被 :416/:516 使用）
// === V2.1 扩展房间标签（只做加法：追加 import） ===
import { grammarOutputToSpatialPlanV2_1 } from './js/building-sequencer.js?v=202612292140';
// === V3 比例锚定管线追加 import（只做加法） ===
import { buildWithSequencerV3, grammarOutputToSpatialPlanV3 } from './js/building-sequencer.js?v=202612292140';
import { annotateDesignIntent, filterValidatorSupports, filterValidatorReportSemantic } from './js/structure-contract.js?v=202612292140';
// === P4 programme 语义层追加 import（只做加法） ===
import { buildValidatorProgramme, annotateLayerSemantics } from './js/structural-semantics.js?v=202612292140';

const HERE = dirname(fileURLToPath(import.meta.url));

/* ================ 内部工具 ================ */

/** 从 req 流式读取 JSON body */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

/** 发送 JSON 响应 */
function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

/* ================ 规则表缓存 ================ */

const ruleCache = new Map();

/** 加载（并缓存）指定规则表 JSON 对象 */
function getRules(type) {
  if (!ruleCache.has(type)) {
    const p = join(HERE, 'data', 'rules', `${type}.json`);
    ruleCache.set(type, JSON.parse(readFileSync(p, 'utf8')));
  }
  return ruleCache.get(type);
}

/**
 * 旧 placeTerminals 路径兜底：从方块包围盒动态构造最小 validator programme。
 * 禁止 ymax-N 硬编码；层高直接由方块真实 ymin/ymax 推导。
 * @param {Array} blocks
 * @param {string} buildingType
 * @returns {{type: string, floors: Array<{y_base:number, height:number}>}}
 */
function buildFallbackProgramme(blocks, buildingType) {
  let ymin = Infinity, ymax = -Infinity;
  if (Array.isArray(blocks)) {
    for (const b of blocks) {
      if (b && b.y < ymin) ymin = b.y;
      if (b && b.y > ymax) ymax = b.y;
    }
  }
  if (!Number.isFinite(ymin)) { ymin = 0; ymax = 0; }
  return {
    type: buildingType,
    floors: [{ y_base: ymin, height: ymax - ymin }],
  };
}

/* ================ 主 handler ================ */

/**
 * 一句话意图驱动建筑生成（默认端点，V2 管线）。
 *
 * @deprecated 此函数的旧 V1 实现已迁移至 handleIntentBuildV1。
 *             当前默认端点内部委托 handleIntentBuildV2（V2 顺序构建管线）。
 *             如需使用旧 V1 管线，请调用 /api/intent-build-v1。
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {function} getLLMClient 返回 LLM 客户端类（非实例）的注入函数
 * @param {string} llmModel LLM 模型名
 */
export function handleIntentBuild(req, res, getLLMClient, llmModel) {
  // 默认端点委托 V2 管线（V2 设为默认，旧 V1 保留在 handleIntentBuildV1）
  return handleIntentBuildV2(req, res, getLLMClient, llmModel);
}

/* ================ V1 旧管线端点（保留，标 @deprecated） ================ */

/**
 * POST /api/intent-build-v1
 * 旧版一句话意图驱动建筑生成（V1 顺序构建管线，placeTerminals 路径）。
 *
 * @deprecated 过期：被 handleIntentBuildV2 替代，仅作对比/回退参考，
 *             将于未来版本移除。默认端点 /api/intent-build 已切换至 V2 管线。
 *
 * 请求体: { description, worldState?, seed?, furnish? }
 * 全流程：L0 parseIntent → L1 computeScenario → L2 mapIntentToParams
 *        → 规则引擎 → placeTerminals（V1）→ validateAndFix → furnish
 */
export function handleIntentBuildV1(req, res, getLLMClient, llmModel) {
  return (async () => {
    // 1. 读取请求体
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJSON(res, 400, { error: 'invalid json' });
    }

    const { description, worldState, seed, furnish } = body || {};
    const doFurnish = furnish !== false; // 默认开启家具陈设

    // description 必填
    if (!description || typeof description !== 'string' || !description.trim()) {
      return sendJSON(res, 400, { error: 'description required' });
    }

    // 2. 获取 LLM 客户端（返回的是类，非实例）
    let Client;
    try {
      Client = await getLLMClient();
    } catch (e) {
      return sendJSON(res, 503, { error: 'LLM不可用: ' + e.message });
    }
    if (!Client) {
      return sendJSON(res, 503, { error: 'LLM不可用，请配置API Key' });
    }

    // 3. L0 意图解析（parseIntent 内部自带最多3次重试）
    let intent;
    let intentSource = 'llm';
    try {
      const parsed = await parseIntent(description.trim(), new Client(), { model: llmModel, enableFallback: true }); // [H10] LLM失败时走本地兜底，避免502
      intent = parsed.intent;
      if (parsed.fallback === true) intentSource = 'local-rule';
    } catch (e) {
      console.error('[intent-build] parseIntent failed:', e.message);
      return sendJSON(res, 502, { error: '意图解析失败: ' + e.message });
    }

    // 4. L1 情景判定（纯算法，不依赖LLM）
    const scenario = computeScenario(intent, worldState || {});

    // 5. L2 参数映射
    let mapping;
    try {
      mapping = await loadMappingData();
    } catch (e) {
      return sendJSON(res, 500, { error: '映射表加载失败: ' + e.message });
    }

    // 6. 单次生成：给定 seed，跑完整规则引擎管线，返回结果对象
    // @deprecated 过期：placeTerminals 旧路径，仅 V1 端点使用
    const runOnce = async (useSeed) => {
      const p = mapIntentToParams(intent, mapping, useSeed ? { seed: useSeed } : {});
      const rulesJSON = getRules(p.ruleFile);
      const engine = loadRules(rulesJSON);
      const startBox = createBox(0, 0, 0, p.width, p.height, p.depth, p.ruleFile);
      const gen = generate(engine, startBox, p.ruleFile, { seed: p.seed });
      const blocks = placeTerminals(gen.terminals);
      // P0-1：使用 safeValidateAndFix（清洗 + 超时 + 入口兜底）
      // 旧 placeTerminals 路径无 sequencer context，用方块包围盒动态构造 programme
      const validatorProgramme = buildFallbackProgramme(blocks, intent.type || p.ruleFile);
      const result = await safeValidateAndFix(blocks, validatorProgramme);

      // 6.5 家具陈设（纯算法，不调用LLM）
      let furnishResult = null;
      let finalBlocks = result.blocks;
      let finalReport = result.report;
      if (doFurnish) {
        furnishResult = furnishBuilding(result.blocks, {
          trace: gen.trace,
          buildingType: intent.type,
          intentRooms: intent.rooms,
          explicitFurniture: intent.furniture,
          furnish: true,
        });
        // 家具放置后重新校验（确保家具不阻挡通道）；
        // 家具只追加非承重方块，结构层高不变，沿用结构阶段的 validatorProgramme
        const recheck = await safeValidateAndFix(furnishResult.blocks, validatorProgramme);
        finalBlocks = recheck.blocks;
        finalReport = recheck.report;
      }

      return { params: p, finalBlocks, report: finalReport, gen, furnishResult };
    };

    // 6.6 sequencer 路径：用 7 阶段顺序构建管线替代 placeTerminals
    //     （保留 runOnce 旧路径不动，此为新增函数）
    // @deprecated 过期：V1 sequencer 路径（buildWithSequencer），仅 V1 端点使用。
    //             V2 端点使用 buildWithSequencerV2（见 handleIntentBuildV2）。
    const runOnceWithSequencer = async (useSeed) => {
      const p = mapIntentToParams(intent, mapping, useSeed ? { seed: useSeed } : {});
      const rulesJSON = getRules(p.ruleFile);
      const engine = loadRules(rulesJSON);
      const startBox = createBox(0, 0, 0, p.width, p.height, p.depth, p.ruleFile);
      const gen = generate(engine, startBox, p.ruleFile, { seed: p.seed });
      // 用顺序构建管线替代 placeTerminals
      const spatialPlan = grammarOutputToSpatialPlan(gen, p);
      const seqResult = buildWithSequencer(spatialPlan, { verbose: false });
      const blocks = seqResult.blocks;
      // 转换为数字类型以兼容validator（sequencer输出字符串，validator期望数字BlockType）
      const blocksForValidation = adaptForValidator(blocks);
      // P0-1：使用 safeValidateAndFix；传入 sequencer context 推导的 validator programme
      const validatorProgramme = buildValidatorProgramme(seqResult.context);
      const result = await safeValidateAndFix(blocksForValidation, validatorProgramme);

      // 6.7 家具陈设（与 runOnce 保持一致）
      let furnishResult = null;
      let finalBlocks = result.blocks;
      let finalReport = result.report;
      if (doFurnish) {
        furnishResult = furnishBuilding(result.blocks, {
          trace: gen.trace,
          buildingType: intent.type,
          intentRooms: intent.rooms,
          explicitFurniture: intent.furniture,
          furnish: true,
        });
        // 家具后校验沿用结构阶段的 validatorProgramme
        const recheck = await safeValidateAndFix(furnishResult.blocks, validatorProgramme);
        finalBlocks = recheck.blocks;
        finalReport = recheck.report;
      }

      return { params: p, finalBlocks, report: finalReport, gen, furnishResult, seqResult };
    };

    // 7. 连通性重试：某些随机种子会生成"无入口"建筑（外墙无洞口、programme无门）。
    //    这是规则引擎+校验器的已知随机性问题，不在核心算法文件内修改；
    //    这里在 server-intent 层做加法：最多尝试 3 次，首次连通即返回。
    let attempt;
    const MAX_ATTEMPTS = 3;
    let lastErr = null;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      try {
        attempt = await runOnceWithSequencer(seed);
        const connected = attempt.report?.connectivity?.all_rooms_reachable === true;
        if (connected) break;
        console.warn(`[intent-build] attempt ${i + 1}/${MAX_ATTEMPTS} connectivity failed (seed=${attempt.params.seed}), retrying...`);
      } catch (e) {
        lastErr = e;
        console.error(`[intent-build] attempt ${i + 1}/${MAX_ATTEMPTS} error:`, e.message);
      }
    }

    if (!attempt) {
      return sendJSON(res, 500, { error: '生成失败: ' + (lastErr?.message || 'unknown') });
    }

    const { params: p, finalBlocks, report, gen, furnishResult, seqResult } = attempt;
    return sendJSON(res, 200, {
      ok: true,
      intent,
      intentSource,
      scenario,
      params: {
        ruleFile: p.ruleFile,
        width: p.width,
        depth: p.depth,
        height: p.height,
        seed: p.seed,
        materialOverrides: p.materialOverrides,
        terminalHints: p.terminalHints,
        styleCard: p.styleCard,
      },
      blocks: cleanBlocks(finalBlocks),
      blockCount: finalBlocks.length,
      sequencer: {
        enabled: true,
        stageStats: seqResult?.stageStats || [],
        stageCount: seqResult?.stageStats?.length || 0,
      },
      validation: {
        issues: report.issues,
        warnings: report.warnings,
        air_ratio: report.air_ratio,
        connectivity: report.connectivity,
        rounds_used: report.rounds_used,
        stats: {
          airRatio: report.air_ratio,
          solidCount: finalBlocks.length,
          roundsUsed: report.rounds_used,
          unresolved: report.unresolved,
        },
      },
      furniture: furnishResult ? {
        enabled: true,
        rooms: furnishResult.rooms.map(r => ({ type: r.type, x1: r.x1, z1: r.z1, x2: r.x2, z2: r.z2 })),
        furnitureBlockCount: furnishResult.furnitureBlocks.length,
        placedSummary: furnishResult.placedSummary,
        warnings: furnishResult.warnings,
      } : { enabled: false },
      grammarWarnings: gen.warnings,
    });
  })();
}

/* ================ 新增：sequencer 直接构建端点 ================ */

/**
 * POST /api/sequencer-build
 * 不经过 LLM，直接接受空间规划参数，用 7 阶段顺序构建管线生成建筑。
 *
 * 请求体：
 *   {
 *     buildingType: "house",   // 可选，默认 "house"
 *     width: 10, depth: 8, height: 6,  // 边界尺寸
 *     seed: 42,                // 可选
 *     rooms: []                // 可选，自定义房间数组 [{x,y,z,dx,dy,dz,type,label}]
 *   }
 *
 * 响应：{ ok, blocks, blockCount, stageStats, validation }
 */
export function handleSequencerBuild(req, res) {
  return (async () => {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJSON(res, 400, { error: 'invalid json' });
    }

    const buildingType = body.buildingType || 'house';
    const width = Number(body.width) || 10;
    const depth = Number(body.depth) || 8;
    const height = Number(body.height) || 6;
    const seed = Number(body.seed) || 0;
    const rooms = Array.isArray(body.rooms) ? body.rooms : [];

    // 构造 spatialPlan
    const spatialPlan = {
      rooms,
      boundary: { width, height, depth },
      buildingType,
      seed,
    };

    // 调用 7 阶段顺序构建管线
    let seqResult;
    try {
      seqResult = buildWithSequencer(spatialPlan, { verbose: false });
    } catch (e) {
      console.error('[sequencer-build] build failed:', e.message);
      return sendJSON(res, 500, { error: 'sequencer构建失败: ' + e.message });
    }

    // 校验修复（P0-1：safeValidateAndFix = 清洗 + 超时 + 入口兜底）
    // 传入 sequencer context 推导的 validator programme，让 roofZoneY 按真实层高计算
    const blocksForValidation = adaptForValidator(seqResult.blocks);
    const validatorProgramme = buildValidatorProgramme(seqResult.context);
    const validation = await safeValidateAndFix(blocksForValidation, validatorProgramme);

    // 统计各类型方块数量
    const typeCount = {};
    for (const b of validation.blocks) {
      typeCount[b.type] = (typeCount[b.type] || 0) + 1;
    }

    return sendJSON(res, 200, {
      ok: true,
      blocks: cleanBlocks(validation.blocks),
      blockCount: validation.blocks.length,
      stageStats: seqResult.stageStats,
      stageCount: seqResult.stageStats.length,
      blockTypeCount: typeCount,
      validation: {
        issues: validation.report.issues,
        warnings: validation.report.warnings,
        air_ratio: validation.report.air_ratio,
        connectivity: validation.report.connectivity,
        rounds_used: validation.report.rounds_used,
      },
      params: { buildingType, width, depth, height, seed, roomsProvided: rooms.length },
    });
  })();
}

export default { handleIntentBuild, handleIntentBuildV1, handleSequencerBuild };

/* ================================================================
 * V2 管线端点（追加，不修改上方任何现有函数/端点）
 * ================================================================ */

/**
 * POST /api/sequencer-build-v2
 * 与 /api/sequencer-build 相同的入参，但走 V2 管线：
 *   buildWithSequencerV2 → annotateDesignIntent → adaptForValidator
 *   → validateAndFix → filterValidatorSupports
 *
 * 请求体与 /api/sequencer-build 一致：
 *   { buildingType, width, depth, height, seed, rooms }
 *   rooms 可选；直连端点不经 grammar，房间需由请求体传入（建议先经 grammar-generate
 *   拿到 trace 后构造）。rooms 为空时 V2 阶段自动回退到旧逻辑，保证可用。
 *
 * 响应在旧端点基础上附加 filterStats: { removedColumns, totalColumns, restoredOverwrites }。
 */
export function handleSequencerBuildV2(req, res) {
  return (async () => {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJSON(res, 400, { error: 'invalid json' });
    }

    const buildingType = body.buildingType || 'house';
    const width = Number(body.width) || 10;
    const depth = Number(body.depth) || 8;
    const height = Number(body.height) || 6;
    const seed = Number(body.seed) || 0;
    const rooms = Array.isArray(body.rooms) ? body.rooms : [];

    const spatialPlan = {
      rooms,
      boundary: { width, height, depth },
      buildingType,
      seed,
    };

    let seqResult;
    try {
      seqResult = buildWithSequencerV2(spatialPlan, { verbose: false });
    } catch (e) {
      console.error('[sequencer-build-v2] build failed:', e.message);
      return sendJSON(res, 500, { error: 'sequencer V2构建失败: ' + e.message });
    }

    // 结构契约：标注设计悬挑 → 层语义标注 → 适配 validator → 校验修复（P0-1 safeValidateAndFix）→ 过滤误加石柱
    const annotatedDesign = annotateDesignIntent(seqResult.blocks, seqResult.context);
    const annotated = annotateLayerSemantics(annotatedDesign, seqResult.context);
    const blocksForValidation = adaptForValidator(annotated);
    // 传入 sequencer context 推导的 validator programme，让 roofZoneY 按真实层高计算
    const validatorProgramme = buildValidatorProgramme(seqResult.context);
    const result = await safeValidateAndFix(blocksForValidation, validatorProgramme);
    const filtered = filterValidatorSupports(annotated, result.blocks);
    // 阶段3：用语义过滤替代旧版 y 坐标降级
    const reportFiltered = filterValidatorReportSemantic(result.report, annotated);
    const finalBlocks = filtered.blocks;

    const typeCount = {};
    for (const b of finalBlocks) {
      typeCount[b.type] = (typeCount[b.type] || 0) + 1;
    }

    return sendJSON(res, 200, {
      ok: true,
      blocks: cleanBlocks(finalBlocks),
      blockCount: finalBlocks.length,
      stageStats: seqResult.stageStats,
      stageCount: seqResult.stageStats.length,
      blockTypeCount: typeCount,
      filterStats: {
        removedColumns: filtered.removedColumns,
        totalColumns: filtered.totalColumns,
        restoredOverwrites: filtered.restoredOverwrites,
      },
      validation: {
        issues: reportFiltered.report.issues,
        warnings: reportFiltered.report.warnings,
        air_ratio: reportFiltered.report.air_ratio,
        connectivity: reportFiltered.report.connectivity,
        rounds_used: reportFiltered.report.rounds_used,
      },
      params: { buildingType, width, depth, height, seed, roomsProvided: rooms.length },
    });
  })();
}

/**
 * POST /api/intent-build-v2
 * 与 /api/intent-build 相同的入参，但内部重试循环使用 V2 管线。
 * 旧 /api/intent-build 完全保留不动，本函数为追加版本。
 */
export function handleIntentBuildV2(req, res, getLLMClient, llmModel) {
  return (async () => {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJSON(res, 400, { error: 'invalid json' });
    }

    const { description, worldState, seed, furnish } = body || {};
    const doFurnish = furnish !== false;

    if (!description || typeof description !== 'string' || !description.trim()) {
      return sendJSON(res, 400, { error: 'description required' });
    }

    let Client;
    try {
      Client = await getLLMClient();
    } catch (e) {
      return sendJSON(res, 503, { error: 'LLM不可用: ' + e.message });
    }
    if (!Client) {
      return sendJSON(res, 503, { error: 'LLM不可用，请配置API Key' });
    }

    let intent;
    let intentSource = 'llm';
    try {
      const parsed = await parseIntent(description.trim(), new Client(), { model: llmModel, enableFallback: true }); // [H10] LLM失败时走本地兜底，避免502
      intent = parsed.intent;
      if (parsed.fallback === true) intentSource = 'local-rule';
    } catch (e) {
      console.error('[intent-build-v2] parseIntent failed:', e.message);
      return sendJSON(res, 502, { error: '意图解析失败: ' + e.message });
    }

    const scenario = computeScenario(intent, worldState || {});

    let mapping;
    try {
      mapping = await loadMappingData();
    } catch (e) {
      return sendJSON(res, 500, { error: '映射表加载失败: ' + e.message });
    }

    // V2 单次生成：grammar → spatial-plan V2 → sequencer V2 → structure-contract → validator（P0-1 异步超时校验）
    const runOnceWithSequencerV2 = async (useSeed) => {
      const p = mapIntentToParams(intent, mapping, useSeed ? { seed: useSeed } : {});
      const rulesJSON = getRules(p.ruleFile);
      const engine = loadRules(rulesJSON);
      const startBox = createBox(0, 0, 0, p.width, p.height, p.depth, p.ruleFile);
      const gen = generate(engine, startBox, p.ruleFile, { seed: p.seed });
      // V2：从 trace 提取房间的空间规划 + V2 顺序构建管线
      // V2.1：使用扩展房间标签（支持 castle/tower/church/modern）
      const spatialPlan = grammarOutputToSpatialPlanV2_1(gen, p);
      const seqResult = buildWithSequencerV2(spatialPlan, { verbose: false });
      // 结构契约：标注设计悬挑 → 层语义标注 → 适配 → 校验（P0-1 safeValidateAndFix）→ 过滤误加石柱
      const annotatedDesign = annotateDesignIntent(seqResult.blocks, seqResult.context);
      const annotated = annotateLayerSemantics(annotatedDesign, seqResult.context);
      const blocksForValidation = adaptForValidator(annotated);
      // 传入 sequencer context 推导的 validator programme，让 roofZoneY 按真实层高计算
      const validatorProgramme = buildValidatorProgramme(seqResult.context);
      const validated = await safeValidateAndFix(blocksForValidation, validatorProgramme);
      const filtered = filterValidatorSupports(annotated, validated.blocks);
      // 阶段3：用语义过滤替代旧版 y 坐标降级（地基/屋檐/楼梯/装饰整体移除，屋顶6格，墙体3格）
      const reportFiltered = filterValidatorReportSemantic(validated.report, annotated);
      const baseBlocks = filtered.blocks;
      const filterStats = {
        removedColumns: filtered.removedColumns,
        totalColumns: filtered.totalColumns,
        restoredOverwrites: filtered.restoredOverwrites,
      };

      // 家具陈设（P1-1：V2 优先，V1 回退）
      let furnishResult = null;
      let finalBlocks = baseBlocks;
      let finalReport = reportFiltered.report;
      let furnishStats = null;
      if (doFurnish) {
        // P1-1：优先使用 V2 家具（直接用 spatialPlan.rooms，不 flood-fill）
        let furnished = null;
        let v2Error = null;
        try {
          furnished = furnishBuildingV2(baseBlocks, {
            buildingType: intent.type,
            programme: spatialPlan,
            style: null,
            seed: p.seed,
            furnish: true,
          });
        } catch (e) {
          v2Error = e;
          console.warn('[intent-build-v2] V2家具失败，回退V1:', e.message);
        }
        // V2 失败或未放置家具 → 回退到 V1
        if (!furnished || (furnished.furnitureBlocks || []).length === 0) {
          furnished = furnishBuilding(baseBlocks, {
            trace: gen.trace,
            buildingType: intent.type,
            intentRooms: intent.rooms,
            explicitFurniture: intent.furniture,
            furnish: true,
          });
        }
        furnishResult = furnished;

        // P1-1：统一 furnishStats 结构（与室内模式一致）
        const placedCount = (furnished.placedSummary || []).reduce((s, p) => s + (p.placed || 0), 0);
        furnishStats = {
          placedFurnitureCount: placedCount,
          furnitureBlockCount: (furnished.furnitureBlocks || []).length,
          roomsDetected: (furnished.rooms || []).length,
          warnings: furnished.warnings || [],
          furnisher: furnished.designStats ? 'v2' : 'v1',
          v2Stats: furnished.designStats || null,
          v2Error: v2Error ? v2Error.message : null,
        };

        // P0-1：家具后校验使用 safeValidateAndFix；沿用结构阶段的 validatorProgramme
        const recheck = await safeValidateAndFix(furnished.blocks, validatorProgramme);
        finalBlocks = recheck.blocks;
        // 追加：家具后重新标注层语义——家具新增的方块（如 y=7 墙顶层的家具）需要 layer 标签才能正确过滤
        const reAnnotated = annotateLayerSemantics(furnished.blocks, seqResult.context);
        // 阶段3：家具后校验用语义过滤（使用重新标注的集合，确保家具新增方块也有 layer 标签）
        const recheckFiltered = filterValidatorReportSemantic(recheck.report, reAnnotated);
        finalReport = recheckFiltered.report;
      }

      return { params: p, finalBlocks, report: finalReport, gen, furnishResult, seqResult, filterStats, furnishStats };
    };

    // 连通性重试（与旧路径一致，最多 3 次）
    let attempt;
    const MAX_ATTEMPTS = 3;
    let lastErr = null;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      try {
        attempt = await runOnceWithSequencerV2(seed);
        const connected = attempt.report?.connectivity?.all_rooms_reachable === true;
        if (connected) break;
        console.warn(`[intent-build-v2] attempt ${i + 1}/${MAX_ATTEMPTS} connectivity failed (seed=${attempt.params.seed}), retrying...`);
      } catch (e) {
        lastErr = e;
        console.error(`[intent-build-v2] attempt ${i + 1}/${MAX_ATTEMPTS} error:`, e.message);
      }
    }

    if (!attempt) {
      return sendJSON(res, 500, { error: '生成失败: ' + (lastErr?.message || 'unknown') });
    }

    const { params: p, finalBlocks, report, gen, furnishResult, seqResult, filterStats, furnishStats } = attempt;
    return sendJSON(res, 200, {
      ok: true,
      intent,
      intentSource,
      scenario,
      params: {
        ruleFile: p.ruleFile,
        width: p.width,
        depth: p.depth,
        height: p.height,
        seed: p.seed,
        materialOverrides: p.materialOverrides,
        terminalHints: p.terminalHints,
        styleCard: p.styleCard,
      },
      blocks: cleanBlocks(finalBlocks),
      blockCount: finalBlocks.length,
      sequencer: {
        enabled: true,
        version: 'v2',
        stageStats: seqResult?.stageStats || [],
        stageCount: seqResult?.stageStats?.length || 0,
      },
      filterStats,
      // P1-1：统一 furnishStats 结构（与室内模式一致）
      furnishStats: furnishStats || null,
      validation: {
        issues: report.issues,
        warnings: report.warnings,
        air_ratio: report.air_ratio,
        connectivity: report.connectivity,
        rounds_used: report.rounds_used,
        stats: {
          airRatio: report.air_ratio,
          solidCount: finalBlocks.length,
          roundsUsed: report.rounds_used,
          unresolved: report.unresolved,
        },
      },
      furniture: furnishResult ? {
        enabled: true,
        // P1-1：兼容 V1（x1/z1/x2/z2）和 V2（x/y/z/width/depth）两种房间格式
        rooms: (furnishResult.rooms || []).map(r => ({
          type: r.type,
          x1: r.x1 ?? r.x,
          z1: r.z1 ?? r.z,
          x2: r.x2 ?? (r.x != null && r.width != null ? r.x + r.width - 1 : undefined),
          z2: r.z2 ?? (r.z != null && r.depth != null ? r.z + r.depth - 1 : undefined),
        })),
        furnitureBlockCount: (furnishResult.furnitureBlocks || []).length,
        placedSummary: furnishResult.placedSummary,
        warnings: furnishResult.warnings,
      } : { enabled: false },
      grammarWarnings: gen.warnings,
    });
  })();
}

/* ================================================================
 * V3 比例锚定管线端点（追加，不修改上方任何现有函数/端点）
 * ================================================================ */

/**
 * POST /api/sequencer-build-v3
 * 与 /api/sequencer-build-v2 相同的入参，但走 V3 比例锚定管线：
 *   buildWithSequencerV3 → annotateDesignIntent → adaptForValidator
 *   → validateAndFix → filterValidatorSupports
 */
export function handleSequencerBuildV3(req, res) {
  return (async () => {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJSON(res, 400, { error: 'invalid json' });
    }

    const buildingType = body.buildingType || 'house';
    const width = Number(body.width) || 10;
    const depth = Number(body.depth) || 8;
    const height = Number(body.height) || 6;
    const seed = Number(body.seed) || 0;
    const rooms = Array.isArray(body.rooms) ? body.rooms : [];

    const spatialPlan = {
      rooms,
      boundary: { width, height, depth },
      buildingType,
      seed,
    };

    let seqResult;
    try {
      seqResult = buildWithSequencerV3(spatialPlan, { verbose: false });
    } catch (e) {
      console.error('[sequencer-build-v3] build failed:', e.message);
      return sendJSON(res, 500, { error: 'sequencer V3构建失败: ' + e.message });
    }

    // 结构契约：标注设计悬挑 → 层语义标注 → 适配 validator → 校验修复 → 过滤误加石柱
    const annotatedDesign = annotateDesignIntent(seqResult.blocks, seqResult.context);
    const annotated = annotateLayerSemantics(annotatedDesign, seqResult.context);
    const blocksForValidation = adaptForValidator(annotated);
    const validatorProgramme = buildValidatorProgramme(seqResult.context);
    const result = await safeValidateAndFix(blocksForValidation, validatorProgramme);
    const filtered = filterValidatorSupports(annotated, result.blocks);
    const reportFiltered = filterValidatorReportSemantic(result.report, annotated);
    const finalBlocks = filtered.blocks;

    const typeCount = {};
    for (const b of finalBlocks) {
      typeCount[b.type] = (typeCount[b.type] || 0) + 1;
    }

    return sendJSON(res, 200, {
      ok: true,
      blocks: cleanBlocks(finalBlocks),
      blockCount: finalBlocks.length,
      stageStats: seqResult.stageStats,
      stageCount: seqResult.stageStats.length,
      blockTypeCount: typeCount,
      filterStats: {
        removedColumns: filtered.removedColumns,
        totalColumns: filtered.totalColumns,
        restoredOverwrites: filtered.restoredOverwrites,
      },
      validation: {
        issues: reportFiltered.report.issues,
        warnings: reportFiltered.report.warnings,
        air_ratio: reportFiltered.report.air_ratio,
        connectivity: reportFiltered.report.connectivity,
        rounds_used: reportFiltered.report.rounds_used,
      },
      params: { buildingType, width, depth, height, seed, roomsProvided: rooms.length },
    });
  })();
}

/**
 * POST /api/intent-build-v3
 * 与 handleIntentBuildV2 相同的入参，但内部使用 V3 比例锚定管线。
 * 旧 V2 处理器完全保留不动，本函数为追加版本。
 */
export function handleIntentBuildV3(req, res, getLLMClient, llmModel) {
  return (async () => {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJSON(res, 400, { error: 'invalid json' });
    }

    const { description, worldState, seed, furnish, terrain } = body || {};
    const doFurnish = furnish !== false;

    if (!description || typeof description !== 'string' || !description.trim()) {
      return sendJSON(res, 400, { error: 'description required' });
    }

    let Client;
    try {
      Client = await getLLMClient();
    } catch (e) {
      return sendJSON(res, 503, { error: 'LLM不可用: ' + e.message });
    }
    if (!Client) {
      return sendJSON(res, 503, { error: 'LLM不可用，请配置API Key' });
    }

    let intent;
    let intentSource = 'llm';
    let intentConflicts = [];
    try {
      // ★第208轮 P0-1 治本：原只解构 { intent }，丢弃 parseIntent 返回的 fallback 标记，
      //   导致 LLM 失败时的本地规则猜测被当作 LLM 成功静默返回（非法保底）。
      //   现解构 fallback，透传到响应的 intentSource 字段，UI 据此提示降级。
      const parsed = await parseIntent(description.trim(), new Client(), { model: llmModel, enableFallback: true });
      intent = parsed.intent;
      intentConflicts = parsed.conflicts || [];
      if (parsed.fallback === true) intentSource = 'local-rule';
    } catch (e) {
      console.error('[intent-build-v3] parseIntent failed:', e.message);
      return sendJSON(res, 502, { error: '意图解析失败: ' + e.message });
    }

    const scenario = computeScenario(intent, worldState || {});

    let mapping;
    try {
      mapping = await loadMappingData();
    } catch (e) {
      return sendJSON(res, 500, { error: '映射表加载失败: ' + e.message });
    }

    // V3 单次生成：grammar → spatial-plan V3 → sequencer V3 → structure-contract → validator
    const runOnceWithSequencerV3 = async (useSeed) => {
      const p = mapIntentToParams(intent, mapping, useSeed ? { seed: useSeed } : {});
      const rulesJSON = getRules(p.ruleFile);
      const engine = loadRules(rulesJSON);
      const startBox = createBox(0, 0, 0, p.width, p.height, p.depth, p.ruleFile);
      const gen = generate(engine, startBox, p.ruleFile, { seed: p.seed });
      // V3：比例锚定空间规划 + V3 顺序构建管线
      const spatialPlan = grammarOutputToSpatialPlanV3(gen, p);
      // [WO-02] 请求可选携带 terrain（heights/samples/heightAt）；不传时保持原平地地基行为
      if (terrain && typeof terrain === 'object') spatialPlan.terrain = terrain;
      const seqResult = buildWithSequencerV3(spatialPlan, { verbose: false, materialOverrides: p.materialOverrides, styleCard: p.styleCard });
      // 结构契约：标注设计悬挑 → 层语义标注 → 适配 → 校验 → 过滤误加石柱
      const annotatedDesign = annotateDesignIntent(seqResult.blocks, seqResult.context);
      const annotated = annotateLayerSemantics(annotatedDesign, seqResult.context);
      const blocksForValidation = adaptForValidator(annotated);
      const validatorProgramme = buildValidatorProgramme(seqResult.context);
      const validated = await safeValidateAndFix(blocksForValidation, validatorProgramme);
      const filtered = filterValidatorSupports(annotated, validated.blocks);
      const reportFiltered = filterValidatorReportSemantic(validated.report, annotated);
      const baseBlocks = filtered.blocks;
      const filterStats = {
        removedColumns: filtered.removedColumns,
        totalColumns: filtered.totalColumns,
        restoredOverwrites: filtered.restoredOverwrites,
      };

      // 家具陈设
      let furnishResult = null;
      let finalBlocks = baseBlocks;
      let finalReport = reportFiltered.report;
      let furnishStats = null;
      if (doFurnish) {
        let furnished = null;
        let v2Error = null;
        try {
          furnished = furnishBuildingV2(baseBlocks, {
            buildingType: intent.type,
            programme: spatialPlan,
            style: null,
            seed: p.seed,
            furnish: true,
          });
        } catch (e) {
          v2Error = e;
          console.warn('[intent-build-v3] V2家具失败，回退V1:', e.message);
        }
        if (!furnished || (furnished.furnitureBlocks || []).length === 0) {
          furnished = furnishBuilding(baseBlocks, {
            trace: gen.trace,
            buildingType: intent.type,
            intentRooms: intent.rooms,
            explicitFurniture: intent.furniture,
            furnish: true,
          });
        }
        furnishResult = furnished;

        const placedCount = (furnished.placedSummary || []).reduce((s, p) => s + (p.placed || 0), 0);
        furnishStats = {
          placedFurnitureCount: placedCount,
          furnitureBlockCount: (furnished.furnitureBlocks || []).length,
          roomsDetected: (furnished.rooms || []).length,
          warnings: furnished.warnings || [],
          furnisher: furnished.designStats ? 'v2' : 'v1',
          v2Stats: furnished.designStats || null,
          v2Error: v2Error ? v2Error.message : null,
        };

        const recheck = await safeValidateAndFix(furnished.blocks, validatorProgramme);
        finalBlocks = recheck.blocks;
        const reAnnotated = annotateLayerSemantics(furnished.blocks, seqResult.context);
        const recheckFiltered = filterValidatorReportSemantic(recheck.report, reAnnotated);
        finalReport = recheckFiltered.report;
      }

      return { params: p, finalBlocks, report: finalReport, gen, furnishResult, seqResult, filterStats, furnishStats };
    };

    // 连通性重试（最多 3 次）
    let attempt;
    const MAX_ATTEMPTS = 3;
    let lastErr = null;
    let connectivityExhausted = false;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      try {
        attempt = await runOnceWithSequencerV3(seed);
        const connected = attempt.report?.connectivity?.all_rooms_reachable === true;
        if (connected) break;
        console.warn(`[intent-build-v3] attempt ${i + 1}/${MAX_ATTEMPTS} connectivity failed (seed=${attempt.params.seed}), retrying...`);
        if (i === MAX_ATTEMPTS - 1) connectivityExhausted = true;
      } catch (e) {
        lastErr = e;
        console.error(`[intent-build-v3] attempt ${i + 1}/${MAX_ATTEMPTS} error:`, e.message);
      }
    }

    if (!attempt) {
      return sendJSON(res, 500, { error: '生成失败: ' + (lastErr?.message || 'unknown') });
    }

    // ★第208轮 P0-2 治本：原「三次都跑完但都不连通」时，attempt 持有最后一次失败产物，
    //   仍返回 200 ok:true，把不连通建筑当成功（非法保底）。
    //   现显式判定：连通性重试耗尽 → degraded 标记 + 不连通仍可见，UI 据此告警。
    const connected = attempt.report?.connectivity?.all_rooms_reachable === true;
    const degraded = connectivityExhausted && !connected ? 'connectivity_retry_exhausted' : null;

    const { params: p, finalBlocks, report, gen, furnishResult, seqResult, filterStats, furnishStats } = attempt;
    return sendJSON(res, 200, {
      ok: true,
      intent,
      intentSource,
      intentConflicts,
      degraded,
      scenario,
      params: {
        ruleFile: p.ruleFile,
        width: p.width,
        depth: p.depth,
        height: p.height,
        seed: p.seed,
        materialOverrides: p.materialOverrides,
        terminalHints: p.terminalHints,
        styleCard: p.styleCard,
      },
      blocks: cleanBlocks(finalBlocks),
      blockCount: finalBlocks.length,
      sequencer: {
        enabled: true,
        version: 'v3',
        stageStats: seqResult?.stageStats || [],
        stageCount: seqResult?.stageStats?.length || 0,
      },
      filterStats,
      terrainFoundation: seqResult?.context?.foundation?.terrain || null,
      furnishStats: furnishStats || null,
      validation: {
        issues: report.issues,
        warnings: report.warnings,
        air_ratio: report.air_ratio,
        connectivity: report.connectivity,
        rounds_used: report.rounds_used,
        stats: {
          airRatio: report.air_ratio,
          solidCount: finalBlocks.length,
          roundsUsed: report.rounds_used,
          unresolved: report.unresolved,
        },
      },
      furniture: furnishResult ? {
        enabled: true,
        rooms: (furnishResult.rooms || []).map(r => ({
          type: r.type,
          x1: r.x1 ?? r.x,
          z1: r.z1 ?? r.z,
          x2: r.x2 ?? (r.x != null && r.width != null ? r.x + r.width - 1 : undefined),
          z2: r.z2 ?? (r.z != null && r.depth != null ? r.z + r.depth - 1 : undefined),
        })),
        furnitureBlockCount: (furnishResult.furnitureBlocks || []).length,
        placedSummary: furnishResult.placedSummary,
        warnings: furnishResult.warnings,
      } : { enabled: false },
      grammarWarnings: gen.warnings,
    });
  })();
}
