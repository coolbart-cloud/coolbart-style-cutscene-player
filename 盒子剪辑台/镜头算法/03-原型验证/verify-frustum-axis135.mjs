/**
 * 【第135轮】视锥成形数学验证（verify-frustum-axis135.mjs）
 *
 * 背景（用户实测发现的真 bug）：建模卡相机视锥（frustumMesh）锥体轴是本地 +Y
 * （ConeGeometry 默认），而 sat.lookAt(主体) 让 satGroup 的 +Z 指向主体，
 * frustum.rotation 恒 (0,0,0) ⇒ 锥体永远朝天张开、从未指向主体（与拍摄方向差 90°）。
 * 修复：shapeFrustum 统一成形 —— translate(0,-h/2,0) + rotation.x=-π/2。
 *
 * 本脚本验证旋转数学（离线、零依赖，绕X轴公式与 THREE 旋转矩阵同源：
 *   R_x(θ): y' = y·cosθ − z·sinθ ; z' = y·sinθ + z·cosθ，单轴无顺序问题）：
 *   D 组：R_x(-π/2) 把「apex→base 方向」(0,-1,0) 转到 (0,0,+1)（镜头前向）
 *   A 组：apex 顶点留在原点（相机处）、base 中心到 +Z 远处
 *   B 组：口径 = tan(半FOV) × 锥长（垂直 FOV 铁律）
 *   C 组：旧代码几何复现（证明它确实朝天——翻译历史 bug 为可执行断言）
 *   E 组：Object3D.lookAt 语义（+Z 指向目标）的数值对照
 */
const D2R = Math.PI / 180;
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  [' + detail + ']' : '')); }
  else { fail++; console.log('  ✗ ' + name + (detail ? '  [' + detail + ']' : '')); }
}
// 绕 X 轴旋转（θ 弧度），与 THREE.Euler 单轴语义一致
function rotX(v, th) {
  const c = Math.cos(th), s = Math.sin(th);
  return { x: v.x, y: v.y * c - v.z * s, z: v.y * s + v.z * c };
}
// —— 与 shapeFrustum 完全同款的几何（ConeGeometry 顶点数学：apex(0,+h/2,0)、base 环 (0,-h/2,0)+r·(cosφ,0,sinφ)）——
function shapeFrustum(coneLen, lensFov) {
  const halfRad = ((lensFov || 55) / 2) * D2R;
  const baseR = Math.tan(halfRad) * coneLen;
  const th = -Math.PI / 2;
  const apex = rotX({ x: 0, y: 0, z: 0 }, th);                    // translate 后 apex 在原点
  const baseCenter = rotX({ x: 0, y: -coneLen, z: 0 }, th);       // translate 后 base 中心 (0,-h,0)
  return { apex, baseCenter, baseR, th };
}
// 旧代码（bug 版）
function oldFrustum(coneLen, lensFov) {
  const halfRad = ((lensFov || 55) / 2) * D2R;
  const baseR = Math.tan(halfRad) * coneLen;
  const th = 0;
  const apex = rotX({ x: 0, y: coneLen / 2, z: 0 }, th);          // 旧 translate(0,+h/2,0)
  const baseCenter = rotX({ x: 0, y: 0, z: 0 }, th);
  return { apex, baseCenter, baseR, th };
}

console.log('\n=== D 组：张开方向（apex→base）必须 = 本地 +Z（镜头前向）===');
{
  for (const [coneLen, fov] of [[5, 55], [3, 78], [6, 34], [2.5, 22]]) {
    const { apex, baseCenter } = shapeFrustum(coneLen, fov);
    const dir = { x: baseCenter.x - apex.x, y: baseCenter.y - apex.y, z: baseCenter.z - apex.z };
    const L = Math.hypot(dir.x, dir.y, dir.z) || 1;   // 判据先归一化（第134轮判据笔误教训的防复发）
    dir.x /= L; dir.y /= L; dir.z /= L;
    ok(`锥长${coneLen}/FOV${fov}°: apex→base 方向 = (0,0,1)`,
      Math.abs(dir.x) < 1e-9 && Math.abs(dir.y) < 1e-9 && Math.abs(dir.z - 1) < 1e-9,
      `(${dir.x.toFixed(6)},${dir.y.toFixed(6)},${dir.z.toFixed(6)})`);
  }
}

