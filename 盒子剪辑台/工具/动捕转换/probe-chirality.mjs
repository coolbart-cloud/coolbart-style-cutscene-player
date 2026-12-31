#!/usr/bin/env node
/**
 * probe-chirality.mjs — 手性「尺」
 *
 * 为什么要有它：本项目「左右」这件事从来没有过可断言的数字。所有判断靠肉眼，
 * 而肉眼在体素角色（左右对称、无持物差异）上分辨不出镜像体。本工具把
 * 「当前骨架是哪一种手性」变成一段可复跑的输出。
 *
 * 真值来源：直接 import 真实的 VoxelCharacter（走 工具/动作工坊/rig.mjs 的无头台座），
 * 只打桩掉名牌贴图。**不抄一份骨架坐标**——抄一份就多一个漂移点，
 * 而这正是 `dwpose_detector.py` 那份手抄副本出问题的方式。
 *
 * 三条输出：
 *   1. A-手性    rest 下 leftWrist.x 的符号 ⇒ chirality（standard / mirrored）
 *   2. A-朝向    mouth 世界方向相对 head 的 z 符号 ⇒ forward（+Z / −Z）
 *   3. C-等变    FK(mirror(D)) 是否等于 Mirror(FK(D))
 *
 * 关于 3 的意义（第 11 轮实测澄清）：C 只检验「镜像算子的实现是否自洽」，
 * 它对骨架手性**不敏感**——mirrored 骨架上它同样是 0。它抓的是链路里
 * 「数据层镜像」与「几何层镜像」不一致的隐性假设。因此：
 *   A 用来判定骨架，C 用来判定链路。两者不可互相替代。
 *
 * 用法：
 *   node 工具/动捕转换/probe-chirality.mjs
 *   node 工具/动捕转换/probe-chirality.mjs --json      # 机器可读
 *   node 工具/动捕转换/probe-chirality.mjs --mirror    # 只跑镜像自检
 *
 * 退出码：0 = 本次是「如实报告」（无论判定为哪种手性）
 *         1 = 镜像自检不为 0（说明镜像算子实现有错，与骨架无关）
 */
import * as THREE from 'three';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRig, resetPose, applySnapshot, JOINTS } from '../动作工坊/rig.mjs?v=202612292140';
import { swapKey, swapPose, mirrorPose } from './_chirality-core.mjs?v=202612292140';

export { swapKey, swapPose, mirrorPose };

const EPS_EXACT = 1e-9;   // 位置/矩阵类比较的阈值（底噪 ~1e-15，见手册 §2.2）

const worldOf = (ch, pivot) => {
  const v = new THREE.Vector3();
  ch[pivot].getWorldPosition(v);
  return v;
};

/** 从 headPivot 的子 Mesh 里按几何尺寸认出嘴：厚度（height）最小的那块 */
function findMouth(ch) {
  let best = null, bestH = Infinity;
  for (const c of ch.headPivot.children) {
    const g = c.geometry;
    if (!g || !g.parameters) continue;
    const h = g.parameters.height;
    if (typeof h === 'number' && h < bestH) { bestH = h; best = c; }
  }
  return best;
}

export function measure(ch) {
  resetPose(ch);
  ch.group.updateMatrixWorld(true);

  const joints = {};
  for (const [k, pivot] of JOINTS) joints[k] = worldOf(ch, pivot).clone();

  const headW = joints.head.clone();
  const mouth = findMouth(ch);
  let mouthW = null, mouthDir = null;
  if (mouth) {
    mouthW = new THREE.Vector3();
    mouth.getWorldPosition(mouthW);
    mouthDir = mouthW.clone().sub(headW);
  }

  // A-手性：标准右手系（面朝 +Z、上 +Y）下角色左手在 +X。
  // leftWrist.x > 0 ⇒ standard；< 0 ⇒ mirrored（对标准体做了一次 X 反射）
  const sideSign = Math.sign(joints.leftWrist.x);
  const chirality = sideSign > 0 ? 'standard' : 'mirrored';
  const forward = mouthDir && mouthDir.z > 0 ? '+Z' : '−Z';

  return { joints, headW, mouthW, mouthDir, chirality, forward, sideSign, mouthFound: !!mouth };
}

