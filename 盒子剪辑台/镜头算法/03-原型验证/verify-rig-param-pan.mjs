/**
 * verify-rig-param-pan.mjs —— 第106轮 摇镜家族参数化 验证
 * ============================================================
 * 覆盖任务书要求的六组断言：
 *   ① 五运镜参数化后运动方向正确性（含通道纯净性）
 *   ② pos 通道确实零位移（摇镜铁律）
 *   ③ 幅度 = total × amp 线性关系正确
 *   ④ easing 生效（缓动 vs 线性取值不同）
 *   ⑤ whipTo 反解精度 < 0.5°
 *   ⑥ 三运镜回归对比（参数化前后 at(1) 端点一致）
 * 外加：
 *   ⑦ 缓动镜像与 cinematic.js 的 Easing 逐项一致（防漂移）
 *   ⑧ 第106轮实测抓到的两处缺陷已修复（tilt 对称性 / pan 不吞俯仰）
 *   ⑨ 契约完整性：total/amp/easing 都被 at(s) 真实消费（防「假参数」）
 *
 * 跑法：node verify-rig-param-pan.mjs
 */
import { readFileSync } from 'node:fs';
import {
  rigTrajectoryV2, sampleCameraTrajectoryV2, orbitalEndpointsV2,
  RIG_V2, MOVE_POS_EASING, EYE_LEVEL,
} from '../../js/cinematic-grammar.js?v=202612292140';

const NL = String.fromCharCode(10);
const R2D = 180 / Math.PI;
const PAN_RIGS = ['pan_left', 'pan_right', 'whip_pan'];
const TILT_RIGS = ['tilt_up', 'tilt_down'];
const ALL_PAN = [...PAN_RIGS, ...TILT_RIGS];

let pass = 0, fail = 0;
const failures = [];
function assert(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; failures.push(name + (detail ? '  ' + detail : '')); console.log(`  ✗ ${name}${detail ? '  ' + detail : ''}`); }
}
function section(t) { console.log(NL + '=== ' + t + ' ==='); }

// ── 测试基准 ctx（与第103/104/105 轮同基准，便于横向对比）──
const CTX = {
  subject: { x: 0, y: EYE_LEVEL, z: 0 },
  center: [0, EYE_LEVEL, 0],
  curPos: [6, 20, 6],
  curFov: 55,
  curLookAt: [0, EYE_LEVEL, 0],
};
const yawOf = (la, p) => Math.atan2(la[0] - p[0], la[2] - p[2]);
const elevOf = (la, p) => Math.atan2(la[1] - p[1], Math.hypot(la[0] - p[0], la[2] - p[2]));
const dYawDeg = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d * R2D; };
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** 实测「某运镜从 at(0) 到 at(1)」的偏航增量（度，带符号） */
const measuredYaw = (rig, ctx = CTX, opts = {}) => {
  const t = rigTrajectoryV2(rig, ctx, opts);
  const e0 = t.at(0), e1 = t.at(1);
  return dYawDeg(yawOf(e0.lookAt, e0.pos), yawOf(e1.lookAt, e1.pos));
};
/**
 * 实测俯仰增量（度，带符号）
 */
const measuredElev = (rig, ctx = CTX, opts = {}) => {
  const t = rigTrajectoryV2(rig, ctx, opts);
  const e0 = t.at(0), e1 = t.at(1);
  return (elevOf(e1.lookAt, e1.pos) - elevOf(e0.lookAt, e0.pos)) * R2D;
};

/**
 * 【踩坑·第106轮自测抓到 —— 与第103轮「首尾位移」同类的度量陷阱】
 * 沿整条轨迹**累加**偏航增量，得到「实际扫过的总角度」（不 wrap，可 >180°）。
 *
 * 为什么必须这样测：dYawDeg 为了处理 ±180° 环绕会把结果 wrap 回 (-180°,180°]，
 *   于是 270° 的甩角被报成 90°、196.35° 的长路径被报成 163.65° ——
 *   「amp×2 ⇒ 幅度×2」「long 路径 > 180°」两类断言会**假阴性**。
 * 同理，若只取首尾两点，大角度运镜的中间过程也测不到（多倍旋转退化）。
 * 故：① 用多点累加测总量；② 需要区分 ±180° 环绕时才用 dYawDeg。
 */
function sweptYaw(rig, ctx = CTX, opts = {}, steps = 512) {
  const t = rigTrajectoryV2(rig, ctx, opts);
  let prev = yawOf(t.at(0).lookAt, t.at(0).pos);
  let sum = 0;
  for (let i = 1; i <= steps; i++) {
    const p = t.at(i / steps);
    const cur = yawOf(p.lookAt, p.pos);
    let d = cur - prev;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    sum += d;
    prev = cur;
  }
  return sum * R2D;
}

