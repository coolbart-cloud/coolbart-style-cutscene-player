/**
 * P-pose-reconstruct.mjs — L3 姿态重建（第12轮 W4）
 * ============================================================
 * 守什么：
 *   L3 = 把 2D 关键点变成三维关节角与相机方位，并做关节限位。
 *   通路：dwpose-pipeline.js → pose-mapper.js → layered-lock.js
 *   消耗：L2 产出的 keypoints_normalized 与 camera_pose_pnp
 *   产出：逐帧三维姿态（关节角 + 根位移 + 相机方位）
 *
 * 断言来源：13-工作项-功能链修复.md §5.2
 *
 * 覆盖边界（第13轮核对后重写，原文只写「覆盖纯函数」）：
 *   已覆盖 layered-lock.js：关节限位表、applyLayeredDelta、validatePoseProtection。
 *   已覆盖 pose-mapper.js 的纯数学函数：convertWorldToBodyAngles、computeHeadRotation。
 *     两者只吃 THREE.Object3D，产品传入的 pivot 就是 Object3D，因此是真实类型、不是替身。
 *   未覆盖 pose-mapper.js 的 applyLimbStage2 与 dwpose-pipeline.js 的 runDwposePipeline。
 *     原因：两者需要 pp.clampJointROM 与 pp.getJointWorldPos。这两个方法定义在
 *     pose-studio-dual.html 的 PosePreview 类内，不在任何模块中。离线构造需要复制
 *     ROM 逻辑，属于第二套实现，违反 10-工作项-协议层.md §7.3。
 *     在 Node 中重造该对象等于用替身冒充被测对象，故不造。
 *
 * 用法：node 判据/P-pose-reconstruct.mjs
 */
import * as THREE from '../vendor/three.module.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  NEUTRAL_POSE, DIRECTION_CONSTRAINTS, NEUTRAL_WEIGHT,
  applyLayeredDelta, validatePoseProtection,
} from '../js/pose-algorithm/layered-lock.js?v=202612292140';
import { JOINT_NAMES } from '../js/pose-algorithm/pose-sequence-builder.js?v=202612292140';
import { convertWorldToBodyAngles, computeHeadRotation } from '../js/pose-algorithm/pose-mapper.js?v=202612292140';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; fails.push(name); console.log(`  ✗ ${name}${extra ? ' | ' + extra : ''}`); }
}

// ═══════════ L3-2 关节限位数据结构有效 ═══════════
console.log('\n── L3-2 关节限位 ───────────────────────────────────');
{
  const joints = Object.keys(NEUTRAL_POSE);
  ok(joints.length === 18, `L3-2a NEUTRAL_POSE 含 18 个关节`, `实际 ${joints.length}`);

  // 每个关节都有 x/y/z 三轴
  let allAxes = true;
  for (const [name, rot] of Object.entries(NEUTRAL_POSE)) {
    if (typeof rot.x !== 'number' || typeof rot.y !== 'number' || typeof rot.z !== 'number') {
      allAxes = false;
      console.log(`    ${name} 缺轴`);
    }
  }
  ok(allAxes, 'L3-2b 每个关节都有 x/y/z 三轴');

  // DIRECTION_CONSTRAINTS 存在且非空
  const dcKeys = Object.keys(DIRECTION_CONSTRAINTS);
  ok(dcKeys.length > 0, `L3-2c DIRECTION_CONSTRAINTS 非空`, `实际 ${dcKeys.length} 项`);

  // 肘部 x≤0，膝盖 x≥0（人体限位）
  ok(DIRECTION_CONSTRAINTS.leftForearm?.x?.max === 0,
    'L3-2d 左肘 x≤0（只能向后弯）');
  ok(DIRECTION_CONSTRAINTS.rightForearm?.x?.max === 0,
    'L3-2e 右肘 x≤0');
  ok(DIRECTION_CONSTRAINTS.leftShin?.x?.min === 0,
    'L3-2f 左膝 x≥0（只能向前弯）');
  ok(DIRECTION_CONSTRAINTS.rightShin?.x?.min === 0,
    'L3-2g 右膝 x≥0');

  // NEUTRAL_WEIGHT 覆盖所有关节
  const nwKeys = Object.keys(NEUTRAL_WEIGHT);
  ok(nwKeys.length === joints.length,
    `L3-2h NEUTRAL_WEIGHT 覆盖 ${joints.length} 个关节`, `实际 ${nwKeys.length}`);
}

