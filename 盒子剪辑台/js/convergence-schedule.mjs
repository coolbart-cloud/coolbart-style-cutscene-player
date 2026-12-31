/**
 * W8-6 走位提前量与 ripple 影响闭包只读报告。
 *
 * 输入 W8-4 时间投影、可选 W8-5 ShotPlan 和几何/节点适配信息；
 * 输出调度状态、最早可行开机时间、walk 候选和 ripple 闭包。
 * 本模块不移动节点、不改时间、不写宏；W8-7 才能执行事务。
 */

import {
  NEAR_OTS_WALK,
  planStraightConvergence,
} from './combo-spacing.mjs?v=202612292140';
import { planOtsTimelineBlocking } from './ots-timeline-blocking.mjs?v=202612292140';

export const SCHEDULE_REPORT_SCHEMA = 'voxel.schedule-report/v1';
const EPS = 1e-3;
const MOVE_RE = /walk|run|fly|leap|slide|move/i;
const SIT_RE = /sit|seat|crouch|跪|坐/i;

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function overlap(startA, endA, startB, endB) {
  return finite(startA) && finite(endA) && finite(startB) && finite(endB)
    && startA < endB - EPS && endA > startB + EPS;
}

function baseNodeId(interval) {
  if (!interval) return null;
  if (interval.sourceNodeId) return String(interval.sourceNodeId);
  return String(interval.id || '').replace(/^effective:/, '') || null;
}

function unique(values) {
  return [...new Set([...values].filter(Boolean))];
}

function intervalKind(interval) {
  return interval.role || interval.type || 'unknown';
}

function isCamera(interval) {
  return interval.role === 'effective-cut'
    || interval.role === 'camera-authoring-point'
    || ['cut', 'shot'].includes(interval.type);
}

function isGroup(interval) {
  return interval.role === 'group-window' || interval.role === 'derived-group-window'
    || ['group', 'converge'].includes(interval.type);
}

function isCaption(interval) {
  return interval.role === 'caption' || interval.type === 'subtitle';
}

function isDependency(interval) {
  return interval.role === 'dependency-edge' || interval.type === 'dependency';
}

function characterOf(interval) {
  return interval.metadata?.characterId || interval.characterId || null;
}

function intervalEnd(interval) {
  if (finite(interval.end)) return interval.end;
  if (finite(interval.start) && finite(interval.duration)) return interval.start + interval.duration;
  return interval.start;
}

function findGroup(projection, convergeId, explicitWindow) {
  if (explicitWindow && finite(explicitWindow.start) && finite(explicitWindow.end)) {
    return {
      id: explicitWindow.id || `group:${convergeId}`,
      convergeId,
      start: explicitWindow.start,
      end: explicitWindow.end,
      metadata: { members: explicitWindow.members || [] },
      durationSource: explicitWindow.source || 'explicit-option',
    };
  }
  const groups = [
    ...(projection?.effective?.groups || []),
    ...(projection?.authoring?.groups || []),
  ];
  return groups.find(g => g.convergeId === convergeId || g.id === convergeId) || null;
}

function buildWalkPlan(args, cutTime) {
  const {
    moverId, from, toward, gap, targetGap, speed, arriveMargin,
    walkDuration, surfaceY = 0,
  } = args;
  const spacing = {
    targetGap: targetGap ?? NEAR_OTS_WALK.GAP_TARGET,
    speed: speed ?? NEAR_OTS_WALK.SPEED,
    arriveMargin: arriveMargin ?? NEAR_OTS_WALK.ARRIVE_MARGIN,
  };

  if (moverId && Array.isArray(from) && Array.isArray(toward)) {
    const distanceGap = finite(gap) ? gap : Math.hypot(toward[0] - from[0], toward[2] - from[2]);
    const geom = planStraightConvergence({
      from,
      toward,
      gap: distanceGap,
      targetGap: spacing.targetGap,
      speed: spacing.speed,
      arriveMargin: spacing.arriveMargin,
      cutTime,
      surfaceY,
    });
    if (!geom) return { ok: false, code: 'position-invalid', moverId };
    return {
      ok: true,
      moverId,
      speed: spacing.speed,
      arriveMargin: spacing.arriveMargin,
      duration: geom.duration,
      requiredLead: geom.duration + spacing.arriveMargin,
      startTime: geom.startTime,
      arrival: geom.arrival,
      target: geom.target,
      path: [from, geom.target],
      endFacing: geom.endFacing,
      source: 'planStraightConvergence',
    };
  }

  if (moverId && finite(walkDuration) && walkDuration >= 0) {
    const arrival = cutTime - spacing.arriveMargin;
    return {
      ok: true,
      moverId,
      speed: spacing.speed,
      arriveMargin: spacing.arriveMargin,
      duration: walkDuration,
      requiredLead: walkDuration + spacing.arriveMargin,
      startTime: arrival - walkDuration,
      arrival,
      target: null,
      path: null,
      endFacing: null,
      source: 'explicit-walk-duration',
    };
  }

  return { ok: false, code: 'geometry-or-duration-required', moverId: moverId || null };
}

