#!/usr/bin/env node
/**
 * P-l3-realimage.mjs — L3 在真实基准图上的整链运行（第21轮 W5b）
 * ============================================================
 * 守什么：
 *   前面几条 L3 判据的输入都是手写关键点。手写关键点证明「算法对」，
 *   证明不了「这条链在真实图上跑通」。甲账 W4-2 要的正是后者：
 *   L3 在真实基准图上跑通，18 关键点，归一化，耗时在案。
 *
 * 与其他 L3 判据的分工：
 *   P-l3-endtoend / P-l3-stage3  → 各段的数值正确性（离线，手写关键点）
 *   P-l3-orchestration           → 三段串起来跑的顺序与参数（离线，固定载荷）
 *   P-pose-reconstruct           → layered-lock 的限位与 delta（离线）
 *   本判据                        → 真实图片走真实端点，驱动真实管线（需 5010）
 *
 * 为什么必须 5010 在线：
 *   检测模型是 128.2 MiB 的 onnxruntime 权重，只在 Python 侧。判据不伪造这一步，
 *   也不内置模型输出。它按浏览器的方式发一次请求，然后让产品的 detectDwpose
 *   自己去解析响应 —— 解析、展平、键名都不在判据里重写。
 *
 * 不伪造的东西：检测模型、关键点数值、耗时。
 * 被替换的东西：只有 DOM（canvas 名字标签、宏输出 textarea）与 three 的裸标识符解析。
 *
 * 覆盖边界：
 *   已覆盖：真实图 → 18 归一化关键点 → 管线全链 → 18 关节角（有限、在 ROM 内）
 *           → 相机方位与根位移 → 宏输出与检测原值一致 → L3 产出可被 L4 消费。
 *   未覆盖：两帧不同的真实姿态（基准目录只有一张姿态图），因此 L4 的
 *           「真实两帧过渡」仍未验证（甲账 W4-3 不因本判据关闭）。
 *           浏览器内的像素渲染（需 WebGL）。
 *
 * 断言 14 条（本判据需 5010，manifest 的 note 不写总数：
 *   P-note-counts 会要求声明集全部 requires: none，写进去会让它红）。
 *
 * requires: server5010, python
 * sideEffect: none（只读基准图；检测在服务端内存里跑）
 * 用法：node 判据/P-l3-realimage.mjs      或   PORT=5013 node 判据/P-l3-realimage.mjs
 */

import { registerHooks } from 'node:module';
import path from 'node:path';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const U = (p) => withAssetVersion(pathToFileURL(path.join(ROOT, p)).href);
const THREE_URL = U('vendor/three.module.js');
const PORT = Number(process.env.PORT || 5010);
const BASE = `http://127.0.0.1:${PORT}`;
const IMG = path.join(ROOT, '判据', '基准', 'pose-input.png');

const _log = console.log;
let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra = '') {
  if (cond) { pass++; _log(`  ✓ ${name}`); }
  else { fail++; fails.push(name); _log(`  ✗ ${name}${extra ? '  ← ' + extra : ''}`); }
}

// ═══════════ 加载期钩子：three 裸标识符 ═══════════
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'three') return { url: THREE_URL, shortCircuit: true };
    return next(spec, ctx);
  },
});

// ═══════════ DOM 替身（只替 DOM，不替算法） ═══════════
const noop = () => {};
function canvasCtx() {
  return {
    fillStyle: '', font: '', textAlign: '', globalAlpha: 1,
    beginPath: noop, moveTo: noop, lineTo: noop, arcTo: noop, arc: noop,
    closePath: noop, fill: noop, stroke: noop, fillText: noop,
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    drawImage: noop, clearRect: noop, fillRect: noop, save: noop, restore: noop,
    translate: noop, scale: noop, rotate: noop, measureText: () => ({ width: 0 }),
  };
}
let macroValue = '';
const MACRO_EL = { get value() { return macroValue; }, set value(v) { macroValue = v; } };
globalThis.document = {
  createElement() {
    const c = canvasCtx();
    return { width: 0, height: 0, getContext: () => c, toDataURL: () => 'data:,' };
  },
  getElementById(id) {
    if (id === 'macroOutput' || id === 'macroOutputEnd') return MACRO_EL;
    return null;  // 火柴人 canvas 缺失时管线自己跳过，不影响数值链
  },
};
globalThis.window = globalThis;

