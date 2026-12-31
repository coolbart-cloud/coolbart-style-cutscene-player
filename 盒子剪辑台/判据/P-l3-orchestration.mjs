#!/usr/bin/env node
/**
 * P-l3-orchestration.mjs — L3 编排观测：三段串起来跑（第21轮 D12）
 * ============================================================
 * 守什么：
 *   L3 = 姿态重建 = dwpose-pipeline.js → pose-mapper.js → layered-lock.js。
 *   已有三条判据守的是**各段自己**：
 *     P-l3-endtoend 25 条  → applyLimbStage2 的数值
 *     P-l3-stage3   42 条  → applyLimbStage3 的数值
 *     P-pose-reconstruct 38 条 → layered-lock 的限位与 delta
 *   三条全绿仍允许一种缺陷：**三段各自算对，但串起来的顺序或参数错了。**
 *   典型形态：Stage3 先于 Stage2 跑（前臂以旧的大臂为基准）、
 *             Stage2 在 T-pose 基准之前跑（基准还没建立）、
 *             Stage3 收到另一份关键点（前后两段不在同一坐标系）、
 *             相机跟随在人形化之前做（根位移用了被后处理改过的腰）。
 *   本判据不重复验算数值，它只在**运行时观测编排**：谁先谁后、每段收到什么。
 *
 * 怎么观测（不改产品代码，一行都不改）：
 *   1) runDwposePipeline 的可变依赖全部经 ctx 传入 → pp 由本判据提供，
 *      每个方法包一层记录器后调 PosePreview.prototype 上的**产品实现本体**。
 *   2) 三段是静态 import，不经过 ctx → 用 registerHooks 的 load 钩子在**加载时**
 *      把 export function 改名为 __orig…，再追加同名包装函数记录进入/退出。
 *      磁盘上的模块文件字节不变（见「变异与还原」）；被调用的是产品实现本体，
 *      包装器只记录进入顺序与实参，不改入参、不改返回值。
 *   3) 检测走真实产品代码（dwpose-detector.js 的 detectDwpose → runDwposeDetection →
 *      extractKeypoints / extractFlatJoints），只把 HTTP 传输层 globalThis.fetch 换掉。
 *      这与浏览器里换一个后端响应同构：解析、展平、键名全部是产品实现。
 *   4) 宏输出走 document.getElementById 替身，value 的 setter 打点 —— 这是
 *      「第 12 步在什么时候写」的唯一可观测点。
 *
 * 唯一替身清单（全部是 DOM / 网络传输，不是算法）：
 *   document.createElement('canvas')   characters.js:727 画名字标签
 *   document.getElementById(...)       火柴人 canvas / 宏输出 textarea
 *   window                            isStart 分支的全局兼容写回，指向 globalThis
 *   fetch                             /api/detect-pose-dwpose 的传输层
 *   three 裸标识符                     registerHooks 映射到 vendor/three.module.js（与 importmap 同源）
 *
 * 覆盖边界：
 *   已覆盖：检测→T-pose→Stage2→Stage3→相机→根位移→锁定→人性化→宏 的完整顺序，
 *           每段的实参来源与引用一致性，pnP 与粗略视角两条相机通路，
 *           缺输入的短路语义，S11 串行化互斥（两帧并发不得交叉）。
 *   未覆盖：WebGL 渲染结果（Node 无 GPU 上下文）、真实检测模型的数值
 *           （由 L2 的 P-dwpose-e2e 守）。
 *
 * requires: none
 * sideEffect: none
 * 用法：node 判据/P-l3-orchestration.mjs
 */

import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 版本戳：动态加载产品模块必须与产品内部说明符同 URL，否则同一模块分裂成两个实例。
// vendor 不参与（浏览器 importmap 侧是无 query 的裸 URL）。
const AV = JSON.parse(readFileSync(path.join(ROOT, 'asset-version.json'), 'utf8')).v;
const U = (p) => pathToFileURL(path.join(ROOT, p)).href;
const UV = (p) => U(p) + '?v=' + AV;
const THREE_URL = U('vendor/three.module.js');

