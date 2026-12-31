#!/usr/bin/env node
/**
 * P-w46-seq02c-base-path-root.mjs — 底座最小修复回归：移动防守 oneShotMove 路径 × 数据动作 root 合成
 *
 * 缺陷：characters.updateAll 先 _tickPath 推进 x/z，再 tickAction；data-action.js 每帧按
 * 动作首帧 _actBasePos 绝对写回 group.position，会把路径在本帧推进的位移抵消。
 * 表现：retreat_dodge / dodge_weapon 动画期间几乎原地抖动，动作结束后才沿路径补走，
 * 与紧邻的返位 walk 相互争抢（真机 rel04 基线被顶到 2.68m，W10 跟踪误差 1.07m）。
 * 修复：data-action.js 仅对 oneshot path 动作吸收上一帧 root 之外的路径增量，再叠加 root。
 * 本判据用纯 Node 假 ctx 复现“先路径步进、再 action.update”的帧序，锁住修复不被回退。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));
const retreat = await imp('js/actions/retreat_dodge.js');
const dataSrc = fs.readFileSync(path.join(ROOT, 'js/actions/data-action.js'), 'utf8');
const charSrc = fs.readFileSync(path.join(ROOT, 'js/characters.js'), 'utf8');

let pass = 0, fail = 0;
function ok(cond, label, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}${detail ? ' :: ' + String(detail).slice(0, 260) : ''}`); }
}

function makeCtx(start) {
  const pos = {
    x: start[0], y: 15, z: start[1],
    set(x, y, z) { this.x = x; this.y = y; this.z = z; },
  };
  return {
    group: { position: pos, rotation: { y: 0 } },
    state: 'idle',
    _resetPose() {},
    actElapsed: 0, actDuration: 1,
    _actBasePos: null, _actRootOffset: null,
  };
}

// 1) 带 oneshot path：每帧模拟 _tickPath 先推进 1.914m/60，再跑 data-action.update
{
  const ctx = makeCtx([4.95, 0.4]);
  ctx.isMoving = true; ctx._moveMode = 'oneshot';
  const step = 1.914 / 60;
  const dt = 1 / 60;
  for (let i = 0; i < 60; i++) {
    ctx.group.position.x += step;
    ctx.group.position.z += 0.153 / 60;
    retreat.update(ctx, dt);
  }
  const p = ctx.group.position;
  ok(p.x > 6.5 && Math.abs(p.z - 0.553) < 0.08, '纯 Node 帧序复现：oneshot 路径推进 1.914m 保留到动作结束（不再被 root 基座写回抵消）', `x=${p.x.toFixed(3)} z=${p.z.toFixed(3)}`);
}

// 2) 固定动作（无 path）：不吸收路径增量，位置仍由 base+root 决定
{
  const ctx = makeCtx([3.35, 0.4]);
  ctx.isMoving = false; ctx._moveMode = 'loop';
  for (let i = 0; i < 30; i++) retreat.update(ctx, 1 / 60);
  const p = ctx.group.position;
  ok(Math.abs(p.x - 3.35) < 0.12 && p.z > 0.15 && p.z < 0.55 && ctx._actPathAware === false, '固定/非路径动作不启用路径吸收，仍按 base+root 落位（z 随 root 曲线小幅起伏）', `x=${p.x.toFixed(3)} z=${p.z.toFixed(3)} pathAware=${ctx._actPathAware}`);
}

// 3) 源码契约：路径激活（oneshot 路径桥接 OR 循环 locomotion 被 runtime 驱动）时启用，
//    每帧吸收上一帧 root 之外的路径增量，结束时清理（第48轮扩面：循环数据走路 walking/walking_female）
ok(/_actPathAware/.test(dataSrc) && /_actAppliedRoot/.test(dataSrc)
  && /ctx\.isMoving \|\| \(ctx\._locomotion && ctx\._locomotion\.moving\)/.test(dataSrc)
  && /group\.position\.x - ctx\._actAppliedRoot\.x/.test(dataSrc),
  'data-action.js 保留最小修复契约：路径激活（oneshot 路径或循环 locomotion）才吸收路径增量再叠加 root');
ok(/if \(char\.isMoving\) char\._tickPath\(dt\);[\s\S]{0,260}tickAction\(char, dt\)/.test(charSrc)
  && /_startPath\(waypoints, null, 'oneshot', variant, onComplete, facingOpts, duration\)/.test(charSrc),
  'characters.js 帧序仍为 _tickPath → tickAction，oneShotMoveAlong 仍以 oneshot 启动路径');

const out = { judgment: 'P-w46-seq02c-base-path-root', passed: pass, failed: fail };
console.log(`\nP-w46-seq02c-base-path-root: ${pass}/${fail}`);
console.log(JSON.stringify(out));
process.exit(fail ? 1 : 0);