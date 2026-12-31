// ============================================================
// L0 建筑意图解析模块
// 一句话自然语言 → 结构化意图 JSON
// 纯 ESM 模块，零浏览器依赖，零项目依赖。
// LLM 客户端通过参数注入（符合 DirectLLMClient.invoke 接口）。
// ============================================================

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// [H10] LLM 不可用时的本地规则兜底（算法外置到独立文件，本模块仅在 throw 前调用）
import { parseIntentFallback } from './intent-fallback.js?v=202612292140';
// [WO-03] 显式规则抽取 + 双读对账（EthosLM 思路：规则读与 LLM 读互相对账，不静默覆盖）
import { extractExplicitRules, reconcileIntentWithRules } from './intent-rule-reader.js';

// ---------- 枚举常量 ----------
export const BUILDING_TYPES = ['house', 'castle', 'tower', 'church', 'modern'];
export const BUILDING_SCALES = ['tiny', 'small', 'medium', 'large', 'huge'];

// ---------- 家具/房间枚举（L0 家具指令扩展，furniture 可选字段）----------
export const FURNITURE_IDS = [
  'chair', 'table', 'dining_table', 'bed', 'sofa', 'coffee_table',
  'bookshelf', 'wardrobe', 'fireplace', 'kitchen_counter', 'sink',
  'toilet', 'bathtub', 'tv_stand', 'rug', 'chandelier', 'lamp',
  'desk', 'chair_desk', 'chest', 'nightstand',
];
export const ROOM_TYPES = [
  'living_room', 'kitchen', 'dining_room', 'bedroom', 'bathroom',
  'hallway', 'study', 'storage', 'great_hall', 'throne_room',
];

// ---------- few-shot 缓存 ----------
let _fewShotCache = null;

/**
 * 读取 few-shot JSON 数据文件（带缓存）。
 * @param {string} [path] 可选路径；相对路径相对于本文件解析，缺省为 ../data/intent-fewshot.json
 * @returns {{examples: Array<{input:string, output:object}>}}
 */
export function loadFewShot(path) {
  const resolved = resolveFewShotPath(path);
  if (_fewShotCache && _fewShotCache.path === resolved) {
    return _fewShotCache.data;
  }
  const raw = readFileSync(resolved, 'utf8');
  const data = JSON.parse(raw);
  _fewShotCache = { path: resolved, data };
  return data;
}

function resolveFewShotPath(p) {
  if (!p) {
    return fileURLToPath(new URL('../data/intent-fewshot.json', import.meta.url));
  }
  // 绝对路径（POSIX 或 Windows 盘符）直接使用
  if (/^([a-zA-Z]:[\\/]|\/)/.test(p)) return p;
  return fileURLToPath(new URL(p, import.meta.url));
}

// ---------- System Prompt ----------
function buildSystemPrompt() {
  return [
    '你是一个建筑意图解析器。你的任务：把用户用一句话描述的方块建筑需求，解析成结构化意图 JSON。',
    '',
    '【输出要求】',
    '只输出一个严格合法的 JSON 对象，不要输出任何解释、坐标、方块列表或设计描述。',
    'JSON 必须恰好包含以下 7 个字段：',
    '- type: 建筑类型，枚举之一 = house / castle / tower / church / modern',
    '- scale: 规模，枚举之一 = tiny / small / medium / large / huge',
    '  尺寸感参考：tiny=单开间迷你棚屋；small=单层小住宅；medium=两三层普通建筑；large=大型宅邸/要塞；huge=城堡级巨型建筑群',
    '- style: 风格字符串，如 medieval / rustic / farmhouse / gothic / wizard_fantasy / minimalist',
    '- materials: 材料提示字符串数组，如 ["stone_bricks","cobblestone","glass"]',
    '- rooms: 房间名称字符串数组，如 ["bedroom","kitchen","great_hall"]',
    '- features: 附加要素字符串数组，如 ["chimney","porch","moat","spire","balcony"]',
    '- constraints: 约束键值对对象，如 {"floors":2,"symmetrical":true}',
    '- furniture: 可选，家具指令数组，如 [{"room":"living_room","items":[{"id":"sofa"},{"id":"tv_stand"}]}]。无家具需求时省略此字段或设为空数组。room取值参考rooms，id为家具类型标识。',
    '',
    '【禁止事项】',
    '- 绝对不要输出任何坐标（x/y/z）。',
    '- 绝对不要输出方块放置列表。',
    '- 绝对不要输出设计说明或散文描述。',
    '',
    '【解析策略】',
    '从简短描述中尽量推断丰富的参数：风格、可能的材料、需要的房间、标志性特征。',
    '描述模糊时根据建筑类型和常识合理补全，宁可参数丰富也不要空数组。',
  ].join('\n');
}

