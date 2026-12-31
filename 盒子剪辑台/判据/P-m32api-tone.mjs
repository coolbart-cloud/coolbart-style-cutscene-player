/**
 * P-m32api-tone.mjs — 3→2 API（12）：叙事-动作一致性检查 回归判据（第90轮）
 *
 * 守什么（对照 00-权威认知/06-12算法指导/12-宏转分镜-API.md §7.1 U2）：
 *   A组：管线行为三态——战斗宏×宁静叙事 ⇒ ok:false + tone_check ⚠ 进 trace；
 *     战斗宏×紧张叙事 ⇒ ok:true；非战斗宏×宁静叙事 ⇒ 不检查、ok:true。
 *   B组：prompt 正向锚（硬规则第5条）在文；修复轮也跑 tone（冲突持续 ⇒ tone_check 条数 = 1+修复轮数）。
 *   C组：toneConsistencyCheck 单元行为——空/缺字段输入容 null 不炸（R27）；只查冲突不做反向清单。
 *   D组（判别力）：检测器对「只有节拍冲突」「只有氛围冲突」等单点坏样本分别报出；
 *     把战斗动作判定塞假动作键不得误报。
 *
 * LLM 用注入 mock（llmInvoke 依赖注入设计），不依赖网络。
 * 用法：node 判据/P-m32api-tone.mjs
 */
import { pathToFileURL } from 'node:url';
const ROOT = new URL('../', import.meta.url);
const { runMacroToStoryboardPipeline, toneConsistencyCheck, buildNarrativePrompt } =
  await import(new URL('js/converters/macro-to-storyboard-pipeline.js', ROOT));

let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('  ✓ ' + label); } else { fail++; console.log('  ✗ ' + label); } };

const COMBAT_MACRO = [
  '[场景]', 'type=arena', '',
  '[人物A]', 'skin=hero pos=0,0,0', '0.5: attack dur=1.5', '',
  '[人物B]', 'skin=guard pos=3,0,0', '1.0: hit dur=1.0', '',
  '[镜头]', '0: cut shot=MEDIUM subject=A dur=3',
].join('\n');
const CALM_MACRO = COMBAT_MACRO
  .replace('0.5: attack dur=1.5', '0.5: wave dur=1.5')
  .replace('1.0: hit dur=1.0', '1.0: nod dur=1.0');
const PEACEFUL = {
  scene: { mood: '宁静午后', time: '黄昏', lighting: '柔光' },
  beats: [{ at: 0, emotion: '悠闲', intensity: 0.2, note: '微风拂过' }],
  visualContract: { palette: '暖色', atmosphere: '祥和' },
  shotNotes: [{ at: 0, note: '平静的对峙' }],
};
const TENSE = {
  scene: { mood: '剑拔弩张', time: '黄昏', lighting: '硬光' },
  beats: [{ at: 0, emotion: '紧张', intensity: 0.9, note: '攻击逼近' }],
  visualContract: { palette: '冷色', atmosphere: '肃杀' },
  shotNotes: [{ at: 0, note: '紧贴主体的压迫感' }],
};
const mkLlm = (n) => async () => JSON.stringify(n);

console.log('A组 · 管线三态');
{
  const r1 = await runMacroToStoryboardPipeline({ macro: COMBAT_MACRO, llmInvoke: mkLlm(PEACEFUL), maxRepairRounds: 1 });
  ok(r1.ok === false && (r1.toneErrors || []).length > 0, 'A1 战斗宏×宁静叙事 ⇒ ok:false 且 toneErrors 非空');
  ok((r1.trace || []).some(t => t.name === 'tone_check' && String(t.summary).startsWith('⚠')),
    'A2 trace 有 tone_check ⚠ 行');
  const r2 = await runMacroToStoryboardPipeline({ macro: COMBAT_MACRO, llmInvoke: mkLlm(TENSE), maxRepairRounds: 1 });
  ok(r2.ok === true && (r2.toneErrors || []).length === 0, 'A3 战斗宏×紧张叙事 ⇒ ok:true 零冲突');
  const r3 = await runMacroToStoryboardPipeline({ macro: CALM_MACRO, llmInvoke: mkLlm(PEACEFUL), maxRepairRounds: 1 });
  ok(r3.ok === true, 'A4 非战斗宏×宁静叙事 ⇒ 不检查、ok:true');
}

console.log('B组 · prompt 正向锚 + 修复轮覆盖');
{
  const p = buildNarrativePrompt('T', [0]);
  ok(p.includes('禁用宁静') && p.includes('紧张/激烈/对峙'), 'B1 硬规则第5条（正向锚）在 prompt 中');
  const r1 = await runMacroToStoryboardPipeline({ macro: COMBAT_MACRO, llmInvoke: mkLlm(PEACEFUL), maxRepairRounds: 1 });
  const toneLines = (r1.trace || []).filter(t => t.name === 'tone_check');
  ok(toneLines.length === 2, `B2 修复轮也跑 tone（${toneLines.length}/2 条 tone_check）`);
}

console.log('C组 · toneConsistencyCheck 单元行为（容 null，R27）');
{
  ok(Array.isArray(toneConsistencyCheck(null, null)) && toneConsistencyCheck(null, null).length === 0,
    'C1 ir/bd 均 null ⇒ 返回空数组不炸');
  ok(toneConsistencyCheck({ scene: { mood: '宁静' }, beats: null, shots: null }, { characters: null }).length === 0,
    'C2 非战斗 bd（characters null）+ 宁静氛围 ⇒ 不误报');
  const one = toneConsistencyCheck({ scene: { mood: '宁静午后' }, beats: [], shots: [] },
    { characters: [{ actions: [{ type: 'attack' }] }] });
  ok(one.length === 1 && one[0].includes('attack') && one[0].includes('宁静'), 'C3 单点氛围冲突 ⇒ 恰 1 条可读错误');
}

console.log('D组 · 判别力');
{
  const onlyBeat = toneConsistencyCheck({ scene: { mood: '剑拔弩张' }, beats: [{ at: 0, emotion: '悠闲' }], shots: [] },
    { characters: [{ actions: [{ type: 'hit' }] }] });
  ok(onlyBeat.length === 1 && onlyBeat[0].includes('悠闲'), 'D1 只有节拍冲突也报（不止查氛围）');
  const onlyShot = toneConsistencyCheck({ scene: { mood: '紧张' }, beats: [], shots: [{ at: 0, note: '祥和的画面' }] },
    { characters: [{ actions: [{ type: 'kick' }] }] });
  ok(onlyShot.length === 1 && onlyShot[0].includes('祥和'), 'D2 只有镜头意图冲突也报');
  const fake = toneConsistencyCheck({ scene: { mood: '宁静' }, beats: [], shots: [] },
    { characters: [{ actions: [{ type: '__fake_action__' }] }] });
  ok(fake.length === 0, 'D3 假动作键不误报（战斗判定只认注册表/COMBAT_ACTIONS 成员）');
  const weapon = toneConsistencyCheck({ scene: { mood: '宁静' }, beats: [], shots: [] },
    { characters: [{ actions: [{ type: 'sweep_cut' }] }] });
  ok(weapon.length === 1, 'D4 武器 stance 族（sweep_cut）算战斗动作');
}

console.log(`\nP-m32api-tone：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
