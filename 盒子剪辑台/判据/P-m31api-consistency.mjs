/**
 * P-m31api-consistency.mjs — 3→1 API（10）：阶段②正文叙事-动作一致性 + failedStage 分段
 *   回归判据（第91轮）
 *
 * 守什么（对照 00-权威认知/06-12算法指导/10-宏转故事-API.md §7.1 U1/U2）：
 *   A组：串联管线行为三态——战斗宏×②宁静正文 ⇒ ok:true（不拦截）+ storyToneConflicts
 *     非空 + trace ⚠；战斗宏×②紧张正文 ⇒ 零冲突；非战斗宏×宁静正文 ⇒ 不检查。
 *   B组：failedStage 三态——①失败/②失败分别标识，成功路径无此键；server 降级文案
 *     分段化（源码级断言 degradedReason 模板含「阶段」前缀）。
 *   C组：storyToneConflict 单元判别力——容错不炸（R27）、假动作键不误报、武器 stance 族算战斗。
 *
 * LLM 用注入 mock（llmInvoke 依赖注入），不依赖网络。
 * mock 路由实测口径：阶段① system=「你是情感节拍分析器…」，prompt（含「镜头序列」）
 *   在 user 段；阶段② system 含「故事改写器」。故事正文须 ≥40 字（verify_story 下限）。
 * 用法：node 判据/P-m31api-consistency.mjs
 */
const { storyToneConflict, toneConsistencyCheck } =
  await import(new URL('../js/converters/macro-to-storyboard-pipeline.js', import.meta.url));
const { runMacroToStoryPipeline: runM31 } =
  await import(new URL('../js/converters/macro-to-story-pipeline.js', import.meta.url));
const { readFileSync } = await import('node:fs');

let pass = 0, fail = 0;
const ok = (cond, label, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + label + (detail ? '  ' + detail : '')); }
  else { fail++; console.log('  ✗ ' + label + (detail ? '  ' + detail : '')); }
};

const COMBAT_MACRO = [
  '[场景]', 'type=arena', '',
  '[人物A]', 'skin=hero pos=0,0,0', '0.5: attack dur=1.5', '',
  '[人物B]', 'skin=guard pos=3,0,0', '1.0: hit dur=1.0', '',
  '[镜头]', '0: cut shot=MEDIUM subject=A dur=3',
].join('\n');
const CALM_MACRO = COMBAT_MACRO
  .replace('0.5: attack dur=1.5', '0.5: wave dur=1.5')
  .replace('1.0: hit dur=1.0', '1.0: nod dur=1.0');

const NARR_TENSE = JSON.stringify({
  scene: { mood: '剑拔弩张', time: '黄昏', lighting: '硬光' },
  beats: [{ at: 0, emotion: '紧张', intensity: 0.9, note: '攻击逼近' }],
  visualContract: { palette: '冷色', atmosphere: '肃杀' },
  shotNotes: [{ at: 0, note: '压迫感' }],
});
const STORY_TENSE = JSON.stringify({ title: '对决', paragraphs: ['刀光一闪，英雄直取对手要害，两人瞬间缠斗在一起，剑拔弩张，谁也不肯后退半步，紧张的气氛笼罩整个竞技场。'] });
const STORY_CALM = JSON.stringify({ title: '午后', paragraphs: ['宁静的午后，英雄与对手相对而坐，微风拂过，一切安逸得像什么都没发生，温馨而漫长，静谧笼罩着两个人。'] });

/** mock 路由：阶段② system 含「故事改写器」；其余（阶段① 情感节拍分析器）返回叙事 JSON */
const mkLlm = (narr, story) => async (system) => {
  const s = String(system || '');
  if (s.includes('故事改写器')) return story;
  return narr;
};

