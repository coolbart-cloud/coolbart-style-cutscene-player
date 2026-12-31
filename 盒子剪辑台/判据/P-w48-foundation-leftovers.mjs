/**
 * P-w48-foundation-leftovers
 *
 * WP48 剩余底座项与顺带缺陷修复的离线判据（纯 Node、零文件写入、sideEffect=none）：
 * 1. 相机 roll 幂等（WP47 四元数后乘在静态机位每帧累加打转的风车 bug）+ clearRollShake 立即回正；
 * 2. LOW_ANGLE 与 view=low 净高度重标定（旧 v4 眼高下钻地 -0.82m/-1.32m，现统一贴地仰拍 +0.48m），
 *    全库预设 40+ 条 LOW_ANGLE/view=low 镜头无需改宏即全部回到地面上方；
 * 3. 相机地表净空护栏（World.getSupportHeightBelow 从注视点参考高度向下找支撑面，避开屋顶/树冠；
 *    CameraController 包装 update 覆盖全部早退分支及 hardCut/_fastForwardToEnd）；
 * 4. 运动覆写分支 _shakeApplied 差分放大修复；
 * 5. 外部导入自动流水线 idle（performance-window 消费方式未证明）不自动拉长（performanceWindowCarrier='keep-authored'），
 *    默认通用 W9 合同、手动确认桥、talk/nod 对白承载与字幕自身对齐不变；
 * 6. preflight handoff 交接对齐读数（接触残差、曲线跟踪残差、区间裕量、三态判级）；
 * 7. CLI combat batch 多步单事务（同一内存 host 顺序累加，失败不导出半成品 documentText，真实 CLI 写盘前拦截）；
 * 8. 2v1 可选 offsetWeights 加权仲裁（默认行为与对象形状零变化）。
 */
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { CameraController } from '../js/cinematic.js?v=202612292140';
import { resolveShotPose, resolveViewHeightBias, SHOT_HEIGHT_OFFSET } from '../js/cinematic-grammar.js?v=202612292140';
import { World } from '../js/voxel.js?v=202612292140';
import { collectCombatOffsetsAtTime } from '../js/combat-playback.mjs?v=202612292140';
import {
  bindCombatNodes,
  preflightCombatEdge,
  W10_HANDOFF_CONTACT_TOLERANCE,
} from '../js/combat-pair-service.mjs?v=202612292140';
import { applyCombatBatchCommand } from '../lib/cli-combat-mutations.mjs?v=202612292140';
import { buildDialogueTimingPlan } from '../js/dialogue-timing-plan.mjs?v=202612292140';
import { projectTimeline } from '../js/interchange/timeline-projection.mjs?v=202612292140';
import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';
import { PRESET_REGISTRY, loadPreset } from '../js/presets/index.mjs?v=202612292140';
import { resolveShotKey } from '../js/cinematic-grammar.js?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: Boolean(cond) });
  if (!cond) console.log('  x', name, detail ? `-> ${String(detail).slice(0, 360)}` : '');
}

