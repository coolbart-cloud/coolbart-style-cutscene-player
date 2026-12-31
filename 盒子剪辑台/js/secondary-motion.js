/**
 * secondary-motion.js — 通用次级运动层 + 微动作层（第 14 轮 W-13）
 * ==================================================================
 * 守什么：动作文件的关节姿态之上，每帧再叠一层「惯性/余韵」和「有机微动」，
 *   让 44 个没有自带滞后表的动作也有次级运动（旧引擎 100% 覆盖，v4 下沉到动作文件后只剩一半）。
 *
 * 为什么单独成模块（而不是塞进 action-runtime）
 *   1. 纯数据 + 纯算法，不 import THREE、不碰 DOM ⇒ Node 直接 import 即可离线判定。
 *   2. 旧引擎的 SecondaryMotionSystem / MicroMotionSystem（legacy-entries/
 *      studio-animation-engine.deprecated.js:303 / :485）只依赖「角色实例上有一个
 *      `xxxPivot` 字段、其 rotation[axis] 是数」这一条契约。v4 的 VoxelCharacter
 *      18 核心 pivot 与旧版同名同轴（characters.js _buildSkeleton），因此算法可逐条移植。
 *   3. cinematic.js:1646-1647 早就在调 `_secondaryMotion.setStrength(intensity)` /
 *      `_microMotion.setStrength(intensity)`，而 v4 角色没有这两个对象 ⇒ 两行恒假。
 *      本模块提供真对象，令那两行变成真通道（不新增调用点）。
 *
 * 与动作文件的关系（覆盖规则，可证伪）
 *   · 自带逐关节滞后表（LAG）的动作 —— 判据 = node-registry.ACTIONS[type].genericDispatch
 *     === true。实测该字段与「动作文件里出现 LAG/lagT」是等价关系（35 个文件 ↔ 35 条
 *     注册，双向零差集），因此它是现成的单源标记，不另建第二份名单。
 *     这类动作的弹簧层整体让位（0 贡献），避免「动作里的滞后 + 通用层滞后」双重叠加。
 *   · 其余动作 —— 弹簧层生效。微动作层不看这个标记：它叠的是 tremor/重心，不是滞后，
 *     与动作自带的滞后表不构成同一维度的重复。
 *
 * 叠加而不是覆盖（写成模型）
 *   每帧对每个关节写 `rotation[axis] = 动作值 + delta`。delta 来自弹簧滞后或值噪声，
 *   幅度由 strength 线性缩放（strength=0 ⇒ delta 恒 0 ⇒ 与「关掉通用层」逐位相同）。
 *
 * 反累积协议（v4 必需，旧引擎靠每帧 _resetPose 规避）
 *   v4 的动作只写自己的轴（idle 只写 arm.x，不写 arm.z）。若叠加层把 delta 留在轴上，
 *   下一帧动作不重写该轴 ⇒ 读到的 target 已经是「动作值 + 上一帧 delta」⇒ 自我追逐、逐帧漂移。
 *   解法：本层记录本帧写过的 `{pivot, axis, wrote, delta}`；下一帧在动作分发之前
 *   `undo()` —— 只有「当前值仍等于我写下的值」时才减回去（说明没人覆盖过），
 *   已被动作/过渡/复位重写的轴则跳过（说明已经被绝对赋值，本就干净）。
 *   该协议自证伪：任何一次误减都会让 C6（动作独占轴不被污染）变红。
 *
 * 强度语义（与 cinematics 的接线对齐）
 *   旧引擎有两个通道：状态→intensity 表（getActionIntensity）+ setStrength。
 *   v4 没有状态→intensity 表，cinematic 把 `action.intensity` 同时写进
 *   `_actionIntensity` 与 `setStrength`。若再乘旧公式 `(0.4+0.6*(1-intensity))`，
 *   同一个数会被调制两次（平方）。故本层只用 strength 一条通道：
 *   strength ∈ [0,2]（与旧版同上限），幅度与 strength 严格成正比。
 */

// 动作元数据的单源：genericDispatch 是「该动作文件自带逐关节滞后表」的既有标记。
// 零依赖叶子模块，Node 可直接 import，不会把 THREE/DOM 拖进判定环境。
import { ACTIONS } from './node-registry.js?v=202612292140';

/** 幅度上限（与旧版 setStrength 的钳制区间一致）。 */
const MAX_STRENGTH = 2;

/**
 * 弹簧输出换算成「关节角修正量」的系数。
 * 取 0.08 = 旧版 `_applySpringToJoint` 的 0.2 乘上旧公式在 actionIntensity=1 时的
 * `(0.4 + 0.6*(1-1)) = 0.4` —— 也就是旧引擎在「高强度动作」下的等效系数。
 * 为什么按高强度那一端对齐：v4 已把 intensity 收进 strength 一条通道（见文件头），
 * 不再乘旧衰减系数；若仍用 0.2，攻击/投掷这类快速动作会比旧版软 2.5 倍，
 * 而腕/前臂滞后幅度直接决定手持道具（剑/锤）在命中帧的视觉位置。
 */
