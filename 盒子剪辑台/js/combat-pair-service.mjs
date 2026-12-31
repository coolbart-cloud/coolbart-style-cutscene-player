/**
 * combat-pair-service.mjs — W10 host 成对动作创建服务
 *
 * 这是 UI/CLI 与 combat-interaction 纯内核之间的薄应用层：
 * - 使用真实 CutPlayer.addNode() 创建两个动作节点；
 * - 按接触帧反推双方开始时间；
 * - 把 bridge/edge 状态挂到 host._w10Combat；
 * - 保存最小撤销快照。
 *
 * 第一版不自动改 node.position、不生成 walk path、不处理相机副本 ripple；
 * 空间补偿由后续播放态 warp/显式烘焙承担，避免创建动作时静默搬运用户时间线。
 */

import { getActionMeta } from './node-registry.js?v=202612292140';
import { resolveNodeCombatTiming, syncCombatEdgeTiming, syncCombatContacts, collectCombatOffsetsAtTime } from './combat-playback.mjs?v=202612292140';
import {
  engagementRoleOfAction,
  isEngagementActionEligible,
  resolvePairEngagement,
  checkCombatFeasibility,
  callPositionResolver,
  normalizeDistancePreset,
  normalizeDistanceKeys,
  distanceCurveWindow,
  resolveDistanceKeysForEdge,
  desiredDistanceAt,
  buildPairSpeedCurve,
  buildPairDualAxisCurve,
  normalizePairDirection,
  W10_PAIR_CURVE_MAX_WINDOW,
} from './w10-engagement-profile.mjs?v=202612292140';
// 【W10 实测修复 20261222】数据动作（thrust_step 等 BVH 动作）的播放时长真源是
// action-registry 的模块 duration；node-registry 里的 duration=5 是旧手写动作档，
// 对数据动作使用会把 ~1.4s 帧表在播放侧等比拉长（第80轮 A5 已在动作库落轨链路裁决，
// 见判据 manifest P-action-timing A5）。W10 新建节点必须与 addNode/ACTION_LIBRARY 同源。
import { getDuration as getClipDuration } from './actions/action-registry.js?v=202612292140';
import {
  W10_COMBAT_SCHEMA,
  normalizeCombatState,
  createCombatBridge,
  addAttackToBridge,
  alignedStartTimeToContact,
  buildCombatAlignmentPlan,
  contactTime,
  contactPhase,
  W10_FALLBACK_CONTACT_PHASE,
  moveNodeBetweenTracks,
  buildCombatEdgeBake,
  computeSecondaryMotionSample,
  resolveSecondarySpeedCap,
} from './combat-interaction.mjs?v=202612292140';
import { trackActorPositionAt, parseActionPath } from './defense-mobility.mjs?v=202612292140';
import { matchWeaponCardPreset } from './w10-pair-presets.mjs?v=202612292140';
import {
  W10_COMBAT_AGGREGATE,
  getCommandJournal,
  recordJournalEvent,
} from './durable-command-journal.mjs?v=202612292140';
import {
  captureW10EntityDelta,
  applyW10EntityDelta,
  checkW10EntityDelta,
} from './w10-command-delta.mjs?v=202612292140';

export const W10_PAIR_HISTORY_LIMIT = 50;

/** WP48：preflight 交接对齐诊断的接触容差（米），仅作读数判级，不改变求解器行为。 */
export const W10_HANDOFF_CONTACT_TOLERANCE = 0.12;

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function durationOf(type, override) {
  // 调用方/已存在节点的显式时长永远优先（对齐已有节点时传 node.duration）。
  const n = Number(override);
  if (Number.isFinite(n) && n > 0) return n;
  // 数据动作：与动作库卡片、addNode、action-runtime 同一 clip 时长真源。
  const clip = Number(getClipDuration(type));
  if (Number.isFinite(clip) && clip > 0) return clip;
  // 豁免的旧手写/道具动作（throw_light/parry_kick 等）clip 时长为 null，
  // 保留 node-registry 档与历史 2s 兜底，不扩大改动面。
  return Number(getActionMeta(type)?.duration) || 2;
}

/** 卡片拖放反推接触帧时，允许旧动作缺相位并记录通用中段兜底。 */
function alignmentPhase(role, meta, actionType, warnings) {
  const phase = contactPhase(role, meta);
  if (phase !== null) return phase;
  warnings.push({
    code: 'contact-phase-fallback',
    role,
    actionType: String(actionType || ''),
    phase: W10_FALLBACK_CONTACT_PHASE,
  });
  return W10_FALLBACK_CONTACT_PHASE;
}

/**
 * W11 WP08-A：节点当前绝对接触时间的唯一服务端口径。
 * 优先走播放策略感知派生（legacy/fill/hold-tail/loop）；派生缺相位/时长时
 * 才回退旧 contactTime，避免内核异常阻断建对/对齐命令。
 */
function contactAtForNode(node, role, meta) {
  if (!node) return null;
  try {
    const timing = resolveNodeCombatTiming(node, role);
    if (timing && Number.isFinite(Number(timing.contactAt))) {
      return Number(timing.contactAt);
    }
  } catch {
    // 派生内核异常时走下方旧公式兜底。
  }
  return contactTime({ ...node, __w10Role: role }, meta);
}

/**
 * W11 WP08-A：节点从自身 time=0 起的“接触窗偏移”。
 * 显式对齐反推开始时间时必须使用该偏移：hold-tail 的接触由 clip 自然时长决定，
 * 不再是 phase × windowDuration；旧公式仅在策略派生不可用时兜底。
 */
function contactOffsetForNode(node, role, meta) {
  if (!node) return null;
  try {
    const timingAtZero = resolveNodeCombatTiming({ ...node, time: 0 }, role);
    if (timingAtZero && Number.isFinite(Number(timingAtZero.contactAt))
      && Number(timingAtZero.contactAt) >= 0) {
      return Number(timingAtZero.contactAt);
    }
  } catch {
    // 落到旧口径。
  }
  const absolute = contactTime({ ...node, __w10Role: role }, meta);
  const start = Number(node.time);
  if (Number.isFinite(Number(absolute)) && Number.isFinite(start)) {
    return Math.max(0, Number(absolute) - start);
  }
  const phase = contactPhase(role, meta, { fallback: true }) ?? W10_FALLBACK_CONTACT_PHASE;
  const duration = Number(node.duration) || Number(meta?.duration) || 0;
  return phase * duration;
}

export function getCombatState(host) {
  if (!host) return normalizeCombatState();
  if (!host._w10Combat || host._w10Combat.schema !== W10_COMBAT_SCHEMA) {
    host._w10Combat = normalizeCombatState(host._w10Combat || {});
  }
  return host._w10Combat;
}

// 后审计修正：三个显式建边入口统一把顶层 options.defenseShare 合并进 metadata，
// 避免 only metadata.defenseShare 生效导致顶层传参被静默丢弃、防守偏移按默认 0 不推动守方。
function combatCreateMetadata(options = {}) {
  const base = options.metadata && typeof options.metadata === 'object' ? { ...options.metadata } : {};
  if (options.defenseShare !== undefined && options.defenseShare !== null) {
    const n = Number(options.defenseShare);
    if (Number.isFinite(n)) base.defenseShare = Math.max(0, Math.min(1, n));
  }
  return base;
}

function findNodeById(host, nodeId) {
  const id = String(nodeId);
  for (const track of host?.tracks || []) {
    const node = (track.nodes || []).find((item) => String(item.id) === id);
    if (node) return { track, node };
  }
  return null;
}

function snapshotCameraTrack(host) {
  return host?.cameraTrack ? clone(host.cameraTrack) : undefined;
}

/**
 * 找出 W10 端点迁移后会落到同一人物轴的二元 edge。
 * 多人场景由多条 edge 组成：防守方一对多迁移时，只要目标轴上还有任一攻击端点，就拒绝，
 * 避免把其中一条二元接触关系变成同轨关系；换到没有已锚定对手的第三/第四轴才允许。
 */
function findSameTrackCombatCounterparts(host, nodeId, targetTrackId) {
  const state = getCombatState(host);
  const id = String(nodeId);
  const target = String(targetTrackId);
  const conflicts = [];
  for (const edge of state.edges || []) {
    let otherNodeId = null;
    let role = null;
    if (String(edge.attackNodeId) === id) {
      otherNodeId = edge.defenseNodeId;
      role = 'defense';
    } else if (String(edge.defenseNodeId) === id) {
      otherNodeId = edge.attackNodeId;
      role = 'attack';
    }
    if (!otherNodeId) continue;
    const ref = findNodeById(host, otherNodeId);
    const otherTrackId = ref?.track ? String(ref.track.id) : null;
    if (otherTrackId === target) {
      conflicts.push({ edgeId: edge.id, otherNodeId, otherRole: role, trackId: target });
    }
  }
  return conflicts;
}

/**
 * 动作换轴后，跟随该动作的相机副本/挂载镜头主体也改到新轴。
 * 依赖边只保存稳定 node id，不保存 trackId，因此不需要重写；W9/coverage 应用出的相机副本
 * 同样落在 cameraTrack.nodes，按 copyOf/attachTo/sourceNodeId 命中。
 */
function syncCameraSubjectAfterTrackMove(host, nodeId, fromTrackId, toTrackId) {
  const cameraNodes = Array.isArray(host?.cameraTrack?.nodes) ? host.cameraTrack.nodes : [];
  const id = String(nodeId);
  const from = String(fromTrackId);
  const to = String(toTrackId);
  const updated = [];
  for (const cameraNode of cameraNodes) {
    const referencesAction = String(cameraNode.copyOf || '') === id
      || String(cameraNode.attachTo || '') === id
      || String(cameraNode.sourceNodeId || '') === id;
    if (!referencesAction) continue;
    if (cameraNode.subject != null && String(cameraNode.subject) === from) {
      cameraNode.subject = to;
      updated.push(String(cameraNode.id || cameraNode.copyOf || id));
    }
  }
  return updated;
}

function w10EventEntityIds(source = {}) {
  const delta = source.delta;
  const ids = [
    source.nodeId,
    source.attackNodeId,
    source.defenseNodeId,
    ...(Array.isArray(source.edgeIds) ? source.edgeIds : []),
    ...(delta?.actionNodes || []).map((op) => op.id),
    ...(delta?.cameraNodes || []).map((op) => op.id),
  ];
  return [...new Set(ids.filter((id) => id != null && id !== '').map(String))];
}

function recordW10Event(host, type, source = {}) {
  return recordJournalEvent(host, {
    aggregate: W10_COMBAT_AGGREGATE,
    type,
    kind: source.kind || null,
    recordId: source.journalId || source.id || null,
    edgeId: source.edgeId || null,
    edgeIds: Array.isArray(source.edgeIds) ? source.edgeIds : null,
    nodeId: source.nodeId || null,
    attackNodeId: source.attackNodeId || null,
    defenseNodeId: source.defenseNodeId || null,
    entityIds: w10EventEntityIds(source),
    ...(source.durable ? { durable: true } : {}),
  });
}

function pushHistory(host, entry) {
  if (!Array.isArray(host._w10PairHistory)) host._w10PairHistory = [];
  host._w10PairHistory.push(entry);
  if (host._w10PairHistory.length > W10_PAIR_HISTORY_LIMIT) host._w10PairHistory.shift();

  // W11 WP08-C3：内存完整快照继续服务当前页面 LIFO；可持久化日志只保存实体增量。
  if (entry.before && entry.after) {
    entry.delta = captureW10EntityDelta(entry.before, entry.after);
    const journal = getCommandJournal(host);
    const record = journal.append(W10_COMBAT_AGGREGATE, {
      kind: entry.kind,
      edgeId: entry.edgeId || null,
      edgeIds: Array.isArray(entry.edgeIds) ? entry.edgeIds : null,
      nodeId: entry.nodeId || null,
      attackNodeId: entry.attackNodeId || null,
      defenseNodeId: entry.defenseNodeId || null,
      delta: entry.delta,
    });
    entry.journalId = record.id;
    recordW10Event(host, 'commit', { ...entry, id: record.id });
  }
}

/**
 * 创建一对攻击/防守动作。
 *
 * options:
 * - attackTrackId / defenseTrackId
 * - attackType / defenseType
 * - contactAt：共同接触绝对时间；与 attackTime/defenseTime 二选一
 * - attackTime/defenseTime：显式开始时间，优先于接触对齐
 * - distance/profiles/metadata/label
 */
export function applyCombatPair(host, options = {}) {
  if (!host || typeof host.addNode !== 'function') {
    return { ok: false, code: 'cut-player-add-node-required' };
  }

  const attackTrackId = options.attackTrackId;
  const defenseTrackId = options.defenseTrackId;
  const attackType = options.attackType;
  const defenseType = options.defenseType;

  if (!attackTrackId || !defenseTrackId) return { ok: false, code: 'pair-tracks-required' };
  if (String(attackTrackId) === String(defenseTrackId)) return { ok: false, code: 'same-character-track' };
  if (!attackType || !defenseType) return { ok: false, code: 'pair-action-types-required' };

  const attackMeta = getActionMeta(attackType);
  const defenseMeta = getActionMeta(defenseType);
  // WP21-W10-1：角色由档案层判定（持械/徒手最小集）；thrown 允许进入但后续 warp 跳过。
  if (!attackMeta || !isEngagementActionEligible(attackType, 'attack', { meta: attackMeta })) {
    return { ok: false, code: 'attack-role-invalid', attackType };
  }
  if (!defenseMeta || !isEngagementActionEligible(defenseType, 'defense', { meta: defenseMeta })) {
    return { ok: false, code: 'defense-role-invalid', defenseType };
  }

  const attackDuration = durationOf(attackType, options.attackDuration);
  const defenseDuration = durationOf(defenseType, options.defenseDuration);

  let attackTime = Number(options.attackTime);
  let defenseTime = Number(options.defenseTime);
  const contactAt = Number(options.contactAt);
  const phaseWarnings = [];

  // 卡片拖放通常只给出被拖一端的开始时间；先由该端接触相位反推出共同接触帧，
  // 再把另一端对齐到同一时刻。显式 contactAt 仍拥有最高优先级。
  let resolvedContactAt = Number.isFinite(contactAt) ? contactAt : null;
  if (resolvedContactAt === null && Number.isFinite(attackTime)) {
    const phase = alignmentPhase('attack', attackMeta, attackType, phaseWarnings);
    resolvedContactAt = attackTime + phase * attackDuration;
  }
  if (resolvedContactAt === null && Number.isFinite(defenseTime)) {
    const phase = alignmentPhase('defense', defenseMeta, defenseType, phaseWarnings);
    resolvedContactAt = defenseTime + phase * defenseDuration;
  }

  if (!Number.isFinite(attackTime) && Number.isFinite(resolvedContactAt)) {
    alignmentPhase('attack', attackMeta, attackType, phaseWarnings);
    attackTime = alignedStartTimeToContact(
      { duration: attackDuration }, attackMeta, resolvedContactAt, 'attack', { fallback: true },
    );
  }
  if (!Number.isFinite(defenseTime) && Number.isFinite(resolvedContactAt)) {
    alignmentPhase('defense', defenseMeta, defenseType, phaseWarnings);
    defenseTime = alignedStartTimeToContact(
      { duration: defenseDuration }, defenseMeta, resolvedContactAt, 'defense', { fallback: true },
    );
  }
  if (!Number.isFinite(attackTime)) attackTime = 0;
  if (!Number.isFinite(defenseTime)) defenseTime = 0;

  const before = {
    tracks: clone(host.tracks || []),
    combat: clone(getCombatState(host)),
  };

  const attack = host.addNode(attackTrackId, {
    type: attackType,
    category: 'weapon_attack',
    duration: attackDuration,
    label: options.attackLabel || attackMeta.cn?.[0] || attackType,
    target: defenseTrackId,
  }, Math.max(0, attackTime));
  if (!attack) return { ok: false, code: 'attack-node-rejected' };

  const defense = host.addNode(defenseTrackId, {
    type: defenseType,
    category: 'weapon_defense',
    duration: defenseDuration,
    label: options.defenseLabel || defenseMeta.cn?.[0] || defenseType,
    target: attackTrackId,
  }, Math.max(0, defenseTime));

  if (!defense) {
    // addNode 已入轨的攻击节点不能留下半对；恢复快照。
    host.tracks = before.tracks;
    host._w10Combat = before.combat;
    return { ok: false, code: 'defense-node-rejected', rolledBack: true };
  }

  const bridgeResult = createCombatBridge({
    defense,
    attacks: [attack],
    attackMeta,
    defenseMeta,
    distance: options.distance,
    profiles: options.profiles,
    engagementMode: options.engagementMode,
    distancePreset: options.distancePreset,
    distanceKeys: options.distanceKeys,
    label: options.label,
    metadata: combatCreateMetadata(options),
  });

  if (!bridgeResult.ok) {
    host.tracks = before.tracks;
    host._w10Combat = before.combat;
    return { ok: false, code: 'combat-binding-invalid', errors: bridgeResult.errors, rolledBack: true };
  }

  let state = getCombatState(host);
  for (const edge of bridgeResult.edges) {
    state = addAttackToBridge(state, edge);
  }
  host._w10Combat = state;

  const alignmentPlan = buildCombatAlignmentPlan({
    edge: bridgeResult.edges[0],
    attack,
    defense,
    attackMeta,
    defenseMeta,
    profiles: options.profiles,
    weights: options.weights,
  });
  // 预检用 host 轨道实际 base 位置（内核 plan 没有 track 上下文；缺省位置不是真的 0 格）。
  let feasibility = alignmentPlan?.feasibility || null;
  try {
    const pre = preflightCombatEdge(host, bridgeResult.edges[0].id, {
      time: bridgeResult.edges[0].attackContactAt ?? bridgeResult.edges[0].defenseContactAt,
    });
    if (pre && 'status' in pre) {
      feasibility = pre;
      if (alignmentPlan && typeof alignmentPlan === 'object') alignmentPlan.feasibility = pre;
    }
  } catch { /* 保持 plan 内可行性作为兜底。 */ }

  const entry = {
    kind: 'w10-pair',
    attackNodeId: attack.id,
    defenseNodeId: defense.id,
    bridgeId: bridgeResult.bridge.id,
    edgeIds: bridgeResult.edges.map((e) => e.id),
    before,
    after: {
      tracks: clone(host.tracks || []),
      combat: clone(host._w10Combat),
    },
  };
  pushHistory(host, entry);

  return {
    ok: true,
    attack,
    defense,
    bridge: bridgeResult.bridge,
    edges: bridgeResult.edges,
    engagement: bridgeResult.edges[0] ? {
      mode: bridgeResult.edges[0].engagementMode || null,
      profileId: bridgeResult.edges[0].profileId || null,
      distance: bridgeResult.edges[0].distance,
    } : null,
    feasibility: feasibility || alignmentPlan?.feasibility || null,
    warnings: [...phaseWarnings, ...(bridgeResult.warnings || [])],
    alignmentPlan,
    undo() {
      return undoLastCombatPair(host);
    },
  };
}

