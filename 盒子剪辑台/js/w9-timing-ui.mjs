/**
 * W9-05：剪辑台右侧“对白时长”最小面板控制器。
 *
 * 只连接既有 W9-02 只读 Plan 与 W9-03 批次事务；不另造镜头体系、不直接改 DOM 时间块。
 * 浏览器和 Node 判据均可复用本文件中的纯数据选择/历史路由函数。
 */

import { projectTimeline } from './interchange/timeline-projection.mjs?v=202612292140';
import { buildDialogueTimingPlan } from './dialogue-timing-plan.mjs?v=202612292140';
import { buildCoverageAutoPlan } from './coverage-auto-orchestration.mjs?v=202612292140';
import {
  applyTimingBatch,
  undoTimingBatch,
  redoTimingBatch,
  getTimingBatchHistory,
} from './timing-batch-transaction.mjs?v=202612292140';
import {
  normalizeTimingOverrides,
  cueIdentity,
  lockCueTime,
  unlockCueTime,
  lockNodeDuration,
  unlockNodeDuration,
} from './timing-overrides.mjs?v=202612292140';
import {
  runDerivedInvalidation,
  collectChangedNodeIdsFromOperations,
} from './derived-invalidation-runtime.mjs?v=202612292140';
import { extractDurationLedger } from './duration-ledger.mjs?v=202612292140';

export const W9_TIMING_UI_SCHEMA = 'voxel.w9-timing-ui/v1';

/**
 * WP19-6：把只读 durationLedger 投影成 W9 面板一行中文摘要。
 * 这里不重新计算时长、不决定写入操作；所有数字均来自 timing planner / 桥接快照。
 */
export function formatDurationLedgerSummary(ledger) {
  if (!ledger || typeof ledger !== 'object') return '';
  const summary = ledger.summary || {};
  const count = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
  const parts = [
    ['写卡片时长', count(summary.ownDurationWriteCount)],
    ['保留尾段', count(summary.holdTailCount)],
    ['播放策略', count(summary.playbackPolicyCount)],
    ['字幕对齐', count(summary.subtitleAlignCount)],
    ['联动后移', count(summary.rippleShiftItemCount) || count(summary.rippleOperationCount)],
    ['镜头延长', count(summary.cameraShotExtensionCount)],
    ['组窗延长', count(summary.groupWindowExtensionCount)],
    ['覆盖切镜', count(summary.coverageBoundaryWriteCount)],
    ['走位写入', count(summary.scheduleWalkWriteCount)],
  ].filter(([, value]) => value > 0).map(([label, value]) => `${label} ${value}`);

  const confirmationCount = count(summary.requiresConfirmationOperationCount || summary.requiresConfirmationItemCount);
  const blockedCount = count(summary.blockedItemCount);
  if (confirmationCount > 0) parts.push(`待确认 ${confirmationCount}`);
  if (blockedCount > 0) parts.push(`阻断 ${blockedCount}`);

  if (!parts.length) {
    const planned = count(summary.plannedOperationCount);
    if (planned > 0) parts.push(`时长决策 ${planned}`);
  }

  const phasePrefix = ledger.aggregateUndone === true
    ? '已随整组撤销'
    : ledger.phase === 'pending-confirmation'
      ? '待确认'
      : ledger.phase === 'applied'
        ? '已应用'
        : ledger.applied === true
          ? '已应用'
          : '预览';

  return parts.length ? `${phasePrefix} · ${parts.join(' / ')}` : phasePrefix;
}

/** 从桥接快照或本地 W9 plan 中选择同一份 durationLedger。 */
export function selectDurationLedger(snapshotOrPlan) {
  return extractDurationLedger(snapshotOrPlan);
}

/**
 * WP14-C：W9 批次/撤销/重做后的统一派生失效入口。
 * 浏览器宿主由 cut-player.html 注入 host.invalidateFrameCache，运行时共享层另清 timeline 缓存。
 */
