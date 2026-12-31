#!/usr/bin/env node
/**
 * P-w16-a2-undo-replan-contract.mjs — WP16-A2 撤销后重选/重规划闭环与重规划检查点。
 *
 * 验证：
 * A. noteHostUndo 只认流水线自己写入的批次/事务：无会话、错误 batchKey/walkKey 一律不放开；
 * B. 宿主撤销调度事务（undoScheduleTransaction().receiptIdentity）→ 桥接器回退 schedule 记录与
 *    maxStageIndexApplied（覆盖仍保留）→ 只改 moverId/targetId 时从 schedule 起重规划且不重写覆盖；
 * C. 宿主撤销覆盖批次（undoTimingBatch().batchKey）→ 回退到 timing → 可换组（convergeId）从 coverage 起重规划；
 * D. atomic 重规划建检查点：覆盖写入成功而调度失败时整体回滚到本次重规划前（不是回到最初导入前）；
 * E. 服务层 createMacroPlaybackPipelineRunner 暴露 run/resume/snapshot，CLI/Node 适配面可走同一闭环。
 */
import assert from 'node:assert/strict';
import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';
import { createMacroApplyStageBridge } from '../js/macro-apply-stage-bridge.mjs?v=202612292140';
import { createMacroPlaybackPipelineRunner } from '../js/macro-playback-pipeline-service.mjs?v=202612292140';
import { undoTimingBatch } from '../js/timing-batch-transaction.mjs?v=202612292140';

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

function buildFixture() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 30;
  player.addTrack('A', [-3, 0, 0]);
  player.addTrack('B', [3, 0, 0]);
  const a1 = player.addNode('A', { type: 'bow', duration: 4, convergeId: 'g1' }, 0);
  a1.convergeId = 'g1';
  const b1 = player.addNode('B', { type: 'talk', duration: 4, convergeId: 'g1' }, 0);
  b1.convergeId = 'g1';
  const g1 = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 4 }, 0);
  g1.convergeId = 'g1';
  const g2 = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 3 }, 8);
  g2.convergeId = 'g2';
  player.subtitles = [
    { id: 's1', time: 0, duration: 4, speaker: 'B', text: '你好' },
    { id: 's2', time: 8, duration: 3, speaker: 'A', text: '再见' },
  ];
  return { player, text: player.exportMacroLanguage() };
}

function countNodes(player) {
  const trackNodes = player.tracks.reduce((sum, track) => sum + ((track.nodes || []).length), 0);
  return { trackNodes, cameraNodes: (player.cameraTrack.nodes || []).length };
}