/**
 * 向已有防守承接节点追加一个攻击节点，形成“一个防守 ← 多个攻击”的 bridge。
 * 不复制防守动作；攻击开始时间按防守动作当前接触相位对齐。
 */
export function applyCombatAttackToDefense(host, options = {}) {
  if (!host || typeof host.addNode !== 'function') {
    return { ok: false, code: 'cut-player-add-node-required' };
  }
  const attackTrackId = options.attackTrackId;
  const attackType = options.attackType;
  const defenseRef = findNodeById(host, options.defenseNodeId);
  if (!attackTrackId) return { ok: false, code: 'attack-track-required' };
  if (!attackType) return { ok: false, code: 'attack-type-required' };
  if (!defenseRef) return { ok: false, code: 'defense-node-not-found' };

  const defense = defenseRef.node;
  const defenseTrackId = defenseRef.track.id;
  if (String(attackTrackId) === String(defenseTrackId)) {
    return { ok: false, code: 'same-character-track' };
  }

  const attackMeta = getActionMeta(attackType);
  const defenseMeta = getActionMeta(defense.type);
  if (!attackMeta || !isEngagementActionEligible(attackType, 'attack', { meta: attackMeta })) {
    return { ok: false, code: 'attack-role-invalid', attackType };
  }
  if (!defenseMeta || !isEngagementActionEligible(defense.type, 'defense', { meta: defenseMeta })) {
    return { ok: false, code: 'defense-role-invalid', defenseType: defense.type };
  }

  const attackDuration = durationOf(attackType, options.attackDuration);
  const phaseWarnings = [];
  // W11 WP08-A：已有防守节点可能带 fill/hold-tail 策略，接触目标与播放派生同源。
  let defenseContactAt = contactAtForNode(defense, 'defense', defenseMeta);
  if (defenseContactAt === null && Number.isFinite(Number(defense.time))) {
    const defenseDuration = durationOf(defense.type, defense.duration);
    const phase = alignmentPhase('defense', defenseMeta, defense.type, phaseWarnings);
    defenseContactAt = Number(defense.time) + phase * defenseDuration;
  }
  const contactAt = Number.isFinite(Number(options.contactAt))
    ? Number(options.contactAt)
    : defenseContactAt;
  let attackTime = Number(options.attackTime);
  if (!Number.isFinite(attackTime) && Number.isFinite(contactAt)) {
    attackTime = alignedStartTimeToContact(
      { duration: attackDuration }, attackMeta, contactAt, 'attack', { fallback: true },
    );
  }
  if (!Number.isFinite(attackTime)) attackTime = Number(defense.time) || 0;

  const before = {
    tracks: clone(host.tracks || []),
    combat: clone(getCombatState(host)),
  };

  const attack = host.addNode(attackTrackId, {
    type: attackType,
    category: 'weapon_attack',
    duration: attackDuration,
    label: options.attackLabel || attackMeta.cn?.[0] || attackType,
    target: defenseTrackId,
  }, Math.max(0, attackTime));
  if (!attack) return { ok: false, code: 'attack-node-rejected' };

  const bridgeResult = createCombatBridge({
    defense,
    attacks: [attack],
    attackMeta,
    defenseMeta,
    distance: options.distance,
    profiles: options.profiles,
    engagementMode: options.engagementMode,
    distancePreset: options.distancePreset,
    distanceKeys: options.distanceKeys,
    metadata: combatCreateMetadata(options),
  });
  if (!bridgeResult.ok) {
    host.tracks = before.tracks;
    host._w10Combat = before.combat;
    return { ok: false, code: 'combat-binding-invalid', errors: bridgeResult.errors, rolledBack: true };
  }

  let state = getCombatState(host);
  for (const edge of bridgeResult.edges) state = addAttackToBridge(state, edge);
  host._w10Combat = state;

  const alignmentPlan = buildCombatAlignmentPlan({
    edge: bridgeResult.edges[0],
    attack,
    defense,
    attackMeta,
    defenseMeta,
    profiles: options.profiles,
  });
  let feasibility = alignmentPlan?.feasibility || null;
  try {
    const pre = preflightCombatEdge(host, bridgeResult.edges[0].id, {
      time: bridgeResult.edges[0].attackContactAt ?? bridgeResult.edges[0].defenseContactAt,
    });
    if (pre && 'status' in pre) {
      feasibility = pre;
      if (alignmentPlan && typeof alignmentPlan === 'object') alignmentPlan.feasibility = pre;
    }
  } catch { /* 保持 plan 内可行性作为兜底。 */ }

  pushHistory(host, {
    kind: 'w10-attack-append',
    attackNodeId: attack.id,
    defenseNodeId: defense.id,
    bridgeId: bridgeResult.bridge.id,
    edgeIds: bridgeResult.edges.map((e) => e.id),
    before,
    after: { tracks: clone(host.tracks || []), combat: clone(host._w10Combat) },
  });

  return {
    ok: true,
    attack,
    defense,
    bridge: bridgeResult.bridge,
    edges: bridgeResult.edges,
    engagement: bridgeResult.edges[0] ? {
      mode: bridgeResult.edges[0].engagementMode || null,
      profileId: bridgeResult.edges[0].profileId || null,
      distance: bridgeResult.edges[0].distance,
    } : null,
    feasibility: feasibility || alignmentPlan?.feasibility || null,
    warnings: [...phaseWarnings, ...(bridgeResult.warnings || [])],
    alignmentPlan,
    undo() { return undoLastCombatPair(host); },
  };
}

function findCombatEdge(host, edgeId) {
  const state = getCombatState(host);
  return state.edges.find((edge) => String(edge.id) === String(edgeId)) || null;
}

function validateNodeTimeMove(track, nodeId, nextTime) {
  const time = Number(nextTime);
  if (!Number.isFinite(time) || time < 0) return { ok: false, code: 'time-negative', time: nextTime };
  const duration = Number(track?.nodes?.find((n) => String(n.id) === String(nodeId))?.duration) || 0;
  const end = time + duration;
  const eps = 1e-4;
  for (const other of track?.nodes || []) {
    if (String(other.id) === String(nodeId)) continue;
    const otherStart = Number(other.time);
    const otherEnd = otherStart + (Number(other.duration) || 0);
    if (!Number.isFinite(otherStart) || !Number.isFinite(otherEnd)) continue;
    const overlaps = time < otherEnd - eps && end > otherStart + eps;
    if (overlaps) {
      return {
        ok: false,
        code: 'time-overlap',
        conflictNodeId: other.id,
        requestedTime: time,
      };
    }
  }
  return { ok: true, time };
}

function writeNodeTime(host, nodeRef, nextTime) {
  if (typeof host.setNodeTime === 'function') {
    const updated = host.setNodeTime(nodeRef.node.id, nextTime);
    if (!updated) return null;
    for (const track of host.tracks || []) {
      if (Array.isArray(track.nodes)) track.nodes.sort((a, b) => a.time - b.time);
    }
    return updated;
  }
  nodeRef.node.time = Math.round(nextTime * 1000) / 1000;
  nodeRef.track.nodes.sort((a, b) => a.time - b.time);
  return nodeRef.node;
}

/**
 * 显式把移动端接触帧对齐到静止端当前接触帧。
 *
 * role='attack'（默认）：移动攻击端对齐防守；role='defense'：移动防守端对齐攻击。
 * 这是用户保留手动摆放后可调用的事务；时长/时间编辑本身不自动调用本函数。
 */
/**
 * WP21-W10-4：把时间线上已经存在的攻击节点与防守节点绑定为 W10 关系（不新建动作节点）。
 * 复用 applyCombatPair 同一底座：createCombatBridge → addAttackToBridge → preflight → pushHistory（可撤销/带增量日志）。
 * 手动配对与旧 applyCombatPair 行为不变；本函数只服务上游 combatRelations 落成。
 */
/**
 * WP39-B1：宏重应用/工程重开后节点 type 可能已变（例如 feint_lash→wrist_flick 保留 nid），
 * W10 edge.metadata 里缓存的 attackType/defenseType 与 engagementMode 必须回到节点真身。
 * 只同步派生字段（不新建边、不改时间），返回改动列表供诊断。
 */
export function syncCombatEdgeNodeTypes(host) {
  if (!host) return [];
  const state = getCombatState(host);
  const changed = [];
  for (const edge of state.edges || []) {
    const aRef = findNodeById(host, edge.attackNodeId);
    const dRef = findNodeById(host, edge.defenseNodeId);
    if (!aRef || !dRef) continue;
    const attackType = aRef.node.type;
    const defenseType = dRef.node.type;
    const meta = edge.metadata && typeof edge.metadata === 'object' ? edge.metadata : (edge.metadata = {});
    const before = { attackType: meta.attackType ?? null, defenseType: meta.defenseType ?? null, engagementMode: edge.engagementMode ?? null };
    let edgeChanged = false;
    let clearedBake = false;
    const typesChanged = before.attackType !== attackType || before.defenseType !== defenseType;
    if (meta.attackType !== attackType) { meta.attackType = attackType; edgeChanged = true; }
    if (meta.defenseType !== defenseType) { meta.defenseType = defenseType; edgeChanged = true; }
    if (typesChanged) {
      try {
        // 后审计修正：不能把旧 edge.engagementMode 当 options.engagementMode 传入（那是强制覆盖参数），
        // 否则防守从 roll_out 改成 sword_parry 后 engagementMode 仍卡在 evade_weapon。
        const pair = resolvePairEngagement(attackType, defenseType, { metadata: meta });
        if (pair && pair.ok && pair.mode && edge.engagementMode !== pair.mode) {
          edge.engagementMode = pair.mode;
          edgeChanged = true;
        }
      } catch { /* 档案解析失败保留旧 engagementMode；collectCombatOffsetsAtTime 对 !pair.ok 已不再施加偏移 */ }
      syncCombatEdgeTiming(edge, aRef.node, dRef.node);
      // 旧烘焙曲线按旧类型/接触相位生成，类型变化后必须作废，播放/预检回到实时同源求解。
      if (edge.bake) { edge.bake = null; clearedBake = true; }
    }
    if (edgeChanged || clearedBake) {
      // 每条边最多一条诊断，避免上层“同步 N 条”把同一条边的清 bake 与改类型重复计数。
      changed.push({
        edgeId: edge.id,
        from: before,
        to: { attackType, defenseType, engagementMode: edge.engagementMode ?? null },
        ...(clearedBake ? { clearedBake: true } : {}),
      });
    }
  }
  return changed;
}