export function runW9DerivedRuntime(host, context = {}, options = {}) {
  return runDerivedInvalidation(host, {
    trigger: context.trigger || 'w9-batch',
    ...context,
  }, options);
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function finiteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function collectTimingCues(host = {}) {
  return asArray(host.subtitles).map((sub) => {
    const start = finiteNumber(sub.time);
    const duration = finiteNumber(sub.duration);
    if (start === null || duration === null) return null;
    return {
      cueId: String(sub.id),
      captionId: String(sub.id),
      start,
      end: start + duration,
      speaker: sub.speaker || sub.metadata?.speaker || '',
      // WP39-A2 后审计修正：W9 面板采集字幕时必须透传角色身份 speakerId（轨 ID），
      // 否则 turn 退回按显示名（如“伊尼戈”）比对 owner='B' 导致全员 speaker-action-not-found。
      speakerId: sub.speakerId ?? sub.metadata?.speakerId ?? '',
      text: sub.text || sub.metadata?.text || '',
      manualLock: sub.manualLock === true || sub.locked === true,
      cueIndex: sub.cueIndex ?? sub.metadata?.cueIndex ?? null,
      durationSource: sub.durationSource || sub.metadata?.durationSource || null,
      sourceCueIds: Array.isArray(sub.sourceCueIds) ? sub.sourceCueIds.map(String) : [],
    };
  }).filter(Boolean);
}

function collectNodes(host = {}) {
  const nodes = [];
  for (const track of asArray(host.tracks)) nodes.push(...asArray(track.nodes));
  nodes.push(...asArray(host.cameraTrack?.nodes || host.cameraNodes));
  nodes.push(...asArray(host.subtitles));
  return nodes;
}

export function collectTimingGroups(host = {}, projection = null) {
  const effectiveGroups = asArray(projection?.effective?.groups);
  if (effectiveGroups.length) {
    return effectiveGroups.map((group) => {
      const convergeId = group.convergeId ? String(group.convergeId) : null;
      const sourceNodeId = group.sourceNodeId ? String(group.sourceNodeId) : null;
      return {
        // W9 计划/编译器按汇流身份工作；宏重建会改变 group 相机节点 id，
        // 因此下拉值优先使用稳定 convergeId，sourceNodeId 仅用于显示和回退匹配。
        id: convergeId || sourceNodeId || String(group.id || ''),
        convergeId,
        sourceNodeId,
        start: finiteNumber(group.start),
        end: finiteNumber(group.end),
      };
    }).filter((group) => group.id);
  }

  const ids = new Set();
  for (const node of collectNodes(host)) {
    if (node?.convergeId) ids.add(String(node.convergeId));
  }
  return [...ids].map((id) => ({ id, convergeId: id, sourceNodeId: null, start: null, end: null }));
}

/**
 * 把 sidecar.w9Timing 的稳定 cue-index/source-cue 锁解析为当前内存字幕 id。
 * W9-02 planner 操作目标是当前 caption id，而工程重开后随机 id 可能变化。
 */
export function resolveTimingLocks(host = {}, options = {}) {
  const overrides = normalizeTimingOverrides(options.overrides || host._w9TimingOverrides || null);
  const lockedCueIds = new Set(asArray(options.lockedCueIds).map(String));
  for (const caption of asArray(host.subtitles)) {
    const key = cueIdentity(caption);
    const lockedByCollection = key && overrides.cueLocks[key]?.locked
      && overrides.cueLocks[key].fields.includes('time');
    if (caption.manualLock === true || caption.timeLocked === true || lockedByCollection) {
      if (caption.id != null) lockedCueIds.add(String(caption.id));
    }
  }

  const lockedNodeIds = new Set(asArray(options.lockedNodeIds).map(String));
  for (const [nodeId, lock] of Object.entries(overrides.nodeLocks)) {
    if (lock.locked && lock.fields.includes('duration')) lockedNodeIds.add(String(nodeId));
  }
  for (const node of collectNodes(host)) {
    if (node.durationLock === true || node.timingLockedFields?.includes?.('duration')) {
      lockedNodeIds.add(String(node.id));
    }
  }

  return {
    overrides,
    lockedCueIds: [...lockedCueIds],
    lockedNodeIds: [...lockedNodeIds],
  };
}

function findHostNode(host = {}, nodeId) {
  const id = String(nodeId);
  for (const track of asArray(host.tracks)) {
    const node = asArray(track.nodes).find((item) => String(item.id) === id);
    if (node) return node;
  }
  return asArray(host.cameraTrack?.nodes || host.cameraNodes)
    .find((item) => String(item.id) === id) || null;
}

function selectedGroupWindow(projection, convergeId) {
  if (!convergeId || projection?.schema !== 'voxel.timeline-projection/v1') return null;
  const groups = asArray(projection.effective?.groups);
  return groups.find((group) => String(group.convergeId || group.sourceNodeId || group.id) === String(convergeId)) || null;
}

/** 面板逐条锁对象：字幕时间 + 当前组内角色动作时长。 */
export function collectLockTargets(host = {}, options = {}) {
  const projection = options.projection?.schema === 'voxel.timeline-projection/v1'
    ? options.projection
    : projectTimeline(host);
  const selectedId = options.convergeId || null;
  const group = selectedGroupWindow(projection, selectedId);
  // 有明确组窗口时按时间重叠收窄；只有无法取得窗口且传入的是 convergeId 时，
  // 才用 convergeId 过滤，避免把一次性 group 相机节点 id 当成稳定汇流身份。
  const convergeFilterId = group?.convergeId || (group ? null : selectedId);
  const overlapGroup = (start, end) => {
    if (!group || !Number.isFinite(group.start) || !Number.isFinite(group.end)) return true;
    return start < group.end - 1e-3 && end > group.start + 1e-3;
  };

  const cues = collectTimingCues(host)
    .filter((cue) => !group || overlapGroup(cue.start, cue.end));

  let nodes = [];
  const effectiveActions = asArray(projection.effective?.tracks)
    .filter((item) => item.role === 'character-action' && item.sourceNodeId);
  if (effectiveActions.length) {
    nodes = effectiveActions
      .filter((item) => {
        if (convergeFilterId && item.convergeId && String(item.convergeId) !== String(convergeFilterId)) return false;
        const end = finiteNumber(item.end);
        return end !== null && overlapGroup(item.start, end);
      })
      .map((item) => ({
        id: String(item.sourceNodeId),
        trackId: String(item.metadata?.characterId || item.trackId || ''),
        start: item.start,
        end: finiteNumber(item.end),
        type: item.type || item.metadata?.actionType || '',
        convergeId: item.convergeId || null,
      }));
  } else {
    for (const track of asArray(host.tracks)) {
      for (const node of asArray(track.nodes)) {
        const start = finiteNumber(node.time);
        const duration = finiteNumber(node.duration);
        if (start === null || duration === null) continue;
        if (convergeFilterId && node.convergeId && String(node.convergeId) !== String(convergeFilterId)) continue;
        if (!overlapGroup(start, start + duration)) continue;
        nodes.push({
          id: String(node.id),
          trackId: String(track.id || track.characterId || ''),
          start,
          end: start + duration,
          type: node.type || '',
          convergeId: node.convergeId || null,
        });
      }
    }
  }

  const seen = new Set();
  nodes = nodes.filter((node) => {
    if (seen.has(node.id)) return false;
    seen.add(node.id);
    return true;
  }).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));

  return { cues, nodes, group };
}

export function cueTimeLockState(host = {}, cue = {}, overrides = host._w9TimingOverrides) {
  const normalized = normalizeTimingOverrides(overrides);
  const key = cueIdentity(cue);
  const locked = cue.manualLock === true
    || cue.timeLocked === true
    || Boolean(key && normalized.cueLocks[key]?.locked && normalized.cueLocks[key].fields.includes('time'));
  return { key, locked };
}

export function nodeDurationLockState(host = {}, node = {}, overrides = host._w9TimingOverrides) {
  const normalized = normalizeTimingOverrides(overrides);
  const id = String(node.id || '');
  const liveNode = findHostNode(host, id) || node;
  const locked = liveNode.durationLock === true
    || liveNode.durationLocked === true
    || asArray(liveNode.timingLockedFields).includes('duration')
    || Boolean(normalized.nodeLocks[id]?.locked && normalized.nodeLocks[id].fields.includes('duration'));
  // W11 WP-05：W9 计划前后一致性需要能看到 playback sidecar；它不参与 duration 锁判定。
  let playbackSnapshot = null;
  if (liveNode.playback && typeof liveNode.playback === 'object') {
    try { playbackSnapshot = JSON.parse(JSON.stringify(liveNode.playback)); }
    catch { playbackSnapshot = { mode: String(liveNode.playback.mode || 'legacy') }; }
  }
  return { id, locked, playback: playbackSnapshot };
}

function syncCueLockFields(cue, overrides, key) {
  if (!cue) return;
  const fields = new Set(asArray(cue.lockedFields));
  if (overrides.cueLocks[key]?.fields?.includes('time')) fields.add('time');
  else fields.delete('time');
  cue.lockedFields = [...fields];
  cue.manualLock = fields.size > 0;
  if (!cue.manualLock) delete cue.manualLock;
}

function syncNodeLockFields(node, overrides, id) {
  if (!node) return;
  const fields = new Set(asArray(node.timingLockedFields));
  if (overrides.nodeLocks[id]?.fields?.includes('duration')) fields.add('duration');
  else fields.delete('duration');
  node.timingLockedFields = [...fields];
  node.durationLock = fields.has('duration');
  if (!node.durationLock) {
    delete node.durationLock;
    delete node.durationLocked;
  } else {
    node.durationLocked = true;
  }
}