function selectLegacyMigrationNodeIds(nodes, arrival, cutTime, endTime, isMoveType) {
  if (!Array.isArray(nodes)) return [];
  const ids = [];
  for (const node of nodes) {
    const start = Number(node.time);
    if (!Number.isFinite(start) || start < arrival - EPS) continue;
    if (!overlap(start, start + (Number(node.duration) || 0), cutTime, endTime)) continue;
    const type = String(node.type || node.metadata?.actionType || '');
    if (MOVE_RE.test(type) || SIT_RE.test(type)) continue;
    if (typeof isMoveType === 'function' && isMoveType(type, node)) continue;
    if (Array.isArray(node.position)) ids.push(String(node.id));
  }
  return unique(ids);
}

/**
 * W8-7b：同一时间窗内多个 mover 的对称收敛几何。
 * 只在显式 singleMover:false 且双成员位置齐全时启用；默认仍走单 mover 旧契约。
 */
function buildParallelWalkPlans(options = {}, cutTime) {
  if (options.singleMover !== false) return null;
  const ids = Array.isArray(options.memberIds) ? options.memberIds.map(String) : [];
  const positions = options.positions || {};
  if (ids.length < 2 || !ids.every(id => Array.isArray(positions[id]))) return null;
  if (!finite(cutTime)) return null;

  const [idA, idB] = ids;
  const a0 = positions[idA];
  const b0 = positions[idB];
  const gap = Math.hypot(b0[0] - a0[0], b0[2] - a0[2]);
  if (!(gap > NEAR_OTS_WALK.GAP_MAX)) return [];

  const ux = (b0[0] - a0[0]) / gap;
  const uz = (b0[2] - a0[2]) / gap;
  const cx = (a0[0] + b0[0]) / 2;
  const cz = (a0[2] + b0[2]) / 2;
  const half = NEAR_OTS_WALK.GAP_TARGET / 2;
  const surfaceY = options.surfaceY ?? 0;
  const targetOf = (start, x, z) => [x, Number.isFinite(start[1]) ? start[1] : surfaceY, z];
  const specs = [
    { moverId: idA, start: a0, target: targetOf(a0, cx - ux * half, cz - uz * half) },
    { moverId: idB, start: b0, target: targetOf(b0, cx + ux * half, cz + uz * half) },
  ];
  const arrival = cutTime - NEAR_OTS_WALK.ARRIVE_MARGIN;

  return specs.map((spec, index) => {
    const travel = Math.hypot(spec.target[0] - spec.start[0], spec.target[2] - spec.start[2]);
    const duration = +(travel / NEAR_OTS_WALK.SPEED).toFixed(3);
    const startTime = +(arrival - duration).toFixed(3);
    const otherTarget = index === 0 ? specs[1].target : specs[0].target;
    const nodes = options.nodesByTrack?.[spec.moverId] || [];
    return {
      ok: true,
      moverId: spec.moverId,
      stepIndex: index,
      speed: NEAR_OTS_WALK.SPEED,
      arriveMargin: NEAR_OTS_WALK.ARRIVE_MARGIN,
      duration,
      requiredLead: duration + NEAR_OTS_WALK.ARRIVE_MARGIN,
      startTime,
      arrival,
      target: spec.target,
      path: [spec.start.slice(), spec.target.slice()],
      endFacing: +Math.atan2(
        otherTarget[0] - spec.target[0],
        otherTarget[2] - spec.target[2],
      ).toFixed(4),
      migrationNodeIds: selectLegacyMigrationNodeIds(
        nodes,
        arrival,
        cutTime,
        options.endTime ?? cutTime,
        options.isMoveType,
      ),
      source: 'parallel-symmetric-convergence',
    };
  });
}

