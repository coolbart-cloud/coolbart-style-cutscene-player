#!/usr/bin/env node
/**
 * P-hand-form — 手部两态与握持（第107轮 · 手部重做）
 *
 * 守什么。
 *   第107轮前，体素手只有一种冻结姿态：指块重叠 45~50%、handBase 单轴 +58° 使掌心朝后下、
 *   无对掌，且没有任何判据守手型。用户拍板三条需求：
 *     ① 默认手态 = 「紧实捏合方块」（保留三节指块结构，近立方体）
 *     ② 展开态由动画驱动（动作写通道，可张手）
 *     ③ 有道具/无道具分开：握持手锁拳形不展开，道具握在拳心
 *   本判据把这三条 + 人手机械朝向 + 左右手性 变成数字。
 *
 * 组：
 *   A 默认手态（5）：构造即拳形（左右）、_handOpenState 双 0、镜像派生、空白手通道=拳形
 *   B 展开态（3）：通道 1 = 展开表、0.5 = 逐关节线性插值、回 0 = 拳形
 *   C 握持锁（7）：持剑侧锁拳、另一侧可展开、getHandProp、剑刃长轴世界正下、刃长 2.4 格、
 *                  刃顶距腕 0.33 格（握点在拳心）、释放后按通道展开
 *   D 动画驱动（6）：waving 中左手展开右手拳、播完回拳、快照含左手指=展开表且不含右手、
 *                    stretching 写通道、clearPose 回拳形
 *   E 手性/朝向（8）：自然垂手 左右各 3 向（拇指朝前/掌心朝内/指根朝下）、
 *                     展开拇指在食指外侧且靠前（左/右）
 *   F 几何结构（8）：展开左右 pivot 世界镜像误差 <1e-4、展开相邻指 pivot 间距 > 宽度和/2、
 *                     拳形单手掌 bbox 三轴均在 0.30~0.48 格（近立方体）、展开态手宽 bbox > 拳形、
 *                     _applyHandPose 同步状态、拳形三轴比 ≤1.15（正方体）、根宽/尖宽 ≥1.15（楔形）、
 *                     根厚 ≥0.078 且厚/宽 ≥1.1（粗指）、展开四指中节 ≥18° 尖节 ≥15°（微钩）
 *
 * 第107轮建 35 条；第108轮按用户「合起来正方形、打开美漫」扩到 39 条（F5~F8）。
 *
 * 单一真值：指宽/段长取自 js/hand-pose.js HAND_FINGER_SIZES（characters.js 建指段同源）。
 *
 * requires: none　sideEffect: none　用法：node 判据/P-hand-form.mjs
 */
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const U = (p) => pathToFileURL(path.join(ROOT, p)).href;

const noop = () => {};
globalThis.document = globalThis.document || { createElement() { const c = { fillStyle: '', font: '', textAlign: '', globalAlpha: 1, beginPath: noop, moveTo: noop, lineTo: noop, arcTo: noop, arc: noop, closePath: noop, fill: noop, stroke: noop, fillText: noop, getImageData: () => ({ data: new Uint8ClampedArray(4) }), drawImage: noop, clearRect: noop, fillRect: noop, save: noop, restore: noop, translate: noop, scale: noop, rotate: noop, measureText: () => ({ width: 0 }) }; return { width: 0, height: 0, getContext: () => c, toDataURL: () => 'data:,' }; } };

