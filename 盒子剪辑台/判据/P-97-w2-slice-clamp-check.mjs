#!/usr/bin/env node
/**
 * P-97-w2 — 工单 W2：分镜→宏（本地）切片片长回压核对覆盖全链（A+B）
 * ============================================================================
 * A 链切片行被压 → note 含「切片片长被回压：1 处」（既有行为）。
 * B 链切片行（初值=声明片长）被压 → 同样计数（旧实现漏）。
 * B 链固定反应行（初值 3.0 ≠ 1.25）被压 → 不误计（新增的初值门）。
 * 无 sliceChecks / 空数组 → 只有「动作窗口回压」一条。
 * 与 .bak97 等价调用（不触发新分支的形态）返回值逐字节一致。
 *
 * sideEffect none（临时副本 finally 删除），纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };
const warn = console.warn; console.warn = () => {};

const ta = await import('file://' + path.join(ROOT, 'js/translation-agent.js').replace(/\\/g, '/'));

const run = (a, b, shots, sliceChecks) => ta.clampActionsToShotWindows(a, b, shots, sliceChecks);

// ── A 链切片行 ──
{
  const r = run(['0.4: attack dur=1.0'], [], [{ start: 0, end: 0.8 }], [{ start: 0, end: 0.8, dur: 1.0 }]);
  ok(r.notes.some(n => n.includes('切片片长被回压：1 处')), 'A A 链切片行被压：note 含「切片片长被回压：1 处」');
  ok(r.notes.some(n => n.includes('动作窗口回压：1 处')), 'A 总回压 note 仍在');
}

// ── B 链切片行（初值=声明片长）──
{
  const r = run([], ['0.4: attack dur=1.0'], [{ start: 0, end: 0.8 }], [{ start: 0, end: 0.8, dur: 1.0 }]);
  ok(r.notes.some(n => n.includes('切片片长被回压：1 处')), 'B B 链切片行被压：同样计数（旧实现漏报）');
}

// ── B 链反应行不误伤 ──
{
  const r = run([], ['0.4: bow dur=3.0'], [{ start: 0, end: 0.8 }], [{ start: 0, end: 0.8, dur: 1.25 }]);
  ok(!r.notes.some(n => n.includes('切片片长被回压')), 'C B 链反应行（初值 3.0≠1.25）被压：不计切片回压');
  ok(r.notes.some(n => n.includes('动作窗口回压：1 处')), 'C 总回压 note 仍在');
}

// ── 无 sliceChecks / 空数组 ──
{
  const r1 = run(['0.4: attack dur=1.0'], ['0.4: bow dur=3.0'], [{ start: 0, end: 0.8 }]);
  ok(r1.notes.length === 1 && r1.notes[0].includes('动作窗口回压：2 处'), 'D 无 sliceChecks：仅总回压一条');
  const r2 = run(['0.4: attack dur=1.0'], [], [{ start: 0, end: 0.8 }], []);
  ok(r2.notes.length === 1 && r2.notes[0].includes('动作窗口回压：1 处'), 'D 空数组同上');
}

// ── 与 .bak97 等价调用逐字节一致 ──
{
  const tmpPath = path.join(ROOT, 'js', `_tmp-ta-bak97-${process.pid}.mjs`);
  let bak = null;
  try {
    fs.writeFileSync(tmpPath, fs.readFileSync(path.join(ROOT, 'js', 'translation-agent.js.bak97'), 'utf8').replace(/\.\/presets\/basic\//g, '../过期/旧预设冗余-20261228/presets/basic/'), 'utf8');
    bak = await import('file://' + tmpPath.replace(/\\/g, '/'));
  } finally {
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
  }
  if (bak) {
    const t1 = [['0.4: attack dur=1.0'], ['0.4: bow dur=3.0'], [{ start: 0, end: 2.0 }], [{ start: 0, end: 2.0, dur: 1.0 }]];
    // 初值 1.0 vs 声明 1.0：|it.dur - sc.dur| ≤ 0.05 命中、|f.dur - exp.dur| > 0.05 才计数 ——
    // 该形态新旧实现结论一致（初值=声明，判据两边都过第一道门）。
    ok(JSON.stringify(run(...t1)) === JSON.stringify(bak.clampActionsToShotWindows(...t1)),
      'E 等价调用1（A+B 链、sliceChecks 命中但终值已达标）与 .bak97 逐字节一致');
    const t2 = [['0.4: attack dur=1.0'], [], [{ start: 0, end: 2.0 }]];
    ok(JSON.stringify(run(...t2)) === JSON.stringify(bak.clampActionsToShotWindows(...t2)),
      'E 等价调用2（缺省 sliceChecks）与 .bak97 逐字节一致');
  } else {
    ok(false, 'E .bak97 临时副本导入失败');
  }
}

console.warn = warn;
console.log(`\n结果：${passN} 过 / ${failN} 败`);
process.exit(failN ? 1 : 0);
