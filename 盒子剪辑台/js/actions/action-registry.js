/**
 * action-registry.js — 动作库注册表（统一调用接口）
 *
 * 这是动作模块化体系的核心入口。每个动作（idle/walking/attacking/...共22个）
 * 都是 js/actions/ 下一个独立的 .js 文件，导出统一的动作描述对象：
 *
 *   {
 *     id: 'waving',            // 动作唯一标识（与 this.state 完全一致）
 *     category: 'social',      // 所属分类（locomotion/pose/social/emotion/combat）
 *     update(ctx, dt) { ... }, // 每帧姿态更新：直接读写 ctx（VoxelCharacter 实例）的关节 pivot 与状态变量
 *   }
 *
 * 设计原则（保证与原有硬编码 switch-case 行为完全等价、可重入）：
 *   1. update(ctx, dt) 是「纯副作用函数」：输入 ctx（角色实例）+ dt（帧时间），
 *      直接写 ctx.*Pivot 的 rotation/position，无返回值。
 *   2. 可重入：crossfade 会临时切换 ctx.state 后再次调用 update，混合空间也会跑 idle 通道，
 *      因此动作函数不能持有模块级可变状态，所有时间进度（walkPhase/attackElapsed 等）
 *      都放在 ctx 上（与 _backupAnimationState 的备份字段一致）。
 *   3. 动作结束时由动作函数自行将 ctx.state 置回 'idle' 并调用 ctx._resetPose()，
 *      与原有 case 分支末尾逻辑完全一致。
 *
 * 注册表提供：
 *   getAction(id)                  — 按名取动作模块（兼容5000短名，见「短名别名路由」）
 *   dispatch(state, ctx, dt)       — 按 state 分派（characters.js 的 switch-case 精简为此一行）
 *   list() / ids() / categories()  — 枚举动作库（供 UI/工具/宏语言/导入转换器使用）
 *
 * 【短名别名路由】（修复「短名 ↔ 动作文件 id」对照断裂）
 *   项目存在两套并行动作命名：
 *     - 动作文件 id（5010 引擎状态名）：walking.js 导出 id='walking'、sitting.js 导出 id='sitting'...
 *     - 短名（5000 姿态序列合成用）：action-assets.js 的 ACTION_ASSETS 用 'walk'/'sit'/'wave'...
 *   pose-sequence-builder.js 的插帧链路（getTransitionActionJoints/getTransitionActionDuration）
 *   全部使用短名，而本注册表此前只按 id 注册，实测 30 个短名中 27 个查询静默返回 null
 *   （仅 stop/crouch/land 三个两边同名的能查到），插帧因此退化为静态单帧。修复方式为「派生」而非硬编码映射表：
 *     - 短名词表锚定：import action-assets.js 的 ACTION_ASSETS keys（5000 短名的唯一权威来源；
 *       import 方向为 registry → assets → 动作文件，assets 不 import registry，无循环依赖）
 *     - id 派生规则（确定性，逐条在 REGISTRY 中实验，命中即止）：
 *         R1 同名：短名本身已注册（idle/hit/dodge/face/stop/crouch/land/flying/leap_forward/...）
 *         R2 进行时：短名按英语现在分词构成法派生后已注册——
 *              直接加 ing（walk→walking, stand→standing, cast→casting, jump→jumping...）
 *              去 e 加 ing（wave→waving）
 *              CVC 双写尾辅音（run→running, sit→sitting, nod→nodding, shrug→shrugging,
 *                              uppercut→uppercutting, backstep→backstepping）
 *         R3 复合词首词进行时：shake_head→shaking_head, look_around→looking_around
 *     - 派生失败（如未来新增动作不符合命名规律）不静默：console.warn 显式暴露，查询退回原 null 行为
 *   dispatch 仍只认 id（5010 运行时入口，characters.js 传 this.state），不接受短名，语义不变。
 */

