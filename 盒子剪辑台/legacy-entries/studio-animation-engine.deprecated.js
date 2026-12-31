/**
 * 【已归档 deprecated · 2026-11-12】原路径 studio/js/animation-engine.js
 * 归档理由：第 24 步收口复核，影棚运行时动作/缓动链路已绑定根 v4
 * （../../js/actions/action-runtime.js）；本旧引擎仅被同簇旧 characters.js 内部引用，
 * 外部运行时零 import。冻结保留作为线索，不再被加载。
 */

/**
 * 高级动画引擎 v4
 *
 * 5大核心系统解决"机械感"问题：
 * 1. 缓动曲线系统 (Easing) — 替换所有线性插值为有机缓动
 * 2. 姿态快照混合 (Pose Blend) — 状态切换时平滑过渡，消除"snap"
 * 3. 弹簧物理次级运动 (Spring Physics) — 前臂/手腕/头部/小腿的惯性随动
 * 4. 程序化微动作 (Procedural Micro-Motion) — 呼吸/重心转移/微颤/眨眼节奏
 * 5. 叠加运动层 (Additive Layers) — 基础idle层叠加到所有动作之上
 *
 * 设计原则：
 * - 不修改任何现有API（trigger方法不变）
 * - 在update()的switch-case之后作为后处理层应用
 * - 所有数值可配置但有安全默认值
 * - 性能：O(n) n=关节数≈18，每帧额外计算<0.1ms
 */

import { JOINT_PIVOT_NAMES } from './studio-skeleton-manifest.deprecated.js';

// ============================================================
// 1. 缓动曲线系统
// ============================================================

/**
 * 对动画进度值应用缓动
 * @param {number} t - 原始进度 0-1
 * @param {string} type - 缓动类型
 * @returns {number} 缓动后进度 0-1
 */
export function applyEase(t, type = 'easeInOutSine') {
  // 钳制
  t = Math.max(0, Math.min(1, t));
  switch (type) {
    case 'linear':
      return t;
    case 'easeInSine':
      return 1 - Math.cos(t * Math.PI / 2);
    case 'easeOutSine':
      return Math.sin(t * Math.PI / 2);
    case 'easeInOutSine':
      return -(Math.cos(Math.PI * t) - 1) / 2;
    case 'easeOutCubic':
      return 1 - Math.pow(1 - t, 3);
    case 'easeInOutCubic':
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case 'easeOutBack': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    }
    case 'easeOutElastic': {
      if (t === 0 || t === 1) return t;
      return Math.pow(2, -10 * t) * Math.sin((t - 0.1) * 5 * Math.PI) + 1;
    }
    case 'easeOutQuart':
      return 1 - Math.pow(1 - t, 4);
    case 'easeInOutQuart':
      return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
    // 快速蓄力 + 惯性收尾 — 适合攻击/踢腿
    case 'snapOut': {
      // 前30%快速到达，后70%缓慢过冲回收
      if (t < 0.3) return t / 0.3;
      const tt = (t - 0.3) / 0.7;
      return 1.0 + Math.sin(tt * Math.PI) * 0.08 * (1 - tt);
    }
    default:
      return -(Math.cos(Math.PI * t) - 1) / 2;
  }
}

/**
 * 缓动lerp：先对t应用缓动，再做线性插值
 */
export function easeLerp(a, b, t, easing = 'easeInOutSine') {
  return a + (b - a) * applyEase(t, easing);
}

// ============================================================
// 2. 姿态快照系统
// ============================================================

/** 所有关节名称列表 */
const JOINT_NAMES = JOINT_PIVOT_NAMES;

/**
 * 姿态快照 — 捕获/混合/应用所有关节的旋转
 */
export class PoseSnapshot {
  constructor() {
    this.rotations = {}; // { jointName: {x, y, z} }
  }

  /** 从角色捕获当前所有关节旋转 */
  capture(char) {
    this.rotations = {};
    for (const name of JOINT_NAMES) {
      const pivot = char[name];
      if (pivot) {
        this.rotations[name] = {
          x: pivot.rotation.x,
          y: pivot.rotation.y,
          z: pivot.rotation.z,
        };
      }
    }
  }

  /** 将快照姿态以weight权重混合到角色当前姿态上 */
  blendToward(char, weight) {
    weight = Math.max(0, Math.min(1, weight));
    for (const [name, rot] of Object.entries(this.rotations)) {
      const pivot = char[name];
      if (pivot) {
        pivot.rotation.x = pivot.rotation.x * (1 - weight) + rot.x * weight;
        pivot.rotation.y = pivot.rotation.y * (1 - weight) + rot.y * weight;
        pivot.rotation.z = pivot.rotation.z * (1 - weight) + rot.z * weight;
      }
    }
  }
}

// ============================================================
// 3. 过渡混合器 — 状态切换的平滑过渡
// ============================================================

/**
 * 管理状态切换时的姿态过渡
 * 工作原理：
 * 1. 检测state变化时，捕获当前姿态快照
 * 2. 在blendDuration秒内，将快照姿态逐步混合到新动画姿态
 * 3. 混合权重 = easeInOutSine(blendProgress)
 */
export class TransitionBlender {
  /**
   * @param {number} [blendDuration=0.22] - 默认过渡时间（秒）
   * @param {TransitionConfig} [config] - 过渡配置（按状态对配置时间和曲线）
   */
  constructor(blendDuration = 0.22, config = null) {
    this.blendDuration = blendDuration;
    this.config = config;
    this.active = false;
    this.elapsed = 0;
    this.fromPose = new PoseSnapshot();
    this.lastState = null;
    /** 当前过渡的源状态（用于查找配置） */
    this._transitionFrom = null;
    /** 当前过渡的目标状态（用于查找配置） */
    this._transitionTo = null;
    /** 当前过渡的实际时长（从配置获取） */
    this._currentDuration = blendDuration;
    /** 当前过渡的缓动曲线（从配置获取） */
    this._currentCurve = 'easeInOutSine';
  }

