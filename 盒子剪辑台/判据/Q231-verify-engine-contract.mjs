/**
 * Q231-verify-engine-contract.mjs — 第231轮 · 转换引擎节点契约守卫
 *
 * 三组断言：
 *   S 组（静态）：契约字段完整性 + 依赖可解析 + 「分析步骤不进生成链」架构规则
 *   R 组（运行时）：11 个基线用例的 `contract.errors` 必须为空、不得走兜底
 *   D 组（交叉校验）：**声明 vs 实测** —— `kind==='analysis'` ⟺ 禁用该步后产物不变
 *
 * D 组是本文件的核心：静态声明可以自洽地写错（抄一遍就"一致"了），
 * 只有「按声明去禁用、看产物有没有变」才能证明 kind 没写反。
 *   第231轮实测结论：21 步中 8 个影响产物（transform 4 + generation 4）、13 个不影响（全为 analysis）。
 *
 * 运行：node 判据/Q231-verify-engine-contract.mjs
 */
import crypto from 'node:crypto';
import { PROCEDURES, translationEngine } from '../js/translation-engine.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  [' + extra + ']' : '')); }
};
const md5 = s => crypto.createHash('md5').update(s, 'utf8').digest('hex');

const procKeys = Object.keys(PROCEDURES);
const allSteps = [];
for (const pk of procKeys) for (const s of PROCEDURES[pk].steps) allSteps.push({ pk, ...s });

// ══════════════════════════════════════════════════════════
// S 组 · 静态契约
// ══════════════════════════════════════════════════════════
console.log('\nS 组 · 静态契约');

ok(allSteps.length === 21, `S1 步骤总数 = 21（实测 ${allSteps.length}）`);

const missing = allSteps.filter(s => !s.kind || !Array.isArray(s.produces) || !Array.isArray(s.consumes));
ok(missing.length === 0, 'S2 每步都有 kind/produces/consumes 三字段',
  missing.map(s => `${s.pk}/${s.name}`).join(','));

const badKind = allSteps.filter(s => !['analysis', 'transform', 'generation'].includes(s.kind));
ok(badKind.length === 0, 'S3 kind 只能是 analysis/transform/generation',
  badKind.map(s => `${s.name}=${s.kind}`).join(','));

for (const pk of procKeys) {
  const gens = PROCEDURES[pk].steps.filter(s => s.kind === 'generation');
  ok(gens.length === 1 && gens[0].produces.includes('output'),
    `S4 ${pk} 恰有 1 个 generation 且产出 output（实测 ${gens.length}）`);
}

// 依赖可解析：consumes 的键必须由**更早**的步骤产出（或 input/rules）
{
  const unresolved = [];
  for (const pk of procKeys) {
    const produced = new Set(['input', 'rules']);
    for (const s of PROCEDURES[pk].steps) {
      for (const k of s.consumes) if (!produced.has(k)) unresolved.push(`${pk}#${s.name} 需要「${k}」`);
      for (const k of s.produces) produced.add(k);
    }
  }
  ok(unresolved.length === 0, 'S5 所有 consumes 都能被更早的步骤满足（顺序未错乱）', unresolved.join(';'));
}

// 架构规则：分析结果不得进入生成/转换链（否则 kind 应改为 transform）
{
  const violations = [];
  for (const pk of procKeys) {
    const analysisKeys = new Set();
    for (const s of PROCEDURES[pk].steps) {
      if (s.kind === 'generation' || s.kind === 'transform') {
        for (const k of s.consumes) {
          if (analysisKeys.has(k)) violations.push(`${pk}#${s.name} 消费了分析产物「${k}」`);
        }
      }
      if (s.kind === 'analysis') for (const k of s.produces) analysisKeys.add(k);
    }
  }
  ok(violations.length === 0, 'S6 ★ 无生成/转换步骤消费 analysis 产物（分析只喂展示）', violations.join(';'));
}

// ══════════════════════════════════════════════════════════
// R 组 · 运行时契约（基线用例不得有契约违规 / 不得走兜底）
// ══════════════════════════════════════════════════════════
console.log('\nR 组 · 运行时契约');
const S = '英雄走进酒馆，看见守卫坐在角落喝酒。英雄向他挥手打招呼，守卫点头回应，英雄走过去坐下。';
const SB = [
  '镜头1 (0-2.6s)：远景·俯视 | 英雄走进森林，夜晚的雾气中 → 降镜',
  '镜头2 (2.6-6.2s)：中景·平视 | 守卫鞠躬 → 固定机位',
].join('\n');
const SBS = ['[场景]', 'type=forest', 'time=night', '[人物A]', 'skin=hero', '1: wave dur=2', '[镜头]', '0: cut shot=wide'].join('\n');
const M = ['[场景]', 'type=plains', '[人物A]', 'skin=hero', '0.5: sit dur=2.5', '[镜头]', '0.5: cut shot=wide'].join('\n');

const RUN_CASES = [
  ['story→storyboard', 'story', 'storyboard', S],
  ['storyboard→macro', 'storyboard', 'macro', SB],
  ['storyboard→macro(结构化)', 'storyboard', 'macro', SBS],
  ['macro→storyboard', 'macro', 'storyboard', M],
  ['storyboard→story', 'storyboard', 'story', SB],
  ['storyboard→story(结构化)', 'storyboard', 'story', SBS],
  ['story→macro', 'story', 'macro', S],
  ['macro→story', 'macro', 'story', M],
];