const SPRING_DELTA_SCALE = 0.08;

/**
 * 17 条弹簧：[pivot, 轴, 刚度, 阻尼, 该关节的增益]。
 * 刚度/阻尼逐条取自旧版 SecondaryMotionSystem 构造函数（legacy:307-331），
 * 增益取自旧版 apply() 里对各链的乘法系数（legacy:356-382）：
 * 前臂 1.0 / 手腕 0.8 / 头 1.0 / 颈 1.0 / 小腿 0.6 / 踝 0.5。
 */
const SPRING_SPECS = [
  ['leftForearmPivot', 'x', 80, 14, 1.0],
  ['leftForearmPivot', 'z', 70, 12, 1.0],
  ['rightForearmPivot', 'x', 80, 14, 1.0],
  ['rightForearmPivot', 'z', 70, 12, 1.0],
  ['leftWristPivot', 'x', 50, 10, 0.8],
  ['leftWristPivot', 'z', 45, 9, 0.8],
  ['rightWristPivot', 'x', 50, 10, 0.8],
  ['rightWristPivot', 'z', 45, 9, 0.8],
  ['headPivot', 'x', 45, 10, 1.0],
  ['headPivot', 'y', 40, 9, 1.0],
  ['headPivot', 'z', 42, 9, 1.0],
  ['neckPivot', 'x', 55, 11, 1.0],
  ['neckPivot', 'z', 50, 10, 1.0],
  ['leftShinPivot', 'x', 65, 12, 0.6],
  ['rightShinPivot', 'x', 65, 12, 0.6],
  ['leftAnklePivot', 'x', 70, 13, 0.5],
  ['rightAnklePivot', 'x', 70, 13, 0.5],
];

const clampRange = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo);

/**
 * 单自由度弹簧-阻尼（旧版 SpringJoint 的口径：显式欧拉 + 目标突变注入冲量）。
 * dt 钳制在 1/30 以内，防止掉帧时步长过大发散（旧版同）。
 */
export class SpringJoint {
  constructor(stiffness = 120, damping = 18) {
    this.stiffness = stiffness;
    this.damping = damping;
    this.current = 0;
    this.velocity = 0;
    this.target = 0;
    this._prevTarget = 0;
    this._impulse = 0;
  }

  /** 设目标值；目标突变时注入冲量（模拟惯性）。 */
  setTarget(target) {
    const delta = target - this._prevTarget;
    if (Math.abs(delta) > 0.05) this._impulse += delta * 0.08;
    this._prevTarget = this.target;
    this.target = target;
  }

  /** 推进一帧，返回弹簧当前值。 */
  update(dt) {
    const h = Math.min(dt, 1 / 30);
    const springForce = -this.stiffness * (this.current - this.target);
    const dampForce = -this.damping * this.velocity;
    const impulseForce = this._impulse * this.stiffness * 0.5;
    this._impulse *= Math.exp(-h * 8);
    this.velocity += (springForce + dampForce + impulseForce) * h;
    this.current += this.velocity * h;
    return this.current;
  }

  /** 直接对齐到目标（进入动作/复位时用，避免残留串味）。 */
  snapTo(value) {
    this.current = value;
    this.target = value;
    this._prevTarget = value;
    this.velocity = 0;
    this._impulse = 0;
  }
}

/**
 * 叠加层的公共部分：强度钳制 + 「撤销上一帧」账本。
 * 子类只需要实现 `_compute(char, dt)`，返回本帧要叠加的 [{pivotKey, axis, delta}]。
 */
class AdditiveLayer {
  constructor() {
    this._enabled = true;
    this._strength = 1;
    this._applied = [];      // 上一帧写下的 [{ p, axis, wrote, delta }]
  }

  setEnabled(enabled) { this._enabled = !!enabled; }

  /**
   * 强度。钳制到 [0,2]（旧版同）。0 = 完全让位（与没有本层逐位相同），2 = 双倍幅度。
   * cinematic.js 用 action.intensity 调它：intensity 0~1+ 逐值线性调制本层幅度。
   */
  setStrength(strength) { this._strength = clampRange(strength, 0, MAX_STRENGTH); }

  getStrength() { return this._strength; }

  /** 丢弃账本（角色被整体复位/重建时调用；不需要再撤销任何东西）。 */
  clearApplied() { this._applied = []; }

