/**
 * w10-pair-presets.mjs — WP22-1 W10 武器攻防卡预设单一真源（纯数据表 + 纯函数）
 *
 * 用户口径：
 * - 武器攻击 / 武器防守动作卡选择其一，后台已声明它的攻守配对预设（支持一个防守承接多个攻击）；
 * - 拖普通卡落 1 个动作块；拖带预设的武器攻/防卡落 2 个动作块，默认分属两条不同人物轴；
 * - 预设只引用 node-registry 的标准动作类型；资格与档案校验复用 w10-engagement-profile；
 * - 不写样本故事特判，不静默取目录第一项兜底：缺失/不兼容返回结构化诊断。
 */

import { ACTION_TYPE_KEYS, getActionMeta } from './node-registry.js?v=202612292140';
import {
  engagementRoleOfAction,
  isEngagementActionEligible,
  resolvePairEngagement,
  normalizeDistancePreset,
} from './w10-engagement-profile.mjs?v=202612292140';

/**
 * 单一映射：攻击动作 → { defaultDefense, defenses[] }。
 * defenses 顺序即卡片预设顺序，第一项必须是 defaultDefense；防守侧的 accepts/defaultAttack 由此反推，
 * 避免攻击侧与防守侧各写一份关系导致分叉。
 */
export const W10_WEAPON_PAIR_PRESETS = Object.freeze({
  // —— 近战剑/械攻击 ——
  thrust_step: Object.freeze({
    defaultDefense: 'sword_parry',
    defenses: Object.freeze(['sword_parry', 'overhead_block', 'deflect_side', 'low_stop', 'retreat_dodge', 'sweep_block', 'parry_kick', 'dodge_weapon']),
  }),
  overhead_swing: Object.freeze({
    defaultDefense: 'overhead_block',
    defenses: Object.freeze(['overhead_block', 'sword_parry', 'retreat_dodge', 'roll_out', 'sweep_block', 'spiral_unload', 'pin_press', 'near_miss_wrap']),
  }),
  rising_swing: Object.freeze({
    defaultDefense: 'deflect_side',
    defenses: Object.freeze(['deflect_side', 'sword_parry', 'brush_up', 'overhead_block', 'retreat_dodge', 'blade_shatter']),
  }),
  sweep_cut: Object.freeze({
    defaultDefense: 'sweep_block',
    defenses: Object.freeze(['sweep_block', 'low_stop', 'sword_parry', 'overhead_block', 'spiral_unload', 'retreat_dodge', 'roll_out']),
  }),
  wrist_flick: Object.freeze({
    defaultDefense: 'low_stop',
    defenses: Object.freeze(['low_stop', 'deflect_side', 'near_miss_wrap', 'sword_parry', 'brush_up']),
  }),
  cloud_hew: Object.freeze({
    defaultDefense: 'overhead_block',
    defenses: Object.freeze(['overhead_block', 'pin_press', 'sweep_block', 'sword_parry', 'spiral_unload', 'roll_out']),
  }),
  flower_thrust: Object.freeze({
    defaultDefense: 'sword_parry',
    defenses: Object.freeze(['sword_parry', 'deflect_side', 'low_stop', 'brush_up', 'near_miss_wrap', 'blade_shatter']),
  }),
  spin_parry_thrust: Object.freeze({
    defaultDefense: 'spiral_unload',
    defenses: Object.freeze(['spiral_unload', 'sword_parry', 'deflect_side', 'pin_press', 'brush_up', 'retreat_dodge']),
  }),
  feint_lash: Object.freeze({
    defaultDefense: 'deflect_side',
    defenses: Object.freeze(['deflect_side', 'near_miss_wrap', 'retreat_dodge', 'low_stop', 'sword_parry']),
  }),
  whip_lash: Object.freeze({
    defaultDefense: 'retreat_dodge',
    defenses: Object.freeze(['retreat_dodge', 'deflect_side', 'sweep_block', 'near_miss_wrap', 'roll_out']),
  }),
  // —— 投掷/飞行类攻击：默认配接掷/闪避/卸掷类防守，模式由 W10 档案解析为 thrown ——
  throw_light: Object.freeze({
    defaultDefense: 'catch_return',
    defenses: Object.freeze(['catch_return', 'turn_deflect', 'cast_counter', 'dodge_weapon']),
  }),
  throw_heavy: Object.freeze({
    defaultDefense: 'cast_counter',
    defenses: Object.freeze(['cast_counter', 'catch_return', 'turn_deflect', 'roll_out']),
  }),
  boomerang_throw: Object.freeze({
    defaultDefense: 'catch_return',
    defenses: Object.freeze(['catch_return', 'turn_deflect', 'cast_counter']),
  }),
  lob_dive: Object.freeze({
    defaultDefense: 'dodge_weapon',
    defenses: Object.freeze(['dodge_weapon', 'retreat_dodge', 'cast_counter', 'roll_out']),
  }),
  ground_skimmer: Object.freeze({
    defaultDefense: 'dodge_weapon',
    defenses: Object.freeze(['dodge_weapon', 'retreat_dodge', 'roll_out', 'low_stop']),
  }),
  hover_threat: Object.freeze({
    defaultDefense: 'hover_parley',
    defenses: Object.freeze(['hover_parley', 'cast_counter', 'turn_deflect', 'dodge_weapon']),
  }),
  throw_reclaim: Object.freeze({
    defaultDefense: 'catch_return',
    defenses: Object.freeze(['catch_return', 'cast_counter', 'turn_deflect']),
  }),
});