export function bindCombatNodes(host, options = {}) {
  if (!host || !Array.isArray(host.tracks)) return { ok: false, code: 'cut-player-tracks-required' };
  const attackRef = findNodeById(host, options.attackNodeId);
  const defenseRef = findNodeById(host, options.defenseNodeId);
  if (!attackRef || !defenseRef) {
    return { ok: false, code: 'combat-node-not-found', attackNodeId: options.attackNodeId ?? null, defenseNodeId: options.defenseNodeId ?? null };
  }
  const attack = attackRef.node;
  const defense = defenseRef.node;
  const attackTrackId = attackRef.track.id;
  const defenseTrackId = defenseRef.track.id;
  if (String(attackTrackId) === String(defenseTrackId)) return { ok: false, code: 'same-character-track' };
  const attackType = attack.type;
  const defenseType = defense.type;
  const attackMeta = getActionMeta(attackType);
  const defenseMeta = getActionMeta(defenseType);
  if (!attackMeta || !isEngagementActionEligible(attackType, 'attack', { meta: attackMeta })) {
    return { ok: false, code: 'attack-role-invalid', attackType };
  }
  if (!defenseMeta || !isEngagementActionEligible(defenseType, 'defense', { meta: defenseMeta })) {
    return { ok: false, code: 'defense-role-invalid', defenseType };
  }
  const stateBefore = getCombatState(host);
  const existing = (stateBefore.edges || []).find((e) => String(e.attackNodeId) === String(attack.id) && String(e.defenseNodeId) === String(defense.id));
  if (existing) {
    // WP39-B2：已有边不再直接 return——显式关系更新（defenseShare / distanceKeys / 距离档案 / metadata）
    //   是新提案的有效载荷，不能被 alreadyBound 吞掉；只有真的没有字段变化才保持纯幂等返回。
    const beforeUpdate = { tracks: clone(host.tracks || []), combat: clone(stateBefore) };
    const changedFields = [];
    const prevMeta = existing.metadata && typeof existing.metadata === 'object' ? existing.metadata : {};
    const nextMeta = { ...prevMeta };
    if (nextMeta.attackType !== attackType) { nextMeta.attackType = attackType; changedFields.push('metadata.attackType'); }
    if (nextMeta.defenseType !== defenseType) { nextMeta.defenseType = defenseType; changedFields.push('metadata.defenseType'); }
    // 后审计修正：同时接受顶层 options.defenseShare 与 options.metadata.defenseShare（此前只认后者会静默忽略）。
    const metaPatch = { ...(options.metadata && typeof options.metadata === 'object' ? options.metadata : {}) };
    if (options.defenseShare !== undefined) metaPatch.defenseShare = options.defenseShare;
    if (Object.keys(metaPatch).length) {
      for (const [key, rawValue] of Object.entries(metaPatch)) {
        if (rawValue === undefined) continue;
        let value = rawValue;
        if (key === 'defenseShare') {
          const n = Number(rawValue);
          if (!Number.isFinite(n)) continue;
          value = Math.max(0, Math.min(1, n));
        } else if (rawValue !== null && typeof rawValue === 'object') {
          value = clone(rawValue);
        }
        if (JSON.stringify(prevMeta[key] ?? null) !== JSON.stringify(value ?? null)) {
          nextMeta[key] = value;
          changedFields.push(`metadata.${key}`);
        }
      }
    }
    const requestDistance = Number(options.distance);
    if (Number.isFinite(requestDistance) && requestDistance > 0 && Number(existing.distance) !== requestDistance) {
      existing.distance = requestDistance;
      changedFields.push('distance');
    }
    if (Array.isArray(options.distanceKeys)) {
      const nextKeys = normalizeDistanceKeys(options.distanceKeys);
      if (nextKeys.length && JSON.stringify(normalizeDistanceKeys(existing.distanceKeys)) !== JSON.stringify(nextKeys)) {
        existing.distanceKeys = nextKeys;
        // 后审计修正：显式多键曲线替换后必须清掉旧速度曲线元数据，否则 readCombatPairCurve 仍按旧速度曲线读、UI/CLI 显示与播放不一致。
        if (nextMeta.w10PairCurve) delete nextMeta.w10PairCurve;
        changedFields.push('distanceKeys');
      }
    }
    const requestedPreset = options.distancePreset ? normalizeDistancePreset(options.distancePreset) : null;
    if (requestedPreset) {
      if (existing.distancePreset !== requestedPreset) {
        existing.distancePreset = requestedPreset;
        changedFields.push('distancePreset');
      }
      // 显式请求某个 preset 且未同时给新 keys 时，清掉覆盖 preset 的旧显式 keys（即使 preset id 未变但旧 keys 压着 'single' 时也要生效）。
      if (!Array.isArray(options.distanceKeys) && Array.isArray(existing.distanceKeys) && existing.distanceKeys.length) {
        delete existing.distanceKeys;
        changedFields.push('distanceKeys-cleared-for-preset');
      }
    }
    if (!changedFields.length) {
      return { ok: true, alreadyBound: true, bridge: (stateBefore.bridges || []).find((b) => b.id === existing.bridgeId) || null, edge: existing, edges: [existing], warnings: [] };
    }
    existing.metadata = nextMeta;
    // 显式距离曲线/分担比更新后，旧烘焙派生数据失效；播放与预检回到实时同源求解。
    if (existing.bake) {
      existing.bake = null;
      changedFields.push('bake-cleared');
    }
    syncCombatEdgeTiming(existing, attack, defense);
    host._w10Combat = stateBefore;
    pushHistory(host, {
      kind: 'w10-relation-update',
      attackNodeId: attack.id,
      defenseNodeId: defense.id,
      bridgeId: existing.bridgeId,
      edgeIds: [existing.id],
      changedFields,
      before: beforeUpdate,
      after: { tracks: clone(host.tracks || []), combat: clone(host._w10Combat) },
    });
    if (typeof host.invalidatePlaybackCache === 'function') host.invalidatePlaybackCache();
    return {
      ok: true,
      alreadyBound: true,
      updated: true,
      changedFields,
      bridge: (getCombatState(host).bridges || []).find((b) => b.id === existing.bridgeId) || null,
      edge: existing,
      edges: [existing],
      warnings: [],
    };
  }

  const before = { tracks: clone(host.tracks || []), combat: clone(getCombatState(host)) };
  const bridgeResult = createCombatBridge({
    defense,
    attacks: [attack],
    attackMeta,
    defenseMeta,
    distance: options.distance,
    profiles: options.profiles,
    engagementMode: options.engagementMode,
    // 后审计修正：createCombatBridge 对 undefined 原样透传；新建边显式落默认 'single'（与 autoPair 的
    // options.distancePreset || 'single' 一致），而 alreadyBound 未指定 preset 时保留旧边已有 preset。
    distancePreset: options.distancePreset ? normalizeDistancePreset(options.distancePreset) : 'single',
    distanceKeys: options.distanceKeys,
    label: options.label,
    metadata: combatCreateMetadata(options),
  });
  if (!bridgeResult.ok) {
    host.tracks = before.tracks;
    host._w10Combat = before.combat;
    return { ok: false, code: 'combat-binding-invalid', errors: bridgeResult.errors, rolledBack: true };
  }
  let state = getCombatState(host);
  for (const edge of bridgeResult.edges) state = addAttackToBridge(state, edge);
  host._w10Combat = state;

  const edge = bridgeResult.edges[0] || null;
  let feasibility = null;
  try {
    const pre = preflightCombatEdge(host, edge.id, {
      time: edge.attackContactAt ?? edge.defenseContactAt,
      // 真实播放器：默认用回放同源采样器读取接触时刻的 base 位置（已含 walk 走位）；
      // 无 characterMgr 的 headless 宿主采样器返回 null，回落 static 并由调用方按需传 resolver。
      useReplaySampler: options.useReplaySampler !== false,
      positionResolver: options.positionResolver,
    });
    if (pre && 'status' in pre) feasibility = pre;
  } catch { /* 可行性兜底留空，绑定本身仍有效 */ }

  pushHistory(host, {
    kind: 'w10-relation-bind',
    attackNodeId: attack.id,
    defenseNodeId: defense.id,
    bridgeId: bridgeResult.bridge.id,
    edgeIds: bridgeResult.edges.map((e) => e.id),
    before,
    after: { tracks: clone(host.tracks || []), combat: clone(host._w10Combat) },
  });
  if (typeof host.invalidatePlaybackCache === 'function') host.invalidatePlaybackCache();
  return {
    ok: true,
    alreadyBound: false,
    attack,
    defense,
    bridge: bridgeResult.bridge,
    edge,
    edges: bridgeResult.edges,
    engagement: edge ? { mode: edge.engagementMode || null, profileId: edge.profileId || null, distance: edge.distance } : null,
    feasibility,
    warnings: bridgeResult.warnings || [],
    undo() { return undoLastCombatPair(host); },
  };
}

export function alignCombatEdgeContact(host, edgeId, options = {}) {
  if (!host) return { ok: false, code: 'host-required' };
  const edge = findCombatEdge(host, edgeId);
  if (!edge) return { ok: false, code: 'w10-edge-not-found', edgeId };

  const movingRole = options.role === 'defense' ? 'defense' : 'attack';
  if (movingRole !== 'attack' && movingRole !== 'defense') {
    return { ok: false, code: 'unsupported-align-role', role: movingRole };
  }
  const stationaryRole = movingRole === 'attack' ? 'defense' : 'attack';

  const movingRef = movingRole === 'attack'
    ? findNodeById(host, edge.attackNodeId)
    : findNodeById(host, edge.defenseNodeId);
  const stationaryRef = stationaryRole === 'attack'
    ? findNodeById(host, edge.attackNodeId)
    : findNodeById(host, edge.defenseNodeId);
  if (!movingRef || !stationaryRef) return { ok: false, code: 'w10-endpoint-not-found' };

  const movingMeta = getActionMeta(movingRef.node.type);
  const stationaryMeta = getActionMeta(stationaryRef.node.type);
  // W11 WP08-A：静止端目标与移动端反推偏移都使用播放策略感知口径，
  // 不能再用 φ×windowDuration：hold-tail 的接触由 clip 自然时长决定。
  const targetContactAt = contactAtForNode(stationaryRef.node, stationaryRole, stationaryMeta);
  if (targetContactAt === null || !Number.isFinite(Number(targetContactAt))) {
    return { ok: false, code: 'target-contact-unresolved', targetRole: stationaryRole };
  }

  const movingContactOffset = contactOffsetForNode(movingRef.node, movingRole, movingMeta);
  if (!Number.isFinite(Number(movingContactOffset))) {
    return { ok: false, code: 'moving-contact-unresolved', role: movingRole };
  }
  const nextTime = Number((Number(targetContactAt) - Number(movingContactOffset)).toFixed(4));
  const validation = validateNodeTimeMove(movingRef.track, movingRef.node.id, nextTime);
  if (!validation.ok) return { ...validation, role: movingRole };

  const before = {
    tracks: clone(host.tracks || []),
    combat: clone(getCombatState(host)),
    cameraTrack: snapshotCameraTrack(host),
  };
  const previousTime = Number(movingRef.node.time);
  const updated = writeNodeTime(host, movingRef, validation.time);
  if (!updated) {
    host.tracks = before.tracks;
    host._w10Combat = before.combat;
    if (before.cameraTrack !== undefined) host.cameraTrack = before.cameraTrack;
    return { ok: false, code: 'node-time-rejected', role: movingRole };
  }

  // W11 WP-04：换轴/改时后与播放采样共用当前派生口径（含 playback 策略），
  // 旧 contactTime 仅在注册表元数据缺失导致派生失败时兜底。
  const attackTiming = movingRole === 'attack'
    ? resolveNodeCombatTiming(updated, 'attack')
    : resolveNodeCombatTiming(stationaryRef.node, 'attack');
  const defenseTiming = movingRole === 'defense'
    ? resolveNodeCombatTiming(updated, 'defense')
    : resolveNodeCombatTiming(stationaryRef.node, 'defense');
  const attackContactAt = attackTiming?.contactAt
    ?? contactAtForNode(
      movingRole === 'attack' ? updated : stationaryRef.node,
      'attack',
      movingRole === 'attack' ? movingMeta : stationaryMeta,
    );
  const defenseContactAt = defenseTiming?.contactAt
    ?? contactAtForNode(
      movingRole === 'defense' ? updated : stationaryRef.node,
      'defense',
      movingRole === 'defense' ? movingMeta : stationaryMeta,
    );
  edge.attackContactAt = attackContactAt;
  edge.defenseContactAt = defenseContactAt;
  const hadBake = Boolean(edge.bake);
  if (hadBake) edge.bake = null;

  pushHistory(host, {
    kind: movingRole === 'defense' ? 'w10-contact-align-defense' : 'w10-contact-align',
    edgeId: edge.id,
    role: movingRole,
    nodeId: updated.id,
    previousTime,
    nextTime: updated.time,
    before,
    after: {
      tracks: clone(host.tracks || []),
      combat: clone(host._w10Combat),
      cameraTrack: snapshotCameraTrack(host),
    },
  });
  if (typeof host.invalidatePlaybackCache === 'function') host.invalidatePlaybackCache();

  return {
    ok: true,
    role: movingRole,
    edge,
    node: updated,
    movingNodeId: updated.id,
    previousTime,
    nextTime: updated.time,
    targetContactAt,
    invalidatedBake: hadBake,
    undo() { return undoLastCombatPair(host); },
  };
}

/**
 * 把一条 edge 当前的水平接触求解采样为 edge.bake 曲线。
 * 烘焙只写 W10 sidecar 派生数据，不改原始节点 position/path，也不生成 walk 动作。
 */
export function bakeCombatEdgeOffsets(host, edgeId, options = {}) {
  if (!host) return { ok: false, code: 'host-required' };
  const edge = findCombatEdge(host, edgeId);
  if (!edge) return { ok: false, code: 'w10-edge-not-found', edgeId };

  const attackRef = findNodeById(host, edge.attackNodeId);
  const defenseRef = findNodeById(host, edge.defenseNodeId);
  if (!attackRef || !defenseRef) return { ok: false, code: 'w10-endpoint-not-found' };

  // 烘焙指纹和曲线必须使用当前播放策略推导出的接触/冻结窗。
  // 否则 bake 完成后的统一 invalidatePlaybackCache → syncCombatContacts 会刷新 edge 接触字段，
  // 使刚写入的 bake 立即 fingerprint-mismatch（WP12-D）。
  syncCombatEdgeTiming(edge, attackRef.node, defenseRef.node);

  let sampler = null;
  let positionResolver = options.positionResolver;
  if (!positionResolver && typeof host.createW10ReplayPositionSampler === 'function') {
    sampler = host.createW10ReplayPositionSampler();
    positionResolver = sampler?.resolver || null;
  }
  // WP37-03 修复：离线/headless/CLI 无实时采样器时，烘焙必须与播放态 positionFor 同源，
  // 按轨道节点（含 walk / 闪避 path）推算基线站位；否则攻击/防守基线都落到 [0,0,0]，
  // 求解器判定 coincident → 烘出一条全零曲线，实时有偏移而烘焙播放无偏移。
  if (!positionResolver) {
    positionResolver = ({ role, time }) => {
      const ref = role === 'attack' ? attackRef : defenseRef;
      const tr = ref?.track || null;
      const spawn = Array.isArray(tr?.position)
        ? tr.position
        : (Array.isArray(ref?.node?.position) ? ref.node.position : null);
      const at = Number(time);
      if (tr && Array.isArray(tr.nodes) && tr.nodes.length && spawn && Number.isFinite(at)) {
        const p = trackActorPositionAt({ spawn, nodes: tr.nodes, atTime: at });
        if (Array.isArray(p)) return { x: Number(p[0]) || 0, y: Number(p[1]) || 0, z: Number(p[2]) || 0 };
      }
      const fallback = ref?.node?.position || tr?.position || [0, 0, 0];
      if (Array.isArray(fallback)) return { x: Number(fallback[0]) || 0, y: Number(fallback[1]) || 0, z: Number(fallback[2]) || 0 };
      return { x: Number(fallback.x) || 0, y: Number(fallback.y) || 0, z: Number(fallback.z) || 0 };
    };
  }
  let result;
  try {
    const defenseHasPath = Boolean(parseActionPath(defenseRef.node?.path));
    const rawDefenseShare = Number(edge.metadata?.defenseShare);
    const defenseShare = defenseHasPath || !Number.isFinite(rawDefenseShare)
      ? 0
      : Math.max(0, Math.min(1, rawDefenseShare));
    result = buildCombatEdgeBake({
      edge,
      attack: attackRef.node,
      defense: defenseRef.node,
      attackTrackId: attackRef.track.id,
      defenseTrackId: defenseRef.track.id,
      weights: options.weights,
      defenseShare,
      warpIn: options.warpIn,
      warpOut: options.warpOut,
      sampleHz: options.sampleHz,
      positionResolver,
    });
  } finally {
    try { sampler?.restore?.(); } catch { /* 采样恢复失败不覆盖烘焙结果。 */ }
  }
  if (!result.ok) return result;

  const before = {
    tracks: clone(host.tracks || []),
    combat: clone(getCombatState(host)),
    cameraTrack: snapshotCameraTrack(host),
  };
  edge.bake = result.bake;

  pushHistory(host, {
    kind: 'w10-offset-bake',
    edgeId: edge.id,
    before,
    after: {
      tracks: clone(host.tracks || []),
      combat: clone(host._w10Combat),
      cameraTrack: snapshotCameraTrack(host),
    },
  });
  if (typeof host.invalidatePlaybackCache === 'function') host.invalidatePlaybackCache();

  return {
    ok: true,
    edge,
    bake: result.bake,
    engagement: result.engagement || null,
    diagnostics: result.diagnostics || null,
    warnings: result.warnings || [],
    undo() { return undoLastCombatPair(host); },
  };
}

function basePositionOf(ref) {
  const raw = ref?.node?.position ?? ref?.track?.position ?? null;
  if (Array.isArray(raw)) {
    return { x: Number(raw[0]) || 0, y: Number(raw[1]) || 0, z: Number(raw[2]) || 0 };
  }
  if (raw && typeof raw === 'object') {
    return { x: Number(raw.x) || 0, y: Number(raw.y) || 0, z: Number(raw.z) || 0 };
  }
  return { x: 0, y: 0, z: 0 };
}

/**
 * WP33：预检的静态位置插值——轨道上有 path 的位移节点（walk/移动防守）按探针时刻采样真实站位；
 * 无任何 path 时严格等于原 basePositionOf（保持 W21W10R-09 的 static 口径不变）。
 */
function positionAtFromTrack(ref, t) {
  const base = basePositionOf(ref);
  const nodes = Array.isArray(ref?.track?.nodes) ? ref.track.nodes : [];
  const hasPath = nodes.some((n) => n && (Array.isArray(n.path) || (typeof n.path === 'string' && n.path.includes(';'))));
  if (!hasPath || !Number.isFinite(Number(t))) return base;
  const pos = trackActorPositionAt({ spawn: [base.x, base.y, base.z], nodes, atTime: Number(t) });
  return Array.isArray(pos) && pos.length >= 3 ? { x: Number(pos[0]), y: Number(pos[1]), z: Number(pos[2]) } : base;
}

/**
 * 接触预检：读取 edge 两端当前 base 位置，判断是否在有效距离/允许修正内。
 * 不修改时间线；options.positionResolver 可传回放同源采样器（W10-2 接入），缺省记为 static。
 */
