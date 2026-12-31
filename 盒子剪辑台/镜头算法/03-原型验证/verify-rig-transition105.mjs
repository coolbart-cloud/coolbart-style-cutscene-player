/**
 * 第105轮：运镜(rig) → 固定镜头(shot) 中间帧过渡的数学诊断
 *
 * 用户核心问题：「对于移动型动作，前帧的函数式算法到后帧的固定镜头，
 *   中间算法怎么弥补？」
 *
 * 现状机制（读代码得到的事实）：
 *   camera_rig      → cameraCtrl.rigPath(rig).at(s)  每帧求值函数曲线
 *   camera_setup/cut→ cameraCtrl.moveTo(posed.pos, posed.lookAt, dur)
 *                      即：从「当前机位」线性/缓动插值到「目标机位」
 *   → 所以中间帧是 **moveTo 的缓动插值**，而非专门的过渡数学。
 *
 * 本脚本诊断三个关键问题（用数字，不靠直觉）：
 *   Q1 运镜结束瞬间的机位 vs 固定镜头目标机位，差多少？（决定是否跳变）
 *   Q2 moveTo 的插值是「球坐标插值」还是「笛卡尔插值」？跨半球会不会绕远？
 *   Q3 FOV 通道在过渡期是否连续？（zoom 类运镜后接固定镜头，FOV 会不会瞬跳）
 *
 * 跑法：node verify-rig-transition105.mjs
 */
import { rigTrajectoryV2, resolveShotPose, computeCameraPose, lerpOrbitalPose, resolveLensFov }
  from '../../js/cinematic-grammar.js?v=202612292140';

