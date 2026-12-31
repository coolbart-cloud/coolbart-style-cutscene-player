/**
 * P-l3-stage3.mjs — L3 Stage3：前臂 / 小腿 / 踝关节（第16轮 D3）
 * ============================================================
 * 守什么：
 *   L3 = 把 2D 关键点变成三维关节角。P-l3-endtoend 守 Stage2（大臂 / 大腿）。
 *   本判据守 Stage3（前臂 / 小腿 / 踝），也就是 L3 三段通路的第三段。
 *
 * 真实管线顺序（不是本判据发明的）：
 *   dwpose-pipeline.js:141  applyLimbStage2(pp, kpNorm,  flatJoints)
 *   dwpose-pipeline.js:148  applyLimbStage3(pp, kpNorm3, flatJoints)
 *   Stage3 的 parentPivot 是 Stage2 写过的 leftArmPivot / leftLegPivot。
 *   因此本判据必须两阶段连跑，单独跑 Stage3 测不到真实前置条件。
 *
 * 两条计算通路（判据必须都覆盖）：
 *   analytic —— analyticLimbDirection 写 startPivot.quaternion。
 *               需要 kp[左肘] 与 kp[左腕]，两者缺一即返回 null。
 *   fallback —— 写 rotation.x，并且经过 clampJointROM 钳制。
 *               只有 analytic 失败时才走。要测钳制，必须故意缺关键点。
 *
 * 本轮修的产品缺陷（R-29 同型第二处）：
 *   修前尾部无条件 `return {success:true, applied, limbIntact}`。
 *   关键点不足时四个肢体一个都不动，仍报成功。
 *   唯一调用方 dwpose-pipeline.js:149 按 `s3.success ? '成功' : s3.error` 打印，
 *   于是修前它在什么都没做的情况下打印「成功」。修法与 Stage2 的 R-29 完全同构。
 *
 * 离线可行性的依据（第15轮实测，非推断）：
 *   applyStage3 依赖 pp.clampJointROM / pp.getJointWorldPos / pp.scene / pp.character。
 *   前两个在 js/pose-preview.js（:364 / :394），该文件 `export class PosePreview`，是 ES 模块。
 *   两者都不使用 this，直接取 prototype 方法就是产品实现本身，不是第二套实现。
 *   three 裸标识符由 registerHooks 映射到 vendor/three.module.js，与浏览器 importmap 同源。
 *   唯一替身是 characters.js:727 的 canvas 2D（画名字标签），替 DOM 不替算法。
 *
 * 覆盖边界：
 *   已覆盖：两阶段顺序、analytic 主通路（4 条）、前臂/小腿四元数真写入、
 *           limbIntact 跨阶段保护、输入响应、踝关节符号约定、确定性、
 *           fallback 通路与 ROM 钳制（含超界输入）、失败语义、下游真调用。
 *   未覆盖：runDwposePipeline 的取帧与相机位姿（需真实检测数据，由 P-dwpose-e2e 守）。
 *
 * 依据：12-工作项-判据补齐.md §7.3、13-工作项-功能链修复.md §5.2
 * 用法：node 判据/P-l3-stage3.mjs
 */

import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const U = (p) => pathToFileURL(path.join(ROOT, p)).href;
const THREE_URL = U('vendor/three.module.js');

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'three') return { url: THREE_URL, shortCircuit: true };
    return next(spec, ctx);
  },
});

// 最小 canvas 2D 替身。仅为 characters.js 的 _createNameTag 提供上下文。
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
const { applyLimbStage2, applyLimbStage3 } = await import(U('js/pose-algorithm/pose-mapper.js'));

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; fails.push(name); console.log(`  ✗ ${name}${extra ? '  ← ' + extra : ''}`); }
}

// ═══════════ 1. 前置：产品实现与依赖表可取出 ═══════════
console.log('\n[1] 前置：Stage3 的真实实现与依赖表');

