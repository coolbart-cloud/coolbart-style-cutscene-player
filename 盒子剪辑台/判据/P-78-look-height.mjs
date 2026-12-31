#!/usr/bin/env node
/**
 * P-78-look-height — 注视点锚点化（第78轮）
 *
 * 守什么。守「每个景别看自己该看的高度」。
 *
 *   病灶：`_calculateLookAtPosition` 的四个分支全部返回 `subject.y + V4_BODY.MID_ABOVE_FEET`
 *   （0.97，全身中心）。于是特写看腰、过肩看对手的身子而不是脸。用户报的
 *   「镜头只冲身子」有一半出自这里。`convergeShotPose` 另有一处写死 `center.y + 1`。
 *
 *   修法：新建 `SHOT_LOOK_HEIGHT`（16 键，全部由 V4_BODY 派生）。单镜与汇流共用本表。
 *   未知景别回落身高中点，与原行为一致。
 *
 * 断言分层。
 *   A 表完整性：键集与 SHOT_LEXICON 双向相等、值域、随景别单调。
 *   B 反向锚：过肩高度必须与改前的 0.97 不同，且实测等于眼高。
 *   C 负向控制：未知景别回落、表内无非法值。
 *   D 逐景别实测：三个代表景别跑真实 `_calculateLookAtPosition`。
 *   E 汇流：`convergeShotPose` 的注视高度等于中远景档。
 *
 * sideEffect: none。纯 Node 离线。
 */
import { SHOT_LEXICON } from '../js/shot-lexicon.js?v=202612292140';
import {
  SHOT_LOOK_HEIGHT, V4_BODY, convergeShotPose, computeGroupBounds,
} from '../js/cinematic-grammar.js?v=202612292140';
import { CinematicAnalyzer } from '../js/cinematic-analyzer.js?v=202612292140';

const results = [];
const assert = (name, ok, detail = '') => results.push({ name, ok, detail });

// ══ A组：表完整性 ══
{
  const lexKeys = Object.keys(SHOT_LEXICON).sort();
  const tblKeys = Object.keys(SHOT_LOOK_HEIGHT).sort();
  const onlyLex = lexKeys.filter(k => !tblKeys.includes(k));
  const onlyTbl = tblKeys.filter(k => !lexKeys.includes(k));
  assert('A1 键集与 SHOT_LEXICON 双向相等',
    onlyLex.length === 0 && onlyTbl.length === 0,
    `缺 ${onlyLex.join(',') || '无'} / 多 ${onlyTbl.join(',') || '无'}`);

  const vals = Object.values(SHOT_LOOK_HEIGHT);
  const bad = vals.filter(v => !Number.isFinite(v) || v < V4_BODY.MID_ABOVE_FEET - 1e-9 || v > V4_BODY.EYE_ABOVE_FEET + 1e-9);
  assert('A2 全部值落在 [身高中点, 眼高] 内', bad.length === 0, bad.join(',') || 'ok');

  // 单调：景别由大到小，注视高度不减。OVER_SHOULDER 排除——它是「看对方的脸」，
  // 高度由人决定，不由画面大小决定。
  const ladder = ['EXTREME_WIDE', 'WIDE', 'MEDIUM_WIDE', 'MEDIUM', 'MEDIUM_CLOSE_UP', 'CLOSE_UP'];
  let mono = true, monoAt = '';
  for (let i = 1; i < ladder.length; i++) {
    const prev = SHOT_LOOK_HEIGHT[ladder[i - 1]];
    const cur = SHOT_LOOK_HEIGHT[ladder[i]];
    if (cur < prev - 1e-9) { mono = false; monoAt = `${ladder[i - 1]}=${prev} > ${ladder[i]}=${cur}`; break; }
  }
  assert('A3 随景别由大到小，高度单调不减', mono, monoAt || 'ok');
}