console.log('A组 · 串联管线三态（阶段②正文核对）');
{
  const r1 = await runM31({ macro: COMBAT_MACRO, llmInvoke: mkLlm(NARR_TENSE, STORY_CALM) });
  ok(r1.ok === true, 'A1 战斗宏×②宁静正文 ⇒ ok:true（核对不拦截，与 09 A11 同设计）',
    r1.ok ? '' : 'errors[0]=' + ((r1.errors || [])[0] || ''));
  ok(Array.isArray(r1.storyToneConflicts) && r1.storyToneConflicts.length > 0,
    'A2 storyToneConflicts 非空');
  ok((r1.trace || []).some(t => t.name.includes('叙事-动作一致性') && String(t.summary).startsWith('⚠')),
    'A3 trace 有 ⚠ 行（不静默）');

  const r2 = await runM31({ macro: COMBAT_MACRO, llmInvoke: mkLlm(NARR_TENSE, STORY_TENSE) });
  ok(r2.ok === true && !('storyToneConflicts' in r2), 'A4 战斗宏×②紧张正文 ⇒ 无 storyToneConflicts 键（键集纪律）');
  ok((r2.trace || []).some(t => t.name.includes('叙事-动作一致性') && t.summary === '通过'),
    'A5 trace 记「通过」');

  const r3 = await runM31({ macro: CALM_MACRO, llmInvoke: mkLlm(NARR_TENSE, STORY_CALM) });
  ok(r3.ok === true && !('storyToneConflicts' in r3), 'A6 非战斗宏×宁静正文 ⇒ 不检查、不误报');
}

console.log('B组 · failedStage 三态 + server 文案分段化');
{
  const r1 = await runM31({ macro: COMBAT_MACRO, llmInvoke: async () => { throw new Error('mock down'); } });
  ok(r1.ok === false && r1.failedStage === '①宏→分镜', `B1 ①失败 → failedStage=${r1.failedStage}`);
  const narrOkStoryDown = async (system) => {
    const s = String(system || '');
    if (s.includes('故事改写器')) throw new Error('story stage down');
    return NARR_TENSE;
  };
  const r2 = await runM31({ macro: COMBAT_MACRO, llmInvoke: narrOkStoryDown, maxStoryRepairRounds: 1 });
  ok(r2.ok === false && r2.failedStage === '②分镜→故事', `B2 ②失败 → failedStage=${r2.failedStage}`);
  const r3 = await runM31({ macro: COMBAT_MACRO, llmInvoke: mkLlm(NARR_TENSE, STORY_TENSE) });
  ok(!('failedStage' in r3), 'B3 成功路径无 failedStage 键');
  const srv = readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  ok(srv.includes('阶段${stage} LLM 异常') && srv.includes('阶段${stage} 产物未过门禁'),
    'B4 server degradedReason 模板分段化（阶段前缀在文）');
  ok(/const stage = String\(pipeline\.failedStage/.test(srv), 'B5 server 读 failedStage 组装');
}

console.log('C组 · storyToneConflict 单元判别力');
{
  ok(storyToneConflict(CALM_MACRO, '宁静的午后').length === 0, 'C1 非战斗宏恒 0 项（不做反向清单）');
  ok(storyToneConflict('不是宏的文字', '宁静').length === 0, 'C2 解析失败容错返 0 项（R27 不炸）');
  const one = storyToneConflict(COMBAT_MACRO, '宁静的午后');
  ok(one.length === 1 && one[0].includes('attack') && one[0].includes('宁静'),
    'C3 单点冲突 ⇒ 恰 1 条可读错误');
  const weapon = storyToneConflict(COMBAT_MACRO.replace('attack', 'sweep_cut'), '祥和的下午');
  ok(weapon.length === 1 && weapon[0].includes('sweep_cut'), 'C4 武器 stance 族算战斗动作');
  ok(toneConsistencyCheck(null, null).length === 0, 'C5 兄弟入口容 null 不炸（12 判据同源回归）');
}

console.log(`\nP-m31api-consistency：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