export function buildClosure({
  convergeId, group, cutTime, endTime, moverId, moverIds = [], members, seedIds = [],
  tracks, cameras, captions, groups, dependencies, shotPlan, walkWindow, walkWindows = [],
}) {
  const groupIds = [];
  const convergenceIds = [convergeId];
  const nodeIds = new Set();
  const cameraCopyIds = new Set();
  const captionIds = new Set();
  const dependencyEdgeIds = new Set();
  const dependencySuccessorIds = new Set();
  const reasons = new Map();

  const rememberNode = (id, reason) => {
    if (!id) return;
    nodeIds.add(id);
    if (!reasons.has(id)) reasons.set(id, []);
    reasons.get(id).push(reason);
  };

  if (group) groupIds.push(baseNodeId(group));

  // W9-02：时长缺口的绑定节点可能不与走位组几何参数同时出现；允许调用方显式播种，
  // 后续 copyOf/attachTo/依赖传播仍复用本闭包，而不是在 timing-plan 复制第二套图算法。
  for (const seedId of seedIds) {
    if (seedId) rememberNode(String(seedId), 'explicit-timing-seed');
  }

  const inGroupWindow = interval => overlap(
    interval.start, intervalEnd(interval), cutTime, endTime,
  );

  for (const cam of cameras) {
    if (isGroup(cam)) continue;
    const sameConvergence = cam.convergeId === convergeId;
    const inWindow = inGroupWindow(cam);
    const copySeed = cam.copyOf && nodeIds.has(String(cam.copyOf));
    if (sameConvergence || inWindow || copySeed) {
      const id = baseNodeId(cam);
      if (id) cameraCopyIds.add(id);
      if (cam.convergeId && cam.convergeId !== convergeId) convergenceIds.push(cam.convergeId);
    }
  }

  const approachWindows = walkWindows.length
    ? walkWindows
    : walkWindow ? [walkWindow] : [];
  const approachMoverIds = new Set(
    [moverId, ...moverIds].filter(Boolean).map(String),
  );
  for (const action of tracks) {
    const id = baseNodeId(action);
    if (!id) continue;
    const charId = characterOf(action);
    const sameConvergence = action.convergeId === convergeId
      || action.metadata?.convergeId === convergeId;
    const inDialogueWindow = inGroupWindow(action)
      && (!members.length || members.includes(charId));
    const isApproachWalk = approachMoverIds.has(String(charId))
      && MOVE_RE.test(String(action.type || ''))
      && approachWindows.some(win => overlap(
        action.start,
        intervalEnd(action),
        (win.start ?? win.walkStart ?? cutTime) - EPS,
        (win.end ?? win.arrival ?? cutTime) + EPS,
      ));
    const attachedToSeed = action.attachTo && nodeIds.has(String(action.attachTo));
    const copyOfSeed = action.copyOf && nodeIds.has(String(action.copyOf));

    if (sameConvergence || inDialogueWindow || isApproachWalk || attachedToSeed || copyOfSeed) {
      rememberNode(id, sameConvergence ? 'same-convergence'
        : isApproachWalk ? 'approach-walk-window'
          : attachedToSeed ? 'attach-to-seed'
            : copyOfSeed ? 'copy-of-seed'
              : 'intersects-group-window');
      if (action.convergeId && action.convergeId !== convergeId) {
        convergenceIds.push(action.convergeId);
      }
    }
  }

  const cueIds = new Set();
  for (const shot of shotPlan?.shots || []) {
    for (const cueId of shot.sourceCueIds || []) cueIds.add(String(cueId));
  }

  for (const caption of captions) {
    const id = baseNodeId(caption);
    const intersects = overlap(caption.start, intervalEnd(caption), cutTime, endTime);
    const linkedCue = cueIds.has(id)
      || [...cueIds].some(cueId => id && cueId.includes(id));
    if (id && (intersects || linkedCue)) captionIds.add(id);
  }

  // copyOf/attachTo 反向引用：挂在已选动作上的相机/节点不能留在旧时间。
  for (const interval of [...cameras, ...tracks]) {
    const id = baseNodeId(interval);
    const refs = [interval.copyOf, interval.attachTo, interval.metadata?.copyOf, interval.metadata?.attachTo]
      .filter(Boolean).map(String);
    if (id && refs.some(ref => nodeIds.has(ref))) {
      if (isCamera(interval)) cameraCopyIds.add(id);
      else rememberNode(id, 'attached-or-copy-reverse-reference');
    }
  }

  // 依赖传递后继：source -> target。无法确定端点的边进入 unresolved。
  const adjacency = new Map();
  const unresolvedDependencies = [];
  for (const dep of dependencies) {
    const edgeId = dep.id || baseNodeId(dep);
    const fromId = dep.sourceNodeId || dep.metadata?.fromNodeId;
    const toId = dep.metadata?.toNodeId || dep.toNodeId;
    if (!fromId || !toId) {
      unresolvedDependencies.push({
        edgeId,
        code: 'dependency-endpoint-unresolved',
        from: fromId || null,
        to: toId || null,
      });
      continue;
    }
    if (!adjacency.has(String(fromId))) adjacency.set(String(fromId), []);
    adjacency.get(String(fromId)).push({ to: String(toId), edgeId });
  }

  const queue = [...nodeIds];
  const visited = new Set();
  while (queue.length) {
    const from = queue.shift();
    if (visited.has(from)) continue;
    visited.add(from);
    for (const edge of adjacency.get(from) || []) {
      dependencyEdgeIds.add(edge.edgeId);
      dependencySuccessorIds.add(edge.to);
      rememberNode(edge.to, `dependency-successor-of:${from}`);
      if (!visited.has(edge.to)) queue.push(edge.to);
    }
  }

  return {
    nodeIds: unique([...nodeIds, ...dependencySuccessorIds]),
    captionIds: unique(captionIds),
    cameraCopyIds: unique(cameraCopyIds),
    groupIds: unique(groupIds),
    dependencyEdgeIds: unique(dependencyEdgeIds),
    convergenceIds: unique(convergenceIds),
    closureReasons: Object.fromEntries(reasons),
    unresolvedDependencies,
  };
}