console.log('A/B. 撤销调度事务 → 只改调度意图 → 从 schedule 续跑（不重写覆盖）');
{
  const { player, text } = buildFixture();
  const bridge = createMacroApplyStageBridge(player, { atomic: true });

  const noSession = createMacroApplyStageBridge(buildFixture().player, { atomic: true });
  const noSessionUndo = noSession.noteHostUndo({ kind: 'w9-batch', batchKey: 'x' });
  ok('A1 无活动流水线时 noteHostUndo 不改状态', noSessionUndo.handled === false && noSessionUndo.code === 'no-active-pipeline', JSON.stringify(noSessionUndo));

  bridge.previewPipelineAfterMacroApply(text, { autoDialogueScopes: false }, { atomic: true });
  const resumed = bridge.resumePipelineWithContext(text, { convergeId: 'g1', moverId: 'B', targetId: 'A' });
  ok('A2 显式调度意图重规划进入待确认（覆盖已应用、调度未写入）',
    resumed.handled === true && resumed.mode === 'needs-confirm' && resumed.pending?.stage === 'schedule'
    && resumed.stages.find((stage) => stage.stage === 'coverage')?.mode === 'applied',
    JSON.stringify({ mode: resumed.mode, pending: resumed.pending?.stage, stages: resumed.stages?.map((stage) => [stage.stage, stage.mode]) }));
  const confirmed = bridge.confirmPending(text, { allowRipple: true, allowConfirmation: true, allowW10Repair: true });
  ok('A3 确认后调度写入，阶段记录带可撤销事务标识',
    confirmed.ok === true && confirmed.mode === 'completed',
    JSON.stringify({ ok: confirmed.ok, mode: confirmed.mode, code: confirmed.code, status: confirmed.statusText }));
  const snapBefore = bridge.stageSnapshot();
  const coverageRecord = snapBefore.stages.find((stage) => stage.stage === 'coverage');
  const scheduleRecord = snapBefore.stages.find((stage) => stage.stage === 'schedule');
  ok('A4 覆盖批次与调度事务都记录了 appliedRef',
    coverageRecord?.applied === true && coverageRecord?.appliedRef?.kind === 'w9-batch' && Boolean(coverageRecord.appliedRef.batchKey)
    && scheduleRecord?.applied === true && scheduleRecord?.appliedRef?.kind === 'schedule-transaction'
    && scheduleRecord.appliedRef.moverId === 'B' && Boolean(scheduleRecord.appliedRef.walkKey),
    JSON.stringify({ coverageRef: coverageRecord?.appliedRef, scheduleRef: scheduleRecord?.appliedRef }));

  const wrongSchedule = bridge.noteHostUndo({ kind: 'schedule-transaction', walkKey: 'not-this-walk', convergeId: 'g1', moverId: 'B' });
  const wrongBatch = bridge.noteHostUndo({ kind: 'w9-batch', batchKey: 'batch:not-this' });
  ok('A5 对不上的撤销标识不放开重规划（防止把无关撤销当流水线回滚）',
    wrongSchedule.handled === false && wrongSchedule.code === 'undo-not-from-pipeline'
    && wrongBatch.handled === false && wrongBatch.code === 'undo-not-from-pipeline'
    && bridge.stageSnapshot().appliedStages.includes('schedule'),
    JSON.stringify({ wrongSchedule, wrongBatch }));

  // 已写入后直接改调度意图仍应拒绝（禁止静默回滚）。
  const blocked = bridge.resumePipelineWithContext(text, { moverId: 'A', targetId: 'B' });
  ok('B0 调度已写入时直接改意图 → 拒绝并指出阻塞阶段',
    blocked.handled === false && blocked.code === 'context-replan-after-derived-apply-unsupported'
    && blocked.blockingStage === 'schedule' && blocked.requiredStartStage === 'schedule',
    JSON.stringify(blocked));

  const hostUndo = player.undoScheduleTransaction();
  ok('B1 宿主撤销调度事务返回事务身份（walkKey/convergeId/moverId）',
    hostUndo?.ok === true && hostUndo.receiptIdentity?.walkKey === scheduleRecord.appliedRef.walkKey
    && hostUndo.receiptIdentity?.moverId === 'B' && hostUndo.receiptIdentity?.convergeId === 'g1',
    JSON.stringify(hostUndo?.receiptIdentity));

  const noted = bridge.noteHostUndo({ kind: 'schedule-transaction', ...hostUndo.receiptIdentity });
  ok('B2 撤销回传后回退 schedule 记录与 maxStageIndexApplied，覆盖记录保留',
    noted.handled === true && noted.undoneStage === 'schedule' && noted.maxStageIndexApplied === 1
    && noted.remainingStages.join(',') === 'timing,coverage'
    && bridge.stageSnapshot().appliedStages.join(',') === 'coverage'
    && bridge.stageSnapshot().pendingStage === null,
    JSON.stringify({ noted, snap: bridge.stageSnapshot().appliedStages }));

  // WP16-A2 补丁：撤销后只读快照 statusText 必须与 appliedStages 同口径，不能仍写“走位已应用”。
  const snapAfterUndo = bridge.stageSnapshot();
  ok('B2b 撤销调度后快照 statusText 改写为已撤销并列出剩余已写入阶段（不再宣称调度已应用）',
    /已撤销流水线写入的调度批次/.test(snapAfterUndo.statusText)
    && /仍已写入：覆盖/.test(snapAfterUndo.statusText)
    && !/调度\s*走位已应用/.test(snapAfterUndo.statusText),
    snapAfterUndo.statusText);

  const beforeNodes = countNodes(player);
  bridge.syncPipelineText(text);
  const replanned = bridge.resumePipelineWithContext(text, { moverId: 'A', targetId: 'B' });
  const afterNodes = countNodes(player);
  ok('B3 只改调度意图时从 schedule 起规划（startStage=schedule），覆盖不重复写入',
    replanned.handled === true && replanned.startStage === 'schedule'
    && replanned.stages?.filter((stage) => stage.stage === 'coverage').length === 1
    && beforeNodes.trackNodes === afterNodes.trackNodes
    && replanned.mode === 'needs-confirm' && replanned.pending?.stage === 'schedule'
    && replanned.pending?.decision?.source === 'explicit-options'
    && replanned.pending.decision.moverId === 'A' && replanned.pending.decision.targetId === 'B',
    JSON.stringify({ handled: replanned.handled, startStage: replanned.startStage, mode: replanned.mode, pending: replanned.pending?.stage, decision: replanned.pending?.decision }));
  const reconfirmed = bridge.confirmPending(text, { allowRipple: true, allowConfirmation: true, allowW10Repair: true });
  const scheduleAfter = reconfirmed.stages?.find((stage) => stage.stage === 'schedule');
  ok('B4 确认后写入的是 A 的 approach walk（显式 mover A → B）',
    reconfirmed.ok === true && scheduleAfter?.mode === 'applied'
    && scheduleAfter?.decision?.source === 'explicit-options' && scheduleAfter.decision.moverId === 'A' && scheduleAfter.decision.targetId === 'B'
    && bridge.stageSnapshot().stages.find((stage) => stage.stage === 'schedule')?.appliedRef?.moverId === 'A',
    JSON.stringify({ ok: reconfirmed.ok, status: reconfirmed.statusText, scheduleMode: scheduleAfter?.mode, decision: scheduleAfter?.decision, ref: bridge.stageSnapshot().stages.find((stage) => stage.stage === 'schedule')?.appliedRef }));

  console.log('C. 派生写入按逆序撤销（先调度、再覆盖）→ 换组 → 从 coverage 重规划');
  // 调度事务写入后改过相机节点：直接撤销更早的覆盖批次会被宿主防覆盖校验拒绝，必须先撤调度。
  const earlyUndo = undoTimingBatch(player);
  ok('C0 调度事务仍存在时撤销覆盖批次被宿主拒绝（w9-delta-conflict），必须先撤最新派生写入',
    earlyUndo?.ok === false && earlyUndo.code === 'w9-delta-conflict',
    JSON.stringify({ ok: earlyUndo?.ok, code: earlyUndo?.code }));

  const undoSch2 = player.undoScheduleTransaction();
  const notedSch2 = bridge.noteHostUndo({ kind: 'schedule-transaction', ...(undoSch2?.receiptIdentity || {}) });
  ok('C1a 先撤调度回传：回退到覆盖保留、max=1',
    undoSch2?.ok === true && notedSch2.handled === true && notedSch2.undoneStage === 'schedule'
    && notedSch2.maxStageIndexApplied === 1
    && bridge.stageSnapshot().appliedStages.join(',') === 'coverage',
    JSON.stringify({ undoOk: undoSch2?.ok, notedSch2 }));

  const batchUndo = undoTimingBatch(player);
  ok('C1 宿主撤销覆盖批次返回被撤销的 batchKey',
    batchUndo?.ok === true && batchUndo.batchKey === coverageRecord.appliedRef.batchKey,
    JSON.stringify({ batchUndo, expected: coverageRecord.appliedRef.batchKey }));
  const notedCoverage = bridge.noteHostUndo({ kind: 'w9-batch', batchKey: batchUndo.batchKey });
  ok('C2 覆盖撤销回传后回退到 timing（无已应用阶段）',
    notedCoverage.handled === true && notedCoverage.undoneStage === 'coverage'
    && notedCoverage.maxStageIndexApplied === 0 && notedCoverage.remainingStages.join(',') === 'timing'
    && bridge.stageSnapshot().appliedStages.length === 0,
    JSON.stringify(notedCoverage));

  const snapAfterCoverageUndo = bridge.stageSnapshot();
  ok('C2b 覆盖撤销后快照 statusText 改为已撤销覆盖且标明当前无已写入阶段',
    /已撤销流水线写入的覆盖批次/.test(snapAfterCoverageUndo.statusText)
    && /当前无已写入阶段/.test(snapAfterCoverageUndo.statusText)
    && !/覆盖\s*1 项已应用/.test(snapAfterCoverageUndo.statusText),
    snapAfterCoverageUndo.statusText);

  bridge.syncPipelineText(text);
  const switched = bridge.resumePipelineWithContext(text, { convergeId: 'g2' });
  const covSwitched = switched.stages?.find((stage) => stage.stage === 'coverage');
  ok('C3 撤销覆盖后可换组重规划：startStage=coverage，g2 角色按唯一未发言成员补集',
    switched.handled === true && switched.startStage === 'coverage'
    && (covSwitched?.mode === 'applied' || covSwitched?.mode === 'no-change')
    && covSwitched?.decision?.roleBinding?.source === 'group-member-complement'
    && covSwitched.decision?.roleBinding?.roleTracks?.lead === 'A'
    && covSwitched.decision?.roleBinding?.roleTracks?.support === 'B',
    JSON.stringify({ startStage: switched.startStage, covMode: covSwitched?.mode, role: covSwitched?.decision?.roleBinding }));
}

