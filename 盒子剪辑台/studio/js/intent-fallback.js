// ============================================================
// [H10] intent-fallback.js — LLM 不可用时的本地规则兜底解析器
//
// 背景：parseIntent（js/building-intent.js）强依赖 LLM，LLM 不可用时
//       重试耗尽后直接 throw，端点返回 502。这是整条建筑生成链路最脆弱的单点。
//       （见 docs/复盘-完整报告.md「六、兜底清单 / 6.4 catch吞错误」）
//
// 本模块职责：当 LLM 失败时，根据自然语言描述中的关键词，用纯规则推断出一个
//       结构化意图（intent），保证下游 L1 情景判定 / L2 参数映射 / 规则引擎 /
//       顺序构建管线仍能继续生成建筑，而不是直接 502。
//
// 注意：兜底结果基于关键词粗匹配，可能不如 LLM 精确；仅作为降级保底，
//       优先级低于 LLM 正常返回。返回的 intent 必须通过 building-intent.js 的
//       validateIntent 校验（type/scale/style/materials/rooms/features/constraints 齐全）。
//
// 纯 ESM、零浏览器依赖、零项目依赖、纯函数风格。
// ============================================================

// ---------- 建筑类型关键词表（按优先级从上到下匹配，默认 house） ----------
// 每项: { type, keywords }。顺序即优先级：tower/church/castle/modern，其余回落 house。
const TYPE_KEYWORDS = [
  { type: 'tower',   keywords: ['塔', '瞭望', '塔楼', '灯塔', 'tower'] },
  { type: 'church',  keywords: ['教堂', '礼拜', '教会', 'church', 'cathedral'] },
  { type: 'castle',  keywords: ['城堡', '要塞', '堡垒', '古堡', 'castle', 'fortress'] },
  { type: 'modern',  keywords: ['现代', '简约', '极简', 'modern', 'minimalist'] },
];

// ---------- 各建筑类型的默认参数（贴近 data/intent-fewshot.json 示例） ----------
const TYPE_PRESETS = {
  house: {
    style: 'rustic',
    materials: ['oak_planks', 'cobblestone', 'glass'],
    rooms: ['bedroom', 'living_room', 'kitchen', 'bathroom'],
    features: ['chimney', 'porch'],
  },
  castle: {
    style: 'medieval',
    materials: ['stone_bricks', 'cobblestone', 'iron_bars', 'torch'],
    rooms: ['great_hall', 'throne_room', 'bedroom', 'kitchen'],
    features: ['moat', 'tower', 'battlements'],
  },
  tower: {
    style: 'wizard_fantasy',
    materials: ['stone_bricks', 'cobblestone', 'glass', 'glowstone'],
    rooms: ['bedroom', 'library', 'storage'],
    features: ['spire', 'balcony'],
  },
  church: {
    style: 'gothic',
    materials: ['stone_bricks', 'stained_glass', 'oak_planks'],
    rooms: ['bedroom', 'storage', 'hallway'],
    features: ['spire', 'stained_glass', 'cross'],
  },
  modern: {
    style: 'minimalist',
    materials: ['concrete', 'glass', 'steel'],
    rooms: ['living_room', 'bedroom', 'kitchen', 'bathroom', 'study'],
    features: ['flat_roof', 'balcony'],
  },
};

// ---------- 规模（尺寸）预设 ----------
// 命中 small → 小尺寸；命中 large → 大尺寸；否则默认中等。
// 尺寸会同时写到顶层与 constraints（constraints 供 L2 mapper 覆盖默认尺寸读取）。
const SIZE_PRESETS = {
  small:  { width: 8,  depth: 6,  height: 6,  scale: 'small' },
  large:  { width: 14, depth: 10, height: 12, scale: 'large' },
  medium: { width: 10, depth: 8,  height: 8,  scale: 'medium' },
};
const SMALL_KEYWORDS = ['小', '迷你', '微型', 'small', 'tiny'];
const LARGE_KEYWORDS = ['大', '巨型', '宏伟', '高大', 'large', 'huge', 'grand'];

// ---------- 房间关键词 → 标准房间名（提取到 intent.rooms） ----------
const ROOM_KEYWORDS = [
  { room: 'bedroom',     keywords: ['卧室', '睡房', '主卧', 'bedroom'] },
  { room: 'kitchen',      keywords: ['厨房', '灶台', 'kitchen'] },
  { room: 'living_room', keywords: ['客厅', '起居室', '堂屋', 'living'] },
  { room: 'dining_room', keywords: ['餐厅', '饭厅', 'dining'] },
  { room: 'bathroom',    keywords: ['浴室', '卫生间', '洗手间', 'bathroom'] },
  { room: 'study',       keywords: ['书房', '工作室', 'study', 'office'] },
  { room: 'storage',     keywords: ['储藏', '储物', '仓库', 'storage'] },
  { room: 'hallway',     keywords: ['走廊', '过道', 'hallway'] },
];