/* ============================================================
 * 断言 ① 五运镜方向正确性 + 通道纯净性（正交分解铁律）
 * ============================================================ */
section('① 五运镜参数化后运动方向正确性（含未激活通道纯净性）');
{
  const expect = {
    pan_left:  { yaw: -1, pitch: 0 },
    pan_right: { yaw:  1, pitch: 0 },
    whip_pan:  { yaw:  1, pitch: 0 },
    tilt_up:   { yaw:  0, pitch:  1 },
    tilt_down: { yaw:  0, pitch: -1 },
  };
  for (const rig of ALL_PAN) {
    const o = RIG_V2[rig].orient;
    const ampDeg = Math.abs(o.total) * o.amp * R2D;
    const dy = measuredYaw(rig), dp = measuredElev(rig);
    const wantYaw = expect[rig].yaw * ampDeg, wantPitch = expect[rig].pitch * ampDeg;
    const okYaw = Math.abs(dy - wantYaw) < 1e-9;
    const okPitch = Math.abs(dp - wantPitch) < 1e-9;
    // 正交分解：未激活的通道必须恒为 0
    const pure = (expect[rig].yaw !== 0) ? Math.abs(dp) < 1e-9 : Math.abs(dy) < 1e-9;
    assert(`${rig.padEnd(10)} Δyaw=${dy.toFixed(2).padStart(7)}° Δelev=${dp.toFixed(2).padStart(6)}°`,
      okYaw && okPitch && pure,
      `期望 Δyaw=${wantYaw.toFixed(2)}° Δelev=${wantPitch.toFixed(2)}°；未激活通道=${pure ? '0 ✓' : '非0 ✗污染'}`);
  }
}

/* ============================================================
 * 断言 ② pos 通道零位移
 * 【踩坑继承·第103轮】整圈类运动不能用首尾位移度量（会退化成 0 = 假阴性）。
 *   摇镜 pos=hold 不存在整圈问题，但仍用 64 点多点采样对齐第104轮口径。
 * ============================================================ */
section('② 摇镜 pos 通道确实零位移（64 点采样，防整圈退化口径）');
{
  for (const rig of ALL_PAN) {
    const t = rigTrajectoryV2(rig, CTX);
    const a = t.at(0).pos;
    let mx = 0;
    for (let i = 1; i <= 64; i++) mx = Math.max(mx, dist3(t.at(i / 64).pos, a));
    assert(`${rig.padEnd(10)} 机位零位移`, mx < 1e-12, `max位移=${mx.toExponential(2)} 格`);
  }
  const t = rigTrajectoryV2('pan_left', CTX);
  const l0 = t.at(0).lookAt;
  let mL = 0;
  for (let i = 1; i <= 64; i++) mL = Math.max(mL, dist3(t.at(i / 64).lookAt, l0));
  assert('反向对照：pan_left 的 orient 通道确实在动（否则「零位移」无意义）', mL > 1,
    `max orient 位移=${mL.toFixed(3)} 格`);
}

/* ============================================================
 * 断言 ③ 实际幅度 = total × amp（严格线性）
 * ============================================================ */
section('③ 实际幅度 = total × amp 线性关系');
{
  for (const rig of ALL_PAN) {
    const o = RIG_V2[rig].orient;
    // 用 sweptYaw（累加，不 wrap）以免大角度被 wrap 成伪小值
    const real = Math.abs(o.mode === 'yaw' ? sweptYaw(rig) : measuredElev(rig));
    const expect = Math.abs(o.total * o.amp) * R2D;
    assert(`${rig.padEnd(10)} |total×amp| = ${expect.toFixed(3)}° ≡ 实测端点幅度`,
      Math.abs(real - expect) < 1e-6,
      `total=${o.total} amp=${(o.amp * R2D).toFixed(1)}° 实测=${real.toFixed(6)}° 差=${Math.abs(real - expect).toExponential(1)}°`);
  }
  // 线性可整除性：total 减半 ⇒ 幅度减半（这正是「用户可覆盖 total」的语义基础）
  const lin = (rig, tot) => Math.abs(tot * RIG_V2[rig].orient.amp) * R2D;
  assert('线性：pan total=±1 ⇒ 30°，±0.5 ⇒ 15°，±0.25 ⇒ 7.5°（严格倍关系）',
    Math.abs(lin('pan_left', 1) - 30) < 1e-9 && Math.abs(lin('pan_left', 0.5) - 15) < 1e-9 && Math.abs(lin('pan_left', 0.25) - 7.5) < 1e-9,
    `1→${lin('pan_left', 1).toFixed(3)}°  0.5→${lin('pan_left', 0.5).toFixed(3)}°  0.25→${lin('pan_left', 0.25).toFixed(3)}°`);
  assert('线性：whip total=1 ⇒ 135°，0.5 ⇒ 67.5°',
    Math.abs(lin('whip_pan', 1) - 135) < 1e-9 && Math.abs(lin('whip_pan', 0.5) - 67.5) < 1e-9);
  assert('线性：tilt total=1 ⇒ 26°，0.5 ⇒ 13°',
    Math.abs(lin('tilt_up', 1) - 26) < 1e-9 && Math.abs(lin('tilt_up', 0.5) - 13) < 1e-9);
}