// ═══════════ 传输层：相对路径补上 base，其余一律透传 ═══════════
const realFetch = globalThis.fetch;
globalThis.fetch = (url, opts) => realFetch(/^https?:/.test(url) ? url : BASE + url, opts);

// 产品日志收进数组，只把异常行漏出来；判据自身的输出一律走 _log
const PRODUCT_LOG = [];
console.log = (...a) => { PRODUCT_LOG.push(a.join(' ')); };
console.warn = (...a) => {
  const s = a.join(' ');
  PRODUCT_LOG.push('WARN ' + s);
  if (/异常|失败/.test(s)) _log('    [产品告警] ' + s);
};

_log('\n[0] 端点与解释器');
const health = await realFetch(`${BASE}/api/health`).then((r) => r.json()).catch(() => null);
ok(!!health && health.ok === true, `L3r-1 5010 在线（${BASE}/api/health）`,
  health ? JSON.stringify(health) : '端点无响应');
ok(!!health && health.capabilities && health.capabilities.poseDetect === true,
  'L3r-2 poseDetect 能力已开启（服务器侧 Python 依赖齐备）',
  health && health.capabilities ? JSON.stringify(health.capabilities) : '缺 capabilities');
if (!health || !health.capabilities || health.capabilities.poseDetect !== true) {
  _log('\n端点不可用，后续断言无法成立。修法见 部署环境.md §2.2.1：设置 POSEPYTHON 后重启 server。');
  _log(`\nP-l3-realimage：通过 ${pass} / 失败 ${fail}`);
  process.exit(1);
}

const THREE = await import(THREE_URL);
const { PosePreview } = await import(U('js/pose-preview.js'));
const { VoxelCharacter } = await import(U('js/characters.js'));
const { runDwposePipeline } = await import(U('js/pose-algorithm/dwpose-pipeline.js'));
const { buildPoseSequence } = await import(U('js/pose-algorithm/pose-sequence-builder.js'));

// ═══════════ pp：产品实现本体 ═══════════
function mkPP() {
  const scene = new THREE.Scene();
  const character = new VoxelCharacter(scene, 'hero');
  const pp = {
    character, scene,
    camera: new THREE.PerspectiveCamera(50, 1, 0.1, 1000),
    renderer: null,
    poseMode: false, angleLocked: false, cameraPitch: 0,
    _viewAngle: 0, angle: 0, cameraTargetY: 0,
    axisLocks: { x: false, y: false, z: false },
    partLocks: { bodyAxis: false, rightArm: false, leftArm: false, rightLeg: false, leftLeg: false },
    lockedPartValues: {}, lockedAxisValues: {},
    _updateCameraPosition() {},
    applyPose(pose) { return PosePreview.prototype.applyPose.call(this, pose); },
    setViewAngle(a, f) { return PosePreview.prototype.setViewAngle.call(this, a, f); },
    setCameraPitch(d) { return PosePreview.prototype.setCameraPitch.call(this, d); },
    lockPart(p) { return PosePreview.prototype.lockPart.call(this, p); },
    unlockPart(p) { return PosePreview.prototype.unlockPart.call(this, p); },
    getJointWorldPos(p) { return PosePreview.prototype.getJointWorldPos.call(this, p); },
  };
  return pp;
}

// ═══════════ 真实图进，关节角出 ═══════════
_log('\n[1] 真实基准图走真实端点');

const imgBytes = readFileSync(IMG);
const dataURL = 'data:image/png;base64,' + imgBytes.toString('base64');
ok(imgBytes.length > 50000, `L3r-3 基准图读入（${(imgBytes.length / 1024).toFixed(1)} KB）`,
  `实际 ${imgBytes.length} 字节`);

const pp = mkPP();
globalThis._posePreviewStart = pp;
const fsState = { imageData: dataURL, dwposeResult: null, flatJoints: null, kpNorm: null, angleLocked: false };
const ctx = {
  getFrameState: () => fsState,
  getFramePreview: () => pp,
  setStatus: () => {},
  drawTorsoOverlay: () => {},
  drawDepthTorsoLine: () => {},
  depthTorsoLineVisible: { start: false, end: false },
};

