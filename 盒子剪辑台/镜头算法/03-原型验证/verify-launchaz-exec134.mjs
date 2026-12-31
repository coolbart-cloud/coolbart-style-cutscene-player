/**
 * 【第134轮·执行层链路离线验证】
 * 目的：确认「launchAz → buildMacro.azimuth → resolveShotPose → 实际机位」这条真实执行链
 *       在 facing≠0 时给出正确机位，不依赖浏览器采样（采样受默认场景其他镜头干扰）。
 *
 * 这是对 E1 判据的替代：浏览器里实测机位 (-3,-5) 无法归因，
 * 因为页面默认场景有其他镜头叠加 + 无播放态角色实体（hasChar=false）。
 * 执行层是纯函数，可完全离线复现 —— 用它才是可证伪的判据。
 */
import { resolveLaunchAzimuth, invertLaunchAzimuth, resolveShotPose } from '../../js/cinematic-grammar.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (n, c, e) => { c ? (pass++, console.log('  ✓ ' + n)) : (fail++, console.log('  ✗ ' + n + (e ? '  → ' + e : ''))); };
const D = 180 / Math.PI, R = Math.PI / 180;
const nm = (a) => { let x = a; while (x > Math.PI) x -= 2 * Math.PI; while (x <= -Math.PI) x += 2 * Math.PI; return x; };
const fDir = (f) => ({ x: Math.sin(f), z: Math.cos(f) });
const sAng = (a, b) => Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z);

console.log('\n【1】执行链：launchAz → resolveShotPose → 机位 → 相对角');
console.log('  复刻 _snapshotCamFields + camera_cut 分支（resolveShotPose(shotType, subject, null, azimuth, ...)）\n');

const cases = [
  { f: 0, L: 0, label: '正前' },
  { f: 0, L: 90 * R, label: '左侧' },
  { f: 0, L: -90 * R, label: '右侧' },
  { f: 0, L: Math.PI, label: '背后' },
  { f: 90 * R, L: 0, label: '正前(f≠0)' },
  { f: 90 * R, L: 90 * R, label: '左侧(f≠0)' },
  { f: 90 * R, L: -90 * R, label: '右侧(f≠0)' },
  { f: 90 * R, L: Math.PI, label: '背后(f≠0)' },
  { f: 45 * R, L: 90 * R, label: '左侧(f=45)' },
  { f: 135 * R, L: -90 * R, label: '右侧(f=135)' },
  { f: -90 * R, L: Math.PI, label: '背后(f=-90)' },
];
for (const c of cases) {
  // ① 源头换算（_snapshotCamFields 同源）
  const az = resolveLaunchAzimuth(c.f, c.L);
  // ② 执行层真实取景
  const pose = resolveShotPose('MEDIUM', { x: 0, z: 0 }, null, az, null, null, 5, 0);
  // ③ 相机相对主体的水平向量
  const cv = { x: pose.pos[0], z: pose.pos[2] };
  // ④ 与人物正面比较
  const rel = sAng(cv, fDir(c.f));
  const relDeg = rel * D;
  const pass1 = Math.abs(nm(rel - c.L)) < 1e-9;
  ok(`f=${(c.f * D).toFixed(0).padStart(4)}° L=${(c.L * D).toFixed(0).padStart(4)}° ⇒ ${c.label.padEnd(12)} ` +
    `az=${(az * D).toFixed(0).padStart(4)}° 机位=(${cv.x.toFixed(2).padStart(6)},${cv.z.toFixed(2).padStart(6)}) 实测rel=${relDeg.toFixed(1).padStart(6)}°`,
    pass1, pass1 ? '' : `期望 ${(c.L * D).toFixed(1)}°`);
}

console.log('\n【2】零回归：不带 launchAz 时 resolveShotPose 行为不变');
{
  const p1 = resolveShotPose('MEDIUM', { x: 0, z: 0 }, null, 1.234, null, null, 5, 0);
  ok('显式 azimuth 直传（未走联动）', Math.abs(Math.atan2(-p1.pos[0], p1.pos[2]) - nm(1.234)) < 1e-9,
    'az=' + (Math.atan2(-p1.pos[0], p1.pos[2]) * D).toFixed(3) + '°');
  const p2 = resolveShotPose('MEDIUM', { x: 0, z: 0 }, null, null, null, null, 5, 0);
  ok('azimuth=null 走景别默认机位', p2 && Array.isArray(p2.pos) && p2.pos.length === 3);
}

console.log('\n【3】反函数互逆（任意 f, L 组合抽样 500 组）');
{
  let bad = 0, maxErr = 0;
  for (let i = 0; i < 500; i++) {
    const f = (Math.random() * 4 - 2) * Math.PI, L = (Math.random() * 4 - 2) * Math.PI;
    const az = resolveLaunchAzimuth(f, L);
    const back = invertLaunchAzimuth(f, az);
    const err = Math.abs(nm(back - L));
    if (err > 1e-9) { bad++; maxErr = Math.max(maxErr, err); }
  }
  ok('500 组随机往返全部互逆', bad === 0, bad + ' 组失配，最大误差 ' + (maxErr * D).toFixed(6) + '°');
}

console.log('\n【4】符号回归守卫：旧公式 f+L 必须被本判据判为错');
{
  let bad = 0;
  for (const c of cases) {
    const azOld = nm(c.f + c.L);
    const pose = resolveShotPose('MEDIUM', { x: 0, z: 0 }, null, azOld, null, null, 5, 0);
    const rel = sAng({ x: pose.pos[0], z: pose.pos[2] }, fDir(c.f));
    if (Math.abs(nm(rel - c.L)) > 1e-9) bad++;
  }
  ok(`旧公式在 ${cases.length} 组中错 ${bad} 组（f≠0 时必错）`, bad >= 4,
    '错 ' + bad + '/' + cases.length + ' 组；若为 0 说明本判据失去区分力');
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