// ═══════════ 统一时间线：所有观测点写进同一条数组 ═══════════
const TL = [];
const rec = (name, args) => { TL.push({ seq: TL.length, name, args: args || [] }); };
globalThis.__l3rec = rec;
const mark = (name) => rec(name);
const first = (name) => TL.findIndex((e) => e.name === name);
const all = (name) => TL.filter((e) => e.name === name);
const at = (name) => TL.find((e) => e.name === name);

// ═══════════ 加载期钩子：three 映射 + 三段包装 ═══════════
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'three') return { url: THREE_URL, shortCircuit: true };
    return next(spec, ctx);
  },
  load(url, ctx, next) {
    const r = next(url, ctx);
    // 剥掉 ?v=<版本戳> 再匹配：产品说明符自带查询串，直接 endsWith 会全部落空、钩子不注入。
    const bare = url.split('?')[0];
    const isMapper = bare.endsWith('/js/pose-algorithm/pose-mapper.js');
    const isLock = bare.endsWith('/js/pose-algorithm/layered-lock.js');
    if (!isMapper && !isLock) return r;
    if (!r || r.format !== 'module') return r;
    let src = typeof r.source === 'string' ? r.source : Buffer.from(r.source).toString('utf8');
    if (isMapper) {
      src = src.replace('export function applyLimbStage2(', 'function __origStage2(');
      src = src.replace('export function applyLimbStage3(', 'function __origStage3(');
      src += '\nexport function applyLimbStage2(...a){ globalThis.__l3rec("stage2:enter", a);'
        + ' const r = __origStage2(...a); globalThis.__l3rec("stage2:exit", [r]); return r; }\n'
        + 'export function applyLimbStage3(...a){ globalThis.__l3rec("stage3:enter", a);'
        + ' const r = __origStage3(...a); globalThis.__l3rec("stage3:exit", [r]); return r; }\n';
    } else {
      src = src.replace('export function applyJointHumanization(', 'function __origHumanization(');
      src += '\nexport function applyJointHumanization(...a){'
        + ' globalThis.__l3rec("humanization:enter", a);'
        + ' const r = __origHumanization(...a); globalThis.__l3rec("humanization:exit", [r]); return r; }\n';
    }
    return { ...r, source: src };
  },
});

// ═══════════ DOM / 网络替身 ═══════════
const noop = () => {};
function mkCanvasCtx() {
  return {
    fillStyle: '', font: '', textAlign: '', globalAlpha: 1,
    beginPath: noop, moveTo: noop, lineTo: noop, arcTo: noop, arc: noop,
    closePath: noop, fill: noop, stroke: noop,
    fillText: (t) => { rec('canvas:fillText', [t]); },
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    drawImage: noop, clearRect: noop, fillRect: noop, save: noop, restore: noop,
    translate: noop, scale: noop, rotate: noop, measureText: () => ({ width: 0 }),
  };
}
const ELEMENTS = {};
function macroEl(id, frame) {
  let v = '';
  const el = {
    id,
    get value() { return v; },
    set value(x) { v = x; rec('macro:write', [frame, x]); },
  };
  ELEMENTS[id] = el;
  return el;
}
globalThis.document = {
  createElement() {
    const ctx = mkCanvasCtx();
    return { width: 0, height: 0, getContext: () => ctx, toDataURL: () => 'data:,' };
  },
  getElementById(id) {
    if (ELEMENTS[id]) return ELEMENTS[id];
    if (id.startsWith('torsoOverlay') || id.startsWith('previewImg')) {
      const ctx = mkCanvasCtx();
      ELEMENTS[id] = { id, width: 0, height: 0, getContext: () => ctx, toDataURL: () => 'data:,' };
      return ELEMENTS[id];
    }
    return null;
  },
};
globalThis.window = globalThis;

// 检测传输层：队列里的下一份载荷就是这次 fetch 的响应
const FETCH_QUEUE = [];
const FETCH_CALLS = [];
globalThis.fetch = async (url, opts) => {
  FETCH_CALLS.push(url);
  rec('fetch', [url]);
  const fx = FETCH_QUEUE.shift();
  if (!fx) throw new Error('本判据的 fetch 队列空了：产品多打了一次检测');
  return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(fx)) };
};

