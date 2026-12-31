/**
 * WP12-F：coverage 自动编排（纯 JS、浏览器安全、只读计划 + 声明式操作）。
 *
 * 职责（不发明新算法，只做三件编排层的事）：
 * 1. 说话人 → 角色/轨道/车道 的确定性绑定（resolveCoverageRoleBinding）：
 *    - 显式 roleTracks / roleMap：原样采用；
 *    - 显式 speakerMap（含 host.w8SpeakerMaps）：按唯一反查到组内成员轨道；
 *    - 轨道元数据 w9Role/coverageRole/characterRole：采用；
 *    - 自动约定（仅当以上都没有时）：
 *      1) 组窗口内恰好两位说话人且都在组内：首个发言者=lead、第二位=support；
 *      2) 只有一位说话人，但组内恰有唯一未发言成员可补全对手戏角色：说话者=lead、
 *         唯一未发言成员=support（听者反应覆盖的常见结构）；
 *      其余情况（无说话人、>2 位说话人、说话人不在组内、未发言成员不唯一、被显式关闭）
 *      一律返回 auto-role-binding-unresolved，不猜。
 * 2. 镜头规划：调用既有 buildDialogueShotPlan（投影/对白 cue → shots）与
 *    compileCoveragePlan（既有覆盖编译器，产出 coverage.cutOnTurn / insertReactionShot）。
 * 3. 旧切点对账：plan.ok 时，对同一 convergeId 下“覆盖层自己生成、但新计划不再引用”的
 *    过期覆盖镜头（w9CoverageKey 以 w9cov: 开头、coverageKind ∈ speaker-cut/reaction），
 *    生成声明式下线操作 coverage.retireCameraShot（由 W9 批次事务内联执行/撤销）。
 *    - 手工镜头、group、非 w9cov: 键的旧式覆盖相机一律不自动下线；
 *    - 只在完整对白规划（会话自建 shotPlan）或调用方显式 reconcileObsolete:true 时启用，
 *      调用方只给部分 shots 时默认不对账，避免误删其它时段的合法切点。
 *
 * 本模块只产出计划与操作，不写 host；提交仍走 applyTimingBatch / 阶段会话。
 */

import { resolveGroupWindow } from './interchange/timeline-projection.mjs?v=202612292140';
import { buildDialogueShotPlan } from './dialogue-shot-plan.mjs?v=202612292140';
import { compileCoveragePlan, W9_COVERAGE_PLAN_SCHEMA } from './coverage-shot-compiler.mjs?v=202612292140';
import { normalizeSpeakerMap } from './w8-cue-importer.mjs?v=202612292140';
import {
  collectDialogueCues,
  normalizeExplicitCoverageScope,
  resolveDialogueCoverageScopes,
} from './coverage-scope.mjs?v=202612292140';

export const COVERAGE_AUTO_PLAN_SCHEMA = 'voxel.coverage-auto-plan/v1';
export const COVERAGE_RETIRE_OP = 'coverage.retireCameraShot';
export const COVERAGE_AUTO_BINDING_SCHEMA = 'voxel.coverage-role-binding/v1';

const EPS = 1e-6;
const COMPILER_KEY_PREFIX = 'w9cov:';
const RETIRE_KEY_PREFIX = 'w9cov:retire:';
const RECONCILABLE_KINDS = new Set(['speaker-cut', 'reaction']);
const DEFAULT_ROLE_LANES = Object.freeze({ lead: 1, support: 2 });

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function num(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function stableText(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableText).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableText(value[key])}`).join(',')}}`;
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

function cameraNodesOf(host) {
  const nodes = host?.cameraTrack?.nodes;
  if (Array.isArray(nodes)) return nodes;
  if (Array.isArray(host?.cameraNodes)) return host.cameraNodes;
  return [];
}

// ── 组窗口 / 成员 / 对白 cue ──────────────────────────────────────────────

function projectedConvergeIds(projection) {
  const groups = projection?.effective?.groups;
  if (!Array.isArray(groups)) return [];
  return [...new Set(groups
    .map((g) => (g?.convergeId != null ? String(g.convergeId) : ''))
    .filter(Boolean))];
}

function resolveCoverageWindow(projection, options = {}) {
  const convergeId = options.convergeId || options.group || null;
  const explicitScope = normalizeExplicitCoverageScope(options);
  if (explicitScope) {
    return {
      start: explicitScope.start,
      end: explicitScope.end,
      source: explicitScope.source,
      scopeId: explicitScope.scopeId,
      convergeId,
    };
  }
  const explicit = options.groupWindow;
  if (explicit && num(explicit.start) !== null && num(explicit.end) !== null) {
    return { start: num(explicit.start), end: num(explicit.end), source: 'explicit-option', convergeId };
  }
  if (convergeId && projection) {
    const group = resolveGroupWindow(String(convergeId), projection);
    if (group && num(group.start) !== null && num(group.end) !== null) {
      return { start: num(group.start), end: num(group.end), source: group.durationSource || 'projection', convergeId };
    }
  }
  const start = num(options.start);
  const end = num(options.end);
  if (start !== null && end !== null) return { start, end, source: 'explicit-range', convergeId };
  return { start: null, end: null, source: null, convergeId };
}