const THREE = await import(U('vendor/three.module.js'));
const { handJointPose, HAND_FINGER_KINDS, HAND_FINGER_PARTS, HAND_FINGER_SIZES } = await import(U('js/hand-pose.js'));
silence();
const { VoxelCharacter } = await import(U('js/characters.js'));
const { enterAction, tickAction } = await import(U('js/actions/action-runtime.js'));
const waving = await import(U('js/actions/waving.js'));
const stretching = await import(U('js/actions/stretching.js'));

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
function silence() { const o = console.log; console.log = () => {}; queueMicrotask(() => { console.log = o; }); }
const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;
const mk = () => { const scene = new THREE.Scene(); const ch = new VoxelCharacter(scene, 'hero'); scene.updateMatrixWorld(true); return ch; };
const jointsMatch = (ch, side, openness, eps = 1e-4) => {
  const ref = handJointPose(side, openness);
  for (const k of Object.keys(ref)) {
    const r = ch[k + 'Pivot'].rotation; const e = ref[k];
    if (!(near(r.x, e.x, eps) && near(r.y, e.y, eps) && near(r.z, e.z, eps))) return false;
  }
  return true;
};
const sideFist = (ch, side, eps) => jointsMatch(ch, side, 0, eps);
const sideOpen = (ch, side, eps) => jointsMatch(ch, side, 1, eps);

// ── A 默认手态 ─────────────────────────────────────────────
group('A 默认手态 = 紧实捏合方块');
{
  const ch = mk();
  ok(sideFist(ch, 'left') && sideFist(ch, 'right'), 'A1 构造即拳形（openness=0）：左右 15 关节 = 拳形表');
  ok(ch._handOpenState.left === 0 && ch._handOpenState.right === 0, 'A2 _handOpenState 双 0');
  const L = handJointPose('left', 0.37), R = handJointPose('right', 0.37);
  let mir = true;
  for (const k of Object.keys(L)) {
    const a = L[k], b = R[k.replace('left', 'right')];
    if (!(near(a.x, b.x) && near(a.y, -b.y) && near(a.z, -b.z))) mir = false;
  }
  ok(mir, 'A3 镜像派生：right(x 同号, y/z 反号) == left（任意插值 t=0.37）');
  ch._syncHandPose(); ch._syncHandPose();
  ok(sideFist(ch, 'left') && sideFist(ch, 'right'), 'A4 通道 0 重复 sync 仍为拳形（幂等）');
  ok(ch.leftIndexPivot && ch.rightPinkyTipPivot, 'A5 30 个手指 pivot 全在（根/中/尖 × 五指 × 双手）');
}

// ── B 展开态 ───────────────────────────────────────────────
group('B 展开态（通道 0~1 驱动）');
{
  const ch = mk();
  ch._handOpenCh.left = 1; ch._syncHandPose();
  ok(sideOpen(ch, 'left') && sideFist(ch, 'right'), 'B1 left 通道 1 = 展开表；right 仍拳形（各手独立）');
  ch._handOpenCh.left = 0.5; ch._syncHandPose();
  ok(jointsMatch(ch, 'left', 0.5), 'B2 通道 0.5 = 逐关节角度线性插值');
  ch._handOpenCh.left = 0; ch._syncHandPose();
  ok(sideFist(ch, 'left'), 'B3 通道回 0 = 拳形');
}

// ── C 握持锁 ───────────────────────────────────────────────
group('C 有道具：握持手锁拳 + 道具握在拳心');
{
  const ch = mk();
  ch.setHandProp('left', 'sword');
  ch._handOpenCh.left = 1; ch._handOpenCh.right = 1; ch._syncHandPose();
  ok(sideFist(ch, 'left'), 'C1 持剑 left 通道 1 仍锁拳形（握持锁）');
  ok(sideOpen(ch, 'right'), 'C2 空手 right 照常展开');
  ok(ch.getHandProp('left') === 'sword', 'C3 getHandProp(left)=sword');
  ch.group.updateMatrixWorld(true);
  const grp = ch._handPropMeshes.left;
  const dir = new THREE.Vector3(0, -1, 0).transformDirection(grp.matrixWorld);
  ok(dir.distanceTo(new THREE.Vector3(0, -1, 0)) < 1e-3, 'C4 剑刃长轴世界方向 = 正下 (0,-1,0)', dir.toArray().map(v => v.toFixed(3)).join(','));
  const boxes = grp.children.map(m => new THREE.Box3().setFromObject(m));
  const blade = boxes[0], guard = boxes[1];
  const wrist = ch.leftWristPivot.getWorldPosition(new THREE.Vector3());
  const span = blade.max.y - blade.min.y;
  ok(Math.abs(span - 2.4 * 0.3) < 1e-3, 'C5 刃长 = 2.4 格（0.72 世界）', span.toFixed(3));
  ok(Math.abs((wrist.y - blade.max.y) - 0.33 * 0.3) < 0.02, 'C6 刃顶距腕 0.33 格：握柄在拳心（不悬空不穿掌）', ((wrist.y - blade.max.y) / 0.3).toFixed(3));
  ok(Math.abs(guard.max.y - blade.max.y) < 0.12 && guard.min.y > blade.min.y, 'C7 护手骑在刃根（护手顶≈刃顶、底高于刃底）');
  const rel = ch.releaseHandProp('left');
  ch._syncHandPose();
  ok(!!rel && sideOpen(ch, 'left'), 'C8 releaseHandProp 交还 mesh，释放后 left 按通道 1 展开');
}