console.log('D. atomic 重规划检查点：覆盖成功 + 调度失败 → 回滚本次重规划');
{
  const { player, text } = buildFixture();
  const bridge = createMacroApplyStageBridge(player, {
    atomic: true,
    scheduleApply: () => ({ ok: false, code: 'injected-schedule-failure' }),
  });
  bridge.previewPipelineAfterMacroApply(text, { autoDialogueScopes: false }, { atomic: true });
  const beforeNodes = countNodes(player);
  const beforeSnapshot = bridge.stageSnapshot();
  // WP18-1：D 组验证调度写入失败时的原子回滚，显式给走位意图，不依赖成员顺序自动推断。
  const prepared = bridge.resumePipelineWithContext(text, { convergeId: 'g1', moverId: 'A', targetId: 'B' }, { atomic: true });
  ok('D0 重规划进入调度待确认（覆盖已写入但仍在本次重规划事务内）',
    prepared.mode === 'needs-confirm' && prepared.pending?.stage === 'schedule'
    && bridge.stageSnapshot().appliedStages.includes('coverage'),
    JSON.stringify({ mode: prepared.mode, pending: prepared.pending?.stage, applied: bridge.stageSnapshot().appliedStages }));
  const result = bridge.confirmPending(text, { allowRipple: true, allowConfirmation: true, allowW10Repair: true });
  const afterNodes = countNodes(player);
  const snapshot = bridge.stageSnapshot();
  ok('D1 重规划中途调度失败 → 返回失败并标记原子回滚（回到本次重规划前）',
    result.ok === false && result.mode === 'completed'
    && result.rolledBack === true && result.failureStage === 'schedule'
    && result.atomicCheckpointAvailable === true
    && Array.isArray(result.rolledBackStages) && result.rolledBackStages.includes('coverage'),
    JSON.stringify({ ok: result.ok, code: result.code, rolledBack: result.rolledBack, failureStage: result.failureStage, stages: result.rolledBackStages, status: result.statusText }));
  ok('D2 回滚恢复到本次重规划之前（宿主节点数与已应用阶段回到起点）',
    beforeNodes.trackNodes === afterNodes.trackNodes && beforeNodes.cameraNodes === afterNodes.cameraNodes
    && snapshot.appliedStages.length === 0 && snapshot.maxStageIndexApplied === beforeSnapshot.maxStageIndexApplied
    && snapshot.pendingStage === null,
    JSON.stringify({ beforeNodes, afterNodes, applied: snapshot.appliedStages, max: snapshot.maxStageIndexApplied }));
}

