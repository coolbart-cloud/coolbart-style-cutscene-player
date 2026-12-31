/**
 * P-w19-5-ledger-entrypoints.mjs
 * WP19-5c/d：durationLedger 在自动编排、CLI timing plan 与播放态桥接快照中的同源性。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const u = (p) => pathToFileURL(path.join(ROOT, p)).href;

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
  console.log(`PASS ${name}`);
}
function eq(name, actual, expected) {
  assert.equal(actual, expected, `${name}: expected ${expected}, got ${actual}`);
  passed += 1;
  console.log(`PASS ${name}`);
}

const { createHeadlessCutPlayer } = await import(u('lib/headless-cut-player.mjs'));
const { buildMacroPlaybackAutoPlan } = await import(u('js/macro-playback-application.mjs'));
const { createMacroApplyStageBridge } = await import(u('js/macro-apply-stage-bridge.mjs'));
const { runMacroPlaybackPipeline } = await import(u('js/macro-playback-pipeline-service.mjs'));
const { formatDurationLedgerSummary, buildTimingUiPlan } = await import(u('js/w9-timing-ui.mjs'));
const { applyTimingBatch, undoTimingBatch } = await import(u('js/timing-batch-transaction.mjs'));
const {
  handleProjectMessage,
  initProjectSessionState,
} = await import(u('lib/cli-project-serve.mjs'));
const { planTimingCommand } = await import(u('lib/cli-timing.mjs'));

const SRT = [
  '1',
  '00:00:04,000 --> 00:00:09,200',
  'A：这句长台词需要延长一点二秒',
  '',
].join('\n');

function makeProjectText() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 20;
  player.addTrack('A', [-3, 0, 0]);
  player.addTrack('B', [3, 0, 0]);
  const action = player.addNode('A', {
    type: 'combo',
    duration: 4,
    playback: { mode: 'hold-tail', rate: 1 },
    convergeId: 'g1',
  }, 4);
  action.convergeId = 'g1';
  const group = player.addCameraNode(
    { type: 'group', group: 'A,B', subjects: 'A,B', duration: 12 },
    4,
  );
  group.convergeId = 'g1';
  player.subtitles = [{ id: 's1', time: 4, duration: 5.2, speaker: 'A', text: '长台词' }];
  return JSON.stringify(player.exportProjectDocument({ name: 'wp19-ledger-fixture' }), null, 2);
}

function makeHost() {
  const projectText = makeProjectText();
  const { player, imported } = createHeadlessCutPlayer(projectText);
  if (!imported?.ok) throw new Error(imported?.error || 'fixture import failed');
  const macroText = player.exportMacroLanguage();
  const action = player.tracks.flatMap((track) => track.nodes).find((node) => node.type === 'combo');
  return { player, macroText, projectText, actionId: action.id };
}

function ledgerTarget(ledger, id) {
  return ledger?.items?.find((item) => item.id === id) || null;
}

const { player, macroText, projectText, actionId } = makeHost();

// 1. 播放态自动编排只读计划携带账本。
const autoPlan = buildMacroPlaybackAutoPlan(player, { convergeId: 'g1' });
ok('自动编排计划返回 durationLedger', autoPlan.durationLedger?.schema === 'voxel.wp19-duration-ledger/v1');
const autoItem = ledgerTarget(autoPlan.durationLedger, actionId);
ok('自动编排账本定位 combo', autoItem?.type === 'combo', JSON.stringify(autoItem));
eq('自动编排账本记录 hold-tail 分类', autoItem.mutationClass, 'hold-tail-window');
const autoHoldOp = autoItem.plannedOperations.find((op) => op.op === 'timing.holdNodeTail');
eq('自动编排账本目标时长为 5.2', autoHoldOp?.duration, 5.2);
ok('账本汇总记录计划操作数', autoPlan.durationLedger.summary.plannedOperationCount >= 1);

// 2. CLI timing plan 从同一 planner 出口携带同目标账本。
const cli = planTimingCommand(projectText, {
  srtText: SRT,
  converge: 'g1',
  binding: { nodeId: actionId, targetType: 'track' },
});
eq('CLI timing plan 成功', cli.code, 0);
const cliLedger = cli.result?.plan?.durationLedger;
ok('CLI plan 返回同一 durationLedger schema', cliLedger?.schema === 'voxel.wp19-duration-ledger/v1');
const cliItem = ledgerTarget(cliLedger, actionId);
const cliHoldOp = cliItem?.plannedOperations.find((op) => op.op === 'timing.holdNodeTail');
eq('CLI 账本同样选择 holdNodeTail', cliHoldOp?.op, 'timing.holdNodeTail');
eq('CLI 账本目标时长同为 5.2', cliHoldOp?.duration, 5.2);

// 3. 桥接待确认/已应用快照不另算数字，直接暴露同一账本。
const bridge = createMacroApplyStageBridge(player, {
  atomic: true,
  defaults: {
    convergeId: 'g1',
    moverId: 'A',
    targetId: 'B',
    autoMoverFromMemberOrder: false,
  },
});
let result = bridge.previewPipelineAfterMacroApply(macroText, {
  convergeId: 'g1',
  moverId: 'A',
  targetId: 'B',
});

let pendingLedgerSeen = false;
let guard = 0;
while (result?.needsConfirm === true && guard < 8) {
  const snapshotBeforeConfirm = bridge.stageSnapshot();
  if (snapshotBeforeConfirm.durationLedger?.phase === 'pending-confirmation') {
    pendingLedgerSeen = true;
    const pendingItem = ledgerTarget(snapshotBeforeConfirm.durationLedger, actionId);
    eq('待确认快照账本目标为 5.2', pendingItem?.plannedOperations?.[0]?.duration, 5.2);
  }
  result = bridge.confirmPending(macroText, {
    allowRipple: true,
    allowConfirmation: true,
    allowCoverageRipple: true,
    includeReactions: true,
    allowOverwriteManual: true,
  });
  guard += 1;
}

ok('流水线在有限确认次数内结束', guard < 8, JSON.stringify(result?.stages?.map((s) => [s.stage, s.mode, s.code])));
eq('流水线完成', result?.mode, 'completed');

const snapshot = bridge.stageSnapshot();
ok('stageSnapshot 暴露 durationLedger', snapshot.durationLedger?.schema === 'voxel.wp19-duration-ledger/v1');
eq('快照账本阶段为已应用记录', snapshot.durationLedger?.phase, 'applied');
const snapshotItem = ledgerTarget(snapshot.durationLedger, actionId);
const snapshotHoldOp = snapshotItem?.plannedOperations.find((op) => op.op === 'timing.holdNodeTail');
eq('快照账本目标时长仍为 5.2', snapshotHoldOp?.duration, 5.2);
ok('adaptationStatus 暴露账本汇总',
  bridge.adaptationStatus().durationLedgerSummary?.plannedOperationCount >= 1);

// 4. CLI/serve 共用的 pipeline service 完成后直接带回账本，避免 JSON-RPC 再发一次状态查询。
const serviceHost = makeHost();
const serviceResult = runMacroPlaybackPipeline(serviceHost.player, {
  text: macroText,
  atomic: true,
  confirm: true,
  allowOverwriteManual: true,
  includeReactions: true,
  convergeId: 'g1',
  moverId: 'A',
  targetId: 'B',
  autoMoverFromMemberOrder: false,
  defaults: {
    convergeId: 'g1',
    moverId: 'A',
    targetId: 'B',
    autoMoverFromMemberOrder: false,
  },
});
eq('共享 pipeline service 完成', serviceResult?.mode, 'completed');
ok('pipeline service 返回 durationLedger',
  serviceResult.durationLedger?.schema === 'voxel.wp19-duration-ledger/v1');
const serviceItem = ledgerTarget(serviceResult.durationLedger, serviceHost.actionId);
const serviceHoldOp = serviceItem?.plannedOperations.find((op) => op.op === 'timing.holdNodeTail');
eq('pipeline service 账本目标为 5.2', serviceHoldOp?.duration, 5.2);
ok('pipeline service 返回账本汇总',
  serviceResult.durationLedgerSummary?.plannedOperationCount >= 1);

// 5. W9 操作端只做账本投影，不另算时长。
const summaryText = formatDurationLedgerSummary(serviceResult.durationLedger);
ok('账本摘要包含应用阶段与 hold-tail 计数',
  /^已应用/.test(summaryText) && /保留尾段 1/.test(summaryText),
  summaryText);
eq('待确认账本摘要前缀正确',
  formatDurationLedgerSummary({ phase: 'pending-confirmation', summary: { requiresConfirmationOperationCount: 2 } }),
  '待确认 · 待确认 2');
eq('整组撤销账本摘要前缀正确',
  formatDurationLedgerSummary({ aggregateUndone: true, summary: { holdTailCount: 1 } }),
  '已随整组撤销 · 保留尾段 1');

const htmlSource = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
const uiSource = fs.readFileSync(path.join(ROOT, 'js/w9-timing-ui.mjs'), 'utf8');
ok('W9 面板存在独立时长账本节点', /id="w9DurationLedger"/.test(htmlSource));
ok('W9 UI 从快照/计划提取账本并渲染',
  /extractDurationLedger/.test(uiSource)
  && /function renderDurationLedger\(/.test(uiSource)
  && /renderDurationLedger\(\);/.test(uiSource)
  && /formatDurationLedgerSummary\(ledger\)/.test(uiSource));

// 6. 真实 serve JSON-RPC 消息处理器：macro.reapply pipeline 响应可直接读到账本。
const rpcHost = makeHost();
let serveState = {
  ...initProjectSessionState(),
  open: true,
  host: rpcHost.player,
  documentText: rpcHost.projectText,
  originalText: rpcHost.projectText,
};
const rpcHandled = await handleProjectMessage(JSON.stringify({
  id: 'wp19-ledger-rpc',
  method: 'macro.reapply',
  params: {
    macroText: rpcHost.macroText,
    pipeline: true,
    atomic: true,
    confirm: true,
    allowOverwriteManual: true,
    includeReactions: true,
    convergeId: 'g1',
    moverId: 'A',
    targetId: 'B',
    autoMoverFromMemberOrder: false,
  },
}), serveState, {});
eq('serve macro.reapply JSON-RPC 成功', rpcHandled.response?.ok, true);
const rpcResult = rpcHandled.response?.result;
eq('serve pipeline 完成', rpcResult?.pipeline?.mode, 'completed');
ok('serve macro.reapply 顶层返回 durationLedger',
  rpcResult?.durationLedger?.schema === 'voxel.wp19-duration-ledger/v1');
const rpcItem = ledgerTarget(rpcResult.durationLedger, rpcHost.actionId);
const rpcHoldOp = rpcItem?.plannedOperations.find((op) => op.op === 'timing.holdNodeTail');
eq('serve 账本目标为 5.2', rpcHoldOp?.duration, 5.2);
ok('serve pipeline 嵌套结果也保留账本',
  rpcResult?.pipeline?.durationLedger?.schema === 'voxel.wp19-duration-ledger/v1');

// 7. WP19-7：W9 面板手动应用成功后，按真实 batchKey/操作键把 pending 账本对账为 applied；
//    随后同一 W9 批次撤销仍能命中既有 noteHostUndo 裁剪逻辑。
const manualHost = makeHost();
const manualBridge = createMacroApplyStageBridge(manualHost.player, {
  atomic: true,
  defaults: {
    convergeId: 'g1',
    moverId: 'A',
    targetId: 'B',
    autoMoverFromMemberOrder: false,
  },
});
const manualPreview = manualBridge.previewAfterMacroApply(manualHost.macroText, {
  convergeId: 'g1',
  moverId: 'A',
  targetId: 'B',
});
eq('WP19-7 前置：timing 停在显式确认门', manualPreview.needsConfirm, true);
eq('WP19-7 前置：pending 账本为待确认',
  manualBridge.stageSnapshot().durationLedger?.phase,
  'pending-confirmation');

const w9Plan = buildTimingUiPlan(manualHost.player, { convergeId: 'g1' });
const w9Operations = Array.isArray(w9Plan.plan?.operations) ? w9Plan.plan.operations : [];
ok('WP19-7 W9 面板生成可提交时长操作', w9Operations.length > 0, JSON.stringify(w9Plan.plan?.status));
const w9Batch = applyTimingBatch(manualHost.player, w9Operations, {
  allowRipple: true,
  allowOverwriteManual: true,
  allowAmbiguousIdentity: true,
});
eq('WP19-7 真实 W9 批次写入成功', w9Batch.ok, true);
ok('WP19-7 W9 批次返回 batchKey', typeof w9Batch.batchKey === 'string' && w9Batch.batchKey.length > 0);

const manualNote = manualBridge.noteHostTimingBatchApplied({
  kind: 'w9-batch',
  batchKey: w9Batch.batchKey,
  operationCount: w9Batch.receipt?.operationCount,
  operationKeys: w9Operations.map((op) => op.idempotencyKey).filter(Boolean),
  operations: w9Operations,
  result: w9Batch,
});
eq('WP19-7 应用对账被桥接器接受', manualNote.handled, true);
eq('WP19-7 对账记录阶段为 timing', manualNote.stage, 'timing');
eq('WP19-7 对账账本 batchKey 一致', manualNote.durationLedger?.batchKey, w9Batch.batchKey);

const manualSnapshot = manualBridge.stageSnapshot();
eq('WP19-7 pending 已清空', manualSnapshot.pending, null);
eq('WP19-7 pendingStage 已清空', manualSnapshot.pendingStage, null);
eq('WP19-7 快照账本切换为已应用', manualSnapshot.durationLedger?.phase, 'applied');
eq('WP19-7 已应用账本不再残留待确认操作数',
  manualSnapshot.durationLedger?.summary?.requiresConfirmationOperationCount,
  0);
eq('WP19-7 已应用账本保留 hold-tail 计数',
  manualSnapshot.durationLedger?.summary?.holdTailCount >= 1,
  true);
const manualItem = ledgerTarget(manualSnapshot.durationLedger, manualHost.actionId);
eq('WP19-7 已应用操作清除确认标记',
  manualItem?.plannedOperations?.every((op) => op.requiresConfirmation === false),
  true);
eq('WP19-7 appliedRef 使用 W9 batchKey',
  manualSnapshot.stages?.find((stage) => stage.stage === 'timing')?.appliedRef?.batchKey,
  w9Batch.batchKey);

const repeatedApplyNote = manualBridge.noteHostTimingBatchApplied({ batchKey: w9Batch.batchKey });
eq('WP19-7 无 pending 时重复应用通知安全忽略', repeatedApplyNote.handled, false);

const w9Undo = undoTimingBatch(manualHost.player);
eq('WP19-7 W9 批次撤销成功', w9Undo.ok, true);
const undoNote = manualBridge.noteHostUndo({ kind: 'w9-batch', batchKey: w9Batch.batchKey });
eq('WP19-7 同一 batchKey 撤销命中桥接记录', undoNote.handled, true);
eq('WP19-7 撤销后账本不再宣称该批次已应用', manualBridge.stageSnapshot().durationLedger, null);

const htmlForApplyWiring = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
ok('WP19-7 W9 mount 暴露 onApply 出口', /onApply:/.test(htmlForApplyWiring) && /noteHostTimingBatchApplied/.test(htmlForApplyWiring));
ok('WP19-7 W9 UI 应用成功后调用 onApply', /typeof onApply === 'function'/.test(uiSource));

if (!pendingLedgerSeen) {
  console.log('NOTE: 本夹具本次未停在 timing 待确认门（可能已由显式事务策略自动批准）；已验证应用后快照。');
}

// 8. WP19-6 浏览器矩阵暴露缺陷的离线合同：talk 自然承载无需确认、ripple 三类入账、
//    组窗延长按成员声明末端、coverage/schedule 合并入账、旧宏缺 dur 来源保留与告警。
const { mergeAdaptationDurationLedger } = await import(u('js/duration-ledger.mjs'));
const { describeTimelineCommand } = await import(u('lib/cli-timeline-describe.mjs'));

const case1Macro = '[场景]\ntype=plains\ntime=day\nduration=20\n\n[镜头]\n4: group group=A,B subjects=A,B dur=12 convergeId=g1\n\n[人物A]\nskin=A pos=-3,0,0\n4: talk dur=2\n\n[人物B]\nskin=B pos=3,0,0\n\n[字幕]\n4: A "长台词" dur=5.2\n';
const case1Host = createHeadlessCutPlayer();
case1Host.player.tailDuration = 20;
case1Host.player.importMacroLanguage(case1Macro);
const case1Plan = buildMacroPlaybackAutoPlan(case1Host.player, { convergeId: 'g1' });
eq('WP19-6 talk 自然承载计划为自动可应用', case1Plan.status, 'ready');
eq('WP19-6 talk 自然承载无待确认操作', case1Plan.durationLedger?.summary?.requiresConfirmationOperationCount, 0);
const case1TalkItem = case1Plan.durationLedger?.items?.find((item) => item.type === 'talk');
eq('WP19-6 talk 账本分类为写卡片时长', case1TalkItem?.mutationClass, 'own-duration-write');
eq('WP19-6 talk 账本角色为对白承载窗', case1TalkItem?.durationRole, 'dialogue-carrier-window');

const case3Macro = '[场景]\ntype=plains\ntime=day\nduration=28\n\n[镜头]\n3: cut shot=WIDE subject=A dur=3.2\n4: group group=A,B subjects=A,B dur=10 convergeId=g1\n6.2: cut shot=CLOSE_UP subject=B dur=8\n\n[人物A]\nskin=A pos=-3,0,0\n4: talk dur=2 convergeId=g1\n6.2: nod dur=1 convergeId=g1\n\n[人物B]\nskin=B pos=3,0,0\n4.5: nod dur=1 convergeId=g1\n\n[字幕]\n4: A "长台词" dur=5.2\n';
const case3Host = createHeadlessCutPlayer();
case3Host.player.tailDuration = 28;
case3Host.player.importMacroLanguage(case3Macro);
const case3Plan = buildMacroPlaybackAutoPlan(case3Host.player, { convergeId: 'g1' });
const case3Shift = case3Plan.operations?.find((op) => op.op === 'timing.shiftTimelineRange');
const case3Group = case3Shift?.args?.groupExtension;
eq('WP19-6 组窗延长从成员声明末端起算', case3Group?.fromEnd, 14);
eq('WP19-6 组窗延长目标末端只加真实增量', case3Group?.toEnd, 17.2);
eq('WP19-6 组窗延长后组时长不吞片尾', case3Group?.duration, 13.2);
eq('WP19-6 ripple 账本统计后移卡片数', case3Plan.durationLedger?.summary?.rippleShiftItemCount, 2);
eq('WP19-6 ripple 账本统计镜头延长', case3Plan.durationLedger?.summary?.cameraShotExtensionCount, 1);
eq('WP19-6 ripple 账本统计组窗延长', case3Plan.durationLedger?.summary?.groupWindowExtensionCount, 1);
ok('WP19-6 ripple 账本摘要展示三类影响',
  /联动后移 2/.test(formatDurationLedgerSummary(case3Plan.durationLedger))
  && /镜头延长 1/.test(formatDurationLedgerSummary(case3Plan.durationLedger))
  && /组窗延长 1/.test(formatDurationLedgerSummary(case3Plan.durationLedger)));

const mergedLedger = mergeAdaptationDurationLedger({
  ledger: null,
  host: {
    tracks: [{ id: 'A', nodes: [{ id: 'walk1', type: 'walk', time: 2, duration: 1.75 }] }],
    cameraTrack: { nodes: [{ id: 'cut1', type: 'cut', time: 4, duration: 5.2 }] },
  },
  coverageExecuted: [{ op: 'coverage.cutOnTurn', nodeId: 'cut1', idempotencyKey: 'cov-1', created: true }],
  scheduleWrites: [{ op: 'schedule.walk-create', nodeId: 'walk1', duration: 1.75 }],
});
eq('WP19-6 coverage 合并入账计数', mergedLedger?.summary?.coverageBoundaryWriteCount, 1);
eq('WP19-6 schedule 合并入账计数', mergedLedger?.summary?.scheduleWalkWriteCount, 1);
eq('WP19-6 coverage 相机账本角色', ledgerTarget(mergedLedger, 'cut1')?.durationRole, 'camera-coverage-boundary');
eq('WP19-6 schedule 走位账本操作', ledgerTarget(mergedLedger, 'walk1')?.plannedOperations?.[0]?.op, 'schedule.walk-create');
ok('WP19-6 合并账本摘要覆盖切镜/走位写入',
  /覆盖切镜 1/.test(formatDurationLedgerSummary(mergedLedger))
  && /走位写入 1/.test(formatDurationLedgerSummary(mergedLedger)));

// 9. WP19-7：coverage.insertReactionShot / coverage.retireCameraShot / schedule.walk-migrate 三类分支入账。
const reactionMacro = '[场景]\ntype=plains\ntime=day\nduration=20\n\n[镜头]\n1: group group=A,B subjects=A,B dur=10 convergeId=g1\n\n[人物A]\nskin=A pos=-3,0,0\n1: talk dur=1\n2.8: talk dur=2\n\n[人物B]\nskin=B pos=3,0,0\n1: talk dur=3\n\n[字幕]\n1: A "短句" dur=1\n2.8: B "回应" dur=1.5\n';
const reactionHost = createHeadlessCutPlayer();
reactionHost.player.tailDuration = 20;
reactionHost.player.importMacroLanguage(reactionMacro);
const reactionRun = runMacroPlaybackPipeline(reactionHost.player, {
  text: reactionMacro,
  defaults: { convergeId: 'g1' },
  stageOptions: { includeReactions: true },
  stages: ['coverage'],
  confirm: true,
  atomic: false,
});
eq('WP19-7 反应镜头流水线应用成功', reactionRun.ok, true);
const reactionCameras = reactionHost.player.cameraTrack.nodes
  .filter((node) => node.w9Coverage?.coverageKind === 'reaction');
eq('WP19-7 反应镜头写入恰好 1 个相机节点', reactionCameras.length, 1);
eq('WP19-7 反应镜头窗口 2s/0.8s', `${reactionCameras[0]?.time}/${reactionCameras[0]?.duration}`, '2/0.8');
eq('WP19-7 反应镜头账本统计覆盖写入 3 项（2 切点 + 1 反应）',
  reactionRun.durationLedger?.summary?.coverageBoundaryWriteCount, 3);
const reactionItem = ledgerTarget(reactionRun.durationLedger, reactionCameras[0]?.id);
eq('WP19-7 反应镜头账本 writer 为 coverage.insertReactionShot', reactionItem?.writer, 'coverage.insertReactionShot');
eq('WP19-7 反应镜头账本计划操作名一致', reactionItem?.plannedOperations?.[0]?.op, 'coverage.insertReactionShot');
eq('WP19-7 反应镜头账本标记为新建', reactionItem?.created, true);
eq('WP19-7 反应镜头账本保留自身时长 0.8s', reactionItem?.ownDuration, 0.8);

// 覆盖面板手动勾选反应候选：不经过流水线 confirmPending，也应按真实 W9 批次对账入账，撤销后清空。
const manualReactionHost = createHeadlessCutPlayer();
manualReactionHost.player.tailDuration = 20;
manualReactionHost.player.importMacroLanguage(reactionMacro);
const { buildCoverageAutoPlan } = await import(u('js/coverage-auto-orchestration.mjs'));
const { projectTimeline } = await import(u('js/interchange/timeline-projection.mjs'));
const manualReactionAuto = buildCoverageAutoPlan(manualReactionHost.player, projectTimeline(manualReactionHost.player), {
  convergeId: 'g1',
  includeReactions: true,
});
const manualReactionOp = manualReactionAuto.plan?.operations?.find((op) => op.op === 'coverage.insertReactionShot');
ok('WP19-7 W9 覆盖面板可得到反应镜头候选', Boolean(manualReactionOp?.idempotencyKey));
const manualReactionBatch = applyTimingBatch(manualReactionHost.player, [manualReactionOp], {});
eq('WP19-7 手动反应镜头 W9 批次写入成功', manualReactionBatch.ok, true);
const manualReactionBridge = createMacroApplyStageBridge(manualReactionHost.player, { atomic: true });
const manualReactionNote = manualReactionBridge.noteHostTimingBatchApplied({
  kind: 'w9-batch',
  batchKey: manualReactionBatch.batchKey,
  operationCount: manualReactionBatch.receipt?.operationCount,
  operationKeys: [manualReactionOp.idempotencyKey],
  operations: [manualReactionOp],
  result: manualReactionBatch,
});
eq('WP19-7 手动反应镜头对账被桥接器接受', manualReactionNote.handled, true);
eq('WP19-7 手动反应镜头对账阶段为 coverage', manualReactionNote.stage, 'coverage');
eq('WP19-7 手动反应镜头账本计数 1',
  manualReactionNote.durationLedger?.summary?.coverageBoundaryWriteCount, 1);
const manualReactionItem = ledgerTarget(manualReactionNote.durationLedger, manualReactionNote.durationLedger?.items?.[0]?.id);
eq('WP19-7 手动反应镜头账本 writer 为 coverage.insertReactionShot',
  manualReactionItem?.writer, 'coverage.insertReactionShot');
eq('WP19-7 手动反应镜头账本为已应用相位',
  manualReactionNote.durationLedger?.phase, 'applied');
const manualReactionUndo = undoTimingBatch(manualReactionHost.player);
eq('WP19-7 手动反应镜头 W9 批次撤销成功', manualReactionUndo.ok, true);
const manualReactionUndoNote = manualReactionBridge.noteHostUndo({
  kind: 'w9-batch',
  batchKey: manualReactionBatch.batchKey,
});
eq('WP19-7 手动覆盖批次撤销命中桥接记录', manualReactionUndoNote.handled, true);
eq('WP19-7 撤销后手动覆盖账本清空',
  manualReactionBridge.stageSnapshot().durationLedger, null);

const retireMacro = '[场景]\ntype=plains\ntime=day\nduration=20\n\n[镜头]\n4: group group=A,B subjects=A,B dur=10 convergeId=g1\n\n[人物A]\nskin=A pos=-3,0,0\n4: talk dur=5.2\n\n[人物B]\nskin=B pos=3,0,0\n4.5: nod dur=1\n\n[字幕]\n4: A "长台词" dur=5.2\n';
const retireHost = createHeadlessCutPlayer();
retireHost.player.tailDuration = 20;
retireHost.player.importMacroLanguage(retireMacro);
const retireRun1 = runMacroPlaybackPipeline(retireHost.player, {
  text: retireMacro,
  defaults: { convergeId: 'g1' },
  stages: ['coverage'],
  confirm: true,
  atomic: false,
});
const oldCoverageCam = retireHost.player.cameraTrack.nodes.find((node) => node.w9CoverageKey?.startsWith('w9cov:'));
eq('WP19-7 准备：初始覆盖切点 1 个', retireHost.player.cameraTrack.nodes.filter((node) => node.w9CoverageKey?.startsWith('w9cov:')).length, 1);
retireHost.player.subtitles[0].time = 5;
const retireText2 = retireHost.player.exportMacroLanguage();
const retireRun2 = runMacroPlaybackPipeline(retireHost.player, {
  text: retireText2,
  defaults: { convergeId: 'g1' },
  stages: ['coverage'],
  confirm: true,
  atomic: false,
});
eq('WP19-7 字幕移位后覆盖对账应用成功', retireRun2.ok, true);
const remainingCoverage = retireHost.player.cameraTrack.nodes.filter((node) => node.w9CoverageKey?.startsWith('w9cov:'));
eq('WP19-7 旧切点下线、只剩新切点 1 个', remainingCoverage.length, 1);
eq('WP19-7 新切点落到 5s', remainingCoverage[0]?.time, 5);
eq('WP19-7 旧切点已从相机轨移除',
  retireHost.player.cameraTrack.nodes.some((node) => node.id === oldCoverageCam?.id), false);
const retiredItem = ledgerTarget(retireRun2.durationLedger, oldCoverageCam?.id);
eq('WP19-7 下线镜头保留在账本且 writer 为 coverage.retireCameraShot',
  retiredItem?.writer, 'coverage.retireCameraShot');
eq('WP19-7 下线镜头保留执行前起点 4s', retiredItem?.start, 4);
eq('WP19-7 下线镜头保留执行前时长 10s', retiredItem?.ownDuration, 10);
eq('WP19-7 下线镜头不标记为新建', retiredItem?.created, false);
eq('WP19-7 下线镜头账本计划操作名一致',
  retiredItem?.plannedOperations?.[0]?.op, 'coverage.retireCameraShot');
eq('WP19-7 对账后账本含 1 个新切点 + 1 个下线镜头', retireRun2.durationLedger?.summary?.coverageBoundaryWriteCount, 2);
ok('WP19-7 retireRun1 已记录初始切点写入',
  retireRun1.durationLedger?.summary?.coverageBoundaryWriteCount === 1);

// WP19-7 浏览器同类路径：不传 convergeId，自动多对白窗 scope；字幕整体后移导致 scopeId 变化时，
// 旧 scope 的 w9cov 镜头也应被自动 retire 并保留执行前快照。
const multiRetireHost = createHeadlessCutPlayer();
multiRetireHost.player.tailDuration = 20;
multiRetireHost.player.importMacroLanguage(retireMacro);
const multiRetireRun1 = runMacroPlaybackPipeline(multiRetireHost.player, {
  text: retireMacro,
  defaults: {},
  stages: ['coverage'],
  confirm: true,
  atomic: false,
});
const multiOldCam = multiRetireHost.player.cameraTrack.nodes.find((node) => node.w9CoverageKey?.startsWith('w9cov:'));
eq('WP19-7 多对白窗准备：首次生成自动 scope 切点',
  `${Boolean(multiOldCam?.id)}/${String(multiOldCam?.w9CoverageScopeId || '').startsWith('dlg:')}`, 'true/true');
multiRetireHost.player.subtitles[0].time = 5;
const multiRetireText2 = multiRetireHost.player.exportMacroLanguage();
const multiRetireRun2 = runMacroPlaybackPipeline(multiRetireHost.player, {
  text: multiRetireText2,
  defaults: {},
  stages: ['coverage'],
  confirm: true,
  atomic: false,
});
eq('WP19-7 多对白窗字幕后移覆盖重规划成功', multiRetireRun2.ok, true);
const multiRemaining = multiRetireHost.player.cameraTrack.nodes.filter((node) => node.w9CoverageKey?.startsWith('w9cov:'));
eq('WP19-7 多对白窗旧 scope 切点被下线，只剩新切点 1 个', multiRemaining.length, 1);
eq('WP19-7 多对白窗新切点落到 5s', multiRemaining[0]?.time, 5);
eq('WP19-7 多对白窗旧切点已从相机轨移除',
  multiRetireHost.player.cameraTrack.nodes.some((node) => node.id === multiOldCam?.id), false);
const multiRetiredItem = ledgerTarget(multiRetireRun2.durationLedger, multiOldCam?.id);
eq('WP19-7 多对白窗旧切点保留在账本且 writer 为 coverage.retireCameraShot',
  multiRetiredItem?.writer, 'coverage.retireCameraShot');
eq('WP19-7 多对白窗旧切点保留执行前起点 4s', multiRetiredItem?.start, 4);
eq('WP19-7 多对白窗旧切点保留执行前实际时长 5.2s', multiRetiredItem?.ownDuration, 5.2);
eq('WP19-7 多对白窗旧切点账本不标记为新建', multiRetiredItem?.created, false);
eq('WP19-7 多对白窗对账后账本含新切点 + 下线镜头 2 项',
  multiRetireRun2.durationLedger?.summary?.coverageBoundaryWriteCount, 2);
ok('WP19-7 多对白窗首次运行记录初始切点',
  multiRetireRun1.durationLedger?.summary?.coverageBoundaryWriteCount === 1);

const walkMacro = retireMacro;
const walkHost = createHeadlessCutPlayer();
walkHost.player.tailDuration = 20;
walkHost.player.importMacroLanguage(walkMacro);
const walkRun1 = runMacroPlaybackPipeline(walkHost.player, {
  text: walkMacro,
  defaults: { convergeId: 'g1', moverId: 'A' },
  stages: ['schedule'],
  confirm: true,
  atomic: false,
});
const walksAfter1 = walkHost.player.tracks.flatMap((track) => track.nodes).filter((node) => node.type === 'walk');
eq('WP19-7 首次调度新建走位 1 个', walksAfter1.length, 1);
eq('WP19-7 首次走位账本操作名 schedule.walk-create',
  ledgerTarget(walkRun1.durationLedger, walksAfter1[0]?.id)?.plannedOperations?.[0]?.op,
  'schedule.walk-create');
eq('WP19-7 首次走位账本标记为新建',
  ledgerTarget(walkRun1.durationLedger, walksAfter1[0]?.id)?.created, true);
const walkRun2 = runMacroPlaybackPipeline(walkHost.player, {
  text: walkMacro,
  defaults: { convergeId: 'g1' },
  stages: ['schedule'],
  confirm: true,
  atomic: false,
});
const walksAfter2 = walkHost.player.tracks.flatMap((track) => track.nodes).filter((node) => node.type === 'walk');
eq('WP19-7 二次调度走位幂等替换成功', walkRun2.ok, true);
eq('WP19-7 二次调度后仍只有同一走位节点', walksAfter2.length === 1 && walksAfter2[0]?.id === walksAfter1[0]?.id, true);
eq('WP19-7 迁移后走位仍为 2s 起、1.75s 长',
  `${walksAfter2[0]?.time}/${walksAfter2[0]?.duration}`, '2/1.75');
const migratedWalkItem = ledgerTarget(walkRun2.durationLedger, walksAfter2[0]?.id);
eq('WP19-7 迁移走位账本操作名 schedule.walk-migrate',
  migratedWalkItem?.writer, 'schedule.walk-migrate');
eq('WP19-7 迁移走位账本计划操作名一致',
  migratedWalkItem?.plannedOperations?.[0]?.op, 'schedule.walk-migrate');
eq('WP19-7 迁移走位账本不标记为新建', migratedWalkItem?.created, false);
eq('WP19-7 迁移走位账本保留自身时长 1.75s', migratedWalkItem?.ownDuration, 1.75);
eq('WP19-7 迁移走位账本计数仍为 1', walkRun2.durationLedger?.summary?.scheduleWalkWriteCount, 1);

const legacyProjectText = fs.readFileSync(
  path.join(ROOT, 'docs/w11-evidence/fixtures/wp19-6-case6-legacy.voxel.json'),
  'utf8',
);
const legacyDescribe = describeTimelineCommand(legacyProjectText);
const legacyNod = legacyDescribe.result?.tracks
  ?.flatMap((track) => track.nodes || [])
  .find((item) => item.name === 'nod');
eq('WP19-6 旧宏 describe 标出兼容默认来源', legacyNod?.effective?.durationSource, 'implicit-compiler-default');
eq('WP19-6 旧宏 describe 不把兜底 2s 当显式有效时长', legacyNod?.effective?.duration, null);
ok('WP19-6 旧宏 describe 给出 compiler-default 告警',
  Array.isArray(legacyDescribe.result?.warnings)
  && legacyDescribe.result.warnings.some((warning) => warning.code === 'action-duration-uses-compiler-default'));

console.log(`P-w19-5-ledger-entrypoints: ${passed} assertions passed`);
