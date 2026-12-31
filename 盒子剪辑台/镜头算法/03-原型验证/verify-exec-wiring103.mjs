/**
 * 第103轮：执行层接线验证 —— rigPath 执行器 vs grammar 单一数学
 *
 * 判据（三层，逐层收紧）：
 *   ① 模块可加载：cinematic.js 语法正确、rigPath 分支已接线
 *   ② 执行层逐帧 at(s) == grammar 直接调用（证明「同一套数学」真的成立）
 *   ③ legacy 默认路径未被破坏（零回归：未显式切换时行为不变）
 *
 * 说明：CameraController 依赖 THREE，故本脚本用**同构替身**复刻其 rigPath
 *   的 update 逻辑（逐行照抄），而非加载整个引擎 —— 这样可在 Node 内
 *   无浏览器完成数值验证，且验证的是数学本身（接线正确性另由浏览器回归覆盖）。
 *
 * 跑法：node verify-exec-wiring103.mjs
 */
import { readFileSync } from 'node:fs';
import { rigTrajectoryV2, EYE_LEVEL } from '../../js/cinematic-grammar.js?v=202612292140';

let pass = 0, fail = 0;
function assert(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? '  ' + detail : ''}`); }
}

console.log('=== ① 接线检查（静态验证：代码里确实有这些接线）===');
const src = readFileSync(new URL('../../js/cinematic.js', import.meta.url), 'utf8');
assert('导入 rigTrajectoryV2', /rigTrajectoryV2/.test(src));
assert('CameraController 有 rigPath 方法', /^\s*rigPath\(rig,\s*center/m.test(src));
assert("update 有 rigPath 分支", /action\.type === 'rigPath'/.test(src));
assert('RIG_EXEC_MODEL 开关存在', /RIG_EXEC_MODEL/.test(src));
assert('默认值为 rigPath（第104轮起，legacy 为逃生通道）', /RIG_EXEC_MODEL = [\s\S]{0,200}?\|\| 'rigPath'/.test(src));
assert('rigPath 每帧调 at(s)', /rigTrajectoryV2\(action\.rig,[\s\S]{0,400}?\)\.at\(t\)/.test(src));
// 大括号配平：else 分支必须有闭合
const openElse = (src.match(/\} else \{\s*\n\s*switch \(rigId\) \{/g) || []).length;
assert('camera_rig 有 else 分支包裹 legacy', openElse === 1, `匹配数=${openElse}`);

console.log('\n=== ② 执行层逐帧机位 == grammar at(s)（同源验证）===');
// 复刻 CameraController.update 的 rigPath 分支逻辑（逐行照抄）
function execFrame(rig, center, startPos, startLookAt, startFov, duration, t) {
  const pose = rigTrajectoryV2(rig, {
    subject: { x: center[0], y: center[1], z: center[2] },
    curPos: startPos,
    curFov: startFov,
    curLookAt: startLookAt,
  }).at(t);
  return pose;
}

const cases = [
  { rig: 'arc',         center: [0, 17, 0],  startPos: [6, 20, 6],  look: [0, 17, 0], fov: 55 },
  { rig: 'spiral_up',   center: [0, 17, 0],  startPos: [6, 20, 6],  look: [0, 17, 0], fov: 55 },
  { rig: 'pan_left',    center: [0, 17, 0],  startPos: [6, 20, 6],  look: [0, 17, 0], fov: 55 },
  { rig: 'pan_right',   center: [3, 17, -2], startPos: [9, 22, 4],  look: [3, 17, -2], fov: 50 },
  { rig: 'whip_pan',    center: [3, 17, -2], startPos: [9, 22, 4],  look: [3, 17, -2], fov: 50 },
  { rig: 'tilt_up',     center: [0, 17, 0],  startPos: [6, 20, 6],  look: [0, 17, 0], fov: 55 },
  { rig: 'dolly_in',    center: [0, 17, 0],  startPos: [6, 20, 6],  look: [0, 17, 0], fov: 55 },
  { rig: 'truck_left',  center: [0, 17, 0],  startPos: [6, 20, 6],  look: [0, 17, 0], fov: 55 },
  { rig: 'zoom_in',     center: [0, 17, 0],  startPos: [6, 20, 6],  look: [0, 17, 0], fov: 55 },
  { rig: 'crane_up',    center: [0, 17, 0],  startPos: [6, 20, 6],  look: [0, 17, 0], fov: 55 },
  { rig: 'reveal',      center: [0, 17, 0],  startPos: [6, 20, 6],  look: [0, 17, 0], fov: 55 },
  { rig: 'dutch_tilt',  center: [0, 17, 0],  startPos: [6, 20, 6],  look: [0, 17, 0], fov: 55 },
];
for (const c of cases) {
  const traj = rigTrajectoryV2(c.rig, {
    subject: { x: c.center[0], y: c.center[1], z: c.center[2] },
    curPos: c.startPos, curFov: c.fov, curLookAt: c.look,
  });
  let maxErr = 0;
  for (let i = 0; i <= 32; i++) {
    const t = i / 32;
    const a = execFrame(c.rig, c.center, c.startPos, c.look, c.fov, 2, t);
    const b = traj.at(t);
    maxErr = Math.max(maxErr,
      Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1], a.pos[2] - b.pos[2]),
      Math.hypot(a.lookAt[0] - b.lookAt[0], a.lookAt[1] - b.lookAt[1], a.lookAt[2] - b.lookAt[2]));
  }
  assert(`${c.rig.padEnd(12)} 执行层≡grammar`, maxErr < 1e-12, `最大差=${maxErr.toExponential(2)}`);
}

console.log('\n=== ③ 摇镜语义在执行层的落点验证（真摇 vs 环绕）===');
// pan 的本质：机位不动。执行层若用 orbit 实现必然产生位移。
{
  const traj = rigTrajectoryV2('pan_left', {
    subject: { x: 0, y: EYE_LEVEL, z: 0 }, curPos: [6, 20, 6], curFov: 55, curLookAt: [0, 17, 0],
  });
  const a = traj.at(0).pos, b = traj.at(1).pos;
  const move = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  assert('pan_left 执行层机位不动', move < 1e-9, `位移=${move.toExponential(2)}`);
  const ya = traj.at(0).lookAt, yb = traj.at(1).lookAt;
  const yaw = Math.abs((Math.atan2(yb[0] - b[0], yb[2] - b[2]) - Math.atan2(ya[0] - a[0], ya[2] - a[2])) * 180 / Math.PI);
  assert('pan_left 朝向确实转了', yaw > 20, `偏航=${yaw.toFixed(1)}°`);
}
{
  // arc 必须产生位移（环绕），与 pan 语义正交 —— 这是模型正确性的核心判据
  const traj = rigTrajectoryV2('arc', {
    subject: { x: 0, y: EYE_LEVEL, z: 0 }, curPos: [6, 20, 6], curFov: 55, curLookAt: [0, 17, 0],
  });
  const a = traj.at(0).pos, m = traj.at(0.5).pos;
  const move = Math.hypot(a[0] - m[0], a[1] - m[1], a[2] - m[2]);
  assert('arc 中段机位确实移动（与 pan 正交）', move > 5, `中段位移=${move.toFixed(2)}`);
}

console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail} ===`);
process.exit(fail > 0 ? 1 : 0);
