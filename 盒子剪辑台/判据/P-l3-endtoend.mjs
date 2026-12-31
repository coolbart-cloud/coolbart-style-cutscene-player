/**
 * P-l3-endtoend.mjs — L3 端到端：关键点 → 关节角（第15轮 W5）
 * ============================================================
 * 守什么：
 *   L3 = 把 2D 关键点变成三维关节角。本判据守其中的主映射：
 *   pose-mapper.js 的 applyLimbStage2（大臂 / 大腿）。
 *
 * 为什么它能离线跑（第15轮实测更正）：
 *   applyLimbStage2 依赖 pp.clampJointROM 与 pp.getJointWorldPos。
 *   第13轮的记录说这两个方法「在 pose-studio-dual.html 的类内，不在任何模块中」。
 *   实测不成立：两者都在 js/pose-preview.js（clampJointROM :364，getJointWorldPos :394），
 *   该文件第 18 行是 `export class PosePreview`，是 ES 模块。HTML 只 import 它。
 *   两者都不使用 this，因此直接取 prototype 方法就是产品实现本身，不是第二套实现。
 *
 * 唯一的非产品成分：
 *   js/characters.js:727 的 _createNameTag 调用 document.createElement('canvas') 画名字标签。
 *   本判据注入一个最小 canvas 2D 替身。替的是 DOM，不是算法。关节角计算不读 canvas。
 *   three 裸标识符由 registerHooks 映射到 vendor/three.module.js，与浏览器 importmap 同源。
 *
 * 覆盖边界：
 *   已覆盖：clampROM 钳制、角色构造、getJointWorldPos、applyLimbStage2 的
 *           analytic 路径、方向随输入变化、确定性、关节限位、失败语义。
 *   未覆盖：applyLimbStage3（前臂 / 小腿）、runDwposePipeline 的取帧与相机位姿。
 *           前者需要同样的骨架，可另立判据；后者需要真实检测数据，由 P-dwpose-e2e 守。
 *
 * 依据：12-工作项-判据补齐.md §7.3、13-工作项-功能链修复.md §5.2
 * 用法：node 判据/P-l3-endtoend.mjs
 */

import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const U = (p) => pathToFileURL(path.join(ROOT, p)).href;
const THREE_URL = U('vendor/three.module.js');

// 浏览器用 importmap 把裸标识符 three 指到 vendor。Node 用 resolve 钩子做同一件事。
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'three') return { url: THREE_URL, shortCircuit: true };
    return next(spec, ctx);
  },
});

// 最小 canvas 2D 替身。仅为 characters.js 的名字标签提供上下文。
const noop = () => {};
globalThis.document = {
  createElement() {
    const ctx = {
      fillStyle: '', font: '', textAlign: '', globalAlpha: 1,
      beginPath: noop, moveTo: noop, lineTo: noop, arcTo: noop, arc: noop,
      closePath: noop, fill: noop, stroke: noop, fillText: noop,
      getImageData: () => ({ data: new Uint8ClampedArray(4) }),
      drawImage: noop, clearRect: noop, fillRect: noop, save: noop, restore: noop,
      translate: noop, scale: noop, rotate: noop, measureText: () => ({ width: 0 }),
    };
    return { width: 0, height: 0, getContext: () => ctx, toDataURL: () => 'data:,' };
  },
};

const THREE = await import(THREE_URL);
const { PosePreview } = await import(U('js/pose-preview.js'));
const { VoxelCharacter } = await import(U('js/characters.js'));
const { applyLimbStage2 } = await import(U('js/pose-algorithm/pose-mapper.js'));

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; fails.push(name); console.log(`  ✗ ${name}${extra ? '  ← ' + extra : ''}`); }
}

// ═══════════ 1. 前置：类与方法真的可取出 ═══════════
console.log('\n[1] PosePreview 的真实实现可取出');

ok(typeof PosePreview === 'function' && typeof PosePreview.clampROM === 'function',
  'L3e-1 PosePreview 是类，clampROM 是静态方法',
  `typeof=${typeof PosePreview}`);

