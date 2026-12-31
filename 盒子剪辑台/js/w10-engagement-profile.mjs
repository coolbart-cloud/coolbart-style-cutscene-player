/**
 * w10-engagement-profile.mjs — WP21-W10-1 W10 有效距离/交战模式档案（纯数据表 + 纯函数）
 *
 * 存在理由：
 *   W10 旧内核只认 W10_DEFAULT_CONTACT_DISTANCE=1.6，不管两人相隔 2 格还是 8 格都硬拉到 1.6。
 *   本模块把“这一下够不够得着、是什么交战模式”集中为从 node-registry 派生的档案层：
 *     - melee_weapon：现有持械攻防，默认 contactDistance 1.6 保持旧行为
 *     - melee_unarmed：徒手最小集（attack/kick/uppercut 攻，dodge/backstep 守；hit/combo 不充当配对防守）
 *     - thrown：飞行投掷类攻击/接掷防守（throw_light/throw_heavy/boomerang_throw 等），
 *       supportsRootWarp=false，不参与 1.6 近战根位移 warp
 *   不修改 node-registry 旧动作定义（旧四动作只增不改）；不改宏 DSL；不写时间线。
 *
 * 档案可被显式 overrides 数据表覆盖（key=actionType 或 '*'），便于后续扩展，不写单样例 if。
 */

import { ACTION_TYPE_KEYS, getActionMeta } from './node-registry.js?v=202612292140';
import { DEFENSE_MOBILITY_TABLE } from './defense-mobility.mjs?v=202612292140';

export const W10_ENGAGEMENT_SCHEMA = 'voxel.w10-engagement-profile/v1';
export const W10_PROFILE_PHASE_FALLBACK = 0.5;

/** 投掷/飞行类：不走近战根位移 warp。数据表，单一真源。 */
export const W10_THROWN_ACTION_TYPES = Object.freeze([
  'throw_light',
  'throw_heavy',
  'boomerang_throw',
  'lob_dive',
  'ground_skimmer',
  'hover_threat',
  'throw_reclaim',
  // 接掷/转身卸掷/弃械迎击：防守的是来袭飞行物，不对近身根位移做 1.6 warp
  'catch_return',
  'turn_deflect',
  'cast_counter',
]);

/** 徒手最小集（只在此范围纳入配对；不改这些动作的动画/propScript）。 */
export const W10_UNARMED_ATTACK_TYPES = Object.freeze(['attack', 'kick', 'uppercut']);
export const W10_UNARMED_DEFENSE_TYPES = Object.freeze(['dodge', 'backstep']);
/** 明确不作为配对防守/组合的旧动作：保留数据声明，防止误用。 */
export const W10_NON_PAIRABLE_ACTION_TYPES = Object.freeze({
  hit: '受击结果动作，不是防守承接',
  combo: '连击组合，后续单列，不作为 W10 二元防守',
});

export const W10_ENGAGEMENT_BASE = Object.freeze({
  melee_weapon: Object.freeze({
    mode: 'melee_weapon',
    contactDistance: 1.6,
    minRange: 0.7,
    maxRange: 3.0,
    // 保留旧 W10 在 4m 基线（需 2.4m 修正）下的完整对齐；同时禁止 8m 基线的 6.4m 一次性瞬移。
    maxCorrection: 3.0,
    supportsRootWarp: true,
  }),
  melee_unarmed: Object.freeze({
    mode: 'melee_unarmed',
    contactDistance: 1.1,
    minRange: 0.5,
    maxRange: 2.0,
    maxCorrection: 1.0,
    supportsRootWarp: true,
  }),
  thrown: Object.freeze({
    mode: 'thrown',
    contactDistance: null,
    minRange: 2.0,
    maxRange: 14.0,
    maxCorrection: 0,
    supportsRootWarp: false,
  }),
  // WP26-B：闪避/脱出类防守不与攻击方做接触锁；由防守方获得侧让/后撤位移，
  // contactDistance 仅作为攻击方默认基准距离保留给 UI 读取，不参与接触求解。
  evade_weapon: Object.freeze({
    mode: 'evade_weapon',
    contactDistance: 1.6,
    minRange: 0.7,
    maxRange: 3.0,
    maxCorrection: 3.0,
    supportsRootWarp: true,
    supportsContactLock: false,
  }),
});

/**
 * WP26-B / WP32：守方武器防守意图单一真源（数据表，不写动作 if）。
 * - clash：格挡/招架/卸力，攻守武器在接触点相遇；
 * - evade：闪避/脱出，目标是“打不到”，不做 1.6m 接触锁。
 * 投掷/接返类仍由 W10_THROWN_ACTION_TYPES 在配对层优先判为 thrown。
 * WP32 起由 defense-mobility.mjs 的 DEFENSE_MOBILITY_TABLE 派生（单一事实源）：
 *   evade = 5 个移动防守（retreat_dodge/roll_out/dodge_weapon/dodge/backstep）；
 *   clash = 其余 15 个固定防守（含 near_miss_wrap：贴身缠斗归接触锁，投掷抑制由表内 thrownPropPolicy 覆盖）。
 */
