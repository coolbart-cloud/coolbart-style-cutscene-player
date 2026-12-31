#!/usr/bin/env node
/**
 * P-w8-page-adapter.mjs — W8-9a0 页面适配层与稳定调度目标键。
 *
 * 覆盖：
 * - 宿主位置/nodesByTrack/组窗口收口；
 * - sequence / 多 mover / ripple / 已贴近 / walk 事务分类；
 * - 配方步骤 targetKey 不依赖会重建的相机副本 id；
 * - targetKey 进入事务 walk 字段、recipe flow 与工程 sidecar，刷新导入后仍可恢复。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const adapterMod = await import(pathToFileURL(path.join(ROOT, 'js/w8-page-adapter.mjs')).href);
const flowMod = await import(pathToFileURL(path.join(ROOT, 'js/recipe-schedule-flow.mjs')).href);
const playerMod = await import(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href);
const fixtureMod = await import(pathToFileURL(path.join(ROOT, 'js/testing-w8-dual-shot.mjs')).href);

const {
  PAGE_ADAPTER_SCHEMA,
  buildStableScheduleTargetKey,
  classifyScheduleOutcome,
  buildPageScheduleRequest,
  createNodesByTrack,
  resolveMemberPositions,
  deriveParallelWalkPlans,
  resolveDialogueEntrySchedulePolicy,
  ensureConvergenceStableId,
  resolveConvergenceScopeId,
} = adapterMod;
const { runScheduledRecipeFlow } = flowMod;
const { CutPlayer } = playerMod;
const { createDualShotPlayer, W8_FIXTURE_CONVERGE_ID } = fixtureMod;

let green = 0;
let red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) { green++; console.log('  ok  ' + label); }
  else {
    red++;
    fails.push(label + (detail ? ` — ${detail}` : ''));
    console.log('  ✗ ' + label + (detail ? ` — ${detail}` : ''));
  }
}

console.log('A 组 纯函数：稳定键与执行分类');
{
  const base = {
    convergeId: 'g1', moverId: 'A', recipeId: 'reverse_close',
    stepIndex: 0, lane: 1, windowStart: 1,
  };
  const k1 = buildStableScheduleTargetKey(base);
  const k2 = buildStableScheduleTargetKey({ ...base });
  const kRecipe = buildStableScheduleTargetKey({ ...base, recipeId: 'other' });
  const kStep = buildStableScheduleTargetKey({ ...base, stepIndex: 1 });
  const kWindow = buildStableScheduleTargetKey({ ...base, windowStart: 3 });

  ok(k1 === k2 && typeof k1 === 'string' && k1.startsWith('w8-target:g1:A:'),
    'A1 同配方步骤与原始窗口生成确定 targetKey', k1);
  ok(k1 !== kRecipe && k1 !== kStep && k1 !== kWindow,
    'A2 配方、步骤、原始窗口任一身份变化都会换键');
  ok(buildStableScheduleTargetKey({ ...base, windowStart: null }) === null,
    'A3 缺原始窗口时不伪造稳定键，交回事务旧回退逻辑');

  const legacyGroup = { id: 'runtime-c1', type: 'group', group: 'A,B,C' };
  const ensuredId = ensureConvergenceStableId(legacyGroup);
  ok(ensuredId === 'runtime-c1' && legacyGroup.convergeId === 'runtime-c1',
    'A3b 旧宏根组首次作为作用域时把运行时 id 提升为 convergeId');
  ok(ensureConvergenceStableId({ id: 'x', type: 'group', convergeId: 'stable-g' }) === 'stable-g',
    'A3c 已有 convergeId 不被运行时 id 覆盖');
  ok(ensureConvergenceStableId({ id: 'cut1', type: 'cut' }) === null,
    'A3d 普通 cut 不分配汇流身份');
  ok(resolveConvergenceScopeId({ id: 'r1', type: 'group' }) === 'r1'
    && resolveConvergenceScopeId(null, '*') === '*',
    'A3e 只读作用域解析保留无节点全局回落');

  const sequence = classifyScheduleOutcome(
    { schema: 'voxel.schedule-report/v1', status: 'ready', code: 'ready' },
    { recipe: { id: 'seq', capabilities: { sequenceMode: 'sequence' } } },
  );
  ok(sequence.primaryCode === 'unsupported-sequence' && sequence.unsupported,
    'A4 多时间窗 sequence 在组合事务落地前显式 unsupported', JSON.stringify(sequence));

  const multi = classifyScheduleOutcome(
    {
      schema: 'voxel.schedule-report/v1', status: 'ready', code: 'ready',
      legacyPlan: { walks: [{ moverId: 'A' }, { moverId: 'B' }] },
    },
    {},
  );
  ok(multi.primaryCode === 'unsupported-multi-mover',
    'A5 双侧 walks/migrations 不被单 mover 事务静默吞掉', JSON.stringify(multi));

  const parallelReport = {
    status: 'ready',
    ripple: { delta: 0 },
    legacyPlan: {
      arrival: 2.75,
      walks: [
        { trackId: 'A', time: 0, duration: 2.75, path: [[-4, 0, 0], [1.5, 0, 0]] },
        { trackId: 'B', time: 0, duration: 2.75, path: [[4, 0, 0], [-1.5, 0, 0]] },
      ],
      migrations: [
        { trackId: 'A', nodeIds: ['faceA'], target: [1.5, 0, 0] },
        { trackId: 'B', nodeIds: ['faceB'], target: [-1.5, 0, 0] },
      ],
    },
  };
  const parallelPlans = deriveParallelWalkPlans(parallelReport);
  ok(parallelPlans.length === 2
    && parallelPlans[0].migrationNodeIds.join(',') === 'faceA'
    && parallelPlans[1].target[0] === -1.5,
    'A5b ready 且无 ripple 的旧双侧规划可转换为批量 walkPlans');
  ok(deriveParallelWalkPlans({
    ...parallelReport,
    status: 'need-ripple',
    ripple: { delta: 2, postShiftConflicts: [{ code: 'walk-window-busy' }] },
  }).length === 0,
    'A5c ripple 后仍有冲突时不把双侧规划伪装成批量事务');
  ok(deriveParallelWalkPlans({
    ...parallelReport,
    status: 'need-ripple',
    ripple: { delta: 2, postShiftConflicts: [] },
  }).length === 2,
    'A5d 已完成移位后冲突验算的双侧 ripple 报告可进入批量确认流');

  const ripple = classifyScheduleOutcome(
    { schema: 'voxel.schedule-report/v1', status: 'need-ripple', code: 'time-conflict', ripple: { delta: 2 } },
    { from: [-4, 0, 0], toward: [4, 0, 0] },
  );
  ok(ripple.primaryCode === 'need-ripple' && ripple.needsRipple && ripple.needsWalk,
    'A6 有位移且需 ripple 时保留确认与 walk 语义', JSON.stringify(ripple));

  const close = classifyScheduleOutcome(
    {
      schema: 'voxel.schedule-report/v1', status: 'ready', code: 'ready',
      walkPlan: { ok: true, duration: 0 },
      legacyPlan: { changed: false, reason: 'gap-close' },
    },
    { from: [0, 0, 0], toward: [0.2, 0, 0] },
  );
  ok(close.primaryCode === 'direct-ready' && close.alreadyClose && !close.needsWalk,
    'A7 gap-close/零距离归类为直接配方，而不是插入零时长 walk', JSON.stringify(close));

  const blocked = classifyScheduleOutcome(
    { schema: 'voxel.schedule-report/v1', status: 'blocked', code: 'seated-anchored' },
    { from: [-4, 0, 0], toward: [4, 0, 0] },
  );
  ok(blocked.primaryCode === 'blocked' && !blocked.runnable,
    'A8 硬阻塞不可通过 ripple 确认绕过');

  const manualReverse = resolveDialogueEntrySchedulePolicy({
    recipe: { id: 'reverse_close', forceOtsConverge: true },
    wantsTightOts: true,
    entrySource: 'manual',
  });
  ok(manualReverse.singleMoverSupported === true
    && manualReverse.parallelBatchSupported === false,
    'A9a 手动 reverse_close 保持 W6e 单侧强力收敛语义');

  const scanReverse = resolveDialogueEntrySchedulePolicy({
    recipe: { id: 'reverse_close', forceOtsConverge: true },
    wantsTightOts: true,
    entrySource: 'converge-scan',
  });
  ok(scanReverse.singleMoverSupported === false
    && scanReverse.parallelBatchSupported === true,
    'A9b 旧一键扫描建组入口显式请求双侧批量事务，不继承手动单侧策略');

  const scanPlain = resolveDialogueEntrySchedulePolicy({
    recipe: { id: 'action_reaction' },
    wantsTightOts: false,
    entrySource: 'converge-scan',
  });
  ok(scanPlain.w8ScheduleRequested === false
    && scanPlain.parallelBatchSupported === false,
    'A9c 扫描入口遇到非 OTS 配方时不强行插入 W8 走位');
}

console.log('B 组 真实 CutPlayer：宿主状态收口与报告生成');
{
  CutPlayer.prototype._init = function () {};
  const { player, ids } = createDualShotPlayer(CutPlayer);
  const nodesByTrack = createNodesByTrack(player);
  ok(Array.isArray(nodesByTrack.A) && Array.isArray(nodesByTrack.B),
    'B1 tracks 被收口为 nodesByTrack');

  const positions = resolveMemberPositions(player, ['A', 'B'], 1);
  ok(Array.isArray(positions.A) && Array.isArray(positions.B),
    'B2 可从真实轨道解析 A/B 位置', JSON.stringify(positions));

  const req = buildPageScheduleRequest({
    player,
    convergeId: W8_FIXTURE_CONVERGE_ID,
    moverId: 'A',
    memberIds: ['A', 'B'],
    cutTime: 1,
    endTime: 5,
    duration: 4,
    from: [-4, 0, 0],
    toward: [4, 0, 0],
    recipe: { id: 'reverse_close' },
    stepIndex: 0,
    lane: 1,
    speakerMap: { global: { 甲: 'lead', 乙: 'support' } },
    cues: [
      { cueId: 'cue-1', start: 1.2, end: 2.2, speaker: '甲', text: '第一句' },
      { cueId: 'cue-2', start: 2.4, end: 3.4, speaker: '乙', text: '第二句' },
    ],
  });

  ok(req.ok && req.schema === PAGE_ADAPTER_SCHEMA,
    'B3 适配请求返回版本化 schema', req.code);
  ok(req.report?.schema === 'voxel.schedule-report/v1'
    && ['need-ripple', 'ready'].includes(req.report.status),
    'B4 内部生成 W8-6 报告', `${req.report?.status}/${req.report?.code}`);
  ok(req.shotPlan?.schema === 'voxel.shot-plan/v1' && req.shotPlan.shots.length >= 2,
    'B5 cues + speakerMap 可生成对白 ShotPlan', JSON.stringify(req.shotPlan?.shots?.length));
  ok(req.targetKey?.includes('reverse_close') && req.targetKey.includes('t-1'),
    'B6 targetKey 绑定原始组起点而非相机节点 id', req.targetKey);
  ok(req.hostState.groupWindow.start === 1 && req.hostState.groupWindow.end === 5,
    'B7 duration 被收口为显式组窗口');
  ok(req.scheduleOptions.nodesByTrack === nodesByTrack || !!req.scheduleOptions.nodesByTrack.A,
    'B8 scheduleOptions 携带低层几何裁决所需节点表');
  ok(ids.cameras.length === 4, 'B9 fixture 具备 4 个相机副本，供稳定键语义对照');

  const dualReq = buildPageScheduleRequest({
    player,
    convergeId: W8_FIXTURE_CONVERGE_ID,
    moverId: 'A',
    memberIds: ['A', 'B'],
    cutTime: 1,
    endTime: 5,
    duration: 4,
    from: [-4, 0, 0],
    toward: [4, 0, 0],
    recipe: { id: 'dual_close' },
    entrySource: 'converge-scan',
    stepIndex: 0,
    lane: 1,
    parallelBatchSupported: true,
  });
  ok(dualReq.entrySource === 'converge-scan',
    'B10a 页面请求保留旧扫描入口来源');
  ok(dualReq.walkPlans?.length === 2
    && dualReq.walkPlans.map(p => p.moverId).join(',') === 'A,B',
    'B10 显式开启批量后，适配层输出同窗口 A/B walkPlans',
    JSON.stringify(dualReq.walkPlans?.map(p => p.moverId)));
  ok(dualReq.classification.primaryCode === 'need-ripple'
    && dualReq.targetKeys?.A?.endsWith(':A')
    && dualReq.targetKeys?.B?.endsWith(':B'),
    'B11 双侧 ripple 分类与按 mover 隔离的稳定键映射就绪',
    JSON.stringify({ code: dualReq.classification.primaryCode, keys: dualReq.targetKeys }));

  const dualTx = player.applyScheduleTransaction(dualReq.report, {
    allowRipple: true,
    targetKey: dualReq.targetKey,
    targetKeys: dualReq.targetKeys,
  });
  ok(dualTx.ok === true && dualTx.walks?.length === 2
    && dualTx.moverIds.join(',') === 'A,B',
    'B12 真实 CutPlayer 在同一事务提交 A/B 两条 ripple walk',
    JSON.stringify(dualTx).slice(0, 320));
  const dualUndo = player.undoScheduleTransaction();
  ok(dualUndo.ok === true, 'B13 双侧组合事务可一次撤销');
}

console.log('C 组 配方 flow + 事务 + 工程往返：targetKey 落盘恢复');
{
  CutPlayer.prototype._init = function () {};
  const { player, ids } = createDualShotPlayer(CutPlayer);
  const targetKey = buildStableScheduleTargetKey({
    convergeId: W8_FIXTURE_CONVERGE_ID,
    moverId: 'A',
    recipeId: 'reverse_close',
    stepIndex: 0,
    lane: 1,
    windowStart: 1,
  });

  const req = buildPageScheduleRequest({
    player,
    convergeId: W8_FIXTURE_CONVERGE_ID,
    moverId: 'A',
    memberIds: ['A', 'B'],
    cutTime: 1,
    endTime: 5,
    from: [-4, 0, 0],
    toward: [4, 0, 0],
    recipe: { id: 'reverse_close' },
    targetKey,
  });

  let mutationWindow = null;
  const result = runScheduledRecipeFlow({
    player,
    report: req.report,
    recipe: { id: 'reverse_close' },
    allowRipple: true,
    targetKey,
    recipeContext: { group: { time: 1, duration: 4 } },
    applyRecipe: (recipe, context) => {
      mutationWindow = context.scheduleWindow;
      // 使用真实相机副本生产入口，避免用手工 push 的假副本绕过 createCopy 身份链。
      const copy = player.createCopy(ids.faceA, 1);
      const cam = copy?.node || copy?.camera || copy;
      if (cam && cam.id) {
        cam.time = context.group.time;
        cam.convergeId = W8_FIXTURE_CONVERGE_ID;
        cam.recipe = recipe.id;
      }
      return { created: [cam?.id].filter(Boolean), copy };
    },
  });

  ok(result.ok && result.transaction?.ok,
    'C1 适配报告可进入配方组合事务', JSON.stringify(result).slice(0, 240));
  ok(mutationWindow?.targetKey === targetKey && result.transaction.targetKey === targetKey,
    'C2 mutation 窗口与事务回执都携带 targetKey', JSON.stringify(mutationWindow));

  let walk = null;
  for (const track of player.tracks) {
    const hit = (track.nodes || []).find(n => n.walkTargetKey === targetKey);
    if (hit) walk = hit;
  }
  ok(!!walk && walk.walkRole === 'approach' && walk.walkIdemKey.includes(targetKey),
    'C3 新插入 walk 使用稳定逻辑键生成幂等键', JSON.stringify(walk && {
      id: walk.id, key: walk.walkIdemKey, targetKey: walk.walkTargetKey,
    }));

  const doc = player.exportProjectDocument({ name: 'w8-9a0-target-key' });
  const sidecarRecord = doc.sidecar.nodes.find(n => n.walkTargetKey === targetKey);
  ok(!!sidecarRecord && sidecarRecord.walkIdemKey === walk.walkIdemKey,
    'C4 工程 sidecar 显式持久化 walkTargetKey', JSON.stringify(doc.sidecar.nodes));

  const restored = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  const imported = restored.importProjectDocument(JSON.stringify(doc));
  let restoredWalk = null;
  for (const track of restored.tracks) {
    const hit = (track.nodes || []).find(n => n.walkTargetKey === targetKey);
    if (hit) restoredWalk = hit;
  }
  ok(imported.ok && imported.sidecarMerge.matchedNodes >= 1 && !!restoredWalk,
    'C5 导出为工程文档并由新 CutPlayer 导入后稳定键恢复',
    JSON.stringify({ imported: imported.ok, merge: imported.sidecarMerge, restored: !!restoredWalk }));
  ok(!!walk && restoredWalk?.walkIdemKey === walk.walkIdemKey,
    'C6 刷新/重开后幂等键不变，重复配方执行可命中同一 walk',
    JSON.stringify({ before: walk?.walkIdemKey, after: restoredWalk?.walkIdemKey }));
}

console.log(`\n${red === 0 ? '全部通过' : '存在失败'}：${green} 绿 / ${red} 红`);
if (red) {
  for (const item of fails) console.error('FAIL:', item);
  process.exit(1);
}
