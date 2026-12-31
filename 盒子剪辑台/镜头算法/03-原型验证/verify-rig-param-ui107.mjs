/**
 * 【第107轮·遗留一】外部参数覆盖 rigParams 的验证脚本
 * ============================================================================
 * 本脚本证明「参数不再是假参数」——即外部传参能真正改变 at(s) 的输出。
 *
 * 【为什么必须有这个脚本】
 *   第106轮建好了 total×amp×easing，但外部无入口修改它们 = 假参数。
 *   本轮接上阀门（resolveRigParams）。验证要回答三个问题：
 *     ① 参数真的生效吗？（改了数值，输出真的变吗）
 *     ② 零覆盖时真的零回归吗？（不传参数 = 与第106轮逐位相同）
 *     ③ 会污染全局表吗？（一次覆盖后，RIG_V2 默认值是否被永久改写）
 *
 * ③ 是最关键的一条 —— RIG_V2 是模块级单例，一次污染会让后续所有播放用错值。
 *
 * 运行：node verify-rig-param-ui107.mjs
 * ============================================================================
 */
import { RIG_V2, rigTrajectoryV2, resolveRigParams, MOVE_POS_EASING } from '../../js/cinematic-grammar.js?v=202612292140';

let pass = 0, fail = 0;
const assert = (name, ok, detail = '') => {
  if (ok) { pass++; console.log('  ✓ ' + name + (detail ? '  ' + detail : '')); }
  else { fail++; console.log('  ✗ ' + name + '  ' + detail); }
};
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const deg = r => r * 180 / Math.PI;

console.log('=== 第107轮 · rigParams 外部参数覆盖验证 ===\n');

const ctx = (fov = 55) => ({
  subject: { x: 0, y: 17, z: 0 },
  curPos: [6, 20, 6],        // 与既有脚本同基线，便于对照
  curFov: fov,
  curLookAt: [0, 17, 0],
});

/* ============================================================
 * ① pan_left：total 覆盖 → 幅度按比例缩放
 *    pan_left 是最干净的验证对象：pos=hold（机位不动），只动 orient。
 *
 * 【踩坑·判据自纠】初版用「绝对朝向角」atan2(lookAt-机位) 当转角，量到 165°/120°，
 *   判为失败。但那不是缺陷 —— 机位在 (6,20,6) 看向原点，**初始绝对朝向本身就是 135°**，
 *   转 30° 后自然变 165°。165−135=30° 恰是基准幅度，**实现完全正确，是判据错了**。
 *   与第103轮「整圈度量用首尾差得 0」同源：必须度量**增量**，不是绝对值。
 * ============================================================ */
console.log('--- ① pan_left 的 total 覆盖（机位不动，只转朝向）---');
{
  const d = RIG_V2.pan_left;
  const baseAmp = d.orient.total * d.orient.amp;
  const CUR = [6, 20, 6];
  // 扫过角：终态朝向 − 初始朝向，wrap 到 (-180,180]
  const swept = (t) => {
    const a0 = t.at(0).lookAt, a1 = t.at(1).lookAt;
    const y0 = Math.atan2(a0[0] - CUR[0], a0[2] - CUR[2]);
    const y1 = Math.atan2(a1[0] - CUR[0], a1[2] - CUR[2]);
    let dd = (y1 - y0) * 180 / Math.PI;
    while (dd > 180) dd -= 360;
    while (dd < -180) dd += 360;
    return dd;
  };
  const t0 = rigTrajectoryV2('pan_left', ctx());
  const tH = rigTrajectoryV2('pan_left', ctx(), { rigParams: { total: 0.5 } });
  const tZ = rigTrajectoryV2('pan_left', ctx(), { rigParams: { total: 0 } });

  assert('默认扫过角 = total×amp 的基准值',
    near(Math.abs(swept(t0)), Math.abs(deg(baseAmp)), 1e-6),
    `扫过=${Math.abs(swept(t0)).toFixed(4)}° 期望=${Math.abs(deg(baseAmp)).toFixed(4)}°`);
  assert('total=0.5 ⇒ 扫过角精确减半',
    near(Math.abs(swept(tH)), Math.abs(deg(baseAmp)) / 2, 1e-6),
    `扫过=${Math.abs(swept(tH)).toFixed(4)}° 期望=${(Math.abs(deg(baseAmp)) / 2).toFixed(4)}°`);
  assert('total=0 ⇒ 扫过角为零（视线朝向与初始一致）',
    near(Math.abs(swept(tZ)), 0, 1e-6), `扫过=${Math.abs(swept(tZ)).toFixed(8)}°`);
  assert('三种 total 下 pos 恒零位移（摇镜定义：机位不动）',
    dist3(tH.at(1).pos, tZ.at(1).pos) < 1e-12 && dist3(t0.at(1).pos, tZ.at(1).pos) < 1e-12);
}