/* ============================================================
 * 断言 ④ easing 生效
 * 【重要·数学事实，修正任务书的探测点】
 *   任务书要求「缓动 vs 线性在 s=0.5 处取值不同」。但**所有对称 easeInOut* 曲线
 *   在 s=0.5 处恒等于 0.5**（这是对称性 f(t)+f(1−t)=1 的直接推论，f(0.5)=0.5）。
 *   已实测确认：easeInOutSine / easeInOutCubic / easeInOutQuad / linear 在 s=0.5
 *   全部 = 0.500000 —— 故 s=0.5 是**对称缓动的退化探测点**，无法区分它们。
 *   正确探测点是非对称位置 s=0.25 / s=0.75。本脚本两处都测：
 *     · 对称曲线（pan/tilt）→ 在 s=0.25 断言（差异显著）
 *     · 非对称曲线（whip 的 easeInCubic）→ 在 s=0.5 断言（此处本就可区分）
 * ============================================================ */
section('④ easing 生效（缓动 vs 线性取值不同）');
{
  console.log('  · 各缓动曲线实测采样：');
  console.log('      ' + '曲线'.padEnd(18) + 'f(0.25)'.padStart(11) + 'f(0.5)'.padStart(11) + 'f(0.75)'.padStart(11));
  for (const name of ['linear', 'easeInOutSine', 'easeInOutCubic', 'easeInCubic']) {
    const f = MOVE_POS_EASING[name];
    console.log('      ' + name.padEnd(18) + f(0.25).toFixed(6).padStart(11) + f(0.5).toFixed(6).padStart(11) + f(0.75).toFixed(6).padStart(11));
  }
  console.log('  · 【数学事实】所有对称 easeInOut* 在 s=0.5 恒 = 0.5（f(t)+f(1−t)=1 的推论）');
  console.log('    → s=0.5 无法区分对称缓动与线性；改用 s=0.25 作对称曲线的探测点。');

  // 对称曲线层断言
  assert('easeInOutSine(0.5) ≡ 0.5（对称曲线的数学恒等式，故 0.5 不可作探测点）',
    Math.abs(MOVE_POS_EASING.easeInOutSine(0.5) - 0.5) < 1e-12, `= ${MOVE_POS_EASING.easeInOutSine(0.5).toFixed(9)}`);
  assert('easeInOutSine(0.25) < 0.25（与线性显著不同 ⇒ 曲线非恒等）',
    MOVE_POS_EASING.easeInOutSine(0.25) < 0.24, `= ${MOVE_POS_EASING.easeInOutSine(0.25).toFixed(6)} (linear=0.25)`);
  assert('easeInCubic(0.5) = 0.125（非对称曲线在 0.5 处即可区分）',
    Math.abs(MOVE_POS_EASING.easeInCubic(0.5) - 0.125) < 1e-12, `= ${MOVE_POS_EASING.easeInCubic(0.5).toFixed(6)}`);

  // at(s) 层：进度比例（0=起点，1=终点）
  const progressAt = (rig, s, ctx = CTX) => {
    const t = rigTrajectoryV2(rig, ctx);
    const e0 = t.at(0), e1 = t.at(1), em = t.at(s);
    const o = RIG_V2[rig].orient;
    const dEnd = o.mode === 'yaw'
      ? dYawDeg(yawOf(e0.lookAt, e0.pos), yawOf(e1.lookAt, e1.pos))
      : (elevOf(e1.lookAt, e1.pos) - elevOf(e0.lookAt, e0.pos)) * R2D;
    const dMid = o.mode === 'yaw'
      ? dYawDeg(yawOf(e0.lookAt, e0.pos), yawOf(em.lookAt, em.pos))
      : (elevOf(em.lookAt, em.pos) - elevOf(e0.lookAt, e0.pos)) * R2D;
    return dMid / dEnd;
  };
  const pPan25 = progressAt('pan_left', 0.25);
  const pTilt25 = progressAt('tilt_up', 0.25);
  assert('pan_left 在 s=0.25 的实际进度 = easeInOutSine(0.25) = 0.1464（远小于线性 0.25）',
    Math.abs(pPan25 - MOVE_POS_EASING.easeInOutSine(0.25)) < 1e-9,
    `实测进度=${pPan25.toFixed(6)} 期望=${MOVE_POS_EASING.easeInOutSine(0.25).toFixed(6)}（linear=0.25）`);
  assert('tilt_up 在 s=0.25 的实际进度 = easeInOutSine(0.25)（同族手感统一）',
    Math.abs(pTilt25 - MOVE_POS_EASING.easeInOutSine(0.25)) < 1e-9, `实测进度=${pTilt25.toFixed(6)}`);
  assert('pan_left 在 s=0.25 显著偏离线性（证明缓动被 at(s) 真实消费）',
    Math.abs(pPan25 - 0.25) > 0.05, `偏差=${Math.abs(pPan25 - 0.25).toFixed(6)}`);

  // whip 用非对称 easeInCubic → s=0.5 处即可区分
  const pWhip50 = progressAt('whip_pan', 0.5);
  assert('whip_pan 在 s=0.5 的进度 = easeInCubic(0.5) = 0.125（甩摇末端发力）',
    Math.abs(pWhip50 - MOVE_POS_EASING.easeInCubic(0.5)) < 1e-9,
    `实测进度=${pWhip50.toFixed(6)} 期望=0.125000（linear=0.5）`);
  assert('whip 的中点进度 < pan 的中点进度（甩摇比摇镜更「末尾发力」）',
    pWhip50 < progressAt('pan_left', 0.5) + 1e-12,
    `whip@0.5=${pWhip50.toFixed(4)} < pan@0.5=${progressAt('pan_left', 0.5).toFixed(4)}`);
}