export function preflightCombatEdge(host, edgeId, options = {}) {
  if (!host) return { ok: false, code: 'host-required' };
  const edge = findCombatEdge(host, edgeId);
  if (!edge) return { ok: false, code: 'w10-edge-not-found', edgeId };
  const attackRef = findNodeById(host, edge.attackNodeId);
  const defenseRef = findNodeById(host, edge.defenseNodeId);
  if (!attackRef || !defenseRef) return { ok: false, code: 'w10-endpoint-not-found' };
  const time = Number.isFinite(Number(options.time))
    ? Number(options.time)
    : Number(edge.attackContactAt ?? edge.defenseContactAt ?? 0);
  let sampler = null;
  let positionResolver = options.positionResolver;
  if (!positionResolver && options.useReplaySampler === true
    && typeof host.createW10ReplayPositionSampler === 'function') {
    sampler = host.createW10ReplayPositionSampler();
    positionResolver = sampler?.resolver || null;
  }
  const positionBasis = typeof positionResolver === 'function'
    ? (sampler ? 'replay' : 'resolver')
    : (([attackRef, defenseRef].some((r) => (r?.track?.nodes || []).some((n) => n && (Array.isArray(n.path) || (typeof n.path === 'string' && n.path.includes(';')))))) ? 'track-path' : 'static');
  const resolveAt = (role, ref, atT) => {
    if (typeof positionResolver === 'function') {
      const resolved = callPositionResolver(positionResolver, {
        role, trackId: ref.track.id, node: ref.node, time: atT,
      });
      if (resolved) return resolved;
    }
    return positionAtFromTrack(ref, atT);
  };
  const resolve = (role, ref) => resolveAt(role, ref, time);
  let attackPosition;
  let defensePosition;
  try {
    try {
      attackPosition = resolve('attack', attackRef);
      defensePosition = resolve('defense', defenseRef);
    } catch (error) {
      throw error;
    }
    const feasibility = checkCombatFeasibility({
      attackType: attackRef.node.type,
      defenseType: defenseRef.node.type,
      edge,
      attackPosition,
      defensePosition,
      positionBasis,
      overrides: options.overrides,
    });
    // WP33/WP37 + WP39-C 后审计修正：二次修正预览直接读取播放态唯一真源 collectCombatOffsetsAtTime 的输出，
    // 不再在预检里另跑一份未套 release / 未走 evade path 分支的近似求解器（实测另跑近似公式在 400 个
    // 采样点最大偏差达 0.468m、dt=-0.8 时 desiredDistance 读数偏差 1.05m）。
    // 把 positionResolver 也指向同一 resolveAt，确保 base 位置与播放偏移叠加的是同一组坐标。
    let secondary = null;
    let handoff = null;
    if (feasibility.status !== 'unsupported' && attackPosition && defensePosition) {
      const attackStart = Number(attackRef.node.time);
      const defenseStart = Number(defenseRef.node.time);
      const t0 = Math.max(Number.isFinite(attackStart) ? attackStart : 0, Number.isFinite(defenseStart) ? defenseStart : 0);
      const intent = feasibility.mode === 'evade_weapon' ? 'evade' : 'clash';
      const contactAtForCurve = Number(edge.defenseContactAt ?? edge.attackContactAt ?? time);
      const defenseHasPath = Boolean(parseActionPath(defenseRef.node?.path));
      const rawDefenseShare = Number(edge.metadata?.defenseShare);
      const defenseShare = defenseHasPath || !Number.isFinite(rawDefenseShare)
        ? 0
        : Math.max(0, Math.min(1, rawDefenseShare));
      const baseDesired = Number.isFinite(Number(edge.distance)) && Number(edge.distance) > 0
        ? Number(edge.distance)
        : feasibility.desiredDistance;
      const refByNode = (ctx) => (String(ctx?.node?.id || '') === String(defenseRef.node.id) ? defenseRef : attackRef);
      const pfResolver = (ctx) => resolveAt(ctx?.role === 'defense' ? 'defense' : 'attack', refByNode(ctx), Number(ctx?.time ?? time));
      const offs = collectCombatOffsetsAtTime(host, time, {
        positionResolver: pfResolver,
        ...(options.useBaked !== undefined ? { useBaked: options.useBaked } : {}),
      });
      const oA = offs.get(String(attackRef.track.id)) || { x: 0, z: 0 };
      const oD = offs.get(String(defenseRef.track.id)) || { x: 0, z: 0 };
      const ox = Number(oA.x) || 0, oz = Number(oA.z) || 0;
      const dx = Number(oD.x) || 0, dz = Number(oD.z) || 0;
      const curveDesired = Number(desiredDistanceAt(edge, time, {
        contactAt: contactAtForCurve,
        baseDistance: baseDesired,
        fallbackDistance: feasibility.desiredDistance,
      }) ?? baseDesired);
      const dPos = defensePosition, aPos = attackPosition;
      const predDist = Math.hypot((Number(aPos.x) + ox) - (Number(dPos.x) + dx), (Number(aPos.z) + oz) - (Number(dPos.z) + dz));
      const active = Math.hypot(ox, oz) > 1e-5 || Math.hypot(dx, dz) > 1e-5;
      secondary = {
        time,
        t0,
        active,
        intent,
        mode: feasibility.mode || null,
        attackerOffset: { x: Number(ox.toFixed(4)), z: Number(oz.toFixed(4)) },
        defenseOffset: { x: Number(dx.toFixed(4)), z: Number(dz.toFixed(4)) },
        defenseShare,
        appliedCorrection: Number(Math.hypot(ox, oz).toFixed(4)),
        desiredDistance: Number(curveDesired.toFixed(4)),
        baseDistance: feasibility.baseDistance,
        predictedDistance: Number(predDist.toFixed(4)),
        outcome: active ? 'adjusted' : (time <= t0 + 1e-6 ? 'pre-start' : 'no-offset'),
        withinRangeAfter: predDist <= Number(feasibility.range?.max || 3.0) + 0.05,
        speedCap: Number(resolveSecondarySpeedCap(edge, attackRef.node)) || null,
        source: 'collectCombatOffsetsAtTime',
        ...(oA.arbitrated || oD.arbitrated ? { arbitrated: true } : {}),
      };
      // WP48：交接对齐读数——把“武器到底交上没交上”从曲线参数直观看成接触残差：
      //   predictedDistance 已叠加真实播放态 collectCombatOffsetsAtTime 的根偏移；
      //   contactResidual = 预计距离 - 交接目标距离（正=还差多少米没交上，负=多近了多少米）；
      //   curveTrackingResidual = 预计距离 - 曲线目标距离（衡量根偏移是否跟得上曲线速度/包络）。
      const contactResidual = predDist - baseDesired;
      const curveResidual = predDist - curveDesired;
      const inContactBand = Math.abs(contactResidual) <= W10_HANDOFF_CONTACT_TOLERANCE
        && predDist <= Number(feasibility.range?.max || 3) + 0.05
        && predDist >= Number(feasibility.range?.min || 0) - 0.05;
      const state = inContactBand ? 'aligned' : (contactResidual > 0 ? 'short-of-contact' : 'overlapping');
      handoff = {
        probeTime: Number(time.toFixed(4)),
        contactAt: Number(contactAtForCurve.toFixed(4)),
        atContact: options.time === undefined || Math.abs(time - contactAtForCurve) <= 1e-4,
        contactTargetDistance: Number(baseDesired.toFixed(4)),
        baseDistance: Number(feasibility.baseDistance.toFixed(4)),
        predictedDistance: Number(predDist.toFixed(4)),
        contactResidual: Number(contactResidual.toFixed(4)),
        curveTrackingResidual: Number(curveResidual.toFixed(4)),
        rangeMargin: Number(Math.min(predDist - Number(feasibility.range?.min || 0), Number(feasibility.range?.max || 3) - predDist).toFixed(4)),
        contactTolerance: W10_HANDOFF_CONTACT_TOLERANCE,
        withinRangeAfter: secondary.withinRangeAfter,
        state,
        message: inContactBand
          ? `交接贴合：接触残差 ${contactResidual.toFixed(3)}m（容差 ±${W10_HANDOFF_CONTACT_TOLERANCE}m 内）`
          : (contactResidual > 0
            ? `武器尚未交接：还相差 ${contactResidual.toFixed(2)}m（预计 ${predDist.toFixed(2)}m > 目标 ${baseDesired.toFixed(2)}m），可加大相近速度/包络峰值或调整分担`
            : `距离偏近重叠：比目标近 ${Math.abs(contactResidual).toFixed(2)}m（预计 ${predDist.toFixed(2)}m < 目标 ${baseDesired.toFixed(2)}m），可减小相近量或提高防守分担`),
      };
    }
    const cardPreset = matchWeaponCardPreset(attackRef.node.type, defenseRef.node.type);
    const advisories = (!cardPreset.match)
      ? [{
        code: 'weapon-pair-outside-card-preset',
        attackType: attackRef.node.type,
        defenseType: defenseRef.node.type,
        recommendedDefenses: cardPreset.recommendedDefenses || [],
        message: `${attackRef.node.type} → ${defenseRef.node.type} 不在卡片预设推荐组合内（几何预检 status 仅代表距离/资格可行性，不代表卡片配对预设）`,
      }]
      : [];
    return {
      ...feasibility,
      ok: feasibility.ok,
      edgeId: edge.id,
      probeTime: time,
      samplerSeeks: sampler?.seekCount ?? 0,
      secondary,
      handoff,
      cardPreset,
      advisories,
    };
  } finally {
    try { sampler?.restore?.(); } catch { /* 采样恢复不影响预检结果。 */ }
  }
}

/** 清除显式烘焙曲线，恢复为播放时实时求解；原始动作数据不受影响。 */
export function clearCombatEdgeBake(host, edgeId) {
  if (!host) return { ok: false, code: 'host-required' };
  const edge = findCombatEdge(host, edgeId);
  if (!edge) return { ok: false, code: 'w10-edge-not-found', edgeId };
  if (!edge.bake) return { ok: true, changed: false, edge };

  const before = {
    tracks: clone(host.tracks || []),
    combat: clone(getCombatState(host)),
    cameraTrack: snapshotCameraTrack(host),
  };
  delete edge.bake;
  pushHistory(host, {
    kind: 'w10-offset-bake-clear',
    edgeId: edge.id,
    before,
    after: {
      tracks: clone(host.tracks || []),
      combat: clone(host._w10Combat),
      cameraTrack: snapshotCameraTrack(host),
    },
  });
  if (typeof host.invalidatePlaybackCache === 'function') host.invalidatePlaybackCache();
  return { ok: true, changed: true, edge, undo() { return undoLastCombatPair(host); } };
}

/**
 * WP21-W10-3：修改一条 edge 的动态距离预设（single/hold/recoil），或同时写入显式按键曲线。
 * 变更清掉旧烘焙并走 W10 既有快照历史/撤销，不新建第二套距离状态。
 */
export function setCombatEdgeDistancePreset(host, edgeId, preset, options = {}) {
  if (!host) return { ok: false, code: 'host-required' };
  const edge = findCombatEdge(host, edgeId);
  if (!edge) return { ok: false, code: 'w10-edge-not-found', edgeId };
  const rawPreset = preset == null || preset === '' ? 'single' : preset;
  const nextPreset = normalizeDistancePreset(rawPreset);
  if (!nextPreset) {
    return { ok: false, code: 'w10-distance-preset-invalid', preset, allowed: ['single', 'hold', 'recoil'] };
  }
  const nextKeys = options.distanceKeys !== undefined
    ? normalizeDistanceKeys(options.distanceKeys)
    : normalizeDistanceKeys(edge.distanceKeys);
  if (edge.distancePreset === nextPreset
    && JSON.stringify(normalizeDistanceKeys(edge.distanceKeys)) === JSON.stringify(nextKeys)) {
    return { ok: true, changed: false, edge, distancePreset: nextPreset };
  }

  const before = {
    tracks: clone(host.tracks || []),
    combat: clone(getCombatState(host)),
    cameraTrack: snapshotCameraTrack(host),
  };
  edge.distancePreset = nextPreset;
  if (nextKeys.length) edge.distanceKeys = nextKeys;
  else delete edge.distanceKeys;
  // 距离曲线变了，旧烘焙曲线与旧指纹不再代表同一几何；删除后由实时求解/重烘焙接管。
  if (edge.bake) delete edge.bake;
  const base = Number(edge.distance);
  const window = distanceCurveWindow(edge, {
    baseDistance: Number.isFinite(base) ? base : undefined,
  });
  pushHistory(host, {
    kind: 'w10-distance-preset',
    edgeId: edge.id,
    distancePreset: nextPreset,
    distanceKeyCount: nextKeys.length,
    before,
    after: {
      tracks: clone(host.tracks || []),
      combat: clone(host._w10Combat),
      cameraTrack: snapshotCameraTrack(host),
    },
  });
  if (typeof host.invalidatePlaybackCache === 'function') host.invalidatePlaybackCache();
  return {
    ok: true,
    changed: true,
    edge,
    distancePreset: nextPreset,
    distanceKeys: nextKeys,
    window,
    undo() { return undoLastCombatPair(host); },
  };
}

function roundTime3(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function roundTime4(value) {
  return Math.round(Number(value) * 10000) / 10000;
}

function refreshW10ContactsAfterTimeWrite(host) {
  if (!host) return;
  if (typeof host._syncW10Contacts === 'function') {
    try { host._syncW10Contacts(); return; } catch { /* 落到直接同步。 */ }
  }
  if (host._w10Combat) {
    try { syncCombatContacts(host); } catch { /* 派生失败由播放端惰性重算。 */ }
  }
}

function validateNodeTimeMoveIgnoring(track, nodeId, nextTime, ignoreNodeIds = null) {
  const time = Number(nextTime);
  if (!Number.isFinite(time) || time < 0) return { ok: false, code: 'time-negative', time: nextTime };
  const duration = Number(track?.nodes?.find((n) => String(n.id) === String(nodeId))?.duration) || 0;
  const end = time + duration;
  const eps = 1e-4;
  for (const other of track?.nodes || []) {
    const otherId = String(other.id);
    if (otherId === String(nodeId)) continue;
    if (ignoreNodeIds && ignoreNodeIds.has(otherId)) continue;
    const otherStart = Number(other.time);
    const otherEnd = otherStart + (Number(other.duration) || 0);
    if (!Number.isFinite(otherStart) || !Number.isFinite(otherEnd)) continue;
    const overlaps = time < otherEnd - eps && end > otherStart + eps;
    if (overlaps) {
      return { ok: false, code: 'time-overlap', conflictNodeId: other.id, requestedTime: time };
    }
  }
  return { ok: true, time };
}

/** WP25：沿 W10 边找同一绑定组件（一对多/共享承接时整组同动，避免只移一端重新错位）。 */
export function collectCombatPairComponent(host, startNodeId) {
  const state = getCombatState(host);
  const ids = new Set([String(startNodeId)]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of state.edges || []) {
      const a = String(edge.attackNodeId || '');
      const d = String(edge.defenseNodeId || '');
      if (!a || !d) continue;
      if (ids.has(a) && !ids.has(d)) { ids.add(d); changed = true; }
      if (ids.has(d) && !ids.has(a)) { ids.add(a); changed = true; }
    }
  }
  return [...ids];
}

/**
 * WP25 时间锁：横向拖动一个已配对动作时，同一 W10 绑定组件按同一时间差整体移动，
 * 保持接触帧差与动作间相对时序。只做时间平移；历史由调用方（时间线手势）统一记录。
 */
export function setCombatNodeTimeWithPairFollow(host, nodeId, nextTime, options = {}) {
  if (!host) return { ok: false, code: 'host-required' };
  const primaryRef = findNodeById(host, nodeId);
  if (!primaryRef) return { ok: false, code: 'node-not-found', nodeId };
  const target = Number(nextTime);
  if (!Number.isFinite(target) || target < 0) return { ok: false, code: 'time-negative', time: nextTime, nodeId };
  const requested = roundTime3(target);
  const oldPrimaryTime = roundTime3(Number(primaryRef.node.time) || 0);
  const delta = roundTime3(requested - oldPrimaryTime);
  if (Math.abs(delta) < 1e-6) {
    return { ok: true, changed: false, delta: 0, nodeId: String(nodeId), movedNodeIds: [], nextTime: oldPrimaryTime };
  }

  const componentIds = collectCombatPairComponent(host, nodeId);
  const ignoreIds = new Set(componentIds.map(String));
  const refs = new Map();
  for (const id of componentIds) {
    const ref = findNodeById(host, id);
    if (!ref) return { ok: false, code: 'w10-endpoint-not-found', nodeId: id };
    refs.set(String(id), ref);
  }
  const targets = {};
  for (const id of componentIds) {
    const key = String(id);
    const ref = refs.get(key);
    targets[key] = key === String(nodeId) ? requested : roundTime3((Number(ref.node.time) || 0) + delta);
  }
  for (const id of componentIds) {
    const key = String(id);
    const validation = validateNodeTimeMoveIgnoring(refs.get(key).track, key, targets[key], ignoreIds);
    if (!validation.ok) {
      return {
        ...validation,
        ok: false,
        code: validation.code || 'w10-pair-time-conflict',
        nodeId: key,
        primaryNodeId: String(nodeId),
        delta,
        targetTimes: targets,
      };
    }
  }

  const beforeTimes = {};
  for (const id of componentIds) beforeTimes[String(id)] = Number(refs.get(String(id)).node.time) || 0;
  const writeOne = typeof options.writeNode === 'function'
    ? options.writeNode
    : (id, time) => {
      if (typeof host.setNodeTime === 'function') return host.setNodeTime(id, time, { followPairs: false });
      const ref = findNodeById(host, id);
      if (!ref) return null;
      ref.node.time = roundTime3(time);
      if (Array.isArray(ref.track.nodes)) ref.track.nodes.sort((a, b) => Number(a.time) - Number(b.time));
      return ref.node;
    };

  const written = [];
  for (const id of componentIds) {
    const key = String(id);
    if (Math.abs(Number(targets[key]) - Number(beforeTimes[key])) < 1e-6) continue;
    const result = writeOne(key, targets[key]);
    if (!result) {
      for (const doneId of written.reverse()) writeOne(doneId, beforeTimes[doneId]);
      refreshW10ContactsAfterTimeWrite(host);
      return { ok: false, code: 'node-time-rejected', nodeId: key, primaryNodeId: String(nodeId), delta };
    }
    written.push(key);
  }
  refreshW10ContactsAfterTimeWrite(host);
  return {
    ok: true,
    changed: true,
    delta,
    nodeId: String(nodeId),
    primaryNodeId: String(nodeId),
    primaryPreviousTime: oldPrimaryTime,
    nextTime: targets[String(nodeId)],
    componentNodeIds: componentIds.map(String),
    movedNodeIds: written,
    beforeTimes,
    afterTimes: targets,
  };
}