/** 组内成员（轨道/角色 id）：显式 coverageScope → projection group.metadata.members → group 相机 → host 轨道。 */
export function resolveCoverageMembers(host, projection, convergeId, options = {}) {
  const explicitMembers = [
    ...asArray(options.memberIds),
    ...asArray(options.coverageScope?.memberIds),
  ].map(String).filter(Boolean);
  if (explicitMembers.length) return [...new Set(explicitMembers)];

  const hasExplicitDialogueWindow = Boolean(
    options.coverageScope || options.coverageWindow
    || (num(options.start) !== null && num(options.end) !== null),
  );

  if (convergeId && projection) {
    const group = resolveGroupWindow(String(convergeId), projection);
    const members = group?.metadata?.members;
    if (Array.isArray(members) && members.length) return members.map(String);
  }
  const cams = cameraNodesOf(host);
  const groupCam = cams.find((cam) => {
    if (!cam || (cam.type !== 'group' && cam.type !== 'converge')) return false;
    if (!convergeId) return !hasExplicitDialogueWindow;
    return String(cam.convergeId || '') === String(convergeId) || String(cam.id || '') === String(convergeId);
  });
  const raw = groupCam?.group || groupCam?.subjects;
  if (typeof raw === 'string' && raw.trim()) {
    return raw.split(',').map(item => item.trim()).filter(Boolean);
  }
  if (Array.isArray(raw) && raw.length) return raw.map(String);
  return asArray(host?.tracks).map(track => String(track?.id ?? track?.characterId ?? '')).filter(Boolean);
}

function normalizedCue(cue, index) {
  if (!cue || typeof cue !== 'object') return null;
  const start = num(cue.start ?? cue.time);
  const end = num(cue.end) ?? (start !== null && num(cue.duration) !== null ? start + num(cue.duration) : null);
  if (start === null || end === null || end <= start + EPS) return null;
  const speaker = String(cue.speaker ?? cue.speakerName ?? cue.metadata?.speaker ?? '').trim();
  return {
    cueId: String(cue.cueId ?? cue.id ?? cue.sourceNodeId ?? `cue:${index}`),
    start,
    end,
    speaker,
    text: String(cue.text ?? cue.metadata?.text ?? ''),
  };
}

function cuesForBinding(host, projection, options = {}) {
  if (Array.isArray(options.cues)) {
    return options.cues.map(normalizedCue).filter(Boolean);
  }
  const captions = projection?.effective?.captions || projection?.authoring?.captions || [];
  const cues = asArray(captions).map((caption, index) => normalizedCue({
    cueId: caption.sourceNodeId || caption.id || `caption:${index}`,
    start: caption.start,
    end: caption.end ?? (num(caption.start) !== null && num(caption.duration) !== null ? num(caption.start) + num(caption.duration) : null),
    duration: caption.duration,
    speaker: caption.metadata?.speaker ?? caption.speaker,
    text: caption.metadata?.text ?? caption.text,
  }, index)).filter(Boolean);
  if (cues.length) return cues;
  // 投影缺失时才退回 host.subtitles（只读）。
  return asArray(host?.subtitles).map((sub, index) => normalizedCue({
    cueId: sub.id || `subtitle:${index}`,
    start: sub.time,
    duration: sub.duration,
    speaker: sub.speaker,
    text: sub.text,
  }, index)).filter(Boolean);
}

/** 组窗口内按出现顺序去重的说话人列表。 */
export function collectWindowSpeakers(cues = [], window = null) {
  const list = asArray(cues)
    .map(normalizedCue)
    .filter((cue) => {
      if (!cue || !cue.speaker) return false;
      if (window && num(window.start) !== null && num(window.end) !== null) {
        return cue.start < window.end - EPS && cue.end > window.start + EPS;
      }
      return true;
    })
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const speakers = [];
  for (const cue of list) {
    if (!speakers.includes(cue.speaker)) speakers.push(cue.speaker);
  }
  return speakers;
}

// ── 说话人 → 角色 / 轨道 / 车道 绑定 ─────────────────────────────────────

function failure(code, reason, detail = {}) {
  return {
    ok: false,
    schema: COVERAGE_AUTO_BINDING_SCHEMA,
    code,
    reason,
    ...detail,
  };
}

