/**
 * P-w12-w10-repair-browser.mjs — WP12-K：W10 派生修复浏览器接线。
 *
 * 验证问题：
 *   WP12-J 流水线终点 w10-refresh 在浏览器里只有 report-only：发现过期/无效战斗派生边后
 *   只显示“需显式修复命令”，没有任何入口再点一次就能修复；修复执行层也还只在 lib/CLI 里。
 *   WP12-K 把 host 级修复执行层下沉到浏览器安全的 js/w10-derived-repair-service.mjs，
 *   lib 的 CLI 仅转调它；桥接器新增 w10RepairGate（默认关闭，浏览器开启）把 W10 待修复边
 *   变成确认门：第一次点击停在待确认，第二次点击带显式策略 + 浏览器适配器执行修复。
 *
 * 判据结构：
 *   A. 静态边界与接线：service 浏览器安全、lib 真正委派、bridge 复用 service、html 开门并升版；
 *   B. 服务层：dryRun / 策略全关 / rebakeStale 真实修复 / 幂等 / 非法参数 / lib 与 js 同一实现；
 *   C. 阶段会话真实语义：repairW10 返回 applied=false 时不得伪装成 applied=true；
 *   D. 桥接器默认仍为 report-only（不隐式改工程）；
 *   E. 桥接器开启 w10RepairGate：真实夹具 timing 确认 → W10 确认门 → 二次确认修复 → stale 归零；
 *      文本变化作废、策略全关如实失败、确认前已无待修复走 benign no-change；
 *
 * requires: none
 * sideEffect: none（只读内存夹具 + 读源文件做静态检查）
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const u = (p) => path.join(ROOT, p);
const ASSET_V = JSON.parse(fs.readFileSync(path.join(ROOT, 'asset-version.json'), 'utf8')).v;
const mod = (p) => import(pathToFileURL(u(p)).href + `?v=${ASSET_V}`);

const bridgeMod = await mod('js/macro-apply-stage-bridge.mjs');
const serviceMod = await mod('js/w10-derived-repair-service.mjs');
const libRepair = await mod('lib/cli-combat-derived-repair.mjs');
const sessionMod = await mod('js/playback-stage-session.mjs');
const { createHeadlessCutPlayer } = await mod('lib/headless-cut-player.mjs');
const combatMutations = await mod('lib/cli-combat-mutations.mjs');
const { inspectW10DerivedArtifacts } = await mod('js/w10-derived-status.mjs');

const {
  createMacroApplyStageBridge,
  classifyW10StageEnvelope,
  DEFAULT_W10_REPAIR_POLICIES,
} = bridgeMod;
const {
  repairW10DerivedArtifactsForHost,
  W10_DERIVED_REPAIR_SCHEMA,
} = serviceMod;
const { createPlaybackStageSession } = sessionMod;

let passed = 0;
let failed = 0;
function ok(label, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    console.log(`FAIL ${label} — ${detail}`);
  }
}

const ALL_OFF = { rebakeStale: false, clearInvalid: false, clearMissingEndpoints: false };

function makeW10Host() {
  const { player: host } = createHeadlessCutPlayer();
  host.tailDuration = 20;
  host.addTrack('A', [-3, 0, 0]);
  host.addTrack('B', [0, 0, 0]);
  host.addTrack('C', [0, 0, 2]);
  const pair = combatMutations.createCombatPairForHost(host, {
    attackTrackId: 'A', defenseTrackId: 'B', attackType: 'thrust_step', defenseType: 'parry_kick',
    attackTime: 4, contactAt: 7.2, attackDuration: 5, defenseDuration: 8,
  });
  const attackNode = host.tracks.find((track) => track.id === 'A').nodes.find((node) => node.id === pair.attackNodeId);
  attackNode.convergeId = 'g1';
  // WP39-A2 后武器动作不再充当对白承载卡：另设一条非战斗 keyed 动作（combo）承接 timing，
  //   已烘焙的 W10 边则按真实“动作时长被改”路径直接变 stale，继续覆盖 W10 修复门本身。
  const carrier = host.addNode('C', {
    type: 'combo', duration: 4, playback: { mode: 'hold-tail', rate: 1 }, convergeId: 'g1',
  }, 4);
  carrier.convergeId = 'g1';
  const baked = combatMutations.bakeCombatEdgeForHost(host, { edgeId: pair.edgeId });
  attackNode.duration += 0.8;
  host.cameraTrack = { nodes: [{ id: 'g1', type: 'group', subjects: 'A,C', time: 4, duration: 12, convergeId: 'g1' }] };
  host.subtitles = [{ id: 's1', time: 4, duration: 6, speaker: 'C', text: '短字幕' }];
  const cues = [{ cueId: 's1', captionId: 's1', start: 4, end: 10.2, speaker: 'C', text: '需要延长的台词' }];
  const bindings = [{ cueIds: ['s1'], nodeId: carrier.id, targetType: 'track' }];
  return { host, pair, carrier, bakedOk: Boolean(baked && baked.ok), cues, bindings };
}

// 已烘焙战斗边经“动作时长被改”（直接改攻击动作时长，等价于任何合法时长写入）变 stale。
function makeStaleHost() {
  const fixture = makeW10Host();
  fixture.timedOk = fixture.bakedOk;
  return fixture;
}

const PIPELINE_TOKEN = 'proj_fake_0000000000000009';
function envelope(stage, status, plan) {
  return { schema: 'voxel.playback-stage-plan/v1', stage, status, projectionToken: PIPELINE_TOKEN, sessionRevision: 0, plan };
}

// ── A. 静态边界与接线 ────────────────────────────────────────────────────
console.log('A. 静态边界与接线：service / lib 委派 / bridge / html');
{
  const serviceSrc = fs.readFileSync(u('js/w10-derived-repair-service.mjs'), 'utf8');
  const serviceCode = serviceSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok('A1 service 浏览器安全：只复用 combat-pair-service + w10-derived-repair-plan，不 import node:/lib/ 不触 DOM',
    /import\s*\{[\s\S]*?bakeCombatEdgeOffsets[\s\S]*?clearCombatEdgeBake[\s\S]*?\}\s*from\s*'\.\/combat-pair-service\.mjs(?:\?v=[^']*)?'/.test(serviceCode)
    && /from\s*'\.\/w10-derived-repair-plan\.mjs(?:\?v=[^']*)?'/.test(serviceCode)
    && !/from\s+['"]node:/.test(serviceCode)
    && !/from\s+['"]\.\.\/lib\//.test(serviceCode)
    && !/\bdocument\./.test(serviceCode)
    && !/\bwindow\./.test(serviceCode)
    && typeof repairW10DerivedArtifactsForHost === 'function'
    && W10_DERIVED_REPAIR_SCHEMA === 'voxel.cli-w11-derived-repair/v1',
    'service crossed browser boundary or missing exports');

  const libSrc = fs.readFileSync(u('lib/cli-combat-derived-repair.mjs'), 'utf8');
  ok('A2 lib CLI 真正委派 js service（不再自留 host 执行副本），仍导出 CLI 命令与兼容函数',
    /from\s*'\.\.\/js\/w10-derived-repair-service\.mjs(?:\?v=[^']*)?'/.test(libSrc)
    && !/bakeCombatEdgeForHost|clearCombatBakeForHost/.test(libSrc)
    && !/from\s*'\.\.\/js\/w10-derived-repair-plan\.mjs/.test(libSrc)
    && typeof libRepair.repairW10DerivedArtifactsCommand === 'function'
    && typeof libRepair.derivedRepairHelp === 'function'
    && libRepair.repairW10DerivedArtifactsForHost === repairW10DerivedArtifactsForHost
    && libRepair.W10_DERIVED_REPAIR_SCHEMA === W10_DERIVED_REPAIR_SCHEMA,
    'lib must delegate to js service and keep CLI surface');

  const bridgeSrc = fs.readFileSync(u('js/macro-apply-stage-bridge.mjs'), 'utf8');
  const bridgeCode = bridgeSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok('A3 bridge 浏览器安全且复用 service；默认策略常量存在、门默认关闭（只由 options.w10RepairGate 显式开启）',
    /from\s*'\.\/w10-derived-repair-service\.mjs(?:\?v=[^']*)?'/.test(bridgeCode)
    && !/from\s+['"]node:/.test(bridgeCode)
    && !/from\s+['"]\.\.\/lib\//.test(bridgeCode)
    && DEFAULT_W10_REPAIR_POLICIES.rebakeStale === true
    && DEFAULT_W10_REPAIR_POLICIES.clearInvalid === true
    && DEFAULT_W10_REPAIR_POLICIES.clearMissingEndpoints === true
    && /options\.w10RepairGate === true/.test(bridgeCode)
    && /待确认（W10）/.test(bridgeCode)
    && /w10-no-pending-repair/.test(bridgeCode),
    'bridge wiring missing');

  const html = fs.readFileSync(u('cut-player.html'), 'utf8');
  ok('A4 html 创建桥接器时显式开启 W10 确认门与 WP13-C 原子回滚，且桥接器 import 版本戳已升版',
    html.includes("createMacroApplyStageBridge(player, { w10RepairGate: true, atomic: true })")
    && /import\s*\{\s*createMacroApplyStageBridge\s*\}\s*from\s*'\.\/js\/macro-apply-stage-bridge\.mjs\?v=\d{12}'/.test(html),
    'html must pass { w10RepairGate: true, atomic: true } and bump version stamp');

  const w10Report = classifyW10StageEnvelope(envelope('w10-refresh', 'needs-repair', {
    pendingEdges: [{ edgeId: 'edge-1', status: 'stale', reason: 'timing-changed' }],
  }));
  ok('A5 分类默认仍是 report-only（无门），带 pending 数量与分解',
    w10Report.mode === 'report-only' && w10Report.pendingCount === 1 && w10Report.operationCount === 1
    && w10Report.pendingBreakdown.stale === 1 && /需显式修复命令/.test(w10Report.statusText),
    JSON.stringify(w10Report));

  const w10Gate = classifyW10StageEnvelope(envelope('w10-refresh', 'needs-repair', {
    pendingEdges: [
      { edgeId: 'edge-1', status: 'stale' },
      { edgeId: 'edge-2', status: 'invalid', reason: 'endpoint-missing' },
    ],
  }), { w10Gate: true, repairW10: () => ({ ok: true }) });
  ok('A6 开门且有适配器：needs-confirm，状态文案含条数/分解/再点确认',
    w10Gate.mode === 'needs-confirm' && w10Gate.pendingCount === 2 && w10Gate.confirmCount === 2
    && w10Gate.pendingBreakdown.stale === 1 && w10Gate.pendingBreakdown.invalid === 1
    && w10Gate.pendingBreakdown.missingEndpoints === 1
    && /待确认（W10）/.test(w10Gate.statusText) && /过期 1/.test(w10Gate.statusText)
    && /无效 1/.test(w10Gate.statusText) && /端点缺失 1/.test(w10Gate.statusText)
    && /再点「应用文本」确认/.test(w10Gate.statusText),
    JSON.stringify(w10Gate));

  const w10Explicit = classifyW10StageEnvelope(envelope('w10-refresh', 'needs-repair', {
    pendingEdges: [{ edgeId: 'edge-1', status: 'stale' }],
  }), { allowW10Repair: true, repairW10: () => ({ ok: true }) });
  ok('A7 旧显式授权路径保持 ready（WP12-J 回归不破）',
    w10Explicit.mode === 'ready' && w10Explicit.pendingCount === 1, JSON.stringify(w10Explicit));

  const w10None = classifyW10StageEnvelope(envelope('w10-refresh', 'no-change', { pendingEdges: [] }), { w10Gate: true, repairW10: () => ({ ok: true }) });
  ok('A8 无待修复边时即使开门也是 no-change（不制造空确认门）',
    w10None.mode === 'no-change' && w10None.pendingCount === 0, JSON.stringify(w10None));
}

// ── B. 服务层真实 host 行为 ──────────────────────────────────────────────
console.log('B. 修复服务层：dryRun / 策略 / 真实修复 / 幂等 / 校验');
{
  const { host, pair, bakedOk, timedOk } = makeStaleHost();
  const before = inspectW10DerivedArtifacts(host);
  ok('B1 前置：已烘焙战斗边，经真实 timing 写入后变 stale',
    bakedOk && timedOk
    && before.edges.some((edge) => edge.edgeId === pair.edgeId && edge.status === 'stale')
    && before.summary.stale === 1,
    JSON.stringify(before.summary));

  const dry = repairW10DerivedArtifactsForHost(host, { rebakeStale: true, dryRun: true });
  const afterDry = inspectW10DerivedArtifacts(host);
  ok('B2 dryRun：只出计划不写入（applied=false changed=false，派生仍 stale）',
    dry.ok === true && dry.applied === false && dry.changed === false && dry.dryRun === true
    && dry.plan.actionable.length === 1 && dry.plan.actionable[0].edgeId === pair.edgeId
    && afterDry.summary.stale === 1,
    JSON.stringify({ dry: { ok: dry.ok, applied: dry.applied }, after: afterDry.summary }));

  const off = repairW10DerivedArtifactsForHost(host, ALL_OFF);
  const afterOff = inspectW10DerivedArtifacts(host);
  ok('B3 策略全关：ok=true 但 applied=false（零动作不伪装已修），派生仍 stale',
    off.ok === true && off.applied === false && off.changed === false
    && off.plan.actionable.length === 0 && afterOff.summary.stale === 1,
    JSON.stringify({ off: { ok: off.ok, applied: off.applied }, after: afterOff.summary }));

  const bad = repairW10DerivedArtifactsForHost(host, { rebakeStale: true, sampleHz: 'abc' });
  ok('B4 非法 bake 参数如实报错 invalid-bake-option',
    bad.ok === false && bad.applied === false && bad.code === 'invalid-bake-option',
    JSON.stringify({ ok: bad.ok, code: bad.code }));

  const fix = repairW10DerivedArtifactsForHost(host, { rebakeStale: true });
  const afterFix = inspectW10DerivedArtifacts(host);
  ok('B5 rebakeStale 真实修复：repairSummary 1 条 rebake，修复后该边 current、stale 归零',
    fix.ok === true && fix.applied === true && fix.changed === true
    && fix.repairSummary.executed === 1 && fix.repairSummary.rebake === 1 && fix.repairSummary.clear === 0
    && afterFix.edges.some((edge) => edge.edgeId === pair.edgeId && edge.status === 'current')
    && afterFix.summary.stale === 0,
    JSON.stringify({ fix: fix.repairSummary, after: afterFix.summary }));

  const again = repairW10DerivedArtifactsForHost(host, { rebakeStale: true });
  ok('B6 幂等：已修复后再次修复返回 applied=false、无动作',
    again.ok === true && again.applied === false && again.plan.actionable.length === 0,
    JSON.stringify({ ok: again.ok, applied: again.applied }));

  const libFix = libRepair.repairW10DerivedArtifactsForHost(host, { rebakeStale: true });
  ok('B7 lib 转调同一实现：与 js service 行为一致（幂等下仍 ok/applied=false）',
    libFix.ok === true && libFix.applied === false && libFix.schema === W10_DERIVED_REPAIR_SCHEMA,
    JSON.stringify({ ok: libFix.ok, applied: libFix.applied, schema: libFix.schema }));
}

// ── C. 阶段会话语义：applied=false 不伪装为 applied=true ──────────────────
console.log('C. 阶段会话 applyW10 如实反映修复结果');
{
  const { host, pair, timedOk } = makeStaleHost();
  const session = createPlaybackStageSession(host, { defaults: { convergeId: 'g1' } });
  const plan = session.planStage('w10-refresh');
  const noAction = session.applyStage('w10-refresh', plan, {
    allowW10Repair: true,
    repairW10: () => ({ ok: true, applied: false, changed: false, code: 'w10-repair-no-actionable' }),
  });
  ok('C1 适配器返回 ok/applied=false → 会话 applied=false 且透传 result（不伪装已应用）',
    timedOk && plan.status === 'needs-repair'
    && noAction.ok === true && noAction.applied === false
    && noAction.code === 'w10-repair-no-actionable'
    && noAction.result && noAction.result.applied === false,
    JSON.stringify({ ok: noAction.ok, applied: noAction.applied, code: noAction.code }));

  const fixed = session.applyStage('w10-refresh', plan, {
    allowW10Repair: true,
    repairW10: (targetHost, opts) => repairW10DerivedArtifactsForHost(targetHost, {
      rebakeStale: true,
      edgeIds: opts.edgeIds,
    }),
  });
  ok('C2 注入真实适配器后 applied=true 且该边回到 current',
    fixed.ok === true && fixed.applied === true
    && inspectW10DerivedArtifacts(host).summary.stale === 0
    && pair.edgeId === plan.plan.pendingEdges[0].edgeId,
    JSON.stringify({ ok: fixed.ok, applied: fixed.applied }));
}

// ── D. 桥接器默认口径：不开门仍 report-only，不隐式改工程 ────────────────
console.log('D. 桥接器默认（不开门）：report-only 且不动 W10');
{
  const { host, pair, cues, bindings } = makeW10Host();
  const bridge = createMacroApplyStageBridge(host, { defaults: { convergeId: 'g1', cues, bindings } });
  const r1 = bridge.previewPipelineAfterMacroApply('w10-default-text', {});
  const r2 = bridge.confirmPending('w10-default-text', { allowRipple: true, allowConfirmation: true });
  const w10Rec = (r2.stages || []).find((s) => s.stage === 'w10-refresh');
  const staleAfter = inspectW10DerivedArtifacts(host);
  ok('D1 不开门：timing 确认后 w10 记录 report-only（w10-repair-not-authorized），不挂 pending，W10 仍 stale',
    r1.mode === 'needs-confirm' && r1.pending.stage === 'timing'
    && r2.mode === 'completed' && r2.ok === true && r2.pending === null
    && w10Rec && w10Rec.mode === 'report-only' && w10Rec.code === 'w10-repair-not-authorized'
    && bridge.hasPending() === false
    && staleAfter.edges.some((edge) => edge.edgeId === pair.edgeId && edge.status === 'stale'),
    JSON.stringify({ stages: (r2.stages || []).map((s) => [s.stage, s.mode, s.code]), after: staleAfter.summary }));
}

// ── E. 开门：真实夹具两段确认 → W10 修复 ────────────────────────────────
console.log('E. w10RepairGate 开启：真实夹具两段确认与边界');
{
  const fixture = makeW10Host();
  const { host, pair, cues, bindings } = fixture;
  const bridge = createMacroApplyStageBridge(host, { w10RepairGate: true, defaults: { convergeId: 'g1', cues, bindings } });
  const r1 = bridge.previewPipelineAfterMacroApply('w10-gate-text', {});
  const r2 = bridge.confirmPending('w10-gate-text', { allowRipple: true, allowConfirmation: true });
  const staleAfterR2 = inspectW10DerivedArtifacts(host);
  ok('E1 第一次点击停在 timing；第二次点击完成 timing 后停在 W10 确认门（不自动改派生）',
    r1.mode === 'needs-confirm' && r1.pending.stage === 'timing'
    && r2.handled === true && r2.mode === 'needs-confirm' && r2.ok === true
    && r2.pending && r2.pending.stage === 'w10-refresh' && r2.pending.mode === 'needs-confirm'
    && /已完成：/.test(r2.statusText) && /待确认（W10）/.test(r2.statusText)
    && /过期 1/.test(r2.statusText) && /再点「应用文本」确认/.test(r2.statusText)
    && bridge.hasPending() === true
    && staleAfterR2.edges.some((edge) => edge.edgeId === pair.edgeId && edge.status === 'stale'),
    JSON.stringify({ r2mode: r2.mode, pending: r2.pending && r2.pending.stage, status: r2.statusText, after: staleAfterR2.summary }));

  const r3 = bridge.confirmPending(r2.text, { allowRipple: true, allowConfirmation: true });
  const afterR3 = inspectW10DerivedArtifacts(host);
  const w10Rec = (r3.stages || []).find((s) => s.stage === 'w10-refresh');
  ok('E2 第三次点击确认 W10：完成全阶段，w10 applied 1 条，stale 归零该边 current，pending 清空',
    r3.handled === true && r3.mode === 'completed' && r3.ok === true && r3.applied === true
    && r3.confirmedStage === 'w10-refresh' && r3.pending === null
    && w10Rec && w10Rec.mode === 'applied' && w10Rec.operationCount === 1
    && /W10 已修复 1 条/.test(w10Rec.statusText)
    && /全阶段：/.test(r3.statusText) && /W10 已修复 1 条/.test(r3.statusText)
    && bridge.hasPending() === false
    && afterR3.edges.some((edge) => edge.edgeId === pair.edgeId && edge.status === 'current')
    && afterR3.summary.stale === 0,
    JSON.stringify({ r3: { mode: r3.mode, ok: r3.ok, applied: r3.applied, confirmedStage: r3.confirmedStage, status: r3.statusText }, w10: w10Rec && [w10Rec.mode, w10Rec.operationCount], after: afterR3.summary }));
}

{
  // 文本变化：到 W10 确认门后编辑器文本被改 → pending 作废，不写派生
  const { host, pair, cues, bindings } = makeW10Host();
  const bridge = createMacroApplyStageBridge(host, { w10RepairGate: true, defaults: { convergeId: 'g1', cues, bindings } });
  bridge.previewPipelineAfterMacroApply('w10-text-change', {});
  const toW10 = bridge.confirmPending('w10-text-change', { allowRipple: true, allowConfirmation: true });
  const changed = bridge.confirmPending('w10-text-change-edited', { allowRipple: true, allowConfirmation: true });
  const afterChanged = inspectW10DerivedArtifacts(host);
  ok('E3 W10 确认门前文本变化：macro-text-changed 拒绝并作废 pending，派生仍 stale 未写',
    toW10.pending && toW10.pending.stage === 'w10-refresh'
    && changed.handled === false && changed.code === 'macro-text-changed'
    && bridge.hasPending() === false
    && afterChanged.edges.some((edge) => edge.edgeId === pair.edgeId && edge.status === 'stale'),
    JSON.stringify({ changed: { handled: changed.handled, code: changed.code }, after: afterChanged.summary }));
}

{
  // 策略全关：确认后如实失败（不伪装已修复）
  const { host, pair, cues, bindings } = makeW10Host();
  const bridge = createMacroApplyStageBridge(host, {
    w10RepairGate: true,
    w10Policies: ALL_OFF,
    defaults: { convergeId: 'g1', cues, bindings },
  });
  bridge.previewPipelineAfterMacroApply('w10-policy-off', {});
  const toW10 = bridge.confirmPending('w10-policy-off', { allowRipple: true, allowConfirmation: true });
  const denied = bridge.confirmPending(toW10.text, { allowRipple: true, allowConfirmation: true });
  const afterDenied = inspectW10DerivedArtifacts(host);
  ok('E4 策略全关时确认 W10：如实失败（ok=false、applied=false、W10确认未应用），派生仍 stale',
    toW10.pending && toW10.pending.stage === 'w10-refresh'
    && denied.handled === true && denied.ok === false && denied.applied === false
    && /w10-repair-no-actionable/.test(denied.statusText || '')
    && /W10确认未应用/.test(denied.statusText || '')
    && afterDenied.edges.some((edge) => edge.edgeId === pair.edgeId && edge.status === 'stale'),
    JSON.stringify({ denied: { ok: denied.ok, applied: denied.applied, status: denied.statusText }, after: afterDenied.summary }));
}

{
  // 确认前别的入口已修复：applyW10 实时诊断无待修 → benign no-change，不失败也不重复写
  const { host, pair, cues, bindings } = makeW10Host();
  const bridge = createMacroApplyStageBridge(host, { w10RepairGate: true, defaults: { convergeId: 'g1', cues, bindings } });
  bridge.previewPipelineAfterMacroApply('w10-race', {});
  const toW10 = bridge.confirmPending('w10-race', { allowRipple: true, allowConfirmation: true });
  const external = repairW10DerivedArtifactsForHost(host, { rebakeStale: true });
  const raced = bridge.confirmPending(toW10.text, { allowRipple: true, allowConfirmation: true });
  const w10Rec = (raced.stages || []).find((s) => s.stage === 'w10-refresh');
  ok('E5 确认前 W10 已被别处修复：实时重诊断无待修复 → benign no-change，ok=true 不重复写也不报失败',
    toW10.pending && toW10.pending.stage === 'w10-refresh'
    && external.ok === true && external.applied === true
    && raced.handled === true && raced.ok === true && raced.mode === 'completed'
    && w10Rec && w10Rec.mode === 'no-change'
    && /W10 无变更/.test(w10Rec.statusText || '')
    && inspectW10DerivedArtifacts(host).summary.stale === 0,
    JSON.stringify({ raced: { ok: raced.ok, mode: raced.mode, status: raced.statusText }, w10: w10Rec && [w10Rec.mode, w10Rec.statusText] }));
}

console.log(`PASS P-w12-w10-repair-browser: ${passed}/${failed}`);
console.log(JSON.stringify({ judgment: 'P-w12-w10-repair-browser', passed, failed }));
process.exit(failed ? 1 : 0);