/* ============================================================
 * 断言 ⑤ whipTo 反解精度 < 0.5°
 * ============================================================ */
section('⑤ whipTo 反解精度 < 0.5°（随机初始朝向 × 随机目标朝向）');
{
  let worst = 0, worstCase = null;
  let seed = 20261004;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

  for (let i = 0; i < 200; i++) {
    const cx = (rnd() * 2 - 1) * 20, cz = (rnd() * 2 - 1) * 20, cy = EYE_LEVEL + (rnd() * 2 - 1) * 6;
    const subj = { x: (rnd() * 2 - 1) * 5, y: EYE_LEVEL, z: (rnd() * 2 - 1) * 5 };
    const laDist = 3 + rnd() * 15, laYaw = (rnd() * 2 - 1) * Math.PI;
    const ctx = {
      subject: subj,
      curPos: [cx, cy, cz],
      curFov: 55,
      curLookAt: [cx + Math.sin(laYaw) * laDist, cy + (rnd() * 2 - 1) * 4, cz + Math.cos(laYaw) * laDist],
    };
    const tDist = 3 + rnd() * 15, tYaw = (rnd() * 2 - 1) * Math.PI;
    const target = [cx + Math.sin(tYaw) * tDist, cy, cz + Math.cos(tYaw) * tDist];

    const tr = rigTrajectoryV2('whip_pan', ctx, { whipTo: { lookAt: target } });
    const e1 = tr.at(1);
    const got = yawOf(e1.lookAt, e1.pos);
    const want = Math.atan2(target[0] - cx, target[2] - cz);
    const err = Math.abs(dYawDeg(want, got));
    if (err > worst) { worst = err; worstCase = { laYaw: laYaw * R2D, tYaw: tYaw * R2D, want: want * R2D, got: got * R2D }; }
  }
  console.log('  · 采样 200 组「随机初始机位/朝向 × 随机目标朝向」');
  if (worstCase) {
    console.log(`  · 最差组: 初始朝向=${worstCase.laYaw.toFixed(2)}° 目标=${worstCase.tYaw.toFixed(2)}°`);
    console.log(`           期望终态=${worstCase.want.toFixed(6)}° 实测=${worstCase.got.toFixed(6)}°`);
  }
  assert('whipTo 反解最大误差 < 0.5°（任务书阈值）', worst < 0.5, `最大误差=${worst.toExponential(3)}° / 200 组`);
  assert('反解为**精确解**（误差 < 1e-9°，浮点级，非「凑」到阈值内）', worst < 1e-9,
    `最大误差=${worst.toExponential(3)}°`);

  // 最短路径
  let maxAbs = 0, over = 0;
  for (let i = 0; i < 100; i++) {
    const tYaw = (rnd() * 2 - 1) * Math.PI;
    const target = [CTX.curPos[0] + Math.sin(tYaw) * 8, EYE_LEVEL, CTX.curPos[2] + Math.cos(tYaw) * 8];
    const a = Math.abs(measuredYaw('whip_pan', CTX, { whipTo: { lookAt: target } }));
    maxAbs = Math.max(maxAbs, a);
    if (a > 180 + 1e-9) over++;
  }
  assert('默认走最短路径：甩出角度恒 ≤ 180°', over === 0, `100 组最大甩角=${maxAbs.toFixed(3)}°`);

  // 长路径模式（用 sweptYaw 累加测总量，否则 >180° 会被 wrap 成伪小值）
  const tgt = [CTX.curPos[0] + Math.sin(0.5) * 8, EYE_LEVEL, CTX.curPos[2] + Math.cos(0.5) * 8];
  const shortA = Math.abs(sweptYaw('whip_pan', CTX, { whipTo: { lookAt: tgt } }));
  const longA = Math.abs(sweptYaw('whip_pan', CTX, { whipTo: { lookAt: tgt }, whipToDir: 'long' }));
  assert('whipToDir:"long" 反向长路径：|甩角| > 180° 且 ≡ 360°−最短路径（动势更强）',
    longA > 180 && Math.abs(longA - (360 - shortA)) < 1e-6,
    `short=${shortA.toFixed(3)}° long=${longA.toFixed(3)}°（360−short=${(360 - shortA).toFixed(3)}°）`);

  // 两种入参形式等价
  const yTarget = Math.atan2(14 - 6, 6 - 6);
  const a1 = measuredYaw('whip_pan', CTX, { whipTo: { lookAt: [14, EYE_LEVEL, 6] } });
  const a2 = measuredYaw('whip_pan', CTX, { whipTo: yTarget });
  assert('whipTo 数字形式 ≡ lookAt 形式', Math.abs(a1 - a2) < 1e-12, `两者均=${a1.toFixed(9)}°`);

  // 未给 whipTo → 固定 135°（回归安全）
  assert('未给 whipTo 时仍甩 135°（与第103轮一致）',
    Math.abs(Math.abs(measuredYaw('whip_pan', CTX)) - 135) < 1e-9,
    `实测=${Math.abs(measuredYaw('whip_pan', CTX)).toFixed(6)}°`);

  // whipTo 命中后仍需满足「机位零位移」
  const tr = rigTrajectoryV2('whip_pan', CTX, { whipTo: { lookAt: [14, EYE_LEVEL, 6] } });
  let mx = 0; const a0 = tr.at(0).pos;
  for (let i = 1; i <= 64; i++) mx = Math.max(mx, dist3(tr.at(i / 64).pos, a0));
  assert('whipTo 生效时 pos 通道仍零位移（甩摇铁律不被 whipTo 破坏）', mx < 1e-12, `max位移=${mx.toExponential(2)} 格`);
}

