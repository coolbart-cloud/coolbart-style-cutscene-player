/**
 * combat-interaction.mjs — W10 攻击/防守交互对齐领域内核
 *
 * 边界：
 * - 只处理 node-registry 中 stance=attack/defense 且武器口为 held/incoming 的格斗动作；
 * - 不替代宏时间线，不直接改动画资产；
 * - 绑定关系、接触帧、距离求解和播放态补偿曲线先作为可持久化的派生数据存在；
 * - 显式“烘焙成路径/位移关键帧”是后续事务操作，不在本模块隐式改写原始宏。
 *
 * 一对多口径：
 * - 一个防守承接节点（bridge.defenseNodeId）可关联多个攻击节点；
 * - 每条 edge 始终是“一个攻击节点 ↔ 一个防守节点”的二元接触约束；
 * - 三人或多人不是三元身体约束，而是同一时间线上的多条二元 edge；
 * - 某个端点换到另一条人物轴，本质是把既有 node 移到另一 track，并保持 edge id 不变。
 */

import {
  compilePlaybackTimeMap,
  mapSourcePhaseToWindow,
  playbackPolicySignature,
} from './playback-time-map.mjs?v=202612292140';
import {
  isEngagementActionEligible,
  resolveEngagementProfile,
  resolvePairEngagement,
  limitAlignmentCorrection,
  checkCombatFeasibility,
  callPositionResolver,
  normalizeDistancePreset,
  normalizeDistanceKeys,
  desiredDistanceAt,
  distanceCurveWindow,
} from './w10-engagement-profile.mjs?v=202612292140';

export const W10_COMBAT_SCHEMA = 'voxel.w10-combat-interaction/v1';

export const W10_DEFAULT_CONTACT_TOLERANCE = 0.12;
export const W10_DEFAULT_CONTACT_DISTANCE = 1.6;
export const W10_DEFAULT_WARP_IN_SECONDS = 0.35;
export const W10_DEFAULT_WARP_OUT_SECONDS = 0.45;
// 旧动作可能尚未标注 hitAt/blockAt。反推开始时间时用动作中段作为可执行兜底，
// 但调用方必须同时产生 warning；这不是把中段伪装成动画资产标定接触帧。
export const W10_FALLBACK_CONTACT_PHASE = 0.5;
export const W10_MIN_DIRECTION_DISTANCE = 1e-4;
export const W10_BAKE_SCHEMA = 'voxel.w10-combat-bake/v1';
export const W10_BAKE_FINGERPRINT_VERSION = 1;
export const W10_BAKE_SAMPLE_HZ = 60;

const ATTACK_WEAPON = 'held';
const DEFENSE_WEAPON = 'incoming';