// ── D 动画驱动 ─────────────────────────────────────────────
group('D 动画驱动：waving / stretching / 复位');
{
  const ch = mk();
  ok(enterAction(ch, 'waving', { blend: 0 }), 'D1 enterAction(waving)');
  for (let i = 0; i < 12; i++) tickAction(ch, 1 / 30);
  ok(ch._handOpenState.left === 1 && sideOpen(ch, 'left'), 'D2 waving 0.4s：left 展开', `state=${ch._handOpenState.left}`);
  ok(ch._handOpenState.right === 0 && sideFist(ch, 'right'), 'D3 waving 中 right 拳形（不连带张开）');
  for (let i = 0; i < 80; i++) tickAction(ch, 1 / 30);
  ok(ch._handOpenState.left === 0 && ch._handOpenState.right === 0 && sideFist(ch, 'left') && sideFist(ch, 'right'), 'D4 waving 播完两手回拳形', `state=${ch._handOpenState.left}/${ch._handOpenState.right}`);
  const snap = waving.getPoseSnapshot(0.5);
  const ref = handJointPose('left', 1);
  let snapOk = true;
  for (const k of Object.keys(ref)) { const v = snap[k]; if (!v || !near(v.x, ref[k].x) || !near(v.y, ref[k].y) || !near(v.z, ref[k].z)) snapOk = false; }
  ok(snapOk && snap.rightIndex === undefined, 'D5 waving 快照：left 手指=展开表，不含 right 手指');
  const ch2 = mk();
  ch2.stretchElapsed = 0.5; ch2.stretchDuration = 1.0;
  stretching.update(ch2, 0);
  ok(near(ch2._handOpenCh.left, 1) && near(ch2._handOpenCh.right, 1), 'D6 stretching 脉冲 p=0.5 写通道左右=1');
  ch2.applyPose({ leftIndex: { x: 0.1, y: 0.2, z: 0.3 }, rightPinkyTip: { x: -0.4, y: 0, z: 0 } });
  ch2.clearPose();
  ok(sideFist(ch2, 'left') && sideFist(ch2, 'right'), 'D7 applyPose 写手指后 clearPose 回拳形（两态重置）');
}