function findExternalConflicts({
  tracks, captions, closure, members, walkWindows = [], cutTime, endTime,
  closureShiftDelta = 0,
}) {
  const nodeSet = new Set(closure.nodeIds);
  const captionSet = new Set(closure.captionIds);
  const shiftDelta = Number.isFinite(closureShiftDelta) ? closureShiftDelta : 0;
  const conflicts = [];

  for (const action of tracks) {
    const id = baseNodeId(action);
    if (!id) continue;
    const charId = characterOf(action);
    const inClosure = nodeSet.has(id);
    // WP18-1：postShift 复核时闭包节点已随 ripple 整体平移 delta；外部阻塞节点不动。
    // 直接拿原始坐标与已平移的走位窗比较会产生“平移后仍重叠”的假冲突。
    const nodeShift = inClosure ? shiftDelta : 0;
    const actionStart = Number(action.start ?? action.time ?? 0) + nodeShift;
    const actionEnd = intervalEnd(action) + nodeShift;
    const hitWalkWindows = walkWindows.filter(win => overlap(
      actionStart,
      actionEnd,
      win.start,
      win.end,
    ));
    // 走位窗占用只看该 mover 自己的轨道；其他角色在并行轨道上的动作不阻止本角色移动。
    const ownWalkWindow = hitWalkWindows.find(
      win => String(win.moverId) === String(charId),
    ) || null;
    const intersectsWalk = Boolean(ownWalkWindow);
    const intersectsGroup = overlap(actionStart, actionEnd, cutTime, endTime);
    if (!intersectsWalk && !intersectsGroup) continue;

    const seated = SIT_RE.test(String(action.type || action.metadata?.actionType || ''));
    const moving = MOVE_RE.test(String(action.type || ''));
    // 已在 ripple 闭包中的普通窗口动作会随组移动；但坐姿/切点位移属于内容级硬阻塞，
    // 即使节点属于同一 convergeId 也不能靠整体后移自动解决。
    // WP18-1：与 mover 自身走位窗重叠的“非走位”闭包动作（如 nod/talk 等上身/对白卡）
    // 也不能豁免——走位窗与该节点按同一 delta 平移，相对重叠不会被整体后移消除。
    // 旧 walk 节点本身是规划器迁移/替换对象，保持原有豁免，避免把迁移源误判为占用。
    const blocksOwnWalkWindow = intersectsWalk && !moving;
    if (inClosure && !seated && !(moving && intersectsGroup) && !blocksOwnWalkWindow) continue;
    conflicts.push({
      nodeId: id,
      characterId: charId,
      start: actionStart,
      end: actionEnd,
      type: action.type,
      closureBound: inClosure,
      code: seated ? 'seated-anchored'
        : moving && intersectsGroup ? 'still-moving-at-cut'
          : intersectsWalk ? 'walk-window-busy'
            : 'group-window-conflict',
      scope: intersectsWalk ? 'approach-walk' : 'group-window',
      moverId: intersectsWalk ? (ownWalkWindow?.moverId || charId || null) : null,
      walkDuration: intersectsWalk ? (ownWalkWindow?.duration ?? null) : null,
      arriveMargin: intersectsWalk ? (ownWalkWindow?.arriveMargin ?? null) : null,
      shiftCandidateEnd: actionEnd,
    });
  }

  for (const caption of captions) {
    const id = baseNodeId(caption);
    if (!id || captionSet.has(id)) continue;
    if (overlap(caption.start, intervalEnd(caption), cutTime, endTime)) {
      conflicts.push({
        captionId: id,
        start: caption.start,
        end: intervalEnd(caption),
        code: 'caption-overlap-after-shift',
        scope: 'group-window',
      });
    }
  }

  return conflicts;
}

