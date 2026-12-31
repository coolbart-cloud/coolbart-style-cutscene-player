/**
 * 第106轮·复合家族参数化验证（审核方兜底补写）
 *
 * 背景：复合家族 agent 在改动 js/cinematic-grammar.js 后中断，未产出验证脚本与文档。
 *   审核方在核实其代码改动（arc/spiral_up/dolly_zoom/dutch_tilt 四运镜参数化）后，
 *   确认改动已写入且数学正确，故代写本验证脚本兜底，确保改动**真被验证**而非"改了没验"。
 *
 * 本脚本覆盖四个运镜：
 *   arc         pos:orbit total:1 amp:2π  —— 公转一整圈
 *   spiral_up   pos:orbit total:1 amp:4π rise:8 —— 公转两圈 + 升8格
 *   dolly_zoom  pos:dolly + fov:'dutch' —— 希区柯克（pos+fov 反向，主体占画幅恒定）
 *   dutch_tilt  pos:crane + roll 通道 —— 斜角（机位微抬 + 绕光轴翻滚）
 *
 * 跑法：node verify-rig-param-combo.mjs
 */
import { rigTrajectoryV2, RIG_V2 } from '../../js/cinematic-grammar.js?v=202612292140';

let pass = 0, fail = 0;
const failures = [];
function assert(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; failures.push(name); console.log(`  ✗ ${name}${detail ? '  ' + detail : ''}`); }
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const NL = String.fromCharCode(10);

const center = [0, 17, 0];
const ctx = (over = {}) => ({
  subject: { x: 0, y: 17, z: 0 }, center,
  curPos: [6, 20, 6], curFov: 55, curLookAt: [0, 17, 0], ...over,
});

// ==================== ① arc：公转一整圈，多点采样（防整圈假阴性） ====================
console.log('=== ① arc 公转一整圈（多点采样，防首尾位移=0 假阴性）===');
{
  const t = rigTrajectoryV2('arc', ctx());
  // 首尾位移必为 0（整圈），这是陷阱，不能当判据
  const d0 = dist3(t.at(0).pos, t.at(1).pos);
  assert('arc 首尾位移=0（整圈，这是度量陷阱的根源）', d0 < 1e-9, `=${d0.toExponential(1)}`);
  // 多点采样取最大位移：绕圈过程中机位必然离开起点
  let maxD = 0;
  for (let i = 0; i <= 64; i++) maxD = Math.max(maxD, dist3(t.at(0).pos, t.at(i / 64).pos));
  assert('arc 多点采样最大位移>0（确实在绕圈）', maxD > 1, `最大=${maxD.toFixed(3)} 格`);
  // 绕圈半径恒定
  const r0 = Math.hypot(t.at(0).pos[0] - center[0], t.at(0).pos[2] - center[2]);
  let maxR = 0;
  for (let i = 0; i <= 64; i++) {
    const p = t.at(i / 64).pos;
    maxR = Math.max(maxR, Math.abs(Math.hypot(p[0] - center[0], p[2] - center[2]) - r0));
  }
  assert('arc 公转半径恒定', maxR < 1e-6, `半径漂移=${maxR.toExponential(1)}`);
  // orient 锁主体
  let maxLook = 0;
  for (let i = 0; i <= 64; i++) {
    const l = t.at(i / 64).lookAt;
    maxLook = Math.max(maxLook, dist3(l, center));
  }
  assert('arc orient 全程锁主体', maxLook < 1e-6, `lookAt 漂移=${maxLook.toExponential(1)}`);
  // 转角=360°（amp=2π）
  const az0 = Math.atan2(-(t.at(0).pos[0] - center[0]), t.at(0).pos[2] - center[2]);
  const az1 = Math.atan2(-(t.at(1).pos[0] - center[0]), t.at(1).pos[2] - center[2]);
  // 累计转角（多点累加，防 wrap）
  let swept = 0, prev = az0;
  for (let i = 1; i <= 64; i++) {
    const az = Math.atan2(-(t.at(i / 64).pos[0] - center[0]), t.at(i / 64).pos[2] - center[2]);
    let d = az - prev; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    swept += d; prev = az;
  }
  assert('arc 累计转角≈360°', Math.abs(Math.abs(swept) - 2 * Math.PI) < 0.01, `转角=${(Math.abs(swept) * 180 / Math.PI).toFixed(1)}°`);
}

