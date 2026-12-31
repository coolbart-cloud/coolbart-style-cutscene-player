/**
 * shot-key.js — 宏文本 `shot=` 景别值的**单一归一化出口**（第211轮）
 * ============================================================
 * 存在理由（本轮追溯复盘实测发现）：
 *   宏文本 shot= 值存在「归一化真空」——parse/serialize/storyboardToMacro 三处全是
 *   纯透传，而消费端 resolveShotKey（cinematic-grammar.js:678）是「两层精确匹配 +
 *   静默兜底 MEDIUM」。后果：
 *     · `shot=OTS`（大写别名）→ 静默变 MEDIUM，过肩镜头无声降级
 *     · `shot=不存在xyz`  → 静默变 MEDIUM，无任何告警
 *   且存在**双轨冲突**：同一 `OTS`，文本轨静默错，节点轨（cut-player 的
 *   normalizeCamEnumValue）却能正确归一为 OVER_SHOULDER。
 *
 * ★ 单一真值源纪律：本模块**零新映射表**，全部从既有三表派生：
 *     SHOT_DISTANCE   （cinematic-grammar.js:95）  15 个大写正式键
 *     SHOT_ALIAS      （cinematic-grammar.js:633） 71 条别名→大写
 *     SHOT_MACRO_SHOT （translation-agent.js:2399）15 个大写→小写宏值
 *   与消费端 resolveShotKey、官方产出口径 SHOT_MACRO_SHOT 同源，不会漂移。
 *
 * 本模块职责（纯函数、零 IO、零 LLM，可被 Node 与浏览器同时 import）：
 *   1. normalizeShotKeyStrict(v) —— 宽入口严格归一（大写/小写/中文/连字符宽容），
 *      **失败返回 null 不兜底**（区别于 resolveShotKey 的静默 MEDIUM，让调用方能留痕）
 *   2. shotKeyToMacro(key)       —— 大写规范 key → 小写宏值（序列化侧唯一桥）
 *   3. macroShotToShotKey(v)     —— 小写宏值/任意输入 → 大写规范 key（严格版）
 *
 * ★ 与 resolveShotKey 的分工（重要，勿混）：
 *   resolveShotKey = 消费端兜底语义（非法值静默回落 MEDIUM），受回归 832/0 保护，
 *     **绝对不能改**（cut-player.js:209 铁律）。
 *   本模块 = 生产侧/入口侧严格校验，负责在「值还没进宏文本前」把非法值挡住或留痕，
 *     两者互补：一个兜底保不崩，一个严格保不静默错。
 */

import { SHOT_ALIAS, SHOT_DISTANCE, normalizeShotKeyByTables } from '../cinematic-grammar.js?v=202612292140';
import { SHOT_MACRO_SHOT } from '../translation-agent.js?v=202612292140';

/** 15 个大写正式键（从 SHOT_DISTANCE 派生，与 node-registry SHOT_TYPES_15 同集） */
export const SHOT_KEYS_15 = Object.freeze(Object.keys(SHOT_DISTANCE));

/** 大写规范 key → 小写宏值（官方产出口径，translation-agent 的 SHOT_MACRO_SHOT 原样再导出） */
export const SHOT_KEY_TO_MACRO = Object.freeze({ ...SHOT_MACRO_SHOT });

/** 小写宏值 → 大写规范 key（从 SHOT_MACRO_SHOT 反查派生，零手写） */
export const SHOT_MACRO_TO_KEY = Object.freeze(
  Object.fromEntries(Object.entries(SHOT_MACRO_SHOT).map(([k, v]) => [v, k]))
);

/**
 * 宽入口严格归一：接受大写正式键 / 小写宏值 / SHOT_ALIAS 71 条别名（含中文）/
 * 大小写混合 / 连字符与空格变体，统一返回**大写规范 key**。
 *
 * ★ 与 storyboard-ir 私有版 resolveShotKey 的行为等价（含连字符宽容 + 失败返 null），
 *   本函数即该私有实现的正式归宿（消除「同名不同行为」）。
 *
 * @param {*} v 任意输入（string 优先，其他类型一律 null）
 * @returns {string|null} 大写规范 key；识别失败返回 null（**不兜底**）
 */
export function normalizeShotKeyStrict(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;

  // 第101轮 W4：核心归一改为调用 cinematic-grammar.normalizeShotKeyByTables
  //   （macro-system 解析告警 / lint 共用同一实现，单一真源，避免两份逻辑漂移）。
  //   它覆盖：18 大写键 / SHOT_ALIAS 别名（含全部 15 个官方小写宏值）/ 小写别名 /
  //   大小写+连字符宽松 + 去下划线紧凑匹配。
  const byTables = normalizeShotKeyByTables(s);
  if (byTables) return byTables;

  // 保留第三层：官方小写宏值反查（若 SHOT_MACRO_SHOT 新增了 SHOT_ALIAS 未登记的键，仍可归一）
  if (SHOT_MACRO_TO_KEY[s]) return SHOT_MACRO_TO_KEY[s];

  return null;   // ★ 严格：不兜底，由调用方决定留痕/丢弃/报错
}

/**
 * 大写规范 key → 小写宏值（序列化侧唯一桥）。
 * 输入非法/未知 key 时返回 null（调用方应留痕，不写非法值进宏文本）。
 * @param {string} key 大写规范 key（如 MEDIUM_CLOSE_UP）
 * @returns {string|null} 小写宏值（如 medium_close）；无映射返回 null
 */
export function shotKeyToMacro(key) {
  if (typeof key !== 'string') return null;
  return SHOT_KEY_TO_MACRO[key] || null;
}

/**
 * 小写宏值/任意输入 → 大写规范 key（normalizeShotKeyStrict 的语义化别名）。
 * @param {*} v
 * @returns {string|null}
 */
export function macroShotToShotKey(v) {
  return normalizeShotKeyStrict(v);
}

/**
 * 校验：输入是否为合法 shot= 值（任意口径）。
 * 供 lint/IR 校验调用——把「静默 MEDIUM」变成「显式拒绝」。
 * @param {*} v
 * @returns {{ ok: boolean, key: string|null, reason: string }}
 */
export function checkShotValue(v) {
  const key = normalizeShotKeyStrict(v);
  if (key) return { ok: true, key, reason: '' };
  return {
    ok: false,
    key: null,
    reason: `非法景别值 "${v}"（合法：15 个大写键 / 71 条别名 / 15 个官方小写宏值，见 shot-key.js）`,
  };
}

/** 归一化 + 桥接的一站式：任意输入 → 可直接写进宏文本的小写值 */
export function toMacroShotValue(v) {
  const key = normalizeShotKeyStrict(v);
  if (!key) return null;
  return SHOT_KEY_TO_MACRO[key] || key.toLowerCase();
}
