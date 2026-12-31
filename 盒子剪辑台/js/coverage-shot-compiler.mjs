/**
 * W9-06-S1/S2：对白镜头覆盖编译器（纯声明式，不修改 host）。
 *
 * 输出 coverage.* 命名操作，由 timeline-edit-ops 在事务内执行。
 * 模型边界（当前实现即唯一真源）：
 *   稳定角色/动作/角度绑定 + 多个切点事件；不把 createCopy() 的 lane 占用当成剪辑事件幂等。
 */

import { resolveGroupWindow } from './interchange/timeline-projection.mjs?v=202612292140';
import { normalizeSpeakerMap, resolveCueSpeaker } from './w8-cue-importer.mjs?v=202612292140';

export const W9_COVERAGE_PLAN_SCHEMA = 'voxel.w9-coverage-plan/v1';
export const W9_COVERAGE_BINDING_SCHEMA = 'voxel.w9-coverage-binding/v1';

const EPS = 1e-6;
const DEFAULT_REACTION_GAP = 0.45;
const DEFAULT_LANES = { lead: 1, support: 2 };

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function endOf(item) {
  if (!item) return null;
  const end = num(item.end);
  if (end !== null) return end;
  const start = num(item.start ?? item.time);
  const duration = num(item.duration);
  return start !== null && duration !== null ? start + duration : null;
}

function stableText(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableText).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableText(value[key])}`).join(',')}}`;
}