ok(typeof applyLimbStage3 === 'function', 'S3-1 applyLimbStage3 可从产品模块导入',
  `typeof=${typeof applyLimbStage3}`);

const STAGE3_PIVOTS = ['leftForearmPivot', 'rightForearmPivot', 'leftShinPivot',
  'rightShinPivot', 'leftAnklePivot', 'rightAnklePivot', 'leftArmPivot', 'leftLegPivot'];

function mkPP() {
  const scene = new THREE.Scene();
  const character = new VoxelCharacter(scene, 'hero');
  return {
    character, scene,
    clampJointROM: PosePreview.prototype.clampJointROM,
    getJointWorldPos: PosePreview.prototype.getJointWorldPos,
  };
}

let probe = null;
try { probe = mkPP(); } catch (e) { probe = null; }
ok(!!probe, 'S3-2 角色可构造（canvas 替身足够）',
  probe ? '' : '构造抛异常，后续全部依赖它');

if (probe) {
  const missing = STAGE3_PIVOTS.filter((k) => !probe.character[k]);
  ok(missing.length === 0, `S3-3 Stage3 的 8 个 pivot 全部存在（缺 ${missing.length}）`,
    missing.join(','));
}

const ROM = PosePreview.JOINT_ROM;
ok(!!(ROM && ROM.forearm && ROM.shin && ROM.ankle),
  'S3-4 JOINT_ROM 含 forearm / shin / ankle 三张表',
  '缺表则 fallback 的钳制是空转');

// 结构断言：fallback 读的是 order 表里声明的 dataKey，不是硬编码的键名。
// 这防止「名单里改了名字、取数处没改」这类脱钩。
const MAPPER_SRC = readFileSync(path.join(ROOT, 'js/pose-algorithm/pose-mapper.js'), 'utf8');
ok(/const d = fj\[item\.dataKey\];/.test(MAPPER_SRC),
  'S3-5 fallback 通过 item.dataKey 取 fj，键名与 order 表同源',
  '若改成 fj.leftForearm 之类的字面量，order 表就成了装饰');

const DECLARED = [...MAPPER_SRC.matchAll(/dataKey:'(\w+)'/g)].map((m) => m[1]);
const expectKeys = ['leftForearm', 'rightForearm', 'leftShin', 'rightShin'];
ok(expectKeys.every((k) => DECLARED.includes(k)) && DECLARED.length === 4,
  `S3-6 order 表声明 4 个 dataKey：${DECLARED.join(',')}`,
  `实际 ${DECLARED.length} 个`);

// ═══════════ 2. 两阶段真实顺序 ═══════════
console.log('\n[2] Stage2 → Stage3 顺序执行（真实管线顺序）');

// 归一化图像坐标，y 向下。比 P-l3-endtoend 多补腕（Forearm）与踝（Ankle）。
const KP = {
  head: { x: 0.500, y: 0.150 }, neck: { x: 0.500, y: 0.220 },
  leftShoulder: { x: 0.620, y: 0.250 }, rightShoulder: { x: 0.380, y: 0.250 },
  leftArm: { x: 0.740, y: 0.400 }, rightArm: { x: 0.260, y: 0.400 },
  leftForearm: { x: 0.800, y: 0.520 }, rightForearm: { x: 0.200, y: 0.520 },
  leftLeg: { x: 0.560, y: 0.550 }, rightLeg: { x: 0.440, y: 0.550 },
  leftShin: { x: 0.575, y: 0.760 }, rightShin: { x: 0.425, y: 0.760 },
  leftAnkle: { x: 0.580, y: 0.950 }, rightAnkle: { x: 0.420, y: 0.950 },
};

const q4 = (p) => p.quaternion.toArray().map((v) => +v.toFixed(6));
const rot6 = (p) => [+p.rotation.x.toFixed(6), +p.rotation.y.toFixed(6), +p.rotation.z.toFixed(6)];

