/**
 * Q227-verify-a1-facts.mjs — 第227轮 A1 验证：local 2→1 / 3→1 的「事实层 + 确定性渲染」
 *
 * 覆盖（S = 结构断言，E = 端到端断言，B = 边界断言）：
 *   S1-S5   facts 层：场景中文化、氛围透传、时间线排序、字幕入流、target 解析
 *   S6-S13  render 层：无英文泄漏、无技术碎片、无双重标点、长度下限
 *   E1-E5   端到端：2→1 区块输入 / 3→1 / 2→1 自由文本 / intermediate 回填 / 1→3 未回归
 *   B1-B5   边界：空输入 / 无结构输入 / 纯镜头宏 / 动作 target 介词分流
 *
 * 退出码：0 全绿 / 1 有失败
 */
import {
  parseBlocks, blockDataToStory, blockDataToFacts, renderStoryFromFacts,
} from '../js/converters/reverse-parse.js?v=202612292140';
import * as reg from '../js/converters/registry.js?v=202612292140';

reg.setConvertMode('local');

let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}  ${detail}`); }
};

const FULL_MACRO = [
  '[场景]', 'type=forest', 'time=night', 'weather=rain', 'fog=0.3', 'particles=fireflies',
  '[人物A]', 'skin=hero', 'pos=-4,15,0', '0.5: sit dur=2.5', '3.1: wave target=B dur=2',
  '[人物B]', 'skin=guard', 'pos=4,15,0', '6.1: nod dur=1',
  '[镜头]', '0.5: cut shot=extreme_wide', '3.1: cut shot=wide', '3.1: move trajectory=拉镜 dur=2',
  '[字幕]', '3: A "你好！" dur=2', '5: B "再见。" dur=1.5',
].join('\n');

console.log('\n=== S · facts 层 ===');
const pr = parseBlocks(FULL_MACRO);
ok(pr.ok, 'S1 parseBlocks 解析全要素宏', pr.error || '');
const f = blockDataToFacts(pr.blockData);
ok(f && f.scene.label === '森林', 'S2 场景中文名（派生自 node-registry SCENE_TYPE_LABELS）', `label=${f && f.scene.label}`);
ok(f && f.scene.atmosphere.length >= 3 && f.scene.atmosphere.includes('夜晚'),
  'S3 氛围透传（time/weather/fog/particles 全中文化）', (f && f.scene.atmosphere || []).join('/'));
{
  const ats = f.timeline.map(t => t.at).filter(a => a != null);
  const sorted = ats.every((v, i) => i === 0 || ats[i - 1] <= v);
  ok(sorted, 'S4 时间线按 at 升序', ats.join(','));
}
ok(f && f.timeline.some(t => t.kind === 'line' && t.text.includes('你好')),
  'S5 字幕进入事件流', `timeline=${f.timeline.length} 条`);
ok(f && f.timeline.some(t => t.actionType === 'wave' && t.targetName === '对手'),
  'S6 target 经 id/skin 别名表解析为角色名', JSON.stringify(f.timeline.find(t => t.actionType === 'wave') || {}));

console.log('\n=== R · render 层 ===');
const story = blockDataToStory(pr.blockData);
ok(story.includes('森林') && !/\bforest\b/.test(story), 'R1 无英文场景泄漏');
// 原断言把 `镜头` 整体列入禁用词。但叙事按镜头分块输出 `[镜头1]` 是**结构标号**，
// 不是技术碎片（技术碎片指 `shot=wide` / `trajectory=拉镜` / `dur=2` 这类键值对）。
// 断言因此把正常输出报成缺陷。改法：先剥掉分块标号，再查残留 —— 剥完还剩「镜头」
// 就是真的把镜头术语写进了人物叙事，仍然会红。另单列一条键值对形态，比列举键名更全。
const storyNoMarks = story.replace(/\[镜头\d+\]/g, '');
ok(!/镜头|景别|运镜/.test(storyNoMarks), 'R2 无技术碎片混入叙事（分块标 [镜头N] 不计）', storyNoMarks.slice(0, 40));
ok(!/[A-Za-z_]{2,}\s*=\s*\S/.test(storyNoMarks), 'R2b 叙事里不出现 key=value 技术键值形态');
ok(!/！」。|。。|，。/.test(story), 'R3 无双重标点');
ok(story.length >= 40, 'R4 长度下限 ≥40 字（旧实现同输入仅 10 字级）', `实际 ${story.length} 字`);
ok(story.includes('英雄') && story.includes('对手'), 'R5 双角色均在场');
ok(story.includes('说：「你好！」'), 'R6 台词完整保留');
ok(story.split('\n').length >= 3, 'R7 多句结构（开场 + 主体）', `${story.split('\n').length} 行`);

console.log('\n=== E · 端到端（registry → local）===');
{
  const r = await reg.convert('storyboard_to_story', FULL_MACRO);
  ok(r.ok && r.output.includes('森林'), 'E1 2→1 区块输入 → ok + 场景中文化', `ok=${r.ok} len=${r.output.length}`);
}
{
  const r = await reg.convert('macro_to_story', FULL_MACRO);
  ok(r.ok && r.output.includes('森林'), 'E2 3→1 → ok（与 2→1 同源）', `ok=${r.ok} len=${r.output.length}`);
  ok(!/推拉|拉镜|运镜|机位/.test(r.output), 'E3 3→1 运镜词不混入叙事');
  ok((r.intermediate || '').includes('镜头'), 'E4 3→1 intermediate（窗口2 回填）仍在', `len=${(r.intermediate || '').length}`);
}
{
  const free = '镜头1 (0-2.6s)：远景·俯视 | 挥手 → 固定机位\n镜头2 (2.6-6.2s)：中景·平视 | 鞠躬 → 固定机位';
  const r = await reg.convert('storyboard_to_story', free);
  ok(r.ok, 'E5 2→1 自由文本输入（分支2）仍可用', `ok=${r.ok} len=${r.output.length}`);
}
{
  const storyIn = '英雄走进森林，看见守卫坐在角落。英雄向他挥手打招呼，然后走过去坐下。';
  const r = await reg.convert('story_to_macro', storyIn);
  ok(r.ok && r.output.includes('[场景]'), 'E6 1→3 未回归（受 translation-engine 氛围标签改动影响面）', `ok=${r.ok} len=${r.output.length}`);
}

console.log('\n=== B · 边界 ===');
ok((await reg.convert('storyboard_to_story', '')).ok === false, 'B1 空输入 → 显式失败');
{
  const r = await reg.convert('macro_to_story', '随便一段不是宏的文字');
  ok(r.ok === false && r.errors.length > 0, 'B2 无结构输入 → 显式失败（不静默）', r.errors[0] || '');
}
{
  // 只有场景+镜头、无角色 ⇒ 结构里**只有**场景信息。
  // 忠实做法：只输出开场句，**不编造角色/动作**（不是失败，也不是占位废话）。
  const camOnly = ['[场景]', 'type=plains', '[镜头]', '0.5: cut shot=wide', ''].join('\n');
  const r = await reg.convert('macro_to_story', camOnly);
  ok(r.ok && r.output === '故事发生在草原。', 'B3 纯场景宏 → 只忠实输出开场（不编造事件）', JSON.stringify(r.output));
}
{
  const moveT = ['[人物A]', 'skin=hero', '0.5: walk target=B dur=2', ''].join('\n');
  const out = blockDataToStory(parseBlocks(moveT).blockData);
  ok(/行走至对手/.test(out), 'B4 移动类动作 target → 「动词至对象」', out);
}
{
  const gesT = ['[人物A]', 'skin=hero', '0.5: point target=B dur=1', ''].join('\n');
  const out = blockDataToStory(parseBlocks(gesT).blockData);
  ok(/对着对手指向/.test(out), 'B5 非移动类动作 target → 「对着对象动词」', out);
}
ok(renderStoryFromFacts(null) === '' && blockDataToStory(null) === '', 'B6 null 输入 → 空串（不抛异常）');

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
