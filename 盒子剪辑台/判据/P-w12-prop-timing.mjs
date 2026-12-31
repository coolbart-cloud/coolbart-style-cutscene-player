/**
 * P-w12-prop-timing：WP12-H 道具 propScript 时间编译层判据。
 *
 * 覆盖：
 * - A 模块契约与卫生（纯函数、复用 playback-time-map，不重造时间映射内核）
 * - B compilePropTiming / mapPropOffsetToWindow / resolvePropEventOffset 单元：
 *     作者窗口解析、恒等快路径（含顿帧窗内作者步骤保持原位）、缩放/顿帧/策略映射、
 *     hold-tail 短窗未达相位夹取、loop 首周期、越界保持绝对、follow 墙钟增量不缩放
 * - C 宏展开契约：武器预设/覆盖/额外步骤带 propTiming（offset/follow + ownerIndex），
 *     展开本身仍写绝对作者偏移（静态产物零漂移）；无预设自定义 prop 不带 propTiming
 * - D 宿主接线：CutPlayer._attachPlaybackPolicies + _compilePropTimingForOwner
 *     真实 _buildPlayMacro → macroToTimeline → 宿主重编译：默认窗口逐位一致、
 *     缩窗/扩窗/fill/hold-tail 相位对齐、release 跟随不早于落地、动作事件时间不变、
 *     无节点不崩不改时刻；宏对象零泄漏 propTiming
 * - E 语义矩阵元数据：duration-semantics 登记新时间模型，保留既有审计字段
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const importJs = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

let passed = 0;
let failed = 0;
function ok(label, condition, detail = '') {
  if (condition) passed += 1;
  else failed += 1;
  console.log(`${condition ? 'PASS' : 'FAIL'} ${label}${condition ? '' : `  ${detail}`}`);
}
const approx = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

const pt = await importJs('js/prop-timing-compile.mjs');
const pbm = await importJs('js/playback-time-map.mjs');
const { CutPlayer } = await importJs('js/cut-player.js');
CutPlayer.prototype._init = function () {};
const { macroToTimeline } = await importJs('js/macro-system.js');
const registry = await importJs('js/node-registry.js');
const semantics = await importJs('js/duration-semantics.mjs');

const propEvents = (events) => events.filter((e) => /^prop_/.test(String(e && e.action && e.action.type)));
const timesOf = (events, type) => events
  .filter((e) => e && e.action && e.action.type === type)
  .map((e) => e.time);

function makeHostNode({ type, time = 2, duration, playback, animState, propOverrides }) {
  const node = { id: 'n1', type, characterId: 'A', time, duration };
  if (animState !== undefined) node.animState = animState;
  if (playback !== undefined) node.playback = playback;
  if (propOverrides !== undefined) node.propOverrides = propOverrides;
  return node;
}

function hostPipeline(node) {
  const p = new CutPlayer({ clientWidth: 800, clientHeight: 600 });
  p.tracks = [{ id: 'A', characterId: 'A', position: [0, 15, 0], nodes: [node] }];
  p.cameraTrack = { nodes: [] };
  p.subtitles = [];
  p.dependencies = [];
  p.tailDuration = 30;
  const macro = p._buildPlayMacro();
  const events = macroToTimeline(macro);
  const before = propEvents(events).map((e) => [e.action.type, e.time]);
  p._attachPlaybackPolicies(events);
  const after = propEvents(events).map((e) => ({
    type: e.action.type,
    time: e.time,
    pt: e.propTiming || null,
  }));
  return { p, macro, events, before, after };
}

const findProp = (after, type, nth = 0) => after.filter((x) => x.type === type)[nth] || null;

// ── A. 模块契约与卫生 ─────────────────────────────────────────────────────
console.log('A. 模块契约与卫生');
{
  const src = fs.readFileSync(path.join(ROOT, 'js/prop-timing-compile.mjs'), 'utf8');
  ok('A1 schema 版本固定', pt.PROP_TIMING_COMPILE_SCHEMA === 'voxel.prop-timing-compile/v1');
  ok('A2 导出编译/映射/跟随/作者窗口四个入口',
    typeof pt.compilePropTiming === 'function' && typeof pt.mapPropOffsetToWindow === 'function'
    && typeof pt.resolvePropEventOffset === 'function' && typeof pt.resolvePropAuthoredWindow === 'function');
  ok('A3 纯模块卫生：不依赖 DOM / node:* / 注册表，仅复用 playback-time-map 内核',
    !/from\s+['"]node:/.test(src) && !/\bdocument\.|\bwindow\.|\bglobalThis\b/.test(src)
    && /from '\.\/playback-time-map\.mjs(?:\?v=[^']*)?'/.test(src)
    && /compilePlaybackTimeMap/.test(src) && /mapWindowToSource/.test(src) && /mapSourcePhaseToWindow/.test(src));
  ok('A4 warning 文案常量导出', pt.PROP_TIMING_WARNINGS && typeof pt.PROP_TIMING_WARNINGS.PHASE_UNREACHED === 'string'
    && typeof pt.PROP_TIMING_WARNINGS.OUT_OF_AUTHORED_WINDOW === 'string');
}

// ── B. 编译与映射单元 ─────────────────────────────────────────────────────
console.log('B. 编译与映射单元');
{
  ok('B1 作者窗口：meta.duration 优先于 clip', pt.resolvePropAuthoredWindow({ duration: 6 }, 1.8) === 6);
  ok('B2 作者窗口：meta 无 duration 退回 clip', pt.resolvePropAuthoredWindow({}, 1.8) === 1.8);
  ok('B3 作者窗口：都缺 → null', pt.resolvePropAuthoredWindow({}, null) === null);

  const bad1 = pt.compilePropTiming({ authoredWindow: 6, windowDuration: 0, clipDuration: 2 });
  ok('B4 窗口非法 → ok:false / window-duration-invalid', bad1.ok === false && bad1.code === 'window-duration-invalid', JSON.stringify(bad1));
  const bad2 = pt.compilePropTiming({ authoredWindow: null, windowDuration: 3, clipDuration: 2 });
  ok('B5 作者窗口缺失 → ok:false / authored-window-missing', bad2.ok === false && bad2.code === 'authored-window-missing', JSON.stringify(bad2));

  // 真实元数据：boomerang_throw（A=6, clip=1.8, hitAt=0.6, steps 2.6/2.9/3.2）
  const metaBoom = registry.getActionMeta('boomerang_throw');
  const metaLob = registry.getActionMeta('lob_dive');
  const A = metaBoom.duration;
  const C = 1.8;
  const cIdentity = pt.compilePropTiming({
    actionType: 'boomerang_throw', authoredWindow: A, windowDuration: A, clipDuration: C,
    contactPhase: metaBoom.hitAt, hitstopSeconds: 0.1, playbackPolicy: null,
  });
  ok('B6 默认窗口 legacy → 恒等快路径（mode identity）', cIdentity.ok === true && cIdentity.identity === true && cIdentity.mode === 'identity',
    JSON.stringify({ ok: cIdentity.ok, mode: cIdentity.mode, A: cIdentity.authoredWindow, D: cIdentity.windowDuration, C: cIdentity.clipDuration }));
  const boomSteps = metaBoom.propScript.filter((s) => s.act === 'drop' || s.act === 'fly' || s.act === 'pickup').map((s) => s.at);
  const idOffsets = boomSteps.map((at) => pt.mapPropOffsetToWindow(cIdentity, at));
  ok('B7 恒等快路径逐位原样返回作者偏移（2.6/2.9/3.2）',
    idOffsets.every((r, i) => r.ok && Math.abs(r.offsetW - boomSteps[i]) <= 1e-12 && r.outOfRange === false && r.clamped === false),
    JSON.stringify(idOffsets));

  // 顿帧窗内的作者步骤：默认 legacy 同窗保持原偏移（identity 快路径）
  const A_lob = metaLob.duration;
  const lobStep = metaLob.propScript.find((s) => s.at > metaLob.hitAt * A_lob);
  const cLobId = pt.compilePropTiming({
    actionType: 'lob_dive', authoredWindow: A_lob, windowDuration: A_lob, clipDuration: registry.getActionMeta('lob_dive') ? 2.2 : 2,
    contactPhase: metaLob.hitAt, hitstopSeconds: 0.1, playbackPolicy: null,
  });
  const lobAuthoredMap = cLobId.authoredMap;
  const inFreeze = !!lobAuthoredMap.freezeWindow && lobStep.at >= lobAuthoredMap.freezeWindow.start && lobStep.at <= lobAuthoredMap.freezeWindow.end;
  const rLobId = pt.mapPropOffsetToWindow(cLobId, lobStep.at);
  ok('B8 顿帧窗内的作者步骤在默认同窗 legacy 下保持作者偏移（逐位不变）',
    cLobId.ok === true && cLobId.identity === true && inFreeze === true && rLobId.ok === true
    && Math.abs(rLobId.offsetW - lobStep.at) <= 1e-12,
    JSON.stringify({ at: lobStep.at, inFreeze, fz: lobAuthoredMap && lobAuthoredMap.freezeWindow, r: rLobId, ok: cLobId.ok, mode: cLobId.mode }));

  // 缩窗 D=3 legacy：2.6 → 1.3，3.2 → 1.6；相位 = at/A
  const cHalf = pt.compilePropTiming({
    actionType: 'boomerang_throw', authoredWindow: A, windowDuration: 3, clipDuration: C,
    contactPhase: metaBoom.hitAt, hitstopSeconds: 0.1, playbackPolicy: null,
  });
  const r26 = pt.mapPropOffsetToWindow(cHalf, 2.6);
  const r32 = pt.mapPropOffsetToWindow(cHalf, 3.2);
  ok('B9 缩窗 D=3 legacy：2.6→1.3、3.2→1.6，相位 = at/A（接触前线性）',
    cHalf.ok && cHalf.mode === 'phase' && approx(r26.offsetW, 1.3) && approx(r32.offsetW, 1.6)
    && approx(r26.phase, 2.6 / A) && approx(r32.phase, 3.2 / A) && !r26.clamped,
    JSON.stringify({ r26, r32, mode: cHalf.mode }));

  // hold-tail D=8：按源相位在真实 clip 1x 播放段落点（≈0.78）而非按 D 比例（≈3.47）
  const cHT = pt.compilePropTiming({
    actionType: 'boomerang_throw', authoredWindow: A, windowDuration: 8, clipDuration: C,
    contactPhase: metaBoom.hitAt, hitstopSeconds: 0.1, playbackPolicy: { mode: 'hold-tail' },
  });
  const rHT = pt.mapPropOffsetToWindow(cHT, 2.6);
  const expectHT = pbm.mapSourcePhaseToWindow(cHT.map, r26.phase).arriveW;
  ok('B10 扩窗 hold-tail D=8：2.6 落在源相位到达点（≈0.78，等于 map 反查值），不等于按窗比例外推',
    cHT.ok && cHT.map.mode === 'hold-tail' && approx(rHT.offsetW, expectHT)
    && approx(rHT.offsetW, 0.78, 1e-6) && rHT.offsetW < 1.0,
    JSON.stringify({ rHT, expectHT, mode: cHT.map.mode }));

  // fill 策略：D=A 时不再恒等（顿帧窗内步骤吸附到冻结相位到达点）
  const cLobFill = pt.compilePropTiming({
    actionType: 'lob_dive', authoredWindow: A_lob, windowDuration: A_lob, clipDuration: 2.2,
    contactPhase: metaLob.hitAt, hitstopSeconds: 0.1, playbackPolicy: { mode: 'fill' },
  });
  const rLobFill = pt.mapPropOffsetToWindow(cLobFill, lobStep.at);
  ok('B11 策略切换即进入相位映射：同窗 fill 下顿帧窗内步骤吸附到冻结相位到达点（小于作者偏移）',
    cLobFill.ok && cLobFill.mode === 'phase' && rLobFill.ok && rLobFill.offsetW < lobStep.at - 1e-6
    && approx(rLobFill.phase, metaLob.hitAt, 1e-6),
    JSON.stringify({ at: lobStep.at, rLobFill, mode: cLobFill.mode }));

  // fill vs legacy 合成：接触后相位映射
  const base = { authoredWindow: 4, clipDuration: 2, contactPhase: 0.5, hitstopSeconds: 0.1 };
  const cFill = pt.compilePropTiming({ ...base, windowDuration: 8, playbackPolicy: { mode: 'fill', hitstopSeconds: 0.1 } });
  const cLeg = pt.compilePropTiming({ ...base, windowDuration: 8, playbackPolicy: null });
  const f3 = pt.mapPropOffsetToWindow(cFill, 3.0);
  const l3 = pt.mapPropOffsetToWindow(cLeg, 3.0);
  const expFill = pbm.mapSourcePhaseToWindow(cFill.map, pbm.mapWindowToSource(cFill.authoredMap, 3.0).u).arriveW;
  ok('B12 合成模型 D=8：fill 与 legacy 在接触后相位落点不同，且各自等于 mapSourcePhaseToWindow(作者相位)',
    cFill.ok && cLeg.ok && approx(f3.offsetW, expFill) && Math.abs(f3.offsetW - l3.offsetW) > 0.1
    && approx(f3.phase, pbm.mapWindowToSource(cLeg.authoredMap, 3.0).u),
    JSON.stringify({ f3, l3, expFill }));

  // 滞后步骤夹取（hold-tail 短窗走不到相位）
  const cShort = pt.compilePropTiming({
    actionType: 'x', authoredWindow: 4, windowDuration: 1, clipDuration: 4,
    contactPhase: null, hitstopSeconds: 0.1, playbackPolicy: { mode: 'hold-tail', hitstopSeconds: 0.1 },
  });
  const rUnreach = pt.mapPropOffsetToWindow(cShort, 2.0);
  ok('B13 当前窗内身体走不到该相位 → 夹到 map 末端 + warning prop-phase-unreached-clamped-window-end',
    cShort.ok && rUnreach.ok && rUnreach.clamped === true && rUnreach.warning === pt.PROP_TIMING_WARNINGS.PHASE_UNREACHED
    && approx(rUnreach.offsetW, 1.0),
    JSON.stringify(rUnreach));

  // loop：只绑第一周期（u_at × 周期墙钟）
  const cLoop = pt.compilePropTiming({
    actionType: 'x', authoredWindow: 6, windowDuration: 4, clipDuration: 2,
    contactPhase: null, hitstopSeconds: null, playbackPolicy: { mode: 'loop', hitstopSeconds: 0.1 },
  });
  const rLoop = pt.mapPropOffsetToWindow(cLoop, 2.6);
  ok('B14 loop 策略：相位落点取第一周期（0.4333×2 ≈ 0.8667s）',
    cLoop.ok && cLoop.map.mode === 'loop' && approx(rLoop.offsetW, (2.6 / 6) * 2, 1e-6) && rLoop.clamped === false,
    JSON.stringify(rLoop));

  // 越界：保持绝对偏移 + warning
  const rOut = pt.mapPropOffsetToWindow(cIdentity, 9.5);
  const rNeg = pt.mapPropOffsetToWindow(cIdentity, -0.5);
  ok('B15 作者偏移越界（>A 或 <0）→ outOfRange 保持原值 + warning，不夹取不崩',
    rOut.ok && rOut.outOfRange === true && rOut.offsetW === 9.5 && rOut.warning === pt.PROP_TIMING_WARNINGS.OUT_OF_AUTHORED_WINDOW
    && rNeg.ok && rNeg.outOfRange === true && rNeg.offsetW === -0.5,
    JSON.stringify({ rOut, rNeg }));

  // follow：锚点相位落点 + 墙钟 delta 不缩放
  const cFollow = pt.compilePropTiming({
    actionType: 'throw_light', authoredWindow: 1.2, windowDuration: 0.6, clipDuration: 1.2,
    contactPhase: null, hitstopSeconds: null, playbackPolicy: null,
  });
  const fOff = pt.resolvePropEventOffset(cFollow, { kind: 'offset', at: 0.4 });
  const fFol = pt.resolvePropEventOffset(cFollow, { kind: 'follow', at: 0.4, delta: 0.55 });
  ok('B16 follow：锚点相位落点 0.2 + 墙钟 delta 0.55 = 0.75（飞行时长不随窗缩放）',
    fOff.ok && approx(fOff.offsetW, 0.2, 1e-9) && fFol.ok && approx(fFol.anchorOffsetW, 0.2, 1e-9)
    && approx(fFol.offsetW, 0.75, 1e-9) && fFol.delta === 0.55,
    JSON.stringify({ fOff, fFol }));

  // 非有限 at 归 0；未编译上下文安全失败
  const rNan = pt.mapPropOffsetToWindow(cFollow, undefined);
  const rBad = pt.mapPropOffsetToWindow({ ok: false, code: 'authored-window-missing' }, 1);
  ok('B17 非有限 at 归 0；未编译上下文返回 ok:false 不抛',
    rNan.ok && rNan.offsetW === 0 && rBad.ok === false && rBad.code === 'authored-window-missing',
    JSON.stringify({ rNan, rBad }));
}

// ── C. 宏展开契约（macroToTimeline 静态产物） ──────────────────────────────
console.log('C. 宏展开契约');
{
  const macroWeapon = {
    characters: [{ id: 'A', actions: [{ time: 2, type: 'throw_light', duration: 0.6 }] }],
    camera: [],
  };
  const events = macroToTimeline(macroWeapon);
  const aEv = events.find((e) => e.action && e.action.type === 'character_throw_light');
  const ownerIdx = events.indexOf(aEv);
  const props = propEvents(events);
  ok('C1 武器预设展开：每个道具事件带 propTiming.ownerIndex 指向所属动作事件',
    ownerIdx >= 0 && props.length === 5 && props.every((e) => e.propTiming && e.propTiming.ownerIndex === ownerIdx),
    JSON.stringify({ ownerIdx, n: props.length, pt: props.map((e) => e.propTiming) }));

  const drop = props.find((e) => e.action.type === 'prop_drop');
  const fly = props.find((e) => e.action.type === 'prop_fly');
  const rel = props.find((e) => e.action.type === 'prop_focus_release');
  ok('C2 offset 类：kind=offset, at=0.4（drop/fly/focus 同锚点）；follow 类：release at=0.4, delta=0.55',
    drop && drop.propTiming.kind === 'offset' && drop.propTiming.at === 0.4
    && fly && fly.propTiming.kind === 'offset' && fly.propTiming.at === 0.4
    && rel && rel.propTiming.kind === 'follow' && rel.propTiming.at === 0.4 && rel.propTiming.delta === 0.55,
    JSON.stringify({ drop: drop && drop.propTiming, fly: fly && fly.propTiming, rel: rel && rel.propTiming }));

  ok('C3 宏展开本身仍写「动作起点 + 作者偏移秒」静态绝对时间（node duration 0.6 不改变展开结果：2.4 / 2.95）',
    drop && approx(drop.time, 2.4) && rel && approx(rel.time, 2.95) && approx(aEv.time, 2),
    JSON.stringify({ drop: drop && drop.time, rel: rel && rel.time, a: aEv && aEv.time }));

  // 覆盖 + 额外步骤同样带 propTiming（绑定同一 owner）
  const macroOv = {
    characters: [{ id: 'A', actions: [{
      time: 2, type: 'throw_light', duration: 0.6,
      propOverrides: { fly: { at: 0.6 }, extra: [{ act: 'drop', at: 0.9, side: 'left', key: '_x' }] },
    }] }],
    camera: [],
  };
  const evOv = macroToTimeline(macroOv);
  const ownerOv = evOv.findIndex((e) => e.action && e.action.type === 'character_throw_light');
  const flyOv = propEvents(evOv).find((e) => e.action.type === 'prop_fly');
  const extraOv = propEvents(evOv).find((e) => e.action.type === 'prop_drop' && e.action.side === 'left');
  ok('C4 武器动作 propOverrides（改 fly.at / extra）：覆盖步骤与额外步骤都带同一 owner 的 propTiming，且 at 用覆盖后的值',
    ownerOv >= 0 && flyOv && flyOv.propTiming.ownerIndex === ownerOv && approx(flyOv.propTiming.at, 0.6)
    && extraOv && extraOv.propTiming.ownerIndex === ownerOv && extraOv.propTiming.kind === 'offset' && approx(extraOv.propTiming.at, 0.9)
    && approx(extraOv.time, 2.9),
    JSON.stringify({ ownerOv, fly: flyOv && flyOv.propTiming, extra: extraOv && extraOv.propTiming }));

  // 无预设动作的自定义 prop 键：永久绝对（不带 propTiming）
  const macroCustom = {
    characters: [{ id: 'A', actions: [{
      time: 2, type: 'wave', duration: 2,
      propOverrides: { drop: { at: 0.3, side: 'right', key: '_k' } },
    }] }],
    camera: [],
  };
  const evCustom = macroToTimeline(macroCustom);
  const customDrop = propEvents(evCustom).find((e) => e.action.type === 'prop_drop');
  ok('C5 无预设动作（wave + 自定义 prop_drop at=0.3）：事件不带 propTiming，保持绝对 2.3',
    customDrop && customDrop.propTiming === undefined && approx(customDrop.time, 2.3),
    JSON.stringify(customDrop && { time: customDrop.time, pt: customDrop.propTiming }));
}

// ── D. 宿主接线（CutPlayer 播放前重编译） ─────────────────────────────────
console.log('D. 宿主接线');
{
  // D1/D2 throw_light 默认窗口 = identity
  const runDefault = hostPipeline(makeHostNode({ type: 'throw_light', time: 2, duration: 1.2 }));
  const dDrop1 = findProp(runDefault.after, 'prop_drop');
  const dRel1 = findProp(runDefault.after, 'prop_focus_release');
  ok('D1 throw_light 默认窗 1.2s（= 作者窗口）：宿主重编译走 identity，事件时刻与展开逐位一致（drop 2.4 / release 2.95）',
    dDrop1 && approx(dDrop1.time, 2.4, 1e-9) && dRel1 && approx(dRel1.time, 2.95, 1e-9)
    && dDrop1.pt && dDrop1.pt.compiled === true && dDrop1.pt.mode === 'identity',
    JSON.stringify({ drop: dDrop1, rel: dRel1 }));

  // D2 缩窗 0.6：drop/fly/focus 相位对齐到 2.2，release = 2.2 + 0.55 = 2.75
  const runHalf = hostPipeline(makeHostNode({ type: 'throw_light', time: 2, duration: 0.6 }));
  const dDrop2 = findProp(runHalf.after, 'prop_drop');
  const dFly2 = findProp(runHalf.after, 'prop_fly');
  const dFocus2 = findProp(runHalf.after, 'prop_focus');
  const dRel2 = findProp(runHalf.after, 'prop_focus_release');
  ok('D2 throw_light 窗缩到 0.6s：drop/fly/focus 对齐到作者相位 0.333 → 2.2s；release 跟随到 2.75s（飞行 0.55 不缩放）',
    dDrop2 && approx(dDrop2.time, 2.2, 1e-6) && dFly2 && approx(dFly2.time, 2.2, 1e-6)
    && dFocus2 && approx(dFocus2.time, 2.2, 1e-6) && dRel2 && approx(dRel2.time, 2.75, 1e-6)
    && dDrop2.pt && dDrop2.pt.mode === 'phase' && approx(dDrop2.pt.phase, 0.4 / 1.2, 1e-9),
    JSON.stringify(runHalf.after));

  // D3 动作事件本身不变（时间/时长）
  const aEvHalf = runHalf.events.find((e) => e.action && e.action.type === 'character_throw_light');
  ok('D3 重编译只动道具事件：动作事件 time=2、duration=0.6 不变',
    aEvHalf && approx(aEvHalf.time, 2) && approx(aEvHalf.action.duration, 0.6),
    JSON.stringify(aEvHalf && { time: aEvHalf.time, d: aEvHalf.action.duration }));

  // D4 boomerang_throw 默认窗 6s（= 作者窗口）identity
  const runBoom = hostPipeline(makeHostNode({ type: 'boomerang_throw', time: 2, duration: 6 }));
  const bTimes = runBoom.after.map((x) => [x.type, +x.time.toFixed(6)]);
  ok('D4 boomerang_throw 默认窗 6s：identity，drop 4.6 / fly 4.9 / pickup 5.2 逐位不变',
    approx(findProp(runBoom.after, 'prop_drop').time, 4.6, 1e-9)
    && approx(findProp(runBoom.after, 'prop_fly', 1).time, 4.9, 1e-9)
    && approx(findProp(runBoom.after, 'prop_pickup').time, 5.2, 1e-9)
    && findProp(runBoom.after, 'prop_pickup').pt.mode === 'identity',
    JSON.stringify(bTimes));

  // D5 boomerang_throw 缩窗 3s legacy
  const runBoom3 = hostPipeline(makeHostNode({ type: 'boomerang_throw', time: 2, duration: 3 }));
  ok('D5 boomerang_throw 窗缩到 3s：drop 3.3 / fly 3.45 / pickup 3.6（相位 0.433/0.483/0.533）',
    approx(findProp(runBoom3.after, 'prop_drop').time, 3.3, 1e-6)
    && approx(findProp(runBoom3.after, 'prop_fly', 1).time, 3.45, 1e-6)
    && approx(findProp(runBoom3.after, 'prop_pickup').time, 3.6, 1e-6)
    && approx(findProp(runBoom3.after, 'prop_drop').pt.phase, 2.6 / 6, 1e-9),
    JSON.stringify(runBoom3.after.map((x) => [x.type, +x.time.toFixed(6)])));

  // D6 boomerang_throw 扩窗 8s hold-tail：按真实 clip 播放速度落点
  const runBoomHT = hostPipeline(makeHostNode({ type: 'boomerang_throw', time: 2, duration: 8, playback: { mode: 'hold-tail' } }));
  const htDrop = findProp(runBoomHT.after, 'prop_drop');
  const htPick = findProp(runBoomHT.after, 'prop_pickup');
  const htMap = pbm.compilePlaybackTimeMap({
    clipDuration: 1.8, windowDuration: 8, contactPhase: registry.getActionMeta('boomerang_throw').hitAt,
    policy: { mode: 'hold-tail' }, meta: { hitstopSeconds: 0.1 },
  });
  const expHtDrop = 2 + pbm.mapSourcePhaseToWindow(htMap, 2.6 / 6).arriveW;
  const expHtPick = 2 + pbm.mapSourcePhaseToWindow(htMap, 3.2 / 6).arriveW;
  ok('D6 boomerang_throw 窗扩到 8s + hold-tail：drop/pickup 落在源相位到达点（与 mapSourcePhaseToWindow 同源）',
    htDrop && htPick && approx(htDrop.time, expHtDrop, 1e-6) && approx(htPick.time, expHtPick, 1e-6)
    && htDrop.pt.mode === 'phase' && htDrop.time < 3.5,
    JSON.stringify({ htDrop: htDrop && htDrop.time, expHtDrop, htPick: htPick && htPick.time, expHtPick }));

  // D7 无预设动作（wave + 自定义 prop_drop at=0.3，窗 2s）：宿主不重编译，保持绝对 2.3
  const runWave = hostPipeline(makeHostNode({
    type: 'wave', time: 2, duration: 2,
    propOverrides: { drop: { at: 0.3, side: 'right', key: '_k' } },
  }));
  const waveDrop = findProp(runWave.after, 'prop_drop');
  ok('D7 无预设动作自定义 prop（wave dur=2 drop at=0.3）：不带 propTiming，宿主不改写，保持 2.3',
    waveDrop && approx(waveDrop.time, 2.3, 1e-9) && waveDrop.pt === null,
    JSON.stringify(waveDrop));

  // D8 缺节点容错：_compilePropTimingForOwner 返回 node-missing，_attachPlaybackPolicies 不改时刻不抛
  const pNoNode = new CutPlayer({ clientWidth: 800, clientHeight: 600 });
  pNoNode.tracks = [];
  pNoNode.cameraTrack = { nodes: [] };
  const manualEvents = [
    { time: 2, action: { type: 'character_throw_light', id: 'A', duration: 0.6, generic: false } },
    { time: 2.4, action: { type: 'prop_drop', id: 'A' }, propTiming: { ownerIndex: 0, kind: 'offset', at: 0.4 } },
  ];
  const miss = pNoNode._compilePropTimingForOwner(manualEvents, 0, new Map());
  let threw = false;
  try { pNoNode._attachPlaybackPolicies(manualEvents); } catch (e) { threw = true; }
  ok('D8 宿主管道容错：找不到节点 → code prop-owner-node-missing；_attachPlaybackPolicies 不抛且不改进程事件时刻',
    miss && miss.ok === false && miss.code === 'prop-owner-node-missing' && threw === false
    && manualEvents[1].time === 2.4 && manualEvents[0].time === 2,
    JSON.stringify({ miss, threw, t: manualEvents[1].time }));

  // D9 宏对象零泄漏：runtime-only propTiming 不进宏（_buildPlayMacro / macroToLanguage）
  const macroText = JSON.stringify(runHalf.macro);
  ok('D9 宏对象零泄漏：_buildPlayMacro 产物与 JSON 中无 propTiming / offsetW / phase 字段',
    !/propTiming|offsetW|authoredWindow/.test(macroText),
    macroText.slice(0, 300));

  // D10 fill 切换（同窗）：boomerang_throw dur=6 + fill → 相位映射生效（与 legacy 同窗不同）
  const runBoomFill = hostPipeline(makeHostNode({ type: 'boomerang_throw', time: 2, duration: 6, playback: { mode: 'fill' } }));
  const fillDrop = findProp(runBoomFill.after, 'prop_drop');
  ok('D10 同窗切策略即生效：boomerang_throw dur=6 + fill，drop 走相位映射（mode=phase，非 identity）',
    fillDrop && fillDrop.pt && fillDrop.pt.mode === 'phase' && fillDrop.pt.compiled === true,
    JSON.stringify(fillDrop && { t: fillDrop.time, pt: fillDrop.pt }));
}

// ── E. 语义矩阵元数据 ─────────────────────────────────────────────────────
console.log('E. 语义矩阵元数据');
{
  const meta = registry.getActionMeta('thrust_step');
  const cls = semantics.classifyDurationConsumer('thrust_step', meta);
  ok('E1 风险串仍保留 propScript-at 标签并指向运行时映射',
    cls.risks.some((x) => x.includes('propScript-at')) && cls.risks.some((x) => x.includes('playback-map')),
    JSON.stringify(cls.risks.filter((x) => x.includes('propScript'))));
  const audit = semantics.auditNodeDuration({ id: 'a1', type: 'thrust_step', duration: 6 }, meta);
  ok('E2 审计字段保留：eventCount / maxAuthoredOffsetSec，timingModel 更新为播放期相位绑定',
    audit.propScript.eventCount === meta.propScript.length
    && Number.isFinite(audit.propScript.maxAuthoredOffsetSec)
    && audit.propScript.timingModel === 'authored-offset-phase-bound-at-playback-compile'
    && /prop-timing-compile\.mjs/.test(audit.propScript.consumer || ''),
    JSON.stringify(audit.propScript));
  const semSrc = fs.readFileSync(path.join(ROOT, 'js/duration-semantics.mjs'), 'utf8');
  ok('E3 语义矩阵不再宣称 propScript.at 是绝对偏移（旧 timingModel 字样清除）',
    !semSrc.includes('absolute-action-offset-seconds'),
    'old timingModel still present');
}

console.log(`PASS P-w12-prop-timing: ${passed}/${failed}`);
console.log(JSON.stringify({ judgment: 'P-w12-prop-timing', passed, failed }));
process.exit(failed ? 1 : 0);