/**
 * 生成单个汇流组的调度报告。不执行修改。
 */
export function buildConvergenceSchedule(input = {}, options = {}) {
  const projection = input.projection?.schema ? input.projection : input;
  const shotPlan = input.shotPlan || options.shotPlan || null;
  const convergeId = options.convergeId || input.convergeId
    || projection?.effective?.cuts?.find(c => c.convergeId)?.convergeId
    || null;

  const group = findGroup(projection, convergeId, options.groupWindow);
  const cameras = [
    ...(projection?.effective?.cuts || []),
    ...(projection?.authoring?.cuts || []),
  ].filter((cam, index, arr) => {
    const id = baseNodeId(cam);
    return id && arr.findIndex(other => baseNodeId(other) === id) === index;
  });
  const tracks = projection?.effective?.tracks || projection?.authoring?.tracks || [];
  const captions = projection?.effective?.captions || projection?.authoring?.captions || [];
  const groups = [
    ...(projection?.effective?.groups || []),
    ...(projection?.authoring?.groups || []),
  ];
  const dependencies = projection?.dependencies || projection?.effective?.dependencies || [];

  const groupCameras = cameras.filter(cam =>
    cam.convergeId === convergeId
    || (group && overlap(cam.start, intervalEnd(cam), group.start, group.end)));
  const firstCut = groupCameras
    .filter(isCamera)
    .sort((a, b) => a.start - b.start)[0];
  const lastCut = groupCameras
    .filter(isCamera)
    .sort((a, b) => b.end - a.end)[0];

  const cutTime = options.cutTime ?? firstCut?.start ?? group?.start ?? null;
  const endTime = options.endTime ?? lastCut?.end ?? group?.end ?? null;
  const moverId = options.moverId || input.moverId || null;
  const members = unique([
    ...(options.memberIds || []),
    ...(group?.metadata?.members || []),
    ...groupCameras.flatMap(c => [c.metadata?.subject, c.metadata?.over]),
  ]).filter(m => m && m !== 'center');

  const unsupportedShotCount = shotPlan?.ok === false && shotPlan.code === 'unsupported-shot-count';
  const parallelWalkPlans = finite(cutTime)
    ? buildParallelWalkPlans({ ...options, endTime }, cutTime)
    : null;
  const walkPlan = finite(cutTime)
    ? buildWalkPlan({ ...options, moverId }, cutTime)
    : { ok: false, code: 'cut-time-unresolved', moverId };
  const activeWalkPlans = parallelWalkPlans?.length
    ? parallelWalkPlans
    : (walkPlan.ok ? [walkPlan] : []);
  const activeMoverIds = unique([
    ...(parallelWalkPlans?.length ? parallelWalkPlans.map(plan => plan.moverId) : []),
    moverId,
  ]);
  const latestArrival = activeWalkPlans.reduce(
    (max, plan) => Math.max(max, Number.isFinite(plan.arrival) ? plan.arrival : -Infinity),
    walkPlan.arrival ?? null,
  );
  const maxRequiredLead = activeWalkPlans.reduce(
    (max, plan) => Math.max(max, Number.isFinite(plan.requiredLead) ? plan.requiredLead : -Infinity),
    walkPlan.requiredLead ?? null,
  );
  const walkWindowStart = activeWalkPlans.reduce(
    (min, plan) => Math.min(min, Number.isFinite(plan.startTime) ? plan.startTime : Infinity),
    walkPlan.startTime ?? null,
  );

  const closure = buildClosure({
    convergeId,
    group,
    cutTime,
    endTime,
    moverId,
    moverIds: activeMoverIds,
    members,
    tracks,
    cameras: groupCameras.length ? groupCameras : cameras,
    captions,
    groups,
    dependencies,
    shotPlan,
    walkWindow: walkPlan.ok ? { start: walkPlan.startTime, end: walkPlan.arrival } : null,
    walkWindows: activeWalkPlans.map(plan => ({
      moverId: plan.moverId,
      start: plan.startTime,
      end: plan.arrival,
    })),
  });

  const baseReport = {
    schema: SCHEDULE_REPORT_SCHEMA,
    convergeId,
    status: 'need-ripple',
    executable: false,
    code: null,
    cutTime,
    endTime,
    arrival: Number.isFinite(latestArrival) ? latestArrival : (walkPlan.arrival ?? null),
    requiredLead: Number.isFinite(maxRequiredLead)
      ? maxRequiredLead
      : (walkPlan.requiredLead ?? null),
    walkWindow: walkPlan.ok
      ? { start: walkPlan.startTime, end: walkPlan.arrival }
      : null,
    moverId,
    moverIds: activeMoverIds,
    walkPlan: walkPlan.ok ? walkPlan : null,
    ...(parallelWalkPlans?.length ? { walkPlans: parallelWalkPlans } : {}),
    conflicts: [],
    ripple: {
      delta: 0,
      earliestFeasibleCutTime: null,
      closure: {
        nodeIds: closure.nodeIds,
        captionIds: closure.captionIds,
        cameraCopyIds: closure.cameraCopyIds,
        groupIds: closure.groupIds,
        dependencyEdgeIds: closure.dependencyEdgeIds,
        convergenceIds: closure.convergenceIds,
      },
      closureReasons: closure.closureReasons,
      unresolvedDependencies: closure.unresolvedDependencies,
      affectedSubsequentGroups: [],
      postShiftConflicts: [],
    },
  };

  if (!convergeId) {
    return { ...baseReport, status: 'blocked', code: 'converge-id-required' };
  }
  if (!group || !finite(cutTime) || !finite(endTime)) {
    return { ...baseReport, status: 'blocked', code: 'group-window-unresolved' };
  }
  if (unsupportedShotCount) {
    return {
      ...baseReport,
      status: 'unsupported-shot-count',
      code: 'unsupported-shot-count',
      ripple: { ...baseReport.ripple, earliestFeasibleCutTime: null },
    };
  }
  if (!walkPlan.ok && activeWalkPlans.length === 0) {
    return { ...baseReport, status: 'blocked', code: walkPlan.code || 'walk-plan-invalid' };
  }

  const toConflictWindow = (plan, shift = 0) => ({
    moverId: plan.moverId,
    start: Math.max(0, plan.startTime + shift),
    end: plan.arrival + shift,
    duration: plan.duration,
    arriveMargin: plan.arriveMargin,
  });
  const initialWindows = activeWalkPlans.map(plan => toConflictWindow(plan));

  const initialConflicts = findExternalConflicts({
    tracks,
    captions,
    closure,
    members,
    walkWindows: initialWindows,
    cutTime,
    endTime,
  });

  let leadDelta = 0;
  for (const plan of activeWalkPlans) {
    if (plan.startTime < -EPS) leadDelta = Math.max(leadDelta, -plan.startTime);
  }
  let blockerDelta = 0;
  let rippleCode = leadDelta > EPS ? 'no-lead-time' : null;
  for (const conflict of initialConflicts) {
    if (conflict.code === 'seated-anchored' || conflict.code === 'still-moving-at-cut') {
      return {
        ...baseReport,
        status: 'blocked',
        code: conflict.code,
        conflicts: initialConflicts,
        ripple: {
          ...baseReport.ripple,
          closure: baseReport.ripple.closure,
          closureReasons: closure.closureReasons,
          unresolvedDependencies: closure.unresolvedDependencies,
        },
      };
    }
    // WP18-1：闭包内动作与 mover 自身走位窗重叠时，两者同 delta 平移，
    // “把切点/组窗整体后移”不能消除相对重叠；必须显式改走位时机或动作时长。
    if (conflict.code === 'walk-window-busy' && conflict.closureBound) {
      return {
        ...baseReport,
        status: 'blocked',
        code: 'mover-window-overlap',
        conflicts: initialConflicts,
        ripple: {
          ...baseReport.ripple,
          closure: baseReport.ripple.closure,
          closureReasons: closure.closureReasons,
          unresolvedDependencies: closure.unresolvedDependencies,
        },
      };
    }
    if (conflict.code === 'walk-window-busy' && finite(conflict.end)) {
      const duration = finite(conflict.walkDuration)
        ? conflict.walkDuration
        : (walkPlan.duration || 0);
      const arriveMargin = finite(conflict.arriveMargin)
        ? conflict.arriveMargin
        : (walkPlan.arriveMargin || 0);
      const requiredCutAfterBlocker = conflict.end + duration + arriveMargin;
      const nextDelta = Math.max(0, requiredCutAfterBlocker - cutTime);
      if (nextDelta > blockerDelta) {
        blockerDelta = nextDelta;
        rippleCode = 'walk-window-busy';
      }
    }
  }

  const delta = Math.max(0, leadDelta, blockerDelta);
  const earliestFeasibleCutTime = delta > EPS ? cutTime + delta : cutTime;
  const shiftedCutTime = cutTime + delta;
  const shiftedEndTime = endTime + delta;
  const shiftedWindows = delta > EPS
    ? activeWalkPlans.map(plan => toConflictWindow(plan, delta))
    : [];

  const postShiftConflicts = delta > EPS
    ? findExternalConflicts({
      tracks,
      captions,
      closure,
      members,
      walkWindows: shiftedWindows,
      cutTime: shiftedCutTime,
      endTime: shiftedEndTime,
      closureShiftDelta: delta,
    })
    : [];

  const shiftedGroupConflicts = [];
  if (delta > EPS) {
    const closureGroupIds = new Set(closure.groupIds);
    for (const other of groups) {
      const otherId = baseNodeId(other);
      if (!otherId || closureGroupIds.has(otherId) || other.convergeId === convergeId) continue;
      if (overlap(shiftedCutTime, shiftedEndTime, other.start, intervalEnd(other))) {
        shiftedGroupConflicts.push({
          groupId: otherId,
          convergeId: other.convergeId || null,
          start: other.start,
          end: intervalEnd(other),
          code: 'subsequent-group-overlap-after-shift',
          scope: 'group-window',
        });
      }
    }
  }

  const hasUnresolvedDeps = closure.unresolvedDependencies.length > 0;
  const allPostShiftConflicts = [...postShiftConflicts, ...shiftedGroupConflicts];
  const hasHardPostShiftBlocker = allPostShiftConflicts.some(
    c => c.code === 'seated-anchored' || c.code === 'still-moving-at-cut',
  );
  const executable = delta <= EPS
    && initialConflicts.length === 0
    && allPostShiftConflicts.length === 0
    && !hasUnresolvedDeps;

  let status = 'need-ripple';
  let code = rippleCode || 'time-conflict';
  if (hasUnresolvedDeps) {
    status = 'blocked';
    code = 'unresolved-dependencies';
  } else if (hasHardPostShiftBlocker) {
    status = 'blocked';
    code = allPostShiftConflicts.find(
      c => c.code === 'seated-anchored' || c.code === 'still-moving-at-cut',
    ).code;
  } else if (executable) {
    status = 'ready';
    code = 'ready';
  }

  // 复用旧时间线规划器做低层占用/几何裁决。need-ripple 时宿主节点尚未真正移动，
  // 因此喂给旧规划器的是“闭包时间已 +delta”的只读克隆，避免把即将被 ripple 的
  // 组内动作误判成 ripple 后走位窗占用。旧规划结果仍只是报告证据，不直接改工程。
  let legacyPlan = null;
  if (options.positions && options.nodesByTrack && typeof options.isMoveType === 'function'
    && Array.isArray(options.memberIds) && options.memberIds.length >= 2) {
    const closureIdSet = new Set(closure.nodeIds);
    const effectiveNodesByTrack = {};
    for (const [trackId, nodes] of Object.entries(options.nodesByTrack)) {
      effectiveNodesByTrack[trackId] = Array.isArray(nodes)
        ? nodes.map(node => (
          delta > EPS && node?.id != null && closureIdSet.has(String(node.id))
            ? { ...node, time: (Number(node.time) || 0) + delta }
            : node
        ))
        : nodes;
    }
    const legacyCutTime = delta > EPS ? shiftedCutTime : cutTime;
    const legacyEndTime = delta > EPS ? shiftedEndTime : endTime;
    const legacy = planOtsTimelineBlocking({
      memberIds: options.memberIds,
      positions: options.positions,
      cutTime: legacyCutTime,
      endTime: legacyEndTime,
      surfaceY: options.surfaceY ?? 0,
      isMoveType: options.isMoveType,
      nodesByTrack: effectiveNodesByTrack,
      singleMover: options.singleMover !== false,
    });
    legacyPlan = JSON.parse(JSON.stringify(legacy));
    if (legacy.ok) {
      for (const migration of legacy.migrations || []) {
        const plan = activeWalkPlans.find(
          item => String(item.moverId) === String(migration.trackId),
        );
        if (!plan) continue;
        plan.migrationNodeIds = unique([
          ...(Array.isArray(plan.migrationNodeIds) ? plan.migrationNodeIds : []),
          ...(Array.isArray(migration.nodeIds) ? migration.nodeIds : []),
        ]);
      }
    } else if (status !== 'blocked') {
      status = 'blocked';
      code = legacy.reason || 'legacy-blocked';
    }
  }

  return {
    ...baseReport,
    status,
    executable: status === 'ready' && !hasUnresolvedDeps,
    code,
    conflicts: initialConflicts,
    legacyPlan,
    ripple: {
      delta: +delta.toFixed(3),
      earliestFeasibleCutTime: +earliestFeasibleCutTime.toFixed(3),
      closure: baseReport.ripple.closure,
      closureReasons: closure.closureReasons,
      unresolvedDependencies: closure.unresolvedDependencies,
      affectedSubsequentGroups: shiftedGroupConflicts,
      postShiftConflicts: allPostShiftConflicts,
    },
  };
}