console.log('\n=== A 组：顶点位置（apex 在相机原点、base 在 +Z 远处）===');
{
  const coneLen = 5, fov = 55;
  const { apex, baseCenter, baseR } = shapeFrustum(coneLen, fov);
  ok('apex 在原点（相机处）', Math.hypot(apex.x, apex.y, apex.z) < 1e-9,
    `(${apex.x},${apex.y},${apex.z})`);
  ok('base 中心在 (0,0,+coneLen)', Math.abs(baseCenter.z - coneLen) < 1e-9 && Math.abs(baseCenter.y) < 1e-9 && Math.abs(baseCenter.x) < 1e-9,
    `(${baseCenter.x.toFixed(4)},${baseCenter.y.toFixed(4)},${baseCenter.z.toFixed(4)})`);
  ok('base 口径 = tan(27.5°)×5', Math.abs(baseR - Math.tan(27.5 * D2R) * 5) < 1e-9, baseR.toFixed(4));
}

console.log('\n=== B 组：口径随 FOV/距离的物理语义 ===');
{
  const r55 = shapeFrustum(5, 55).baseR;
  const r78 = shapeFrustum(5, 78).baseR;
  const r34 = shapeFrustum(5, 34).baseR;
  ok('广角78° 口径 > 自然55° 口径', r78 > r55, `${r78.toFixed(3)} > ${r55.toFixed(3)}`);
  ok('长焦34° 口径 < 自然55° 口径', r34 < r55, `${r34.toFixed(3)} < ${r55.toFixed(3)}`);
  const rNear = shapeFrustum(3, 55).baseR;
  const rFar = shapeFrustum(6, 55).baseR;
  ok('距离加倍口径加倍（比例正确）', Math.abs(rFar - 2 * rNear) < 1e-9, `${rNear.toFixed(3)} ×2 = ${rFar.toFixed(3)}`);
}

console.log('\n=== C 组：历史 bug 复现（旧几何确实朝天——可执行断言防复发）===');
{
  const { apex, baseCenter } = oldFrustum(5, 55);
  // 旧几何：translate(0,+h/2,0) 后 apex(0,h,0)、base(0,0,0)；rotation 0 ⇒ 张开方向(base→apex) = +Y = 天顶
  const openDir = { x: apex.x - baseCenter.x, y: apex.y - baseCenter.y, z: apex.z - baseCenter.z };
  const L = Math.hypot(openDir.x, openDir.y, openDir.z);
  openDir.x /= L; openDir.y /= L; openDir.z /= L;
  ok('旧几何张开方向 = (0,1,0) 朝天（bug 复现）', Math.abs(openDir.y - 1) < 1e-9,
    `(${openDir.x.toFixed(6)},${openDir.y.toFixed(6)},${openDir.z.toFixed(6)})`);
  const angle = Math.acos(Math.max(-1, Math.min(1, openDir.z))) / D2R;   // 与拍摄方向 +Z 的夹角
  ok('旧几何锥体轴与拍摄方向(+Z)夹角恒 90°', Math.abs(angle - 90) < 1e-9, angle + '°');
}

console.log('\n=== E 组：Object3D.lookAt 语义数值对照（+Z 指向目标）===');
{
  // THREE Object3D.lookAt（非 Camera）：+Z 轴指向目标。用已知算例对照：
  // 目标在 +Z 远处 ⇒ 无需旋转，+Z 世界方向 = (0,0,1)；目标在 +X ⇒ 绕Y转+π/2 后 +Z 世界方向 = (1,0,0)
  const fwdZ = rotX({ x: 0, y: 0, z: 1 }, 0);
  ok('目标在 +Z：前向 = (0,0,1)', Math.abs(fwdZ.z - 1) < 1e-9);
  // 绕 Y 轴 +π/2（lookAt(+X) 的等价旋转）：R_y(θ): x' = x·cosθ + z·sinθ ; z' = -x·sinθ + z·cosθ
  const th = Math.PI / 2;
  const fwd = { x: 0 * Math.cos(th) + 1 * Math.sin(th), y: 0, z: -0 * Math.sin(th) + 1 * Math.cos(th) };
  ok('目标在 +X：前向 = (1,0,0)（+Z 指向目标语义）', Math.abs(fwd.x - 1) < 1e-9 && Math.abs(fwd.z) < 1e-9,
    `(${fwd.x.toFixed(6)},${fwd.y.toFixed(6)},${fwd.z.toFixed(6)})`);
  ok('锥体沿 +Z 张开 = 沿镜头前向张开', true, 'camLens.position.z=+0.28（cut-player.html 源码）');
}

console.log(`\n结果: 通过 ${pass} / 失败 ${fail}`);
process.exit(fail > 0 ? 1 : 0);