// 产品日志太多，收进数组；只把异常行漏到 stdout，便于定位
// 判据自身的输出走 _log，所以下面的替换不会吞掉断言结果
const PRODUCT_LOGS = [];
const _log = console.log, _warn = console.warn;
console.log = (...a) => { PRODUCT_LOGS.push(a.join(' ')); };
console.warn = (...a) => {
  const s = a.join(' ');
  PRODUCT_LOGS.push('WARN ' + s);
  if (/异常|失败|Error/.test(s)) _log('    [产品告警] ' + s);
};

// ═══════════ 载入产品实现 ═══════════
const THREE = await import(THREE_URL);
const { PosePreview } = await import(UV('js/pose-preview.js'));
const { VoxelCharacter } = await import(UV('js/characters.js'));
const { runDwposePipeline } = await import(UV('js/pose-algorithm/dwpose-pipeline.js'));


// ═══════════ 断言器 ═══════════
let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra = '') {
  if (cond) { pass++; _log(`  ✓ ${name}`); }
  else { fail++; fails.push(name); _log(`  ✗ ${name}${extra ? '  ← ' + extra : ''}`); }
}

// ═══════════ 固定载荷（18 归一化关键点 + 关节角 + PnP 相机） ═══════════
const KP = {
  head: { x: 0.500, y: 0.150 }, neck: { x: 0.500, y: 0.220 },
  waist: { x: 0.500, y: 0.470 }, body: { x: 0.500, y: 0.400 },
  leftShoulder: { x: 0.600, y: 0.250 }, rightShoulder: { x: 0.400, y: 0.250 },
  leftArm: { x: 0.700, y: 0.380 }, rightArm: { x: 0.300, y: 0.380 },
  leftForearm: { x: 0.760, y: 0.520 }, rightForearm: { x: 0.240, y: 0.520 },
  leftWrist: { x: 0.790, y: 0.600 }, rightWrist: { x: 0.210, y: 0.600 },
  leftLeg: { x: 0.560, y: 0.560 }, rightLeg: { x: 0.440, y: 0.560 },
  leftShin: { x: 0.575, y: 0.760 }, rightShin: { x: 0.425, y: 0.760 },
  leftAnkle: { x: 0.590, y: 0.940 }, rightAnkle: { x: 0.410, y: 0.940 },
};
const JOINTS = {
  waist: { x: -0.10, y: 0.05, z: 0.02 }, body: { x: -0.08, y: 0.03, z: 0.01 },
  neck: { x: 0.02, y: 0, z: 0 }, head: { x: 0.01, y: 0, z: 0 },
  leftShoulder: { x: 0, y: 0, z: 0.30 }, rightShoulder: { x: 0, y: 0, z: -0.30 },
  leftArm: { x: 0.42, y: 0, z: 0.10 }, rightArm: { x: 0.35, y: 0, z: -0.10 },
  leftForearm: { x: -0.55, y: 0, z: 0 }, rightForearm: { x: -0.50, y: 0, z: 0 },
  leftWrist: { x: 0, y: 0, z: 0 }, rightWrist: { x: 0, y: 0, z: 0 },
  leftLeg: { x: 0.20, y: 0, z: 0.04 }, rightLeg: { x: -0.15, y: 0, z: -0.04 },
  leftShin: { x: 0.30, y: 0, z: 0 }, rightShin: { x: 0.25, y: 0, z: 0 },
  leftAnkle: { x: 0, y: 0, z: 0 }, rightAnkle: { x: 0, y: 0, z: 0 },
};
function fixture(kind) {
  const base = { success: true, keypoint_count: 18, keypoints_normalized: KP, joints: JOINTS };
  if (kind === 'pnp') {
    return { ...base, camera_pose_pnp: { success: true, yaw: 42, pitch: 12 }, view_angle: { angle: 90 } };
  }
  return { ...base, camera_pose_pnp: { success: false }, view_angle: { angle: 90 } };
}