export function setCueTimeLock(host = {}, cueId, locked, options = {}) {
  const cue = asArray(host.subtitles).find((item) => String(item.id) === String(cueId));
  if (!cue) return { ok: false, code: 'cue-not-found' };
  const key = cueIdentity(cue);
  if (!key) return { ok: false, code: 'cue-identity-unresolved' };

  let overrides = normalizeTimingOverrides(host._w9TimingOverrides);
  overrides = locked
    ? lockCueTime(overrides, key, { source: options.source || 'w9-panel' })
    : unlockCueTime(overrides, key);
  host._w9TimingOverrides = overrides;
  syncCueLockFields(cue, overrides, key);
  return { ok: true, key, locked: locked === true };
}

export function setNodeDurationLock(host = {}, nodeId, locked, options = {}) {
  const node = findHostNode(host, nodeId);
  if (!node) return { ok: false, code: 'node-not-found' };
  const id = String(node.id);
  let overrides = normalizeTimingOverrides(host._w9TimingOverrides);
  overrides = locked
    ? lockNodeDuration(overrides, id, { source: options.source || 'w9-panel' })
    : unlockNodeDuration(overrides, id);
  host._w9TimingOverrides = overrides;
  syncNodeLockFields(node, overrides, id);
  return { ok: true, id, locked: locked === true };
}

export function buildTimingUiPlan(host = {}, options = {}) {
  const projection = options.projection?.schema === 'voxel.timeline-projection/v1'
    ? options.projection
    : projectTimeline(host);
  const cues = options.cues || collectTimingCues(host);
  const locks = resolveTimingLocks(host, { ...options, cues });
  const plan = buildDialogueTimingPlan({
    projection,
    cues,
    nodes: collectNodes(host),
    bindings: options.bindings,
    binding: options.binding,
    overrides: {
      ...locks.overrides,
      lockedCueIds: locks.lockedCueIds,
      lockedNodeIds: locks.lockedNodeIds,
    },
  }, {
    convergeId: options.convergeId || null,
    start: options.start ?? null,
    end: options.end ?? null,
    mergeGap: options.mergeGap,
    tailPadding: options.tailPadding,
    headPadding: options.headPadding,
    lockedNodeIds: locks.lockedNodeIds,
    lockedCueIds: locks.lockedCueIds,
    allowOverwriteManual: options.allowOverwriteManual === true,
    allowAmbiguousIdentity: options.allowAmbiguousIdentity === true,
  });
  const coverage = options.includeCoverage === false
    ? null
    : buildCoverageUiPlan(host, { ...options, projection, cues, convergeId: options.convergeId || null });

  const lockTargets = collectLockTargets(host, { projection, cues, convergeId: options.convergeId || null });

  return {
    plan,
    coverage,
    lockTargets,
    projection,
    cues,
    groups: collectTimingGroups(host, projection),
    locks,
  };
}

/**
 * W9 镜头覆盖只读计划。
 *
 * WP16-B：面板不再自行拼装 buildDialogueShotPlan + compileCoveragePlan，而是与
 * playback-stage-session 共用 coverage-auto-orchestration 的角色绑定、镜头规划、
 * 编译与阻断结构。面板预览不做过期相机对账/下线写入（reconcileObsolete:false）。
 */
export function buildCoverageUiPlan(host = {}, options = {}) {
  const projection = options.projection?.schema === 'voxel.timeline-projection/v1'
    ? options.projection
    : projectTimeline(host);
  const cues = options.cues || collectTimingCues(host);
  const convergeId = options.convergeId || null;

  const auto = buildCoverageAutoPlan(host, projection, {
    ...options,
    projection,
    cues,
    convergeId,
    // W9 面板是候选预览；过期覆盖相机下线由阶段事务/显式对账负责，避免预览产生意外 retire 操作。
    reconcileObsolete: false,
  });

  let coveragePlan = auto.plan || {
    schema: 'voxel.w9-coverage-plan/v1',
    ok: false,
    operations: [],
    blocked: [],
    warnings: [],
    summary: { cuts: 0, reactions: 0, blocked: 0, skipped: 0, retired: 0 },
  };

  // WP18-4：blocked/summary 由 coverage-auto-orchestration 源头投影，UI 不再本地清零，
  // 避免面板与 __wp16StageSnapshot 各算一份。

  return {
    coveragePlan,
    shotPlan: auto.shotPlan || null,
    roleBinding: auto.roleBinding || null,
    coverageAuto: auto,
  };
}

export function operationLabel(op = {}) {
  const targetId = op.target?.id || op.target?.nodeId || '未命名目标';
  const args = op.args || {};
  switch (op.op) {
    case 'timing.setNodeDuration':
      return `延长 ${targetId} 至 ${Number(args.duration).toFixed(2)}s`;
    case 'timing.alignSubtitleRange':
      return `对齐字幕 ${targetId} 到 ${Number(args.start).toFixed(2)}–${Number(args.end).toFixed(2)}s`;
    case 'timing.setTailDuration':
      return `设置组尾留白 ${Number(args.duration).toFixed(2)}s`;
    case 'timing.shiftTimelineRange': {
      const boundary = finiteNumber(args.start ?? args.rangeStart);
      const closure = args.closure || {};
      const movedCount = new Set([
        ...(closure.nodeIds || []), ...(closure.cameraCopyIds || []),
        ...(closure.captionIds || []), ...(closure.groupIds || []),
        ...(closure.transitionIds || []),
      ].map(String)).size;
      const targets = movedCount > 0 ? ` ${boundary !== null ? `${boundary.toFixed(2)}s ` : ''}后 ${movedCount} 项` : '';
      return `联动后移${targets}（+${Number(args.delta).toFixed(2)}s）`;
    }
    case 'timing.holdNodeTail':
      return `尝试末帧保持 ${targetId}`;
    case 'coverage.cutOnTurn':
    case 'coverage.upsertCameraShot': {
      const at = finiteNumber(args.at);
      return `${args.coverageKind === 'reaction' ? '反应镜头' : '说话人切镜'} → ${args.subject || args.trackId || targetId}${at !== null ? ` @${at.toFixed(2)}s` : ''}`;
    }
    case 'coverage.insertReactionShot': {
      const at = finiteNumber(args.at);
      return `听者反应 → ${args.subject || args.trackId || targetId}${at !== null ? ` @${at.toFixed(2)}s` : ''}`;
    }
    case 'coverage.retireCameraShot': {
      const at = finiteNumber(args.expectedAt);
      return `下线过期覆盖镜头 ${args.cameraId || targetId}${at !== null ? ` @${at.toFixed(2)}s` : ''}`;
    }
    default:
      return `${op.op || '未知操作'} ${targetId}`;
  }
}

export function selectPlanOperations(plan, selectedKeys = []) {
  const keys = selectedKeys instanceof Set ? selectedKeys : new Set(asArray(selectedKeys).map(String));
  return asArray(plan?.operations).filter((op) => keys.has(String(op.idempotencyKey)));
}

