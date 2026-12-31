#!/usr/bin/env node
/**
 * symmetry-check.mjs — 姿态对称性判定器
 *
 * 为什么要有它：翻正骨架几何后，对称姿态（画面左右一致）会自动正确，
 * 非对称姿态必然镜像。要判断哪些姿态「改完就对了、哪些要人工签核」，
 * 只能靠工具算，不能靠人眼——人眼判「左右对称」会漏掉 z 差 0.05 这类细微不对称。
 *
 * 判定的定义（与手册 §2.2 一致）：
 *   isSymmetric  ⇔  maxQuatDiff(P, mirror(P)) < 1e-6
 *   其中 mirror(P) = 换键 + 欧拉 (x, −y, −z)
 *
 * 这是「画面镜像不变」，不是「换键不变」——两者是不同性质，第 10 轮实测
 * 四种组合都存在（T 字：换键不变=否，镜像不变=是）。混用会得出相反结论。
 *
 * 阈值为什么是 1e−6 而不是 1e−9：
 *   用 2·acos(|dot|) 度量四元数角距时，dot≈1 处 acos 的导数发散，
 *   dot 的 1e−16 误差会放大成 1e−8。第 10 轮实测底噪 5.16e−8。
 *   用 1e−9 会把所有对称姿态误判成非对称。
 *
 * 用法：
 *   node 工具/动捕转换/symmetry-check.mjs              # 跑 V 类清单
 *   node 工具/动捕转换/symmetry-check.mjs --self-test  # 只跑自检
 *   node 工具/动捕转换/symmetry-check.mjs --json
 *   node 工具/动捕转换/symmetry-check.mjs --pose '{"leftArm":{"x":0,"y":0,"z":-1.5},"rightArm":{"x":0,"y":0,"z":1.5}}'
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SEGMENTS, MIRROR_TOL, swapKey, mirrorPose, eulerToQuat, quatAngle, poseDistance } from './_chirality-core.mjs?v=202612292140';

export { swapKey, mirrorPose, poseDistance };

const TOL = MIRROR_TOL;

/** 判定单个姿态是否「画面镜像不变」 */
export function checkPose(pose) {
  const r = poseDistance(pose, mirrorPose(pose));
  return { ...r, isSymmetric: r.maxDelta < TOL };
}