{
  let errTotal = 0, fbTotal = 0, traceBad = 0;
  for (const [name, f, t, i] of RUN_CASES) {
    const r = translationEngine.convert(f, t, i);
    const c = r.reasoning.contract || {};
    if ((c.errors || []).length) { errTotal++; console.log(`    ! ${name}: ${c.errors.join(' / ')}`); }
    if (c.fallbackUsed) { fbTotal++; console.log(`    ! ${name}: 走了兜底生成器`); }
    const tr = r.reasoning.trace || [];
    if (!tr.every(x => x.kind && x.status)) traceBad++;
  }
  ok(errTotal === 0, 'R1 全部用例 contract.errors 为空', `违规用例 ${errTotal}`);
  ok(fbTotal === 0, 'R2 全部用例未走兜底生成器（产物确实来自 generation 步骤）', `兜底 ${fbTotal}`);
  ok(traceBad === 0, 'R3 trace 每步都带 kind/status（UI 可区分分析/转换/生成）');
}

// 缺口已修：结构化 2→1 必须产出真内容（第231轮 P3）
{
  const r = translationEngine.convert('storyboard', 'story', SBS);
  ok(r.output.trim().length > 0, 'R4 ★ 结构化分镜 2→1 产出非空（第231轮 P3 修复前为空串）', JSON.stringify(r.output));
  ok(r.output.includes('森林'), 'R5 结构化 2→1 透传了场景（走事实层渲染）', r.output);
}

// ══════════════════════════════════════════════════════════
// D 组 · 声明 vs 实测（kind='analysis' ⟺ 禁用后产物不变）
// ══════════════════════════════════════════════════════════
console.log('\nD 组 · 声明 vs 实测（死步交叉校验）');

// 用代表性用例（覆盖全部 4 个 procedure 的产物路径），兼顾耗时。
// ★ 「回合制编排」只有在 TURN_TAKING_RULES 命中时才会改写 B 的动作 ⇒ 必须有一条交战用例，
//   否则该步骤会被误判成「声明 transform 但无效」（首版就漏了这条用例）。
const SB_FIGHT = [
  '镜头1 (0-2s)：中景·平视 | 英雄攻击守卫 → 快速跟拍',
  '镜头2 (2-4s)：近景·仰视 | 守卫闪避 → 微摇',
].join('\n');

const D_CASES = [
  ['story', 'storyboard', S],
  ['storyboard', 'macro', SB],
  ['storyboard', 'macro', SB_FIGHT],
  ['macro', 'storyboard', M],
  ['storyboard', 'story', SB],
];

let fallbackCount = 0;
{
  const real = translationEngine._directGenerate.bind(translationEngine);
  translationEngine._directGenerate = (...a) => { fallbackCount++; return real(...a); };
}

const runOne = ([f, t, i]) => {
  const fb = fallbackCount;
  const r = translationEngine.convert(f, t, i);
  return { md5: md5(r.output || ''), fb: fallbackCount > fb };
};

{
  const mismatches = [];
  let analysisCount = 0, effectiveCount = 0;
  for (const pk of procKeys) {
    const proc = PROCEDURES[pk];
    const before = D_CASES.map(runOne);
    for (let idx = 0; idx < proc.steps.length; idx++) {
      const step = proc.steps[idx];
      const saved = step.execute;
      step.execute = () => ({ summary: '[disabled]' });
      let after;
      try { after = D_CASES.map(runOne); } finally { step.execute = saved; }
      const changed = D_CASES.some((_, k) => after[k].md5 !== before[k].md5);
      const masked = D_CASES.some((_, k) => after[k].md5 === before[k].md5 && !before[k].fb && after[k].fb);
      const effective = changed || masked;
      if (step.kind === 'analysis') analysisCount++; else effectiveCount++;
      // 声明为 analysis ⇒ 必须无效；声明为 transform/generation ⇒ 必须有效
      if (step.kind === 'analysis' && effective) {
        mismatches.push(`${pk}#${step.name} 声明 analysis 但禁用后产物变化（应改 transform/generation）`);
      }
      if (step.kind !== 'analysis' && !effective) {
        mismatches.push(`${pk}#${step.name} 声明 ${step.kind} 但禁用后产物不变（应改 analysis）`);
      }
    }
  }
  ok(mismatches.length === 0,
    `D1 ★ 每个步骤的 kind 声明与「禁用后产物是否变化」完全一致（analysis ${analysisCount} / 有效 ${effectiveCount}）`,
    mismatches.join(';'));
  // R7 审计重锚：R5 把「分镜镜头解析/场景配置提取/角色动作识别」三步诚实降为 analysis
  //（产物链只走 _storyboardToMacro，不消费三者），分布由 14/7 变为 17/4。
  ok(analysisCount === 17 && effectiveCount === 4,
    `D2 分布锁定：analysis=17、transform+generation=4（R5 三诊断步改 analysis；实测 ${analysisCount}/${effectiveCount}）`);
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
