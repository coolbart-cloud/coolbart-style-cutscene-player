/**
 * shot-critic — 镜头质检出闸（工单-第81轮）。
 *
 * 本模块只读：不改传入数据、不抛异常、不决定景别。只加检查（工单 §0）。
 *
 * 输入 `shots`：镜头记录数组，每条至少含
 *   { time:number, shot:string|null, subject:string|null, over:string|null, lookHeight:number|null }
 *   · shot —— 归一后的景别键（小写英文，如 'ots' / 'wide' / 'medium'；解析不出为 null）
 *   · subject / over —— 过肩机位归属（双键齐备才有意义；来自第74轮 deepKeys 读回通道）
 *   · lookHeight —— 注视点高度（格；2→3 链路此阶段拿不到时传 null，规则自动跳过）
 * 输入 `opts`：{ dialogue?:boolean } —— 对话场景由调用方判定后传入（场景键无 dialogue，
 *   本模块不猜）。缺省 false ⇒ DIALOGUE_NO_OTS 永不触发。
 *
 * 输出：问题数组。每项 { code, severity, at, detail }。
 *   · severity 只有两个值：'error' 与 'warn'
 *   · at —— 问题定位（镜头数组下标；全局规则为 null）
 *
 * 五条规则（工单 §2 D2），每条一个函数，禁止写进一个 if 链：
 *   DIALOGUE_NO_OTS  对话场景且过肩数为 0                      error
 *   SAME_SHOT_THREE  连续三镜景别相同（每个连续段报一次）      warn
 *   AXIS_BREAK       相邻两个过肩镜头的机位归属相同             error
 *   ALL_BODY_HEIGHT  全部镜头的注视点高度等于身高中点           warn
 *   NO_ESTABLISH     首镜景别不是 WIDE 或 EXTREME_WIDE          warn
 */
import { V4_BODY } from './cinematic-grammar.js?v=202612292140';

// D 组唯一真源：五条规则的 code 常量只在本模块定义一次（工单 §3 D1/D2）。
// 判据 P-81 与本模块共用本导出，全库不许出现第二处字面量。
export const CRITIC_CODES = Object.freeze({
  DIALOGUE_NO_OTS: 'DIALOGUE_NO_OTS',
  SAME_SHOT_THREE: 'SAME_SHOT_THREE',
  AXIS_BREAK: 'AXIS_BREAK',
  ALL_BODY_HEIGHT: 'ALL_BODY_HEIGHT',
  NO_ESTABLISH: 'NO_ESTABLISH',
});

/** 身高中点（格）——ALL_BODY_HEIGHT 的唯一定义源。 */
export const BODY_MID_HEIGHT = V4_BODY.HEIGHT / 2;

const EPS = 1e-6;

/**
 * 宏级过肩 shot 值集合（第86轮）——本模块判定「是不是过肩镜」的唯一表。
 * 必须与 translation-agent.SHOT_MACRO_SHOT 的过肩族值同集（判据 P-86 E 组反查钉死）。
 * 不直接 import SHOT_MACRO_SHOT：本模块被 translation-agent 导入，反向导入成环。
 */
const OTS_MACRO_SHOTS = Object.freeze(['ots', 'ots_close', 'ots_wide']);
export { OTS_MACRO_SHOTS };
const isOtsMacro = (v) => OTS_MACRO_SHOTS.includes(v);

// —— 规则 1：对话场景且过肩数为 0 ——
function ruleDialogueNoOts(shots, opts, problems) {
  if (!opts || !opts.dialogue) return;
  const otsCount = shots.filter(s => s && isOtsMacro(s.shot)).length;
  if (otsCount === 0 && shots.length > 0) {
    problems.push({
      code: CRITIC_CODES.DIALOGUE_NO_OTS,
      severity: 'error',
      at: null,
      detail: `对话场景但 ${shots.length} 镜中过肩为 0（正反打是对话的语法，全缺 = 未交代视线关系）`,
    });
  }
}

// —— 规则 2：连续三镜景别相同（每个最大连续段报一次）——
function ruleSameShotThree(shots, opts, problems) {
  let runStart = 0;
  while (runStart < shots.length) {
    const key = shots[runStart] && shots[runStart].shot;
    let end = runStart + 1;
    while (end < shots.length && shots[end] && shots[end].shot === key) end++;
    const runLen = end - runStart;
    if (key && runLen >= 3) {
      problems.push({
        code: CRITIC_CODES.SAME_SHOT_THREE,
        severity: 'warn',
        at: runStart,
        detail: `镜头 ${runStart + 1}-${end} 连续 ${runLen} 镜同为 ${key}（导播病：景别无节奏）`,
      });
    }
    runStart = end;
  }
}

// —— 规则 3：相邻两个过肩镜头的机位归属相同（越轴 = 改组，第82轮同纪律）——
function ruleAxisBreak(shots, opts, problems) {
  // 相邻过肩 = OTS 序列里连续的两条（中间隔着非过肩镜不算断开：正反打交替本身就
  // 会被反应镜/插入镜隔开，机位归属的延续性以 OTS 子序列计）。
  let prev = null; // { index, pair }
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i];
    if (!s || !isOtsMacro(s.shot)) continue;
    // 归属只采信双键齐备（与第82轮 D1 的采信口径一致：单键是动作执行者猜测，不是机位归属）
    if (!s.subject || !s.over) { prev = null; continue; }
    const pair = `${s.subject}->${s.over}`;
    if (prev && prev.pair === pair) {
      problems.push({
        code: CRITIC_CODES.AXIS_BREAK,
        severity: 'error',
        at: i,
        detail: `镜头 ${prev.index + 1} 与 ${i + 1} 两个相邻过肩机位归属相同（${pair}）——正反打必须左右交替，同侧 = 越轴`,
      });
    }
    prev = { index: i, pair };
  }
}