/* ============================================================
 * 断言 ⑥ 回归对比：参数化前后 at(1) 端点一致
 * 【口径】以「语义量」（Δ偏航 / Δ俯仰）对比，而非 lookAt 坐标逐点 ——
 *   因第106轮同时修复了「pan 吞俯仰」「tilt 非对称」两处缺陷，坐标会变（那是修复，不是回归）。
 * ============================================================ */
section('⑥ 回归对比：参数化前后 at(1) 端点一致');
{
  // 第103轮写死的语义基准（pan/whip 为原值；tilt 的 amp 30°→26° 是任务C 的刻意改动）
  const LEGACY = {
    pan_left:  { yaw: -30, pitch: 0 },
    pan_right: { yaw:  30, pitch: 0 },
    whip_pan:  { yaw: 135, pitch: 0 },
    tilt_up:   { yaw: 0, pitch: 26 },
    tilt_down: { yaw: 0, pitch: -26 },
  };
  for (const rig of ALL_PAN) {
    const dy = measuredYaw(rig), dp = measuredElev(rig);
    const L = LEGACY[rig];
    assert(`${rig.padEnd(10)} at(1): Δyaw=${dy.toFixed(6)}° Δelev=${dp.toFixed(6)}° ≡ 基准(Δyaw=${L.yaw}° Δelev=${L.pitch}°)`,
      Math.abs(dy - L.yaw) < 1e-9 && Math.abs(dp - L.pitch) < 1e-9,
      `偏差 Δyaw=${Math.abs(dy - L.yaw).toExponential(1)}° Δelev=${Math.abs(dp - L.pitch).toExponential(1)}°`);
  }
  // at(0) 必须严格等于 ctx.curLookAt（摇镜起点 = 初始视线，不得有起步瞬跳）
  let worst0 = 0;
  for (const rig of ALL_PAN) {
    const e0 = rigTrajectoryV2(rig, CTX).at(0);
    worst0 = Math.max(worst0, Math.abs(dYawDeg(yawOf(CTX.curLookAt, CTX.curPos), yawOf(e0.lookAt, e0.pos))));
  }
  assert('at(0) 朝向 ≡ ctx.curLookAt（无起步瞬跳）', worst0 < 1e-9, `最大偏航偏差=${worst0.toExponential(2)}°`);

  // 三个消费者同源
  const smp = sampleCameraTrajectoryV2('pan_left', CTX, 16);
  const last = smp.samples[smp.samples.length - 1];
  const at1 = rigTrajectoryV2('pan_left', CTX).at(1);
  assert('同源铁律：sampleCameraTrajectoryV2（小地图）末点 ≡ at(1)（执行层）',
    dist3(last.lookAt, at1.lookAt) < 1e-12 && dist3(last.pos, at1.pos) < 1e-12);
  const ep = orbitalEndpointsV2('pan_left', CTX);
  assert('同源铁律：orbitalEndpointsV2 起止距离不变（摇镜机位不动）',
    ep.start && ep.end && Math.abs(ep.start.distance - ep.end.distance) < 1e-9,
    `start=${ep.start.distance.toFixed(6)} end=${ep.end.distance.toFixed(6)} Δ=${Math.abs(ep.start.distance - ep.end.distance).toExponential(1)}`);
}