  /**
   * 每帧调用，在switch-case之前检测状态变化
   * @param {Object} char - 角色对象
   * @param {string} currentState - 当前状态
   * @param {number} dt - 时间增量
   * @param {number|null} [overrideDuration=null] - 覆盖过渡时间（用于 at_end 模式，等旧动作完成）
   * @returns {boolean} 是否正在过渡中
   */
  preUpdate(char, currentState, dt, overrideDuration = null) {
    let transitioning = false;

    // 检测状态变化
    if (this.lastState !== null && this.lastState !== currentState) {
      // 捕获旧姿态
      this.fromPose.capture(char);
      this.active = true;
      this.elapsed = 0;
      // 记录过渡的状态对，用于查找配置
      this._transitionFrom = this.lastState;
      this._transitionTo = currentState;
      // 确定过渡时间：优先使用 overrideDuration（at_end模式），其次从配置获取
      if (overrideDuration !== null && overrideDuration > 0) {
        this._currentDuration = overrideDuration;
        if (this.config) {
          this._currentCurve = this.config.getCurve(this._transitionFrom, this._transitionTo);
        } else {
          this._currentCurve = 'easeInOutSine';
        }
      } else if (this.config) {
        this._currentDuration = this.config.getDuration(this._transitionFrom, this._transitionTo);
        this._currentCurve = this.config.getCurve(this._transitionFrom, this._transitionTo);
      } else {
        this._currentDuration = this.blendDuration;
        this._currentCurve = 'easeInOutSine';
      }
    }
    this.lastState = currentState;

    if (this.active) {
      this.elapsed += dt;
      this.elapsed = Math.min(this.elapsed, this._currentDuration);
      transitioning = true;
    }

    return transitioning;
  }

  /**
   * 每帧调用，在switch-case之后应用混合
   * @returns {number} 混合权重 (0=完全用新动画, 1=完全用旧姿态)
   */
  postUpdate() {
    if (!this.active) return 0;

    const rawProgress = this.elapsed / this._currentDuration;
    if (rawProgress >= 1) {
      this.active = false;
      return 0;
    }

    // 使用配置的缓动曲线让过渡更自然
    const blendWeight = 1 - applyEase(rawProgress, this._currentCurve);
    return blendWeight;
  }
}

// ============================================================
// 4. 弹簧物理系统 — 次级运动/惯性随动
// ============================================================

/**
 * 单自由度弹簧-阻尼系统
 * 模拟关节在目标值附近的弹性运动
 */
export class SpringJoint {
  /**
   * @param {number} stiffness - 刚度 (越大跟随越快，推荐80-200)
   * @param {number} damping - 阻尼 (越大振荡越少，推荐10-30)
   */
  constructor(stiffness = 120, damping = 18) {
    this.stiffness = stiffness;
    this.damping = damping;
    this.current = 0;
    this.velocity = 0;
    this.target = 0;
    this._prevTarget = 0;
    this._impulse = 0;
  }

  /**
   * 设置目标值，自动计算冲量
   */
  setTarget(target) {
    // 检测目标突变，注入微小冲量（模拟惯性）
    const delta = target - this._prevTarget;
    if (Math.abs(delta) > 0.05) {
      this._impulse += delta * 0.08;
    }
    this._prevTarget = this.target;
    this.target = target;
  }

  /**
   * 物理更新
   * @param {number} dt - 帧时间
   * @returns {number} 当前弹簧值
   */
  update(dt) {
    // 钳制dt防止大步长爆炸
    dt = Math.min(dt, 1 / 30);

    // 弹簧力 = -k * (current - target)
    const springForce = -this.stiffness * (this.current - this.target);
    // 阻尼力 = -c * velocity
    const dampForce = -this.damping * this.velocity;
    // 冲量衰减
    const impulseForce = this._impulse * this.stiffness * 0.5;
    this._impulse *= Math.exp(-dt * 8); // 指数衰减

    // 加速度
    const accel = springForce + dampForce + impulseForce;
    this.velocity += accel * dt;
    this.current += this.velocity * dt;

    return this.current;
  }

  /** 重置到目标值（跳过弹簧动画） */
  snapTo(value) {
    this.current = value;
    this.target = value;
    this._prevTarget = value;
    this.velocity = 0;
    this._impulse = 0;
  }
}

/**
 * 管理所有次级运动弹簧
 * 为前臂、手腕、头部、小腿等关节创建弹簧
 */
export class SecondaryMotionSystem {
  constructor() {
    // 每个次级关节一个弹簧，参数经过调优
    // stiffness越高跟随越紧，damping越高振荡越少
    this.springs = {
      // 前臂 — 跟随上臂，有轻微惯性
      leftForearm_x: new SpringJoint(80, 14),
      leftForearm_z: new SpringJoint(70, 12),
      rightForearm_x: new SpringJoint(80, 14),
      rightForearm_z: new SpringJoint(70, 12),
      // 手腕 — 更柔更慢
      leftWrist_x: new SpringJoint(50, 10),
      leftWrist_z: new SpringJoint(45, 9),
      rightWrist_x: new SpringJoint(50, 10),
      rightWrist_z: new SpringJoint(45, 9),
      // 头部 — 跟随颈部，有惯性
      head_x: new SpringJoint(45, 10),
      head_y: new SpringJoint(40, 9),
      head_z: new SpringJoint(42, 9),
      // 颈部 — 跟随躯干
      neck_x: new SpringJoint(55, 11),
      neck_z: new SpringJoint(50, 10),
      // 小腿 — 跟随大腿
      leftShin_x: new SpringJoint(65, 12),
      rightShin_x: new SpringJoint(65, 12),
      // 踝关节 — 适应地面
      leftAnkle_x: new SpringJoint(70, 13),
      rightAnkle_x: new SpringJoint(70, 13),
    };

    this._enabled = true;
    this._strength = 1.0; // 全局强度缩放
  }