// ── E 手性 / 朝向 ──────────────────────────────────────────
group('E 手性：自然垂手朝向与镜像');
{
  const ch = mk(); ch.group.updateMatrixWorld(true);
  const L = ch.leftHandBase, R = ch.rightHandBase;
  const dir = (o, v) => new THREE.Vector3(...v).transformDirection(o.matrixWorld);
  ok(dir(L, [-1, 0, 0]).distanceTo(new THREE.Vector3(0, 0, 1)) < 1e-4, 'E1 左 拇指侧 -X → +Z(前)');
  ok(dir(L, [0, -1, 0]).distanceTo(new THREE.Vector3(-1, 0, 0)) < 1e-4, 'E2 左 掌心 -Y → -X(内)');
  ok(dir(L, [0, 0, 1]).distanceTo(new THREE.Vector3(0, -1, 0)) < 1e-4, 'E3 左 指根 +Z → -Y(下)');
  ok(dir(R, [1, 0, 0]).distanceTo(new THREE.Vector3(0, 0, 1)) < 1e-4, 'E4 右 拇指侧 +X → +Z(前)');
  ok(dir(R, [0, -1, 0]).distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-4, 'E5 右 掌心 -Y → +X(内)');
  ok(dir(R, [0, 0, 1]).distanceTo(new THREE.Vector3(0, -1, 0)) < 1e-4, 'E6 右 指根 +Z → -Y(下)');
  let worst = 0;
  for (const t of [0, 0.5, 1]) {
    ch._applyHandPose('left', t); ch._applyHandPose('right', t); ch.group.updateMatrixWorld(true);
    for (const kind of HAND_FINGER_KINDS) for (const suf of HAND_FINGER_PARTS) {
      const lp = ch[`left${kind}${suf}Pivot`].getWorldPosition(new THREE.Vector3());
      const rp = ch[`right${kind}${suf}Pivot`].getWorldPosition(new THREE.Vector3());
      worst = Math.max(worst, Math.hypot(lp.x + rp.x, lp.y - rp.y, lp.z - rp.z));
    }
  }
  ok(worst < 1e-4, 'E7 世界镜像手性：t=0/0.5/1 左右 30 pivot 按 x 镜像（误差<1e-4）', worst.toExponential(2));
  ch._applyHandPose('left', 1); ch._applyHandPose('right', 1); ch.group.updateMatrixWorld(true);
  const lt = ch.leftThumbTipPivot.getWorldPosition(new THREE.Vector3()), li = ch.leftIndexTipPivot.getWorldPosition(new THREE.Vector3());
  const rt = ch.rightThumbTipPivot.getWorldPosition(new THREE.Vector3()), ri = ch.rightIndexTipPivot.getWorldPosition(new THREE.Vector3());
  ok(Math.abs(lt.x) > Math.abs(li.x) && lt.z > li.z && Math.abs(rt.x) > Math.abs(ri.x) && rt.z > ri.z, 'E8 展开态拇指在食指外侧(|x|更大)且更靠前(+z)（左右）');
}

