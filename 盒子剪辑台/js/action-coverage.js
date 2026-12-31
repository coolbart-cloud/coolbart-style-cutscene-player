// ============================================================================
// action-coverage.js — 动作覆盖切片（第96轮 · 四单唯一真源）
// ============================================================================
//
// 解决什么（工单-第96轮-W1 §0）：电影语法里「一个动作被多个镜头覆盖」（wider→closer→
// 余波的景别递进），而不是「一个动作一镜」。本模块把「一个逻辑动作的真实时长 D」
// 按确定性规则拆成 k 个连续截片（slice），供四条管线消费：
//   · W1 本地 1→2：编舞层把 beat 拆成 k 个 phase（一 phase 一镜）；
//   · W2 本地 2→3：只消费分镜行里的切片标记（本模块不被 import）；
//   · W3 API 1→2：coveragePromptTable() 注入 prompt（与本地预设逐字同源）；
//   · W4 API 2→3：只消费标记（不被 import）。
//
// 数据来源（禁手抄）：actionNaturalCost（time-cost.js）、ACTION_FRAMING / SHOT_SIZE_RANK
// （shot-lexicon.js）、isMovementAction（node-registry.js）。本文件不写任何动作时长/景别字面量。
//
// 校准回路（W3 建 `判据/_calibrate-96-coverage.mjs`）：表数值只经「该回路 + 判据快照」
// 变更，不随手工改（见工单-第96轮-W1 §3.0「对照表的来源与校准」）。
// ============================================================================

import { actionNaturalCost } from './time-cost.js?v=202612292140';
import { ACTION_FRAMING, SHOT_SIZE_RANK } from './shot-lexicon.js?v=202612292140';
import { isMovementAction } from './node-registry.js?v=202612292140';

const _r1 = (v) => Math.round(v * 10) / 10;
const _r2 = (v) => Math.round(v * 100) / 100;

/** 全局策略常量（第96轮 W1 §3.0）。 */
export const COVERAGE_POLICY = Object.freeze({
  maxSlices: 4,
  // 每片镜长 = d_i + shotOverhead（face 0.3 起手 + 0.2 间隙），与既有显式时长预算同口径
  shotOverhead: 0.5,
});

/**
 * 每片时长下限：max(1.0, 0.7×自然成本)。floor 口径与 window-fit 拟合器
 * （max(0.4, nat*0.7)）同源且不低于 1.0 —— 保证「face 0.3 + 间隙 0.2」摆位后仍装得下。
 * 非法动作类型返回 null（调用方判空，不得默认成 1）。
 */
export function sliceMin(type) {
  const nat = actionNaturalCost(type);
  if (nat == null) return null;
  return Math.max(1.0, _r2(0.7 * nat));
}

/**
 * 可切片判定：在 ACTION_FRAMING 有登记（有景别锚）∧ 非移动类（walk/run 跨切点豁免，
 * 牵涉 W3-C 遗留不切）∧ 自然成本 ≥ 0.5（sit/stand/look_at 位姿类 nat<0.5 不切）。
 */
export function isSliceable(type) {
  const nat = actionNaturalCost(type);
  return !!(
    Object.hasOwn(ACTION_FRAMING, type)
    && !isMovementAction(type)
    && nat != null && nat >= 0.5
  );
}

// 景别阶梯：rank → 规范键（SHOT_SIZE_RANK 同秩多键时取表演语义的规范档，OVER_SHOULDER/OTS 不入阶梯）。
const RANK_LADDER = Object.freeze([
  'EXTREME_WIDE', 'WIDE', 'MEDIUM_WIDE', 'MEDIUM', 'MEDIUM_CLOSE_UP', 'CLOSE_UP', 'EXTREME_CLOSE_UP',
]);
const _clampRank = (r) => Math.max(0, Math.min(RANK_LADDER.length - 1, r));