// 静态表必须存在，否则钳制是空转
const romOk = PosePreview.JOINT_ROM && PosePreview.JOINT_ROM.arm && PosePreview.JOINT_ROM_KEY;
ok(!!romOk, 'L3e-2 JOINT_ROM 与 JOINT_ROM_KEY 存在',
  '缺表则 clampROM 直接返回原值，钳制无效果');

// ═══════════ 2. 钳制行为（数值必须落在表值上）═══════════
console.log('\n[2] clampROM 真的钳制');

const armHi = PosePreview.JOINT_ROM.arm.x[1];   // 1.7
const legLo = PosePreview.JOINT_ROM.leg.x[0];   // -2.09
ok(Math.abs(PosePreview.clampROM('leftArm', 'x', 2.0) - armHi) < 1e-9,
  `L3e-3 clampROM(leftArm,x,2.0) = ${armHi}`,
  `实际 ${PosePreview.clampROM('leftArm', 'x', 2.0)}`);
ok(Math.abs(PosePreview.clampROM('leftLeg', 'x', -5) - legLo) < 1e-9,
  `L3e-4 clampROM(leftLeg,x,-5) = ${legLo}`,
  `实际 ${PosePreview.clampROM('leftLeg', 'x', -5)}`);
ok(PosePreview.clampROM('leftArm', 'x', 0.3) === 0.3,
  'L3e-5 区间内的值原样返回，不被改写');

// ═══════════ 3. 角色可在 Node 构造 ═══════════
console.log('\n[3] 角色与关节世界坐标');

function mkPP() {
  const scene = new THREE.Scene();
  const character = new VoxelCharacter(scene, 'hero');
  return {
    character, scene,
    // 真实页面里这两个方法挂在实例上。产品实现不使用 this，直接取 prototype 即可。
    clampJointROM: PosePreview.prototype.clampJointROM,
    getJointWorldPos: PosePreview.prototype.getJointWorldPos,
  };
}

const PIVOTS = ['waistPivot', 'bodyPivot', 'leftShoulderPivot', 'rightShoulderPivot',
  'leftArmPivot', 'rightArmPivot', 'leftForearmPivot', 'rightForearmPivot',
  'leftLegPivot', 'rightLegPivot', 'leftShinPivot', 'rightShinPivot'];

let pp0 = null;
try { pp0 = mkPP(); } catch (e) { pp0 = null; }
ok(!!pp0, 'L3e-6 VoxelCharacter 在 Node 中构造成功',
  pp0 ? '' : '构造抛异常。canvas 替身不足或依赖链断裂');

if (pp0) {
  const missing = PIVOTS.filter((k) => !pp0.character[k]);
  ok(missing.length === 0,
    `L3e-7 十二个 pivot 全部存在（缺 ${missing.length}）`,
    missing.join(','));

  const wp = pp0.getJointWorldPos(pp0.character.waistPivot);
  ok(wp && Number.isFinite(wp.y) && wp.y > 0,
    `L3e-8 getJointWorldPos(waistPivot) = (${wp ? wp.x.toFixed(3) : '?'}, ${wp ? wp.y.toFixed(3) : '?'}, ${wp ? wp.z.toFixed(3) : '?'})`,
    'y 必须为正，腰部在身体中上部');
  ok(pp0.getJointWorldPos(null) === null, 'L3e-9 getJointWorldPos 对 null 返回 null，不抛');
}

// ═══════════ 4. 关键点 → 关节角（主通路）═══════════
console.log('\n[4] 关键点进入，关节角出来');

// 归一化图像坐标，y 向下。含肘（leftArm/rightArm）与膝（leftShin/rightShin）。
// 缺肘膝时 analyticLimbDirection 返回 null，会走 fallback，测不到主通路。
const KP = {
  head: { x: 0.500, y: 0.150 }, neck: { x: 0.500, y: 0.220 },
  leftShoulder: { x: 0.620, y: 0.250 }, rightShoulder: { x: 0.380, y: 0.250 },
  leftArm: { x: 0.740, y: 0.400 }, rightArm: { x: 0.260, y: 0.400 },
  leftLeg: { x: 0.560, y: 0.550 }, rightLeg: { x: 0.440, y: 0.550 },
  leftShin: { x: 0.575, y: 0.760 }, rightShin: { x: 0.425, y: 0.760 },
};

