/**
 * server-grammar.mjs — 规则表驱动建筑生成 API（阶段6）
 *
 * POST /api/grammar-generate
 * 请求体: { type, width?, depth?, height?, seed? }
 *   type   : 'house' | 'castle' | 'tower' | 'church' | 'modern'（必填）
 *   width  : dx，正整数，默认10，范围 3-60
 *   depth  : dz，正整数，默认10，范围 3-60
 *   height : dy，正整数，默认10，范围 4-60
 *   seed   : 可选数字，不传则随机
 *
 * 管线：loadRules → createBox → generate → placeTerminals → validateAndFix
 *
 * 说明：sendJSON / readBody 未从 server.mjs 导出，本模块自带同名内部工具。
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createBox } from './js/building-box.js?v=202612292140';
import { loadRules, generate } from './js/building-grammar.js?v=202612292140';
import { placeTerminals } from './js/building-terminals.js?v=202612292140';
import { validateAndFix } from './js/building-validator.js?v=202612292140';
// === P0-1 校验器守卫追加 import（只做加法） ===
import { safeValidateAndFix } from './js/validator-guard.js?v=202612292140';
// === P0-2 响应清洗追加 import（只做加法） ===
import { cleanBlocks } from './js/response-cleaner.js?v=202612292140';
// === P2-1 规划驱动门/窗保底追加 import（只做加法） ===
import { ensureDoorsAndWindows } from './js/grammar-fallback.js?v=202612292140';
// === P2-2 规划驱动接入 V2 sequencer 追加 import（只做加法） ===
import { grammarToSequencerBuild, grammarToSequencerBuildV3 } from './js/grammar-to-sequencer.js?v=202612292140';

const HERE = dirname(fileURLToPath(import.meta.url));

const VALID_TYPES = ['house', 'castle', 'tower', 'church', 'modern'];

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

/** 加载（并缓存）指定类型的规则表 JSON 对象 */
function getRules(type) {
  if (!ruleCache.has(type)) {
    const p = join(HERE, 'data', 'rules', `${type}.json`);
    ruleCache.set(type, JSON.parse(readFileSync(p, 'utf8')));
  }
  return ruleCache.get(type);
}

/* ================ 尺寸解析 ================ */

/**
 * 解析尺寸：缺省返回默认值；非正整数抛错；越界抛错。
 * @param {*} value
 * @param {number} def 默认值
 * @param {number} min
 * @param {number} max
 * @param {string} name 尺寸名（用于错误信息）
 * @returns {number}
 */
function parseSize(value, def, min, max, name) {
  if (value === undefined || value === null || value === '') return def;
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error('尺寸必须为正整数');
  }
  if (value < min || value > max) {
    throw new Error(`尺寸 ${name}=${value} 超出允许范围 (${min}-${max})`);
  }
  return value;
}

/* ================ 主 handler ================ */

