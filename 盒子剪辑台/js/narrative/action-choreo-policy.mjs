/**
 * action-choreo-policy.mjs — WP18-5-2 动作词典 / 可取景子域 / 可编排处置 的 80 键闭合对照表
 *
 * 为什么要有这张表：
 *   ACTION_VOCABULARY（translation-rules，80 id）与 ACTION_LEXICON（cinematic-grammar）id 集合 100% 相同，
 *   但 ACTION_FRAMING（shot-lexicon）只登记 28 个可取景 id：其余 52 个动作在内容编排入口被
 *   `if (!Object.hasOwn(ACTION_FRAMING, anchor)) continue` 静默丢弃（武器招式/细节/位移等），
 *   而 walk/run 又被 `DISPLACEMENT_BEATS` 显式排除 ⇒ 只能靠入场/退场特判。
 *   本表给 80 键每个 id 一个显式处置（dispatch）：
 *     · 'beat'      —— 有取景映射：ACTION_FRAMING 原生 28 键 + 47 个补充取景族键（framing 字段）
 *     · 'dialogue'  —— talk：不产动作卡，交给对白层/字幕
 *     · 'setup'     —— face：仅作 look_at 前置 setup，不单独成卡
 *     · 'no-op'     —— stop / idle / remove：状态重置/留白/退场，不进动作编排
 *   80 键闭合由 P-w18-5-action-matrix 断言（差集必须为空）。
 *
 * 不新增第二份 needsTarget：需要目标查询 getActionMeta(id).needsTarget（node-registry 单一真源）。
 * 取景原表单一真源仍是 shot-lexicon.ACTION_FRAMING；本表对 28 个原生键只做引用说明、不复制其值。
 */
import { ACTION_VOCABULARY } from '../translation-rules.js?v=202612292140';

/** 战斗节拍（驱动攻防配对/切片路径）：与旧 COMBAT_BEATS 9 项一致，从这里派生单一真源 */
export const COMBAT_BEAT_IDS = Object.freeze([
  'attack', 'kick', 'uppercut', 'combo', 'cast', 'dodge', 'backstep', 'hit', 'stagger',
]);

/** 非 ACTION_FRAMING 的 47 个动作 → 取景族（结构分类，不逐条拍脑袋） */
const SUPPLEMENT_FRAMING_GROUPS = Object.freeze([
  {
    group: 'weapon-combat',
    anchor: 'hands',
    shot: 'MEDIUM',
    ids: [
      'throw_light', 'throw_heavy', 'parry_kick', 'dodge_weapon', 'thrust_step', 'overhead_swing',
      'rising_swing', 'sweep_cut', 'wrist_flick', 'cloud_hew', 'flower_thrust', 'spin_parry_thrust',
      'feint_lash', 'boomerang_throw', 'lob_dive', 'ground_skimmer', 'hover_threat', 'throw_reclaim',
      'overhead_block', 'deflect_side', 'low_stop', 'retreat_dodge', 'roll_out', 'sweep_block',
      'spiral_unload', 'catch_return', 'pin_press', 'near_miss_wrap', 'brush_up', 'turn_deflect',
      'hover_parley', 'cast_counter', 'draw_sword', 'sheathe_sword', 'sword_parry', 'whip_lash',
    ],
  },
  {
    group: 'reaction-impact',
    anchor: 'full',
    shot: 'MEDIUM',
    ids: ['blade_shatter', 'fall_back_stiff'],
  },
  {
    group: 'airborne-motion',
    anchor: 'full',
    shot: 'MEDIUM_WIDE',
    ids: ['fly', 'leap_fwd', 'leap_back', 'slide'],
  },
  {
    group: 'grounded-body',
    anchor: 'full',
    shot: 'MEDIUM_WIDE',
    ids: ['pose', 'kneel_cough', 'pant_on_knee', 'hang_off_edge', 'plant_staff', 'lie_down'],
  },
]);

const NON_BEAT_DISPATCH = Object.freeze({
  talk: 'dialogue',
  face: 'setup',
  stop: 'no-op',
  idle: 'no-op',
  remove: 'no-op',
});

const SUPPLEMENT_BY_ID = new Map();
for (const grp of SUPPLEMENT_FRAMING_GROUPS) {
  for (const id of grp.ids) {
    SUPPLEMENT_BY_ID.set(id, { group: grp.group, anchor: grp.anchor, shot: grp.shot });
  }
}

/** 原生取景键（28）——只是集合常量，真值表仍读 shot-lexicon.ACTION_FRAMING */
export const NATIVE_FRAMING_IDS = Object.freeze([
  'walk', 'run', 'jump', 'bow', 'sit', 'stand', 'stretch', 'cheer', 'wave', 'point', 'slam_desk',
  'pump_fist', 'raise_fist_half', 'nod', 'shake_head', 'look_around', 'look_at', 'shrug',
  'throw_head_back_yell', 'attack', 'uppercut', 'combo', 'cast', 'kick', 'dodge', 'backstep',
  'hit', 'stagger',
]);

/**
 * 80 键闭合处置表：每个 action id 一条。
 * entry = { id, dispatch, group, framing: {anchor,shot}|null, nativeFraming:boolean, combatBeat:boolean }
 */
export const ACTION_CHOREO_POLICY = Object.freeze(
  Object.fromEntries(ACTION_VOCABULARY.map((a) => {
    const id = a.id;
    const nonBeat = NON_BEAT_DISPATCH[id];
    const native = NATIVE_FRAMING_IDS.includes(id);
    const supp = SUPPLEMENT_BY_ID.get(id) || null;
    let dispatch = 'beat';
    if (nonBeat) dispatch = nonBeat;
    else if (!native && !supp) dispatch = 'unmapped'; // 理论不可达：闭合判据会抓出来
    return [id, Object.freeze({
      id,
      dispatch,
      group: nonBeat ? `non-beat:${nonBeat}` : native ? 'native-framing' : supp ? supp.group : 'unmapped',
      framing: supp ? Object.freeze({ anchor: supp.anchor, shot: supp.shot }) : null,
      nativeFraming: native,
      combatBeat: COMBAT_BEAT_IDS.includes(id),
      isLocomotion: id === 'walk' || id === 'run',
    })];
  }))
);

/** 解析某动作 id 的取景映射：原生 ACTION_FRAMING 优先，其次补充取景族；非 beat 返回 null。 */
export function resolveActionFraming(actionId, actionFramingTable) {
  if (!actionId) return null;
  if (actionFramingTable && Object.hasOwn(actionFramingTable, actionId)) return actionFramingTable[actionId];
  const p = ACTION_CHOREO_POLICY[actionId];
  return p && p.framing ? p.framing : null;
}

export function isCombatBeat(actionId) {
  return COMBAT_BEAT_IDS.includes(actionId);
}

export function isLocomotionAction(actionId) {
  return actionId === 'walk' || actionId === 'run';
}

export function choreoDispatch(actionId) {
  return ACTION_CHOREO_POLICY[actionId]?.dispatch || 'unknown';
}

export default {
  ACTION_CHOREO_POLICY, COMBAT_BEAT_IDS, NATIVE_FRAMING_IDS,
  resolveActionFraming, isCombatBeat, isLocomotionAction, choreoDispatch,
};