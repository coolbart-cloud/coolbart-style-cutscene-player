/**
 * P-m32-carrier.mjs — 3→2 载体互认 + 叙事层数据面 回归判据（第90轮）
 *
 * 守什么（对照 12 §7.1 U1 / 11 §0）：
 *   A组（互认·管线侧）：3→2 管线产物（五区块结构化分镜 + # 叙事注释）喂
 *     05 分镜→故事（分支1）与 07 分镜→宏（结构化快速路径），两端都过门禁——
 *     契约 CLI手册/13 §2「分镜格式的两种形态，CLI 必须同时支持」。
 *   B组（互认·本地侧）：11 产物（自由文本分镜「镜头N」形态）喂 05/07 同样过门禁（既有闭环正向确认）。
 *   C组（叙事层数据面）：管线 ir 携带 scene.mood / beats / shots[].note，
 *     server 端 narrative 结构化透传（P0-2 后叙事不进文本载体）的数据源在。
 *   D组（判别力）：空输入喂 05/07 必须 ok:false（门禁不是恒真）；
 *     契约原文锚（13 §2「两种形态」+「必须同时支持」）在文，防契约漂移。
 *
 * 用法：node 判据/P-m32-carrier.mjs
 */
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
const ROOT = new URL('../', import.meta.url);
const fileURL = (p) => new URL(p, ROOT);
const { runMacroToStoryboardPipeline } = await import(fileURL('js/converters/macro-to-storyboard-pipeline.js'));
const { storyboard_to_story } = await import(fileURL('js/converters/local/storyboard_to_story.js'));
const { storyboard_to_macro } = await import(fileURL('js/converters/local/storyboard_to_macro.js'));

let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('  ✓ ' + label); } else { fail++; console.log('  ✗ ' + label); } };

const MACRO = [
  '[场景]', 'type=tavern time=dusk', '',
  '[人物A]', 'skin=hero pos=0,0,0', '0.5: wave dur=1.5', '2.5: walk path=0,0,0;2,0,0 dur=2', '',
  '[人物B]', 'skin=guard pos=3,0,0', '1.0: nod dur=1.0', '',
  '[镜头]', '0: cut shot=MEDIUM subject=A dur=3', '3: cut shot=CLOSE_UP subject=B dur=2',
].join('\n');
const TENSE = {
  scene: { mood: '剑拔弩张', time: '黄昏', lighting: '硬光' },
  beats: [{ at: 0, emotion: '紧张', intensity: 0.8, note: '对峙成形' }],
  visualContract: { palette: '暖色', atmosphere: '压抑' },
  shotNotes: [{ at: 0, note: '交代人物关系' }, { at: 3, note: '守卫的反应' }],
};

console.log('A组 · 管线产物（五区块+注释）喂 05 / 07');
let sbText = '';
{
  const r = await runMacroToStoryboardPipeline({ macro: MACRO, llmInvoke: async () => JSON.stringify(TENSE), maxRepairRounds: 1 });
  ok(r.ok === true && (r.storyboardText || '').length > 0, 'A0 管线产出非空（前置）');
  sbText = r.storyboardText || '';
  const r05 = storyboard_to_story(sbText);
  ok(r05 && r05.ok === true && (r05.output || '').trim().length > 0,
    'A1 管线产物喂 05 分镜→故事 → ok:true 非空（契约 §2.2 结构化形态被接受）');
  const r07 = storyboard_to_macro(sbText);
  ok(r07 && r07.ok === true && (r07.output || '').trim().length > 0,
    'A2 管线产物喂 07 分镜→宏 → ok:true 非空（结构化快速路径被接受）');
}

console.log('B组 · 11 产物（自由文本分镜）喂 05 / 07（既有闭环正向确认）');
{
  const { macro_to_storyboard } = await import(fileURL('js/converters/local/macro_to_storyboard.js'));
  const r11 = macro_to_storyboard(MACRO);
  ok(r11 && r11.ok === true && (r11.output || '').length > 0, 'B0 11 产出非空（前置）');
  const r05 = storyboard_to_story(r11.output);
  ok(r05 && r05.ok === true && (r05.output || '').trim().length > 0, 'B1 11 产物喂 05 → ok:true');
  const r07 = storyboard_to_macro(r11.output);
  ok(r07 && r07.ok === true && (r07.output || '').trim().length > 0, 'B2 11 产物喂 07 → ok:true');
}

console.log('C组 · 叙事层数据面（server narrative 透传的数据源）');
{
  const r = await runMacroToStoryboardPipeline({ macro: MACRO, llmInvoke: async () => JSON.stringify(TENSE), maxRepairRounds: 1 });
  const ir = r.ir || {};
  ok(ir.scene && ir.scene.mood === '剑拔弩张', 'C1 ir.scene.mood 在（氛围透传数据源）');
  ok(Array.isArray(ir.beats) && ir.beats.length > 0 && ir.beats[0].emotion != null, 'C2 ir.beats 在（节拍透传数据源）');
  ok(Array.isArray(ir.shots) && ir.shots.some(s => s.note), 'C3 ir.shots[].note 在（镜头意图透传数据源）');
}

console.log('D组 · 判别力 + 契约锚');
{
  const e05 = storyboard_to_story('');
  ok(e05 && e05.ok === false, 'D1 空输入喂 05 ⇒ ok:false（门禁非恒真）');
  const e07 = storyboard_to_macro('');
  ok(e07 && e07.ok === false, 'D2 空输入喂 07 ⇒ ok:false（门禁非恒真）');
  const contract = readFileSync(fileURL('../CLI手册/13-分镜格式契约.md'), 'utf8');
  ok(contract.includes('两种形态') && contract.includes('必须同时支持'),
    'D3 契约锚在文：13 §2「两种形态」+「必须同时支持」（R31：判据引契约原文）');
}

console.log(`\nP-m32-carrier：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