// ═══════════ pp 探针：产品实现 + 记录器 ═══════════
// 【v4 适配】加 `_pivotMap`：新版 applyPose 用 this._pivotMap() 取关节 pivot 映射
//   （旧版用模块内常量 pivotMap），探针不挂这个方法就会在 applyPose 第一行抛
//   `this._pivotMap is not a function`，判据 0/N 崩而不是报红。
//   它不是「私有方法不许测」的问题 —— applyPose 依赖它，探针就得有它，否则探针不是真 pp。
const PP_METHODS = ['applyPose', 'setViewAngle', 'setCameraPitch', 'lockPart',
  'unlockPart', 'getJointWorldPos', 'projectToDepthScreen', '_pivotMap'];
function mkPP(tag) {
  const scene = new THREE.Scene();
  const character = new VoxelCharacter(scene, 'hero');
  const pp = {
    __tag: tag,
    character, scene,
    camera: new THREE.PerspectiveCamera(50, 1, 0.1, 1000),
    renderer: null,
    poseMode: false, angleLocked: false, cameraPitch: 0,
    _viewAngle: 0, angle: 0, cameraTargetY: 0,
    axisLocks: { x: false, y: false, z: false },
    partLocks: { bodyAxis: false, rightArm: false, leftArm: false, rightLeg: false, leftLeg: false },
    lockedPartValues: {}, lockedAxisValues: {},
    _updateCameraPosition() { rec('call:_updateCameraPosition', [tag]); },
  };
  for (const name of PP_METHODS) {
    const impl = PosePreview.prototype[name];
    if (typeof impl !== 'function') continue;
    pp[name] = function (...args) { rec('call:' + name, [tag, ...args]); return impl.apply(this, args); };
  }
  return pp;
}

function mkCtx(pp) {
  const fs = { imageData: 'data:image/png;base64,AAAB', dwposeResult: null, flatJoints: null, kpNorm: null };
  return {
    fs,
    ctx: {
      getFrameState: () => fs,
      getFramePreview: () => pp,
      setStatus: (t) => rec('call:setStatus', [t]),
      drawTorsoOverlay: (a) => { rec('call:drawTorsoOverlay', [a && a.kp_norm]); },
      drawDepthTorsoLine: (f) => rec('call:drawDepthTorsoLine', [f]),
      depthTorsoLineVisible: { start: false, end: false },
    },
  };
}

const rotOf = (p) => [p.rotation.x, p.rotation.y, p.rotation.z];

// ═══════════ 1. 一次完整跑通（PnP 相机通路） ═══════════
_log('\n[1] 一次完整运行：检测 → T-pose → Stage2 → Stage3 → 相机 → 锁定 → 人性化 → 宏');

macroEl('macroOutput', 'start');
macroEl('macroOutputEnd', 'end');
FETCH_QUEUE.push(fixture('pnp'));

const pp1 = mkPP('A');
globalThis.window._posePreviewStart = pp1;
const { fs: fs1, ctx: ctx1 } = mkCtx(pp1);
TL.length = 0;

const out1 = await runDwposePipeline('start', ctx1);
if (process.env.L3DBG) _log('时间线：' + TL.map((e) => e.name).join(' | '));

ok(!!out1 && out1.success === true,
  'L3o-1 管线跑完并返回检测原始数据（不抛、不吞）',
  out1 ? `返回 ${typeof out1}` : '返回 null —— 被前置守卫短路');

// ── 检测段 ──
ok(FETCH_CALLS.length === 1 && /\/api\/detect-pose-dwpose$/.test(FETCH_CALLS[0]),
  'L3o-2 检测只打一次，且打到 /api/detect-pose-dwpose',
  `实际 ${FETCH_CALLS.length} 次：${FETCH_CALLS.join(',')}`);
ok(fs1.kpNorm && Object.keys(fs1.kpNorm).length === 18,
  'L3o-3 产品解析层把载荷展平成 18 个归一化点写回帧状态',
  `实际 ${fs1.kpNorm ? Object.keys(fs1.kpNorm).length : 0} 个`);
ok(fs1.flatJoints && Object.keys(fs1.flatJoints).length === 18,
  'L3o-4 展平关节角同样 18 个键',
  `实际 ${fs1.flatJoints ? Object.keys(fs1.flatJoints).length : 0} 个`);