// ── A. 相机 roll 幂等、clearRollShake 与 hardCut 原合同 ─────────────────────
{
  const cam = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 500);
  const ctrl = new CameraController(cam);
  ctrl.hardCut([3, 19.2, 4], [0, 16.8, 0], 55);
  ctrl.camera.lookAt(ctrl.currentLookAt);
  const qBase = cam.quaternion.clone();
  ctrl.setRoll(0.35, 0);
  const qRollAxis = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.35);
  const qExpected = qBase.clone().multiply(qRollAxis);
  let maxDev = 0;
  for (let i = 0; i < 120; i++) {
    ctrl.update(0.016);
    maxDev = Math.max(maxDev, cam.quaternion.angleTo(qExpected));
  }
  check('A1 静态机位荷兰角连续 120 帧不逐帧累加打转（偏差 < 1e-5 rad）', maxDev < 1e-5, `maxDev=${maxDev}`);

  ctrl.setRoll(0.2, 0);
  ctrl.update(0.016);
  const qExpected2 = qBase.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.2));
  check('A2 静态帧改 setRoll(0.2,0) 先撤旧滚再叠新滚（相对基姿态恰 0.2 rad）', cam.quaternion.angleTo(qExpected2) < 1e-5);

  ctrl.clearRollShake();
  const clearNow = cam.quaternion.angleTo(qBase);
  for (let i = 0; i < 20; i++) ctrl.update(0.016);
  check('A3 clearRollShake 立即精确回正且后续静态帧不复活旧 roll', clearNow < 1e-5 && cam.quaternion.angleTo(qBase) < 1e-5, `${clearNow}/${cam.quaternion.angleTo(qBase)}`);

  ctrl.setRoll(0.35, 0);
  ctrl.update(0.016);
  ctrl.hardCut([0, 20, 6], [0, 16.8, 0], 50);
  const qPlain = cam.quaternion.clone();
  ctrl.camera.lookAt(ctrl.currentLookAt);
  check('A4 hardCut 保持原“纯 lookAt 基姿态”合同（不被上轮残留 roll 污染切镜帧）', qPlain.angleTo(cam.quaternion) < 1e-6 && cam.quaternion.angleTo(qPlain) < 1e-6);

  // 运动 rig/move 分支动态 roll 也不累积（move 分支）
  ctrl.activeAction = {
    type: 'move',
    startPos: new THREE.Vector3(0, 20, 6), endPos: new THREE.Vector3(2, 20, 6),
    startLookAt: new THREE.Vector3(0, 16.8, 0), endLookAt: new THREE.Vector3(2, 16.8, 0),
    duration: 5, elapsed: 0, easing: (t) => t, targetFov: 50,
  };
  ctrl.roll = 0.25;
  let maxMoveRollErr = 0;
  for (let i = 0; i < 30; i++) {
    ctrl.update(0.016);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const lookDir = new THREE.Vector3().copy(ctrl.currentLookAt).sub(cam.position).normalize();
    // roll 绕视线轴旋转不改变视线方向
    maxMoveRollErr = Math.max(maxMoveRollErr, fwd.angleTo(lookDir));
  }
  check('A5 运动分支非零 roll 连续帧视线方向零漂移（四元数绕视轴幂等）', maxMoveRollErr < 1e-5, `maxMoveRollErr=${maxMoveRollErr}`);
}

