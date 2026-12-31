/**
 * P-m31-granule.mjs — 3→1 本地（09）：颗粒段一致性 + 无副本说明 + 器械白描单一真源
 *   回归判据（第91轮）
 *
 * 守什么（对照 00-权威认知/06-12算法指导/09-宏转故事-本地.md §7.1 U1/U2/U3）：
 *   G1 正例端到端：F1~F4 副本宏 ⇒ consistency.consistent:true、storyCards==boardCards、
 *     颗粒段入文、reasoning 记「一致」。
 *   G2 负例（判别力）：人为删坏中间分镜一条机位行 ⇒ consistent:false + diff 可读（不静默）。
 *   G3 U2 无副本宏：reasoning 含「本宏无副本组」显式说明行，且 output 无颗粒段。
 *   G4 U3 单一真源：supportPhrase 迁入 reverse-parse 后 05/09 产物括注逐字一致；
 *     local 两文件源码零「（采用」字面量（防第二副本回归）；未知 id 返回空串不猜。
 *   G5 判别力：copyOf 悬空 ⇒ grainGaps 报「悬空引用」，不冒充一致。
 *
 * 用法：node 判据/P-m31-granule.mjs
 */
import { readFileSync } from 'node:fs';
import {
  parseBlocks, blockDataToFacts, supportPhrase,
} from '../js/converters/reverse-parse.js?v=202612292140';
import { buildGrainPlan, checkStoryBoardConsistency } from '../js/converters/local/macro_to_story.js?v=202612292140';
import * as reg from '../js/converters/registry.js?v=202612292140';

reg.setConvertMode('local');