function labelOf(actionType) {
  const meta = getActionMeta(actionType);
  return meta?.cn?.[0] || actionType;
}

function isWeaponPresetCandidate(actionType, meta) {
  if (!meta) return false;
  const role = engagementRoleOfAction(actionType, meta);
  if (!role) return false;
  if (!isEngagementActionEligible(actionType, role, { meta })) return false;
  // 只对外暴露武器攻/防卡预设；徒手最小集（attack/kick/uppercut/dodge/backstep）保持旧单块拖放。
  return (role === 'attack' && meta.stance === 'attack' && meta.weapon === 'held')
    || (role === 'defense' && meta.stance === 'defense' && meta.weapon === 'incoming');
}

/** 返回所有具备武器预设候选资格的动作（攻击/防守分开，顺序沿用 node-registry）。 */
export function collectWeaponPresetEligibleActions() {
  const attacks = [];
  const defenses = [];
  for (const actionType of ACTION_TYPE_KEYS) {
    const meta = getActionMeta(actionType);
    if (!isWeaponPresetCandidate(actionType, meta)) continue;
    const role = engagementRoleOfAction(actionType, meta);
    if (role === 'attack') attacks.push(actionType);
    else if (role === 'defense') defenses.push(actionType);
  }
  return { attacks, defenses };
}

function reverseDefenseCatalog() {
  const acceptsByDefense = new Map();
  for (const [attackType, entry] of Object.entries(W10_WEAPON_PAIR_PRESETS)) {
    for (const defenseType of entry.defenses || []) {
      if (!acceptsByDefense.has(defenseType)) acceptsByDefense.set(defenseType, []);
      if (!acceptsByDefense.get(defenseType).includes(attackType)) {
        acceptsByDefense.get(defenseType).push(attackType);
      }
    }
  }
  const defaultAttackByDefense = new Map();
  for (const [attackType, entry] of Object.entries(W10_WEAPON_PAIR_PRESETS)) {
    const defenseType = entry.defaultDefense;
    if (defenseType && !defaultAttackByDefense.has(defenseType)) {
      defaultAttackByDefense.set(defenseType, attackType);
    }
  }
  return { acceptsByDefense, defaultAttackByDefense };
}

/**
 * 解析一张动作卡的预设。
 * @returns {{ok:true, actionType:string, role:'attack'|'defense', defaultPartner:string,
 *   defaultPresetId:string, partners:string[], presets:Array<{id:string, actionType:string,
 *   partnerType:string, partnerRole:'attack'|'defense', label:string}>,
 *   distancePreset:string} | {ok:false, code:string, actionType?:string, detail?:string}}
 */
/**
 * WP47：只读判断一对攻防是否落在“武器卡片预设表”推荐组合内。
 * 边界：卡片预设表不是 W10 物理合法全集。非预设表攻招（徒手等）返回 applies:false；
 * 显式非默认武器组合是否放行由调用方决定，本函数只提供一致的结构化判定，不抛错、不改写状态。
 */