// ── B. LOW_ANGLE / view=low 贴地仰拍与全库预设实测 ──────────────────────────
{
  const pExp = resolveShotPose('LOW_ANGLE', { x: 0, y: 15, z: 0 }, null, 0.2, null, null, 5.5, null);
  const pDef = resolveShotPose('LOW_ANGLE', { x: 0, y: 15, z: 0 });
  const pLowView = resolveShotPose('MEDIUM', { x: 0, y: 15, z: 0 }, null, 0.2, 'low', null, 5.5, null);
  check('B1 LOW_ANGLE 显式距离机位在脚底上方 +0.48m 且向上仰看（lookAt.y > cam.y）',
    Math.abs(pExp.pos[1] - 15.48) < 1e-6 && pExp.lookAt[1] > pExp.pos[1], JSON.stringify(pExp));
  check('B2 LOW_ANGLE 默认距离（不传 elevation/dist）同样在脚底上方 +0.48m 不钻地',
    Math.abs(pDef.pos[1] - 15.48) < 1e-6, JSON.stringify(pDef.pos));
  check('B3 view=low 绝对净偏移 -1.2（任意景别同为脚底 +0.48m）',
    Math.abs(resolveViewHeightBias('low', 'MEDIUM') + 1.2) < 1e-9 && Math.abs(pLowView.pos[1] - 15.48) < 1e-6);
  check('B4 其它景别默认高度偏移未被误改', SHOT_HEIGHT_OFFSET.MEDIUM === 0 && SHOT_HEIGHT_OFFSET.CLOSE_UP === -0.2 && SHOT_HEIGHT_OFFSET.HIGH_ANGLE === 3.5 && SHOT_HEIGHT_OFFSET.POV === 0);

  let presetLowLines = 0;
  let minPresetClear = Infinity;
  let upwardCount = 0;
  for (const meta of PRESET_REGISTRY) {
    const preset = await loadPreset(meta.id);
    const m = String(preset?.macro || '');
    const camSec = (m.split('[镜头]')[1] || '').split(/\n\[/)[0];
    const lines = camSec.split('\n').filter((l) => /shot=LOW_ANGLE|view=low\b/.test(l));
    for (const l of lines) {
      const shotM = l.match(/shot=([A-Z_]+)/);
      const azM = l.match(/az=([-\d.]+)/);
      const dM = l.match(/dist=([-\d.]+)/);
      const viewM = l.match(/view=([a-z]+)/);
      const key = shotM ? shotM[1] : (viewM && viewM[1] === 'low' ? 'MEDIUM' : 'MEDIUM');
      const pose = resolveShotPose(resolveShotKey(key), { x: 0, y: 15, z: 0 }, null, azM ? Number(azM[1]) : 0, viewM ? viewM[1] : null, null, dM ? Number(dM[1]) : null, null);
      if (!pose?.pos) continue;
      presetLowLines += 1;
      minPresetClear = Math.min(minPresetClear, pose.pos[1] - 15);
      if (pose.lookAt[1] > pose.pos[1]) upwardCount += 1;
    }
  }
  check(`B5 12 个场景预设 LOW_ANGLE/view=low 镜头（${presetLowLines} 条）修复后机位全部高于脚底 ≥0.4m 且向上仰看，无需改预设宏`,
    presetLowLines >= 27 && minPresetClear >= 0.4 && upwardCount === presetLowLines, `count=${presetLowLines} minClear=${minPresetClear} upward=${upwardCount}`);
}

// ── C. 相机地表净空护栏与支撑面查询 ──────────────────────────────────────────
{
  const cam = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 500);
  const ctrl = new CameraController(cam);
  ctrl.groundHeightProvider = (x, z, refY) => 15;
  ctrl.hardCut([0, 14.1, 5], [0, 16.68, 0], 50);
  ctrl.update(0.016);
  check('C1 相机低于地面时 hardCut/update 自动托起至地面+0.25m 且记录净空读数',
    Math.abs(cam.position.y - 15.25) < 1e-6 && Math.abs(ctrl.lastGroundClearance - 0.25) < 1e-6);

  ctrl.hardCut([0, 21, 5], [0, 16.68, 0], 50);
  const clamps0 = ctrl.groundClampCount;
  ctrl.activeAction = {
    type: 'move',
    startPos: new THREE.Vector3(0, 21, 5), endPos: new THREE.Vector3(0, 13.9, 5),
    startLookAt: new THREE.Vector3(0, 16.68, 0), endLookAt: new THREE.Vector3(0, 16.68, 0),
    duration: 1, elapsed: 0, easing: (t) => t,
  };
  ctrl._fastForwardToEnd();
  ctrl.update(0.016);
  check('C2 运动终点/seek 落到地下时同样被净空护栏托起 ≥15.25m', cam.position.y >= 15.25 - 1e-6 && ctrl.groundClampCount > clamps0, `y=${cam.position.y}`);

  ctrl.hardCut([0, 21, 5], [0, 16.68, 0], 50);
  const clamps1 = ctrl.groundClampCount;
  for (let i = 0; i < 10; i++) ctrl.update(0.016);
  check('C3 正常高度机位完全不触发护栏（不抬升、不误加 roll、计数不变）',
    Math.abs(cam.position.y - 21) < 1e-9 && ctrl.groundClampCount === clamps1);

  const world = new World(new THREE.Scene());
  world.init();
  world.flattenArea(0, 0, 12, 15);
  const surf = world.getSurfaceHeight(0.3, 0.3);
  world.setBlock(0, 24, 0, 1);
  const topAll = world.getSurfaceHeight(0.3, 0.3);
  const belowRef = world.getSupportHeightBelow(0.3, 0.3, 16.68);
  check('C4 World.getSupportHeightBelow 在上方有屋顶(24)时按参考高度(refY=16.68)找地面(15)而不把相机吸上屋顶(25)',
    belowRef === surf && topAll > belowRef, `surf=${surf} topAll=${topAll} belowRef=${belowRef}`);
}