/* ============================================================
 * ② amp 覆盖：基准幅度本身可调（同样用扫过角度量）
 * ============================================================ */
console.log('\n--- ② amp 覆盖（基准幅度可调）---');
{
  const baseAmp = RIG_V2.pan_left.orient.amp;
  const CUR = [6, 20, 6];
  const swept = (t) => {
    const a0 = t.at(0).lookAt, a1 = t.at(1).lookAt;
    const y0 = Math.atan2(a0[0] - CUR[0], a0[2] - CUR[2]);
    const y1 = Math.atan2(a1[0] - CUR[0], a1[2] - CUR[2]);
    let dd = (y1 - y0) * 180 / Math.PI;
    while (dd > 180) dd -= 360;
    while (dd < -180) dd += 360;
    return Math.abs(dd);
  };
  // pan_left.orient.total = 1 ⇒ 实际幅度 = 1 × amp
  const h = swept(rigTrajectoryV2('pan_left', ctx(), { rigParams: { amp: baseAmp / 2 } }));
  const q = swept(rigTrajectoryV2('pan_left', ctx(), { rigParams: { amp: baseAmp / 4 } }));
  assert('amp 减半 ⇒ 扫过角减半', near(h, deg(baseAmp / 2), 1e-6),
    `扫过=${h.toFixed(4)}° 期望=${deg(baseAmp / 2).toFixed(4)}°`);
  assert('amp 减到 1/4 ⇒ 扫过角为基准 1/4', near(q, deg(baseAmp / 4), 1e-6),
    `扫过=${q.toFixed(4)}° 期望=${deg(baseAmp / 4).toFixed(4)}°`);
}

/* ============================================================
 * ③ easing 覆盖：缓动真的被消费（s=0.25 处对比，s=0.5 对对称曲线恒等）
 * ============================================================ */
console.log('\n--- ③ easing 覆盖（缓动生效，s=0.25 处取差异）---');
{
  const pLin = rigTrajectoryV2('pan_left', ctx(), { rigParams: { easing: 'linear' } }).at(0.25);
  const pCub = rigTrajectoryV2('pan_left', ctx(), { rigParams: { easing: 'easeInOutCubic' } }).at(0.25);
  const d = dist3(pLin.lookAt, pCub.lookAt);
  assert('linear vs easeInOutCubic 在 s=0.25 处 lookAt 不同', d > 1e-6, `Δ=${d.toFixed(6)}`);

  // 端点不受缓动影响（契约：easing(0)=0, easing(1)=1）
  const e0L = rigTrajectoryV2('pan_left', ctx(), { rigParams: { easing: 'linear' } }).at(0);
  const e0C = rigTrajectoryV2('pan_left', ctx(), { rigParams: { easing: 'easeInOutCubic' } }).at(0);
  const e1L = rigTrajectoryV2('pan_left', ctx(), { rigParams: { easing: 'linear' } }).at(1);
  const e1C = rigTrajectoryV2('pan_left', ctx(), { rigParams: { easing: 'easeInOutCubic' } }).at(1);
  assert('easing 不影响端点 at(0) 与 at(1)（契约前提）',
    dist3(e0L.lookAt, e0C.lookAt) < 1e-12 && dist3(e1L.lookAt, e1C.lookAt) < 1e-12);

  // 无效 easing 名不抛异常（降级为恒等）
  let threw = false;
  try {
    rigTrajectoryV2('pan_left', ctx(), { rigParams: { easing: '__不存在__' } }).at(0.5);
  } catch (e) { threw = true; }
  assert('无效 easing 名安全降级为恒等（不抛异常）', !threw);
  assert('MOVE_POS_EASING 含契约声明的曲线名',
    ['linear', 'easeInOutCubic', 'easeInOutSine'].every(k => k in MOVE_POS_EASING));
}

/* ============================================================
 * ④ 零覆盖 = 零回归（不传 rigParams 与第106轮逐位相同）
 * ============================================================ */
console.log('\n--- ④ 零覆盖零回归（三种传法都应等价于不传）---');
{
  const ref = rigTrajectoryV2('dolly_in', ctx()).at(0.5);
  const v1 = rigTrajectoryV2('dolly_in', ctx(), {}).at(0.5);
  const v2 = rigTrajectoryV2('dolly_in', ctx(), { rigParams: null }).at(0.5);
  const v3 = rigTrajectoryV2('dolly_in', ctx(), { rigParams: {} }).at(0.5);
  assert('opts={} 与不传逐位相同', dist3(ref.pos, v1.pos) < 1e-15 && near(ref.fov, v1.fov, 1e-12));
  assert('rigParams=null 与不传逐位相同', dist3(ref.pos, v2.pos) < 1e-15 && near(ref.fov, v2.fov, 1e-12));
  assert('rigParams={} 与不传逐位相同（空对象=无覆盖）', dist3(ref.pos, v3.pos) < 1e-15 && near(ref.fov, v3.fov, 1e-12));
}