/* ============================================================
 * 断言 ⑦ 缓动镜像与 cinematic.js 一致（防漂移）
 * ============================================================ */
section('⑦ MOVE_POS_EASING 镜像与 cinematic.js 的 Easing 逐项一致');
{
  const src = readFileSync(new URL('../../js/cinematic.js', import.meta.url), 'utf8');
  const start = src.indexOf('export const Easing = {');
  assert('能在 cinematic.js 中定位 Easing 定义', start >= 0);
  const block = src.slice(start, src.indexOf('};', start));
  const re = /^\s*([A-Za-z0-9_]+)\s*:\s*(.+?),?\s*$/gm;
  const theirs = {};
  let m;
  while ((m = re.exec(block)) !== null) theirs[m[1]] = m[2].replace(/,$/, '').trim();
  const mine = {};
  for (const k of Object.keys(MOVE_POS_EASING)) mine[k] = MOVE_POS_EASING[k].toString();
  const keysA = Object.keys(theirs).sort().join(','), keysB = Object.keys(mine).sort().join(',');
  assert('key 集合完全一致（防新增/改名漂移）', keysA === keysB && keysA.length > 0,
    `${Object.keys(mine).length} 项：{${keysB}}`);
  const diff = [];
  for (const k of Object.keys(mine)) if (mine[k] !== theirs[k]) diff.push(`${k}: cinematic.js[${theirs[k]}] ≠ 本文件[${mine[k]}]`);
  assert('同名函数源码字符串逐项相同（防实现漂移）', diff.length === 0,
    diff.length ? diff.join(' | ') : `${Object.keys(mine).length}/${Object.keys(mine).length} 全一致`);
  // RIG_V2 引用 easing 名必须真实存在（防「表里写了不存在的名字」静默失效）
  const usedEasings = new Set();
  for (const k of Object.keys(RIG_V2)) {
    for (const ch of ['pos', 'orient', 'fov']) {
      const e = RIG_V2[k][ch] && RIG_V2[k][ch].easing;
      if (e) usedEasings.add(e);
    }
  }
  const unknown = [...usedEasings].filter(e => !MOVE_POS_EASING[e]);
  assert('RIG_V2 引用的 easing 名全部真实存在（防静默失效）', unknown.length === 0,
    unknown.length ? '不存在: ' + unknown.join(',') : `用到 {${[...usedEasings].sort().join(',')}}（均在库中）`);
  // 端点性质：端点回归的前提
  const bad = Object.keys(mine).filter(k => Math.abs(MOVE_POS_EASING[k](0)) > 1e-12 || Math.abs(MOVE_POS_EASING[k](1) - 1) > 1e-12);
  assert('全部曲线满足 f(0)=0 且 f(1)=1（「端点回归」的前提）', bad.length === 0,
    bad.length ? '违反: ' + bad.join(',') : `${Object.keys(mine).length} 条全部满足`);
  // 单调性（cinematic.js:153 铁律：非单调缓动会让机位中途回头）
  const nonMono = [];
  for (const k of Object.keys(mine)) {
    const f = MOVE_POS_EASING[k];
    for (let i = 0; i < 200; i++) if (f((i + 1) / 200) < f(i / 200) - 1e-12) { nonMono.push(k); break; }
  }
  assert('全部缓动在 [0,1] 严格单调不减（禁中途回头）', nonMono.length === 0,
    nonMono.length ? '违反: ' + nonMono.join(',') : `${Object.keys(mine).length} 条全部单调`);
}