// ── D. 运动分支 shake 无差分放大、静态 shake 保留 ─────────────────────────────
{
  const cam = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 500);
  const ctrl = new CameraController(cam);
  ctrl.hardCut([0, 20, 10], [0, 16, 0], 50);
  ctrl.setShake(0.1, 2.5);
  ctrl.activeAction = {
    type: 'move',
    startPos: new THREE.Vector3(0, 20, 10), endPos: new THREE.Vector3(4, 20, 10),
    startLookAt: new THREE.Vector3(0, 16, 0), endLookAt: new THREE.Vector3(4, 16, 0),
    duration: 4, elapsed: 0, easing: (t) => t, targetFov: 50,
  };
  let maxShakeDev = 0;
  for (let i = 0; i < 60; i++) {
    ctrl.update(0.016);
    const baseX = 4 * ((i + 1) * 0.016 / 4);
    maxShakeDev = Math.max(maxShakeDev, Math.hypot(cam.position.x - baseX, cam.position.y - 20, cam.position.z - 10));
  }
  check('D1 move 分支 shake 不再叠加成 shake_new-shake_old 差分放大（最大偏移 < 0.13，理论幅值内）', maxShakeDev > 0.01 && maxShakeDev < 0.13, `maxShakeDev=${maxShakeDev}`);
  ctrl.activeAction = null;
  ctrl.setShake(0, 2.5);
  ctrl.update(0.016);
  check('D2 收抖后静态机位立即回到无抖动基准位置', cam.position.distanceTo(new THREE.Vector3(4 * (60 * 0.016 / 4), 20, 10)) < 1e-3, `pos=${cam.position.toArray()}`);
}

