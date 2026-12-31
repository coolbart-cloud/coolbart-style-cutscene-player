#!/usr/bin/env node
/**
 * P-101-w5 — 第101轮 W5：朝向层 `facingOfCharAt` 识别 `face target=X`
 *
 * 病灶：`3.5: face target=B` 解析产物是 `{type:'face', target:'B'}`（无数值朝向槽），旧
 *   `facingOfCharAt` 只读 startFacing/endFacing/facing ⇒ 返回 0（+Z）⇒ 第100轮 W4 的
 *   「按人物朝向解机位方位」拿到错朝向，双人汇流 F1–F4 的 az 仍按旧轴基准。
 * 修法：_nid-group 导出 `facingOfCharAtResolved(macro, charId, t)`：
 *   1) 数值槽优先（与原 facingOfCharAt 同算法逐位兼容）；
 *   2) 否则取 ≤t 最近一条 `type==='face'` 且 target 为字符串（≠自身）的动作，用 t 时刻
 *      两人世界位置反解 atan2(dx, dz)（与 characters.js rotation.y 同口径）；
 *   3) 都无 / 目标不存在 / 重合 → 0。
 *   injectGroupCopiesIntoMacro 的 facings 改用本函数（喂给 buildComboApplyLines 的 solveAzimuth）。
 *
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseMacroLanguage } from '../js/macro-system.js?v=202612292140';
import { facingOfCharAtResolved, injectGroupCopiesIntoMacro } from '../js/converters/local/_nid-group.mjs?v=202612292140';
import { buildComboApplyLines } from '../js/combo-presets.mjs?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => {
  if (cond) { passN++; console.log('  ✓ ' + m); }
  else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); }
};
const ROOT = path.resolve(import.meta.dirname, '..');

// 夹具：A 从 -8 走到 -2（0.5s 起 speed=2），3.5s 面向 B；B 在 5 处 3.5s 面向 A
const FIX = [
  '[场景]', 'type=town', '',
  '[镜头]', '1: cut shot=wide subject=A', '',
  '[人物A]', 'pos=-8,15,0', '0.5: walk path=-2,15,0 speed=2', '3.5: face target=B', '',
  '[人物B]', 'pos=5,15,0', '3.5: face target=A', '',
].join('\n');

// ── A face target=X 反解（含 walk 后实时位置） ──
{
  const m = parseMacroLanguage(FIX);
  const fa = facingOfCharAtResolved(m, 'A', 3.5);
  const fb = facingOfCharAtResolved(m, 'B', 3.5);
  ok(Math.abs(fa - Math.PI / 2) <= 0.02, 'A1 A 在 3.5s 面向 B（(-2,0)→(5,0)）→ atan2(7,0)=π/2', String(fa));
  ok(Math.abs(fb + Math.PI / 2) <= 0.02, 'A2 B 面向 A → atan2(-7,0)=-π/2', String(fb));
  ok(facingOfCharAtResolved(m, 'A', 3.0) === 0, 'A3 face 生效前（t=3.0）无朝向 → 0');
}

// ── B 数值槽优先 ──
{
  const m = parseMacroLanguage(FIX.replace('3.5: face target=B', '3.5: face target=B\n3.6: nod face=0.8 dur=1'));
  const v = facingOfCharAtResolved(m, 'A', 3.8);
  ok(Math.abs(v - 0.8) <= 1e-9, 'B1 数值槽 face=0.8 优先于 face target 反解 → 0.8', String(v));
}

// ── C 边界：无朝向 / 目标不存在 → 0 ──
{
  const none = parseMacroLanguage([
    '[场景]', 'type=town', '', '[镜头]', '1: cut shot=wide subject=A', '',
    '[人物A]', 'pos=0,15,0', '1: nod dur=1', '', '[人物B]', 'pos=5,15,0', '1: nod dur=1', '',
  ].join('\n'));
  ok(facingOfCharAtResolved(none, 'A', 2) === 0, 'C1 无任何朝向动作 → 0');
  const bad = parseMacroLanguage(FIX.replace('target=B', 'target=Z'));
  ok(facingOfCharAtResolved(bad, 'A', 3.5) === 0, 'C2 target 指向不存在角色 → 0');
  ok(facingOfCharAtResolved(null, 'A', 1) === 0 && facingOfCharAtResolved(parseMacroLanguage(FIX), 'NOPE', 1) === 0,
    'C3 空宏 / 不存在角色 → 0');
}

// ── D 注入器把反解朝向喂给 solveAzimuth（与直接调 buildComboApplyLines 同参一致） ──
{
  const INJ = [
    '[场景]', 'type=town', '',
    '[镜头]', '19: cut shot=wide subject=A', '',
    '[人物A]', 'pos=-8,15,0', '17: face target=B', '17: nod nid=n001 dur=3', '',
    '[人物B]', 'pos=5,15,0', '17: face target=A', '17: nod nid=n002 dur=3', '',
  ].join('\n');
  const out = injectGroupCopiesIntoMacro(INJ);
  const azOf = (text, lane) => {
    const l = text.split('\n').find(x => new RegExp('\\bcopyOf=\\w+ lane=' + lane + '\\b').test(x) && /cut|shot/.test(x));
    return l ? parseFloat((l.match(/\baz=([-\d.]+)/) || [])[1]) : NaN;
  };
  const direct = buildComboApplyLines({
    candidate: { group: 'A,B', time: 17, duration: 3 },
    members: [{ id: 'A', x: -8, z: 0, duration: 3 }, { id: 'B', x: 5, z: 0, duration: 3 }],
    sourceNodes: { lead: 'n001', support: 'n002' },
    facings: { lead: Math.PI / 2, support: -Math.PI / 2 },
  });
  const dirAz = (lane) => {
    const l = direct.copyLines.find(x => new RegExp('\\blane=' + lane + '\\b').test(x));
    return parseFloat((l.match(/\baz=([-\d.]+)/) || [])[1]);
  };
  ok(/\b17:\s*group\b/.test(out), 'D0 含 face target 的 town 夹具注入了汇流副本');
  ok(Math.abs(azOf(out, 3) - dirAz(3)) <= 0.01 && Math.abs(azOf(out, 4) - dirAz(4)) <= 0.01,
    `D1 注入产物 lane3/lane4 az 与直传 facings={lead:π/2,support:-π/2} 一致（${azOf(out, 3)} vs ${dirAz(3)} / ${azOf(out, 4)} vs ${dirAz(4)}）`);
  ok(Math.abs(azOf(out, 3) - 2.09) <= 0.02 && Math.abs(azOf(out, 4) + 2.09) <= 0.02,
    'D2 az 落在 π/2±0.52（朝向已按 face target 解出，不再是旧轴基准 0.52/-0.52）',
    `${azOf(out, 3)} / ${azOf(out, 4)}`);
}

// ── E 零回归：数值槽（face_start/face_end 插值）与原 facingOfCharAt 同算法 ──
{
  const FIX2 = [
    '[场景]', 'type=town', '', '[镜头]', '1: cut shot=wide subject=A', '',
    '[人物A]', 'pos=0,15,0', '1: walk path=2,15,0 dur=2 face_start=0 face_end=1.0', '3: nod dur=1', '',
    '[人物B]', 'pos=5,15,0', '1: nod dur=1', '',
  ].join('\n');
  const m = parseMacroLanguage(FIX2);
  const mid = facingOfCharAtResolved(m, 'A', 1.5);
  ok(mid > 0 && mid < 1.0, 'E1 双朝向槽插值结果在 (0,1) 内（walk dur=2s，t=1.5 → 0.25）', String(mid));
  const after = facingOfCharAtResolved(m, 'A', 3.2);
  ok(Math.abs(after - 1.0) <= 1e-9, 'E2 walk 结束后保持 endFacing=1.0（与旧插值口径一致）', String(after));
  const src = fs.readFileSync(path.join(ROOT, 'js/converters/local/_nid-group.mjs'), 'utf8');
  ok(/function facingOfCharAt\(actions, t\)/.test(src) && /facingOfCharAtResolved\(macro, charId, t\)/.test(src),
    'E3 旧 facingOfCharAt 保留（数值槽同算法），新函数独立导出');
}

console.log(`\nP-101-w5 合计：通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
