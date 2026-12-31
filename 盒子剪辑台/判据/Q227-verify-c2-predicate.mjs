/**
 * Q227-verify-c2-predicate.mjs — 第227轮 C-2 验证：「分镜格式判据」收敛为单一真值源
 *
 * 覆盖：
 *   P1-P7   谓词语义（标准/变体/大小写/单块不足/自由文本/普通文本）
 *   P8      自由文本判据
 *   E1-E5   端到端 4 条 local 路径未被收敛破坏（同时验证无循环依赖）
 *   E6      ★ 变体输入（[scene]/[角色A]）现在能进结构化路径（收敛前被拒）
 *   D1-D3   三个原副本位置的代码已改为 import（不再内联正则）
 */
import { readFileSync } from 'node:fs';
import { isStructuredStoryboard, isFreeformStoryboard } from '../js/converters/reverse-parse.js?v=202612292140';
import * as reg from '../js/converters/registry.js?v=202612292140';

reg.setConvertMode('local');

let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}  ${detail}`); }
};

console.log('\n=== P · 谓词语义 ===');
const cases = [
  ['[场景]\ntype=plains\n[人物A]\nskin=hero', true, '标准结构化'],
  ['[scene]\ntype=plains\n[角色A]\nskin=hero', true, '英文章节名 + 角色A 变体'],
  ['[SCENE]\ntype=plains\n[人物A]\nskin=hero', true, '场景块名大小写不敏感'],
  ['[场景]\ntype=plains', false, '只有场景块（不判结构化）'],
  ['[人物A]\nskin=hero', false, '只有人物A块（不判结构化）'],
  ['镜头1 (0-2s)：远景 | 挥手', false, '自由文本不是结构化'],
  ['这不是分镜，随便一段文字', false, '普通文本'],
];
for (const [t, want, label] of cases) {
  ok(isStructuredStoryboard(t) === want, `P ${label}`, `got=${isStructuredStoryboard(t)}`);
}
ok(isFreeformStoryboard('镜头1 (0-2s)：远景 | 挥手') === true
  && isFreeformStoryboard('普通文本') === false, 'P 自由文本判据');

console.log('\n=== E · 端到端（无循环依赖 + 行为未被破坏）===');
const story = '英雄走进草原，看见守卫坐在角落。英雄向他挥手，然后坐下。';
const sb = (await reg.convert('story_to_storyboard', story)).output;
const mac = (await reg.convert('story_to_macro', story)).output;
for (const [k, i] of [['storyboard_to_story', sb], ['storyboard_to_macro', sb], ['macro_to_storyboard', mac], ['macro_to_story', mac]]) {
  const r = await reg.convert(k, i);
  ok(r.ok, `E ${k} 仍 ok`, `len=${r.output.length}`);
}
{
  const variant = '[scene]\ntype=plains\n[角色A]\nskin=hero\n1: wave 挥手 dur=2\n[镜头]\n0: fade_in dur=1\n';
  const rv = await reg.convert('storyboard_to_macro', variant);
  ok(rv.ok, 'E 变体输入（[scene]/[角色A]）进结构化路径（收敛前被拒）', `len=${rv.output.length}`);
}
{
  const r = await reg.convert('storyboard_to_macro', '这不是分镜，随便一段文字');
  ok(r.ok === false, 'E 非分镜输入仍显式失败');
}

console.log('\n=== D · 三处原副本已改为 import ===');
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
{
  const s = read('../js/converters/local/storyboard_to_macro.js');
  ok(s.includes("from '../reverse-parse.js?v=202612292140'") && !/\[场景\]\|\[scene\]/i.test(s),
    'D1 local/storyboard_to_macro.js 已 import（无内联副本）');
}
{
  const s = read('../js/translation-engine.js');
  ok(s.includes("from './converters/reverse-parse.js?v=202612292140'") && !/\[场景\]'\]\.test\(ctx\.input\)/.test(s),
    'D2 translation-engine.js 已 import（无内联副本）');
}
{
  const s = read('../js/translation-agent.js');
  ok(s.includes("from './converters/reverse-parse.js?v=202612292140'") && !/!\/\[场景\]\/\.test\(text\)/.test(s),
    'D3 translation-agent.js 已 import（无内联副本）');
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
