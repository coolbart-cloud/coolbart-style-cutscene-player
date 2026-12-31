#!/usr/bin/env node
/**
 * P-98-w2 — 工单 W2：降级（fallback）成功响应观测字段补齐（源级检查组）
 * ============================================================================
 * A 两处 fallback 成功返回补齐 4 个空态字段（repairRounds:0 / normalizeNotes:0 /
 *   normalizeNoteList:[] / coverageFeedback:[]），且与 mode:'fallback' 处于同一返回对象窗口内
 * B 成功路径既有字段未被破坏（P-97-w6 源码断言同源保持）
 * C 类型约定：normalizeNotes 成功=number(.length)、fallback=字面量 0；normalizeNoteList 均为数组
 * D 过程锚：.bak98 中无 normalizeNoteList: [] 空态字段（证明为本轮新增）
 * E 语法：node --check 通过
 *
 * sideEffect none，纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };

const src = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
const lines = src.split('\n');

// ── A 两处 fallback 返回补字段 ──
{
  const fbs = [];
  lines.forEach((l, i) => { if (/mode: 'fallback'/.test(l)) fbs.push(i); });
  ok(fbs.length >= 2, `A 定位 mode:'fallback' 返回 ≥2 处（实得 ${fbs.length}，含另四条逆向路由）`);
  let complete = 0;
  for (const fi of fbs) {
    const win = lines.slice(fi, fi + 30).join('\n');
    const has4 = /repairRounds: 0,/.test(win) && /normalizeNotes: 0,/.test(win)
      && /normalizeNoteList: \[\],/.test(win) && /coverageFeedback: \[\],/.test(win);
    if (has4) complete++;
  }
  ok(complete === 2, `A 两处 fallback 返回对象各含 4 个空态字段（实得 ${complete}/2）`);
  ok(lines.filter(l => /^\s*repairRounds: 0,\s*$/.test(l)).length === 2, 'A repairRounds: 0 恰 2 处');
  ok(lines.filter(l => /^\s*normalizeNotes: 0,\s*$/.test(l)).length === 2, 'A normalizeNotes: 0 恰 2 处');
  ok(lines.filter(l => /^\s*normalizeNoteList: \[\],\s*$/.test(l)).length === 2, 'A normalizeNoteList: [] 恰 2 处');
  ok(lines.filter(l => /^\s*coverageFeedback: \[\],\s*$/.test(l)).length === 2, 'A coverageFeedback: [] 恰 2 处');
}

// ── B 成功路径未破坏 ──
{
  ok(lines.filter(l => /coverageFeedback: pipeline\.coverageFeedback \|\| \[\]/.test(l)).length === 2,
    'B 成功路径 coverageFeedback 2 处保留');
  ok(lines.filter(l => /normalizeNoteList: (normalizeNotes|sbNotes),/.test(l)).length === 2,
    'B 成功路径 normalizeNoteList 2 处保留');
  ok(/repairRounds, normalizeNotes: normalizeNotes\.length,/.test(src), 'B 成功路径 repairRounds 实值 + normalizeNotes .length 保留');
  ok(/repairRounds: sbRounds, normalizeNotes: sbNotes\.length,/.test(src), 'B 另一成功路径 repairRounds: sbRounds + normalizeNotes .length 保留');
  ok(/output: local\.stdout, trace, mode: 'fallback'/.test(src), 'B storyboard→macro fallback 既有键未动');
  ok(/trajectorySources: \(local\.reasoning && local\.reasoning\.analysis/.test(src), 'B story→storyboard fallback trajectorySources 保留');
}

// ── C 类型约定 ──
{
  ok(!/normalizeNotes: \[\]/.test(src), 'C normalizeNotes 不写成数组（保持 number 兼容）');
  ok(!/normalizeNoteList: 0/.test(src), 'C normalizeNoteList 不写成数字（保持 array）');
  ok(/normalizeNotes: (normalizeNotes|sbNotes)\.length/.test(src), 'C 成功路径 normalizeNotes 为 .length（number）');
}

// ── D 过程锚 ──
{
  const bak = path.join(ROOT, 'server.mjs.bak98');
  const bakSrc = fs.existsSync(bak) ? fs.readFileSync(bak, 'utf8') : '';
  ok(bakSrc.length > 0 && !/normalizeNoteList: \[\]/.test(bakSrc), 'D .bak98 中无 fallback 空态字段（本轮新增）');
  ok(/normalizeNoteList: \[\]/.test(src), 'D 当前源码存在 fallback 空态字段');
}

// ── E 语法 ──
{
  const r = cp.spawnSync(process.execPath, ['--check', path.join(ROOT, 'server.mjs')], { encoding: 'utf8' });
  ok(r.status === 0, 'E node --check server.mjs 通过');
}

console.log(`\n结果：${passN} 过 / ${failN} 败`);
process.exit(failN ? 1 : 0);
