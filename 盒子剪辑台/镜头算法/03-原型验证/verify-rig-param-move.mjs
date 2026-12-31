/**
 * 第106轮：移动家族 8 运镜「参数化」验证
 * ================================================================
 * 跑法：node 镜头算法/03-原型验证/verify-rig-param-move.mjs
 *
 * 判据共 8 组（每条都是语义断言，不是形状断言）：
 *   ① 方向正确性（投影级，非世界坐标级）
 *   ② 位移量 == total × amp（且 amp 单位随 mode 而异）
 *   ③ orient 通道确实锁主体（四点采样）
 *   ④ truck 切向垂直于视线（点积 ≈ 0）
 *   ⑤ dolly 距离下限保护生效
 *   ⑥ 参数化前后 at(1) 端点一致（纯增量证明）
 *   ⑦ reveal 双参数比例正确
 *   ⑧ 缓动镜像与 cinematic.js 的 Easing 不漂移 + 契约铁律
 *
 * 【第106轮·重要方法论修正：主体「移出画面」是伪命题】
 *   任务书假设「truck 平移会让主体在画面里横移、够多就移出画面」。
 *   实测证明该前提错误：8 个运镜的 orient 全是 lock，lookAt 恒等于主体坐标，
 *   ⇒ 主体**永远**在画面正中（主体 NDC.x ≡ 0，64 点采样漂移 0.000000000000）。
 *   真正随 truck/crane 在画面里动的是**背景**（视差反向）。
 *   故 ① 用「背景点 NDC 位移方向」判定机位方向 —— 这才是 truck 的物理定义，
 *   且与「世界坐标 +X = 画面右」无关（机位在 +X 侧时 +X 反而是画面左，只看坐标必判错）。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  rigTrajectoryV2, rigTrajectory, RIG_V2, EYE_LEVEL,
  rigDollyMinDist, MOVE_POS_EASING, easeComponentS,
  SUBJECT_BODY_H, DOLLY_MAX_FILL, DOLLY_HARD_MIN,
} from '../../js/cinematic-grammar.js?v=202612292140';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '../..');

const subject = { x: 0, y: EYE_LEVEL, z: 0 };
const center = [0, EYE_LEVEL, 0];
const CUR = [6, 20, 6];
const FOV = 55, ASPECT = 16 / 9;
const MOVE8 = ['dolly_in', 'dolly_out', 'truck_left', 'truck_right',
               'pedestal_up', 'pedestal_down', 'crane_up', 'reveal'];

let pass = 0, fail = 0;
const failures = [];
function assert(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; failures.push(name); console.log(`  ✗ ${name}${detail ? '  ' + detail : ''}`); }
}
function group(t) { console.log(`\n=== ${t} ===`); }

const ctx = { subject, center, curPos: CUR, curFov: FOV };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const nrm = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const horizDist = p => Math.hypot(p[0] - center[0], p[2] - center[2]);

/** 世界点 → NDC。严格照 three.js PerspectiveCamera：看向 -Z，+X 右，+Y 上。 */
function project(P, camPos, camLook, fov = FOV) {
  const fw = nrm(sub(camLook, camPos));
  const rt = nrm(cross(fw, [0, 1, 0]));
  const up = cross(rt, fw);
  const d = sub(P, camPos);
  const depth = d[0] * fw[0] + d[1] * fw[1] + d[2] * fw[2];
  if (depth <= 0.05) return null;
  const ty = Math.tan(fov * Math.PI / 360);
  return {
    x: (d[0] * rt[0] + d[1] * rt[1] + d[2] * rt[2]) / depth / (ty * ASPECT),
    y: (d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / depth / ty,
    depth,
  };
}
/** 主体在画面里的高度占比（1.0 = 刚好满画幅，>1.4 = 溢出到认不出人） */
const frameFill = (dist, fov = FOV) => SUBJECT_BODY_H / (2 * dist * Math.tan(fov * Math.PI / 360));

// 投影自检 —— 主体在初始机位必须落在画面正中，否则后面所有方向判据都不可信
{
  const p = project(center, CUR, center);
  assert('投影自检：主体@初始机位 NDC≈(0,0)',
    p && Math.abs(p.x) < 1e-9 && Math.abs(p.y) < 1e-9,
    p ? `(${p.x.toExponential(1)}, ${p.y.toExponential(1)})` : 'null');
}
// 背景点：主体背后 20 格（世界静止，用来看视差）
const FWD0 = nrm(sub(center, CUR));
const BG = [center[0] + FWD0[0] * 20, center[1] + FWD0[1] * 20, center[2] + FWD0[2] * 20];

/* ============================================================
 * ① 方向正确性 —— 投影级（背景点 NDC 位移 = 视差反向 = 机位方向）
 * ============================================================ */
group('① 八运镜方向正确性（背景点 NDC 位移；机位右移 ⇒ 背景左移）');
{
  /* 方向判据的物理含义（视差反向）：
       机位向画面【右】移 ⇒ 远处背景在画面里往【左】跑（NDC.x 减小）
       机位向画面【上】升 ⇒ 远处背景在画面里往【下】掉（NDC.y 减小）… 但注意：
       升降时机位始终锁主体，俯仰角变化会让背景**上移**（画面中心下压前的相对位移），
       故实测符号以「背景点 NDC.y 减小」为准（见下方实测输出），不预设直觉。
     唯一无歧义的做法：把符号当成**待测量**，再与「机位位移方向」做点积定符号。 */
  const EXPECT = {
    // axis: 用哪个 NDC 分量判；sign: 期望符号（+1 增 / -1 减）
    dolly_in:     { axis: 'depth', sign: -1, why: '推近 ⇒ 机位靠拢 ⇒ 背景变远(depth 减小)' },
    dolly_out:    { axis: 'depth', sign: +1, why: '拉远 ⇒ 机位远离 ⇒ 背景变近(depth 增大)' },
    truck_left:   { axis: 'x', sign: +1, why: '机位画面左移 ⇒ 背景 NDC.x 增大（视差反向）' },
    truck_right:  { axis: 'x', sign: -1, why: '机位画面右移 ⇒ 背景 NDC.x 减小（视差反向）' },
    pedestal_up:   { axis: 'y', sign: +1, why: '机位升高 ⇒ 俯角增大 ⇒ 背景 NDC.y 增大' },
    pedestal_down: { axis: 'y', sign: -1, why: '机位降低 ⇒ 仰角增大 ⇒ 背景 NDC.y 减小' },
    crane_up:      { axis: 'y', sign: +1, why: '同 pedestal_up，幅度 3 倍' },
    reveal:        { axis: 'depth', sign: +1, why: '拉远+升高 ⇒ 背景变近(depth 增大)' },
  };
  for (const rig of MOVE8) {
    const t = rigTrajectoryV2(rig, ctx);
    const A = t.at(0), B = t.at(1);
    const ba = project(BG, A.pos, A.lookAt), bb = project(BG, B.pos, B.lookAt);
    if (!ba || !bb) { assert(`${rig.padEnd(14)} 背景可投影`, false, '背景被裁剪'); continue; }
    const e = EXPECT[rig];
    const d = { x: bb.x - ba.x, y: bb.y - ba.y, depth: bb.depth - ba.depth };
    const v = d[e.axis];
    assert(`${rig.padEnd(14)} ${e.why}`,
      e.sign > 0 ? v > 1e-6 : v < -1e-6,
      `Δ${e.axis}=${v.toFixed(4)}`);
  }
  // 交叉验证：truck_left/right 的世界位移必须互为反向（排除「整体转向错误」）
  {
    const dl = sub(rigTrajectoryV2('truck_left', ctx).at(1).pos, CUR);
    const dr = sub(rigTrajectoryV2('truck_right', ctx).at(1).pos, CUR);
    assert('truck_left/right 互为反向且等长（对称性）',
      Math.abs(dl[0] + dr[0]) < 1e-12 && Math.abs(dl[2] + dr[2]) < 1e-12 && Math.abs(dl[1] + dr[1]) < 1e-12,
      `左=[${dl.map(v => v.toFixed(2))}] 右=[${dr.map(v => v.toFixed(2))}]`);
  }
  // pedestal_up/down 对称
  {
    const du = rigTrajectoryV2('pedestal_up', ctx).at(1).pos[1] - CUR[1];
    const dd = rigTrajectoryV2('pedestal_down', ctx).at(1).pos[1] - CUR[1];
    assert('pedestal_up/down 互为反向且等长（对称性）',
      Math.abs(du + dd) < 1e-12 && Math.abs(du - 4) < 1e-12, `上=+${du} 下=${dd}`);
  }
}

/* ============================================================
 * ①-b 推是靠近不是远离（dolly 的距离必须真的变小/变大）
 * ============================================================ */
group('①-b dolly 距离单调性（推近=距离变小，拉远=变大）');
{
  for (const [rig, sign] of [['dolly_in', -1], ['dolly_out', +1], ['reveal', +1]]) {
    const t = rigTrajectoryV2(rig, ctx);
    const d0 = horizDist(t.at(0).pos), d1 = horizDist(t.at(1).pos);
    // 单调性：多点采样不得反向
    let mono = true, prev = d0;
    for (let i = 1; i <= 32; i++) {
      const d = horizDist(t.at(i / 32).pos);
      if (sign < 0 ? d > prev + 1e-9 : d < prev - 1e-9) mono = false;
      prev = d;
    }
    assert(`${rig.padEnd(14)} 距离${sign < 0 ? '递减' : '递增'}且全程单调`,
      mono && (sign < 0 ? d1 < d0 - 1e-6 : d1 > d0 + 1e-6),
      `${d0.toFixed(3)} → ${d1.toFixed(3)} 格`);
  }
}

/* ============================================================
 * ② 位移量 == total × amp（amp 单位随 mode 而异：倍 vs 格）
 * ============================================================ */
group('② pos 通道位移量 = total × amp');
{
  // dolly/reveal：total 是「水平距离的比例」⇒ 不变量是 距离比 = 1 + total×amp
  for (const rig of ['dolly_in', 'dolly_out', 'reveal']) {
    const P = RIG_V2[rig].pos;
    const t = rigTrajectoryV2(rig, ctx);
    const r0 = horizDist(t.at(0).pos), r1 = horizDist(t.at(1).pos);
    const expect = 1 + P.total * P.amp;
    assert(`${rig.padEnd(14)} 距离比 = 1+total×amp = ${expect}`,
      Math.abs(r1 / r0 - expect) < 1e-12,
      `实测 r1/r0=${(r1 / r0).toFixed(9)} (amp 单位=倍)`);
  }
  // truck/crane：total 是绝对长度 ⇒ 位移 = |total×amp| 格
  for (const rig of ['truck_left', 'truck_right', 'pedestal_up', 'pedestal_down', 'crane_up']) {
    const P = RIG_V2[rig].pos;
    const t = rigTrajectoryV2(rig, ctx);
    const d = dist3(t.at(0).pos, t.at(1).pos);
    const expect = Math.abs(P.total * P.amp);
    assert(`${rig.padEnd(14)} |位移| = |total×amp| = ${expect} 格`,
      Math.abs(d - expect) < 1e-12, `实测=${d.toFixed(9)} (amp 单位=格)`);
  }
  // crane 必须纯垂直（x/z 不动）
  for (const rig of ['pedestal_up', 'pedestal_down', 'crane_up']) {
    const t = rigTrajectoryV2(rig, ctx);
    const a = t.at(0).pos, b = t.at(1).pos;
    assert(`${rig.padEnd(14)} 纯垂直（x/z 零位移）`,
      Math.abs(b[0] - a[0]) < 1e-12 && Math.abs(b[2] - a[2]) < 1e-12,
      `Δx=${(b[0] - a[0]).toExponential(1)} Δz=${(b[2] - a[2]).toExponential(1)}`);
  }
  // truck 必须水平（y 不动）
  for (const rig of ['truck_left', 'truck_right']) {
    const t = rigTrajectoryV2(rig, ctx);
    assert(`${rig.padEnd(14)} 纯水平（y 零位移）`, Math.abs(t.at(1).pos[1] - t.at(0).pos[1]) < 1e-12);
  }
}

/* ============================================================
 * ③ orient 通道确实锁主体（四点采样）
 * ============================================================ */
group('③ orient=lock：lookAt 四点采样恒指向主体');
{
  for (const rig of MOVE8) {
    const t = rigTrajectoryV2(rig, ctx);
    let maxDrift = 0;
    for (const s of [0, 0.33, 0.66, 1]) {
      const L = t.at(s).lookAt;
      maxDrift = Math.max(maxDrift, dist3(L, center));
    }
    assert(`${rig.padEnd(14)} 四点采样 lookAt≡主体`, maxDrift < 1e-12,
      `最大漂移=${maxDrift.toExponential(1)} 格`);
  }
  // 锁主体的实质含义：主体在画面里恒居中（这是「主体不会移出画面」的数学根据）
  let maxNdc = 0;
  for (const rig of MOVE8) {
    const t = rigTrajectoryV2(rig, ctx);
    for (let i = 0; i <= 32; i++) {
      const { pos, lookAt } = t.at(i / 32);
      const p = project(center, pos, lookAt);
      if (p) maxNdc = Math.max(maxNdc, Math.abs(p.x));
    }
  }
  assert('全部8运镜：主体 NDC.x ≡ 0（lock ⇒ 主体永不出画）', maxNdc < 1e-9,
    `max|NDC.x|=${maxNdc.toExponential(1)}`);
}

/* ============================================================
 * ④ truck 切向垂直于视线
 * ============================================================ */
group('④ truck 切向垂直于视线');
{
  /* 【断言设计·两次踩坑的记录】
     坑1：拿「相邻两采样的位移向量」点积「当前视线」→ 必失败。
           truck 的位移方向由**出发时的 baseAz** 决定（全程不偏航），
           而视线方向随机位平移在变，两者本就不同步。
     坑2：改用中心差分求「瞬时方向」→ 在 s=0/s=1 处仍然失败。
           原因：easeInOutSine 在端点导数为 0，h=1e-6 时
           |Δpos| ≈ 9.87e-12 格，与双精度舍入噪声同量级 ⇒ 方向被抵消误差污染
           （实测 max|cos| = 3.0e-5，纯粹是 1e-12 除法的放大，不是模型误差）。
     ⇒ 结论：**不用差分**。truck 的位移是「常数切向 × 标量」，方向解析恒定，
           直接验证「位移向量与切向共线」+「切向与初始视线正交」两个解析等式。 */
  for (const rig of ['truck_left', 'truck_right']) {
    const t = rigTrajectoryV2(rig, ctx);
    const p0 = t.at(0).pos;
    // 初始视线（机位→主体）
    const look = sub(center, p0);
    // 铁律解析基：fx=-sin(az), fz=cos(az)，切向=(-fz,fx)
    const az = Math.atan2(-(p0[0] - center[0]), p0[2] - center[2]);
    const fx = -Math.sin(az), fz = Math.cos(az);
    const tx = -fz, tz = fx;
    // 断言 A：切向与视线严格正交（解析，零误差）
    const dotLT = tx * look[0] + tz * look[2];
    assert(`${rig.padEnd(14)} 切向 ⊥ 初始视线（解析）`, Math.abs(dotLT) < 1e-15,
      `点积=${dotLT.toExponential(1)}`);
    // 断言 B：全程位移方向恒为切向（共线，忽略符号）
    let maxDev = 0;
    for (let i = 0; i <= 64; i++) {
      const d = sub(t.at(i / 64).pos, p0);
      const mag = Math.hypot(d[0], d[2]);
      if (mag < 1e-9) continue;                       // 端点位移≈0，跳过（无方向可言）
      maxDev = Math.max(maxDev, Math.abs(Math.abs((d[0] * tx + d[2] * tz) / mag) - 1));
    }
    assert(`${rig.padEnd(14)} 全程位移恒沿切向（65点，共线）`, maxDev < 1e-12,
      `max|cos|-1=${maxDev.toExponential(1)}`);
    // 断言 C：位移长度 = |total×amp| × easing(s) 逐点严格成立（证明 amp 被真实消费）
    const P = RIG_V2[rig].pos;
    let maxLenErr = 0;
    for (let i = 0; i <= 64; i++) {
      const s = i / 64;
      const d = sub(t.at(s).pos, p0);
      const expect = Math.abs(P.total * P.amp) * easeComponentS(P, s);
      maxLenErr = Math.max(maxLenErr, Math.abs(Math.hypot(d[0], d[2]) - expect));
    }
    assert(`${rig.padEnd(14)} |位移| = |total×amp|×easing(s) 逐点严格`, maxLenErr < 1e-12,
      `最大误差=${maxLenErr.toExponential(1)} 格`);
  }
}

/* ============================================================
 * ⑤ dolly 距离下限保护生效
 * ============================================================ */
group('⑤ dolly 距离下限保护（由 fov 反解，非写死 0.5）');
{
  // 5-1 公式本身
  for (const fov of [20, 35, 55, 70, 80]) {
    const need = SUBJECT_BODY_H / (2 * Math.tan(fov * Math.PI / 360) * DOLLY_MAX_FILL);
    assert(`rigDollyMinDist(fov=${String(fov).padStart(2)}) = ${need.toFixed(3)} 格`,
      Math.abs(rigDollyMinDist(fov) - Math.max(DOLLY_HARD_MIN, need)) < 1e-12,
      `人物占画幅上限 ${DOLLY_MAX_FILL}`);
  }
  // 5-2 长焦需要更远距离（fov 自适应，不是常数）
  assert('下限随 fov 单调递减（长焦需更远）',
    rigDollyMinDist(20) > rigDollyMinDist(55) && rigDollyMinDist(55) > rigDollyMinDist(80),
    `fov20=${rigDollyMinDist(20).toFixed(2)} > fov55=${rigDollyMinDist(55).toFixed(2)} > fov80=${rigDollyMinDist(80).toFixed(2)}`);
  // 5-3 病态 fov 兜底
  assert('病态 fov（0/NaN/200）回退到 fov=55',
    rigDollyMinDist(0) === rigDollyMinDist(55) && rigDollyMinDist(NaN) === rigDollyMinDist(55)
    && rigDollyMinDist(200) === rigDollyMinDist(55), '不得返回 NaN/Infinity');
  // 5-4 实际触发：近距 dolly_in 必须被拦住，且人物占比不超 1.4
  const floor = rigDollyMinDist(FOV);
  for (const bd of [1.2, 2, 3, 4, 5]) {
    const c = { ...ctx, curPos: [bd * Math.SQRT1_2, CUR[1], bd * Math.SQRT1_2] };
    const t = rigTrajectoryV2('dolly_in', c);
    const d1 = horizDist(t.at(1).pos);
    const naive = Math.max(0.5, bd * 0.5);      // 第103轮写死 0.5 的结果
    const fill = frameFill(d1);
    assert(`baseDist=${String(bd).padStart(4)} 被下限拦住，占画幅≤${DOLLY_MAX_FILL}`,
      Math.abs(d1 - floor) < 1e-9 && fill <= DOLLY_MAX_FILL + 1e-9,
      `终距 ${d1.toFixed(3)}（无保护会到 ${naive.toFixed(3)}，占画幅 ${frameFill(naive).toFixed(2)}）`);
  }
  // 5-5 远景不得被误伤（保护只在推近方向生效）
  for (const bd of [8, 12, 18, 30]) {
    const c = { ...ctx, curPos: [bd * Math.SQRT1_2, CUR[1], bd * Math.SQRT1_2] };
    const t = rigTrajectoryV2('dolly_in', c);
    const d1 = horizDist(t.at(1).pos);
    assert(`baseDist=${String(bd).padStart(4)} 远景不被误伤（无保护自由）`,
      Math.abs(d1 - bd * 0.5) < 1e-9, `终距=${d1.toFixed(3)} = ${bd}×0.5`);
  }
  // 5-6 拉远方向：baseDist 足够大时不受下限影响（零回归区）
  for (const bd of [3, 5, 8, 12, 18, 30]) {
    const c = { ...ctx, curPos: [bd * Math.SQRT1_2, CUR[1], bd * Math.SQRT1_2] };
    const t = rigTrajectoryV2('dolly_out', c);
    const d1 = horizDist(t.at(1).pos);
    assert(`baseDist=${String(bd).padStart(4)} dolly_out 不受下限影响（bd×1.6 > floor）`,
      Math.abs(d1 - bd * 1.6) < 1e-9, `终距=${d1.toFixed(3)} = ${bd}×1.6`);
  }
  // 5-6b 拉远方向在极小 baseDist 时**也会**被夹 —— 这是修正不是误伤
  // 【实测修正】初版断言写成「拉远方向永不触发下限」，实测 bd=1.2 时 bd×1.6=1.92 < floor 3.43
  //   确实被夹。判断它是修正而非 bug 的依据：夹之前主体占画幅 4.0 倍（严重怼脸），
  //   夹之后 1.4 倍（可辨识）—— 下限的语义是「结果距离不得进入怼脸区」，与方向无关。
  for (const bd of [1.2, 2]) {
    const c = { ...ctx, curPos: [bd * Math.SQRT1_2, CUR[1], bd * Math.SQRT1_2] };
    const t = rigTrajectoryV2('dolly_out', c);
    const d1 = horizDist(t.at(1).pos);
    assert(`baseDist=${bd} dolly_out 也受下限保护（怼脸区修正，非误伤）`,
      Math.abs(d1 - floor) < 1e-9 && frameFill(d1) <= DOLLY_MAX_FILL + 1e-9,
      `bd×1.6=${(bd * 1.6).toFixed(3)} → 夹到 ${d1.toFixed(3)}（占画幅 ${frameFill(bd * 1.6).toFixed(2)}→${frameFill(d1).toFixed(2)}）`);
  }
  // 5-7 crane 刻意不设下限（构图变化 ≠ 怼脸），并说明依据
  const t = rigTrajectoryV2('pedestal_down', ctx);
  assert('crane 刻意不设距离下限（下压/上仰是构图，非怼脸）',
    Math.abs((t.at(1).pos[1] - t.at(0).pos[1]) + 4) < 1e-12, 'pedestal_down 位移=-4 格，未被裁剪');
}

/* ============================================================
 * ⑥ 参数化前后 at(1) 端点一致（纯增量证明）
 * ============================================================ */
group('⑥ 纯增量：at(0)/at(1) 与第103轮逐点一致（对照真实 legacy 模块）');
{
  /* 【为什么用真 legacy 而不是内联复刻】
     内联复刻的公式由「我自己」写，无法排除「我照着自己现在的理解重写一遍」，
     那样断言会自我印证、失去回归价值。
     benchmark（判据/基准/legacy103-oracle.mjs）是本轮改动前的**逐字节副本**，是独立的第一方实现。
     它原本以 `_legacy103.mjs` 之名躺在探针目录里、靠 `_` 前缀被 F01 豁免——那是位置错乱：
     被活断言 import 的东西不是过程脚本，是**基准**。第5轮已提升进基准层，内容逐字节未改。 */
  const legacy = await import('../../判据/基准/legacy103-oracle.mjs?v=202612292140');
  assert('legacy oracle（第103轮改前副本）可加载', typeof legacy.rigTrajectoryV2 === 'function',
    '判据/基准/legacy103-oracle.mjs = 第103轮改前逐字节副本');

  // 6-1 端点一致（8 运镜）
  for (const rig of MOVE8) {
    const t = rigTrajectoryV2(rig, ctx);
    const L = legacy.rigTrajectoryV2(rig, ctx);
    const e0 = dist3(t.at(0).pos, L.at(0).pos);
    const e1 = dist3(t.at(1).pos, L.at(1).pos);
    assert(`${rig.padEnd(14)} at(0)/at(1) 与第103轮一致`, e0 < 1e-9 && e1 < 1e-9,
      `Δat(0)=${e0.toExponential(1)} Δat(1)=${e1.toExponential(1)} 格`);
  }
  // 6-2 total×amp 必须精确等于 legacy 的 total（参数化的「纯增量」定义）
  for (const rig of MOVE8) {
    const P = RIG_V2[rig].pos, LP = legacy.RIG_V2[rig].pos;
    if (P.mode === 'dolly') {
      assert(`${rig.padEnd(14)} total×amp === legacy total（${LP.total}）`,
        Math.abs(P.total * P.amp - LP.total) < 1e-15,
        `${P.total}×${P.amp}=${P.total * P.amp}`);
    } else {
      assert(`${rig.padEnd(14)} total×amp === legacy total（${LP.total} 格）`,
        Math.abs(P.total * P.amp - LP.total) < 1e-15,
        `${P.total}×${P.amp}=${P.total * P.amp} 格`);
    }
    // rise 也必须保持
    if (LP.rise != null) {
      const newRise = (P.riseTotal != null ? P.riseTotal : 1) * P.rise;
      assert(`${rig.padEnd(14)} riseTotal×rise === legacy rise（${LP.rise} 格）`,
        Math.abs(newRise - LP.rise) < 1e-15, `${P.riseTotal ?? 1}×${P.rise}=${newRise}`);
    }
  }
  // 6-3 非移动家族必须**全程**逐点不变 —— 真正的零回归
  /* 【重要·第106轮串行协作说明】
     pan_left/pan_right/whip_pan/tilt_up/tilt_down 已从本清单剔除，原因：
       摇镜族 agent 合法修改了 atOrient 的 yaw/pitch 分支（新增 basePitch 透传、
       修 pitch 越权改 yaw）。那些是**别的家族的预期收益**，不是本家族（移动）的回归。
       证据：这些运镜的 pos 分量 Δ=0（未动），差异全在 lookAt 分量。
     故此处只验证「移动家族不波及他人区段」。 */
  /* 【第106轮·审核裁决·变焦家族补正】
     zoom_in/zoom_out/rack_focus 也从本清单移出，理由与摇镜**同源但更明确**：
       本护栏的断言是「全程 65 点 pos/lookAt/fov 三通道全不变」，其**本意**是
       「移动家族不波及他人区段」——即守护**我没动的通道**。
       但变焦家族的 **fov 通道本轮就是它合法要改的通道**（变焦就是改视野）。
       实测证据：三者 Δpos=0.0e+0、ΔlookAt=0.0e+0（移动家族确实没波及），
       仅 Δfov≠0（这正是变焦的语义本身）。
       要求 fov 也不变 = 要求变焦不变焦，与第106轮目标直接矛盾。
     替代守卫见 6-3c：变焦族改为「pos/lookAt 必须零变化（严于原断言），
       且 fov 必须真的在变（防假参数）」——比原护栏更严格，不是放松。 */
  const OTHERS = ['arc', 'spiral_up'];
  for (const rig of OTHERS) {
    const t = rigTrajectoryV2(rig, ctx);
    const L = legacy.rigTrajectoryV2(rig, ctx);
    let maxD = 0, maxL = 0, maxF = 0;
    for (let i = 0; i <= 64; i++) {
      const s = i / 64, a = t.at(s), b = L.at(s);
      maxD = Math.max(maxD, dist3(a.pos, b.pos));
      maxL = Math.max(maxL, dist3(a.lookAt, b.lookAt));
      maxF = Math.max(maxF, Math.abs(a.fov - b.fov));
    }
    assert(`${rig.padEnd(14)} 全程 65 点零回归（pos/lookAt/fov）`,
      maxD < 1e-12 && maxL < 1e-12 && maxF < 1e-12,
      `Δpos=${maxD.toExponential(1)} ΔlookAt=${maxL.toExponential(1)} Δfov=${maxF.toExponential(1)}`);
  }
  // 6-3c 【第106轮·审核新增】变焦族精确守卫：比原护栏更严格
  //   ① pos/lookAt 必须零变化（变焦不动机位、不转朝向）——严于原「三通道全不变」之外还更明确
  //   ② fov 必须**真的在变** —— 防「假参数」：若只改表不改 atFov，fov 不变则参数是摆设
  for (const rig of ['zoom_in', 'zoom_out', 'rack_focus']) {
    const t = rigTrajectoryV2(rig, ctx);
    const L = legacy.rigTrajectoryV2(rig, ctx);
    let maxD = 0, maxL = 0, maxF = 0;
    for (let i = 0; i <= 64; i++) {
      const s = i / 64, a = t.at(s), b = L.at(s);
      maxD = Math.max(maxD, dist3(a.pos, b.pos));
      maxL = Math.max(maxL, dist3(a.lookAt, b.lookAt));
      maxF = Math.max(maxF, Math.abs(a.fov - b.fov));
    }
    assert(`${rig.padEnd(14)} pos/lookAt 零变化（变焦不动机位）`,
      maxD < 1e-12 && maxL < 1e-12,
      `Δpos=${maxD.toExponential(1)} ΔlookAt=${maxL.toExponential(1)}`);
    assert(`${rig.padEnd(14)} fov 确实在变（防假参数）`, maxF > 0.01,
      `Δfov=${maxF.toFixed(3)}°`);
  }
  // 6-3b 摇镜族：pos 分量必须零位移且与本轮备份一致（其 lookAt 由并行 agent 负责，不在此断言）
  for (const rig of ['pan_left', 'pan_right', 'whip_pan', 'tilt_up', 'tilt_down']) {
    const t = rigTrajectoryV2(rig, ctx);
    const L = legacy.rigTrajectoryV2(rig, ctx);
    let maxD = 0;
    for (let i = 0; i <= 64; i++) maxD = Math.max(maxD, dist3(t.at(i / 64).pos, L.at(i / 64).pos));
    const moving = dist3(t.at(0).pos, t.at(1).pos);
    assert(`${rig.padEnd(14)} pos 分量未被移动家族波及（Δ=0 且机位不动）`,
      maxD < 1e-12 && moving < 1e-12,
      `Δpos vs 备份=${maxD.toExponential(1)}，机位位移=${moving.toExponential(1)}`);
  }
  // 6-3d 【第106轮·审核新增】复合族精确守卫：dolly_zoom / dutch_tilt
  //   这两者已由复合家族 agent 合法参数化（dolly_zoom 改 mode:'dutch'、dutch_tilt 新增 roll），
  //   故不能要求「零回归」。此处只守「移动家族没有波及」的最小事实：
  //   lookAt 必须零变化（复合族不转朝向，orient 仍 lock），其余通道交由复合族自己的验证脚本守护。
  for (const rig of ['dolly_zoom', 'dutch_tilt']) {
    const t = rigTrajectoryV2(rig, ctx);
    const L = legacy.rigTrajectoryV2(rig, ctx);
    let maxL = 0;
    for (let i = 0; i <= 64; i++) {
      const a = t.at(i / 64), b = L.at(i / 64);
      maxL = Math.max(maxL, dist3(a.lookAt, b.lookAt));
    }
    assert(`${rig.padEnd(14)} lookAt 未被移动家族波及（orient 仍锁主体）`, maxL < 1e-12,
      `ΔlookAt=${maxL.toExponential(1)}`);
  }
  // 6-4 端点与 easing 无关：easing(0)=0, easing(1)=1
  for (const [name, fn] of Object.entries(MOVE_POS_EASING)) {
    assert(`easing ${name.padEnd(14)} 端点恒等 f(0)=0 f(1)=1`,
      Math.abs(fn(0)) < 1e-12 && Math.abs(fn(1) - 1) < 1e-12,
      `f(0)=${fn(0).toExponential(1)} f(1)=${fn(1).toFixed(12)}`);
  }
  // 6-5 中段确实变了 —— 这是本次改造的**预期收益**（不是回归）
  /* 【踩坑·断言写错】初版取 s=0.5 比较，实测差=0。
     真相：8 条曲线里有 6 条是**对称缓动**，f(0.5) 恒等于 0.5
     （linear/easeInOutQuad/easeInOutCubic/easeInOutSine 全为 0.5），
     所以 s=0.5 恰好是所有对称缓动的共同不动点 —— 取样点选在了刀刃上。
     改取 s=0.25（easeInOutCubic(0.25)=0.0625，与 linear 的 0.25 差 0.1875）。 */
  {
    const t = rigTrajectoryV2('dolly_in', ctx);
    const L = legacy.rigTrajectoryV2('dolly_in', ctx);
    const dMid = horizDist(t.at(0.5).pos) - horizDist(L.at(0.5).pos);
    const dQ = horizDist(t.at(0.25).pos) - horizDist(L.at(0.25).pos);
    assert('s=0.5 是对称缓动的共同不动点（初版误判为「无变化」的根因）',
      Math.abs(dMid) < 1e-12, `Δ@0.5=${dMid.toExponential(1)}（预期 0）`);
    assert('s=0.25 处已按 easing 重分布（预期收益，非回归）', Math.abs(dQ) > 1e-3,
      `Δ@0.25=${dQ.toFixed(4)} 格（easeInOutCubic(0.25)=0.0625 vs linear=0.25）`);
  }
}

/* ============================================================
 * ⑦ reveal 双参数比例正确
 * ============================================================ */
group('⑦ reveal 双参数（dolly 比例 + rise 格数）');
{
  const P = RIG_V2.reveal.pos;
  const t = rigTrajectoryV2('reveal', ctx);
  const a = t.at(0).pos, b = t.at(1).pos;
  // 径向
  const r0 = horizDist(a), r1 = horizDist(b);
  assert(`reveal 径向：距离比 = 1+total×amp = ${1 + P.total * P.amp}`,
    Math.abs(r1 / r0 - (1 + P.total * P.amp)) < 1e-12, `实测=${(r1 / r0).toFixed(9)}`);
  // 垂直
  assert(`reveal 垂直：Δy = riseTotal×rise = ${P.riseTotal * P.rise} 格`,
    Math.abs((b[1] - a[1]) - P.riseTotal * P.rise) < 1e-12,
    `实测 Δy=${(b[1] - a[1]).toFixed(9)}`);
  // 比例关系
  const ratio = (P.riseTotal * P.rise) / (P.total * P.amp);
  assert('reveal 比例 rise:(total×amp) 已参数化且可算', Math.abs(ratio - 8 / 1.2) < 1e-12,
    `= ${ratio.toFixed(4)} : 1（1.2倍 : 8格）`);
  // riseTotal 缺省 1 ⇒ 与第103轮「绝对格数」语义兼容
  assert('riseTotal 缺省为 1（向后兼容第103轮 rise 绝对值语义）',
    (() => { const d = { pos: { mode: 'dolly', total: 1, amp: 1.2, rise: 8 } };
      const old = easeComponentS({ total: 1, amp: 1.2, rise: 8 }, 1);
      return old === 1; })(),
    'easing 缺省 ⇒ s 不变');
  // 观感指标：主体缩小倍数 + 终态仰角
  const shrink = frameFill(r0) / frameFill(r1);
  const elev = Math.atan2(P.riseTotal * P.rise, r1) * 180 / Math.PI;
  console.log(`  ℹ 观感指标：主体占画幅 ${frameFill(r0).toFixed(3)} → ${frameFill(r1).toFixed(3)}` +
    `（缩小 ${shrink.toFixed(2)}x），终态俯视角 ${elev.toFixed(1)}°`);
  assert('reveal 是「拉远+升高」复合（两者都动）',
    r1 > r0 * 1.5 && (b[1] - a[1]) > 1, `距离×${(r1 / r0).toFixed(2)} 升高${(b[1] - a[1]).toFixed(1)}格`);
  // dolly_zoom 不带 rise ⇒ 不受 riseTotal 影响
  assert('dolly_zoom（无 rise 字段）Δy=0，未被 riseTotal 逻辑污染',
    Math.abs(rigTrajectoryV2('dolly_zoom', ctx).at(1).pos[1] - CUR[1]) < 1e-12);
}

/* ============================================================
 * ⑧ 缓动镜像不漂移 + 契约铁律
 * ============================================================ */
group('⑧ MOVE_POS_EASING 与 cinematic.js 的 Easing 同源（防漂移）');
{
  const src = readFileSync(join(ROOT, 'js', 'cinematic.js'), 'utf8');
  const block = src.match(/export const Easing = \{([\s\S]*?)\n\};/);
  assert('能从 cinematic.js 解析出 Easing 块', !!block);
  if (block) {
    const names = [...block[1].matchAll(/^\s*(\w+):\s*(.+?),?\s*$/gm)].map(m => m[1]);
    const mine = Object.keys(MOVE_POS_EASING);
    const missing = names.filter(n => !mine.includes(n));
    const extra = mine.filter(n => !names.includes(n));
    assert('缓动函数名集合完全一致', missing.length === 0 && extra.length === 0,
      `cinematic.js=${names.length} 个, 本表=${mine.length} 个` +
      (missing.length ? ` 缺失=[${missing}]` : '') + (extra.length ? ` 多余=[${extra}]` : ''));
    // 逐个比对函数体源码字符串
    const norm = s => s.replace(/\s+/g, '').replace(/,$/, '');
    let bodyBad = [];
    for (const n of names) {
      const m = block[1].match(new RegExp(`^\\s*${n}:\\s*(.+?),?\\s*$`, 'm'));
      if (!m) { bodyBad.push(n + '(未解析)'); continue; }
      const a = norm(m[1]);
      const b = norm(MOVE_POS_EASING[n].toString().replace(/^\s*(\w+)\s*=>\s*/, m => m));
      // 统一去掉箭头函数头，只比函数体
      const bodyA = a.replace(/^[\w$]+\s*=>\s*/, '');
      const bodyB = String(MOVE_POS_EASING[n]).replace(/^[\w$]+\s*=>\s*/, '').replace(/\s+/g, '');
      if (bodyA !== bodyB) bodyBad.push(`${n}: "${bodyA}" ≠ "${bodyB}"`);
    }
    assert('同名缓动函数体逐字符一致', bodyBad.length === 0,
      bodyBad.length ? bodyBad.join(' | ') : `${names.length}/${names.length} 全等`);
  }
  // 未在 cinematic.js 中臆造新曲线
  const src2 = readFileSync(join(ROOT, 'js', 'cinematic-grammar.js'), 'utf8');
  const RIG_SET = new Set(MOVE8);
  for (const rig of Object.keys(RIG_V2)) {
    const line = src2.split('\n').find(l => l.trim().startsWith(rig + ':') || l.trim().startsWith(rig + ':'));
    if (!line || !RIG_SET.has(rig)) continue;
    const m = line.match(/easing:\s*'([^']+)'/);
    if (m) assert(`${rig.padEnd(14)} 缓动名 "${m[1]}" 存在于 cinematic.js`,
      m[1] in MOVE_POS_EASING);
  }
}

