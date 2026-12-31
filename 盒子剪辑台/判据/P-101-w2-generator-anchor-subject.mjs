#!/usr/bin/env node
/**
 * P-101-w2 — 第101轮 W2：生成端缺省锚点落宏 + 主体归属不再落 `center`
 *
 * 病灶：① `_inferCinematicCamera` 只在文本命中部位词时才写 anchor=，绝大多数角色镜头宏里
 *   没有「镜头指向人物哪个锚点」；② 非过肩/非单人分支缺省 subject:'center'（A/B 中点，
 *   不是人物锚点）；③ 注入器把「行内已有 anchor=」一律视为显式锚点，会挡住故事部位词的
 *   显式覆盖（默认锚点除外）。
 * 修法：缺省三级 显式 > 描述部位词 > SHOT_DEFAULT_ANCHOR[shotKey]（W1 单一真源）；过肩仍守
 *   第37轮 L4（desc 派生不进过肩，只采信显式 → 再回落默认）；resolveShotSubject 缺省落 A；
 *   pushIn 行写 shot=medium 用 medium 默认锚点；rig/升降/动作覆盖同样落真实主体+默认锚点；
 *   注入器仅当行内 anchor 等于该行景别默认锚点时才允许被部位词改写。
 *
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { planCameraEvents, resolveShotSubject, storyboardToMacro } from '../js/translation-agent.js?v=202612292140';
import { story_to_macro } from '../js/converters/local/story_to_macro.js?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => {
  if (cond) { passN++; console.log('  ✓ ' + m); }
  else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); }
};
const ROOT = path.resolve(import.meta.dirname, '..');
const cam = (shotType, extra = {}) => planCameraEvents({
  shotType, angle: 0, distance: 5, explicit: false, startT: 0, shotDur: 2, hasFight: false, ...extra,
})[0] || '';

// ── A 无部位词：默认锚点落宏（按视距）＋不出现 subject=center ──
{
  const expect = [
    ['特写', /shot=close\b/, 'head'],
    ['近景', /shot=medium_close\b/, 'upper'],
    ['中景', /shot=medium\b/, 'upper'],
    ['远景', /shot=wide\b/, 'full'],
    ['大远景', /shot=extreme_wide\b/, 'full'],
    ['过肩', /shot=ots\b/, 'head'],
    ['过肩远景', /shot=ots_wide\b/, 'full'],
  ];
  for (const [cn, shotRe, anchor] of expect) {
    const line = cam(cn);
    ok(shotRe.test(line) && new RegExp('\\banchor=' + anchor + '\\b').test(line),
      `A 无部位词「${cn}」→ ${shotRe.source.replace(/\\b/g, '')} anchor=${anchor}`, line);
    ok(!/subject=center\b/.test(line), `A「${cn}」无 subject=center`, line);
  }
}

// ── B 显式锚点优先，不被默认覆盖 ──
{
  const l1 = cam('特写', { anchor: 'right_hand' });
  ok(/\banchor=right_hand\b/.test(l1) && !/\banchor=head\b/.test(l1),
    'B1 显式锚点 right_hand 优先于 close 默认 head', l1);
  const l2 = cam('中景', { anchor: 'head', anchorExplicit: true });
  ok(/\banchor=head\b/.test(l2), 'B2 显式锚点 head 优先于 medium 默认 upper', l2);
  // 过肩：desc 派生锚点（anchor 非 null 但 anchorExplicit=false）不得进过肩构图 → 回落默认 head
  const l3 = cam('过肩', { anchor: 'shoulder', anchorExplicit: false });
  ok(/\bshot=ots\b/.test(l3) && /\banchor=head\b/.test(l3) && !/\banchor=shoulder\b/.test(l3),
    'B3 过肩 + desc 派生 shoulder（非显式）→ 仍用默认 head（第37轮 L4 口径不破）', l3);
  const l4 = cam('过肩', { anchor: 'shoulder', anchorExplicit: true });
  ok(/\banchor=shoulder\b/.test(l4), 'B4 过肩 + 显式锚点 shoulder → 采信显式', l4);
}

// ── C resolveShotSubject：缺省落 A（不再 center），单人/过肩分支字段不变 ──
{
  ok(JSON.stringify(resolveShotSubject('MEDIUM', 'B')) === JSON.stringify({ subject: 'B', over: null }),
    'C1 resolveShotSubject(MEDIUM,B) → {subject:B,over:null}', JSON.stringify(resolveShotSubject('MEDIUM', 'B')));
  ok(JSON.stringify(resolveShotSubject('WIDE', null)) === JSON.stringify({ subject: 'A', over: null }),
    "C2 resolveShotSubject('WIDE',null) → {subject:'A',over:null}'", JSON.stringify(resolveShotSubject('WIDE', null)));
  ok(resolveShotSubject('WIDE', 'B').subject === 'B', "C3 resolveShotSubject('WIDE','B') → subject B");
  const ots = resolveShotSubject('OVER_SHOULDER', 'B');
  ok(ots.subject === 'B' && ots.over === 'A', 'C4 过肩分支字段不变（subject=B over=A）', JSON.stringify(ots));
}

// ── D 注入器兼容：默认锚点可被故事部位词覆盖；非默认锚点保留 ──
{
  const r = story_to_macro('镜头特写他的右手，指节发白。');
  const closeLines = (r.output || '').split('\n').filter(l => /shot=close\b/.test(l));
  ok(r.ok && closeLines.length >= 1 && closeLines.every(l => /\banchor=right_hand\b/.test(l)),
    "D1 story_to_macro(特写他的右手) → close 行 anchor=right_hand（覆盖生成端默认 head）", closeLines.join(' || '));
  ok(closeLines.every(l => !/\banchor=head\b/.test(l)), 'D2 该行不再残留默认 anchor=head');

  const r2 = story_to_macro('镜头特写他的左手，指节发白。');
  const leftLines = (r2.output || '').split('\n').filter(l => /shot=close\b/.test(l));
  ok(r2.ok && leftLines.length >= 1 && leftLines.every(l => /\banchor=left_hand\b/.test(l)),
    'D3 非默认锚点 left_hand 不被默认覆盖', leftLines.join(' || '));

  const src = fs.readFileSync(path.join(ROOT, 'js/converters/local/story_to_macro.js'), 'utf8');
  ok(/if \(curA\) \{[\s\S]{0,160}if \(!defA \|\| curA\[1\] !== defA\) return line;/.test(src),
    'D4 注入器守卫：行内已有 anchor 且不等于该景别默认锚点 ⇒ 原样保留不覆盖');
}

// ── E 零回归锚：过肩 over= 与后缀拼接顺序不变 ──
{
  const l = cam('过肩');
  ok(/^0: cut shot=ots subject=B over=A anchor=head$/.test(l), 'E1 过肩基元输出逐字节（subject→over→anchor）', l);
  const prod = storyboardToMacro;
  ok(typeof prod === 'function', 'E2 storyboardToMacro 仍导出可用');
  // 无 anchor 入参时行尾不再有裸空后缀（anchorSuffix 空串不污染）
  const l2 = cam('特写', { anchor: 'not_an_anchor' });
  ok(/anchor=not_an_anchor\b/.test(l2), 'E3 未知显式锚点仍原样透传（由入口 lint/告警把关，不在此静默丢弃）', l2);
}

console.log(`\nP-101-w2 合计：通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