/**
 * 覆盖切片规划（纯函数，零 LLM）。
 *
 * 1. 非 sliceable 或 D < 2×sliceMin ⇒ { k:1, slices:[] }（零回归锚：自然成本
 *    nat = 1.43×sliceMin < 2×sliceMin，故普通自然动作恒 k=1）。
 * 2. k = clamp(floor(D / sliceMin), 1, maxSlices)；k<2 归 1。
 * 3. 等分 D：前 k−1 片 = floor2(D/k)（向下取整到 0.01s，保证 ≤ D/k ⇒ 不挤压末片），
 *    末片 = D − Σ前片。⇒ Σd_i = D（浮点内精确）、每片 ≥ sliceMin（D ≥ k×sliceMin 时恒成立）。
 * 4. 景别序列由 ACTION_FRAMING[type].shot 的序（SHOT_SIZE_RANK）放宽/收紧派生：
 *    k=2 [放宽1档, 收紧1档]；k=3 [放宽1档, 基准, 收紧1档]；k=4 [放宽1档, 基准, 收紧1档, 收紧2档]。
 *    move：首/中片 STATIC，末片 DOLLY_OUT（与 decidePhaseShot 既有 many && isLast 同口径）。
 *
 * @param {string} type 动作类型（宏动词）
 * @param {number} D 动作真实时长（秒）
 * @returns {{type:string, D:number, k:number, total:number, slices:Array<{dur:number,shot:string,anchor:string,move:string}>}}
 */
export function planActionCoverage(type, D) {
  const d = (typeof D === 'number' && Number.isFinite(D)) ? D : 0;
  const k1 = { type, D: d, k: 1, total: d, slices: [] };
  if (!isSliceable(type)) return k1;
  const F = sliceMin(type);
  if (F == null || d < 2 * F) return k1;
  const k = Math.min(COVERAGE_POLICY.maxSlices, Math.floor(d / F + 1e-9));
  if (k < 2) return k1;
  // 等分：floor2 保证前片 ≤ 均值 ⇒ 末片余量 ≥ 均值 ≥ sliceMin（不违反下限）
  const base = Math.floor((d / k) * 100 + 1e-9) / 100;
  const slices = [];
  let acc = 0;
  for (let i = 0; i < k; i++) {
    const dur = (i === k - 1) ? _r2(d - acc) : base;
    acc = _r2(acc + dur);
    slices.push({
      dur,
      shot: '',
      anchor: ACTION_FRAMING[type].anchor,
      move: (i === k - 1) ? 'DOLLY_OUT' : 'STATIC',
    });
  }
  const baseRank = SHOT_SIZE_RANK[ACTION_FRAMING[type].shot];
  const seq = (k === 2) ? [-1, 1]
    : (k === 3) ? [-1, 0, 1]
    : [-1, 0, 1, 2];
  slices.forEach((s, i) => { s.shot = RANK_LADDER[_clampRank(baseRank + seq[i])]; });
  return { type, D: d, k, total: d, slices };
}

/**
 * 对照表 → 中文 prompt 文本（第96轮 W3-B 注入 buildShotPrompt 规则 14；
 * 与本地预设同源，禁另写第二份数字）。
 * @returns {string} 每个可切动作一行的对照表（不可切动作不出现）
 */
export function coveragePromptTable() {
  const lines = [];
  for (const type of Object.keys(ACTION_FRAMING)) {
    if (!isSliceable(type)) continue;
    const F = sliceMin(type);
    const nat = actionNaturalCost(type);
    const parts = [`· ${type}：自然 ${_r2(nat)}s，每片下限 ${_r2(F)}s`];
    for (const k of [2, 3, 4]) {
      const cov = planActionCoverage(type, _r2(k * F));
      const durs = cov.slices.map(s => _r2(s.dur)).join('+');
      const shots = cov.slices.map(s => s.shot).join('→');
      parts.push(`${k} 片起 D≥${_r2(k * F)}（${durs}s；${shots}）`);
    }
    lines.push(parts.join('；') + '。');
  }
  return lines.join('\n');
}