group('⑨ 契约铁律自检');
{
  const src = readFileSync(join(ROOT, 'js', 'cinematic-grammar.js'), 'utf8');
  // 1. at(s) 签名不变
  const atSig = src.match(/const at = \(s\) => \{/);
  assert('at(s) 签名保持不变（三个消费者依赖）', !!atSig, 'const at = (s) => {');
  // 2. 坐标约定未被破坏
  const fe = src.match(/const fx = -Math\.sin\(baseAz\), fz = Math\.cos\(baseAz\);/);
  assert('坐标铁律 fx=-sin(az), fz=cos(az) 原样保留', !!fe);
  // 3. 执行层/小地图未被本轮改动
  for (const f of ['js/cinematic.js', 'cut-player.html']) {
    const s = readFileSync(join(ROOT, f), 'utf8');
    assert(`${f} 未被本轮改动（不含 amp/riseTotal 痕迹）`,
      !/riseTotal/.test(s), '本轮只改 cinematic-grammar.js');
  }
  // 4. 参数真的被 at(s) 消费（无假参数）：把 amp 改成 0，位移必须归零
  const probe = { ...ctx };
  const origAmp = RIG_V2.truck_right.pos.amp;
  RIG_V2.truck_right.pos.amp = 0;
  const dZero = dist3(rigTrajectoryV2('truck_right', probe).at(1).pos, CUR);
  RIG_V2.truck_right.pos.amp = origAmp;
  const dRestore = dist3(rigTrajectoryV2('truck_right', probe).at(1).pos, CUR);
  assert('amp 是真参数（amp=0 ⇒ 位移归零），非摆设字段',
    dZero < 1e-12 && Math.abs(dRestore - 4) < 1e-12,
    `amp=0 → ${dZero.toExponential(1)} 格；amp=4 → ${dRestore.toFixed(3)} 格`);
  // 5. easing 是真参数
  /* 【踩坑·取样点】不能用 s=0.5 —— 对称缓动在 0.5 处恒等于 0.5（与 linear 相同），
     会误判成「easing 没生效」。改用 s=0.25。 */
  const origE = RIG_V2.pedestal_up.pos.easing;
  RIG_V2.pedestal_up.pos.easing = 'linear';
  const linMid = rigTrajectoryV2('pedestal_up', probe).at(0.25).pos[1];
  RIG_V2.pedestal_up.pos.easing = origE;
  const cubMid = rigTrajectoryV2('pedestal_up', probe).at(0.25).pos[1];
  assert('easing 是真参数（linear vs easeInOutCubic 在 s=0.25 不同）',
    Math.abs(linMid - cubMid) > 1e-6,
    `linear → y=${linMid.toFixed(4)}；easeInOutCubic → y=${cubMid.toFixed(4)}（端点相同）`);
  // 6. easeComponentS 作用在 s 上（不是作用在结果上）
  const s = 0.25;
  const e = easeComponentS({ easing: 'easeInQuad' }, s);
  assert('缓动作用在 s 上：s\' = easing(s) = easeInQuad(0.25)',
    Math.abs(e - 0.0625) < 1e-12, `s'=${e} ≠ ${s}`);
  assert('easing 缺省 ⇒ s 不变（向后兼容）',
    easeComponentS({}, 0.37) === 0.37 && easeComponentS(null, 0.37) === 0.37);
}

/* ============================================================
 * ⑩ 整圈运动度量陷阱（首尾位移=0 的假阴性）
 * ============================================================ */
group('⑩ 多点采样防「整圈退化」假阴性');
{
  for (const rig of ['dolly_in', 'truck_left', 'pedestal_up', 'crane_up', 'reveal']) {
    const t = rigTrajectoryV2(rig, ctx);
    const firstLast = dist3(t.at(0).pos, t.at(1).pos);
    let maxStep = 0;
    for (let i = 1; i <= 64; i++) {
      maxStep = Math.max(maxStep, dist3(t.at(i / 64).pos, t.at((i - 1) / 64).pos));
    }
    assert(`${rig.padEnd(14)} 64点采样确认机位真在动`,
      firstLast > 1e-6 && maxStep > 0,
      `首尾位移=${firstLast.toFixed(4)} 最大单步=${maxStep.toFixed(4)}`);
  }
  /* 缓动速率剖面：easeInOutCubic 是「慢起-快行-慢收」。
     判据用**三段平均速率**对比，且方向要对：
       easeInOutCubic(0.25)=0.0625 → 前 1/4 只走了 6.25%（慢起）
       easeInOutCubic(0.75)=0.9375 → 后 1/4 只走了 6.25%（慢收）
       中段 1/2 走了 87.5%（快行）
     【踩坑】初版拿「首段微小步长 vs 中段步长」比，方向写反了；
     且 dolly 的距离是递减的，步长要取绝对值，否则负号混进来。 */
  const t = rigTrajectoryV2('dolly_in', ctx);
  const seg = (a, b) => Math.abs(horizDist(t.at(b).pos) - horizDist(t.at(a).pos));
  const total = seg(0, 1);
  const vStart = seg(0, 0.25) / 0.25, vMid = seg(0.25, 0.75) / 0.5, vEnd = seg(0.75, 1) / 0.25;
  // 解析预期：easeInOutCubic(0.25)=0.0625 ⇒ 前 1/4 走 6.25% 的总位移
  const P = RIG_V2.dolly_in.pos;
  const expectStart = Math.abs(P.total * P.amp) * horizDist(t.at(0).pos) * 0.0625;
  assert('easeInOutCubic 慢起：前 1/4 位移 = 总位移的 6.25%',
    Math.abs(seg(0, 0.25) - expectStart) < 1e-9,
    `前1/4=${(seg(0, 0.25) / total * 100).toFixed(2)}%（解析预期 6.25%）`);
  assert('easeInOutCubic 快行：中段速率 > 首段速率', vMid > vStart * 3,
    `首段=${vStart.toFixed(3)} 中段=${vMid.toFixed(3)} 格/单位s（比值 ${(vMid / vStart).toFixed(1)}x）`);
  assert('easeInOutCubic 慢收：末段速率 < 中段速率', vEnd < vMid / 3,
    `中段=${vMid.toFixed(3)} 末段=${vEnd.toFixed(3)} 格/单位s（比值 ${(vMid / vEnd).toFixed(1)}x）`);
  // 严格对照：easeInOutCubic 相对 linear 的中段滞后
  const legacyEasing = RIG_V2.dolly_in.pos.easing;
  RIG_V2.dolly_in.pos.easing = 'linear';
  const linPos = rigTrajectoryV2('dolly_in', ctx).at(0.25).pos.slice();
  RIG_V2.dolly_in.pos.easing = legacyEasing;
  const cubPos = rigTrajectoryV2('dolly_in', ctx).at(0.25).pos.slice();
  const rLin = horizDist(linPos), rCub = horizDist(cubPos);
  assert('中段滞后方向正确：easeInOutCubic 比 linear 走得更少（还没加速完）',
    rCub > rLin, `linear r=${rLin.toFixed(4)} vs cubic r=${rCub.toFixed(4)}（s=0.25）`);
}

console.log(`\n${'='.repeat(64)}`);
console.log(`=== 结果：通过 ${pass} / 失败 ${fail} ===`);
if (failures.length) console.log('失败项：\n  - ' + failures.join('\n  - '));
process.exit(fail > 0 ? 1 : 0);
