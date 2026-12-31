#!/usr/bin/env node
/**
 * P-w12-macro-apply-pipeline.mjs — W11 WP12-J：宏应用全阶段自动串联（timing → coverage → schedule → w10-refresh）。
 *
 * 验证问题：
 *   WP12-I 只把 #macroApplyBtn 接到阶段会话的 timing 单阶段；coverage / schedule / w10-refresh 仍要靠
 *   CLI/serve 或手工点击分别触发。WP12-J 要求在「应用文本」之后的代码层路径里，用同一个阶段会话按序
 *   推进四个阶段：自动可写的直接写，需要确认的逐闸门暂停/二次点击继续，可选阶段不适用/受阻只记录不阻塞，
 *   W10 默认只报告待修复边，且阶段写入后 refreshAll 规范化过的文本要重绑，避免下一道闸门必然 macro-text-changed。
 *
 *   A. 静态边界与接线：桥接模块浏览器安全、复用 WP12-E/F/G 既有模块、不重写算法；html helper 接
 *      previewPipelineAfterMacroApply + rebindPendingText；#macroApplyBtn / WP11 / WP6 红线不变。
 *   B. 阶段分类纯函数：coverage / schedule / w10-refresh 的 ready / needs-confirm / skipped / no-change / report-only 分支。
 *   C. 真实 CutPlayer 夹具：timing 挂起 → 文本变化拒绝 → rebind 后确认 → 同会话自动继续 coverage（跳过）
 *      → schedule（真实走位写入）→ w10（无变更）；STALE 屏障；双人夹具 coverage 自动写入 3 个镜头。
 *   D. 假会话闸门/失败/跳过：多确认闸门逐次推进（timing 确认后停在 coverage 确认）；确认阶段失败即停；
 *      timing 受阻仍记录后续阶段；w10 仅报告不写；显式授权 repairW10 才走 ready；schedule adapter 自动注入。
 *   E. 浏览器验收归档：真实 5010 页面三组夹具（timing 确认后 schedule 应用 / coverage+schedule 单次自动应用 /
 *      coverage 真实失败显式标红）+ 控制台/网络零异常。
 *
 * requires: none
 * sideEffect: none（只读内存夹具 + 读源文件/归档 JSON）
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const ASSET_V = JSON.parse(fs.readFileSync(path.join(ROOT, 'asset-version.json'), 'utf8')).v;
const u = (relative) => pathToFileURL(path.join(ROOT, relative)).href + `?v=${ASSET_V}`;

const bridgeMod = await import(u('js/macro-apply-stage-bridge.mjs'));
const { hostScheduleApplyAdapter } = await import(u('js/schedule-auto-orchestration.mjs'));
const { CutPlayer } = await import(u('js/cut-player.js'));
const { createDualShotPlayer, W8_FIXTURE_CONVERGE_ID } = await import(u('js/testing-w8-dual-shot.mjs'));

const {
  MACRO_APPLY_STAGE_BRIDGE_SCHEMA,
  MACRO_APPLY_PIPELINE_SCHEMA,
  MACRO_APPLY_PIPELINE_STAGES,
  classifyCoverageStageEnvelope,
  classifyScheduleStageEnvelope,
  classifyW10StageEnvelope,
  createMacroApplyStageBridge,
} = bridgeMod;

CutPlayer.prototype._init = function initWp12jPipeline() {};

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

const PIPELINE_TOKEN = 'proj_fake_0000000000000001';
const TOKEN_FAKE = 'proj_fake_0000000000000002';

function envelope(stage, status, plan, token = PIPELINE_TOKEN) {
  return {
    schema: 'voxel.playback-stage-plan/v1',
    stage,
    status,
    projectionToken: token,
    sessionRevision: 0,
    plan,
  };
}

function makeDualPipelinePlayer() {
  const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  player.addTrack('A');
  player.addTrack('B');
  const action = player.addNode('A', {
    type: 'combo', duration: 4, playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1',
  }, 4);
  action.convergeId = 'g1';
  player.tracks[0].position = [-3, 0, 0];
  player.tracks[1].position = [3, 0, 0];
  const group = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 12 }, 4);
  group.convergeId = 'g1';
  player.tailDuration = 20;
  return { player, action };
}

const DUAL_TIMING_CUES = [
  { cueId: 'c-a-3', start: 4.0, end: 9.2, speaker: 'A', text: '长台词' },
  { cueId: 'c-b-1', start: 10.0, end: 11.0, speaker: 'B', text: '第二句' },
];

const DUAL_SHOT_CUES = [
  { cueId: 'c-a-1', start: 1.0, end: 1.6, speaker: 'A', text: '第一句' },
  { cueId: 'c-b-1', start: 2.0, end: 2.8, speaker: 'B', text: '第二句' },
  { cueId: 'c-a-2', start: 3.6, end: 4.4, speaker: 'A', text: '回应' },
];

// ── A. 静态边界与接线 ────────────────────────────────────────────────────
console.log('A. 静态边界与 html 接线');
{
  const bridgeSrc = fs.readFileSync(path.join(ROOT, 'js/macro-apply-stage-bridge.mjs'), 'utf8');
  const bridgeCode = bridgeSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');

  ok('A1 桥接模块浏览器安全：不 import node:/lib/，不触碰 DOM，不 import macro-system',
    !/from\s+['"]node:/.test(bridgeCode)
    && !/from\s+['"]\.\.\/lib\//.test(bridgeCode)
    && !/\bdocument\./.test(bridgeCode)
    && !/\bwindow\./.test(bridgeCode)
    && !/macro-system\.js/.test(bridgeCode)
    && !/importMacroLanguage/.test(bridgeCode),
    'bridge crossed browser boundary');

  ok('A2 复用既有阶段模块（WP12-E session + WP12-G hostScheduleApplyAdapter），不新增第二套算法',
    /import\s*\{\s*createPlaybackStageSession\s*\}\s*from\s*'\.\/playback-stage-session\.mjs(?:\?v=[^']*)?'/.test(bridgeCode)
    && /import\s*\{\s*hostScheduleApplyAdapter\s*\}\s*from\s*'\.\/schedule-auto-orchestration\.mjs(?:\?v=[^']*)?'/.test(bridgeCode)
    && !/dialogue-timing-plan|buildCoverageAutoPlan|buildScheduleAutoPlan/.test(bridgeCode),
    'bridge must delegate to existing stage modules');

  ok('A3 流水线阶段常量顺序：timing → coverage → schedule → w10-refresh',
    MACRO_APPLY_PIPELINE_SCHEMA === 'voxel.macro-apply-pipeline/v1'
    && JSON.stringify(MACRO_APPLY_PIPELINE_STAGES) === JSON.stringify(['timing', 'coverage', 'schedule', 'w10-refresh']),
    JSON.stringify(MACRO_APPLY_PIPELINE_STAGES));

  ok('A4 html 接线：pipeline preview + pending 重绑 + 输入失效 + 确认入口',
    /previewPipelineAfterMacroApply\(currentText, resolved\.options\)/.test(html)
    && /function __wp12RebindPendingToEditor\(\)/.test(html)
    && /rebindPendingText\(el\.value\)/.test(html)
    && /function __wp12TryConfirmPendingMacroTiming\(text\)/.test(html)
    && /function __wp12AfterMacroAppliedTiming\(text, appliedMsg\)/.test(html)
    && /addEventListener\('input'[\s\S]{0,240}__wp12MacroStageBridge\.invalidate\(\)/.test(html),
    'missing WP12-J wiring');

  const start = html.indexOf("getElementById('macroApplyBtn')");
  const block = start >= 0 ? html.slice(start, start + 3600) : '';
  ok('A5 #macroApplyBtn 块保持 WP11 红线与 3600 字符预算',
    block.includes('applyMacroTextPreservingScheduling(text)')
    && /保留|播放策略/.test(block)
    && !/importMacroLanguage\(text\)/.test(block)
    && block.includes('__wp12TryConfirmPendingMacroTiming(text)')
    && block.includes('__wp12AfterMacroAppliedTiming(text, appliedMsg)')
    && block.length <= 3600,
    `blockLen=${block.length}`);

  const w6StartMarker = "document.getElementById('macroApplyBtn').addEventListener('click'";
  const w6Start = html.indexOf(w6StartMarker);
  const w6End = html.indexOf('} catch (e) {', w6Start);
  const w6Block = w6Start >= 0 && w6End > w6Start ? html.slice(w6Start, w6End) : '';
  ok('A6 P-w6 换装刷新顺序不变（refreshAll 后 __cpOutfitPanel.refresh 在同一 try 内）',
    w6Block.includes('player.applyMacroTextPreservingScheduling(text)')
    && /refreshAll\(\);[\s\S]*__cpOutfitPanel\.refresh\(\)/.test(w6Block)
    && w6Block.includes('catch (outfitRefreshErr)'),
    'P-w6-outfit-ui-sync redline broken');
}

// ── B. 阶段分类纯函数 ────────────────────────────────────────────────────
console.log('B. coverage / schedule / w10 阶段分类');
{
  const covInvalid = classifyCoverageStageEnvelope(null);
  ok('B1 coverage 无效信封 → invalid',
    covInvalid.mode === 'invalid' && covInvalid.code === 'invalid-coverage-envelope', JSON.stringify(covInvalid));

  const covNoDialogue = classifyCoverageStageEnvelope(envelope('coverage', 'no-change', { ok: false, code: 'no-dialogue-cues', operations: [] }));
  ok('B2 coverage no-dialogue-cues → no-change（不算失败）',
    covNoDialogue.mode === 'no-change' && covNoDialogue.code === 'no-dialogue-cues', JSON.stringify(covNoDialogue));

  const covBlocked = classifyCoverageStageEnvelope(envelope('coverage', 'blocked', { ok: false, code: 'auto-role-binding-unresolved', operations: [] }));
  ok('B3 coverage 绑定不完整 → skipped 且带原因码（可选增强不阻塞宏应用）',
    covBlocked.mode === 'skipped' && covBlocked.code === 'auto-role-binding-unresolved' && /跳过/.test(covBlocked.statusText),
    JSON.stringify(covBlocked));

  const covConfirm = classifyCoverageStageEnvelope(envelope('coverage', 'ready', {
    ok: true,
    operations: [
      { op: 'coverage.cutOnTurn', idempotencyKey: 'c1', selected: true, requiresConfirmation: false },
      { op: 'coverage.reactionShot', idempotencyKey: 'c2', selected: true, requiresConfirmation: true },
    ],
  }));
  ok('B4 coverage 含任意 requiresConfirmation 操作 → 强制 needs-confirm（即使信封 status=ready）',
    covConfirm.mode === 'needs-confirm' && covConfirm.confirmCount === 1 && covConfirm.operationCount === 2
    && /再点「应用文本」确认/.test(covConfirm.statusText),
    JSON.stringify(covConfirm));

  const covReady = classifyCoverageStageEnvelope(envelope('coverage', 'ready', {
    ok: true,
    operations: [{ op: 'coverage.cutOnTurn', idempotencyKey: 'c1', selected: true, requiresConfirmation: false }],
  }));
  ok('B5 coverage 全安全操作 → ready 自动应用',
    covReady.mode === 'ready' && covReady.operationCount === 1, JSON.stringify(covReady));

  const schNoChange = classifyScheduleStageEnvelope(envelope('schedule', 'no-change', { code: 'schedule-no-walk-needed' }));
  const schBlocked = classifyScheduleStageEnvelope(envelope('schedule', 'blocked', { code: 'schedule-intent-unresolved' }));
  const schConfirm = classifyScheduleStageEnvelope(envelope('schedule', 'needs-confirmation', { status: 'need-ripple' }));
  const schReady = classifyScheduleStageEnvelope(envelope('schedule', 'ready', { status: 'ready' }));
  ok('B6 schedule 四态：no-change / skipped / needs-confirm / ready 分类正确',
    schNoChange.mode === 'no-change'
    && schBlocked.mode === 'skipped' && schBlocked.code === 'schedule-intent-unresolved'
    && schConfirm.mode === 'needs-confirm' && /ripple/.test(schConfirm.statusText)
    && schReady.mode === 'ready',
    JSON.stringify({ schNoChange, schBlocked, schConfirm, schReady }));

  const w10Invalid = classifyW10StageEnvelope(null);
  const w10None = classifyW10StageEnvelope(envelope('w10-refresh', 'no-change', { pendingEdges: [] }));
  const w10Report = classifyW10StageEnvelope(envelope('w10-refresh', 'needs-repair', {
    pendingEdges: [{ edgeId: 'edge-1' }, { edgeId: 'edge-2' }],
  }));
  const w10Ready = classifyW10StageEnvelope(envelope('w10-refresh', 'needs-repair', {
    pendingEdges: [{ edgeId: 'edge-1' }],
  }), { allowW10Repair: true, repairW10: () => ({ ok: true }) });
  ok('B7 W10 分类：invalid / no-change / 默认 report-only（解析 pendingEdges 对象）/ 显式授权才 ready',
    w10Invalid.mode === 'invalid'
    && w10None.mode === 'no-change'
    && w10Report.mode === 'report-only' && w10Report.pendingCount === 2
    && w10Report.pendingEdges.join(',') === 'edge-1,edge-2' && w10Report.code === 'w10-repair-not-authorized'
    && w10Ready.mode === 'ready' && w10Ready.pendingCount === 1,
    JSON.stringify({ w10Invalid, w10None, w10Report, w10Ready }));
}

// ── C. 真实 CutPlayer 夹具 ───────────────────────────────────────────────
console.log('C. 真实 CutPlayer 夹具：确认门 → 后续阶段自动串联');
{
  const { player, action } = makeDualPipelinePlayer();
  const bridge = createMacroApplyStageBridge(player, {
    // WP18-1：本用例专门验证“确认后 schedule 自动写入”的旧流水线推进，
    // 显式保留成员顺序推断；生产自动入口默认关闭该猜测（见 P-w18-1）。
    defaults: { convergeId: 'g1', cues: DUAL_TIMING_CUES, autoMoverFromMemberOrder: true },
  });
  const r1 = bridge.previewPipelineAfterMacroApply('text-v1', {});
  const pendingOps1 = r1.pending ? r1.pending.operationCount : 0;
  ok('C1 首次预览：停在 timing 确认闸门，不写入，不挂后续阶段记录',
    r1.pipeline === true && r1.schema === MACRO_APPLY_PIPELINE_SCHEMA
    && r1.mode === 'needs-confirm' && r1.needsConfirm === true
    && r1.pending && r1.pending.stage === 'timing' && r1.pending.pipeline === true
    && pendingOps1 >= 1 && r1.pending.confirmCount === pendingOps1
    && r1.appliedAny === false && r1.stages.length === 0 && r1.ok === true
    && action.duration === 4 && typeof player.applyScheduleTransaction === 'function',
    JSON.stringify({ mode: r1.mode, pending: r1.pending, dur: action.duration }));

  const changed = bridge.confirmPending('text-changed', { allowRipple: true, allowConfirmation: true });
  ok('C2 文本变化 → macro-text-changed 拒绝且作废 pending，host 未写',
    changed.handled === false && changed.code === 'macro-text-changed'
    && bridge.hasPending() === false && action.duration === 4,
    JSON.stringify(changed));

  const r2 = bridge.previewPipelineAfterMacroApply('text-v1', {});
  ok('C3a 重新预览再次挂起 timing 确认门',
    r2.mode === 'needs-confirm' && r2.pending.stage === 'timing' && bridge.hasPending() === true,
    JSON.stringify(r2.pending));

  const rebounded = bridge.rebindPendingText('text-v1-normalized');
  const summaryAfterRebind = bridge.pendingSummary();
  ok('C3b rebindPendingText 将 pending 重绑到 refreshAll 规范化后的文本，pendingSummary 暴露 stage/pipeline',
    rebounded === true && summaryAfterRebind.text === 'text-v1-normalized'
    && summaryAfterRebind.stage === 'timing' && summaryAfterRebind.pipeline === true,
    JSON.stringify(summaryAfterRebind));

  const r3 = bridge.confirmPending('text-v1-normalized', { allowRipple: true, allowConfirmation: true });
  const walkNodes = player.tracks.flatMap((track) => (track.nodes || []).filter((n) => n.type === 'walk'));
  const modeByStage = Object.fromEntries((r3.stages || []).map((s) => [s.stage, s.mode]));
  const timingRec = (r3.stages || []).find((s) => s.stage === 'timing');
  const covRec = (r3.stages || []).find((s) => s.stage === 'coverage');
  ok('C3c 二次确认后同会话自动推进：timing applied → coverage skipped → schedule applied → w10 无变更',
    r3.handled === true && r3.applied === true && r3.confirmedStage === 'timing'
    && r3.mode === 'completed' && r3.ok === true && r3.pending === null && bridge.hasPending() === false
    && modeByStage.timing === 'applied' && timingRec.operationCount === pendingOps1
    && modeByStage.coverage === 'skipped' && covRec.code === 'coverage-binding-incomplete'
    && modeByStage.schedule === 'applied' && modeByStage['w10-refresh'] === 'no-change'
    && action.duration === 5.2 && walkNodes.length === 1
    && /全阶段/.test(r3.statusText) && new RegExp(`时长 ${pendingOps1} 项已应用`).test(r3.statusText)
    && /调度 走位已应用/.test(r3.statusText),
    JSON.stringify({ modeByStage, dur: action.duration, walk: walkNodes.length, status: r3.statusText }));

  const staleCase = makeDualPipelinePlayer();
  const staleBridge = createMacroApplyStageBridge(staleCase.player, {
    defaults: { convergeId: 'g1', cues: DUAL_TIMING_CUES },
  });
  const stalePrev = staleBridge.previewPipelineAfterMacroApply('stale-text', {});
  staleCase.action.duration = 4.6;
  const staleRes = staleBridge.confirmPending('stale-text', { allowRipple: true, allowConfirmation: true });
  ok('C4 流水线 STALE 屏障：挂起后宿主变化 → STAGE_PLAN_STALE，不覆盖新值 4.6，pending 清空',
    stalePrev.mode === 'needs-confirm'
    && staleRes.handled === true && staleRes.ok === false && staleRes.code === 'STAGE_PLAN_STALE'
    && staleRes.stage === 'timing' && staleRes.pipeline === true
    && staleCase.action.duration === 4.6 && staleBridge.hasPending() === false,
    JSON.stringify({ code: staleRes.code, dur: staleCase.action.duration, pending: staleBridge.hasPending() }));

  const { player: dualPlayer } = createDualShotPlayer(CutPlayer);
  dualPlayer.tailDuration = 30;
  const camBefore = dualPlayer.cameraTrack.nodes.length;
  const dualBridge = createMacroApplyStageBridge(dualPlayer, {
    defaults: {
      convergeId: W8_FIXTURE_CONVERGE_ID,
      cues: DUAL_SHOT_CUES,
      groupWindow: { start: 1, end: 5 },
      reactionMinGap: 0.45,
    },
  });
  const covAuto = dualBridge.previewPipelineAfterMacroApply('dual-text', {});
  const covStage = (covAuto.stages || []).find((s) => s.stage === 'coverage');
  const schStage = (covAuto.stages || []).find((s) => s.stage === 'schedule');
  ok('C5 双人夹具 coverage 自动应用 3 个镜头，pipeline 单次完成且不挂 pending',
    covAuto.mode === 'completed' && covAuto.ok === true && covAuto.pending === null
    && covAuto.appliedAny === true && covAuto.appliedStages.includes('coverage')
    && covStage && covStage.mode === 'applied' && covStage.operationCount === 3
    && covAuto.stages.map((s) => s.stage).join(',') === 'timing,coverage,schedule,w10-refresh'
    && schStage && (
      schStage.mode === 'no-change'
      || (schStage.mode === 'skipped' && schStage.code === 'schedule-intent-unresolved')
    )
    && dualPlayer.cameraTrack.nodes.length > camBefore,
    JSON.stringify({ stages: covAuto.stages.map((s) => [s.stage, s.mode, s.code]), cams: dualPlayer.cameraTrack.nodes.length }));
}

// ── D. 假会话：多确认闸门、失败即停、受阻继续、w10 仅报告、adapter 注入 ──
console.log('D. 假会话：多闸门推进 / 失败 / 受阻 / w10 / adapter');
{
  function makeFakeSessionFactory(script, log) {
    return () => ({
      token: PIPELINE_TOKEN,
      revision: 0,
      lastShotPlan: null,
      planStage(stage, options) {
        log.plan.push({ stage, options });
        const spec = typeof script.plans[stage] === 'function' ? script.plans[stage](stage, options) : script.plans[stage];
        const env = spec === undefined ? envelope(stage, 'no-change', {}) : spec;
        if (stage === 'coverage' && env.shotPlan) this.lastShotPlan = env.shotPlan;
        return env;
      },
      applyStage(stage, env, options) {
        log.apply.push({ stage, options, token: env.projectionToken });
        const spec = typeof script.applies?.[stage] === 'function' ? script.applies[stage](stage, env, options) : script.applies?.[stage];
        if (spec) return spec;
        this.revision += 1;
        return { ok: true, applied: true, stage };
      },
      reproject() {
        log.reproject = (log.reproject || 0) + 1;
        return { changed: false };
      },
      isStale(env) {
        return Array.isArray(script.staleStages) && script.staleStages.includes(env.stage);
      },
    });
  }

  const scriptMulti = {
    plans: {
      timing: envelope('timing', 'needs-confirmation', {
        operations: [{ op: 'timing.shiftTimelineRange', risk: 'ripple', requiresConfirmation: true, idempotencyKey: 't1' }],
      }),
      coverage: envelope('coverage', 'ready', {
        ok: true,
        operations: [
          { op: 'coverage.cutOnTurn', idempotencyKey: 'c1', selected: true, requiresConfirmation: false },
          { op: 'coverage.reactionShot', idempotencyKey: 'c2', selected: true, requiresConfirmation: true },
        ],
      }),
      schedule: envelope('schedule', 'ready', { status: 'ready' }),
      'w10-refresh': envelope('w10-refresh', 'needs-repair', { pendingEdges: [{ edgeId: 'e1' }, { edgeId: 'e2' }] }),
    },
  };
  const logMulti = { plan: [], apply: [] };
  const bridgeMulti = createMacroApplyStageBridge({ fake: true }, {
    createSession: makeFakeSessionFactory(scriptMulti, logMulti),
  });
  const p1 = bridgeMulti.previewPipelineAfterMacroApply('multi-text', {});
  const c1 = bridgeMulti.confirmPending('multi-text', { allowRipple: true, allowConfirmation: true });
  const c2 = bridgeMulti.confirmPending('multi-text', { allowRipple: true, allowConfirmation: true });
  const timingApply = logMulti.apply.find((call) => call.stage === 'timing');
  const coverageApply = logMulti.apply.find((call) => call.stage === 'coverage');
  const scheduleApply = logMulti.apply.find((call) => call.stage === 'schedule');
  const w10Apply = logMulti.apply.find((call) => call.stage === 'w10-refresh');
  ok('D1 多确认闸门：timing 确认后停在 coverage 确认门，再点才完成 schedule + w10 报告',
    p1.mode === 'needs-confirm' && p1.pending.stage === 'timing'
    && c1.handled === true && c1.applied === true && c1.mode === 'needs-confirm'
    && c1.pending && c1.pending.stage === 'coverage'
    && Array.isArray(c1.stages) && c1.stages.length === 1 && c1.stages[0].stage === 'timing' && c1.stages[0].mode === 'applied'
    && c2.handled === true && c2.applied === true && c2.mode === 'completed' && c2.ok === true && c2.pending === null
    && c2.stages.map((s) => `${s.stage}:${s.mode}`).join(',')
      === 'timing:applied,coverage:applied,schedule:applied,w10-refresh:report-only'
    && c2.appliedStages.join(',') === 'timing,coverage,schedule'
    && c2.stages[3].pendingCount === 2
    && /W10 待修复 2 条/.test(c2.statusText),
    JSON.stringify({ p1: p1.mode, c1: { mode: c1.mode, pending: c1.pending?.stage }, c2: c2.stages?.map((s) => [s.stage, s.mode]) }));

  ok('D1b 确认授权透传：timing 带 allowRipple/allowConfirmation；coverage 带 includeReactions+allowCoverageRipple；w10 不调用 applyStage',
    timingApply && timingApply.options.allowRipple === true && timingApply.options.allowConfirmation === true
    && coverageApply && coverageApply.options.includeReactions === true && coverageApply.options.allowCoverageRipple === true
    && scheduleApply && typeof scheduleApply === 'object' && w10Apply === undefined,
    JSON.stringify({ timingApply: timingApply?.options, coverageApply: coverageApply?.options, w10Apply }));

  const logFail = { plan: [], apply: [] };
  const scriptFail = {
    plans: {
      timing: envelope('timing', 'needs-confirmation', {
        operations: [{ op: 'timing.setNodeDuration', requiresConfirmation: true, idempotencyKey: 't1', risk: 'safe' }],
      }),
    },
    applies: { timing: { ok: false, code: 'timing-write-denied' } },
  };
  const bridgeFail = createMacroApplyStageBridge({ fake: true }, {
    createSession: makeFakeSessionFactory(scriptFail, logFail),
  });
  bridgeFail.previewPipelineAfterMacroApply('fail-text', {});
  const failRes = bridgeFail.confirmPending('fail-text', { allowConfirmation: true });
  ok('D2 确认阶段应用失败 → ok=false、带失败码、不停留在伪成功，且不继续推进后续阶段',
    failRes.handled === true && failRes.ok === false && failRes.applied === false
    && failRes.code === 'timing-write-denied' && failRes.mode === 'completed'
    && /确认未应用/.test(failRes.statusText)
    && logFail.plan.length === 1 && !logFail.plan.some((call) => call.stage === 'coverage'),
    JSON.stringify({ res: failRes, plan: logFail.plan.map((c) => c.stage) }));

  const logBlocked = { plan: [], apply: [] };
  const scriptBlocked = {
    plans: {
      timing: envelope('timing', 'blocked', { applyBlockedReason: 'group-window-unresolved', operations: [], conflicts: [{ code: 'group-window-unresolved' }] }),
    },
  };
  const bridgeBlocked = createMacroApplyStageBridge({ fake: true }, {
    createSession: makeFakeSessionFactory(scriptBlocked, logBlocked),
  });
  const blockedRes = bridgeBlocked.previewPipelineAfterMacroApply('blocked-text', {});
  ok('D3 timing 受阻：记录 blocked、ok=false，但仍记录后续 coverage/schedule/w10 阶段结果',
    blockedRes.mode === 'completed' && blockedRes.ok === false
    && blockedRes.stages.length === 4 && blockedRes.stages[0].mode === 'blocked'
    && blockedRes.stages[0].code === 'group-window-unresolved'
    && blockedRes.stages.slice(1).every((s) => s.mode === 'no-change')
    && blockedRes.failures.length === 0
    && /受阻（group-window-unresolved）/.test(blockedRes.statusText),
    JSON.stringify({ ok: blockedRes.ok, stages: blockedRes.stages.map((s) => [s.stage, s.mode, s.code]) }));

  const logRepair = { plan: [], apply: [] };
  const scriptRepair = {
    plans: {
      timing: envelope('timing', 'no-change', { operations: [] }),
      coverage: envelope('coverage', 'no-change', { ok: false, code: 'no-dialogue-cues', operations: [] }),
      schedule: envelope('schedule', 'no-change', { code: 'schedule-no-walk-needed' }),
      'w10-refresh': envelope('w10-refresh', 'needs-repair', { pendingEdges: [{ edgeId: 'e1' }] }),
    },
  };
  const repairFn = () => ({ ok: true });
  const bridgeRepair = createMacroApplyStageBridge({ fake: true }, {
    createSession: makeFakeSessionFactory(scriptRepair, logRepair),
  });
  const repairRes = bridgeRepair.previewPipelineAfterMacroApply('repair-text', {
    allowW10Repair: true,
    repairW10: repairFn,
  });
  const w10Call = logRepair.apply.find((call) => call.stage === 'w10-refresh');
  ok('D4 显式 allowW10Repair+repairW10 时 w10 才进入 ready 并调用 applyStage（带授权标志）',
    repairRes.mode === 'completed' && repairRes.ok === true
    && repairRes.stages[3].mode === 'applied' && repairRes.appliedStages.join(',') === 'w10-refresh'
    && w10Call && w10Call.options.allowW10Repair === true && typeof w10Call.options.repairW10 === 'function',
    JSON.stringify({ mode: repairRes.mode, stages: repairRes.stages.map((s) => [s.stage, s.mode]), w10Call: Boolean(w10Call) }));

  const logInvalid = { plan: [], apply: [] };
  const scriptInvalid = { plans: { timing: () => null } };
  const bridgeInvalid = createMacroApplyStageBridge({ fake: true }, {
    createSession: makeFakeSessionFactory(scriptInvalid, logInvalid),
  });
  const invalidRes = bridgeInvalid.previewPipelineAfterMacroApply('invalid-text', {});
  ok('D5 非阶段信封 → 记录 invalid、ok=false 且不伪装 no-change',
    invalidRes.ok === false && invalidRes.stages[0].mode === 'invalid'
    && invalidRes.failures.length === 1 && invalidRes.stages.length === 4,
    JSON.stringify({ ok: invalidRes.ok, first: invalidRes.stages[0], failures: invalidRes.failures.length }));

  let capturedSessionOptions = null;
  const hostWithAdapter = { applyScheduleTransaction() { return { ok: true }; } };
  const bridgeAdapter = createMacroApplyStageBridge(hostWithAdapter, {
    createSession: (host, sessionOptions) => {
      capturedSessionOptions = sessionOptions;
      return makeFakeSessionFactory({ plans: {} }, { plan: [], apply: [] })(host, sessionOptions);
    },
  });
  bridgeAdapter.previewPipelineAfterMacroApply('adapter-text', {});
  const injectedAdapter = capturedSessionOptions && capturedSessionOptions.scheduleApply;
  const customScheduleApply = () => ({ ok: true });
  let capturedOverride = null;
  const bridgeOverride = createMacroApplyStageBridge(hostWithAdapter, {
    scheduleApply: customScheduleApply,
    createSession: (host, sessionOptions) => {
      capturedOverride = sessionOptions;
      return makeFakeSessionFactory({ plans: {} }, { plan: [], apply: [] })(host, sessionOptions);
    },
  });
  bridgeOverride.previewPipelineAfterMacroApply('adapter-text', {});
  ok('D6 宿主有 applyScheduleTransaction 时自动注入 hostScheduleApplyAdapter；显式 scheduleApply 优先',
    typeof injectedAdapter === 'function' && injectedAdapter === hostScheduleApplyAdapter
    && capturedOverride && capturedOverride.scheduleApply === customScheduleApply,
    `injected=${typeof injectedAdapter} overrideEqual=${capturedOverride?.scheduleApply === customScheduleApply}`);

  ok('D7 无 pending 时 rebindPendingText 返回 false；invalidate 清空后 hasPending=false',
    bridgeInvalid.rebindPendingText('x') === false
    && (() => { bridgeInvalid.invalidate(); return bridgeInvalid.hasPending() === false; })(),
    'rebind/invalidate contract broken');
}

// ── E. 浏览器验收归档 ────────────────────────────────────────────────────
console.log('E. 真实浏览器验收归档（wp12j-browser-acceptance-20261223.json）');
{
  const archivePath = path.join(ROOT, 'docs/w11-evidence/probes/wp12j-browser-acceptance-20261223.json');
  const archive = fs.existsSync(archivePath) ? JSON.parse(fs.readFileSync(archivePath, 'utf8')) : null;
  ok('E1 归档 JSON 存在且 schema/工单/构建戳/URL 齐全',
    archive && archive.schema === 'voxel.wp12j-browser-acceptance/v1'
    && archive.workorder === 'WP12-J' && archive.build === 'v162-wave5-ui-dongtong'
    && /wp12j=20261223a/.test(archive.url),
    archive ? 'archive metadata mismatch' : 'archive missing');

  const confirmCase = archive?.cases?.find((c) => c.id === 'timing-confirm-then-schedule');
  const f1 = confirmCase?.firstClick || {};
  const s2 = confirmCase?.secondClick || {};
  ok('E2 夹具1 首次点击：状态提示待确认、pending stage=timing、pipeline=true、文本已规范化、动作仍 4s',
    /待确认/.test(f1.statusText || '') && /再点「应用文本」确认/.test(f1.statusText || '')
    && f1.pendingStage === 'timing' && f1.pendingPipeline === true
    && f1.pendingOperationCount === 2 && f1.pendingTextNormalized === true
    && f1.aDurationBeforeConfirm === 4 && f1.cameraNodeCount === 1 && f1.walkNodeCount === 0,
    JSON.stringify(f1));

  ok('E3 夹具1 第二次点击：全阶段状态含时长 2 项已应用/覆盖跳过/调度走位已应用，动作 4→5.2，走位落盘，pending 清空',
    /全阶段/.test(s2.statusText || '') && /时长 2 项已应用/.test(s2.statusText || '')
    && /覆盖 跳过/.test(s2.statusText || '') && /调度 走位已应用/.test(s2.statusText || '')
    && s2.statusClass === 'macro-status ok' && s2.pendingAfter === null
    && s2.aDurationAfterConfirm === 5.2 && s2.cameraNodeCount === 1
    && s2.walkNode && s2.walkNode.character === 'A' && s2.walkNode.duration === 1.75
    && /dur=5\.2/.test(s2.editorExcerpt || ''),
    JSON.stringify(s2));

  const autoCase = archive?.cases?.find((c) => c.id === 'coverage-and-schedule-auto');
  const a1 = autoCase?.singleClick || {};
  ok('E4 夹具2 单次点击自动串联：覆盖 2 个镜头写入 + 调度走位写入 + 无 pending',
    /覆盖 2 项已应用/.test(a1.statusText || '') && /调度 走位已应用/.test(a1.statusText || '')
    && /W10 无变更/.test(a1.statusText || '')
    && a1.statusClass === 'macro-status ok' && a1.pendingAfter === null
    && a1.cameraNodeCount === 3 && Array.isArray(a1.coverageCameras) && a1.coverageCameras.length === 2
    && a1.coverageCameras[0].time === 4 && a1.coverageCameras[0].duration === 2
    && a1.coverageCameras[1].time === 6 && a1.coverageCameras[1].duration === 8
    && a1.walkNode && a1.walkNode.character === 'A',
    JSON.stringify(a1));

  const failCase = archive?.cases?.find((c) => c.id === 'coverage-apply-failure-is-explicit');
  const fl = failCase?.singleClick || {};
  ok('E5 夹具3 覆盖真实失败：不伪装成功（status err + 原因码），调度仍独立完成',
    /覆盖 失败（coverage-converge-stance-invalid）/.test(fl.statusText || '')
    && fl.statusClass === 'macro-status err' && /调度 走位已应用/.test(fl.statusText || ''),
    JSON.stringify(fl));

  ok('E6 诊断：控制台 0 错误、网络请求全部成功',
    archive?.diagnostics?.consoleErrorCount === 0
    && archive?.diagnostics?.networkBadCount === 0
    && archive?.diagnostics?.networkRequestCount > 100,
    JSON.stringify(archive?.diagnostics));
}

console.log(`PASS P-w12-macro-apply-pipeline: ${passed}/${failed}`);
console.log(JSON.stringify({ judgment: 'P-w12-macro-apply-pipeline', passed, failed }));
process.exit(failed ? 1 : 0);