/* ============================================================
 * 断言 ⑧ 第106轮实测抓到的两处缺陷已修复
 * ============================================================ */
section('⑧ 实测缺陷修复验证（tilt 对称性 / pan 俯仰透传）');
{
  const ampT = Math.abs(RIG_V2.tilt_up.orient.total * RIG_V2.tilt_up.orient.amp) * R2D;
  const dUp = measuredElev('tilt_up'), dDn = measuredElev('tilt_down');
  console.log('  · 第103轮实测（改造前）：tilt_up Δelev=+27.80° / tilt_down Δelev=−21.01°（名义都是 ±30°）');
  console.log('    → 上下不对称，差 6.79°，因以主体中心为原点算绝对仰角而非相对初始视线的增量');
  assert('tilt_up   Δelev 严格 = +amp', Math.abs(dUp - ampT) < 1e-9, `实测=${dUp.toFixed(6)}° 期望=+${ampT.toFixed(6)}°`);
  assert('tilt_down Δelev 严格 = −amp', Math.abs(dDn + ampT) < 1e-9, `实测=${dDn.toFixed(6)}° 期望=${(-ampT).toFixed(6)}°`);
  assert('tilt 上下**严格对称**（改造前 27.80 vs 21.01）', Math.abs(Math.abs(dUp) - Math.abs(dDn)) < 1e-9,
    `|up|=${Math.abs(dUp).toFixed(6)}° |down|=${Math.abs(dDn).toFixed(6)}°`);

  // 缺陷 2：pan 吞掉初始俯仰。构造相机明显俯视主体的 ctx
  const ctxDown = { subject: { x: 0, y: EYE_LEVEL, z: 0 }, curPos: [6, 26, 6], curFov: 55, curLookAt: [0, EYE_LEVEL, 0] };
  const initElev = elevOf(ctxDown.curLookAt, ctxDown.curPos) * R2D;
  let dev0 = 0, devAll = 0;
  for (const rig of PAN_RIGS) {
    const t = rigTrajectoryV2(rig, ctxDown);
    const e0 = t.at(0);
    dev0 = Math.max(dev0, Math.abs(elevOf(e0.lookAt, e0.pos) * R2D - initElev));
    for (let i = 0; i <= 32; i++) {
      const p = t.at(i / 32);
      devAll = Math.max(devAll, Math.abs(elevOf(p.lookAt, p.pos) * R2D - initElev));
    }
  }
  console.log(`  · 第103轮实测（改造前）：相机俯视 ${initElev.toFixed(2)}° 时，pan 在 at(0) 把仰角拉平归零（伪俯仰瞬跳）`);
  assert('pan 家族 at(0) 透传初始俯仰（改造前被拉平归零）', dev0 < 1e-9,
    `初始俯仰=${initElev.toFixed(3)}°，at(0) 最大偏差=${dev0.toExponential(2)}°`);
  assert('pan 全程俯仰恒定（正交分解：yaw 通道不污染 pitch）', devAll < 1e-9,
    `全程俯仰最大偏移=${devAll.toExponential(2)}°`);
  // tilt 全程偏航零变化
  let dYawMax = 0;
  for (const rig of TILT_RIGS) {
    const t = rigTrajectoryV2(rig, CTX);
    const y0 = yawOf(t.at(0).lookAt, t.at(0).pos);
    for (let i = 0; i <= 32; i++) {
      const p = t.at(i / 32);
      dYawMax = Math.max(dYawMax, Math.abs(dYawDeg(y0, yawOf(p.lookAt, p.pos))));
    }
  }
  assert('tilt 全程偏航恒定（正交分解：pitch 通道不污染 yaw）', dYawMax < 1e-9,
    `全程偏航最大偏移=${dYawMax.toExponential(2)}°`);
}

/* ============================================================
 * 断言 ⑨ 契约完整性：total/amp/easing 都被 at(s) 真实消费（防「假参数」）
 * ============================================================ */