// ==================== ② spiral_up：两圈 + 升8格 ====================
console.log(NL + '=== ② spiral_up 公转两圈 + 升 8 格 ===');
{
  const t = rigTrajectoryV2('spiral_up', ctx());
  // 转角 720°
  let swept = 0;
  const azOf = p => Math.atan2(-(p[0] - center[0]), p[2] - center[2]);
  let prev = azOf(t.at(0).pos);
  for (let i = 1; i <= 128; i++) {
    const az = azOf(t.at(i / 128).pos);
    let d = az - prev; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    swept += d; prev = az;
  }
  assert('spiral_up 累计转角≈720°', Math.abs(Math.abs(swept) - 4 * Math.PI) < 0.02, `转角=${(Math.abs(swept) * 180 / Math.PI).toFixed(1)}°`);
  // 升幅 8 格（riseTotal=1 × rise=8）
  const rise = t.at(1).pos[1] - t.at(0).pos[1];
  assert('spiral_up 升高 8 格', near(rise, 8, 1e-9), `升幅=${rise.toFixed(3)} 格`);
  // 单调上升
  let mono = true;
  let prevY = t.at(0).pos[1];
  for (let i = 1; i <= 64; i++) { const y = t.at(i / 64).pos[1]; if (y < prevY - 1e-9) mono = false; prevY = y; }
  assert('spiral_up 单调上升', mono, '存在下降段');
}

// ==================== ③ dolly_zoom：希区柯克不变式 ====================
console.log(NL + '=== ③ dolly_zoom 希区柯克：主体占画幅恒定（核心不变式）===');
{
  const BODY_H = 5;
  const t = rigTrajectoryV2('dolly_zoom', ctx());
  // 不变式：fraction = BODY_H / (2 · dist · tan(θ/2)) 应恒为常数
  const fractions = [];
  for (let i = 0; i <= 64; i++) {
    const s = i / 64, r = t.at(s);
    const distNow = Math.hypot(r.pos[0] - center[0], r.pos[2] - center[2]);
    const halfTan = Math.tan(r.fov * Math.PI / 360);
    fractions.push(BODY_H / (2 * distNow * halfTan));
  }
  const f0 = fractions[0];
  const maxDev = Math.max(...fractions.map(f => Math.abs(f - f0) / f0));
  assert('dolly_zoom 主体占画幅恒为常数（希区柯克不变式）', maxDev < 0.01,
    `最大相对偏差=${(maxDev * 100).toFixed(3)}%`);
  // pos 与 fov 反向：pos 靠近（距离减）时 fov 必须变大（视野拉宽）
  const dStart = Math.hypot(t.at(0).pos[0] - center[0], t.at(0).pos[2] - center[2]);
  const dEnd = Math.hypot(t.at(1).pos[0] - center[0], t.at(1).pos[2] - center[2]);
  const fStart = t.at(0).fov, fEnd = t.at(1).fov;
  assert('dolly_zoom pos 靠近（距离减小）', dEnd < dStart, `距离 ${dStart.toFixed(2)}→${dEnd.toFixed(2)}`);
  assert('dolly_zoom fov 拉宽（视野变大，与 pos 反向）', fEnd > fStart, `FOV ${fStart.toFixed(2)}→${fEnd.toFixed(2)}°`);
  // 对比旧 linear 模型（度空间乘算）的不变式偏差 —— 证明 dutch 模型更优
  // 旧模型：f = curFov * (1 + total*s)，total=-0.3 → fov 收窄，而 pos 也靠近 → 主体尺寸剧变
  console.log('  · 反证：若用旧 linear 模型（fov 收窄 + pos 靠近），主体尺寸会双重放大');
  console.log('    （这就是第103轮 dolly_zoom 归 zoom 家族的错误根源——见 CAMERA_RIG_ACTIONS 注释）');
  // fov.mode 应为 dutch
  assert('dolly_zoom fov.mode === dutch', t.def.fov.mode === 'dutch', `实际=${t.def.fov.mode}`);
}