// ══ B组：反向锚 ══
{
  const ots = SHOT_LOOK_HEIGHT.OVER_SHOULDER;
  const mid = V4_BODY.MID_ABOVE_FEET;
  assert('B1 过肩高度与改前的身高中点不同（反向锚）',
    Math.abs(ots - mid) > 0.01, `过肩=${ots} 中点=${mid}`);
  assert('B2 过肩高度等于眼高', Math.abs(ots - V4_BODY.EYE_ABOVE_FEET) < 1e-9,
    `${ots} vs ${V4_BODY.EYE_ABOVE_FEET}`);

  const a = new CinematicAnalyzer();
  const blocking = { positions: { A: [0, 0, 0], B: [2, 0, 0] } };
  const look = a._calculateLookAtPosition({ shotType: 'OVER_SHOULDER', type: 'A' }, blocking);
  const above = Math.round((look[1] - 0) * 100) / 100;
  assert('B3 实测过肩注视点距脚底等于眼高', Math.abs(above - V4_BODY.EYE_ABOVE_FEET) < 0.01,
    `实测 ${above}`);
}

// ══ C组：负向控制 ══
{
  const a = new CinematicAnalyzer();
  const blocking = { positions: { A: [0, 0, 0], B: [2, 0, 0] } };
  const unknown = a._calculateLookAtPosition({ shotType: 'NOT_A_SHOT', type: 'A' }, blocking);
  assert('C1 未知景别回落身高中点（不抛异常）',
    Math.abs(unknown[1] - V4_BODY.MID_ABOVE_FEET) < 0.01, String(unknown[1]));

  const nonFinite = Object.entries(SHOT_LOOK_HEIGHT).filter(([, v]) => !Number.isFinite(v));
  assert('C2 表内无非法值', nonFinite.length === 0, nonFinite.map(([k]) => k).join(',') || 'ok');

  const noKey = Object.hasOwn(SHOT_LOOK_HEIGHT, 'NOT_A_SHOT');
  assert('C3 表不把未知键当有值键（hasOwn 判定可靠）', noKey === false, String(noKey));
}

// ══ D组：逐景别实测 ══
{
  const a = new CinematicAnalyzer();
  const blocking = { positions: { A: [0, 0, 0], B: [2, 0, 0] } };
  const h = (shotType) => Math.round(a._calculateLookAtPosition({ shotType, type: 'A' }, blocking)[1] * 100) / 100;
  assert('D1 CLOSE_UP 看眼高', Math.abs(h('CLOSE_UP') - V4_BODY.EYE_ABOVE_FEET) < 0.01, String(h('CLOSE_UP')));
  assert('D2 WIDE 看身高中点', Math.abs(h('WIDE') - V4_BODY.MID_ABOVE_FEET) < 0.01, String(h('WIDE')));
  assert('D3 MEDIUM 看胸口上（介于中点与眼高之间）',
    h('MEDIUM') > V4_BODY.MID_ABOVE_FEET && h('MEDIUM') < V4_BODY.EYE_ABOVE_FEET, String(h('MEDIUM')));
  assert('D4 MEDIUM_CLOSE_UP 高于 MEDIUM、低于眼高',
    h('MEDIUM_CLOSE_UP') > h('MEDIUM') && h('MEDIUM_CLOSE_UP') < V4_BODY.EYE_ABOVE_FEET,
    `${h('MEDIUM_CLOSE_UP')} vs ${h('MEDIUM')}`);
}

// ══ E组：汇流 ══
{
  const bounds = computeGroupBounds([{ x: 0, y: 0, z: 0 }, { x: 4, y: 0, z: 0 }]);
  const pose = convergeShotPose(bounds);
  const dy = Math.round((pose.lookAt[1] - bounds.center.y) * 100) / 100;
  assert('E1 汇流注视高度等于中远景档（不再是写死的 +1）',
    Math.abs(dy - SHOT_LOOK_HEIGHT.MEDIUM_WIDE) < 0.01,
    `实测 ${dy} / 期望 ${SHOT_LOOK_HEIGHT.MEDIUM_WIDE}`);
  assert('E2 汇流注视高度与旧值 +1 不同（反向锚）', Math.abs(dy - 1) > 0.01, String(dy));
}

let pass = 0, fail = 0;
for (const r of results) {
  console.log((r.ok ? '✓' : '✗') + ' ' + r.name + (r.detail ? '  [' + r.detail + ']' : ''));
  r.ok ? pass++ : fail++;
}
console.log(`\nP-78-look-height: 通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