function num(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function round6(v) {
  return Number(num(v, 0).toFixed(6));
}

function smoothstep(t) {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

function vector3(value, fallback = { x: 0, y: 0, z: 0 }) {
  if (Array.isArray(value)) {
    return { x: num(value[0], fallback.x), y: num(value[1], fallback.y), z: num(value[2], fallback.z) };
  }
  if (value && typeof value === 'object') {
    return {
      x: num(value.x, fallback.x),
      y: num(value.y, fallback.y),
      z: num(value.z, fallback.z),
    };
  }
  return { ...fallback };
}

function horizontalDistance(a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  return { dx, dz, distance: Math.hypot(dx, dz) };
}

/** 仅识别当前武器攻击口；拔剑等非接触攻击姿态不在 W10 第一切片内。 */
export function isCombatAttackMeta(meta) {
  return !!meta
    && meta.stance === 'attack'
    && meta.weapon === ATTACK_WEAPON
    && meta.needsTarget === true;
}

/** 仅识别当前武器防守口；非武器闪避动作不进入第一版距离配对。 */
export function isCombatDefenseMeta(meta) {
  return !!meta
    && meta.stance === 'defense'
    && meta.weapon === DEFENSE_WEAPON
    && meta.needsTarget === true;
}

export function combatRoleOfMeta(meta) {
  if (isCombatAttackMeta(meta)) return 'attack';
  if (isCombatDefenseMeta(meta)) return 'defense';
  return null;
}

/** 攻击接触点优先 hitAt；防守接触点优先 blockAt，缺失时回退 hitAt。 */
export function contactPhase(role, meta, options = {}) {
  if (!meta) {
    return options.fallback === true ? W10_FALLBACK_CONTACT_PHASE : null;
  }
  const phase = role === 'defense'
    ? num(meta.blockAt, num(meta.hitAt, null))
    : num(meta.hitAt, null);
  if (phase === null || phase < 0 || phase > 1) {
    return options.fallback === true ? W10_FALLBACK_CONTACT_PHASE : null;
  }
  // 注册表口径是归一化进度；兼容未来直接写秒数的 profile。
  return phase;
}

export function contactTime(node, meta) {
  if (!node) return null;
  const start = num(node.time, null);
  const duration = num(node.duration, null);
  const phase = contactPhase(node.__w10Role || combatRoleOfMeta(meta), meta, { fallback: true });
  if (start === null || duration === null || duration <= 0 || phase === null) return null;
  return start + phase * duration;
}

function clampWindowOffset(w, duration) {
  if (!Number.isFinite(w)) return null;
  return Math.min(duration, Math.max(0, w));
}

/**
 * W11 WP-04 / B-04：接触时间的唯一当前派生函数。
 *
 * 与旧 contactTime 的区别：接触不再只是 phase*duration 的一次性存储值，而是经过
 * playback-time-map（legacy/fill/hold-tail/...）求「源相位首次到达的窗口时刻」，
 * 并同时给出冻结窗。节点时间/时长/策略/clip 时长变化后必须重算。
 *
 * 纯函数：不读 host、不读 edge、不写存储。clipDuration 由调用方按 action-registry
 * 同源规则解析后传入；缺失时用窗口 duration（legacy 归一化口径）。
 *
 * @returns {{phase:number|null, contactAt:number|null, freezeStart:number|null,
 *   freezeEnd:number|null, policySig:string, map:object|null}}
 */
export function deriveCombatContact(input = {}) {
  // 注意：本模块 num(null) 会得到 0（Number(null)===0），缺失值必须先显式判空。
  const time = (input.time === null || input.time === undefined) ? null : num(input.time, null);
  const duration = (input.duration === null || input.duration === undefined)
    ? null : num(input.duration, null);
  let phase = (input.phase === null || input.phase === undefined)
    ? null : num(input.phase, null);
  if (phase === null && input.meta) {
    phase = contactPhase(input.role || combatRoleOfMeta(input.meta), input.meta, { fallback: true });
  }
  const policy = (input.playback && typeof input.playback === 'object')
    ? input.playback
    : { mode: 'legacy' };
  const policySig = playbackPolicySignature(policy);

  if (time === null || duration === null || duration <= 0 || phase === null) {
    return { phase, contactAt: null, freezeStart: null, freezeEnd: null, policySig, map: null };
  }

  const clipDuration = num(input.clipDuration, duration);
  const safeClip = clipDuration > 0 ? clipDuration : duration;
  let map = null;
  let arriveW = phase * duration;
  let freezeStartW = null;
  let freezeEndW = null;
  try {
    map = compilePlaybackTimeMap({
      clipDuration: safeClip,
      windowDuration: duration,
      contactPhase: phase,
      policy,
      meta: input.meta,
    });
    if (map && map.ok) {
      const hit = mapSourcePhaseToWindow(map, phase);
      if (hit && Number.isFinite(hit.arriveW)) arriveW = hit.arriveW;
      if (hit && Number.isFinite(hit.freezeStart)) freezeStartW = hit.freezeStart;
      if (hit && Number.isFinite(hit.freezeEnd)) freezeEndW = hit.freezeEnd;
    }
  } catch {
    // 内核异常不得阻断 W10 面板/播放：回退旧线性公式，且不声称有冻结窗。
    map = null;
  }

  const contactW = clampWindowOffset(arriveW, duration);
  const fsW = freezeStartW === null ? null : clampWindowOffset(freezeStartW, duration);
  const feW = freezeEndW === null ? null : clampWindowOffset(freezeEndW, duration);
  return {
    phase,
    contactAt: time + contactW,
    freezeStart: fsW === null ? null : time + fsW,
    freezeEnd: feW === null ? null : time + feW,
    policySig,
    map,
  };
}

export function combatDistanceForPair(attackType, defenseType, profiles = {}) {
  const exact = profiles?.[`${attackType}->${defenseType}`]
    ?? profiles?.[`${attackType}|${defenseType}`];
  const n = num(exact, null);
  if (n !== null && n > 0) return n;
  const attackDefault = num(profiles?.defaultAttackDistance, null);
  if (attackDefault !== null && attackDefault > 0) return attackDefault;
  const globalDefault = num(profiles?.defaultDistance, null);
  if (globalDefault !== null && globalDefault > 0) return globalDefault;
  return W10_DEFAULT_CONTACT_DISTANCE;
}

export function edgeIdFor(attackNodeId, defenseNodeId) {
  return `w10-edge:${String(attackNodeId)}:${String(defenseNodeId)}`;
}

export function bridgeIdFor(defenseNodeId) {
  return `w10-bridge:${String(defenseNodeId)}`;
}

function normalizeBakeCurve(keys) {
  if (!Array.isArray(keys)) return [];
  return keys.map((key) => {
    if (!key || typeof key !== 'object') return null;
    const t = num(key.t, null);
    const x = num(key.x, null);
    const z = num(key.z, null);
    if (t === null || x === null || z === null) return null;
    return {
      t: round6(t),
      x: round6(x),
      z: round6(z),
      ...(num(key.e, null) !== null ? { e: round6(num(key.e)) } : {}),
    };
  }).filter(Boolean);
}

/** 烘焙曲线是 edge 上的派生数据；旧工程或手工 JSON 缺字段时安全降级为无烘焙。 */
export function normalizeCombatBake(input) {
  if (!input || typeof input !== 'object' || input.schema !== W10_BAKE_SCHEMA) return null;
  const fingerprint = String(input.fingerprint || '');
  if (!fingerprint) return null;
  const curves = input.curves && typeof input.curves === 'object' ? input.curves : {};
  const attack = normalizeBakeCurve(curves.attack);
  const defense = normalizeBakeCurve(curves.defense);
  if (!attack.length && !defense.length) return null;
  return {
    schema: W10_BAKE_SCHEMA,
    fingerprint,
    fingerprintVersion: num(input.fingerprintVersion, W10_BAKE_FINGERPRINT_VERSION),
    ...(num(input.distance, null) !== null ? { distance: num(input.distance) } : {}),
    weights: input.weights && typeof input.weights === 'object' ? {
      attack: num(input.weights.attack, 1),
      defense: num(input.weights.defense, 0),
    } : { attack: 1, defense: 0 },
    ...(num(input.defenseShare, 0) > 1e-6 ? { defenseShare: round6(clamp01(num(input.defenseShare, 0))) } : {}),
    warp: input.warp && typeof input.warp === 'object' ? {
      in: num(input.warp.in, W10_DEFAULT_WARP_IN_SECONDS),
      out: num(input.warp.out, W10_DEFAULT_WARP_OUT_SECONDS),
    } : { in: W10_DEFAULT_WARP_IN_SECONDS, out: W10_DEFAULT_WARP_OUT_SECONDS },
    curves: { attack, defense },
  };
}

export function normalizeCombatState(input = {}) {
  const bridges = Array.isArray(input.bridges) ? input.bridges.map((b) => ({
    id: String(b.id || bridgeIdFor(b.defenseNodeId)),
    defenseNodeId: String(b.defenseNodeId),
    attackNodeIds: Array.isArray(b.attackNodeIds) ? [...new Set(b.attackNodeIds.map(String))] : [],
    label: b.label || null,
  })).filter((b) => b.defenseNodeId && b.defenseNodeId !== 'undefined') : [];

  const edges = Array.isArray(input.edges) ? input.edges.map((e) => {
    const normalized = {
      id: String(e.id || edgeIdFor(e.attackNodeId, e.defenseNodeId)),
      bridgeId: String(e.bridgeId || bridgeIdFor(e.defenseNodeId)),
      attackNodeId: String(e.attackNodeId),
      defenseNodeId: String(e.defenseNodeId),
      distance: num(e.distance, null),
      attackContactAt: num(e.attackContactAt, null),
      defenseContactAt: num(e.defenseContactAt, null),
      locked: e.locked === true,
      metadata: e.metadata && typeof e.metadata === 'object' ? { ...e.metadata } : {},
    };
    // WP21-W10-1：新档案字段可持久化；旧 edge 没有这些键时保持旧形状，缺省时播放按动作类型重新解析。
    if (typeof e.engagementMode === 'string' && e.engagementMode) normalized.engagementMode = e.engagementMode;
    if (typeof e.profileId === 'string' && e.profileId) normalized.profileId = e.profileId;
    const maxCorrection = num(e.maxCorrection, null);
    if (maxCorrection !== null) normalized.maxCorrection = Math.max(0, maxCorrection);
    // WP21-W10-3：动态距离预设与显式按键曲线随 edge 持久化（sidecar/命令 delta 都经本归一）。
    const distancePreset = normalizeDistancePreset(e.distancePreset);
    if (distancePreset) normalized.distancePreset = distancePreset;
    const distanceKeys = normalizeDistanceKeys(e.distanceKeys);
    if (distanceKeys.length) normalized.distanceKeys = distanceKeys;
    const bake = normalizeCombatBake(e.bake);
    if (bake) normalized.bake = bake;
    return normalized;
  }).filter((e) => e.attackNodeId && e.defenseNodeId) : [];

  return { schema: W10_COMBAT_SCHEMA, bridges, edges };
}

function pairIdentity(attack, defense) {
  return {
    attackNodeId: String(attack.id),
    defenseNodeId: String(defense.id),
    attackTrackId: String(attack.characterId ?? attack.trackId ?? ''),
    defenseTrackId: String(defense.characterId ?? defense.trackId ?? ''),
  };
}

/**
 * 校验一对攻击/防守节点。
 * metaResolver(type) 由浏览器或 CLI 注入，避免本模块直接依赖带缓存版本号的注册表 URL。
 */
export function validateCombatPair(input = {}) {
  const { attack, defense, attackMeta = null, defenseMeta = null, metaResolver = null } = input;
  const errors = [];
  const warnings = [];

  if (!attack?.id) errors.push({ code: 'attack-node-missing' });
  if (!defense?.id) errors.push({ code: 'defense-node-missing' });
  if (errors.length) return { ok: false, errors, warnings };

  const aMeta = attackMeta || (metaResolver ? metaResolver(attack.type) : null);
  const dMeta = defenseMeta || (metaResolver ? metaResolver(defense.type) : null);

  // WP21-W10-1：角色判断改为档案层（武器/徒手最小集），不再只认 weapon==='held'/'incoming'。
  if (!isEngagementActionEligible(attack.type, 'attack', { meta: aMeta })) {
    errors.push({ code: 'attack-role-invalid', nodeId: attack.id, type: attack.type });
  }
  if (!isEngagementActionEligible(defense.type, 'defense', { meta: dMeta })) {
    errors.push({ code: 'defense-role-invalid', nodeId: defense.id, type: defense.type });
  }
  const engagement = resolvePairEngagement(attack.type, defense.type, {
    attackMeta: aMeta,
    defenseMeta: dMeta,
    engagementMode: input.engagementMode,
  });
  if (aMeta && !resolveEngagementProfile(attack.type, { meta: aMeta, role: 'attack' })?.eligible) {
    if (!errors.some((e) => e.code === 'attack-role-invalid')) {
      errors.push({ code: 'attack-role-invalid', nodeId: attack.id, type: attack.type });
    }
  }
  if (dMeta && !resolveEngagementProfile(defense.type, { meta: dMeta, role: 'defense' })?.eligible) {
    if (!errors.some((e) => e.code === 'defense-role-invalid')) {
      errors.push({ code: 'defense-role-invalid', nodeId: defense.id, type: defense.type });
    }
  }
  if (engagement.ok && (engagement.mode === 'thrown' || !engagement.supportsRootWarp)) {
    warnings.push({ code: 'w10-thrown-no-root-warp', mode: engagement.mode, attackType: attack.type, defenseType: defense.type });
  }

  const ids = pairIdentity(attack, defense);
  if (ids.attackTrackId && ids.attackTrackId === ids.defenseTrackId) {
    errors.push({
      code: 'same-character-track',
      attackTrackId: ids.attackTrackId,
      defenseTrackId: ids.defenseTrackId,
    });
  }

  const attackContactAt = contactTime({ ...attack, __w10Role: 'attack' }, aMeta);
  const defenseContactAt = contactTime({ ...defense, __w10Role: 'defense' }, dMeta);
  if (attackContactAt === null) warnings.push({ code: 'attack-contact-unresolved', nodeId: attack.id });
  if (defenseContactAt === null) warnings.push({ code: 'defense-contact-unresolved', nodeId: defense.id });

  let contactDrift = null;
  if (attackContactAt !== null && defenseContactAt !== null) {
    contactDrift = attackContactAt - defenseContactAt;
    const tolerance = num(input.contactTolerance, W10_DEFAULT_CONTACT_TOLERANCE);
    if (Math.abs(contactDrift) > tolerance) {
      warnings.push({
        code: 'contact-time-drift',
        drift: Number(contactDrift.toFixed(4)),
        tolerance,
      });
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    identity: ids,
    attackContactAt,
    defenseContactAt,
    contactDrift,
    engagement: engagement.ok ? engagement : null,
  };
}

/** 创建一条二元攻击-防守 edge；不负责把两个节点移动到同一接触时间。 */
export function createCombatEdge(input = {}) {
  const validation = validateCombatPair(input);
  if (!validation.ok) return { ok: false, ...validation };

  const { attack, defense } = input;
  const pair = validation.engagement || resolvePairEngagement(attack.type, defense.type, {
    attackMeta: input.attackMeta,
    defenseMeta: input.defenseMeta,
    engagementMode: input.engagementMode,
  });
  const hasCustomProfiles = !!(input.profiles && typeof input.profiles === 'object' && Object.keys(input.profiles).length);
  const distance = num(input.distance, null)
    ?? (hasCustomProfiles
      ? combatDistanceForPair(attack.type, defense.type, input.profiles)
      : num(pair?.contactDistance, W10_DEFAULT_CONTACT_DISTANCE));
  const id = edgeIdFor(attack.id, defense.id);
  const edge = {
    id,
    bridgeId: bridgeIdFor(defense.id),
    attackNodeId: String(attack.id),
    defenseNodeId: String(defense.id),
    distance,
    ...(pair?.mode ? { engagementMode: pair.mode } : {}),
    ...(pair?.profileId ? { profileId: pair.profileId } : {}),
    ...(normalizeDistancePreset(input.distancePreset) ? { distancePreset: normalizeDistancePreset(input.distancePreset) } : {}),
    ...(normalizeDistanceKeys(input.distanceKeys).length ? { distanceKeys: normalizeDistanceKeys(input.distanceKeys) } : {}),
    attackContactAt: validation.attackContactAt,
    defenseContactAt: validation.defenseContactAt,
    locked: input.locked === true,
    metadata: {
      attackType: attack.type,
      defenseType: defense.type,
      ...(input.metadata || {}),
    },
  };
  return { ok: true, edge, validation, warnings: validation.warnings };
}

/**
 * 建立“一个防守节点 ← 多个攻击节点”的桥接组。
 * 已存在的 attack-defense edge 幂等返回；同一攻击改绑另一防守时由调用方先决定是否移除旧 edge。
 */
export function createCombatBridge(input = {}) {
  const defense = input.defense;
  const attacks = Array.isArray(input.attacks) ? input.attacks : [];
  if (!defense?.id) return { ok: false, errors: [{ code: 'defense-node-missing' }] };
  if (!attacks.length) return { ok: false, errors: [{ code: 'attack-node-missing' }] };

  const edges = [];
  const errors = [];
  const warnings = [];
  for (const attack of attacks) {
    const result = createCombatEdge({ ...input, attack, defense });
    if (!result.ok) {
      errors.push({ attackNodeId: attack?.id, errors: result.errors, warnings: result.warnings });
      continue;
    }
    edges.push(result.edge);
    warnings.push(...(result.warnings || result.validation?.warnings || []));
  }

  if (!edges.length) return { ok: false, errors, warnings };

  const bridge = {
    id: bridgeIdFor(defense.id),
    defenseNodeId: String(defense.id),
    attackNodeIds: [...new Set(edges.map((e) => e.attackNodeId))],
    label: input.label || null,
  };
  return { ok: true, bridge, edges, errors, warnings };
}

export function addAttackToBridge(state, edge) {
  const next = normalizeCombatState(state);
  let bridge = next.bridges.find((b) => b.defenseNodeId === edge.defenseNodeId || b.id === edge.bridgeId);
  if (!bridge) {
    bridge = {
      id: edge.bridgeId || bridgeIdFor(edge.defenseNodeId),
      defenseNodeId: edge.defenseNodeId,
      attackNodeIds: [],
      label: null,
    };
    next.bridges.push(bridge);
  }
  if (!bridge.attackNodeIds.includes(edge.attackNodeId)) bridge.attackNodeIds.push(edge.attackNodeId);

  const existingIndex = next.edges.findIndex((e) => e.id === edge.id);
  if (existingIndex >= 0) next.edges[existingIndex] = edge;
  else next.edges.push(edge);
  return next;
}

/**
 * 顺序攻击可以共用一个防守承接窗口；同一接触时刻的多个攻击属于过度约束。
 * 这里只报告，不猜测防守者应该朝向哪一个攻击者。
 */
export function findSimultaneousContactConflicts(state, options = {}) {
  const { tolerance = W10_DEFAULT_CONTACT_TOLERANCE, positions = null } = options;
  const normalized = normalizeCombatState(state);
  const byDefense = new Map();
  for (const edge of normalized.edges) {
    const t = num(edge.defenseContactAt, null);
    if (t === null) continue;
    if (!byDefense.has(edge.defenseNodeId)) byDefense.set(edge.defenseNodeId, []);
    byDefense.get(edge.defenseNodeId).push({ edge, at: t });
  }

  const conflicts = [];
  for (const [defenseNodeId, items] of byDefense) {
    items.sort((a, b) => a.at - b.at);
    let group = [];
    const flush = () => {
      if (group.length > 1) {
        conflicts.push({
          code: 'simultaneous-multi-attack-overconstrained',
          defenseNodeId,
          contactAt: group[0].at,
          edgeIds: group.map((x) => x.edge.id),
          attackNodeIds: group.map((x) => x.edge.attackNodeId),
          directions: positions ? group.map((x) => {
            const d = positions[x.edge.defenseNodeId];
            const a = positions[x.edge.attackNodeId];
            if (!d || !a) return null;
            const hv = horizontalDistance(vector3(d), vector3(a));
            return hv.distance < W10_MIN_DIRECTION_DISTANCE ? null : { x: hv.dx / hv.distance, z: hv.dz / hv.distance };
          }) : [],
        });
      }
      group = [];
    };

    for (const item of items) {
      if (!group.length || Math.abs(item.at - group[0].at) <= tolerance) group.push(item);
      else { flush(); group = [item]; }
    }
    flush();
  }
  return conflicts;
}

/**
 * 计算接触帧相对位移修正。
 * 默认防守方是“一”侧锚点：防守 root 不动，攻击方承担全部距离误差。
 * weights 可传 { attack:1, defense:0 }；两者都大于 0 时按权重分摊。
 */
export function solveContactAlignment(input = {}) {
  const attackPosition = vector3(input.attackPosition);
  const defensePosition = vector3(input.defensePosition);
  const desiredDistance = num(input.desiredDistance, W10_DEFAULT_CONTACT_DISTANCE);
  const weights = {
    attack: num(input.weights?.attack, 1),
    defense: num(input.weights?.defense, 0),
  };
  const totalWeight = weights.attack + weights.defense;

  const hv = horizontalDistance(defensePosition, attackPosition);
  if (hv.distance < W10_MIN_DIRECTION_DISTANCE) {
    return {
      ok: false,
      code: 'coincident-position',
      desiredDistance,
      currentDistance: hv.distance,
      direction: null,
      attackDelta: { x: 0, y: 0, z: 0 },
      defenseDelta: { x: 0, y: 0, z: 0 },
      warnings: [{ code: 'coincident-position' }],
    };
  }

  const direction = { x: hv.dx / hv.distance, z: hv.dz / hv.distance };
  // 正数=当前过远，攻击沿 -direction 靠近防守；负数=过近，沿 +direction 退开。
  const error = hv.distance - desiredDistance;
  const attackShare = totalWeight > 0 ? weights.attack / totalWeight : 1;
  const defenseShare = totalWeight > 0 ? weights.defense / totalWeight : 0;

  const attackDelta = {
    x: -direction.x * error * attackShare,
    y: 0,
    z: -direction.z * error * attackShare,
  };
  const defenseDelta = {
    x: direction.x * error * defenseShare,
    y: 0,
    z: direction.z * error * defenseShare,
  };

  return {
    ok: true,
    code: null,
    desiredDistance,
    currentDistance: hv.distance,
    error,
    direction,
    weights: { attack: attackShare, defense: defenseShare },
    attackDelta,
    defenseDelta,
    attackTarget: {
      x: attackPosition.x + attackDelta.x,
      y: attackPosition.y,
      z: attackPosition.z + attackDelta.z,
    },
    defenseTarget: {
      x: defensePosition.x + defenseDelta.x,
      y: defensePosition.y,
      z: defensePosition.z + defenseDelta.z,
    },
    warnings: [],
  };
}

/**
 * 生成单个节点在接触窗口内的偏移采样点。
 * 这是播放态补偿曲线，不是 walk path；是否烘焙为宏移动关键帧由后续显式命令决定。
 */
export function buildAlignmentWarp(input = {}) {
  const node = input.node;
  const contactAt = num(input.contactAt, null);
  const delta = vector3(input.delta);
  const duration = num(node?.duration, 0);
  const startTime = num(node?.time, null);
  if (!node?.id || startTime === null || duration <= 0 || contactAt === null) {
    return { ok: false, code: 'warp-window-unresolved', keys: [] };
  }

  const warpIn = Math.min(num(input.warpIn, W10_DEFAULT_WARP_IN_SECONDS), Math.max(0, contactAt - startTime));
  const endTime = startTime + duration;
  const warpOut = Math.min(num(input.warpOut, W10_DEFAULT_WARP_OUT_SECONDS), Math.max(0, endTime - contactAt));
  const inStart = contactAt - warpIn;
  const outEnd = contactAt + warpOut;

  const sampleAt = (t) => {
    let e = 0;
    if (t < contactAt && warpIn > 0) e = smoothstep((t - inStart) / warpIn);
    else if (t <= contactAt) e = 1;
    else if (warpOut > 0) e = 1 - smoothstep((t - contactAt) / warpOut);
    return {
      time: Number(t.toFixed(4)),
      positionOffset: {
        x: Number((delta.x * e).toFixed(5)),
        y: Number((delta.y * e).toFixed(5)),
        z: Number((delta.z * e).toFixed(5)),
      },
    };
  };

  const times = [...new Set([startTime, inStart, contactAt, outEnd, endTime]
    .filter((t) => t >= startTime - 1e-6 && t <= endTime + 1e-6)
    .map((t) => Number(t.toFixed(4))))].sort((a, b) => a - b);

  return {
    ok: true,
    nodeId: String(node.id),
    contactAt,
    inStart,
    outEnd,
    keys: times.map(sampleAt),
  };
}

/** 计算把攻击接触点对齐到防守接触点时，攻击动作应移动到的开始时间。 */
export function alignedStartTimeToContact(node, meta, targetContactAt, role = 'attack', options = {}) {
  const phase = contactPhase(role, meta, options);
  const duration = num(node?.duration, null);
  if (phase === null || duration === null || targetContactAt === null) return null;
  return Number((targetContactAt - phase * duration).toFixed(4));
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function fnv1a32(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function bakeNodeFingerprint(node, trackId, contactAt) {
  return {
    trackId: trackId ?? node?.characterId ?? null,
    type: node?.type ?? null,
    time: num(node?.time, null),
    duration: num(node?.duration, null),
    position: vector3(node?.position),
    path: Array.isArray(node?.path) ? node.path : null,
    target: node?.target ?? null,
    characterId: node?.characterId ?? null,
    metadataCharacterId: node?.metadata?.characterId ?? null,
    contactAt: num(contactAt, null),
    // W11 WP-04：仅在节点显式声明播放策略时加入指纹；旧节点不加键，保持历史指纹不变。
    ...(node?.playback && typeof node.playback === 'object'
      ? { playbackPolicy: node.playback }
      : {}),
  };
}

export const W10_SECONDARY_SOLVER_VERSION = 'w10-secondary-v3';
export const W10_SECONDARY_DEFAULT_SPEED = 2.5; // 默认追击速度上限（步行级 m/s）
export const W10_SECONDARY_SPRINT_SPEED = 5.0;   // 明示追砍/奔跑追击时上限（m/s）
export const W10_SECONDARY_DEFAULT_DEFENSE_SHARE = 0.45; // 仅用于 opt-in 的 clash 双人分担（edge.metadata.defenseShare 开启）

/**
 * WP37-03：仅 recoil 预设与显式 weights.defense>0 保留旧包络曲线语义；
 * 常规 distanceKeys（WP25 相近/相离速度曲线）与无曲线 edge 统一走二次修正求解器，
 * 否则 evade 曲线与近战曲线会落在两套互不一致的求解分支里。
 */
export function usesLegacyCurveSemantics(edge = {}, weights = null) {
  if (String(edge.distancePreset || '') === 'recoil') return true;
  if (weights && Number(weights.defense || 0) > 1e-6) return true;
  return false;
}

export function resolveSecondarySpeedCap(edge = {}, attack = {}) {
  const raw = String(edge.metadata?.pursuitMode || attack.pursuitMode || attack.note || '');
  if (/(追砍|追赶|疾进|奔跑追击|\brun\b|\bsprint\b|\bchase\b)/i.test(raw)) return W10_SECONDARY_SPRINT_SPEED;
  return W10_SECONDARY_DEFAULT_SPEED;
}

/**
 * WP37-03：攻防二次修正统一求解（recoil 预设与显式 weights.defense>0 仍走旧包络曲线）。
 * - 武器进攻保持固定动作（不写 path、不改节点 position），仅在播放/烘焙偏移层叠加修正；
 * - clash（格挡/招架对峙）与 evade+path（移动防守追击）共用同一目标：
 *   当前时刻攻守连线方向上，攻方到守方距离收敛到 desiredDistanceAt(edge,t)；
 *   不再锁死初始连线，也不再把 evade 的期望距离写死为 1.6；
 * - 目标位移幅值受 maxCorrection 与 speedCap×(t-t0) 限速，只移动攻方，防守位移由自身 path 执行；
 * - evade：补偿后仍在 maxRange 外才判 evaded-by-displacement（追上或在剑路内则 pursuit-adjusted）；
 * - 纯函数、seek 安全：同一 time 多次调用结果一致，烘焙直接采样本函数保证烘焙=实时同源。
 */
export function computeSecondaryMotionSample(input = {}) {
  const { edge = {}, attack = {}, defense = {} } = input;
  const t = num(input.time, null);
  const t0 = num(input.t0, num(attack.time, 0));
  if (t === null || t <= t0 + 1e-6) return { active: false, x: 0, z: 0, defenseX: 0, defenseZ: 0 };
  const sampleBasePos = input.sampleBasePos;
  if (typeof sampleBasePos !== 'function') return { active: false, x: 0, z: 0 };
  const aPos = vector3(sampleBasePos('attack', t) || attack.position || [0, 0, 0]);
  const dPos = vector3(sampleBasePos('defense', t) || defense.position || [0, 0, 0]);
  const desiredAtTime = (tt) => {
    if (typeof input.desiredDistanceAt === 'function') {
      const v = num(input.desiredDistanceAt(tt), null);
      if (v !== null) return v;
    }
    if (typeof input.desiredDistance === 'function') {
      const v = num(input.desiredDistance(tt), null);
      if (v !== null) return v;
    }
    return num(input.desiredDistance, num(edge.distance, W10_DEFAULT_CONTACT_DISTANCE));
  };
  const desired = desiredAtTime(t);
  const maxCorr = Math.max(0, num(input.maxCorrection, num(edge.maxCorrection, 3.0)));
  const speedCap = Math.max(0.1, num(input.speedCap, resolveSecondarySpeedCap(edge, attack)));
  const budget = Math.max(0, Math.min(maxCorr, speedCap * (t - t0)));
  const minRange = num(input.minRange, 0.7);
  const maxRange = num(input.maxRange, 3.0);
  const intent = input.intent || (input.mode === 'evade_weapon' ? 'evade' : 'clash');
  const modeLabel = input.mode || (intent === 'evade' ? 'evade_weapon' : 'melee_weapon');

  // 当前攻→守连线（随防线侧移/后撤旋转）；目标点在连线上距守方 desired 的位置。
  const rx = dPos.x - aPos.x;
  const rz = dPos.z - aPos.z;
  const baseDist = Math.hypot(rx, rz);
  if (baseDist < 1e-6) {
    return { active: true, x: 0, z: 0, defenseX: 0, defenseZ: 0, appliedCorrection: 0, currentDistance: 0, residualDistance: 0, desiredDistance: desired, outcome: 'coincident', mode: modeLabel };
  }
  const ux = rx / baseDist;
  const uz = rz / baseDist;
  // needed>0：太远需向守方靠近；needed<0：太近需向后退开（相离曲线目标 > 当前距离时）。
  const needed = baseDist - desired;
  const absNeed = Math.abs(needed);
  const targetMag = Math.min(maxCorr, absNeed);
  const mag = Math.min(targetMag, budget);
  const signedMag = needed >= 0 ? mag : -mag;
  // WP38：clash 可按 edge.metadata.defenseShare 把同一份相对修正分给防守方；
  // 不开启（默认 0）时完全保持 WP37 的“只动攻方”；evade 的防守位移由 path 执行，恒不分摊。
  const requestedShare = clamp01(num(input.defenseShare, 0));
  const defenseShare = intent === 'evade' ? 0 : requestedShare;
  const attackMag = signedMag * (1 - defenseShare);
  const defenseMag = -signedMag * defenseShare;
  const x = ux * attackMag;
  const z = uz * attackMag;
  const defenseX = ux * defenseMag;
  const defenseZ = uz * defenseMag;
  const remX = rx - ux * signedMag;
  const remZ = rz - uz * signedMag;
  const residualDistance = Math.hypot(remX, remZ);
  const correctionLimited = absNeed > maxCorr + 1e-6;

  // 仅用于诊断：当前守方向相对 t0 初始连线的侧偏量（不再作为 evade 判定门槛）。
  let lateralMiss = 0;
  const a0 = vector3(sampleBasePos('attack', t0) || aPos);
  const d0 = vector3(sampleBasePos('defense', t0) || dPos);
  const ix = d0.x - a0.x; const iz = d0.z - a0.z;
  const ilen = Math.hypot(ix, iz);
  if (ilen > 1e-6) {
    lateralMiss = Math.abs((dPos.x - a0.x) * (iz / ilen) - (dPos.z - a0.z) * (ix / ilen));
  }

  if (intent === 'evade') {
    const evaded = residualDistance > maxRange + 0.05;
    return {
      active: true, x, z, defenseX: 0, defenseZ: 0,
      appliedCorrection: mag,
      currentDistance: baseDist,
      residualDistance,
      lateralMiss: Number(lateralMiss.toFixed(4)),
      desiredDistance: desired,
      correctionLimited,
      outOfRange: evaded,
      outcome: evaded ? 'evaded-by-displacement' : 'pursuit-adjusted',
      mode: modeLabel,
    };
  }

  return {
    active: true, x, z, defenseX, defenseZ,
    defenseShare,
    appliedCorrection: mag,
    currentDistance: baseDist,
    residualDistance,
    lateralMiss: Number(lateralMiss.toFixed(4)),
    desiredDistance: desired,
    correctionLimited,
    outOfRange: correctionLimited || baseDist < minRange - 1e-6 || baseDist > maxRange + 1e-6,
    outcome: (absNeed - mag) <= 0.05 ? 'contact-aligned' : 'clamped',
    mode: modeLabel,
  };
}

/**
 * WP37-03：动作窗结束后按 speedCap 限速释放二次修正偏移。
 * 与旧 secondaryWindowScale（固定时长 smoothstep 乘性回弹）不同，释放速度不超过 speedCap，
 * 且从 activeEnd 时刻的偏移量线性减到 0，返回位置连续、无快速硬拉回。
 * 实时播放与烘焙共用此纯函数。
 */
export function releaseSecondarySample(endSample, time, activeEnd, speedCap) {
  const base = endSample && typeof endSample === 'object' ? endSample : { active: false, x: 0, z: 0, defenseX: 0, defenseZ: 0 };
  if (base.active === false) return { ...base, x: 0, z: 0, defenseX: 0, defenseZ: 0, released: true, releaseRemaining: 0 };
  const t = num(time, null);
  const end = num(activeEnd, 0);
  const elapsed = t === null ? 0 : Math.max(0, t - end);
  // 释放速度按“双方相对修正总量”计；WP38 双人分担时 attack/defense 各按同一比例衰减。
  const attackMag = Math.hypot(num(base.x, 0), num(base.z, 0));
  const defenseMag = Math.hypot(num(base.defenseX, 0), num(base.defenseZ, 0));
  const endMag = Math.max(Math.abs(num(base.appliedCorrection, 0)), attackMag + defenseMag);
  const cap = Math.max(0.1, num(speedCap, W10_SECONDARY_DEFAULT_SPEED));
  if (elapsed <= 1e-9) return { ...base, released: false, releaseRemaining: endMag };
  if (endMag < 1e-6) return { ...base, x: 0, z: 0, defenseX: 0, defenseZ: 0, appliedCorrection: 0, active: false, released: true, releaseRemaining: 0 };
  const remaining = Math.max(0, endMag - cap * elapsed);
  if (remaining <= 1e-6) {
    return { ...base, x: 0, z: 0, defenseX: 0, defenseZ: 0, appliedCorrection: 0, active: false, released: true, releaseRemaining: 0 };
  }
  const ratio = remaining / endMag;
  return {
    ...base,
    x: num(base.x, 0) * ratio,
    z: num(base.z, 0) * ratio,
    defenseX: num(base.defenseX, 0) * ratio,
    defenseZ: num(base.defenseZ, 0) * ratio,
    appliedCorrection: remaining,
    released: true,
    releaseRemaining: remaining,
  };
}

/**
 * 烘焙指纹只包含会改变水平补偿曲线的语义输入；刻意不包含节点 id，
 * 因为工程宏重建可能换 id，但同时间/同动作/同 path 的节点仍是同一语义端点。
 */
export function combatBakeFingerprint(input = {}) {
  const edge = input.edge || {};
  const payload = {
    v: W10_BAKE_FINGERPRINT_VERSION,
    sv: W10_SECONDARY_SOLVER_VERSION,
    distance: num(edge.distance, W10_DEFAULT_CONTACT_DISTANCE),
    attackContactAt: num(edge.attackContactAt, null),
    defenseContactAt: num(edge.defenseContactAt, null),
    weights: {
      attack: num(input.weights?.attack, 1),
      defense: num(input.weights?.defense, 0),
    },
    warp: {
      in: num(input.warpIn, W10_DEFAULT_WARP_IN_SECONDS),
      out: num(input.warpOut, W10_DEFAULT_WARP_OUT_SECONDS),
    },
    // WP38：仅显式开启 clash 双人分担时纳入指纹；默认 0 不增键。
    ...(num(input.defenseShare, 0) > 1e-6 ? { defenseShare: round6(clamp01(num(input.defenseShare, 0))) } : {}),
    // WP21-W10-1：仅新 edge 带档案字段时纳入指纹；旧 edge 不增键，保持历史指纹形状不变。
    ...(edge.engagementMode || edge.profileId || edge.maxCorrection !== undefined
      ? {
        engagementMode: edge.engagementMode || null,
        profileId: edge.profileId || null,
        maxCorrection: num(edge.maxCorrection, null),
      }
      : {}),
    // WP21-W10-3：仅带动态距离配置时纳入指纹；旧 edge 保持历史指纹形状不变。
    ...(edge.distancePreset || (Array.isArray(edge.distanceKeys) && edge.distanceKeys.length)
      ? {
        distancePreset: normalizeDistancePreset(edge.distancePreset),
        distanceKeys: normalizeDistanceKeys(edge.distanceKeys),
      }
      : {}),
    attack: bakeNodeFingerprint(input.attack, input.attackTrackId, edge.attackContactAt),
    defense: bakeNodeFingerprint(input.defense, input.defenseTrackId, edge.defenseContactAt),
  };
  return `w10bake:${W10_BAKE_FINGERPRINT_VERSION}:${fnv1a32(stableJson(payload))}`;
}

function bakeEnvelopeAtTime(node, contactAt, time, warpIn, warpOut, freezeEndAt = null) {
  const start = num(node?.time, null);
  const duration = num(node?.duration, null);
  const contact = num(contactAt, null);
  if (start === null || duration === null || contact === null || time < start || time > start + duration) return 0;
  const end = start + duration;
  // W11 WP-04 / B-05：冻结窗 [contact, freezeEnd] 内保持峰值 1，衰减从 freezeEnd 起算。
  // 未传 freezeEnd（旧调用/无冻结动作）时 freezeEnd===contact，逐点保持旧曲线。
  const freezeEnd = Math.min(end, Math.max(contact, num(freezeEndAt, contact) ?? contact));
  const winIn = Math.min(warpIn, Math.max(0, contact - start));
  const winOut = Math.min(warpOut, Math.max(0, end - freezeEnd));
  if (time < contact) {
    if (winIn <= 0) return time >= contact - 1e-6 ? 1 : 0;
    return smoothstep((time - (contact - winIn)) / winIn);
  }
  if (time <= freezeEnd) return 1;
  if (time > freezeEnd) {
    if (winOut <= 0) return time <= freezeEnd + 1e-6 ? 1 : 0;
    return 1 - smoothstep((time - freezeEnd) / winOut);
  }
  return 1;
}

function bakeWindowTimes(node, contactAt, warpIn, warpOut, sampleHz, freezeEndAt = null) {
  const start = num(node?.time, null);
  const duration = num(node?.duration, null);
  const contact = num(contactAt, null);
  if (start === null || duration === null || contact === null || duration <= 0) return [];
  const end = start + duration;
  const freezeEnd = Math.min(end, Math.max(contact, num(freezeEndAt, contact) ?? contact));
  const winIn = Math.min(warpIn, Math.max(0, contact - start));
  const winOut = Math.min(warpOut, Math.max(0, end - freezeEnd));
  const windowStart = contact - winIn;
  const windowEnd = freezeEnd + winOut;
  const step = 1 / Math.max(1, num(sampleHz, W10_BAKE_SAMPLE_HZ));
  const times = [windowStart, contact, freezeEnd, windowEnd];
  for (let t = windowStart; t < windowEnd; t += step) times.push(t);
  return [...new Set(times
    .filter((t) => t >= start - 1e-6 && t <= end + 1e-6)
    .map((t) => round6(Math.min(end, Math.max(start, t)))))]
    .sort((a, b) => a - b);
}

function positionForBake(resolver, role, trackId, node, time) {
  if (typeof resolver === 'function') {
    const resolved = callPositionResolver(resolver, { role, trackId, node, time });
    if (resolved) return vector3(resolved);
  }
  return vector3(node?.position || [0, 0, 0]);
}

/**
 * 把一条 edge 的实时接触补偿采样成稀疏但足够密的水平 root offset 曲线。
 * 曲线是 W10 派生数据，不是 walk path，也不修改原始节点 position。
 */
export function buildCombatEdgeBake(input = {}) {
  const edge = input.edge;
  const attack = input.attack;
  const defense = input.defense;
  if (!edge?.id || !attack?.id || !defense?.id) {
    return { ok: false, code: 'bake-endpoint-missing', curves: { attack: [], defense: [] } };
  }
  const attackContactAt = num(edge.attackContactAt, null);
  const defenseContactAt = num(edge.defenseContactAt, null);
  if (attackContactAt === null || defenseContactAt === null) {
    return { ok: false, code: 'bake-contact-unresolved', curves: { attack: [], defense: [] } };
  }
  // WP21-W10-1：烘焙前解析档案；投掷/飞行类不做近战根位移 warp（显式拒绝，不静默烘焙 1.6 拉扯）。
  const engagementPair = resolvePairEngagement(
    edge.metadata?.attackType || attack.type,
    edge.metadata?.defenseType || defense.type,
    { engagementMode: edge.engagementMode },
  );
  if (engagementPair.ok && (!engagementPair.supportsRootWarp || engagementPair.mode === 'thrown')) {
    return {
      ok: false,
      code: 'w10-thrown-no-root-warp',
      errors: [{ code: 'w10-thrown-no-root-warp', mode: engagementPair.mode }],
      warnings: [{ code: 'w10-thrown-no-root-warp', mode: engagementPair.mode }],
      curves: { attack: [], defense: [] },
    };
  }
  const profileLimit = engagementPair.ok ? {
    mode: engagementPair.mode,
    supportsRootWarp: engagementPair.supportsRootWarp,
    maxCorrection: num(edge.maxCorrection, engagementPair.maxCorrection),
    minRange: engagementPair.minRange,
    maxRange: engagementPair.maxRange,
  } : null;

  const desiredDistance = num(edge.distance, num(profileLimit?.contactDistance, num(engagementPair.ok ? engagementPair.contactDistance : null, W10_DEFAULT_CONTACT_DISTANCE)));
  // WP21-W10-3：动态距离曲线的 dt 范围会扩展烘焙窗口，避免曲线后段被旧 0.35s 包络截断。
  const curveWindow = distanceCurveWindow(edge, { baseDistance: desiredDistance });
  const warpIn = Math.max(num(input.warpIn, W10_DEFAULT_WARP_IN_SECONDS), curveWindow.before);
  const warpOut = Math.max(num(input.warpOut, W10_DEFAULT_WARP_OUT_SECONDS), curveWindow.after);
  const sampleHz = num(input.sampleHz, W10_BAKE_SAMPLE_HZ);
  const weights = input.weights && typeof input.weights === 'object'
    ? { attack: num(input.weights.attack, 1), defense: num(input.weights.defense, 0) }
    : { attack: 1, defense: 0 };
  const resolvePosition = input.positionResolver || null;
  let limitedSampleCount = 0;
  let outOfRangeSampleCount = 0;
  let maxAppliedOffset = 0;

  const sampleRole = (role) => {
    const isAttack = role === 'attack';
    const node = isAttack ? attack : defense;
    const trackId = isAttack ? input.attackTrackId : input.defenseTrackId;
    const contactAt = isAttack ? attackContactAt : defenseContactAt;
    const freezeEndAt = isAttack
      ? num(edge.attackFreezeEnd, contactAt)
      : num(edge.defenseFreezeEnd, contactAt);

    // WP33/WP37：默认（非 recoil/非显式 weights.defense>0）走与实时完全相同的二次修正求解器采样，
    // 含 WP37-03 动态距离曲线、当前连线追击与动作窗后限速释放，避免烘焙与实时两套模型。
    if (!usesLegacyCurveSemantics(edge, weights)) {
      const posForSample = (r, time) => {
        const n = r === 'attack' ? attack : defense;
        const tid = r === 'attack' ? input.attackTrackId : input.defenseTrackId;
        return positionForBake(resolvePosition, r, tid, n, time);
      };
      const speedCap = num(input.speedCap, resolveSecondarySpeedCap(edge, attack));
      const activeEnd = Math.max(
        num(attack.time, 0) + Math.max(0, num(attack.duration, 0)),
        num(defense.time, 0) + Math.max(0, num(defense.duration, 0)),
      );
      const secOpts = {
        edge, attack, defense,
        mode: engagementPair.ok ? engagementPair.mode : 'melee_weapon',
        intent: engagementPair.ok ? (engagementPair.defenseIntent || (engagementPair.mode === 'evade_weapon' ? 'evade' : 'clash')) : 'clash',
        desiredDistance,
        desiredDistanceAt: (tt) => desiredDistanceAt(edge, tt, {
          contactAt: defenseContactAt,
          baseDistance: desiredDistance,
          fallbackDistance: W10_DEFAULT_CONTACT_DISTANCE,
        }) ?? desiredDistance,
        maxCorrection: num(edge.maxCorrection, num(profileLimit?.maxCorrection, 3.0)),
        minRange: num(profileLimit?.minRange, 0.7),
        maxRange: num(profileLimit?.maxRange, 3.0),
        speedCap,
        defenseShare: num(input.defenseShare, 0),
        // WP38 修正：与实时同源，从攻守双方动作都开始的时刻起算预算与介入，
        // 避免前一对收尾期间后一对提前叠加偏移。
        t0: Math.max(num(attack.time, 0), num(defense.time, num(attack.time, 0))),
        sampleBasePos: posForSample,
      };
      const sampleRawAt = (time) => computeSecondaryMotionSample({ ...secOpts, time });
      const sampleAtTime = (time) => {
        const raw = sampleRawAt(time);
        if (time <= activeEnd + 1e-9) return raw;
        return releaseSecondarySample(sampleRawAt(activeEnd), time, activeEnd, speedCap);
      };
      const releaseEnd = activeEnd + Math.max(0, secOpts.maxCorrection) / Math.max(0.1, speedCap);
      const winEnd = Math.max(
        releaseEnd + 0.15,
        Math.max(attackContactAt, defenseContactAt) + warpOut + 0.35,
      );
      const step = 1 / Math.max(1, sampleHz);
      const times = [];
      for (let t = secOpts.t0; t <= winEnd + 1e-6; t += step) times.push(Math.min(winEnd, t));
      for (const anchorT of [activeEnd, releaseEnd, winEnd]) {
        if (anchorT >= secOpts.t0 - 1e-6 && anchorT <= winEnd + 1e-6) times.push(anchorT);
      }
      times.sort((a, b) => a - b);
      const uniqueTimes = times.filter((v, i) => i === 0 || Math.abs(v - times[i - 1]) > 1e-5);
      const keys = [];
      for (const time of uniqueTimes) {
        const s = sampleAtTime(time);
        if (s.correctionLimited) limitedSampleCount += 1;
        if (s.outOfRange) outOfRangeSampleCount += 1;
        const kx = isAttack ? (s.x || 0) : (s.defenseX || 0);
        const kz = isAttack ? (s.z || 0) : (s.defenseZ || 0);
        maxAppliedOffset = Math.max(maxAppliedOffset, Math.hypot(kx, kz));
        keys.push({ t: round6(time), x: round6(kx), z: round6(kz), e: s.active ? 1 : 0 });
      }
      return { keys, solved: null };
    }

    const times = bakeWindowTimes(node, contactAt, warpIn, warpOut, sampleHz, freezeEndAt);
    const keys = [];
    let lastSolved = null;

    for (const time of times) {
      const attackPosition = positionForBake(resolvePosition, 'attack', input.attackTrackId, attack, time);
      const defensePosition = positionForBake(resolvePosition, 'defense', input.defenseTrackId, defense, time);
      const sampleDistance = desiredDistanceAt(edge, time, {
        contactAt: defenseContactAt,
        baseDistance: desiredDistance,
        fallbackDistance: W10_DEFAULT_CONTACT_DISTANCE,
      }) ?? desiredDistance;
      const rawSolved = solveContactAlignment({
        attackPosition,
        defensePosition,
        desiredDistance: sampleDistance,
        weights,
      });
      if (!rawSolved.ok) {
        if (rawSolved.code === 'coincident-position') {
          keys.push({ t: round6(time), x: 0, z: 0, e: 0 });
          continue;
        }
        return { error: rawSolved, keys: [] };
      }
      const solved = profileLimit ? limitAlignmentCorrection(rawSolved, profileLimit) : rawSolved;
      if (solved.correctionLimited) limitedSampleCount += 1;
      if (profileLimit && (rawSolved.currentDistance < profileLimit.minRange - 1e-6
        || rawSolved.currentDistance > profileLimit.maxRange + 1e-6)) {
        outOfRangeSampleCount += 1;
      }
      if (isAttack) {
        maxAppliedOffset = Math.max(maxAppliedOffset, Math.hypot(solved.attackDelta.x, solved.attackDelta.z));
      } else {
        maxAppliedOffset = Math.max(maxAppliedOffset, Math.hypot(solved.defenseDelta.x, solved.defenseDelta.z));
      }
      lastSolved = solved;
      const envelope = bakeEnvelopeAtTime(node, contactAt, time, warpIn, warpOut, freezeEndAt);
      const delta = isAttack ? solved.attackDelta : solved.defenseDelta;
      keys.push({
        t: round6(time),
        x: round6(delta.x * envelope),
        z: round6(delta.z * envelope),
        e: round6(envelope),
      });
    }
    return { keys, solved: lastSolved };
  };

  const attackResult = sampleRole('attack');
  if (attackResult.error) {
    return { ok: false, code: attackResult.error.code || 'bake-solve-failed', errors: [attackResult.error] };
  }
  const defenseResult = sampleRole('defense');
  if (defenseResult.error) {
    return { ok: false, code: defenseResult.error.code || 'bake-solve-failed', errors: [defenseResult.error] };
  }

  const fingerprint = combatBakeFingerprint({
    edge,
    attack,
    defense,
    attackTrackId: input.attackTrackId,
    defenseTrackId: input.defenseTrackId,
    weights,
    defenseShare: num(input.defenseShare, 0),
    warpIn,
    warpOut,
  });
  const warnings = [];
  if (limitedSampleCount > 0) {
    warnings.push({ code: 'w10-out-of-range', kind: 'limited', limitedSampleCount, maxCorrection: profileLimit?.maxCorrection ?? 0 });
  }
  if (outOfRangeSampleCount > 0) {
    warnings.push({ code: 'w10-out-of-range', kind: 'base-range', outOfRangeSampleCount });
  }

  return {
    ok: true,
    bake: {
      schema: W10_BAKE_SCHEMA,
      fingerprint,
      fingerprintVersion: W10_BAKE_FINGERPRINT_VERSION,
      distance: desiredDistance,
      weights,
      ...(num(input.defenseShare, 0) > 1e-6 ? { defenseShare: round6(clamp01(num(input.defenseShare, 0))) } : {}),
      warp: { in: warpIn, out: warpOut },
      curves: {
        attack: attackResult.keys,
        defense: defenseResult.keys,
      },
    },
    engagement: engagementPair.ok ? {
      mode: engagementPair.mode,
      profileId: engagementPair.profileId,
      range: { min: engagementPair.minRange, max: engagementPair.maxRange },
      maxCorrection: profileLimit?.maxCorrection ?? 0,
    } : null,
    diagnostics: { limitedSampleCount, outOfRangeSampleCount, maxAppliedOffset: round6(maxAppliedOffset) },
    warnings,
  };
}

/** 线性采样某一端的烘焙偏移；曲线窗口外返回零偏移。 */
export function sampleCombatBakeCurve(curve, time) {
  const keys = Array.isArray(curve) ? curve : [];
  const t = num(time, null);
  if (!keys.length || t === null) return { x: 0, z: 0, e: 0 };
  if (t <= keys[0].t) return { x: keys[0].x, z: keys[0].z, e: keys[0].e ?? 0 };
  const last = keys[keys.length - 1];
  if (t >= last.t) return { x: last.x, z: last.z, e: last.e ?? 0 };

  for (let i = 0; i < keys.length - 1; i += 1) {
    const a = keys[i];
    const b = keys[i + 1];
    if (t >= a.t && t <= b.t) {
      const span = b.t - a.t;
      const alpha = span > 1e-9 ? (t - a.t) / span : 0;
      return {
        x: round6(a.x + (b.x - a.x) * alpha),
        z: round6(a.z + (b.z - a.z) * alpha),
        e: round6((a.e ?? 0) + ((b.e ?? 0) - (a.e ?? 0)) * alpha),
      };
    }
  }
  return { x: 0, z: 0, e: 0 };
}

export function isCombatBakeCurrent(bake, input = {}) {
  const normalized = normalizeCombatBake(bake);
  if (!normalized) return false;
  if (normalized.fingerprintVersion !== W10_BAKE_FINGERPRINT_VERSION) return false;
  const expected = combatBakeFingerprint({
    ...input,
    weights: normalized.weights,
    defenseShare: normalized.defenseShare ?? 0,
    warpIn: normalized.warp?.in,
    warpOut: normalized.warp?.out,
  });
  return normalized.fingerprint === expected;
}

/**
 * 把已存在节点从一条人物轴移到另一条人物轴。
 * 保持 node.id、动作时间、duration、宏字段和 W10 edge 不变；只改所属 track/characterId。
 * 这是“三人时把已锚定端点换到另一轴”的数据操作，不复制第二个动作节点。
 */
export function moveNodeBetweenTracks(host, nodeId, targetTrackId, options = {}) {
  if (!host || !Array.isArray(host.tracks)) return { ok: false, code: 'host-tracks-missing' };
  const target = host.tracks.find((t) => String(t.id) === String(targetTrackId));
  if (!target) return { ok: false, code: 'target-track-missing', targetTrackId };

  let sourceTrack = null;
  let index = -1;
  let node = null;
  for (const track of host.tracks) {
    const i = (track.nodes || []).findIndex((n) => String(n.id) === String(nodeId));
    if (i >= 0) {
      sourceTrack = track;
      index = i;
      node = track.nodes[i];
      break;
    }
  }
  if (!node || !sourceTrack) return { ok: false, code: 'node-not-found', nodeId };
  if (sourceTrack === target) return { ok: true, moved: false, node, fromTrackId: sourceTrack.id, toTrackId: target.id };

  sourceTrack.nodes.splice(index, 1);
  node.characterId = target.id;
  // W9/coverage 的部分投影会读 metadata.characterId；仅在旧数据显式带有该镜像时同步，
  // 不主动给没有 metadata 的节点发明嵌套对象。所属 track 仍是主真源。
  if (node.metadata && typeof node.metadata === 'object'
    && Object.prototype.hasOwnProperty.call(node.metadata, 'characterId')) {
    node.metadata.characterId = target.id;
  }
  if (options.time !== undefined) node.time = num(options.time, node.time);
  if (!Array.isArray(target.nodes)) target.nodes = [];
  target.nodes.push(node);
  target.nodes.sort((a, b) => a.time - b.time);

  return {
    ok: true,
    moved: true,
    node,
    fromTrackId: sourceTrack.id,
    toTrackId: target.id,
  };
}

/** 汇总一条 edge 的接触时间、距离求解和双方 warp 曲线，供后续播放适配器消费。 */
export function buildCombatAlignmentPlan(input = {}) {
  const {
    edge, attack, defense, attackMeta = null, defenseMeta = null,
    attackPosition = null, defensePosition = null, profiles = {},
    weights = undefined, warpIn, warpOut,
  } = input;

  const validation = validateCombatPair({ attack, defense, attackMeta, defenseMeta });
  if (!validation.ok) return { ok: false, ...validation };

  const aPos = vector3(attackPosition || attack.position || { x: attack.characterId ? 0 : 0 });
  const dPos = vector3(defensePosition || defense.position || { x: 0 });
  const pair = validation.engagement || resolvePairEngagement(attack.type, defense.type, {
    attackMeta, defenseMeta, engagementMode: edge?.engagementMode,
  });
  const desiredBase = num(edge?.distance, null)
    ?? num(pair?.contactDistance, combatDistanceForPair(attack.type, defense.type, profiles));
  const desiredDistance = desiredDistanceAt(edge, num(validation.defenseContactAt, num(validation.attackContactAt, 0)), {
    contactAt: num(validation.defenseContactAt, num(validation.attackContactAt, 0)),
    baseDistance: desiredBase,
    fallbackDistance: desiredBase,
  }) ?? desiredBase;
  const feasibility = checkCombatFeasibility({
    attackType: attack.type,
    defenseType: defense.type,
    edge,
    attackPosition: aPos,
    defensePosition: dPos,
    desiredDistance,
    positionBasis: input.positionBasis || 'static',
  });

  const rawSolve = solveContactAlignment({
    attackPosition: aPos,
    defensePosition: dPos,
    desiredDistance,
    weights,
  });
  if (!rawSolve.ok) return { ok: false, errors: [{ code: rawSolve.code }], validation, solve: rawSolve, feasibility };
  // WP21-W10-1：按档案限幅；thrown/超出允许修正不再全量瞬移。
  const solve = pair?.ok ? limitAlignmentCorrection(rawSolve, {
    supportsRootWarp: pair.supportsRootWarp,
    maxCorrection: num(edge?.maxCorrection, pair.maxCorrection),
  }) : rawSolve;

  const attackWarp = buildAlignmentWarp({
    node: attack,
    contactAt: validation.attackContactAt,
    delta: solve.attackDelta,
    warpIn,
    warpOut,
  });
  const defenseWarp = buildAlignmentWarp({
    node: defense,
    contactAt: validation.defenseContactAt,
    delta: solve.defenseDelta,
    warpIn,
    warpOut,
  });
  const warnings = [...validation.warnings];
  if (feasibility.warning && !warnings.some((w) => w.code === feasibility.warning.code)) {
    warnings.push({ ...feasibility.warning, positionBasis: feasibility.positionBasis });
  }
  if (solve.correctionLimited && !warnings.some((w) => w.code === 'w10-correction-limited')) {
    warnings.push({
      code: 'w10-correction-limited',
      requestedCorrection: solve.requestedCorrection,
      appliedCorrection: solve.appliedCorrection,
      maxCorrection: num(edge?.maxCorrection, pair?.maxCorrection ?? 0),
    });
  }

  return {
    ok: true,
    edgeId: edge?.id || edgeIdFor(attack.id, defense.id),
    bridgeId: edge?.bridgeId || bridgeIdFor(defense.id),
    contact: {
      attackAt: validation.attackContactAt,
      defenseAt: validation.defenseContactAt,
      drift: validation.contactDrift,
    },
    distance: desiredDistance,
    engagement: pair?.ok ? {
      mode: pair.mode,
      profileId: pair.profileId,
      range: { min: pair.minRange, max: pair.maxRange },
      maxCorrection: pair.maxCorrection,
      supportsRootWarp: pair.supportsRootWarp,
    } : null,
    feasibility,
    solve,
    warps: [attackWarp, defenseWarp].filter((w) => w.ok),
    warnings,
  };
}