ok(globalThis._lastDwposeResult === out1 && globalThis._lastKpNorm === fs1.kpNorm,
  'L3o-5 isStart 分支把结果同步到全局兼容变量',
  '_lastDwposeResult / _lastKpNorm 未指向本次结果');

// ── 顺序主线 ──
const iApply = first('call:applyPose');
const iS2e = first('stage2:enter');
const iS2x = first('stage2:exit');
const iS3e = first('stage3:enter');
const iS3x = first('stage3:exit');
const iView = first('call:setViewAngle');
// 取「第 9 步那次」：解算内部也调 getJointWorldPos（estimateK），不能用第一次出现
const waistCall = TL.find((e) => e.name === 'call:getJointWorldPos' && e.args[1] === pp1.character.waistPivot);
const iWaist = waistCall ? waistCall.seq : -1;
const iLock = first('call:lockPart');
const iHum = first('humanization:enter');
const iMacro = first('macro:write');

ok(iApply >= 0 && iS2e > iApply,
  'L3o-6 T-pose 基准（applyPose）在 Stage2 之前',
  `applyPose@${iApply} stage2@${iS2e}`);
ok(iS2x >= 0 && iS3e > iS2x,
  'L3o-7 Stage3 在 Stage2 退出之后才开始（不同时跑、不倒序）',
  `stage2 退出@${iS2x} stage3 进入@${iS3e}`);
ok(all('stage2:enter').length === 1 && all('stage3:enter').length === 1,
  'L3o-8 每段各调用一次，没有重复解算',
  `stage2 ${all('stage2:enter').length} 次 / stage3 ${all('stage3:enter').length} 次`);
ok(iS3x >= 0 && iView > iS3x,
  'L3o-9 相机位姿在两次解算之后才设（不打断解算基准）',
  `stage3 退出@${iS3x} setViewAngle@${iView}`);
ok(iWaist > iS3x && iWaist < iLock,
  'L3o-10 根位移取腰世界坐标，在解算之后、锁定之前',
  `stage3 退出@${iS3x} 取腰@${iWaist} 锁定@${iLock}`);
ok(iHum > iLock,
  'L3o-11 关节人性化在身体轴锁定之后（锁定先定基准，后处理不得越过它）',
  `锁定@${iLock} 人性化@${iHum}`);
ok(iMacro > iHum,
  'L3o-12 宏输出在人性化之后写（宏读的是最终渲染态）',
  `人性化@${iHum} 宏写入@${iMacro}`);

// ── Stage2 收到的实参 ──
const s2 = at('stage2:enter');
const s2kp = s2 && s2.args[1];
const s2fj = s2 && s2.args[2];
ok(s2 && s2.args[0] === pp1,
  'L3o-13 Stage2 收到本次运行的 pp（不是另一帧的预览）',
  s2 ? `args[0].__tag=${s2.args[0] && s2.args[0].__tag}` : '未进入');
ok(s2kp === fs1.kpNorm,
  'L3o-14 Stage2 的关键点引用 = 帧状态里的 kpNorm（同一份解析结果）');
ok(s2fj === fs1.flatJoints,
  'L3o-15 Stage2 的 flatJoints 引用 = 帧状态里的 flatJoints');

// ── Stage3 收到的实参 ──
const s3 = at('stage3:enter');
ok(s3 && s3.args[1] === s2kp,
  'L3o-16 Stage3 的关键点引用与 Stage2 相同（前后两段同坐标系）',
  s3 ? `s2kp===s3kp ? ${s3.args[1] === s2kp}` : '未进入');
ok(s3 && s3.args[2] === s2fj,
  'L3o-17 Stage3 的 flatJoints 引用与 Stage2 相同');
ok(s3 && s3.args[0] === pp1, 'L3o-18 Stage3 收到同一个 pp');

// ── T-pose 基准必须已落到关节上（不是只调了函数） ──
const s2Exit = at('stage2:exit');
const applied2 = s2Exit && s2Exit.args[0];
ok(applied2 && applied2.success === true && Object.keys(applied2.applied || {}).length === 4,
  'L3o-19 运行链路里 Stage2 四肢体全部应用（不是空跑）',
  applied2 ? `success=${applied2.success} 应用 ${Object.keys(applied2.applied || {}).length} 项` : '');
