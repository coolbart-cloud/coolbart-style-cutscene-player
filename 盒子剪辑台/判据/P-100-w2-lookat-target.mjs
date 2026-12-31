#!/usr/bin/env node
/**
 * P-100-w2 — 第100轮 W2：执行层 character_look_at 解析字符串 target + lookAt 入参守卫
 *
 * A 源码锚：cinematic.js 的 character_look_at 分支按 id 解析（characterMgr.get + Array.isArray），
 *   不再把 action.target 原样直传 lookAt；characters.js lookAt 含 Array.isArray/Number.isFinite
 *   守卫且仅在有限值时写 rotation.y。
 * B 行为：CharacterManager.prototype.lookAt 以最小 fake 驱动——
 *   字符串/NaN 分量/与自身重合 → 不写；合法坐标 → 写 atan2(dx,dz)；无该角色 → 不抛。
 * C 零回归：character_face 分支保持原实现；宏解析 look_at 仍发字符串 target（语义保留）。
 *
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { CharacterManager } from '../js/characters.js?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); } };
const ROOT = path.resolve(import.meta.dirname, '..');
const cinSrc = fs.readFileSync(path.join(ROOT, 'js/cinematic.js'), 'utf8');
const charSrc = fs.readFileSync(path.join(ROOT, 'js/characters.js'), 'utf8');
const macroSrc = fs.readFileSync(path.join(ROOT, 'js/macro-system.js'), 'utf8');

// ── A 源码锚 ──
{
  const i = cinSrc.indexOf("case 'character_look_at'");
  const blk = i >= 0 ? cinSrc.slice(i, i + 1400) : '';
  ok(i >= 0, 'A1 cinematic.js 存在 character_look_at 分支');
  ok(/characterMgr\.get\(/.test(blk) && /Array\.isArray\(action\.target\)/.test(blk),
    'A2 分支按 id 解析 target（characterMgr.get + Array.isArray）');
  ok(!/characterMgr\.lookAt\(action\.id,\s*action\.target\)\s*;/.test(blk),
    'A3 不再把字符串 target 原样直传 lookAt');
  const la = charSrc.slice(charSrc.indexOf('lookAt(id, pos)'), charSrc.indexOf('lookAt(id, pos)') + 900);
  ok(/Array\.isArray\(pos\)/.test(la) && /Number\.isFinite\(pos\[0\]\)/.test(la),
    'A4 characters.lookAt 入参守卫（Array.isArray + Number.isFinite）');
  ok(/if \(!Number\.isFinite\(yaw\)\) return;/.test(la),
    'A5 yaw 经有限性校验后才写 rotation.y');
}

// ── B 行为（fake 驱动原型方法） ──
{
  const mkChar = (x, z, rot0 = 0) => ({ group: { position: { x, y: 16, z }, rotation: { y: rot0 } } });
  const cm = { characters: new Map([['A', mkChar(0, 5)], ['B', mkChar(4, 0)]]) };
  const lookAt = CharacterManager.prototype.lookAt;

  lookAt.call(cm, 'B', 'A');   // 字符串 target（缺陷输入）
  ok(Number.isFinite(cm.characters.get('B').group.rotation.y),
    'B1 字符串 target 不写 rotation.y（保持有限）', String(cm.characters.get('B').group.rotation.y));

  cm.characters.get('B').group.rotation.y = 0.7;
  lookAt.call(cm, 'B', [NaN, 16, 5]);
  ok(cm.characters.get('B').group.rotation.y === 0.7, 'B2 NaN 分量不写');

  lookAt.call(cm, 'B', [4, 16, 0]);   // 与自身重合
  ok(cm.characters.get('B').group.rotation.y === 0.7, 'B3 目标与自身重合不写（atan2(0,0) 无意义）');

  lookAt.call(cm, 'B', [0, 16, 5]);   // A 的坐标
  const want = Math.atan2(0 - 4, 5 - 0);
  ok(Math.abs(cm.characters.get('B').group.rotation.y - want) < 1e-9,
    'B4 合法坐标写入 atan2(dx,dz)', `${cm.characters.get('B').group.rotation.y} vs ${want}`);

  let threw = null;
  try { lookAt.call(cm, 'Z', [0, 0, 0]); } catch (e) { threw = e; }
  ok(!threw, 'B5 无该角色不抛错');

  lookAt.call(cm, 'B', 'not-array');
  lookAt.call(cm, 'B', [1, 2]);
  ok(Number.isFinite(cm.characters.get('B').group.rotation.y), 'B6 非数组/短数组不写');

  // 执行时刻解析语义：分支对字符串用 characterMgr.get（B 组 A2 已锚）；此处补「解析取当前坐标」的等价断言
  cm.characters.get('A').group.position.x = 0.6; cm.characters.get('A').group.position.z = 5.3;
  const pos = [cm.characters.get('A').group.position.x, cm.characters.get('A').group.position.y, cm.characters.get('A').group.position.z];
  lookAt.call(cm, 'B', pos);
  ok(Math.abs(cm.characters.get('B').group.rotation.y - Math.atan2(0.6 - 4, 5.3 - 0)) < 1e-9,
    'B7 解析使用目标角色执行时刻坐标（22s 场景 ≈ atan2(-3.4,5.3)≈-0.57）',
    String(cm.characters.get('B').group.rotation.y));
}

// ── C 零回归 ──
{
  const i = cinSrc.indexOf("case 'character_face'");
  const blk = cinSrc.slice(i, i + 800);
  ok(/characterMgr\.get\(action\.target\)/.test(blk), 'C1 character_face 原实现保留');
  ok(/look_at'[\s\S]{0,80}character_look_at/.test(macroSrc) || /type:\s*'character_look_at',\s*id:\s*char\.id,\s*target:\s*act\.target/.test(macroSrc),
    'C2 宏解析 look_at 仍发字符串 target（执行时刻再解析）');
}

console.log(`\nP-100-w2-lookat-target：${passN}/${passN + failN}` + (failN ? `　红 ${failN}` : '　全绿'));
process.exit(failN ? 1 : 0);