// 逐一导入 22 个动作模块（显式列出，便于 IDE 追踪与 tree-shaking）
import * as idle from './idle.js?v=202612292140';
import * as walking from './walking.js?v=202612292140';
import * as running from './running.js?v=202612292140';
import * as waving from './waving.js?v=202612292140';
import * as attacking from './attacking.js?v=202612292140';
import * as casting from './casting.js?v=202612292140';
import * as sitting from './sitting.js?v=202612292140';
import * as standing from './standing.js?v=202612292140';
import * as jumping from './jumping.js?v=202612292140';
import * as bowing from './bowing.js?v=202612292140';
import * as nodding from './nodding.js?v=202612292140';
import * as shaking_head from './shaking_head.js?v=202612292140';
import * as looking_around from './looking_around.js?v=202612292140';
import * as pointing from './pointing.js?v=202612292140';
import * as cheering from './cheering.js?v=202612292140';
import * as hit from './hit.js?v=202612292140';
import * as dodge from './dodge.js?v=202612292140';
import * as shrugging from './shrugging.js?v=202612292140';
import * as kicking from './kicking.js?v=202612292140';
import * as uppercutting from './uppercutting.js?v=202612292140';
import * as backstepping from './backstepping.js?v=202612292140';
import * as stretching from './stretching.js?v=202612292140';
// 第91轮：一次性移动动作（飞行/前跃/后跃/落地滑行）
import * as flying from './flying.js?v=202612292140';
import * as leap_forward from './leap-forward.js?v=202612292140';
import * as leap_backward from './leap-backward.js?v=202612292140';
import * as slide_landing from './slide-landing.js?v=202612292140';
// 第92轮：固定动作补充（面向/停步/下蹲蓄力/落地缓冲）—— 与5000姿态序列合成过渡资产对齐
import * as face from './face.js?v=202612292140';
import * as stop from './stop.js?v=202612292140';
import * as crouch from './crouch.js?v=202612292140';
import * as land from './land.js?v=202612292140';
// 第43轮：步态四口（工坊 变体-步态 批2）——女走/女跑独立动作文件；
//   男走/男跑 = 既有 walking/running（接管边界判 walking=param：程序化步态与
//   位移速度耦合，帧表替换会滑步）。路由在 characters.js walkAlong/runAlong
//   按 char.gait 选 id，'walking'/'running' 的 id 与 dispatch 语义不动。
import * as walking_female from './walking-female.js?v=202612292140';
import * as running_female from './running-female.js?v=202612292140';
// 第61轮：武器动作（攻/守两大类）—— 本体关节表演；武器轨道由 propScript 道具事件驱动
import * as throwing from './throwing.js?v=202612292140';
import * as throwing_heavy from './throwing_heavy.js?v=202612292140';
import * as parry_kicking from './parry_kicking.js?v=202612292140';
import * as dodging_weapon from './dodging_weapon.js?v=202612292140';
// 第68轮：武器攻/守扩编（43 号文档 §3/§4 清单，攻 A1~A14 / 守 D1~D14）
// —— 28 个新动作统一走泛化分发（genericDispatch，characters.playWeaponAction）
import * as thrust_step from './thrust_step.js?v=202612292140';
import * as overhead_swing from './overhead_swing.js?v=202612292140';
import * as rising_swing from './rising_swing.js?v=202612292140';
import * as sweep_cut from './sweep_cut.js?v=202612292140';
import * as wrist_flick from './wrist_flick.js?v=202612292140';
import * as cloud_hew from './cloud_hew.js?v=202612292140';
import * as flower_thrust from './flower_thrust.js?v=202612292140';
import * as spin_parry_thrust from './spin_parry_thrust.js?v=202612292140';
import * as feint_lash from './feint_lash.js?v=202612292140';
import * as boomerang_throw from './boomerang_throw.js?v=202612292140';
import * as lob_dive from './lob_dive.js?v=202612292140';
import * as ground_skimmer from './ground_skimmer.js?v=202612292140';
import * as hover_threat from './hover_threat.js?v=202612292140';
import * as throw_reclaim from './throw_reclaim.js?v=202612292140';
import * as overhead_block from './overhead_block.js?v=202612292140';
import * as deflect_side from './deflect_side.js?v=202612292140';
import * as low_stop from './low_stop.js?v=202612292140';
import * as retreat_dodge from './retreat_dodge.js?v=202612292140';
import * as roll_out from './roll_out.js?v=202612292140';
import * as sweep_block from './sweep_block.js?v=202612292140';
import * as spiral_unload from './spiral_unload.js?v=202612292140';
import * as catch_return from './catch_return.js?v=202612292140';
import * as pin_press from './pin_press.js?v=202612292140';
import * as near_miss_wrap from './near_miss_wrap.js?v=202612292140';
import * as brush_up from './brush_up.js?v=202612292140';
import * as turn_deflect from './turn_deflect.js?v=202612292140';
import * as hover_parley from './hover_parley.js?v=202612292140';
import * as cast_counter from './cast_counter.js?v=202612292140';
// Wave1B：四档倒地/体态反应（D15）—— 踉跄/跪咳/僵直倒地/扒沿悬垂
import * as stagger from './stagger.js?v=202612292140';
import * as kneel_cough from './kneel_cough.js?v=202612292140';
import * as fall_back_stiff from './fall_back_stiff.js?v=202612292140';
import * as hang_off_edge from './hang_off_edge.js?v=202612292140';
// Wave4B：D9 武器类 6 个 + D11 复合动作 5 个
import * as draw_sword from './draw_sword.js?v=202612292140';
import * as sheathe_sword from './sheathe_sword.js?v=202612292140';
import * as sword_parry from './sword_parry.js?v=202612292140';
import * as blade_shatter from './blade_shatter.js?v=202612292140';
import * as plant_staff from './plant_staff.js?v=202612292140';
import * as whip_lash from './whip_lash.js?v=202612292140';
import * as slam_desk from './slam_desk.js?v=202612292140';
import * as raise_fist_half from './raise_fist_half.js?v=202612292140';
import * as pump_fist from './pump_fist.js?v=202612292140';
import * as throw_head_back_yell from './throw_head_back_yell.js?v=202612292140';
import * as combo from './combo.js?v=202612292140';
// Wave10：对话体态 / 撑膝喘气（循环姿态，由 cinematic 时长驱动切换）
import * as talk from './talk.js?v=202612292140';
import * as pant_on_knee from './pant_on_knee.js?v=202612292140';
import * as lie_down from './lie_down.js?v=202612292140';
// 短名别名路由：5000 短名的唯一权威来源（ACTION_ASSETS 的 keys）。
// import 方向 registry → assets → 动作文件；action-assets.js 不 import 本文件，无循环依赖。
import { ACTION_ASSETS } from './action-assets.js?v=202612292140';

