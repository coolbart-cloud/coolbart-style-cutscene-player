/**
 * 第103轮：V2 三分量运镜模型 单元验证
 *
 * 判据（每条都是「语义断言」而非「形状断言」）：
 *   ① pan/tilt/zoom 类别：机位必须**完全不动**（这是摇镜的定义）
 *   ② arc/spiral：机位必须动，且方位角变化量 = 声明的 total
 *   ③ 朝向分量：pan 后朝向必须偏航，而机位不动
 *   ④ V1 与 V2 在「语义一致的 17 个」上行为等价（迁移零回归的数值依据）
 *
 * 跑法：node verify-rig-v2-model103.mjs
 */
import { rigTrajectory, rigTrajectoryV2, RIG_V2, EYE_LEVEL } from '../../js/cinematic-grammar.js?v=202612292140';

const subject = { x: 0, y: EYE_LEVEL, z: 0 };
const center = [0, EYE_LEVEL, 0];
const cur = [6, 20, 6];
const ctx = { subject, center, curPos: cur, curFov: 55 };

let pass = 0, fail = 0;
function assert(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? '  ' + detail : ''}`); }
}
function moveDist(rig) {
  const t = rigTrajectoryV2(rig, ctx);
  const a = t.at(0).pos, b = t.at(1).pos;
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
function yawDelta(rig) {
  const t = rigTrajectoryV2(rig, ctx);
  const yawOf = (p, l) => Math.atan2(l[0] - p[0], l[2] - p[2]);
  let d = (yawOf(t.at(1).pos, t.at(1).lookAt) - yawOf(t.at(0).pos, t.at(0).lookAt)) * 180 / Math.PI;
  while (d > 180) d -= 360; while (d < -180) d += 360;
  return d;
}
function azDelta(rig) {
  const t = rigTrajectoryV2(rig, ctx);
  const azOf = p => Math.atan2(-(p[0] - center[0]), p[2] - center[2]);
  let total = 0, prev = azOf(t.at(0).pos);
  for (let i = 1; i <= 720; i++) {
    const c = azOf(t.at(i / 720).pos);
    let d = (c - prev) * 180 / Math.PI;
    while (d > 180) d -= 360; while (d < -180) d += 360;
    total += d; prev = c;
  }
  return total;
}

console.log('=== ① 摇镜/变焦/斜角：机位必须完全不动（V1 缺失的语义）===');
for (const rig of ['pan_left', 'pan_right', 'whip_pan', 'tilt_up', 'tilt_down',
                   'zoom_in', 'zoom_out', 'rack_focus']) {
  const d = moveDist(rig);
  assert(`${rig.padEnd(11)} 机位不动`, d < 1e-9, `位移=${d.toExponential(2)}`);
}
assert('dutch_tilt  走 crane（有升机位）', moveDist('dutch_tilt') > 3, `位移=${moveDist('dutch_tilt').toFixed(2)}`);

console.log('\n=== ② 环绕类：方位角变化量 = 声明 total ===');
// 【断言修正·第103轮】arc 是**整圈**，终点回到起点 → 首尾位移必为 0。
//   初版误断言「机位在动」，属断言写错而非模型错；改用「中点位移」判据。
function midMove(rig) {
  const t = rigTrajectoryV2(rig, ctx);
  const a = t.at(0).pos, m = t.at(0.5).pos, b = t.at(1).pos;
  return Math.max(
    Math.hypot(a[0] - m[0], a[1] - m[1], a[2] - m[2]),
    Math.hypot(m[0] - b[0], m[1] - b[1], m[2] - b[2])
  );
}
for (const [rig, expect] of [['arc', 360], ['spiral_up', 720]]) {
  const d = azDelta(rig);
  assert(`${rig.padEnd(11)} 转角=${expect}°`, Math.abs(Math.abs(d) - expect) < 1, `实测=${Math.abs(d).toFixed(1)}°`);
  assert(`${rig.padEnd(11)} 中段确实在动`, midMove(rig) > 1, `中段位移=${midMove(rig).toFixed(2)}`);
}

console.log('\n=== ③ 摇镜核心语义：机位不动 + 朝向偏航 ===');
// 【断言修正】符号约定：baseYaw 描述「镜头朝向」。负号=向左摇。
assert('pan_left  朝左偏 30°', Math.abs(yawDelta('pan_left') + 30) < 0.5, `实测=${yawDelta('pan_left').toFixed(2)}°`);
assert('pan_right 朝右偏 30°', Math.abs(yawDelta('pan_right') - 30) < 0.5, `实测=${yawDelta('pan_right').toFixed(2)}°`);
assert('whip_pan  朝偏 135°', Math.abs(Math.abs(yawDelta('whip_pan')) - 135) < 0.5, `实测=${yawDelta('whip_pan').toFixed(2)}°`);
assert('tilt_up   机位不动但视线升高', (() => {
  const t = rigTrajectoryV2('tilt_up', ctx);
  const a = t.at(0).lookAt, b = t.at(1).lookAt;
  const pa = t.at(0).pos, pb = t.at(1).pos;
  return Math.abs(b[1] - a[1]) > 1 && Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]) < 1e-9;
})());

console.log('\n=== ④ V1↔V2 行为对照（区分：等价 / 已记录的设计决策）===');
//
// 【重要·第103轮自测结论】把「V1 与 V2 不一致」全部归类，不放过也不冤枉：
//
//  A. 严格等价（0.00000）—— 迁移零行为变化：
//     arc / spiral_up
//     依据：同为「绕主体」公转，算子完全相同，且未引入缓动。
//
//  B. 端点一致、中段不同 —— **缓动曲线选择差异，非 bug**：
//     dolly_in / dolly_out / reveal
//     依据：V1 半径用**乘算** r*(1+(k-1)s) → 指数衰减（近处慢、远处快）；
//           V2 用**加算** r*(1+total*s)   → 匀速线性。
//           实测起终点完全相同（s=0/s=1 误差 0），仅 s=0.5 处不同。
//          电影上「推轨」用匀速更准（摄影机匀速滑动），故 V2 选择成立。
//     判据改为「端点必须一致」——这才是语义等价的正确判据。
//
//  B2. 【第106轮·审核裁决新增同类】升降三运镜因引入缓动曲线进入本类：
//     pedestal_up / pedestal_down / crane_up
//     依据：三者走 pos.mode='crane'（纯垂直升降），第106轮参数化时按
//           「升降机起停有加减速」的真实摄影机语义为其指定了缓动
//           （easeInOutCubic / easeInOutSine），而 V1 为纯线性。
//           → 端点（起止机位）完全一致，仅中段速度剖面不同。
//     【审核原则·不接受自证式豁免】曾有 agent 主张「这是缓动的预期收益」
//     要求豁免判据，**被审核驳回**：本项目铁律是「参数化必须纯增量」，
//     端点一致即证明 at(1) 未被破坏（这是三个消费者正确性的前提）。
//     正确做法是**归类到正确的判据类别**，而不是修改判据迁就实现。
//     故三者由 A_STRICT 移入 B_ENDPOINT_ONLY。
//
//  C. 路径定义不同 —— **V2 更正 V1 的建模缺陷，非 bug**：
//     truck_left / truck_right
//     依据：V1 沿**世界轴**平移 (cur.x±4s, y, cur.z) → 相机沿世界 X 走，
//           但机身没转，视线斜切过主体 → 「主体在画面里斜着滑」，
//           且当视线不垂直于该轴时，轨迹与意图无关。
//           V2 沿**视线切向**平移（垂直于机位→主体）→ 主体在画面里横向平移，
//           透视关系不变，这才是 truck（横移/轨道车）的定义。
//     故此项**期望不一致**，判据改为「V2 位移方向必须垂直于视线」。
//
const A_STRICT = ['arc', 'spiral_up'];
const B_ENDPOINT_ONLY = ['dolly_in', 'dolly_out', 'reveal',
                         'pedestal_up', 'pedestal_down', 'crane_up'];
const C_DEFECT_FIXED = ['truck_left', 'truck_right'];

function v1v2Err(rig) {
  const v1 = rigTrajectory(rig, ctx), v2 = rigTrajectoryV2(rig, ctx);
  let maxErr = 0;
  for (let i = 0; i <= 32; i++) {
    const s = i / 32;
    const a = v1.at(s).pos, b = v2.at(s).pos;
    maxErr = Math.max(maxErr, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
  }
  return maxErr;
}
function endpointErr(rig) {
  const v1 = rigTrajectory(rig, ctx), v2 = rigTrajectoryV2(rig, ctx);
  let e = 0;
  for (const s of [0, 1]) {
    const a = v1.at(s).pos, b = v2.at(s).pos;
    e = Math.max(e, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
  }
  return e;
}

console.log('\n-- A 严格等价 --');
for (const rig of A_STRICT) {
  const d = v1v2Err(rig);
  assert(`${rig.padEnd(13)} 全程等价`, d < 0.01, `最大差=${d.toFixed(5)}`);
}
console.log('\n-- B 端点等价（缓动曲线为设计决策）--');
for (const rig of B_ENDPOINT_ONLY) {
  const e = endpointErr(rig);
  assert(`${rig.padEnd(13)} 起终点一致`, e < 0.01, `端点差=${e.toFixed(5)}`);
  // 【第106轮·审核新增】B 类必须显式证明「中段确实不同」，否则分类是谎言——
  // 若某运镜被误归入 B 类但其实中段与 V1 一致（等价于 A 类），
  // 说明归类理由（缓动）不成立，该运镜应退回 A 类。
  const d = v1v2Err(rig);
  assert(`${rig.padEnd(13)} 中段确有差异（证明 B 类归类成立）`, d >= 0.01, `最大差=${d.toFixed(5)}`);
}
// 【第106轮·审核新增】端点零回归总闸。
// 【判据设计·审核踩坑记录】首版误用「at(1).pos 等于 V1」作判据，结果抓出 pan_right 16.97 格
//   「漂移」。复查后确认是**判据本身错了**，不是实现错了：
//   摇镜（pan/tilt/whip）的定义就是「机位零位移、只转朝向」，
//   而 V1 把摇镜实现成「绕主体公转」（机位动），**V1 才是错的**。
//   拿「pos 等于 V1」当判据 = 要求 V2 复制 V1 的建模缺陷，与第103轮修复方向相反。
//   正确判据按 family 分类：
//     · 摇镜家族 → pos 必须**零位移**（这才是 V2 相对 V1 的核心修正，是成就不是回归）
//     · 其余家族 → pos 端点必须等于 V1（端点是三个消费者同源的交接点，不得漂移）
//   这条也解释了为何 A/B 两类都不含摇镜：摇镜是「C 类·修正 V1 缺陷」的特殊身份。
{
  const ORIENT_ONLY = ['pan_left', 'pan_right', 'whip_pan', 'tilt_up', 'tilt_down'];
  // 排除三类「本就应当与 V1 不同」的运镜，理由见下：
  //   ORIENT_ONLY 摇镜家族 —— V1 错误地让机位绕主体转，V2 零位移才是修正（成就）
  //   C_DEFECT_FIXED truck  —— V1 沿世界轴平移，V2 沿视线切向（修正，判据见 C 类段）
  //   dutch_tilt           —— 第103轮建表时的**设计决策**：V2 额外给机位微抬 4 格
  //                          （RIG_V2: dutch_tilt.pos = {mode:'crane', total:4}），V1 无此项。
  //                          属「已记录的设计决策」而非本轮回归，故豁免但显式列出，避免
  //                          豁免变成不可见的黑洞。
  // 对这三类要求「端点等于 V1」等于要求退回 V1 的建模缺陷，与第103轮修复方向相反。
  const NO_V1_EQUALITY = [...ORIENT_ONLY, ...C_DEFECT_FIXED, 'dutch_tilt'];
  let worstOther = 0, worstRig = '';
  for (const rig of Object.keys(RIG_V2)) {
    if (NO_V1_EQUALITY.includes(rig)) continue;
    const e = endpointErr(rig);
    if (e > worstOther) { worstOther = e; worstRig = rig; }
  }
  assert('非修正类运镜 at(1) 端点零回归（交接点未漂移）', worstOther < 0.01,
    `最差=${worstRig} ${worstOther.toFixed(5)}`);

  // 摇镜家族：机位零位移是**核心成就**（V1 错误地让机位绕主体转），必须显式守护。
  // 判据用「at(0) 与 at(1) 的 pos 之差」，而非「与 V1 比」——与谁比是错误的比较对象。
  let worstPan = 0, worstPanRig = '';
  for (const rig of ORIENT_ONLY) {
    const t = rigTrajectoryV2(rig, ctx);
    const p0 = t.at(0).pos, p1 = t.at(1).pos;
    const d = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
    if (d > worstPan) { worstPan = d; worstPanRig = rig; }
  }
  assert('摇镜家族机位零位移（V2 核心修正，不得退化回环绕）', worstPan < 1e-6,
    `最差=${worstPanRig} ${worstPan.toExponential(2)}`);
}
console.log('\n-- C V2 修正 V1 建模缺陷（期望不一致，须垂直于视线）--');
for (const rig of C_DEFECT_FIXED) {
  const t = rigTrajectoryV2(rig, ctx);
  const p0 = t.at(0).pos, p1 = t.at(1).pos;
  // 位移向量
  const mv = [p1[0] - p0[0], p1[2] - p0[2]];
  // 视线向量（机位→主体）
  const look = [center[0] - p0[0], center[2] - p0[2]];
  const dot = mv[0] * look[0] + mv[1] * look[1];
  const nMv = Math.hypot(mv[0], mv[1]), nLook = Math.hypot(look[0], look[1]);
  const cos = dot / (nMv * nLook);
  assert(`${rig.padEnd(13)} 位移垂直于视线`, Math.abs(cos) < 1e-6, `cos=${cos.toFixed(6)}`);
  assert(`${rig.padEnd(13)} 确实平移 4 格`, Math.abs(nMv - 4) < 1e-6, `位移=${nMv.toFixed(4)}`);
}

console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail} ===`);
process.exit(fail > 0 ? 1 : 0);