function synthesizeSpeakerMap(roleTracks, convergeId) {
  const scoped = {};
  for (const [role, trackId] of Object.entries(roleTracks || {})) {
    if (trackId) scoped[String(trackId)] = String(role);
  }
  if (!Object.keys(scoped).length) return null;
  return { byConvergence: { [String(convergeId || '*')]: scoped } };
}

function mergeScopedSpeakerMap(speakerMap, convergeId) {
  const normalized = normalizeSpeakerMap(speakerMap);
  const scope = String(convergeId || '*');
  return {
    ...(normalized.global || {}),
    ...((normalized.byConvergence || {})['*'] || {}),
    ...((normalized.byConvergence || {})[scope] || {}),
  };
}

/**
 * 解析 coverage 角色绑定。返回：
 * { ok, source, roleTracks, roleLanes, speakerMap, speakers, members, convergeId, warnings?, reason? }
 */
export function resolveCoverageRoleBinding(host, projection, options = {}) {
  const convergeId = options.convergeId || options.group || null;
  const window = resolveCoverageWindow(projection, { ...options, convergeId });
  const members = resolveCoverageMembers(host, projection, convergeId, options);
  const cues = cuesForBinding(host, projection, options);
  const speakers = collectWindowSpeakers(cues, window);
  const explicitLanes = options.roleLanes && typeof options.roleLanes === 'object' ? options.roleLanes : {};
  const roleLanes = { ...DEFAULT_ROLE_LANES, ...explicitLanes };
  const base = { schema: COVERAGE_AUTO_BINDING_SCHEMA, convergeId, members, speakers, window };

  // 1) 显式 roleTracks / roleMap
  const explicitRoleTracks = {
    ...(options.roleTracks && typeof options.roleTracks === 'object' ? options.roleTracks : {}),
    ...(options.roleMap && typeof options.roleMap === 'object' ? options.roleMap : {}),
  };
  const roleTracksExplicit = {};
  for (const [role, trackId] of Object.entries(explicitRoleTracks)) {
    if (trackId != null && String(trackId).trim()) roleTracksExplicit[String(role)] = String(trackId).trim();
  }
  if (Object.keys(roleTracksExplicit).length) {
    return {
      ...base,
      ok: true,
      source: 'explicit-role-tracks',
      roleTracks: roleTracksExplicit,
      roleLanes,
      speakerMap: options.speakerMap || synthesizeSpeakerMap(roleTracksExplicit, convergeId),
      warnings: [],
    };
  }

  // 2) 显式 speakerMap（含 host.w8SpeakerMaps）
  const explicitSpeakerMap = options.speakerMap || host?.w8SpeakerMaps || null;
  if (explicitSpeakerMap) {
    const merged = mergeScopedSpeakerMap(explicitSpeakerMap, convergeId);
    // host 上可能有结构合法但内容为空的说话人映射（{byConvergence:{'*':{}}}），不算显式绑定。
    if (Object.keys(merged).length > 0) {
      const roleTracks = {};
      const ambiguous = [];
      for (const role of ['lead', 'support']) {
        const candidates = Object.entries(merged)
          .filter(([, mappedRole]) => String(mappedRole) === role)
          .map(([speaker]) => String(speaker))
          .filter((speaker) => members.includes(speaker));
        if (candidates.length === 1) roleTracks[role] = candidates[0];
        else if (candidates.length > 1) ambiguous.push({ role, candidateTrackIds: candidates });
      }
      if (Object.keys(roleTracks).length) {
        return {
          ...base,
          ok: true,
          source: 'speaker-map',
          roleTracks,
          roleLanes,
          speakerMap: explicitSpeakerMap,
          warnings: ambiguous.map(item => ({ code: 'role-ambiguous-in-speaker-map', ...item })),
        };
      }
      return failure('auto-role-binding-unresolved', 'speaker-map-has-no-unique-member-match', {
        ...base,
        ambiguous,
      });
    }
  }

  // 3) 轨道元数据声明的角色
  const metaRoleTracks = {};
  for (const track of asArray(host?.tracks)) {
    const trackId = String(track?.id ?? track?.characterId ?? '');
    const role = track?.w9Role || track?.coverageRole || track?.characterRole
      || track?.metadata?.w9Role || track?.metadata?.coverageRole || track?.metadata?.role;
    if (trackId && role && !metaRoleTracks[role]) metaRoleTracks[String(role)] = trackId;
  }
  if (Object.keys(metaRoleTracks).length) {
    return {
      ...base,
      ok: true,
      source: 'track-role-metadata',
      roleTracks: metaRoleTracks,
      roleLanes,
      speakerMap: synthesizeSpeakerMap(metaRoleTracks, convergeId),
      warnings: [],
    };
  }

  // 4) 自动约定：只在参与者集合能唯一确定 lead/support 时推断。
  if (options.autoRoleBinding === false || options.roleBindingPolicy === 'explicit-only') {
    return failure('auto-role-binding-unresolved', 'auto-role-binding-disabled', base);
  }
  if (speakers.length === 0) {
    return failure('auto-role-binding-unresolved', 'no-window-speakers', base);
  }
  if (speakers.length > 2) {
    return failure('auto-role-binding-unresolved', 'more-than-two-speakers', base);
  }

  const uniqueMembers = [...new Set(members.map(String).filter(Boolean))];
  const speakerInGroup = speakers.every((speaker) => uniqueMembers.includes(speaker));
  if (!speakerInGroup) {
    return failure('auto-role-binding-unresolved', 'speaker-not-in-group-members', {
      ...base,
      unmatchedSpeakers: speakers.filter((speaker) => !uniqueMembers.includes(speaker)),
    });
  }

  // 4a) 两位说话人：沿用首次发言顺序。
  if (speakers.length === 2) {
    const [lead, support] = speakers;
    const autoRoleTracks = { lead, support };
    return {
      ...base,
      ok: true,
      source: 'auto-first-speaker-order',
      roleTracks: autoRoleTracks,
      roleLanes: { ...roleLanes, lead: num(roleLanes.lead) ?? 1, support: num(roleLanes.support) ?? 2 },
      speakerMap: synthesizeSpeakerMap(autoRoleTracks, convergeId),
      warnings: [{
        code: 'auto-role-binding-inferred',
        message: '自动覆盖绑定按首次发言顺序推断：首个发言者=lead（lane 1），第二个=support（lane 2）；如需改写请显式提供 roleTracks/speakerMap。',
        convergeId,
        speakers,
        members: uniqueMembers,
      }],
    };
  }

  // 4b) 一位说话人：若组内恰有唯一未发言成员，则其是唯一可确定的听者/对手戏轨道。
  //     这是“参与者集合补集”结构推断，不依赖角色名、台词或固定 A/B 顺序。
  const [lead] = speakers;
  const nonSpeakingMembers = uniqueMembers.filter((member) => member !== lead);
  if (nonSpeakingMembers.length !== 1) {
    return failure('auto-role-binding-unresolved', 'non-speaking-member-not-unique', {
      ...base,
      lead,
      candidateSupportTrackIds: nonSpeakingMembers,
      requiredInputs: nonSpeakingMembers.length === 0
        ? ['memberIds 或 roleTracks']
        : ['roleTracks、speakerMap 或唯一组内成员'],
    });
  }
  const support = nonSpeakingMembers[0];
  const autoRoleTracks = { lead, support };
  return {
    ...base,
    members: uniqueMembers,
    ok: true,
    source: 'group-member-complement',
    roleTracks: autoRoleTracks,
    roleLanes: { ...roleLanes, lead: num(roleLanes.lead) ?? 1, support: num(roleLanes.support) ?? 2 },
    speakerMap: synthesizeSpeakerMap(autoRoleTracks, convergeId),
    warnings: [{
      code: 'auto-role-binding-inferred',
      inference: 'group-member-complement',
      message: '自动覆盖绑定按组内唯一未发言成员推断：当前说话者=lead（lane 1），另一成员=support（lane 2，听者反应）；如需改写请显式提供 roleTracks/speakerMap。',
      convergeId,
      speakers,
      members: uniqueMembers,
    }],
  };
}