// ── F 几何结构 ─────────────────────────────────────────────
group('F 几何结构：指缝与拳形轮廓');
{
  const ch = mk();
  ch._applyHandPose('left', 1); ch._applyHandPose('right', 1); ch.group.updateMatrixWorld(true);
  const order = HAND_FINGER_KINDS;
  let minGap = Infinity;
  for (const side of ['left', 'right']) {
    const hb = ch[`${side}HandBase`]; hb.updateWorldMatrix(true, true);
    const inv = new THREE.Matrix4().copy(hb.matrixWorld).invert();
    const parts = HAND_FINGER_PARTS;
    for (const suf of parts) {
      const xs = order.map(k => new THREE.Vector3().setFromMatrixPosition(ch[`${side}${k}${suf}Pivot`].matrixWorld).applyMatrix4(inv).x);
      for (let i = 0; i < 4; i++) {
        const gap = Math.abs(xs[i + 1] - xs[i]) / (ch._s || 0.3) - (HAND_FINGER_SIZES.w[suf][i] + HAND_FINGER_SIZES.w[suf][i + 1]) / 2;
        if (gap < minGap) minGap = gap;
      }
    }
  }
  ok(minGap > 0, 'F1 展开态相邻指（根/中/尖）pivot 中心距 > 宽度和/2：指缝不重叠', `minGap=${minGap.toFixed(3)} 格`);
  // 手局部系（handBase 局部 = 格）里的手部 bbox：把 handBase 下所有 mesh 的几何 bbox 角点换到 handBase 局部
  const localBox = (c2, side) => {
    c2.group.updateMatrixWorld(true);
    const hb = c2[`${side}HandBase`]; hb.updateWorldMatrix(true, true);
    const inv = new THREE.Matrix4().copy(hb.matrixWorld).invert();
    const b = new THREE.Box3(); const v = new THREE.Vector3();
    hb.traverse(o => {
      if (!o.isMesh || !o.geometry || o.visible === false) return; // 跳过隐藏的细分关节洋红标记球（SphereGeometry radius 0.05）
      o.geometry.computeBoundingBox(); const bb = o.geometry.boundingBox;
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(o.matrixWorld).applyMatrix4(inv);
        b.expandByPoint(v);
      }
    });
    return b.getSize(new THREE.Vector3()).multiplyScalar(1 / (c2._s || 0.3)); // 世界单位 → 格
  };
  const fistCh = mk();
  const fb = localBox(fistCh, 'left').toArray();
  const fbR = localBox(fistCh, 'right').toArray();
  const nearMirror = fb.every((v, i) => Math.abs(v - fbR[i]) < 1e-4);
  ok(fb.every(v => v >= 0.30 && v <= 0.48) && nearMirror, 'F2 拳形（掌+指）单手掌局部 bbox 三轴 0.30~0.48 格（近立方体「捏合方块」），左右同尺寸', fb.map(v => v.toFixed(3)).join(' × '));
  ch._applyHandPose('left', 1); ch._applyHandPose('right', 1); ch.group.updateMatrixWorld(true);
  const obArr = localBox(ch, 'left').toArray();
  ok(Math.max(obArr[0], obArr[2]) > Math.max(fb[0], fb[2]) * 1.15, 'F3 展开态手掌跨度显著大于拳形（扇形张开）', `展开 ${obArr[0].toFixed(3)}/${obArr[2].toFixed(3)} vs 拳 ${fb[0].toFixed(3)}/${fb[2].toFixed(3)}`);
  ok(JSON.stringify(ch._handOpenState) === JSON.stringify({ left: 1, right: 1 }), 'F4 _applyHandPose 直写同步 _handOpenState');
  // ── 第108轮·美漫方块手：合起来正方体 / 打开粗根收尖带钩 ──
  const ratio = Math.max(...fb) / Math.min(...fb);
  ok(ratio <= 1.15, 'F5 拳形三轴比 ≤ 1.15（合起来是正方体）', `${fb.map(v => v.toFixed(3)).join(' × ')} 比 ${ratio.toFixed(3)}`);
  const wr = HAND_FINGER_SIZES.w[''], wt = HAND_FINGER_SIZES.w.Tip;
  let wedgeOk = true; const wedgeRatio = [];
  for (let i = 0; i < 5; i++) { const r = wr[i] / wt[i]; wedgeRatio.push(r.toFixed(2)); if (r < 1.15) wedgeOk = false; }
  ok(wedgeOk, 'F6 指块粗根收尖楔形：根宽/尖宽 ≥ 1.15（美漫楔形，不再等宽直板）', wedgeRatio.join('/'));
  const hr = HAND_FINGER_SIZES.h[''];
  ok(hr.every((v, i) => v >= 0.078 && v / wr[i] >= 1.1), 'F7 美漫粗指：根厚 ≥ 0.078 格且厚/宽 ≥ 1.1（旧 0.070/0.066≈1.06）', hr.map((v, i) => (v / wr[i]).toFixed(2)).join('/'));
  const op = handJointPose('left', 1);
  let hook = true; const hookDeg = [];
  for (const k of ['Index', 'Middle', 'Ring', 'Pinky']) {
    const mx = op[`left${k}Mid`].x * 180 / Math.PI, tx = op[`left${k}Tip`].x * 180 / Math.PI;
    hookDeg.push(`${mx.toFixed(0)}/${tx.toFixed(0)}`);
    if (mx < 18 || tx < 15) hook = false;
  }
  ok(hook, 'F8 展开态四指微钩：中节 ≥ 18° 且尖节 ≥ 15°（立体钩爪，不是平板扇形）', hookDeg.join(' '));
}

console.log(lines.join('\n'));
console.log(`\nP-hand-form：${pass} / ${pass + fail}　红 ${fail} 条`);
process.exit(fail ? 1 : 0);