  setEnabled(enabled) {
    this._enabled = enabled;
  }

  setStrength(strength) {
    this._strength = Math.max(0, Math.min(2, strength));
  }

  /**
   * 在动画switch-case设置关节旋转后调用
   * 将动画设定的值作为弹簧目标，用弹簧输出替换直接设定值
   */
  apply(char, dt, actionIntensity = 1.0) {
    if (!this._enabled) return;

    // 高强度动作时降低弹簧强度（攻击/踢腿需要快速到位）
    const strength = this._strength * (0.4 + 0.6 * (1 - actionIntensity));

    // 前臂
    this._applySpringToJoint(char, 'leftForearmPivot', 'x', this.springs.leftForearm_x, dt, strength);
    this._applySpringToJoint(char, 'leftForearmPivot', 'z', this.springs.leftForearm_z, dt, strength);
    this._applySpringToJoint(char, 'rightForearmPivot', 'x', this.springs.rightForearm_x, dt, strength);
    this._applySpringToJoint(char, 'rightForearmPivot', 'z', this.springs.rightForearm_z, dt, strength);

    // 手腕
    this._applySpringToJoint(char, 'leftWristPivot', 'x', this.springs.leftWrist_x, dt, strength * 0.8);
    this._applySpringToJoint(char, 'leftWristPivot', 'z', this.springs.leftWrist_z, dt, strength * 0.8);
    this._applySpringToJoint(char, 'rightWristPivot', 'x', this.springs.rightWrist_x, dt, strength * 0.8);
    this._applySpringToJoint(char, 'rightWristPivot', 'z', this.springs.rightWrist_z, dt, strength * 0.8);

    // 头部
    this._applySpringToJoint(char, 'headPivot', 'x', this.springs.head_x, dt, strength);
    this._applySpringToJoint(char, 'headPivot', 'y', this.springs.head_y, dt, strength);
    this._applySpringToJoint(char, 'headPivot', 'z', this.springs.head_z, dt, strength);

    // 颈部
    this._applySpringToJoint(char, 'neckPivot', 'x', this.springs.neck_x, dt, strength);
    this._applySpringToJoint(char, 'neckPivot', 'z', this.springs.neck_z, dt, strength);

    // 小腿
    this._applySpringToJoint(char, 'leftShinPivot', 'x', this.springs.leftShin_x, dt, strength * 0.6);
    this._applySpringToJoint(char, 'rightShinPivot', 'x', this.springs.rightShin_x, dt, strength * 0.6);

    // 踝关节
    this._applySpringToJoint(char, 'leftAnklePivot', 'x', this.springs.leftAnkle_x, dt, strength * 0.5);
    this._applySpringToJoint(char, 'rightAnklePivot', 'x', this.springs.rightAnkle_x, dt, strength * 0.5);
  }

  _applySpringToJoint(char, jointName, axis, spring, dt, strength) {
    const pivot = char[jointName];
    if (!pivot) return;

    // 当前动画设定的值作为目标
    const targetValue = pivot.rotation[axis];
    spring.setTarget(targetValue);

    // 弹簧更新 — 弹簧current从上一帧的值开始，自然地滞后于target
    const springValue = spring.update(dt);

    // 正确的混合方式：弹簧输出与目标的偏差作为"惯性修正"叠加
    // strength=0 → 完全用动画原值（无惯性）
    // strength=1 → 动画原值 + 20%的弹簧偏差（轻微滞后和回弹）
    const springDelta = springValue - targetValue;
    pivot.rotation[axis] = targetValue + springDelta * strength * 0.2;
  }

  /** 重置所有弹簧到当前角色姿态（而非0） */
  resetAll(char = null) {
    if (char) {
      // 从角色当前姿态初始化弹簧，避免弹簧残留旧值导致晃动
      const jointMap = {
        'leftForearmPivot':  ['leftForearm_x', 'leftForearm_z'],
        'rightForearmPivot': ['rightForearm_x', 'rightForearm_z'],
        'leftWristPivot':    ['leftWrist_x', 'leftWrist_z'],
        'rightWristPivot':   ['rightWrist_x', 'rightWrist_z'],
        'headPivot':         ['head_x', 'head_y', 'head_z'],
        'neckPivot':         ['neck_x', 'neck_z'],
        'leftShinPivot':     ['leftShin_x'],
        'rightShinPivot':    ['rightShin_x'],
        'leftAnklePivot':    ['leftAnkle_x'],
        'rightAnklePivot':   ['rightAnkle_x'],
      };
      const axisMap = { 'leftForearm_x': 'x', 'leftForearm_z': 'z', 'rightForearm_x': 'x', 'rightForearm_z': 'z',
        'leftWrist_x': 'x', 'leftWrist_z': 'z', 'rightWrist_x': 'x', 'rightWrist_z': 'z',
        'head_x': 'x', 'head_y': 'y', 'head_z': 'z', 'neck_x': 'x', 'neck_z': 'z',
        'leftShin_x': 'x', 'rightShin_x': 'x', 'leftAnkle_x': 'x', 'rightAnkle_x': 'x' };
      for (const [jointName, springKeys] of Object.entries(jointMap)) {
        const pivot = char[jointName];
        if (!pivot) continue;
        for (const sk of springKeys) {
          const spring = this.springs[sk];
          const ax = axisMap[sk];
          if (spring && ax) spring.snapTo(pivot.rotation[ax]);
        }
      }
    } else {
      // 无角色引用时，全部归零
      for (const spring of Object.values(this.springs)) {
        spring.snapTo(0);
      }
    }
  }
}

// ============================================================
// 5. 程序化微动作系统 — 让角色"活"起来
// ============================================================

/**
 * 简易值噪声 — 比纯sin更有机
 * 使用多频率叠加的伪噪声
 */
export class ValueNoise {
  constructor(seed = 42) {
    this._seed = seed;
    this._cache = new Map();
  }

