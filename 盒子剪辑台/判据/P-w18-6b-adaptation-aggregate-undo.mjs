/**
 * P-w18-6b-adaptation-aggregate-undo.mjs
 * WP18-6b：播放态一次自动适配的聚合撤销/重做边界。
 *
 * 合同：
 * 1. timing/coverage/schedule 可以作为同一次 pipeline 成功结果整组恢复；
 * 2. 聚合撤销使用运行开始/结束检查点，而不是让无参 W9 undo 跳栈；
 * 3. 自动适配后若发生外部编辑或单阶段撤销，聚合撤销必须拒绝覆盖新状态；
 * 4. 普通 W9 LIFO 撤销仍先撤销后提交的 coverage 批次，CLI/域级 timing 合同不被聚合栈替代。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const u = (p) => pathToFileURL(path.join(ROOT, p)).href;

let passed = 0;
let failed = 0;
function ok(label, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const { createHeadlessCutPlayer } = await import(u('lib/headless-cut-player.mjs'));
const { createMacroApplyStageBridge } = await import(u('js/macro-apply-stage-bridge.mjs'));
const {
  getW9BatchHistory,
  undoTimingBatch,
} = await import(u('js/timing-batch-transaction.mjs'));
const { runDerivedInvalidation } = await import(u('js/derived-invalidation-runtime.mjs'));

function makeProjectDocument() {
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
  const group = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 12 }, 4);
  group.convergeId = 'g1';
  player.subtitles = [{ id: 's1', time: 4, duration: 5.2, speaker: 'A', text: '长台词' }];
  return player.exportProjectDocument({ name: 'wp18-6b-fixture' });
}

function makeHost() {
  const projectText = JSON.stringify(makeProjectDocument(), null, 2);
  const { player, imported } = createHeadlessCutPlayer(projectText);
  if (!imported?.ok) throw new Error(`fixture reimport failed: ${imported?.error}`);
  return { player, macroText: player.exportMacroLanguage() };
}

function actionDuration(player) {
  const node = (player.tracks || []).flatMap((track) => track.nodes || []).find((item) => item.type === 'combo');
  return node ? Number(node.duration) : null;
}

function walkCount(player) {
  return (player.tracks || [])
    .flatMap((track) => track.nodes || [])
    .filter((node) => node.type === 'walk').length;
}

function cameraCount(player) {
  return Array.isArray(player.cameraTrack?.nodes) ? player.cameraTrack.nodes.length : 0;
}

function coverageBatchKeys(player) {
  return getW9BatchHistory(player).undoStack
    .map((command) => String(command?.batchKey || command?.receipt?.batchKey || ''))
    .filter((key) => key.startsWith('batch:w9cov:'));
}

function runPipelineToEnd(player, macroText) {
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
  let guard = 0;
  while (result?.needsConfirm === true && guard < 8) {
    result = bridge.confirmPending(macroText, {
      allowRipple: true,
      allowConfirmation: true,
      allowCoverageRipple: true,
      includeReactions: true,
      allowOverwriteManual: true,
    });
    guard += 1;
  }
  return { bridge, result };
}

// A. 聚合 undo/redo 恢复 timing、coverage 与 schedule。
{
  const { player, macroText } = makeHost();
  const durationBefore = actionDuration(player);
  const walksBefore = walkCount(player);
  const camerasBefore = cameraCount(player);

  const { bridge, result } = runPipelineToEnd(player, macroText);
  const modes = Object.fromEntries((result.stages || []).map((stage) => [stage.stage, stage.mode]));
  const durationApplied = actionDuration(player);
  const walksApplied = walkCount(player);
  const camerasApplied = cameraCount(player);
  const coverageKeys = coverageBatchKeys(player);
  const snapshotApplied = bridge.stageSnapshot();

  ok('A1 夹具确实产生 timing/schedule 写入，并保留 coverage 阶段结果',
    result?.ok === true && result.mode === 'completed'
    && durationBefore === 4 && Math.abs(durationApplied - 5.2) < 1e-6
    && walksBefore === 0 && walksApplied === 1
    && ['applied', 'no-change', 'skipped'].includes(modes.coverage),
    JSON.stringify({
      ok: result?.ok,
      mode: result?.mode,
      stages: (result.stages || []).map((s) => [s.stage, s.mode, s.code]),
      durationApplied,
      walksApplied,
      camerasBefore,
      camerasApplied,
    }));

  ok('A2 成功流水线登记一个聚合适配事务，而不是只留下零散 W9 栈',
    Boolean(result.adaptation?.id)
    && Array.isArray(result.adaptation.appliedStages)
    && result.adaptation.appliedStages.includes('timing')
    && result.adaptation.appliedStages.includes('schedule')
    && bridge.adaptationStatus().undoDepth === 1
    && snapshotApplied.adaptation.canUndo === true,
    JSON.stringify(result.adaptation || null));

  const undo = bridge.undoLastAdaptation();
  const snapshotUndone = bridge.stageSnapshot();
  const timingRecord = snapshotUndone.stages.find((stage) => stage.stage === 'timing');
  const scheduleRecord = snapshotUndone.stages.find((stage) => stage.stage === 'schedule');

  ok('A3 聚合撤销一次性恢复时长、走位、相机和阶段投影',
    undo?.ok === true && undo.undone === true
    && actionDuration(player) === 4
    && walkCount(player) === 0
    && cameraCount(player) === camerasBefore
    && snapshotUndone.appliedStages.length === 0
    && timingRecord?.aggregateUndone === true
    && scheduleRecord?.aggregateUndone === true
    && /整组撤销/.test(snapshotUndone.statusText || ''),
    JSON.stringify({
      undo,
      duration: actionDuration(player),
      walks: walkCount(player),
      cameras: cameraCount(player),
      appliedStages: snapshotUndone.appliedStages,
      status: snapshotUndone.statusText,
    }));

  const redo = bridge.redoLastAdaptation();
  const snapshotRedone = bridge.stageSnapshot();

  ok('A4 聚合重做恢复同一批自动适配结果，并清除 aggregateUndone 标记',
    redo?.ok === true && redo.redone === true
    && Math.abs(actionDuration(player) - 5.2) < 1e-6
    && walkCount(player) === 1
    && cameraCount(player) === camerasApplied
    && snapshotRedone.appliedStages.includes('timing')
    && snapshotRedone.appliedStages.includes('schedule')
    && snapshotRedone.stages.every((stage) => stage.aggregateUndone !== true),
    JSON.stringify({
      redo,
      duration: actionDuration(player),
      walks: walkCount(player),
      cameras: cameraCount(player),
      appliedStages: snapshotRedone.appliedStages,
    }));

  // 外部改动后不能用旧检查点覆盖。
  const actionNode = (player.tracks || []).flatMap((track) => track.nodes || []).find((item) => item.type === 'combo');
  actionNode.duration = 9.9;
  const conflict = bridge.undoLastAdaptation();

  ok('A5 聚合后发生外部编辑时拒绝整组回滚，避免覆盖用户新状态',
    conflict?.ok === false && conflict.code === 'adaptation-state-changed'
    && Math.abs(actionDuration(player) - 9.9) < 1e-6
    && bridge.adaptationStatus().undoDepth === 1,
    JSON.stringify(conflict));
}

// D. 浏览器接线回归：应用后规范化宏文本回写、聚合恢复后的派生刷新都不能破坏 undo/redo。
{
  const { player, macroText } = makeHost();
  const camerasBefore = cameraCount(player);
  const { bridge } = runPipelineToEnd(player, macroText);

  // cut-player 在阶段写入后会 refreshMacroEditor()，再把“已写入时长”的宏文本同步回桥接器。
  const normalizedAfterApply = player.exportMacroLanguage();
  bridge.syncPipelineText(normalizedAfterApply);

  const undo = bridge.undoLastAdaptation();
  const snapshotUndone = bridge.stageSnapshot();
  const timingRecord = snapshotUndone.stages.find((stage) => stage.stage === 'timing');
  const coverageRecord = snapshotUndone.stages.find((stage) => stage.stage === 'coverage');

  ok('D1 应用后宏文本被规范化回写时，聚合撤销仍标记同一批阶段记录',
    undo?.ok === true
    && actionDuration(player) === 4
    && cameraCount(player) === camerasBefore
    && snapshotUndone.appliedStages.length === 0
    && timingRecord?.aggregateUndone === true
    && (coverageRecord?.aggregateUndone === true || coverageRecord?.applied === false),
    JSON.stringify({
      undoCode: undo?.code || null,
      duration: actionDuration(player),
      cameras: cameraCount(player),
      appliedStages: snapshotUndone.appliedStages,
      aggregateFlags: snapshotUndone.stages.map((stage) => [stage.stage, stage.aggregateUndone, stage.applied]),
    }));

  // 聚合检查点已恢复全部派生历史；UI 只能清缓存/刷新读模型，不能让通用 runtime 再写 coverage。
  const cacheRefresh = runDerivedInvalidation(player, {
    trigger: 'adaptation-undo',
    globalScope: true,
  }, {
    autoRecompute: false,
  });
  const redo = bridge.redoLastAdaptation();

  ok('D2 聚合撤销后的缓存型派生刷新不会重放 coverage，聚合重做仍成功',
    cacheRefresh?.ok === true
    && cacheRefresh?.summary?.writes === 0
    && redo?.ok === true
    && redo?.redone === true
    && Math.abs(actionDuration(player) - 5.2) < 1e-6,
    JSON.stringify({
      cacheCode: cacheRefresh?.code || null,
      writes: cacheRefresh?.summary?.writes ?? null,
      redoCode: redo?.code || null,
      duration: actionDuration(player),
      cameras: cameraCount(player),
    }));
}

// B. 无参 W9 undo 仍遵守 LIFO：若 coverage 后提交，先撤销 coverage，不跳栈。
{
  const { player, macroText } = makeHost();
  const { result } = runPipelineToEnd(player, macroText);
  const coverageKeys = coverageBatchKeys(player);
  const history = getW9BatchHistory(player);
  const topKey = String(history.undoStack[history.undoStack.length - 1]?.batchKey || '');
  const undo = undoTimingBatch(player);

  if (coverageKeys.length) {
    ok('B1 coverage 作为独立 W9 批次位于栈顶时，通用 timing undo 先撤销 coverage（不静默跳栈）',
      result?.ok === true
      && topKey.startsWith('batch:w9cov:')
      && undo?.ok === true
      && String(undo.batchKey || '').includes('w9cov:')
      && Math.abs(actionDuration(player) - 5.2) < 1e-6,
      JSON.stringify({ topKey, undone: undo?.batchKey, duration: actionDuration(player), coverageKeys }));
  } else {
    // 若该夹具在某些角色绑定策略下没有 coverage 写入，至少锁定 timing 域 LIFO 不被聚合模块改变。
    ok('B1 无 coverage 批次时通用 W9 undo 撤销 timing 批次',
      result?.ok === true && undo?.ok === true && Math.abs(actionDuration(player) - 4) < 1e-6,
      JSON.stringify({ topKey, undone: undo?.batchKey, duration: actionDuration(player) }));
  }
}

// C. 操作端保留显式入口，且不替换 W9 单批次 LIFO 撤销。
{
  const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  const w9Ui = fs.readFileSync(path.join(ROOT, 'js/w9-timing-ui.mjs'), 'utf8');
  ok('C1 播放器提供“整组撤销/重做适配”按钮并接到桥接器聚合 API',
    html.includes('id="w9AdaptationUndoBtn"')
    && html.includes('id="w9AdaptationRedoBtn"')
    && html.includes('bridge.undoLastAdaptation()')
    && html.includes('bridge.redoLastAdaptation()')
    && html.includes('adaptation-state-changed'),
    'cut-player.html 缺少 WP18-6b 聚合撤销接线');

  ok('C2 W9 面板“撤销本次”仍调用域级 undoTimingBatch，不做跳栈特判',
    /function undo\([\s\S]*?undoTimingBatch\(h\)/.test(w9Ui)
    && !/undoTimingBatch\([^)]*\{[^}]*skipCoverage/.test(w9Ui),
    'w9-timing-ui.mjs 的 LIFO 域撤销合同被破坏');

  const undoRuntimeSnippet = html.slice(html.indexOf("trigger: 'adaptation-undo'") - 180, html.indexOf("trigger: 'adaptation-undo'") + 220);
  const redoRuntimeSnippet = html.slice(html.indexOf("trigger: 'adaptation-redo'") - 180, html.indexOf("trigger: 'adaptation-redo'") + 220);
  ok('C3 聚合撤销/重做后的派生运行时只刷新缓存，不自动重放 coverage/schedule',
    /autoRecompute:\s*false/.test(undoRuntimeSnippet)
    && /autoRecompute:\s*false/.test(redoRuntimeSnippet),
    'cut-player.html 聚合 undo/redo 后仍允许通用派生 runtime 自动回写');
}

console.log(`\nP-w18-6b: ${passed} passed / ${failed} failed`);
if (failed) process.exit(1);