/**
 * WP25 时间锁：改已配对动作时长会改变它的接触偏移；对端按接触差自动跟随，
 * 保持双方接触帧仍落在同一绝对时间。失败则整组回滚并返回可读错误码。
 */
export function setCombatNodeDurationWithPairFollow(host, nodeId, nextDuration, options = {}) {
  if (!host) return { ok: false, code: 'host-required' };
  const primaryRef = findNodeById(host, nodeId);
  if (!primaryRef) return { ok: false, code: 'node-not-found', nodeId };
  const nextDur = Number(nextDuration);
  if (!Number.isFinite(nextDur) || nextDur <= 0) return { ok: false, code: 'node-duration-invalid', nodeId, duration: nextDuration };
  const rounded = roundTime3(nextDur);
  const oldDur = Number(primaryRef.node.duration) || 0;
  if (Math.abs(rounded - oldDur) < 1e-6) {
    return { ok: true, changed: false, nodeId: String(nodeId), duration: rounded, movedNodeIds: [] };
  }
  const writeDuration = typeof options.writeDuration === 'function'
    ? options.writeDuration
    : (id, dur) => {
      if (typeof host.setNodeDuration === 'function') return host.setNodeDuration(id, dur, { followPairs: false });
      const ref = findNodeById(host, id);
      if (!ref) return null;
      ref.node.duration = roundTime3(dur);
      return ref.node;
    };
  const writeNode = typeof options.writeNode === 'function'
    ? options.writeNode
    : (id, time) => {
      if (typeof host.setNodeTime === 'function') return host.setNodeTime(id, time, { followPairs: false });
      const ref = findNodeById(host, id);
      if (!ref) return null;
      ref.node.time = roundTime3(time);
      if (Array.isArray(ref.track.nodes)) ref.track.nodes.sort((a, b) => Number(a.time) - Number(b.time));
      return ref.node;
    };

  const state = getCombatState(host);
  const related = (state.edges || []).filter((edge) => (
    String(edge.attackNodeId) === String(nodeId) || String(edge.defenseNodeId) === String(nodeId)
  ));
  const roles = new Set();
  for (const edge of related) {
    if (String(edge.attackNodeId) === String(nodeId)) roles.add('attack');
    else roles.add('defense');
  }
  const role = roles.size === 1 ? [...roles][0] : null;
  if (!related.length || !role) {
    const written = writeDuration(nodeId, rounded);
    if (!written) return { ok: false, code: 'node-duration-rejected', nodeId };
    refreshW10ContactsAfterTimeWrite(host);
    return { ok: true, changed: true, nodeId: String(nodeId), duration: rounded, contactDelta: 0, movedNodeIds: [] };
  }

  const oldContactRaw = resolveNodeCombatTiming({ ...primaryRef.node }, role)?.contactAt;
  const oldContact = Number(oldContactRaw);
  const written = writeDuration(nodeId, rounded);
  if (!written) return { ok: false, code: 'node-duration-rejected', nodeId };
  const freshPrimary = findNodeById(host, nodeId)?.node || primaryRef.node;
  const newContactRaw = resolveNodeCombatTiming({ ...freshPrimary }, role)?.contactAt;
  const newContact = Number(newContactRaw);
  const contactDelta = Number.isFinite(oldContact) && Number.isFinite(newContact)
    ? roundTime4(newContact - oldContact)
    : 0;

  if (Math.abs(contactDelta) < 1e-4) {
    refreshW10ContactsAfterTimeWrite(host);
    return { ok: true, changed: true, nodeId: String(nodeId), duration: rounded, contactDelta: 0, movedNodeIds: [] };
  }

  const fullComponent = collectCombatPairComponent(host, nodeId).map(String);
  const ignoreIds = new Set(fullComponent);
  const partnerIds = fullComponent.filter((id) => id !== String(nodeId));
  const beforeTimes = {};
  const targets = {};
  for (const id of partnerIds) {
    const ref = findNodeById(host, id);
    if (!ref) {
      writeDuration(nodeId, oldDur);
      refreshW10ContactsAfterTimeWrite(host);
      return { ok: false, code: 'w10-endpoint-not-found', nodeId: id };
    }
    beforeTimes[id] = Number(ref.node.time) || 0;
    targets[id] = roundTime3(beforeTimes[id] + contactDelta);
  }
  for (const id of partnerIds) {
    const ref = findNodeById(host, id);
    const validation = validateNodeTimeMoveIgnoring(ref.track, id, targets[id], ignoreIds);
    if (!validation.ok) {
      writeDuration(nodeId, oldDur);
      refreshW10ContactsAfterTimeWrite(host);
      return {
        ...validation,
        ok: false,
        code: validation.code || 'w10-pair-time-conflict',
        nodeId: id,
        durationNodeId: String(nodeId),
        contactDelta,
      };
    }
  }
  const writtenPartners = [];
  for (const id of partnerIds) {
    const result = writeNode(id, targets[id]);
    if (!result) {
      for (const doneId of writtenPartners.reverse()) writeNode(doneId, beforeTimes[doneId]);
      writeDuration(nodeId, oldDur);
      refreshW10ContactsAfterTimeWrite(host);
      return { ok: false, code: 'node-time-rejected', nodeId: id, durationNodeId: String(nodeId) };
    }
    writtenPartners.push(id);
  }
  refreshW10ContactsAfterTimeWrite(host);
  return {
    ok: true,
    changed: true,
    nodeId: String(nodeId),
    duration: rounded,
    previousDuration: oldDur,
    contactDelta,
    componentNodeIds: fullComponent,
    movedNodeIds: [String(nodeId), ...writtenPartners],
    partnerTimeShift: contactDelta,
  };
}

function pairCurveTimeRange(host, edgeId) {
  const edge = findCombatEdge(host, edgeId);
  if (!edge) return null;
  const attackRef = findNodeById(host, edge.attackNodeId);
  const defenseRef = findNodeById(host, edge.defenseNodeId);
  if (!attackRef || !defenseRef) return null;
  const aStart = Number(attackRef.node.time) || 0;
  const dStart = Number(defenseRef.node.time) || 0;
  const aEnd = aStart + (Number(attackRef.node.duration) || 0);
  const dEnd = dStart + (Number(defenseRef.node.duration) || 0);
  let start = Math.max(aStart, dStart);
  let end = Math.min(aEnd, dEnd);
  const contactAt = Number(edge.defenseContactAt ?? edge.attackContactAt ?? ((start + end) / 2));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < 0.05) {
    start = Math.max(0, contactAt - 0.35);
    end = contactAt + 0.45;
  }
  return {
    start: Number(start.toFixed(3)),
    end: Number(end.toFixed(3)),
    contactAt: Number(Number(contactAt).toFixed(4)),
  };
}

function pairCurveAvailableWindows(attackNode, defenseNode, contactAt, options = {}) {
  const aStart = Number(attackNode?.time) || 0;
  const dStart = Number(defenseNode?.time) || 0;
  const aEnd = aStart + (Number(attackNode?.duration) || 0);
  const dEnd = dStart + (Number(defenseNode?.duration) || 0);
  const overlapStart = Math.max(aStart, dStart);
  const overlapEnd = Math.min(aEnd, dEnd);
  const requestedMax = Number(options.maxWindow);
  const maxWindow = Number.isFinite(requestedMax) && requestedMax > 0
    ? requestedMax
    : W10_PAIR_CURVE_MAX_WINDOW;
  const before = Math.max(0, Math.min(maxWindow, Number(contactAt) - overlapStart));
  const after = Math.max(0, Math.min(maxWindow, overlapEnd - Number(contactAt)));
  return {
    before: Number(before.toFixed(4)),
    after: Number(after.toFixed(4)),
    maxWindow,
    overlapStart: Number(overlapStart.toFixed(3)),
    overlapEnd: Number(overlapEnd.toFixed(3)),
  };
}

/** WP25：读取当前配对的极简速度曲线状态（基于 distanceKeys + metadata.w10PairCurve，不另建状态）。 */
export function readCombatPairCurve(host, edgeId) {
  const edge = findCombatEdge(host, edgeId);
  if (!edge) return { ok: false, code: 'w10-edge-not-found', edgeId };
  const baseRaw = Number(edge.distance);
  const baseDistance = Number.isFinite(baseRaw) ? baseRaw : null;
  const resolved = resolveDistanceKeysForEdge(edge, { baseDistance: baseDistance ?? undefined });
  const keys = resolved.keys || [];
  const active = keys.length > 0;
  const metaCurve = edge.metadata && typeof edge.metadata === 'object' ? edge.metadata.w10PairCurve : null;
  const metaDirection = normalizePairDirection(metaCurve?.direction)
    || (metaCurve?.direction === 'both' ? 'approach+separate' : null);
  let direction = metaDirection || 'approach';
  if (!metaDirection && active) {
    const base = baseDistance ?? 0;
    const hasApproach = keys.some((k) => k.dt < -1e-6 && Number(k.distance) > base + 1e-6);
    const hasSeparate = keys.some((k) => k.dt > 1e-6 && Number(k.distance) > base + 1e-6);
    direction = hasApproach && hasSeparate ? 'approach+separate' : (hasSeparate ? 'separate' : 'approach');
  }
  const metaSpeed = Number(metaCurve?.speed);
  const speed = active && Number.isFinite(metaSpeed) ? Math.max(0, metaSpeed) : 0;
  let peakDelta = 0;
  if (active && baseDistance !== null) {
    peakDelta = Math.max(0, ...keys.map((k) => Number(k.distance) - baseDistance));
  }
  const curveWindow = distanceCurveWindow(edge, { baseDistance: baseDistance ?? undefined });
  // WP43-4/WP45：从显式键反推双轴速度（负 dt 键取最大拉开值、正 dt 键取最大拉开值，兼容四键包络），
  // 供诊断/面板读回两轴并存状态。
  const axes = { approach: { active: false, speed: 0, before: 0 }, separate: { active: false, speed: 0, after: 0 } };
  if (active && baseDistance !== null) {
    const negKeys = keys.filter((k) => k.dt < -1e-6);
    const neg = negKeys.reduce((best, k) => (!best || k.distance > best.distance ? k : best), null);
    const negSpan = negKeys.reduce((m, k) => Math.max(m, Math.abs(k.dt)), 0);
    const pos = keys.filter((k) => k.dt > 1e-6).reduce((best, k) => (!best || k.distance > best.distance ? k : best), null);
    if (neg && neg.distance > baseDistance + 1e-6 && negSpan > 1e-6) {
      // 平均速度口径：负窗最大拉开量 / 整段负窗长度（四键包络的峰在窗中，峰值斜率更高，这里仍报平均速度）。
      axes.approach = { active: true, speed: Number(((neg.distance - baseDistance) / negSpan).toFixed(4)), before: Number(negSpan.toFixed(4)) };
    }
    if (pos && pos.distance > baseDistance + 1e-6) {
      const afterSpan = Math.abs(pos.dt);
      axes.separate = { active: true, speed: Number(((pos.distance - baseDistance) / afterSpan).toFixed(4)), after: Number(afterSpan.toFixed(4)) };
    }
  }
  return {
    ok: true,
    edgeId: edge.id,
    axes,
    active,
    legacy: active && !metaCurve,
    custom: active || (normalizeDistancePreset(edge.distancePreset) || 'single') !== 'single',
    direction,
    speed,
    peakDelta: Number(peakDelta.toFixed(4)),
    before: metaCurve && Number.isFinite(Number(metaCurve.before)) ? Number(metaCurve.before) : curveWindow.before,
    after: metaCurve && Number.isFinite(Number(metaCurve.after)) ? Number(metaCurve.after) : curveWindow.after,
    keys,
    baseDistance,
    distancePreset: normalizeDistancePreset(edge.distancePreset) || 'single',
  };
}

/**
 * WP25：设置一条配对的“相近/相离 + 平均速度”曲线。
 * 复用现有 distanceKeys：相近生成接触前线性收拢键，相离生成接触后线性拉开键；
 * 速度 0 表示回到固定接触距离（不写 keys），方向仍可保存在 metadata 供 UI 记住。
 * WP37-04：evade_weapon 同样允许写距离曲线（移动防守追距/放距）；supportsContactLock:false 只表示
 * 不把双方焊成中心接触，不再作为拒绝曲线的理由。
 */
export function setCombatEdgeSpeedCurve(host, edgeId, options = {}) {
  if (!host) return { ok: false, code: 'host-required' };
  const edge = findCombatEdge(host, edgeId);
  if (!edge) return { ok: false, code: 'w10-edge-not-found', edgeId };
  const attackRef = findNodeById(host, edge.attackNodeId);
  const defenseRef = findNodeById(host, edge.defenseNodeId);
  if (!attackRef || !defenseRef) return { ok: false, code: 'w10-endpoint-not-found' };
  syncCombatEdgeTiming(edge, attackRef.node, defenseRef.node);
  const pair = resolvePairEngagement(attackRef.node.type, defenseRef.node.type, { engagementMode: edge.engagementMode, metadata: edge.metadata });
  const pairModeInfo = resolvePairEngagement(attackRef.node.type, defenseRef.node.type, {
    engagementMode: edge.engagementMode,
    metadata: edge.metadata,
  });
  const pairMode = pairModeInfo.ok ? pairModeInfo.mode : 'melee_weapon';
  if (pair.ok && (!pair.supportsRootWarp || pair.mode === 'thrown')) {
    return { ok: false, code: 'w10-thrown-no-root-warp', edgeId };
  }
  const baseDistance = Number(edge.distance);
  if (!Number.isFinite(baseDistance) || baseDistance <= 0) {
    return { ok: false, code: 'w10-curve-base-invalid', edgeId, distance: edge.distance };
  }
  const contactAt = Number(edge.defenseContactAt ?? edge.attackContactAt ?? 0);
  const direction = normalizePairDirection(options.direction) || 'approach';
  const rawSpeed = Number(options.speed);
  const speed = Number.isFinite(rawSpeed) ? Math.max(0, rawSpeed) : 0;
  const available = pairCurveAvailableWindows(attackRef.node, defenseRef.node, contactAt, options);
  let before = options.before != null ? Number(options.before) : available.before;
  let after = options.after != null ? Number(options.after) : available.after;
  if (!Number.isFinite(before)) before = available.before;
  if (!Number.isFinite(after)) after = available.after;
  // WP26-E：平均速度曲线默认吃满动作重叠窗，但峰值不得越过该档案有效距离上限
  // （例如近战 1.6→maxRange 3.0，1.0m/s 最多铺 1.4s 的曲线窗）。
  if (speed > 1e-6 && pair.ok && Number.isFinite(Number(pair.maxRange))) {
    const maxDelta = Math.max(0, Number(pair.maxRange) - baseDistance);
    const capWindow = maxDelta / speed;
    if (direction === 'approach') before = Math.min(before, capWindow);
    else after = Math.min(after, capWindow);
  }
  const built = buildPairSpeedCurve({
    baseDistance,
    direction,
    speed,
    before,
    after,
  });
  if (!built.ok) {
    return {
      ...built,
      edgeId,
      contactAt,
      available,
      message: built.code === 'w10-curve-window-empty'
        ? (direction === 'approach' ? '接触前没有足够动作窗口建立相近曲线。' : '接触后没有足够动作窗口建立相离曲线。')
        : '当前配对没有有效基础距离。',
    };
  }

  const nextKeys = built.keys;
  const nextPreset = 'single';
  const nextCurveMeta = (built.active || direction === 'separate')
    ? { direction, speed: built.speed, before: built.before, after: built.after }
    : null;
  const currentPreset = normalizeDistancePreset(edge.distancePreset) || 'single';
  const currentKeys = normalizeDistanceKeys(edge.distanceKeys);
  const currentCurveMeta = edge.metadata && typeof edge.metadata === 'object'
    ? (edge.metadata.w10PairCurve || null)
    : null;
  if (currentPreset === nextPreset
    && JSON.stringify(currentKeys) === JSON.stringify(nextKeys)
    && JSON.stringify(currentCurveMeta) === JSON.stringify(nextCurveMeta)) {
    return {
      ok: true,
      changed: false,
      edgeId: edge.id,
      edge,
      direction,
      speed: built.speed,
      active: built.active,
      peakDelta: built.peakDelta,
      keys: nextKeys,
      window: { before: built.before, after: built.after },
      available,
      contactAt,
      mode: pairMode,
      supportsContactLock: pair.ok ? pair.supportsContactLock !== false : true,
    };
  }

  const beforeSnapshot = {
    tracks: clone(host.tracks || []),
    combat: clone(getCombatState(host)),
    cameraTrack: snapshotCameraTrack(host),
  };
  const nextMetadata = { ...(edge.metadata && typeof edge.metadata === 'object' ? edge.metadata : {}) };
  if (nextCurveMeta) nextMetadata.w10PairCurve = nextCurveMeta;
  else delete nextMetadata.w10PairCurve;
  edge.metadata = nextMetadata;
  edge.distancePreset = nextPreset;
  if (nextKeys.length) edge.distanceKeys = nextKeys;
  else delete edge.distanceKeys;
  if (edge.bake) delete edge.bake;
  if (options.keepMemory !== true && host._w10CurveMemory && typeof host._w10CurveMemory.delete === 'function') {
    host._w10CurveMemory.delete(String(edge.id));
  }
  pushHistory(host, {
    kind: 'w10-pair-speed-curve',
    edgeId: edge.id,
    direction,
    speed: built.speed,
    windowBefore: built.before,
    windowAfter: built.after,
    before: beforeSnapshot,
    after: {
      tracks: clone(host.tracks || []),
      combat: clone(host._w10Combat),
      cameraTrack: snapshotCameraTrack(host),
    },
  });
  if (typeof host.invalidatePlaybackCache === 'function') host.invalidatePlaybackCache();
  return {
    ok: true,
    changed: true,
    edgeId: edge.id,
    edge,
    direction,
    speed: built.speed,
    active: built.active,
    peakDelta: built.peakDelta,
    keys: nextKeys,
    window: { before: built.before, after: built.after },
    available,
    contactAt,
    mode: pairMode,
    supportsContactLock: pair.ok ? pair.supportsContactLock !== false : true,
  };
}

