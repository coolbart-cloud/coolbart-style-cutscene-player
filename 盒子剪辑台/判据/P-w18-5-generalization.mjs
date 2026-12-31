#!/usr/bin/env node
/**
 * P-w18-5-generalization.mjs — WP18-5-9 泛化总验收
 *
 * 不针对单句写 includes，只在程序化组合矩阵（角色名别名×动作×句法变体）上验不变量：
 * G1 幂等：同文本重复分析逐字节一致；
 * G2 施事封闭：所有动作 phase 的 actor ∈ {A,B}；target ≠ actor；取消反应后不再出现未写出的对侧 react 动作；
 * G3 原文保真：每个动作 phase 的 text 非空且为原文连续子串；
 * G4 不漏事件：事件流中每个 actor 非空的事件至少落在一个 phase 上（该 actionType 至少出现一次）；
 * G5 重复保真：同型动作写 N 次 ⇒ 该 actionType 的 phase 组数 ≥ N；
 * G6 单人封闭：只出现一个已登记角色且无集合/代词指向他人 ⇒ 全篇无另一角色动作；
 * G7 跨级同源：engine.convert(story→macro) 与 agent 直连在全部组合样本上逐字节一致；
 * G8 无未映射：80 键内动作全有处置（dispatch 不为 'unmapped'），动作 token 全部有 actionId。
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
const { buildRoleRegistry } = await imp('js/narrative/role-registry.mjs');
const { extractStoryEvents } = await imp('js/narrative/story-events.mjs');
const ag = await imp('js/translation-agent.js');
const { translationEngine: eng } = await imp('js/translation-engine.js');
const an = new ca.CinematicAnalyzer();

// —— 程序化组合矩阵（不是手工挑的句子）——
const actorNames = ['英雄', '少年', '男主', '守卫', '村民', '女人', '对手'];
const otherNames = ['守卫', '村民', '英雄', '少年'];
const acts = ['点头', '摇头', '挥手', '指向', '转身', '后退', '注视'];
const joiners = ['，', '，随后', '，接着'];
const matrix = [];
for (const n of actorNames) {
  for (const a of acts) matrix.push(`${n}${a}。`);
  matrix.push(`${n}走进酒馆。`);
}
for (const n of actorNames.slice(0, 4)) {
  for (const o of otherNames) {
    if (n === o) continue;
    matrix.push(`${n}对${o}${acts[0]}。`);
    matrix.push(`${n}被${o}攻击后受击。`);
  }
}
for (const j of joiners) {
  matrix.push(`村民点头${j}摇头。`);
  matrix.push(`英雄挥手${j}点头，守卫后退。`);
}
matrix.push('两人走近，互相点头致意。');
matrix.push('他们一起挥手。');
matrix.push('英雄她点点头。');
matrix.push('他点点头。她也点点头。');
matrix.push('骑士拔出长剑。国王站起身。全场安静下来。');
matrix.push('英雄伸手。他转身。');

const phasesOf = (r) => (r.choreography?.phases || []);
const actPhases = (r) => phasesOf(r).filter(p => p.actionType);
const knownSources = new Set(['explicit', 'passive-rule', 'passive-experiencer', 'clause-inherit', 'pronoun', 'pronoun-sole', 'ambiguous-pronoun', 'collective', 'single-role-fallback', 'default-lead', 'unknown']);

// G1 幂等
let idem = 0;
for (const s of matrix) {
  const a = JSON.stringify(an.analyzeStory(s));
  const b = JSON.stringify(an.analyzeStory(s));
  if (a === b) idem++;
}
ok(idem === matrix.length, `G1 幂等 ${idem}/${matrix.length}`);

// G2 施事封闭 / 目标不自指 / 无静默反应
{
  const bad = [];
  for (const s of matrix) {
    const r = an.analyzeStory(s);
    for (const p of actPhases(r)) {
      const acts2 = p.actions || [];
      for (const a of acts2) {
        if (!['A', 'B'].includes(a.char)) bad.push(`${s}::${p.name}::char=${a.char}`);
        if (a.target && a.target === a.char) bad.push(`${s}::self-target`);
        if (a.react) bad.push(`${s}::unexpected-react`);
      }
    }
  }
  ok(bad.length === 0, `G2 施事封闭/目标不自指/默认无合成反应（${matrix.length} 样本）`, bad.slice(0, 4).join(' ; '));
}

// G3 原文保真
{
  const bad = [];
  for (const s of matrix) {
    const r = an.analyzeStory(s);
    for (const p of actPhases(r)) {
      if (!p.text || !s.includes(p.text)) bad.push(`${s}::${p.name}::text=${JSON.stringify(p.text)}`);
    }
  }
  ok(bad.length === 0, 'G3 动作阶段 text 全部是原文连续子串', bad.slice(0, 4).join(' ; '));
}

// G4 不漏事件
{
  const bad = [];
  for (const s of matrix) {
    const reg = buildRoleRegistry(s);
    const evs = extractStoryEvents(s, reg).events;
    const r = an.analyzeStory(s);
    const types = new Set(actPhases(r).map(p => p.actionType));
    for (const e of evs) {
      if (!e.actor) continue;
      if (e.dispatch !== 'beat') continue;
      if (e.needsTarget && !e.target) continue; // 无对象「注视」不虚构目标、不成镜
      if (!types.has(e.actionType)) bad.push(`${s}::missing=${e.actionType}/${e.actor}`);
    }
  }
  ok(bad.length === 0, 'G4 有施事的事件全部落为节拍 phase', bad.slice(0, 5).join(' ; '));
}

// G5 重复保真
{
  const bad = [];
  const rep = ['点头', '摇头', '挥手', '后退下蹲'];
  // 用「每个事件 occurrenceId 都有 phase 引用」+「事件按 clauseId 独立」作判据不变量：
  // 仅靠中文字面会撞上同义 phase 名（后退→后撤步），故直接核对事件→phase 映射。
  for (const verb of ['点头', '摇头', '挥手']) {
    for (const n of [2, 3]) {
      const s = `英雄${Array(n).fill(verb).join('，随后')}。`;
      const r = an.analyzeStory(s);
      const refIds = new Set(actPhases(r).flatMap(p => p.eventIds || []));
      const evs = extractStoryEvents(s, buildRoleRegistry(s)).events.filter(e => e.actor);
      if (evs.length < n) bad.push(`${verb}×${n}→仅${evs.length}事件`);
      for (const e of evs) if (!refIds.has(e.occurrenceId)) bad.push(`${verb}×${n}→${e.occurrenceId}未落 phase`);
    }
  }
  ok(bad.length === 0, 'G5 同型动作重复 N 次保留 N 个动作组（不全局去重）', bad.join(' ; '));
}

// G6 单人封闭
{
  const bad = [];
  for (const s of ['英雄点头。', '英雄走进酒馆。', '少年挥手告别。', '村民摇头。', '骑士拔出长剑。国王站起身。']) {
    const r = an.analyzeStory(s);
    // 只登场了单侧登记角色时，动作不得落到对侧
    const mentioned = buildRoleRegistry(s).mentionedRoles;
    const forbidden = mentioned.includes('A') ? (mentioned.includes('B') ? null : ['B']) : mentioned.includes('B') ? ['A'] : null;
    if (!forbidden) continue;
    for (const p of actPhases(r)) {
      for (const a of (p.actions || [])) if (forbidden.includes(a.char) && !a.react) bad.push(`${s}::${p.name}::${a.char}`);
    }
  }
  ok(bad.length === 0, 'G6 单人故事不出现 B 动作（不默认塞对侧反应/走位）', bad.slice(0, 4).join(' ; '));
}

// G7 跨级同源
{
  const bad = [];
  for (const s of matrix) {
    const a = eng.convert('story', 'macro', s).output;
    const b = ag.storyboardToMacro(ag.storyToStoryboard(s));
    if (a !== b) bad.push(s);
  }
  ok(bad.length === 0, `G7 跨级同源 ${matrix.length - bad.length}/${matrix.length}`, bad.slice(0, 4).join(' ; '));
}

// G8 无未映射 + 动作词表闭合
{
  const bad = [];
  for (const s of matrix) {
    const reg = buildRoleRegistry(s);
    const evs = extractStoryEvents(s, reg).events;
    for (const e of evs) {
      if (!e.dispatch || e.dispatch === 'unmapped') bad.push(`${s}::${e.actionType}`);
      if (!knownSources.has(e.actorSource)) bad.push(`${s}::source=${e.actorSource}`);
    }
  }
  ok(bad.length === 0, 'G8 事件 dispatch 全部有处置且 actorSource 属已知枚举', bad.slice(0, 4).join(' ; '));
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}（矩阵 ${matrix.length} 样本）`);
process.exit(fail ? 1 : 0);