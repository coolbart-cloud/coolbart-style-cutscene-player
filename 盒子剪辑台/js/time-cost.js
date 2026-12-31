// ============================================================================
// 时间成本表（第92轮）—— 1→2 定镜长与 2→3 排动作共用的同一张表。
//
// 职责（一句一事）：
//   1. 台词秒数：中文对白按 语速档折算（字数/语速 + 起收）。
//   2. 动作自然时长：从 js/actions/*.js 的 duration 导出动态收集，不复制数据。
//
// 单一真源声明：
//   动作自然时长唯一真源 = js/actions/*.js 各模块的 duration 导出。
//   本模块只聚合查询，禁写第二份动作时长字面量。
//   planSocialBeats（translation-agent.js）与 1→2 时长公式消费本表。
//
// 外部对照口径（第92轮取证）：
//   台词语速 8 字/秒 + 起收 1s，对齐 short-drama-skills「round(字数÷8)+1s」。
//   镜长窗口 2.5–8s 对齐 js/prompt-kb/rules.json 既有区间。
// ============================================================================

import * as waving from './actions/waving.js?v=202612292140';
import * as nodding from './actions/nodding.js?v=202612292140';
import * as bowing from './actions/bowing.js?v=202612292140';
import * as cheering from './actions/cheering.js?v=202612292140';
import * as pointing from './actions/pointing.js?v=202612292140';
import * as casting from './actions/casting.js?v=202612292140';
import * as dodge from './actions/dodge.js?v=202612292140';
import * as sitting from './actions/sitting.js?v=202612292140';
import * as standing from './actions/standing.js?v=202612292140';
import * as jumping from './actions/jumping.js?v=202612292140';
import * as stretching from './actions/stretching.js?v=202612292140';
import * as shrugging from './actions/shrugging.js?v=202612292140';
import * as shaking_head from './actions/shaking_head.js?v=202612292140';
import * as looking_around from './actions/looking_around.js?v=202612292140';
import * as kicking from './actions/kicking.js?v=202612292140';
import * as attacking from './actions/attacking.js?v=202612292140';
import * as uppercutting from './actions/uppercutting.js?v=202612292140';
import * as backstepping from './actions/backstepping.js?v=202612292140';
import * as stagger from './actions/stagger.js?v=202612292140';
import * as hit from './actions/hit.js?v=202612292140';
import * as dodging_weapon from './actions/dodging_weapon.js?v=202612292140';
import * as stop from './actions/stop.js?v=202612292140';
import { getActionMeta } from './node-registry.js?v=202612292140';

// 位姿类动作（face/look_at）没有帧表时长，成本取摆位 0.3s。
// talk 是循环说话体态，没有独立动作模块；默认窗口以 node-registry 为唯一真源。
const FIXED_COST = {
  face: 0.3,
  look_at: 0.3,
  talk: getActionMeta('talk')?.duration,
};

const MODULE_COST = {};
for (const m of [waving, nodding, bowing, cheering, pointing, casting, dodge,
  sitting, standing, jumping, stretching, shrugging, shaking_head, looking_around,
  kicking, attacking, uppercutting, backstepping, stagger, hit, dodging_weapon, stop]) {
  if (m && m.id && typeof m.duration === 'number') MODULE_COST[m.id] = m.duration;
}
// 模块 id 与文件名一致（waving/dodge/…）；宏动词 → 模块 id 映射一处、显式列出。
const VERB_TO_MODULE = {
  wave: 'waving', nod: 'nodding', bow: 'bowing', cheer: 'cheering',
  point: 'pointing', cast: 'casting', dodge: 'dodge', sit: 'sitting',
  stand: 'standing', jump: 'jumping', stretch: 'stretching',
  shrug: 'shrugging', shake_head: 'shaking_head', look_around: 'looking_around',
  kick: 'kicking', attack: 'attacking', uppercut: 'uppercutting',
  backstep: 'backstepping', stagger: 'stagger', hit: 'hit',
  dodge_weapon: 'dodging_weapon', stop: 'stop',
};