/**
 * WP43-4：一次写入“相近 + 相离”双轴速度曲线（两条调节轴共存，不再互相覆盖）。
 * options: { approachSpeed, separateSpeed, before?, after? }
 */
export function setCombatEdgeDualAxisCurve(host, edgeId, options = {}) {
  if (!host) return { ok: false, code: 'host-required' };
  const edge = findCombatEdge(host, edgeId);
  if (!edge) return { ok: false, code: 'w10-edge-not-found', edgeId };
  const attackRef = findNodeById(host, edge.attackNodeId);
  const defenseRef = findNodeById(host, edge.defenseNodeId);
  if (!attackRef || !defenseRef) return { ok: false, code: 'w10-endpoint-not-found', edgeId };
  syncCombatEdgeTiming(edge, attackRef.node, defenseRef.node);
  const pairModeInfo = resolvePairEngagement(attackRef.node.type, defenseRef.node.type, { engagementMode: edge.engagementMode, metadata: edge.metadata });
  const pairMode = pairModeInfo.ok ? pairModeInfo.mode : 'melee_weapon';
  if (pairMode === 'thrown') return { ok: false, code: 'w10-thrown-no-root-warp', edgeId };
  const baseDistance = Number(edge.distance);
  if (!Number.isFinite(baseDistance) || baseDistance <= 0) return { ok: false, code: 'w10-curve-base-invalid', edgeId, distance: edge.distance };
  const contactAt = Number(edge.defenseContactAt ?? edge.attackContactAt ?? 0);
  const available = pairCurveAvailableWindows(attackRef.node, defenseRef.node, contactAt, options);
  let before = options.before != null && Number.isFinite(Number(options.before)) ? Number(options.before) : available.before;
  let after = options.after != null && Number.isFinite(Number(options.after)) ? Number(options.after) : available.after;
  const built = buildPairDualAxisCurve({
    baseDistance,
    approachSpeed: Number(options.approachSpeed) || 0,
    separateSpeed: Number(options.separateSpeed) || 0,
    before,
    after,
    // WP45 可选透传：服务层/作者脚本可按 speedCap 预算生成四键“起-峰-落”包络，默认关闭保持三键合同。
    approachEnvelope: options.approachEnvelope === true,
    speedCap: options.speedCap,
    peakFrac: options.peakFrac,
    maxPeakDelta: options.maxPeakDelta,
  });
  if (!built.ok) return { ...built, edgeId, contactAt, available };
  const nextKeys = built.keys;
  const nextMetadata = { ...(edge.metadata && typeof edge.metadata === 'object' ? edge.metadata : {}) };
  const nextCurveMeta = built.active
    ? { direction: built.direction, speed: built.speed, before: built.before, after: built.after, axes: built.axes }
    : null;
  if (nextCurveMeta) nextMetadata.w10PairCurve = nextCurveMeta;
  else delete nextMetadata.w10PairCurve;
  const beforeSnapshot = { tracks: clone(host.tracks || []), combat: clone(getCombatState(host)), cameraTrack: snapshotCameraTrack(host) };
  edge.metadata = nextMetadata;
  edge.distancePreset = 'single';
  if (nextKeys.length) edge.distanceKeys = nextKeys;
  else delete edge.distanceKeys;
  if (edge.bake) delete edge.bake;
  pushHistory(host, {
    kind: 'w10-pair-speed-curve',
    edgeId: edge.id,
    direction: built.direction,
    speed: built.speed,
    keys: nextKeys,
    before: beforeSnapshot,
    after: { tracks: clone(host.tracks || []), combat: clone(host._w10Combat), cameraTrack: snapshotCameraTrack(host) },
  });
  if (typeof host.invalidatePlaybackCache === 'function') host.invalidatePlaybackCache();
  return {
    ok: true,
    changed: true,
    edgeId: edge.id,
    edge,
    direction: built.direction,
    speed: built.speed,
    active: built.active,
    peakDelta: built.peakDelta,
    keys: nextKeys,
    axes: built.axes,
    window: { before: built.before, after: built.after },
    available,
    contactAt,
    mode: pairMode,
    supportsContactLock: pairModeInfo.ok ? pairModeInfo.supportsContactLock !== false : true,
    undo() { return undoLastCombatPair(host); },
  };
}

/**
 * WP25：复原当前配对距离曲线为默认固定距离；若已有上次设置则再次点击可恢复（一档记忆）。
 */
export function restoreCombatEdgeCurveDefault(host, edgeId) {
  if (!host) return { ok: false, code: 'host-required' };
  const edge = findCombatEdge(host, edgeId);
  if (!edge) return { ok: false, code: 'w10-edge-not-found', edgeId };
  const current = readCombatPairCurve(host, edgeId);
  const memoryStore = host._w10CurveMemory instanceof Map ? host._w10CurveMemory : null;
  const remembered = memoryStore ? memoryStore.get(String(edge.id)) : null;
  if (current.active || current.legacy) {
    const memory = current.active && current.speed > 0
      ? { direction: current.direction, speed: current.speed, before: current.before, after: current.after }
      : null;
    if (memory) {
      if (!(host._w10CurveMemory instanceof Map)) host._w10CurveMemory = new Map();
      host._w10CurveMemory.set(String(edge.id), memory);
    }
    const reset = setCombatEdgeSpeedCurve(host, edgeId, { direction: 'approach', speed: 0, keepMemory: true });
    return { ...reset, restoredDefault: true, replayed: false, remembered: memory };
  }
  if (remembered && remembered.speed > 0) {
    const replay = setCombatEdgeSpeedCurve(host, edgeId, {
      direction: remembered.direction,
      speed: remembered.speed,
      before: remembered.before,
      after: remembered.after,
      keepMemory: true,
    });
    return { ...replay, restoredDefault: false, replayed: true, remembered };
  }
  if (edge.metadata && edge.metadata.w10PairCurve) {
    const reset = setCombatEdgeSpeedCurve(host, edgeId, { direction: 'approach', speed: 0, keepMemory: true });
    return { ...reset, restoredDefault: true, replayed: false, remembered: null };
  }
  return { ok: true, changed: false, code: 'w10-curve-already-default', edgeId: edge.id, edge, restoredDefault: false, replayed: false };
}

/**
 * WP39-D：设置一条配对的 defenseShare（0..1，近战二次修正里由防守方分担的相对位移比例）。
 * 与播放端 collectCombatOffsetsAtTime / 预检 / 烘焙同源字段 edge.metadata.defenseShare；
 * 防守方带 path（移动防守）时实时/预检/烘焙都按 0 旁路，这里保留写入值但明确回报 bypassed。
 */
export function setCombatEdgeDefenseShare(host, edgeId, share, options = {}) {
  if (!host) return { ok: false, code: 'host-required' };
  const edge = findCombatEdge(host, edgeId);
  if (!edge) return { ok: false, code: 'w10-edge-not-found', edgeId };
  const rawShare = Number(share);
  if (!Number.isFinite(rawShare)) {
    return { ok: false, code: 'w10-defense-share-invalid', edgeId, share, allowed: [0, 1] };
  }
  const nextShare = Math.max(0, Math.min(1, rawShare));
  const prevRaw = Number(edge.metadata?.defenseShare);
  const currentShare = Number.isFinite(prevRaw) ? Math.max(0, Math.min(1, prevRaw)) : 0;
  const defenseRef = findNodeById(host, edge.defenseNodeId);
  const bypassedByPath = Boolean(parseActionPath(defenseRef?.node?.path));
  if (Math.abs(nextShare - currentShare) < 1e-6 && edge.metadata && Object.prototype.hasOwnProperty.call(edge.metadata, 'defenseShare')) {
    return { ok: true, changed: false, edgeId: edge.id, edge, defenseShare: currentShare, effectiveDefenseShare: bypassedByPath ? 0 : currentShare, bypassedByPath };
  }
  const before = {
    tracks: clone(host.tracks || []),
    combat: clone(getCombatState(host)),
    cameraTrack: snapshotCameraTrack(host),
  };
  edge.metadata = { ...(edge.metadata && typeof edge.metadata === 'object' ? edge.metadata : {}), defenseShare: nextShare };
  if (edge.bake) delete edge.bake;
  pushHistory(host, {
    kind: 'w10-defense-share',
    edgeId: edge.id,
    defenseShare: nextShare,
    before,
    after: {
      tracks: clone(host.tracks || []),
      combat: clone(host._w10Combat),
      cameraTrack: snapshotCameraTrack(host),
    },
  });
  if (typeof host.invalidatePlaybackCache === 'function') host.invalidatePlaybackCache();
  return {
    ok: true,
    changed: true,
    edgeId: edge.id,
    edge,
    defenseShare: nextShare,
    effectiveDefenseShare: bypassedByPath ? 0 : nextShare,
    bypassedByPath,
    warnings: bypassedByPath ? ['defense-share-bypassed-by-defense-path'] : [],
    undo() { return undoLastCombatPair(host); },
  };
}

/** WP25：给极简控件/验收读取某一时刻的目标距离、接触帧与可拖动时间范围。 */
export function getCombatEdgeInteraction(host, edgeId, time = null) {
  const edge = findCombatEdge(host, edgeId);
  if (!edge) return { ok: false, code: 'w10-edge-not-found', edgeId };
  const attackRef = findNodeById(host, edge.attackNodeId);
  const defenseRef = findNodeById(host, edge.defenseNodeId);
  if (!attackRef || !defenseRef) return { ok: false, code: 'w10-endpoint-not-found', edgeId };
  syncCombatEdgeTiming(edge, attackRef.node, defenseRef.node);
  const contactAt = Number(edge.defenseContactAt ?? edge.attackContactAt ?? 0);
  const baseDistance = Number(edge.distance);
  const base = Number.isFinite(baseDistance) ? baseDistance : 1.6;
  const tRaw = Number(time);
  const t = Number.isFinite(tRaw) ? tRaw : contactAt;
  const desired = desiredDistanceAt(edge, t, { contactAt, baseDistance: base, fallbackDistance: 1.6 });
  const range = pairCurveTimeRange(host, edgeId) || { start: Math.max(0, contactAt - 0.35), end: contactAt + 0.45, contactAt };
  const modeInfo = resolvePairEngagement(attackRef.node.type, defenseRef.node.type, {
    engagementMode: edge.engagementMode,
    metadata: edge.metadata,
  });
  const pairMode = modeInfo.ok ? modeInfo.mode : 'melee_weapon';
  // WP39-D：透出 defenseShare（请求值/生效值/是否被防守 path 旁路），供 UI/CLI 诊断。
  const defenseHasPath = Boolean(parseActionPath(defenseRef.node?.path));
  const rawDefenseShare = Number(edge.metadata?.defenseShare);
  const requestedDefenseShare = Number.isFinite(rawDefenseShare) ? Math.max(0, Math.min(1, rawDefenseShare)) : 0;
  const defenseShare = defenseHasPath ? 0 : requestedDefenseShare;
  return {
    ok: true,
    edgeId: edge.id,
    time: Number(t.toFixed(3)),
    contactAt: Number(contactAt.toFixed(4)),
    baseDistance: Number(base.toFixed(4)),
    desiredDistance: Number(Number(desired ?? base).toFixed(4)),
    delta: Number((Number(desired ?? base) - base).toFixed(4)),
    range,
    curve: readCombatPairCurve(host, edgeId),
    mode: pairMode,
    defenseShare,
    requestedDefenseShare,
    defenseShareBypassedByPath: defenseHasPath && requestedDefenseShare > 0,
    defenseHasPath,
    defenseIntent: modeInfo.ok ? modeInfo.defenseIntent : null,
    supportsContactLock: modeInfo.ok ? modeInfo.supportsContactLock !== false : true,
    evadeOffset: modeInfo.ok ? (modeInfo.evadeOffset || null) : null,
  };
}

/** 撤销最近一次 W10 成对创建、换轴、对齐或烘焙操作。 */
export function undoLastCombatPair(host) {
  if (!host) return { ok: false, code: 'host-required' };

  if (Array.isArray(host._w10PairHistory) && host._w10PairHistory.length) {
    const candidate = host._w10PairHistory[host._w10PairHistory.length - 1];
    if (candidate?.delta) {
      const conflict = checkW10EntityDelta(host, candidate.delta, 'before');
      if (!conflict.ok) return conflict;
    }

    const entry = host._w10PairHistory.pop();
    host.tracks = clone(entry.before.tracks) || [];
    host._w10Combat = clone(entry.before.combat) || normalizeCombatState();
    if (Object.prototype.hasOwnProperty.call(entry.before, 'cameraTrack')) {
      host.cameraTrack = clone(entry.before.cameraTrack);
    }
    if (typeof host.invalidatePlaybackCache === 'function') host.invalidatePlaybackCache();
    if (entry.journalId) {
      getCommandJournal(host).markUndone(W10_COMBAT_AGGREGATE, entry.journalId);
    }
    recordW10Event(host, 'undo', entry);
    return { ok: true, entry };
  }

  // W11 WP08-C3：一次性 CLI/新进程没有内存完整快照，但工程 sidecar 可带实体增量日志。
  const journal = getCommandJournal(host);
  const record = journal.undo(W10_COMBAT_AGGREGATE);
  if (!record) return { ok: false, code: 'no-w10-history' };

  const applied = applyW10EntityDelta(host, record.delta, 'before');
  if (!applied.ok) {
    journal.redo(W10_COMBAT_AGGREGATE);
    return applied;
  }
  recordW10Event(host, 'undo', { ...record, durable: true });
  return {
    ok: true,
    durable: true,
    entry: {
      journalId: record.id,
      kind: record.kind,
      edgeId: record.edgeId,
      edgeIds: record.edgeIds,
      nodeId: record.nodeId,
      attackNodeId: record.attackNodeId,
      defenseNodeId: record.defenseNodeId,
    },
  };
}