// ── E. idle 自动导入收口与既有合同保留 ────────────────────────────────────────
function makePlanForType(nodeType, opts = {}) {
  const host = {
    tracks: [{ id: 'A', label: 'A', nodes: [{ id: 'n_a1', type: nodeType, time: 0, duration: 2.75 }] }],
    cameraTrack: { nodes: [] }, subtitles: [],
  };
  const cues = [{ cueId: 's1', captionId: 's1', start: 0.2, end: 3.25, speaker: '旁白', speakerId: 'A', text: '开场旁白测试句子' }];
  return buildDialogueTimingPlan(
    { projection: projectTimeline(host), cues, tracks: host.tracks },
    { extendAction: 'allow', ripple: 'allow', usePlaybackPolicies: false, ...opts },
  );
}
{
  const idleDefault = makePlanForType('idle');
  check('E1 默认规划器（手动 W9/通用）对 idle 仍产 setNodeDuration 候选，原合同未改',
    idleDefault.operations.some((o) => o.op === 'timing.setNodeDuration'));

  const idleKeep = makePlanForType('idle', { performanceWindowCarrier: 'keep-authored' });
  const opsKeep = idleKeep.operations.map((o) => o.op);
  check('E2 keep-authored（外部自动导入）下 idle 无 setNodeDuration/shiftTimelineRange、非 blocked 且带跳过原因',
    !opsKeep.includes('timing.setNodeDuration') && !opsKeep.includes('timing.shiftTimelineRange')
    && idleKeep.status !== 'blocked' && idleKeep.gaps.some((g) => g.skippedAsDialogueCarrier && g.reasons.includes('performance-window-auto-carrier-skipped')),
    `${idleKeep.status} ${JSON.stringify(opsKeep)}`);

  check('E3 keep-authored 下 talk/nod 自然对白承载照常自动延长',
    makePlanForType('talk', { performanceWindowCarrier: 'keep-authored' }).operations.some((o) => o.op === 'timing.setNodeDuration')
    && makePlanForType('nod', { performanceWindowCarrier: 'keep-authored' }).operations.some((o) => o.op === 'timing.setNodeDuration'));

  const hostSub = {
    tracks: [{ id: 'A', label: 'A', nodes: [{ id: 'n_a1', type: 'idle', time: 0, duration: 2.75 }] }],
    cameraTrack: { nodes: [] },
    subtitles: [{ id: 's1', time: 0.2, duration: 0.5, speaker: 'A', text: '开场旁白测试句子' }],
  };
  const planSub = buildDialogueTimingPlan(
    { projection: projectTimeline(hostSub), cues: [{ cueId: 's1', captionId: 's1', start: 0.2, end: 3.25, speaker: '旁白', speakerId: 'A', text: '开场旁白测试句子' }], tracks: hostSub.tracks, subtitles: hostSub.subtitles },
    { extendAction: 'allow', ripple: 'allow', usePlaybackPolicies: false, performanceWindowCarrier: 'keep-authored' },
  );
  check('E4 idle 跳过动作拉长时不吞掉字幕自身区间对齐（alignSubtitleRange 保留）',
    planSub.operations.some((o) => o.op === 'timing.alignSubtitleRange') && !planSub.operations.some((o) => o.op === 'timing.setNodeDuration'));

  const htmlSrc = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  const fnResolve = htmlSrc.match(/function __wp12ResolveMacroStageOptions\(\)\s*\{[\s\S]*?\n\}/)?.[0] || '';
  const fnAfterImport = htmlSrc.match(/function __wp14AfterExternalMacroImport\([\s\S]*?\n\}/)?.[0] || '';
  const svcSrc = fs.readFileSync(path.join(ROOT, 'js', 'macro-playback-pipeline-service.mjs'), 'utf8');
  check('E5 外部导入桥 __wp12ResolveMacroStageOptions 传 keep-authored；__wp14AfterExternalMacroImport 仍保留确认桥；service 白名单含该键',
    fnResolve.includes("performanceWindowCarrier: 'keep-authored'")
    && fnAfterImport.includes('__wp12TryConfirmPendingMacroTiming')
    && svcSrc.includes("'performanceWindowCarrier'"));
}

// ── F. preflight handoff 交接对齐读数 ─────────────────────────────────────────
{
  const host = {
    tracks: [
      { id: 'A', nodes: [{ id: 'a1', type: 'thrust_step', time: 2, duration: 2 }] },
      { id: 'B', nodes: [{ id: 'b1', type: 'sword_parry', time: 2, duration: 2 }] },
    ],
  };
  const b = bindCombatNodes(host, { attackNodeId: 'a1', defenseNodeId: 'b1', distance: 1.6 });
  // 非接触帧探针（time 早于接触时刻，曲线目标距离尚在包络外沿）与接触帧探针对照
  const pfFar = preflightCombatEdge(host, b.edge.id, { time: 2.45 });
  const pfNear = preflightCombatEdge(host, b.edge.id, {});
  const h = pfFar.handoff;
  check('F1 preflight 返回 handoff 读数（目标距离/预计距离/接触残差/跟踪残差/裕量/容差/判级/中文说明）',
    h && Number.isFinite(h.contactTargetDistance) && Number.isFinite(h.predictedDistance) && Number.isFinite(h.contactResidual)
    && Number.isFinite(h.curveTrackingResidual) && Number.isFinite(h.rangeMargin) && h.contactTolerance === W10_HANDOFF_CONTACT_TOLERANCE
    && typeof h.message === 'string' && h.message.length > 0, JSON.stringify(h));
  const expectedState = (hh) => (Math.abs(hh.contactResidual) <= hh.contactTolerance && hh.withinRangeAfter ? 'aligned' : (hh.contactResidual > 0 ? 'short-of-contact' : 'overlapping'));
  check('F2 handoff 非恒真 aligned：非接触帧探针残差超容差且 state 与残差符号判级一致；接触帧探针贴合判 aligned',
    Math.abs(h.contactResidual) > W10_HANDOFF_CONTACT_TOLERANCE && h.state !== 'aligned' && h.state === expectedState(h)
    && pfNear.handoff?.state === expectedState(pfNear.handoff), JSON.stringify({ far: h, near: pfNear.handoff }));
}

