#!/usr/bin/env node
/**
 * P-102-g2 — 第102轮 G2：CLI 汇流补传朝向（facings）与组窗上界（windowEnd）
 *
 * 病灶：lib/cli-core.mjs convergeScanMacro --apply --combo=reverse 调
 *   buildComboApplyLines 时没传 facings / windowEnd（浏览器侧 _nid-group.mjs 两者都传）：
 *   ① 方位退回旧「组关系轴+半平面」公式，face target 无效；
 *   ② 组窗副本不夹下一主轨 cut，副本越过主轨切点驻留。
 * 修法：reverse 分支复用 facingOfCharAtResolved(macro, id, c.time) 求两成员朝向，
 *   扫描 macro.camera 取 c.time 之后最近一条非 copyOf 的 cut/shot 作为 windowEnd，
 *   一并传入 buildComboApplyLines（方位数学仍单一真源 combo-presets.solveAzimuth）。
 *
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { convergeScanMacro } from '../lib/cli-core.mjs?v=202612292140';
import { buildComboApplyLines } from '../js/combo-presets.mjs?v=202612292140';
import { facingOfCharAtResolved } from '../js/converters/local/_nid-group.mjs?v=202612292140';
import { parseMacroLanguage } from '../js/macro-system.js?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => {
  if (cond) { passN++; console.log('  ✓ ' + m); }
  else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); }
};
const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const timesOf = (stdout) => [...stdout.matchAll(/^([\d.]+): cut/gm)].map(m => parseFloat(m[1]));
const azOf = (stdout) => [...stdout.matchAll(/\baz=(-?[\d.]+)/g)].map(m => parseFloat(m[1]));

// ── A 源码锚 ──
{
  const cli = read('lib/cli-core.mjs');
  const callIdx = cli.indexOf('buildComboApplyLines({ candidate: c,');
  const call = callIdx >= 0 ? cli.slice(callIdx, callIdx + 220) : '';
  ok(call.includes('facings'), 'A1 CLI reverse 分支 buildComboApplyLines 传入 facings', call.replace(/\s+/g, ' ').slice(0, 140));
  ok(/windowEnd\s*:\s*nextMainCut/.test(call), 'A2 CLI reverse 分支 buildComboApplyLines 传入 windowEnd: nextMainCut', call.replace(/\s+/g, ' ').slice(0, 140));
  ok(cli.includes('facingOfCharAtResolved'), 'A3 cli-core 复用 facingOfCharAtResolved（不另写朝向算法）');
  const impIdx = cli.indexOf('facingOfCharAtResolved');
  ok(/_nid-group\.mjs/.test(cli.slice(Math.max(0, impIdx - 160), impIdx + 140)), 'A4 facingOfCharAtResolved 从 _nid-group.mjs 导入');
}

// ── 夹具：A/B 面对面（face target 相对），间距 4 ≤ 8，t=1.0 同时动作 ──
const BASE = [
  '[场景]', 'type=town', '',
  '[人物A]', 'pos=-2,15,0', '0.5: face target=B', '0.5: wave dur=2 nid=n-a1', '',
  '[人物B]', 'pos=2,15,0', '0.5: face target=A', '0.5: wave dur=2 nid=n-b1', '',
  '[镜头]',
].join('\n');

// ── B 行为 ① 朝向生效 ──
{
  const r = convergeScanMacro(BASE, { apply: true, combo: 'reverse' });
  const lines = r.stdout.split('\n').filter(l => /^[\d.]+:\s*cut\b/.test(l));
  ok(lines.length === 4, 'B1 4 条副本行（F1–F4）', String(lines.length));
  ok(lines.every(l => /\banchor=head\b/.test(l)), 'B2 副本行带 anchor=head（W3 未回退）', lines[0] || '');
  const cliAz = azOf(r.stdout);
  ok(cliAz.length === 2 && Math.abs(cliAz[0] - 2.09) < 1e-6 && Math.abs(cliAz[1] + 2.09) < 1e-6,
    'B3 特写两 lane 带 az=±2.09（朝向基准输出）', JSON.stringify(cliAz));

  // 用同一 facings 直调库，校验 CLI 输出与库逐字一致
  const macro = parseMacroLanguage(BASE);
  const fA = facingOfCharAtResolved(macro, 'A', 0.5);
  const fB = facingOfCharAtResolved(macro, 'B', 0.5);
  ok(Math.abs(fA - Math.PI / 2) < 1e-6 && Math.abs(fB + Math.PI / 2) < 1e-6,
    'B4 face target 反解朝向 A=+π/2 / B=−π/2', `${fA.toFixed(3)}/${fB.toFixed(3)}`);
  const direct = buildComboApplyLines({
    candidate: { time: 0.5, duration: 2.0, group: 'A,B', radius: 8 },
    members: [{ id: 'A', x: -2, z: 0, duration: 2 }, { id: 'B', x: 2, z: 0, duration: 2 }],
    sourceNodes: { lead: 'n-a1', support: 'n-b1' },
    facings: { lead: fA, support: fB },
  });
  const directAz = azOf(direct.copyLines.join('\n'));
  ok(JSON.stringify(cliAz) === JSON.stringify(directAz),
    'B5 CLI 副本 az 与「同 facings 直调 buildComboApplyLines」逐值一致', `${JSON.stringify(cliAz)} vs ${JSON.stringify(directAz)}`);

  // 对照：不传 facings（旧公式）→ az 不同（证明 facings 确实生效，不是碰巧等于默认 0）
  const legacy = buildComboApplyLines({
    candidate: { time: 0.5, duration: 2.0, group: 'A,B', radius: 8 },
    members: [{ id: 'A', x: -2, z: 0, duration: 2 }, { id: 'B', x: 2, z: 0, duration: 2 }],
    sourceNodes: { lead: 'n-a1', support: 'n-b1' },
  });
  const legacyAz = azOf(legacy.copyLines.join('\n'));
  ok(JSON.stringify(cliAz) !== JSON.stringify(legacyAz),
    'B6 与不传 facings 的旧输出不同（朝向输入确有生效）', `${JSON.stringify(cliAz)} vs ${JSON.stringify(legacyAz)}`);

  // 与浏览器侧同口径：facings=0 情况下也走朝向基准（与 _nid-group 传 {lead,support} 一致）
  const zero = convergeScanMacro([
    '[场景]', 'type=town', '',
    '[人物A]', 'pos=-2,15,0', '0.5: wave dur=2 nid=n-a1', '',
    '[人物B]', 'pos=2,15,0', '0.5: wave dur=2 nid=n-b1', '',
    '[镜头]',
  ].join('\n'), { apply: true, combo: 'reverse' });
  const zeroAz = azOf(zero.stdout);
  const zeroDirect = azOf(buildComboApplyLines({
    candidate: { time: 0.5, duration: 2.0, group: 'A,B', radius: 8 },
    members: [{ id: 'A', x: -2, z: 0, duration: 2 }, { id: 'B', x: 2, z: 0, duration: 2 }],
    sourceNodes: { lead: 'n-a1', support: 'n-b1' },
    facings: { lead: 0, support: 0 },
  }).copyLines.join('\n'));
  ok(JSON.stringify(zeroAz) === JSON.stringify(zeroDirect),
    'B7 无朝向信息时 CLI 也传 facings={0,0}，与浏览器侧同口径', `${JSON.stringify(zeroAz)} vs ${JSON.stringify(zeroDirect)}`);
}

// ── C 行为 ② 组窗夹逼下一主轨 cut ──
{
  const withCut = BASE + '\n1.2: cut shot=wide subject=A dur=2';
  const rCut = convergeScanMacro(withCut, { apply: true, combo: 'reverse' });
  const tCut = timesOf(rCut.stdout);
  ok(tCut.length === 4, 'C1 带下一主轨 cut 时仍产 4 条副本', JSON.stringify(tCut));
  ok(tCut.every(t => t < 1.2 - 1e-6), 'C2 副本时刻全部 < 下一主轨 cut=1.2（组窗被夹逼）', JSON.stringify(tCut));
  const rNoCut = convergeScanMacro(BASE, { apply: true, combo: 'reverse' });
  const tNoCut = timesOf(rNoCut.stdout);
  ok(Math.max(...tNoCut) > 1.2, 'C3 无主轨切点时副本照旧越过 1.2（对照，证明夹逼由 windowEnd 生效）', JSON.stringify(tNoCut));
  ok(JSON.stringify(tNoCut) === JSON.stringify([0.84, 1.25, 1.67, 2.09]), 'C4 无切点组窗：底镜开场 0.34s 后 0.84/1.25/1.67/2.09（尾仍对齐 2.5）', JSON.stringify(tNoCut));
  // 副本 dur 与夹逼后的尾点对齐
  const cutLine = rCut.stdout.split('\n').find(l => /: cut\b/.test(l) && /\bcopyOf=/.test(l));
  ok(cutLine && /\bdur=/.test(cutLine), 'C5 夹逼后副本行仍带 dur=', cutLine || '');
  // 下一 cut 早于 0.2s 内：窗口被压到 0 附近 → 不产越界行
  const tiny = BASE + '\n0.55: cut shot=wide subject=A dur=1';
  const rTiny = convergeScanMacro(tiny, { apply: true, combo: 'reverse' });
  const tTiny = timesOf(rTiny.stdout);
  ok(tTiny.every(t => t < 0.55 - 1e-6), 'C6 cut=0.55 时越界副本被裁（无副本 ≥ 0.55）', JSON.stringify(tTiny));
}

// ── D 零回归 ──
{
  const plain = convergeScanMacro(BASE, { apply: true });
  ok(plain.stdout.includes('group=A,B') && !plain.stdout.includes('cut shot='),
    'D1 不带 --combo 的 --apply 只出组主行（零回归）', plain.stdout.trim());
  const empty = convergeScanMacro('[场景]\ntype=town\n\n[镜头]\n1: cut shot=wide subject=center\n', { apply: true, combo: 'reverse' });
  ok(empty.stdout === '' && empty.candidates.length === 0, 'D2 无角色宏不产候选/副本（零回归）');
}

console.log(`\nP-102-g2 合计：通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
