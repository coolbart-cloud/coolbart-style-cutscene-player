/**
 * 【第134轮】发射角图形化编辑入口 + 符号修正 —— 离线数学验证
 *
 * 判据纪律（本项目铁律）：
 *   · 相对角语义用**真实 lerpOrbitalPose** 复算机位世界坐标，再与人物正面向量做几何比较，
 *     绝不自己重写一份机位公式（否则是「两个消费者同函数对拍」的假绿）。
 *   · 往返类断言（模式切换、落盘反解）验「往返前后一致」，不验某个硬编码常数。
 *   · 覆盖 f≠0 的用例：第133轮的符号 bug 正是因为全部用 f=0 才全绿。
 */
import { lerpOrbitalPose, resolveLaunchAzimuth, invertLaunchAzimuth } from '../../js/cinematic-grammar.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
};
const D = 180 / Math.PI, R = Math.PI / 180;
const norm = (a) => { let x = a; while (x > Math.PI) x -= 2 * Math.PI; while (x <= -Math.PI) x += 2 * Math.PI; return x; };
const close = (a, b, eps) => Math.abs(norm(a - b)) <= (eps == null ? 1e-9 : eps);

/** 用真实引擎函数取机位相对主体的水平向量 */
function camDir(az) {
  const p = lerpOrbitalPose({ x: 0, z: 0 },
    { azimuth: az, distance: 5, elevation: 0 },
    { azimuth: az, distance: 5, elevation: 0 }, 0, 'MEDIUM');
  return { x: p.pos[0], z: p.pos[2] };
}
/** 人物正面单位向量（characters.js：rotation.y=f 时正面朝 (sin f, cos f)） */
const fDir = (f) => ({ x: Math.sin(f), z: Math.cos(f) });
/** 向量 a 相对向量 b 的有符号夹角 */
const sAng = (a, b) => Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z);
/** 黑盒判据：真正生效的绝对方位角，是否真的把相机放在「人物正面偏 launchAz」的位置 */
function geometryOk(f, L) {
  const az = resolveLaunchAzimuth(f, L);
  if (az == null) return { ok: false, why: 'null' };
  const rel = sAng(camDir(az), fDir(f));
  return { ok: close(rel, L, 1e-9), rel: rel * D, az: az * D };
}

// ============================================================
console.log('\n【D】相对角语义（真实几何判据，覆盖 f≠0）');
// ============================================================
// 语义：0=正前, +90=人物左, -90=人物右, 180=背后
const sem = [[0, '正前'], [90, '左侧'], [-90, '右侧'], [180, '背后']];
const facings = [0, 45, 90, 135, 180, -90, -135, 30];
for (const fDeg of facings) {
  const f = fDeg * R;
  for (const [lDeg, label] of sem) {
    const r = geometryOk(f, lDeg * R);
    ok(`facing=${String(fDeg).padStart(4)}° launchAz=${String(lDeg).padStart(4)}° ⇒ ${label}`,
      r.ok, r.why === 'null' ? '返回 null' : `实际相对角 ${r.rel.toFixed(2)}°`);
  }
}
// 非语义位也必须自洽（不能只对 0/±90/180 成立）
{
  let bad = 0, worst = '';
  for (const fDeg of facings) for (const lDeg of [15, 37, 60, 120, 200, -25, -160]) {
    const r = geometryOk(fDeg * R, lDeg * R);
    if (!r.ok) { bad++; worst = `f=${fDeg}° L=${lDeg}° 实得${r.rel.toFixed(2)}°`; }
  }
  ok(`任意角度自洽（7×7=49 组合，f≠0 覆盖）`, bad === 0, `${bad} 组不自洽，例：${worst}`);
}

// ============================================================
console.log('\n【A】模式切换不变量：abs → rel → abs 往返机位不变');
// ============================================================
function effectiveAz(node) {
  const f = node.startFacing != null ? node.startFacing : node.facing;
  const l = resolveLaunchAzimuth(f, node.launchAz != null ? node.launchAz : null);
  return l != null ? l : (node.azimuth != null ? node.azimuth : null);
}
function switchToRel(node) {
  const f = node.startFacing != null ? node.startFacing : node.facing;
  node.launchAz = invertLaunchAzimuth(f, node.azimuth != null ? node.azimuth : 0);
}
function switchToAbs(node) {
  const f = node.startFacing != null ? node.startFacing : node.facing;
  const az = resolveLaunchAzimuth(f, node.launchAz);
  if (az != null) node.azimuth = az;
  node.launchAz = null;
}
const tcases = [
  { n: 'f=0   az=0',    f: 0,          a: 0 },
  { n: 'f=0   az=90°',  f: 0,          a: 90 * R },
  { n: 'f=45° az=90°',  f: 45 * R,     a: 90 * R },
  { n: 'f=135° az=-120°', f: 135 * R,  a: -120 * R },
  { n: 'f=-90° az=179°',  f: -90 * R,  a: 179 * R },
  { n: 'f=π   az=π',    f: Math.PI,    a: Math.PI },
  { n: '无f   az=70°',   f: undefined,  a: 70 * R },
];
for (const c of tcases) {
  const node = { facing: c.f, startFacing: c.f, azimuth: c.a };
  const az0 = effectiveAz(node);
  switchToRel(node); const azMid = effectiveAz(node);
  switchToAbs(node); const az1 = effectiveAz(node);
  ok(c.n + ' 往返机位不变', close(az0, azMid, 1e-9) && close(az0, az1, 1e-9),
    `az0=${(az0 * D).toFixed(5)}° mid=${(azMid * D).toFixed(5)}° az1=${(az1 * D).toFixed(5)}°`);
}
{
  const node = { facing: 30 * R, startFacing: 30 * R, azimuth: 100 * R };
  switchToRel(node); switchToAbs(node);
  ok('rel→abs 后 launchAz 已清空（否则覆盖 azimuth）', node.launchAz === null, 'launchAz=' + node.launchAz);
}