const ppA = mkPP();
const r2 = applyLimbStage2(ppA, KP, {});
const keys2 = Object.keys(r2.applied || {});
ok(r2.success === true && keys2.length === 4,
  `S3-7 Stage2 先跑通（success=${r2.success}，应用 ${keys2.length} 条）`,
  `error=${r2.error}`);

// Stage3 之前必须记下 Stage2 的成果，用于跨阶段保护验证
const s2Snapshot = {
  lArmX: ppA.character.leftArmPivot.rotation.x, rArmX: ppA.character.rightArmPivot.rotation.x,
  lShZ: ppA.character.leftShoulderPivot.rotation.z, rShZ: ppA.character.rightShoulderPivot.rotation.z,
  lLegX: ppA.character.leftLegPivot.rotation.x, rLegX: ppA.character.rightLegPivot.rotation.x,
  lLegZ: ppA.character.leftLegPivot.rotation.z, rLegZ: ppA.character.rightLegPivot.rotation.z,
};
const foreBefore = { l: q4(ppA.character.leftForearmPivot), r: q4(ppA.character.rightForearmPivot) };
const shinBefore = { l: q4(ppA.character.leftShinPivot), r: q4(ppA.character.rightShinPivot) };

const r3 = applyLimbStage3(ppA, KP, {});
const keys3 = Object.keys(r3.applied || {});
const analytic3 = keys3.filter((k) => k.endsWith('.analytic'));

ok(r3.success === true, `S3-8 Stage3 完整关键点时 success 为 true`,
  `实际 success=${r3.success} error=${r3.error}`);
ok(analytic3.length === 4, `S3-9 四条肢体全部走 analytic（实际 ${analytic3.length}）`,
  analytic3.join(','));
ok(analytic3.every((k) => /^左前臂|^右前臂|^左小腿|^右小腿/.test(k)),
  'S3-10 analytic 的四条是前臂×2 与小腿×2',
  analytic3.join(','));

// cos 值来源：analyticLimbDirection 用 min(0.95, max(cosMin, l2dWorld/l3d))，cosMin=0.70
const cosVals = analytic3.map((k) => parseFloat(String(r3.applied[k]).replace('cos=', '')));
ok(cosVals.every((v) => v >= 0.70 - 1e-9 && v <= 0.95 + 1e-9),
  `S3-11 四条 cos 值落在 [0.70, 0.95]（${cosVals.join(', ')}）`,
  '越界说明 clamp 下限或上限失效');

// analytic 写的是 quaternion。写没写进去，看四元数是否离开单位元。
const unit = [0, 0, 0, 1];
const isUnit = (a) => a.every((v, i) => Math.abs(v - unit[i]) < 1e-6);
const foreAfter = { l: q4(ppA.character.leftForearmPivot), r: q4(ppA.character.rightForearmPivot) };
const shinAfter = { l: q4(ppA.character.leftShinPivot), r: q4(ppA.character.rightShinPivot) };

ok(!isUnit(foreAfter.l) && !isUnit(foreAfter.r),
  `S3-12 左右前臂四元数被真写入（非单位元）`,
  `左=${JSON.stringify(foreAfter.l)}`);
ok(!isUnit(shinAfter.l) && !isUnit(shinAfter.r),
  `S3-13 左右小腿四元数被真写入（非单位元）`,
  `左=${JSON.stringify(shinAfter.l)}`);
ok(JSON.stringify(foreBefore.l) !== JSON.stringify(foreAfter.l),
  'S3-14 左前臂四元数在 Stage3 中确实发生变化',
  `前=${JSON.stringify(foreBefore.l)} 后=${JSON.stringify(foreAfter.l)}`);

// 跨阶段保护：Stage3 不得改动 Stage2 写的大臂 / 大腿
ok(r3.limbIntact === true, 'S3-15 limbIntact 为 true（Stage3 未污染大臂 / 大腿）',
  '为 false 说明 analytic 的 parentQ 写错了对象');