  /**
   * 撤销上一帧的叠加。必须在动作 dispatch 之前调用（否则会把 delta 从动作刚写的绝对值里减掉）。
   * 只减「当前值仍等于本层写下的值」的轴：值变了说明已被动作/过渡/复位绝对赋值，本就干净。
   */
  undo() {
    if (this._applied.length === 0) return;
    for (const rec of this._applied) {
      const p = rec.p;
      if (!p || !p.rotation) continue;
      if (p.rotation[rec.axis] === rec.wrote) p.rotation[rec.axis] = rec.wrote - rec.delta;
    }
    this._applied = [];
  }

  /**
   * 叠加本帧。返回本帧实际写出的幅度总和（判据观测口，不参与算法）。
   *
   * 【调用契约】必须先 `undo()`（同一帧内、且在任何姿态写入之前），再调本方法。
   * 这里**故意不做**「未撤销就先自我撤销」的兜底：那样会让「忘了 undo」这件事被悄悄吞掉，
   * 而忘了 undo 的后果（对动作不写的轴逐帧累积）在画面上是缓慢漂移，最难查。
   * 宁可让 P-secondary-motion 的 C5a 直接红，也不要在层内部把顺序错误修好。
   */
  tick(char, dt) {
    if (!this._enabled || this._strength <= 0) return 0;
    const entries = this._compute(char, dt) || [];
    if (entries.length === 0) return 0;
    let total = 0;
    for (const e of entries) {
      const p = char[e.pivot];
      if (!p || !p.rotation) continue;
      const d = e.delta;
      if (!Number.isFinite(d) || d === 0) {
        // 幅度为 0 也要记一笔：该轴本帧仍由本层「负责撤销」，否则下一帧会读到错误基准。
        this._applied.push({ p, axis: e.axis, wrote: p.rotation[e.axis], delta: 0 });
        continue;
      }
      p.rotation[e.axis] += d;
      this._applied.push({ p, axis: e.axis, wrote: p.rotation[e.axis], delta: d });
      total += Math.abs(d);
    }
    return total;
  }
}

/**
 * 次级运动层：前臂/手腕/头/颈/小腿/踝的弹簧随动。
 *
 * 让位规则：当前基础动作自带逐关节滞后表时整体 0 贡献（见文件头「覆盖规则」）。
 */
export class SecondaryMotion extends AdditiveLayer {
  constructor() {
    super();
    this._springs = SPRING_SPECS.map(([pivot, axis, k, d, gain]) => ({
      pivot, axis, gain, spring: new SpringJoint(k, d), ready: false,
    }));
  }

  /** 基础动作是否自带次级运动（genericDispatch = 动作文件里有 LAG 表）。 */
  static hasBakedSecondary(char) {
    return hasBakedSecondary(char && char._sm && char._sm.base);
  }

  /** 弹簧对齐到角色当前姿态（进入新动作时调用，避免上一动作的残留把首帧拉歪）。 */
  resetToPose(char) {
    for (const s of this._springs) {
      const p = char && char[s.pivot];
      if (!p || !p.rotation) { s.ready = false; continue; }
      s.spring.snapTo(p.rotation[s.axis] || 0);
      s.ready = true;
    }
    this.clearApplied();
  }

  /**
   * 下一个 tick 先把弹簧对齐到当时的姿态再开始跟随（切换动作时调用）。
   * 为什么不是立刻 snapTo：进入动作的瞬间姿态还是旧姿态（过渡 blend 尚未推进），
   * 此刻对齐等于把弹簧钉在旧姿态上，首帧会产生一次大跳。下次 tick 才读到新姿态。
   */
  invalidate() {
    for (const s of this._springs) s.ready = false;
  }

  _compute(char, dt) {
    if (SecondaryMotion.hasBakedSecondary(char)) return [];
    const out = [];
    for (const s of this._springs) {
      const p = char[s.pivot];
      if (!p || !p.rotation) continue;
      const target = p.rotation[s.axis];
      if (!Number.isFinite(target)) continue;
      if (!s.ready) { s.spring.snapTo(target); s.ready = true; continue; }
      s.spring.setTarget(target);
      const value = s.spring.update(dt);
      // 弹簧输出与目标的偏差 = 惯性修正量。strength=0 ⇒ 0（不是「小」）。
      out.push({ pivot: s.pivot, axis: s.axis, delta: (value - target) * this._strength * s.gain * SPRING_DELTA_SCALE });
    }
    return out;
  }
}

/**
 * 一维值噪声：多频率正弦叠加（比纯 sin 更有机），带 200 条 LRU 缓存。
 * 种子显式传入 ⇒ 同一角色在每次播放/每次取帧里逐位可复现（渲染要可复现，故不用 Math.random）。
 */
export class ValueNoise {
  constructor(seed = 42) {
    this._seed = seed;
    this._cache = new Map();
  }

