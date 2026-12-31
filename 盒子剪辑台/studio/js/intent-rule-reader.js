/**
 * intent-rule-reader.js — 显式规则抽取与意图对账（EthosLM 双读思路的本地确定性版本）
 *
 * 作用：在 LLM 解析之外，用纯规则读取用户描述中的硬约束（宽/深/高、层数、对称、
 * 禁用材料等），再与 LLM 输出的 intent 做对账：
 *   - 硬约束冲突时以显式规则为准，同时把 LLM 原值记录到 conflicts（不静默覆盖）；
 *   - 不凭空补全未提及的字段，不改变 LLM 的 type/scale/rooms/features；
 *   - 纯函数、零依赖，可独立测试。
 */

const CN_NUM = { '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10,
  '十一': 11, '十二': 12, '十三': 13, '十四': 14, '十五': 15, '十六': 16, '十七': 17, '十八': 18, '十九': 19, '二十': 20 };

/** 中文材料名 → 标准化方块 id（只覆盖常用硬约束词） */
const MATERIAL_WORDS = [
  ['白色混凝土', 'white_concrete'], ['白混凝土', 'white_concrete'], ['紫色陶瓦', 'purple_glazed_terracotta'],
  ['深色橡木', 'dark_oak_planks'], ['深色橡木板', 'dark_oak_planks'], ['云杉木板', 'spruce_planks'],
  ['白桦木板', 'birch_planks'], ['橡木板', 'oak_planks'], ['橡木', 'oak_planks'], ['木板', 'oak_planks'],
  ['石砖', 'stone_bricks'], ['苔石', 'mossy_cobblestone'], ['圆石', 'cobblestone'], ['深板岩', 'deepslate'],
  ['黑石', 'blackstone'], ['海晶石', 'prismarine'], ['石英', 'quartz_block'], ['砖块', 'brick'], ['红砖', 'brick'],
  ['玻璃', 'glass'], ['石头', 'stone'], ['大理石', 'quartz_block'],
];

function parseNumToken(tok) {
  if (!tok) return null;
  if (/^\d+$/.test(tok)) return parseInt(tok, 10);
  return Object.prototype.hasOwnProperty.call(CN_NUM, tok) ? CN_NUM[tok] : null;
}

function scanMaterials(text) {
  const found = [];
  for (const [word, id] of MATERIAL_WORDS) {
    if (text.includes(word) && !found.includes(id)) found.push(id);
  }
  // 直接出现的英文方块 id
  const lower = text.toLowerCase();
  for (const m of lower.matchAll(/\b([a-z]+_[a-z_]+)\b/g)) {
    if (MATERIAL_WORDS.some(([, id]) => id === m[1]) && !found.includes(m[1])) found.push(m[1]);
  }
  return found;
}

/**
 * 从描述中抽取显式规则。
 * @param {string} description
 * @returns {{constraints:object, forbiddenMaterials:string[], hits:object[]}}
 */
export function extractExplicitRules(description) {
  const text = String(description || '');
  const constraints = {};
  const hits = [];

  const pickDim = (keys) => {
    for (const key of keys) {
      const re = new RegExp(`(?:${key})\\s*[:：]?\\s*(\\d{1,2})\\s*(?:格|米|m|M)?`);
      const m = text.match(re);
      if (m) {
        const v = parseInt(m[1], 10);
        if (v >= 3 && v <= 60) return v;
      }
    }
    return null;
  };
  const width = pickDim(['宽度', '面宽', '宽']);
  if (width != null) { constraints.width = width; hits.push({ field: 'constraints.width', value: width }); }
  const depth = pickDim(['进深', '深度', '深']);
  if (depth != null) { constraints.depth = depth; hits.push({ field: 'constraints.depth', value: depth }); }
  const height = pickDim(['高度', '层高', '高']);
  if (height != null) { constraints.height = height; hits.push({ field: 'constraints.height', value: height }); }

  // 层数：优先中文/阿拉伯数字“N层”，并处理单层/双层
  let floors = null;
  const fm = text.match(/(\d+|[一二两三四五六七八九十]{1,3})\s*层/);
  if (fm) floors = parseNumToken(fm[1]);
  else if (/单层|一层|平房/.test(text)) floors = 1;
  else if (/双层|两层|复式/.test(text)) floors = 2;
  else if (/三层|三层楼/.test(text)) floors = 3;
  if (floors != null && floors >= 1 && floors <= 6) {
    constraints.floors = floors;
    hits.push({ field: 'constraints.floors', value: floors });
  }

  // 对称性
  if (/不对称/.test(text)) { constraints.symmetrical = false; hits.push({ field: 'constraints.symmetrical', value: false }); }
  else if (/对称/.test(text)) { constraints.symmetrical = true; hits.push({ field: 'constraints.symmetrical', value: true }); }

  // 禁用材料：不要/不用/禁止/避免/排除... 后的短句中扫描材料词
  const forbidden = [];
  const forbidRe = /(?:不要用?|不用|别用|禁止(?:使用)?|避免(?:使用)?|不得使用|不能使用|排除)\s*([^，。,.；;！!？?\n]+)/g;
  let mm;
  while ((mm = forbidRe.exec(text))) {
    for (const id of scanMaterials(mm[1])) {
      if (!forbidden.includes(id)) forbidden.push(id);
    }
  }
  if (forbidden.length > 0) {
    constraints.forbiddenMaterials = forbidden;
    hits.push({ field: 'constraints.forbiddenMaterials', value: forbidden });
  }

  return { constraints, forbiddenMaterials: forbidden, hits };
}

/**
 * 将显式规则与 LLM intent 对账。硬约束优先；冲突写入 conflicts。
 * @param {object} intent LLM 或 fallback 输出
 * @param {{constraints:object, forbiddenMaterials:string[], hits:object[]}} rules
 * @returns {{intent:object, conflicts:Array<{field:string,llm:any,rule:any,resolution:string}>}}
 */
export function reconcileIntentWithRules(intent, rules) {
  const out = intent && typeof intent === 'object' ? { ...intent } : {};
  out.constraints = (out.constraints && typeof out.constraints === 'object' && !Array.isArray(out.constraints))
    ? { ...out.constraints } : {};
  out.materials = Array.isArray(out.materials) ? [...out.materials] : [];
  const conflicts = [];
  const explicit = (rules && rules.constraints) || {};

  for (const key of ['width', 'depth', 'height', 'floors', 'symmetrical']) {
    if (explicit[key] === undefined) continue;
    const prev = out.constraints[key];
    if (prev !== undefined && prev !== explicit[key]) {
      conflicts.push({
        field: `constraints.${key}`,
        llm: prev,
        rule: explicit[key],
        resolution: 'explicit_rule_overrides_llm',
      });
    }
    out.constraints[key] = explicit[key];
  }

  const forbidden = Array.isArray(explicit.forbiddenMaterials) ? explicit.forbiddenMaterials : [];
  for (const id of forbidden) {
    const before = out.materials.length;
    out.materials = out.materials.filter((m) => m !== id);
    if (out.materials.length !== before) {
      conflicts.push({
        field: 'materials',
        llm: id,
        rule: 'forbidden_material',
        resolution: 'removed_from_materials',
      });
    }
  }

  return { intent: out, conflicts };
}

export default { extractExplicitRules, reconcileIntentWithRules };