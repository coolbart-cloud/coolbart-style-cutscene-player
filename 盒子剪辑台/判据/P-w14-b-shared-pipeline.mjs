#!/usr/bin/env node
/**
 * P-w14-b-shared-pipeline.mjs — WP14-B 共享宏播放态流水线服务与 CLI/serve 操作端对齐
 *
 * 验证：
 *   A. 静态边界：js/macro-playback-pipeline-service.mjs 浏览器安全、复用桥接器不复制阶段算法；
 *      CLI/lab 适配层委派共享服务；serve 的 macro.reapply 支持 pipeline/atomic/confirm 参数；
 *      cli.mjs 暴露 --pipeline/--confirm/--repair-w10/--no-atomic。
 *   B. 服务真实语义：无 confirm 时停在 timing 确认门且不写；confirm=true 时与浏览器桥接
 *      走同一路径完成 timing→coverage→schedule→w10，结果字段同形；W10 确认门可停可确认修复。
 *   C. 原子回滚：前面阶段已写入、W10 显式修复失败 → rolledBack=true 且时间线/走位恢复；
 *      atomic=false 时同样失败不回滚（对照）。
 *   D. CLI 子进程 E2E：project reapply-macro --pipeline 无 --confirm 停门；加 --confirm 完成并导出
 *      可重导入工程（动作时长与走位已写）。
 *   E. serve JSON-lines E2E：project.open → macro.reapply(pipeline/atomic/confirm) → project.close，
 *      阶段签名与 CLI 子进程一致。
 *
 * requires: none
 * sideEffect: none（只读内存夹具 + 临时目录文件/子进程读写后清理）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const u = (relative) => pathToFileURL(path.join(ROOT, relative)).href;

const serviceMod = await import(u('js/macro-playback-pipeline-service.mjs'));
const bridgeMod = await import(u('js/macro-apply-stage-bridge.mjs'));
const { createHeadlessCutPlayer } = await import(u('lib/headless-cut-player.mjs'));
const combatMutations = await import(u('lib/cli-combat-mutations.mjs'));
const { inspectW10DerivedArtifacts } = await import(u('js/w10-derived-status.mjs'));

const {
  runMacroPlaybackPipeline,
  MACRO_PLAYBACK_PIPELINE_SERVICE_SCHEMA,
  MACRO_APPLY_PIPELINE_SCHEMA,
  MACRO_APPLY_PIPELINE_STAGES,
} = serviceMod;
const { createMacroApplyStageBridge } = bridgeMod;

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
  return player.exportProjectDocument({ name: 'wp14b-fixture' });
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

function walkCount(player) {
  return (player.tracks || []).flatMap((track) => track.nodes || []).filter((node) => node.type === 'walk').length;
}

function normalizeParity(result) {
  return {
    mode: result.mode,
    ok: result.ok,
    appliedAny: result.appliedAny === true,
    appliedStages: result.appliedStages || [],
    needsConfirm: result.needsConfirm === true,
    stages: (result.stages || []).map((stage) => ({
      stage: stage.stage,
      mode: stage.mode,
      code: stage.code || null,
      operationCount: stage.operationCount || 0,
      applied: stage.applied === true,
    })),
    atomic: result.atomic === true,
    atomicCheckpointAvailable: result.atomicCheckpointAvailable === true,
    rolledBack: result.rolledBack === true,
    rolledBackStages: result.rolledBackStages || [],
    failureStage: result.failureStage || null,
    failureCode: result.failureCode || null,
    tokenRestored: result.tokenRestored ?? null,
  };
}

// ── A. 静态边界与接线 ────────────────────────────────────────────────────
console.log('A. 静态边界与接线');
{
  const serviceSrc = fs.readFileSync(path.join(ROOT, 'js/macro-playback-pipeline-service.mjs'), 'utf8');
  const serviceCode = serviceSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok('A1 共享服务浏览器安全且只复用桥接器，不复制阶段算法',
    !/from\s+['"]node:/.test(serviceCode)
    && !/from\s+['"]\.\.\/lib\//.test(serviceCode)
    && !/\bdocument\./.test(serviceCode)
    && !/\bwindow\./.test(serviceCode)
    && /createMacroApplyStageBridge/.test(serviceCode)
    && /previewPipelineAfterMacroApply\(/.test(serviceCode)
    && /confirmPending\(/.test(serviceCode)
    && !/dialogue-timing-plan|buildCoverageAutoPlan|buildScheduleAutoPlan|createPlaybackStageSession/.test(serviceCode)
    && MACRO_PLAYBACK_PIPELINE_SERVICE_SCHEMA === 'voxel.macro-playback-pipeline-service/v1');

  const cliMacroSrc = fs.readFileSync(path.join(ROOT, 'lib/cli-project-macro.mjs'), 'utf8');
  ok('A2 CLI 宏适配层导入共享服务，pipeline 模式走共享服务且不重复 timing',
    /from\s*'\.\.\/js\/macro-playback-pipeline-service\.mjs(?:\?v=[^']*)?'/.test(cliMacroSrc)
    && /runMacroPlaybackPipeline\(host,/.test(cliMacroSrc)
    && /const pipelineMode = options\.pipeline === true \|\| options\.autoPipeline === true;/.test(cliMacroSrc)
    && /if \(options\.autoTiming === true\)/.test(cliMacroSrc)
    && !/buildCoverageAutoPlan|buildScheduleAutoPlan|createPlaybackStageSession/.test(cliMacroSrc));

  const serveSrc = fs.readFileSync(path.join(ROOT, 'lib/cli-project-serve.mjs'), 'utf8');
  ok('A3 serve macro.reapply 接收 pipeline/atomic/confirm/repairW10 并委派 CLI 共享适配层',
    /const pipeline = p\.pipeline === true \|\| p\.autoPipeline === true \|\| p\.fullPipeline === true;/.test(serveSrc)
    && /pipeline,\s*\n\s*atomic: pipeline \? p\.atomic !== false : p\.atomic === true,/.test(serveSrc)
    && /confirm: p\.confirm === true \|\| p\.allowConfirmation === true,/.test(serveSrc)
    && /repairW10: p\.repairW10 === true,/.test(serveSrc)
    && /const autoTiming = !pipeline && \(p\.autoTiming === true \|\| p\.autoTimingApply === true\);/.test(serveSrc)
    && !/from\s*'\.\.\/js\/macro-playback-pipeline-service\.mjs(?:\?v=[^']*)?'/.test(serveSrc)
    && !/createPlaybackStageSession|buildCoverageAutoPlan|buildScheduleAutoPlan/.test(serveSrc));

  const cliSrc = fs.readFileSync(path.join(ROOT, 'cli.mjs'), 'utf8');
  ok('A4 cli.mjs 暴露 --pipeline/--confirm/--repair-w10/--no-atomic 并传入 reapplyMacroCommand',
    /const pipeline = args\.includes\('--pipeline'\);/.test(cliSrc)
    && /atomic: pipeline \? !args\.includes\('--no-atomic'\) : false/.test(cliSrc)
    && /confirm: args\.includes\('--confirm'\)/.test(cliSrc)
    && /repairW10: args\.includes\('--repair-w10'\)/.test(cliSrc));
}

// ── B. 共享服务真实语义 + 与浏览器桥接器同形 ─────────────────────────────
console.log('B. 共享服务语义 / 与浏览器桥接器同形');
{
  const gate = makePipelineHost();
  const first = runMacroPlaybackPipeline(gate.player, {
    text: gate.macroText,
    convergeId: 'g1',
    atomic: true,
    confirm: false,
  });
  ok('B1 confirm=false 停在 timing 确认门：不写入、不挂后续阶段、pendingAtEnd=true',
    first.schema === MACRO_APPLY_PIPELINE_SCHEMA
    && first.serviceSchema === MACRO_PLAYBACK_PIPELINE_SERVICE_SCHEMA
    && first.mode === 'needs-confirm' && first.needsConfirm === true
    && first.pending?.stage === 'timing' && first.pending?.pipeline === true
    && first.appliedAny === false && (first.stages || []).length === 0
    && first.confirmationPasses === 0 && first.pendingAtEnd === true
    && actionDuration(gate.player, gate.player.tracks[0].nodes[0].id) === 4
    && walkCount(gate.player) === 0,
    JSON.stringify({ mode: first.mode, pending: first.pending, passes: first.confirmationPasses }));

  const run = makePipelineHost();
  const result = runMacroPlaybackPipeline(run.player, {
    text: run.macroText,
    convergeId: 'g1',
    atomic: true,
    confirm: true,
    // WP18-1：本用例验证共享服务仍能显式保留成员顺序走位；默认自动推断已关闭。
    autoMoverFromMemberOrder: true,
    // WP18-6：WP14-B 专门隔离 timing/W8/W10 事务 parity；coverage 由 WP18-3 专项验证，
    // 且本用例显式传 convergeId=g1，语义上属于旧的手选机位组入口，不能用“关闭自动对白窗”代替阶段隔离。
    stages: MACRO_APPLY_PIPELINE_STAGES.filter((stage) => stage !== 'coverage'),
  });
  const modes = Object.fromEntries((result.stages || []).map((stage) => [stage.stage, stage.mode]));
  const timingActionId = run.player.tracks[0].nodes.find((node) => node.type === 'combo')?.id;
  ok('B2 confirm=true 按显式阶段子集推进：timing applied → schedule applied → w10 no-change（coverage 由 WP18-3 覆盖）',
    result.ok === true && result.mode === 'completed' && result.appliedAny === true
    && result.appliedStages.includes('timing') && result.appliedStages.includes('schedule')
    && modes.timing === 'applied' && !Object.prototype.hasOwnProperty.call(modes, 'coverage')
    && modes.schedule === 'applied' && modes['w10-refresh'] === 'no-change'
    && result.atomic === true && result.atomicCheckpointAvailable === true && result.rolledBack === false
    && result.confirmationPasses >= 1 && result.confirmations[0]?.stage === 'timing'
    && Math.abs(actionDuration(run.player, timingActionId) - 5.2) < 1e-6
    && walkCount(run.player) === 1,
    JSON.stringify({ status: result.statusText, stages: result.stages?.map((s) => [s.stage, s.mode, s.code]), dur: actionDuration(run.player, timingActionId), walk: walkCount(run.player) }));

  // 同夹具：浏览器桥接器手动 preview+confirm vs 共享服务自动 confirm
  const hBrowser = makePipelineHost();
  const bridge = createMacroApplyStageBridge(hBrowser.player, {
    defaults: { convergeId: 'g1', autoMoverFromMemberOrder: true },
    atomic: true,
  });
  let browserResult = bridge.previewPipelineAfterMacroApply(hBrowser.macroText, {});
  let guard = 0;
  while (browserResult.needsConfirm === true && guard < 6) {
    browserResult = bridge.confirmPending(hBrowser.macroText, { allowRipple: true, allowConfirmation: true });
    guard += 1;
  }
  const hService = makePipelineHost();
  const serviceResult = runMacroPlaybackPipeline(hService.player, {
    text: hService.macroText,
    convergeId: 'g1',
    atomic: true,
    confirm: true,
    autoMoverFromMemberOrder: true,
  });
  ok('B3 同一夹具：浏览器桥接器与共享服务的阶段结果/atomic 字段完全同形',
    JSON.stringify(normalizeParity(browserResult)) === JSON.stringify(normalizeParity(serviceResult)),
    JSON.stringify({ browser: normalizeParity(browserResult), service: normalizeParity(serviceResult) }));

  const w10GateHost = makeStaleW10Host();
  const w10Gate = runMacroPlaybackPipeline(w10GateHost.player, {
    text: 'w10-gate',
    stages: ['w10-refresh'],
    w10RepairGate: true,
    confirm: false,
  });
  ok('B4 W10 确认门：未 confirm 停在 w10-refresh，stale 边未被修复',
    w10GateHost.bakedOk === true
    && w10Gate.mode === 'needs-confirm' && w10Gate.needsConfirm === true
    && w10Gate.pending?.stage === 'w10-refresh'
    && /待确认（W10）/.test(w10Gate.pending?.statusText || '')
    && inspectW10DerivedArtifacts(w10GateHost.player).summary.stale === 1,
    JSON.stringify({ pending: w10Gate.pending, stale: inspectW10DerivedArtifacts(w10GateHost.player).summary }));

  const w10ConfirmHost = makeStaleW10Host();
  const w10Confirm = runMacroPlaybackPipeline(w10ConfirmHost.player, {
    text: 'w10-gate',
    stages: ['w10-refresh'],
    w10RepairGate: true,
    confirm: true,
  });
  ok('B5 W10 确认门：confirm=true 后应用修复，stale 归零',
    w10Confirm.ok === true && w10Confirm.appliedStages.includes('w10-refresh')
    && w10Confirm.stages.find((s) => s.stage === 'w10-refresh')?.mode === 'applied'
    && inspectW10DerivedArtifacts(w10ConfirmHost.player).summary.stale === 0
    && w10Confirm.confirmations[0]?.stage === 'w10-refresh',
    JSON.stringify({ stages: w10Confirm.stages?.map((s) => [s.stage, s.mode, s.code]), summary: inspectW10DerivedArtifacts(w10ConfirmHost.player).summary }));
}

// ── C. 原子回滚（前面阶段已写 + 后阶段失败） ─────────────────────────────
console.log('C. 原子回滚 / 非原子对照');
{
  const failHost = makeStaleW10Host();
  failHost.player.subtitles = [{ id: 's1', time: 4, duration: 5.2, speaker: 'A', text: '长台词' }];
  const beforeDur = actionDuration(failHost.player, failHost.pair.attackNodeId);
  const failed = runMacroPlaybackPipeline(failHost.player, {
    text: 'rollback-text',
    convergeId: 'g1',
    atomic: true,
    confirm: true,
    autoMoverFromMemberOrder: true,
    stages: MACRO_APPLY_PIPELINE_STAGES.filter((stage) => stage !== 'coverage'),
    allowW10Repair: true,
    w10Repair: () => ({ ok: false, code: 'repair-boom', message: 'boom' }),
  });
  const afterDur = actionDuration(failHost.player, failHost.pair.attackNodeId);
  ok('C1 已应用阶段遇到 W10 修复失败：atomic 整组回滚，时间线/走位恢复',
    failed.ok === false && failed.code === 'repair-boom'
    && failed.rolledBack === true && failed.rolledBackStages.length >= 1
    && failed.failureStage === 'w10-refresh' && failed.failureCode === 'repair-boom'
    && failed.atomicCheckpointAvailable === true
    && failed.appliedAny === false && failed.appliedStages.length === 0
    && Math.abs(afterDur - beforeDur) < 1e-6 && walkCount(failHost.player) === 0,
    JSON.stringify({ ok: failed.ok, code: failed.code, rolledBack: failed.rolledBack, rolledBackStages: failed.rolledBackStages, failureStage: failed.failureStage, beforeDur, afterDur, walk: walkCount(failHost.player), stages: failed.stages?.map((s) => [s.stage, s.mode, s.code, s.rolledBack]) }));

  const nonAtomicHost = makeStaleW10Host();
  nonAtomicHost.player.subtitles = [{ id: 's1', time: 4, duration: 5.2, speaker: 'A', text: '长台词' }];
  const partial = runMacroPlaybackPipeline(nonAtomicHost.player, {
    text: 'rollback-text',
    convergeId: 'g1',
    atomic: false,
    confirm: true,
    autoMoverFromMemberOrder: true,
    stages: MACRO_APPLY_PIPELINE_STAGES.filter((stage) => stage !== 'coverage'),
    allowW10Repair: true,
    w10Repair: () => ({ ok: false, code: 'repair-boom', message: 'boom' }),
  });
  ok('C2 atomic=false 同样失败：不回滚，前面已应用阶段保留（与 C1 形成对照）',
    partial.ok === false && partial.code === 'repair-boom'
    && partial.rolledBack !== true && (partial.rolledBackStages || []).length === 0
    && partial.appliedAny === true && partial.appliedStages.length >= 1
    && walkCount(nonAtomicHost.player) >= 1,
    JSON.stringify({ rolledBack: partial.rolledBack, appliedStages: partial.appliedStages, walk: walkCount(nonAtomicHost.player) }));
}

// ── D. CLI 子进程 E2E ────────────────────────────────────────────────────
console.log('D. CLI 子进程 E2E');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp14b-'));
let cliPipelineResult = null;
try {
  const projectPath = path.join(tmpDir, 'project.voxel.json');
  const macroPath = path.join(tmpDir, 'project.macro');
  const outGatePath = path.join(tmpDir, 'gate.voxel.json');
  const outPath = path.join(tmpDir, 'out.voxel.json');
  const host = makePipelineHost();
  fs.writeFileSync(projectPath, host.projectText, 'utf8');
  fs.writeFileSync(macroPath, host.macroText, 'utf8');

  const gateRun = spawnSync(process.execPath, ['cli.mjs', 'project', 'reapply-macro', projectPath, macroPath, '-o', outGatePath, '--json', '--pipeline', '--group', 'g1'], {
    cwd: ROOT, encoding: 'utf8', timeout: 30000,
  });
  let gateJson = null;
  try { gateJson = JSON.parse(gateRun.stdout); } catch {}
  const gateReimport = gateJson && fs.existsSync(outGatePath)
    ? createHeadlessCutPlayer(fs.readFileSync(outGatePath, 'utf8')) : null;
  const gateActionId = gateReimport?.player?.tracks?.[0]?.nodes?.find((n) => n.type === 'combo')?.id;
  ok('D1 CLI --pipeline 无 --confirm：进程成功返回但停在 timing 确认门，导出工程未写时长/走位',
    gateRun.status === 0 && gateJson?.ok === true
    && gateJson.pipeline?.schema === MACRO_APPLY_PIPELINE_SCHEMA
    && gateJson.pipeline?.mode === 'needs-confirm' && gateJson.pipeline?.needsConfirm === true
    && gateJson.pipeline?.pending?.stage === 'timing'
    && gateJson.pipeline?.atomic === true && gateJson.pipeline?.rolledBack === false
    && gateReimport?.imported?.ok === true
    && gateActionId != null && Math.abs(actionDuration(gateReimport.player, gateActionId) - 4) < 1e-6
    && walkCount(gateReimport.player) === 0,
    JSON.stringify({ status: gateRun.status, stderr: gateRun.stderr?.slice(0, 400), pipeline: gateJson?.pipeline && { mode: gateJson.pipeline.mode, pending: gateJson.pipeline.pending, atomic: gateJson.pipeline.atomic }, dur: gateActionId ? actionDuration(gateReimport.player, gateActionId) : null }));

  const cliRun = spawnSync(process.execPath, ['cli.mjs', 'project', 'reapply-macro', projectPath, macroPath, '-o', outPath, '--json', '--pipeline', '--confirm', '--group', 'g1'], {
    cwd: ROOT, encoding: 'utf8', timeout: 30000,
  });
  try { cliPipelineResult = JSON.parse(cliRun.stdout); } catch {}
  const reimport = cliPipelineResult && fs.existsSync(outPath)
    ? createHeadlessCutPlayer(fs.readFileSync(outPath, 'utf8')) : null;
  const actionId = reimport?.player?.tracks?.[0]?.nodes?.find((n) => n.type === 'combo')?.id;
  ok('D2 CLI confirm：完成全阶段且时长已写；WP18-1 默认不自动猜走位',
    cliRun.status === 0 && cliPipelineResult?.ok === true
    && cliPipelineResult.pipeline?.ok === true && cliPipelineResult.pipeline?.mode === 'completed'
    && cliPipelineResult.pipeline?.atomic === true && cliPipelineResult.pipeline?.rolledBack === false
    && cliPipelineResult.pipeline?.appliedStages?.includes('timing')
    && (cliPipelineResult.pipeline?.appliedStages?.includes('schedule')
      || (cliPipelineResult.pipeline?.stages || []).some((s) => s.stage === 'schedule' && s.mode === 'skipped'))
    && reimport?.imported?.ok === true
    && actionId != null && Math.abs(actionDuration(reimport.player, actionId) - 5.2) < 1e-6
    && walkCount(reimport.player) === 0,
    JSON.stringify({ status: cliRun.status, stderr: cliRun.stderr?.slice(0, 400), pipeline: cliPipelineResult?.pipeline && { mode: cliPipelineResult.pipeline.mode, appliedStages: cliPipelineResult.pipeline.appliedStages, atomic: cliPipelineResult.pipeline.atomic }, dur: actionId ? actionDuration(reimport.player, actionId) : null, walk: reimport ? walkCount(reimport.player) : null }));

  // ── E. serve JSON-lines E2E ────────────────────────────────────────────
  console.log('E. serve JSON-lines E2E');
  const lines = [
    JSON.stringify({ id: 1, method: 'project.open', params: { path: projectPath } }),
    JSON.stringify({
      id: 2,
      method: 'macro.reapply',
      params: {
        macroText: host.macroText,
        pipeline: true,
        atomic: true,
        confirm: true,
        converge: 'g1',
      },
    }),
    JSON.stringify({ id: 3, method: 'project.close', params: {} }),
  ].join('\n');
  const serveArgs = [path.basename('cli.mjs')];
  serveArgs.push('project', 'serve');
  const serveRun = spawnSync(process.execPath, serveArgs, {
    cwd: ROOT, encoding: 'utf8', input: `${lines}\n`, timeout: 30000,
  });
  const responses = (serveRun.stdout || '').split(/\r?\n/).filter((line) => line.trim()).map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
  const openResp = responses.find((r) => r.id === 1);
  const applyResp = responses.find((r) => r.id === 2);
  const closeResp = responses.find((r) => r.id === 3);
  const servePipeline = applyResp?.result?.pipeline;
  ok('E1 serve JSON-lines：project.open → macro.reapply(pipeline/atomic/confirm) → project.close 全成功',
    serveRun.status === 0
    && openResp?.ok === true && openResp?.result?.open === true
    && applyResp?.ok === true && applyResp?.result?.ok === true
    && servePipeline?.mode === 'completed' && servePipeline?.ok === true
    && closeResp?.ok === true,
    JSON.stringify({ status: serveRun.status, stderr: serveRun.stderr?.slice(0, 400), responses: responses.map((r) => [r.id, r.ok, r.result?.open ?? r.result?.ok ?? null]) }));

  ok('E2 serve 与 CLI 子进程的流水线阶段签名一致（同实现同字段）',
    JSON.stringify(normalizeParity(cliPipelineResult?.pipeline || {})) === JSON.stringify(normalizeParity(servePipeline || {})),
    JSON.stringify({ cli: normalizeParity(cliPipelineResult?.pipeline || {}), serve: normalizeParity(servePipeline || {}) }));
} finally {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
}

console.log(`PASS P-w14-b-shared-pipeline: ${passed}/${failed}`);
console.log(JSON.stringify({ judgment: 'P-w14-b-shared-pipeline', passed, failed }));
process.exit(failed ? 1 : 0);