/** 动作注册表：id → 动作模块 */
const REGISTRY = new Map();

/** 注册单个动作模块（校验 id 与 state 一致性） */
function register(mod) {
  if (!mod || typeof mod.id !== 'string' || typeof mod.update !== 'function') {
    throw new Error(`[action-registry] 非法动作模块：缺少 id 或 update`);
  }
  if (REGISTRY.has(mod.id)) {
    throw new Error(`[action-registry] 动作重复注册：${mod.id}`);
  }
  REGISTRY.set(mod.id, mod);
}

// 注册全部动作（22 个基础动作 + 第91轮 4 个一次性移动动作 + 第92轮 4 个固定动作补充 + 第61轮 4 个武器动作）
[
  idle, walking, running, waving, attacking, casting, sitting, standing,
  jumping, bowing, nodding, shaking_head, looking_around, pointing, cheering,
  hit, dodge, shrugging, kicking, uppercutting, backstepping, stretching,
  flying, leap_forward, leap_backward, slide_landing,
  face, stop, crouch, land,
  throwing, throwing_heavy, parry_kicking, dodging_weapon,
  // 第68轮：武器攻/守扩编 28 动作
  thrust_step, overhead_swing, rising_swing, sweep_cut, wrist_flick, cloud_hew, flower_thrust,
  spin_parry_thrust, feint_lash, boomerang_throw, lob_dive, ground_skimmer, hover_threat, throw_reclaim,
  overhead_block, deflect_side, low_stop, retreat_dodge, roll_out, sweep_block, spiral_unload,
  catch_return, pin_press, near_miss_wrap, brush_up, turn_deflect, hover_parley, cast_counter,
  // Wave1B：四档倒地/体态反应
  stagger, kneel_cough, fall_back_stiff, hang_off_edge,
  // Wave4B：D9 武器类 6 个 + D11 复合动作 5 个
  draw_sword, sheathe_sword, sword_parry, blade_shatter, plant_staff, whip_lash,
  slam_desk, raise_fist_half, pump_fist, throw_head_back_yell, combo,
  // Wave10：对话体态（social）/ 撑膝喘气（pose）
  talk, pant_on_knee, lie_down,
  // 第43轮：步态四口（女走/女跑；男走/男跑=walking/running 既有）
  walking_female, running_female,
].forEach(register);

/**
 * 短名 → 动作文件 id 派生映射（见文件头「短名别名路由」）
 * 不手写 26 行硬编码表：短名词表取 ACTION_ASSETS keys，id 由确定性命名规则派生，
 * 每个候选 id 都在 REGISTRY 中实验（命中即止），保证映射与真实注册内容一致。
 */
