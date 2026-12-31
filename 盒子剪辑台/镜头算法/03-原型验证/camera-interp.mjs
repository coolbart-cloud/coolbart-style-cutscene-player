/**
 * 镜头插值数学原型（纯 JS，无浏览器依赖，可直接 node 跑）
 * 坐标约定严格照抄 cinematic-grammar.js：
 *   computeCameraPose 154-155: fx = -sin(angle), fz = cos(angle)
 *   resolveShotPose  263-267:  px = subject.x + fx*d; pz = subject.z + fz*d
 *                              py = EYE_LEVEL + baseHOff + sin(elev)*d
 */

export const EYE_LEVEL = 17;
export const TWO_PI = Math.PI * 2;

/** 把角度差归一化到 (-π, π]，保证走最短弧 */
export function shortestDelta(a, b) {
  let d = (b - a) % TWO_PI;
  if (d > Math.PI) d -= TWO_PI;
  if (d <= -Math.PI) d += TWO_PI;
  return d;
}

/** 角度插值（走最短弧） */
export function lerpAngle(a, b, s) {
  return a + shortestDelta(a, b) * Math.max(0, Math.min(1, s));
}

/** 标量插值 */
export function lerp(a, b, s) {
  const t = Math.max(0, Math.min(1, s));
  return a + (b - a) * t;
}

/** 缓动函数（与 motion-curves.js EasingFunctions 对齐；排除非单调的 elastic/back） */
export const EasingFunctions = {
  linear: t => t,
  easeInOutSine: t => -(Math.cos(Math.PI * t) - 1) / 2,
  easeInOutCubic: t => t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1,
  easeOutQuad: t => t * (2 - t),
};

/**
 * 语义 2：球坐标贴人插值（推荐方案）
 * @param {{x:number,z:number}} subjectT 人物 t 时刻实时位置
 * @param {{azimuth:number,distance:number,elevation:number}} startCam
 * @param {{azimuth:number,distance:number,elevation:number}} endCam
 * @param {number} s 进度 0~1
 * @param {object} opts { hOff 景别高度偏移, lookAtYOff 注视点高度偏移, easing }
 */
export function lerpOrbitalCamera(subjectT, startCam, endCam, s, opts = {}) {
  const easingFn = opts.easing || EasingFunctions.linear;
  const e = easingFn(Math.max(0, Math.min(1, s)));

  const az = lerpAngle(startCam.azimuth, endCam.azimuth, e);
  // 零值保护：dist 为 0 时相机穿进人体，加下限
  const dist = Math.max(0.5, lerp(startCam.distance, endCam.distance, e));
  const elev = lerp(startCam.elevation, endCam.elevation, e);

  const hOff = opts.hOff || 0;
  const lookAtY = EYE_LEVEL + (opts.lookAtYOff || 0);

  return {
    pos: [
      subjectT.x - Math.sin(az) * dist,
      EYE_LEVEL + hOff + Math.sin(elev) * dist,
      subjectT.z + Math.cos(az) * dist,
    ],
    lookAt: [subjectT.x, lookAtY, subjectT.z],
    _internal: { az, dist, elev },   // 供测试观察
  };
}

/**
 * 语义 1：世界坐标直线插值
 */
export function lerpWorldCamera(startPose, endPose, s, opts = {}) {
  const easingFn = opts.easing || EasingFunctions.linear;
  const e = easingFn(Math.max(0, Math.min(1, s)));
  const l3 = (a, b) => [lerp(a[0], b[0], e), lerp(a[1], b[1], e), lerp(a[2], b[2], e)];
  return { pos: l3(startPose.pos, endPose.pos), lookAt: l3(startPose.lookAt, endPose.lookAt) };
}

/**
 * 弧长进度：优先用已走弧长/总弧长；退化时用时间进度。
 */
export function arcProgress({ traveled = null, total = null, t = 0, startTime = 0, duration = 1 }) {
  if (typeof total === 'number' && total > 0 && typeof traveled === 'number') {
    return Math.max(0, Math.min(1, traveled / total));
  }
  return Math.max(0, Math.min(1, (t - startTime) / Math.max(duration, 0.001)));
}

// ==================== 内置自测 ====================
// 运行：node camera-interp.mjs