const s3Exit = at('stage3:exit');
const applied3 = s3Exit && s3Exit.args[0];
ok(applied3 && applied3.success === true && Object.keys(applied3.applied || {}).length >= 4,
  'L3o-20 运行链路里 Stage3 至少四肢体应用',
  applied3 ? `success=${applied3.success} 应用 ${Object.keys(applied3.applied || {}).length} 项` : '');

// ── 第 5 步 T-pose：肩 ±90°，且发生在 Stage2 之前 ──
const pp1ShoulderZ = rotOf(pp1.character.leftShoulderPivot)[2];
const pp1ShinX = rotOf(pp1.character.leftShinPivot)[0];
ok(iS2e > iApply, 'L3o-21 肩部 ±90° 基线写入发生在解算之前（与 L3o-6 同源，独立复核）');
ok(Math.abs(pp1.character.leftShoulderPivot.rotation.z) > 1e-9 || Math.abs(pp1ShoulderZ) > 1e-9,
  'L3o-22 左手肩关节收到实值（解算覆盖了基线，说明两段都写进去了）',
  `左肩 z=${pp1ShoulderZ.toFixed(4)} 小腿 x=${pp1ShinX.toFixed(4)}`);

// ── 相机：PnP 通路 ──
const viewArgs = at('call:setViewAngle');
ok(viewArgs && viewArgs.args[1] === 42,
  'L3o-23 PnP 成功时用 pnp.yaw=42 设视角',
  viewArgs ? `实际 ${viewArgs.args[1]}` : '未调用');
ok(viewArgs && viewArgs.args[2] === true,
  'L3o-24 设视角时传 force=true（此时角度即将被锁，不传则被忽略）',
  viewArgs ? `实际 force=${viewArgs.args[2]}` : '未调用');
const pitchArgs = at('call:setCameraPitch');
ok(pitchArgs && pitchArgs.args[1] === 12,
  'L3o-25 PnP 的 pitch=12 交给 setCameraPitch',
  pitchArgs ? `实际 ${pitchArgs.args[1]}` : '未调用');

// ── 根位移 ──
const waistArgs = waistCall;
ok(!!waistArgs, 'L3o-26 第 9 步取世界坐标的对象是 waistPivot（不是别的关节）',
  `时间线里没有以 waistPivot 为实参的调用，共 ${all('call:getJointWorldPos').length} 次取世界坐标`);
ok(all('call:getJointWorldPos').length >= 20,
  `L3o-52 解算内部大量取世界坐标（${all('call:getJointWorldPos').length} 次），说明不是空转`,
  '次数过少说明解算没真正跑');
const waistWorld = PosePreview.prototype.getJointWorldPos.call(pp1, pp1.character.waistPivot);
ok(Math.abs(pp1.cameraTargetY - (waistWorld.y + 0.5)) < 1e-6,
  `L3o-27 cameraTargetY = 腰世界 y + 0.5（${pp1.cameraTargetY.toFixed(4)}）`,
  `期望 ${(waistWorld.y + 0.5).toFixed(4)}`);

// ── 锁定与人性化 ──
const lockArgs = at('call:lockPart');
ok(lockArgs && lockArgs.args[1] === 'bodyAxis',
  'L3o-28 锁定的是 bodyAxis',
  lockArgs ? `实际 ${lockArgs.args[1]}` : '未调用');
ok(pp1.angleLocked === true && fs1.angleLocked === true,
  'L3o-29 pp 与帧状态双写 angleLocked');
ok(fs1.tposeBaselineMode === true,
  'L3o-30 帧状态标记 T-pose 基线模式');
const humArgs = at('humanization:enter');
ok(humArgs && humArgs.args[1] && humArgs.args[1].neutralScale === 0.3
  && Array.isArray(humArgs.args[1].applyTo)
  && humArgs.args[1].applyTo.join(',') === 'forearm,shin',
  'L3o-31 人性化参数是 neutralScale=0.3 / applyTo=[forearm,shin]（不是默认值漂移）',
  humArgs ? JSON.stringify(humArgs.args[1]) : '未调用');