export const W10_DEFENSE_INTENTS = Object.freeze(
  Object.fromEntries(Object.entries(DEFENSE_MOBILITY_TABLE).map(([t, m]) => [t, m.intent]))
);

/**
 * WP26-B：闪避模式位移档案（单位：m，相对攻击连线的侧向/后撤分量）。
 * lateral 为正 = 沿攻击连线的右侧法向；back 为正 = 远离攻击方。
 */
export const W10_EVADE_OFFSETS = Object.freeze({
  dodge_weapon: Object.freeze({ lateral: 0.65, back: 0.10 }),
  retreat_dodge: Object.freeze({ lateral: 0.05, back: 0.65 }),
  roll_out: Object.freeze({ lateral: 0.55, back: 0.45 }),
  near_miss_wrap: Object.freeze({ lateral: 0.35, back: 0.05 }),
});

export function defenseIntentOfAction(actionType) {
  return W10_DEFENSE_INTENTS[actionType] || 'clash';
}

export function evadeOffsetOfAction(actionType) {
  const raw = W10_EVADE_OFFSETS[actionType];
  return raw ? { lateral: Number(raw.lateral) || 0, back: Number(raw.back) || 0 } : null;
}

/**
 * WP26-C：配对态是否抑制防守方 propScript 自造的“来袭武器”事件。
 * 单放（standalone/thrown）保留 solo 演出；近战对峙与闪避配对只允许使用守方自己的手持武器。
 */
/**
 * WP27：守方 propScript 的“来袭武器”键名判定单一真源。
 * 守方自持/自有道具键（bladeB、_broken、攻方 _thrown 等）不属于来袭武器，不得重映射。
 */
export function isIncomingWeaponPropKey(key) {
  if (!key) return false;
  const k = String(key);
  return k === 'blade' || k === '_incoming' || k.endsWith('_incoming');
}

export function shouldSuppressPairedDefenseProp(key, pairMode) {
  if (!isIncomingWeaponPropKey(key)) return false;
  return pairMode === 'melee_weapon' || pairMode === 'melee_unarmed' || pairMode === 'evade_weapon';
}

/**
 * WP27：投掷类（thrown）配对下守方来袭道具的处置策略。
 * - evade 意图（侧闪/撤步/滚地）：守方不该再持有一件来袭武器——全部抑制，真实飞行物保持攻方轨迹；
 * - clash 意图（格挡/卸掷/接返/弃械迎击等）：不再自造第二把来袭剑，重定向到攻方真实 `_<攻方轨>_thrown`，
 *   并把守方接/挡/返的编排相位对齐到攻方真实投掷物的到达时刻（由 cut-player 事件编译后处理执行）。
 */
export function thrownDefensePropPolicy(actionType) {
  // WP32：表内显式覆盖优先（near_miss_wrap 归 clash 但仍让飞行物贴身掠过 → suppress）
  const mob = DEFENSE_MOBILITY_TABLE[actionType];
  if (mob && mob.thrownPropPolicy) return mob.thrownPropPolicy;
  return defenseIntentOfAction(actionType) === 'evade' ? 'suppress' : 'share-attacker-prop';
}

/** 显式覆盖数据表（key=actionType 或 '*'；后续可扩展远程/长柄武器档，不写 if 特判）。 */
export const W10_ENGAGEMENT_OVERRIDES = Object.freeze({});