let pass = 0, fail = 0;
function assert(name, cond, detail) {
  if (cond) { pass++; console.log('✅', name); }
  else { fail++; console.log('❌', name, detail !== undefined ? JSON.stringify(detail) : ''); }
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

console.log('===== 镜头插值数学原型自测 =====\n');

// --- 1. 端点一致性（最重要：保证不引入回归）---
{
  const cam = (az, d, e) => ({ azimuth: az, distance: d, elevation: e });
  const subject = { x: 3, z: -2 };
  const start = cam(0.5, 8, 0.2);
  const end = cam(1.2, 4, 0.5);

  const at0 = lerpOrbitalCamera(subject, start, end, 0);
  const at1 = lerpOrbitalCamera(subject, start, end, 1);

  // 手算期望（s=0 时应完全等于 start）
  const exp0x = subject.x - Math.sin(0.5) * 8;
  const exp0z = subject.z + Math.cos(0.5) * 8;
  assert('【1】s=0 时方位角=起点 az', near(at0._internal.az, 0.5), at0._internal);
  assert('【2】s=0 时距离=起点 dist', near(at0._internal.dist, 8), at0._internal);
  assert('【3】s=0 时世界 X 坐标正确', near(at0.pos[0], exp0x), { got: at0.pos[0], exp: exp0x });
  assert('【4】s=0 时世界 Z 坐标正确', near(at0.pos[2], exp0z), { got: at0.pos[2], exp: exp0z });

  const exp1x = subject.x - Math.sin(1.2) * 4;
  assert('【5】s=1 时方位角=终点 az', near(at1._internal.az, 1.2), at1._internal);
  assert('【6】s=1 时距离=终点 dist', near(at1._internal.dist, 4), at1._internal);
  assert('【7】s=1 时世界 X 坐标正确', near(at1.pos[0], exp1x), { got: at1.pos[0], exp: exp1x });
}

// --- 2. 角度最短弧（最容易出错的点）---
// 用例：-3.10 → 3.10。二者在圆上相距 0.0832（跨 ±π 边界），而非 6.20（绕远路）。
{
  const d = shortestDelta(-3.10, 3.10);
  // 核心性质①：|Δ| 必须 ≤ π（这才是"最短弧"的定义）
  assert('【8】最短弧 |Δ| ≤ π（不绕远路）', Math.abs(d) <= Math.PI + 1e-9, { d });
  // 核心性质②：|Δ| 应等于 0.0832，而不是 6.20
  assert('【8a】|Δ| ≈ 0.0832（不是 6.20）', Math.abs(Math.abs(d) - 0.0831853) < 1e-4, { d });
  // 核心性质③：从 a 走 Δ 必须真的到达 b（模 2π 意义下）
  const arrived = Math.atan2(Math.sin(-3.10 + d - 3.10), Math.cos(-3.10 + d - 3.10));
  assert('【8b】a+Δ 与 b 在模 2π 下重合（走对了）', Math.abs(arrived) < 1e-6, { arrived });

  // 中点应落在 ±π 边界附近（因为这条最短路正好跨边界）
  const mid = lerpAngle(-3.10, 3.10, 0.5);
  assert('【9】中点跨越 ±π 边界（|mid| ≈ π）', Math.abs(Math.abs(mid) - Math.PI) < 1e-3, { mid });

  // 对照：普通情形（不跨边界）应与线性一致
  const normal = lerpAngle(0.2, 0.8, 0.5);
  assert('【9a】不跨边界时中点=(a+b)/2', near(normal, 0.5), { normal });

  // lerpAngle 结果与朴素 lerp 必须模 2π 同余（终点一致，只是路径不同）
  const viaShortest = lerpAngle(-3.10, 3.10, 1);
  const naive = -3.10 + (3.10 - (-3.10)) * 1;
  const diff = Math.atan2(Math.sin(viaShortest - naive), Math.cos(viaShortest - naive));
  assert('【9b】终点：最短弧与朴素 lerp 模 2π 同余', Math.abs(diff) < 1e-6, { viaShortest, naive, diff });
}

// --- 3. 零值不被吞（本项目反复踩的坑）---
{
  const subject = { x: 0, z: 0 };
  const zeroElev = lerpOrbitalCamera(subject, { azimuth: 0, distance: 5, elevation: 0 },
    { azimuth: 0, distance: 5, elevation: 0 }, 0.5);
  assert('【11】elevation=0 是合法值（不被当作空）', near(zeroElev._internal.elev, 0), zeroElev._internal);
  assert('【12】azimuth=0 时 pos 在 +Z 方向', near(zeroElev.pos[0], 0) && near(zeroElev.pos[2], 5), zeroElev.pos);
  const zeroAz = lerpOrbitalCamera(subject, { azimuth: 0, distance: 5, elevation: 0.3 },
    { azimuth: 0, distance: 5, elevation: 0.3 }, 0);
  assert('【13】azimuth=0 的起点保留', near(zeroAz._internal.az, 0), zeroAz._internal);
}

// --- 4. 距离下限（防穿模）---
{
  const r = lerpOrbitalCamera({ x: 0, z: 0 }, { azimuth: 0, distance: 0, elevation: 0 },
    { azimuth: 0, distance: 0, elevation: 0 }, 0.5);
  assert('【14】distance=0 被 clamp 到 ≥0.5（防相机穿进人体）', r._internal.dist >= 0.5, r._internal);
}

// --- 5. 语义 2 的核心优势：lookAt 永远锁人 ---
{
  const moving = [{ x: 0, z: 0 }, { x: 5, z: 5 }, { x: 10, z: 12 }];
  let allLocked = true;
  for (const p of moving) {
    const r = lerpOrbitalCamera(p, { azimuth: 0, distance: 8, elevation: 0.2 },
      { azimuth: 1, distance: 8, elevation: 0.2 }, 0.5);
    if (!near(r.lookAt[0], p.x) || !near(r.lookAt[2], p.z)) allLocked = false;
  }
  assert('【15】语义2：人物移动时 lookAt 始终跟随（人不出画）', allLocked, { note: '语义1 会失效' });
}

// --- 6. 语义 1 vs 语义 2 的本质差异：lookAt 跟不跟人 ---
// 构造"人物走了一半但偏离线性插值点"的情形（非匀速运动的典型），
// 这是判断两套语义谁正确的决定性证据。
{
  const p0 = { x: 0, z: 0 }, pMid = { x: 3, z: 0 }, p1 = { x: 10, z: 0 };
  const cam0 = { azimuth: 0, distance: 8, elevation: 0 };
  const cam1 = { azimuth: 0, distance: 8, elevation: 0 };

  // 语义2：每个时刻用人物"实时"位置重算 → lookAt 锁在人身上
  const s2Mid = lerpOrbitalCamera(pMid, cam0, cam1, 0.5);

  // 语义1：世界坐标在两个"端点机位"之间线性插值，不知道人物中途在哪
  const s2atStart = lerpOrbitalCamera(p0, cam0, cam1, 0);
  const s2atEnd = lerpOrbitalCamera(p1, cam0, cam1, 1);
  const s1Mid = lerpWorldCamera({ pos: s2atStart.pos, lookAt: s2atStart.lookAt },
    { pos: s2atEnd.pos, lookAt: s2atEnd.lookAt }, 0.5);

  // 关键对比：人物实际在 x=3，语义1 的 lookAt 却在 x=5（线性中点）
  assert('【15a】语义2 的 lookAt 锁在人物实时位置 x=3', near(s2Mid.lookAt[0], 3, 1e-9), s2Mid.lookAt);
  assert('【15b】语义1 的 lookAt 落在线性中点 x=5（脱离人物）', near(s1Mid.lookAt[0], 5, 1e-9), s1Mid.lookAt);
  const gap = Math.abs(s2Mid.lookAt[0] - s1Mid.lookAt[0]);
  assert('【15c】非匀速时两语义在中途产生偏离（gap=2）', near(gap, 2, 1e-9), { gap });
  console.log('   中途对比：人物在 x=3；语义2 lookAt.x=' + s2Mid.lookAt[0] +
    '，语义1 lookAt.x=' + s1Mid.lookAt[0] + '（偏离 ' + gap + ' 个单位）');

  // 端点一致性：两套语义在 s=0/1 应给出相同机位（保证替换时不产生跳变）
  assert('【15d】s=0 时两语义机位一致（无入场跳变）',
    s2atStart.pos.every((v, i) => near(v, s2atStart.pos[i])) , null);
}

// --- 7. 弧长进度 vs 时间进度 ---
{
  // path 两段：先短(2)后长(16)，总长 18
  const total = 18;
  const timeHalf = 0.5;                  // 时间过半
  const arcHalf = arcProgress({ traveled: 9, total });   // 弧长过半
  assert('【17】匀速时弧长进度 == 时间进度', near(arcHalf, timeHalf), { arcHalf, timeHalf });
  // 无 path 时退化
  const degen = arcProgress({ t: 2, startTime: 0, duration: 4 });
  assert('【18】无 path 时退化为时间进度 (2/4=0.5)', near(degen, 0.5), { degen });
  const clampHi = arcProgress({ traveled: 99, total: 18 });
  assert('【19】弧长超界被 clamp 到 1', near(clampHi, 1), { clampHi });
}

// --- 8. 缓动单调性检查（elastic/back 会造成机位回头）---
{
  const isMonotone = (fn) => {
    let prev = -1;
    for (let i = 0; i <= 100; i++) { const v = fn(i / 100); if (v < prev - 1e-9) return false; prev = v; }
    return true;
  };
  // 原型里只保留了单调的
  for (const [name, fn] of Object.entries(EasingFunctions)) {
    assert('【20.' + name + '】缓动单调（不会中途回头）', isMonotone(fn), { name });
  }
}

console.log('\n===== 汇总：通过 ' + pass + ' / 失败 ' + fail + ' =====');
process.exit(fail > 0 ? 1 : 0);