  /** 1D噪声，返回-1到1 */
  noise1D(x) {
    const key = Math.floor(x * 100) % 1000;
    if (this._cache.has(key)) return this._cache.get(key);

    // 多频率叠加
    let v = 0;
    v += Math.sin(x * 1.7 + this._seed) * 0.5;
    v += Math.sin(x * 3.3 + this._seed * 2) * 0.3;
    v += Math.sin(x * 7.1 + this._seed * 3) * 0.15;
    v += Math.sin(x * 13.7 + this._seed * 5) * 0.05;

    this._cache.set(key, v);
    if (this._cache.size > 200) {
      // 清理缓存
      const firstKey = this._cache.keys().next().value;
      this._cache.delete(firstKey);
    }
    return v;
  }
}

/**
 * 程序化微动作层
 * 在所有动画之上叠加微小的有机动作：
 * - 呼吸（胸腔起伏+肩部微升）
 * - 重心转移（身体微倾）
 * - 头部微动（注视点漂移）
 * - 手指/手腕微颤
 */
export class MicroMotionSystem {
  constructor() {
    this._noise = new ValueNoise(Math.random() * 100);
    this._time = 0;
    this._enabled = true;
    this._strength = 1.0;
  }

  setEnabled(enabled) {
    this._enabled = enabled;
  }

  setStrength(strength) {
    this._strength = Math.max(0, Math.min(2, strength));
  }

  /**
   * 应用微动作叠加层
   * @param {object} char - VoxelCharacter实例
   * @param {number} dt - 帧时间
   * @param {string} state - 当前动画状态
   * @param {number} actionIntensity - 动作强度 0=idle 1=combat
   */
  apply(char, dt, state, actionIntensity = 0) {
    if (!this._enabled) return;
    this._time += dt;

    // 微动作仅在低强度状态(idle/sit)显著，其他状态大幅衰减
    const isIdle = (state === 'idle' || state === 'sitting');
    const microStrength = this._strength * (isIdle ? 1.0 : (1 - actionIntensity * 0.95));

    if (microStrength < 0.01) return;

    const t = this._time;
    const n = this._noise;

    // 注意：呼吸、肩部、头部微动已由idle动画自身处理，此处仅添加
    // idle动画未覆盖的极轻微有机动作，避免双重叠加

    // --- 重心转移（极轻微，仅idle时） ---
    const weightShift = Math.sin(t * 0.7) * 0.002 * microStrength;
    if (char.waistPivot) {
      char.waistPivot.rotation.z += weightShift;
    }

    // --- 头部注视点漂移（添加到neckPivot.y，idle动画未覆盖此轴） ---
    const headNoiseY = n.noise1D(t * 0.2 + 100) * 0.003 * microStrength;
    if (char.neckPivot) {
      char.neckPivot.rotation.y += headNoiseY;
    }

    // --- 手臂微颤（极轻微，仅添加到idle未覆盖的Z轴） ---
    const armTremorZ = n.noise1D(t * 2 + 50) * 0.001 * microStrength;
    if (char.leftArmPivot) {
      char.leftArmPivot.rotation.z += armTremorZ;
    }
    if (char.rightArmPivot) {
      char.rightArmPivot.rotation.z -= armTremorZ;
    }
  }
}

// ============================================================
// 6. 动作强度映射 — 为不同动画状态提供intensity值
// ============================================================

/**
 * 获取动画状态的动作强度
 * 0 = 完全静态(idle)，1 = 高动态(战斗)
 * 用于：
 * - 降低弹簧强度（战斗时需要精确控制）
 * - 降低微动作（战斗时不需要呼吸叠加）
 */
export function getActionIntensity(state) {
  switch (state) {
    case 'idle':
    case 'sitting':
      return 0.0;
    case 'walking':
    case 'standing':
      return 0.2;
    case 'waving':
    case 'nodding':
    case 'shaking_head':
    case 'looking_around':
    case 'pointing':
    case 'bowing':
    case 'shrugging':
    case 'stretching':
      return 0.3;
    case 'cheering':
    case 'casting':
      return 0.5;
    case 'jumping':
    case 'backstepping':
      return 0.6;
    case 'hit':
    case 'dodge':
      return 0.8;
    case 'attacking':
    case 'kicking':
    case 'uppercutting':
      return 1.0;
    default:
      return 0.3;
  }
}

/**
 * 获取动画状态推荐的缓动类型
 */
export function getEasingForState(state) {
  switch (state) {
    case 'attacking':
    case 'kicking':
    case 'uppercutting':
      return 'snapOut'; // 快速到位+轻微过冲
    case 'hit':
    case 'dodge':
      return 'easeOutCubic'; // 快速反应
    case 'jumping':
      return 'easeInOutSine'; // 平滑
    case 'waving':
    case 'cheering':
      return 'easeInOutSine'; // 自然摆动
    case 'bowing':
    case 'stretching':
      return 'easeInOutCubic'; // 缓慢优雅
    case 'walking':
      return 'linear'; // 行走用线性（sine已处理波形）
    default:
      return 'easeInOutSine';
  }
}

// ============================================================
// 6. 从 us3 (KutlayTunc/us3) 移植的高级数学工具
//    参考：https://github.com/KutlayTunc/us3
//    用于平滑阻尼过渡、角度插值等高级动画混合
// ============================================================

/**
 * 平滑阻尼（SmoothDamp）— 渐进式跟随目标值，带速度跟踪
 * 移植自 us3 core，算法源自 Unity SmoothDamp
 * 比线性插值更自然：开始快、接近目标时减速，无过冲
 *
 * @param {number} current - 当前值
 * @param {number} target - 目标值
 * @param {{value: number}} velocity - 速度跟踪对象（会被修改）
 * @param {number} smoothTime - 平滑时间（秒，越小跟随越快）
 * @param {number} deltaTime - 帧时间（秒）
 * @param {number} maxSpeed - 最大速度限制（可选，默认无穷大）
 * @returns {number} 新的当前值
 */