export function selectUiOperations(timingPlan, coveragePlan, selectedKeys = []) {
  const keys = selectedKeys instanceof Set ? selectedKeys : new Set(asArray(selectedKeys).map(String));
  return [
    ...selectPlanOperations(timingPlan, keys),
    ...selectPlanOperations(coveragePlan, keys),
  ];
}

export function isUiOperationSelected(op = {}) {
  return op.selected !== false
    && op.risk === 'safe'
    && op.requiresConfirmation !== true;
}

export function timingGrantsFromState(state = {}) {
  return {
    allowRipple: state.allowRipple === true,
    allowOverwriteManual: state.allowOverwriteManual === true,
    allowAmbiguousIdentity: state.allowAmbiguousIdentity === true,
  };
}

/**
 * 底部撤销按钮的唯一路由规则：W9 批次优先于普通时间块编辑；
 * W8 schedule 仍由顶部独立按钮处理，不在这里混栈。
 */
export function chooseBottomUndo(host = {}) {
  const w9 = getTimingBatchHistory(host);
  if (w9.undo > 0) {
    return {
      stack: 'w9-batch',
      depth: w9,
      run: () => undoTimingBatch(host),
    };
  }
  const editDepth = typeof host.getTimelineEditHistory === 'function'
    ? host.getTimelineEditHistory()
    : { undo: 0, redo: 0 };
  return {
    stack: 'timeline-edit',
    depth: editDepth,
    run: () => {
      if (typeof host.undoTimelineEdit !== 'function') {
        return { ok: false, code: 'timeline-edit-undo-unavailable' };
      }
      return host.undoTimelineEdit();
    },
  };
}

export function chooseBottomRedo(host = {}) {
  const w9 = getTimingBatchHistory(host);
  if (w9.redo > 0) {
    return {
      stack: 'w9-batch',
      depth: w9,
      run: () => redoTimingBatch(host),
    };
  }
  const editDepth = typeof host.getTimelineEditHistory === 'function'
    ? host.getTimelineEditHistory()
    : { undo: 0, redo: 0 };
  return {
    stack: 'timeline-edit',
    depth: editDepth,
    run: () => {
      if (typeof host.redoTimelineEdit !== 'function') {
        return { ok: false, code: 'timeline-edit-redo-unavailable' };
      }
      return host.redoTimelineEdit();
    },
  };
}

export function bottomHistoryButtonState(host = {}) {
  const w9 = getTimingBatchHistory(host);
  const editDepth = typeof host.getTimelineEditHistory === 'function'
    ? host.getTimelineEditHistory()
    : { undo: 0, redo: 0 };
  return {
    undoStack: w9.undo > 0 ? 'w9-batch' : 'timeline-edit',
    redoStack: w9.redo > 0 ? 'w9-batch' : 'timeline-edit',
    undoDisabled: w9.undo === 0 && !(editDepth.undo > 0),
    redoDisabled: w9.redo === 0 && !(editDepth.redo > 0),
    undoLabel: w9.undo > 0 ? `↩ 撤销对白批次（${w9.undo}）` : '↩ 撤销移动',
    redoLabel: w9.redo > 0 ? `↪ 重做对白批次（${w9.redo}）` : '↪ 重做移动',
    w9,
    edit: editDepth,
  };
}

function setText(element, text) {
  if (element) element.textContent = text == null ? '' : String(text);
}

function clearElement(element) {
  if (element) element.replaceChildren();
}

function makeElement(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = String(text);
  return el;
}