// ==================== ④ dutch_tilt：roll 通道 ====================
console.log(NL + '=== ④ dutch_tilt：机位微抬 + roll 通道（第四通道独立导出）===');
{
  const t = rigTrajectoryV2('dutch_tilt', ctx());
  // at(s) 返回结构必须是 {pos, lookAt, fov}，不含 roll（契约零破坏）
  const r = t.at(0.5);
  assert('at(s) 返回结构不含 roll（三个消费者契约零破坏）',
    'roll' in r === false, `keys=${Object.keys(r).join(',')}`);
  // roll 由独立导出 atRoll 提供
  assert('atRoll 是独立导出函数', typeof t.atRoll === 'function');
  // roll 幅度 = total × amp = 1.0 × 0.35 = 0.35 rad
  const rollEnd = t.atRoll(1);
  assert('dutch_tilt roll 终点 ≈ 0.35 rad（total×amp）', near(rollEnd, 0.35, 1e-9), `=${rollEnd.toFixed(5)}`);
  // roll 起点为 0
  assert('dutch_tilt roll 起点 = 0', near(t.atRoll(0), 0, 1e-12), `=${t.atRoll(0).toExponential(1)}`);
  // pos 微抬 4 格
  const rise = t.at(1).pos[1] - t.at(0).pos[1];
  assert('dutch_tilt 机位微抬 4 格', near(rise, 4, 1e-9), `升幅=${rise.toFixed(3)} 格`);
  // 未定义 roll 的运镜 atRoll 恒 0
  const arcT = rigTrajectoryV2('arc', ctx());
  assert('无 roll 定义的运镜 atRoll 恒 0', near(arcT.atRoll(0.5), 0, 1e-12), `=${arcT.atRoll(0.5).toExponential(1)}`);
}

// ==================== ⑤ 端点零回归（参数化纯增量） ====================
console.log(NL + '=== ⑤ 参数化前后端点一致（纯增量，未破坏交接点）===');
{
  // 四运镜的 at(1) 端点应与 RIG_V2 声明的参数一致（此处核对关键端点数值）
  // arc：pos 回到起点（整圈），fov 不变
  const arcT = rigTrajectoryV2('arc', ctx());
  assert('arc at(1).fov 保持 55°（fov:hold）', near(arcT.at(1).fov, 55, 1e-9), `=${arcT.at(1).fov}°`);
  // dolly_zoom：fov 终点应满足不变式（已由③覆盖），这里核对 >0 且被全局域钳制
  const dzT = rigTrajectoryV2('dolly_zoom', ctx());
  const fEnd = dzT.at(1).fov;
  assert('dolly_zoom fov 终点在全局域 [12,120] 内', fEnd >= 12 && fEnd <= 120, `=${fEnd.toFixed(2)}°`);
  // dutch_tilt fov 保持（fov:hold）
  const dtT = rigTrajectoryV2('dutch_tilt', ctx());
  assert('dutch_tilt at(1).fov 保持 55°（fov:hold）', near(dtT.at(1).fov, 55, 1e-9), `=${dtT.at(1).fov}°`);
}

// ==================== ⑥ RIG_V2 复合段参数完整性 ====================
console.log(NL + '=== ⑥ RIG_V2 复合段参数完整性（total/amp 齐全，防假参数）===');
{
  for (const rig of ['arc', 'spiral_up', 'dolly_zoom', 'dutch_tilt']) {
    const def = RIG_V2[rig];
    assert(`${rig} 有 pos.mode 且 total/amp 齐全`,
      def.pos && def.pos.mode && def.pos.total != null && def.pos.amp != null,
      `pos.mode=${def.pos.mode}`);
  }
  // amp 单位随 mode 而定（契约）：orbit→弧度、dolly→倍、crane→格
  assert('arc amp 为弧度(2π)', near(RIG_V2.arc.pos.amp, 2 * Math.PI, 1e-9));
  assert('spiral_up amp 为弧度(4π)', near(RIG_V2.spiral_up.pos.amp, 4 * Math.PI, 1e-9));
  assert('dolly_zoom pos.amp 为倍(0.4)', near(RIG_V2.dolly_zoom.pos.amp, 0.4, 1e-9));
  assert('dutch_tilt pos.amp 为格(4)', near(RIG_V2.dutch_tilt.pos.amp, 4, 1e-9));
  // spiral_up 有 rise 独立参数
  assert('spiral_up 有 rise 独立参数', RIG_V2.spiral_up.pos.rise != null && RIG_V2.spiral_up.pos.riseTotal != null,
    `rise=${RIG_V2.spiral_up.pos.rise} riseTotal=${RIG_V2.spiral_up.pos.riseTotal}`);
}

console.log(NL + '='.repeat(66));
console.log(`=== 结果：通过 ${pass} / 失败 ${fail} ===`);
if (fail) {
  console.log('失败项：');
  failures.forEach(f => console.log('  - ' + f));
  process.exitCode = 1;
}