  noise1D(x) {
    const key = Math.floor(x * 100) % 1000;
    const hit = this._cache.get(key);
    if (hit !== undefined) return hit;
    let v = 0;
    v += Math.sin(x * 1.7 + this._seed) * 0.5;
    v += Math.sin(x * 3.3 + this._seed * 2) * 0.3;
    v += Math.sin(x * 7.1 + this._seed * 3) * 0.15;
    v += Math.sin(x * 13.7 + this._seed * 5) * 0.05;
    this._cache.set(key, v);
    if (this._cache.size > 200) this._cache.delete(this._cache.keys().next().value);
    return v;
  }
}

/** 微动作幅度（弧度），逐条取自旧版 MicroMotionSystem.apply（legacy:525-543）。 */
const MICRO_AMPLITUDE = {
  waistZ: 0.002,    // 重心转移
  neckY: 0.003,     // 头部注视点漂移
  armZ: 0.001,      // 手臂微颤
};

/** 微动作在非静止状态的衰减（旧版按 actionIntensity 衰减到 5%，这里按状态二档）。 */
const MICRO_STATE_GAIN = { idle: 1, sitting: 1 };
const MICRO_MOVING_GAIN = 0.35;

/** 噪声种子。固定值而非 Math.random：同一镜头两次渲染必须逐位一致（三格取帧/定点注入
 *  都有字节相等断言）。旧版用 Math.random，但那套没有渲染可复现的要求。
 *  幅度量级 0.002 rad，多角色锁步呼吸在画面上不可见；若日后要做错峰，应从角色 id 派生，
 *  不能用可变的全局计数器（构造顺序一变就复现不了）。 */
const MICRO_SEED = 42;

/**
 * 微动作层：重心转移 + 头部注视点漂移 + 手臂微颤（旧版 MicroMotionSystem）。
 * 只写 idle 动画不覆盖的轴（腰部 z / 颈部 y / 上臂 z），因此不与 idle 的呼吸/摆臂叠成双份。
 * 每个角色一份实例（噪声相位与时钟互不串味）。
 */
export class MicroMotion extends AdditiveLayer {
  constructor() {
    super();
    this._noise = new ValueNoise(MICRO_SEED);
    this._time = 0;
  }

  _compute(char, dt) {
    const state = char && char.state;
    const gain = MICRO_STATE_GAIN[state] !== undefined ? MICRO_STATE_GAIN[state] : MICRO_MOVING_GAIN;
    const amp = this._strength * gain;
    if (amp < 0.01) return [];
    this._time += dt;
    const t = this._time;
    const n = this._noise;
    return [
      { pivot: 'waistPivot', axis: 'z', delta: Math.sin(t * 0.7) * MICRO_AMPLITUDE.waistZ * amp },
      { pivot: 'neckPivot', axis: 'y', delta: n.noise1D(t * 0.2 + 100) * MICRO_AMPLITUDE.neckY * amp },
      { pivot: 'leftArmPivot', axis: 'z', delta: n.noise1D(t * 2 + 50) * MICRO_AMPLITUDE.armZ * amp },
      { pivot: 'rightArmPivot', axis: 'z', delta: -n.noise1D(t * 2 + 50) * MICRO_AMPLITUDE.armZ * amp },
    ];
  }
}

/** 自带次级运动的动作 id（genericDispatch 的 animState 名 = 动作注册表 id）。 */
const BAKED_SECONDARY_IDS = new Set(
  Object.keys(ACTIONS)
    .filter((t) => ACTIONS[t] && ACTIONS[t].genericDispatch === true)
    .reduce((acc, t) => acc.concat([t, ACTIONS[t].animState].filter(Boolean)), []),
);

/** 该动作 id 是否自带次级运动（动作文件里有逐关节滞后表）。 */
export function hasBakedSecondary(id) {
  return typeof id === 'string' && BAKED_SECONDARY_IDS.has(id);
}

/** 自带次级运动的动作 id 清单（排序副本，供判据/报告统计，不暴露内部 Set）。 */
export function bakedSecondaryIds() {
  return [...BAKED_SECONDARY_IDS].sort();
}

/**
 * 动作分发之前：撤销上一帧叠加（保证动作读到的是自己写的基础值）。
 * @param {object} char VoxelCharacter 实例
 */
export function undoSecondary(char) {
  if (!char) return;
  if (char._secondaryMotion) char._secondaryMotion.undo();
  if (char._microMotion) char._microMotion.undo();
}

/**
 * 姿态定稿之后：叠加本帧的次级运动与微动作。
 * @param {object} char VoxelCharacter 实例
 * @param {number} dt 帧时间（秒）
 * @returns {number} 本帧写出的幅度总和（0 = 本层本帧没有动作）
 */
export function tickSecondary(char, dt) {
  if (!char) return 0;
  let sum = 0;
  if (char._secondaryMotion) sum += char._secondaryMotion.tick(char, dt);
  if (char._microMotion) sum += char._microMotion.tick(char, dt);
  return sum;
}