// ── V 类清单：手册 §3 L3 的硬编码姿态，逐条标注来源 ──────────────────
// 注意：这些是「从源码抄来的快照」，不是运行时真值。改动源码后必须同步本表，
// 否则本工具会对着过期的副本给结论。表中 source 字段就是复验锚点。
const V_CLASS = [
  {
    name: 'cut-player T字站立', source: 'js/cut-player.js:117-118',
    pose: { leftArm: { x: 0, y: 0, z: -1.5 }, rightArm: { x: 0, y: 0, z: 1.5 },
            leftForearm: { x: 0, y: 0, z: 0 }, rightForearm: { x: 0, y: 0, z: 0 } },
  },
  {
    name: 'cut-player 举手', source: 'js/cut-player.js:121-122',
    pose: { leftArm: { x: -2.9, y: 0, z: 0 }, rightArm: { x: -2.9, y: 0, z: 0 },
            leftForearm: { x: 0, y: 0, z: 0 }, rightForearm: { x: 0, y: 0, z: 0 } },
  },
  {
    name: 'cut-player 单手指点', source: 'js/cut-player.js:125-126',
    pose: { rightArm: { x: -1.2, y: 0, z: 0.3 }, rightForearm: { x: -0.8, y: 0, z: 0 } },
  },
  {
    name: 'cut-player 思考者', source: 'js/cut-player.js:129-130',
    pose: { rightArm: { x: -1.1, y: 0.2, z: 0.4 }, rightForearm: { x: -2.4, y: 0, z: 0 },
            head: { x: 0.2, y: 0, z: 0 }, neck: { x: 0.2, y: 0, z: 0 } },
  },
  {
    name: 'cut-player 马步', source: 'js/cut-player.js:133-134',
    pose: { leftLeg: { x: -0.4, y: 0, z: -0.4 }, rightLeg: { x: -0.4, y: 0, z: 0.4 },
            leftShin: { x: 0.8, y: 0, z: 0 }, rightShin: { x: 0.8, y: 0, z: 0 } },
  },
  {
    name: 'cut-player 胜利', source: 'js/cut-player.js:137-138',
    pose: { leftArm: { x: 0, y: 0, z: -2.5 }, rightArm: { x: 0, y: 0, z: 2.5 },
            leftForearm: { x: 0, y: 0, z: -0.3 }, rightForearm: { x: 0, y: 0, z: 0.3 } },
  },
  {
    name: 'pose-preview 土字（shoulder 版）', source: 'js/pose-preview.js:571-583',
    pose: { leftShoulder: { x: 0, y: 0, z: 1.5 }, rightShoulder: { x: 0, y: 0, z: -1.5 },
            leftArm: { x: 0, y: 0, z: 0 }, rightArm: { x: 0, y: 0, z: 0 },
            leftLeg: { x: 0, y: 0, z: 0.8 }, rightLeg: { x: 0, y: 0, z: -0.8 } },
  },
  {
    name: 'dwpose T字（shoulder 版）', source: 'js/pose-algorithm/dwpose-pipeline.js:105-106',
    pose: { leftShoulder: { x: 0, y: 0, z: -Math.PI / 2 }, rightShoulder: { x: 0, y: 0, z: Math.PI / 2 },
            leftArm: { x: 0, y: 0, z: 0 }, rightArm: { x: 0, y: 0, z: 0 },
            leftLeg: { x: 0, y: 0, z: -Math.PI / 2 }, rightLeg: { x: 0, y: 0, z: Math.PI / 2 } },
  },
  {
    name: '对照组 反例：只翻左侧', source: '（构造）',
    pose: { leftArm: { x: 0, y: 0, z: -1.5 } },
  },
];

function selfTest() {
  console.log('=== 自检 1：双重镜像必须回到自身（幂等） ===');
  const p = { leftArm: { x: -2.6, y: 0.37, z: 0.3 }, rightArm: { x: 1.1, y: -0.44, z: -0.7 },
              leftForearm: { x: -0.2, y: 0.11, z: 0.4 }, rightForearm: { x: -0.1, y: 0.9, z: 0.2 } };
  const twice = mirrorPose(mirrorPose(p));
  let d1 = 0, worst1 = '';
  for (const k of Object.keys(p)) {
    const d = quatAngle(eulerToQuat(p[k]), eulerToQuat(twice[k]));
    if (d > d1) { d1 = d; worst1 = k; }
  }
  const idemOk = d1 < TOL;
  console.log('  mirror(mirror(P)) 逐关节最大差 =', d1.toExponential(3), ' 最差 =', worst1 || '—');
  console.log('  ', idemOk ? '✓ 判为不变量（阈值 1e−6 足够宽）' : '✗ 误差超过阈值，镜像实现有误');
  console.log('  注：本项误差即「浮点底噪」，不是实现错误。第 10 轮独立测得 5.16e−8。');

  console.log('\n=== 自检 2：对称 / 非对称的已知样例 ===');
  const cases = [
    ['对称 · T字 z=-1.5/+1.5', { leftArm: { x: 0, y: 0, z: -1.5 }, rightArm: { x: 0, y: 0, z: 1.5 } }, true],
    ['对称 · 举手两侧同值', { leftArm: { x: -2.9, y: 0, z: 0 }, rightArm: { x: -2.9, y: 0, z: 0 } }, true],
    ['非对称 · 左手抬起', { leftArm: { x: -2.6, y: 0, z: 0.3 }, rightArm: { x: 0, y: 0, z: 0.05 } }, false],
    ['非对称 · 仅右手', { rightArm: { x: -1.2, y: 0, z: 0.3 } }, false],
  ];
  let ok = idemOk;
  for (const [name, pose, expect] of cases) {
    const r = checkPose(pose);
    const pass = r.isSymmetric === expect;
    if (!pass) ok = false;
    console.log(`  ${pass ? '✓' : '✗'} ${name.padEnd(26)} maxΔ=${r.maxDelta.toExponential(2)}  判=${r.isSymmetric ? '对称' : '非对称'}  期望=${expect ? '对称' : '非对称'}`);
  }
  return ok;
}