/**
 * 构建 LLM messages 数组。
 * @param {string} description 用户一句话描述
 * @param {{examples:Array}} fewShotData loadFewShot 返回的数据
 * @returns {Array<{role:string, content:string}>}
 */
export function buildPrompt(description, fewShotData) {
  const examples = (fewShotData && Array.isArray(fewShotData.examples)) ? fewShotData.examples : [];

  const parts = [];
  parts.push('下面是「输入描述 → 结构化意图 JSON」的示例，请严格仿照示例的输出字段结构：');
  for (const ex of examples) {
    parts.push(`输入：${ex.input}\n输出：${JSON.stringify(ex.output)}`);
  }
  parts.push('');
  parts.push('现在解析下面这句新描述。只输出严格 JSON 对象，7 个字段齐全，不要输出任何其他内容：');
  parts.push(`输入：${description}`);

  return [
    { role: 'system', content: buildSystemPrompt() },
    { role: 'user', content: parts.join('\n\n') },
  ];
}

// ---------- 校验 ----------
/**
 * 校验 intent 对象结构。
 * @param {any} intent
 * @returns {{valid:boolean, errors:string[]}}
 */
export function validateIntent(intent) {
  const errors = [];
  if (!intent || typeof intent !== 'object' || Array.isArray(intent)) {
    return { valid: false, errors: ['intent 必须是一个非数组对象'] };
  }
  if (!BUILDING_TYPES.includes(intent.type)) {
    errors.push(`type 必须是 ${BUILDING_TYPES.join('/')} 之一，收到: ${JSON.stringify(intent.type)}`);
  }
  if (!BUILDING_SCALES.includes(intent.scale)) {
    errors.push(`scale 必须是 ${BUILDING_SCALES.join('/')} 之一，收到: ${JSON.stringify(intent.scale)}`);
  }
  if (typeof intent.style !== 'string' || intent.style.length === 0) {
    errors.push('style 必须是非空字符串');
  }
  if (!Array.isArray(intent.materials)) errors.push('materials 必须是数组');
  if (!Array.isArray(intent.rooms)) errors.push('rooms 必须是数组');
  if (!Array.isArray(intent.features)) errors.push('features 必须是数组');
  if (!intent.constraints || typeof intent.constraints !== 'object' || Array.isArray(intent.constraints)) {
    errors.push('constraints 必须是对象');
  }
  // ---------- 可选字段 furniture（L0 家具指令扩展，缺失时不报错）----------
  if ('furniture' in intent) {
    const fv = validateFurniture(intent.furniture);
    for (const e of fv.errors) errors.push('furniture: ' + e);
  }
  return { valid: errors.length === 0, errors };
}

/**
 * 独立校验家具指令结构（furniture 可选字段）。
 * 规则：furniture 必须是数组；每个元素须有 room(非空字符串) 与 items(数组)；
 * 每个 item 须有 id(非空字符串)。空数组视为合法（无家具需求）。
 * @param {any} furniture
 * @returns {{valid:boolean, errors:string[]}}
 */
export function validateFurniture(furniture) {
  const errors = [];
  if (!Array.isArray(furniture)) {
    return { valid: false, errors: ['furniture 必须是数组'] };
  }
  furniture.forEach((entry, i) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`furniture[${i}] 必须是对象`);
      return;
    }
    if (typeof entry.room !== 'string' || entry.room.length === 0) {
      errors.push(`furniture[${i}].room 必须是非空字符串`);
    }
    if (!Array.isArray(entry.items)) {
      errors.push(`furniture[${i}].items 必须是数组`);
      return;
    }
    entry.items.forEach((item, j) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        errors.push(`furniture[${i}].items[${j}] 必须是对象`);
        return;
      }
      if (typeof item.id !== 'string' || item.id.length === 0) {
        errors.push(`furniture[${i}].items[${j}].id 必须是非空字符串`);
      }
    });
  });
  return { valid: errors.length === 0, errors };
}

// ---------- 从 LLM 输出中提取 JSON ----------
/**
 * 在文本中定位第一个完整的 {...} 对象（尊重字符串与转义），去除 ```json 代码围栏。
 * @param {string} text
 * @returns {string|null}
 */
