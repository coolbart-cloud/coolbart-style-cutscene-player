#!/usr/bin/env node
/**
 * P-w18-5-macro-bridge.mjs — WP18-5-8 2→3 桥接收口、废除有损宏重建
 *
 * B1 结构化清单解析：`指向（B指向）（持续1秒，覆盖1/2）` → [{actor:'B',actionId:'point'}]，`注视（A注视>B）` → target=B；
 * B2 动作名反查：resolveActionIdByCn('点头')='nod'，未知名返回 null；
 * B3 跨级同源：engine.convert('story','macro',text).output === storyboardToMacro(storyToStoryboard(text))（多组样本，含 B 主体/对白/战斗/集合）；
 * B4 主体不丢：村民指向的宏动作落在 [人物B] 段，而非被假 [人物A]/[人物B] 重建压回 A；
 * B5 自由文本分镜回退：非结构化描述（无「（X动作）」清单）仍走旧词表路径产 wave/nod，不报废；
 * B6 结构化负向：畸形括号/空串不抛错、不产非法 cue。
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

const { translationEngine: eng } = await imp('js/translation-engine.js');
const ag = await imp('js/translation-agent.js');
const sectionOf = (macro, chunk) => {
  const lines = String(macro).split('\n');
  const i = lines.findIndex(l => l.trim() === `[人物${chunk}]`);
  if (i < 0) return [];
  const out = [];
  for (let k = i + 1; k < lines.length && !/^\[/.test(lines[k].trim()); k++) out.push(lines[k]);
  return out;
};

// B1 / B2
{
  const c1 = ag.parseStructuredActionCues('指向（B指向）（持续1秒，覆盖1/2）');
  ok(c1 && c1.cues?.length === 1 && c1.cues[0].actor === 'B' && c1.cues[0].actionId === 'point', 'B1a 解析 B指向 → point', JSON.stringify(c1));
  const c2 = ag.parseStructuredActionCues('注视（A注视>B）');
  ok(c2?.cues?.[0]?.target === 'B', 'B1b 解析 A注视>B → target=B', JSON.stringify(c2));
  const c3 = ag.parseStructuredActionCues('挥手（A挥手、B挥手）');
  ok(c3?.cues?.length === 2 && c3.cues[0].actor === 'A' && c3.cues[1].actor === 'B', 'B1c 多角色清单 A挥手、B挥手 拆两条', JSON.stringify(c3));
  ok(ag.resolveActionIdByCn('点头') === 'nod', 'B2a resolveActionIdByCn(点头)=nod');
  ok(ag.resolveActionIdByCn('不存在动作') === null, 'B2b 未知动作名返回 null');
}

// B3 跨级同源
{
  const samples = [
    '英雄走进酒馆，挥手打招呼，守卫点头回应。',
    '村民抬手指向钟楼。英雄点头，随后摇头。',
    '英雄说：“你好。”村民点头。',
    '英雄被村民攻击后受击。',
    '两人走近，互相点头致意。',
    '英雄持续5秒挥手。',
  ];
  let same = 0;
  const diffs = [];
  for (const s of samples) {
    const a = eng.convert('story', 'macro', s).output;
    const b = ag.storyboardToMacro(ag.storyToStoryboard(s));
    if (a === b) same++; else diffs.push(s);
  }
  ok(same === samples.length, `B3 跨级同源 ${same}/${samples.length}`, diffs.join(' ; '));
}

// B4 主体不丢
{
  const s = '村民抬手指向钟楼。英雄点头。';
  const m = ag.storyboardToMacro(ag.storyToStoryboard(s));
  const bLines = sectionOf(m, 'B').join('\n');
  ok(/point/.test(bLines), 'B4 指向动作落在 [人物B] 段', bLines);
  const alines = sectionOf(m, 'A').join('\n');
  ok(/nod/.test(alines), 'B4b 点头动作落在 [人物A] 段', alines);
  ok(!/point/.test(alines), 'B4c A 段不出现被重建回来的 point');
}

// B5 自由文本回退
{
  const m = ag.storyboardToMacro('镜头1 (0.0-3.0s)：中景·平视 | 距离5 | 英雄挥手告别 → 固定机位');
  ok(/wave/.test(m), 'B5 无结构化清单的自由文本仍走旧词表产出 wave');
}

// B6 负向
{
  let threw = false;
  try {
    ag.parseStructuredActionCues('');
    ag.parseStructuredActionCues('（ ）');
    ag.parseStructuredActionCues('（X未知）');
  } catch (e) { threw = true; }
  ok(!threw, 'B6 畸形/空结构化串不抛错');
  const bad = ag.parseStructuredActionCues('（Q未知动作）');
  ok(!bad || !bad.cues || bad.cues.length === 0, 'B6b 未知动作不产 cue', JSON.stringify(bad));
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);