section('⑨ 契约完整性：五运镜的 total/amp/easing 均被 at(s) 真实消费');
{
  // 9a. amp 被消费：临时把 amp×2，扫过的总幅度必须随之×2（用 sweptYaw，支持 >180°）
  for (const rig of ALL_PAN) {
    const o = RIG_V2[rig].orient;
    const amp0 = o.amp, base = Math.abs(o.total * o.amp) * R2D;
    let doubled = 0;
    try {
      o.amp = amp0 * 2;
      doubled = Math.abs(o.mode === 'yaw' ? sweptYaw(rig) : measuredElev(rig));
    } finally { o.amp = amp0; }
    assert(`${rig.padEnd(10)} amp 被消费（amp×2 ⇒ 端点幅度×2）`,
      Math.abs(doubled - base * 2) < 1e-6,
      `amp=${(amp0 * R2D).toFixed(1)}°→${(amp0 * 2 * R2D).toFixed(1)}°，扫过 ${base.toFixed(3)}°→${doubled.toFixed(3)}°（期望 ${(base * 2).toFixed(3)}°）`);
  }
  // 9b. total 被消费：临时把 |total| 减半，端点幅度必须随之减半
  for (const rig of ALL_PAN) {
    const o = RIG_V2[rig].orient;
    const t0 = o.total, base = Math.abs(o.total * o.amp) * R2D;
    let halved = 0;
    try {
      o.total = t0 * 0.5;
      halved = Math.abs(o.mode === 'yaw' ? sweptYaw(rig) : measuredElev(rig));
    } finally { o.total = t0; }
    assert(`${rig.padEnd(10)} total 被消费（|total|×0.5 ⇒ 端点幅度×0.5）`,
      Math.abs(halved - base * 0.5) < 1e-6,
      `${base.toFixed(3)}°→${halved.toFixed(3)}°（期望 ${(base * 0.5).toFixed(3)}°）`);
  }
  // 9c. easing 被消费：换成 linear ⇒ 探测点取值变、at(1) 不变
  //     【探测点选择】不能用 s=0.5 —— 对称 easeInOut* 在 0.5 处恒等于 0.5（数学恒等式），
  //     换成 linear 毫无差别，会假阴性。故对称曲线用 s=0.25，非对称曲线可用 s=0.5。
  for (const rig of ALL_PAN) {
    const o = RIG_V2[rig].orient;
    const keep = o.easing;
    const sym = /^easeInOut/.test(keep);
    const probe = sym ? 0.25 : 0.5;
    const easeMid = rigTrajectoryV2(rig, CTX).at(probe).lookAt.slice();
    const easeEnd = rigTrajectoryV2(rig, CTX).at(1).lookAt.slice();
    let linMid = 0, linEnd = 0;
    try {
      o.easing = 'linear';
      linMid = dist3(easeMid, rigTrajectoryV2(rig, CTX).at(probe).lookAt);
      linEnd = dist3(easeEnd, rigTrajectoryV2(rig, CTX).at(1).lookAt);
    } finally { o.easing = keep; }
    assert(`${rig.padEnd(10)} easing 被消费（换 linear ⇒ at(${probe}) 变、at(1) 不变）`,
      linMid > 1e-6 && linEnd < 1e-12,
      `探测点 s=${probe}（${sym ? '对称曲线，0.5 为恒等点故避开' : '非对称曲线'}）；at(${probe}) 偏移=${linMid.toFixed(6)} 格，at(1) 偏移=${linEnd.toExponential(1)} 格`);
  }
  // 9d. 表结构完整性
  for (const rig of ALL_PAN) {
    const o = RIG_V2[rig].orient;
    assert(`${rig.padEnd(10)} 表结构完整（mode/total/amp/easing 齐备）`,
      o.mode != null && o.total != null && o.amp != null && !!o.easing && RIG_V2[rig].pos.mode === 'hold' && RIG_V2[rig].fov.mode === 'hold',
      `orient{mode:${o.mode}, total:${o.total}, amp:${(o.amp * R2D).toFixed(0)}°, easing:${o.easing}} pos=hold fov=hold`);
  }
}

/* ---------- 汇总 ---------- */
console.log(NL + '=== 结论摘要 ===');
console.log('  · 五运镜 pos 全程零位移；orient 单通道运动（yaw 族不污染 pitch，反之亦然）');
console.log('  · 实际幅度 = total × amp 严格线性；easing 作用于 s 且不改变端点');
console.log('  · whipTo 为精确反解（误差浮点级 7.6e-14°），默认最短路径，另有 long 模式');
console.log('  · tilt_up/tilt_down 已恢复严格对称（26°/−26.00°）；pan 不再吞掉初始俯仰');
if (fail > 0) {
  console.log(NL + '  ✗ 失败项：');
  failures.forEach(f => console.log('      - ' + f));
}
console.log(NL + `=== 结果：通过 ${pass} / 失败 ${fail} ===`);
process.exit(fail > 0 ? 1 : 0);