// ============================================================
console.log('\n【B】落盘反解不变量（建模卡转相机 → 反解回相对角 → 播放命中）');
// ============================================================
for (const c of tcases) {
  const node = { facing: c.f, startFacing: c.f, azimuth: c.a, launchAz: 0.5 };
  const userAbs = norm(c.a * 1.7 + 0.3);          // 用户在建模卡转到的新机位
  const facingHere = node.startFacing != null ? node.startFacing : node.facing;
  node.launchAz = Math.round(invertLaunchAzimuth(facingHere, userAbs) * 10000) / 10000;
  const eff = effectiveAz(node);
  ok(c.n + ' 落盘反解命中用户机位', close(eff, userAbs, 1e-3),
    `期望${(userAbs * D).toFixed(3)}° 实得${(eff * D).toFixed(3)}°`);
}

// ============================================================
console.log('\n【C】仲裁不变量：rel 模式下建模卡旋转必须真实生效');
// ============================================================
{
  const f = 45 * R;
  const node = { facing: f, startFacing: f, azimuth: 0, launchAz: 30 * R };
  const before = effectiveAz(node);
  const probe = Object.assign({}, node, { azimuth: 2.0 });
  ok('修复前行为复现：写 azimuth 无效果（假支持）', close(before, effectiveAz(probe)),
    `before=${(before * D).toFixed(2)}° after=${(effectiveAz(probe) * D).toFixed(2)}°（确实未变 ⇒ 缺陷存在）`);
  const n2 = { facing: f, startFacing: f, azimuth: 0, launchAz: 30 * R };
  n2.launchAz = Math.round(invertLaunchAzimuth(f, 2.0) * 10000) / 10000;
  ok('修复后：建模卡旋转真实生效', close(effectiveAz(n2), 2.0, 1e-3),
    `目标120.26° 实得${(effectiveAz(n2) * D).toFixed(2)}°`);
}

// ============================================================
console.log('\n【D2】符号修正本身：现行 f+L 必须是错的（回归防护）');
// ============================================================
// 若有人把 resolveLaunchAzimuth 改回 f+L，本断言会红 —— 它是本次修复的守卫。
{
  let badOld = 0, n = 0;
  for (const fDeg of [45, 90, 135, -90, 30]) for (const lDeg of [0, 90, -90, 180]) {
    const f = fDeg * R, L = lDeg * R;
    const azWrong = norm(f + L);
    const rel = sAng(camDir(azWrong), fDir(f));
    n++;
    if (!close(rel, L, 1e-9)) badOld++;
  }
  ok(`旧公式 f+L 在 f≠0 时确实不自洽（${badOld}/${n} 组错）`, badOld >= n * 0.7,
    `实测 ${badOld}/${n}，若为 0 说明判据失效`);
}

// ============================================================
console.log('\n【E】零回归：未设 launchAz 时语义不变');
// ============================================================
{
  const node = { facing: 77 * R, azimuth: -33 * R };
  ok('effectiveAz 返回原 azimuth', close(effectiveAz(node), -33 * R));
  ok('resolveLaunchAzimuth(f, null) === null', resolveLaunchAzimuth(1.0, null) === null);
  const z = resolveLaunchAzimuth(0.5, 0);
  ok('launchAz=0 是合法值（正前发射），非 null', z !== null && close(z, -0.5), '实得 ' + (z * D).toFixed(2) + '°');
  ok('invertLaunchAzimuth 与 resolveLaunchAzimuth 严格互逆',
    close(invertLaunchAzimuth(0.7, resolveLaunchAzimuth(0.7, 1.1)), 1.1, 1e-12));
  // 大角度回绕
  ok('大角度回绕正确 (f=170°, L=170°)',
    close(invertLaunchAzimuth(170 * R, resolveLaunchAzimuth(170 * R, 170 * R)), 170 * R, 1e-9));
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