// ═══════════ L3-1 姿态重建返回非空关节角 ═══════════
console.log('\n── L3-1 姿态重建 ───────────────────────────────────');
{
  const current = JSON.parse(JSON.stringify(NEUTRAL_POSE));
  const delta = { leftArm: { x: 0.5, y: 0, z: 0 }, rightArm: { x: -0.3, y: 0, z: 0 } };
  const result = applyLayeredDelta(current, delta);

  ok(result && typeof result === 'object', 'L3-1a 返回对象');
  ok(result.newJoints && typeof result.newJoints === 'object', 'L3-1b newJoints 存在');
  ok(Object.keys(result.newJoints).length === 18,
    `L3-1c newJoints 含 18 个关节`, `实际 ${Object.keys(result.newJoints).length}`);

  // 有变化（delta 被应用）
  const changed = result.newJoints.leftArm.x !== NEUTRAL_POSE.leftArm.x;
  ok(changed, `L3-1d leftArm 被修改`, `实际 ${result.newJoints.leftArm.x}`);
}

// ═══════════ L3-4 确定性：同输入两次产出相同 ═══════════
console.log('\n── L3-4 确定性 ─────────────────────────────────────');
{
  const mkInput = () => ({
    current: JSON.parse(JSON.stringify(NEUTRAL_POSE)),
    delta: { leftArm: { x: 0.5, y: 0.1, z: 0 }, rightLeg: { x: -0.2, y: 0, z: 0 } },
  });
  const r1 = applyLayeredDelta(mkInput().current, mkInput().delta);
  const r2 = applyLayeredDelta(mkInput().current, mkInput().delta);
  ok(JSON.stringify(r1.newJoints) === JSON.stringify(r2.newJoints),
    'L3-4a 同输入两次产出相同');
}

// ═══════════ L3-5 不同姿态产出不同 ═══════════
console.log('\n── L3-5 不同输入 → 不同输出 ─────────────────────────');
{
  const base = JSON.parse(JSON.stringify(NEUTRAL_POSE));
  const r1 = applyLayeredDelta(base, { leftArm: { x: 0.5, y: 0, z: 0 } });
  const r2 = applyLayeredDelta(base, { leftArm: { x: -0.5, y: 0, z: 0 } });
  ok(JSON.stringify(r1.newJoints) !== JSON.stringify(r2.newJoints),
    'L3-5a 不同 delta 产出不同关节角');
}

// ═══════════ L3-6 产物字段与 L5 兼容 ═══════════
console.log('\n── L3-6 字段兼容 ───────────────────────────────────');
{
  // NEUTRAL_POSE 的关节名必须与 JOINT_NAMES 一致
  const jointNames = Object.keys(NEUTRAL_POSE);
  const missing = JOINT_NAMES.filter(j => !jointNames.includes(j));
  ok(missing.length === 0,
    `L3-6a ${JOINT_NAMES.length} 个标准关节名齐全`, missing.length ? `缺 ${missing.join(', ')}` : '');
}