// —— 规则 4：全部镜头的注视点高度等于身高中点 ——
function ruleAllBodyHeight(shots, opts, problems) {
  if (shots.length < 2) return;
  let known = 0, atMid = 0, lastKnown = -1;
  for (let i = 0; i < shots.length; i++) {
    const h = shots[i] && shots[i].lookHeight;
    if (h == null || !Number.isFinite(h)) continue;   // 拿不到注视高度的镜头不参与判定
    known++;
    lastKnown = i;
    if (Math.abs(h - BODY_MID_HEIGHT) < EPS) atMid++;
  }
  if (known >= 2 && known === atMid && known === shots.length) {
    problems.push({
      code: CRITIC_CODES.ALL_BODY_HEIGHT,
      severity: 'warn',
      at: lastKnown,
      detail: `全部 ${shots.length} 镜的注视点高度都是身高中点 ${BODY_MID_HEIGHT}（没有一处看向脸或脚——景别语法缺位）`,
    });
  }
}

// —— 规则 5：首镜景别不是 WIDE 或 EXTREME_WIDE ——
function ruleNoEstablish(shots, opts, problems) {
  if (shots.length === 0) return;
  const first = shots[0];
  if (!first || !first.shot) return;   // 解析不出的首镜不猜
  if (first.shot !== 'wide' && first.shot !== 'extreme_wide') {
    problems.push({
      code: CRITIC_CODES.NO_ESTABLISH,
      severity: 'warn',
      at: 0,
      detail: `首镜景别是 ${first.shot}——缺建立镜头（开场应先交代空间再进入细节）`,
    });
  }
}

/**
 * 质检镜头序列（只读）。
 * @param {Array<object>} shots 镜头记录数组（见文件头）；非数组 / 空 ⇒ 返回 []
 * @param {{dialogue?:boolean}} [opts]
 * @returns {Array<{code:string, severity:'error'|'warn', at:number|null, detail:string}>}
 */
export function critiqueShots(shots, opts = {}) {
  if (!Array.isArray(shots)) return [];
  const problems = [];
  // 逐规则独立调用；每条规则自己负责「不满足即静默返回」。传入数据零改动（只读）。
  ruleDialogueNoOts(shots, opts, problems);
  ruleSameShotThree(shots, opts, problems);
  ruleAxisBreak(shots, opts, problems);
  ruleAllBodyHeight(shots, opts, problems);
  ruleNoEstablish(shots, opts, problems);
  return problems;
}

// ============================================================================
// ★ 第88轮：执行层注视高度回喂通道（工单-第81轮 D3.1 预留，本轮接线）。
// 生成期 shots[i].lookHeight=null（D3.1 注释：此阶段拿不到注视高度，规则自动跳过）。
// 执行层（cinematic.js camera_cut 分支）每镜 hardCut 落地后调用
// recordExecutedLookHeight(time, lookAtY)；重算方调用 consumeExecutedLookHeights(shots)
// 把已记录高度按时间匹配回填，再跑 critiqueShots ⇒ ALL_BODY_HEIGHT 规则真正有输入。
// 本文件是只读叶子模块 ⇒ cinematic.js / translation-agent.js 双向 import 均无循环。
// ============================================================================
const _execLookHeights = [];   // [{ time:number, h:number }]

/**
 * 执行层记录一镜的实际注视高度（相对脚底，格；与 SHOT_LOOK_HEIGHT 同基准）。
 * @param {number} time 镜头开始时刻（与生成期 records 的 time 同口径）
 * @param {number|null} h 注视高度；非有限值忽略
 */
export function recordExecutedLookHeight(time, h) {
  if (!Number.isFinite(time) || h == null || !Number.isFinite(h)) return;
  _execLookHeights.push({ time, h });
}

/** 清空已记录高度（重新播放 / 换工程时由调用方触发）。 */
export function resetExecutedLookHeights() {
  _execLookHeights.length = 0;
}

/** 已记录条数（判据/探针取证口）。 */
export function executedLookHeightCount() {
  return _execLookHeights.length;
}

/**
 * 已记录高度的只读快照（真机补正：嵌入播放时 cut-player 经 postMessage 转发给父页）。
 * 返回副本，调用方改动不影响内部记录。
 * @returns {Array<{time:number,h:number}>}
 */
export function getExecutedLookHeights() {
  return _execLookHeights.map((r) => ({ time: r.time, h: r.h }));
}

/**
 * 把已记录的执行期高度回填进生成期 shots（只补 lookHeight=null 的记录，不覆盖显式值）。
 * @param {Array<object>} shots 生成期 shotCriticRecords（原对象，就地回填）
 * @param {number} [eps=0.01] 时间匹配容差（秒）
 * @returns {number} 实际回填条数
 */
export function consumeExecutedLookHeights(shots, eps = 0.01) {
  if (!Array.isArray(shots)) return 0;
  let fed = 0;
  for (const s of shots) {
    if (!s || s.lookHeight != null) continue;
    let best = null, bestD = Infinity;
    for (const r of _execLookHeights) {
      const d = Math.abs(r.time - s.time);
      if (d < bestD) { bestD = d; best = r; }
    }
    if (best && bestD <= eps) { s.lookHeight = best.h; fed++; }
  }
  return fed;
}