// ── 过期覆盖镜头对账 ──────────────────────────────────────────────────────

/** 覆盖层自己生成、可被自动对账的相机（不含手工相机、旧式 cov: 键、group）。 */
export function isReconcilableCoverageCamera(camera, convergeId = null) {
  if (!camera || typeof camera !== 'object') return false;
  const key = typeof camera.w9CoverageKey === 'string' ? camera.w9CoverageKey : '';
  if (!key.startsWith(COMPILER_KEY_PREFIX)) return false;
  if (key.startsWith(RETIRE_KEY_PREFIX)) return false;
  if (convergeId && String(camera.convergeId || '') !== String(convergeId)) return false;
  const kind = camera.w9Coverage?.coverageKind || null;
  if (kind && !RECONCILABLE_KINDS.has(String(kind))) return false;
  return true;
}

function coverageCameraIntersectsWindow(camera, window = null) {
  const start = num(camera?.time ?? camera?.start);
  if (!window || start === null || num(window.start) === null || num(window.end) === null) return true;
  const duration = num(camera?.duration) ?? 0;
  const end = start + Math.max(0, duration);
  return start < window.end - EPS && end > window.start + EPS;
}

function coverageCameraBelongsToScope(camera, window = null, scopeId = null) {
  const cameraScopeId = String(
    camera?.w9CoverageScopeId || camera?.w9Coverage?.scopeId || '',
  ) || null;
  if (scopeId) {
    if (cameraScopeId) return cameraScopeId === String(scopeId);
    // WP18-3 前生成的旧镜头没有 scopeId：只按本对白窗时间相交关系对账，避免跨窗误删。
    return coverageCameraIntersectsWindow(camera, window);
  }
  return coverageCameraIntersectsWindow(camera, window);
}

