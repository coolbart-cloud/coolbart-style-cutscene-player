#!/usr/bin/env node
/**
 * P-104-w3-anchor-slide-solve — 第104轮 W3：同镜锚点滑动的进度/插值纯函数、
 * CameraController 逐帧推进与 seek 确定性，以及执行/取帧接线存在性。
 *
 * 不验证 three.js 真实渲染（真机 rAF 证据在 Temp/round104-repro）；
 * 这里用最小相机桩验证「机位不动、lookAt 沿 A→B、seek 同刻同位、hardCut 清状态」。
 * sideEffect: none。纯 Node 离线。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as THREE from 'three';
import {
  anchorSlideProgress, anchorSlideEase, lerpAnchorWorldPoint,
} from '../js/cinematic-grammar.js?v=202612292140';
import { CameraController } from '../js/cinematic.js?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => {
  if (cond) { passN++; console.log('  ✓ ' + m); }
  else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); }
};
const approx = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// ═══ A 进度函数（播放与 seek 唯一时间口径） ═══
{
  ok(approx(anchorSlideProgress(1, 3, 1), 0), 'A1 起点 s=0');
  ok(approx(anchorSlideProgress(1, 3, 2.5), 0.5), 'A2 中点 s=0.5');
  ok(approx(anchorSlideProgress(1, 3, 4), 1), 'A3 终点 s=1');
  ok(approx(anchorSlideProgress(1, 3, 99), 1), 'A4 超时夹紧到 1');
  ok(approx(anchorSlideProgress(1, 3, 0), 0), 'A5 早于起点夹紧到 0（seek 回拖不出现负进度）');
  ok(approx(anchorSlideProgress(1, 0, 1), 0), 'A6 零时长不除零，起点为 0');
  ok(approx(anchorSlideProgress(1, 0, 5), 1), 'A7 零时长下任意晚于起点时刻夹紧到 1（瞬时到终点）');
}

// ═══ B 缓动与插值 ═══
{
  ok(approx(anchorSlideEase(0.5, 'linear'), 0.5), 'B1 线性中点');
  ok(approx(anchorSlideEase(0, 'easeInOutCubic'), 0) && approx(anchorSlideEase(1, 'easeInOutCubic'), 1),
    'B2 cubic 端点 0/1');
  ok(anchorSlideEase(0.5, 'easeInOutCubic') === 0.5, 'B3 cubic 中点仍为 0.5（对称）');
  ok(approx(anchorSlideEase(2, 'unknown_ease'), 1), 'B4 未知缓动回落线性且夹紧');
  const m = lerpAnchorWorldPoint({ x: 0, y: 17, z: 0 }, { x: 2, y: 10, z: 4 }, 0.5);
  ok(m && m[0] === 1 && m[1] === 13.5 && m[2] === 2, 'B5 世界坐标线性中点', JSON.stringify(m));
  ok(lerpAnchorWorldPoint(null, { x: 1, y: 1, z: 1 }, 0.5) === null, 'B6 缺起点返回 null');
  ok(lerpAnchorWorldPoint({ x: 1, y: 1, z: 1 }, null, 0.5) === null, 'B7 缺终点返回 null');
}

// ═══ C CameraController：逐帧滑动 + seek 确定性 + 清状态 ═══
function makeCtrl() {
  const cam = {
    position: new THREE.Vector3(8, 15, 8),
    rotation: { z: 0 },
    fov: 55,
    updateProjectionMatrix() {},
    lookAt(v) { this._looked = [v.x, v.y, v.z]; },
  };
  const ctrl = new CameraController(cam);
  ctrl.currentLookAt.set(0, 17, 0);
  return { ctrl, cam };
}
const P0 = { x: 0, y: 17, z: 0 };
const P1 = { x: 2, y: 10, z: 4 };

{
  const { ctrl, cam } = makeCtrl();
  const posBefore = cam.position.toArray();
  ctrl.startAnchorSlide({
    duration: 2,
    resolveStart: () => P0,
    resolveEnd: () => P1,
  });
  ctrl.update(1); // s=0.5 线性
  const mid = cam._looked;
  ok(mid && approx(mid[0], 1) && approx(mid[1], 13.5) && approx(mid[2], 2),
    'C1 播放 1s/2s 后 lookAt=A/B 中点', JSON.stringify(mid));
  ok(cam.position.toArray().every((v, i) => approx(v, posBefore[i])),
    'C2 滑动只改朝向，机位位置不变（cut 静态机位）', JSON.stringify(cam.position.toArray()));
  ctrl.update(5); // 超时
  const end = cam._looked;
  ok(end && approx(end[0], 2) && approx(end[1], 10) && approx(end[2], 4),
    'C3 到终点后锁定 B（夹紧）', JSON.stringify(end));

  // seek 回中点：不依赖 elapsed 历史，结果与播放到中点一致
  const seekOk = ctrl.seekAnchorSlide(0.5);
  const smid = cam._looked;
  ok(seekOk && smid.every((v, i) => approx(v, mid[i])),
    'C4 seek(0.5) 与逐帧中点一致（确定性）', JSON.stringify(smid));
  ctrl.seekAnchorSlide(0);
  ok(cam._looked.every((v, i) => approx(v, [P0.x, P0.y, P0.z][i])), 'C5 seek(0) 回到起点 A');

  // hardCut 清滑动
  ctrl.hardCut([1, 2, 3], [0, 1, 0], 55);
  ok(ctrl.anchorSlide === null, 'C6 hardCut 清除 anchorSlide（不跨镜残留）');
}

{
  // 端点暂时解析不到：_applyAnchorSlide 失败但不抛，状态保留（下一帧可恢复）
  const { ctrl } = makeCtrl();
  let available = false;
  ctrl.startAnchorSlide({ duration: 1, resolveStart: () => P0, resolveEnd: () => (available ? P1 : null) });
  ok(ctrl.seekAnchorSlide(0.5) === false, 'C7 终点缺失时本帧不写朝向（返回 false 回落）');
  available = true;
  ok(ctrl.seekAnchorSlide(1) === true, 'C8 端点恢复后可继续到 B');
}

// ═══ D 接线存在性（源码派生，不写行号；防止实现被回退成死字段） ═══
{
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const cine = readFileSync(path.join(dir, '..', 'js', 'cinematic.js'), 'utf8');
  const frame = readFileSync(path.join(dir, '..', 'js', 'frame-render.js'), 'utf8');
  ok(/startAnchorSlide\(/.test(cine) && /_startAnchorSlideForAction/.test(cine),
    'D1 cinematic 存在滑动态启动与导演包装函数');
  ok(/seekAnchorSlide\(sAtT\)/.test(cine), 'D2 seek 快进按 sAtT 应用滑动进度');
  ok(/anchorSlideProgress\(/.test(frame) && /lerpAnchorWorldPoint\(/.test(frame),
    'D3 三帧取帧用同一进度/插值函数（预览与播放同源）');
}

console.log(`\nP-104-w3 合计：通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
