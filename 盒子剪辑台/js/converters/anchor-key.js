/**
 * anchor-key.js — 镜头锚点（anchor=）的**单一归一化出口**（第215轮）
 * ============================================================
 * 存在理由（本轮追溯复盘实测发现）：
 *   宏文本 `anchor=` 值此前**三环节全空**——macro-ir 的 schema 声明了 anchor 字段，
 *   但 normalize 不归一、validate 不校验、serialize 纯透传。实测：
 *     anchor=HEAD（大写）/ anchor=头（中文）/ anchor=xyz（自造）全部 ok=true 直接写出。
 *   失效链路（与 shotType 静默兜底同构）：
 *     resolveAnchorWorldPosition(char, 'HEAD') → ANCHOR_GROUPS['HEAD'] 为 undefined
 *     → 返回 null → anchorPos=null → 镜头**静默退回默认取景**，无任何告警。
 *
 * ★ 单一真值源纪律：本模块**零新映射表**，全部从既有两表派生：
 *     ANCHOR_GROUPS （cinematic-grammar.js）30 个小写锚点 id（15 语义 + 15 扩展：趾/指/服装/道具）
 *       + 中文 label + 英文别名
 *     ANCHOR_LEXICON（cinematic-grammar.js）中英文正则 → 锚点 id
 *   与消费端 resolveAnchorWorldPosition 同源，不会漂移。
 *   ★ 第33轮·工单E：数量口径从 15 归一到 ANCHOR_GROUPS 实际值（骨架扩展后锚点表已 30 项，
 *     本模块注释/文案仍写 15 造成三层口径分裂——30(表)/15(文案)/0(预设)。现在计数全部动态派生。
 *
 * 本模块职责（纯函数、零 IO、零 LLM）：
 *   1. normalizeAnchorKeyStrict(v) —— 宽入口严格归一（大写/小写/中文/英文别名宽容），
 *      **失败返回 null 不兜底**（让调用方能留痕/拒绝，而不是静默失效）
 *   2. anchorKeyToMacro(key) —— 小写锚点 id → 宏文本值（同一口径，恒等出口）
 *   3. checkAnchorValue(v) —— 校验入口，返回 { ok, key, reason }
 *
 * ★ 与 resolveAnchorWorldPosition 的分工（重要，勿混）：
 *   resolveAnchorWorldPosition = 消费端（查不到返回 null，受回归保护，不能改）
 *   本模块 = 生产侧/入口侧严格校验，负责在「值还没进宏文本前」挡住非法值，
 *     两者互补：一个静默失效保不崩，一个严格保不静默错。
 */

import { ANCHOR_GROUPS, ANCHOR_LEXICON } from '../cinematic-grammar.js?v=202612292140';

/** 小写锚点 id 集（从 ANCHOR_GROUPS 派生，与消费端同集；第33轮工单E：15→30 实为全量） */
export const ANCHOR_KEYS = Object.freeze(Object.keys(ANCHOR_GROUPS));
/** 旧名兼容别名（历史 import 点仍在用；语义 = 全量锚点 id，非 15） */
export const ANCHOR_KEYS_15 = ANCHOR_KEYS;

/** 中文 label → 锚点 id（从 ANCHOR_GROUPS 的 label 派生，零手写） */
export const ANCHOR_CN_TO_KEY = Object.freeze(
  Object.fromEntries(Object.entries(ANCHOR_GROUPS).map(([k, def]) => [def.label, k]))
);

/** 英文别名词 → 锚点 id（从 ANCHOR_GROUPS 的 en 字段拆词派生，零手写） */
export const ANCHOR_EN_TO_KEY = Object.freeze((() => {
  const m = {};
  for (const [k, def] of Object.entries(ANCHOR_GROUPS)) {
    for (const w of String(def.en || '').split(',')) {
      const t = w.trim().toLowerCase();
      if (t) m[t] = k;
    }
  }
  return m;
})());

/**
 * 宽入口严格归一：接受全部锚点 id（30）/ 大写变体 / 中文 label / 英文别名 / 连字符变体，
 * 统一返回**小写锚点 id**。
 * @param {*} v 任意输入
 * @returns {string|null} 小写锚点 id；识别失败返回 null（**不兜底**）
 */
export function normalizeAnchorKeyStrict(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;

  // 第一层：已是正式小写 id（全量 30）
  if (ANCHOR_GROUPS[s]) return s;

  // 第二层：中文 label 精确（头/全身/上半身/左手/...）
  if (ANCHOR_CN_TO_KEY[s]) return ANCHOR_CN_TO_KEY[s];

  // 第三层：大小写 + 连字符/空格宽容（HEAD → head、Left-Hand → left_hand）
  const lower = s.toLowerCase().replace(/[\s-]+/g, '_');
  if (ANCHOR_GROUPS[lower]) return lower;
  const compact = lower.replace(/_/g, '');
  const compactHit = ANCHOR_KEYS.find(k => k.replace(/_/g, '') === compact);
  if (compactHit) return compactHit;

  // 第四层：英文别名词（head/face/left hand/torso/...）
  if (ANCHOR_EN_TO_KEY[lower]) return ANCHOR_EN_TO_KEY[lower];
  const spaced = lower.replace(/_/g, ' ');
  if (ANCHOR_EN_TO_KEY[spaced]) return ANCHOR_EN_TO_KEY[spaced];

  // 第五层：ANCHOR_LEXICON 正则词典（兜底识别中英文自由文本，如「左手掌」）
  for (const { pattern, anchor } of ANCHOR_LEXICON) {
    if (pattern.test(s)) return anchor;
  }

  return null;   // ★ 严格：不兜底，由调用方决定留痕/丢弃/报错
}

/**
 * 小写锚点 id → 宏文本 anchor= 值（序列化侧唯一出口）。
 * 输入非法/未知 id 时返回 null（调用方应留痕，不写非法值进宏文本）。
 */
export function anchorKeyToMacro(key) {
  if (typeof key !== 'string') return null;
  return ANCHOR_GROUPS[key] ? key : null;
}

/**
 * 校验：输入是否为合法 anchor 值（任意口径）。
 * 供 lint/IR 校验调用——把「静默失效」变成「显式拒绝」。
 * @returns {{ ok: boolean, key: string|null, reason: string }}
 */
export function checkAnchorValue(v) {
  const key = normalizeAnchorKeyStrict(v);
  if (key) return { ok: true, key, reason: '' };
  return {
    ok: false,
    key: null,
    reason: `非法锚点值 "${v}"（合法：${Object.keys(ANCHOR_GROUPS).length} 个锚点 id / 中文部位名 / 英文别名，见 anchor-key.js）`,
  };
}

/** 一站式：任意输入 → 可直接写进宏文本的 anchor= 值 */
export function toMacroAnchorValue(v) {
  return normalizeAnchorKeyStrict(v);
}