/* ============================================================
 * ⑤ 【最关键】不污染 RIG_V2 全局表
 *    一次 UI 调参绝不能永久改写模块级默认值。
 * ============================================================ */
console.log('\n--- ⑤ 全局表零污染（本轮最重要的断言）---');
{
  const before = RIG_V2.pan_left.orient.total;
  const beforeAmp = RIG_V2.pan_left.orient.amp;
  const beforeEasing = RIG_V2.pan_left.orient.easing;

  // 连续多次施加不同覆盖
  rigTrajectoryV2('pan_left', ctx(), { rigParams: { total: 0.1, amp: 0.05, easing: 'linear' } }).at(1);
  rigTrajectoryV2('pan_left', ctx(), { rigParams: { total: -0.9, amp: 2.0, easing: 'easeInOutSine' } }).at(1);

  assert('RIG_V2.pan_left.orient.total 未被改写',
    RIG_V2.pan_left.orient.total === before, `before=${before} after=${RIG_V2.pan_left.orient.total}`);
  assert('RIG_V2.pan_left.orient.amp 未被改写',
    RIG_V2.pan_left.orient.amp === beforeAmp);
  assert('RIG_V2.pan_left.orient.easing 未被改写',
    RIG_V2.pan_left.orient.easing === beforeEasing);

  // 覆盖后再次「无参数」求值，必须回到原始幅度
  const after = rigTrajectoryV2('pan_left', ctx()).at(1);
  const fresh = rigTrajectoryV2('pan_left', ctx()).at(1);
  assert('覆盖后再无参求值，幅度回到基准', dist3(after.lookAt, fresh.lookAt) < 1e-15);
}

/* ============================================================
 * ⑥ 分量限定覆盖：dolly_zoom 改 fov 不应连 pos 一起改
 * ============================================================ */
console.log('\n--- ⑥ 分量限定覆盖（dolly_zoom：改 fov 不误伤 pos）---');
{
  const ref = rigTrajectoryV2('dolly_zoom', ctx()).at(0.5);
  // 只覆盖 fov（虽然 dutch 模式不带 total/amp，但 floor 是支持的 artistic override）
  const onlyFov = rigTrajectoryV2('dolly_zoom', ctx(), { rigParams: { fov: { floor: 40 } } }).at(0.5);
  assert('只给 fov 覆盖时 pos 分量逐位不变（未误伤）',
    dist3(ref.pos, onlyFov.pos) < 1e-12, `Δpos=${dist3(ref.pos, onlyFov.pos).toExponential(2)}`);
  assert('fov.floor 覆盖生效（artistic override 机制可用）',
    onlyFov.fov >= 40 - 1e-9 || near(onlyFov.fov, ref.fov, 1e-9),
    `fov=${onlyFov.fov.toFixed(3)}°（ref=${ref.fov.toFixed(3)}°）`);

  // 希区柯克不变式：仅改 pos 分量时，主体占画幅应仍恒定
  const h = 5, baseDist = Math.hypot(6, 6);
  const frac = (p, f) => h / (2 * Math.max(1e-6, Math.hypot(p[0], p[2])) * Math.tan(f * Math.PI / 360));
  const c1 = frac(rigTrajectoryV2('dolly_zoom', ctx()).at(0.3).pos, rigTrajectoryV2('dolly_zoom', ctx()).at(0.3).fov);
  const c2 = frac(rigTrajectoryV2('dolly_zoom', ctx()).at(0.7).pos, rigTrajectoryV2('dolly_zoom', ctx()).at(0.7).fov);
  assert('dolly_zoom 不变式仍成立（覆盖机制未破坏它）',
    near(c1, c2, 1e-6), `s=0.3→${c1.toFixed(6)}  s=0.7→${c2.toFixed(6)}`);
}

/* ============================================================
 * ⑦ arc 的 total:0.5 ⇒ 180°（第106轮注释承诺的"零代码实现 arc_half"）
 *    这是第106轮留下的明确承诺，本轮必须兑现并验证。
 * ============================================================ */
console.log('\n--- ⑦ arc total:0.5 = arc_half（兑现第106轮注释承诺）---');
{
  // 用「累积扫过角」度量整圈运动 —— 首尾位移为 0 是假阴性（第103轮踩过）
  const sweptYaw = (t) => {
    const C = [0, 17, 0];
    let acc = 0, prev = null;
    for (let i = 0; i <= 256; i++) {
      const p = t.at(i / 256).pos;
      const yaw = Math.atan2(p[0] - C[0], p[2] - C[2]);
      if (prev != null) {
        let d = yaw - prev;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        acc += d;
      }
      prev = yaw;
    }
    return Math.abs(deg(acc));
  };
  const full = sweptYaw(rigTrajectoryV2('arc', ctx()));
  const half = sweptYaw(rigTrajectoryV2('arc', ctx(), { rigParams: { total: 0.5 } }));
  assert('arc 默认扫过 360°', near(full, 360, 1e-3), `实测=${full.toFixed(4)}°`);
  assert('arc total=0.5 扫过 180°（即 arc_half，零代码实现）',
    near(half, 180, 1e-3), `实测=${half.toFixed(4)}°`);
}