/**
 * 数值钳制工具函数
 * [BUGFIX] 原因: smoothDamp()第643行调用clamp()但本文件未定义，运行时会抛ReferenceError | 风险: 无（纯工具函数，不影响其他逻辑） | 盲点: 若其他文件也有同名clamp且行为不同，本文件内优先使用本定义 | 日期:2026-09-20
 */
function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function smoothDamp(current, target, velocity, smoothTime, deltaTime, maxSpeed = Infinity) {
  smoothTime = Math.max(1e-4, smoothTime);
  const omega = 2 / smoothTime;
  const x = omega * deltaTime;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  let change = current - target;
  const maxChange = maxSpeed * smoothTime;
  change = clamp(change, -maxChange, maxChange);
  const temp = (velocity.value + omega * change) * deltaTime;
  velocity.value = (velocity.value - omega * temp) * exp;
  let result = current - change + (change + temp) * exp;
  // 防止越过目标
  if ((target - current > 0) === (result > target)) {
    result = target;
    velocity.value = (result - (current - change)) / deltaTime;
  }
  return result;
}

/**
 * 指数阻尼（Damp）— 按指数曲线趋近目标
 * @param {number} current - 当前值
 * @param {number} target - 目标值
 * @param {number} lambda - 阻尼系数（越大越快）
 * @param {number} deltaTime - 帧时间
 * @returns {number} 新值
 */
export function damp(current, target, lambda, deltaTime) {
  return current + (target - current) * (1 - Math.exp(-lambda * deltaTime));
}

/**
 * 角度指数阻尼 — 处理角度环绕（-π 到 π）
 * @param {number} current - 当前角度（弧度）
 * @param {number} target - 目标角度（弧度）
 * @param {number} lambda - 阻尼系数
 * @param {number} deltaTime - 帧时间
 * @returns {number} 新角度
 */
export function dampAngle(current, target, lambda, deltaTime) {
  const TWO_PI = Math.PI * 2;
  let diff = (target - current) % TWO_PI;
  if (diff > Math.PI) diff -= TWO_PI;
  if (diff < -Math.PI) diff += TWO_PI;
  return current + diff * (1 - Math.exp(-lambda * deltaTime));
}

/**
 * 最短角度差 — 计算两个角度之间的最短差值（处理环绕）
 * @param {number} a - 角度 a（弧度）
 * @param {number} b - 角度 b（弧度）
 * @returns {number} 最短差值
 */
export function shortestAngle(a, b) {
  const TWO_PI = Math.PI * 2;
  let diff = (b - a) % TWO_PI;
  if (diff > Math.PI) diff -= TWO_PI;
  if (diff < -Math.PI) diff += TWO_PI;
  return diff;
}

// ============================================================
// 7.5 1D 混合空间加权 — 借鉴 Godot AnimationNodeBlendSpace1D
//     和 us3 (@usthree/core) 的 bracket 加权算法
// ============================================================

/**
 * 1D bracket 加权：在有序的混合点中找到 value 左右两个点，计算权重
 * 借鉴 us3 的 bracket 算法思想，简化为 1D 版本
 * @param {Array<{position: number}>} points - 按 position 排序的混合点
 * @param {number} value - 当前参数值
 * @returns {Array<{index: number, weight: number}>} 加权结果（通常2个点，边界时1个）
 */
export function bracket1D(points, value) {
  if (points.length === 0) return [];
  if (points.length === 1) return [{ index: 0, weight: 1 }];

  // 边界处理
  if (value <= points[0].position) return [{ index: 0, weight: 1 }];
  if (value >= points[points.length - 1].position) {
    return [{ index: points.length - 1, weight: 1 }];
  }

  // 找到 value 所在的区间（bracket）
  for (let i = 0; i < points.length - 1; i++) {
    const left = points[i];
    const right = points[i + 1];
    if (value >= left.position && value <= right.position) {
      const range = right.position - left.position;
      if (range === 0) return [{ index: i, weight: 1 }];
      const t = (value - left.position) / range;
      return [
        { index: i, weight: 1 - t },
        { index: i + 1, weight: t },
      ];
    }
  }

  // 理论上不会到这里
  return [{ index: points.length - 1, weight: 1 }];
}

/**
 * 过程式 1D 混合空间 — 用于多个过程式动作状态的连续参数混合
 * 借鉴 Godot AnimationNodeBlendSpace1D 的设计思想
 * 与基于 AnimationClip 的混合不同，这里通过"双次运行+姿态快照+加权混合"实现过程式动作的混合
 */
export class ProceduralBlendSpace1D {
  /**
   * @param {string} label - 参数标签（如 'speed'）
   * @param {number} min - 参数最小值
   * @param {number} max - 参数最大值
   */
  constructor(label = 'value', min = 0, max = 1) {
    this.label = label;
    this.min = min;
    this.max = max;
    /** @type {Array<{name: string, position: number}>} 混合点 */
    this.points = [];
    /** 当前混合值 */
    this.blendValue = min;
    /** 是否激活 */
    this.active = false;
  }

  /**
   * 添加混合点
   * @param {string} name - 动作状态名
   * @param {number} position - 在参数轴上的位置
   */
  addPoint(name, position) {
    this.points.push({ name, position });
    this.points.sort((a, b) => a.position - b.position);
  }

  /**
   * 设置混合值（自动钳制到 [min, max]）
   */
  setValue(value) {
    this.blendValue = Math.max(this.min, Math.min(this.max, value));
    this.active = true;
  }

  /**
   * 禁用混合
   */
  disable() {
    this.active = false;
  }

  /**
   * 计算当前各混合点的权重
   * @returns {Array<{name: string, weight: number}>}
   */
  getWeights() {
    const result = bracket1D(this.points, this.blendValue);
    return result.map(r => ({ name: this.points[r.index].name, weight: r.weight }));
  }
}

// ============================================================
// 7.5 2D 混合空间 — 参考 Godot AnimationNodeBlendSpace2D
//    支持三个或更多动作之间的连续混合（三角形加权插值）
//    用于 idle/walking/running 等多动作的连续过渡
// ============================================================

