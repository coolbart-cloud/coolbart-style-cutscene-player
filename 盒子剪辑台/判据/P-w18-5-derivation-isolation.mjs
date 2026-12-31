#!/usr/bin/env node
/**
 * P-w18-5-derivation-isolation.mjs — WP18-5-5 派生隔离、反应策略与出入场收敛
 *
 * D1 默认 explicit-only：未写出的对侧反应不自动生成（英雄向守卫挥手打招呼 → 默认仅 A:wave）；
 * D2 显式开关 planner-augmented 可恢复旧社交反应（B:wave*），策略值随 analyzeStory 返回值/诊断透出；
 * D3 单人故事不出双角色入场走位（英雄走进酒馆 → 仅 A 的走位，不塞 B）；
 * D4 连续两次 analyzeStory 不同策略互不污染（无 this._lastXxx 诊断缓存，共享实例可重入）；
 * D5 阶段结构携带 actor/target/text/eventIds：content 阶段 text 为真实子句原文，eventIds 对应事件 occurrenceId。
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

const ca = await imp('js/cinematic-analyzer.js');
const an = new ca.CinematicAnalyzer();
const ph = (r) => (r.choreography?.phases || []);
const types = (r) => ph(r).map(p => (p.actions || []).filter(a => !a.react).map(a => `${a.char}:${a.type}`).join('+') || p.name).join(' | ');

// D1 / D2
{
  const text = '英雄向守卫挥手打招呼。';
  const r1 = an.analyzeStory(text);
  const sig1 = ph(r1).map(p => (p.actions || []).filter(a => !a.react).map(a => `${a.char}:${a.type}`).join('+'));
  ok(r1.reactionPolicy === 'explicit-only', 'D1a 默认 reactionPolicy=explicit-only', String(r1.reactionPolicy));
  ok(sig1.length === 1 && sig1[0] === 'A:wave', 'D1b 默认不生成未写出的 B 反应（仅 A:wave）', JSON.stringify(sig1));
  const r2 = an.analyzeStory(text, { reactionPolicy: 'planner-augmented' });
  const sig2 = ph(r2).flatMap(p => (p.actions || []).map(a => `${a.char}:${a.type}${a.react ? '(react)' : ''}`));
  ok(r2.reactionPolicy === 'planner-augmented', 'D2a planner-augmented 写入返回值');
  ok(sig2.some(s => s.includes('B:wave')), 'D2b planner-augmented 恢复对侧社交反应（含 B:wave）', JSON.stringify(sig2));
}

// D3 单人不出双人走位
{
  const r = an.analyzeStory('英雄走进酒馆。');
  const chars = new Set();
  for (const p of ph(r)) for (const a of (p.actions || [])) chars.add(a.char);
  ok(chars.size === 1 && chars.has('A'), 'D3 单人故事仅 A 走位（不自动塞 B walk）', JSON.stringify([...chars]));
  const r2 = an.analyzeStory('英雄走进酒馆，看见守卫坐在角落。');
  const chars2 = new Set();
  for (const p of ph(r2)) for (const a of (p.actions || [])) chars2.add(a.char);
  ok(chars2.has('A') && chars2.has('B'), 'D3b 双人故事两侧都有走位/动作', JSON.stringify([...chars2]));
}

// D4 可重入 / 无共享单例污染
{
  const text = '英雄向守卫挥手打招呼。';
  const a1 = an.analyzeStory(text);
  const b1 = an.analyzeStory(text, { reactionPolicy: 'planner-augmented' });
  const a2 = an.analyzeStory(text);
  ok(JSON.stringify(ph(a1)) === JSON.stringify(ph(a2)), 'D4 同实例先默认→增强→再默认，首尾结果逐字节一致（无实例级残留）');
  ok(ph(b1).length >= ph(a1).length, 'D4b 增强结果与默认互不影响');
}

// D5 阶段字段
{
  const r = an.analyzeStory('村民抬手指向钟楼。英雄点头。');
  const content = ph(r).filter(p => p.actionType);
  const okFields = content.every(p => p.actor && p.text && Array.isArray(p.eventIds) && p.eventIds.length > 0);
  ok(okFields, 'D5a 动作阶段均有 actor/text/eventIds', JSON.stringify(content.map(p => [p.actionType, p.actor, p.text, p.eventIds])));
  const ids = new Set((r.storyEvents || []).map(e => e.occurrenceId));
  ok(content.every(p => p.eventIds.every(id => ids.has(id))), 'D5b phase.eventIds 全部指向本句事件流 occurrenceId');
  ok(content[0]?.text?.includes('指向') && content[0]?.actor === 'B', 'D5c 指向阶段 text 为真实子句原文、actor=B', JSON.stringify([content[0]?.text, content[0]?.actor]));
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);