/**
 * W8-9a0：真实剪辑台页面到 W8 调度内核之间的只读适配层。
 *
 * 边界：
 * - 本模块不直接操作 DOM、不弹确认框、不执行事务；页面事件处理器负责交互与刷新。
 * - 从 CutPlayer 现有 tracks/cameraTrack/subtitles/dependencies 取宿主状态，
 *   收口为 projectTimeline + buildConvergenceSchedule 所需输入。
 * - 配方相机副本可能在 mutation 后重建 id；配方步骤的幂等身份使用稳定逻辑 targetKey，
 *   不把易变的新相机节点 id 当作跨保存/重开的唯一键。
 * - W8-7b 尚未支持多 mover / 多时间窗组合事务时，这里只显式分类为 unsupported，
 *   不把旧双侧规划伪装成可整组撤销的 W8 事务。
 */

import {
  projectTimeline,
  resolveGroupWindow,
} from './interchange/timeline-projection.mjs?v=202612292140';
import { buildConvergenceSchedule } from './convergence-schedule.mjs?v=202612292140';
import { buildDialogueShotPlan } from './dialogue-shot-plan.mjs?v=202612292140';
import { deriveRecipeCapabilities } from './combo-recipe-capabilities.mjs?v=202612292140';

export const PAGE_ADAPTER_SCHEMA = 'voxel.w8-page-adapter/v1';

/**
 * W8-8d：决定是否把工程字幕/SRT cue 送入对白镜头规划。
 * 手动 reverse_close 保持 W6e 单侧语义，不因为工程里恰好有字幕就改写走位；
 * 旧“扫描对话建组”入口显式属于对白生产链路，默认使用当前字幕与 speakerMap。
 */
export function resolveProjectDialogueInput(input = {}) {
  const {
    player = null,
    cues = null,
    speakerMap = null,
    entrySource = 'manual',
    includeProjectCues = false,
  } = input;

  const explicitCues = Array.isArray(cues);
  const enabled = explicitCues
    || includeProjectCues === true
    || entrySource === 'converge-scan';

  const rawCues = explicitCues
    ? cues
    : (enabled && player && Array.isArray(player.subtitles) ? player.subtitles : null);

  // CutPlayer 字幕是 time/duration 模型；对白规划器使用 start/end。
  // 保留 sourceCueIds，使生成的 ShotPlan 能回溯到 SRT cue。
  const planCues = Array.isArray(rawCues)
    ? rawCues.map((cue) => {
      const start = Number(cue.start ?? cue.time);
      const duration = Number(cue.duration ?? (Number.isFinite(start) ? 0 : 0));
      const end = Number(cue.end ?? cue.endTime ?? (Number.isFinite(start) ? start + duration : NaN));
      const cueId = cue.cueId
        || (Array.isArray(cue.sourceCueIds) ? cue.sourceCueIds[0] : null)
        || cue.dialogueId
        || cue.id
        || null;
      return { ...cue, start, end, cueId };
    })
    : null;

  return {
    cues: planCues,
    speakerMap: speakerMap || player?.w8SpeakerMaps || null,
    enabled,
  };
}

const EPS = 1e-6;
const DEFAULT_MOVE_PATTERN = /(walk|run|move|fly|jump|leap|step|前进|移动|走|跑|飞|跃)/i;
const SEQUENCE_MODES = new Set(['sequence', 'multi-window', 'multi-time-window']);

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function round3(value) {
  return finiteNumber(value) ? Math.round(value * 1000) / 1000 : null;
}

function vector3(value) {
  if (!Array.isArray(value) || value.length < 3) return null;
  const p = value.slice(0, 3).map(Number);
  return p.every(Number.isFinite) ? p : null;
}