/** 查宏动作动词的自然时长；查不到返回 null（调用方显式兜底，禁静默编数）。 */
export function actionNaturalCost(verb) {
  if (FIXED_COST[verb] != null) return FIXED_COST[verb];
  const mod = VERB_TO_MODULE[verb];
  if (mod && MODULE_COST[mod] != null) return MODULE_COST[mod];
  return null;
}

/** 全表只读视图（判据与审计用）。 */
export const ACTION_COST_TABLE = Object.freeze({
  ...FIXED_COST,
  ...Object.fromEntries(Object.entries(VERB_TO_MODULE)
    .map(([v, m]) => [v, MODULE_COST[m]])),
});

// —— 台词成本 ————————————————————————————————————————————————

export const SPEECH_RATE = 8;        // 中文对白语速：字/秒
export const SPEECH_PAD = 1.0;       // 台词起收呼吸：秒
export const SHOT_MIN = 2.5;         // 镜长下限（rules.json 既有区间）
export const SHOT_MAX = 8;           // 镜长上限

/** 取一段文本里所有「」/『』对白内容的总字数（去引号与标点）。 */
export function dialogueCharCount(text) {
  if (!text) return 0;
  const spans = String(text).match(/[「『][^」』]*[」』]/g) || [];
  return spans.reduce((n, s) => n + s.slice(1, -1).replace(/[，。！？、；：…—\s]/g, '').length, 0);
}

/**
 * 可念字数：有「」引号 ⇒ 只数引号内（叙述不算说话时间）；无引号 ⇒ 整句去标点。
 * 字幕行文本本身就是台词（无引号包裹），走整句口径。
 */
export function spokenCharCount(text) {
  const s = String(text || '');
  const q = dialogueCharCount(s);
  if (q > 0) return q;
  return s.replace(/[，。！？、；：…—「」『』""''\s]/g, '').length;
}

/** 台词秒数：无可念字返回 0；有 = ceil(字数/语速) + 起收。 */
export function speechSeconds(text) {
  const n = spokenCharCount(text);
  if (n <= 0) return 0;
  return Math.ceil(n / SPEECH_RATE) + SPEECH_PAD;
}

/**
 * 走位秒数（第94轮 W1-A）：路径长度 ÷ 速度，纯几何换算，不含任何留白字面量。
 * 数据来源只有调用方传入的 path/speed，本函数不写默认速度表。
 * 判据口径：入场/退场 phase.duration ≥ walkSeconds(path, speed) + 0.6（0.6 = 起收留白）。
 * @param {Array<[x,y,z]>} path 路径点（≥2 点；不足返回 0）
 * @param {number} speed 速度（格/秒；非法按 1 兜底，与拟合器口径一致）
 * @returns {number} 秒（两位小数）
 */
export function walkSeconds(path, speed) {
  if (!Array.isArray(path) || path.length < 2) return 0;
  let len = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    len += Math.hypot((b[0] ?? 0) - (a[0] ?? 0), (b[1] ?? 0) - (a[1] ?? 0), (b[2] ?? 0) - (a[2] ?? 0));
  }
  const sp = (typeof speed === 'number' && speed > 0) ? speed : 1;
  return Math.round((len / sp) * 100) / 100;
}

/**
 * 1→2 句子镜时长：信息量（字数）与台词成本取大者，再夹进镜长窗口。
 * @param {string} sentence 原句（含标点，未清洗）
 * @returns {number} 时长（秒，一位小数）
 */
export function sentenceShotDuration(sentence) {
  const info = Math.min(6, Math.max(3, (sentence || '').length * 0.45)); // 既有字数口径原样
  const speech = speechSeconds(sentence);                  // 台词成本下限，可越过 6
  const raw = Math.max(SHOT_MIN, info, speech);
  return Math.round(Math.min(SHOT_MAX, raw) * 10) / 10;
}