/**
 * 计算点 P 是否在三角形 ABC 内，并返回重心坐标
 * @param {{x:number,y:number}} p - 待检测点
 * @param {{x:number,y:number}} a - 三角形顶点A
 * @param {{x:number,y:number}} b - 三角形顶点B
 * @param {{x:number,y:number}} c - 三角形顶点C
 * @returns {{inside:boolean, u:number, v:number, w:number}} 重心坐标 (u,v,w)，u+v+w=1
 */
function barycentric2D(p, a, b, c) {
  const v0x = c.x - a.x, v0y = c.y - a.y;
  const v1x = b.x - a.x, v1y = b.y - a.y;
  const v2x = p.x - a.x, v2y = p.y - a.y;

  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;

  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) < 1e-10) {
    return { inside: false, u: 0, v: 0, w: 0 };
  }

  const v = (dot11 * dot02 - dot01 * dot12) / denom;
  const w = (dot00 * dot12 - dot01 * dot02) / denom;
  const u = 1 - v - w;

  const eps = 1e-6;
  const inside = u >= -eps && v >= -eps && w >= -eps;

  return { inside, u: Math.max(0, u), v: Math.max(0, v), w: Math.max(0, w) };
}

/**
 * 2D 混合空间 — 支持任意数量混合点，自动三角形剖分和加权插值
 * 参考 Godot AnimationNodeBlendSpace2D 设计
 */
export class ProceduralBlendSpace2D {
  /**
   * @param {string} labelX - X轴标签
   * @param {string} labelY - Y轴标签
   */
  constructor(labelX = 'x', labelY = 'y') {
    this.labelX = labelX;
    this.labelY = labelY;
    /** @type {Array<{name:string, x:number, y:number}>} 混合点 */
    this.points = [];
    /** 当前混合值 */
    this.blendX = 0;
    this.blendY = 0;
    /** 是否激活 */
    this.active = false;
  }

  /**
   * 添加混合点
   * @param {string} name - 动作状态名
   * @param {number} x - X轴位置
   * @param {number} y - Y轴位置
   */
  addPoint(name, x, y) {
    this.points.push({ name, x, y });
  }

  /**
   * 设置混合值（2D坐标）
   */
  setValue(x, y) {
    this.blendX = x;
    this.blendY = y;
    this.active = true;
  }

  /**
   * 禁用混合
   */
  disable() {
    this.active = false;
  }

  /**
   * 计算当前各混合点的权重（三角形加权插值）
   * 遍历所有三角形组合，找到包含当前点的三角形，计算重心坐标
   * @returns {Array<{name:string, weight:number}>}
   */
  getWeights() {
    if (this.points.length === 0) return [];
    if (this.points.length === 1) return [{ name: this.points[0].name, weight: 1 }];

    const p = { x: this.blendX, y: this.blendY };

    // 2个点：线性插值
    if (this.points.length === 2) {
      const a = this.points[0], b = this.points[1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 1e-10) return [{ name: a.name, weight: 0.5 }, { name: b.name, weight: 0.5 }];
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dist * dist)));
      return [
        { name: a.name, weight: 1 - t },
        { name: b.name, weight: t },
      ];
    }

    // 3个及以上点：三角形加权插值
    // 遍历所有三角形组合，找到包含当前点的三角形
    const n = this.points.length;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        for (let k = j + 1; k < n; k++) {
          const a = this.points[i], b = this.points[j], c = this.points[k];
          const bary = barycentric2D(p, a, b, c);
          if (bary.inside) {
            const result = [];
            // 重心坐标对应关系：u→a, v→c, w→b
            // （barycentric2D 中 v0=c-a, v1=b-a）
            if (bary.u > 0.001) result.push({ name: a.name, weight: bary.u });
            if (bary.w > 0.001) result.push({ name: b.name, weight: bary.w });
            if (bary.v > 0.001) result.push({ name: c.name, weight: bary.v });
            return result;
          }
        }
      }
    }

    // 如果点不在任何三角形内，找到最近的点
    let minDist = Infinity;
    let nearest = 0;
    for (let i = 0; i < n; i++) {
      const dx = p.x - this.points[i].x;
      const dy = p.y - this.points[i].y;
      const dist = dx * dx + dy * dy;
      if (dist < minDist) {
        minDist = dist;
        nearest = i;
      }
    }
    return [{ name: this.points[nearest].name, weight: 1 }];
  }
}

// ============================================================
// 8. 增强版过渡混合器 — 支持按状态对配置过渡时间和曲线

/**
 * 过渡配置：按状态对配置过渡时间和缓动曲线
 */
export class TransitionConfig {
  constructor() {
    /** @type {Map<string, number>} 状态对→过渡时间（秒） */
    this._durations = new Map();
    /** @type {Map<string, string>} 状态对→缓动曲线类型 */
    this._curves = new Map();
    /** @type {Map<string, string>} 状态对→过渡模式（immediate/at_end） */
    this._modes = new Map();
    /** 默认过渡时间 */
    this.defaultDuration = 0.22;
    /** 默认缓动曲线 */
    this.defaultCurve = 'easeInOutSine';
    /** 默认过渡模式 */
    this.defaultMode = 'immediate';
    /** P6: 分类级过渡时间回退函数 (from,to)=>number|null，未显式配置时生效 */
    this.categoryDurationFallback = null;
    /** P6: 分类级过渡模式回退函数 (from,to)=>'immediate'|'at_end'|null */
    this.categoryModeFallback = null;
  }

  /**
   * 配置两个状态之间的过渡（双向自动生效）
   * @param {string} fromState - 源状态
   * @param {string} toState - 目标状态
   * @param {number} duration - 过渡时间（秒）
   * @param {string} [curve] - 缓动曲线类型（可选）
   * @param {string} [mode] - 过渡模式：'immediate'（立即切换）或 'at_end'（等旧动作完成）
   */
  set(fromState, toState, duration, curve, mode = 'immediate') {
    const key = `${fromState}->${toState}`;
    this._durations.set(key, duration);
    if (curve) this._curves.set(key, curve);
    this._modes.set(key, mode);
  }