const s2After = {
  lArmX: ppA.character.leftArmPivot.rotation.x, rArmX: ppA.character.rightArmPivot.rotation.x,
  lShZ: ppA.character.leftShoulderPivot.rotation.z, rShZ: ppA.character.rightShoulderPivot.rotation.z,
  lLegX: ppA.character.leftLegPivot.rotation.x, rLegX: ppA.character.rightLegPivot.rotation.x,
  lLegZ: ppA.character.leftLegPivot.rotation.z, rLegZ: ppA.character.rightLegPivot.rotation.z,
};
ok(JSON.stringify(s2Snapshot) === JSON.stringify(s2After),
  'S3-16 Stage2 的 8 个数值在 Stage3 前后逐字节相同',
  'limbIntact 用的是 ===，本断言用序列化，两者互为独立证据');

// ═══════════ 3. 输入响应 ═══════════
console.log('\n[3] 输入变了，Stage3 的关节角必须跟着变');

const runBoth = (kp, fj = {}) => {
  const pp = mkPP();
  const a = applyLimbStage2(pp, kp, {});
  const b = applyLimbStage3(pp, kp, fj);
  return { pp, s2: a, s3: b, fore: q4(pp.character.leftForearmPivot), shin: q4(pp.character.leftShinPivot) };
};

// 腕点往外下方摆（肘角变大）
const A1 = runBoth(KP);
const A2 = runBoth({ ...KP, leftForearm: { x: 0.870, y: 0.430 } });
ok(JSON.stringify(A1.fore) !== JSON.stringify(A2.fore),
  'S3-17 左腕点改变 → 左前臂四元数随之改变',
  `A=${JSON.stringify(A1.fore)} B=${JSON.stringify(A2.fore)}`);

// 两个不同的腕点必须给出两个不同的结果，防止「只跟某一个点有关」
const A3 = runBoth({ ...KP, leftForearm: { x: 0.720, y: 0.620 } });
ok(JSON.stringify(A2.fore) !== JSON.stringify(A3.fore),
  'S3-18 两个不同腕点给出两个不同结果（不是常量）',
  `B=${JSON.stringify(A2.fore)} C=${JSON.stringify(A3.fore)}`);

// 踝点决定小腿 endKp，改它必须改小腿
const A4 = runBoth({ ...KP, leftAnkle: { x: 0.640, y: 0.900 } });
ok(JSON.stringify(A1.shin) !== JSON.stringify(A4.shin),
  'S3-19 左踝点改变 → 左小腿四元数随之改变',
  `A=${JSON.stringify(A1.shin)} D=${JSON.stringify(A4.shin)}`);

// ═══════════ 4. 踝关节符号约定 ═══════════
console.log('\n[4] 踝关节：shinZ 的符号决定踝角');

const ankleApplied = keys3.filter((k) => k === '左踝' || k === '右踝');
ok(ankleApplied.length === 2, `S3-20 左右踝各写入一条（实际 ${ankleApplied.length}）`,
  ankleApplied.join(','));

const ankleVal = (k) => {
  const m = /shinZ=(-?[\d.]+) ankleX=(-?[\d.]+)/.exec(String(r3.applied[k] || ''));
  return m ? { shinZ: parseFloat(m[1]), ankleX: parseFloat(m[2]) } : null;
};
const la = ankleVal('左踝');
ok(la !== null, 'S3-21 踝角的 shinZ / ankleX 可从 applied 解析',
  JSON.stringify(r3.applied['左踝']));
