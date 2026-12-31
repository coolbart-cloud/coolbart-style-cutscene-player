#!/usr/bin/env node
/**
 * P-w46-seq01-base-walk-arrival.mjs — 底座最小修复回归：VoxelCharacter._tickPath 到点吸附阈值
 *
 * 真机逐帧（dt=1/60）验证《英雄》时发现：旧实现 `if (dist < 0.15)` 在距终点不足 0.15m 时
 * 一帧把角色瞬移到 path 终点，造成慢速行走末帧 0.12–0.29m 间距跳变（开场两人同时吸附）。
 * 最小修复：把“到点”条件改成 `dist - stepLen <= 1e-4`（stepLen=min(moveSpeed*dt,dist)），
 * 只在本帧正常步长足以走完时落到终点，不再提前瞬移。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));

let passed = 0, failed = 0;
const ok = (cond, name, detail = '') => { if (cond) { passed++; console.log('PASS', name); } else { failed++; console.log('FAIL', name, detail ? ':: ' + String(detail).slice(0, 320) : ''); } };
const R6 = (x) => Math.round(x * 1e6) / 1e6;

const src = fs.readFileSync(path.join(ROOT, 'js/characters.js'), 'utf8');
ok(!/if \(dist < 0\.15\)/.test(src) && /const stepLen = Math\.min\(this\.moveSpeed \* Math\.max\(0, dt\), dist\);/.test(src) && /if \(dist - stepLen <= 1e-4\)/.test(src),
  'W1 characters.js 源码契约：移除 dist<0.15 瞬移阈值，改为按本帧步长 stepLen 到点（仍保留到达后贴地/回调逻辑）');

const { VoxelCharacter } = await imp('js/characters.js');
function runWalk(speed, to, dt = 1 / 60, maxFrames = 400) {
  const pos = { x: 0, y: 16, z: 0 };
  const fake = {
    path: [{ x: to[0], y: 16, z: to[1] }], pathIndex: 0, group: { position: pos, rotation: { y: 0 } },
    moveSpeed: speed, _moveTotalLen: Math.hypot(to[0], to[1]), _moveWalkedLen: 0,
    _moveMode: 'loop', _moveGrounded: false, _moveStartFacing: null, _moveEndFacing: null,
    facingAngle: 0, isMoving: true, world: null, stopLocomotion() {}, refreshGround() {}, groundY: 16,
    finished: false, finishFrame: null, _finishPath() { this.finished = true; this.finishFrame = this._frame; this.path = null; },
  };
  let prev = [pos.x, pos.z], maxStep = 0, lastStep = 0;
  for (let f = 1; f <= maxFrames; f++) {
    fake._frame = f;
    VoxelCharacter.prototype._tickPath.call(fake, dt);
    const step = Math.hypot(pos.x - prev[0], pos.z - prev[1]);
    maxStep = Math.max(maxStep, step); lastStep = step;
    prev = [pos.x, pos.z];
    if (fake.finished) break;
  }
  return { frames: fake.finishFrame, maxStep, lastStep, end: [pos.x, pos.y, pos.z], finished: fake.finished };
}

// 1) 慢速步：0.75m/s 走 1m；旧实现第 69 帧会瞬移 0.1375m，修复后第 80 帧以 0.0125m 正常步长结束
const wSlow = runWalk(0.75, [1.0, 0]);
ok(wSlow.finished && wSlow.frames === 80 && wSlow.maxStep <= 0.75 / 60 + 1e-6 && Math.abs(wSlow.end[0] - 1.0) < 1e-6 && Math.abs(wSlow.end[2]) < 1e-6,
  'W2 慢速 0.75m/s 走 1m：80 帧到点、逐帧位移 ≤0.0125m（修复前第 69 帧瞬移 0.1375m）',
  JSON.stringify({ frames: wSlow.frames, maxStep: R6(wSlow.maxStep), end: wSlow.end.map(R6) }));

// 2) 第三版长空受推滑退：4.54m/s 走 1.121m；修复后逐帧 ≤0.0757m，不再在剩 0.15m 时跳 0.14m
const wSlide = runWalk(4.54, [1.12, 0.04]);
ok(wSlide.finished && wSlide.frames === 15 && wSlide.maxStep <= 4.54 / 60 + 1e-6 && Math.hypot(wSlide.end[0] - 1.12, wSlide.end[2] - 0.04) < 1e-6,
  'W3 4.54m/s 斜向滑退 1.121m：15 帧自然到点，逐帧位移 ≤0.0757m（不提前吸附/不越步）',
  JSON.stringify({ frames: wSlide.frames, maxStep: R6(wSlide.maxStep), end: wSlide.end.map(R6) }));

// 3) 精确目标已在一步内时仍能正常收尾（不会卡在终点前）
const wTiny = runWalk(0.75, [0.012, 0]);
ok(wTiny.finished && wTiny.frames === 1 && Math.abs(wTiny.end[0] - 0.012) < 1e-9,
  'W4 一步内可达的终点（0.012m）仍一帧正常收尾并精确落点，不破坏原有到点完成回调',
  JSON.stringify(wTiny));

console.log(`\nSUMMARY ${passed}/${failed} (passed=${passed} failed=${failed})`);
process.exit(failed ? 1 : 0);