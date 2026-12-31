#!/usr/bin/env node
/**
 * P-support-devices — 器械真接判据（第63轮）
 *
 * 守什么。js/cinematic.js `_applySupport` 里 slider/dolly/gimbal 原是显式 no-op
 * （只写元数据、零画面运动）。本轮真接：
 *   slider = 横向 truck：沿垂直视线的水平轴平移 2.0 格，lookAt 锁主体；
 *   dolly  = 沿视线推近 1.5 格，lookAt 不变（景别微变）；
 *   gimbal = 有主体 follow(char, [3,4,3]) 第三人称跟拍；无主体原地 moveTo(cur, look)；
 *            gimbal 全程不调 setShake（区别于 handheld）。
 *
 * 为什么真抽函数体跑而不拉浏览器：本判据守「取数方式与位移数学」——把 _applySupport
 * 真从源码抽出来（签名 + 花括号配对，不用行号），用桩 this/cameraCtrl 执行，
 * 直接读桩记录的 moveTo/follow 参数。这比 CDP 采样更精确（采样带缓动，端点要换算），
 * 且离线可跑。浏览器端到端实测在交付报告留证。
 *
 * 零回归组（G4）：locked_off/handheld/fpv/crane/drone 五个旧分支逐一对断言，删改任一即红；
 * 且 _applySupport 不得引入新 CameraController 通道。
 * R1 守通道不守数值（Wave7 批次，js/cinematic.js:1429 注释）：handheld 的 setShake 参数由常量
 * （BASE_AMP=0.08 / REF_DIST=5 / 缺省 2.5Hz）+ 距离缩放算出，调用点字面量已废除。
 *
 * 用法：node 判据/P-support-devices.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'js', 'cinematic.js'), 'utf8');

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}

// ── 抽取 _applySupport 函数体（签名定位 + 花括号配对；C7：不用行号）─────────
// 用前缀定位而非完整签名：完整签名里含默认值，加一个可选参数就 indexOf 失败 ⇒
// 抽到文件开头某个无关的 {…} 块，报出的错（generateStructure 未定义）与真实原因毫无关系。
// 前缀 `_applySupport(supportId` 只在定义处出现（四处调用点都是 _applySupport(action.…）。
const SIG = '_applySupport(supportId';
const sigIdx = SRC.indexOf(SIG);
ok(sigIdx >= 0, 'A0: _applySupport 签名存在', '未找到签名文本');
const openIdx = SRC.indexOf('{', sigIdx);
let depth = 0, closeIdx = -1;
for (let i = openIdx; i < SRC.length; i++) {
  if (SRC[i] === '{') depth++;
  else if (SRC[i] === '}') { depth--; if (depth === 0) { closeIdx = i; break; } }
}
const body = SRC.slice(openIdx + 1, closeIdx);
ok(body.length > 200, 'A1: 函数体抽取成功（花括号配对闭合）', 'body 长度=' + body.length);

// 桩：resolveSupport 真函数只查 CAMERA_SUPPORT 字典；这里桩成「已知 id 返对象、未知返 null」
const KNOWN = ['locked_off', 'handheld', 'fpv', 'crane', 'drone', 'slider', 'dolly', 'gimbal'];
// 形参表也从源码取。硬编码一份的后果本轮已踩过：加第 7 参 basePos 后，
// 重建出的函数体引用 basePos 而形参表里没有 ⇒ ReferenceError「basePos is not defined」，
// 那个错跟「器械没真接」毫无关系，会把真实结论盖掉。
const sigClose = SRC.indexOf('{', sigIdx);
const paramList = SRC.slice(sigIdx + '_applySupport'.length, sigClose).trim();
const applyFactory = new Function('resolveSupport',
  `return function ${paramList} { ${body} };`);
const apply = applyFactory((id) => (KNOWN.includes(id) ? { id } : null));

// 桩：cameraCtrl 记录全部调用
function makeRec() {
  const calls = { moveTo: [], follow: [], setShake: [], stop: 0, clearRollShake: 0 };
  const ctrl = {
    moveTo: (to, look, dur) => calls.moveTo.push({ to: [to[0], to[1], to[2]], look: [look[0], look[1], look[2]], dur }),
    follow: (target, off, dur) => calls.follow.push({ target, off: [off[0], off[1], off[2]], dur }),
    setShake: (a, f) => calls.setShake.push([a, f]),
    stop: () => { calls.stop++; },
    clearRollShake: () => { calls.clearRollShake++; },
  };
  return { calls, ctrl };
}
// 固定测试机位：cur=[0,5,10]，注视 look=[0,1,0]（水平视线 -Z，带 4 格高差）
const camera = { position: { x: 0, y: 5, z: 10 } };
const CUR = [0, 5, 10], LOOK = [0, 1, 0];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const approx = (x, y, tol = 1e-6) => Math.abs(x - y) <= tol;

// ══ G1 · slider = 横向 truck 2.0 格 ════════════════════════════
group('G1 slider（滑轨 = 横向 truck）');
{
  const { calls, ctrl } = makeRec();
  apply.call({ ctx: { characterMgr: {} } }, 'slider', null, LOOK, ctrl, camera, 2);
  ok(calls.moveTo.length === 1, 'S1: slider 恰好一次 moveTo', JSON.stringify(calls.moveTo.length));
  ok(calls.follow.length === 0 && calls.setShake.length === 0, 'S1b: slider 不调 follow / setShake');
  const mv = calls.moveTo[0];
  if (mv) {
    ok(approx(mv.to[1], CUR[1], 1e-9), 'S2: 纯水平平移——y 不变（无垂直漂移）', 'to.y=' + mv.to[1]);
    ok(approx(Math.hypot(mv.to[0] - CUR[0], mv.to[2] - CUR[2]), 2.0, 1e-9),
      'S3: 水平位移幅度 ≈ 2.0 格', '=' + Math.hypot(mv.to[0] - CUR[0], mv.to[2] - CUR[2]));
    ok(approx(mv.look[0], LOOK[0]) && approx(mv.look[1], LOOK[1]) && approx(mv.look[2], LOOK[2]),
      'S4: moveTo 的 lookAt 锁主体不变（= 传入 look）', JSON.stringify(mv.look));
    const dot = (mv.to[0] - CUR[0]) * (LOOK[0] - CUR[0]) + (mv.to[2] - CUR[2]) * (LOOK[2] - CUR[2]);
    ok(approx(dot, 0, 1e-9), 'S5: 平移方向与水平视线严格垂直（truck 不推拉）', 'dot=' + dot);
  }
}

// ══ G2 · dolly = 沿视线推近 1.5 格 ════════════════════════════
group('G2 dolly（推轨 = 沿视线推近）');
{
  const { calls, ctrl } = makeRec();
  apply.call({ ctx: { characterMgr: {} } }, 'dolly', null, LOOK, ctrl, camera, 2);
  ok(calls.moveTo.length === 1, 'D1: dolly 恰好一次 moveTo', JSON.stringify(calls.moveTo.length));
  const mv = calls.moveTo[0];
  if (mv) {
    const step = dist(mv.to, CUR);
    ok(approx(step, 1.5, 1e-9), 'D2: 位移幅度 ≈ 1.5 格', 'step=' + step);
    const before = dist(CUR, LOOK), after = dist(mv.to, LOOK);
    ok(after < before, 'D3: 推近后距主体更近', before.toFixed(3) + '→' + after.toFixed(3));
    ok(approx(after, before - 1.5, 1e-6), 'D4: 位移严格沿视线（剩余距离 = 原距离 − 1.5）', 'after=' + after);
    ok(approx(mv.look[0], LOOK[0]) && approx(mv.look[1], LOOK[1]) && approx(mv.look[2], LOOK[2]),
      'D5: lookAt 不变（景别微变，不重定位）', JSON.stringify(mv.look));
  }
}

// ══ G3 · gimbal = 第三人称跟拍（有主体 follow / 无主体原地）═══
group('G3 gimbal（稳定器 = 平滑跟拍）');
{
  // 有主体：follow(char.group, [3,4,3])，不调 setShake
  const char = { group: {} };
  const mgr = { get: (id) => (id === 'A' ? char : null) };
  const { calls, ctrl } = makeRec();
  apply.call({ ctx: { characterMgr: mgr } }, 'gimbal', 'A', LOOK, ctrl, camera, 2);
  ok(calls.follow.length === 1, 'G1: 有主体时恰好一次 follow', JSON.stringify(calls.follow.length));
  const fl = calls.follow[0];
  if (fl) {
    ok(fl.target === char.group, 'G2: follow 目标是主体 group（同 fpv 取法）');
    ok(approx(fl.off[0], 3) && approx(fl.off[1], 4) && approx(fl.off[2], 3),
      'G3: follow 偏移 [3,4,3]（第三人称，比 fpv [0,1.2,1.2] 大）', JSON.stringify(fl.off));
  }
  ok(calls.setShake.length === 0, 'G4: gimbal 不调 setShake（区别于 handheld）', 'shake 调用=' + calls.setShake.length);
  ok(calls.moveTo.length === 0, 'G5: 有主体时不原地 moveTo（走 follow 通道）');

  // 无主体：原地 moveTo(cur, look)，不硬造位移
  const mgrNone = { get: () => null };
  const r2 = makeRec();
  apply.call({ ctx: { characterMgr: mgrNone } }, 'gimbal', 'A', LOOK, r2.ctrl, camera, 2);
  ok(r2.calls.follow.length === 0 && r2.calls.moveTo.length === 1,
    'G6: 无主体时不 follow、恰好一次 moveTo', 'follow=' + r2.calls.follow.length);
  const mv = r2.calls.moveTo[0];
  if (mv) ok(dist(mv.to, CUR) < 1e-9, 'G7: 无主体时目标机位 = 当前机位（稳定器的稳，不硬造位移）', JSON.stringify(mv && mv.to));
}

// ══ G4 · 五旧分支零回归（符号 + 数值断言）═══
group('G4 locked_off/handheld/fpv/crane/drone 零回归');
{
  // R1 守通道不守数值（Wave7 批次：0.18 在 CU(d=2) 下 = 5.1° 角抖动，恐慌级；改 0.08/2.5 + 距离缩放）。
  // 守「handheld 走 setShake 通道且参数由常量 + 距离缩放算出」，不钉死调用点字面量。
  const hhIdx = body.indexOf("case 'handheld'");
  const giIdx = body.indexOf("case 'gimbal'");
  const hh = giIdx > hhIdx ? body.slice(hhIdx, giIdx) : '';
  ok(hh.startsWith("case 'handheld'") && /cameraCtrl\.setShake\(/.test(hh)
    && !/setShake\(\s*[\d.]+\s*,/.test(hh),
    'R1: handheld 仍走 setShake 真实抖动通道，且调用点参数不是数字字面量（由常量+距离缩放算出）',
    'handheld 分支抽取长度=' + hh.length);
  ok(/BASE_AMP = 0\.08/.test(hh) && /REF_DIST = 5/.test(hh) && /MIN_AMP/.test(hh) && /MAX_AMP/.test(hh),
    'R1b: 幅度常量在位：BASE_AMP=0.08、缩放基准 REF_DIST=5、clamp 上下界 MIN_AMP/MAX_AMP');
  ok(/BASE_AMP \* \(_dist \/ REF_DIST\)/.test(hh) && /SHOT_DISTANCE\[/.test(hh),
    'R1c: 幅度按镜头距离缩放（BASE_AMP × dist/REF_DIST，距离取 SHOT_DISTANCE 景别真值表）');
  ok(/shakeFreq === 'number'/.test(hh) && /2\.5/.test(hh),
    'R1d: 频率可由 macro shake_freq= 显式配，缺省 2.5（Wave7：6Hz 像震动，2.5Hz 才像手持呼吸）');
  // 行为抽测：真执行 handheld 分支（桩 SHOT_DISTANCE，取真表值），验证缩放数学不只是写在字面上
  const applySD = new Function('resolveSupport', 'SHOT_DISTANCE',
    `return function ${paramList} { ${body} };`)((id) => (KNOWN.includes(id) ? { id } : null),
    { WIDE: 12, MEDIUM: 5, CLOSE_UP: 2 });
  const rM = makeRec();
  applySD.call({ _currentAction: { shotType: 'MEDIUM' }, ctx: { characterMgr: {} } }, 'handheld', null, LOOK, rM.ctrl, camera, 2);
  ok(rM.calls.setShake.length === 1 && approx(rM.calls.setShake[0][0], 0.08) && approx(rM.calls.setShake[0][1], 2.5),
    'R1e: 行为抽测 MEDIUM(d=5)：setShake(0.08, 2.5)（BASE_AMP×5/5，频率缺省 2.5）', JSON.stringify(rM.calls.setShake));
  const rC = makeRec();
  applySD.call({ _currentAction: { shotType: 'CLOSE_UP' }, ctx: { characterMgr: {} } }, 'handheld', null, LOOK, rC.ctrl, camera, 2);
  ok(rC.calls.setShake.length === 1 && approx(rC.calls.setShake[0][0], 0.032),
    'R1f: 行为抽测 CLOSE_UP(d=2)：0.08×2/5=0.032（距离缩放生效，CU 不再是 5.1° 恐慌级抖动）', JSON.stringify(rC.calls.setShake));
  ok(/cameraCtrl\.stop\(\);/.test(body) && /clearRollShake\?\.\(\)/.test(body),
    'R2: locked_off 仍 stop() + clearRollShake?.()');
  ok(/\[0, 1\.2, 1\.2\]/.test(body), 'R3: fpv 仍 follow(char.group || char, [0,1.2,1.2])');
  ok(/cur\[1\] \+ 10/.test(body), 'R4: crane 仍抬升 +10');
  ok(/cur\[1\] \+ 18/.test(body), 'R5: drone 仍抬升 +18');
  ok((body.match(/case 'slider':/g) || []).length === 1
    && (body.match(/case 'dolly':/g) || []).length === 1
    && (body.match(/case 'gimbal':/g) || []).length === 1,
    'R6: 三器械 case 标签仍在 switch 内（唯一各一）');
  ok(!/orbitalFollow|\.orbit\(|quickTransition|hardCut/.test(body),
    'R7: 未新建 CameraController 通道（只复用 moveTo/follow/setShake/stop）');
}

// ══ G5 · 入口守卫 ════════════════════════════
group('G5 入口守卫');
{
  const r1 = makeRec();
  apply.call({ ctx: { characterMgr: {} } }, 'bogus_device', null, LOOK, r1.ctrl, camera, 2);
  ok(r1.calls.moveTo.length === 0 && r1.calls.follow.length === 0 && r1.calls.setShake.length === 0,
    'E1: 未知 support id 经 resolveSupport null 早返（零调用）');
  const r2 = makeRec();
  apply.call({ ctx: { characterMgr: {} } }, 'slider', null, LOOK, null, camera, 2);
  ok(r2.calls.moveTo.length === 0, 'E2: cameraCtrl 为空时早返');
}

// ── 输出 ──────────────────────────────────────────────────────
console.log(lines.join('\n'));
console.log(`\n通过 ${pass} / 失败 ${fail}`);
if (fail) console.log('（失败项见上方 NO 行）');
process.exit(fail ? 1 : 0);
