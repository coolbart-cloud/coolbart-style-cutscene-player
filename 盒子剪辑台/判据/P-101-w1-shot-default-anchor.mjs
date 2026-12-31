#!/usr/bin/env node
/**
 * P-101-w1 — 第101轮 W1：`SHOT_DEFAULT_ANCHOR` 单一真源 + `two_shot` 别名
 *
 * 病灶：生成端（translation-agent）不给缺省锚点 ⇒ 宏里角色镜头没有 anchor=（锚点交接链第 1 断点）；
 *   `two_shot` 不是合法景别，静默回落 MEDIUM（预设 conversation/greeting 里写着的 shot=two_shot）。
 * 修法：cinematic-grammar 增 SHOT_DEFAULT_ANCHOR（18 键，值 ∈ ANCHOR_GROUPS，按 SHOT_DISTANCE
 *   远近视距推导：远/大远/鸟瞰→full，中/中近/胸/道具→upper，特写族/过肩/仰俯/主观/微距/侧写→head）
 *   + defaultAnchorForShot()（任意口径入参 → 默认锚点，未识别 null 不猜）；SHOT_ALIAS 增
 *   two_shot→MEDIUM_WIDE（与 shotReverseShot() 同口径）。
 *
 * sideEffect: none。纯 Node 离线。
 */
import {
  SHOT_DEFAULT_ANCHOR, SHOT_DISTANCE, SHOT_ALIAS, ANCHOR_GROUPS, ANCHOR_DEFAULT_SHOT,
  defaultAnchorForShot, normalizeShotKeyByTables, resolveShotKey,
} from '../js/cinematic-grammar.js?v=202612292140';
import { normalizeShotKeyStrict } from '../js/converters/shot-key.js?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => {
  if (cond) { passN++; console.log('  ✓ ' + m); }
  else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); }
};

// ── A 表契约：18 键、值域、冻结 ──
{
  const distKeys = Object.keys(SHOT_DISTANCE).sort();
  const defKeys = Object.keys(SHOT_DEFAULT_ANCHOR).sort();
  ok(defKeys.length === 18 && JSON.stringify(defKeys) === JSON.stringify(distKeys),
    'A1 SHOT_DEFAULT_ANCHOR 键集 === SHOT_DISTANCE 键集（18 个，无漏无多）', `def=${defKeys.length}`);
  const anchorIds = new Set(Object.keys(ANCHOR_GROUPS));
  const bad = defKeys.filter(k => !anchorIds.has(SHOT_DEFAULT_ANCHOR[k]));
  ok(bad.length === 0, 'A2 每个值 ∈ ANCHOR_GROUPS 键', bad.join(' | '));
  ok(Object.isFrozen(SHOT_DEFAULT_ANCHOR), 'A3 SHOT_DEFAULT_ANCHOR 冻结（防运行期被改写）');
}

// ── B 取值口径（按视距：远→full / 中→upper / 近→head） ──
{
  const cases = [
    ['close', 'head'], ['extreme_close', 'head'], ['wide', 'full'], ['medium', 'upper'],
    ['ots', 'head'], ['ots_wide', 'full'], ['极端', null],
  ];
  for (const [input, exp] of cases.slice(0, 6)) {
    const got = defaultAnchorForShot(input);
    ok(got === exp, `B defaultAnchorForShot('${input}') === '${exp}'`, String(got));
  }
  ok(defaultAnchorForShot('不存在') === null && defaultAnchorForShot('') === null && defaultAnchorForShot(null) === null,
    'B7 未识别输入 → null（不猜）');
  ok(defaultAnchorForShot('close_up') === 'head' && defaultAnchorForShot('extreme_wide') === 'full',
    'B8 小写宏值口径同样命中（close_up→head / extreme_wide→full）');
}

// ── C two_shot 别名（合法景别，不再静默回落 MEDIUM） ──
{
  ok(SHOT_ALIAS.two_shot === 'MEDIUM_WIDE', "C1 SHOT_ALIAS.two_shot === 'MEDIUM_WIDE'", String(SHOT_ALIAS.two_shot));
  ok(resolveShotKey('two_shot') === 'MEDIUM_WIDE', "C2 resolveShotKey('two_shot') === 'MEDIUM_WIDE'", resolveShotKey('two_shot'));
  ok(normalizeShotKeyByTables('two_shot') === 'MEDIUM_WIDE', 'C3 normalizeShotKeyByTables(two_shot) === MEDIUM_WIDE');
  ok(normalizeShotKeyStrict('two_shot') === 'MEDIUM_WIDE', 'C4 normalizeShotKeyStrict(two_shot) === MEDIUM_WIDE');
}

// ── D 零回归锚 ──
{
  ok(SHOT_DISTANCE.MEDIUM === 5 && SHOT_DISTANCE.WIDE === 12,
    'D1 零回归：SHOT_DISTANCE.MEDIUM===5 / WIDE===12', `${SHOT_DISTANCE.MEDIUM}/${SHOT_DISTANCE.WIDE}`);
  ok(Object.keys(ANCHOR_GROUPS).length === 30, 'D2 零回归：ANCHOR_GROUPS 30 键', String(Object.keys(ANCHOR_GROUPS).length));
  ok(ANCHOR_DEFAULT_SHOT.head === 'CLOSE_UP', 'D3 零回归：ANCHOR_DEFAULT_SHOT.head === CLOSE_UP', String(ANCHOR_DEFAULT_SHOT.head));
}

console.log(`\nP-101-w1 合计：通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
