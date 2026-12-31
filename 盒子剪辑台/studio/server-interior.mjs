/**
 * server-interior.mjs — 室内模式建筑生成 API
 *
 * POST /api/interior-build
 * 请求体: {
 *   description?: string,      // 可选，自然语言描述（如 "带阁楼的乡村小屋"）
 *   buildingType?: string,     // 'house'|'castle'|'tower'|'church'|'modern'，默认 'house'
 *   width?: number,            // 建筑宽度（方块数），默认 12
 *   depth?: number,            // 建筑深度（方块数），默认 10
 *   seed?: number,             // 随机种子，默认随机
 *   furnish?: boolean          // 是否放置家具，默认 true
 * }
 *
 * 成功响应（200）:
 * {
 *   ok: true,
 *   blocks: [...],            // 方块列表
 *   blockCount: number,        // 方块总数
 *   programme: {...},          // 构建程序
 *   rooms: [...],              // 房间列表
 *   stats: {...},              // 统计信息
 *   validation: {...},        // 校验结果
 *   furnishStats: {...},       // 家具统计
 *   params: {buildingType, width, depth, seed}  // 实际使用的参数
 * }
 *
 * 失败响应（400/500）:
 * { error: "错误描述" }
 */

// 室内结构构建器（由并行子代理创建，模块就绪后即可集成）
import { buildInteriorStructure, buildInteriorStructureV3 } from './js/interior-builder.js?v=202612292140';
// P0-2：统一响应清洗（从 response-cleaner.js 导入，替代下方本地 cleanBlocks）
import { cleanBlocks as cleanBlocksShared } from './js/response-cleaner.js?v=202612292140';

/* ================ 内部工具函数（自带，不依赖 server.mjs 导出） ================ */

/**
 * 从 req 流式读取 JSON body
 * @param {import('node:http').IncomingMessage} req
 * @returns {Promise<object>} 解析后的 JSON 对象
 */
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

/**
 * 发送 JSON 响应
 * @param {import('node:http').ServerResponse} res
 * @param {number} code HTTP 状态码
 * @param {object} obj 要序列化为 JSON 的对象
 */
function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

/**
 * P1: 清洗 blocks 数组，只保留 { x, y, z, type } 四个字段。
 *
 * @deprecated 过期：已迁移至 js/response-cleaner.js 的 cleanBlocks。
 *             本函数保留仅作历史参考，实际调用使用 cleanBlocksShared。
 *
 * 中间标注字段（roomA/roomB/isDesignOverhang/overhangType/category 等）
 * 由 structure-contract.js 的 annotateDesignIntent 添加，用于 validator
 * 过滤误加石柱，在最终 API 输出前应剥离，避免响应体膨胀。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks
 * @returns {Array<{x:number,y:number,z:number,type:string}>} 新数组，不修改入参
 */
function cleanBlocks(blocks) {
  if (!Array.isArray(blocks)) return [];
  return blocks.map((b) => ({
    x: b.x,
    y: b.y,
    z: b.z,
    type: b.type,
  }));
}

/* ================ 参数校验 ================ */

/** 合法的建筑类型枚举 */
const VALID_TYPES = ['house', 'castle', 'tower', 'church', 'modern'];

/** 尺寸上下限（防止极端值导致构建器崩溃） */
const MIN_DIM = 4;
const MAX_DIM = 64;

/**
 * 校验并规范化请求参数
 * @param {object} body 原始请求体
 * @returns {{params: object|null, error: string|null}}
 */
function validateParams(body) {
  const input = body || {};
  const { description, buildingType, width, depth, seed, furnish, maxFloors } = input;

  // --- buildingType 校验（可选，默认 house） ---
  let type = 'house';
  if (buildingType !== undefined && buildingType !== null) {
    if (typeof buildingType !== 'string' || !VALID_TYPES.includes(buildingType)) {
      return {
        params: null,
        error: `buildingType 必须是 ${VALID_TYPES.join('/')} 之一，收到: ${JSON.stringify(buildingType)}`,
      };
    }
    type = buildingType;
  }

  // --- width 校验（可选，默认 12） ---
  let w = 12;
  if (width !== undefined && width !== null) {
    if (typeof width !== 'number' || !Number.isFinite(width) || width < MIN_DIM || width > MAX_DIM) {
      return {
        params: null,
        error: `width 必须是 ${MIN_DIM}-${MAX_DIM} 之间的数字，收到: ${JSON.stringify(width)}`,
      };
    }
    w = Math.floor(width);
  }

  // --- depth 校验（可选，默认 10） ---
  let d = 10;
  if (depth !== undefined && depth !== null) {
    if (typeof depth !== 'number' || !Number.isFinite(depth) || depth < MIN_DIM || depth > MAX_DIM) {
      return {
        params: null,
        error: `depth 必须是 ${MIN_DIM}-${MAX_DIM} 之间的数字，收到: ${JSON.stringify(depth)}`,
      };
    }
    d = Math.floor(depth);
  }

  // --- seed 校验（可选，默认随机） ---
  let s = Math.floor(Math.random() * 1_000_000_000);
  if (seed !== undefined && seed !== null) {
    if (typeof seed !== 'number' || !Number.isFinite(seed)) {
      return {
        params: null,
        error: `seed 必须是数字，收到: ${JSON.stringify(seed)}`,
      };
    }
    s = Math.floor(seed);
  }

  // --- furnish 校验（可选，默认 true） ---
  let f = true;
  if (furnish !== undefined && furnish !== null) {
    if (typeof furnish !== 'boolean') {
      return {
        params: null,
        error: `furnish 必须是布尔值，收到: ${JSON.stringify(furnish)}`,
      };
    }
    f = furnish;
  }

  // --- maxFloors 校验（可选，默认 2，范围 1-3） ---
  let mf = 2;
  if (maxFloors !== undefined && maxFloors !== null) {
    if (typeof maxFloors !== 'number' || !Number.isFinite(maxFloors) || maxFloors < 1 || maxFloors > 3) {
      return {
        params: null,
        error: `maxFloors 必须是 1-3 之间的数字，收到: ${JSON.stringify(maxFloors)}`,
      };
    }
    mf = Math.floor(maxFloors);
  }

  // --- description 校验（可选字符串） ---
  let desc = '';
  if (description !== undefined && description !== null) {
    if (typeof description !== 'string') {
      return {
        params: null,
        error: `description 必须是字符串，收到: ${JSON.stringify(description)}`,
      };
    }
    desc = description;
  }

  // --- style 校验（可选，默认 null；枚举 rustic/modern/medieval） ---
  const VALID_STYLES = ['rustic', 'modern', 'medieval'];
  let style = null;
  if (body.style !== undefined && body.style !== null) {
    if (typeof body.style !== 'string' || !VALID_STYLES.includes(body.style)) {
      return {
        params: null,
        error: `style 必须是 ${VALID_STYLES.join('/')} 之一，收到: ${JSON.stringify(body.style)}`,
      };
    }
    style = body.style;
  }

  // --- useV2Furniture 校验（可选，默认 true） ---
  let useV2 = true;
  if (body.useV2Furniture !== undefined && body.useV2Furniture !== null) {
    if (typeof body.useV2Furniture !== 'boolean') {
      return {
        params: null,
        error: `useV2Furniture 必须是布尔值，收到: ${JSON.stringify(body.useV2Furniture)}`,
      };
    }
    useV2 = body.useV2Furniture;
  }

  return {
    params: {
      buildingType: type,
      width: w,
      depth: d,
      seed: s,
      furnish: f,
      maxFloors: mf,
      description: desc,
      style,
      useV2Furniture: useV2,
    },
    error: null,
  };
}