export function matchWeaponCardPreset(attackType, defenseType) {
  const entry = W10_WEAPON_PAIR_PRESETS[String(attackType || '')] || null;
  const recommendedDefenses = entry ? entry.defenses.slice() : [];
  return {
    applies: Boolean(entry),
    match: entry ? entry.defenses.includes(String(defenseType || '')) : true,
    ...(entry && !entry.defenses.includes(String(defenseType || '')) ? { recommendedDefenses } : {}),
  };
}

export function resolveCardPreset(actionType) {
  if (!actionType) return { ok: false, code: 'preset-action-missing' };
  const meta = getActionMeta(actionType);
  const role = engagementRoleOfAction(actionType, meta);
  if (!meta || !role) return { ok: false, code: 'preset-not-engagement-action', actionType };
  if (!isWeaponPresetCandidate(actionType, meta)) {
    return { ok: false, code: 'preset-not-weapon-action', actionType, role };
  }

  let partnerTypes = [];
  let defaultPartner = '';
  if (role === 'attack') {
    const entry = W10_WEAPON_PAIR_PRESETS[actionType];
    if (!entry || !Array.isArray(entry.defenses) || !entry.defenses.length) {
      return { ok: false, code: 'preset-missing', actionType, role };
    }
    partnerTypes = entry.defenses.slice();
    defaultPartner = entry.defaultDefense || partnerTypes[0];
    if (!partnerTypes.includes(defaultPartner)) {
      return { ok: false, code: 'preset-missing', actionType, role, detail: 'defaultDefense-not-in-defenses' };
    }
    for (const defenseType of partnerTypes) {
      const defenseMeta = getActionMeta(defenseType);
      if (!isEngagementActionEligible(defenseType, 'defense', { meta: defenseMeta })) {
        return { ok: false, code: 'preset-incompatible', actionType, partnerType: defenseType, role };
      }
      const pair = resolvePairEngagement(actionType, defenseType);
      if (!pair.ok) {
        return { ok: false, code: 'preset-incompatible', actionType, partnerType: defenseType, role };
      }
    }
  } else {
    const { acceptsByDefense, defaultAttackByDefense } = reverseDefenseCatalog();
    partnerTypes = (acceptsByDefense.get(actionType) || []).slice();
    if (!partnerTypes.length) return { ok: false, code: 'preset-missing', actionType, role };
    defaultPartner = defaultAttackByDefense.get(actionType) || partnerTypes[0];
    if (!partnerTypes.includes(defaultPartner)) defaultPartner = partnerTypes[0];
    for (const attackType of partnerTypes) {
      const attackMeta = getActionMeta(attackType);
      if (!isEngagementActionEligible(attackType, 'attack', { meta: attackMeta })) {
        return { ok: false, code: 'preset-incompatible', actionType, partnerType: attackType, role };
      }
      const pair = resolvePairEngagement(attackType, actionType);
      if (!pair.ok) {
        return { ok: false, code: 'preset-incompatible', actionType, partnerType: attackType, role };
      }
    }
  }

  const partnerRole = role === 'attack' ? 'defense' : 'attack';
  const presets = partnerTypes.map((partnerType) => {
    const presetId = role === 'attack'
      ? `${actionType}->${partnerType}`
      : `${partnerType}->${actionType}`;
    return {
      id: presetId,
      actionType,
      role,
      partnerType,
      partnerRole,
      partnerLabel: labelOf(partnerType),
      label: role === 'attack'
        ? `${labelOf(actionType)} → ${labelOf(partnerType)}`
        : `${labelOf(partnerType)} → ${labelOf(actionType)}`,
    };
  });
  const defaultPreset = presets.find((item) => item.partnerType === defaultPartner) || presets[0];
  return {
    ok: true,
    actionType,
    role,
    defaultPartner,
    defaultPresetId: defaultPreset.id,
    partners: partnerTypes,
    presets,
    distancePreset: normalizeDistancePreset('single') || 'single',
  };
}

/** 取某类角色（attack/defense）的全部预设卡解析结果；只返回 ok 项。 */
export function presetsForRole(role) {
  const { attacks, defenses } = collectWeaponPresetEligibleActions();
  const list = role === 'defense' ? defenses : attacks;
  return list.map((actionType) => resolveCardPreset(actionType)).filter((item) => item.ok);
}

export function labelForPresetAction(actionType) {
  return labelOf(actionType);
}