#!/usr/bin/env node
/**
 * P-w12-macro-apply-plan.mjs — W11 WP12-I：浏览器宏应用按钮与阶段会话 timing 计划桥接层。
 *
 * 验证问题：
 *   `#macroApplyBtn` 过去只做「导入宏文本 + UI 刷新」，WP11 自动时长计划与 WP12-E 统一阶段会话
 *   在浏览器宿主上没有消费入口（只有 CLI/serve 能调用）。本判据验证新桥接模块
 *   js/macro-apply-stage-bridge.mjs 与 cut-player.html 的接线：
 *
 *   A. 静态边界：桥接模块浏览器安全（不 import node:/lib/，不触碰 DOM）；html 接线齐全且不破坏
 *      P-w11-macro-playback-reapply / P-w6-outfit-ui-sync 的既有红线（保留入口、状态行「播放策略」、无纯导入文本）。
 *   B. 计划分类 classifyMacroApplyStageEnvelope：invalid / blocked / no-change / ready / needs-confirm 五态，
 *      以及 ripple / requiresConfirmation 任一出现即强制 needs-confirm。
 *   C. 真实 WP11 夹具（字幕 4→9.2s 比动作 4s 长）：首次 previewAfterMacroApply 只计划不写入、挂起 pending；
 *      文本变化 → macro-text-changed 不写；未授权确认 → WP11 确认屏障拒绝（confirmation-required）；
 *      二次确认带 allowRipple/allowConfirmation → 写入成功（duration 4→5.2），返回派生影响报告。
 *   D. 过期屏障：计划挂起后宿主被改 → confirmPending 先重投影，返回 STAGE_PLAN_STALE 且不覆盖新宿主状态。
 *   E. 自动/无操作/受阻路径：ready 自动 apply（注入假会话）、apply 失败不伪装成功、no-change 不打扰、blocked 报原因。
 *   F. 模块导出与状态查询：invalidate / hasPending / pendingSummary / status 形状稳定。
 *
 * requires: none
 * sideEffect: none（只读内存夹具 + 读源文件做静态边界检查）
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const u = (relative) => pathToFileURL(path.join(ROOT, relative)).href;

const bridgeMod = await import(u('js/macro-apply-stage-bridge.mjs'));
const { parseSrtCommand } = await import(u('lib/cli-srt.mjs'));
const {
  MACRO_APPLY_STAGE_BRIDGE_SCHEMA,
  classifyMacroApplyStageEnvelope,
  createMacroApplyStageBridge,
} = bridgeMod;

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

const SRT = ['1', '00:00:04,000 --> 00:00:09,200', 'A：这句台词需要延长', ''].join('\n');
const srtCues = parseSrtCommand(SRT).result.cues;

function makeTimingHost() {
  return {
    tracks: [{
      id: 'A', characterId: 'A', position: [0, 0, 0],
      nodes: [{
        id: 'a1', characterId: 'A', type: 'combo', time: 4, duration: 4,
        playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1',
      }],
    }],
    cameraTrack: {
      nodes: [
        { id: 'g1', type: 'group', subjects: 'A', time: 4, duration: 10, convergeId: 'g1' },
      ],
    },
    subtitles: [{ id: 's1', time: 4, duration: 4, speaker: 'A', text: '短字幕' }],
    dependencies: [],
    tailDuration: 15,
    headlessStub: true,
    invalidatePlaybackCache() {},
  };
}

// ── A. 静态边界与接线 ────────────────────────────────────────────────────
console.log('A. 静态边界与 html 接线');
{
  const bridgeSrc = fs.readFileSync(path.join(ROOT, 'js/macro-apply-stage-bridge.mjs'), 'utf8');
  // 判定只看可执行代码：文档注释里说明「不出现 importMacroLanguage / 委托给 WP11」不算越界。
  const bridgeCode = bridgeSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const htmlPath = path.join(ROOT, 'cut-player.html');
  const html = fs.readFileSync(htmlPath, 'utf8');

  ok('A1 桥接模块浏览器安全：不 import node:* / ../lib/ / DOM 全局',
    !/from\s+['"]node:/.test(bridgeCode)
    && !/from\s+['"]\.\.\/lib\//.test(bridgeCode)
    && !/\bdocument\./.test(bridgeCode)
    && !/\bwindow\./.test(bridgeCode)
    && !/importMacroLanguage/.test(bridgeCode),
    'bridge module crossed browser boundary');

  ok('A2 桥接模块只复用阶段会话（createPlaybackStageSession），不新增第二套时长算法 import',
    /import\s*\{\s*createPlaybackStageSession\s*\}\s*from\s*'\.\/playback-stage-session\.mjs(?:\?v=[^']*)?'/.test(bridgeCode)
    && !/dialogue-timing-plan|applyTimingBatch|applyMacroPlaybackAutoPlan/.test(bridgeCode),
    'bridge must delegate to session, not re-implement');

  ok('A3 html 模块脚本静态 import createMacroApplyStageBridge',
    /import\s*\{\s*createMacroApplyStageBridge\s*\}\s*from\s*'\.\/js\/macro-apply-stage-bridge\.mjs\?v=[^']+'/.test(html),
    'missing bridge import in cut-player.html');

  ok('A4 html 创建桥接器并挂 helper：确认入口 / 应用后计划 / 编辑器输入作废 pending',
    /createMacroApplyStageBridge\(player(?:,\s*\{[^}]*\})?\)/.test(html)
    && html.includes('function __wp12TryConfirmPendingMacroTiming(text)')
    && html.includes('function __wp12AfterMacroAppliedTiming(text, appliedMsg)')
    && /addEventListener\('input'[\s\S]{0,240}__wp12MacroStageBridge\.invalidate\(\)/.test(html),
    'missing WP12-I helper wiring');

  const start = html.indexOf("getElementById('macroApplyBtn')");
  const block = start >= 0 ? html.slice(start, start + 3600) : '';
  ok('A5 #macroApplyBtn 块仍满足 WP11 红线：保留入口 / 状态行含播放策略 / 无纯导入文本',
    block.includes('applyMacroTextPreservingScheduling(text)')
    && /保留|播放策略/.test(block)
    && !/importMacroLanguage\(text\)/.test(block),
    'P-w11-macro-playback-reapply redline broken');
  ok('A6 #macroApplyBtn 块接入确认入口与计划入口且整体 < 3600 字符',
    block.includes('__wp12TryConfirmPendingMacroTiming(text)')
    && block.includes('__wp12AfterMacroAppliedTiming(text, appliedMsg)')
    && block.length <= 3600,
    `blockLen=${block.length}`);

  const w6StartMarker = "document.getElementById('macroApplyBtn').addEventListener('click'";
  const w6Start = html.indexOf(w6StartMarker);
  const w6End = html.indexOf('} catch (e) {', w6Start);
  const w6Block = w6Start >= 0 && w6End > w6Start ? html.slice(w6Start, w6End) : '';
  ok('A7 P-w6 换装刷新顺序不变：refreshAll() 之后 __cpOutfitPanel.refresh() 仍在同一个 try 内',
    w6Block.includes('player.applyMacroTextPreservingScheduling(text)')
    && /refreshAll\(\);[\s\S]*__cpOutfitPanel\.refresh\(\)/.test(w6Block)
    && w6Block.includes('catch (outfitRefreshErr)'),
    'P-w6-outfit-ui-sync redline broken');

  ok('A8 待确认计划绑定规范化后的编辑器文本，并在阶段写入刷新后重绑后续确认闸门（WP12-I -> WP12-J 流水线入口）',
    /const editorEl = document\.getElementById\('macroEditor'\)/.test(html)
    && /const currentText = \(editorEl && typeof editorEl\.value === 'string' && editorEl\.value\) \? editorEl\.value : text;/.test(html)
    && /previewPipelineAfterMacroApply\(currentText, resolved\.options\)/.test(html)
    && /function __wp12RebindPendingToEditor\(\)/.test(html)
    && /rebindPendingText\(el\.value\)/.test(html),
    'pending plan must bind normalized editor text and rebind after stage refresh');
}

// ── B. 计划分类纯函数 ────────────────────────────────────────────────────
console.log('B. classifyMacroApplyStageEnvelope 五态');
{
  const env = (status, plan) => ({ schema: 'voxel.playback-stage-plan/v1', stage: 'timing', status, plan });
  const safeOp = (key) => ({ op: 'timing.setNodeDuration', idempotencyKey: key, risk: 'safe', requiresConfirmation: false });
  const rippleOp = (key) => ({ op: 'timing.shiftTimelineRange', idempotencyKey: key, risk: 'ripple', requiresConfirmation: true });
  const confirmOp = (key) => ({ op: 'timing.setPlaybackPolicy', idempotencyKey: key, risk: 'safe', requiresConfirmation: true });

  const invalid = classifyMacroApplyStageEnvelope(null);
  ok('B1 非阶段信封 → invalid 且不给可应用提示',
    invalid.mode === 'invalid' && invalid.operationCount === 0 && /不可用/.test(invalid.statusText), JSON.stringify(invalid));

  const blocked = classifyMacroApplyStageEnvelope(env('blocked', {
    applyBlockedReason: 'group-window-unresolved', operations: [], conflicts: [{ code: 'group-window-unresolved' }],
  }));
  ok('B2 blocked → 带受阻码、不提示确认',
    blocked.mode === 'blocked' && /group-window-unresolved/.test(blocked.statusText), JSON.stringify(blocked));

  const noChange = classifyMacroApplyStageEnvelope(env('no-change', { operations: [], conflicts: [] }));
  ok('B3 no-change → mode no-change，操作数 0',
    noChange.mode === 'no-change' && noChange.operationCount === 0, JSON.stringify(noChange));

  const ready = classifyMacroApplyStageEnvelope(env('ready', { operations: [safeOp('k1'), safeOp('k2')], conflicts: [] }));
  ok('B4 ready 且无 ripple/确认 → mode ready（可自动应用），keys 保序',
    ready.mode === 'ready' && ready.operationCount === 2 && ready.keys.join(',') === 'k1,k2', JSON.stringify(ready));

  const needsByStatus = classifyMacroApplyStageEnvelope(env('needs-confirmation', { operations: [safeOp('k1')], conflicts: [] }));
  ok('B5 status=needs-confirmation → needs-confirm 且文案含「待确认 / 再点」',
    needsByStatus.mode === 'needs-confirm' && /待确认/.test(needsByStatus.statusText) && /再点/.test(needsByStatus.statusText),
    JSON.stringify(needsByStatus));

  const needsByRipple = classifyMacroApplyStageEnvelope(env('ready', { operations: [safeOp('k1'), rippleOp('k2')], conflicts: [] }));
  ok('B6 status=ready 但含 ripple 操作 → 强制 needs-confirm，rippleCount=1',
    needsByRipple.mode === 'needs-confirm' && needsByRipple.rippleCount === 1, JSON.stringify(needsByRipple));

  const needsByConfirm = classifyMacroApplyStageEnvelope(env('ready', { operations: [confirmOp('k1')], conflicts: [] }));
  ok('B7 status=ready 但操作 requiresConfirmation → 强制 needs-confirm，confirmCount=1',
    needsByConfirm.mode === 'needs-confirm' && needsByConfirm.confirmCount === 1, JSON.stringify(needsByConfirm));
}

// ── C. 真实 WP11 夹具：预览 → 文本变更 → 未授权拒绝 → 二次确认写入 ─────────
console.log('C. 真实 WP11 夹具的预览/确认/写入链路');
{
  const host = makeTimingHost();
  const bridge = createMacroApplyStageBridge(host, { defaults: { convergeId: 'g1', cues: srtCues } });

  const preview = bridge.previewAfterMacroApply('MACRO-A');
  ok('C1 首次预览：needs-confirm、挂起 pending、返回阶段信封与计划',
    preview.schema === MACRO_APPLY_STAGE_BRIDGE_SCHEMA
    && preview.mode === 'needs-confirm'
    && preview.needsConfirm === true
    && preview.autoApplied === false
    && preview.envelope.schema === 'voxel.playback-stage-plan/v1'
    && preview.envelope.stage === 'timing'
    && /^proj_[0-9a-f]{16}$/.test(preview.envelope.projectionToken || '')
    && preview.operationCount > 0,
    JSON.stringify({ mode: preview.mode, op: preview.operationCount, token: preview.envelope?.projectionToken }));
  ok('C2 首次预览只读：host 动作 duration 仍是 4，pending 记录原文与令牌',
    host.tracks[0].nodes[0].duration === 4
    && bridge.hasPending() === true
    && bridge.pendingSummary()?.text === 'MACRO-A'
    && bridge.pendingSummary()?.projectionToken === preview.envelope.projectionToken,
    JSON.stringify(bridge.pendingSummary()));
  ok('C3 状态文案向用户说明待确认项数并要求再点「应用文本」',
    /待确认/.test(preview.statusText) && /再点「应用文本」/.test(preview.statusText) && /项/.test(preview.statusText),
    preview.statusText);

  const changed = bridge.confirmPending('MACRO-B', { allowRipple: true, allowConfirmation: true });
  ok('C4 文本变化时确认被拒（macro-text-changed）且 pending 作废、host 未写',
    changed.handled === false
    && changed.ok === false
    && changed.code === 'macro-text-changed'
    && bridge.hasPending() === false
    && host.tracks[0].nodes[0].duration === 4,
    JSON.stringify(changed));

  const p2 = bridge.previewAfterMacroApply('MACRO-A');
  const unconfirmed = bridge.confirmPending('MACRO-A', {});
  ok('C5 二次点击但未随确认授权 → WP11 确认屏障拒绝，host 未写',
    p2.mode === 'needs-confirm'
    && unconfirmed.handled === true
    && unconfirmed.ok === false
    && ['confirmation-required', 'ripple-confirmation-required'].includes(unconfirmed.code)
    && host.tracks[0].nodes[0].duration === 4
    && bridge.hasPending() === false,
    JSON.stringify({ code: unconfirmed.code, dur: host.tracks[0].nodes[0].duration }));

  const p3 = bridge.previewAfterMacroApply('MACRO-A');
  const confirmed = bridge.confirmPending('MACRO-A', { allowRipple: true, allowConfirmation: true });
  const afterNode = host.tracks[0].nodes[0];
  ok('C6 二次点击带确认授权 → 提交同一个 timing 信封，duration 4→5.2 生效且返回派生影响报告',
    p3.mode === 'needs-confirm'
    && confirmed.handled === true
    && confirmed.ok === true
    && confirmed.applied === true
    && confirmed.mode === 'confirmed-applied'
    && Math.abs(afterNode.duration - 5.2) < 1e-6
    && confirmed.derivedImpact !== null
    && confirmed.tokenBefore !== confirmed.tokenAfter
    && bridge.hasPending() === false,
    JSON.stringify({ dur: afterNode.duration, code: confirmed.code, impact: !!confirmed.derivedImpact }));
  ok('C7 确认成功文案含操作数与「已带派生影响报告」，不静默',
    /已确认应用/.test(confirmed.statusText) && /项/.test(confirmed.statusText) && /派生影响报告/.test(confirmed.statusText),
    confirmed.statusText);
}

// ── D. 过期屏障：挂起后宿主被改 ─────────────────────────────────────────
console.log('D. 挂起后宿主变化 → STAGE_PLAN_STALE');
{
  const host = makeTimingHost();
  const bridge = createMacroApplyStageBridge(host, { defaults: { convergeId: 'g1', cues: srtCues } });
  const p = bridge.previewAfterMacroApply('MACRO-X');
  host.tracks[0].nodes[0].duration = 4.6;  // 点击间隔里别的 UI 编辑改了宿主
  const stale = bridge.confirmPending('MACRO-X', { allowRipple: true, allowConfirmation: true });
  ok('D1 宿主变化后确认返回 handled + STAGE_PLAN_STALE，旧计划不得写入（新值 4.6 保留）',
    p.mode === 'needs-confirm'
    && stale.handled === true
    && stale.ok === false
    && stale.code === 'STAGE_PLAN_STALE'
    && Math.abs(host.tracks[0].nodes[0].duration - 4.6) < 1e-6
    && bridge.hasPending() === false,
    JSON.stringify({ code: stale.code, dur: host.tracks[0].nodes[0].duration }));
  ok('D2 过期文案提示重新点击，而非伪装成功',
    /过期|重新/.test(stale.statusText || '') && /未写入/.test(stale.statusText || ''), stale.statusText);
}

// ── E. ready 自动应用 / 失败不伪装 / no-change / blocked ─────────────────
console.log('E. 自动应用、失败、无操作与受阻路径');
{
  let applyCalls = 0;
  const readyPlan = { schema: 'voxel.macro-playback-application-plan/v1', planId: 'plan-ready', status: 'ready', operations: [{ op: 'timing.setNodeDuration', idempotencyKey: 'k1', risk: 'safe', requiresConfirmation: false }], conflicts: [], warnings: [] };
  const fakeReady = () => ({
    token: 'proj_aaaaaaaaaaaaaaaa', revision: 0, projection: null,
    planStage(stage) { return { schema: 'voxel.playback-stage-plan/v1', stage, status: 'ready', projectionToken: 'proj_aaaaaaaaaaaaaaaa', plan: readyPlan }; },
    isStale() { return false; },
    reproject() { return { changed: false, tokenAfter: 'proj_aaaaaaaaaaaaaaaa', revision: 0 }; },
    applyStage(stage, env, opts) {
      applyCalls += 1;
      return { ok: true, stage, applied: true, derivedImpact: { summary: { x: 1 } }, tokenBefore: 'proj_aaaaaaaaaaaaaaaa', tokenAfter: 'proj_bbbbbbbbbbbbbbbb', opts };
    },
  });
  const readyBridge = createMacroApplyStageBridge(makeTimingHost(), { createSession: fakeReady });
  const auto = readyBridge.previewAfterMacroApply('M');
  ok('E1 ready 计划自动提交一次（无需二次点击），mode auto-applied 且不挂 pending',
    auto.mode === 'auto-applied'
    && auto.autoApplied === true
    && auto.outcome?.ok === true
    && applyCalls === 1
    && readyBridge.hasPending() === false,
    JSON.stringify({ mode: auto.mode, auto: auto.autoApplied, applyCalls }));
  ok('E2 自动应用文案含操作数与派生影响提示，且不出现「待确认」',
    /已自动应用 1 项/.test(auto.statusText) && /派生影响报告/.test(auto.statusText) && !/待确认/.test(auto.statusText),
    auto.statusText);

  const fakeFail = () => ({
    token: 'proj_aaaaaaaaaaaaaaaa', revision: 0, projection: null,
    planStage(stage) { return { schema: 'voxel.playback-stage-plan/v1', stage, status: 'ready', projectionToken: 'proj_aaaaaaaaaaaaaaaa', plan: readyPlan }; },
    isStale() { return false; },
    reproject() { return { changed: false, tokenAfter: 'proj_aaaaaaaaaaaaaaaa', revision: 0 }; },
    applyStage(stage) { return { ok: false, stage, code: 'SOME-APPLY-ERROR', applied: false }; },
  });
  const failBridge = createMacroApplyStageBridge(makeTimingHost(), { createSession: fakeFail });
  const failedPreview = failBridge.previewAfterMacroApply('M');
  ok('E3 自动应用失败不伪装成功：mode apply-failed、autoApplied=false、带失败码',
    failedPreview.mode === 'apply-failed'
    && failedPreview.autoApplied === false
    && failedPreview.code === 'SOME-APPLY-ERROR'
    && /失败/.test(failedPreview.statusText)
    && /未写入/.test(failedPreview.statusText),
    JSON.stringify({ mode: failedPreview.mode, code: failedPreview.code }));

  const noCueHost = makeTimingHost();
  noCueHost.subtitles = [];
  const noCueBridge = createMacroApplyStageBridge(noCueHost, { defaults: { convergeId: 'g1' } });
  const noChange = noCueBridge.previewAfterMacroApply('M');
  ok('E4 无对白 cue → no-change，不挂 pending 不自动写',
    noChange.mode === 'no-change' && noChange.needsConfirm === false && noCueBridge.hasPending() === false && noCueHost.tracks[0].nodes[0].duration === 4,
    JSON.stringify({ mode: noChange.mode }));

  const blockedHost = makeTimingHost();
  const blockedBridge = createMacroApplyStageBridge(blockedHost, { defaults: { convergeId: 'missing-group' } });
  const blocked = blockedBridge.previewAfterMacroApply('M');
  ok('E5 组窗口无法解析 → blocked 并带 group-window-unresolved，不挂 pending 不写',
    blocked.mode === 'blocked' && /group-window-unresolved/.test(blocked.statusText) && blockedBridge.hasPending() === false && blockedHost.tracks[0].nodes[0].duration === 4,
    JSON.stringify({ mode: blocked.mode, text: blocked.statusText }));

  ok('E6 无 pending 时 confirmPending 返回 handled:false（不消费点击）',
    blockedBridge.confirmPending('M', { allowRipple: true, allowConfirmation: true }).handled === false,
    'confirmPending should not handle without pending');
}

// ── F. 状态查询与作废 ────────────────────────────────────────────────────
console.log('F. status / invalidate');
{
  const host = makeTimingHost();
  const bridge = createMacroApplyStageBridge(host, { defaults: { convergeId: 'g1', cues: srtCues } });
  const idle = bridge.status();
  ok('F1 初始 status：无 pending、schema 与令牌字段齐全',
    idle.schema === MACRO_APPLY_STAGE_BRIDGE_SCHEMA && idle.hasPending === false && idle.pending === null,
    JSON.stringify(idle));
  const p = bridge.previewAfterMacroApply('MACRO-F');
  const pendingStatus = bridge.status();
  ok('F2 计划后 status 暴露 pending 摘要（token/操作数/文案）',
    pendingStatus.hasPending === true
    && pendingStatus.pending?.text === 'MACRO-F'
    && pendingStatus.pending?.projectionToken === p.envelope.projectionToken
    && pendingStatus.pending?.operationCount === p.operationCount,
    JSON.stringify(pendingStatus));
  bridge.invalidate();
  ok('F3 invalidate 清掉 pending，后续 confirmPending 不再处理',
    bridge.hasPending() === false
    && bridge.status().pending === null
    && bridge.confirmPending('MACRO-F', { allowRipple: true, allowConfirmation: true }).handled === false,
    JSON.stringify(bridge.status()));
}

// ── G. 真实浏览器验收归档 JSON ─────────────────────────────────────────────
console.log('G. 真实浏览器验收归档（wp12i-browser-acceptance-20261223.json）');
{
  const evPath = path.join(ROOT, 'docs/w11-evidence/probes/wp12i-browser-acceptance-20261223.json');
  let ev = null;
  try { ev = JSON.parse(fs.readFileSync(evPath, 'utf8')); } catch (_) { ev = null; }
  ok('G1 归档 JSON 存在且 schema/工单/构建戳齐全',
    !!ev
    && ev.schema === 'voxel.browser-acceptance-wp12i/v1'
    && ev.workOrder === 'WP12-I'
    && /BUILD v\d+/.test(ev.buildStamp || '')
    && ev.bridgeModuleRequest?.status === 'ok',
    'browser acceptance archive missing or malformed');

  ok('G2 首次点击：状态行提示待确认 + pending needs-confirm 1 项 + host 动作 duration 仍为 4',
    /待确认/.test(ev?.firstClick?.statusText || '')
    && /再点「应用文本」/.test(ev?.firstClick?.statusText || '')
    && ev?.firstClick?.bridgeHasPending === true
    && ev?.firstClick?.pendingMode === 'needs-confirm'
    && ev?.firstClick?.pendingOperationCount === 1
    && ev?.firstClick?.sessionTokenMatchesPending === true
    && ev?.firstClick?.hostActionDurationAfterFirstClick === 4,
    JSON.stringify(ev?.firstClick || null));

  ok('G3 第二次点击：已确认应用 + 派生影响报告，host 动作 4→5.2，pending 清空，编辑器导出 dur=5.2',
    /已确认应用 1 项/.test(ev?.secondClick?.statusText || '')
    && /派生影响报告/.test(ev?.secondClick?.statusText || '')
    && ev?.secondClick?.bridgeHasPending === false
    && ev?.secondClick?.hostActionDurationAfterConfirm === 5.2
    && ev?.secondClick?.hostSubtitleDuration === 5.2
    && /dur=5\.2/.test(ev?.secondClick?.editorExportedActionLine || ''),
    JSON.stringify(ev?.secondClick || null));

  ok('G4 过期屏障实测：挂起后宿主 4→4.6 未被覆盖，状态行提示过期未写入并清 pending',
    ev?.staleBarrier?.pendingBeforeHostMutation === true
    && ev?.staleBarrier?.hostDurationBeforeMutation === 4
    && ev?.staleBarrier?.hostDurationAfterSecondClick === 4.6
    && /过期/.test(ev?.staleBarrier?.statusTextAfterSecondClick || '')
    && /未写入/.test(ev?.staleBarrier?.statusTextAfterSecondClick || '')
    && ev?.staleBarrier?.bridgeHasPendingAfterStale === false,
    JSON.stringify(ev?.staleBarrier || null));

  const pbEvents = ev?.playbackProbe?.eventsAround4s || [];
  // G5 核对的是 2026-12-23 归档的真实浏览器验收 JSON（当时夹具动作是 thrust_step），不回写归档。
  const actionEv = pbEvents.find((e) => e.type === 'character_thrust_step');
  const hideEv = pbEvents.find((e) => e.type === 'subtitle_hide');
  ok('G5 播放面消费实测：character_thrust_step dur=5.2、subtitle dur=5.2、subtitle_hide 在 9.2',
    ev?.playbackProbe?.timelineTotalDuration === 19.5
    && actionEv?.time === 4
    && actionEv?.duration === 5.2
    && hideEv?.time === 9.2,
    JSON.stringify({ actionEv, hideEv }));
}

console.log(`PASS P-w12-macro-apply-plan: ${passed}/${failed}`);
console.log(JSON.stringify({ judgment: 'P-w12-macro-apply-plan', passed, failed }));
process.exit(failed ? 1 : 0);