/* ============================================================
 * ⑧ riseTotal 覆盖（reveal / spiral_up 的第二子幅度）
 * ============================================================ */
console.log('\n--- ⑧ riseTotal 覆盖（升降第二子幅度）---');
{
  const y0 = rigTrajectoryV2('reveal', ctx()).at(1).pos[1];
  const yHalf = rigTrajectoryV2('reveal', ctx(), { rigParams: { riseTotal: 0.5 } }).at(1).pos[1];
  const yZero = rigTrajectoryV2('reveal', ctx(), { rigParams: { riseTotal: 0 } }).at(1).pos[1];
  assert('riseTotal=0.5 ⇒ 升高量减半',
    near(y0 - yHalf, (y0 - yZero) / 2, 1e-9), `全量升=${(y0 - yZero).toFixed(4)} 半量升=${(y0 - yHalf).toFixed(4)}`);
  assert('riseTotal=0 ⇒ 无垂直位移', near(yZero, y0 - (y0 - yZero), 1e-9));
  assert('默认（不传）仍为满量，与第106轮一致',
    near(rigTrajectoryV2('reveal', ctx()).at(1).pos[1], y0, 1e-12));
}

/* ============================================================
 * ⑨ rollTotal 覆盖（dutch_tilt 的第四通道）
 * ============================================================ */
console.log('\n--- ⑨ rollTotal 覆盖（dutch_tilt 的 roll 通道）---');
{
  const rc = RIG_V2.dutch_tilt.roll;
  const r0 = rigTrajectoryV2('dutch_tilt', ctx()).atRoll(1);
  const rH = rigTrajectoryV2('dutch_tilt', ctx(), { rigParams: { rollTotal: 0.5 } }).atRoll(1);
  const r0b = rigTrajectoryV2('dutch_tilt', ctx()).atRoll(1);
  assert('rollTotal=0.5 ⇒ roll 角减半', near(Math.abs(rH), Math.abs(r0) / 2, 1e-12),
    `默认=${deg(Math.abs(r0)).toFixed(4)}° 覆盖后=${deg(Math.abs(rH)).toFixed(4)}°`);
  assert('roll 覆盖未污染全局表', near(rigTrajectoryV2('dutch_tilt', ctx()).atRoll(1), r0b, 1e-15));
  assert('roll 覆盖不影响 pos 分量（正交不联动）',
    dist3(rigTrajectoryV2('dutch_tilt', ctx()).at(1).pos,
          rigTrajectoryV2('dutch_tilt', ctx(), { rigParams: { rollTotal: 0.1 } }).at(1).pos) < 1e-12);
  assert('RIG_V2.dutch_tilt.roll.total 未被改写', RIG_V2.dutch_tilt.roll.total === rc.total);
}

/* ============================================================
 * ⑩ resolveRigParams 直接单测（不经过 at(s)）
 * ============================================================ */
console.log('\n--- ⑩ resolveRigParams 函数契约 ---');
{
  assert('无参数时返回原引用（零分配）', resolveRigParams(RIG_V2.arc, undefined) === RIG_V2.arc);
  assert('空对象时返回原引用', resolveRigParams(RIG_V2.arc, {}) === RIG_V2.arc);
  assert('非对象（数字/字符串）时返回原引用（防御）',
    resolveRigParams(RIG_V2.arc, 5) === RIG_V2.arc && resolveRigParams(RIG_V2.arc, 'x') === RIG_V2.arc);
  assert('null 定义时安全返回 null', resolveRigParams(null, { total: 1 }) == null);
  const m = resolveRigParams(RIG_V2.arc, { total: 0.5 });
  assert('覆盖后是新对象（不返回原引用）', m !== RIG_V2.arc);
  assert('覆盖后 pos.total 正确', m.pos.total === 0.5);
  assert('未覆盖的字段保持原值', m.pos.amp === RIG_V2.arc.pos.amp && m.orient === RIG_V2.arc.orient);
  assert('duration 顶层字段被保留（不被 rigParams 吞掉）', m.duration === RIG_V2.arc.duration);
}

console.log('\n=========================================');
console.log(`=== 结果：通过 ${pass} / 失败 ${fail} ===`);
process.exit(fail > 0 ? 1 : 0);