const pp1 = mkPP();
const r1 = applyLimbStage2(pp1, KP, {});
const appliedKeys = Object.keys(r1.applied || {});

ok(r1.success === true, 'L3e-10 完整关键点时 success 为 true',
  `实际 success=${r1.success} error=${r1.error}`);
ok(appliedKeys.length === 4, `L3e-11 四条肢体全部应用（实际 ${appliedKeys.length}）`,
  appliedKeys.join(','));
ok(appliedKeys.every((k) => k.endsWith('.analytic')),
  'L3e-12 四条都走 analytic 主通路，未退化到 fallback',
  appliedKeys.join(','));

// 真实数值：左肩的 z 旋转必须由关键点算出，不是 0
const rotOf = (p) => [p.rotation.x, p.rotation.y, p.rotation.z];
const sh1 = rotOf(pp1.character.leftShoulderPivot);
ok(Math.abs(sh1[2]) > 1e-6,
  `L3e-13 左肩 z 旋转为实算值（${sh1[2].toFixed(5)}）`,
  '为 0 说明方向没写进去');
ok(r1.trunkIntact === true, 'L3e-14 躯干轴未被改动（trunkIntact）');

// ═══════════ 5. 方向随输入变化（反例守卫）═══════════
console.log('\n[5] 输入变了，关节角必须跟着变');

const run = (kp) => {
  const pp = mkPP();
  const r = applyLimbStage2(pp, kp, {});
  return { r, arm: rotOf(pp.character.leftShoulderPivot)[2], leg: rotOf(pp.character.leftLegPivot)[0] };
};
// 左肘点放低（更靠下、更靠内）
const lower = run({ ...KP, leftArm: { x: 0.660, y: 0.440 } });
// 左肘点抬高（更靠上、更靠外）
const higher = run({ ...KP, leftArm: { x: 0.800, y: 0.300 } });

ok(Math.abs(lower.arm - sh1[2]) > 1e-3,
  `L3e-15 肘点下移后左肩 z 变化（${sh1[2].toFixed(5)} → ${lower.arm.toFixed(5)}）`,
  '不变说明返回值与输入无关，是写死的');
ok(Math.abs(higher.arm - lower.arm) > 1e-3,
  `L3e-16 两个不同肘点给出不同角度（${lower.arm.toFixed(5)} vs ${higher.arm.toFixed(5)}）`,
  '相同说明映射塌缩');

// ═══════════ 6. 确定性 ═══════════
console.log('\n[6] 确定性');

const seq = (n) => {
  const pp = mkPP();
  const r = applyLimbStage2(pp, KP, {});
  return JSON.stringify({
    applied: r.applied,
    sh: rotOf(pp.character.leftShoulderPivot),
    leg: rotOf(pp.character.leftLegPivot),
  }, (k, v) => (typeof v === 'number' ? +v.toFixed(9) : v));
};
const s1 = seq(1), s2 = seq(2);
ok(s1 === s2, 'L3e-17 同一输入连跑两次结果逐位相同',
  `${s1.slice(0, 60)} / ${s2.slice(0, 60)}`);

// ═══════════ 7. 关节限位 ═══════════
console.log('\n[7] 关节限位');

{
  const pp = mkPP();
  applyLimbStage2(pp, KP, {});
  const checked = [
    ['leftShoulder', 'leftShoulderPivot', 'z'],
    ['rightShoulder', 'rightShoulderPivot', 'z'],
    ['leftArm', 'leftArmPivot', 'x'],
    ['rightArm', 'rightArmPivot', 'x'],
    ['leftLeg', 'leftLegPivot', 'x'],
    ['rightLeg', 'rightLegPivot', 'x'],
    ['leftLeg', 'leftLegPivot', 'z'],
    ['rightLeg', 'rightLegPivot', 'z'],
  ];
  const bad = [];
  for (const [joint, pivot, axis] of checked) {
    const key = PosePreview.JOINT_ROM_KEY[joint];
    const range = PosePreview.JOINT_ROM[key] && PosePreview.JOINT_ROM[key][axis];
    if (!range) continue;
    const v = pp.character[pivot].rotation[axis];
    if (v < range[0] - 1e-6 || v > range[1] + 1e-6) {
      bad.push(`${joint}.${axis}=${v.toFixed(4)} ∉ [${range[0]},${range[1]}]`);
    }
  }
  ok(bad.length === 0, `L3e-18 八个受检轴全部落在 JOINT_ROM 内（越界 ${bad.length}）`, bad.join(' | '));
}

