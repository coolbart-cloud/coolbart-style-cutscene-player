/**
 * P-inject-fixed-point.mjs — 注入管线不动点守卫（第123轮）
 *
 * 守的缺陷：injectGroupCopiesIntoMacro 的幂等判定「窗口内 ≥2 条 copyOf 算齐全」按
 * 时刻圈副本，而副本 time 取源动作时刻、group 窗可短至 dur=0.5 ⇒ 结构性圈不全 ⇒
 * 每轮重注入重复副本（实测预设宏二跑 56→64）。修复：副本行幂等键 = (copyOf, lane)。
 *
 * 本判据是真函数级测试：内嵌最小夹具宏，跑管线 N 轮，断言第二轮起逐字节不变。
 * 不判行号（rule 8），判的是管线自身行为。
 *
 * F1 首跑真的注入了 group+副本（修复没有把注入功能打死）
 * F2 第二轮起整篇宏逐字节不变（不动点）
 * F3 窗口已齐全（≥2 条窗内 copyOf）的宏，首跑即零新增（第122轮幂等语义保留）
 * F4 真缺副本的窗（group 在、副本丢）仍会补副本（第122轮根因二号语义保留）
 */
import { annotateMacroWithNids, injectGroupCopiesIntoMacro, normalizeOrphanLaneLines } from '../js/converters/local/_nid-group.mjs?v=202612292140';

const run = (t) => normalizeOrphanLaneLines(injectGroupCopiesIntoMacro(annotateMacroWithNids(t))).text;
const countCopy = (t) => (t.match(/\bcopyOf=/g) || []).length;
const countGroup = (t) => (t.match(/^\d+(?:\.\d+)?:\s*group\s/m) || []).length;

const results = [];
const ok = (label, cond) => results.push({ label, pass: !!cond });

// ── 夹具 1：双人重叠窗口 + 显式 group 声明、无任何副本（预设/手写宏形态） ──
const fixturePreset = [
  '[场景]',
  'type=plains',
  '',
  '[镜头]',
  '0: cut shot=wide subject=center',
  '2: group group=A,B lens=natural_35mm radius=8 dur=0.5',
  '4: cut shot=medium subject=center dur=6',
  '',
  '[人物A]',
  'skin=hero pos=-3,15,0',
  '0: walk path=-3,15,0;-1,15,0 speed=2',
  '2: face target=B',
  '6: nod dur=2',
  '',
  '[人物B]',
  'skin=villager pos=3,15,0',
  '0: walk path=3,15,0;1,15,0 speed=2',
  '2: face target=A',
  '6: bow dur=2',
  '',
  '[字幕]',
].join('\n');

const r1 = run(fixturePreset);
ok('F1a 首跑注入了 group 行', countGroup(r1) >= 1);
ok('F1b 首跑注入了 copyOf 副本行', countCopy(r1) >= 2);

const r2 = run(r1);
const r3 = run(r2);
ok('F2a 第二轮与首轮逐字节相等', r2 === r1);
ok('F2b 第三轮与第二轮逐字节相等', r3 === r2);

// ── 夹具 2：窗口已齐全（group 覆盖动作重叠窗 + ≥2 条窗内 copyOf，源 nid 真实存在）──
// 注意 dur 必须 ≥ 动作重叠窗长（[2,4]=2），否则按第122轮 covered 口径（交集≥候选窗一半）
// 这是「另一个更长的窗」，补齐缺失 lane 是正确行为，不算违反幂等。
const fixtureComplete = [
  '[场景]',
  'type=plains',
  '',
  '[镜头]',
  '2: group group=A,B radius=8 dur=2',
  '2: cut shot=MEDIUM subject=A copyOf=n002 lane=1',
  '2: cut shot=MEDIUM subject=B copyOf=n005 lane=2',
  '',
  '[人物A]',
  'skin=hero pos=-3,15,0',
  '2: face target=B nid=n002',
  '',
  '[人物B]',
  'skin=villager pos=3,15,0',
  '2: face target=A nid=n005',
  '',
].join('\n');

const c1 = run(fixtureComplete);
ok('F3 齐全窗首跑零新增（copyOf 数不变）', countCopy(c1) === countCopy(fixtureComplete));

// ── 夹具 3：group 在、副本丢失（第122轮根因二号：写丢了要补）──
const fixtureLost = [
  '[场景]',
  'type=plains',
  '',
  '[镜头]',
  '2: group group=A,B radius=8 dur=0.5',
  '',
  '[人物A]',
  'skin=hero pos=-3,15,0',
  '2: face target=B nid=n002',
  '',
  '[人物B]',
  'skin=villager pos=3,15,0',
  '2: face target=A nid=n005',
  '',
].join('\n');

const l1 = run(fixtureLost);
ok('F4a 丢副本窗被补出 copyOf 行', countCopy(l1) >= 1);
const l2 = run(l1);
ok('F4b 补完之后同样收敛（二跑逐字节相等）', l2 === l1);

const failed = results.filter(r => !r.pass);
for (const r of results) {
  console.log((r.pass ? '  ✓ ' : '  ✗ ') + r.label);
}
console.log(`\nP-inject-fixed-point：${results.length - failed.length}/${results.length} 绿 / ${failed.length} 红`);
if (failed.length) process.exit(1);