  /**
   * 获取两个状态之间的过渡时间（自动查找双向）
   * 查找顺序：显式配置 → 分类级默认回退(P6) → 全局默认
   */
  getDuration(fromState, toState) {
    const forward = `${fromState}->${toState}`;
    const backward = `${toState}->${fromState}`;
    const explicit = this._durations.get(forward) || this._durations.get(backward);
    if (explicit !== undefined && explicit !== null) return explicit;
    // P6: 未显式配置时，回退到分类级默认规则
    if (typeof this.categoryDurationFallback === 'function') {
      const fallback = this.categoryDurationFallback(fromState, toState);
      if (fallback !== undefined && fallback !== null) return fallback;
    }
    return this.defaultDuration;
  }

  /**
   * 获取两个状态之间的缓动曲线（自动查找双向）
   */
  getCurve(fromState, toState) {
    const forward = `${fromState}->${toState}`;
    const backward = `${toState}->${fromState}`;
    return this._curves.get(forward)
        || this._curves.get(backward)
        || this.defaultCurve;
  }

  /**
   * 获取两个状态之间的过渡模式（自动查找双向）
   * 查找顺序：显式配置 → 分类级默认回退(P6) → 全局默认
   * @returns {string} 'immediate' 或 'at_end'
   */
  getMode(fromState, toState) {
    const forward = `${fromState}->${toState}`;
    const backward = `${toState}->${fromState}`;
    const explicit = this._modes.get(forward) || this._modes.get(backward);
    if (explicit !== undefined && explicit !== null) return explicit;
    // P6: 未显式配置时，回退到分类级默认规则
    if (typeof this.categoryModeFallback === 'function') {
      const fallback = this.categoryModeFallback(fromState, toState);
      if (fallback !== undefined && fallback !== null) return fallback;
    }
    return this.defaultMode;
  }
}

// ============================================================
// 动作语义分类体系 — 借鉴 Godot 嵌套状态机的分类思想
// 为后续嵌套状态机、混合空间、翻译环节优化打下基础
// ============================================================

/** 动作分类常量 */
export const ACTION_CATEGORIES = {
  LOCOMOTION: 'locomotion',  // 移动类：idle, walking, running
  POSE: 'pose',               // 姿态类：sitting, standing
  SOCIAL: 'social',           // 社交类：waving, nodding, shaking_head, looking_around, pointing, bowing, shrugging
  EMOTION: 'emotion',         // 情绪类：cheering, stretching
  COMBAT: 'combat',           // 战斗类：attacking, kicking, uppercutting, casting, jumping, hit, dodge, backstepping
};

/** 动作→分类映射 */
const ACTION_CATEGORY_MAP = {
  // 移动类
  'idle': ACTION_CATEGORIES.LOCOMOTION,
  'walking': ACTION_CATEGORIES.LOCOMOTION,
  'running': ACTION_CATEGORIES.LOCOMOTION,
  // 姿态类
  'sitting': ACTION_CATEGORIES.POSE,
  'standing': ACTION_CATEGORIES.POSE,
  // 社交类
  'waving': ACTION_CATEGORIES.SOCIAL,
  'nodding': ACTION_CATEGORIES.SOCIAL,
  'shaking_head': ACTION_CATEGORIES.SOCIAL,
  'looking_around': ACTION_CATEGORIES.SOCIAL,
  'pointing': ACTION_CATEGORIES.SOCIAL,
  'bowing': ACTION_CATEGORIES.SOCIAL,
  'shrugging': ACTION_CATEGORIES.SOCIAL,
  // 情绪类
  'cheering': ACTION_CATEGORIES.EMOTION,
  'stretching': ACTION_CATEGORIES.EMOTION,
  // 战斗类
  'attacking': ACTION_CATEGORIES.COMBAT,
  'kicking': ACTION_CATEGORIES.COMBAT,
  'uppercutting': ACTION_CATEGORIES.COMBAT,
  'casting': ACTION_CATEGORIES.COMBAT,
  'jumping': ACTION_CATEGORIES.COMBAT,
  'hit': ACTION_CATEGORIES.COMBAT,
  'dodge': ACTION_CATEGORIES.COMBAT,
  'backstepping': ACTION_CATEGORIES.COMBAT,
};

/** 一次性动作集合（有固定时长，播放完自动回到 idle） */
const ONE_SHOT_ACTIONS = new Set([
  'waving', 'attacking', 'kicking', 'uppercutting', 'casting', 'jumping',
  'bowing', 'nodding', 'shaking_head', 'looking_around', 'pointing',
  'cheering', 'hit', 'dodge', 'shrugging', 'backstepping', 'stretching',
]);

/** 循环动作集合（持续播放直到状态切换） */
const LOOPING_ACTIONS = new Set([
  'idle', 'walking', 'running', 'sitting', 'standing',
]);

/**
 * 获取动作的语义分类
 * @param {string} state - 动作状态名
 * @returns {string} 分类名（locomotion/pose/social/emotion/combat）
 */
export function getActionCategory(state) {
  return ACTION_CATEGORY_MAP[state] || ACTION_CATEGORIES.LOCOMOTION;
}

/**
 * 判断是否是一次性动作（有固定时长）
 * @param {string} state - 动作状态名
 * @returns {boolean}
 */
export function isOneShotAction(state) {
  return ONE_SHOT_ACTIONS.has(state);
}

/**
 * 判断是否是循环动作（持续播放）
 * @param {string} state - 动作状态名
 * @returns {boolean}
 */
export function isLoopingAction(state) {
  return LOOPING_ACTIONS.has(state);
}

/**
 * 判断两个动作是否属于同一分类
 * @param {string} stateA - 动作A
 * @param {string} stateB - 动作B
 * @returns {boolean}
 */