/** 重做最近一次被撤销的 W10 持久事务（主要服务 CLI/serve 长会话与跨进程日志）。 */
export function redoLastCombatPair(host) {
  if (!host) return { ok: false, code: 'host-required' };
  const journal = getCommandJournal(host);
  const record = journal.redo(W10_COMBAT_AGGREGATE);
  if (!record) return { ok: false, code: 'no-w10-redo-history' };

  const applied = applyW10EntityDelta(host, record.delta, 'after');
  if (!applied.ok) {
    journal.undo(W10_COMBAT_AGGREGATE);
    return applied;
  }
  recordW10Event(host, 'redo', { ...record, durable: true });
  return {
    ok: true,
    durable: true,
    entry: {
      journalId: record.id,
      kind: record.kind,
      edgeId: record.edgeId,
      edgeIds: record.edgeIds,
      nodeId: record.nodeId,
      attackNodeId: record.attackNodeId,
      defenseNodeId: record.defenseNodeId,
    },
  };
}

/**
 * 把 W10 edge 的一个端点移到另一人物轴。
 * 保持 node id、时间、duration、宏字段、依赖边和 W10 edge 不变；同步跟随该动作的相机主体。
 * 若目标轴上仍是该 edge 的对手端点，拒绝迁移，避免 W10 二元约束退化成同轨动作。
 */
export function moveCombatEndpointTrack(host, nodeId, targetTrackId, options = {}) {
  if (!host) return { ok: false, code: 'host-required' };
  const nodeRef = findNodeById(host, nodeId);
  if (!nodeRef) return { ok: false, code: 'node-not-found', nodeId };

  const sameTrackConflicts = findSameTrackCombatCounterparts(host, nodeId, targetTrackId);
  if (sameTrackConflicts.length) {
    return {
      ok: false,
      code: 'target-track-is-combat-counterpart',
      conflicts: sameTrackConflicts,
    };
  }

  const before = {
    tracks: clone(host.tracks || []),
    combat: clone(getCombatState(host)),
    cameraTrack: snapshotCameraTrack(host),
  };
  const result = moveNodeBetweenTracks(host, nodeId, targetTrackId, options);
  if (!result.ok) return result;

  const updatedCameraNodeIds = result.moved
    ? syncCameraSubjectAfterTrackMove(host, nodeId, result.fromTrackId, result.toTrackId)
    : [];
  result.updatedCameraNodeIds = updatedCameraNodeIds;

  pushHistory(host, {
    kind: 'w10-endpoint-move',
    nodeId,
    toTrackId: targetTrackId,
    before,
    after: {
      tracks: clone(host.tracks || []),
      combat: clone(host._w10Combat),
      cameraTrack: snapshotCameraTrack(host),
    },
  });
  if (typeof host.invalidatePlaybackCache === 'function') host.invalidatePlaybackCache();
  return result;
}

function autoPairFiniteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function autoPairNextBatchId() {
  return `autopair-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function collectAutoPairCandidates(host, boundNodeIds) {
  const list = [];
  for (const track of Array.isArray(host?.tracks) ? host.tracks : []) {
    for (const node of Array.isArray(track?.nodes) ? track.nodes : []) {
      if (!node || !node.id || boundNodeIds.has(node.id)) continue;
      const meta = getActionMeta(node.type);
      const role = engagementRoleOfAction(node.type, meta);
      if (!role) continue;
      if (!isEngagementActionEligible(node.type, role, { meta })) continue;
      const duration = autoPairFiniteNumber(node.duration);
      const probe = duration && duration > 0 ? { ...node, duration, __w10Role: role } : { ...node, __w10Role: role };
      const contactAt = contactTime(probe, meta, { fallback: true });
      if (!Number.isFinite(Number(contactAt))) continue;
      list.push({
        node,
        trackId: String(track.id || ''),
        trackLabel: track.name || track.label || String(track.id || ''),
        role,
        meta,
        contactAt: Number(contactAt),
      });
    }
  }
  return list;
}

/**
 * WP22-5：对“算法/宏只排出攻防动作但没有显式 combatRelations”的时间线做默认自动配对。
 * 规则：
 * - 只处理未绑定的 W10 资格动作，绝不移动/新增动作，不改时间；
 * - 必须不同人物轴，并通过 resolvePairEngagement 档案校验；
 * - 全局唯一一攻一守直接配对；有多个候选时必须“彼此都是唯一最近且代价在容差内”，
 *   否则返回 combat-auto-pair-ambiguous / missing-counterpart 诊断并跳过，绝不错配。
 */
export function autoBindCombatPairs(host, options = {}) {
  if (!host) return { ok: false, code: 'host-required' };
  if (!Array.isArray(host.tracks)) return { ok: false, code: 'cut-player-tracks-required' };
  const timeTolerance = Math.max(0, autoPairFiniteNumber(options.timeTolerance) ?? 0.75);
  const ambiguityMargin = Math.max(0, autoPairFiniteNumber(options.ambiguityMargin) ?? 0.2);
  const batchId = String(options.batchId || autoPairNextBatchId());
  const stateBefore = getCombatState(host);
  const boundNodeIds = new Set();
  for (const edge of stateBefore.edges || []) {
    if (edge.attackNodeId) boundNodeIds.add(String(edge.attackNodeId));
    if (edge.defenseNodeId) boundNodeIds.add(String(edge.defenseNodeId));
  }

  const candidates = collectAutoPairCandidates(host, boundNodeIds);
  const attacks = candidates.filter((item) => item.role === 'attack');
  const defenses = candidates.filter((item) => item.role === 'defense');
  const skipped = [];
  const warnings = [];
  const warn = (code, message, detail = {}) => {
    warnings.push({ code, message, ...detail });
  };

  const pairCandidates = [];
  const presetExcluded = [];
  for (const attack of attacks) {
    for (const defense of defenses) {
      if (attack.trackId === defense.trackId) continue;
      if (attack.node.id === defense.node.id) continue;
      const pair = resolvePairEngagement(attack.node.type, defense.node.type, {
        attackMeta: attack.meta,
        defenseMeta: defense.meta,
        profiles: options.profiles,
        engagementMode: options.engagementMode,
      });
      if (!pair.ok) continue;
      // WP47：自动配对（含 proposal-fallback 兜底）是系统替作者选配对，武器预设攻招只从
      // 卡片预设白名单 W10_WEAPON_PAIR_PRESETS[attack].defenses 内挑选，避免“各挑各的”。
      // 显式 combatRelations / 手动 bindCombatNodes 仍按原物理资格合同放行，不在此收窄。
      const presetCheck = matchWeaponCardPreset(attack.node.type, defense.node.type);
      if (!presetCheck.match) {
        presetExcluded.push({
          attackNodeId: attack.node.id,
          defenseNodeId: defense.node.id,
          attackType: attack.node.type,
          defenseType: defense.node.type,
        });
        continue;
      }
      pairCandidates.push({
        attack,
        defense,
        pair,
        contactGap: Math.abs(attack.contactAt - defense.contactAt),
      });
    }
  }
  const advisories = [];
  if (presetExcluded.length) {
    const byAttack = new Map();
    for (const row of presetExcluded) {
      if (!byAttack.has(row.attackNodeId)) byAttack.set(row.attackNodeId, { ...row, excludedDefenseTypes: [] });
      byAttack.get(row.attackNodeId).excludedDefenseTypes.push(row.defenseType);
    }
    for (const group of byAttack.values()) {
      const check = matchWeaponCardPreset(group.attackType, group.excludedDefenseTypes[0]);
      advisories.push({
        code: 'weapon-pair-outside-card-preset',
        attackNodeId: group.attackNodeId,
        attackType: group.attackType,
        excludedDefenseTypes: [...new Set(group.excludedDefenseTypes)],
        recommendedDefenses: check.recommendedDefenses || [],
        message: `自动配对已按卡片预设白名单排除非预设组合：${group.attackType} 不自动配对 ${[...new Set(group.excludedDefenseTypes)].join('、')}；若需此组合请用显式 combatRelations 指定`,
      });
    }
  }

  const matched = [];
  const usedAttackIds = new Set();
  const usedDefenseIds = new Set();

  if (attacks.length === 1 && defenses.length === 1 && pairCandidates.length === 1) {
    matched.push(pairCandidates[0]);
  } else if (pairCandidates.length) {
    const listFor = (role, id) => pairCandidates
      .filter((item) => item[role].node.id === id)
      .slice()
      .sort((a, b) => a.contactGap - b.contactGap);
    const ambiguousEndpoints = new Set();
    const bestByEndpoint = new Map();
    for (const item of candidates) {
      const list = listFor(item.role, item.node.id);
      if (!list.length) continue;
      const best = list[0];
      if (best.contactGap > timeTolerance) continue;
      const second = list[1];
      if (second && (second.contactGap - best.contactGap) < ambiguityMargin) {
        ambiguousEndpoints.add(`${item.role}:${item.node.id}`);
        continue;
      }
      bestByEndpoint.set(`${item.role}:${item.node.id}`, best);
    }
    const seenPairs = new Set();
    for (const item of pairCandidates) {
      if (usedAttackIds.has(item.attack.node.id) || usedDefenseIds.has(item.defense.node.id)) continue;
      const attackKey = `attack:${item.attack.node.id}`;
      const defenseKey = `defense:${item.defense.node.id}`;
      if (ambiguousEndpoints.has(attackKey) || ambiguousEndpoints.has(defenseKey)) continue;
      const aBest = bestByEndpoint.get(attackKey);
      const dBest = bestByEndpoint.get(defenseKey);
      if (!aBest || !dBest) continue;
      if (aBest.attack.node.id !== item.attack.node.id || aBest.defense.node.id !== item.defense.node.id) continue;
      if (dBest.attack.node.id !== item.attack.node.id || dBest.defense.node.id !== item.defense.node.id) continue;
      const key = `${item.attack.node.id}::${item.defense.node.id}`;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      usedAttackIds.add(item.attack.node.id);
      usedDefenseIds.add(item.defense.node.id);
      matched.push(item);
    }
    for (const key of ambiguousEndpoints) {
      const [role, id] = key.split(':');
      const item = candidates.find((entry) => entry.role === role && String(entry.node.id) === id);
      if (!item) continue;
      // 如果该端点所在轴的某个候选最终被匹配掉了，则该端点仍可能只剩唯一有效对象；这里保守跳过，避免误配。
      skipped.push({ code: 'combat-auto-pair-ambiguous', role, nodeId: item.node.id, trackId: item.trackId });
      warn('combat-auto-pair-ambiguous', `自动配对候选不唯一，已跳过：${item.node.id}`, { nodeId: item.node.id, role });
    }
  }

  // 收集未配上的候选用于诊断（不影响已配对结果）。
  const matchedAttackIds = new Set(matched.map((item) => item.attack.node.id));
  const matchedDefenseIds = new Set(matched.map((item) => item.defense.node.id));
  const ambiguousSkippedIds = new Set(skipped.map((item) => `${item.role}:${item.nodeId}`));
  for (const attack of attacks) {
    if (matchedAttackIds.has(attack.node.id) || ambiguousSkippedIds.has(`attack:${attack.node.id}`)) continue;
    const hasAnyValid = pairCandidates.some((item) => item.attack.node.id === attack.node.id);
    const code = hasAnyValid ? 'combat-auto-pair-no-mutual-nearest' : 'combat-auto-pair-missing-counterpart';
    skipped.push({ code, role: 'attack', nodeId: attack.node.id, trackId: attack.trackId });
    warn(code, hasAnyValid
      ? `未找到唯一互相最近的防守对象，未自动配对：${attack.node.id}`
      : `没有可配对的防守动作，未自动配对：${attack.node.id}`, { nodeId: attack.node.id, role: 'attack' });
  }
  for (const defense of defenses) {
    if (matchedDefenseIds.has(defense.node.id) || ambiguousSkippedIds.has(`defense:${defense.node.id}`)) continue;
    const hasAnyValid = pairCandidates.some((item) => item.defense.node.id === defense.node.id);
    const code = hasAnyValid ? 'combat-auto-pair-no-mutual-nearest' : 'combat-auto-pair-missing-counterpart';
    skipped.push({ code, role: 'defense', nodeId: defense.node.id, trackId: defense.trackId });
    warn(code, hasAnyValid
      ? `未找到唯一互相最近的攻击对象，未自动配对：${defense.node.id}`
      : `没有可配对的攻击动作，未自动配对：${defense.node.id}`, { nodeId: defense.node.id, role: 'defense' });
  }

  if (!matched.length) {
    return { ok: true, applied: [], skipped, warnings, advisories, batchId, edgeIds: [] };
  }

  const before = {
    tracks: clone(host.tracks || []),
    combat: clone(stateBefore),
    cameraTrack: snapshotCameraTrack(host),
  };
  let nextState = clone(stateBefore);
  const applied = [];
  for (const item of matched) {
    const bridgeResult = createCombatBridge({
      defense: item.defense.node,
      attacks: [item.attack.node],
      attackMeta: item.attack.meta,
      defenseMeta: item.defense.meta,
      distance: options.distance,
      distancePreset: options.distancePreset || 'single',
      distanceKeys: options.distanceKeys,
      profiles: options.profiles,
      engagementMode: options.engagementMode,
      metadata: {
        ...(options.metadata && typeof options.metadata === 'object' ? options.metadata : {}),
        source: 'default-auto-pair',
        autoPairBatchId: batchId,
      },
    });
    if (!bridgeResult.ok || !bridgeResult.edges?.length) {
      const code = 'combat-auto-pair-invalid-pair';
      skipped.push({ code, attackNodeId: item.attack.node.id, defenseNodeId: item.defense.node.id });
      warn(code, `自动配对档案校验失败：${item.attack.node.id}/${item.defense.node.id}`, {
        attackNodeId: item.attack.node.id,
        defenseNodeId: item.defense.node.id,
        errors: bridgeResult.errors || [],
      });
      continue;
    }
    const edge = bridgeResult.edges[0];
    nextState = addAttackToBridge(nextState, edge);
    applied.push({
      edgeId: edge.id,
      bridgeId: edge.bridgeId,
      attackNodeId: edge.attackNodeId,
      defenseNodeId: edge.defenseNodeId,
      attackTrackId: item.attack.trackId,
      defenseTrackId: item.defense.trackId,
      attackType: item.attack.node.type,
      defenseType: item.defense.node.type,
      contactGap: Number(item.contactGap.toFixed(4)),
      distance: edge.distance,
      engagementMode: edge.engagementMode,
    });
  }

  if (!applied.length) {
    return { ok: true, applied: [], skipped, warnings, advisories, batchId, edgeIds: [] };
  }

  host._w10Combat = nextState;
  for (const row of applied) {
    const edge = (host._w10Combat.edges || []).find((item) => item.id === row.edgeId);
    if (!edge) continue;
    try {
      const preflight = preflightCombatEdge(host, edge.id, {
        time: Number(edge.attackContactAt ?? edge.defenseContactAt ?? 0),
        useReplaySampler: options.useReplaySampler !== false,
        positionResolver: options.positionResolver,
      });
      row.feasibility = preflight.ok ? 'ok' : 'out-of-range';
    } catch {
      row.feasibility = 'unknown';
    }
  }

  const edgeIds = applied.map((item) => item.edgeId);
  pushHistory(host, {
    kind: 'w10-auto-pair',
    edgeId: edgeIds[0],
    edgeIds,
    attackNodeId: applied[0].attackNodeId,
    defenseNodeId: applied[0].defenseNodeId,
    before,
    after: {
      tracks: clone(host.tracks || []),
      combat: clone(host._w10Combat),
      cameraTrack: snapshotCameraTrack(host),
    },
    metadata: { source: 'default-auto-pair', batchId },
  });
  if (typeof host.invalidatePlaybackCache === 'function') host.invalidatePlaybackCache();
  return { ok: true, applied, skipped, warnings, advisories, batchId, edgeIds };
}

function replaceActionCategoryOf(newDef, meta) {
  const stance = meta?.stance;
  if (stance === 'attack') return 'weapon_attack';
  if (stance === 'defense') return 'weapon_defense';
  return Number(newDef?.intensity) > 1 ? 'exaggerated' : 'standard';
}

function applyReplacementFields(host, node, nodeRef, newDef, newMeta, nextDuration) {
  const previousDuration = autoPairFiniteNumber(node.duration);
  node.type = newDef.type;
  node.category = replaceActionCategoryOf(newDef, newMeta);
  node.label = newDef.label || newMeta?.cn?.[0] || newDef.type;
  node.intensity = Number.isFinite(Number(newDef.intensity)) ? Number(newDef.intensity) : (node.intensity || 1);
  node.animState = newDef.animState || newMeta?.stance || 'neutral';
  if (Object.prototype.hasOwnProperty.call(newDef, 'variant')) node.variant = newDef.variant;
  if (Object.prototype.hasOwnProperty.call(newDef, 'oneshot')) node.oneshot = Boolean(newDef.oneshot);
  if (Object.prototype.hasOwnProperty.call(newDef, 'joints')) node.joints = clone(newDef.joints);
  delete node.poseKeyframes;
  delete node.__previewPose;
  if (newMeta?.needsTarget && !node.target) {
    const otherTrack = (host.tracks || []).find((track) => String(track?.id || '') !== String(nodeRef?.track?.id || '') && track?.isCharacterTrack !== false);
    if (otherTrack?.id) node.target = String(otherTrack.id);
  }
  const appliedDuration = nextDuration != null ? nextDuration : previousDuration;
  if (typeof host.setNodeDuration === 'function') {
    host.setNodeDuration(node.id, appliedDuration);
  } else if (appliedDuration != null) {
    node.duration = appliedDuration;
  }
  return Number.isFinite(Number(node.duration)) ? Number(node.duration) : appliedDuration;
}

function roleOfBoundNode(host, nodeId) {
  const state = getCombatState(host);
  const id = String(nodeId);
  for (const edge of state.edges || []) {
    if (String(edge.attackNodeId) === id) return 'attack';
  }
  for (const edge of state.edges || []) {
    if (String(edge.defenseNodeId) === id) return 'defense';
  }
  return null;
}

/**
 * WP25：替换后接触帧不变量。
 * 选定动作原位替换时优先保持其开始时间不动，让同组件其他端点按接触差移动；
 * 对端无法移动（越界/重叠）时退回“保持原共同接触帧、移动被替换动作自身”；
 * 两条路径都不可行则返回 replace-contact-time-conflict，保证零修改。
 */
function planReplaceContactAlignment(host, nodeId, oldRole, candidateNode, newMeta, oldNodeRef) {
  const componentIds = collectCombatPairComponent(host, nodeId);
  const ignoreIds = new Set(componentIds.map(String));
  const otherIds = componentIds.filter((id) => String(id) !== String(nodeId));
  if (!otherIds.length) return { ok: true, mode: 'none', targets: {}, shiftedNodeIds: [] };

  const startTime = Number(oldNodeRef.node.time) || 0;
  const newOffsetRaw = contactOffsetForNode(candidateNode, oldRole, newMeta);
  const newOffset = Number(newOffsetRaw);
  if (!Number.isFinite(newOffset)) {
    return { ok: true, mode: 'none', targets: {}, shiftedNodeIds: [] };
  }
  const newContactAt = startTime + newOffset;

  // 方案 A：保持被替换动作开始时间不变，把同组件其他端点对齐到它的新接触帧。
  const targetsA = {};
  const beforeTimes = {};
  let planAValid = true;
  let firstConflict = null;
  for (const id of otherIds) {
    const ref = findNodeById(host, id);
    if (!ref) { planAValid = false; firstConflict = { nodeId: id, code: 'w10-endpoint-not-found' }; break; }
    const role = roleOfBoundNode(host, id);
    const meta = getActionMeta(ref.node.type);
    const oldContactRaw = contactAtForNode(ref.node, role, meta);
    const oldContact = Number(oldContactRaw);
    if (!Number.isFinite(oldContact)) { planAValid = false; firstConflict = { nodeId: id, code: 'target-contact-unresolved' }; break; }
    beforeTimes[id] = Number(ref.node.time) || 0;
    targetsA[id] = roundTime4(beforeTimes[id] + (newContactAt - oldContact));
    const validation = validateNodeTimeMoveIgnoring(ref.track, id, targetsA[id], ignoreIds);
    if (!validation.ok) {
      planAValid = false;
      firstConflict = { nodeId: id, code: validation.code || 'time-overlap', requestedTime: targetsA[id] };
      break;
    }
  }
  if (planAValid) {
    return {
      ok: true,
      mode: 'shift-counterparts',
      newContactAt: roundTime4(newContactAt),
      targets: targetsA,
      beforeTimes,
      shiftedNodeIds: otherIds.map(String),
    };
  }

  // 方案 B：对端不动，把被替换动作移到旧共同接触帧仍成立的位置。
  const anchorRef = findNodeById(host, otherIds[0]);
  const anchorRole = roleOfBoundNode(host, otherIds[0]);
  const anchorContactRaw = anchorRef ? contactAtForNode(anchorRef.node, anchorRole, getActionMeta(anchorRef.node.type)) : null;
  const anchorContact = Number(anchorContactRaw);
  if (Number.isFinite(anchorContact)) {
    const targetSelected = roundTime4(anchorContact - newOffset);
    const validation = validateNodeTimeMoveIgnoring(oldNodeRef.track, nodeId, targetSelected, ignoreIds);
    if (validation.ok) {
      return {
        ok: true,
        mode: 'shift-selected',
        newContactAt: roundTime4(anchorContact),
        targets: { [String(nodeId)]: targetSelected },
        beforeTimes: { [String(nodeId)]: startTime },
        shiftedNodeIds: [String(nodeId)],
      };
    }
    firstConflict = { nodeId: String(nodeId), code: validation.code || 'time-overlap', requestedTime: targetSelected };
  }
  return {
    ok: false,
    code: 'replace-contact-time-conflict',
    nodeId: String(nodeId),
    conflict: firstConflict,
    preferredTargets: targetsA,
  };
}

/**
 * WP22-6：W10 感知的动作替换服务。
 * - 未绑定节点：只替换动作本体字段，保留 time/轨道/镜头/依赖，走公共时长写口；
 * - 已绑定端点：新旧必须同攻守角色且对全部关联对端通过 W10 档案校验，校验失败零修改；
 * - 成功时保持 node.id、edge.id、bridgeId 不变，重算接触时刻/档案/攻击防守类型元数据，清空旧 bake 并记录历史。
 * - WP25：替换改变接触相位/时长后自动保持共同接触帧（优先保持被替换动作原位，必要时改自身时间；冲突则拒绝）。
 */
export function replaceCombatNodeAction(host, nodeId, newDef = {}, options = {}) {
  if (!host) return { ok: false, code: 'host-required' };
  const nodeRef = findNodeById(host, nodeId);
  if (!nodeRef || !nodeRef.node) return { ok: false, code: 'node-not-found', nodeId };
  if (typeof host._isFreeCamNode === 'function' && host._isFreeCamNode(nodeRef.node)) {
    return { ok: false, code: 'replace-not-action-node', nodeId };
  }
  const newType = newDef?.type;
  if (!newType) return { ok: false, code: 'replace-action-required', nodeId };
  const newMeta = getActionMeta(newType);
  if (!newMeta) return { ok: false, code: 'replace-action-unknown', nodeId, actionType: newType };
  if (nodeRef.node.type === newType && (newDef.duration == null || Number(newDef.duration) === Number(nodeRef.node.duration))) {
    return { ok: true, changed: false, node: nodeRef.node, edges: [], edgeIds: [], invalidatedBake: false };
  }

  const stateBefore = getCombatState(host);
  const edgeList = (stateBefore.edges || []).filter((edge) => String(edge.attackNodeId) === String(nodeId) || String(edge.defenseNodeId) === String(nodeId));
  const boundRoles = new Set(edgeList.map((edge) => (String(edge.attackNodeId) === String(nodeId) ? 'attack' : 'defense')));
  if (boundRoles.size > 1) return { ok: false, code: 'replace-role-ambiguous', nodeId };

  // WP23：未绑定节点也按原动作自身的 W10 角色守门（避免“已选攻击/防守动作，却被任意角色卡替换”的服务层旁路）；
  // 普通动作无攻防角色时保留通用原位替换。
  const declaredOldRole = engagementRoleOfAction(nodeRef.node.type, getActionMeta(nodeRef.node.type) || null);
  const oldRole = boundRoles.size ? [...boundRoles][0] : (declaredOldRole || null);
  const newRole = engagementRoleOfAction(newType, newMeta);
  if (oldRole) {
    if (!newRole || newRole !== oldRole) {
      return { ok: false, code: 'replace-role-mismatch', nodeId, expectedRole: oldRole, actualRole: newRole || null, actionType: newType };
    }
    if (!isEngagementActionEligible(newType, oldRole, { meta: newMeta })) {
      return { ok: false, code: 'replace-role-mismatch', nodeId, expectedRole: oldRole, actualRole: newRole, actionType: newType };
    }
  }

  const node = nodeRef.node;
  const requestedDuration = Number(newDef.duration);
  const nextDuration = Number.isFinite(requestedDuration) && requestedDuration > 0
    ? requestedDuration
    : (Number.isFinite(Number(node.duration)) && Number(node.duration) > 0 ? Number(node.duration) : undefined);

  const candidateNode = {
    ...clone(node),
    type: newType,
    category: replaceActionCategoryOf(newDef, newMeta),
    label: newDef.label || newMeta?.cn?.[0] || newType,
    intensity: Number.isFinite(Number(newDef.intensity)) ? Number(newDef.intensity) : (node.intensity || 1),
    animState: newDef.animState || newMeta?.stance || 'neutral',
    duration: nextDuration ?? node.duration,
    characterId: String(nodeRef.track?.id || node.characterId || ''),
  };
  if (Object.prototype.hasOwnProperty.call(newDef, 'variant')) candidateNode.variant = newDef.variant;
  if (Object.prototype.hasOwnProperty.call(newDef, 'oneshot')) candidateNode.oneshot = Boolean(newDef.oneshot);
  if (newMeta?.needsTarget && !candidateNode.target) {
    const otherTrack = (host.tracks || []).find((track) => String(track?.id || '') !== String(nodeRef.track?.id || '') && track?.isCharacterTrack !== false);
    if (otherTrack?.id) candidateNode.target = String(otherTrack.id);
  }

  const rebuiltEdges = [];
  let invalidatedBake = false;
  for (const edge of edgeList) {
    const counterpartId = String(edge.attackNodeId) === String(nodeId) ? edge.defenseNodeId : edge.attackNodeId;
    const counterpartRef = findNodeById(host, counterpartId);
    if (!counterpartRef || !counterpartRef.node) {
      return { ok: false, code: 'replace-counterpart-missing', nodeId, edgeId: edge.id, counterpartId };
    }
    const counterpartNode = {
      ...clone(counterpartRef.node),
      characterId: String(counterpartRef.track?.id || counterpartRef.node.characterId || ''),
    };
    const oldAttackType = String(edge.attackNodeId) === String(nodeId) ? node.type : counterpartNode.type;
    const oldDefenseType = String(edge.defenseNodeId) === String(nodeId) ? node.type : counterpartNode.type;
    const oldPair = resolvePairEngagement(oldAttackType, oldDefenseType, {
      attackMeta: getActionMeta(oldAttackType),
      defenseMeta: getActionMeta(oldDefenseType),
    });
    const oldDefaultDistance = oldPair.ok ? autoPairFiniteNumber(oldPair.contactDistance) : null;
    const edgeDistance = autoPairFiniteNumber(edge.distance);
    const explicitCustomDistance = Boolean(
      (edge.distancePreset && edge.distancePreset !== 'single')
      || (Array.isArray(edge.distanceKeys) && edge.distanceKeys.length)
      || edge.metadata?.customDistance === true
      || (oldDefaultDistance != null && edgeDistance != null && Math.abs(edgeDistance - oldDefaultDistance) > 1e-6),
    );
    const metaRest = { ...(edge.metadata && typeof edge.metadata === 'object' ? edge.metadata : {}) };
    delete metaRest.attackType;
    delete metaRest.defenseType;
    const attackCandidate = oldRole === 'attack' ? candidateNode : counterpartNode;
    const defenseCandidate = oldRole === 'defense' ? candidateNode : counterpartNode;
    const attackMeta = getActionMeta(attackCandidate.type);
    const defenseMeta = getActionMeta(defenseCandidate.type);
    const bridgeResult = createCombatBridge({
      defense: defenseCandidate,
      attacks: [attackCandidate],
      attackMeta,
      defenseMeta,
      distance: explicitCustomDistance ? edgeDistance : undefined,
      distancePreset: edge.distancePreset,
      distanceKeys: edge.distanceKeys,
      locked: edge.locked,
      metadata: metaRest,
    });
    if (!bridgeResult.ok || !bridgeResult.edges?.length) {
      return {
        ok: false,
        code: 'replace-profile-invalid',
        nodeId,
        edgeId: edge.id,
        errors: bridgeResult.errors || [],
      };
    }
    const rebuilt = {
      ...edge,
      ...bridgeResult.edges[0],
      id: edge.id,
      bridgeId: edge.bridgeId,
    };
    if (edge.bake) invalidatedBake = true;
    delete rebuilt.bake;
    rebuiltEdges.push({ edgeId: edge.id, edge: rebuilt });
  }

  const contactPlan = rebuiltEdges.length
    ? planReplaceContactAlignment(host, nodeId, oldRole, candidateNode, newMeta, nodeRef)
    : { ok: true, mode: 'none', targets: {}, shiftedNodeIds: [] };
  if (!contactPlan.ok) {
    return {
      ok: false,
      code: contactPlan.code || 'replace-contact-time-conflict',
      nodeId,
      conflict: contactPlan.conflict || null,
      preferredTargets: contactPlan.preferredTargets || null,
    };
  }

  const before = {
    tracks: clone(host.tracks || []),
    combat: clone(stateBefore),
    cameraTrack: snapshotCameraTrack(host),
  };
  const appliedDuration = applyReplacementFields(host, node, nodeRef, newDef, newMeta, nextDuration);

  if (rebuiltEdges.length) {
    const rebuiltMap = new Map(rebuiltEdges.map((item) => [item.edgeId, item.edge]));
    const nextState = clone(stateBefore);
    nextState.edges = (nextState.edges || []).map((edge) => rebuiltMap.get(edge.id) || edge);
    host._w10Combat = nextState;
  } else if (typeof host._syncW10Contacts === 'function') {
    host._syncW10Contacts();
  }

  // WP25：替换改变接触相位/时长后保持共同接触帧。失败前已预校验，此处写入必须成功。
  const shiftedNodeIds = [];
  if (contactPlan.mode === 'shift-counterparts' || contactPlan.mode === 'shift-selected') {
    for (const id of contactPlan.shiftedNodeIds || []) {
      const ref = findNodeById(host, id);
      if (!ref) continue;
      const target = Number(contactPlan.targets?.[String(id)]);
      if (!Number.isFinite(target)) continue;
      const written = writeNodeTime(host, ref, target);
      if (!written) {
        // 预校验后仍失败属异常；回滚到 before 并返回失败，避免留下半替换。
        if (Array.isArray(before.tracks)) host.tracks = clone(before.tracks);
        host._w10Combat = clone(before.combat);
        if (before.cameraTrack) host.cameraTrack = clone(before.cameraTrack);
        return { ok: false, code: 'replace-contact-time-write-failed', nodeId, shiftNodeId: id, target };
      }
      shiftedNodeIds.push(String(id));
    }
  }
  if (rebuiltEdges.length) {
    for (const item of rebuiltEdges) {
      const edge = (host._w10Combat?.edges || []).find((e) => e.id === item.edgeId);
      if (!edge) continue;
      const attackRef = findNodeById(host, edge.attackNodeId);
      const defenseRef = findNodeById(host, edge.defenseNodeId);
      if (attackRef && defenseRef) syncCombatEdgeTiming(edge, attackRef.node, defenseRef.node);
    }
  }

  const edgeIds = rebuiltEdges.map((item) => item.edgeId);
  pushHistory(host, {
    kind: 'w10-action-replace',
    nodeId,
    edgeId: edgeIds[0],
    edgeIds,
    before,
    after: {
      tracks: clone(host.tracks || []),
      combat: clone(host._w10Combat),
      cameraTrack: snapshotCameraTrack(host),
    },
    metadata: {
      actionType: newType,
      contactAlignmentMode: contactPlan.mode,
      ...(options.metadata && typeof options.metadata === 'object' ? options.metadata : {}),
    },
  });
  if (typeof host.invalidatePlaybackCache === 'function') host.invalidatePlaybackCache();
  return {
    ok: true,
    changed: true,
    node,
    duration: appliedDuration,
    edges: rebuiltEdges.map((item) => item.edge),
    edgeIds,
    invalidatedBake,
    contactAlignment: {
      mode: contactPlan.mode || 'none',
      newContactAt: contactPlan.newContactAt ?? null,
      shiftedNodeIds,
    },
  };
}
