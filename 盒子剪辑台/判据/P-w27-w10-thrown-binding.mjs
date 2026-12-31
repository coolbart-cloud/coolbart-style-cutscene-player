#!/usr/bin/env node
/**
 * P-w27-w10-thrown-binding.mjs — WP27 投掷类攻守配对武器单一实体共享
 *
 * 验证 js/w10-thrown-prop-choreo.mjs 的纯事件级改写：
 *   1 键名与策略单一真源（来袭键白名单、evade/clash 策略分型）
 *   2 掷剑→接剑还掷：守方不自造 blade，spawn/focus 移除，pickup/drop/fly 重定向 _A_thrown 并按到达时刻对齐
 *   3 掷剑→闪避武器：evade 守方来袭道具全部抑制，真实投掷物保留
 *   4 贴地掠→下截：格挡重映射 + 守方互动期间攻方自动回手事件让位
 *   5 弃械迎击：守方自有 bladeB / _broken 等键不得被误重映射
 *   6 回旋掷→接剑还掷：多段飞行下攻方回手让位，pickup 顺延到守方归还结束
 *   7 单放与近战配对不进入投掷后处理（逐位不变）
 *   8 源码接线：事件编译末尾调用、原地压缩、诊断面、WP26 旧抑制链保留
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));
const prof = await imp('js/w10-engagement-profile.mjs');
const choreo = await imp('js/w10-thrown-prop-choreo.mjs');

let passed = 0;
let failed = 0;
function ok(condition, label, detail = '') {
  if (condition) { passed += 1; console.log(`PASS ${label}`); }
  else { failed += 1; console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
}
const approx = (a, b, eps = 1e-3) => Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Math.abs(Number(a) - Number(b)) <= eps;
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const ev = (time, type, id, key, extra = {}) => ({ time, action: { type, id, key, ...extra } });
const propEvents = (events) => events.filter((e) => String(e.action?.type || '').startsWith('prop_'));
const keysOf = (events, id) => propEvents(events).filter((e) => e.action.id === id).map((e) => e.action.key);
const typesOf = (events, id) => propEvents(events).filter((e) => e.action.id === id).map((e) => e.action.type);

// 1 键名与策略单一真源
{
  ok(prof.isIncomingWeaponPropKey('blade') && prof.isIncomingWeaponPropKey('_incoming') && prof.isIncomingWeaponPropKey('_B_incoming'), 'W27-01a 来袭武器键 blade/_incoming/*_incoming 命中');
  ok(!prof.isIncomingWeaponPropKey('bladeB') && !prof.isIncomingWeaponPropKey('_broken') && !prof.isIncomingWeaponPropKey('_A_thrown') && !prof.isIncomingWeaponPropKey(''), 'W27-01b 自有键 bladeB/_broken/攻方 _thrown 不误判');
  ok(['dodge_weapon', 'retreat_dodge', 'roll_out', 'near_miss_wrap'].every((t) => prof.thrownDefensePropPolicy(t) === 'suppress'), 'W27-01c 投掷配对 evade 守方走 suppress');
  ok(['catch_return', 'turn_deflect', 'cast_counter', 'hover_parley', 'low_stop', 'sword_parry'].every((t) => prof.thrownDefensePropPolicy(t) === 'share-attacker-prop'), 'W27-01d 投掷配对 clash 守方走 share-attacker-prop');
}

// 2 掷剑→接剑还掷
{
  const tracks = [
    { id: 'A', nodes: [{ id: 'a1', type: 'throw_light', time: 2.2, duration: 2 }] },
    { id: 'B', nodes: [{ id: 'b1', type: 'catch_return', time: 1.814, duration: 2.2 }] },
  ];
  const events = [
    ev(2.2, 'prop_ensure', 'A', null),
    ev(2.6, 'prop_drop', 'A', '_A_thrown'),
    ev(2.6, 'prop_fly', 'A', '_A_thrown', { toAnchor: { ref: 'target' }, duration: 0.55 }),
    ev(2.6, 'prop_focus', 'A', '_A_thrown'),
    ev(1.814, 'prop_spawn', 'B', 'blade'),
    ev(1.964, 'prop_focus', 'B', 'blade'),
    ev(1.964, 'prop_fly', 'B', 'blade', { toAnchor: { ref: 'self' }, duration: 0.3 }),
    ev(2.264, 'prop_pickup', 'B', 'blade'),
    ev(2.664, 'prop_focus', 'B', 'blade'),
    ev(2.664, 'prop_drop', 'B', 'blade'),
    ev(2.664, 'prop_fly', 'B', 'blade', { toAnchor: { ref: 'target' }, duration: 0.3 }),
    ev(2.964, 'prop_fly', 'B', 'blade', { toAnchor: { ref: 'target' }, duration: 0.3, resolve: 'hold' }),
  ];
  const ref = events;
  const edge = { id: 'e1', attackNodeId: 'a1', defenseNodeId: 'b1' };
  const out = choreo.applyPairedThrownPropChoreography(events, [edge], tracks);
  const d = out.diagnostics[0];
  ok(out.events === ref && ref.filter((e) => e.action.id === 'B' && e.action.key === 'blade').length === 0, 'W27-02a 接剑还掷：守方自造 blade 事件清零且原数组原地压缩');
  ok(!typesOf(ref, 'B').includes('prop_spawn') && !typesOf(ref, 'B').includes('prop_focus'), 'W27-02b 守方 spawn/focus 已移除');
  ok(keysOf(ref, 'B').length === 5 && keysOf(ref, 'B').every((k) => k === '_A_thrown'), 'W27-02c 守方 fly/pickup/drop 全部重定向 _A_thrown');
  const bPick = propEvents(ref).find((e) => e.action.id === 'B' && e.action.type === 'prop_pickup');
  const bDrop = propEvents(ref).find((e) => e.action.id === 'B' && e.action.type === 'prop_drop');
  const bLast = propEvents(ref).filter((e) => e.action.id === 'B' && e.action.type === 'prop_fly').slice(-1)[0];
  ok(approx(bPick.time, 3.15) && approx(bDrop.time, 3.55) && approx(bLast.time, 3.85, 1e-6), 'W27-02d 接/掷/归位相位对齐攻方到达 3.15s', `${bPick.time},${bDrop.time},${bLast.time}`);
  ok(approx(d.delta, 0.886) && d.removed === 3 && d.policy === 'share-attacker-prop' && d.attackKey === '_A_thrown', 'W27-02e 诊断记录 delta/removed/policy/attackKey', JSON.stringify(d));
}

// 3 掷剑→闪避武器（evade 守方）
{
  const tracks = [
    { id: 'A', nodes: [{ id: 'a1', type: 'throw_light', time: 2.2, duration: 2 }] },
    { id: 'B', nodes: [{ id: 'b1', type: 'dodge_weapon', time: 1.8, duration: 2 }] },
  ];
  const events = [
    ev(2.6, 'prop_drop', 'A', '_A_thrown'),
    ev(2.6, 'prop_fly', 'A', '_A_thrown', { toAnchor: { ref: 'target' }, duration: 0.55, resolve: 'land' }),
    ev(1.8, 'prop_spawn', 'B', 'blade'),
    ev(1.85, 'prop_fly', 'B', 'blade', { toAnchor: { ref: 'away' }, duration: 0.8 }),
    ev(2.7, 'prop_fly', 'B', 'blade', { toAnchor: { ref: 'away' }, duration: 0.8 }),
    ev(2.7, 'prop_focus', 'B', 'blade'),
  ];
  const out = choreo.applyPairedThrownPropChoreography(events, [{ id: 'e2', attackNodeId: 'a1', defenseNodeId: 'b1' }], tracks);
  ok(out.diagnostics[0].policy === 'suppress' && out.diagnostics[0].removed === 4, 'W27-03a 闪避武器：守方 4 条来袭道具事件全部抑制');
  ok(!propEvents(events).some((e) => e.action.id === 'B'), 'W27-03b 守方不再持有假来袭道具');
  ok(propEvents(events).length === 2 && keysOf(events, 'A').every((k) => k === '_A_thrown'), 'W27-03c 攻方真实投掷轨迹保留');
}

// 4 贴地掠→下截：攻方自动回手让位
{
  const tracks = [
    { id: 'A', nodes: [{ id: 'a1', type: 'ground_skimmer', time: 2.2, duration: 2 }] },
    { id: 'B', nodes: [{ id: 'b1', type: 'low_stop', time: 4.2, duration: 1.3 }] },
  ];
  const events = [
    ev(5.1, 'prop_drop', 'A', '_A_thrown'),
    ev(5.1, 'prop_fly', 'A', '_A_thrown', { toAnchor: { ref: 'target' }, duration: 0.3 }),
    ev(5.5, 'prop_fly', 'A', '_A_thrown', { toAnchor: { ref: 'hand' }, duration: 0.3 }),
    ev(5.6, 'prop_pickup', 'A', '_A_thrown'),
    ev(4.2, 'prop_fly', 'B', 'blade', { toAnchor: { ref: 'self' }, duration: 0.3 }),
    ev(4.3, 'prop_fly', 'B', 'blade', { toAnchor: { ref: 'away' }, duration: 0.3, resolve: 'hold' }),
    ev(4.3, 'prop_spawn', 'B', 'blade'),
  ];
  const out = choreo.applyPairedThrownPropChoreography(events, [{ id: 'e3', attackNodeId: 'a1', defenseNodeId: 'b1' }], tracks);
  const bFlies = propEvents(events).filter((e) => e.action.id === 'B' && e.action.type === 'prop_fly');
  ok(bFlies.length === 2 && bFlies.every((e) => e.action.key === '_A_thrown'), 'W27-04a 下截守方两条 fly 重定向 _A_thrown');
  ok(approx(bFlies[1].time, 5.4), 'W27-04b 守方挡开锚点对齐攻方到达 5.4s');
  const aTypes = typesOf(events, 'A');
  ok(out.diagnostics[0].suppressedAttacker === 2 && aTypes.length === 2 && aTypes.every((t) => t === 'prop_drop' || t === 'prop_fly'), 'W27-04c 守方互动期间攻方自动回手 fly/pickup 被让位', JSON.stringify(aTypes));
}

// 5 弃械迎击：bladeB / _broken 不动
{
  const tracks = [
    { id: 'A', nodes: [{ id: 'a1', type: 'throw_heavy', time: 2.2, duration: 2 }] },
    { id: 'B', nodes: [{ id: 'b1', type: 'cast_counter', time: 2.0, duration: 1.8 }] },
  ];
  const events = [
    ev(2.75, 'prop_drop', 'A', '_A_thrown'),
    ev(2.75, 'prop_fly', 'A', '_A_thrown', { toAnchor: { ref: 'target' }, duration: 0.7 }),
    ev(2.2, 'prop_ensure', 'B', null),
    ev(2.366, 'prop_spawn', 'B', 'blade'),
    ev(2.366, 'prop_focus', 'B', 'blade'),
    ev(2.5, 'prop_fly', 'B', 'blade', { toAnchor: { ref: 'self' }, duration: 0.3 }),
    ev(2.7, 'prop_drop', 'B', 'bladeB'),
    ev(2.7, 'prop_fly', 'B', 'bladeB', { toAnchor: { ref: 'self' }, duration: 0.3 }),
    ev(3.0, 'prop_drop', 'B', '_B_broken'),
    ev(3.0, 'prop_fly', 'B', '_B_broken', { toAnchor: { ref: 'away' }, duration: 0.4 }),
  ];
  const out = choreo.applyPairedThrownPropChoreography(events, [{ id: 'e4', attackNodeId: 'a1', defenseNodeId: 'b1' }], tracks);
  const keysB = keysOf(events, 'B');
  ok(keysB.filter((k) => k === 'bladeB').length === 2 && keysB.filter((k) => k === '_B_broken').length === 2, 'W27-05a 守方自有 bladeB/_B_broken 保持原键', JSON.stringify(keysB));
  ok(keysB.filter((k) => k === '_A_thrown').length === 1 && !keysB.includes('blade'), 'W27-05b 仅来袭 blade 重定向到攻方真实投掷物', JSON.stringify(keysB));
  const bBladeB = propEvents(events).find((e) => e.action.key === 'bladeB');
  ok(approx(bBladeB.time, 2.7), 'W27-05c bladeB 时间不被守方锚点平移');
  ok(out.diagnostics[0].removed === 2, 'W27-05d 仅移除 spawn/focus（2 条）');
}

// 6 回旋掷→接剑还掷：多段飞行 + 攻方 pickup 顺延
{
  const tracks = [
    { id: 'A', nodes: [{ id: 'a1', type: 'boomerang_throw', time: 2.2, duration: 1.8 }] },
    { id: 'B', nodes: [{ id: 'b1', type: 'catch_return', time: 2.344, duration: 2.2 }] },
  ];
  const events = [
    ev(4.8, 'prop_drop', 'A', '_A_thrown'),
    ev(4.8, 'prop_fly', 'A', '_A_thrown', { toAnchor: { ref: 'toward' }, duration: 0.3 }),
    ev(5.1, 'prop_fly', 'A', '_A_thrown', { toAnchor: { ref: 'hand' }, duration: 0.3 }),
    ev(5.2, 'prop_pickup', 'A', '_A_thrown'),
    ev(2.344, 'prop_spawn', 'B', 'blade'),
    ev(2.344, 'prop_fly', 'B', 'blade', { toAnchor: { ref: 'self' }, duration: 0.3 }),
    ev(2.494, 'prop_pickup', 'B', 'blade'),
    ev(2.894, 'prop_drop', 'B', 'blade'),
    ev(2.894, 'prop_fly', 'B', 'blade', { toAnchor: { ref: 'target' }, duration: 0.3 }),
    ev(3.194, 'prop_fly', 'B', 'blade', { toAnchor: { ref: 'target' }, duration: 0.3, resolve: 'hold' }),
  ];
  const out = choreo.applyPairedThrownPropChoreography(events, [{ id: 'e5', attackNodeId: 'a1', defenseNodeId: 'b1' }], tracks);
  const d = out.diagnostics[0];
  ok(approx(d.arrivalTime, 5.1) && d.suppressedAttacker === 1 && d.retimedPickups === 1, 'W27-06a 回旋掷：到达 5.1s，攻方回手 fly 让位 1 条、pickup 顺延 1 条');
  const aPick = propEvents(events).find((e) => e.action.id === 'A' && e.action.type === 'prop_pickup');
  ok(aPick && approx(aPick.time, d.delta + 3.194 + 0.3 + 0.03, 1e-6), 'W27-06b 攻方 pickup 顺延到守方归还结束 +0.03s', aPick && aPick.time);
  ok(!propEvents(events).some((e) => e.action.id === 'A' && e.action.type === 'prop_fly' && e.action.toAnchor?.ref === 'hand'), 'W27-06c 攻方原自动回手 fly 已移除');
}

// 7 单放 / 近战配对不进入投掷后处理
{
  const tracks = [
    { id: 'A', nodes: [{ id: 'a1', type: 'throw_light', time: 2.2, duration: 2 }] },
    { id: 'B', nodes: [] },
  ];
  const solo = [ev(2.6, 'prop_drop', 'A', '_A_thrown'), ev(1.8, 'prop_spawn', 'B', 'blade')];
  const before = JSON.stringify(solo);
  const outSolo = choreo.applyPairedThrownPropChoreography(solo, [], tracks);
  ok(outSolo.events === solo && JSON.stringify(solo) === before && outSolo.diagnostics.length === 0, 'W27-07a 单放无 edge 逐位不变');
  const meleeTracks = [
    { id: 'A', nodes: [{ id: 'a2', type: 'thrust_step', time: 2.0, duration: 1.4 }] },
    { id: 'B', nodes: [{ id: 'b2', type: 'sword_parry', time: 2.0, duration: 2.5 }] },
  ];
  const melee = [ev(2.2, 'prop_spawn', 'B', 'blade')];
  const beforeM = JSON.stringify(melee);
  const outM = choreo.applyPairedThrownPropChoreography(melee, [{ attackNodeId: 'a2', defenseNodeId: 'b2' }], meleeTracks);
  ok(outM.events === melee && JSON.stringify(melee) === beforeM && outM.diagnostics.length === 0, 'W27-07b 近战配对不进入投掷后处理（WP26 旧链不变）');
}

// 8 源码接线
{
  const cp = read('js/cut-player.js');
  const mod = read('js/w10-thrown-prop-choreo.mjs');
  const cin = read('js/cinematic.js');
  const profSrc = read('js/w10-engagement-profile.mjs');
  ok(cp.includes("from './w10-thrown-prop-choreo.mjs") && cp.includes('return this._applyPairedThrownPropChoreography(events);'), 'W27-08a cut-player 引入新模块并在事件编译末尾调用');
  ok(/const \{ diagnostics \} = applyPairedThrownPropChoreography\(events, edges, this\.tracks\)/.test(cp) && cp.includes('dataset.w10ThrownChoreo'), 'W27-08b cut-player 接线边/轨并输出诊断面');
  ok(mod.includes('events.length = 0;') && mod.includes('events.push(...kept);') && mod.includes('from \'./w10-engagement-profile.mjs'), 'W27-08c 纯模块原地压缩 + 复用 profile 单一真源');
  ok(profSrc.includes('export function isIncomingWeaponPropKey') && profSrc.includes('export function thrownDefensePropPolicy'), 'W27-08d profile 导出新单一真源 helper');
  ok(cin.includes('ctx.isPairedDefensePropSuppressed(action.id, action.key') && cp.includes('isPairedDefensePropSuppressed(charId, key, time)'), 'W27-08e WP26 近战/闪避守方抑制runtime 保留');
}

console.log(`\nWP27 判据：${passed}/${passed + failed}`);
if (failed) process.exit(1);