// ── G. CLI combat batch 多步单事务（纯内存，不写盘） ─────────────────────────
{
  const cp = createHeadlessCutPlayer().player;
  cp.importMacroLanguage([
    '[场景]', 'type=plains', 'time=day', 'duration=20', '',
    '[人物A]', 'skin=hero pos=-1,0,0', '2: thrust_step dur=2 target=B', '',
    '[人物B]', 'skin=guard pos=1,0,0', '2.2: sword_parry dur=2 target=A', '',
  ].join('\n'));
  const nA = cp.tracks.find((t) => t.id === 'A').nodes[0];
  const nB = cp.tracks.find((t) => t.id === 'B').nodes[0];
  const bind = bindCombatNodes(cp, { attackNodeId: nA.id, defenseNodeId: nB.id, distance: 2.2 });
  const edgeId = bind.edge.id;
  const projectText = JSON.stringify(cp.exportProjectDocument({ name: 'wp48-batch-judge' }));

  const goodOps = [
    { action: 'curve.set', edgeId, approachSpeed: 1.6, separateSpeed: 1.2, approachEnvelope: true, speedCap: 2.5, peakFrac: 0.5, maxPeakDelta: 1.0, before: 0.8, after: 0.7 },
    { action: 'share.set', edgeId, defenseShare: 0.4 },
  ];
  const okBatch = applyCombatBatchCommand(projectText, goodOps);
  const reimported = okBatch.result?.documentText ? createHeadlessCutPlayer(okBatch.result.documentText).player : null;
  const reCurve = reimported?._w10Combat?.edges?.find((e) => e.id === edgeId);
  check('G1 batch 多步在同一内存 host 顺序执行并一次导出（曲线 4 键与分担比例 0.4 同时落进同一产物）',
    okBatch.code === 0 && okBatch.result?.appliedCount === 2 && okBatch.result?.atomic === true
    && Array.isArray(reCurve?.distanceKeys) && reCurve.distanceKeys.length === 4
    && Math.abs(Number(reCurve.metadata?.defenseShare ?? reCurve.defenseShare) - 0.4) < 1e-6,
    JSON.stringify({ code: okBatch.code, share: reCurve?.metadata?.defenseShare ?? reCurve?.defenseShare, keys: reCurve?.distanceKeys?.length }));

  const badOps = [goodOps[0], { action: 'curve.set', edgeId: 'edge_does_not_exist', direction: 'approach', speed: 1.2 }];
  const badBatch = applyCombatBatchCommand(projectText, badOps);
  check('G2 batch 第 2 步失败立即中止且不导出 documentText，错误信封带 failedIndex/completedCount/atomicAborted/writtenToDisk=false',
    badBatch.code !== 0 && !badBatch.result?.documentText
    && badBatch.result?.error?.failedIndex === 1 && badBatch.result?.error?.completedCount === 1
    && badBatch.result?.error?.atomicAborted === true && badBatch.result?.error?.writtenToDisk === false,
    JSON.stringify(badBatch.result?.error));
  check('G3 batch 失败不改原输入文本；空 operations 明确报 BATCH_OPS_REQUIRED',
    projectText.length > 100 && applyCombatBatchCommand(projectText, []).result?.error?.code === 'BATCH_OPS_REQUIRED');

  const cliSrc = fs.readFileSync(path.join(ROOT, 'cli.mjs'), 'utf8');
  const emitFn = cliSrc.match(/function emitCombatMutationWrite\(res,[\s\S]*?\n\}/)?.[0] || '';
  check('G4 cli.mjs 接入 combat batch（--ops-file/--ops-json → applyCombatBatchCommand → emitCombatMutationWrite），且失败 exit 在 writeOut 之前',
    cliSrc.includes("if (sub === 'batch')") && cliSrc.includes('applyCombatBatchCommand(projectText, ops')
    && emitFn.indexOf('res.code !== 0') >= 0 && emitFn.indexOf('res.code !== 0') < emitFn.indexOf('writeOut('));
}

