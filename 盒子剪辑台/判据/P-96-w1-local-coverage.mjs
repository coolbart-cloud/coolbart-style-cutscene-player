#!/usr/bin/env node
/**
 * P-96-w1 — 工单 W1：故事→分镜（本地）动作覆盖切片预设
 * ============================================================================
 * A 共享件 js/action-coverage.js：阈值表（wave k=2 起 3.36 / k=3 起 5.04 / k=4 起 6.72；
 *   attack 2s 起 k=2）、零回归锚（普通自然动作 k=1）、守恒（Σd_i=D、每片≥sliceMin、
 *   景别递进互不相同）、coveragePromptTable 含全部可切行。
 * B 零回归锚：普通 `英雄向守卫挥手打招呼。` 与 .bak96 备份逐字节相同（k=1 路径）。
 * C 切片成镜：`英雄持续5秒挥手。` → 2 phase、cameraPlan 对齐、两镜带
 *   `（持续2.5秒，覆盖1/2）`/`（…2/2）`、两镜景别不同、总 phase 时长 6.0。
 * D 覆盖守恒：Σ phase.actions[A].duration === D；首片带 sourceText、续片不带。
 * E 战斗段：`英雄持续2秒向守卫发起攻击。` → 2 镜、attack 片各 1.0s、B 反应只 1 次。
 *
 * sideEffect none（临时副本在 finally 中删除），纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612152151';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };
const warn = console.warn; console.warn = () => {};

const cov = await imp('js/action-coverage.js');
const { planActionCoverage: p, coveragePromptTable, sliceMin, isSliceable, COVERAGE_POLICY } = cov;

// ── A 共享件 ──
ok(sliceMin('wave') === 1.68, `A wave sliceMin=1.68（实得 ${sliceMin('wave')}）`);
ok(p('wave', 3.36).k === 2, 'A wave D=3.36 → k=2');
ok(p('wave', 5.04).k === 3, 'A wave D=5.04 → k=3');
ok(p('wave', 6.72).k === 4, 'A wave D=6.72 → k=4');
ok(p('attack', 2).k === 2, 'A attack D=2 → k=2');
ok(p('wave', 2.4).k === 1, 'A 反向锚：wave 自然 D=2.4 → k=1');
ok(p('bow', 1.5).k === 1, 'A 反向锚：bow 自然 D=1.5 → k=1');
ok(p('walk', 9).k === 1, 'A 反向锚：walk（移动类）不切');
ok(p('sit', 5).k === 1, 'A 反向锚：sit（位姿 nat<0.5）不切');
ok(p('face', 5).k === 1, 'A 反向锚：face（不在 ACTION_FRAMING）不切');
for (const [t, d] of [['wave', 5], ['wave', 6.72], ['attack', 2], ['look_around', 8], ['nod', 4], ['point', 7.3]]) {
  const c = p(t, d);
  const sum = c.slices.reduce((a, s) => a + s.dur, 0);
  ok(c.slices.length === c.k && Math.abs(sum - d) <= 0.05, `A 守恒 ${t} D=${d}：Σd_i=${+sum.toFixed(4)} ≈ D`);
  ok(c.slices.every(s => s.dur >= sliceMin(t) - 1e-9), `A 下限 ${t} D=${d}：每片 ≥ sliceMin`);
  ok(new Set(c.slices.map(s => s.shot)).size === c.k, `A 景别递进 ${t} D=${d}：各片景别互不相同`);
  ok(c.slices[c.k - 1].move === 'DOLLY_OUT' && c.slices.slice(0, -1).every(s => s.move === 'STATIC'), `A move ${t} D=${d}：末片 DOLLY_OUT 余片 STATIC`);
}
const table = coveragePromptTable();
ok(isSliceable('wave') && table.includes('· wave：自然 2.4s') && table.includes('2 片起 D≥3.36'),
  'A 对照表：wave 行与派生值一致');
ok(table.split('\n').length >= 16, `A 对照表：可切动作行数 ${table.split('\n').length} ≥ 16`);
ok(COVERAGE_POLICY.maxSlices === 4 && COVERAGE_POLICY.shotOverhead === 0.5, 'A 策略常量 maxSlices=4 / shotOverhead=0.5');

// ── B 零回归锚（与 .bak96 备份逐字节对比）──
const bakPath = path.join(ROOT, 'js', 'translation-agent.js.bak96');
const tmpPath = path.join(ROOT, 'js', `_tmp-bak96-${process.pid}.mjs`);
let bak = null;
try {
  fs.writeFileSync(tmpPath, fs.readFileSync(bakPath, 'utf8').replace(/\.\/presets\/basic\//g, '../过期/旧预设冗余-20261228/presets/basic/'), 'utf8');
  bak = await import('file://' + tmpPath.replace(/\\/g, '/'));
} finally {
  try { fs.unlinkSync(tmpPath); } catch { /* 清理失败不影响判定 */ }
}
const cur = await imp('js/translation-agent.js');
if (bak) {
  const cases = [
    '英雄向守卫挥手打招呼。',
    '英雄走进酒馆。',
    '他们互相挥手告别，然后各自回家。',
  ];
  let byteDiff = 0;
  for (const c of cases) {
    if (cur.storyToStoryboard(c) !== bak.storyToStoryboard(c)) { byteDiff++; console.log('    DIFF:', c); }
  }
  ok(byteDiff === 0, `B storyToStoryboard k=1 样例与 .bak96 逐字节相同（${cases.length - byteDiff}/${cases.length}）`);
} else {
  ok(false, 'B 备份副本导入失败（js/translation-agent.js.bak96）');
}

