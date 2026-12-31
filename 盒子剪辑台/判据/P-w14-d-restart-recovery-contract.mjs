#!/usr/bin/env node
/**
 * P-w14-d-restart-recovery-contract.mjs — WP14-D 跨阶段事务持久化与跨进程恢复语义
 *
 * 契约不是“重启后还能整组回滚”，而是三层明确边界：
 *   1) 单进程内：stage-transaction-checkpoint 捕获/恢复时间线 + W9 历史 + W8 调度历史 +
 *      W10 配对历史 + W11 命令账本；宏流水线 atomic 失败整组回滚，但检查点在宏文本重建之后。
 *   2) 跨进程/重启：只有实体级可 JSON 化的聚合历史能恢复（W9 timing batch delta、
 *      W10 combat entity delta）；W8 调度历史是内存 TimelineTransaction 栈，不持久化，重开后
 *      schedule.undo 明确返回 no-transaction；跨进程撤销按聚合独立，不提供跨聚合整组回滚。
 *   3) 写入门：CLI 只有全阶段成功才导出/写盘；失败不留下半写输出。
 *
 * 验证：
 *   A. 静态边界 4：检查点字段/无 node/DOM；sidecar 仅持久化 w9Batch+w10Combat；宏应用先于检查点；
 *      CLI 成功才写盘。
 *   B. 单进程整组回滚 4：atomic 失败恢复时间线与全部聚合历史；成功流水线同进程 schedule/timing 可撤销。
 *   C. 跨进程恢复 8：CLI pipeline 输出持久化 w9Batch；CLI timing undo/redo 跨进程有效且 schedule 不回滚；
 *      serve 重开后 schedule.undo 明确 no-transaction；serve timing.undo 可用；W10 journal 跨进程 undo/redo；
 *      重开后 status 可诊断两类历史深度。
 *
 * requires: none
 * sideEffect: none（临时目录读写后清理）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const u = (relative) => pathToFileURL(path.join(ROOT, relative)).href;

const { createHeadlessCutPlayer } = await import(u('lib/headless-cut-player.mjs'));
const combatMutations = await import(u('lib/cli-combat-mutations.mjs'));
const { getCombatState } = await import(u('js/combat-pair-service.mjs'));
const {
  runMacroPlaybackPipeline,
  MACRO_APPLY_PIPELINE_STAGES,
} = await import(u('js/macro-playback-pipeline-service.mjs'));
const {
  getTimingBatchHistory,
  undoTimingBatch,
} = await import(u('js/timing-batch-transaction.mjs'));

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

function makePipelineProjectDocument() {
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
  return player.exportProjectDocument({ name: 'wp14d-fixture' });
}

function makePipelineHost() {
  const documentObject = makePipelineProjectDocument();
  const projectText = JSON.stringify(documentObject, null, 2);
  const { player, imported } = createHeadlessCutPlayer(projectText);
  if (!imported?.ok) throw new Error(`fixture reimport failed: ${imported?.error}`);
  return { player, projectText, macroText: player.exportMacroLanguage() };
}

function makeStaleW10Host() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 20;
  player.addTrack('A', [-3, 0, 0]);
  player.addTrack('B', [3, 0, 0]);
  const pair = combatMutations.createCombatPairForHost(player, {
    attackTrackId: 'A', defenseTrackId: 'B', attackType: 'thrust_step', defenseType: 'parry_kick',
    attackTime: 4, contactAt: 7.2, attackDuration: 5, defenseDuration: 8,
  });
  const attack = player.tracks.find((track) => track.id === 'A').nodes.find((node) => node.id === pair.attackNodeId);
  attack.convergeId = 'g1';
  player.cameraTrack = { nodes: [{ id: 'g1', type: 'group', group: 'A,B', subjects: 'A,B', time: 4, duration: 12, convergeId: 'g1' }] };
  const baked = combatMutations.bakeCombatEdgeForHost(player, { edgeId: pair.edgeId });
  attack.duration += 0.8;
  return { player, pair, bakedOk: baked?.ok === true };
}

function actionDuration(player, nodeId) {
  for (const track of player.tracks || []) {
    const node = (track.nodes || []).find((item) => item.id === nodeId);
    if (node) return node.duration;
  }
  return null;
}

function findActionDuration(player) {
  const node = (player.tracks || []).flatMap((track) => track.nodes || []).find((item) => item.type === 'combo');
  return Number(node?.duration);
}

function walkCount(player) {
  return (player.tracks || []).flatMap((track) => track.nodes || []).filter((node) => node.type === 'walk').length;
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

function runCli(args, input) {
  return spawnSync(process.execPath, ['cli.mjs', ...args], {
    cwd: ROOT, encoding: 'utf8', timeout: 30000, ...(input !== undefined ? { input } : {}),
  });
}

function runServe(lines) {
  const serveArgs = [path.basename('cli.mjs')];
  serveArgs.push('project', 'serve');
  const run = spawnSync(process.execPath, serveArgs, {
    cwd: ROOT, encoding: 'utf8', input: `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`, timeout: 30000,
  });
  const responses = (run.stdout || '').split(/\r?\n/).filter((line) => line.trim()).map((line) => parseJson(line)).filter(Boolean);
  return { run, responses };
}

console.log('A. 静态契约边界');
{
  const checkpointSrc = fs.readFileSync(path.join(ROOT, 'js/stage-transaction-checkpoint.mjs'), 'utf8');
  const checkpointCode = checkpointSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok('A1 检查点覆盖时间线/W9/W8/W10/W11 且浏览器安全，声明非 2PC/内存边界',
    /captureTimelineState/.test(checkpointCode)
    && /restoreTimelineState/.test(checkpointCode)
    && /serializeTimingBatchHistory/.test(checkpointCode)
    && /_scheduleHistory/.test(checkpointCode)
    && /_w10PairHistory/.test(checkpointCode)
    && /serializeCommandJournal/.test(checkpointCode)
    && !/from\s+['"]node:/.test(checkpointCode)
    && !/\bdocument\./.test(checkpointCode)
    && /不是两阶段提交/.test(checkpointSrc)
    && /只覆盖本进程内存宿主/.test(checkpointSrc));

  const documentSrc = fs.readFileSync(path.join(ROOT, 'js/interchange/project-document.mjs'), 'utf8');
  const w9Persist = /w9BatchJournal/.test(documentSrc) && /aggregates:\s*\{[\s\S]*?w9Batch:\s*w9BatchJournal/.test(documentSrc);
  const w10Persist = /sidecar\.w11CommandJournal/.test(documentSrc) && /hydrateCommandJournal\(sidecar\.w11CommandJournal\)/.test(documentSrc);
  ok('A2 sidecar 只持久化实体级 w9Batch / w11CommandJournal（含 w10Combat），不持久化 W8 调度历史',
    w9Persist && w10Persist
    && !/_scheduleHistory|scheduleHistory|w8Schedule/.test(documentSrc));

  const macroCliSrc = fs.readFileSync(path.join(ROOT, 'lib/cli-project-macro.mjs'), 'utf8');
  const applyIndex = macroCliSrc.indexOf('const applied = host.applyMacroTextPreservingScheduling');
  const pipelineIndex = macroCliSrc.indexOf('const pipeline = runMacroPlaybackPipeline');
  const bridgeSrc = fs.readFileSync(path.join(ROOT, 'js/macro-apply-stage-bridge.mjs'), 'utf8');
  ok('A3 宏文本重建先于流水线检查点：宏导入失败不进入检查点，回滚不覆盖宏文本重建本身',
    applyIndex >= 0 && pipelineIndex > applyIndex
    && /宏文本已写入 host 之后调用/.test(bridgeSrc)
    && /session\.createCheckpoint\(\)/.test(bridgeSrc));

  const cliSrc = fs.readFileSync(path.join(ROOT, 'cli.mjs'), 'utf8');
  const macroMainSlice = cliSrc.slice(cliSrc.indexOf('function macroReapplyMain'), cliSrc.indexOf('function emitCombatMutationWrite'));
  ok('A4 CLI 宏重应用只有成功且存在 documentText 才写盘，失败不留半写输出',
    /if \(res\.code !== 0 \|\| !res\.result\?\.documentText\)/.test(macroMainSlice)
    && macroMainSlice.indexOf("if (res.code !== 0") < macroMainSlice.indexOf("writeOut(values['-o']")
    && macroMainSlice.indexOf("if (res.code !== 0") < macroMainSlice.indexOf('writeOut(projectPath'));
}

console.log('B. 单进程整组回滚与聚合历史');
{
  const failHost = makeStaleW10Host();
  failHost.player.subtitles = [{ id: 's1', time: 4, duration: 5.2, speaker: 'A', text: '长台词' }];
  const before = {
    duration: actionDuration(failHost.player, failHost.pair.attackNodeId),
    walk: walkCount(failHost.player),
    w9: getTimingBatchHistory(failHost.player),
    schedule: failHost.player.getScheduleHistory(),
    pairHistory: Array.isArray(failHost.player._w10PairHistory) ? failHost.player._w10PairHistory.length : 0,
    w10Journal: failHost.player._w11CommandJournal?.depth('w10Combat') || { undo: 0, redo: 0 },
  };
  const failedRun = runMacroPlaybackPipeline(failHost.player, {
    text: 'rollback-text',
    convergeId: 'g1',
    moverId: 'A',
    targetId: 'B',
    atomic: true,
    confirm: true,
    // 本用例只验证 W10 失败时 timing/schedule 已写阶段的原子回滚；
    // WP16-B 后单说话人夹具可合法补集绑定 coverage；本用例限定验证 W10 失败回滚链路。
    stages: MACRO_APPLY_PIPELINE_STAGES.filter((stage) => stage !== 'coverage'),
    allowW10Repair: true,
    w10Repair: () => ({ ok: false, code: 'repair-boom', message: 'boom' }),
  });
  const after = {
    duration: actionDuration(failHost.player, failHost.pair.attackNodeId),
    walk: walkCount(failHost.player),
    w9: getTimingBatchHistory(failHost.player),
    schedule: failHost.player.getScheduleHistory(),
    pairHistory: Array.isArray(failHost.player._w10PairHistory) ? failHost.player._w10PairHistory.length : 0,
    w10Journal: failHost.player._w11CommandJournal?.depth('w10Combat') || { undo: 0, redo: 0 },
  };
  ok('B1 atomic 失败整组回滚：时间线动作时长/走位恢复到宏重建后的起点（有已写阶段被撤销）',
    failedRun.ok === false && failedRun.code === 'repair-boom'
    && failedRun.rolledBack === true && failedRun.rolledBackStages.length >= 1
    && failedRun.appliedAny === false && failedRun.appliedStages.length === 0
    && failedRun.atomicCheckpointAvailable === true
    && Math.abs(after.duration - before.duration) < 1e-6 && after.walk === before.walk,
    JSON.stringify({ failed: failedRun.rolledBack, stages: failedRun.rolledBackStages, before, after }));

  ok('B2 atomic 回滚同时恢复 W9 批次历史、W8 调度历史、W10 配对历史与 W11 账本深度',
    JSON.stringify(after.w9) === JSON.stringify(before.w9)
    && JSON.stringify(after.schedule) === JSON.stringify(before.schedule)
    && after.pairHistory === before.pairHistory
    && JSON.stringify(after.w10Journal) === JSON.stringify(before.w10Journal),
    JSON.stringify({ before, after }));

  const okHost = makePipelineHost();
  const okRun = runMacroPlaybackPipeline(okHost.player, {
    text: okHost.macroText,
    convergeId: 'g1',
    moverId: 'A',
    targetId: 'B',
    atomic: true,
    confirm: true,
    // WP18-6：本用例验证 timing delta 与 W8 调度分栈；coverage 独立批次由 WP18-3/WP18-6 聚合撤销合同覆盖。
    stages: MACRO_APPLY_PIPELINE_STAGES.filter((stage) => stage !== 'coverage'),
  });
  const scheduleBeforeUndo = okHost.player.getScheduleHistory();
  const w9BeforeUndo = getTimingBatchHistory(okHost.player);
  const scheduleUndo = okHost.player.undoScheduleTransaction();
  const afterScheduleUndoWalk = walkCount(okHost.player);
  const timingUndo = undoTimingBatch(okHost.player);
  const afterTimingUndoDuration = findActionDuration(okHost.player);
  ok('B3 成功流水线在同进程内保留 W9/W8 两套可撤销历史：可分别调度撤销与时长撤销',
    okRun.ok === true && okRun.appliedStages.includes('timing') && okRun.appliedStages.includes('schedule')
    && scheduleBeforeUndo.undo >= 1 && w9BeforeUndo.undo >= 1
    && scheduleUndo?.ok === true && afterScheduleUndoWalk === 0
    && timingUndo?.ok === true && Math.abs(afterTimingUndoDuration - 4) < 1e-6,
    JSON.stringify({ okRun: okRun.stages?.map((s) => [s.stage, s.mode]), scheduleBeforeUndo, w9BeforeUndo, scheduleUndo, afterScheduleUndoWalk, timingUndo, afterTimingUndoDuration }));

  const memHost = makePipelineHost();
  runMacroPlaybackPipeline(memHost.player, {
    text: memHost.macroText,
    convergeId: 'g1',
    moverId: 'A',
    targetId: 'B',
    atomic: true,
    confirm: true,
    stages: MACRO_APPLY_PIPELINE_STAGES.filter((stage) => stage !== 'coverage'),
  });
  const topTx = memHost.player._scheduleHistory?.undoStack?.[0];
  ok('B4 W8 调度历史栈元素是带方法的 live TimelineTransaction（内存对象，不可直接 JSON 持久化）',
    Boolean(topTx) && typeof topTx.undo === 'function' && typeof topTx.redo === 'function'
    && typeof topTx.snapshotBefore === 'object' && typeof topTx.snapshotAfter === 'object',
    JSON.stringify({ hasTop: Boolean(topTx), undo: typeof topTx?.undo }));
}

console.log('C. 跨进程 / 重启后的恢复语义');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp14d-'));
try {
  const fixture = makePipelineHost();
  const projectPath = path.join(tmpDir, 'project.voxel.json');
  const macroPath = path.join(tmpDir, 'project.macro');
  const outPath = path.join(tmpDir, 'pipeline.voxel.json');
  const undonePath = path.join(tmpDir, 'timing-undone.voxel.json');
  const redonePath = path.join(tmpDir, 'timing-redone.voxel.json');
  fs.writeFileSync(projectPath, fixture.projectText, 'utf8');
  fs.writeFileSync(macroPath, fixture.macroText, 'utf8');

  const pipelineProc = runCli(['project', 'reapply-macro', projectPath, macroPath, '-o', outPath, '--json', '--pipeline', '--confirm', '--group', 'g1', '--mover', 'A', '--target', 'B', '--stages', 'timing,schedule,w10-refresh']);
  const pipelineJson = parseJson(pipelineProc.stdout);
  const outText = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : null;
  const outDoc = outText ? parseJson(outText) : null;
  const w9Journal = outDoc?.sidecar?.w11CommandJournal?.aggregates?.w9Batch || null;
  const reopened = outText ? createHeadlessCutPlayer(outText) : null;
  ok('C1 CLI pipeline 输出（独立进程）持久化 W9 批次日志；新 host 无 W8 调度历史、无 schedule journal',
    pipelineProc.status === 0 && pipelineJson?.ok === true
    && outText && reopened?.imported?.ok === true
    && Array.isArray(w9Journal?.undoStack) && w9Journal.undoStack.length >= 1
    && !Object.prototype.hasOwnProperty.call(outDoc.sidecar.w11CommandJournal.aggregates || {}, 'w8Schedule')
    && reopened.player.getScheduleHistory().undo === 0
    && Math.abs(findActionDuration(reopened.player) - 5.2) < 1e-6
    && walkCount(reopened.player) === 1,
    JSON.stringify({ status: pipelineProc.status, w9: w9Journal?.undoStack?.length, schedule: reopened?.player?.getScheduleHistory?.(), dur: reopened && findActionDuration(reopened.player), walk: reopened && walkCount(reopened.player) }));

  const undoProc = runCli(['timing', 'undo', outPath, '-o', undonePath, '--json']);
  const undoJson = parseJson(undoProc.stdout);
  const undoneReopen = fs.existsSync(undonePath) ? createHeadlessCutPlayer(fs.readFileSync(undonePath, 'utf8')) : null;
  ok('C2 新进程 CLI timing undo：W9 delta 跨进程恢复动作时长 5.2→4，但不联动撤销 W8 走位（按聚合独立）',
    undoProc.status === 0 && undoJson?.ok === true
    && undoneReopen?.imported?.ok === true
    && Math.abs(findActionDuration(undoneReopen.player) - 4) < 1e-6
    && walkCount(undoneReopen.player) === 1,
    JSON.stringify({ status: undoProc.status, stderr: undoProc.stderr?.slice(0, 300), dur: undoneReopen && findActionDuration(undoneReopen.player), walk: undoneReopen && walkCount(undoneReopen.player) }));

  const redoProc = runCli(['timing', 'redo', undonePath, '-o', redonePath, '--json']);
  const redoJson = parseJson(redoProc.stdout);
  const redoReopen = fs.existsSync(redonePath) ? createHeadlessCutPlayer(fs.readFileSync(redonePath, 'utf8')) : null;
  ok('C3 新进程 CLI timing redo：W9 delta 重放回 5.2',
    redoProc.status === 0 && redoJson?.ok === true
    && redoReopen?.imported?.ok === true
    && Math.abs(findActionDuration(redoReopen.player) - 5.2) < 1e-6,
    JSON.stringify({ status: redoProc.status, stderr: redoProc.stderr?.slice(0, 300), dur: redoReopen && findActionDuration(redoReopen.player) }));

  const serveReopen = runServe([
    { id: 1, method: 'project.open', params: { path: outPath } },
    { id: 2, method: 'project.status', params: {} },
    { id: 3, method: 'schedule.undo', params: {} },
    { id: 4, method: 'project.close', params: {} },
  ]);
  const openR = serveReopen.responses.find((r) => r.id === 1);
  const statusR = serveReopen.responses.find((r) => r.id === 2);
  const schedUndoR = serveReopen.responses.find((r) => r.id === 3);
  ok('C4 serve 新进程重开：schedule.undo 明确失败（no-transaction），不伪称跨进程可撤销调度快照',
    serveReopen.run.status === 0 && openR?.ok === true
    && schedUndoR?.ok === false
    && ['no-transaction', 'HISTORY_EMPTY', 'no-undo'].includes(schedUndoR?.error?.code),
    JSON.stringify({ status: serveReopen.run.status, open: openR?.ok, sched: schedUndoR?.error?.code, details: schedUndoR?.error }));

  ok('C5 重开后 serve status 可诊断：timingHistoryDepth 有 1 条 undo，scheduleHistoryDepth 为 0',
    statusR?.ok === true
    && statusR.result?.timingHistoryDepth?.undo >= 1
    && statusR.result?.scheduleHistoryDepth?.undo === 0
    && statusR.result?.scheduleHistoryDepth?.redo === 0,
    JSON.stringify({ timing: statusR?.result?.timingHistoryDepth, schedule: statusR?.result?.scheduleHistoryDepth }));

  const timingUndoServe = runServe([
    { id: 1, method: 'project.open', params: { path: outPath } },
    { id: 2, method: 'timing.undo', params: {} },
    { id: 3, method: 'project.close', params: {} },
  ]);
  const tOpen = timingUndoServe.responses.find((r) => r.id === 1);
  const tUndo = timingUndoServe.responses.find((r) => r.id === 2);
  ok('C6 serve 新进程 timing.undo 使用持久 W9 日志成功',
    timingUndoServe.run.status === 0 && tOpen?.ok === true
    && tUndo?.ok === true && tUndo.result?.undone === true,
    JSON.stringify({ status: timingUndoServe.run.status, open: tOpen?.ok, undo: tUndo?.ok, err: tUndo?.error }));

  // W10：实体增量日志跨进程 undo/redo（新 host，无内存配对历史）
  const { player: w10host } = createHeadlessCutPlayer();
  w10host.tailDuration = 30;
  w10host.addTrack('A', [-3, 0, 0]);
  w10host.addTrack('B', [0, 0, 0]);
  const pair = combatMutations.createCombatPairForHost(w10host, {
    attackTrackId: 'A', defenseTrackId: 'B', attackType: 'thrust_step', defenseType: 'parry_kick',
    contactAt: 3.2, attackDuration: 5, defenseDuration: 8,
  });
  const baked = combatMutations.bakeCombatEdgeForHost(w10host, { edgeId: pair.edgeId });
  const w10doc = w10host.exportProjectDocument({ name: 'wp14d-w10' });
  const w10fresh = createHeadlessCutPlayer(JSON.stringify(w10doc)).player;
  const w10depthBefore = w10fresh._w11CommandJournal?.depth('w10Combat')?.undo || 0;
  const w10undo = combatMutations.undoCombatForHost(w10fresh);
  const bakeGone = !getCombatState(w10fresh).edges[0]?.bake;
  const w10redo = combatMutations.redoCombatForHost(w10fresh);
  const bakeBack = Boolean(getCombatState(w10fresh).edges[0]?.bake);
  ok('C7 W10 持久命令账本跨进程 undo/redo：新 host 无内存配对历史也能撤销/重放 bake',
    baked?.ok === true && w10depthBefore >= 2
    && w10undo?.ok === true && w10undo.durable === true && bakeGone
    && w10redo?.ok === true && w10redo.durable === true && bakeBack,
    JSON.stringify({ depth: w10depthBefore, undo: w10undo, bakeGone, redo: w10redo, bakeBack }));

  // 宏流水线 atomic 失败：写盘门在 CLI；直接调命令内核验证不会产生 documentText
  const macroMod = await import(u('lib/cli-project-macro.mjs'));
  const badMacro = '这不是合法的宏语言文本 @@@';
  const badResult = macroMod.reapplyMacroCommand(fixture.projectText, badMacro, { pipeline: true, confirm: true, converge: 'g1' });
  ok('C8 宏重建失败/流水线失败不返回 documentText，CLI 写盘门因此不会生成半写输出',
    badResult.code !== 0 && !badResult.result?.documentText,
    JSON.stringify({ code: badResult.code, hasDoc: Boolean(badResult.result?.documentText) }));
} finally {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
}

console.log(`PASS P-w14-d-restart-recovery-contract: ${passed}/${failed}`);
console.log(JSON.stringify({ judgment: 'P-w14-d-restart-recovery-contract', passed, failed }));
process.exit(failed ? 1 : 0);