function num(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function isUnarmedAttackType(actionType, meta) {
  return W10_UNARMED_ATTACK_TYPES.includes(actionType)
    || (meta && meta.stance === 'attack' && meta.weapon == null && meta.needsTarget == null
      && W10_UNARMED_ATTACK_TYPES.includes(actionType));
}

function isUnarmedDefenseType(actionType) {
  return W10_UNARMED_DEFENSE_TYPES.includes(actionType);
}

function isWeaponAttackMeta(meta) {
  return !!meta && meta.stance === 'attack' && meta.weapon === 'held' && meta.needsTarget === true;
}

function isWeaponDefenseMeta(meta) {
  return !!meta && meta.stance === 'defense' && meta.weapon === 'incoming' && meta.needsTarget === true;
}

/** 动作的 W10 角色（只按档案层接受的最小集；不接受 hit/combo/draw_sword 等）。 */
export function engagementRoleOfAction(actionType, metaOverride = null) {
  const meta = metaOverride || getActionMeta(actionType);
  if (!actionType || !meta) return null;
  if (W10_UNARMED_ATTACK_TYPES.includes(actionType)) return 'attack';
  if (isUnarmedDefenseType(actionType)) return 'defense';
  if (isWeaponAttackMeta(meta)) return 'attack';
  if (isWeaponDefenseMeta(meta)) return 'defense';
  return null;
}

export function isEngagementActionEligible(actionType, role, options = {}) {
  const meta = options.meta || getActionMeta(actionType);
  const actualRole = engagementRoleOfAction(actionType, meta);
  if (!actualRole) return false;
  if (role && actualRole !== role) return false;
  return true;
}

function phaseOf(actionType, meta, role, options) {
  const raw = role === 'defense'
    ? num(meta?.blockAt, num(meta?.hitAt, null))
    : num(meta?.hitAt, null);
  if (raw !== null && raw >= 0 && raw <= 1) {
    return { phase: raw, phaseEstimated: false, phaseSource: role === 'defense' && meta?.blockAt != null ? 'blockAt' : 'hitAt' };
  }
  return {
    phase: num(options.phaseFallback, W10_PROFILE_PHASE_FALLBACK),
    phaseEstimated: true,
    phaseSource: 'fallback',
  };
}

function mergeOverride(base, override) {
  if (!override || typeof override !== 'object') return base;
  const merged = { ...base };
  for (const k of ['contactDistance', 'minRange', 'maxRange', 'maxCorrection']) {
    const n = num(override[k], null);
    if (n !== null) merged[k] = n;
  }
  if (typeof override.supportsRootWarp === 'boolean') merged.supportsRootWarp = override.supportsRootWarp;
  if (typeof override.mode === 'string' && override.mode) merged.mode = override.mode;
  if (typeof override.profileId === 'string' && override.profileId) merged.profileId = override.profileId;
  return merged;
}

/**
 * 解析单个动作的交战档案。
 * @param {string} actionType
 * @param {{role?:string, meta?:object, overrides?:object, phaseFallback?:number}} [options]
 */
export function resolveEngagementProfile(actionType, options = {}) {
  const meta = options.meta || getActionMeta(actionType) || null;
  const actualRole = engagementRoleOfAction(actionType, meta);
  const role = options.role || actualRole;
  if (!actionType || !meta || !actualRole) return null;
  if (role !== actualRole) {
    return {
      schema: W10_ENGAGEMENT_SCHEMA,
      profileId: null,
      actionType,
      role,
      actualRole,
      mode: null,
      eligible: false,
      supportsRootWarp: false,
      contactDistance: null,
      minRange: null,
      maxRange: null,
      maxCorrection: 0,
      phase: null,
      phaseEstimated: true,
      phaseSource: 'none',
      warnings: [{ code: 'engagement-role-mismatch', actionType, role, actualRole }],
    };
  }
  const unarmed = W10_UNARMED_ATTACK_TYPES.includes(actionType) || isUnarmedDefenseType(actionType);
  const thrown = W10_THROWN_ACTION_TYPES.includes(actionType);
  const mode = thrown ? 'thrown' : unarmed ? 'melee_unarmed' : 'melee_weapon';
  const overrides = options.overrides || W10_ENGAGEMENT_OVERRIDES;
  let base = { ...W10_ENGAGEMENT_BASE[mode], profileId: mode, mode };
  base = mergeOverride(base, overrides?.[actionType]);
  base = mergeOverride(base, overrides?.['*']);
  const ph = phaseOf(actionType, meta, role, options);
  const warnings = [];
  if (ph.phaseEstimated) {
    warnings.push({ code: 'contact-phase-fallback', role, actionType, phase: ph.phase });
  }
  if (!base.supportsRootWarp) {
    warnings.push({ code: 'w10-thrown-no-root-warp', actionType, mode: base.mode });
  }
  return {
    schema: W10_ENGAGEMENT_SCHEMA,
    profileId: base.profileId || base.mode,
    actionType,
    role,
    mode: base.mode,
    eligible: true,
    contactDistance: base.contactDistance,
    minRange: base.minRange,
    maxRange: base.maxRange,
    maxCorrection: Math.max(0, num(base.maxCorrection, 0)),
    supportsRootWarp: base.supportsRootWarp !== false,
    phase: ph.phase,
    phaseEstimated: ph.phaseEstimated,
    phaseSource: ph.phaseSource,
    warnings,
  };
}

/** 合并一对攻防的档案：取更严格的有效范围/允许修正；任一方 thrown/不支持 warp 则不做根位移。 */
export function resolvePairEngagement(attackType, defenseType, options = {}) {
  const attack = resolveEngagementProfile(attackType, { ...options, meta: options.attackMeta || options.meta, role: 'attack' });
  const defense = resolveEngagementProfile(defenseType, { ...options, meta: options.defenseMeta || options.meta, role: 'defense' });
  if (!attack || !defense || !attack.eligible || !defense.eligible) {
    return {
      ok: false,
      code: 'engagement-profile-unresolved',
      attack,
      defense,
      warnings: [
        ...(attack?.warnings || []),
        ...(defense?.warnings || []),
      ],
    };
  }
  // 兼容旧调用：若显式传 engagementMode 则覆盖结果模式（仍不允许绕过 supportsRootWarp=false）。
  const forcedMode = typeof options.engagementMode === 'string' && W10_ENGAGEMENT_BASE[options.engagementMode]
    ? options.engagementMode : null;
  const modes = [attack.mode, defense.mode];
  const defenseIntent = defenseIntentOfAction(defenseType);
  let mode = forcedMode || (modes.includes('thrown') ? 'thrown'
    : defenseIntent === 'evade' ? 'evade_weapon'
      : modes.includes('melee_unarmed') ? 'melee_unarmed' : 'melee_weapon');
  if (forcedMode !== 'thrown' && modes.includes('thrown')) mode = 'thrown';
  const supportsRootWarp = mode !== 'thrown' && attack.supportsRootWarp && defense.supportsRootWarp;
  const minRange = Math.max(num(attack.minRange, 0), num(defense.minRange, 0));
  const maxRange = Math.min(num(attack.maxRange, Infinity), num(defense.maxRange, Infinity));
  const maxCorrection = Math.min(num(attack.maxCorrection, 0), num(defense.maxCorrection, 0));
  const contactDistance = mode === 'thrown'
    ? null
    : num(attack.contactDistance, num(defense.contactDistance, 1.6));
  const evadeOffset = mode === 'evade_weapon' ? evadeOffsetOfAction(defenseType) : null;
  const weights = mode === 'evade_weapon' ? { attack: 0, defense: 1 } : { attack: 1, defense: 0 };
  const warnings = [...attack.warnings, ...defense.warnings];
  const pairWarn = { code: 'w10-thrown-no-root-warp', attackType, defenseType, mode };
  if (mode === 'thrown' && !warnings.some((w) => w.code === 'w10-thrown-no-root-warp')) {
    warnings.push(pairWarn);
  }
  const out = {
    ok: true,
    schema: W10_ENGAGEMENT_SCHEMA,
    profileId: mode,
    mode,
    defenseIntent,
    patternId: null,
    supportsRootWarp,
    supportsContactLock: mode === 'melee_weapon' || mode === 'melee_unarmed',
    contactDistance,
    evadeOffset,
    weights,
    minRange: Number.isFinite(minRange) ? minRange : 0,
    maxRange: Number.isFinite(maxRange) ? maxRange : 0,
    maxCorrection: Math.max(0, maxCorrection),
    attack,
    defense,
    warnings,
  };
  // WP26-D：配对级显式覆盖（key=`${attackType}::${defenseType}`）优先于动作级/全局默认。
  // 用于同一动作在不同对手下采用不同接触距离/修正上限/位移权重，不写动作特判。
  const overrides = options.overrides || W10_ENGAGEMENT_OVERRIDES;
  const pairKey = `${attackType}::${defenseType}`;
  const pairOverride = overrides && typeof overrides === 'object' ? overrides[pairKey] : null;
  // WP26-D：edge.metadata.w10EngagementOverride 是该配对持久化的覆盖档，优先于全局表。
  const edgeOverride = options.edgeOverride
    || (options.metadata && typeof options.metadata.w10EngagementOverride === 'object'
      ? options.metadata.w10EngagementOverride : null);
  const effectiveOverride = {
    ...(pairOverride && typeof pairOverride === 'object' ? pairOverride : {}),
    ...(edgeOverride && typeof edgeOverride === 'object' ? edgeOverride : {}),
  };
  if (Object.keys(effectiveOverride).length) {
    for (const k of ['contactDistance', 'minRange', 'maxRange', 'maxCorrection']) {
      const v = num(effectiveOverride[k], null);
      if (v !== null) out[k] = k === 'maxCorrection' ? Math.max(0, v) : v;
    }
    if (typeof effectiveOverride.supportsRootWarp === 'boolean') out.supportsRootWarp = effectiveOverride.supportsRootWarp;
    if (typeof effectiveOverride.supportsContactLock === 'boolean') out.supportsContactLock = effectiveOverride.supportsContactLock;
    if (typeof effectiveOverride.profileId === 'string' && effectiveOverride.profileId) out.profileId = effectiveOverride.profileId;
    if (effectiveOverride.weights && typeof effectiveOverride.weights === 'object') {
      out.weights = {
        attack: Math.max(0, num(effectiveOverride.weights.attack, out.weights.attack)),
        defense: Math.max(0, num(effectiveOverride.weights.defense, out.weights.defense)),
      };
    }
    if (effectiveOverride.evadeOffset && typeof effectiveOverride.evadeOffset === 'object') {
      out.evadeOffset = {
        lateral: num(effectiveOverride.evadeOffset.lateral, out.evadeOffset?.lateral ?? 0),
        back: num(effectiveOverride.evadeOffset.back, out.evadeOffset?.back ?? 0),
      };
    }
    out.patternId = pairKey;
  }
  return out;
}

/**
 * 统一位置采样器调用约定（WP21-W10-2）：
 * - 历史单参对象形式 resolver({role,trackId,node,time}) 继续支持；
 * - 多参位置形式 resolver(trackId,node,time,role) 供回放/离线取帧/预检同源使用。
 */
export function callPositionResolver(resolver, args = {}) {
  if (typeof resolver !== 'function') return null;
  if (resolver.length <= 1) return resolver({
    role: args.role, trackId: args.trackId, node: args.node, time: args.time,
  });
  return resolver(args.trackId, args.node, args.time, args.role);
}

/** 单动作默认距离（UI 表单默认值用；thrown 无近战距离时返回 0 让界面留空）。 */
export function defaultDistanceForPair(attackType, defenseType, options = {}) {
  const pair = resolvePairEngagement(attackType, defenseType, options);
  if (pair.ok && Number.isFinite(pair.contactDistance)) return pair.contactDistance;
  const attack = resolveEngagementProfile(attackType, { ...options, role: 'attack' });
  if (attack?.eligible && Number.isFinite(attack.contactDistance)) return attack.contactDistance;
  return null;
}

/**
 * 限幅求解结果：把一次接触的全量位移修正限制在 profile.maxCorrection 内；
 * supportsRootWarp=false（thrown）直接归零。绝不把 8 格拉成 1.6。
 */
export function limitAlignmentCorrection(solved, profile) {
  if (!solved || !solved.ok) return solved;
  const maxCorrection = Math.max(0, num(profile?.maxCorrection, 0));
  const supports = profile?.supportsRootWarp !== false;
  const fullError = num(solved.error, 0);
  const fullMag = Math.abs(fullError);
  const attackOrigin = {
    x: solved.attackTarget.x - solved.attackDelta.x,
    y: solved.attackTarget.y - solved.attackDelta.y,
    z: solved.attackTarget.z - solved.attackDelta.z,
  };
  const defenseOrigin = {
    x: solved.defenseTarget.x - solved.defenseDelta.x,
    y: solved.defenseTarget.y - solved.defenseDelta.y,
    z: solved.defenseTarget.z - solved.defenseDelta.z,
  };
  if (!supports || maxCorrection <= 0 || fullMag <= 1e-9) {
    return {
      ...solved,
      attackDelta: { x: 0, y: 0, z: 0 },
      defenseDelta: { x: 0, y: 0, z: 0 },
      attackTarget: attackOrigin,
      defenseTarget: defenseOrigin,
      capped: fullMag > maxCorrection,
      correctionLimited: true,
      rootWarpSkipped: !supports || maxCorrection <= 0,
      requestedCorrection: fullError,
      appliedCorrection: 0,
    };
  }
  if (fullMag <= maxCorrection + 1e-9) {
    return { ...solved, capped: false, correctionLimited: false, rootWarpSkipped: false, requestedCorrection: fullError, appliedCorrection: fullError };
  }
  const factor = maxCorrection / fullMag;
  const attackDelta = {
    x: solved.attackDelta.x * factor,
    y: solved.attackDelta.y * factor,
    z: solved.attackDelta.z * factor,
  };
  const defenseDelta = {
    x: solved.defenseDelta.x * factor,
    y: solved.defenseDelta.y * factor,
    z: solved.defenseDelta.z * factor,
  };
  // 由原始位置 + 限幅增量重算目标；solved 没有保存原始坐标，用 target - 原始 delta 反推。
  return {
    ...solved,
    attackDelta,
    defenseDelta,
    attackTarget: { x: attackOrigin.x + attackDelta.x, y: attackOrigin.y + attackDelta.y, z: attackOrigin.z + attackDelta.z },
    defenseTarget: { x: defenseOrigin.x + defenseDelta.x, y: defenseOrigin.y + defenseDelta.y, z: defenseOrigin.z + defenseDelta.z },
    capped: true,
    correctionLimited: true,
    rootWarpSkipped: false,
    requestedCorrection: fullError,
    appliedCorrection: Math.sign(fullError) * maxCorrection,
  };
}

function horizontalDistance(a, b) {
  return Math.hypot((b.x ?? 0) - (a.x ?? 0), (b.z ?? 0) - (a.z ?? 0));
}

/**
 * 接触预检：判断 base 位置下这一对攻防是否够得着/模式是否支持；不修改时间线。
 * @param {object} input {attackType, defenseType, edge, attackPosition, defensePosition, positionBasis, overrides}
 */
export function checkCombatFeasibility(input = {}) {
  const attackType = input.attack?.type || input.attackType;
  const defenseType = input.defense?.type || input.defenseType;
  const pair = resolvePairEngagement(attackType, defenseType, {
    overrides: input.overrides,
    engagementMode: input.edge?.engagementMode,
  });
  const positionBasis = input.positionBasis || 'static';
  if (!pair.ok) {
    return {
      ok: false, status: 'unsupported', mode: null,
      baseDistance: null, desiredDistance: null, range: null, maxCorrection: 0,
      positionBasis,
      warning: { code: 'engagement-profile-unresolved', message: '攻防动作不在 W10 有效距离档案内' },
      pair,
    };
  }
  const desiredDistance = num(input.edge?.distance, num(input.desiredDistance, num(pair.contactDistance, null)));
  const range = { min: pair.minRange, max: pair.maxRange };
  const maxCorrection = Math.max(0, num(input.maxCorrectionOverride, num(input.edge?.maxCorrection, pair.maxCorrection)));
  if (!pair.supportsRootWarp || pair.mode === 'thrown') {
    return {
      ok: false, status: 'unsupported', mode: pair.mode,
      baseDistance: null, desiredDistance: null, range, maxCorrection: 0,
      positionBasis,
      warning: { code: 'w10-thrown-no-root-warp', message: '投掷/飞行类不使用近战根位移 warp' },
      pair,
    };
  }
  if (!input.attackPosition || !input.defensePosition || desiredDistance === null) {
    return {
      ok: false, status: 'unsupported', mode: pair.mode,
      baseDistance: null, desiredDistance, range, maxCorrection,
      positionBasis,
      warning: { code: 'w10-feasibility-input-missing', message: '缺少接触时刻的 base 位置或目标距离' },
      pair,
    };
  }
  const baseDistance = horizontalDistance(input.attackPosition, input.defensePosition);
  const error = baseDistance - desiredDistance;
  const neededCorrection = Math.abs(error);
  let status = 'ok';
  const warnings = [];
  if (baseDistance < range.min - 1e-6 || baseDistance > range.max + 1e-6) {
    status = 'out-of-range';
    warnings.push({
      code: 'w10-out-of-range',
      baseDistance: Number(baseDistance.toFixed(4)),
      range,
      message: `接触时基础距离 ${baseDistance.toFixed(2)}m 超出有效范围 ${range.min}~${range.max}m（不会整段瞬移）`,
    });
  } else if (neededCorrection > maxCorrection + 1e-6) {
    status = 'out-of-range';
    warnings.push({
      code: 'w10-out-of-range',
      baseDistance: Number(baseDistance.toFixed(4)),
      desiredDistance,
      neededCorrection: Number(neededCorrection.toFixed(4)),
      maxCorrection,
      message: `接触修正需 ${neededCorrection.toFixed(2)}m > 允许上限 ${maxCorrection}m（只做限幅修正或跳过）`,
    });
  }
  return {
    ok: status === 'ok',
    status,
    mode: pair.mode,
    profileId: pair.profileId,
    baseDistance: Number(baseDistance.toFixed(4)),
    desiredDistance,
    range,
    maxCorrection,
    correction: Number(error.toFixed(4)),
    positionBasis,
    warning: warnings[0] || null,
    warnings,
    pair,
  };
}

export const W10_ENGAGEMENT_CATALOG = Object.freeze({
  actionTypes: W10_THROWN_ACTION_TYPES,
  unarmedAttack: W10_UNARMED_ATTACK_TYPES,
  unarmedDefense: W10_UNARMED_DEFENSE_TYPES,
  nonPairable: W10_NON_PAIRABLE_ACTION_TYPES,
  modes: Object.freeze(Object.keys(W10_ENGAGEMENT_BASE)),
  registryActionCount: ACTION_TYPE_KEYS.length,
});

/**
 * WP21-W10-3：动态接触距离预设（相对接触时刻 dt 的偏移量，最终距离 = base + offset）。
 * distanceKeys 显式给出绝对距离时会覆盖预设。数据表驱动，不写动作特判。
 */
export const W10_DISTANCE_PRESET_TABLE = Object.freeze({
  single: Object.freeze({
    id: 'single',
    label: '单次接触',
    keys: Object.freeze([]),
  }),
  hold: Object.freeze({
    id: 'hold',
    label: '贴身缠斗',
    keys: Object.freeze([
      { dt: -0.35, offset: 0.35 },
      { dt: -0.1, offset: 0 },
      { dt: 0.3, offset: 0 },
      { dt: 0.7, offset: 0.4 },
    ]),
  }),
  recoil: Object.freeze({
    id: 'recoil',
    label: '命中回弹',
    keys: Object.freeze([
      { dt: -0.3, offset: 0.25 },
      { dt: 0, offset: 0 },
      { dt: 0.25, offset: 0.55 },
      { dt: 0.6, offset: 0.25 },
    ]),
  }),
});

export const W10_DISTANCE_KEY_LIMIT = 128;
export const W10_MIN_DESIRED_DISTANCE = 0.2;
/** WP25：极简配对控件用平均接近/远离速度生成 distanceKeys，不新增第二套距离模型。 */
export const W10_PAIR_SPEED_MAX = 3;
/** WP26-E：默认使用完整动作重叠窗反推平均速度（不再固定截 0.6s），8s 仅作工程上限。 */
export const W10_PAIR_CURVE_MAX_WINDOW = 8.0;
export const W10_PAIR_DIRECTIONS = Object.freeze({ approach: 'approach', separate: 'separate' });

export function normalizePairDirection(value) {
  const id = String(value ?? '').trim();
  return id === 'approach' || id === 'separate' ? id : null;
}

/**
 * WP25：由“相近/相离 + 平均相对速度”生成显式距离键。
 * - 相近：接触前从 base+speed*before 线性收拢到 base（只改接触前窗口）；
 * - 相离：接触后从 base 线性拉大到 base+speed*after（只改接触后窗口）；
 * - speed=0：不生成 keys，回到固定接触距离；方向仍可作为 UI 偏好保存在 metadata。
 * 返回的是绝对距离键（dt 相对共同接触时刻），可直接交给现有 desiredDistanceAt / 播放求解。
 */
export function buildPairSpeedCurve(input = {}) {
  const baseDistance = num(input.baseDistance, null);
  if (baseDistance === null || baseDistance <= 0) {
    return { ok: false, code: 'w10-curve-base-invalid', baseDistance: input.baseDistance };
  }
  const direction = normalizePairDirection(input.direction) || 'approach';
  const rawSpeed = num(input.speed, 0);
  const speed = Math.max(0, Math.min(W10_PAIR_SPEED_MAX, rawSpeed ?? 0));
  if (speed <= 1e-6) {
    return {
      ok: true,
      active: false,
      direction,
      speed: 0,
      before: 0,
      after: 0,
      peakDelta: 0,
      keys: [],
      source: 'none',
    };
  }
  const before = Math.max(0, num(input.before, 0) ?? 0);
  const after = Math.max(0, num(input.after, 0) ?? 0);
  if (direction === 'approach') {
    if (before <= 0.02) {
      return { ok: false, code: 'w10-curve-window-empty', direction, before, after, speed };
    }
    const peakDelta = Number((speed * before).toFixed(4));
    const keys = normalizeDistanceKeys([
      { dt: -before, distance: baseDistance + peakDelta },
      { dt: 0, distance: baseDistance },
    ]);
    return {
      ok: true,
      active: true,
      direction,
      speed,
      before: Number(before.toFixed(4)),
      after: 0,
      peakDelta,
      keys,
      source: 'speed',
    };
  }
  if (after <= 0.02) {
    return { ok: false, code: 'w10-curve-window-empty', direction, before, after, speed };
  }
  const peakDelta = Number((speed * after).toFixed(4));
  const keys = normalizeDistanceKeys([
    { dt: 0, distance: baseDistance },
    { dt: after, distance: baseDistance + peakDelta },
  ]);
  return {
    ok: true,
    active: true,
    direction,
    speed,
    before: 0,
    after: Number(after.toFixed(4)),
    peakDelta,
    keys,
    source: 'speed',
  };
}

/**
 * WP43-4：相近 + 相离双轴同曲线构建（两条调节轴共存，互不覆盖）。
 * - 相近轴（approach）：接触前 `-before` 秒从 base+approachSpeed*before 线性收拢到 base；
 * - 相离轴（separate）：接触后 `+after` 秒从 base 线性拉开到 base+separateSpeed*after；
 * - 任一轴速度为 0 时该轴不生成键；两轴都无速度时返回 active:false 空键。
 * 产出仍是现有 distanceKeys 绝对距离键，播放端 desiredDistanceAt / 二次修正求解器无需改口径。
 */
export function buildPairDualAxisCurve(input = {}) {
  const baseDistance = num(input.baseDistance, null);
  if (baseDistance === null || baseDistance <= 0) {
    return { ok: false, code: 'w10-curve-base-invalid', baseDistance: input.baseDistance };
  }
  const clampSpeed = (v) => Math.max(0, Math.min(W10_PAIR_SPEED_MAX, num(v, 0) ?? 0));
  const approachSpeed = clampSpeed(input.approachSpeed ?? input.approach?.speed ?? 0);
  const separateSpeed = clampSpeed(input.separateSpeed ?? input.separate?.speed ?? 0);
  const before = Math.max(0, num(input.before ?? input.approach?.before, 0) ?? 0);
  const after = Math.max(0, num(input.after ?? input.separate?.after, 0) ?? 0);
  const rawKeys = [];
  const approachActive = approachSpeed > 1e-6 && before > 0.02;
  const separateActive = separateSpeed > 1e-6 && after > 0.02;
  // WP45 可选：approachEnvelope=true 时，接触前不再用“首键高距→接触直线回落”的三键直线，
  // 改为四键“起-峰-落”包络：重叠窗起点回到基准距离，窗中点拉开到峰值，再回落至接触。
  // 峰值增量按播放端二次修正速度预算 speedCap×窗长×peakFrac 求可达值，避免三键直线被
  // speedCap 渐入预算拖成前段爬升、收拢只覆盖后半窗；默认 false 保持既有双轴三键输出不变。
  const envelope = input.approachEnvelope === true && approachActive;
  if (approachActive) {
    if (envelope) {
      const speedCap = Math.max(0.1, num(input.speedCap, 2.5));
      const peakFrac = Math.max(0.25, Math.min(0.75, num(input.peakFrac, 0.5)));
      const maxPeakDelta = Math.max(0, num(input.maxPeakDelta, 1.1));
      const peakDelta = Math.max(0, Math.min(maxPeakDelta, speedCap * before * peakFrac));
      rawKeys.push({ dt: -before, distance: baseDistance });
      rawKeys.push({ dt: -before * (1 - peakFrac), distance: baseDistance + peakDelta });
    } else {
      rawKeys.push({ dt: -before, distance: baseDistance + approachSpeed * before });
    }
  }
  if (approachActive || separateActive) rawKeys.push({ dt: 0, distance: baseDistance });
  if (separateActive) rawKeys.push({ dt: after, distance: baseDistance + separateSpeed * after });
  const keys = normalizeDistanceKeys(rawKeys);
  const active = keys.length > 0;
  const both = approachActive && separateActive;
  const peakDelta = active ? Math.max(0, ...keys.map((k) => k.distance - baseDistance)) : 0;
  return {
    ok: true,
    active,
    direction: both ? 'both' : (separateActive ? 'separate' : 'approach'),
    speed: Math.max(approachSpeed, separateSpeed),
    before: Number((approachActive ? before : 0).toFixed(4)),
    after: Number((separateActive ? after : 0).toFixed(4)),
    peakDelta: Number(peakDelta.toFixed(4)),
    keys,
    axes: {
      approach: { active: approachActive, speed: Number(approachSpeed.toFixed(4)), before: Number(before.toFixed(4)) },
      separate: { active: separateActive, speed: Number(separateSpeed.toFixed(4)), after: Number(after.toFixed(4)) },
    },
    source: both ? 'dual-speed' : 'speed',
  };
}

export function normalizeDistancePreset(value) {
  const id = String(value ?? '').trim();
  return Object.prototype.hasOwnProperty.call(W10_DISTANCE_PRESET_TABLE, id) ? id : null;
}

export function normalizeDistanceKeys(keys) {
  if (!Array.isArray(keys)) return [];
  const out = [];
  for (const item of keys) {
    if (!item || typeof item !== 'object') continue;
    const dt = num(item.dt, null);
    const distance = num(item.distance, null);
    if (dt === null || distance === null || distance <= 0) continue;
    out.push({ dt: Number(dt.toFixed(6)), distance: Number(Math.max(W10_MIN_DESIRED_DISTANCE, distance).toFixed(6)) });
  }
  out.sort((a, b) => a.dt - b.dt);
  // 同一 dt 保留最后一个（后者覆盖前者），并限制曲线规模避免工程膨胀。
  const dedup = [];
  for (const item of out) {
    const last = dedup[dedup.length - 1];
    if (last && Math.abs(last.dt - item.dt) <= 1e-6) dedup[dedup.length - 1] = item;
    else dedup.push(item);
  }
  return dedup.slice(0, W10_DISTANCE_KEY_LIMIT);
}

function baseDistanceOfEdge(edge, options = {}) {
  return num(edge?.distance, num(options.baseDistance, num(options.fallbackDistance, null)));
}

/**
 * 解析一条 edge 实际生效的距离曲线键（显式 distanceKeys 优先，否则由 distancePreset 相对 base 展开）。
 * @returns {{source:'keys'|'preset'|'none', preset:string|null, baseDistance:number|null, keys:{dt:number,distance:number}[]}}
 */
export function resolveDistanceKeysForEdge(edge, options = {}) {
  const baseDistance = baseDistanceOfEdge(edge, options);
  const explicit = normalizeDistanceKeys(edge?.distanceKeys);
  if (explicit.length) {
    return { source: 'keys', preset: normalizeDistancePreset(edge?.distancePreset), baseDistance, keys: explicit };
  }
  const presetId = normalizeDistancePreset(edge?.distancePreset);
  if (!presetId || presetId === 'single') {
    return { source: 'none', preset: presetId, baseDistance, keys: [] };
  }
  const table = W10_DISTANCE_PRESET_TABLE[presetId];
  if (!table || !Array.isArray(table.keys) || !table.keys.length || baseDistance === null) {
    return { source: 'none', preset: presetId, baseDistance, keys: [] };
  }
  const keys = normalizeDistanceKeys(table.keys.map((k) => ({
    dt: k.dt,
    distance: Math.max(W10_MIN_DESIRED_DISTANCE, baseDistance + Number(k.offset || 0)),
  })));
  return { source: 'preset', preset: presetId, baseDistance, keys };
}

/** 距离曲线相对接触时刻的 dt 覆盖窗口，用于扩展包络/烘焙窗口。 */
export function distanceCurveWindow(edge, options = {}) {
  const resolved = resolveDistanceKeysForEdge(edge, options);
  if (!resolved.keys.length) {
    return { before: 0, after: 0, minDt: 0, maxDt: 0, keys: [], source: resolved.source, preset: resolved.preset };
  }
  const minDt = resolved.keys[0].dt;
  const maxDt = resolved.keys[resolved.keys.length - 1].dt;
  return {
    before: Math.max(0, -minDt),
    after: Math.max(0, maxDt),
    minDt,
    maxDt,
    keys: resolved.keys,
    source: resolved.source,
    preset: resolved.preset,
  };
}

/** 某一播放时刻的期望接触距离（线性插值；曲线外 clamp 到端点）。 */
export function desiredDistanceAt(edge, time, options = {}) {
  const resolved = resolveDistanceKeysForEdge(edge, options);
  const base = resolved.baseDistance;
  if (!resolved.keys.length) return base;
  const contactAt = num(options.contactAt, num(edge?.defenseContactAt, num(edge?.attackContactAt, 0))) ?? 0;
  const t = num(time, contactAt) ?? contactAt;
  const dt = t - contactAt;
  const keys = resolved.keys;
  if (dt <= keys[0].dt) return keys[0].distance;
  const last = keys[keys.length - 1];
  if (dt >= last.dt) return last.distance;
  for (let i = 0; i < keys.length - 1; i += 1) {
    const a = keys[i];
    const b = keys[i + 1];
    if (dt >= a.dt && dt <= b.dt) {
      const span = b.dt - a.dt;
      if (span <= 1e-9) return b.distance;
      const alpha = (dt - a.dt) / span;
      return a.distance + (b.distance - a.distance) * alpha;
    }
  }
  return last.distance;
}