console.log('E. 服务层 runner：run → resume(context) → snapshot');
{
  const { player, text } = buildFixture();
  const runner = createMacroPlaybackPipelineRunner(player, {
    text,
    atomic: false,
    confirm: true,
    autoDialogueScopes: false,
  });
  const run = runner.run();
  ok('E1 runner.run 多组未选时完成但不伪装整链',
    run.result?.ok === true && run.result.mode === 'completed' && run.result.chainComplete === false,
    JSON.stringify({ ok: run.result?.ok, mode: run.result?.mode, chain: run.result?.chainComplete }));
  const resumed = runner.resume({ convergeId: 'g1', moverId: 'B', targetId: 'A' });
  const scheduleStage = (resumed.result?.stages || []).find((stage) => stage.stage === 'schedule');
  ok('E2 runner.resume 用新上下文重规划并自动确认，调度决策为显式 B → A',
    resumed.result?.handled === true && resumed.result.ok === true
    && scheduleStage?.mode === 'applied'
    && scheduleStage?.decision?.source === 'explicit-options'
    && scheduleStage?.decision?.moverId === 'B' && scheduleStage?.decision?.targetId === 'A'
    && runner.snapshot().appliedStages.includes('schedule'),
    JSON.stringify({ handled: resumed.result?.handled, ok: resumed.result?.ok, scheduleMode: scheduleStage?.mode, decision: scheduleStage?.decision, applied: runner.snapshot().appliedStages }));
}

