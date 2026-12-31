/**
 * transition-config.js — 动作切换过渡时长查表（第 13 轮 W-12）
 * ============================================================
 * 为什么有这个文件（断线事故说明）
 *   旧版（legacy-entries/studio-animation-engine.deprecated.js:961 TransitionConfig +
 *   :140 TransitionBlender）按「状态对」配置过渡时长，角色在切换动作时查表决定淡入多久。
 *   v4 重写丢掉整套能力，只留 characters.js:139 的单一 `_blendDuration = 0.25`。
 *   更严重的是 cinematic.js 的 blend 预处理块写的是 `_char._blender._manualDuration` ——
 *   v4 的 `_char` 没有 `_blender`，整个 if 恒假 ⇒ 宏里写的 `blend=` 静默丢失。
 *   （注：`_manualDuration` 在旧版里也从未存在，见旧 TransitionBlender 构造函数
 *     :149-166；那段注释描述的通道是凭空写出来的。所以本文件不复活 `_manualDuration`。）
 *
 * 本文件的定位：纯查表 + 纯判值的叶子模块。
 *   - 不 import 任何东西（不拉 THREE、不拉动作注册表），Node 直接 import 即可跑；
 *     判据 P-blend-transition 正是靠这一点做离线行为断言。
 *   - 只说「这次切换该用多少秒」，不做插值。插值在 action-runtime 的 tickAction
 *     第 2 段（旧姿态快照 → 新姿态，帧级 easeInOutSine），本文件只喂 duration。
 *
 * 表的口径：与旧版 _buildDefaultTransitionConfig（legacy studio-characters:377-455）
 * 逐条对齐，只搬 duration —— 旧版的 curve / mode 两列不搬，理由：
 *   - curve：v4 的过渡插值只有 easeInOutSine 一条（action-runtime:325），搬来没有消费方；
 *   - mode：at_end（等旧动作播完再切）需要动作剩余时间队列，v4 状态机没有这个通道
 *     （旧版靠 _getActionRemainingTime，见 legacy characters:1296-1300）。搬一个
 *     没有实现的 mode 等于再造一次「看起来接好了其实没有」。
 *   两列都在下方列成显式缺口，而不是悄悄丢掉。
 *
 * 查表语义与旧版 getDuration 一致：先查 from->to，再查 to->from（双向）。
 *   两侧都显式配置时以 from->to 为准（旧版 getDuration 的 `forward || backward` 顺序）；
 *   这就是 idle↔waving 能同时是 0.15（进入）与 0.20（退出）的原因。
 */

/** 角色基础过渡时长兜底（与 characters.js:139 的 _blendDuration 缺省同值）。 */
export const DEFAULT_TRANSITION_DURATION = 0.25;

/**
 * 状态对 → 过渡时长（秒）。键名统一 `from->to`。
 * 数值来源：legacy studio-characters.deprecated.js _buildDefaultTransitionConfig，未改一个数。
 */
export const PAIR_DURATIONS = Object.freeze({
  // 循环动作之间：柔和较长（同类动作不该有硬切感）
  'idle->walking': 0.30,
  'idle->running': 0.35,
  'walking->running': 0.20,

  // 一次性动作进入：短，快速启动（观众要看的是动作主体，不是位移前的准备）
  'idle->waving': 0.15,
  'idle->attacking': 0.10,
  'idle->kicking': 0.10,
  'idle->uppercutting': 0.10,
  'idle->casting': 0.18,
  'idle->jumping': 0.08,
  'idle->cheering': 0.15,
  'idle->pointing': 0.15,
  'idle->bowing': 0.25,
  'idle->nodding': 0.12,
  'idle->shaking_head': 0.12,
  'idle->looking_around': 0.15,
  'idle->shrugging': 0.15,
  'idle->stretching': 0.25,

  // 一次性动作退出：中等，自然回收
  'waving->idle': 0.20,
  'attacking->idle': 0.25,
  'kicking->idle': 0.25,
  'uppercutting->idle': 0.25,
  'casting->idle': 0.30,
  'jumping->idle': 0.20,
  'cheering->idle': 0.25,
  'pointing->idle': 0.20,
  'bowing->idle': 0.30,
  'stretching->idle': 0.30,
  'nodding->idle': 0.15,
  'shaking_head->idle': 0.15,
  'looking_around->idle': 0.20,
  'shrugging->idle': 0.20,

  // 姿态变化：最长（坐下/站起是重心整体移动，快切看着像瞬移）
  'idle->sitting': 0.40,
  'sitting->idle': 0.40,
  'sitting->standing': 0.35,
  'standing->sitting': 0.35,
  'idle->standing': 0.30,

  // 受击/闪避：极短（迟一帧就"没打到"）
  'idle->hit': 0.06,
  'hit->idle': 0.20,
  'idle->dodge': 0.08,
  'dodge->idle': 0.18,
  'idle->backstepping': 0.12,
  'backstepping->idle': 0.20,
  'walking->backstepping': 0.15,
  'walking->dodge': 0.10,
  'walking->jumping': 0.08,
});

/**
 * 查两个状态之间的过渡时长。
 * @param {string|null|undefined} from 源状态（角色切换前的 _sm.base；叠层取基础层）
 * @param {string|null|undefined} to 目标动作 id
 * @returns {number|null} 命中的秒数；未配置返回 null（由调用方决定兜底）
 */