/** 找出同一 convergeId/对白作用域下未被新计划任何操作引用的过期覆盖镜头；只读。 */
export function collectObsoleteCoverageCameras(host, convergeId, operations = [], scope = null) {
  const matchedIds = new Set();
  const matchedKeys = new Set();
  for (const op of asArray(operations)) {
    if (!op || typeof op !== 'object') continue;
    if (op.op === COVERAGE_RETIRE_OP) continue;
    const existingId = op.args?.existingCameraId;
    if (existingId != null && String(existingId)) matchedIds.add(String(existingId));
    if (op.idempotencyKey) matchedKeys.add(String(op.idempotencyKey));
  }
  const obsolete = [];
  const kept = [];
  const ignored = [];
  for (const camera of cameraNodesOf(host)) {
    if (!camera || camera.id == null) continue;
    if (!isReconcilableCoverageCamera(camera, convergeId)) {
      if (camera.w9CoverageKey || camera.w9Coverage) ignored.push(camera);
      continue;
    }
    if (!coverageCameraBelongsToScope(camera, scope?.window || null, scope?.scopeId || null)) {
      ignored.push(camera);
      continue;
    }
    const id = String(camera.id);
    const key = String(camera.w9CoverageKey);
    if (matchedIds.has(id) || matchedKeys.has(key)) kept.push(camera);
    else obsolete.push(camera);
  }
  return { obsolete, kept, ignored };
}

export function buildCoverageRetireOperation(camera, convergeId = null, scope = null) {
  const cameraId = String(camera?.id || '');
  const coverageKey = String(camera?.w9CoverageKey || '');
  const scopeId = scope?.scopeId || camera?.w9CoverageScopeId || null;
  const idempotencyKey = `${RETIRE_KEY_PREFIX}${hash([String(convergeId || ''), scopeId || '', cameraId, coverageKey])}`;
  return {
    schema: 'voxel.w9-edit-operation/v1',
    op: COVERAGE_RETIRE_OP,
    idempotencyKey,
    target: { targetType: 'cameraCoverage', id: String(convergeId || cameraId) },
    args: {
      cameraId,
      convergeId: convergeId || null,
      coverageScopeId: scopeId,
      coverageKey,
      expectedAt: num(camera?.time),
      expectedEnd: (() => {
        const start = num(camera?.time);
        const duration = num(camera?.duration);
        return start !== null && duration !== null ? start + duration : null;
      })(),
      expectedCopyOf: camera?.copyOf ? String(camera.copyOf) : null,
      lane: num(camera?.lane),
    },
    reason: 'obsolete-coverage-cut',
    risk: 'safe',
    selected: true,
  };
}

// ── 自动编排入口 ──────────────────────────────────────────────────────────

function blockedPlan(code, convergeId, window, detail = {}) {
  // WP18-4：所选窗内没有对白是良性“不适用”，不能在 summary.blocked 中显示为红色阻断。
  const notApplicable = code === 'no-dialogue-cues';
  return {
    schema: W9_COVERAGE_PLAN_SCHEMA,
    ok: false,
    code,
    convergeId,
    groupWindow: window.start !== null ? { start: window.start, end: window.end, source: window.source } : null,
    operations: [],
    blocked: notApplicable ? [] : (detail.blocked || [{ code, ...detail }]),
    skipped: detail.skipped || [],
    warnings: detail.warnings || [],
    summary: {
      cuts: 0,
      reactions: 0,
      blocked: notApplicable ? 0 : 1,
      skipped: detail.summarySkipped ?? 0,
      retired: 0,
    },
  };
}

/**
 * coverage 自动编排：角色绑定 → shotPlan → 覆盖编译 → 过期切点对账。
 * 返回 { ok, code, plan, shotPlan, roleBinding, reconcile }；
 * plan.operations = 编译器操作 + 过期下线操作（顺序：先 upsert 后 retire）。
 */