export function handleGrammarGenerate(req, res) {
  return (async () => {
    // 1. 读取请求体
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJSON(res, 400, { error: 'invalid json' });
    }

    // 2. 校验 type
    const { type } = body || {};
    if (!VALID_TYPES.includes(type)) {
      return sendJSON(res, 400, { error: '未知建筑类型，支持: house/castle/tower/church/modern' });
    }

    // 3. 校验尺寸
    let width, depth, height;
    try {
      width = parseSize(body.width, 10, 3, 60, 'width');
      depth = parseSize(body.depth, 10, 3, 60, 'depth');
      height = parseSize(body.height, 10, 4, 60, 'height');
    } catch (e) {
      return sendJSON(res, 400, { error: e.message });
    }

    // 4. seed：可选数字，缺省随机
    let seed;
    if (body.seed === undefined || body.seed === null || body.seed === '') {
      seed = Math.floor(Math.random() * 100000);
    } else {
      if (!Number.isInteger(body.seed)) {
        return sendJSON(res, 400, { error: 'seed 必须为整数' });
      }
      seed = body.seed;
    }

    // 4.5 P2-2：useSequencer 可选参数
    // P0-ARCH: 默认V2 sequencer，useSequencer=false可回退旧路径
    const useSequencer = body.useSequencer !== false;

    // 5. 加载规则表
    let rulesJSON;
    try {
      rulesJSON = getRules(type);
    } catch (e) {
      return sendJSON(res, 500, { error: '规则表加载失败: ' + e.message });
    }

    // 6. 生成管线
    try {
      const engine = loadRules(rulesJSON);
      const startBox = createBox(0, 0, 0, width, height, depth, type);
      const gen = generate(engine, startBox, type, { seed });

      let finalBlocks;
      let report;
      let seqInfo = null;
      let filterStats = null;
      let fallback = { doorsAdded: 0, windowsAdded: 0, initialDoors: 0, initialWindows: 0 };

      if (useSequencer) {
        // P2-2：V2 sequencer 路径（grammar 只做空间规划，sequencer 做结构构建）
        const seqBuild = await grammarToSequencerBuild(gen, {
          ruleFile: type, width, height, depth, seed,
        });
        finalBlocks = seqBuild.blocks;
        report = seqBuild.report;
        seqInfo = {
          enabled: true,
          version: 'v2',
          stageStats: seqBuild.seqResult?.stageStats || [],
          stageCount: seqBuild.seqResult?.stageStats?.length || 0,
        };
        filterStats = seqBuild.filterStats;
      } else {
        // 旧路径：placeTerminals → safeValidateAndFix → 门/窗保底
        const blocks = placeTerminals(gen.terminals);
        // 旧路径无 sequencer context：从方块包围盒动态构造最小 programme，
        // 让 checkStructuralSupport 能得到 roofZoneY（按真实层高），
        // 不再回退到 bounds.ymax - 3 硬编码。
        let ymin = Infinity, ymax = -Infinity;
        for (const b of blocks) {
          if (b.y < ymin) ymin = b.y;
          if (b.y > ymax) ymax = b.y;
        }
        if (!Number.isFinite(ymin)) { ymin = 0; ymax = 0; }
        const validatorProgramme = {
          type,
          floors: [{ y_base: ymin, height: ymax - ymin }],
        };
        // P0-1：使用 safeValidateAndFix（清洗 + 超时 + 入口兜底）
        const result = await safeValidateAndFix(blocks, validatorProgramme);
        finalBlocks = result.blocks;
        report = result.report;

        // P2-1：门/窗保底（检查门/窗数量，不足时自动添加）
        fallback = ensureDoorsAndWindows(finalBlocks, type);
        if (fallback.doorsAdded > 0 || fallback.windowsAdded > 0) {
          finalBlocks = fallback.blocks;
          // 添加门/窗后重新校验，更新连通性报告；
          // 门/窗不改变结构层高，沿用结构阶段的 validatorProgramme
          const recheck = await safeValidateAndFix(finalBlocks, validatorProgramme);
          finalBlocks = recheck.blocks;
          report = recheck.report;
        }
      }

      return sendJSON(res, 200, {
        ok: true,
        type,
        size: { width, height, depth },
        seed,
        blocks: cleanBlocks(finalBlocks),
        blockCount: finalBlocks.length,
        trace: gen.trace,
        grammarWarnings: gen.warnings,
        // P2-2：V2 sequencer 信息（useSequencer=true 时非空）
        sequencer: seqInfo,
        filterStats,
        // P2-1：门/窗保底统计（旧路径）
        fallbackStats: {
          doorsAdded: fallback.doorsAdded,
          windowsAdded: fallback.windowsAdded,
          initialDoors: fallback.initialDoors,
          initialWindows: fallback.initialWindows,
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
      });
    } catch (e) {
      console.error('[grammar-generate] failed:', e);
      return sendJSON(res, 500, { error: '生成失败: ' + e.message });
    }
  })();
}

/* ================================================================
 * V3 比例锚定管线端点（追加，不修改上方任何现有函数/端点）
 * ================================================================ */

