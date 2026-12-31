/**
 * building-mapper.js — L2 参数映射模块
 *
 * 职责：把 L0 输出的「结构化意图 intent」纯查表映射为下游规则引擎参数。
 * 本模块不做任何生成算法，只做 intent -> 规则引擎参数 的查表转换。
 *
 * 输入契约（L0 intent）:
 *   {
 *     type:        'house'|'castle'|'tower'|'church'|'modern',
 *     scale:       'tiny'|'small'|'medium'|'large'|'huge',
 *     style:       字符串,
 *     materials:   [字符串],
 *     rooms:       [字符串],
 *     features:    [字符串],
 *     constraints: { width?, depth?, height? }
 *   }
 *
 * 输出契约（规则引擎参数，对齐 server-grammar.mjs handleGrammarGenerate）:
 *   {
 *     ruleFile:         规则文件名(不含后缀),
 *     width:            正整数, 3-60,
 *     depth:            正整数, 3-60,
 *     height:           正整数, 4-60,
 *     seed:             整数,
 *     materialOverrides:{ wall, roof, foundation, ... },
 *     terminalHints:    [{ feature, terminal, position_hint }, ...]
 *   }
 *
 * 硬约束：纯数据 + 纯函数；映射逻辑全部查表；除默认值兜底外不写硬编码分支。
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_MAPPING_PATH = join(HERE, '..', 'data', 'intent-mapping.json');

/* ================ 尺寸合法范围（与 server-grammar.mjs parseSize 对齐） ================ */
const SIZE_LIMITS = {
  width:  { min: 3, max: 60 },
  depth:  { min: 3, max: 60 },
  height: { min: 4, max: 60 },
};

/* ================ 映射数据缓存（按路径缓存） ================ */
const mappingCache = new Map();

/**
 * 读取（并缓存）intent-mapping.json。
 * @param {string} [path] 自定义 JSON 路径；缺省使用本模块 ../data/intent-mapping.json
 * @returns {Promise<object>} mapping 对象
 */
export async function loadMappingData(path) {
  const target = path || DEFAULT_MAPPING_PATH;
  if (mappingCache.has(target)) return mappingCache.get(target);
  const raw = await readFile(target, 'utf8');
  const data = JSON.parse(raw);
  mappingCache.set(target, data);
  return data;
}

/* ================ 内部工具 ================ */

/**
 * 把任意值钳制到 [min, max] 的整数区间；非法输入返回 fallback。
 * @param {*} value
 * @param {number} fallback
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clampSize(value, fallback, min, max) {
  let out = fallback;
  if (value !== undefined && value !== null && value !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) out = Math.round(n);
  }
  return Math.min(max, Math.max(min, out));
}

/**
 * 解析 seed：合法整数则透传，否则生成 0-99999 随机整数。
 * @param {*} seed
 * @returns {number}
 */
function resolveSeed(seed) {
  if (Number.isInteger(seed)) return seed;
  return Math.floor(Math.random() * 100000);
}

/* ================ 主映射函数 ================ */

/**
 * 把 L0 结构化意图查表映射为规则引擎参数。
 * @param {object} intent L0 结构化意图
 * @param {object} mappingData loadMappingData() 返回的映射表
 * @param {object} [options] { seed? }
 * @returns {{ruleFile:string, width:number, depth:number, height:number,
 *            seed:number, materialOverrides:object, terminalHints:Array}}
 */
export function mapIntentToParams(intent, mappingData, options) {
  intent = intent || {};
  mappingData = mappingData || {};
  options = options || {};

  // 1. type -> 规则文件名（兜底 house）
  const ruleFile = mappingData.type_to_rule[intent.type] || 'house';

  // 2. scale -> 默认尺寸（兜底 medium）
  const size = mappingData.scale_to_size[intent.scale] || mappingData.scale_to_size.medium;

  // 3. 默认尺寸 + constraints 显式覆盖（越界钳制到合法范围）
  const constraints = intent.constraints || {};
  const width  = clampSize(constraints.width,  size.width,  SIZE_LIMITS.width.min,  SIZE_LIMITS.width.max);
  const depth  = clampSize(constraints.depth,  size.depth,  SIZE_LIMITS.depth.min,  SIZE_LIMITS.depth.max);
  const height = clampSize(constraints.height, size.height, SIZE_LIMITS.height.min, SIZE_LIMITS.height.max);

  // 4. seed
  const seed = resolveSeed(options.seed);

  // 5. style -> 材质覆盖表（兜底 default -> {}）
  const materialOverrides =
    mappingData.style_to_materials[intent.style] ||
    mappingData.style_to_materials.default ||
    {};

  // 6. features[] -> terminalHints[]（逐个查表，收集命中项）
  const terminalHints = [];
  const features = Array.isArray(intent.features) ? intent.features : [];
  for (const feature of features) {
    const hit = mappingData.feature_to_terminal_hint[feature];
    if (hit) terminalHints.push({ feature, ...hit });
  }

  // [WO-03B] 风格卡：style 展开为屋顶形态/坡度、窗形、柱式、装饰密度（数据表驱动，兜底 default）
  const styleTables = mappingData.style_to_card || {};
  const styleCard = styleTables[intent.style] || styleTables.default || null;

  return { ruleFile, width, depth, height, seed, materialOverrides, terminalHints, styleCard };
}