/** C-等变自检：在同一骨架上，FK(mirror(D)) 应等于 Mirror(FK(D))，逐关节精确相等 */
export function equivariance(ch, trials = 50, seed = 20261109) {
  const keys = JOINTS.map(([k]) => k);
  let s = seed;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s / 0x7fffffff) * 2 - 1; };

  let maxErr = 0, worst = '';
  for (let t = 0; t < trials; t++) {
    const d = {};
    for (const k of keys) d[k] = { x: rnd() * 2.5, y: rnd() * 0.6, z: rnd() * 0.6 };

    resetPose(ch); applySnapshot(ch, d); ch.group.updateMatrixWorld(true);
    const A = {};
    for (const [k, p] of JOINTS) A[k] = worldOf(ch, p).clone();

    resetPose(ch); applySnapshot(ch, mirrorPose(d)); ch.group.updateMatrixWorld(true);
    const B = {};
    for (const [k, p] of JOINTS) B[k] = worldOf(ch, p).clone();

    for (const [k] of JOINTS) {
      const mirrored = new THREE.Vector3(-A[k].x, A[k].y, A[k].z);
      const b = B[swapKey(k)];
      // 键缺失记 Infinity，不抛裸栈（崩溃与报红必须可区分）
      if (!b) { maxErr = Infinity; worst = `${k} → ${swapKey(k)}（无此键）`; continue; }
      if (!Number.isFinite(maxErr)) continue;
      const e = mirrored.distanceTo(b);
      if (e > maxErr) { maxErr = e; worst = k; }
    }
  }
  return { maxErr, worst, trials };
}

// ── CLI ────────────────────────────────────────────────────────────────
// 加 isMain 守卫：本模块会被 判据/P-chirality.mjs import，import 时不得执行 CLI、不得 process.exit
const isMain = !!process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const argv = process.argv.slice(2);
  const asJson = argv.includes('--json');
  const onlyMirror = argv.includes('--mirror');

  const { ch } = createRig();
  const m = measure(ch);
  const eqAlways = equivariance(ch);   // 总是跑：它是本工具唯一的「防实现退化」项

if (asJson) {
  const out = {
    chirality: m.chirality,
    forward: m.forward,
    restPose: 'T',
    joints: Object.fromEntries(Object.entries(m.joints).map(([k, v]) => [k, [+v.x.toFixed(6), +v.y.toFixed(6), +v.z.toFixed(6)]])),
    mouth: m.mouthW ? [+m.mouthW.x.toFixed(6), +m.mouthW.y.toFixed(6), +m.mouthW.z.toFixed(6)] : null,
    mouthDir: m.mouthDir ? [+m.mouthDir.x.toFixed(6), +m.mouthDir.y.toFixed(6), +m.mouthDir.z.toFixed(6)] : null,
  };
  if (eqAlways) out.equivariance = { maxErr: eqAlways.maxErr, worst: eqAlways.worst, trials: eqAlways.trials };
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log('=== 1. rest 下 18 关节世界坐标（真身，非手抄） ===');
  console.log('关节'.padEnd(14), 'pivot'.padEnd(22), 'x'.padStart(9), 'y'.padStart(9), 'z'.padStart(9));
  for (const [k, pivot] of JOINTS) {
    const v = m.joints[k];
    console.log(k.padEnd(14), pivot.padEnd(22),
      v.x.toFixed(4).padStart(9), v.y.toFixed(4).padStart(9), v.z.toFixed(4).padStart(9));
  }

  console.log('\n=== 2. A-手性断言 ===');
  console.log('  leftWrist.x  =', m.joints.leftWrist.x.toFixed(6), ' 符号', m.sideSign > 0 ? '+' : '−');
  console.log('  rightWrist.x =', m.joints.rightWrist.x.toFixed(6));
  console.log('  leftLeg.x    =', m.joints.leftLeg.x.toFixed(6));
  console.log('  ⇒ chirality  =', m.chirality,
    m.chirality === 'standard' ? '（符合右手系：面朝 +Z 时 left 在 +X）'
      : '（对标准体做了一次 X 反射；目标态应为 standard）');

  console.log('\n=== 3. A-朝向断言 ===');
  if (m.mouthFound) {
    const d = m.mouthDir;
    console.log('  mouth 世界坐标 =', `(${m.mouthW.x.toFixed(4)}, ${m.mouthW.y.toFixed(4)}, ${m.mouthW.z.toFixed(4)})`);
    console.log('  mouth − head    =', `(${d.x.toFixed(4)}, ${d.y.toFixed(4)}, ${d.z.toFixed(4)})`);
    console.log('  mouth.z − head.z =', d.z.toFixed(6), ' ⇒ forward =', m.forward);
  } else {
    console.log('  ✗ 未找到嘴部 Mesh，无法判定朝向');
  }

  if (eqAlways) {
    console.log('\n=== 4. C-等变自检（骨架无关，测镜像算子实现） ===');
    console.log(`  FK(mirror(D)) vs Mirror(FK(D))，${eqAlways.trials} 组随机姿态`);
    console.log('  最大差 =', eqAlways.maxErr.toExponential(3), ' 最差关节 =', eqAlways.worst || '—');
    console.log('  判定 =', eqAlways.maxErr < EPS_EXACT ? '自洽（镜像算子实现正确）' : '不自洽（镜像算子有错）');
    console.log('  注：本项对骨架手性不敏感，mirrored 骨架上同样应为 0。判骨架看第 2 项。');
  }

  console.log('\n=== 结论 ===');
  console.log(`  chirality = ${m.chirality}   forward = ${m.forward}   restPose = T`);
  }

  process.exit(eqAlways && eqAlways.maxErr >= EPS_EXACT ? 1 : 0);
}