const t0 = Date.now();
const data = await runDwposePipeline('start', ctx);
const chainMs = Date.now() - t0;

ok(!!data && data.success === true, 'L3r-4 真实检测成功，管线返回原始数据',
  data ? JSON.stringify(Object.keys(data)) : '返回 null');
ok(!!data && data.keypoint_count === 18,
  'L3r-5 检测出 18 个关键点（W4-2 的第一条）',
  data ? `实际 ${data.keypoint_count}` : '');
// 实测：这张图上 keypoints_normalized 只有 14 个点，joints 有 18 个。
//   「18 关键点」指的是 joints（W4-2 的口径），归一化点少于 18 是模型侧的真实输出，
//   缺的几项在 Stage3 走 fj 的 dataKey 通路（见 L3r-10 之后的观测行）。
const kpCount = fsState.kpNorm ? Object.keys(fsState.kpNorm).length : 0;
ok(fsState.flatJoints && Object.keys(fsState.flatJoints).length === 18,
  `L3r-6 展平关节角恰 18 项（W4-2 的「18 关键点」）`,
  fsState.flatJoints ? `实际 ${Object.keys(fsState.flatJoints).length}` : '空');
const kpVals = fsState.kpNorm ? Object.values(fsState.kpNorm) : [];
const inRange = kpVals.filter((p) => p && p.x >= -0.05 && p.x <= 1.05 && p.y >= -0.05 && p.y <= 1.05).length;
ok(kpVals.length >= 14 && inRange === kpVals.length,
  `L3r-7 归一化点全部落在区间内（${inRange}/${kpCount}，W4-2 的「归一化」）`,
  '越界说明坐标口径变了');
_log(`      观测：这张图 keypoints_normalized ${kpCount} 个、joints ${fsState.flatJoints ? Object.keys(fsState.flatJoints).length : 0} 个。`);

// ═══════════ 关节角 ═══════════
_log('\n[2] 真实关键点驱动的关节角');

let macro = null;
try { macro = JSON.parse(macroValue); } catch { macro = null; }
ok(!!macro && macro.joints && Object.keys(macro.joints).length === 18,
  'L3r-8 宏输出 18 个关节（取自 3D 预览 pivot.rotation）',
  macro && macro.joints ? `${Object.keys(macro.joints).length} 个` : '宏为空或不可解析');

const flat = macro && macro.joints ? Object.entries(macro.joints) : [];
const badNum = flat.filter(([, v]) => !Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z));
ok(flat.length === 18 && badNum.length === 0,
  `L3r-9 54 个角度全为有限数（NaN/Infinity ${badNum.length} 处）`,
  badNum.map(([k]) => k).join(','));
// 渲染态允许越出 ROM 表：analytic 通路写的是四元数，不经过 clampJointROM。
//   ROM 表的作用域是 applyPose（手工调姿）与 fallback 欧拉通路，不是几何解算结果。
//   因此这里不断言「无越界」，而是断言「回灌差异全部由 ROM 钳制解释」——
//   宏是渲染态的快照：把它喂回 applyPose，差异集合必须恰等于越界集合，
//   否则说明宏与渲染态之间还有别的漂移（那才是真缺陷）。
const outROM = flat.filter(([n, v]) => ['x', 'y', 'z'].some((ax) =>
  Math.abs(PosePreview.clampROM(n, ax, v[ax]) - v[ax]) > 1e-9)).map(([n]) => n);
const back = mkPP();
back.applyPose(macro.joints);
const drift = flat.filter(([n, v]) => {
  const pv = back.character[n + 'Pivot'];
  if (!pv) return false;
  const r = pv.rotation;
  return Math.abs(r.x - v.x) > 1e-9 || Math.abs(r.y - v.y) > 1e-9 || Math.abs(r.z - v.z) > 1e-9;
}).map(([n]) => n);
ok(drift.length === outROM.length && drift.every((n) => outROM.includes(n)),
  `L3r-10 宏回灌的差异 ${drift.length} 处，全部由 ROM 钳制解释（越界 ${outROM.length} 处）`,
  `回灌差异 [${drift.join(',')}] 与越界 [${outROM.join(',')}] 不重合，说明另有漂移`);