export function isSameCategory(stateA, stateB) {
  return getActionCategory(stateA) === getActionCategory(stateB);
}

// ============================================================
// P6: 嵌套状态机 — 5大动作分类的两层状态架构
// 顶层：locomotion / pose / social / emotion / combat
// 叶节点：具体动作（22个扁平状态收敛为分类下的子状态）
// 职责：记录顶层分类转换、给出分类级默认过渡时长与模式
//       （显式 TransitionConfig.set 配置仍优先于本类默认规则）
// ============================================================

export class NestedStateMachine {
  constructor() {
    /** 当前顶层分类 */
    this.currentCategory = null;
    /** 当前子状态（叶节点动作名） */
    this.currentState = null;
    /** 上一顶层分类 */
    this.previousCategory = null;
    /** 上一子状态 */
    this.previousState = null;
    /** 分类 → 子状态（叶节点）映射 */
    this.categoryStates = {
      [ACTION_CATEGORIES.LOCOMOTION]: ['idle', 'walking', 'running'],
      [ACTION_CATEGORIES.POSE]: ['sitting', 'standing'],
      [ACTION_CATEGORIES.SOCIAL]: [
        'waving', 'nodding', 'shaking_head', 'looking_around',
        'pointing', 'bowing', 'shrugging',
      ],
      [ACTION_CATEGORIES.EMOTION]: ['cheering', 'stretching'],
      [ACTION_CATEGORIES.COMBAT]: [
        'attacking', 'kicking', 'uppercutting', 'casting',
        'jumping', 'hit', 'dodge', 'backstepping',
      ],
    };
  }

  /**
   * 转换到新状态，记录顶层分类/子状态的变化
   * @param {string} state - 目标叶节点动作
   * @returns {object} 转换信息 {fromCategory, toCategory, fromState, toState, sameCategory, transitionType}
   */
  transitionTo(state) {
    this.previousCategory = this.currentCategory;
    this.previousState = this.currentState;
    const toCategory = this.getCategory(state);
    this.currentCategory = toCategory;
    this.currentState = state;
    // 首次转换（previous 为空）按同分类处理，避免误判为跨分类
    const sameCategory = this.previousCategory === null
      ? true
      : this.previousCategory === toCategory;
    return {
      fromCategory: this.previousCategory,
      toCategory,
      fromState: this.previousState,
      toState: state,
      sameCategory,
      transitionType: sameCategory ? 'intra' : 'cross',
    };
  }

  /**
   * 获取状态所属分类
   * @param {string} state - 动作状态名
   * @returns {string} 分类名
   */
  getCategory(state) {
    return getActionCategory(state);
  }

  /**
   * 判断两个状态是否同分类
   * @param {string} stateA - 动作A
   * @param {string} stateB - 动作B
   * @returns {boolean}
   */
  isSameCategory(stateA, stateB) {
    return isSameCategory(stateA, stateB);
  }

  /**
   * 获取分类级默认过渡时间（仅作为未显式配置时的回退）
   * 规则：
   *   - 同分类内：0.15s（快速柔和）
   *   - pose → 任何其他分类：0.4s（先站起）
   *   - locomotion → combat：0.3s（需要准备姿态）
   *   - combat → locomotion：0.3s（动作收势）
   *   - social → combat：0.35s（放下社交姿态）
   *   - 其他跨分类：0.25s（标准过渡）
   * @param {string} fromState - 源状态
   * @param {string} toState - 目标状态
   * @returns {number} 过渡时间（秒）
   */
  getTransitionDuration(fromState, toState) {
    if (fromState === null || fromState === undefined) return 0.15;
    const fromCat = this.getCategory(fromState);
    const toCat = this.getCategory(toState);
    // 同分类内：快速柔和过渡
    if (fromCat === toCat) return 0.15;
    // pose → 任何其他分类：先站起，需要较长过渡
    if (fromCat === ACTION_CATEGORIES.POSE) return 0.4;
    // locomotion → combat：需要准备姿态
    if (fromCat === ACTION_CATEGORIES.LOCOMOTION && toCat === ACTION_CATEGORIES.COMBAT) return 0.3;
    // combat → locomotion：动作收势
    if (fromCat === ACTION_CATEGORIES.COMBAT && toCat === ACTION_CATEGORIES.LOCOMOTION) return 0.3;
    // social → combat：放下社交姿态
    if (fromCat === ACTION_CATEGORIES.SOCIAL && toCat === ACTION_CATEGORIES.COMBAT) return 0.35;
    // 其他跨分类：标准过渡
    return 0.25;
  }

  /**
   * 获取分类级默认过渡模式（仅作为未显式配置时的回退）
   * 规则：
   *   - combat → locomotion：'at_end'（等攻击动作完成再切入移动）
   *   - 一次性动作退出到 idle：'at_end'（避免动作被中途打断）
   *   - 其余：'immediate'
   * @param {string} fromState - 源状态
   * @param {string} toState - 目标状态
   * @returns {string} 'immediate' 或 'at_end'
   */
  getTransitionMode(fromState, toState) {
    // combat → locomotion：等攻击动作完成再切入移动
    if (this.getCategory(fromState) === ACTION_CATEGORIES.COMBAT
        && this.getCategory(toState) === ACTION_CATEGORIES.LOCOMOTION) {
      return 'at_end';
    }
    // 一次性动作退出到 idle：at_end，避免打断导致动作不连贯
    if (isOneShotAction(fromState) && toState === 'idle') return 'at_end';
    return 'immediate';
  }

  /**
   * 重置状态机到指定状态（默认 idle）
   * @param {string} [state='idle'] - 初始叶节点状态
   */
  reset(state = 'idle') {
    this.currentCategory = this.getCategory(state);
    this.currentState = state;
    this.previousCategory = null;
    this.previousState = null;
  }
}

// ============================================================
// 导出关节名列表供外部使用
// ============================================================
export { JOINT_NAMES };