if (la) {
  ok(la.ankleX === -0.5 || la.ankleX === 1.0,
    `S3-22 ankleX 只取 -0.5 或 1.0（实际 ${la.ankleX}）`,
    '出现第三个数说明分支漏了');
  // 源码约定：ankleX = shinZ > 0 ? -0.5 : 1.0
  const expect = la.shinZ > 0 ? -0.5 : 1.0;
  ok(la.ankleX === expect,
    `S3-23 shinZ=${la.shinZ} 与 ankleX=${la.ankleX} 满足符号约定`,
    `期望 ${expect}`);
  ok(Math.abs(ppA.character.leftAnklePivot.rotation.x - la.ankleX) < 1e-9,
    'S3-24 左踝 pivot 的 rotation.x 等于 applied 报告的 ankleX',
    `pivot=${ppA.character.leftAnklePivot.rotation.x}`);
}

// ═══════════ 5. 确定性 ═══════════
console.log('\n[5] 同一输入必须得到同一结果');

const D1 = runBoth(KP);
const D2 = runBoth(KP);
ok(JSON.stringify(D1.s3.applied) === JSON.stringify(D2.s3.applied),
  'S3-25 两次运行的 applied 逐位一致');
ok(JSON.stringify(D1.fore) === JSON.stringify(D2.fore) &&
   JSON.stringify(D1.shin) === JSON.stringify(D2.shin),
  'S3-26 两次运行的前臂 / 小腿四元数逐位一致',
  '不一致说明存在未受控的全局状态');

// ═══════════ 6. fallback 通路与 ROM 钳制 ═══════════
console.log('\n[6] analytic 失败时走 fallback，且必须被 ROM 钳制');

// 删掉腕点 → analyticLimbDirection 收到 kp[leftForearm]=undefined → 返回 null
const noWrist = { ...KP };
delete noWrist.leftForearm;
const F1 = runBoth(noWrist, { leftForearm: { x: -2.0 } });
const f1key = Object.keys(F1.s3.applied || {}).find((k) => k === '左前臂.fallback');
ok(!!f1key, 'S3-27 缺腕点时左前臂走 fallback（analytic 已退让）',
  Object.keys(F1.s3.applied || {}).join(','));

const foreRange = ROM.forearm.x;
const f1x = F1.pp.character.leftForearmPivot.rotation.x;
ok(f1x >= foreRange[0] - 1e-9 && f1x <= foreRange[1] + 1e-9,
  `S3-28 fallback 的前臂 x=${f1x.toFixed(4)} 落在 ROM [${foreRange[0]}, ${foreRange[1]}]`,
  '越界说明 clampJointROM 没作用在 fallback 上');

// 超界输入必须被钳到上限。fallback 的 forearm 公式是 |raw| - π。
const F2 = runBoth(noWrist, { leftForearm: { x: 10 } });
const f2x = F2.pp.character.leftForearmPivot.rotation.x;
ok(Math.abs(f2x - foreRange[1]) < 1e-9,
  `S3-29 超界输入被钳到前臂上限 ${foreRange[1]}（实际 ${f2x}）`,
  `|10| - π ≈ 6.86，必须被压回 ${foreRange[1]}`);

// 删掉踝点 → 小腿 analytic 失败 → fallback
const noAnkle = { ...KP };
delete noAnkle.leftAnkle;
const F3 = runBoth(noAnkle, { leftShin: { x: 0.5 } });
const f3key = Object.keys(F3.s3.applied || {}).find((k) => k === '左小腿.fallback');
ok(!!f3key, 'S3-30 缺踝点时左小腿走 fallback',
  Object.keys(F3.s3.applied || {}).join(','));

const shinRange = ROM.shin.x;
const f3x = F3.pp.character.leftShinPivot.rotation.x;
ok(f3x >= shinRange[0] - 1e-9 && f3x <= shinRange[1] + 1e-9,
  `S3-31 fallback 的小腿 x=${f3x.toFixed(4)} 落在 ROM [${shinRange[0]}, ${shinRange[1]}]`);

// 超界输入必须被钳到上限。fallback 的 shin 公式是 π - raw。
const F4 = runBoth(noAnkle, { leftShin: { x: -10 } });
const f4x = F4.pp.character.leftShinPivot.rotation.x;
ok(Math.abs(f4x - shinRange[1]) < 1e-9,
  `S3-32 超界输入被钳到小腿上限 ${shinRange[1]}（实际 ${f4x}）`,
  `π - (-10) ≈ 13.14，必须被压回 ${shinRange[1]}`);