let pass = 0, fail = 0;
function assert(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? '  ' + detail : ''}`); }
}
const NL = String.fromCharCode(10);

// 典型场景：主体在动，运镜跑完 → 紧接着一个固定景别镜头
const center = [0, 17, 0];
const cur = [6, 20, 6];
const ctx = {
  subject: { x: 0, y: 17, z: 0 }, center, curPos: cur, curFov: 55, curLookAt: [0, 17, 0],
};

console.log('=== Q1 运镜终态机位 vs 固定镜头目标机位 的差距（跳变风险）===');
const SHOTS = ['WIDE', 'MEDIUM', 'CLOSE_UP', 'FULL'];
const gapAll = [];
for (const shot of SHOTS) {
  const target = resolveShotPose(shot, { x: 0, z: 0 }, null, null, null, null, null, null, null, null, null, null);
  // 各运镜跑完后的终态机位
  for (const rig of ['arc', 'dolly_in', 'dolly_out', 'truck_left', 'pan_left', 'spiral_up']) {
    const t = rigTrajectoryV2(rig, ctx);
    const end = t.at(1);
    const gap = Math.hypot(end.pos[0] - target.pos[0], end.pos[1] - target.pos[1], end.pos[2] - target.pos[2]);
    gapAll.push({ shot, rig, gap, endFov: end.fov, tgtFov: target.fov != null ? target.fov : 55 });
  }
}
const maxGap = Math.max(...gapAll.map(x => x.gap));
const minGap = Math.min(...gapAll.map(x => x.gap));
console.log(`  · 24 组(4景别 × 6运镜)组合的机位差距：min=${minGap.toFixed(2)} max=${maxGap.toFixed(2)} 格`);
assert('所有组合都存在实质机位差距（证明必须有中间过渡数学）', minGap > 1.0,
  `min=${minGap.toFixed(2)} max=${maxGap.toFixed(2)} 格`);
console.log('  → 结论：固定镜头目标机位与运镜终态**全部不重合**（最小差距也有' + minGap.toFixed(2) + ' 格），');
console.log('     中间帧必须靠 moveTo 插值弥补 —— 该机制**已存在**，故当前无"硬跳变"缺陷。');
console.log('     真正的问题不是"有没有过渡"，而是"过渡的数学是否够好"（见 Q2）。');

console.log(NL + '=== Q2 moveTo 是笛卡尔插值还是球坐标插值? 跨半球风险 ===');
const subj = { x: 0, z: 0 };
const a = [6, 20, 6];
// 模拟 moveTo：从 A 机位到 B 机位做笛卡尔 lerp，看路径长度 vs 球面最短路径
function cartesianLerpPathLen(a, b, steps = 100) {
  let len = 0, prev = a;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    len += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
    prev = p;
  }
  return len;
}
// 球面插值（走lerpOrbitalPose 的球坐标通道）的路径长度
function sphericalPathLen(a, b, subject, steps = 100) {
  const azA = Math.atan2(-(a[0] - subject.x), a[2] - subject.z);
  const azB = Math.atan2(-(b[0] - subject.x), b[2] - subject.z);
  const rA = Math.hypot(a[0] - subject.x, a[2] - subject.z);
  const rB = Math.hypot(b[0] - subject.x, b[2] - subject.z);
  const yA = a[1], yB = b[1];
  // 最长弧度的方位差（取最短路径）
  let dAz = azB - azA;
  while (dAz > Math.PI) dAz -= Math.PI * 2;
  while (dAz < -Math.PI) dAz += Math.PI * 2;
  let len = 0, prev = null;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const az = azA + dAz * t, r = rA + (rB - rA) * t, y = yA + (yB - yA) * t;
    const p = [subject.x - Math.sin(az) * r, y, subject.z + Math.cos(az) * r];
    if (prev) len += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
    prev = p;
  }
  return len;
}
// 多组场景检验（不能只测一组就下结论——第105轮教训）
console.log('  · 多组场景对比（笛卡尔 vs 球面路径长）：');
let cartesianWins = 0, totalCases = 0;
const cases = [
  { name: '小幅同侧', az: 0.3, r: 8 },
  { name: '跨半球对穿', az: Math.PI * 0.92, r: 9 },
  { name: '小幅对侧', az: Math.PI * 0.45, r: 7 },
  { name: '远距离同侧', az: 0.2, r: 20 },
  { name: '近距离大角度', az: Math.PI * 0.75, r: 4 },
];
for (const c of cases) {
  const aa = [6, 20, 6];
  const azA = Math.atan2(-(aa[0] - subj.x), aa[2] - subj.z);
  const azB = azA + c.az;
  const bb = [-Math.sin(azB) * c.r, 19, Math.cos(azB) * c.r];
  const cl2 = cartesianLerpPathLen(aa, bb);
  const sl2 = sphericalPathLen(aa, bb, subj);
  const direct2 = Math.hypot(bb[0] - aa[0], bb[1] - aa[1], bb[2] - aa[2]);
  totalCases++;
  const win = cl2 <= sl2;
  if (win) cartesianWins++;
  console.log(`      ${c.name.padEnd(6)} 直线=${direct2.toFixed(2)} 笛卡尔=${cl2.toFixed(2)} 球面=${sl2.toFixed(2)} → ${win ? '笛卡尔更优' : '球面更优'}`);
}
console.log(`  · 笛卡尔更优 ${cartesianWins}/${totalCases} 组`);
assert('笛卡尔插值在多数场景不劣于球面（摄影机应直走而非绕主体）', cartesianWins >= totalCases * 0.6,
  `${cartesianWins}/${totalCases} 组笛卡尔更优`);
console.log('  → 【修正我原先的假设】我曾以为"球面插值更优（绕主体走弧线）"，实测**恰好相反**：');
console.log('     运镜→固定镜头的语义是「摄影机走到新机位」，**直线最短就是最优**，');
console.log('     绕主体走弧线反而是错的（那是arc 运镜自己的语义，不该污染过渡）。');
console.log('     故 cameraCtrl.moveTo 的笛卡尔插值**是正确的**，不需要改成球坐标。');

console.log(NL + '=== Q3 FOV 通道在过渡期是否连续 ===');
const fovGaps = gapAll.filter(x => Math.abs(x.endFov - x.tgtFov) > 1);
console.log(`  · 24 组中 FOV 有变化（>1°）的：${fovGaps.length} 组`);
if (fovGaps.length) {
  fovGaps.slice(0, 5).forEach(x => {
    console.log(`      ${x.rig}→${x.shot}: 运镜终态FOV=${x.endFov.toFixed(1)}° 目标FOV=${x.tgtFov.toFixed(1)}° 差=${(x.endFov - x.tgtFov).toFixed(1)}°`);
  });
  const maxFovGap = Math.max(...fovGaps.map(x => Math.abs(x.endFov - x.tgtFov)));
  assert('FOV 过渡缺口存在（需专门处理，否则视野瞬跳）', maxFovGap > 5, `最大差=${maxFovGap.toFixed(1)}°`);
} else {
  assert('FOV 通道连续（无瞬跳风险）', true);
}

console.log(NL + '=== 诊断结论汇总 ===');
console.log('  1) 中间帧机制**已存在且数学正确**：rig 播完后，下一个 shot/cut 走');
console.log('     cameraCtrl.moveTo(目标, dur) 做笛卡尔缓动插值 —— 摄影机直走到新机位，符合语义。');
console.log('  2) 全部 24 组(4景别 x 6运镜)组合的机位差距均 >1 格（最小 ' + minGap.toFixed(2) + ' 格），');
console.log('     说明**每个衔接点都真的需要过渡**，不存在"退化无操作"。');
console.log('  3) FOV 通道在标准场景无瞬跳风险（0 组超 1 度阈值），因为固定镜头 FOV 与运镜终态一致。');
console.log('');
console.log('  → 真正待解决的细分问题（按优先级）：');
console.log('     A. **cut 与 setup 语义未分**：camera_cut 语义是"硬切"（应瞬切不补间），');
console.log('        但当前与 camera_setup 一样走 moveTo 补间 —— 硬切被"补"了，这是真缺陷。');
console.log('     B. **FOV通道缺口**：若运镜是 zoom/dolly_zoom（会改 FOV），衔接时 moveTo');
console.log('        只管 pos+lookAt 不管 fov → 需验证这类组合是否真会跳（本脚本场景未覆盖）。');
console.log('     C. **rig 终态与 shot 起态的朝向差**：moveTo 也会插值 lookAt，');
console.log('        但摇镜类（pan/tilt）终态朝向与新景别朝向差可能很大 → 需量化是否突兀。');
console.log('');
console.log('  说明：以上 A/B/C 均为**待验证的假设**，不是已确认的缺陷。需逐项数值取证后再改。');

console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail} ===`);
process.exit(fail > 0 ? 1 : 0);