function slugPart(value) {
  return String(value ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_\-\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'na';
}

function distance3(a, b) {
  if (!a || !b) return null;
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** 旧页面用类型正则判断动作是否承担位移；宿主可注入同一判断避免第二份正则。 */
export function isMoveAction(node, options = {}) {
  if (!node) return false;
  if (typeof options.isMoveType === 'function') {
    return Boolean(options.isMoveType(node.type, node));
  }
  return DEFAULT_MOVE_PATTERN.test(String(node.type || ''));
}

/**
 * 汇流组的跨宏重建稳定身份。
 *
 * 根汇流组可能由旧宏文本/手工建组产生：运行时 node.id 不写进宏，保存重开后会变。
 * SRT speakerMap.byConvergence、序列步骤键和调度 sidecar 都需要稳定作用域，因此首次
 * 解析作用域时把当前 id 提升为 convergeId；convergeId 已在相机宏白名单中往返。
 * 非汇流节点不分配身份，避免给普通 cut 制造无消费者字段。
 */
export function ensureConvergenceStableId(node, options = {}) {
  if (!node || (node.type !== 'group' && node.type !== 'converge')) return null;
  if (node.convergeId != null && String(node.convergeId).trim()) {
    return String(node.convergeId).trim();
  }
  const generated = typeof options.generateId === 'function'
    ? options.generateId(node)
    : node.id;
  if (generated == null || String(generated).trim() === '') return null;
  node.convergeId = String(generated).trim();
  return node.convergeId;
}

/** 只读取稳定作用域 id；不修改宿主，供已经显式持有 convergeId 的调度路径使用。 */
export function resolveConvergenceScopeId(node, fallback = '*') {
  if (!node) return fallback;
  if (node.convergeId != null && String(node.convergeId).trim()) return String(node.convergeId).trim();
  if (node.id != null && String(node.id).trim()) return String(node.id).trim();
  return fallback;
}

/** 生成 nodesByTrack：W8-6 低层占用/几何裁决按 track id 读节点数组。 */
export function createNodesByTrack(player, extra = {}) {
  const out = { ...extra };
  for (const track of player?.tracks || []) {
    if (track?.id != null) out[track.id] = Array.isArray(track.nodes) ? track.nodes : [];
  }
  return out;
}

/** 读取角色在指定时间的世界位置；优先复用 CutPlayer._trackPosAt，再退回节点/轨道位置。 */
export function resolvePositionAtTime(player, memberId, time, fallbackNode = null) {
  if (!player || memberId == null) return null;
  const track = (player.tracks || []).find(item => String(item.id) === String(memberId));
  if (!track) return vector3(fallbackNode?.position) || vector3(track?.position) || null;

  if (typeof player._trackPosAt === 'function' && finiteNumber(time)) {
    try {
      const live = player._trackPosAt(track, time, fallbackNode);
      const liveVector = vector3(live);
      if (liveVector) return liveVector;
    } catch {
      // 宿主插值失败时走静态位置兜底；适配层不在这里改变时间线。
    }
  }

  return vector3(fallbackNode?.position)
    || vector3(track.position)
    || null;
}

/** 批量解析 memberIds 在切点的位置；显式 positions 优先，便于测试和旧规划器同源取值。 */
export function resolveMemberPositions(player, memberIds = [], time = null, options = {}) {
  const explicit = options.positions || {};
  const anchorNodes = options.anchorNodes || {};
  const out = {};

  for (const memberId of memberIds) {
    const key = String(memberId);
    const explicitVector = vector3(explicit[key]);
    if (explicitVector) {
      out[key] = explicitVector;
      continue;
    }
    const anchor = typeof anchorNodes[key] === 'function'
      ? anchorNodes[key](key, time)
      : anchorNodes[key];
    const resolved = resolvePositionAtTime(player, key, time, anchor);
    if (resolved) out[key] = resolved;
  }
  return out;
}

/**
 * 配方步骤级稳定目标键。
 *
 * 注意 windowStart 必须传 ripple 前的原始组起点；确认 ripple 后时间会整体后移，
 * 若使用后移值，同一配方步骤第二次执行会生成新幂等键并重复插入 walk。
 */
export function buildStableScheduleTargetKey({
  convergeId,
  moverId,
  recipeId = 'manual',
  stepIndex = 0,
  lane = 0,
  windowStart = null,
} = {}) {
  if (!convergeId || !moverId || !finiteNumber(windowStart)) return null;
  return [
    'w8-target',
    slugPart(convergeId),
    slugPart(moverId),
    slugPart(recipeId),
    `step-${Number.isInteger(stepIndex) ? stepIndex : 0}`,
    `lane-${Number.isInteger(lane) ? lane : 0}`,
    `t-${round3(windowStart)}`,
  ].join(':');
}

function legacyWalkCount(report) {
  const explicitPlans = Array.isArray(report?.walkPlans) ? report.walkPlans.length : 0;
  const legacy = report?.legacyPlan;
  if (!legacy) return explicitPlans;
  const walks = Array.isArray(legacy.walks) ? legacy.walks.length : 0;
  const migrations = Array.isArray(legacy.migrations) ? legacy.migrations.length : 0;
  return Math.max(explicitPlans, walks, migrations);
}

/**
 * 把 W8-6 报告和配方能力显式分类为页面可执行分支。
 *
 * primaryCode:
 * - unsupported-sequence / unsupported-multi-mover：W8-7b 组合事务尚未接通
 * - blocked：几何、坐姿、依赖等硬阻塞
 * - need-ripple：需用户确认后才能整体后移
 * - direct-ready：无需 walk，只执行配方 mutation
 * - walk-transaction-ready：可进入 W8-7 单 mover 事务
 */
export function classifyScheduleOutcome(report, context = {}) {
  const capabilities = deriveRecipeCapabilities(context.recipe || {});
  const sequenceMode = capabilities.sequenceMode;
  const sequenceUnsupported = sequenceMode === true
    || SEQUENCE_MODES.has(String(sequenceMode || '').toLowerCase());
  const observedMultiMover = context.expectMultiMover === true
    || legacyWalkCount(report) > 1;
  const compositeSupported = context.compositeTransactionSupported === true;

  if (!report || report.schema !== 'voxel.schedule-report/v1') {
    return {
      primaryCode: 'invalid-report',
      runnable: false,
      needsWalk: false,
      alreadyClose: false,
      needsRipple: false,
      unsupported: true,
      reasons: ['schedule-report-required'],
    };
  }

  if (!compositeSupported && sequenceUnsupported) {
    return {
      primaryCode: 'unsupported-sequence',
      runnable: false,
      needsWalk: false,
      alreadyClose: false,
      needsRipple: false,
      unsupported: true,
      reasons: [`sequenceMode=${String(sequenceMode)}`],
    };
  }

  if (!compositeSupported && observedMultiMover) {
    return {
      primaryCode: 'unsupported-multi-mover',
      runnable: false,
      needsWalk: false,
      alreadyClose: false,
      needsRipple: false,
      unsupported: true,
      reasons: [`legacyWalkOrMigrationCount=${legacyWalkCount(report)}`],
    };
  }

  const distance = distance3(context.from, context.toward);
  const walkDuration = Number(report.walkPlan?.duration);
  const legacyGapClose = report.legacyPlan?.changed === false
    && report.legacyPlan?.reason === 'gap-close';
  const hasMoveIntent = (distance != null && distance > EPS)
    || (Number.isFinite(walkDuration) && walkDuration > EPS);
  const alreadyClose = legacyGapClose
    || (!hasMoveIntent);
  const needsWalk = report.status !== 'blocked' && !alreadyClose && hasMoveIntent;

  if (report.status === 'blocked') {
    return {
      primaryCode: 'blocked',
      runnable: false,
      needsWalk: false,
      alreadyClose,
      needsRipple: false,
      unsupported: false,
      reasons: [report.code || 'schedule-blocked'],
      reportCode: report.code || null,
    };
  }

  if (report.status === 'need-ripple') {
    return {
      primaryCode: 'need-ripple',
      runnable: true,
      needsWalk,
      alreadyClose,
      needsRipple: true,
      unsupported: false,
      reasons: [report.code || 'time-conflict'],
      rippleDelta: report.ripple?.delta ?? null,
    };
  }

  if (report.status === 'ready') {
    return {
      primaryCode: alreadyClose ? 'direct-ready' : 'walk-transaction-ready',
      runnable: true,
      needsWalk,
      alreadyClose,
      needsRipple: false,
      unsupported: false,
      reasons: [report.code || 'ready'],
    };
  }

  return {
    primaryCode: report.status || 'unknown',
    runnable: false,
    needsWalk,
    alreadyClose,
    needsRipple: false,
    unsupported: false,
    reasons: [report.code || 'unknown-schedule-status'],
  };
}

/**
 * W8-7b-batch：收口同一公共时间窗内的多个 mover 计划。
 *
 * 允许 ready 与已完成 ripple 闭包/移位后冲突验算的 need-ripple 报告；blocked、
 * unsupported-shot-count 和序列多时间窗不在此转换。sequence 仍需独立批次编排器。
 */
export function resolveDialogueEntrySchedulePolicy({
  recipe = null,
  wantsTightOts = false,
  entrySource = 'manual',
} = {}) {
  if (!wantsTightOts) {
    return {
      w8ScheduleRequested: false,
      parallelBatchSupported: false,
      singleMoverSupported: false,
      reason: 'recipe-does-not-request-ots-walk',
    };
  }

  // 旧“一键生成对话镜头”扫描建组入口是显式的双人同框入口；即使复用 reverse_close
  // 的 OTS 机位配方，也不继承手动按钮的 forceOtsConverge 单侧产品语义。
  if (entrySource === 'converge-scan') {
    return {
      w8ScheduleRequested: true,
      parallelBatchSupported: true,
      singleMoverSupported: false,
      reason: 'legacy-converge-scan-dual-batch',
    };
  }

  const forcedSingle = recipe?.forceOtsConverge === true;
  return {
    w8ScheduleRequested: true,
    parallelBatchSupported: !forcedSingle,
    singleMoverSupported: forcedSingle,
    reason: forcedSingle ? 'recipe-force-single-mover' : 'recipe-parallel-batch-requested',
  };
}

export function deriveParallelWalkPlans(report) {
  if (!report || !['ready', 'need-ripple'].includes(report.status)) return [];
  if (report.status === 'need-ripple'
    && ((report.ripple?.postShiftConflicts?.length || 0) > 0
      || (report.ripple?.unresolvedDependencies?.length || 0) > 0)) {
    return [];
  }
  if (Array.isArray(report.walkPlans) && report.walkPlans.length > 1) {
    return report.walkPlans.map((plan, index) => ({ ...plan, stepIndex: plan.stepIndex ?? index }));
  }
  const legacy = report?.legacyPlan;
  if (!legacy || !Array.isArray(legacy.walks) || legacy.walks.length < 2) return [];

  const migrations = new Map((legacy.migrations || []).map(item => [String(item.trackId), item]));
  return legacy.walks.map((walk, index) => {
    const migration = migrations.get(String(walk.trackId)) || null;
    return {
      moverId: walk.trackId,
      stepIndex: index,
      ok: true,
      startTime: walk.time,
      duration: walk.duration,
      arrival: Number.isFinite(legacy.arrival) ? legacy.arrival : walk.time + walk.duration,
      path: Array.isArray(walk.path) ? walk.path.map(point => point.slice()) : null,
      endFacing: walk.endFacing,
      target: migration?.target || null,
      migrationNodeIds: Array.isArray(migration?.nodeIds) ? migration.nodeIds.slice() : [],
    };
  });
}

function resolveExplicitTimeRange(input = {}) {
  if (input.groupWindow && finiteNumber(input.groupWindow.start) && finiteNumber(input.groupWindow.end)) {
    return { ...input.groupWindow };
  }
  const start = input.cutTime ?? input.windowStart ?? null;
  const explicitEnd = input.endTime ?? input.windowEnd ?? null;
  const duration = Number(input.duration ?? input.groupDuration);
  if (finiteNumber(start) && finiteNumber(explicitEnd)) {
    return { start, end: explicitEnd, source: 'explicit-range' };
  }
  if (finiteNumber(start) && Number.isFinite(duration) && duration > 0) {
    return { start, end: start + duration, source: 'explicit-duration' };
  }
  return null;
}

/**
 * 构造一次页面调度请求（只读）。
 *
 * @param {object} input
 * @param {object} input.player CutPlayer 实例；若已投影可只传 projection。
 * @param {string} input.convergeId 汇流组 id。
 * @param {string} input.moverId 主移动角色/轨道 id（W8-7b 前仅单 mover）。
 * @param {string[]} [input.memberIds] 参与成员；缺省时由组窗口/投影成员推导。
 * @param {number} [input.cutTime] 原始硬切时间；ripple 确认前不得传后移值作为稳定键起点。
 * @param {number} [input.endTime]
 * @param {number} [input.duration]
 * @param {number[]} [input.from] 显式起点；缺省读 mover 当前位置。
 * @param {number[]} [input.toward] 显式终点；缺省读 targetId/另一成员位置。
 * @param {object} [input.recipe] 当前配方定义，用于 sequence 能力分类。
 * @param {number} [input.stepIndex] 配方子步骤序号。
 * @param {number} [input.lane] 配方目标 lane。
 * @param {Map|object} [input.speakerMap] W8-5 说话人映射。
 * @param {Array} [input.cues] 可选字幕/cue；提供且未给 shotPlan 时生成对白 ShotPlan。
 * @returns {object}
 */
export function buildPageScheduleRequest(input = {}) {
  const {
    player = null,
    projection: explicitProjection = null,
    convergeId = null,
    moverId = null,
    targetId = null,
    recipe = null,
    stepIndex = 0,
    lane = 0,
    speakerMap = null,
    cues = null,
    shotPlan: explicitShotPlan = null,
    allowRipple = false,
    entrySource = 'manual',
    expectMultiMover = false,
    compositeTransactionSupported = false,
    isMoveType = null,
    anchorNodes = null,
    extraScheduleOptions = {},
  } = input;

  const projection = explicitProjection?.schema === 'voxel.timeline-projection/v1'
    ? explicitProjection
    : (player ? projectTimeline(player) : null);

  if (!projection) {
    return {
      ok: false,
      schema: PAGE_ADAPTER_SCHEMA,
      code: 'projection-unavailable',
      classification: classifyScheduleOutcome(null),
    };
  }

  const explicitRange = resolveExplicitTimeRange(input);
  // 显式时间覆盖只作为 cutTime/endTime 选项传入；groupWindow 仍优先使用投影中的真实组节点，
  // 否则合成的 group id 无法在事务 host 中解析，会被 closure-ids-unresolved 整笔拒绝。
  const projectedGroupWindow = convergeId ? resolveGroupWindow(convergeId, projection) : null;
  const groupWindow = (input.groupWindow?.id ? input.groupWindow : null)
    || projectedGroupWindow
    || null;
  const cutTime = explicitRange?.start ?? groupWindow?.start ?? input.cutTime ?? null;
  const endTime = explicitRange?.end ?? groupWindow?.end ?? input.endTime ?? null;
  const memberIds = Array.isArray(input.memberIds) && input.memberIds.length
    ? input.memberIds.map(String)
    : [];

  const positions = resolveMemberPositions(player, memberIds, cutTime, {
    positions: input.positions,
    anchorNodes,
  });

  const from = vector3(input.from)
    || (moverId ? positions[String(moverId)] : null)
    || null;

  const resolvedTargetId = targetId
    || memberIds.find(id => id !== String(moverId))
    || null;
  const toward = vector3(input.toward)
    || (resolvedTargetId ? positions[String(resolvedTargetId)] : null)
    || null;

  // 显式 from/toward 是配方/验收场景的权威几何输入；双侧规划器按成员位置工作，
  // 因此需要同步覆盖对应 member，不能只喂给单 mover 的旧 from/toward 参数。
  if (from && moverId) positions[String(moverId)] = from.slice();
  if (toward && resolvedTargetId) positions[String(resolvedTargetId)] = toward.slice();

  const surfaceY = finiteNumber(input.surfaceY)
    ? input.surfaceY
    : (from?.[1] ?? toward?.[1] ?? 0);

  const dialogueWindow = explicitRange || groupWindow;
  const dialogueInput = resolveProjectDialogueInput({
    player,
    cues,
    speakerMap,
    entrySource,
    includeProjectCues: input.includeProjectCues === true,
  });
  let shotPlan = explicitShotPlan;
  if (!shotPlan && Array.isArray(dialogueInput.cues) && dialogueInput.cues.length) {
    shotPlan = buildDialogueShotPlan(
      { cues: dialogueInput.cues },
      {
        convergeId,
        groupWindow: dialogueWindow,
        speakerMap: dialogueInput.speakerMap,
        ...(input.dialogueOptions || {}),
      },
    );
  }

  const nodesByTrack = createNodesByTrack(player, input.nodesByTrack || {});
  const scheduleOptions = {
    convergeId,
    moverId,
    memberIds,
    groupWindow,
    cutTime,
    endTime,
    positions,
    nodesByTrack,
    surfaceY,
    isMoveType: typeof isMoveType === 'function' ? isMoveType : undefined,
    from,
    toward,
    singleMover: !(expectMultiMover || input.parallelBatchSupported === true),
    ...extraScheduleOptions,
  };
  if (shotPlan) scheduleOptions.shotPlan = shotPlan;

  const rawReport = buildConvergenceSchedule({ projection, shotPlan }, scheduleOptions);
  const parallelWalkPlans = input.parallelBatchSupported === true
    ? deriveParallelWalkPlans(rawReport)
    : [];
  const report = parallelWalkPlans.length > 1
    ? { ...rawReport, walkPlans: parallelWalkPlans }
    : rawReport;
  const targetKey = buildStableScheduleTargetKey({
    convergeId,
    moverId,
    recipeId: recipe?.id || input.recipeId || 'manual',
    stepIndex,
    lane,
    windowStart: cutTime,
  });

  const batchCompositeSupported = compositeTransactionSupported === true
    || parallelWalkPlans.length > 1;
  const classification = classifyScheduleOutcome(report, {
    recipe,
    expectMultiMover,
    compositeTransactionSupported: batchCompositeSupported,
    from,
    toward,
  });

  return {
    ok: true,
    schema: PAGE_ADAPTER_SCHEMA,
    code: classification.primaryCode,
    allowRipple: Boolean(allowRipple),
    entrySource,
    projection,
    shotPlan,
    dialogueInput: {
      enabled: dialogueInput.enabled,
      cueCount: Array.isArray(dialogueInput.cues) ? dialogueInput.cues.length : 0,
    },
    report,
    classification,
    targetKey,
    walkPlans: parallelWalkPlans,
    targetKeys: parallelWalkPlans.length > 1 && targetKey
      ? Object.fromEntries(parallelWalkPlans.map(plan => [plan.moverId, `${targetKey}:${plan.moverId}`]))
      : null,
    // 旧事务字段仍保留：没有显式真实 cut id 时，事务内部会回退到闭包相机/组 id。
    targetCutId: input.targetCutId || null,
    hostState: {
      positions,
      nodesByTrack,
      surfaceY,
      resolvedTargetId,
      groupWindow,
    },
    scheduleOptions,
  };
}