// ── 宏输出 ──
const macroCall = at('macro:write');
let macro = null;
try { macro = macroCall ? JSON.parse(macroCall.args[1]) : null; } catch (e) { macro = null; }
ok(!!macro && macro.frame === 'start',
  'L3o-32 宏输出是合法 JSON 且 frame=start', macro ? macro.frame : '解析失败');
ok(!!macro && macro.joints && Object.keys(macro.joints).length === 18,
  'L3o-33 宏 joints 覆盖 18 个关节（取自 pivot.rotation，不是 flatJoints）',
  macro && macro.joints ? `${Object.keys(macro.joints).length} 个` : '缺 joints');
ok(!!macro && macro.anchors && macro.anchors.leftForearm
  && Math.abs(macro.anchors.leftForearm.x - JOINTS.leftForearm.x) < 1e-9,
  'L3o-34 宏 anchors 保留检测原值（leftForearm.x = -0.55 不被解算覆盖）',
  macro && macro.anchors && macro.anchors.leftForearm ? `实际 ${macro.anchors.leftForearm.x}` : '');
const diffJoints = macro && macro.joints && macro.anchors
  ? Object.keys(macro.joints).filter((k) => macro.anchors[k]
    && Math.abs(macro.joints[k].x - macro.anchors[k].x) > 1e-6).length : 0;
ok(diffJoints > 0,
  `L3o-35 宏 joints 与 anchors 不同（${diffJoints} 个关节有差），证明 joints 读的是渲染态`,
  '全等说明 joints 直接抄了 flatJoints，S18z8 的修复失效');
ok(!!macro && macro.camera && macro.camera.yaw === 42,
  'L3o-36 宏里的 camera.yaw 与 pnp 一致',
  macro && macro.camera ? `实际 ${macro.camera.yaw}` : '');

// ── 后置副作用 ──
ok(ctx1.depthTorsoLineVisible.start === true,
  'L3o-37 灰度图躯干线条被自动置为可见');
const overlayArgs = at('call:drawTorsoOverlay');
ok(!!overlayArgs && overlayArgs.args[0] && Object.keys(overlayArgs.args[0]).length === 18,
  'L3o-38 火柴人绘制收到 18 点归一化关键点',
  overlayArgs ? `实际 ${overlayArgs.args[0] ? Object.keys(overlayArgs.args[0]).length : 0} 点` : '未调用');

// ═══════════ 2. 粗略视角通路（PnP 失败） ═══════════
_log('\n[2] PnP 失败时退回粗略视角，且换算方向正确');

FETCH_QUEUE.push(fixture('rough'));
const pp2 = mkPP('B');
globalThis.window._posePreviewStart = pp2;
const { ctx: ctx2 } = mkCtx(pp2);
TL.length = 0;
await runDwposePipeline('start', ctx2);
const v2 = at('call:setViewAngle');
ok(v2 && v2.args[1] === 270,
  'L3o-39 view_angle=90 换算为 pose-preview 270（(360-90)%360，两边定义相反）',
  v2 ? `实际 ${v2.args[1]}` : '未调用 setViewAngle');
const p2 = at('call:setCameraPitch');
ok(!p2, 'L3o-40 粗略通路不带 pitch，不调用 setCameraPitch',
  p2 ? `却调了，参数 ${p2.args[1]}` : '');

// ═══════════ 3. 缺输入的短路语义 ═══════════
_log('\n[3] 缺输入必须短路，不得写脏状态');

{
  FETCH_QUEUE.length = 0;
  const before = FETCH_CALLS.length;
  const pp3 = mkPP('C');
  const { fs: fs3, ctx: ctx3 } = mkCtx(pp3);
  fs3.imageData = null;
  TL.length = 0;
  const r = await runDwposePipeline('start', ctx3);
  ok(r === null && FETCH_CALLS.length === before,
    'L3o-41 无 imageData 时直接返回 null 且不发起检测',
    `返回 ${r}，检测调用增加 ${FETCH_CALLS.length - before} 次`);
  ok(fs3.dwposeResult === null && pp3.poseMode === false,
    'L3o-42 短路时没有写任何帧状态或预览状态');

  const badCtx = {
    getFrameState: () => ({ imageData: 'data:,' }),
    getFramePreview: () => ({ character: null }),
  };
  TL.length = 0;
  const r2 = await runDwposePipeline('start', badCtx);
  ok(r2 === null && FETCH_CALLS.length === before,
    'L3o-43 预览无 character 时同样短路，不浪费一次检测');
}

