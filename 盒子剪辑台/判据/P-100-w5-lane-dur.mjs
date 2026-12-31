#!/usr/bin/env node
/**
 * P-100-w5 — 第100轮 W5：汇流副本 `dur=` 重定时为实际驻留（retimeLaneDurations）
 *
 * A 重定时：夹具宏（两组 lane + 主轨 cut）→ 每条 copyOf+lane 行 dur = 下一相机事件 − 本行；
 *   末条落到下一主轨切点（0.5/0.5/0.5/2.5 型）；主轨/动作行不动。
 * B 幂等：二次调用逐字节不变。
 * C 边界：无后继相机事件保持原值；无 dur= 的副本行补写；非法输入原样返回。
 * D 接线：macro-ir-pipeline.js 与 local/storyboard_to_macro.js 在 normalizeOrphanLaneLines
 *   之后调用 autoFollowWalkCuts / retimeLaneDurations / normalizeExtremeWideFraming。
 *
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { retimeLaneDurations, autoFollowWalkCuts, normalizeExtremeWideFraming } from '../js/converters/local/_nid-group.mjs?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); } };
const ROOT = path.resolve(import.meta.dirname, '..');

// 夹具：10.0 起一组 4 lane（同尾 dur=2/1.5/1/0.5），下一主轨 cut 在 14.0
const FIX = [
  '[场景]', 'type=plains', '',
  '[镜头]',
  '8: cut shot=wide subject=center dur=2',
  '10: cut shot=medium_close subject=A dur=2 copyOf=n004 lane=1',
  '10.5: cut shot=OVER_SHOULDER subject=B over=A dist=9.66 dur=1.5 copyOf=n004 lane=2 fx=-0.2 fov=19.39',
  '11: cut shot=CLOSE_UP subject=A az=-2.88 dur=1 copyOf=n004 lane=3 fx=0.33 fov=50.11',
  '11.5: cut shot=CLOSE_UP subject=B az=1.31 dur=0.5 copyOf=n004 lane=4 fx=-0.33 fov=50.11',
  '14: cut shot=medium subject=A dur=4',
  '', '[人物A]', 'skin=hero pos=-4,15,0', '10: nod nid=n004 dur=4', '',
  '[人物B]', 'skin=guard pos=4,15,0', '10: nod nid=n004-d1 dur=4', '',
].join('\n');

const dursOf = (t) => t.split('\n').filter(l => /\bcopyOf=/.test(l)).map(l => (l.match(/\bdur=([\d.]+)/) || [])[1]);

// ── A 重定时 ──
{
  const r = retimeLaneDurations(FIX);
  const durs = dursOf(r.text);
  ok(durs.length === 4, 'A1 四条副本行都在', JSON.stringify(durs));
  ok(JSON.stringify(durs) === JSON.stringify(['0.5', '0.5', '0.5', '2.5']),
    `A2 dur= 0.5/0.5/0.5/2.5（下一事件间隔；末条到 14.0 主轨）→ 实得 ${JSON.stringify(durs)}`);
  ok(/14: cut shot=medium subject=A dur=4/.test(r.text), 'A3 主轨行 dur 不动');
  ok(!/10: nod nid=n004 dur=0/.test(r.text) && /10: nod nid=n004 dur=4/.test(r.text), 'A4 动作行不动');
}

// ── B 幂等 ──
{
  const r1 = retimeLaneDurations(FIX);
  const r2 = retimeLaneDurations(r1.text);
  ok(r2.text === r1.text && r2.changes.length === 0, 'B1 二次调用逐字节不变且 0 改动');
}

// ── C 边界 ──
{
  const tail = ['[场景]', 'type=plains', '', '[镜头]',
    '2: cut shot=CLOSE_UP subject=A dur=1 copyOf=n001 lane=3', '',
    '[人物A]', 'skin=hero pos=0,15,0', '2: nod nid=n001 dur=2', ''].join('\n');
  const r = retimeLaneDurations(tail);
  ok(/dur=1/.test(r.text), 'C1 无后继相机事件保持原值', r.text.split('\n').find(l => /copyOf/.test(l)));
  const noDur = ['[场景]', 'type=plains', '', '[镜头]',
    '2: cut shot=CLOSE_UP subject=A copyOf=n001 lane=3',
    '3.5: cut shot=medium subject=A dur=2', '',
    '[人物A]', 'skin=hero pos=0,15,0', '2: nod nid=n001 dur=2', ''].join('\n');
  const r2 = retimeLaneDurations(noDur);
  const line2 = r2.text.split('\n').find(l => /copyOf/.test(l)) || '';
  ok(/\bdur=1\b/.test(line2), 'C2 无 dur= 的副本行补写（下一事件 3.5 − 2 = 1）', line2);
  ok(retimeLaneDurations('') .text === '' && retimeLaneDurations(null).text === null, 'C3 空输入原样返回');
  ok(retimeLaneDurations('[场景]\n乱码@@\n').text === '[场景]\n乱码@@\n', 'C4 解析失败原样返回');
}

// ── D 管线接线（W5/W3/W6 三步都在两条 2→3 链上） ──
// WP16-D：两处内联串已收口到共享出口合同执行器——入口委派 profile，顺序真源是 MACRO_EXIT_PROFILES[profile]。
{
  const pipe = fs.readFileSync(path.join(ROOT, 'js/converters/macro-ir-pipeline.js'), 'utf8');
  const local = fs.readFileSync(path.join(ROOT, 'js/converters/local/storyboard_to_macro.js'), 'utf8');
  const { MACRO_EXIT_PROFILES } = await import('../js/converters/macro-exit-contract.mjs?v=202612292140');
  const delegations = [
    ['macro-ir-pipeline', pipe, 'api-ir', /runMacroExitPostProcess\(macroText/.test(pipe) && /profile:\s*'api-ir'/.test(pipe)],
    ['local/storyboard_to_macro', local, 'local-storyboard', /runMacroExitPostProcess\(output/.test(local) && /profile:\s*'local-storyboard'/.test(local)],
  ];
  for (const [name, _src, profile, delegated] of delegations) {
    const order = MACRO_EXIT_PROFILES[profile] || [];
    const at = (step) => order.indexOf(step);
    ok(delegated && at('orphan-lanes') >= 0 && at('auto-follow-walk-cuts') > at('orphan-lanes')
      && at('retime-lane-durations') > at('auto-follow-walk-cuts')
      && at('extreme-wide-framing') > at('retime-lane-durations'),
      `D1 ${name}：出口委派共享执行器，profile=${profile} 的既定顺序在孤 lane 之后依次接 W3/W5/W6 三步`,
      JSON.stringify(order));
    ok(delegated && at('orphan-lanes') >= 0 && at('auto-follow-walk-cuts') > at('orphan-lanes')
      && at('retime-lane-durations') > at('orphan-lanes') && at('extreme-wide-framing') > at('orphan-lanes'),
      `D2 ${name}：W3/W5/W6 调用顺序在 orphanNorm 之后`);
  }
  const ng = fs.readFileSync(path.join(ROOT, 'js/converters/local/_nid-group.mjs'), 'utf8');
  ok(/export function retimeLaneDurations/.test(ng) && /export function autoFollowWalkCuts/.test(ng) && /export function normalizeExtremeWideFraming/.test(ng),
    'D3 三步均在 _nid-group.mjs 导出');
}

console.log(`\nP-100-w5-lane-dur：${passN}/${passN + failN}` + (failN ? `　红 ${failN}` : '　全绿'));
process.exit(failN ? 1 : 0);