export function durationFor(from, to) {
  if (!from || !to) return null;
  const d = PAIR_DURATIONS[`${from}->${to}`] ?? PAIR_DURATIONS[`${to}->${from}`];
  return typeof d === 'number' ? d : null;
}

/**
 * 【第 17 轮 W-14】状态对缓动曲线表（第 2 列，照搬旧目录 characters.js:403-440 的 cfg.set 第 4 参）。
 *
 * 当年不搬的理由是「v4 只有 easeInOutSine 一条，搬来没有消费方」——复查发现判断错了：
 * v4 的 applyEase（animation-engine.js:16）本来就支持 easeOutCubic / easeInOutCubic / easeOutSine，
 * 消费方（action-runtime 的过渡 blend）只是把曲线名写死了。本表补上曲线列后该处改为查表。
 *
 * 只收非默认（≠easeInOutSine）的配置对，与旧目录逐条对齐：
 *   - 循环动作 walking→running：easeInOutCubic（速度衔接需要更重的加减速感）；
 *   - 一次性动作进入（12 对）：easeOutCubic——快速启动，观众要看动作主体而不是位移前的准备；
 *   - 一次性动作退出（12 对）：easeOutSine——自然回收，不反弹。
 *   - 旧目录 bowing / stretching 两对配置值就是默认 easeInOutSine，不入表。
 */
export const PAIR_CURVES = Object.freeze({
  // 循环动作之间
  'walking->running': 'easeInOutCubic',

  // 一次性动作进入：easeOutCubic（快出——动作迅速到位）
  'idle->waving': 'easeOutCubic',
  'idle->attacking': 'easeOutCubic',
  'idle->kicking': 'easeOutCubic',
  'idle->uppercutting': 'easeOutCubic',
  'idle->casting': 'easeOutCubic',
  'idle->jumping': 'easeOutCubic',
  'idle->cheering': 'easeOutCubic',
  'idle->pointing': 'easeOutCubic',
  'idle->nodding': 'easeOutCubic',
  'idle->shaking_head': 'easeOutCubic',
  'idle->looking_around': 'easeOutCubic',
  'idle->shrugging': 'easeOutCubic',

  // 一次性动作退出：easeOutSine（自然回收）
  'waving->idle': 'easeOutSine',
  'attacking->idle': 'easeOutSine',
  'kicking->idle': 'easeOutSine',
  'uppercutting->idle': 'easeOutSine',
  'casting->idle': 'easeOutSine',
  'jumping->idle': 'easeOutSine',
  'cheering->idle': 'easeOutSine',
  'pointing->idle': 'easeOutSine',
  'nodding->idle': 'easeOutSine',
  'shaking_head->idle': 'easeOutSine',
  'looking_around->idle': 'easeOutSine',
  'shrugging->idle': 'easeOutSine',
});

/**
 * 【第 17 轮 W-14】查两个状态之间的过渡缓动曲线（与 resolveTransitionDuration 同口径：正反向键都查）。
 * @returns {string} 曲线名（未配置返回默认 'easeInOutSine'）
 */
export function resolveTransitionCurve(from, to) {
  if (!from || !to) return 'easeInOutSine';
  return PAIR_CURVES[`${from}->${to}`] ?? PAIR_CURVES[`${to}->${from}`] ?? 'easeInOutSine';
}

/**
 * 过渡时长四级判定（唯一入口，避免各处再写一份 `?? 0.25`）。
 * 优先级：手动 blend（本次事件一次性覆盖）> 状态对查表 > 角色基础值 > 0.25。
 * @param {string|null} from
 * @param {string|null} to
 * @param {number|null} [explicit] 本次事件的 blend 覆盖（宏 `blend=` 透传）
 * @param {number|null} [baseFallback] 角色自配基础值（char._blendDuration / _overlayBlendDuration）
 * @returns {number} 秒（≥0）
 */
export function resolveTransitionDuration(from, to, explicit = null, baseFallback = null) {
  if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit >= 0) return explicit;
  const d = durationFor(from, to);
  if (d !== null) return d;
  if (typeof baseFallback === 'number' && Number.isFinite(baseFallback) && baseFallback >= 0) return baseFallback;
  return DEFAULT_TRANSITION_DURATION;
}

/**
 * 把播放事件上的 blend 写进角色的一次性覆盖位。
 *
 * 为什么是一次性（而不是直接改 _blendDuration）：
 *   宏里 `blend=0.6` 只描述「这一次切换」。若直接写 `_blendDuration`，后续所有没写 blend
 *   的动作都会继承 0.6，状态对查表（B2）就永远读不到 —— 等于用一次手动值污染全局。
 *   所以值放在 `_blendOverride`，由动作入口 takeBlendOverride() 取一次即清。
 *
 * 为什么空值也要写 null：事件流里「上一个动作带 blend、这一个不带」是常态。
 *   不显式清，后者会继承前者的值，症状是「某个动作忽然变慢」，且无报错。
 *
 * @param {object} char 角色实例
 * @param {object} action 播放事件（cinematic 的 action）
 */
export function applyActionBlend(char, action) {
  if (!char) return;
  const v = action ? action.blend : undefined;
  char._blendOverride = (typeof v === 'number' && Number.isFinite(v) && v >= 0) ? v : null;
}