// ═══════════ L3-7 缺失数据时返回明确错误 ═══════════
console.log('\n── L3-7 错误处理 ───────────────────────────────────');
{
  // applyLayeredDelta 传空 delta 应返回原状
  const current = JSON.parse(JSON.stringify(NEUTRAL_POSE));
  const r = applyLayeredDelta(current, {});
  ok(r && r.newJoints, 'L3-7a 空 delta 返回 newJoints');

  // ★ 第13轮核对：原文此处只断言 typeof v === 'object'。
  //   当时的输入改的是 leftArm，而 validatePoseProtection 只检查
  //   L0（waist/body/neck/head）与 L1（双肩双腿），leftArm 不在检查范围内。
  //   因此那次调用的 violations 恒为空，断言恒真。已改为覆盖两侧。
  const before = JSON.parse(JSON.stringify(NEUTRAL_POSE));

  // 正例：身体轴偏移 0.5 弧度（约 28.6°），超过默认 5° 阈值
  const afterBad = JSON.parse(JSON.stringify(NEUTRAL_POSE));
  afterBad.body = { x: before.body.x + 0.5, y: 0, z: 0 };
  const vBad = validatePoseProtection(before, afterBad);
  ok(vBad && vBad.passed === false,
    `L3-7b 身体轴偏移 28.6° 时 passed 为假`, `实际 ${JSON.stringify(vBad)}`);
  ok(Array.isArray(vBad.violations) && vBad.violations.length > 0,
    'L3-7c 身体轴偏移产生 violations 记录',
    `实际 ${vBad.violations?.length || 0} 条`);
  ok(vBad.violations.some((x) => x.joint === 'body' && x.axis === 'x'),
    'L3-7d violations 指出 body 的 x 轴');

  // 反例：无偏移时必须通过，且不产生记录
  const afterOk = JSON.parse(JSON.stringify(NEUTRAL_POSE));
  const vOk = validatePoseProtection(before, afterOk);
  ok(vOk.passed === true && vOk.violations.length === 0,
    'L3-7e 无偏移时 passed 为真且 violations 为空',
    `实际 ${JSON.stringify(vOk)}`);
}

// ═══════════ L3-8 参考系转换：世界角 → 身体局部角 ═══════
// ★ 第13轮新增。这一节守的是 L3 最典型的缺陷形态：
//   身体后仰时若不做参考系转换，本应向前的手臂会变成向上。
console.log('\n── L3-8 参考系转换（pose-mapper）──────────────────');
{
  // 产品传的 refPivot 是 THREE.Object3D。此处用真实类型，不用替身。
  const pivot = new THREE.Object3D();

  // 正例：身体后仰 34°（rotation.x 为负），DWPose 报前屈 93°
  pivot.rotation.x = -34 * Math.PI / 180;
  const r1 = convertWorldToBodyAngles(93 * Math.PI / 180, 0.2, pivot);
  const expect1 = (93 - 34) * Math.PI / 180;
  ok(Math.abs(r1.x - expect1) < 1e-9,
    `L3-8a 93° 前屈叠加 −34° 后仰得 59° 局部前屈`,
    `实际 ${(r1.x * 180 / Math.PI).toFixed(3)}°`);

  // 外展角不做转换：z 必须原样返回
  ok(r1.z === 0.2, 'L3-8b 外展角 z 原样返回，不参与转换', `实际 ${r1.z}`);

  // 零后仰时局部角等于世界角
  const pivot0 = new THREE.Object3D();
  const r2 = convertWorldToBodyAngles(0.5, -0.3, pivot0);
  ok(Math.abs(r2.x - 0.5) < 1e-12, 'L3-8c 身体轴为零时局部角等于世界角',
    `实际 ${r2.x}`);

  // 确定性
  const r3 = convertWorldToBodyAngles(0.5, -0.3, pivot0);
  ok(r3.x === r2.x && r3.z === r2.z, 'L3-8d 同输入两次产出相同');
}

