#!/usr/bin/env node
/**
 * P-w13-macro-bridge-atomic.mjs — WP13-C 宏应用桥接跨确认原子回滚
 *
 * 验证问题：
 *   WP13-B 只在显式 session.run({atomic:true}) 内提供检查点；真实「应用文本」走
 *   createMacroApplyStageBridge 的 pipeline，遇到确认闸门会分成多次点击，前一次点击已写入的
 *   阶段在后续点击失败时会残留。WP13-C 要求在桥接器启动 pipeline 时捕获一次运行级检查点，
 *   跨确认闸门保留；任一阶段失败且已有写入时，整组恢复到 pipeline 开始前。
 *
 *   A. 静态边界：桥接器复用 session checkpoint / summarizeCheckpointRestore，浏览器安全；html 显式 atomic:true。
 *   B. 假会话多确认闸门：第一个确认门 timing applied → 停在 coverage 确认门 → 第二个确认门
 *      coverage applied → schedule 失败 → 整组回滚到初始状态，检查点只捕获一次。
 *   C. 默认未开 atomic：同一脚本失败不回滚，保留旧行为；pipelineOptions.atomic 可显式覆盖。
 *   D. 确认阶段本身失败：此前自动 applied 的阶段被回滚。
 *   E. 受阻且无写入：不虚报 rolledBack。
 *   F. 确认间隔中外部改宿主导致 STAGE_PLAN_STALE：不拿旧检查点覆盖外部新状态，也不回滚。
 *   G. invalidate 丢弃检查点但不自动回滚已写入阶段。
 *   H. 真实 headless 宿主：timing 确认写入 4→5.2 → schedule 适配器失败 → 回滚后按 id 重新取节点
 *      时 duration=4、W9 历史清零、投影令牌还原；随后改用成功适配器重跑可正常完成。
 *
 * requires: none
 * sideEffect: none（只读内存夹具 + 读源文件）
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const u = (relative) => pathToFileURL(path.join(ROOT, relative)).href;

const bridgeMod = await import(u('js/macro-apply-stage-bridge.mjs'));
const sessionMod = await import(u('js/playback-stage-session.mjs'));
const { createHeadlessCutPlayer } = await import(u('lib/headless-cut-player.mjs'));
const { getTimingBatchHistory } = await import(u('js/timing-batch-transaction.mjs'));

const {
  MACRO_APPLY_PIPELINE_SCHEMA,
  createMacroApplyStageBridge,
} = bridgeMod;
const { computeProjectionToken } = sessionMod;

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

const FAKE_TOKEN = 'proj_fake_wp13c_00000000000001';

function envelope(stage, status, plan = {}) {
  return {
    schema: 'voxel.playback-stage-plan/v1',
    stage,
    status,
    projectionToken: FAKE_TOKEN,
    sessionRevision: 0,
    plan,
  };
}

function makeFakeSessionFactory(script, state, log) {
  return () => ({
    revision: 0,
    lastShotPlan: null,
    get token() {
      return `tok:${state.ops.join(',')}|${state.external || ''}`;
    },
    createCheckpoint() {
      log.checkpoints += 1;
      return {
        ok: true,
        schema: 'voxel.stage-transaction-checkpoint/v1',
        snapshot: JSON.parse(JSON.stringify(state)),
        w9History: null,
      };
    },
    restoreCheckpoint(checkpoint) {
      log.restores += 1;
      const snapshot = JSON.parse(JSON.stringify(checkpoint.snapshot));
      state.ops = snapshot.ops || [];
      state.external = snapshot.external || null;
      return { ok: true, restored: true, cleared: [] };
    },
    planStage(stage) {
      const spec = typeof script.plans?.[stage] === 'function'
        ? script.plans[stage](stage)
        : script.plans?.[stage];
      const result = spec === undefined ? envelope(stage, 'no-change', {}) : spec;
      if (stage === 'coverage' && result?.shotPlan) this.lastShotPlan = result.shotPlan;
      return result;
    },
    applyStage(stage, env) {
      log.apply.push({ stage, token: env.projectionToken });
      const spec = typeof script.applies?.[stage] === 'function'
        ? script.applies[stage](stage)
        : script.applies?.[stage];
      if (spec) return spec;
      state.ops.push(stage);
      this.revision += 1;
      return { ok: true, applied: true, stage };
    },
    reproject() {
      log.reproject += 1;
      this.revision += 1;
      return { changed: false };
    },
    isStale(env) {
      return Boolean(script.isStale && script.isStale(env, state));
    },
  });
}

function scriptCrossConfirm() {
  return {
    plans: {
      timing: envelope('timing', 'needs-confirmation', {
        operations: [{ op: 'timing.shiftTimelineRange', risk: 'ripple', requiresConfirmation: true, idempotencyKey: 't1' }],
      }),
      coverage: envelope('coverage', 'needs-confirmation', {
        ok: true,
        operations: [
          { op: 'coverage.cutOnTurn', idempotencyKey: 'c1', selected: true, requiresConfirmation: false },
          { op: 'coverage.reactionShot', idempotencyKey: 'c2', selected: true, requiresConfirmation: true },
        ],
      }),
      schedule: envelope('schedule', 'ready', { status: 'ready' }),
      'w10-refresh': envelope('w10-refresh', 'no-change', { pendingEdges: [] }),
    },
    applies: {
      schedule: { ok: false, code: 'schedule-write-denied' },
    },
  };
}

// ── A. 静态边界与接线 ────────────────────────────────────────────────────
console.log('A. 静态边界与 html 接线');
{
  const bridgeSrc = fs.readFileSync(path.join(ROOT, 'js/macro-apply-stage-bridge.mjs'), 'utf8');
  const bridgeCode = bridgeSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  ok('A1 桥接器浏览器安全：不 import node:/lib/，不触碰 DOM，不 import macro-system',
    !/from\s+['"]node:/.test(bridgeCode)
    && !/from\s+['"]\.\.\/lib\//.test(bridgeCode)
    && !/\bdocument\./.test(bridgeCode)
    && !/\bwindow\./.test(bridgeCode)
    && !/macro-system\.js/.test(bridgeCode)
    && !/importMacroLanguage/.test(bridgeCode),
    'bridge crossed browser boundary');
  ok('A2 复用 WP13-B 检查点与摘要器，不另写恢复算法',
    /from\s*'\.\/stage-transaction-checkpoint\.mjs(?:\?v=[^']*)?'/.test(bridgeCode)
    && bridgeCode.includes('summarizeCheckpointRestore')
    && bridgeCode.includes('session.createCheckpoint()')
    && bridgeCode.includes('session.restoreCheckpoint(run.checkpoint)')
    && !/captureTimelineState|restoreTimelineState/.test(bridgeCode),
    'bridge must reuse session checkpoint');
  ok('A3 原子模式由桥接 options.atomic 或 pipelineOptions.atomic 显式开启（默认保持旧行为）',
    /const bridgeAtomic = options\.atomic === true;/.test(bridgeCode)
    && /pipelineOptions\.atomic !== undefined/.test(bridgeCode)
    && bridgeCode.includes('pipelineRun.atomic === true'));
  ok('A4 html 创建桥接器显式开启 w10RepairGate + atomic，并升版 import 版本戳',
    html.includes('createMacroApplyStageBridge(player, { w10RepairGate: true, atomic: true })')
    && /import\s*\{\s*createMacroApplyStageBridge\s*\}\s*from\s*'\.\/js\/macro-apply-stage-bridge\.mjs\?v=\d{12}'/.test(html));
}

// ── B. 假会话跨两个确认闸门的原子回滚 ───────────────────────────────────
console.log('B. 假会话：跨确认闸门失败后整组回滚');
{
  const state = { ops: [], external: null };
  const log = { apply: [], checkpoints: 0, restores: 0, reproject: 0 };
  const script = scriptCrossConfirm();
  const bridge = createMacroApplyStageBridge({ fake: true }, {
    atomic: true,
    createSession: makeFakeSessionFactory(script, state, log),
  });
  const preview = bridge.previewPipelineAfterMacroApply('multi-text', {});
  ok('B1 启动 pipeline 即捕获一次运行级检查点，停在 timing 确认门',
    preview.pipeline === true && preview.mode === 'needs-confirm' && preview.pending.stage === 'timing'
    && preview.atomic === true && preview.atomicCheckpointAvailable === true
    && preview.rolledBack === false && preview.rolledBackStages.length === 0
    && log.checkpoints === 1 && state.ops.length === 0 && bridge.status().atomicRun === true,
    JSON.stringify({ preview, log, state }));

  const c1 = bridge.confirmPending('multi-text', { allowRipple: true, allowConfirmation: true });
  ok('B2 第一次确认：timing 写入后停在 coverage 确认门，检查点不重复捕获',
    c1.handled === true && c1.mode === 'needs-confirm' && c1.ok === true
    && c1.pending && c1.pending.stage === 'coverage'
    && c1.atomic === true && c1.rolledBack === false
    && state.ops.join(',') === 'timing' && log.checkpoints === 1 && log.restores === 0,
    JSON.stringify({ c1, log, state }));

  const c2 = bridge.confirmPending('multi-text', { allowRipple: true, allowConfirmation: true });
  ok('B3 第二次确认：coverage 写入后 schedule 失败 → 回滚到 pipeline 开始前，撤销 timing+coverage',
    c2.handled === true && c2.mode === 'completed' && c2.ok === false
    && c2.atomic === true && c2.rolledBack === true
    && c2.rolledBackStages.join(',') === 'timing,coverage'
    && c2.failureStage === 'schedule' && c2.failureCode === 'schedule-write-denied'
    && c2.tokenRestored === true && c2.code === 'schedule-write-denied'
    && c2.applied === false && c2.appliedAny === false
    && c2.pending === null && state.ops.length === 0
    && log.checkpoints === 1 && log.restores === 1
    && /原子回滚/.test(c2.statusText), JSON.stringify({ c2, log, state }));
  ok('B4 回滚后桥接器不再处于 atomicRun，可重新开始新的 pipeline',
    bridge.hasPending() === false && bridge.status().atomicRun === false
    && bridge.status().atomicCheckpointAvailable === false);
}

// ── C. 默认非原子行为保持 ───────────────────────────────────────────────
console.log('C. 默认未开 atomic：保持旧行为；pipelineOptions 可覆盖');
{
  const state = { ops: [], external: null };
  const log = { apply: [], checkpoints: 0, restores: 0, reproject: 0 };
  const bridge = createMacroApplyStageBridge({ fake: true }, {
    createSession: makeFakeSessionFactory(scriptCrossConfirm(), state, log),
  });
  bridge.previewPipelineAfterMacroApply('multi-text', {});
  bridge.confirmPending('multi-text', { allowRipple: true, allowConfirmation: true });
  const res = bridge.confirmPending('multi-text', { allowRipple: true, allowConfirmation: true });
  ok('C1 默认失败不回滚：atomic/rolledBack 不出现，timing+coverage 写入保留',
    res.ok === false && res.atomic === undefined && res.rolledBack === undefined
    && state.ops.join(',') === 'timing,coverage'
    && log.checkpoints === 0 && log.restores === 0,
    JSON.stringify({ res, state, log }));

  const state2 = { ops: [], external: null };
  const log2 = { apply: [], checkpoints: 0, restores: 0, reproject: 0 };
  const bridge2 = createMacroApplyStageBridge({ fake: true }, {
    createSession: makeFakeSessionFactory(scriptCrossConfirm(), state2, log2),
  });
  const p = bridge2.previewPipelineAfterMacroApply('multi-text', {}, { atomic: true });
  ok('C2 pipelineOptions.atomic=true 可在单次调用显式覆盖桥接默认值',
    p.atomic === true && p.atomicCheckpointAvailable === true
    && log2.checkpoints === 1 && bridge2.status().atomicRun === true,
    JSON.stringify({ p, log2 }));
}

// ── D. 确认阶段本身失败，回滚之前自动应用的阶段 ─────────────────────────
console.log('D. 确认阶段失败：回滚此前自动应用阶段');
{
  const state = { ops: [], external: null };
  const log = { apply: [], checkpoints: 0, restores: 0, reproject: 0 };
  const script = {
    plans: {
      timing: envelope('timing', 'ready', { operations: [{ op: 'timing.setNodeDuration', idempotencyKey: 't1', risk: 'safe' }] }),
      coverage: envelope('coverage', 'needs-confirmation', {
        ok: true,
        operations: [{ op: 'coverage.cutOnTurn', idempotencyKey: 'c1', selected: true, requiresConfirmation: true }],
      }),
      schedule: envelope('schedule', 'no-change', { code: 'schedule-no-walk-needed' }),
      'w10-refresh': envelope('w10-refresh', 'no-change', {}),
    },
    applies: {
      coverage: { ok: false, code: 'coverage-write-denied' },
    },
  };
  const bridge = createMacroApplyStageBridge({ fake: true }, {
    atomic: true,
    createSession: makeFakeSessionFactory(script, state, log),
  });
  const p = bridge.previewPipelineAfterMacroApply('d-text', {});
  const previewStateOps = state.ops.join(',');
  const previewRestores = log.restores;
  const c = bridge.confirmPending('d-text', { allowConfirmation: true, allowRipple: true });
  ok('D1 自动应用的 timing 在 coverage 确认失败后被整组回滚',
    p.mode === 'needs-confirm' && p.atomic === true && p.rolledBack === false
    && p.appliedStages.join(',') === 'timing'
    && previewStateOps === 'timing' && previewRestores === 0
    && c.handled === true && c.ok === false && c.code === 'coverage-write-denied'
    && c.atomic === true && c.rolledBack === true && c.rolledBackStages.join(',') === 'timing'
    && c.applied === false && c.appliedAny === false
    && c.failureStage === 'coverage' && c.tokenRestored === true
    && c.stages.find((s) => s.stage === 'timing')?.rolledBack === true
    && state.ops.length === 0 && log.restores === 1,
    JSON.stringify({ p, c, state, log }));
}

// ── E. 受阻且无写入：不虚报 rolledBack ───────────────────────────────────
console.log('E. 无写入失败不虚报回滚');
{
  const state = { ops: [], external: null };
  const log = { apply: [], checkpoints: 0, restores: 0, reproject: 0 };
  const script = {
    plans: {
      timing: envelope('timing', 'blocked', { applyBlockedReason: 'group-window-unresolved', operations: [] }),
    },
  };
  const bridge = createMacroApplyStageBridge({ fake: true }, {
    atomic: true,
    createSession: makeFakeSessionFactory(script, state, log),
  });
  const res = bridge.previewPipelineAfterMacroApply('blocked-text', {});
  ok('E1 timing 受阻且未写入：ok=false、rolledBack=false、rolledBackStages=[]，不调用 restore',
    res.mode === 'completed' && res.ok === false && res.atomic === true
    && res.rolledBack === false && res.rolledBackStages.length === 0
    && res.failureStage === 'timing' && res.failureCode === 'group-window-unresolved'
    && log.restores === 0 && state.ops.length === 0,
    JSON.stringify({ res, log, state }));
}

// ── F. 确认间隔中宿主被改：STALE 优先，不覆盖外部状态 ───────────────────
console.log('F. STALE 屏障优先于旧检查点');
{
  const state = { ops: [], external: null };
  const log = { apply: [], checkpoints: 0, restores: 0, reproject: 0 };
  const script = scriptCrossConfirm();
  script.stale = false;
  script.isStale = () => script.stale === true;
  const bridge = createMacroApplyStageBridge({ fake: true }, {
    atomic: true,
    createSession: makeFakeSessionFactory(script, state, log),
  });
  bridge.previewPipelineAfterMacroApply('stale-text', {});
  const c1 = bridge.confirmPending('stale-text', { allowRipple: true, allowConfirmation: true });
  state.external = 'user-edit';
  script.stale = true;
  const c2 = bridge.confirmPending('stale-text', { allowRipple: true, allowConfirmation: true });
  ok('F1 第二次确认检测到 STALE：不回滚、不覆盖外部编辑；已写入 timing 留在宿主，检查点丢弃',
    c1.mode === 'needs-confirm' && c1.pending?.stage === 'coverage'
    && state.ops.join(',') === 'timing'
    && c2.handled === true && c2.ok === false && c2.code === 'STAGE_PLAN_STALE'
    && c2.pipeline === true && c2.rolledBack === undefined
    && state.ops.join(',') === 'timing' && state.external === 'user-edit'
    && log.restores === 0 && bridge.hasPending() === false
    && bridge.status().atomicRun === false,
    JSON.stringify({ c2, state, log, status: bridge.status() }));
}

// ── G. invalidate 丢弃检查点但不自动回滚 ────────────────────────────────
console.log('G. invalidate 语义：丢弃检查点，不覆盖已写入阶段');
{
  const state = { ops: [], external: null };
  const log = { apply: [], checkpoints: 0, restores: 0, reproject: 0 };
  const bridge = createMacroApplyStageBridge({ fake: true }, {
    atomic: true,
    createSession: makeFakeSessionFactory(scriptCrossConfirm(), state, log),
  });
  bridge.previewPipelineAfterMacroApply('inv-text', {});
  bridge.confirmPending('inv-text', { allowRipple: true, allowConfirmation: true });
  const before = state.ops.join(',');
  bridge.invalidate();
  ok('G1 invalidate 后 hasPending=false、atomicRun=false，已写入 timing 保留且未调用 restore',
    before === 'timing' && bridge.hasPending() === false
    && bridge.status().atomicRun === false && bridge.status().atomicCheckpointAvailable === false
    && state.ops.join(',') === 'timing' && log.restores === 0,
    JSON.stringify({ state, log, status: bridge.status() }));
}

// ── H. 真实 headless 宿主：跨确认失败回滚 + 重跑成功 ────────────────────
console.log('H. 真实宿主：timing 确认写入 → schedule 失败 → 原子回滚 → 修正后重跑');
{
  const cues = [
    { cueId: 'c-a-3', start: 4.0, end: 9.2, speaker: 'A', text: '长台词' },
    { cueId: 'c-b-1', start: 10.0, end: 11.0, speaker: 'B', text: '第二句' },
  ];
  const { player: host } = createHeadlessCutPlayer();
  host.tailDuration = 20;
  host.addTrack('A', [-3, 0, 0]);
  host.addTrack('B', [3, 0, 0]);
  const action = host.addNode('A', {
    type: 'combo', duration: 4, playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1',
  }, 4);
  action.convergeId = 'g1';
  const actionId = action.id;
  const group = host.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 12 }, 4);
  group.convergeId = 'g1';
  const initialToken = computeProjectionToken(host);
  const findAction = () => host.tracks.flatMap((track) => track.nodes || []).find((node) => node.id === actionId) || null;
  let failSchedule = true;
  const bridge = createMacroApplyStageBridge(host, {
    atomic: true,
    // WP18-1：原子回滚用例需要 schedule 真正进入 apply；显式保留成员顺序推断，
    // 生产默认无走位意图时跳过 schedule（由 P-w18-1 锁定）。
    defaults: { convergeId: 'g1', cues, autoMoverFromMemberOrder: true },
    scheduleApply: () => (failSchedule ? { ok: false, code: 'schedule-test-fail' } : { ok: true, applied: true }),
  });
  const preview = bridge.previewPipelineAfterMacroApply('text-v1', {});
  ok('H1 真实宿主 preview 停在 timing 确认门，已捕获检查点且未写入',
    preview.mode === 'needs-confirm' && preview.atomic === true && preview.atomicCheckpointAvailable === true
    && preview.pending?.stage === 'timing' && findAction().duration === 4
    && getTimingBatchHistory(host).undo === 0,
    JSON.stringify({ preview, dur: findAction().duration, history: getTimingBatchHistory(host) }));

  const failed = bridge.confirmPending('text-v1', { allowRipple: true, allowConfirmation: true });
  const actionAfterFail = findAction();
  ok('H2 确认后 timing 写入随即 schedule 失败：整组回滚，按 id 重取节点 duration 回到 4，W9 历史清零，令牌还原',
    failed.handled === true && failed.mode === 'completed' && failed.ok === false
    && failed.atomic === true && failed.rolledBack === true
    && failed.rolledBackStages.join(',') === 'timing'
    && failed.failureStage === 'schedule' && failed.failureCode === 'schedule-test-fail'
    && failed.tokenRestored === true
    && actionAfterFail && actionAfterFail.duration === 4
    && getTimingBatchHistory(host).undo === 0
    && host.cameraTrack.nodes.length === 1
    && bridge.status().atomicRun === false
    && /原子回滚/.test(failed.statusText),
    JSON.stringify({ failed, dur: actionAfterFail?.duration, history: getTimingBatchHistory(host), status: bridge.status() }));
  ok('H3 回滚后宿主投影令牌与会话令牌都回到初始值',
    computeProjectionToken(host) === initialToken
    && bridge.status().sessionToken === initialToken,
    JSON.stringify({ initialToken, hostToken: computeProjectionToken(host), sessionToken: bridge.status().sessionToken }));

  failSchedule = false;
  const retryPreview = bridge.previewPipelineAfterMacroApply('text-v1', {});
  const retry = bridge.confirmPending('text-v1', { allowRipple: true, allowConfirmation: true });
  const actionAfterRetry = findAction();
  const modeByStage = Object.fromEntries((retry.stages || []).map((s) => [s.stage, s.mode]));
  ok('H4 回滚后改用成功适配器重跑：timing/schedule 正常应用，不再残留半状态或幂等表污染',
    retryPreview.mode === 'needs-confirm' && retryPreview.atomic === true
    && retry.handled === true && retry.ok === true && retry.mode === 'completed'
    && retry.atomic === true && retry.rolledBack === false && retry.rolledBackStages.length === 0
    && actionAfterRetry && Math.abs(actionAfterRetry.duration - 5.2) < 1e-6
    && modeByStage.timing === 'applied' && modeByStage.schedule === 'applied'
    && getTimingBatchHistory(host).undo >= 1,
    JSON.stringify({ retry, modeByStage, dur: actionAfterRetry?.duration, history: getTimingBatchHistory(host) }));
}

console.log(`PASS P-w13-macro-bridge-atomic: ${passed}/${failed}`);
console.log(JSON.stringify({ judgment: 'P-w13-macro-bridge-atomic', passed, failed }));
process.exit(failed ? 1 : 0);