/* ================ 主 handler ================ */

/**
 * POST /api/interior-build — 室内模式建筑生成
 *
 * 流程：
 *   1. 读取并解析 JSON 请求体
 *   2. 校验参数（buildingType / width / depth / seed / furnish）
 *   3. 调用 buildInteriorStructure() 生成建筑结构
 *   4. 返回方块列表及房间/统计/校验等附加信息
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 */
export function handleInteriorBuild(req, res) {
  return (async () => {
    // 1. 读取请求体
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJSON(res, 400, { error: 'invalid json: ' + e.message });
    }

    // 2. 校验参数
    const { params, error } = validateParams(body);
    if (error) {
      return sendJSON(res, 400, { error });
    }

    // 3. 调用室内构建器（P0-1：buildInteriorStructure 现为异步，含超时校验）
    let result;
    try {
      result = await buildInteriorStructure(params);
    } catch (e) {
      console.error('[InteriorBuild] 构建异常:', e);
      return sendJSON(res, 500, { error: '室内构建失败: ' + e.message });
    }

    // 4. 检查构建结果是否成功
    if (!result || result.ok === false) {
      const errMsg = result?.error || result?.message || '未知错误';
      return sendJSON(res, 500, { error: '室内构建返回失败: ' + errMsg });
    }

    // 5. 返回成功响应
    return sendJSON(res, 200, {
      ok: true,
      blocks: cleanBlocksShared(result.blocks || []),
      blockCount: result.blockCount ?? (result.blocks || []).length,
      programme: result.programme || {},
      rooms: result.rooms || [],
      stats: result.stats || {},
      validation: result.validation || {},
      furnishStats: result.furnishStats ?? null,
      designStats: result.designStats || {},
      params: {
        buildingType: params.buildingType,
        width: params.width,
        depth: params.depth,
        seed: params.seed,
      },
    });
  })();
}

/* ================================================================
 * V3 比例锚定管线端点（追加，不修改上方任何现有函数/端点）
 * ================================================================ */

/**
 * POST /api/interior-build-v3 — 室内模式建筑生成（V3 比例锚定版本）
 *
 * 与 handleInteriorBuild 相同的入参，但内部调用 buildInteriorStructureV3：
 *   - planInteriorSpace 传入 floorHeight: 11（比例锚定层高）
 *   - buildWithSequencerV3 替代 buildWithSequencerV2
 */
export function handleInteriorBuildV3(req, res) {
  return (async () => {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJSON(res, 400, { error: 'invalid json: ' + e.message });
    }

    const { params, error } = validateParams(body);
    if (error) {
      return sendJSON(res, 400, { error });
    }

    let result;
    try {
      result = await buildInteriorStructureV3(params);
    } catch (e) {
      console.error('[InteriorBuildV3] 构建异常:', e);
      return sendJSON(res, 500, { error: '室内构建V3失败: ' + e.message });
    }

    if (!result || result.ok === false) {
      const errMsg = result?.error || result?.message || '未知错误';
      return sendJSON(res, 500, { error: '室内构建V3返回失败: ' + errMsg });
    }

    return sendJSON(res, 200, {
      ok: true,
      blocks: cleanBlocksShared(result.blocks || []),
      blockCount: result.blockCount ?? (result.blocks || []).length,
      programme: result.programme || {},
      rooms: result.rooms || [],
      stats: result.stats || {},
      validation: result.validation || {},
      furnishStats: result.furnishStats ?? null,
      designStats: result.designStats || {},
      params: {
        buildingType: params.buildingType,
        width: params.width,
        depth: params.depth,
        seed: params.seed,
      },
    });
  })();
}
