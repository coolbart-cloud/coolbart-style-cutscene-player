// @deprecated 过期：旧模板API，新API使用 building-sequencer.js 顺序构建管线，仅作参考，将于未来版本移除
/**
 * server-buildings.mjs — 建筑生成增强层 API handlers
 *
 * 4 个 handler：
 *   1. handleGenerateProgramme  POST /api/generate-programme  — 算法生成方案
 *   2. handleRefineProgramme    POST /api/refine-programme    — LLM 细化（阶段6，当前直通）
 *   3. handleConstructBuilding  POST /api/construct-building  — 方案→方块列表（纯算法，不调LLM）
 *   4. handleValidateBuilding   POST /api/validate-building   — 校验修正方块（纯算法，不调LLM）
 *
 * 每个 handler 自行处理 readBody / sendJSON，server.mjs 只做路由分发。
 */

import { generateProgramme } from './js/building-programmer.js?v=202612292140';
import { validateProgramme, getProgrammeStats } from './js/building-schema.js?v=202612292140';
import { constructFromProgramme, getBlockStats } from './js/building-constructor.js?v=202612292140';
import { validateAndFix } from './js/building-validator.js?v=202612292140';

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

/* ================ 1. POST /api/generate-programme ================ */

export function handleGenerateProgramme(req, res) {
  return (async () => {
    let body;
    try { body = await readBody(req); }
    catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }

    const { description, scale, type, style, floors, footprint } = body;

    // 构造 intent 对象
    const intent = {
      type: type || 'house',
      style: style || undefined,
      floors: floors || 2,
      footprint: footprint || undefined,
      key_features: [],
      material_palette: {},
    };
    if (description) intent.description = description;
    if (scale) intent.scale = scale;

    // 生成方案（纯算法，不调 LLM）
    const programme = generateProgramme(intent);

    // 校验
    const validation = validateProgramme(programme);

    // 统计
    const stats = getProgrammeStats(programme);

    return sendJSON(res, 200, {
      programme,
      intent,
      stats,
      validation,
    });
  })().catch((e) => {
    console.error('[generate-programme] error:', e);
    return sendJSON(res, 500, { error: e.message });
  });
}

/* ================ 2. POST /api/refine-programme ================ */

export function handleRefineProgramme(req, res) {
  return (async () => {
    let body;
    try { body = await readBody(req); }
    catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }

    const { programme, description } = body;

    if (!programme || typeof programme !== 'object') {
      return sendJSON(res, 400, { error: '缺少 programme' });
    }

    // 本阶段：直通返回原方案 + 校验结果（LLM 细化在阶段6实现）
    const validation = validateProgramme(programme);

    return sendJSON(res, 200, {
      programme,
      validation,
      refined: false,
      note: 'LLM refine not implemented, returning original',
    });
  })().catch((e) => {
    console.error('[refine-programme] error:', e);
    return sendJSON(res, 500, { error: e.message });
  });
}

/* ================ 3. POST /api/construct-building ================ */

export function handleConstructBuilding(req, res) {
  return (async () => {
    let body;
    try { body = await readBody(req); }
    catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }

    const { programme, validate: doValidate } = body;

    if (!programme || typeof programme !== 'object') {
      return sendJSON(res, 400, { error: '缺少 programme' });
    }

    // 构造方块列表（纯算法，不调 LLM）
    let blocks = constructFromProgramme(programme);

    // 可选：校验修正
    let report = null;
    if (doValidate) {
      const result = validateAndFix(blocks, programme);
      blocks = result.blocks;
      report = result.report;
    }

    const stats = getBlockStats(blocks);

    return sendJSON(res, 200, {
      blocks,
      stats,
      report,
    });
  })().catch((e) => {
    console.error('[construct-building] error:', e);
    return sendJSON(res, 500, { error: e.message });
  });
}

/* ================ 4. POST /api/validate-building ================ */

export function handleValidateBuilding(req, res) {
  return (async () => {
    let body;
    try { body = await readBody(req); }
    catch (e) { return sendJSON(res, 400, { error: 'invalid json' }); }

    const { blocks, programme } = body;

    if (!blocks || !Array.isArray(blocks)) {
      return sendJSON(res, 400, { error: '缺少 blocks 数组' });
    }

    // 校验修正（纯算法，不调 LLM）
    const result = validateAndFix(blocks, programme || null);

    return sendJSON(res, 200, {
      report: result.report,
      blocks: result.blocks,
    });
  })().catch((e) => {
    console.error('[validate-building] error:', e);
    return sendJSON(res, 500, { error: e.message });
  });
}