console.log('F. timing 阶段撤销：appliedRef 记录 w9-batch → 宿主撤销回传 → 选组续跑不再 macro-text-changed');
{
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 30;
  player.addTrack('A', [-3, 0, 0]);
  player.addTrack('B', [3, 0, 0]);
  const a1 = player.addNode('A', { type: 'bow', duration: 4, convergeId: 'g1' }, 0);
  a1.convergeId = 'g1';
  const b1 = player.addNode('B', { type: 'talk', duration: 2, convergeId: 'g1' }, 0);
  b1.convergeId = 'g1';
  const g1 = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 6 }, 0);
  g1.convergeId = 'g1';
  player.subtitles = [{ id: 's1', time: 0, duration: 5, speaker: 'B', text: '你好呀' }];
  const text = player.exportMacroLanguage();
  const bridge = createMacroApplyStageBridge(player, { atomic: false });

  const preview = bridge.previewPipelineAfterMacroApply(text, {}, { stages: ['timing'], atomic: false });
  const timingAfterApply = bridge.stageSnapshot().stages.find((stage) => stage.stage === 'timing');
  // WP19-6：talk 自然承载窗口且无下游 ripple 时按 WP19-3 合同自动应用，不再停在显式确认门。
  ok('F1 timing 自然承载 talk 无需确认直接应用（只跑 timing 阶段）',
    preview.mode === 'completed' && preview.pending == null
    && timingAfterApply?.applied === true && timingAfterApply?.mode === 'applied',
    JSON.stringify({ mode: preview.mode, pending: preview.pending?.stage, timingMode: timingAfterApply?.mode }));

  ok('F2 应用后 timing 记录 appliedRef=w9-batch(batchKey)，可供宿主撤销匹配',
    timingAfterApply?.applied === true
    && timingAfterApply?.appliedRef?.kind === 'w9-batch' && Boolean(timingAfterApply.appliedRef.batchKey),
    JSON.stringify({ ref: timingAfterApply?.appliedRef }));

  const batchUndo = undoTimingBatch(player);
  ok('F3 宿主 timing 撤销返回与 appliedRef 相同的 batchKey',
    batchUndo?.ok === true && batchUndo.batchKey === timingAfterApply.appliedRef.batchKey,
    JSON.stringify({ undoOk: batchUndo?.ok, undoKey: batchUndo?.batchKey, refKey: timingAfterApply?.appliedRef?.batchKey }));

  const noted = bridge.noteHostUndo({ kind: 'w9-batch', batchKey: batchUndo.batchKey });
  const snapAfterUndo = bridge.stageSnapshot();
  ok('F4 timing 撤销回传后快照清空 appliedStages 并回退 maxStageIndexApplied=-1',
    noted.handled === true && noted.undoneStage === 'timing' && noted.maxStageIndexApplied === -1
    && snapAfterUndo.appliedStages.length === 0
    && snapAfterUndo.maxStageIndexApplied === -1,
    JSON.stringify({ noted, applied: snapAfterUndo.appliedStages, max: snapAfterUndo.maxStageIndexApplied }));

  ok('F5 timing 撤销后快照 statusText 改为已撤销时长批次且标明当前无已写入阶段',
    /已撤销流水线写入的时长批次/.test(snapAfterUndo.statusText)
    && /当前无已写入阶段/.test(snapAfterUndo.statusText)
    && !/时长\s*1 项已应用/.test(snapAfterUndo.statusText),
    snapAfterUndo.statusText);

  bridge.syncPipelineText(text);
  const resumed = bridge.resumePipelineWithContext(text, { convergeId: 'g1' });
  ok('F6 timing 撤销后选择汇流组可继续重规划（not macro-text-changed，从 coverage 起）',
    resumed.handled === true && resumed.startStage === 'coverage' && resumed.code !== 'macro-text-changed'
    && resumed.stages.some((stage) => stage.stage === 'coverage'),
    JSON.stringify({ handled: resumed.handled, startStage: resumed.startStage, code: resumed.code, stages: resumed.stages?.map((stage) => stage.stage) }));
}

console.log(JSON.stringify({ judgment: 'P-w16-a2-undo-replan-contract', passed, failed: 0 }));