const SHORT_TO_ID = new Map();
{
  const VOWELS = 'aeiou';
  // CVC 判定（辅音-元音-辅音，且尾辅音不是 w/x/y——英语这些字母不双写）
  const isCvc = (w) => w.length >= 3
    && !VOWELS.includes(w[w.length - 3]) && VOWELS.includes(w[w.length - 2])
    && !VOWELS.includes(w[w.length - 1]) && !'wxy'.includes(w[w.length - 1]);
  // 英语现在分词构成法：返回候选 base 形式（原形 → 分词词干），调用方统一加 'ing'
  const participleStems = (base) => {
    const stems = [base];                                                    // 直接加 ing
    if (base.endsWith('e')) stems.push(base.slice(0, -1));                   // 去 e 加 ing
    if (isCvc(base)) stems.push(base + base[base.length - 1]);               // 双写尾辅音
    return stems.map(s => s + 'ing');
  };
  const deriveRules = [
    s => [s],                                 // R1 同名
    s => participleStems(s),                 // R2 进行时（含三种英语变形）
    s => {                                   // R3 复合词首词进行时（shake_head → shaking_head）
      const i = s.indexOf('_');
      return i > 0 ? participleStems(s.slice(0, i)).map(p => p + s.slice(i)) : [];
    },
  ];
  for (const short of Object.keys(ACTION_ASSETS)) {
    let resolved = null;
    for (const rule of deriveRules) {
      const candidates = rule(short);
      resolved = candidates.find(c => c && REGISTRY.has(c)) || null;
      if (resolved) break;
    }
    if (resolved) {
      SHORT_TO_ID.set(short, resolved);
    } else {
      // 派生失败不静默：新增动作若不符合 R1/R2/R3 命名规律，在此显式暴露
      console.warn(`[action-registry] 短名 '${short}' 无法派生动作文件 id（不符合 R1/R2/R3 命名规则），该短名查询将保持 null`);
    }
  }
}

/**
 * 统一解析入口：先按动作文件 id 查（5010 主路径，行为不变），再按短名别名路由
 * @param {string} name - 动作文件 id 或 5000 短名
 * @returns {object|null} 动作模块
 */
function resolveModule(name) {
  if (typeof name !== 'string' || !name) return null;
  const direct = REGISTRY.get(name);
  if (direct) return direct;
  const aliasId = SHORT_TO_ID.get(name);
  return aliasId ? (REGISTRY.get(aliasId) || null) : null;
}

/**
 * 解析名字对应的动作文件 id（供调用方区分两种 null 语义）
 * @param {string} name - 动作文件 id 或 5000 短名
 * @returns {string|null} 动作文件 id；名字完全无法路由时返回 null
 *   （路由成功但 getPoseSnapshot 仍返回 null = 动作文件暂无快照导出，属数据未备；
 *     本函数返回 null = 路由失败，名字既不是 id 也无法派生成 id）
 */
export function resolveActionId(name) {
  if (typeof name !== 'string' || !name) return null;
  if (REGISTRY.has(name)) return name;
  return SHORT_TO_ID.get(name) || null;
}

/**
 * 按名取动作模块（支持动作文件 id 与 5000 短名，两者路由到同一 module）
 * @param {string} id - 动作文件 id（如 'walking'）或 5000 短名（如 'walk'）
 * @returns {object|null} 动作模块 { id, category, update }
 */
export function getAction(id) {
  return resolveModule(id);
}

/**
 * 按 state 分派一帧动作更新（characters.js 的 switch-case 精简为此调用）
 * @param {string} state - 当前动作状态名
 * @param {object} ctx - VoxelCharacter 实例（提供关节 pivot + 状态变量）
 * @param {number} dt - 帧时间（秒）
 * @returns {boolean} 是否成功分派（未知状态返回 false）
 */
export function dispatch(state, ctx, dt) {
  const mod = REGISTRY.get(state);
  if (!mod) return false;
  mod.update(ctx, dt);
  return true;
}

/**
 * 列出全部动作模块（可带分类筛选）
 * @param {string} [category] - 可选分类筛选
 * @returns {Array} 动作模块列表
 */
export function list(category) {
  const arr = [...REGISTRY.values()];
  if (category) return arr.filter(m => m.category === category);
  return arr;
}

/**
 * 全部动作 id 列表
 * @returns {string[]}
 */
export function ids() {
  return [...REGISTRY.keys()];
}

/**
 * 全部动作分类列表
 * @returns {string[]}
 */
export function categories() {
  return [...new Set([...REGISTRY.values()].map(m => m.category))];
}