export function mountW9TimingPanel(options = {}) {
  const {
    root = typeof document === 'undefined' ? null : document.getElementById('w9TimingPanel'),
    getHost,
    refreshAll,
    onHistoryChange,
    onScopeChange,
    onScheduleIntentChange,
    onUndo,
    onApply,
    getStageSnapshot,
  } = options;
  if (!root || typeof document === 'undefined') return null;

  const $ = (id) => root.querySelector(`#${id}`) || document.getElementById(id);
  const summaryEl = $('w9TimingSummary');
  const durationLedgerEl = $('w9DurationLedger');
  const listEl = $('w9TimingGapList');
  const coverageSummaryEl = $('w9CoverageSummary');
  const coverageListEl = $('w9CoverageList');
  const scheduleSummaryEl = $('w9ScheduleSummary');
  const scheduleListEl = $('w9ScheduleList');
  const scheduleControlsEl = $('w9ScheduleControls');
  const scheduleMoverSelect = $('w9ScheduleMoverSelect');
  const scheduleTargetSelect = $('w9ScheduleTargetSelect');
  const lockListEl = $('w9LockList');
  const previewBtn = $('w9TimingPreviewBtn');
  const applyBtn = $('w9TimingApplyBtn');
  const undoBtn = $('w9TimingUndoBtn');
  const messageEl = $('w9TimingMessage');
  const groupSelect = $('w9TimingGroupSelect');
  const rippleCheck = $('w9TimingAllowRipple');
  const overwriteCheck = $('w9TimingAllowOverwriteManual');
  const ambiguousCheck = $('w9TimingAllowAmbiguousIdentity');

  let lastPlan = null;
  let lastDurationLedger = null;
  let lastCoveragePlan = null;
  let lastCoverageRoleText = '';
  let lastGroups = [];
  let lastHostSignature = null;

  function hostTimelineSignature(h) {
    if (!h) return '';
    const cues = collectTimingCues(h).map((cue) => [
      cue.cueId, cue.start, cue.end, cue.speaker || '',
    ].join(':'));
    const nodes = [];
    for (const track of (Array.isArray(h.tracks) ? h.tracks : [])) {
      for (const node of (Array.isArray(track?.nodes) ? track.nodes : [])) {
        nodes.push([node.id, track.id, node.type, node.time, node.duration, node.convergeId || ''].join(':'));
      }
    }
    for (const node of (Array.isArray(h.cameraTrack?.nodes) ? h.cameraTrack.nodes : [])) {
      nodes.push([node.id, 'camera', node.type, node.time, node.duration, node.convergeId || ''].join(':'));
    }
    return `cues#${cues.join('|')}##nodes#${nodes.join('|')}`;
  }

  function host() {
    return typeof getHost === 'function' ? getHost() : options.host;
  }

  function message(text, kind = '') {
    if (!messageEl) return;
    setText(messageEl, text);
    messageEl.classList.remove('error', 'success');
    if (kind) messageEl.classList.add(kind);
  }

  function emitHistory() {
    if (typeof onHistoryChange === 'function') onHistoryChange();
  }

  function refreshGroupOptions(groups, selectedId) {
    if (!groupSelect) return;
    const current = selectedId ?? groupSelect.value;
    clearElement(groupSelect);
    groupSelect.appendChild(makeElement('option', null, '全部对白'));
    groupSelect.querySelector('option').value = '';
    for (const group of groups) {
      const label = Number.isFinite(group.start) && Number.isFinite(group.end)
        ? `${group.id}（${group.start.toFixed(1)}–${group.end.toFixed(1)}s）`
        : group.id;
      const option = makeElement('option', null, label);
      option.value = group.id;
      groupSelect.appendChild(option);
    }
    groupSelect.value = current || '';
  }

  function appendLockRow(container, kind, id, label, locked) {
    const row = makeElement('div', 'w9-lock-row');
    row.appendChild(makeElement('span', 'w9-lock-label', label));
    const button = makeElement('button', `w9-lock-btn${locked ? ' is-locked' : ''}`, locked ? '已锁时间' : '锁定');
    button.type = 'button';
    button.dataset.lockAction = kind === 'cue' ? 'toggle-cue-time' : 'toggle-node-duration';
    button.dataset.lockId = id;
    button.dataset.locked = locked ? '1' : '0';
    row.appendChild(button);
    container.appendChild(row);
  }

  function renderLocks(built) {
    if (!lockListEl) return;
    clearElement(lockListEl);
    const h = host();
    const targets = built.lockTargets || { cues: [], nodes: [] };
    if (!targets.cues.length && !targets.nodes.length) {
      lockListEl.appendChild(makeElement('div', 'w9-timing-empty', '当前组没有可锁定的字幕或动作时长。'));
      return;
    }

    for (const cue of targets.cues.slice(0, 80)) {
      const state = cueTimeLockState(h, cue, h?._w9TimingOverrides);
      const speaker = cue.speaker ? `${cue.speaker} ` : '';
      appendLockRow(
        lockListEl,
        'cue',
        cue.cueId,
        `${speaker}${cue.start.toFixed(2)}–${cue.end.toFixed(2)}s`,
        state.locked,
      );
    }
    for (const node of targets.nodes.slice(0, 80)) {
      const state = nodeDurationLockState(h, node, h?._w9TimingOverrides);
      appendLockRow(
        lockListEl,
        'node',
        node.id,
        `${node.trackId || '?'} · ${node.type || '动作'} @${node.start.toFixed(2)}s`,
        state.locked,
      );
    }
  }

  function appendDetailList(container, label, values) {
    const list = Array.isArray(values) ? values.filter(Boolean) : [];
    if (!list.length) return;
    const text = list.map((value) => {
      if (typeof value === 'string') return value;
      if (value && typeof value === 'object') return value.id || value.trackId || value.speaker || value.code || JSON.stringify(value);
      return String(value);
    }).join('、');
    if (!text) return;
    container.appendChild(makeElement('div', 'w9-timing-conflict-detail', `${label}：${text}`));
  }

  function appendConflict(container, conflict) {
    const card = makeElement('div', 'w9-timing-conflict');
    card.appendChild(makeElement('strong', null, conflict.code || 'conflict'));
    const detail = conflict.message
      || (Array.isArray(conflict.candidateTrackIds) ? `候选：${conflict.candidateTrackIds.join(', ')}` : '');
    if (detail) card.appendChild(makeElement('div', null, detail));
    if (conflict.reason && conflict.reason !== conflict.code) {
      card.appendChild(makeElement('div', 'w9-timing-conflict-detail', `判定原因：${conflict.reason}`));
    }
    appendDetailList(card, '需要输入', conflict.requiredInputs);
    appendDetailList(card, '候选轨道', conflict.candidateSupportTrackIds || conflict.candidateTrackIds || conflict.candidates);
    appendDetailList(card, '未匹配说话人', conflict.unmatchedSpeakers);
    container.appendChild(card);
  }

  function roleBindingText(roleBinding) {
    if (!roleBinding?.ok || !roleBinding.roleTracks) return '';
    const { lead, support } = roleBinding.roleTracks;
    const sourceLabel = roleBinding.source === 'group-member-complement'
      ? '唯一未发言成员补集'
      : roleBinding.source === 'auto-first-speaker-order'
        ? '首次发言顺序'
        : roleBinding.source === 'explicit-options' || roleBinding.source === 'explicit-role-map'
          ? '显式角色绑定'
          : roleBinding.source || '已有角色映射';
    return `角色 ${lead || '?'}→主视角 / ${support || '?'}→反应（${sourceLabel}）`;
  }

  function appendOperation(container, op) {
    const label = makeElement('label', 'w9-timing-op');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = op.idempotencyKey;
    checkbox.dataset.op = op.op;
    checkbox.checked = isUiOperationSelected(op);
    label.appendChild(checkbox);

    const body = makeElement('span', 'w9-timing-op-body');
    body.appendChild(makeElement('span', 'w9-timing-op-label', operationLabel(op)));
    const meta = [
      op.risk || 'safe',
      op.requiresConfirmation ? '需确认' : null,
      op.args?.coverageKind || (typeof op.reason === 'string' ? op.reason : (op.reason?.code || op.reason?.message || null)) || null,
    ].filter(Boolean).join(' · ');
    body.appendChild(makeElement('small', 'w9-timing-op-meta', meta));
    label.appendChild(body);
    container.appendChild(label);
  }

  // WP16-FIX：覆盖摘要只是“候选计划 + 阶段快照 applied 事实”的投影，不依赖预览重算。
  // 宿主撤销覆盖时时间线动作签名不变（变的是相机轨），refresh() 不会重建计划；
  // 这里单独按最新快照重绘摘要，避免已撤销后仍显示“已写入”。
  function lastStageRecord(stageName, { appliedOnly = false } = {}) {
    const snapshot = currentStageSnapshot();
    const stages = Array.isArray(snapshot?.stages) ? snapshot.stages : [];
    return [...stages].reverse().find((item) => item && item.stage === stageName
      && item.rolledBack !== true
      && (!appliedOnly || (item.applied === true && item.decision)));
  }

  function renderDurationLedger() {
    if (!durationLedgerEl) return;
    const snapshot = currentStageSnapshot();
    const ledger = selectDurationLedger(snapshot) || lastDurationLedger;
    const text = formatDurationLedgerSummary(ledger);
    setText(durationLedgerEl, text);
    durationLedgerEl.hidden = !text;
    if (ledger?.schema) durationLedgerEl.dataset.ledgerSchema = ledger.schema;
    else delete durationLedgerEl.dataset.ledgerSchema;
  }

  function renderCoverageSummaryFromSnapshot() {
    const coverage = lastCoveragePlan;
    const roleText = lastCoverageRoleText;
    const stage = lastStageRecord('coverage');
    let coverageSummaryText = '';

    if (stage?.applied === true && stage.decision) {
      const sum = stage.decision.summary || {};
      const appliedRoleText = roleBindingText(stage.decision.roleBinding);
      coverageSummaryText = `已写入 · ${sum.cuts || 0} 切镜 / ${sum.reactions || 0} 反应 / ${sum.blocked || 0} 阻塞${appliedRoleText ? ` · ${appliedRoleText}` : ''}`;
    } else if (stage && (stage.mode === 'no-change' || stage.mode === 'skipped' || stage.mode === 'needs-confirm')) {
      // WP18-4：未写入不等于“预览未应用”；良性不适用/跳过/待确认直接投影桥接器状态文案。
      const sum = stage.decision?.summary || {};
      const counts = `${sum.cuts || 0} 切镜 / ${sum.reactions || 0} 反应 / ${sum.blocked || 0} 阻塞`;
      coverageSummaryText = stage.statusText || `${stage.mode} · ${counts}`;
    } else if (coverage) {
      const previewText = `${coverage.summary?.cuts || 0} 切镜 / ${coverage.summary?.reactions || 0} 反应 / ${coverage.blocked?.length || 0} 阻塞${roleText ? ` · ${roleText}` : ''}`;
      coverageSummaryText = coverage.code === 'no-dialogue-cues'
        ? `无需处理：所选窗口内无对白 cue · ${previewText}`
        : `预览（未应用）· ${previewText}`;
    }
    setText(coverageSummaryEl, coverageSummaryText);
  }

  function timingAppliedHistoryText() {
    const stage = lastStageRecord('timing', { appliedOnly: true });
    if (!stage) return '';
    const count = Number(stage.operationCount || stage.decision?.summary?.operations || 0);
    const rippleCount = Number(stage.rippleCount || stage.decision?.summary?.ripple || 0);
    const parts = [];
    if (count > 0) parts.push(`时长/联动 ${count} 项`);
    if (rippleCount > 0 && rippleCount !== count) parts.push(`ripple ${rippleCount} 项`);
    return parts.length ? `上次已应用：${parts.join(' / ')}` : '上次 timing 批次已写入';
  }

  function renderPlan(built) {
    lastPlan = built.plan;
    lastDurationLedger = selectDurationLedger(built.plan);
    lastCoveragePlan = built.coverage?.coveragePlan || null;
    lastCoverageRoleText = roleBindingText(built.coverage?.roleBinding);
    lastGroups = built.groups;
    refreshGroupOptions(built.groups, groupSelect?.value || '');

    const plan = built.plan;
    const coverage = lastCoveragePlan;
    setText(
      summaryEl,
      `${plan.status} · ${plan.cueCount} 条字幕 / ${plan.turnCount} 个话轮 / ${plan.operations.length} 个时长候选`,
    );
    renderDurationLedger();
    renderCoverageSummaryFromSnapshot();

    renderLocks(built);
    clearElement(listEl);
    const coverageContainer = coverageListEl || listEl;
    if (coverageListEl) clearElement(coverageListEl);

    if (!plan.operations.length && !plan.conflicts.length) {
      listEl.appendChild(makeElement('div', 'w9-timing-empty', '当前没有可执行的时长修改。'));
    }

    for (const conflict of plan.conflicts) appendConflict(listEl, conflict);
    for (const op of plan.operations) appendOperation(listEl, op);

    if (coverage) {
      if (!coverage.operations.length && !coverage.blocked.length) {
        coverageContainer.appendChild(makeElement('div', 'w9-timing-empty', '当前没有可生成的镜头覆盖候选。'));
      }
      for (const blocked of coverage.blocked) appendConflict(coverageContainer, blocked);
      for (const warning of Array.isArray(coverage.warnings) ? coverage.warnings : []) {
        if (warning?.message) {
          coverageContainer.appendChild(makeElement('div', 'w9-timing-hint', warning.message));
        }
      }
      for (const op of coverage.operations) appendOperation(coverageContainer, op);
    }

    const totalOps = plan.operations.length + (coverage?.operations.length || 0);
    if (applyBtn) applyBtn.disabled = totalOps === 0;
    renderSchedule();
  }

  // ── WP16-C2：走位调度意图段（只读阶段快照 + 显式覆盖入口；不在这里发明走位算法） ──
  function scheduleSourceLabel(source) {
    switch (source) {
      case 'explicit-options': return '显式指定';
      case 'persisted-walk-node': return '沿用已有走位节点';
      case 'group-member-order': return '组内成员顺序推断';
      case 'no-walk-needed': return '无需走位';
      default: return source || '自动推断';
    }
  }

  function currentStageSnapshot() {
    if (typeof getStageSnapshot !== 'function') return null;
    try { return getStageSnapshot(); } catch { return null; }
  }

  function fillScheduleSelect(select, members, selectedValue) {
    if (!select) return;
    clearElement(select);
    const autoOption = makeElement('option', null, '自动推断');
    autoOption.value = '';
    select.appendChild(autoOption);
    for (const member of members) {
      const option = makeElement('option', null, member);
      option.value = member;
      select.appendChild(option);
    }
    if (selectedValue && !members.includes(selectedValue)) {
      const option = makeElement('option', null, `${selectedValue}（不在当前成员列表）`);
      option.value = selectedValue;
      select.appendChild(option);
    }
    select.value = selectedValue || '';
  }

  function renderSchedule() {
    if (!scheduleSummaryEl && !scheduleListEl) return;
    const snapshot = currentStageSnapshot();
    const stages = Array.isArray(snapshot?.stages) ? snapshot.stages : [];
    const stage = [...stages].reverse().find((item) => item.stage === 'schedule') || null;
    const decision = stage?.decision || null;
    const context = snapshot?.context || {};
    const groups = Array.isArray(snapshot?.groups) ? snapshot.groups : [];
    const selectedGroup = context.convergeId
      ? groups.find((group) => String(group.convergeId) === String(context.convergeId)) || null
      : (groups.length === 1 ? groups[0] : null);
    let members = Array.isArray(selectedGroup?.members) ? selectedGroup.members.map(String) : [];
    if (!members.length && decision && Array.isArray(decision.memberIds)) members = decision.memberIds.map(String);
    const explicitMover = context.moverId ? String(context.moverId) : '';
    const explicitTarget = context.targetId ? String(context.targetId) : '';

    let summary = '';
    if (!stage) {
      summary = '尚无调度决策（应用文本后显示）';
    } else if (decision?.noWalkNeeded) {
      summary = `无需走位 · 来源：${scheduleSourceLabel(decision.source)}`;
    } else if (decision?.moverId) {
      summary = `${decision.moverId} → ${decision.targetId || '?'} · 来源：${scheduleSourceLabel(decision.source)}`;
    } else if (stage.mode === 'skipped' || stage.disposition === 'missing-input' || stage.disposition === 'blocked') {
      const ids = Array.isArray(decision?.availableConvergeIds)
        ? decision.availableConvergeIds
        : (Array.isArray(stage.availableConvergeIds) ? stage.availableConvergeIds : []);
      summary = stage.statusText
        || (ids.length
          ? `等待选择汇流组（可选：${ids.join('、')}）`
          : `调度未写入：${decision?.reason || stage.code || '缺少显式走位意图'}`);
    } else {
      summary = stage.summary || '尚无调度决策';
    }
    if (stage?.applied) summary += ' · 已写入';
    else if (stage?.disposition === 'confirmation-required' || stage?.mode === 'needs-confirm') summary += ' · 待确认';
    setText(scheduleSummaryEl, summary);

    clearElement(scheduleListEl);
    if (scheduleListEl) {
      if (stage?.applied && stage.appliedRef) {
        const ref = stage.appliedRef;
        const mover = ref.moverId || decision?.moverId || '?';
        const target = decision?.targetId || '?';
        const refText = ref.walkKey ? `walkKey=${ref.walkKey}` : (ref.batchKey ? `batchKey=${ref.batchKey}` : '');
        scheduleListEl.appendChild(makeElement(
          'div',
          'w9-timing-hint',
          `已写入走位事务：${mover} → ${target}${refText ? `（${refText}）` : ''}；在时间线撤销该事务后可重新选择。`,
        ));
      }
      const warnings = Array.isArray(decision?.warnings) ? decision.warnings : [];
      for (const warning of warnings) {
        const text = typeof warning === 'string' ? warning : (warning?.message || '');
        if (text) scheduleListEl.appendChild(makeElement('div', 'w9-timing-hint', text));
      }
      if (!members.length) {
        scheduleListEl.appendChild(makeElement('div', 'w9-timing-hint', '当前作用域没有可选的组内成员（请先选择汇流组）。'));
      }
    }
    fillScheduleSelect(scheduleMoverSelect, members, explicitMover);
    fillScheduleSelect(scheduleTargetSelect, members, explicitTarget);
    const disabled = !members.length;
    if (scheduleMoverSelect) scheduleMoverSelect.disabled = disabled;
    if (scheduleTargetSelect) scheduleTargetSelect.disabled = disabled;
    if (scheduleControlsEl) scheduleControlsEl.classList.toggle('is-disabled', disabled);
  }

  async function commitScheduleIntent() {
    const moverId = scheduleMoverSelect?.value || null;
    const targetId = scheduleTargetSelect?.value || null;
    if (typeof onScheduleIntentChange !== 'function') return;
    try {
      const result = await onScheduleIntentChange({ moverId, targetId }, { source: 'w9-schedule-intent' });
      if (result?.statusText && result.silent !== true) {
        message(
          result.statusText,
          result.ok === false || result.handled === false ? 'error' : 'success',
        );
      }
      if (result?.refreshPanel === true) preview();
      renderSchedule();
    } catch (error) {
      message(`更新调度意图失败：${error.message || error}`, 'error');
      renderSchedule();
    }
  }

  function preview() {
    const h = host();
    if (!h) {
      message('播放器尚未就绪。', 'error');
      return null;
    }
    try {
      const built = buildTimingUiPlan(h, {
        convergeId: groupSelect?.value || null,
        allowOverwriteManual: overwriteCheck?.checked === true,
        allowAmbiguousIdentity: ambiguousCheck?.checked === true,
      });
      lastHostSignature = hostTimelineSignature(h);
      renderPlan(built);
      const currentHint = planStatusHint(built.plan);
      const appliedHint = timingAppliedHistoryText();
      message(
        appliedHint && built.plan.status !== 'blocked'
          ? `${appliedHint}；当前窗口：${currentHint}`
          : currentHint,
        built.plan.status === 'blocked' ? 'error' : '',
      );
      root.hidden = false;
      return built.plan;
    } catch (error) {
      message(`生成节奏预览失败：${error.message || error}`, 'error');
      return null;
    }
  }

  function selectedOperations() {
    if (!lastPlan && !lastCoveragePlan) return [];
    const keys = new Set([...root.querySelectorAll('input[type="checkbox"][value]')]
      .filter((input) => input.checked)
      .map((input) => input.value));
    return selectUiOperations(lastPlan, lastCoveragePlan, keys);
  }

  function applySelected() {
    const h = host();
    const operations = selectedOperations();
    if (!h || !operations.length) {
      message('请先勾选至少一个候选操作。', 'error');
      return null;
    }
    const grants = timingGrantsFromState({
      allowRipple: rippleCheck?.checked,
      allowOverwriteManual: overwriteCheck?.checked,
      allowAmbiguousIdentity: ambiguousCheck?.checked,
    });
    if (operations.some((op) => op.risk === 'ripple') && !grants.allowRipple) {
      message('所选操作包含区间联动；请勾选“允许 ripple 联动”后再应用。', 'error');
      return null;
    }
    if (operations.some((op) => op.risk === 'overwrite-manual') && !grants.allowOverwriteManual) {
      message('所选操作会覆盖手动锁；请勾选对应授权后重新生成并应用。', 'error');
      return null;
    }
    // WP14-M1：会推后下游的时长修改必须与对应的联动后移一起提交，防止只变长不后移造成遮挡。
    {
      const selectedKeys = new Set(operations.map((op) => String(op.idempotencyKey)));
      const incomplete = operations.find((op) => Array.isArray(op.companionKeys)
        && op.companionKeys.some((key) => !selectedKeys.has(String(key))));
      if (incomplete) {
        message('所选时长修改会推后后续卡片，但未同时勾选对应的“联动后移”操作；请一并勾选后再应用。', 'error');
        return null;
      }
    }

    const result = applyTimingBatch(h, operations, grants);
    if (!result.ok) {
      message(
        `应用失败并已回滚：${result.code || 'unknown'}`
        + `${result.failedOp ? `（${result.failedOp} #${result.failedIndex ?? 0}）` : ''}`
        + `${result.detail?.code ? ` / ${result.detail.code}` : ''}`,
        'error',
      );
      emitHistory();
      return result;
    }

    // WP14-C：真实 W9 提交事件 → 派生失效运行时（自动修复 stale W10 / 可安全提交的 coverage/schedule）。
    try {
      result.derivedRuntime = runW9DerivedRuntime(h, {
        trigger: 'w9-batch',
        changedNodeIds: collectChangedNodeIdsFromOperations(operations),
        convergeId: groupSelect?.value || null,
      }, {
        convergeId: groupSelect?.value || null,
        allowConfirmation: rippleCheck?.checked === true,
        allowRipple: rippleCheck?.checked === true,
        allowOverwriteManual: overwriteCheck?.checked === true,
        allowAmbiguousIdentity: ambiguousCheck?.checked === true,
      });
    } catch (error) {
      result.derivedRuntime = { ok: false, code: 'derived-runtime-threw', error: String(error?.message || error) };
    }

    message(`已提交 ${result.receipt?.operationCount || operations.length} 个操作；可点“撤销本次”整批恢复。`, 'success');
    if (typeof refreshAll === 'function') refreshAll();
    try {
      if (typeof onApply === 'function') {
        onApply({
          kind: 'w9-batch',
          batchKey: result?.batchKey || result?.receipt?.batchKey || null,
          operationCount: result?.receipt?.operationCount
            ?? result?.operationCount
            ?? operations.length,
          rippleCount: operations.filter((op) => op?.op === 'timing.shiftTimelineRange').length,
          operationKeys: operations.map((op) => op?.idempotencyKey).filter(Boolean),
          operations,
          result,
        });
      }
    } catch (notifyError) {
      console.warn('[WP19-7] W9 应用后对账通知失败:', notifyError);
    }
    emitHistory();
    preview();
    return result;
  }

  function undo() {
    const h = host();
    if (!h) return null;
    const result = undoTimingBatch(h);
    if (!result?.ok) {
      message(result?.code === 'no-w9-batch-undo' ? '没有可撤销的对白批次。' : `撤销失败：${result?.code || 'unknown'}`, 'error');
      return result;
    }
    try {
      result.derivedRuntime = runW9DerivedRuntime(h, { trigger: 'w9-undo', globalScope: true }, {});
    } catch (error) {
      result.derivedRuntime = { ok: false, code: 'derived-runtime-threw', error: String(error?.message || error) };
    }
    message('已撤销最近一个对白批次。', 'success');
    if (typeof refreshAll === 'function') refreshAll();
    emitHistory();
    preview();
    if (typeof onUndo === 'function') {
      try { onUndo(result); } catch (error) { console.warn('[W9] onUndo 回调失败:', error); }
    }
    return result;
  }

  function refresh() {
    const h = host();
    if (!h) return;
    const hostSignature = hostTimelineSignature(h);
    if (hostSignature !== lastHostSignature) {
      // 宿主时间线/工程已变化（导入、撤销、时间操作等）：旧 plan/groups 不能再作为 UI 真源。
      lastHostSignature = hostSignature;
      lastPlan = null;
      lastDurationLedger = null;
      lastCoveragePlan = null;
    }
    const cues = collectTimingCues(h);
    root.hidden = cues.length === 0 && getTimingBatchHistory(h).undo === 0;
    if (!lastPlan && cues.length) {
      try {
        const built = buildTimingUiPlan(h, { convergeId: groupSelect?.value || null });
        lastGroups = built.groups;
        refreshGroupOptions(built.groups, groupSelect?.value || '');
        renderPlan(built);
      } catch (error) {
        message(`节奏预览暂不可用：${error.message || error}`, 'error');
      }
    }
    if (undoBtn) undoBtn.disabled = getTimingBatchHistory(h).undo === 0;
    // WP16-C2 补丁：宿主撤销后桥接器快照已改写成“已撤销流水线写入的…批次”，
    // 面板消息区同步该状态，避免仍停留在旧的“全阶段：…已应用”文案。
    const snapshot = currentStageSnapshot();
    if (snapshot && typeof snapshot.statusText === 'string' && /^已撤销流水线写入的/.test(snapshot.statusText)) {
      message(snapshot.statusText, 'success');
    }
    renderDurationLedger();
    renderCoverageSummaryFromSnapshot();
    renderSchedule();
  }

  lockListEl?.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-lock-action]');
    if (!button || !lockListEl.contains(button)) return;
    const h = host();
    if (!h) return;
    const locked = button.dataset.locked !== '1';
    const result = button.dataset.lockAction === 'toggle-cue-time'
      ? setCueTimeLock(h, button.dataset.lockId, locked)
      : setNodeDurationLock(h, button.dataset.lockId, locked);
    if (!result?.ok) {
      message(`锁定状态更新失败：${result?.code || 'unknown'}`, 'error');
      return;
    }
    message(locked ? '已加锁；重新生成计划后该目标不会被自动改写。' : '已解锁。', 'success');
    if (typeof refreshAll === 'function') refreshAll();
    preview();
  });

  previewBtn?.addEventListener('click', preview);
  applyBtn?.addEventListener('click', applySelected);
  undoBtn?.addEventListener('click', undo);
  groupSelect?.addEventListener('change', async () => {
    lastPlan = null;
    const selectedConvergeId = groupSelect.value || null;
    preview();
    if (typeof onScopeChange !== 'function') return;
    try {
      const scopeResult = await onScopeChange(selectedConvergeId, { source: 'w9-group-select' });
      const resultMessage = scopeResult?.statusText && scopeResult.silent !== true ? scopeResult.statusText : '';
      const resultKind = scopeResult?.ok === false || scopeResult?.handled === false ? 'error' : 'success';
      if (resultMessage) message(resultMessage, resultKind);
      // WP16-FIX：换组被拒（已写入覆盖/调度）时，不让选择器停留在未应用的新组；
      // 回退到阶段快照记录的作用域并用已应用快照重绘摘要，拒绝提示保持可见。
      if (scopeResult?.code === 'context-replan-after-derived-apply-unsupported') {
        const snapshot = currentStageSnapshot();
        const stages = Array.isArray(snapshot?.stages) ? snapshot.stages : [];
        const appliedCov = [...stages].reverse().find((item) => item?.stage === 'coverage' && item.applied === true);
        const appliedGroup = snapshot?.context?.convergeId
          || appliedCov?.decision?.roleBinding?.convergeId
          || '';
        if (appliedGroup && groupSelect.value !== appliedGroup) {
          groupSelect.value = appliedGroup;
          lastPlan = null;
          preview();
          if (resultMessage) message(resultMessage, resultKind);
        }
      } else if (scopeResult?.refreshPanel === true || scopeResult?.handled === true || scopeResult?.appliedAny === true) {
        // 应用/重规划成功后按新快照重绘（覆盖摘要投影 applied decision）；
        // 保留桥接器返回的阶段状态文案，避免被 preview 的普通提示覆盖。
        lastPlan = null;
        preview();
        if (resultMessage) message(resultMessage, resultKind);
      }
      renderSchedule();
    } catch (error) {
      message(`切换汇流组后的阶段重规划失败：${error.message || error}`, 'error');
      renderSchedule();
    }
  });
  scheduleMoverSelect?.addEventListener('change', () => {
    if (scheduleMoverSelect.value && scheduleTargetSelect && scheduleTargetSelect.value === scheduleMoverSelect.value) {
      // 走位人与目标不能是同一人：目标清回自动（组内另一位成员）。
      scheduleTargetSelect.value = '';
    }
    commitScheduleIntent();
  });
  scheduleTargetSelect?.addEventListener('change', () => {
    if (scheduleTargetSelect.value && scheduleMoverSelect && scheduleMoverSelect.value === scheduleTargetSelect.value) {
      scheduleMoverSelect.value = '';
    }
    commitScheduleIntent();
  });
  overwriteCheck?.addEventListener('change', () => { if (lastPlan) preview(); });

  refresh();

  return {
    schema: W9_TIMING_UI_SCHEMA,
    preview,
    applySelected,
    undo,
    refresh,
    getLastPlan: () => lastPlan,
  };
}

function planStatusHint(plan) {
  if (!plan) return '';
  if (plan.status === 'blocked') return '存在未解决冲突或手动锁；请处理冲突后重新生成。';
  if (plan.status === 'needs-confirmation') return '部分操作需要确认风险；勾选操作和对应授权后应用。';
  if (plan.status === 'ready') return '已生成可应用的节奏操作。';
  return '当前对白窗口无需修改。';
}