// ── CLI ────────────────────────────────────────────────────────────────
// isMain 守卫：本模块会被 判据/P-chirality.mjs import，import 时不得执行 CLI
const isMain = !!process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const argv = process.argv.slice(2);
  const asJson = argv.includes('--json');
  const onlySelf = argv.includes('--self-test');
  const poseArgIdx = argv.indexOf('--pose');

  let selfOk = true;
  if (!asJson) selfOk = selfTest();

if (poseArgIdx >= 0) {
  const raw = argv[poseArgIdx + 1];
  let pose;
  try { pose = JSON.parse(raw); } catch { console.error('✗ --pose 不是合法 JSON'); process.exit(2); }
  const r = checkPose(pose);
  if (asJson) console.log(JSON.stringify(r, null, 2));
  else {
    console.log('\n=== 输入姿态 ===');
    console.log('  maxΔ =', r.maxDelta.toExponential(3), ' ⇒', r.isSymmetric ? '对称（免签核）' : '非对称（需签核）');
    for (const k of r.keys) console.log('   ', k.padEnd(14), r.perJoint[k].toExponential(3));
  }
} else if (!onlySelf) {
  const rows = V_CLASS.map(v => ({ ...v, ...checkPose(v.pose) }));
  if (asJson) {
    console.log(JSON.stringify(rows.map(r => ({
      name: r.name, source: r.source, isSymmetric: r.isSymmetric,
      maxDelta: r.maxDelta, worst: r.worst,
    })), null, 2));
  } else {
    console.log('\n=== V 类姿态判定（手册 §3 L3） ===');
    console.log('判定'.padEnd(6), 'maxΔ'.padStart(10), '  ', '姿态'.padEnd(26), '最差关节'.padEnd(14), '来源');
    console.log('-'.repeat(104));
    let needSign = 0;
    for (const r of rows) {
      const tag = r.isSymmetric ? '免签核' : '需签核';
      if (!r.isSymmetric) needSign++;
      console.log(tag.padEnd(6), r.maxDelta.toExponential(2).padStart(10), '  ',
        r.name.padEnd(26), (r.worst || '—').padEnd(14), r.source);
    }
    console.log('\n  对称（免人工签核）=', rows.length - needSign, ' 非对称（需签核）=', needSign);

    console.log('\n=== 警示：同一「T 字」在项目里有两套相反定义 ===');
    const t1 = V_CLASS.find(v => v.name.includes('cut-player T字'));
    const t2 = V_CLASS.find(v => v.name.includes('dwpose T字'));
    console.log('  cut-player  : leftArm z = -1.5      （arm 关节）');
    console.log('  dwpose      : leftShoulder z = -1.571（shoulder 关节）');
    console.log('  pose-preview: leftShoulder z = +1.5 （shoulder 关节，方向与上两者相反）');
    console.log('  ⇒ 三者都用「left 为负、right 为正」或反之的成对写法，但 base 关节与符号并不统一。');
    console.log('    翻正骨架后，凡「成对反号」的姿态都是对称姿态，会自动正确；');
    console.log('    凡「单侧有值」或「两侧同号但值不等」的，必须逐个签核。');
  }
}

  console.log(selfOk ? '\n自检全部通过。' : '\n✗ 自检失败，阈值或镜像实现有问题。');
  process.exit(selfOk ? 0 : 1);
}