// ═══════════ L3-9 头部姿态：坐标系取反与三重钳制 ═══════
console.log('\n── L3-9 头部姿态（pose-mapper）─────────────────────');
{
  const mkCh = () => ({ headPivot: new THREE.Object3D(), bodyPivot: new THREE.Object3D() });

  // 正例：头点在脖子右侧（dx 为正），DWPose 正=向右，Three.js 正=向左，故 roll 必为负
  const ch1 = mkCh();
  const h1 = computeHeadRotation({ head: { x: 0.10, y: 0.90 }, neck: { x: 0.05, y: 0.80 } }, ch1);
  ok(h1 && h1.roll < 0, 'L3-9a 头点右偏时 roll 为负（坐标系取反）',
    `实际 ${h1?.roll?.toFixed(4)}`);

  // 钳制：极端倾斜必须被夹到 ±45°
  const ch2 = mkCh();
  const h2 = computeHeadRotation({ head: { x: 0.90, y: 0.81 }, neck: { x: 0.10, y: 0.80 } }, ch2);
  ok(Math.abs(Math.abs(h2.roll) - Math.PI / 4) < 1e-12,
    `L3-9b 极端倾斜时 roll 被夹到 −45°`, `实际 ${(h2.roll * 180 / Math.PI).toFixed(3)}°`);

  // 钳制：身体后仰时 pitch 补偿为正，且不超过 30°
  const ch3 = mkCh();
  ch3.bodyPivot.rotation.x = -1.4; // 后仰约 80°
  const h3 = computeHeadRotation({ head: { x: 0.5, y: 0.9 }, neck: { x: 0.5, y: 0.8 } }, ch3);
  ok(h3.pitch > 0, 'L3-9c 身体后仰时 pitch 为正（补偿抬头）', `实际 ${h3.pitch}`);
  ok(Math.abs(h3.pitch - Math.PI / 6) < 1e-12,
    'L3-9d pitch 被夹到 +30°', `实际 ${(h3.pitch * 180 / Math.PI).toFixed(3)}°`);

  // 钳制：yaw 补偿不超过 ±8°
  ok(Math.abs(h3.yaw) <= Math.PI * 8 / 180 + 1e-12,
    'L3-9e yaw 不超过 ±8°', `实际 ${(h3.yaw * 180 / Math.PI).toFixed(3)}°`);

  // 确定性
  const h4 = computeHeadRotation({ head: { x: 0.10, y: 0.90 }, neck: { x: 0.05, y: 0.80 } }, mkCh());
  ok(h4.roll === h1.roll && h4.pitch === h1.pitch && h4.yaw === h1.yaw,
    'L3-9f 同输入两次产出相同');
}

// ═══════════ L3-10 缺数据时返回 null，不产出半个姿态 ═══════
console.log('\n── L3-10 缺数据 ────────────────────────────────────');
{
  const ch = { headPivot: new THREE.Object3D(), bodyPivot: new THREE.Object3D() };
  ok(computeHeadRotation(null, ch) === null, 'L3-10a kp 为空返回 null');
  ok(computeHeadRotation({ neck: { x: 0, y: 0 } }, ch) === null, 'L3-10b 缺 head 返回 null');
  ok(computeHeadRotation({ head: { x: 0, y: 0 } }, ch) === null, 'L3-10c 缺 neck 返回 null');
  ok(computeHeadRotation({ head: { x: 0, y: 0.5 }, neck: { x: 0, y: 0.5 } }, ch) === null,
    'L3-10d head 与 neck 纵向重合（dy≈0）返回 null');
  ok(computeHeadRotation({ head: { x: 0, y: 0.5 }, neck: { x: 0, y: 0.4 } }, {}) === null,
    'L3-10e 缺 headPivot 返回 null');
}

// ═══════════ L3-3 相机方位 ═══════════
console.log('\n── L3-3 相机方位 ───────────────────────────────────');
{
  const { extractCameraPose } = await import('../js/pose-algorithm/dwpose-detector.js?v=202612292140');
  ok(typeof extractCameraPose === 'function',
    'L3-3a extractCameraPose 函数存在');

  // ★ 第13轮核对：原文此处是 ok(true, '完整验证需 L2 产出')。
  //   ok(true) 恒真，不证明任何事，属于保底。已替换为结构断言：
  //   extractCameraPose 必须真的被流程编排调用，而不只是被 import。
  const pipeSrc = readFileSync(path.join(ROOT, 'js/pose-algorithm/dwpose-pipeline.js'), 'utf8');
  const callHits = (pipeSrc.match(/extractCameraPose\s*\(/g) || []).length;
  ok(callHits >= 1,
    `L3-3b extractCameraPose 在 dwpose-pipeline.js 中被调用（命中 ${callHits} 次）`,
    '只 import 不调用等于没接线');
  ok(/camera_pose_pnp|extractCameraPose/.test(pipeSrc),
    'L3-3c 相机位姿字段在编排层出现');
  console.log('    ℹ L3-3d 相机方位数值区间需真实检测数据，由 P-dwpose-e2e 在 L2 侧覆盖');
}

// ═══════════ 汇总 ═══════════
console.log(`\n${'═'.repeat(50)}`);
console.log(`P-pose-reconstruct：通过 ${pass} / 失败 ${fail}`);
if (fail > 0) console.log(`失败项：${fails.join(' | ')}`);
process.exit(fail ? 1 : 0);