function hash(value) {
  const text = stableText(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function cueFromRaw(cue, index) {
  if (!cue || typeof cue !== 'object') return null;
  const start = num(cue.start ?? cue.time);
  const end = endOf(cue);
  if (start === null || end === null || end <= start + EPS) return null;
  const id = String(cue.cueId ?? cue.id ?? cue.sourceNodeId ?? `cue:${index}`);
  return {
    cueId: id,
    start,
    end,
    speaker: cue.speaker ?? cue.speakerName ?? cue.metadata?.speaker ?? '',
    sourceCueIds: Array.isArray(cue.sourceCueIds) ? cue.sourceCueIds.map(String) : [id],
  };
}

function normalizeCues(input) {
  const raw = input.cues
    || input.dialogue?.cues
    || input.segments
    || input.effective?.captions
    || input.projection?.effective?.captions
    || input.captions
    || [];
  return asArray(raw).map(cueFromRaw).filter(Boolean);
}

function effectiveActionIntervals(input) {
  const projection = input.projection?.schema === 'voxel.timeline-projection/v1' ? input.projection : null;
  if (projection) {
    return asArray(projection.effective?.tracks).map((item) => ({
      actionId: String(item.sourceNodeId || item.id || ''),
      trackId: String(item.metadata?.characterId || item.characterId || item.trackId || ''),
      start: num(item.start),
      end: endOf(item),
      type: item.type || item.metadata?.actionType || null,
      convergeId: item.convergeId || item.metadata?.convergeId || null,
      raw: item,
    })).filter((item) => item.actionId && item.trackId && item.start !== null && item.end !== null);
  }

  const out = [];
  for (const track of asArray(input.tracks)) {
    const trackId = String(track.id ?? track.characterId ?? track.name ?? '');
    for (const node of asArray(track.nodes || track.actions)) {
      const start = num(node.time ?? node.start);
      const end = start !== null ? start + (num(node.duration) ?? 0) : null;
      if (!trackId || !node?.id || start === null || end === null) continue;
      out.push({
        actionId: String(node.id),
        trackId,
        start,
        end,
        type: node.type || null,
        convergeId: node.convergeId || null,
        raw: node,
      });
    }
  }
  return out;
}

function groupMembers(input, options, projection) {
  const explicit = options.memberIds || input.memberIds || input.group?.memberIds
    || input.group?.metadata?.members;
  if (Array.isArray(explicit) && explicit.length) return explicit.map(String);

  const convergeId = options.convergeId || input.convergeId;
  if (projection && convergeId) {
    const group = resolveGroupWindow(convergeId, projection);
    if (Array.isArray(group?.metadata?.members)) return group.metadata.members.map(String);
  }

  const groupCamera = asArray(input.cameraNodes || input.cameraTrack?.nodes)
    .find((node) => (node.type === 'group' || node.type === 'converge')
      && (!convergeId || String(node.convergeId) === String(convergeId)));
  const rawMembers = groupCamera?.group || groupCamera?.subjects;
  if (typeof rawMembers === 'string' && rawMembers.trim()) {
    return rawMembers.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return asArray(input.tracks).map((track) => String(track.id ?? track.characterId)).filter(Boolean);
}

function reverseSpeakerRoles(speakerMap, convergeId) {
  const normalized = normalizeSpeakerMap(speakerMap);
  const maps = [
    normalized.byConvergence?.[convergeId],
    normalized.byConvergence?.['*'],
    normalized.global,
  ].filter(Boolean);

  // role -> Set(speaker/track token)。只有唯一反查时才能把 lead/support 对到轨。
  const byRole = new Map();
  for (const map of maps) {
    for (const [speaker, role] of Object.entries(map)) {
      const key = String(role);
      if (!byRole.has(key)) byRole.set(key, new Set());
      byRole.get(key).add(String(speaker));
    }
  }
  return byRole;
}

function inferRoleTracks(input, options, members, convergeId) {
  const explicit = {
    ...(input.roleTracks || {}),
    ...(options.roleTracks || {}),
  };
  const result = {};
  const ambiguous = [];

  for (const [role, trackId] of Object.entries(explicit)) {
    if (trackId != null && String(trackId)) result[role] = String(trackId);
  }

  const tracks = asArray(input.tracks);
  for (const track of tracks) {
    const trackId = String(track.id ?? track.characterId ?? '');
    if (!trackId) continue;
    const role = track.w9Role || track.coverageRole || track.characterRole
      || track.metadata?.w9Role || track.metadata?.coverageRole || track.metadata?.role;
    if (role && !result[role]) result[role] = trackId;
  }

  const reverse = reverseSpeakerRoles(options.speakerMap || input.speakerMaps, convergeId);
  for (const [role, tokens] of reverse) {
    if (result[role]) continue;
    const directMembers = [...tokens].filter((token) => members.includes(token));
    if (directMembers.length === 1) {
      result[role] = directMembers[0];
      continue;
    }
    if (directMembers.length > 1) {
      ambiguous.push({ role, candidateTrackIds: directMembers, reason: 'multiple-track-matches-for-role' });
      continue;
    }

    // speaker 名可能是 A/B，而 role 是 lead/support；反查集合唯一时才接受。
    if (tokens.size === 1) {
      const only = [...tokens][0];
      if (members.includes(only)) result[role] = only;
    } else {
      const intersection = [...tokens].filter((token) => members.includes(token));
      if (intersection.length === 1) result[role] = intersection[0];
      else if (intersection.length > 1) {
        ambiguous.push({ role, candidateTrackIds: intersection, reason: 'multiple-speaker-tokens-match-role' });
      }
    }
  }

  return { roleTracks: result, ambiguous };
}

function laneForRole(role, trackId, input, options) {
  const explicit = {
    ...DEFAULT_LANES,
    ...(input.roleLanes || {}),
    ...(options.roleLanes || {}),
  };
  const lane = num(explicit[role] ?? explicit[trackId]);
  if (lane === null || lane < 1 || lane > 4) return null;
  return Math.round(lane);
}

function actionAt(intervals, trackId, time, convergeId) {
  const candidates = intervals.filter((item) => {
    if (item.trackId !== trackId) return false;
    if (convergeId && item.convergeId && String(item.convergeId) !== String(convergeId)) return false;
    return item.start <= time + EPS && item.end > time - EPS;
  });
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.start - a.start || (b.end - b.start) - (a.end - a.start));
  return candidates[0];
}

function existingCameraEvents(input) {
  if (input.projection?.schema === 'voxel.timeline-projection/v1') {
    return asArray(input.projection.effective?.cuts);
  }
  return asArray(input.cameraNodes || input.cameraTrack?.nodes);
}

function findExistingEvent(events, { at, actionId, lane, convergeId }) {
  return events.find((cam) => {
    const start = num(cam.start ?? cam.time);
    if (start === null || Math.abs(start - at) > 0.016) return false;
    const copyOf = String(cam.copyOf || cam.sourceNodeId || cam.metadata?.copyOf || '');
    if (copyOf !== String(actionId)) return false;
    if (num(cam.lane) !== lane) return false;
    if (convergeId && cam.convergeId && String(cam.convergeId) !== String(convergeId)) return false;
    return true;
  }) || null;
}

function makeIdempotencyKey(kind, parts) {
  return `w9cov:${kind}:${hash(parts)}`;
}

function makeCoverageOp({
  kind, at, duration, convergeId, role, trackId, action, lane, groupMembers,
  shot, cueIds, reactionToCueId, listenerRole, existing, requiresConfirmation = false,
  coverageScopeId = null,
}) {
  const actionId = action.actionId;
  const turnId = shot?.turnId || shot?.shotId || null;
  const sourceCueIds = cueIds.map(String);
  const idempotencyKey = makeIdempotencyKey(kind, [
    convergeId, kind, at, actionId, lane, sourceCueIds, reactionToCueId || '',
  ]);

  return {
    schema: 'voxel.w9-edit-operation/v1',
    op: kind === 'reaction' ? 'coverage.insertReactionShot' : 'coverage.cutOnTurn',
    idempotencyKey,
    target: { targetType: 'cameraCoverage', id: convergeId || actionId },
    args: {
      at: Number(at.toFixed(6)),
      duration: duration === null || duration === undefined ? null : Number(duration.toFixed(6)),
      convergeId: convergeId || null,
      groupMemberIds: groupMembers,
      role: role || null,
      listenerRole: listenerRole || null,
      trackId,
      actionId,
      copyOf: actionId,
      lane,
      subject: trackId,
      // 现有相机景别枚举没有独立 REACTION；反应语义由 coverageKind/reactionToCueId 承载。
      shotType: kind === 'reaction' ? 'CLOSE_UP' : (shot?.shotIntent === 'WIDE' ? 'WIDE' : 'OTS_CLOSE'),
      coverageKind: kind,
      turnId,
      shotId: shot?.shotId || null,
      sourceCueIds,
      reactionToCueId: reactionToCueId || null,
      coverageScopeId: coverageScopeId || null,
      existingCameraId: existing?.sourceNodeId || existing?.id || null,
    },
    reason: kind === 'reaction' ? 'listener-reaction-window' : 'speaker-turn-cut',
    risk: 'safe',
    requiresConfirmation,
  };
}

function shotCueIds(shot, cueById) {
  const ids = asArray(shot.sourceCueIds?.length ? shot.sourceCueIds : shot.cueIds);
  if (ids.length) return ids.map(String);
  const start = num(shot.start);
  const end = endOf(shot);
  if (start === null || end === null) return [];
  return [...cueById.values()]
    .filter((cue) => cue.start < end - EPS && cue.end > start + EPS)
    .map((cue) => cue.cueId);
}

/**
 * 解析某个组内角色在指定对白时刻的动作/角度绑定。
 */
export function resolveCoverageBindings(input = {}, options = {}) {
  const convergeId = options.convergeId || input.convergeId || null;
  const projection = input.projection?.schema === 'voxel.timeline-projection/v1' ? input.projection : null;
  const members = groupMembers(input, options, projection);
  const intervals = effectiveActionIntervals(input);
  const inferred = inferRoleTracks(input, options, members, convergeId);
  const roleTracks = inferred.roleTracks;
  const ambiguous = inferred.ambiguous;
  const requiredRoles = asArray(options.requiredRoles).map(String).filter(Boolean);
  const roles = requiredRoles.length
    ? [...new Set(requiredRoles)]
    : [...new Set([
      ...Object.keys(roleTracks),
      ...asArray(options.roles),
      ...asArray(input.roles),
    ])];

  const bindings = [];
  const unresolved = [];

  for (const role of roles) {
    const trackId = roleTracks[role] || null;
    if (!trackId) {
      unresolved.push({ role, code: 'role-track-unresolved', candidateTrackIds: members });
      continue;
    }
    const lane = laneForRole(role, trackId, input, options);
    if (lane === null) {
      unresolved.push({ role, trackId, code: 'role-lane-unresolved' });
      continue;
    }

    // 每个角色优先只检查自己镜头起点的动作；无按角色分组时保留旧的全局 times 语义。
    const timesByRole = options.timesByRole && typeof options.timesByRole === 'object'
      ? options.timesByRole
      : null;
    const roleTimes = timesByRole && Array.isArray(timesByRole[role])
      ? timesByRole[role]
      : null;
    const times = roleTimes && roleTimes.length
      ? roleTimes
      : (asArray(options.times).length ? options.times : asArray(input.times));
    if (!times.length) {
      bindings.push({
        schema: W9_COVERAGE_BINDING_SCHEMA,
        bindingId: `coverage-role:${convergeId || '*'}:${role}:${trackId}`,
        convergeId, role, trackId, lane, actionId: null,
        bindingSource: 'role-track-lane',
      });
      continue;
    }

    for (const rawTime of times) {
      const at = num(rawTime);
      const action = at === null ? null : actionAt(intervals, trackId, at, convergeId);
      if (!action) {
        unresolved.push({ role, trackId, at, code: 'action-at-turn-unresolved' });
        continue;
      }
      bindings.push({
        schema: W9_COVERAGE_BINDING_SCHEMA,
        bindingId: `coverage-action:${convergeId || '*'}:${role}:${trackId}:${action.actionId}:L${lane}`,
        convergeId,
        role,
        trackId,
        actionId: action.actionId,
        lane,
        start: action.start,
        end: action.end,
        bindingSource: 'effective-action-overlap',
      });
    }
  }

  for (const item of ambiguous) unresolved.push({ ...item, code: item.reason });
  return {
    schema: W9_COVERAGE_BINDING_SCHEMA,
    convergeId,
    members,
    roleTracks,
    bindings,
    unresolved,
  };
}

/**
 * 编译 coverage plan。只生成候选操作；reaction 默认需要 UI/调用方选择后应用。
 */
export function compileCoveragePlan(input = {}, options = {}) {
  const convergeId = options.convergeId || input.convergeId || null;
  const projection = input.projection?.schema === 'voxel.timeline-projection/v1' ? input.projection : null;
  const group = convergeId && projection ? resolveGroupWindow(convergeId, projection) : null;
  const groupStart = num(options.start ?? input.start ?? group?.start);
  const groupEnd = num(options.end ?? input.end ?? group?.end);

  if (groupStart === null || groupEnd === null || groupEnd <= groupStart + EPS) {
    return {
      schema: W9_COVERAGE_PLAN_SCHEMA,
      ok: false,
      code: 'group-window-unresolved',
      convergeId,
      operations: [],
      blocked: [],
      skipped: [],
      warnings: [],
    };
  }

  const cues = normalizeCues({ ...input, projection });
  const cueById = new Map(cues.map((cue) => [cue.cueId, cue]));
  const shots = asArray(input.shots || input.shotPlan?.shots)
    .filter((shot) => shot && shot.speakerRole && shot.speakerRole !== 'wide' && shot.speakerRole !== 'narrator')
    .map((shot) => ({
      ...shot,
      start: Math.max(groupStart, num(shot.start) ?? groupStart),
      end: Math.min(groupEnd, endOf(shot) ?? groupEnd),
    }))
    .filter((shot) => shot.end > shot.start + EPS)
    .sort((a, b) => a.start - b.start);

  const times = shots.map((shot) => shot.start);
  const speakerRoles = [...new Set(shots.map((shot) => String(shot.speakerRole)).filter(Boolean))];
  // 每个角色只在自己的镜头起点解析动作绑定；若把全部镜头起点套给所有角色，
  // 双人同窗（A@11 / B@13）会把 B 在 11s 的缺席误报为 action-at-turn-unresolved。
  const timesByRole = {};
  for (const shot of shots) {
    const role = String(shot.speakerRole || '');
    if (!role) continue;
    if (!timesByRole[role]) timesByRole[role] = [];
    timesByRole[role].push(shot.start);
  }
  const coverageScopeId = options.coverageScopeId || input.coverageScopeId || null;
  const bindingResolution = resolveCoverageBindings(
    { ...input, projection, times },
    { ...options, convergeId, times, timesByRole, requiredRoles: speakerRoles },
  );
  const bindingByRoleTime = new Map();
  for (const binding of bindingResolution.bindings) {
    bindingByRoleTime.set(`${binding.role}@${Math.round((binding.start ?? 0) * 1000)}`, binding);
  }

  // 同一角色在同一时刻可能落在同一长动作上；用 at+role 直接查 action 更稳。
  const intervals = effectiveActionIntervals({ ...input, projection });
  const events = existingCameraEvents({ ...input, projection });
  const members = bindingResolution.members;
  const operations = [];
  const blocked = [...bindingResolution.unresolved];
  const skipped = [];
  const warnings = [];
  const reactionGap = num(options.reactionMinGap ?? input.policies?.reactionMinGap) ?? DEFAULT_REACTION_GAP;
  const includeReactions = options.includeReactions === true || input.policies?.reactions === 'auto';

  function resolveAt(role, at, { optional = false, kind = 'speaker-cut' } = {}) {
    const trackId = bindingResolution.roleTracks[role];
    if (!trackId) {
      const item = { role, at, code: 'role-track-unresolved', candidateTrackIds: members, coverageKind: kind };
      if (optional) skipped.push({ ...item, code: 'listener-role-unresolved' });
      else blocked.push(item);
      return null;
    }
    const lane = laneForRole(role, trackId, input, options);
    if (lane === null) {
      const item = { role, trackId, at, code: 'role-lane-unresolved', coverageKind: kind };
      if (optional) skipped.push({ ...item, code: 'listener-lane-unresolved' });
      else blocked.push(item);
      return null;
    }
    const action = actionAt(intervals, trackId, at, convergeId);
    if (!action) {
      const item = { role, trackId, at, code: 'action-at-turn-unresolved', coverageKind: kind };
      if (optional) skipped.push({ ...item, code: 'listener-action-missing' });
      else blocked.push(item);
      return null;
    }
    return { trackId, lane, action };
  }

  shots.forEach((shot, index) => {
    const role = String(shot.speakerRole);
    const at = shot.start;
    const resolved = resolveAt(role, at);
    if (!resolved) return;

    const cueIds = shotCueIds(shot, cueById);
    const existing = findExistingEvent(events, {
      at, actionId: resolved.action.actionId, lane: resolved.lane, convergeId,
    });
    if (existing && options.skipExisting !== false) {
      skipped.push({
        code: 'coverage-event-exists',
        at,
        role,
        actionId: resolved.action.actionId,
        cameraId: existing.sourceNodeId || existing.id,
      });
    }

    operations.push(makeCoverageOp({
      kind: 'speaker-cut',
      at,
      duration: Math.max(0.1, shot.end - at),
      convergeId,
      role,
      trackId: resolved.trackId,
      action: resolved.action,
      lane: resolved.lane,
      groupMembers: members,
      shot,
      cueIds,
      existing,
      coverageScopeId,
    }));

    const next = shots[index + 1];
    if (!next || String(next.speakerRole) === role) return;

    const currentCueIds = cueIds.length ? cueIds : shotCueIds(shot, cueById);
    const cueEnds = currentCueIds
      .map((id) => cueById.get(id)?.end)
      .filter((v) => Number.isFinite(v));
    // shot.end 会被下一说话人起点闭合；反应窗口必须以真实语音/cue 结束时间为准。
    const speechEnd = cueEnds.length ? Math.max(...cueEnds) : shot.end;
    const nextStart = next.start;
    const gap = nextStart - speechEnd;
    if (gap + EPS < reactionGap) return;

    const listenerRole = String(next.speakerRole);
    const reactionAt = speechEnd;
    const reactionDuration = Math.min(gap, num(options.maxReactionDuration) ?? gap);
    const listener = resolveAt(listenerRole, reactionAt, { optional: true, kind: 'reaction' });
    if (!listener) return;

    const reactionExisting = findExistingEvent(events, {
      at: reactionAt,
      actionId: listener.action.actionId,
      lane: listener.lane,
      convergeId,
    });
    const reactionOp = makeCoverageOp({
      kind: 'reaction',
      at: reactionAt,
      duration: reactionDuration,
      convergeId,
      role: listenerRole,
      listenerRole: role,
      trackId: listener.trackId,
      action: listener.action,
      lane: listener.lane,
      groupMembers: members,
      shot,
      cueIds: currentCueIds,
      reactionToCueId: currentCueIds[currentCueIds.length - 1] || null,
      existing: reactionExisting,
      coverageScopeId,
      requiresConfirmation: true,
    });
    reactionOp.requiresConfirmation = true;
    reactionOp.reasonCode = gap >= reactionGap ? 'listener-gap-available' : 'reaction-gap-too-short';
    if (!includeReactions) reactionOp.selected = false;
    operations.push(reactionOp);
  });

  const uniqueBlocked = [];
  const blockedKeys = new Set();
  for (const item of blocked) {
    const key = stableText(item);
    if (!blockedKeys.has(key)) {
      blockedKeys.add(key);
      uniqueBlocked.push(item);
    }
  }

  const needsConfirmation = operations.some((op) => op.requiresConfirmation);
  return {
    schema: W9_COVERAGE_PLAN_SCHEMA,
    ok: uniqueBlocked.length === 0,
    code: uniqueBlocked.length ? 'coverage-binding-incomplete' : 'ready',
    convergeId,
    groupWindow: { start: groupStart, end: groupEnd, source: group?.durationSource || options.source || null },
    bindings: bindingResolution.bindings,
    roleTracks: bindingResolution.roleTracks,
    memberIds: members,
    operations,
    blocked: uniqueBlocked,
    skipped,
    warnings,
    summary: {
      cuts: operations.filter((op) => op.args.coverageKind === 'speaker-cut').length,
      reactions: operations.filter((op) => op.args.coverageKind === 'reaction').length,
      blocked: uniqueBlocked.length,
      skipped: skipped.length,
    },
  };
}
