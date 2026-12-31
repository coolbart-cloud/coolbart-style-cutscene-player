/**
 * 第104轮：运镜语义家族（family）守护验证
 *
 * 背景：第103轮发现「摇镜从未真正实现过」——CAMERA_RIG_ACTIONS 把
 *   pan_left 声明成 executor:'orbit' + note「绕主体水平左转」，
 *   而 cameraCtrl.orbit 角增量恒为 2π，于是三个摇镜实际都转了整圈。
 * 根因不在角度数值，在**数据模型把「摇（转朝向）」与「移（改机位）」混为一谈**。
 *
 * 第104轮修正：新增 family 字段作为语义第一声明，executor 降级为 legacy 历史映射。
 *
 * 本脚本的职责：**防止「声明即真理」退化成「声明即谎言」**——
 * 校验每个运镜的 family 声明与 rigTrajectoryV2().at(s) 的**实际运动通道**一致。
 *
 * 跑法：node verify-rig-family104.mjs
 */
import { CAMERA_RIG_ACTIONS, rigTrajectoryV2 } from '../../js/cinematic-grammar.js?v=202612292140';

let pass = 0, fail = 0;
function assert(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? '  ' + detail : ''}`); }
}

const ctx = {
  subject: { x: 0, y: 17, z: 0 },
  center: [0, 17, 0],
  curPos: [6, 20, 6],
  curFov: 55,
  curLookAt: [0, 17, 0],
};
const keys = Object.keys(CAMERA_RIG_ACTIONS);

// ─────────────────────────────────────────────────────────────
// 【关键踩坑·继承第103轮】度量「是否移动」不能用首尾位移
//   arc 绕整圈，终点回到原点 → 首尾位移 = 0 → 假阴性「机位没动」
//   spiral_up 转两圈同样退化
// 正确做法：**多点采样取最大位移**，对整圈运动不退化。
// ─────────────────────────────────────────────────────────────
function maxMove(k) {
  const t = rigTrajectoryV2(k, ctx);
  const a = t.at(0).pos;
  let mx = 0;
  for (let i = 1; i <= 64; i++) {
    const p = t.at(i / 64).pos;
    mx = Math.max(mx, Math.hypot(p[0] - a[0], p[1] - a[1], p[2] - a[2]));
  }
  return mx;
}
function maxLookMove(k) {
  const t = rigTrajectoryV2(k, ctx);
  const a = t.at(0).lookAt;
  let mx = 0;
  for (let i = 1; i <= 64; i++) {
    const p = t.at(i / 64).lookAt;
    mx = Math.max(mx, Math.hypot(p[0] - a[0], p[1] - a[1], p[2] - a[2]));
  }
  return mx;
}
function fovDelta(k) {
  const t = rigTrajectoryV2(k, ctx);
  let mx = 0;
  for (let i = 0; i <= 64; i++) mx = Math.max(mx, Math.abs(t.at(i / 64).fov - t.at(0).fov));
  return mx;
}

const POS_MOVE = new Set(['truck', 'dolly', 'pedestal', 'crane', 'orbit', 'spiral', 'dolly_zoom']);
const ORIENT_MOVE = new Set(['pan', 'tilt']);
const FOV_MOVE = new Set(['zoom', 'focus']);

console.log('=== ① family 字段完整性（20 个运镜必须全部声明语义家族）===');
const noFam = keys.filter(k => !CAMERA_RIG_ACTIONS[k].family);
assert('全部运镜都有 family 声明', noFam.length === 0,
  noFam.length ? `缺失: ${noFam.join(',')}` : `${keys.length}/${keys.length} 全覆盖`);

console.log('\n=== ② family 值合法性（不得出现表外值，防止拼写错误静默失效）===');
const ALL_FAM = new Set([...POS_MOVE, ...ORIENT_MOVE, ...FOV_MOVE, 'roll']);
const badFam = keys.filter(k => !ALL_FAM.has(CAMERA_RIG_ACTIONS[k].family));
assert('family 取值均在合法集合内', badFam.length === 0,
  badFam.length ? `非法: ${badFam.map(k => `${k}=${CAMERA_RIG_ACTIONS[k].family}`).join(', ')}`
    : `合法集合={${[...ALL_FAM].join(',')}}`);

console.log('\n=== ③ 核心：family 声明 vs at(s) 实际运动通道一致（多点采样，防整圈退化）===');
for (const k of keys) {
  const fam = CAMERA_RIG_ACTIONS[k].family;
  const pm = maxMove(k), om = maxLookMove(k), fd = fovDelta(k);
  const movedPos = pm > 1e-6, movedOrient = om > 1e-6, movedFov = fd > 1e-6;

  let want;
  if (POS_MOVE.has(fam)) want = 'pos';
  else if (ORIENT_MOVE.has(fam)) want = 'orient';
  else if (FOV_MOVE.has(fam)) want = 'fov';
  else want = 'roll';

  let ok, detail;
  if (want === 'pos') {
    ok = movedPos;
    detail = `pos位移=${pm.toFixed(3)}`;
  } else if (want === 'orient') {
    // 摇镜铁律：机位**必须**不动，只转朝向
    ok = !movedPos && movedOrient;
    detail = `pos位移=${pm.toFixed(3)}(须0) orient位移=${om.toFixed(3)}`;
  } else if (want === 'fov') {
    ok = !movedPos && !movedOrient && movedFov;
    detail = `pos=${pm.toFixed(3)}(须0) orient=${om.toFixed(3)}(须0) Δfov=${fd.toFixed(2)}`;
  } else {
    // roll 家族：pos/orient 通道由 kind 决定，此处只校验它至少动了某个通道
    ok = movedPos || movedOrient || movedFov;
    detail = `pos=${pm.toFixed(3)} orient=${om.toFixed(3)} Δfov=${fd.toFixed(2)}`;
  }
  assert(`${k.padEnd(13)} family=${fam.padEnd(11)} 应走 ${want.padEnd(7)} 通道`, ok, detail);
}

console.log('\n=== ④ 摇镜语义铁律：pan/tilt 三兄弟机位绝对不动 ===');
for (const k of ['pan_left', 'pan_right', 'whip_pan', 'tilt_up', 'tilt_down']) {
  assert(`${k.padEnd(13)} 机位零位移`, maxMove(k) < 1e-9, `max位移=${maxMove(k).toExponential(2)}`);
}

console.log('\n=== ⑤ 整圈类运动必须真的在动（防第103轮「arc 报-0.0°」退化重演）===');
for (const k of ['arc', 'spiral_up']) {
  assert(`${k.padEnd(13)} 多点采样检出机位运动`, maxMove(k) > 5,
    `max位移=${maxMove(k).toFixed(3)}（首尾位移会退化，此处用64点采样）`);
}

console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail} ===`);
process.exit(fail > 0 ? 1 : 0);
