/**
 * scene-types.js — 分镜/宏 IR 共享的场景类型受控枚举与别名归一。
 *
 * 单一真源：storyboard-ir.js 与 macro-ir.js 必须从这里取 SCENE_TYPES；
 * 禁止在两个文件各写一份枚举或各写一套中文别名。
 * 规则：中文/英文别名只做确定性归一，未知场景名保留原值，由 IR 校验显式报错，
 * 不再静默回落 plains 或直接透传给下游。
 */
export const SCENE_TYPES = Object.freeze([
  'plains', 'castle', 'village', 'forest', 'bridge', 'tower', 'camp', 'mountain', 'interior',
]);

/**
 * 别名表：按顺序匹配，phrase-level，不使用单字“桥”等容易误伤动作名（如“过桥摔”）的关键词。
 * 码头/渡口/桥岸/船只归 bridge（保留 P-94 G8 既有语义）；室内生活场景归 interior。
 */
export const SCENE_TYPE_ALIASES = Object.freeze([
  { type: 'bridge', pattern: /bridge|码头|渡口|河岸|江边|港口|港湾|栈桥|趸船|甲板|船舱|帆船|船帆|收帆|桥岸|桥边|桥上|石桥|木桥|桥头|桥面|廊桥/ },
  { type: 'castle', pattern: /castle|城堡|王宫|宫殿|城楼|要塞|堡垒/ },
  { type: 'village', pattern: /village|村庄|村子|村落|小镇|集镇|集市|客栈|民居/ },
  { type: 'forest', pattern: /forest|森林|树林|密林|竹林|林间|林地/ },
  { type: 'tower', pattern: /tower|塔楼|高塔|钟楼|瞭望塔|灯塔/ },
  { type: 'camp', pattern: /camp|营地|军营|帐篷|山寨|篝火旁/ },
  { type: 'mountain', pattern: /mountain|山脉|山地|山谷|山顶|悬崖|山坡|雪山/ },
  { type: 'interior', pattern: /interior|室内|屋内|房间|客厅|卧室|厨房|咖啡馆|餐厅|咖啡馆内|酒馆|大厅|走廊|教室里|办公室/ },
  { type: 'plains', pattern: /plains|grassland|meadow|草原|平原|草地|牧场|旷野|原野|荒原/ },
]);

export function canonicalizeSceneType(type) {
  if (typeof type !== 'string') return type;
  const raw = type.trim();
  if (!raw) return raw;
  const lower = raw.toLowerCase();
  if (SCENE_TYPES.includes(lower)) return lower;
  for (const item of SCENE_TYPE_ALIASES) {
    if (item.pattern.test(raw)) return item.type;
  }
  // 未知别名不猜、不回落：保留归一后的原值，交给 validate*IR 显式报错。
  return lower;
}

export function isSceneType(type) {
  return typeof type === 'string' && SCENE_TYPES.includes(type);
}

export default { SCENE_TYPES, SCENE_TYPE_ALIASES, canonicalizeSceneType, isSceneType };