/**
 * 动作库规模统计
 * @returns {{total:number, byCategory:Object<string,number>}}
 */
export function stats() {
  const byCategory = {};
  for (const m of REGISTRY.values()) {
    byCategory[m.category] = (byCategory[m.category] || 0) + 1;
  }
  return { total: REGISTRY.size, byCategory };
}

/**
 * 获取动作在指定进度的关节快照（姿态序列合成专用，支持 id 与短名）
 * 两种 null 语义（用 resolveActionId 区分）：
 *   - resolveActionId(name) 非 null 但本函数返回 null：路由正确，动作文件暂无 getPoseSnapshot 导出（数据未备）
 *   - resolveActionId(name) 为 null：路由失败（名字既不是 id 也无法派生成 id）
 * 调用方对第一种 null 应回退到 action-assets.js 的 ACTION_POSE_SNAPSHOTS。
 * @param {string} id - 动作文件 id 或 5000 短名
 * @param {number} progress - 进度 0~1
 * @param {string} [variant] - 肢体变体（'left'/'right'/'neutral'），只对一次性移动动作为真的输入。
 *   第16轮加：取帧此前只传 progress，4 个一次性动作的快照一律按 neutral 返回 ⇒
 *   「左手前飞」卡的三格画的是双臂并身。变体是**节点数据**（node.variant），取帧时手上就有，
 *   不是播放期才有的运行时状态 —— 快照签名里原先那句「纯函数读不到」不成立。
 * @returns {object|null}
 */
export function getPoseSnapshot(id, progress, variant) {
  const mod = resolveModule(id);
  if (!mod || typeof mod.getPoseSnapshot !== 'function') return null;
  // 三参调用：不接受第二参的模块会忽略它，行为与两参一致（22 个既有模块全属此类）
  return mod.getPoseSnapshot(progress, variant);
}

/**
 * W11 WP-03：从已解析的动作模块按「源进度 u」取表演姿态。
 * 生成器当前只命名导出 getPoseSnapshot/update，因此 data-action 工厂把
 * sampleSourcePose 挂在 getPoseSnapshot.sourcePose 上；未来生成器补命名导出时
 * 优先使用命名导出。旧手写动作没有源采样时才回退 legacy getPoseSnapshot。
 */
export function getSourcePoseSnapshotForModule(mod, sourceU, variant) {
  if (!mod) return null;
  if (typeof mod.sampleSourcePose === 'function') {
    return mod.sampleSourcePose(sourceU, variant);
  }
  if (mod.getPoseSnapshot && typeof mod.getPoseSnapshot.sourcePose === 'function') {
    return mod.getPoseSnapshot.sourcePose(sourceU, variant);
  }
  if (typeof mod.getPoseSnapshot === 'function') {
    return mod.getPoseSnapshot(sourceU, variant);
  }
  return null;
}

/**
 * W11 WP-03：按「源进度 u」取表演姿态（不经过 legacy hitRemap）。
 * 供三格取帧在 playback-time-map 已把窗口时间换算成源进度后调用。
 * 旧手写动作没有源采样时回退 getPoseSnapshot，其调用方不应为它们挂载
 * fill/hold-tail map（cut-player 只对 generic 数据动作挂）。
 */
export function getSourcePoseSnapshot(id, sourceU, variant) {
  const mod = resolveModule(id);
  return getSourcePoseSnapshotForModule(mod, sourceU, variant);
}

/**
 * 获取动作时长（支持 id 与短名；未注册返回 null，调用方回退到 action-assets.js 的 ACTION_ASSETS.duration）
 * @param {string} id - 动作文件 id 或 5000 短名
 * @returns {number|null}
 */
export function getDuration(id) {
  const mod = resolveModule(id);
  return mod ? (mod.duration ?? null) : null;
}

/**
 * 判断是否固定动作（原地无位移，支持 id 与短名）
 * 短名与对应 id 路由到同一 module，结果一致（如 isFixedAction('walk') === isFixedAction('walking')）；
 * 注意 walking/running 等移动动作未导出 isFixed，按既有 id 路径语义取 true（回归保护，未改）。
 * @param {string} id - 动作文件 id 或 5000 短名
 * @returns {boolean}
 */
export function isFixedAction(id) {
  const mod = resolveModule(id);
  if (mod) return mod.isFixed !== false;
  // 未注册的名字：walk/run 是移动动作，其余固定
  return id !== 'walk' && id !== 'run';
}