// ---------- 中文数字 → 楼层数 ----------
const CN_FLOOR_NUM = { '一': 1, '两': 2, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };

/**
 * 判断描述是否命中任一关键词（大小写不敏感）。
 * @param {string} desc
 * @param {string[]} keywords
 * @returns {boolean}
 */
function matchesAny(desc, keywords) {
  const lower = desc.toLowerCase();
  return keywords.some((k) => lower.includes(k.toLowerCase()));
}

/**
 * 从描述中提取楼层数：匹配「N层」「N楼」（阿拉伯数字或中文数字）。
 * 例如 "两层"→2、"三层"→3、"五层"→5、"3层"→3。
 * @param {string} desc
 * @returns {number|null}
 */
function extractFloors(desc) {
  // 阿拉伯数字：如 "3层" "5楼"
  const m = desc.match(/(\d+)\s*[层楼]/);
  if (m) return parseInt(m[1], 10);
  // 中文数字：如 "两层" "三层" "五层"
  for (const ch of Object.keys(CN_FLOOR_NUM)) {
    if (desc.includes(ch + '层') || desc.includes(ch + '楼')) return CN_FLOOR_NUM[ch];
  }
  return null;
}

/**
 * 根据楼层数修正高度（保证楼层语义落到 height 上）。
 * 规则：两层 → height 至少 8；三层及以上 → height 至少 12。
 * @param {number} baseHeight 尺寸预设的基础高度
 * @param {number|null} floors 楼层数
 * @returns {number}
 */
function resolveHeight(baseHeight, floors) {
  let h = baseHeight;
  if (floors != null) {
    if (floors >= 3) h = Math.max(h, 12);
    else if (floors === 2) h = Math.max(h, 8);
  }
  return h;
}

/**
 * LLM 不可用时的本地规则兜底：把一句话描述粗匹配成结构化 intent。
 * 返回字段对齐 building-intent.js 的 validateIntent 契约：
 *   { type, scale, style, materials[], rooms[], features[], furniture[],
 *     width, depth, height, constraints{width,depth,height,floors?} }
 * 其中 constraints.width/depth/height 供 L2 mapper（building-mapper.js）读取并覆盖默认尺寸。
 *
 * @param {string} description 用户一句话描述
 * @returns {object} 可通过 validateIntent 的结构化意图
 */
export function parseIntentFallback(description) {
  const desc = typeof description === 'string' ? description : '';

  // 1. 建筑类型（按优先级匹配，默认 house）
  let type = 'house';
  for (const entry of TYPE_KEYWORDS) {
    if (matchesAny(desc, entry.keywords)) { type = entry.type; break; }
  }

  // 2. 尺寸预设（大 / 小 / 默认中等）
  let size = SIZE_PRESETS.medium;
  if (matchesAny(desc, LARGE_KEYWORDS)) size = SIZE_PRESETS.large;
  else if (matchesAny(desc, SMALL_KEYWORDS)) size = SIZE_PRESETS.small;

  // 3. 楼层 → 修正 height
  const floors = extractFloors(desc);
  const width = size.width;
  const depth = size.depth;
  const height = resolveHeight(size.height, floors);

  // 4. 类型默认参数
  const preset = TYPE_PRESETS[type];

  // 5. 房间：类型默认 + 描述中提取（去重）
  const rooms = [...preset.rooms];
  for (const entry of ROOM_KEYWORDS) {
    if (matchesAny(desc, entry.keywords) && !rooms.includes(entry.room)) {
      rooms.push(entry.room);
    }
  }

  // 6. 组装 intent（字段齐全以通过 validateIntent）
  const constraints = { width, depth, height };
  if (floors != null) constraints.floors = floors;

  return {
    type,
    scale: size.scale,
    style: preset.style,
    materials: [...preset.materials],
    rooms,
    features: [...preset.features],
    furniture: [],
    // 顶层镜像尺寸（兜底返回形状；权威尺寸以 constraints 为准供 mapper 读取）
    width,
    depth,
    height,
    constraints,
  };
}

export default { parseIntentFallback };