/**
 * POST /api/grammar-generate-v3
 * 与 handleGrammarGenerate 相同的入参，但走 V3 比例锚定管线。
 */
export function handleGrammarGenerateV3(req, res) {
  return (async () => {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJSON(res, 400, { error: 'invalid json' });
    }

    const { type } = body || {};
    if (!VALID_TYPES.includes(type)) {
      return sendJSON(res, 400, { error: '未知建筑类型，支持: house/castle/tower/church/modern' });
    }

    let width, depth, height;
    try {
      width = parseSize(body.width, 10, 3, 60, 'width');
      depth = parseSize(body.depth, 10, 3, 60, 'depth');
      height = parseSize(body.height, 10, 4, 60, 'height');
    } catch (e) {
      return sendJSON(res, 400, { error: e.message });
    }

    let seed;
    if (body.seed === undefined || body.seed === null || body.seed === '') {
      seed = Math.floor(Math.random() * 100000);
    } else {
      if (!Number.isInteger(body.seed)) {
        return sendJSON(res, 400, { error: 'seed 必须为整数' });
      }
      seed = body.seed;
    }

    const useSequencer = body.useSequencer !== false;

    let rulesJSON;
    try {
      rulesJSON = getRules(type);
    } catch (e) {
      return sendJSON(res, 500, { error: '规则表加载失败: ' + e.message });
    }

    try {
      const engine = loadRules(rulesJSON);
      const startBox = createBox(0, 0, 0, width, height, depth, type);
      const gen = generate(engine, startBox, type, { seed });

      let finalBlocks;
      let report;
      let seqInfo = null;
      let filterStats = null;
      let fallback = { doorsAdded: 0, windowsAdded: 0, initialDoors: 0, initialWindows: 0 };

      if (useSequencer) {
        // V3 sequencer 路径
        const seqBuild = await grammarToSequencerBuildV3(gen, {
          ruleFile: type, width, height, depth, seed,
        });
        finalBlocks = seqBuild.blocks;
        report = seqBuild.report;
        seqInfo = {
          enabled: true,
          version: 'v3',
          stageStats: seqBuild.seqResult?.stageStats || [],
          stageCount: seqBuild.seqResult?.stageStats?.length || 0,
        };
        filterStats = seqBuild.filterStats;
      } else {
        // 旧路径：placeTerminals → safeValidateAndFix → 门/窗保底
        const blocks = placeTerminals(gen.terminals);
        let ymin = Infinity, ymax = -Infinity;
        for (const b of blocks) {
          if (b.y < ymin) ymin = b.y;
          if (b.y > ymax) ymax = b.y;
        }
        if (!Number.isFinite(ymin)) { ymin = 0; ymax = 0; }
        const validatorProgramme = {
          type,
          floors: [{ y_base: ymin, height: ymax - ymin }],
        };
        const result = await safeValidateAndFix(blocks, validatorProgramme);
        finalBlocks = result.blocks;
        report = result.report;

        fallback = ensureDoorsAndWindows(finalBlocks, type);
        if (fallback.doorsAdded > 0 || fallback.windowsAdded > 0) {
          finalBlocks = fallback.blocks;
          const recheck = await safeValidateAndFix(finalBlocks, validatorProgramme);
          finalBlocks = recheck.blocks;
          report = recheck.report;
        }
      }

      return sendJSON(res, 200, {
        ok: true,
        type,
        size: { width, height, depth },
        seed,
        blocks: cleanBlocks(finalBlocks),
        blockCount: finalBlocks.length,
        trace: gen.trace,
        grammarWarnings: gen.warnings,
        sequencer: seqInfo,
        filterStats,
        fallbackStats: {
          doorsAdded: fallback.doorsAdded,
          windowsAdded: fallback.windowsAdded,
          initialDoors: fallback.initialDoors,
          initialWindows: fallback.initialWindows,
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
      });
    } catch (e) {
      console.error('[grammar-generate-v3] failed:', e);
      return sendJSON(res, 500, { error: '生成失败: ' + e.message });
    }
  })();
}