// ═══════════ 7. 失败语义（本轮修的产品缺陷）═══════════
console.log('\n[7] 什么都没应用时，不得报告成功');

const ppE = mkPP();
const rE = applyLimbStage3(ppE, {}, {});
const limbKeysE = Object.keys(rE.applied || {}).filter((k) => !k.includes('踝'));

ok(rE.success === false, `S3-33 空关键点 + 空 fj → success 为 false（实际 ${rE.success}）`,
  'R-29 同型第二处。修前此处恒定返回 true');
ok(typeof rE.error === 'string' && rE.error.length > 0,
  `S3-34 失败时给出 error 说明（${JSON.stringify(rE.error)}）`,
  '无 error 时调用方只能打印 undefined');
ok(/no limb applied/.test(String(rE.error || '')),
  'S3-35 error 指明是「没有肢体被应用」',
  '措辞要与 Stage2 一致，便于统一检索');
ok(limbKeysE.length === 0,
  `S3-36 失败时 applied 不含任何肢体项（实际 ${limbKeysE.length}）`,
  limbKeysE.join(','));

// success 与肢体应用数必须一致。这是返回值诚实性的总断言。
const consistency = [rE, r3].every((r) => {
  const n = Object.keys(r.applied || {}).filter((k) => !k.includes('踝')).length;
  return r.success === (n > 0);
});
ok(consistency,
  'S3-37 success 与「肢体应用数大于零」始终一致（成功/失败两个用例）',
  `空=${rE.success} 满=${r3.success}`);

// 结构断言：守卫必须存在，且成功返回必须在守卫之后。
// 只查「有没有 return success:true」会误判——成功分支本来就该有这一句。
const guardIdx = MAPPER_SRC.indexOf('if (limbCount === 0)');
const successIdx = MAPPER_SRC.lastIndexOf('return {success:true, applied, limbIntact}');
ok(guardIdx > 0, 'S3-38 源码中存在 limbCount === 0 的失败守卫',
  '守卫被删则 S3-33 会变红，但本断言直接指向结构');
ok(guardIdx > 0 && successIdx > guardIdx,
  'S3-39 成功返回位于失败守卫之后（守卫先拦住空结果）',
  `guard@${guardIdx} success@${successIdx}`);
ok(/const limbCount = Object\.keys\(applied\)\.length;/.test(MAPPER_SRC) &&
   MAPPER_SRC.indexOf('const limbCount') < MAPPER_SRC.indexOf('// 踝关节动态旋转'),
  'S3-40 肢体数在踝关节追加之前固化（否则踝项会冒充肢体项）',
  '踝关节段会往 applied 追加两项，顺序错了守卫就永不触发');

// ═══════════ 8. 下游真接线 ═══════════
console.log('\n[8] 下游真的调用它，并按返回值分支');

const PIPE_SRC = readFileSync(path.join(ROOT, 'js/pose-algorithm/dwpose-pipeline.js'), 'utf8');
const callHits = (PIPE_SRC.match(/applyLimbStage3\s*\(/g) || []).length;
ok(callHits >= 1, `S3-41 dwpose-pipeline.js 真调用 applyLimbStage3（${callHits} 处）`,
  '只 import 不调用等于没接线');
ok(/s3\.success\s*\?/.test(PIPE_SRC),
  'S3-42 调用方按 s3.success 分支，不无条件打印成功',
  '修前此处恒为成功，返回值说谎没有外部症状');

// ═══════════ 汇总 ═══════════
console.log('\n' + '='.repeat(56));
console.log(`通过 ${pass} / 失败 ${fail}`);
if (fail > 0) {
  console.log('失败项（与断言行同名前缀不同符号，便于机械统计）：');
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
console.log('全部通过');
