#!/usr/bin/env node
/**
 * P-w18-5-shot-arc-context.mjs — WP18-5-6 景别层序、语境透传与弧线策略合流
 *
 * C1 对话/角色景别优先级：dialogueTarget || actorType || old —— 文本点名的对话对象角色 > 正在动作的角色 > 旧对齐值；
 * C2 单人无对话动作镜头 type 跟 actor（A → 'A'，B → 'reverse_B'），不再统一写死 'A'；
 * C3 shotRecords 携带 actor 与 phaseText（真实子句原文）；
 * C4 同句双动作各自保留原文片段（不串句）；
 * C5 空文本/停用文本安全返回，不抛错。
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
const ag = await imp('js/translation-agent.js');
const an = new ca.CinematicAnalyzer();

const storyboardOf = (text) => {
  const sb = ag.storyToStoryboard(text);
  return sb.split('\n').filter(l => /^镜头\d+/.test(l));
};

// C1 / C2 / C3
{
  const sb = ag.storyToStoryboard('村民点头。');
  const lines = sb.split('\n').filter(l => /^镜头\d+/.test(l));
  ok(lines.length >= 1 && lines[0].includes('subject=B'), 'C1/C2 村民点头→镜头对象为 B（type=B 而非写死 A）', lines.join(' || '));
  const sb2 = ag.storyToStoryboard('英雄注视村民。');
  const l2 = sb2.split('\n').filter(l => /^镜头\d+/.test(l));
  ok(l2.some(l => /注视（A[^）]*>B|A面向>B/.test(l)), 'C1b 注视动作携带目标 B', l2.join(' || '));
  const diagSink = {};
  ag.storyToStoryboard('英雄注视村民。', diagSink);
  const cp = diagSink.diagnostics?.story;
  ok(cp && Array.isArray(cp.storyEvents) && cp.storyEvents.length > 0, 'C3 sink 诊断侧信道写入 storyEvents', JSON.stringify(Object.keys(cp || {})));
  ok(cp && cp.reactionPolicy === 'explicit-only', 'C3b sink 诊断透出 reactionPolicy');
  ok(!/this\._last[A-Z]/.test(await (await import('node:fs/promises')).readFile(path.join(ROOT, 'js/cinematic-analyzer.js'), 'utf8')), 'C4 分析器无 this._lastXxx 诊断缓存');
}

// C2 反向角色
{
  const r = an.analyzeStory('村民抬手指向钟楼。');
  const p = (r.choreography?.phases || []).find(x => x.actionType === 'point');
  ok(p && p.actor === 'B' && p.target == null, 'C2b 指向 actor=B、无显式目标不虚构', JSON.stringify([p?.actor, p?.target]));
  ok(p && String(p.text || '').includes('指向'), 'C2c 阶段 text 保真原文片段', String(p?.text));
}

// C4 双动作不串句
{
  const sb = ag.storyToStoryboard('英雄点头。村民摇头。');
  const lines = sb.split('\n').filter(l => /^镜头\d+/.test(l));
  const nodLine = lines.find(l => l.includes('点头'));
  const shakeLine = lines.find(l => l.includes('摇头'));
  ok(!!nodLine && /A点头/.test(nodLine), 'C4a 点头镜归属 A', String(nodLine));
  ok(!!shakeLine && /B摇头/.test(shakeLine), 'C4b 摇头镜归属 B', String(shakeLine));
}

// C5 安全
{
  let threw = false;
  try { an.analyzeStory(''); ag.storyToStoryboard(''); } catch (e) { threw = true; }
  ok(!threw, 'C5 空文本不抛错');
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);