export function buildCoverageAutoPlan(host, projection, options = {}) {
  const requestedConverge = options.convergeId || options.group || null;
  const availableConvergeIds = projectedConvergeIds(projection);
  let convergeId = requestedConverge;
  let convergeSelection = {
    source: requestedConverge ? 'explicit' : null,
    requested: requestedConverge || null,
    selected: requestedConverge || null,
    availableConvergeIds,
  };
  const window = resolveCoverageWindow(projection, { ...options, convergeId });
  if (!convergeId && availableConvergeIds.length === 1 && window.start === null) {
    // 与 schedule 的 resolveScheduleIntent 对齐：投影里只有一个 converge 组时可确定采用，多个不猜。
    convergeId = availableConvergeIds[0];
    convergeSelection = { ...convergeSelection, source: 'projection-single', selected: convergeId };
  } else if (!convergeId && availableConvergeIds.length > 1 && window.start === null) {
    const plan = blockedPlan('converge-id-required', null, window, {
      reason: 'multiple-converge-groups',
      availableConvergeIds,
      hint: '存在多个 converge 组：请显式传 convergeId / --group，不自动猜测。',
    });
    return {
      ok: false,
      code: 'converge-id-required',
      plan,
      shotPlan: null,
      roleBinding: null,
      reconcile: { eligible: false, reason: 'blocked-before-reconcile', obsoleteCameraIds: [], keptCameraIds: [], retireCount: 0 },
      convergeSelection: { ...convergeSelection, source: 'ambiguous', blocked: true, reason: 'multiple-converge-groups' },
      note: '存在多个 converge 组：coverage 不再静默采用第一个组，请显式指定 convergeId。',
    };
  }
  const binding = resolveCoverageRoleBinding(host, projection, { ...options, convergeId });
  const emptyReconcile = { eligible: false, reason: 'not-evaluated', obsoleteCameraIds: [], keptCameraIds: [], retireCount: 0 };

  let shotPlan = options.shotPlan || null;
  let shots = Array.isArray(options.shots) ? options.shots : null;
  let fullScope = false;

  if (!shotPlan && !shots) {
    // 先做镜头规划：它不依赖角色绑定。没有对白 cue 时直接报 no-dialogue-cues（不是绑定失败），
    // 避免“无对白”被误诊成“角色绑定不完整”。
    const cuesOption = Array.isArray(options.cues) ? options.cues : null;
    const shotInput = cuesOption ? { cues: cuesOption } : projection;
    shotPlan = buildDialogueShotPlan(shotInput, {
      convergeId,
      speakerMap: binding.ok ? (binding.speakerMap || options.speakerMap) : options.speakerMap,
      groupWindow: window.start !== null && window.end !== null ? { start: window.start, end: window.end } : undefined,
      minimumShotDuration: options.minimumShotDuration,
      mergeGap: options.mergeGap,
      templateLanes: options.templateLanes,
      capacityPolicy: options.capacityPolicy,
    });
    if (!shotPlan.ok) {
      const code = shotPlan.code || 'shot-plan-failed';
      const plan = blockedPlan(code, convergeId, window, {
        ...(code === 'no-dialogue-cues' ? { warnings: shotPlan.warnings || [] } : {}),
      });
      plan.warnings = [...(plan.warnings || []), ...(shotPlan.warnings || [])];
      return {
        ok: false,
        code,
        plan,
        shotPlan,
        roleBinding: binding,
        reconcile: emptyReconcile,
        convergeSelection,
        note: code === 'no-dialogue-cues' ? '组窗口内没有对白 cue：coverage 无操作可做（不是错误）。' : undefined,
      };
    }
    if (!binding.ok) {
      const plan = blockedPlan(binding.code || 'auto-role-binding-unresolved', convergeId, window, {
        reason: binding.reason || null,
        requiredInputs: binding.requiredInputs || null,
        candidates: binding.candidateSupportTrackIds || binding.candidates || null,
        candidateSupportTrackIds: binding.candidateSupportTrackIds || null,
        unmatchedSpeakers: binding.unmatchedSpeakers || null,
        speakers: binding.speakers || [],
        members: binding.members || [],
        ambiguous: binding.ambiguous || [],
      });
      return {
        ok: false,
        code: plan.code,
        plan,
        shotPlan,
        roleBinding: binding,
        reconcile: emptyReconcile,
        convergeSelection,
      };
    }
    shots = shotPlan.shots;
    fullScope = true;
  }

  const compileInput = {
    projection,
    shots,
    shotPlan,
    roleTracks: binding.ok ? binding.roleTracks : undefined,
    roleLanes: binding.ok ? binding.roleLanes : options.roleLanes,
    memberIds: options.memberIds || options.coverageScope?.memberIds,
    coverageScopeId: window.scopeId || options.coverageScope?.scopeId || null,
    speakerMaps: binding.ok ? binding.speakerMap : (options.speakerMap || host?.w8SpeakerMaps || undefined),
  };
  if (Array.isArray(options.cues)) compileInput.cues = options.cues;
  if (window.start !== null && window.end !== null) {
    compileInput.start = window.start;
    compileInput.end = window.end;
  }
  const plan = compileCoveragePlan(compileInput, {
    convergeId,
    start: window.start,
    end: window.end,
    reactionMinGap: options.reactionMinGap,
    includeReactions: options.includeReactions === true,
    skipExisting: options.skipExisting,
    speakerMap: binding.ok ? binding.speakerMap : options.speakerMap,
    coverageScopeId: window.scopeId || options.coverageScope?.scopeId || null,
  });

  if (!plan.ok) {
    return {
      ok: false,
      code: plan.code || 'coverage-binding-incomplete',
      plan: { ...plan, warnings: [...(plan.warnings || []), ...(binding.warnings || [])] },
      shotPlan,
      roleBinding: binding,
      reconcile: emptyReconcile,
      convergeSelection,
    };
  }

  let reconcile = emptyReconcile;
  let retireOps = [];
  const reconcileEnabled = options.reconcileObsolete === true
    || (options.reconcileObsolete !== false && fullScope === true);
  if (reconcileEnabled) {
    const scopeFilter = window.start !== null && window.end !== null
      ? { window: { start: window.start, end: window.end }, scopeId: window.scopeId || options.coverageScope?.scopeId || null }
      : null;
    const { obsolete, kept } = collectObsoleteCoverageCameras(host, convergeId, plan.operations, scopeFilter);
    retireOps = obsolete.map(camera => buildCoverageRetireOperation(camera, convergeId, scopeFilter));
    reconcile = {
      eligible: true,
      reason: null,
      obsoleteCameraIds: obsolete.map(camera => String(camera.id)),
      keptCameraIds: kept.map(camera => String(camera.id)),
      retireCount: retireOps.length,
    };
  } else {
    reconcile = {
      ...emptyReconcile,
      eligible: false,
      reason: options.reconcileObsolete === false ? 'disabled' : 'partial-scope-no-explicit-reconcile',
    };
  }

  const operations = [...(plan.operations || []), ...retireOps];
  const merged = {
    ...plan,
    autoPlanSchema: COVERAGE_AUTO_PLAN_SCHEMA,
    planSchema: W9_COVERAGE_PLAN_SCHEMA,
    roleBinding: {
      ok: binding.ok,
      source: binding.source || null,
      roleTracks: binding.roleTracks || null,
      roleLanes: binding.roleLanes || null,
      speakers: binding.speakers || [],
      members: binding.members || [],
    },
    operations,
    warnings: [...(plan.warnings || []), ...(binding.warnings || [])],
    summary: {
      ...plan.summary,
      cuts: (plan.operations || []).filter(op => op.op === 'coverage.cutOnTurn').length,
      reactions: (plan.operations || []).filter(op => op.op === 'coverage.insertReactionShot').length,
      retired: retireOps.length,
    },
    reconcile,
    convergeSelection,
  };

  return {
    ok: true,
    code: 'ready',
    plan: merged,
    shotPlan,
    roleBinding: binding,
    reconcile,
    convergeSelection,
    coverageScope: window.start !== null
      ? { scopeId: window.scopeId || null, start: window.start, end: window.end, source: window.source }
      : null,
  };
}