// ── C 切片成镜 ──
const sb5 = cur.storyToStoryboard('英雄持续5秒挥手。');
ok(/镜头1 \(0\.0-3\.0s\)：.*挥手（A挥手）（持续2\.5秒，覆盖1\/2）/.test(sb5), 'C 镜1：挥手（持续2.5秒，覆盖1/2）');
ok(/镜头2 \(3\.0-6\.0s\)：.*覆盖2\/2/.test(sb5), 'C 镜2：覆盖2/2');
ok(/镜头1[^]*?远景/.test(sb5.split('镜头2')[0]) && /镜头2[^]*?中景|镜头2[^]*?近景/.test(sb5), 'C 两镜景别不同（放宽→收紧）');
ok(/\[总时长\] 6s/.test(sb5), 'C 总 phase 时长 6.0（D+0.5k=5+1）');

// ── D 覆盖守恒（经 analyzer 内部结构断言）──
{
  const { CinematicAnalyzer } = await imp('js/cinematic-analyzer.js');
  const an = new CinematicAnalyzer();
  const analysis = an.analyzeStory('英雄持续5秒挥手。');
  const phases = (analysis.choreography && analysis.choreography.phases) || [];
  const slicePhases = phases.filter(ph => ph.slice);
  ok(slicePhases.length === 2, `D 切片 phase 数 = 2（实得 ${slicePhases.length}）`);
  ok(slicePhases.length === 2 && (analysis.cameraPlan || []).length === phases.length,
    'D cameraPlan.length === phases.length（对齐）');
  const sumA = slicePhases.reduce((n, ph) => {
    const a = (ph.actions || []).find(x => x.char === 'A');
    return n + (a ? a.duration : 0);
  }, 0);
  ok(Math.abs(sumA - 5) <= 0.05, `D Σ actions[A].duration = ${sumA} ≈ D=5`);
  ok(!!slicePhases[0]?.sourceText && !slicePhases[1]?.sourceText, 'D 首片带 sourceText、续片不带');
}

// ── E 战斗段 ──
const sbA = cur.storyToStoryboard('英雄持续2秒向守卫发起攻击。');
ok(/镜头1[^]*?（持续1秒，覆盖1\/2）/s.test(sbA) && /镜头2[^]*?（持续1秒，覆盖2\/2）/s.test(sbA),
  'E 持续2秒攻击 → 2 镜、attack 片各 1s');
// R7 审计重锚：WP18-5-5 默认 reactionPolicy=explicit-only，原文未写守卫受击 ⇒ 不再自动补 B 反应。
  // 显式反应仍见 WP18-5-4 story-events 判据；本断言守住“无显式不造反应”的负向合同。
  ok((sbA.match(/B受击/g) || []).length === 0, 'E explicit-only：无显式反应时 B受击 为 0（不再末片自动补）');

console.warn = warn;
console.log(`\n结果：${passN} 过 / ${failN} 败`);
process.exit(failN ? 1 : 0);