// ═══════════ 8. 失败语义（第15轮修 R-29）═══════════
console.log('\n[8] 失败必须说失败');

{
  const pp = mkPP();
  const rEmpty = applyLimbStage2(pp, {}, {});
  ok(rEmpty.success === false,
    'L3e-19 无关键点时 success 为 false',
    `实际 success=${rEmpty.success}，applied=${Object.keys(rEmpty.applied || {}).length} 项。` +
    '修前此处恒为 true，返回值与事实不符');
  ok(typeof rEmpty.error === 'string' && rEmpty.error.length > 0,
    `L3e-20 失败时给出 error（${String(rEmpty.error).slice(0, 40)}）`,
    '无 error 时调用方只能打印 undefined');
  ok(Object.keys(rEmpty.applied || {}).length === 0,
    'L3e-21 失败时 applied 为空，不虚报应用项');

  // 缺肘点时走 fallback / 不应用，success 必须反映真实结果
  const noElbow = { ...KP };
  delete noElbow.leftArm; delete noElbow.rightArm;
  const rNoElbow = applyLimbStage2(mkPP(), noElbow, {});
  const nApplied = Object.keys(rNoElbow.applied || {}).length;
  ok((nApplied > 0) === (rNoElbow.success === true),
    `L3e-22 success 与应用项数量一致（应用 ${nApplied} 项，success=${rNoElbow.success}）`,
    '一致是要求：有应用就是 true，无应用就是 false');
}

// ═══════════ 9. 接线断言（只 import 不算接线）═══════════
console.log('\n[9] 编排层真的调用');

{
  const pipeSrc = readFileSync(path.join(ROOT, 'js/pose-algorithm/dwpose-pipeline.js'), 'utf8');
  const hits = (pipeSrc.match(/applyLimbStage2\s*\(/g) || []).length;
  ok(hits >= 1, `L3e-23 applyLimbStage2 在 dwpose-pipeline.js 中被调用（${hits} 处）`,
    '只 import 不调用等于没接线');
  // 结构断言：函数体内必须有「applied 为空即失败」的守卫，且它出现在 success:true 之前。
  // 注意不能断言 success:true 字面量不存在——修复后它仍应存在于成功分支，
  // 断言它消失会把正确结果判成红（本判据第一版就犯了这个错）。
  const mapperSrc = readFileSync(path.join(ROOT, 'js/pose-algorithm/pose-mapper.js'), 'utf8');
  const fromA2 = mapperSrc.slice(mapperSrc.indexOf('export function applyLimbStage2'));
  const a2Body = fromA2.slice(0, fromA2.indexOf('export function applyLimbStage3'));
  const guardIdx = a2Body.search(/Object\.keys\(applied\)\.length\s*===\s*0/);
  const okIdx = a2Body.lastIndexOf('success:true, applied, trunkIntact');
  ok(guardIdx >= 0 && /success\s*:\s*false/.test(a2Body.slice(guardIdx)),
    'L3e-24 applyLimbStage2 有「applied 为空即 success:false」的守卫',
    '缺守卫则 R-29 回退：空结果仍报成功');
  ok(guardIdx >= 0 && okIdx > guardIdx,
    'L3e-25 成功返回位于失败守卫之后，失败路径不会漏过',
    `守卫位置 ${guardIdx}，成功返回位置 ${okIdx}`);
}

// ═══════════ 汇总 ═══════════
console.log(`\n${'═'.repeat(50)}`);
console.log(`P-l3-endtoend：通过 ${pass} / 失败 ${fail}`);
if (fail > 0) console.log(`失败项：${fails.join(' | ')}`);
process.exit(fail ? 1 : 0);