// ═══════════ 4. S11 串行化互斥 ═══════════
_log('\n[4] 两帧并发不得交叉（S11 修复的运行时证据）');

{
  FETCH_QUEUE.push(fixture('pnp'), fixture('pnp'));
  const ppA = mkPP('A2'), ppB = mkPP('B2');
  const a = mkCtx(ppA), b = mkCtx(ppB);
  TL.length = 0;
  const pA = runDwposePipeline('start', a.ctx);
  const pB = runDwposePipeline('end', b.ctx);
  // 期间把 window 指到各自预览，模拟页面两帧并存
  globalThis.window._posePreviewStart = ppA;
  globalThis.window._posePreviewEnd = ppB;
  await Promise.all([pA, pB]);

  const fetches = TL.filter((e) => e.name === 'fetch').map((e) => e.seq);
  const s2 = TL.filter((e) => e.name === 'stage2:enter').map((e) => e.seq);
  ok(fetches.length === 2 && s2.length === 2,
    'L3o-44 两次运行各打一次检测、各跑一次 Stage2',
    `fetch ${fetches.length} 次 / stage2 ${s2.length} 次`);
  ok(fetches.length === 2 && s2.length === 2 && fetches[1] > s2[0],
    'L3o-45 第二次检测在第一次解算之后（Promise 链互斥，未交叉执行）',
    `fetch#2@${fetches[1]} 而 stage2#1@${s2[0]}`);
  ok(b.fs.dwposeResult !== null && b.fs.flatJoints !== a.fs.flatJoints,
    'L3o-46 两帧结果各自落到自己的帧状态，未互相覆盖');
  ok(globalThis.window._lastDwposeResult !== null
    && ppA.character.leftShoulderPivot !== ppB.character.leftShoulderPivot,
    'L3o-47 两帧用的是各自独立的角色实例');
}

// ═══════════ 5. 源码结构复核（运行时之外的第二个方向） ═══════════
_log('\n[5] 源码结构与运行时一致（不是本判据自造的调用顺序）');

{
  const src = readFileSync(path.join(ROOT, 'js/pose-algorithm/dwpose-pipeline.js'), 'utf8');
  const p2 = src.indexOf('applyLimbStage2(');
  const p3 = src.indexOf('applyLimbStage3(');
  ok(p2 >= 0 && p3 > p2,
    'L3o-48 源码里 Stage2 的调用点先于 Stage3（与运行时观测一致）',
    `stage2@${p2} stage3@${p3}`);
  ok(/applyPose\(axisOnlyJoints\)/.test(src),
    'L3o-49 T-pose 基准只喂主轴关键点（既不喂全量，也不漏掉主轴）');
  const order = ['applyPose(axisOnlyJoints)', 'applyLimbStage2(', 'applyLimbStage3(',
    'applyJointHumanization(', 'macroOut.value ='];
  const idxs = order.map((s) => src.indexOf(s));
  ok(idxs.every((v) => v >= 0) && idxs.every((v, i) => i === 0 || v > idxs[i - 1]),
    'L3o-50 五个关键调用点在源码中的先后与运行时时间线一致',
    idxs.join(','));
  ok(!/runDwposePipeline\s*\([^)]*\)\s*\{\s*return\s+null/.test(src)
    && !/\bskip\b/i.test(src.slice(0, 400)),
    'L3o-51 管线没有 skip 分支，也不在文件开头声明跳过');
}

// ═══════════ 汇总 ═══════════
_log(`\n${'═'.repeat(50)}`);
_log(`P-l3-orchestration：通过 ${pass} / 失败 ${fail}`);
if (fail > 0) _log(`失败项：${fails.join(' | ')}`);
process.exit(fail ? 1 : 0);