export function extractJsonBlock(text) {
  if (typeof text !== 'string') return null;
  const cleaned = text.replace(/```(?:json)?/gi, '');
  const start = cleaned.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let escape = false;
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inStr) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') {
      inStr = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return cleaned.slice(start, i + 1);
    }
  }
  return null;
}

// ---------- 主入口 ----------
/**
 * 解析一句话描述为结构化意图。
 * @param {string} description 用户一句话描述
 * @param {{invoke:function}} llmClient 注入的 LLM 客户端（async invoke(messages, options) -> {content}）
 * @param {object} [options] {model, temperature, maxTokens, maxRetries, fewShot, fewShotPath}
 * @returns {Promise<{intent:object, raw:string, attempts:number}>}
 */
export async function parseIntent(description, llmClient, options = {}) {
  if (!llmClient || typeof llmClient.invoke !== 'function') {
    // [H10] LLM 客户端不可用：开启兜底时直接返回本地规则结果（只做加法：不修改下方重试循环）
    if (options.enableFallback) {
      const fallbackIntent = parseIntentFallback(description);
      return { intent: fallbackIntent, raw: '[fallback] local rule-based (no client)', attempts: 0, fallback: true };
    }
    throw new Error('parseIntent 需要注入 llmClient，且必须提供 async invoke(messages, options) 方法');
  }

  const fewShotData = options.fewShot || loadFewShot(options.fewShotPath);
  const messages = buildPrompt(description, fewShotData);

  const maxRetries = options.maxRetries ?? 3;
  const model = options.model;
  const temperature = options.temperature ?? 0.3;
  const maxTokens = options.maxTokens ?? 2048;

  let lastErrors = [];

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    if (attempt > 1) {
      messages[1].content += `\n\n上次输出不符合要求，错误：${lastErrors.join('；')}，请修正后重新输出严格JSON`;
    }

    // [H10] LLM 调用异常（网络/鉴权/超时）按可重试错误处理：原先直接抛穿整个重试循环，
    //       导致本地兜底（下方 throw 前）在真实 LLM 宕机场景下永远无法触发。
    //       此处仅新增「invoke 抛错」这一此前未覆盖的错误通道，不改动成功返回 / 校验失败重试路径。
    let resp;
    try {
      resp = await llmClient.invoke(messages, { model, temperature, max_tokens: maxTokens });
    } catch (e) {
      lastErrors = ['LLM调用失败: ' + e.message];
      if (attempt === maxRetries) break;
      continue;
    }
    const content = typeof resp === 'string' ? resp : ((resp && resp.content) || '');

    const block = extractJsonBlock(content);
    let intent = null;
    if (block) {
      try {
        intent = JSON.parse(block);
      } catch (e) {
        lastErrors = ['JSON 解析失败: ' + e.message];
      }
    } else {
      lastErrors = ['未能从输出中提取 JSON 对象'];
    }

    if (intent) {
      const v = validateIntent(intent);
      if (v.valid) {
        // [WO-03] 显式规则对账：硬约束优先，冲突显式记录在 conflicts，不静默覆盖
        const rules = extractExplicitRules(description);
        const reconciled = reconcileIntentWithRules(intent, rules);
        return { intent: reconciled.intent, raw: content, attempts: attempt, conflicts: reconciled.conflicts };
      }
      lastErrors = v.errors;
    }

    if (attempt === maxRetries) break;
  }

  // [H10] LLM 失败后本地兜底（只做加法：不修改重试循环，仅在 throw 前追加）
  if (options.enableFallback) {
    const fallbackIntent = parseIntentFallback(description);
    const rules = extractExplicitRules(description);
    const reconciled = reconcileIntentWithRules(fallbackIntent, rules);
    return { intent: reconciled.intent, raw: '[fallback] local rule-based', attempts: maxRetries, fallback: true, conflicts: reconciled.conflicts };
  }

  throw new Error(`parseIntent 在 ${maxRetries} 次尝试后仍未获得合法意图。最后的错误：${lastErrors.join('；')}`);
}

export default {
  BUILDING_TYPES,
  BUILDING_SCALES,
  FURNITURE_IDS,
  ROOM_TYPES,
  loadFewShot,
  buildPrompt,
  validateIntent,
  validateFurniture,
  extractJsonBlock,
  parseIntent,
};
