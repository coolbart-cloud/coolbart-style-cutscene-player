#!/usr/bin/env node
/**
 * P-w14-c-derived-invalidation-runtime.mjs — WP14-C 派生失效运行时与自动重算接线
 *
 * 验证：
 *   A. 静态边界：运行时模块浏览器安全、复用 WP13-A/WP10/W12 既有模块而非复制优化器；
 *      CLI/serve/浏览器 W9 UI/宏流水线均接入 runtime；宿主注入 invalidateFrameCache。
 *   B. 运行时语义：stale W10 自动 rebake → current；执行顺序 coverage→schedule→W10；
 *      autoRecompute=false 只观察；repairW10=false 不写；coverage/schedule 需确认门；
 *      coverage→schedule→W10 全链自动；重入保护；未知节点进 unresolved 不猜测。
 *   C. CLI 子进程 E2E：timing apply --derived-runtime 自动修 stale W10；不带 flag 保持
 *      WP11 旧契约（stale bake 保留，修复仍需显式执行）。
 *   D. serve JSON-lines E2E：timing.apply/undo/redo 带 derivedRuntime 自动闭合 W10；
 *      默认不带 derivedRuntime 仍保持旧语义。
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

const runtime = await import(u('js/derived-invalidation-runtime.mjs'));
const { CutPlayer } = await import(u('js/cut-player.js'));
CutPlayer.prototype._init = function () {};
const { createHeadlessCutPlayer } = await import(u('lib/headless-cut-player.mjs'));
const combatMutations = await import(u('lib/cli-combat-mutations.mjs'));
const { inspectW10DerivedArtifacts } = await import(u('js/w10-derived-status.mjs'));
const { deriveDerivedDomainStatuses, findDerivedDomainStatus } = await import(u('js/derived-domain-status.mjs'));
const serve = await import(u('lib/cli-project-serve.mjs'));
const { hostScheduleApplyAdapter } = await import(u('js/schedule-auto-orchestration.mjs'));
const { runMacroPlaybackPipeline } = await import(u('js/macro-playback-pipeline-service.mjs'));

const {
  runDerivedInvalidation,
  DERIVED_INVALIDATION_RUNTIME_SCHEMA,
  DERIVED_RUNTIME_PROVIDER_IDS,
  DERIVED_RUNTIME_TRIGGERS,
  isDerivedInvalidationRunning,
} = runtime;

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

function durationOperation(nodeId, duration, key) {
  return {
    schema: 'voxel.w9-edit-op/v1',
    op: 'timing.setNodeDuration',
    idempotencyKey: key,
    target: { id: nodeId, nodeId, targetType: 'track' },
    args: { duration },
    risk: 'ripple',
  };
}

function durationPlan(nodeId, duration, key) {
  return JSON.stringify({
    schema: 'voxel.w9-timing-plan/v1',
    operations: [durationOperation(nodeId, duration, key)],
  });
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
  player.cameraTrack = {
    nodes: [{ id: 'g1', type: 'group', group: 'A,B', subjects: 'A,B', time: 4, duration: 12, convergeId: 'g1' }],
  };
  const baked = combatMutations.bakeCombatEdgeForHost(player, { edgeId: pair.edgeId });
  attack.duration += 0.8;
  return { player, pair, attack, bakedOk: baked?.ok === true };
}

function makeCoverageHost() {
  const p = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  p.tailDuration = 30;
  p.addTrack('A', [-3, 0, 0]);
  p.addTrack('B', [3, 0, 0]);
  const a1 = p.addNode('A', { type: 'face', duration: 4 }, 1);
  const b1 = p.addNode('B', { type: 'reaction', duration: 4 }, 1);
  a1.convergeId = 'g1';
  b1.convergeId = 'g1';
  const grp = p.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 4 }, 1);
  grp.convergeId = 'g1';
  p.addSubtitle(1.0, 'A', '第一句', 0.6);
  p.addSubtitle(2.0, 'B', '第二句', 0.8);
  p.addSubtitle(3.6, 'A', '回应', 0.8);
  return { p, a1, b1, grp };
}

function walkNodes(host) {
  return (host.tracks || []).flatMap((track) => track.nodes || []).filter((node) => node.type === 'walk');
}

function coverageCams(host) {
  return (host.cameraTrack?.nodes || []).filter((camera) => /^w9cov:/.test(String(camera.w9CoverageKey || '')));
}

function providerRecord(result, providerId) {
  return (result.providerResults || []).find((item) => item.providerId === providerId) || null;
}

// ── A. 静态边界与事件接线 ────────────────────────────────────────────────
console.log('A. 静态边界与事件接线');
{
  const runtimeSrc = fs.readFileSync(path.join(ROOT, 'js/derived-invalidation-runtime.mjs'), 'utf8');
  const code = runtimeSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok('A1 运行时模块浏览器安全且复用既有内核，不新增优化器',
    !/from\s+['"]node:/.test(code)
    && !/from\s+['"]\.\.\/lib\//.test(code)
    && !/\bdocument\./.test(code)
    && !/\bwindow\./.test(code)
    && /buildDerivedInvalidationPlan/.test(code)
    && /deriveDerivedDomainStatuses/.test(code)
    && /repairW10DerivedArtifactsForHost/.test(code)
    && /createPlaybackStageSession/.test(code)
    && /hostScheduleApplyAdapter/.test(code)
    && /invalidateTimelineCaches/.test(code)
    && !/function\s+buildCoverageAutoPlan|function\s+buildScheduleAutoPlan|function\s+buildDialogueTimingPlan/.test(code)
    && DERIVED_INVALIDATION_RUNTIME_SCHEMA === 'voxel.derived-invalidation-runtime/v1');

  ok('A2 provider 集合与触发事件常量覆盖真实事件',
    DERIVED_RUNTIME_PROVIDER_IDS.join(',') === 'w10-bake,w9-coverage-cuts,w8-convergence-schedule'
    && ['w9-batch', 'w9-undo', 'w9-redo', 'coverage-write', 'schedule-write', 'subtitle-change', 'macro-apply']
      .every((name) => DERIVED_RUNTIME_TRIGGERS.includes(name)));

  const cliTimingSrc = fs.readFileSync(path.join(ROOT, 'lib/cli-timing.mjs'), 'utf8');
  ok('A3 CLI timing 内核支持 --derived-runtime opt-in 并统一收集变更 id',
    /from\s*'\.\.\/js\/derived-invalidation-runtime\.mjs(?:\?v=[^']*)?'/.test(cliTimingSrc)
    && /runDerivedInvalidation\(/.test(cliTimingSrc)
    && /collectChangedNodeIdsFromOperations\(/.test(cliTimingSrc)
    && /derivedRuntime:\s*options\.derivedRuntime === true/.test(cliTimingSrc)
    && /derivedRuntime:\s*batch\.derivedRuntime/.test(cliTimingSrc));

  const serveSrc = fs.readFileSync(path.join(ROOT, 'lib/cli-project-serve.mjs'), 'utf8');
  ok('A4 serve 在 timing/coverage/schedule/srt/macro 事件点接收 derivedRuntime',
    /import\s*\{\s*runDerivedInvalidation\s*\}\s*from\s*'\.\.\/js\/derived-invalidation-runtime\.mjs(?:\?v=[^']*)?'/.test(serveSrc)
    && /function maybeRunServeDerivedRuntime/.test(serveSrc)
    && /trigger:\s*'subtitle-change'/.test(serveSrc)
    && /trigger:\s*'schedule-write'/.test(serveSrc)
    && /derivedRuntime:\s*p\.derivedRuntime === true \|\| p\.derived_runtime === true/.test(serveSrc));

  const uiSrc = fs.readFileSync(path.join(ROOT, 'js/w9-timing-ui.mjs'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  ok('A5 浏览器 W9 面板与底部撤销/重做接入运行时，宿主绑定 invalidateFrameCache',
    /export function runW9DerivedRuntime/.test(uiSrc)
    && /trigger:\s*'w9-batch'/.test(uiSrc)
    && /trigger:\s*'w9-undo'/.test(uiSrc)
    && /player\.invalidateFrameCache\s*=\s*invalidateFrameCache/.test(htmlSrc)
    && /runW9DerivedRuntime\(player,\s*\{\s*trigger:\s*'w9-redo'/.test(htmlSrc)
    && /w9-timing-ui\.mjs\?v=\d{12}/.test(htmlSrc));

  const macroSvcSrc = fs.readFileSync(path.join(ROOT, 'js/macro-playback-pipeline-service.mjs'), 'utf8');
  const macroCliSrc = fs.readFileSync(path.join(ROOT, 'lib/cli-project-macro.mjs'), 'utf8');
  const cliSrc = fs.readFileSync(path.join(ROOT, 'cli.mjs'), 'utf8');
  ok('A6 宏重应用流水线接入 runtime，CLI 暴露 --derived-runtime',
    /from\s*'\.\/derived-invalidation-runtime\.mjs(?:\?v=[^']*)?'/.test(macroSvcSrc)
    && /trigger:\s*'macro-apply'/.test(macroSvcSrc)
    && /derivedRuntime:\s*options\.derivedRuntime === true/.test(macroCliSrc)
    && /derivedRuntime:\s*args\.includes\('--derived-runtime'\)/.test(cliSrc));
}

// ── B. 运行时语义 ────────────────────────────────────────────────────────
console.log('B. 运行时语义');
{
  const fixture = makeStaleW10Host();
  ok('B0 stale W10 夹具就绪', fixture.bakedOk
    && findDerivedDomainStatus(deriveDerivedDomainStatuses(fixture.player), 'w10-bake')?.status === 'stale');

  let frameInvalidations = 0;
  fixture.player.invalidateFrameCache = () => { frameInvalidations += 1; return { cleared: true }; };
  const result = runDerivedInvalidation(fixture.player, {
    trigger: 'w9-batch',
    changedNodeIds: [fixture.attack.id],
  }, { convergeId: 'g1' });

  const w10 = providerRecord(result, 'w10-bake');
  const schedule = providerRecord(result, 'w8-convergence-schedule');
  ok('B1 动作变更自动重算下游并按 coverage→schedule→W10 执行',
    result.ok === true
    && result.schema === DERIVED_INVALIDATION_RUNTIME_SCHEMA
    && result.providerOrder.join(',') === 'w9-coverage-cuts,w8-convergence-schedule,w10-bake'
    && result.plan.affectedNodeIds.includes('w10-bake')
    && result.plan.affectedNodeIds.includes('camera-schedule')
    && w10?.attempted === true && w10?.applied === true && w10?.statusBefore === 'stale'
    && w10?.code === 'w10-repaired'
    && schedule?.applied === true && walkNodes(fixture.player).length === 1);

  const after = deriveDerivedDomainStatuses(fixture.player);
  ok('B2 重算后 stale 域回到 current，transitions 可诊断',
    findDerivedDomainStatus(after, 'w10-bake')?.status === 'current'
    && after.summary.stale === 0
    && result.transitions.some((item) => item.nodeId === 'w10-bake' && item.before === 'stale' && item.after === 'current')
    && result.transitions.some((item) => item.nodeId === 'camera-schedule' && item.after === 'current')
    && result.summary.staleToCurrent === 1);

  ok('B3 共享层清 timeline 缓存，浏览器宿主帧缓存被调用',
    Array.isArray(result.cache?.before?.timeline)
    && result.cache.before.timeline.includes('invalidatePlaybackCache')
    && result.cache.before.browser?.cleared === true
    && frameInvalidations === 2
    && result.summary.writes === 2);

  const raw = JSON.stringify(result);
  const parsed = JSON.parse(raw);
  ok('B4 运行时结果可 JSON 诊断且只含可序列化字段',
    raw.length > 0
    && parsed.schema === DERIVED_INVALIDATION_RUNTIME_SCHEMA
    && parsed.providerResults.every((item) => !Object.values(item).some((value) => typeof value === 'function'))
    && parsed.summary.appliedProviders === 2);
}

{
  const fixture = makeStaleW10Host();
  const observed = runDerivedInvalidation(fixture.player, {
    trigger: 'w9-batch', changedNodeIds: [fixture.attack.id],
  }, { convergeId: 'g1', autoRecompute: false });
  ok('B5 autoRecompute=false 只观察不写：W10 仍 stale',
    observed.ok === true
    && observed.summary.writes === 0
    && observed.providerResults.every((item) => item.attempted === false && item.code === 'auto-recompute-disabled')
    && findDerivedDomainStatus(deriveDerivedDomainStatuses(fixture.player), 'w10-bake')?.status === 'stale');

  const disabled = runDerivedInvalidation(fixture.player, {
    trigger: 'w9-batch', changedNodeIds: [fixture.attack.id],
  }, { convergeId: 'g1', repairW10: false, autoSchedule: false });
  const w10 = providerRecord(disabled, 'w10-bake');
  ok('B6 repairW10=false 明确拒绝修复，仍保留 stale 诊断',
    disabled.ok === true
    && w10?.attempted === false && w10?.applied === false && w10?.code === 'w10-repair-disabled'
    && findDerivedDomainStatus(deriveDerivedDomainStatuses(fixture.player), 'w10-bake')?.status === 'stale');
}

{
  const gated = makeCoverageHost();
  const strict = runDerivedInvalidation(gated.p, {
    trigger: 'w9-batch', changedNodeIds: [gated.a1.id],
  }, { convergeId: 'g1' });
  ok('B7 未确认时只提交安全 coverage，schedule 停在确认门不写 walk',
    providerRecord(strict, 'w9-coverage-cuts')?.applied === true
    && providerRecord(strict, 'w9-coverage-cuts')?.code === 'coverage-applied'
    && coverageCams(gated.p).length === 3
    && providerRecord(strict, 'w8-convergence-schedule')?.applied === false
    && providerRecord(strict, 'w8-convergence-schedule')?.code === 'schedule-needs-confirmation'
    && walkNodes(gated.p).length === 0
    && findDerivedDomainStatus(deriveDerivedDomainStatuses(gated.p), 'camera-coverage')?.status === 'current');

  const confirmed = makeCoverageHost();
  const full = runDerivedInvalidation(confirmed.p, {
    trigger: 'w9-batch', changedNodeIds: [confirmed.a1.id],
  }, { convergeId: 'g1', allowConfirmation: true });
  ok('B8 显式 allowConfirmation 后 coverage→schedule 全链自动重算',
    providerRecord(full, 'w9-coverage-cuts')?.applied === true
    && providerRecord(full, 'w8-convergence-schedule')?.applied === true
    && walkNodes(confirmed.p).length === 1
    && full.transitions.some((item) => item.nodeId === 'camera-coverage' && item.after === 'current')
    && full.transitions.some((item) => item.nodeId === 'camera-schedule' && item.after === 'current'));
}

{
  const fixture = makeStaleW10Host();
  let nested = null;
  let nestedActiveDuringCall = false;
  const guardedApply = (host, report, options) => {
    nestedActiveDuringCall = isDerivedInvalidationRunning(host);
    nested = runDerivedInvalidation(host, { trigger: 'w9-batch', globalScope: true }, {});
    return hostScheduleApplyAdapter(host, report, options);
  };
  const outer = runDerivedInvalidation(fixture.player, {
    trigger: 'w9-batch', changedNodeIds: [fixture.attack.id],
  }, { convergeId: 'g1', scheduleApply: guardedApply });

  ok('B9 重算回写触发嵌套调用时被重入保护拦截，不无限循环',
    outer.ok === true
    && nestedActiveDuringCall === true
    && nested?.reentrant === true
    && nested?.skipped === true
    && nested?.code === 'derived-runtime-reentrant'
    && nested?.summary?.reentrantSkips === 1
    && outer.summary.reentrantSkips === undefined
    && findDerivedDomainStatus(deriveDerivedDomainStatuses(fixture.player), 'w10-bake')?.status === 'current'
    && isDerivedInvalidationRunning(fixture.player) === false);

  const missing = runDerivedInvalidation(fixture.player, {
    trigger: 'manual', changedNodeIds: ['ghost-node-id'],
  }, {});
  ok('B10 未知节点进入 unresolved 诊断，不猜测、不写入',
    missing.ok === true
    && missing.plan.unresolvedChangedNodeIds.includes('ghost-node-id')
    && missing.providerResults.length === 0
    && missing.summary.writes === 0
    && missing.summary.unresolvedChangedNodes === 1);
}

{
  // 宏重应用服务：显式 derivedRuntime 只做最终复诊/补算，不破坏既有流水线结果字段。
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 20;
  player.addTrack('A', [-3, 0, 0]);
  player.addTrack('B', [3, 0, 0]);
  const action = player.addNode('A', {
    type: 'thrust_step', duration: 4, playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1',
  }, 4);
  action.convergeId = 'g1';
  const group = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 12 }, 4);
  group.convergeId = 'g1';
  player.subtitles = [{ id: 's1', time: 4, duration: 5.2, speaker: 'A', text: '长台词' }];
  const macroText = player.exportMacroLanguage();
  const pipeline = runMacroPlaybackPipeline(player, {
    text: macroText,
    convergeId: 'g1',
    atomic: true,
    confirm: true,
    derivedRuntime: true,
  });
  ok('B11 宏流水线 derivedRuntime 复诊接入且保持流水线结果可用',
    pipeline.ok === true
    && pipeline.serviceSchema === 'voxel.macro-playback-pipeline-service/v1'
    && pipeline.derivedRuntime?.ok === true
    && pipeline.derivedRuntime?.schema === DERIVED_INVALIDATION_RUNTIME_SCHEMA
    && pipeline.derivedRuntime?.trigger === 'macro-apply');
}

// ── C. CLI 子进程 E2E ────────────────────────────────────────────────────
console.log('C. CLI 子进程 E2E');
{
  const fixture = makeStaleW10Host();
  const projectText = `${JSON.stringify(fixture.player.exportProjectDocument({ name: 'wp14c-cli-fixture' }), null, 2)}\n`;
  const planText = durationPlan(fixture.attack.id, 5.9, 'wp14c-cli-apply');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp14c-cli-'));
  const projectPath = path.join(dir, 'project.voxel.json');
  const planPath = path.join(dir, 'plan.json');
  const outputPath = path.join(dir, 'out.voxel.json');
  const legacyOutPath = path.join(dir, 'legacy.voxel.json');
  fs.writeFileSync(projectPath, projectText, 'utf8');
  fs.writeFileSync(planPath, planText, 'utf8');

  try {
    const argsBase = [
      'cli.mjs', 'timing', 'apply', projectPath,
      '--plan', planPath,
      '--allow-ripple', '--allow-overwrite-manual',
    ];
    const withRuntime = spawnSync(process.execPath, [...argsBase, '--derived-runtime', '-o', outputPath, '--json'], {
      cwd: ROOT, encoding: 'utf8', windowsHide: true,
    });
    const receipt = JSON.parse(withRuntime.stdout || '{}');
    const reopened = createHeadlessCutPlayer(fs.readFileSync(outputPath, 'utf8')).player;
    ok('C1 CLI timing apply --derived-runtime 自动闭合 stale W10',
      withRuntime.status === 0
      && receipt.ok === true
      && receipt.derivedRuntime?.schema === DERIVED_INVALIDATION_RUNTIME_SCHEMA
      && providerRecord(receipt.derivedRuntime, 'w10-bake')?.applied === true
      && inspectW10DerivedArtifacts(reopened).summary.stale === 0,
      JSON.stringify(receipt.error || receipt.derivedRuntime || receipt));

    const legacy = spawnSync(process.execPath, [...argsBase, '-o', legacyOutPath, '--json'], {
      cwd: ROOT, encoding: 'utf8', windowsHide: true,
    });
    const legacyReceipt = JSON.parse(legacy.stdout || '{}');
    const legacyReopened = createHeadlessCutPlayer(fs.readFileSync(legacyOutPath, 'utf8')).player;
    ok('C2 不带 --derived-runtime 时保持 WP11 旧契约：stale bake 仍需显式修复',
      legacy.status === 0
      && legacyReceipt.ok === true
      && !('derivedRuntime' in legacyReceipt)
      && inspectW10DerivedArtifacts(legacyReopened).summary.stale === 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ── D. serve JSON-lines E2E ──────────────────────────────────────────────
console.log('D. serve JSON-lines E2E');
{
  const fixture = makeStaleW10Host();
  const projectText = `${JSON.stringify(fixture.player.exportProjectDocument({ name: 'wp14c-serve-fixture' }), null, 2)}\n`;
  const io = { readFile: () => projectText };
  let state = serve.initProjectSessionState();
  let rpcId = 0;
  async function call(method, params = {}) {
    const out = await serve.handleProjectMessage(
      JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
      state,
      io,
    );
    state = out.state;
    return out.response;
  }
  function unwrap(response) {
    if (!response?.ok) throw new Error(`${response?.error?.code}: ${response?.error?.message}`);
    return response.result;
  }

  unwrap(await call('project.open', { path: 'wp14c.voxel.json' }));
  const applied = unwrap(await call('timing.apply', {
    operations: [durationOperation(fixture.attack.id, 5.9, 'wp14c-serve-apply')],
    allowRipple: true,
    allowOverwriteManual: true,
    derivedRuntime: true,
    convergeId: 'g1',
  }));
  ok('D1 serve timing.apply(derivedRuntime) 返回运行时诊断并闭合 W10',
    applied.derivedRuntime?.ok === true
    && providerRecord(applied.derivedRuntime, 'w10-bake')?.applied === true
    && applied.derivedRuntime?.statusesAfter?.summary?.stale === 0);

  const doctor1 = unwrap(await call('combat.doctor'));
  ok('D2 serve 写后 W10 诊断 stale=0（current）', doctor1.summary.stale === 0);

  const undone = unwrap(await call('timing.undo', { derivedRuntime: true, convergeId: 'g1' }));
  const doctorUndo = unwrap(await call('combat.doctor'));
  ok('D3 serve timing.undo(derivedRuntime) 撤销后自动重算下游，W10 仍 current',
    undone.derivedRuntime?.ok === true
    && undone.derivedRuntime?.trigger === 'w9-undo'
    && doctorUndo.summary.stale === 0);

  const redone = unwrap(await call('timing.redo', { derivedRuntime: true, convergeId: 'g1' }));
  const doctorRedo = unwrap(await call('combat.doctor'));
  ok('D4 serve timing.redo(derivedRuntime) 重做后自动重算下游，W10 仍 current',
    redone.derivedRuntime?.ok === true
    && redone.derivedRuntime?.trigger === 'w9-redo'
    && doctorRedo.summary.stale === 0);

  // 旧契约对照：不带 derivedRuntime 的 timing.apply 仍只报告影响，不自动修复。
  const control = makeStaleW10Host();
  const controlText = `${JSON.stringify(control.player.exportProjectDocument({ name: 'wp14c-serve-control' }), null, 2)}\n`;
  let cState = serve.initProjectSessionState();
  async function callControl(method, params = {}) {
    const out = await serve.handleProjectMessage(
      JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
      cState,
      { readFile: () => controlText },
    );
    cState = out.state;
    return out.response;
  }
  unwrap(await callControl('project.open', { path: 'wp14c-control.voxel.json' }));
  const legacyApply = unwrap(await callControl('timing.apply', {
    operations: [durationOperation(control.attack.id, 5.9, 'wp14c-serve-control-apply')],
    allowRipple: true,
    allowOverwriteManual: true,
  }));
  const legacyDoctor = unwrap(await callControl('combat.doctor'));
  ok('D5 serve 默认不带 derivedRuntime 时仍不自动修复（不破坏旧契约）',
    legacyApply.derivedImpact?.summary?.impactedEdges === 1
    && legacyApply.derivedRuntime == null
    && legacyDoctor.summary.stale === 1);
}

console.log(`\nWP14-C judgment: ${passed} pass / ${failed} fail`);
process.exit(failed ? 1 : 0);