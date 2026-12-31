#!/usr/bin/env node
/**
 * P-w16-c2-schedule-intent-contract.mjs — WP16-C2 调度意图显式覆盖合同。
 *
 * 验证分层，不把 UI 文案当算法：
 * A. 上下文键单一真源：stage-context-keys 同时被 session 默认白名单与 service 白名单消费；
 *    targetId / autoMoverFromMemberOrder / walkDuration / from / toward / positions 都能进入会话；
 * B. 显式覆盖可设可清：显式 mover B→A → 改回自动 → 回到 group-member-order（无残留锁死）；
 * C. 服务层 runner 透传新键：targetId+autoMoverFromMemberOrder 等通过 options 直达 resolveScheduleIntent；
 * D. 操作端静态契约：W9 面板有“走位调度”段与两个选择器、只调桥接器不复制算法；
 *    cut-player 接线 onScheduleIntentChange/getStageSnapshot/撤销回传/只读快照。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';
import { createPlaybackStageSession } from '../js/playback-stage-session.mjs?v=202612292140';
import { createMacroApplyStageBridge } from '../js/macro-apply-stage-bridge.mjs?v=202612292140';
import { createMacroPlaybackPipelineRunner } from '../js/macro-playback-pipeline-service.mjs?v=202612292140';
import {
  STAGE_SCOPE_KEYS,
  STAGE_ROLE_BINDING_KEYS,
  STAGE_SCHEDULE_INTENT_KEYS,
  STAGE_SESSION_DEFAULT_KEYS,
} from '../js/stage-context-keys.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

function buildHost() {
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

console.log('A. 上下文键单一真源：session 白名单与调度意图键一致');
{
  const required = ['moverId', 'targetId', 'memberIds', 'walkDuration', 'from', 'toward', 'positions', 'autoMoverFromMemberOrder'];
  ok('A1 调度意图键清单包含全部显式覆盖参数',
    required.every((key) => STAGE_SCHEDULE_INTENT_KEYS.includes(key)),
    JSON.stringify(STAGE_SCHEDULE_INTENT_KEYS));
  ok('A2 会话默认白名单 = 作用域 + 角色绑定 + 调度意图（无遗漏）',
    STAGE_SESSION_DEFAULT_KEYS.length === STAGE_SCOPE_KEYS.length + STAGE_ROLE_BINDING_KEYS.length + STAGE_SCHEDULE_INTENT_KEYS.length
    && required.every((key) => STAGE_SESSION_DEFAULT_KEYS.includes(key))
    && STAGE_SESSION_DEFAULT_KEYS.includes('convergeId') && STAGE_SESSION_DEFAULT_KEYS.includes('roleTracks'),
    JSON.stringify(STAGE_SESSION_DEFAULT_KEYS));

  const { player } = buildHost();
  const session = createPlaybackStageSession(player, {
    targetId: 'A', autoMoverFromMemberOrder: false, moverId: 'B', walkDuration: 0.8,
    from: [0, 0, 0], toward: [1, 0, 0], positions: { A: [0, 0, 0] },
  });
  ok('A3 会话构造期即接收 targetId/autoMoverFromMemberOrder/walkDuration/from/toward/positions',
    session.defaults.targetId === 'A' && session.defaults.autoMoverFromMemberOrder === false
    && session.defaults.moverId === 'B' && session.defaults.walkDuration === 0.8
    && Array.isArray(session.defaults.from) && session.defaults.to === undefined
    && Array.isArray(session.defaults.toward) && typeof session.defaults.positions === 'object',
    JSON.stringify(session.defaults));
}

console.log('B. 显式覆盖可设可清：不留下永久锁死');
{
  const { player, text } = buildHost();
  // WP18-1：B 组验证“显式覆盖可设可清”的调度意图机制，构造时显式允许成员顺序推断；
  // 桥接器默认关闭推断的策略由 P-w18-1 专项判据覆盖。
  const bridge = createMacroApplyStageBridge(player, {
    atomic: false,
    defaults: { autoMoverFromMemberOrder: true },
  });
  // WP18-6a：本判据只验证 schedule 意图状态机。WP18-3 后默认 coverage 会按对白窗自动规划，
  // 因此用显式 stages 隔离 coverage，避免“镜头是否需要确认”掩盖调度意图选择/清空合同。
  bridge.previewPipelineAfterMacroApply(
    text,
    { convergeId: 'g1' },
    { atomic: false, stages: ['schedule'] },
  );

  const explicit = bridge.resumePipelineWithContext(
    text,
    { convergeId: 'g1', moverId: 'B', targetId: 'A' },
    { fromStage: 'schedule', stages: ['schedule'] },
  );
  ok('B1 显式指定 moverId/targetId → decision.source=explicit-options，B → A',
    explicit.handled === true && explicit.mode === 'needs-confirm'
    && explicit.pending?.decision?.source === 'explicit-options'
    && explicit.pending.decision.moverId === 'B' && explicit.pending.decision.targetId === 'A',
    JSON.stringify(explicit.pending?.decision));
  ok('B2 快照上下文同步反映显式覆盖（W9 下拉回显）',
    bridge.stageSnapshot().context.moverId === 'B' && bridge.stageSnapshot().context.targetId === 'A',
    JSON.stringify(bridge.stageSnapshot().context));

  // 改回“自动推断”：patch 用 null 覆盖，必须回到 group-member-order。
  const auto = bridge.resumePipelineWithContext(
    text,
    { moverId: null, targetId: null },
    { fromStage: 'schedule', stages: ['schedule'] },
  );
  ok('B3 清空 moverId/targetId → 回到 group-member-order，且不再命中 explicit-options',
    auto.handled === true && auto.mode === 'needs-confirm'
    && auto.pending?.decision?.source === 'group-member-order'
    && auto.pending.decision.moverId === 'A' && auto.pending.decision.targetId === 'B',
    JSON.stringify({ decision: auto.pending?.decision, mode: auto.mode }));
  ok('B4 清空后快照上下文不再残留旧 moverId/targetId',
    bridge.stageSnapshot().context.moverId === null && bridge.stageSnapshot().context.targetId === null,
    JSON.stringify(bridge.stageSnapshot().context));
}

console.log('C. 服务层 runner：新键直达 resolveScheduleIntent（不再只有浏览器能传）');
{
  const { player, text } = buildHost();
  const runner = createMacroPlaybackPipelineRunner(player, {
    text, atomic: false, confirm: true,
    stages: ['schedule'],
    convergeId: 'g1', moverId: 'B', targetId: 'A',
  });
  const run = runner.run();
  const scheduleStage = (run.result?.stages || []).find((stage) => stage.stage === 'schedule');
  ok('C1 runner 通过 options 传 moverId/targetId 即可获得显式调度（B → A）',
    run.result?.ok === true && scheduleStage?.mode === 'applied'
    && scheduleStage?.decision?.source === 'explicit-options'
    && scheduleStage?.decision?.moverId === 'B' && scheduleStage?.decision?.targetId === 'A',
    JSON.stringify({ ok: run.result?.ok, scheduleMode: scheduleStage?.mode, decision: scheduleStage?.decision }));

  const { player: player2, text: text2 } = buildHost();
  const runner2 = createMacroPlaybackPipelineRunner(player2, {
    text: text2, atomic: false, confirm: true,
    stages: ['schedule'],
    convergeId: 'g1', autoMoverFromMemberOrder: false,
  });
  const run2 = runner2.run();
  const schedule2 = (run2.result?.stages || []).find((stage) => stage.stage === 'schedule');
  ok('C2 runner 透传 autoMoverFromMemberOrder=false：禁用成员顺序推断并给出结构化原因',
    schedule2?.mode === 'skipped' && schedule2?.code === 'schedule-intent-unresolved'
    && schedule2?.decision?.reason === 'auto-mover-inference-disabled',
    JSON.stringify({ mode: schedule2?.mode, code: schedule2?.code, decision: schedule2?.decision }));
}

console.log('D. 操作端静态契约：W9 调度意图段 + 桥接接线（只调桥接，不复制算法）');
{
  const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  const uiSource = fs.readFileSync(path.join(ROOT, 'js/w9-timing-ui.mjs'), 'utf8');
  const serviceSource = fs.readFileSync(path.join(ROOT, 'js/macro-playback-pipeline-service.mjs'), 'utf8');

  ok('D1 W9 面板存在走位调度段与 mover/target 选择器',
    /id="w9ScheduleSummary"/.test(html) && /id="w9ScheduleMoverSelect"/.test(html)
    && /id="w9ScheduleTargetSelect"/.test(html) && /id="w9ScheduleList"/.test(html),
    'missing schedule section markup in cut-player.html');
  ok('D2 cut-player 把调度意图回调、阶段快照与撤销回传接到桥接器',
    /onScheduleIntentChange:\s*__wp16HandleW9ScheduleIntentChange/.test(html)
    && /getStageSnapshot:\s*\(\)\s*=>\s*__wp12MacroStageBridge\.stageSnapshot\(\)/.test(html)
    && /window\.__wp16StageSnapshot\s*=\s*\(\)\s*=>\s*__wp12MacroStageBridge\.stageSnapshot\(\)/.test(html)
    && /function __wp16HandleW9ScheduleIntentChange/.test(html)
    && /function __wp16NotifyBridgeOfHostUndo/.test(html)
    && /__wp16NotifyBridgeOfHostUndo\(\{\s*kind:\s*'schedule-transaction'/.test(html)
    && /__wp16NotifyBridgeOfHostUndo\(\{\s*kind:\s*'w9-batch'/.test(html),
    'cut-player wiring incomplete');
  ok('D2b 宿主撤销回传后主动刷新 W9 面板，避免调度段仍显示已写入旧 mover',
    /window\._w9TimingPanel\s*&&\s*typeof window\._w9TimingPanel\.refresh\s*===\s*'function'/.test(html)
    && /window\._w9TimingPanel\.refresh\(\)/.test(html),
    'host undo does not refresh W9 panel');
  ok('D3 W9 面板渲染调度来源/目标/警告并提交补丁（含清空回自动）',
    /function renderSchedule\(/.test(uiSource) && /function commitScheduleIntent\(/.test(uiSource)
    && /onScheduleIntentChange\(\{\s*moverId,\s*targetId\s*\},/.test(uiSource)
    && /case 'explicit-options'/.test(uiSource) && /case 'group-member-order'/.test(uiSource)
    && /scheduleMoverSelect\?\.value \|\| null/.test(uiSource) && /scheduleTargetSelect\?\.value \|\| null/.test(uiSource)
    && /decision\?\.warnings/.test(uiSource),
    'w9-timing-ui schedule section incomplete');
  ok('D3b W9 面板 refresh 时若快照为撤销态，消息区同步为撤销文案（不再停留旧的全阶段已应用）',
    /const snapshot = currentStageSnapshot\(\);\s*\n\s*if \(snapshot && typeof snapshot\.statusText === 'string' && \/\^已撤销流水线写入的\/\.test\(snapshot\.statusText\)\)/.test(uiSource)
    && /message\(snapshot\.statusText, 'success'\)/.test(uiSource),
    'w9-timing-ui refresh does not mirror undo statusText');
  ok('D4 W9 面板不复制走位算法：不 import schedule-auto-orchestration / 不调用 buildScheduleAutoPlan',
    !/schedule-auto-orchestration\.mjs/.test(uiSource) && !/buildScheduleAutoPlan/.test(uiSource)
    && !/resolveScheduleIntent/.test(uiSource),
    'w9-timing-ui should only call bridge handlers');
  ok('D5 service 白名单从 stage-context-keys 派生（不再手写 moverId/memberIds 清单）',
    /STAGE_SESSION_DEFAULT_KEYS/.test(serviceSource)
    && /const SESSION_DEFAULT_KEYS = \[\.\.\.STAGE_SESSION_DEFAULT_KEYS\]/.test(serviceSource)
    && !/'moverId',\s*'memberIds'/.test(serviceSource)
    && /export function createMacroPlaybackPipelineRunner/.test(serviceSource),
    'service keys not derived from single source');
  const coverageRenderer = uiSource.slice(
    uiSource.indexOf('function renderCoverageSummaryFromSnapshot('),
    uiSource.indexOf('function timingAppliedHistoryText('),
  );
  const coverageRefreshTail = uiSource.slice(
    uiSource.indexOf('function refresh('),
    uiSource.indexOf('lockListEl?.addEventListener'),
  );
  ok('D6 W9 覆盖摘要优先投影 applied/阶段状态，仅无阶段记录时回退候选预览',
    /stage\?\.applied === true && stage\.decision/.test(coverageRenderer)
    && /已写入 · \$\{sum\.cuts/.test(coverageRenderer)
    && /stage\.statusText \|\| `\$\{stage\.mode\}/.test(coverageRenderer)
    && /预览（未应用）· \$\{previewText\}/.test(coverageRenderer)
    && /function renderCoverageSummaryFromSnapshot\(/.test(coverageRenderer)
    && /renderCoverageSummaryFromSnapshot\(\);/.test(uiSource)
    && /renderCoverageSummaryFromSnapshot\(\);\s*\n\s*renderSchedule\(\)/.test(coverageRefreshTail),
    'coverage summary must project applied stage, known non-applied status, and only then raw preview');
  ok('D7 换组被拒时 W9 选择器回退到已应用作用域并保留拒绝提示（不悬空在未应用新组）',
    /context-replan-after-derived-apply-unsupported/.test(uiSource)
    && /groupSelect\.value = appliedGroup/.test(uiSource)
    && /if \(resultMessage\) message\(resultMessage, resultKind\)/.test(uiSource),
    'w9 group select reject handler missing applied-scope rollback');
  ok('D8 宏编辑器失焦保护用户草稿（点击应用/复制先触发 blur，不可用旧时间线文本覆盖刚输入的宏）',
    /getElementById\('macroEditor'\)\.addEventListener\('blur',\s*\(\)\s*=>\s*\{[\s\S]{0,260}if \(!macroDirty\) refreshMacroEditor\(\);/.test(html)
    && !/addEventListener\('blur',\s*\(\)\s*=>\s*\{\s*macroDirty = false;\s*refreshMacroEditor\(\);/.test(html),
    'macroEditor blur handler still overwrites dirty draft');
}

console.log(JSON.stringify({ judgment: 'P-w16-c2-schedule-intent-contract', passed, failed: 0 }));