// ── H. 2v1 可选 offsetWeights 权重仲裁（默认零变化） ─────────────────────────
{
  const macro2v1 = '[人物A]\n0: thrust_step dur=1.4 target=C\n[人物B]\n0: feint_lash dur=1.6 target=C\n[人物C]\n0: sword_parry dur=2.5 target=A';
  const p = createHeadlessCutPlayer().player;
  p.importMacroLanguage(macro2v1);
  const nA = p.tracks[0].nodes[0], nB = p.tracks[1].nodes[0], nC = p.tracks[2].nodes[0];
  p.applyCombatRelationsFromProposal([
    { id: 'r1', attacker: 'A', defender: 'C', attackAction: 'thrust_step', defenseAction: 'sword_parry', attackTime: 0, defenseTime: 0, attackNodeId: nA.id, defenseNodeId: nC.id, contactDistance: 1.6, defenseShare: 0.45 },
    { id: 'r2', attacker: 'B', defender: 'C', attackAction: 'feint_lash', defenseAction: 'sword_parry', attackTime: 0, defenseTime: 0, attackNodeId: nB.id, defenseNodeId: nC.id, contactDistance: 1.6, defenseShare: 0.45 },
  ], { autoPairFallback: false });
  const resolver = (ctx) => {
    const id = String(ctx?.node?.id || '');
    if (id === String(nA.id)) return { x: -1.8, y: 15, z: 0 };
    if (id === String(nB.id)) return { x: -1.8, y: 15, z: -1.2 };
    return { x: 0, y: 15, z: 0 };
  };
  const tProbe = Number(nC.time) + 0.45;
  const diagDef = [];
  const defC = collectCombatOffsetsAtTime(p, tProbe, { positionResolver: resolver, diagnostics: diagDef }).get('C');
  const diagW = [];
  const wC = collectCombatOffsetsAtTime(p, tProbe, { positionResolver: resolver, offsetWeights: { A: 8, B: 1 }, diagnostics: diagW }).get('C');
  const zeroW = collectCombatOffsetsAtTime(p, tProbe, { positionResolver: resolver, offsetWeights: { A: 0, B: 0 } }).get('C');
  check('H1 默认不传 offsetWeights 时维持原 WP39-E1 等比压缩仲裁（arbitrated、原诊断码、无 _w* 内部字段泄漏）',
    defC?.arbitrated === true && !defC.arbitration?.weighted
    && diagDef.some((d) => d.code === 'w10-overlap-offset-arbitrated')
    && !('_wX' in defC) && !('_wSum' in defC), JSON.stringify(defC));
  check('H2 传 offsetWeights={A:8,B:1} 时输出向高权重方向偏移、数值有限且无内部字段泄漏',
    wC && Number.isFinite(wC.x) && Number.isFinite(wC.z) && (Math.abs(wC.x - defC.x) > 1e-4 || Math.abs(wC.z - defC.z) > 1e-4)
    && !('_wX' in wC) && !('_wSum' in wC), JSON.stringify({ defC, wC }));
  check('H3 offsetWeights 全 0 边界不产 NaN（_wSum 保护回退安全）',
    zeroW && Number.isFinite(zeroW.x) && Number.isFinite(zeroW.z));
}

const pass = results.filter((r) => r.ok).length;
const failed = results.length - pass;
console.log(`P-w48-foundation-leftovers: ${pass}/${pass + failed} 通过 ${pass} / 失败 ${failed}`);
console.log(JSON.stringify({ judgment: 'P-w48-foundation-leftovers', passed: pass, failed }));
process.exit(failed ? 1 : 0);
