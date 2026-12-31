#!/usr/bin/env node
/**
 * P-w18-5-story-events.mjs — WP18-5-4 故事事件流与施事归属重构
 *
 * E1 归属：显式主语（子句头角色优先）/被动/代词/集合主语/默认主角，五种来源标注；
 * E2 不去重：同型动作出现两次保留两次（occurrenceId 唯一，clauseId 对应原文子句）；
 * E3 歧义不猜：同句已提两个角色后出现「他/她」→ actor=null(ambiguous-pronoun) 且进 warnings；
 * E4 被动：非固有受事动作施事取「被」后施事；固有受事(hit)施事取受事主语（passive-experiencer）；
 * E5 目标：needsTarget 动作带 target=对侧已提及角色，单人故事不写死 B；
 * E6 引用完整性：事件 start/end 为原文绝对坐标，sourceText===原文.slice(start,end)；
 * E7 不按顺序轮转：连续两个不同动作同属一主语，actor 相同。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612251125';
const imp = (p) => import(pathToFileURL(path.join(ROOT, p)).href + V);

let pass = 0, fail = 0;
const ok = (cond, msg, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (detail ? ' — ' + detail : '')); }
};

const { buildRoleRegistry } = await imp('js/narrative/role-registry.mjs');
const { extractStoryEvents } = await imp('js/narrative/story-events.mjs');
const ev = (text) => extractStoryEvents(text, buildRoleRegistry(text));
const evOf = (text) => ev(text).events;

// —— E1 显式/代词/集合/默认 ——
{
  const a = evOf('村民抬手指向钟楼。英雄点头，随后摇头。');
  ok(a.find(e => e.actionType === 'point')?.actor === 'B', 'E1a 村民指向→B', JSON.stringify(a.map(e => [e.actionType, e.actor])));
  ok(a.find(e => e.actionType === 'nod')?.actor === 'A' && a.find(e => e.actionType === 'shake_head')?.actor === 'A', 'E1b 英雄点头/摇头→A（不再按下标轮转）');
  ok(a.find(e => e.actionType === 'nod')?.actorSource === 'explicit', 'E1c 显式主语标注 source=explicit');
  const b = evOf('村民看着英雄点头。');
  ok(b.length === 1 && b[0].actor === 'B', 'E1d 子句头角色优先：村民看着英雄点头→B（不归离动作最近的英雄）', JSON.stringify(b));
  const c = evOf('他挥手告别。');
  ok(c[0]?.actor === 'A' && c[0]?.actorSource === 'pronoun', 'E1e 「他」无已提角色→默认 A(pronoun)', JSON.stringify(c));
  const d = evOf('两人走近，互相点头致意。');
  ok(d.length >= 1 && d.every(e => e.actor === 'A' && e.coActor === 'B') && d[0].actorSource === 'collective', 'E1f 集合主语→actor=A coActor=B（子句继承同步携带 coActor）', JSON.stringify(d.map(e => [e.actionType, e.actorSource, e.coActor])));
  const e = evOf('骑士拔出长剑。国王站起身。全场安静下来。');
  ok(e.length === 1 && e[0].actionType === 'stand' && e[0].actor === 'A' && e[0].actorSource === 'default-lead', 'E1g 无已登记角色→默认主角 A(default-lead)', JSON.stringify(e.map(x => [x.actionType, x.actor, x.actorSource])));
}

// —— E2 保留重复 ——
{
  const a = evOf('英雄点头，随后点头。');
  ok(a.length === 2 && a[0].occurrenceId !== a[1].occurrenceId && a[0].clauseId !== a[1].clauseId, 'E2a 点头两次保留两次且 occurrenceId/clauseId 不同', JSON.stringify(a.map(e => [e.occurrenceId, e.clauseId])));
  const b = evOf('英雄挥手打招呼。');
  ok(b.filter(e => e.actionType === 'wave').length === 1, 'E2b 同子句紧邻同动作（挥手/打招呼）合并为一次', JSON.stringify(b.map(e => [e.actionType, e.kw])));
  const c = evOf('村民点头致意。');
  ok(c.length === 1 && c[0].actionType === 'nod', 'E2c 「致意」不再多产 wave（KEYWORD_SKIP）', JSON.stringify(c.map(e => e.actionType)));
}

// —— E3 歧义代词不猜 ——
{
  const r = ev('英雄看着村民。他后退。');
  const mv = r.events.find(e => e.actionType === 'backstep');
  ok(mv && mv.actor === null && mv.actorSource === 'ambiguous-pronoun', 'E3a 双角已提后再用「他」→actor=null(ambiguous-pronoun)', JSON.stringify(r.events.map(e => [e.actionType, e.actor, e.actorSource])));
  ok(r.warnings.some(w => w.code === 'ambiguous-pronoun' || w.code === 'actor-unknown'), 'E3b 歧义/未知施事进 warnings', JSON.stringify(r.warnings));
  const r2 = evOf('他后退了。');
  ok(r2[0]?.actor === 'A' && r2[0]?.actorSource === 'pronoun', 'E3c 唯一代词「他」→pronoun 归 A', JSON.stringify(r2.map(e => [e.actor, e.actorSource])));
}

// —— E4 被动 ——
{
  const r = evOf('英雄被村民攻击后受击。');
  const atk = r.find(e => e.actionType === 'attack');
  const hit = r.find(e => e.actionType === 'hit');
  ok(atk && atk.actor === 'B' && atk.actorSource === 'passive-rule', 'E4a 「英雄被村民攻击」施事=村民B(passive-rule)', JSON.stringify(atk));
  ok(hit && hit.actor === 'A' && hit.actorSource === 'passive-experiencer', 'E4b 固有受事 hit 的施事=受事主语英雄A(passive-experiencer)', JSON.stringify(hit));
}

// —— E5 target ——
{
  const a = evOf('英雄注视村民。');
  ok(a[0]?.actionType === 'look_at' && a[0].target === 'B', 'E5a 双人 look_at→target=B', JSON.stringify(a));
  const b = evOf('英雄注视远方。');
  ok(b[0]?.actionType === 'look_at' && b[0].target === null, 'E5b 单人 look_at 不写死 B（target=null）', JSON.stringify(b));
}

// —— E6 坐标 ——
{
  const text = '英雄走向村民，挥手打招呼。';
  const events = evOf(text);
  ok(events.length > 0 && events.every(e => e.sourceText === text.slice(e.start, e.end)), 'E6 事件坐标回切原文一致', JSON.stringify(events.map(e => [e.start, e.end, e.sourceText])));
  const r = ev('英雄挥手，然后点头。');
  ok(r.events.every((e, i, arr) => i === 0 || e.start >= arr[i - 1].end), 'E7 事件按原文出现顺序排序');
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);