let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}  ${detail}`); }
};

const LANE_MACRO = [
  '[场景]', 'type=forest', '',
  '[人物A]', 'skin=hero', '0.5: attack nid=atk1 dur=2', '',
  '[人物B]', 'skin=guard', '1.0: dodge nid=dod1 dur=2', '',
  '[镜头]',
  '0: group group=A,B dur=4',
  '0: cut copyOf=atk1 lane=1 dur=2',
  '0.5: cut copyOf=atk1 lane=2 dur=2',
  '2: cut copyOf=dod1 lane=3 dur=2',
  '2.5: cut copyOf=dod1 lane=4 dur=2',
].join('\n');
const PLAIN_MACRO = [
  '[场景]', 'type=forest', '',
  '[人物A]', 'skin=hero', '0.5: wave dur=2', '',
  '[镜头]', '0.5: cut shot=wide dur=2',
].join('\n');
const SUPPORT_MACRO = [
  '[场景]', 'type=forest', '',
  '[人物A]', 'skin=hero', '0.5: wave dur=2', '',
  '[镜头]', '0.5: cut shot=wide dur=2 support=handheld',
].join('\n');

console.log('G1 · 正例端到端（F1~F4 副本宏）');
let laneR = null;
{
  laneR = await reg.convert('macro_to_story', LANE_MACRO);
  ok(laneR.ok === true, 'G1.1 ok:true', JSON.stringify((laneR.errors || [])[0] || ''));
  const c = (laneR.reasoning || {}).consistency;
  ok(!!c, 'G1.2 reasoning.consistency 在（编排层重组丢顶层字段，09 故挂 reasoning）');
  ok(c && c.consistent === true, 'G1.3 storyCards==boardCards ⇒ consistent:true',
    c ? JSON.stringify(c.diff).slice(0, 120) : 'no consistency');
  ok(c && Array.isArray(c.storyCards) && c.storyCards.length === (c.boardCards || []).length
    && c.storyCards.length >= 1, `G1.4 组数对齐（${c && c.storyCards.length} 组）`);
  ok(c && c.storyCards.reduce((n, g) => n + g.cardCount, 0) === 2,
    'G1.5 两张动作卡（atk1/dod1）', c ? JSON.stringify(c.storyCards.map(g => g.cardCount)) : '');
  ok((laneR.output || '').includes('拍的是第'), 'G1.6 颗粒段入文');
  const trace = (laneR.reasoning && laneR.reasoning.trace) || [];
  ok(trace.some(t => t.name === '双产物一致性核对' && String(t.summary).startsWith('一致')),
    'G1.7 reasoning 记「一致」（不静默通路正向态）');
}

console.log('G2 · 负例判别力（中间分镜坏一行）');
{
  const pr = parseBlocks(LANE_MACRO);
  const facts = blockDataToFacts(pr.blockData);
  const plan = buildGrainPlan(pr.blockData, facts);
  const board = laneR && laneR.intermediate ? laneR.intermediate : '';
  ok(board.includes('/F'), 'G2.0 中间分镜含组合镜行（样例自检）');
  // 改坏法：把一条机位行改号 F2→F5（行数不变、轨号错 ⇒ 走「缺/多出」diff 分支；
  //   若整行删除会走「找不到组合镜行」分支，验收口径取前者）。按内容现查，不写死行文本。
  const lines = board.split('\n');
  const idx = lines.findIndex(l => /\/F2\b/.test(l));
  ok(idx >= 0, 'G2.0b 找到一条 F2 机位行');
  const broken = lines.map((l, i) => (i === idx ? l.replace(/F2\b/, 'F5') : l)).join('\n');
  const c2 = checkStoryBoardConsistency(plan, broken);
  ok(c2.consistent === false, 'G2.1 坏一行 ⇒ consistent:false');
  ok(c2.diff.length >= 1 && /缺|多出/.test(c2.diff.join('；')), 'G2.2 diff 可读（缺/多出）',
    (c2.diff[0] || '').slice(0, 90));
}

console.log('G3 · U2 无副本宏显式说明');
{
  const r = await reg.convert('macro_to_story', PLAIN_MACRO);
  ok(r.ok === true, 'G3.1 无副本宏 ok:true');
  const trace = (r.reasoning && r.reasoning.trace) || [];
  ok(trace.some(t => t.name === '颗粒归属' && String(t.summary).includes('本宏无副本组')),
    'G3.2 reasoning 含「本宏无副本组（颗粒段为空属正常）」');
  ok(!/拍的是第/.test(r.output || ''), 'G3.3 output 无颗粒段（红线：无 copyOf 一个字节不动）');
  ok(!('consistency' in (r.reasoning || {})), 'G3.4 reasoning 顶层不挂 consistency（键集纪律）');
}

console.log('G4 · U3 器械白描单一真源');
{
  const label = (supportPhrase('handheld') || '').replace(/^（采用/, '').replace(/拍摄）$/, '');
  ok(supportPhrase('handheld') === `（采用${label}拍摄）` && label.length > 0,
    `G4.1 supportPhrase('handheld') 可读（label=${label}）`);
  const r9 = await reg.convert('macro_to_story', SUPPORT_MACRO);
  ok(r9.ok === true && (r9.output || '').endsWith(supportPhrase('handheld')),
    'G4.2 09 产物以同一括注结尾');
  const r5 = await reg.convert('storyboard_to_story', SUPPORT_MACRO);
  ok(r5.ok === true && (r5.output || '').endsWith(supportPhrase('handheld')),
    'G4.3 05 产物以同一括注结尾（两键同源）');
  ok(supportPhrase('__no_such_support__') === '', 'G4.4 未知 id ⇒ 空串（不猜不兜底）');
  const src9 = readFileSync(new URL('../js/converters/local/macro_to_story.js', import.meta.url), 'utf8');
  const src5 = readFileSync(new URL('../js/converters/local/storyboard_to_story.js', import.meta.url), 'utf8');
  ok(!src9.includes('（采用') && !src5.includes('（采用'),
    'G4.5 local 两文件源码零「（采用」字面量（防第二副本回归）');
}

console.log('G5 · 悬空引用判别力');
{
  const pr = parseBlocks(LANE_MACRO);
  const facts = blockDataToFacts(pr.blockData);
  const plan = buildGrainPlan(pr.blockData, facts);
  const c = checkStoryBoardConsistency(plan, laneR ? laneR.intermediate : '');
  const gaps = (c && c.grainGaps) || [];
  ok(gaps.length === 0, 'G5.1 正常宏 grainGaps 空（归属齐）');
  const brokenMacro = LANE_MACRO.replace('copyOf=dod1 lane=3', 'copyOf=ghost1 lane=3');
  const pr2 = parseBlocks(brokenMacro);
  const plan2 = buildGrainPlan(pr2.blockData, blockDataToFacts(pr2.blockData));
  const unresolved = plan2.flatMap(g => g.unresolved || []);
  ok(unresolved.some(u => u.reason === 'dangling' && u.card === 'ghost1'),
    'G5.2 悬空 copyOf ⇒ dangling 如实记（不猜是哪张卡）');
}

console.log(`\nP-m31-granule：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