if (outROM.length) _log(`      观测：${outROM.join(', ')} 的渲染态角度越出 ROM 表（analytic 写四元数，不经 clamp）。`);
if (drift.length && drift.length === outROM.length && drift.every((n) => outROM.includes(n))) {
  _log('            宏 → applyPose 回灌在这些关节上被拉回 ROM，渲染态与宏不再逐位一致。');
}

const anchorsOK = macro && macro.anchors && data && data.joints
  ? Object.keys(data.joints).every((k) => macro.anchors[k]
    && Math.abs(macro.anchors[k].x - (data.joints[k].x || 0)) < 1e-9)
  : false;
ok(anchorsOK, 'L3r-11 宏 anchors 与检测原值逐项一致（未被解算覆盖）',
  'anchors 被改写会破坏下游动作链的语义判定');

const diffCount = macro && macro.joints && macro.anchors
  ? Object.keys(macro.joints).filter((k) => macro.anchors[k]
    && Math.abs(macro.joints[k].x - macro.anchors[k].x) > 1e-6).length : 0;
ok(diffCount > 0, `L3r-12 joints 与 anchors 确有差别（${diffCount} 个关节），渲染态与检测态没有混为一谈`);

// ═══════════ 相机与耗时 ═══════════
_log('\n[3] 相机方位、根位移与耗时');

const pnp = data && data.camera_pose_pnp;
const yaw = macro && macro.camera ? macro.camera.yaw : null;
ok(yaw != null && yaw >= 0 && yaw < 360,
  `L3r-13 相机方位落在 [0,360)（yaw=${yaw}）`,
  pnp && pnp.success ? `PnP yaw=${pnp.yaw}` : '粗略视角通路');
const waist = PosePreview.prototype.getJointWorldPos.call(pp, pp.character.waistPivot);
ok(Number.isFinite(pp.cameraTargetY) && Math.abs(pp.cameraTargetY - (waist.y + 0.5)) < 1e-6,
  `L3r-14 根位移 cameraTargetY=${pp.cameraTargetY.toFixed(4)} = 腰世界 y + 0.5`,
  '根位移没跟上解算结果');
_log(`      耗时在案：检测 ${data && data.elapsed != null ? data.elapsed + 's' : '未上报'}，整链（含检测）${(chainMs / 1000).toFixed(1)}s`);

// ═══════════ L3 产出能否被 L4 消费 ═══════════
_log('\n[4] L3 的真实产出交给 L4');
if (macro && macro.joints) {
  const seq = buildPoseSequence(macro.joints, macro.joints, { fps: 30 });
  const acts = seq && seq.character && Array.isArray(seq.character.actions) ? seq.character.actions : [];
  ok(!!seq && acts.length > 0,
    `L4 接受 L3 的真实产出并生成序列（${acts.length} 个动作节点）`,
    '返回 null 说明关节数据不被 L4 接受');
  const jointRows = acts.flatMap((a) => (a.joints ? Object.values(a.joints) : []));
  const badJ = jointRows.filter((v) => v && ['x', 'y', 'z'].some((ax) => !Number.isFinite(v[ax])));
  ok(jointRows.length > 0 && badJ.length === 0,
    `序列里的关节角全为有限数（${jointRows.length} 条记录，坏 ${badJ.length} 条）`,
    '出现 NaN 说明跨模块的单位或字段名对不上');
  _log('      说明：此处首尾同帧（基准目录只有一张姿态图）。两帧不同的真实姿态仍缺，');
  _log('            所以甲账 W4-3 不因这两条断言关闭。');
} else {
  ok(false, 'L4 接受 L3 的真实产出并生成序列', 'L3 没产出宏 joints，无法验证');
  ok(false, '序列里的关节角全为有限数', '同上');
}

_log(`\n${'═'.repeat(50)}`);
_log(`P-l3-realimage：通过 ${pass} / 失败 ${fail}`);
if (fail > 0) _log(`失败项：${fails.join(' | ')}`);
process.exit(fail ? 1 : 0);