/**
 * 多对白窗 coverage 自动编排：逐窗调用单窗纯规划，再合并为同一个 coverage 批次。
 * 单个对白窗因角色不足等原因失败时，只隔离该窗，不回滚其他合法对白窗的切镜。
 */
export function buildCoverageMultiScopeAutoPlan(host, projection, options = {}) {
  const explicitScope = normalizeExplicitCoverageScope(options);
  let scopes = [];
  if (explicitScope) {
    scopes = [explicitScope];
  } else if (Array.isArray(options.coverageScopes) && options.coverageScopes.length) {
    scopes = options.coverageScopes.map((scope, index) => normalizeExplicitCoverageScope({
      coverageScope: { ...scope, index },
    })).filter(Boolean);
  } else if (options.autoDialogueScopes !== false) {
    const cues = collectDialogueCues(host, projection, options);
    const candidateMemberIds = asArray(options.memberIds).length
      ? options.memberIds
      : asArray(host?.tracks).map((track) => String(track?.id ?? track?.characterId ?? '')).filter(Boolean);
    scopes = resolveDialogueCoverageScopes(cues, {
      mergeGap: options.mergeGap,
      memberIds: candidateMemberIds,
    });
  }

  // 没有可识别对白窗时保留旧单入口行为，由它返回 no-dialogue-cues / converge-id-required。
  if (!scopes.length) {
    const single = buildCoverageAutoPlan(host, projection, options);
    return { ...single, coverageScopes: [], multiScope: false };
  }

  const operations = [];
  const warnings = [];
  const skippedScopes = [];
  const scopeResults = [];
  const seenKeys = new Set();
  const matchedScopeIds = new Set();
  const summary = { cuts: 0, reactions: 0, retired: 0, blocked: 0, skipped: 0 };
  const explicitScopeList = Array.isArray(options.coverageScopes) && options.coverageScopes.length > 0;

  for (const scope of scopes) {
    if (scope.scopeId) matchedScopeIds.add(String(scope.scopeId));
    const scopeOptions = {
      ...options,
      convergeId: options.convergeId || options.group || null,
      coverageScope: scope,
      coverageWindow: { start: scope.start, end: scope.end, scopeId: scope.scopeId },
      start: scope.start,
      end: scope.end,
      memberIds: scope.memberIds?.length ? scope.memberIds : options.memberIds,
    };
    const result = buildCoverageAutoPlan(host, projection, scopeOptions);
    scopeResults.push({
      scopeId: scope.scopeId,
      start: scope.start,
      end: scope.end,
      speakers: scope.speakers || [],
      ok: result.ok === true,
      code: result.code || result.plan?.code || null,
      operationCount: result.plan?.operations?.length || 0,
    });

    if (!result.ok) {
      skippedScopes.push({
        scopeId: scope.scopeId,
        start: scope.start,
        end: scope.end,
        code: result.code || result.plan?.code || 'coverage-scope-failed',
        blocked: result.plan?.blocked || [],
      });
      warnings.push(...(result.plan?.warnings || []));
      continue;
    }

    for (const op of result.plan?.operations || []) {
      const dedupeKey = op.idempotencyKey || stableText(op);
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      operations.push(op);
      if (op.op === 'coverage.cutOnTurn') summary.cuts += 1;
      if (op.op === 'coverage.insertReactionShot') summary.reactions += 1;
      if (op.op === COVERAGE_RETIRE_OP) summary.retired += 1;
    }
    warnings.push(...(result.plan?.warnings || []));
  }

  // WP19-7：跨 scope 重排（如字幕整体移位后 scopeId 变化）时，旧 scope 的 w9cov 镜头
  // 不再属于任何当前对白窗；按自动全量 scope 做一次过期对账，避免旧切点永久残留。
  // 显式给 coverageScopes/coverageScope 的子集规划不做全局清扫，避免误删未纳入本次规划的镜头。
  if (!explicitScope && !explicitScopeList && options.reconcileObsolete !== false) {
    const staleConvergeId = options.convergeId || options.group || null;
    const stale = collectObsoleteCoverageCameras(host, staleConvergeId, operations, null).obsolete
      .filter((camera) => {
        const cameraScopeId = String(
          camera?.w9CoverageScopeId || camera?.w9Coverage?.scopeId || '',
        );
        return Boolean(cameraScopeId) && !matchedScopeIds.has(cameraScopeId);
      });
    for (const camera of stale) {
      const cameraScopeId = String(camera.w9CoverageScopeId || camera.w9Coverage?.scopeId || '');
      const retireOp = buildCoverageRetireOperation(camera, staleConvergeId, {
        scopeId: cameraScopeId,
        window: null,
      });
      const dedupeKey = retireOp.idempotencyKey || stableText(retireOp);
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      operations.push(retireOp);
      summary.retired += 1;
    }
  }

  summary.skipped = skippedScopes.length;
  const anyReady = operations.length > 0 || scopes.every((_, index) => scopeResults[index]?.ok);
  const code = anyReady
    ? (skippedScopes.length ? 'partial-ready' : 'ready')
    : (skippedScopes[0]?.code || 'coverage-scopes-failed');

  const plan = {
    schema: W9_COVERAGE_PLAN_SCHEMA,
    ok: anyReady,
    code,
    convergeId: options.convergeId || options.group || null,
    groupWindow: null,
    coverageScopes: scopeResults,
    operations,
    blocked: anyReady ? [] : (skippedScopes[0]?.blocked || [{ code }]),
    skipped: skippedScopes,
    warnings: [...new Map(warnings.map((item) => [stableText(item), item])).values()],
    summary: {
      ...summary,
      // 部分窗因可选资料不足被跳过时，不把已产出的合法计划标成 blocked。
      blocked: anyReady ? 0 : (skippedScopes.length || 1),
    },
  };

  return {
    ok: anyReady,
    code,
    plan,
    scopeResults,
    coverageScopes: scopes,
    multiScope: true,
    shotPlan: null,
    roleBinding: null,
    reconcile: {
      eligible: true,
      reason: 'per-dialogue-scope',
      obsoleteCameraIds: operations.filter((op) => op.op === COVERAGE_RETIRE_OP).map((op) => op.args?.cameraId),
      keptCameraIds: [],
      retireCount: summary.retired,
    },
  };
}