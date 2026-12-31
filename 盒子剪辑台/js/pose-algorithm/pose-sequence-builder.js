/**
 * 姿态序列构建模块 — 将首帧/尾帧两个静态姿态合成为多关键帧姿态序列
 *
 * 核心思想：
 * - 输入：首帧关节角度(joints) + 尾帧关节角度(joints) + 时间/插值参数
 * - 输出：姿态序列宏语言（多个character_pose关键帧按时间排列）
 * - 引擎消费方式：逐帧调用 applyPose(joints)，配合 _poseTransition 平滑过渡
 *
 * 与"移动动作"(walk/run)的本质区别：
 * - 本模块生成的是 character_pose 类型的姿态序列（关节角度驱动）
 * - 移动动作是 walk/run 类型（path路径 + 状态机 + 混合空间驱动）
 * - 两者是引擎内完全不同的两套动作系统
 *
 * 插值算法：
 * - linear: 简单线性插值（基础版，与页面原有 interpolateJoints 一致）
 * - ease-in-out: 缓入缓出（sin曲线，运动更自然）
 * - 后续可扩展：slerp球面插值、贝塞尔曲线、运动学约束插值等
 *
 * 依赖：无（纯数据处理，不依赖THREE或全局状态）
 *
 * S18v（外置动作库接入）：
 *   - import js/actions/action-registry.js（crouch/land 过渡固定动作，符合5010规范）
 *   - import js/prompt-kb/fixed-action-scenarios.json 过渡场景规则
 *   - 相位帧优先从动作注册表获取真实快照，硬编码数值降级为 fallback
 */

// ===== 外置动作库（S18v：符合5010盒子剪辑台 js/actions/ 规范） =====
import { getPoseSnapshot as getRegistryPose, getDuration as getRegistryDuration, isFixedAction as registryIsFixed } from '../actions/action-registry.js?v=202612292140';
// S18w：22个基础动作资产外置化（对齐5010 actions.json/SSOT v1.2），消除 builder 内 ENGINE_ACTION_ASSETS 硬编码
import {
  ACTION_ASSETS as EXTERNAL_ACTION_ASSETS,
  ACTION_POSE_SNAPSHOTS as EXTERNAL_POSE_SNAPSHOTS,
  getActionAsset, getActionDuration, getActionCategory, isFixedAction as externalIsFixed, getActionPoseSnapshot
} from '../actions/action-assets.js?v=202612292140';
import { JOINT_IDS } from '../skeleton-manifest.js?v=202612292140';

// ===== 18个关节名称（与引擎 applyPose 映射表一致） =====
export const JOINT_NAMES = JOINT_IDS;

// ===== 插值类型枚举 =====
export const INTERPOLATION_TYPES = {
  LINEAR: 'linear',
  EASE_IN_OUT: 'ease-in-out',
  EASE_OUT_BACK: 'ease-out-back',      // 过冲回收（肢体惯性）
  SNAP_OUT: 'snap-out',                // 快速蓄力+惯性收尾（攻击/踢腿）
  EASE_OUT_CUBIC: 'ease-out-cubic',    // 三次方缓出
  EASE_OUT_ELASTIC: 'ease-out-elastic' // 弹性缓出
};

// ===== 关节分组（用于错峰插值/重叠动作）=====
// 核心关节先动，然后向远端传递（模拟人体运动链）
export const JOINT_GROUPS = {
  CORE: ['waist', 'body', 'neck', 'head'],           // 核心：t偏移0
  PROXIMAL: ['leftShoulder', 'rightShoulder', 'leftLeg', 'rightLeg'],  // 近端：偏移0.05
  MID: ['leftArm', 'rightArm', 'leftShin', 'rightShin'],                // 中端：偏移0.10
  DISTAL: ['leftForearm', 'rightForearm', 'leftWrist', 'rightWrist', 'leftAnkle', 'rightAnkle']  // 远端：偏移0.15
};

// 错峰延迟比例（相对于总时长）
export const STAGGER_DELAY = {
  CORE: 0,
  PROXIMAL: 0.05,
  MID: 0.10,
  DISTAL: 0.15
};

// ===== 人体关节限位（弧度，基于解剖学合理范围）=====
// 每帧插值后校验，超限则钳制
export const JOINT_LIMITS = {
  waist:       { x: [-0.5, 0.5],  y: [-1.0, 1.0],  z: [-0.3, 0.3] },
  body:        { x: [-0.8, 0.3],  y: [-0.5, 0.5],  z: [-0.2, 0.2] },  // S18y对齐真实识别：kick尾帧body=-0.6，原-0.6刚好边界，放宽到-0.8
  neck:        { x: [-0.5, 0.5],  y: [-0.8, 0.8],  z: [-0.3, 0.3] },
  head:        { x: [-0.8, 0.8],  y: [-1.2, 1.2],  z: [-0.5, 0.5] },
  leftShoulder:  { x: [-2.5, 1.0], y: [-1.5, 1.5], z: [-2.0, 2.0] },
  rightShoulder: { x: [-2.5, 1.0], y: [-1.5, 1.5], z: [-2.0, 2.0] },
  leftArm:    { x: [-2.5, 2.0],  y: [-1.0, 1.0],  z: [-0.5, 0.5] },   // S18y对齐真实识别：kick尾帧leftArm=1.628，原1.5超限
  rightArm:   { x: [-2.5, 2.0],  y: [-1.0, 1.0],  z: [-0.5, 0.5] },
  leftForearm: { x: [-3.2, 0.5], y: [-0.5, 0.5],  z: [-0.3, 0.3] },   // S18y对齐真实识别：kick尾帧leftForearm=-2.915，原-2.8超限
  rightForearm:{ x: [-3.2, 0.5], y: [-0.5, 0.5],  z: [-0.3, 0.3] },
  leftWrist:  { x: [-1.0, 0.5],  y: [-0.5, 0.5],  z: [-0.5, 0.5] },
  rightWrist: { x: [-1.0, 0.5],  y: [-0.5, 0.5],  z: [-0.5, 0.5] },
  leftLeg:    { x: [-1.5, 1.5],  y: [-0.5, 0.5],  z: [-1.0, 1.0] },
  rightLeg:   { x: [-1.5, 1.5],  y: [-0.5, 0.5],  z: [-1.0, 1.0] },
  leftShin:   { x: [0.0, 3.2],   y: [-0.3, 0.3],  z: [-0.3, 0.3] },   // S18y对齐真实识别：kick尾帧leftShin=2.977，原2.8超限
  rightShin:  { x: [0.0, 3.2],   y: [-0.3, 0.3],  z: [-0.3, 0.3] },
  leftAnkle:  { x: [-1.0, 0.5],  y: [-0.5, 0.5],  z: [-0.3, 0.3] },
  rightAnkle: { x: [-1.0, 0.5],  y: [-0.5, 0.5],  z: [-0.3, 0.3] }
};

/**
 * 获取关节所属分组
 */
export function getJointGroup(jointName) {
  for (const [group, joints] of Object.entries(JOINT_GROUPS)) {
    if (joints.includes(jointName)) return group;
  }
  return 'CORE'; // 默认核心组
}

/**
 * 错峰插值：不同关节组有不同的有效t（模拟人体运动链传递）
 * 核心先动 → 近端 → 中端 → 远端
 * S18s（API 顾问）：跨语义动作（跳跃→踢击）运动链断裂，过大的错峰会让断裂更明显——
 *   提供 staggerScale（<1 压缩错峰延迟）：动作链模式传 0.6 → 0.03/0.06/0.09
 * S18t（API 顾问）：错峰随动作幅度自适应——offset_joint = base * (1 - 0.5*Δnorm)，
 *   大幅度换姿态时人体"主动同步"（预激活），远端延迟压缩避免"躯干已转远端还在原地"
 * @param {Object} j1 - 起始关节角度
 * @param {Object} j2 - 结束关节角度
 * @param {number} t - 全局插值参数 0~1
 * @param {Function} baseInterpolator - 基础插值函数
 * @param {number} [staggerScale=1] - 错峰缩放（跨语义动作建议 0.6）
 * @returns {Object} 错峰插值后的关节角度
 */
export function interpolateJointsStaggered(j1, j2, t, baseInterpolator, staggerScale = 1) {
  // 全局最大关节差（Δnorm 归一化基准）
  let maxDelta = 0;
  JOINT_NAMES.forEach(name => {
    const a = j1[name] || { x: 0, y: 0, z: 0 };
    const b = j2[name] || { x: 0, y: 0, z: 0 };
    maxDelta = Math.max(maxDelta, Math.abs(b.x - a.x), Math.abs(b.y - a.y), Math.abs(b.z - a.z));
  });
  const result = {};
  JOINT_NAMES.forEach(name => {
    const group = getJointGroup(name);
    const a = j1[name] || { x: 0, y: 0, z: 0 };
    const b = j2[name] || { x: 0, y: 0, z: 0 };
    // S18t bridge pose：手臂同号且大幅摆动（|Δ|>0.8rad）→ 强制走"下摆路径"（先经 x≈0.4 下垂位再上摆到目标），
    //   避免直接旋转穿越躯干（人体运动学约束）
    const isArm = (name.includes('Arm') && !name.includes('Shoulder')) || name.includes('Forearm');
    if (isArm && ((a.x >= 0 && b.x >= 0) || (a.x <= 0 && b.x <= 0)) && Math.abs(b.x - a.x) > 0.8) {
      const jointDelta = Math.abs(b.x - a.x);
      const deltaNorm = maxDelta > 0 ? jointDelta / maxDelta : 0;
      const delay = (STAGGER_DELAY[group] || 0) * staggerScale * (1 - 0.5 * deltaNorm);
      const effectiveT = delay > 0 ? Math.max(0, Math.min(1, (t - delay) / (1 - delay))) : t;
      // 两段映射：0→0.5 下摆至 0.4；0.5→1 从 0.4 上摆至目标
      let x;
      if (effectiveT < 0.5) x = a.x + (0.4 - a.x) * (effectiveT / 0.5);
      else x = 0.4 + (b.x - 0.4) * ((effectiveT - 0.5) / 0.5);
      result[name] = { ...a, x };
      return;
    }
    const jointDelta = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y), Math.abs(b.z - a.z));
    const deltaNorm = maxDelta > 0 ? jointDelta / maxDelta : 0;
    const delay = (STAGGER_DELAY[group] || 0) * staggerScale * (1 - 0.5 * deltaNorm); // S18t 自适应
    // 有效t：延迟后重新映射到0~1
    const effectiveT = delay > 0 ? Math.max(0, Math.min(1, (t - delay) / (1 - delay))) : t;
    const interpolated = baseInterpolator({ [name]: a }, { [name]: b }, effectiveT);
    result[name] = interpolated[name];
  });
  return result;
}

/**
 * 关节限位钳制：将关节角度限制在人体合理范围内
 * S18t API 顾问：硬钳制（clamp 到边界）在边界处角度不连续→二次跳变；改"软钳制"指数渐进——
 *   接近限位时减速逼近（exp 衰减），超限时指数回拉，消除"撞墙反弹"
 * @param {Object} joints - 关节角度对象
 * @returns {Object} { joints, clampedCount } - 钳制后的关节和被钳制的关节数
 */
function softClamp(theta, min, max, margin = 0.15) {
  if (theta < min) return min + (theta - min) * Math.exp((theta - min) / margin);
  if (theta > max) return max - (max - theta) * Math.exp((max - theta) / margin);
  return theta;
}
export function clampJointsToHumanLimits(joints) {
  const result = {};
  let clampedCount = 0;
  const clampedJoints = [];

  JOINT_NAMES.forEach(name => {
    const j = joints[name] || { x: 0, y: 0, z: 0 };
    const limits = JOINT_LIMITS[name];
    if (!limits) {
      result[name] = { x: j.x, y: j.y, z: j.z };
      return;
    }
    const cx = +softClamp(j.x, limits.x[0], limits.x[1]).toFixed(4);
    const cy = +softClamp(j.y, limits.y[0], limits.y[1]).toFixed(4);
    const cz = +softClamp(j.z, limits.z[0], limits.z[1]).toFixed(4);
    if (cx !== j.x || cy !== j.y || cz !== j.z) {
      clampedCount++;
      clampedJoints.push(name);
    }
    result[name] = { x: cx, y: cy, z: cz };
  });

  return { joints: result, clampedCount, clampedJoints };
}

// ===== 默认配置 =====
export const DEFAULT_SEQUENCE_OPTIONS = {
  startTime: 0,           // 首帧时间（秒）
  endTime: 3,             // 尾帧时间（秒）
  interval: 0.5,          // 插值帧间隔（秒）
  interpolation: 'ease-in-out',  // 插值类型
  duration: 3,            // 每个pose的duration（秒）
  characterId: 'a',       // 角色ID
  includeSkin: true,      // 是否在meta中包含皮肤信息
  enableStagger: true,    // 是否启用关节错峰插值（重叠动作）
  enableJointClamp: true, // 是否启用中间帧关节限位钳制
  // === 高级动作物理（新增，解决"掰玩具"感）===
  enableAnticipation: true,   // 预备动作帧（动作前反向蓄力）
  anticipationAmount: 0.10,   // 预备幅度（0~0.2）
  anticipationTimeRatio: 0.12, // 预备帧占总时长比例（前12%）
  enableFollowThrough: true,  // 跟随动作帧（动作后惯性过冲）
  followThroughAmount: 0.06,  // 过冲幅度（0~0.15）
  followThroughTimeRatio: 0.12, // 跟随帧占总时长比例（后12%）
  enableSpringPhysics: true,  // 弹簧物理次级运动（远端关节惯性跟随）
  springStrength: 0.8,        // 弹簧物理强度（0~2，默认0.8避免过强）
  // === 过渡切片系统（非API启发式插入中间动作）===
  enableTransitionSlices: true, // 检测到大幅跨状态过渡时自动插入中间切片
  enableActionChain: true,      // S18e 动作链优先：有引擎动作建议时中间过渡引入"已有动作"（actions.json 资产）
  landingDropHeight: 0.25,      // 落地缓冲段的初始腾空高度（root.y）
  // === 关节人性化（S18b 补强：普通路径接入，中间帧中性微调，首尾保持）===
  enableHumanization: true,     // 中间帧关节人性化开关
  humanizationScale: 0.3,       // 人性化强度（0~1，越大越接近中性微弯）
  humanizationApplyTo: ['shin', 'forearm'], // 人性化作用关节（默认肘/膝微弯）
};

/**
 * 验证关节数据完整性
 * @param {Object} joints - 关节角度对象
 * @returns {Object} { valid, missing, joints } - 验证结果，joints为补全后的数据
 */
export function validateJoints(joints) {
  if (!joints || typeof joints !== 'object') {
    return { valid: false, missing: JOINT_NAMES.slice(), joints: null };
  }

  const missing = [];
  const completed = {};

  JOINT_NAMES.forEach(name => {
    if (joints[name] && typeof joints[name] === 'object') {
      completed[name] = {
        x: Number(joints[name].x) || 0,
        y: Number(joints[name].y) || 0,
        z: Number(joints[name].z) || 0
      };
    } else {
      missing.push(name);
      completed[name] = { x: 0, y: 0, z: 0 };
    }
  });

  return {
    valid: missing.length === 0,
    missing,
    joints: completed
  };
}

/**
 * 线性插值两个关节角度集合
 * @param {Object} j1 - 起始关节角度
 * @param {Object} j2 - 结束关节角度
 * @param {number} t - 插值参数 0~1 (0=j1, 1=j2)
 * @returns {Object} 插值后的关节角度
 */
export function interpolateJointsLinear(j1, j2, t) {
  const result = {};
  const tt = Math.max(0, Math.min(1, t));

  JOINT_NAMES.forEach(name => {
    const a = j1[name] || { x: 0, y: 0, z: 0 };
    const b = j2[name] || { x: 0, y: 0, z: 0 };
    result[name] = {
      x: a.x + (b.x - a.x) * tt,
      y: a.y + (b.y - a.y) * tt,
      z: a.z + (b.z - a.z) * tt
    };
  });

  return result;
}

/**
 * 缓入缓出插值（sin曲线，运动更自然）
 * 加速度从0开始，到中间最大，到末尾减为0
 * @param {Object} j1 - 起始关节角度
 * @param {Object} j2 - 结束关节角度
 * @param {number} t - 插值参数 0~1
 * @returns {Object} 插值后的关节角度
 */
export function interpolateJointsEaseInOut(j1, j2, t) {
  const tt = Math.max(0, Math.min(1, t));
  // ease-in-out: f(t) = -(cos(π*t) - 1) / 2
  const eased = -(Math.cos(Math.PI * tt) - 1) / 2;
  return interpolateJointsLinear(j1, j2, eased);
}

// ============================================================
// 高级缓动曲线系统（移植自引擎 animation-engine.js）
// 解决"匀速机械感"问题：动作不是匀速的，有加速/减速/过冲/回收
// ============================================================

/**
 * 对动画进度值应用缓动曲线
 * @param {number} t - 原始进度 0-1
 * @param {string} type - 缓动类型
 * @returns {number} 缓动后进度 0-1（可能短暂超出0-1，用于过冲效果）
 */
export function applyEase(t, type = 'easeInOutSine') {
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
      // 过冲后回收：先超过目标，再弹回
      // S18s（API 顾问）：1.70158 过冲在关节余量小时必超限（21 处钳制），降为 1.2 保守过冲
      const c1 = 1.2;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    }
    case 'easeOutElastic': {
      // 弹性缓出：多次振荡后稳定
      if (t === 0 || t === 1) return t;
      return Math.pow(2, -10 * t) * Math.sin((t - 0.1) * 5 * Math.PI) + 1;
    }
    case 'easeOutQuart':
      return 1 - Math.pow(1 - t, 4);
    case 'easeInOutQuart':
      return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
    case 'snapOut': {
      // 快速蓄力+惯性收尾：前30%快速到达，后70%缓慢过冲回收
      // 适合攻击/踢腿等爆发力动作
      if (t < 0.3) return t / 0.3;
      const tt = (t - 0.3) / 0.7;
      return 1.0 + Math.sin(tt * Math.PI) * 0.08 * (1 - tt);
    }
    default:
      return -(Math.cos(Math.PI * t) - 1) / 2;
  }
}

/**
 * 过冲回收插值（easeOutBack）
 * 动作末尾轻微超过目标，然后弹回 — 模拟肢体惯性
 * @param {Object} j1 - 起始关节角度
 * @param {Object} j2 - 结束关节角度
 * @param {number} t - 插值参数 0~1
 * @returns {Object} 插值后的关节角度
 */
export function interpolateJointsEaseOutBack(j1, j2, t) {
  const eased = applyEase(t, 'easeOutBack');
  return interpolateJointsLinear(j1, j2, eased);
}

/**
 * 快速蓄力+惯性收尾插值（snapOut）
 * 前30%快速到位，后70%缓慢过冲回收 — 适合攻击/踢腿
 * @param {Object} j1 - 起始关节角度
 * @param {Object} j2 - 结束关节角度
 * @param {number} t - 插值参数 0~1
 * @returns {Object} 插值后的关节角度
 */
export function interpolateJointsSnapOut(j1, j2, t) {
  const eased = applyEase(t, 'snapOut');
  return interpolateJointsLinear(j1, j2, eased);
}

// ============================================================
// 预备动作 + 跟随动作帧生成
// 解决"掰玩具"感：动作前有反向蓄力，动作后有惯性过冲
// 基于动画12原则：Anticipation（预备）+ Follow-through（跟随）
// ============================================================

/**
 * 生成预备动作帧（Anticipation）
 * 在动作开始前，关节反向偏移目标的一定比例，创造"蓄力"感
 * 原理：人类在做大幅度动作前，会先向反方向轻微移动
 * @param {Object} j1 - 起始关节角度（当前姿态）
 * @param {Object} j2 - 结束关节角度（目标姿态）
 * @param {number} amount - 预备幅度（0~0.2，默认0.12，即反向偏移目标差的12%）
 * @returns {Object} 预备动作帧的关节角度
 */
export function generateAnticipationPose(j1, j2, amount = 0.12) {
  const result = {};
  const clampedAmount = Math.max(0, Math.min(0.25, amount));

  // 使用输入中实际存在的关节键（不依赖固定的JOINT_NAMES）
  const jointKeys = Object.keys(j1 || {});
  jointKeys.forEach(name => {
    const a = j1[name] || { x: 0, y: 0, z: 0 };
    const b = j2[name] || { x: 0, y: 0, z: 0 };
    // 反向偏移：从起始姿态向目标的反方向移动 amount
    result[name] = {
      x: a.x - (b.x - a.x) * clampedAmount,
      y: a.y - (b.y - a.y) * clampedAmount,
      z: a.z - (b.z - a.z) * clampedAmount,
    };
  });

  return result;
}

/**
 * 生成跟随动作帧（Follow-through）
 * 在动作结束后，关节超过目标一定比例，然后回收 — 模拟惯性
 * 原理：肢体不会立即停止，会因惯性轻微过冲
 * @param {Object} j1 - 起始关节角度
 * @param {Object} j2 - 结束关节角度（目标姿态）
 * @param {number} amount - 过冲幅度（0~0.15，默认0.08，即超过目标差的8%）
 * @returns {Object} 跟随动作帧的关节角度
 */
export function generateFollowThroughPose(j1, j2, amount = 0.08) {
  const result = {};
  const clampedAmount = Math.max(0, Math.min(0.2, amount));

  // 使用输入中实际存在的关节键
  const jointKeys = Object.keys(j2 || {});
  jointKeys.forEach(name => {
    const a = j1[name] || { x: 0, y: 0, z: 0 };
    const b = j2[name] || { x: 0, y: 0, z: 0 };
    // 过冲：超过目标姿态 amount
    result[name] = {
      x: b.x + (b.x - a.x) * clampedAmount,
      y: b.y + (b.y - a.y) * clampedAmount,
      z: b.z + (b.z - a.z) * clampedAmount,
    };
  });

  return result;
}

/**
 * 根据插值类型选择插值函数
 * @param {string} type - 插值类型
 * @returns {Function} 插值函数
 */
export function getInterpolator(type) {
  switch (type) {
    case INTERPOLATION_TYPES.LINEAR:
      return interpolateJointsLinear;
    case INTERPOLATION_TYPES.EASE_IN_OUT:
      return interpolateJointsEaseInOut;
    case INTERPOLATION_TYPES.EASE_OUT_BACK:
      return interpolateJointsEaseOutBack;
    case INTERPOLATION_TYPES.SNAP_OUT:
      return interpolateJointsSnapOut;
    case INTERPOLATION_TYPES.EASE_OUT_CUBIC:
      return (j1, j2, t) => interpolateJointsLinear(j1, j2, applyEase(t, 'easeOutCubic'));
    case INTERPOLATION_TYPES.EASE_OUT_ELASTIC:
      return (j1, j2, t) => interpolateJointsLinear(j1, j2, applyEase(t, 'easeOutElastic'));
    default:
      return interpolateJointsEaseInOut;
  }
}

// ============================================================
// 过渡切片系统（非API启发式 + 中间动作插入）
// 依据：跳跃→踢击类"跨物理状态"过渡（腾空→单腿支撑），
// 纯角度插值必然产生滑步/膝盖乱扭/边界跳变。
// 方案：用姿态差异信号（kneeDelta/torsoDelta/armDelta/legAsym/supportSwap）
// 自动推导中间切片（落地缓冲→蓄力→爆发→收腿→稳定），
// 每段使用独立缓动与根运动(root)轨迹。
// 规则与结构来自 pose-advisor.mjs 算法顾问咨询结果。
// ============================================================

// 过渡切片段定义（时间比例为总时长归一化）
export const TRANSITION_SEGMENTS = {
  LANDING:  { id: 'A-landing',    t0: 0.00, t1: 0.18, ease: 'easeOutCubic', label: '落地缓冲' },
  CHARGE:   { id: 'B-charge',     t0: 0.18, t1: 0.42, ease: 'easeInOutSine', label: '重心转移+蓄力' },
  BURST:    { id: 'C-burst',      t0: 0.42, t1: 0.62, ease: 'snapOut',       label: '爆发踢出' },
  RECOVER:  { id: 'D-recover',    t0: 0.62, t1: 0.85, ease: 'easeOutBack',   label: '收腿回位' },
  SETTLE:   { id: 'E-settle',     t0: 0.85, t1: 1.00, ease: 'easeOutCubic', label: '稳定' }
};

/**
 * 计算姿态差异信号（纯数值，无需视觉）
 * @param {Object} poseA - 首帧关节角度
 * @param {Object} poseB - 尾帧关节角度
 * @returns {Object} { kneeDelta, torsoDelta, armDelta, legAsym, supportSwap, startKneeFlex, endKneeFlex, actionLeg,
 *                     avgKneeStart, kneeDiffStart, legOpenStart, legOpenEnd, legOpenDelta, torsoLeanStart, armBackStart }
 */
export function computeTransitionSignals(poseA, poseB) {
  const a = validateJoints(poseA).joints;
  const b = validateJoints(poseB).joints;
  const d = (name, axis) => Math.abs((b[name]?.[axis] || 0) - (a[name]?.[axis] || 0));

  const kneeDelta = d('leftLeg', 'x') + d('rightLeg', 'x') + d('leftShin', 'x') + d('rightShin', 'x');
  const torsoDelta = d('body', 'x') + d('waist', 'x');
  const armDelta = d('leftArm', 'x') + d('rightArm', 'x');
  const legAsym = Math.abs((b.leftLeg?.x || 0) - (b.rightLeg?.x || 0));
  const supportSwap =
    Math.sign((a.leftLeg?.x || 0) - (a.rightLeg?.x || 0)) !==
    Math.sign((b.leftLeg?.x || 0) - (b.rightLeg?.x || 0));
  const startKneeFlex = Math.max(a.leftShin?.x || 0, a.rightShin?.x || 0);
  const endKneeFlex = Math.max(b.leftShin?.x || 0, b.rightShin?.x || 0);

  // 动作腿：首尾大腿角度变化更大的那条
  const leftLegDelta = d('leftLeg', 'x');
  const rightLegDelta = d('rightLeg', 'x');
  const actionLeg = leftLegDelta >= rightLegDelta ? 'left' : 'right';

  // 首帧姿态分类所需信号（来自 pose-advisor 序列顾问，见 TRIGGER_RULES）
  const avgKneeStart = ((a.leftShin?.x || 0) + (a.rightShin?.x || 0)) / 2;
  const kneeDiffStart = Math.abs((a.leftShin?.x || 0) - (a.rightShin?.x || 0));
  const legOpenStart = ((a.leftLeg?.z || 0) + (a.rightLeg?.z || 0)) / 2;
  const legOpenEnd = ((b.leftLeg?.z || 0) + (b.rightLeg?.z || 0)) / 2;
  const legOpenDelta = legOpenEnd - legOpenStart;
  const torsoLeanStart = a.body?.x || 0;                       // 负=后仰
  const armBackStart = Math.min(a.leftArm?.x || 0, a.rightArm?.x || 0) < -0.8
    || Math.max(a.leftArm?.x || 0, a.rightArm?.x || 0) > 0.8;  // 任一臂大幅摆动（蓄力预备）

  // S18r API 顾问（姿态兼容性预检 + 落脚检测）：
  // stepSignal=重心转移需落脚（支撑脚切换 或 尾帧单腿高抬=踢/跨步发力后必然落脚/前移）
  // mirrorSwap=左右臂语义互换（首帧左臂 vs 尾帧右臂差异 < 首帧左臂 vs 尾帧左臂差异 → 左右换边）
  const stepSignal = supportSwap || legAsym > 0.8;
  const mirrorSwap = Math.abs((b.rightArm?.x || 0) - (a.leftArm?.x || 0)) < Math.abs((b.leftArm?.x || 0) - (a.leftArm?.x || 0));
  // S18u（通用性验证）：armSym=尾帧双臂对称度（cast 施法=双臂对称前伸 vs attack 挥击=单臂主导不对称）
  //   同号 → 0~1 对称度（幅值接近=1）；异号 → -1（明确不对称）
  const laEnd = b.leftArm?.x || 0, raEnd = b.rightArm?.x || 0;
  const armSym = (laEnd * raEnd >= 0)
    ? +(1 - Math.abs(laEnd - raEnd) / Math.max(Math.abs(laEnd), Math.abs(raEnd), 0.001)).toFixed(2)
    : -1;

  // P7共识算法扩展：头/肩/手/整体能量信号（只做加法，不破坏现有结构）
  // 头部信号：点头/摇头/环顾的识别依据
  const headDelta = d('head', 'x') + d('head', 'y') + d('head', 'z');
  const neckDelta = d('neck', 'x') + d('neck', 'y') + d('neck', 'z');
  const headNod = Math.abs((b.head?.x || 0) - (a.head?.x || 0));  // 前后点头
  const headShake = Math.abs((b.head?.y || 0) - (a.head?.y || 0)); // 左右摇头
  // 肩部信号：耸肩/沉肩的识别依据
  const shoulderDelta = d('leftShoulder', 'x') + d('leftShoulder', 'y') + d('leftShoulder', 'z')
                      + d('rightShoulder', 'x') + d('rightShoulder', 'y') + d('rightShoulder', 'z');
  const shoulderShrug = Math.abs((b.leftShoulder?.y || 0) - (a.leftShoulder?.y || 0))
                      + Math.abs((b.rightShoulder?.y || 0) - (a.rightShoulder?.y || 0));
  // 手部/前臂信号：指向/挥手/施法的识别依据
  const forearmDelta = d('leftForearm', 'x') + d('rightForearm', 'x');
  const wristDelta = d('leftWrist', 'x') + d('leftWrist', 'y') + d('leftWrist', 'z')
                   + d('rightWrist', 'x') + d('rightWrist', 'y') + d('rightWrist', 'z');
  const pointSignal = Math.abs(b.leftArm?.x || 0) > 1.0 || Math.abs(b.rightArm?.x || 0) > 1.0; // 单臂前伸=指向
  // 整体能量信号：用于动态决定切片数量（能量大→切片多，能量小→切片少）
  const totalDelta = kneeDelta + torsoDelta + armDelta + headDelta + shoulderDelta + forearmDelta + wristDelta;
  const energyLevel = totalDelta < 2.0 ? 'low' : (totalDelta < 5.0 ? 'medium' : 'high');
  // 动作主导信号：判断是腿部主导还是臂部主导
  const legDominant = kneeDelta > armDelta * 1.2;
  const armDominant = armDelta > kneeDelta * 1.2;
  const upperBodyDominant = (armDelta + shoulderDelta + headDelta) > (kneeDelta + torsoDelta);

  return { kneeDelta, torsoDelta, armDelta, legAsym, supportSwap, startKneeFlex, endKneeFlex, actionLeg,
           avgKneeStart, kneeDiffStart, legOpenStart, legOpenEnd, legOpenDelta, torsoLeanStart, armBackStart,
           stepSignal, mirrorSwap, armSym,
           // P7扩展信号
           headDelta, neckDelta, headNod, headShake, shoulderDelta, shoulderShrug,
           forearmDelta, wristDelta, pointSignal, totalDelta, energyLevel,
           legDominant, armDominant, upperBodyDominant };
}

/**
 * 首帧姿态分类：决定过渡段序（落地缓冲开头 vs 蓄力开头）
 * - 'squat'  蓄力态：深屈膝+双腿不对称（低姿态预备，如跳跃/踢击前蓄力）→ 段序 CHARGE开头（蓄力保持→蹬伸→踢出→收腿落地）
 * - 'air'    腾空态：膝屈且躯干后仰/单侧腿近伸直 → 段序 LANDING开头（落地缓冲先行）
 * - 'ground' 支撑态：浅屈膝、姿态稳定 → 按基础规则
 * 依据：pose-advisor 序列顾问对真实数据（action_jump→action_kick）的判断
 */
export function classifyStartPose(s) {
  if (s.avgKneeStart > 1.5 && (s.kneeDiffStart > 0.5 || s.armBackStart)) return 'squat';
  if (s.startKneeFlex > 0.5 && s.torsoLeanStart < -0.3) return 'air';
  return 'ground';
}

/**
 * 触发对照表：本地可检测信号 → 应插入的过渡切片（固化自 API 顾问 localRules，origin=引擎资产出处）
 * 非API 执行确定性规则；语义类（腾空高度/位移/踢击目标）留给引擎动作行或 API。
 */
export const TRIGGER_RULES = [
  {
    id: 'K1', action: 'CHARGE(蓄力保持)',
    signal: 'avgKnee>2.0 且 kneeDiff>0.8 且 双臂预备摆',
    match: s => s.avgKneeStart > 2.0 && s.kneeDiffStart > 0.8 && s.armBackStart,
    origin: '引擎jump蓄力段(前20%屈腿0.3/屈膝0.6) + pose-rule-mapper跳跃规则(膝屈30-90°)',
  },
  {
    id: 'K2', action: 'BURST(蹬伸踢出)',
    signal: '腿开合由负转正 且 单侧膝屈开始收敛',
    match: s => s.legOpenDelta > 0.4 && (s.kneeDiffStart > 0.5 || s.kneeDelta > 1.5),
    origin: '引擎jump起跳段(膝屈快速减小+腿伸展) + 抛物线 arc=sin(t·π)·2.5',
  },
  {
    id: 'K3', action: 'BURST(踢出顶点)',
    signal: '躯干后仰加深(body.x<-0.35) 且 腿开合>0.4',
    match: s => s.torsoLeanStart < -0.35 && s.legOpenEnd > 0.4,
    origin: 'pose-rule-mapper攻击规则(肩屈>60°+肘屈<90°) + 引擎宏语言attack',
  },
  {
    id: 'K4', action: 'RECOVER(收腿回位/落地缓冲)',
    signal: '尾帧膝屈回升(单侧 shin.x 深屈) 且 avgKnee 回升',
    match: s => s.endKneeFlex > 0.5 && s.endKneeFlex > s.startKneeFlex,
    origin: '引擎jump落地缓冲段(屈膝 sin曲线 腿0.2/膝0.3) + 弹簧物理',
  },
];

// ===== A4：配置文件规则自动同步（读取端）=====
let _transitionRulesCache = null;
const DEFAULT_TRANSITION_RULES = { version: '1.0', rules: [], gravityRules: [] };

/**
 * 从JSON文件加载过渡规则（浏览器fetch，异步）
 * @param {string} [url] - 规则文件路径，默认 ./js/pose-algorithm/transition-rules.json
 * @returns {Promise<{ok:boolean, ruleCount:number, source?:string, error?:string}>}
 */
export async function loadTransitionRules(url) {
  const ruleUrl = url || './js/pose-algorithm/transition-rules.json';
  try {
    const resp = await fetch(ruleUrl, { cache: 'no-store' });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const data = await resp.json();
    if (data && Array.isArray(data.rules)) {
      _transitionRulesCache = data;
      return { ok: true, ruleCount: data.rules.length, source: ruleUrl };
    }
    throw new Error('invalid rules format');
  } catch (e) {
    _transitionRulesCache = DEFAULT_TRANSITION_RULES;
    return { ok: false, error: e.message, ruleCount: 0 };
  }
}

/** 同步获取当前规则缓存 */
function getTransitionRules() {
  return _transitionRulesCache || DEFAULT_TRANSITION_RULES;
}

/** 解析 ">0.8" / "<=1.2" 等条件字符串并判断 */
function evalRuleCondition(condStr, value) {
  if (typeof condStr !== 'string' || typeof value !== 'number') return false;
  const m = condStr.match(/^(>=|<=|==|!=|>|<)\s*(-?[\d.]+)$/);
  if (!m) return false;
  const op = m[1];
  const target = parseFloat(m[2]);
  switch (op) {
    case '>': return value > target;
    case '<': return value < target;
    case '>=': return value >= target;
    case '<=': return value <= target;
    case '==': return Math.abs(value - target) < 0.001;
    case '!=': return Math.abs(value - target) >= 0.001;
    default: return false;
  }
}

/** 检查配置规则是否匹配当前信号，返回匹配的规则数组 */
function matchConfigRules(signals) {
  const rulesData = getTransitionRules();
  const matched = [];
  if (!rulesData.rules || !rulesData.rules.length) return matched;
  for (const rule of rulesData.rules) {
    if (!rule.signal || typeof rule.signal !== 'object') continue;
    let allMatch = true;
    for (const [key, cond] of Object.entries(rule.signal)) {
      const val = signals[key];
      if (typeof val !== 'number' || !evalRuleCondition(cond, val)) {
        allMatch = false;
        break;
      }
    }
    if (allMatch && rule.action) matched.push(rule);
  }
  return matched;
}

/**
 * 检测应插入哪些过渡切片（规则 R1-R5 + 首帧姿态分类 + 触发对照表）
 * @param {Object} poseA - 首帧
 * @param {Object} poseB - 尾帧
 * @returns {Object|null} { segments:[段id], order:[段序], paramOverrides, signals, startPose } 未触发返回null
 */
export function detectTransitionSlices(poseA, poseB) {
  const s = computeTransitionSignals(poseA, poseB);
  const segments = [];
  const paramOverrides = {};
  const startPose = classifyStartPose(s);

  if (startPose === 'squat') {
    // 蓄力态：蓄力保持→蹬伸踢出→收腿落地；不开头落地缓冲（首帧不是腾空）
    segments.push('CHARGE');
    paramOverrides.anticipationAmount = 0.20;
    // 蹬伸/踢出：腿开合转正 或 下肢大幅运动 或 上肢大幅挥动（API反馈：armDelta>1.5也应触发爆发）
    if (s.kneeDelta > 1.5 || s.legOpenDelta > 0.4 || s.armDelta > 1.5) { segments.push('BURST'); paramOverrides.springStrength = 0.60; }
    // 尾帧膝屈加深 → 收腿回位；S18c补强：一旦有爆发段，必然需要收腿落地缓冲段
    if ((s.endKneeFlex > 0.5 && s.endKneeFlex > s.startKneeFlex) || segments.includes('BURST')) { segments.push('RECOVER'); paramOverrides.followThroughAmount = 0.10; }
  } else {
    // 常规/腾空态：R1-R5
    // R1 需要落地缓冲：下肢变化大 且 首帧膝屈明显（腾空/屈腿态）
    if (s.kneeDelta > 1.2 && s.startKneeFlex > 0.5) segments.push('LANDING');
    // R2 需要蓄力：躯干摆幅大 或 手臂摆幅大
    if (s.torsoDelta > 0.3 || s.armDelta > 1.5) { segments.push('CHARGE'); paramOverrides.anticipationAmount = 0.20; }
    // R3 需要重心转移：支撑腿切换 或 尾帧双腿高度不对称
    if (s.supportSwap || s.legAsym > 1.0) { segments.push('CHARGE'); paramOverrides.lateralShift = true; }
    // R4 需要爆发段：下肢大幅运动
    if (s.kneeDelta > 1.5) { segments.push('BURST'); paramOverrides.springStrength = 0.60; }
    // R5 需要收腿：尾帧膝屈加深；S18c 补强：一旦有爆发段（起跳/踢出），必然需要收腿落地缓冲段
    if ((s.endKneeFlex > 0.4 && s.endKneeFlex > s.startKneeFlex) || segments.includes('BURST')) { segments.push('RECOVER'); paramOverrides.followThroughAmount = 0.10; }
  }
  // E 稳定段：任何过渡都保留（收敛到尾帧）
  segments.push('SETTLE');

  const unique = [...new Set(segments)];
  if (unique.length < 2) return null;

  // P7共识算法：基于能量级别动态决定切片数量（不硬绑定，适配各种动态情况）
  // - low能量（小幅度过渡，如点头/耸肩/指向）：减少切片，只保留必要段
  // - medium能量：标准切片
  // - high能量（大幅度过渡，如跳跃/踢击）：保留完整切片
  let finalSegments = unique;
  if (s.energyLevel === 'low' && unique.length > 3) {
    // 低能量：只保留CHARGE和SETTLE（如果有），跳过LANDING/BURST/RECOVER
    finalSegments = unique.filter(seg => seg === 'CHARGE' || seg === 'SETTLE');
    if (finalSegments.length < 2) finalSegments = unique; // 保证至少2段
  }

  // P7共识算法：基于新信号的动作识别（头/肩/手主导的动作）
  // 这些动作不需要腿部的LANDING/BURST/RECOVER段，只需要CHARGE→SETTLE
  const upperBodyAction = s.headNod > 0.3 || s.headShake > 0.3 || s.shoulderShrug > 0.2 || s.pointSignal;
  if (upperBodyAction && s.energyLevel !== 'high') {
    finalSegments = ['CHARGE', 'SETTLE'];
    paramOverrides.anticipationAmount = 0.10; // 上半身动作预备较小
  }

  // 段序：蓄力态 CHARGE 开头（无 LANDING）；否则固定 LANDING→CHARGE→BURST→RECOVER→SETTLE
  let order = ['LANDING', 'CHARGE', 'BURST', 'RECOVER', 'SETTLE'];
  if (startPose === 'squat') order = ['CHARGE', 'BURST', 'RECOVER', 'SETTLE'];
  // P7：上半身动作的段序简化为 CHARGE→SETTLE
  if (upperBodyAction) order = ['CHARGE', 'SETTLE'];

  // S12：动作链建议（M2 对照表入口）——识别信号 → 引擎动作链（中间该插什么动作）；S18f 传 startPose 分类（squat/air/ground）
  const actionChain = inferActionChain(s, startPose);

  // A4：配置文件规则匹配——API localRules固化后可自动驱动动作链
  const configMatches = matchConfigRules(s);
  if (configMatches.length > 0 && actionChain && Array.isArray(actionChain.chain)) {
    const existing = new Set(actionChain.chain);
    for (const rule of configMatches) {
      if (!existing.has(rule.action)) {
        actionChain.chain.unshift(rule.action);  // position="before"时前置
        existing.add(rule.action);
      }
    }
    actionChain.actionChainHint = actionChain.chain.join('→');
    actionChain._configRulesApplied = configMatches.map(r => r.id);
  }

  return { segments: finalSegments, order, paramOverrides, signals: s, startPose, actionChain, energyLevel: s.energyLevel, upperBodyAction };
}

/**
 * 生成带过渡切片的姿态序列
 * 五段结构：A落地缓冲→B蓄力→C爆发→D收腿→E稳定
 * 每段独立缓动 + 关节意图 + 根运动(root)轨迹，逐段错峰插值+限位钳制
 * @param {Object} startJoints - 首帧
 * @param {Object} endJoints - 尾帧
 * @param {Object} options - 同 buildPoseSequence
 * @param {Object} transition - detectTransitionSlices 的返回值
 * @returns {Object} 序列对象（含 root 字段，向后兼容）
 */
export function buildTransitionSequence(startJoints, endJoints, options = {}, transition = null) {
  const opts = { ...DEFAULT_SEQUENCE_OPTIONS, ...options };
  const sJoints = validateJoints(startJoints).joints;
  const eJoints = validateJoints(endJoints).joints;
  const baseTimeDiff = opts.endTime - opts.startTime;
  const interval = opts.interval;
  const stepCount = Math.max(1, Math.floor(baseTimeDiff / interval));

  // 生效段（按时间序，去重，E 保证在最后）
  // 段序可被 detectTransitionSlices 按首帧姿态分类调整（蓄力态=CHARGE开头，无LANDING）
  const order = transition?.order || ['LANDING', 'CHARGE', 'BURST', 'RECOVER', 'SETTLE'];
  const segIds = [...new Set(order.filter(id => transition?.segments?.includes(id)))];
  if (!segIds.includes('SETTLE')) segIds.push('SETTLE');
  let finalSegs = segIds.map(id => TRANSITION_SEGMENTS[id]);

  // 自定义段序（首帧蓄力态无LANDING时 CHARGE 开头）→ 按序重新均分时间窗（0→1）
  // 否则 CHARGE 沿用绝对 t0=0.18，首帧落在 0.54s，时间轴错位导致帧间跳变放大
  if (finalSegs.length && finalSegs[0].t0 > 0.001) {
    const n = finalSegs.length;
    finalSegs = finalSegs.map((seg, i) => ({
      ...seg,
      t0: i / n,
      t1: (i + 1) / n,
    }));
  }

  const actions = [];
  let totalClamped = 0;
  let startClamped = 0;
  let endClamped = 0;
  const clampedFrames = [];
  const rootKeyframes = [];

  // 根运动轨迹（root.y 相对地面：正=抬升/腾空，负=下沉/下蹲压缩；dx/dz 侧移）
  // P5架构修复（API建议）：B-charge蓄力下蹲必须下沉（sink），C-burst从下沉位置爆发抬升，
  //   之前 B-charge y0=0→y1=0 导致"半空中做动作"的不真实感。
  //   参考迪士尼 Generative Motion Rig：root轨迹作为"意图"，垂直位移由物理/状态机驱动。
  // key 与 TRANSITION_SEGMENTS.id 一致（'A-landing' 等）
  const landingDrop = opts.landingDropHeight > 0 ? opts.landingDropHeight : 0;
  // P8数据驱动：基于动作类型的能量-位移映射（替代拍脑袋的low*0.5/high*1.3乘数）
  // 依据：从5010端30个固定动作资产的duration/category统计得到
  // - 全身爆发类（jump/kick/uppercut）：高能量，root位移大
  // - 上半身攻击类（attack/cast/hit）：中能量，root位移中
  // - 原地社交类（nod/shrug/wave/point/bow/cheer）：低能量，root位移小
  // - 移动类（walk/run）：中能量，有水平位移
  const ACTION_ENERGY_PROFILE = {
    jump: { sink: 0.18, lift: 0.45, category: 'fullbody-explosive' },
    kick: { sink: 0.15, lift: 0.35, category: 'fullbody-explosive' },
    uppercut: { sink: 0.12, lift: 0.25, category: 'upperbody-explosive' },
    attack: { sink: 0.10, lift: 0.20, category: 'upperbody-attack' },
    cast: { sink: 0.06, lift: 0.10, category: 'upperbody-cast' },
    hit: { sink: 0.08, lift: 0.05, category: 'upperbody-reactive' },
    dodge: { sink: 0.10, lift: 0.08, category: 'fullbody-evasive' },
    backstep: { sink: 0.08, lift: 0.05, category: 'fullbody-evasive' },
    nod: { sink: 0.02, lift: 0.02, category: 'upperbody-social' },
    shake_head: { sink: 0.02, lift: 0.02, category: 'upperbody-social' },
    shrug: { sink: 0.03, lift: 0.03, category: 'upperbody-social' },
    point: { sink: 0.02, lift: 0.02, category: 'upperbody-social' },
    wave: { sink: 0.03, lift: 0.03, category: 'upperbody-social' },
    bow: { sink: 0.05, lift: 0.02, category: 'upperbody-social' },
    cheer: { sink: 0.06, lift: 0.10, category: 'upperbody-social' },
  };
  // 从动作链中提取主导动作的能量配置
  const chainActions = transition?.actionChain?.chain || [];
  let dominantProfile = ACTION_ENERGY_PROFILE.attack; // 默认中能量
  for (const act of chainActions) {
    if (ACTION_ENERGY_PROFILE[act]) {
      // 优先选择高能量动作（jump/kick > attack > cast > social）
      if (ACTION_ENERGY_PROFILE[act].sink > dominantProfile.sink) {
        dominantProfile = ACTION_ENERGY_PROFILE[act];
      }
    }
  }
  // P7共识算法：energyLevel作为微调系数（在动作类型基础上微调）
  const energyLevel = transition?.signals?.energyLevel || 'medium';
  const energyFineTune = energyLevel === 'low' ? 0.8 : (energyLevel === 'high' ? 1.15 : 1.0);
  const baseChargeSink = opts.chargeSinkDepth !== undefined ? opts.chargeSinkDepth : dominantProfile.sink;
  const chargeSink = baseChargeSink * energyFineTune;
  const burstLift = dominantProfile.lift * energyFineTune;
  // P7共识算法：上半身动作（点头/耸肩/指向）不下沉不抬升，root.y=0
  const upperBodyAction = transition?.upperBodyAction || false;
  const effectiveChargeSink = upperBodyAction ? 0 : chargeSink;
  const effectiveBurstLift = upperBodyAction ? 0 : burstLift;
  const rootTrajectory = {
    'A-landing': { y0: upperBodyAction ? 0 : landingDrop, y1: 0, dx0: 0, dx1: 0, dz0: 0, dz1: 0, mode: upperBodyAction ? 'grounded' : 'airborne-to-grounded' },
    'B-charge':  { y0: 0, y1: -effectiveChargeSink, dx0: 0, dx1: (transition?.paramOverrides?.lateralShift ? 0.05 : 0), dz0: 0, dz1: 0, mode: upperBodyAction ? 'grounded' : 'sink' },
    'C-burst':   { y0: -effectiveChargeSink, y1: effectiveBurstLift, dx0: (transition?.paramOverrides?.lateralShift ? 0.05 : 0), dx1: 0.05, dz0: 0, dz1: 0.10, mode: upperBodyAction ? 'grounded' : 'airborne' },
    'D-recover': { y0: effectiveBurstLift, y1: 0, dx0: 0.05, dx1: 0, dz0: 0.10, dz1: 0, mode: 'grounded' },
    'E-settle':  { y0: 0, y1: 0, dx0: 0, dx1: 0, dz0: 0, dz1: 0, mode: 'grounded' },
  };

  // 关节意图（叠加在基础插值路径上，保守小幅）
  // 依据：pose-advisor 序列顾问——蓄力段双臂保持后摆蓄势、踢出段躯干后仰+主手前伸+平衡臂后摆、收腿段回正
  // S10 修复（语义缺口，对照语义复诊建议）：
  //   1) C-burst 分两子阶段：前40% 起跳蹬伸（躯干前倾送髋 +0.15、膝伸展 -0.6），后60% 踢出（躯干后仰 -0.25 平衡）
  //   2) D-recover 落地缓冲：躯干前倾吸收冲击（+0.15 而非回正 0）——复诊："落地缓冲应 body.x 前倾吸收冲击"
  const jointIntents = {
    'A-landing': (localT) => {
      // P2架构修复：从land固定动作采样真实快照，计算与基础插值的差值作为增量
      // 回退：采样失败时使用硬编码数值
      try {
        const snap = getTransitionActionJoints('land', localT || 0.3);
        if (snap) {
          // 只取主导关节（下半身+躯干）的增量，上半身保持硬编码
          const base = interpolateJointsLinear(sJoints, eJoints, 0); // A段起点≈首帧
          const delta = {};
          const dominant = ['body','leftLeg','rightLeg','leftShin','rightShin','leftAnkle','rightAnkle'];
          for (const jn of dominant) {
            if (snap[jn] && base[jn]) {
              delta[jn] = { x: (snap[jn].x || 0) - (base[jn].x || 0), y: 0, z: 0 };
            }
          }
          // 上半身保持硬编码
          delta.leftArm = { x: -0.1 }; delta.rightArm = { x: -0.1 };
          return delta;
        }
      } catch (e) { /* 回退到硬编码 */ }
      return {  // 硬编码回退
        body: { x: +0.25 },
        leftShin: { x: +0.80 },
        rightShin: { x: +0.80 },
      };
    },
    'B-charge':  (localT) => {
      // P2架构修复：从crouch固定动作采样真实快照，计算与基础插值的差值作为增量
      try {
        const snap = getTransitionActionJoints('crouch', localT || 0.5);
        if (snap) {
          const base = interpolateJointsLinear(sJoints, eJoints, 0.2); // B段起点≈0.2
          const delta = {};
          const dominant = ['body','leftLeg','rightLeg','leftShin','rightShin','leftAnkle','rightAnkle'];
          for (const jn of dominant) {
            if (snap[jn] && base[jn]) {
              delta[jn] = { x: (snap[jn].x || 0) - (base[jn].x || 0), y: 0, z: 0 };
            }
          }
          delta.leftArm = { x: -0.25 }; delta.rightArm = { x: -0.25 };
          return delta;
        }
      } catch (e) { /* 回退到硬编码 */ }
      return {  // 硬编码回退
        body: { x: +0.35 },
        leftArm: { x: -0.25 },
        rightArm: { x: -0.25 },
        leftShin: { x: +0.90 },
        rightShin: { x: +0.90 },
        leftLeg: { x: -0.30 },
        rightLeg: { x: -0.30 },
      };
    },
    'C-burst':   (t, sig) => {
      // P3架构修复：从kick/attack固定动作采样真实快照，计算与基础插值的差值作为增量
      // t∈[0,1] 段内位置；前40% 起跳蹬伸，后60% 踢出/攻击
      try {
        // 根据actionLeg判断动作类型：有踢击腿→kick，否则→attack
        const actionId = sig?.actionLeg ? 'kick' : 'attack';
        const snap = getTransitionActionJoints(actionId, t || 0.5);
        if (snap) {
          const base = interpolateJointsLinear(sJoints, eJoints, 0.5); // C段中点≈0.5
          const delta = {};
          const dominant = ['body','leftLeg','rightLeg','leftShin','rightShin','leftArm','rightArm','leftForearm','rightForearm'];
          for (const jn of dominant) {
            if (snap[jn] && base[jn]) {
              delta[jn] = { x: (snap[jn].x || 0) - (base[jn].x || 0), y: 0, z: 0 };
            }
          }
          return delta;
        }
      } catch (e) { /* 回退到硬编码 */ }
      // 硬编码回退
      const rising = t < 0.4;
      const actionSide = sig?.actionLeg === 'left' ? 'leftArm' : 'rightArm';
      const balanceSide = sig?.actionLeg === 'left' ? 'rightArm' : 'leftArm';
      const actionLeg = sig?.actionLeg === 'left' ? 'leftLeg' : 'rightLeg';
      const supportLeg = sig?.actionLeg === 'left' ? 'rightLeg' : 'leftLeg';
      const bodyX = rising ? +0.15 : -0.25;
      const intent = {
        body: { x: bodyX },
        leftShin: { x: -0.60 },
        rightShin: { x: -0.60 },
        [actionSide]: { x: +0.80 },
        [balanceSide]: { x: -0.15 },
      };
      if (rising) {
        intent.leftLeg = { x: +0.30 };
        intent.rightLeg = { x: +0.30 };
      } else {
        intent[actionLeg] = { x: +0.80 };
        intent[supportLeg] = { x: -0.15 };
      }
      return intent;
    },
    'D-recover': (localT) => {
      // P3架构修复：从land固定动作采样落地缓冲真实快照
      try {
        const snap = getTransitionActionJoints('land', localT || 0.3);
        if (snap) {
          const base = interpolateJointsLinear(sJoints, eJoints, 0.7); // D段起点≈0.7
          const delta = {};
          const dominant = ['body','leftLeg','rightLeg','leftShin','rightShin','leftAnkle','rightAnkle'];
          for (const jn of dominant) {
            if (snap[jn] && base[jn]) {
              delta[jn] = { x: (snap[jn].x || 0) - (base[jn].x || 0), y: 0, z: 0 };
            }
          }
          delta.leftArm = { x: -0.1 }; delta.rightArm = { x: -0.1 };
          return delta;
        }
      } catch (e) { /* 回退到硬编码 */ }
      return {  // 硬编码回退
        body: { x: +0.15 },
        leftShin: { x: +0.60 },
        rightShin: { x: +0.60 },
      };
    },
    'E-settle':  (t, sig) => {                                          // S11 收腿（API复诊：E段缺膝屈回收/腿并拢/躯干回正/臂回落）
      const actionLeg = sig?.actionLeg === 'left' ? 'leftShin' : 'rightShin';
      const supportLeg = sig?.actionLeg === 'left' ? 'rightShin' : 'leftShin';
      const actionLegHip = sig?.actionLeg === 'left' ? 'leftLeg' : 'rightLeg';
      return {
        body: { x: +0.30 },                                              // 躯干回正（原无意图，尾帧-0.60后仰直落）
        [actionLeg]: { x: +0.55 },                                       // 踢击腿膝屈回收
        [supportLeg]: { x: +0.20 },
        leftLeg: { z: -0.35 },                                           // 双腿并拢（legOpen回落）
        rightLeg: { z: -0.35 },
        [actionLegHip]: { x: -0.35 },                                    // S13 踢击腿髋回摆收势（实证踢击 leg +1.60 → 收 0）
        leftArm: { x: -0.30 },                                           // 双臂回落
        rightArm: { x: -0.30 },
      };
    },
  };

  // 关节意图增量（叠加在"基础线性插值"之上；修复：增量而非绝对值覆盖）
  // seg 参数：把 gt(全局比例) 归一化为段内位置 0~1，供段内分段意图（如 C-burst 前40%起跳/后60%踢出）使用
  const intentOff = (name, gt, sig, seg) => {
    const intent = jointIntents[name];
    if (!intent) return {};
    const localT = seg ? Math.max(0, Math.min(1, (gt - seg.t0) / Math.max(0.001, seg.t1 - seg.t0))) : gt;
    return intent(localT, sig);
  };
  const blendIntent = (base, off) => {
    const out = JSON.parse(JSON.stringify(base));
    for (const [j, axes] of Object.entries(off)) {
      out[j] = {
        x: (base[j]?.x || 0) + (axes.x || 0),
        y: (base[j]?.y || 0) + (axes.y || 0),
        z: (base[j]?.z || 0) + (axes.z || 0),
      };
    }
    return out;
  };

  // 每段关键帧（每段至少3个中间帧，避免序列稀疏；帧更密→相邻帧跳变更小更平滑）
  let cursor = 0; // 段内累计时间
  finalSegs.forEach((seg, si) => {
    const sig = transition?.signals;
    const segDurRatio = seg.t1 - seg.t0;
    const segFrames = Math.max(3, Math.round(segDurRatio * stepCount));
    for (let f = 0; f <= segFrames; f++) {
      const local = f / segFrames;
      const globalT = seg.t0 + (seg.t1 - seg.t0) * local;
      // 段起点目标=基础插值(段起点)+上一段意图增量；段终点目标=基础插值(段终点)+本段意图增量
      // 首段从首帧出发；末段末帧收敛到原始尾帧（保证首尾帧精确）
      const wayA = (si === 0)
        ? sJoints
        : blendIntent(interpolateJointsLinear(sJoints, eJoints, seg.t0), intentOff(finalSegs[si - 1].id, seg.t0, sig, finalSegs[si - 1]));
      const wayB = (si === finalSegs.length - 1 && f === segFrames)
        ? eJoints
        : blendIntent(interpolateJointsLinear(sJoints, eJoints, seg.t1), intentOff(seg.id, seg.t1, sig, seg));
      let joints;
      const isStartFrame = si === 0 && f === 0;
      const isEndFrame = si === finalSegs.length - 1 && f === segFrames;
      if (isStartFrame) {
        joints = sJoints; // 首帧保持原始
      } else if (isEndFrame) {
        joints = eJoints; // 尾帧保持原始
      } else {
        joints = opts.enableStagger
          ? interpolateJointsStaggered(wayA, wayB, local, getInterpolator(seg.ease))
          : getInterpolator(seg.ease)(wayA, wayB, local);
        if (opts.enableJointClamp) {
          const cl = clampJointsToHumanLimits(joints);
          if (cl.clampedCount > 0) {
            totalClamped += cl.clampedCount;
            clampedFrames.push({ seg: seg.id, frame: f, joints: cl.clampedJoints });
          }
          joints = cl.joints;
        }
      }
      // P1：C-burst / D-recover 段中间帧——从本地姿态库检索最接近的动作姿态替换
      // 只对非首尾帧的中间帧生效；dist<0.5才替换，否则保持插值结果
      if (!isStartFrame && !isEndFrame && (seg.id === 'C-burst' || seg.id === 'D-recover')) {
        try {
          const libResult = retrieveIntermediatePose(joints, { topK: 1 });
          if (libResult.matches.length > 0 && libResult.matches[0].dist < 0.5) {
            joints = JSON.parse(JSON.stringify(libResult.matches[0].joints));
          }
        } catch (e) { /* 检索失败保持插值结果 */ }
      }
      // S14 修复：端点识别值超解剖限位时**只记录不修改**——首尾帧是识别锚点必须保真（用户原则），
      // 超限信息进 meta.endpointOverflow 供 API 顾问判断，而非静默钳制篡改识别姿势。
      if (opts.enableJointClamp && (isStartFrame || isEndFrame)) {
        const cl = clampJointsToHumanLimits(joints);
        if (cl.clampedCount > 0) {
          if (isStartFrame) startClamped = cl.clampedCount;
          else endClamped = cl.clampedCount;
          // 存识别原值（诊断用：哪些关节超限、超了多少）
          clampedFrames.push({ seg: seg.id, frame: f, joints: JSON.parse(JSON.stringify(joints)), overflowOnly: true });
          // 不修改 joints —— 保持识别姿势原样
        }
      }

      // 根运动（线性分段；段轨迹存在非零端点才输出 root 字段）
      const rt = rootTrajectory[seg.id] || rootTrajectory['E-settle'];
      const rootActive = [rt.y0, rt.y1, rt.dx0, rt.dx1, rt.dz0, rt.dz1].some(v => v !== 0);
      const root = {
        y: Number((rt.y0 + (rt.y1 - rt.y0) * local).toFixed(3)),
        dx: Number((rt.dx0 + (rt.dx1 - rt.dx0) * local).toFixed(3)),
        dz: Number((rt.dz0 + (rt.dz1 - rt.dz0) * local).toFixed(3)),
      };

      const time = opts.startTime + baseTimeDiff * globalT;
      const action = {
        type: 'character_pose',
        time: Number(time.toFixed(3)),
        duration: opts.duration,
        joints: JSON.parse(JSON.stringify(joints)),
        _phase: seg.id,
      };
      if (rootActive) {
        action.root = root;
        rootKeyframes.push({ time: action.time, ...action.root });
      }
      actions.push(action);
    }
  });

  // 按时间排序并去重同时间帧（段边界）
  actions.sort((a, b) => a.time - b.time);
  const deduped = [];
  actions.forEach(a => {
    const last = deduped[deduped.length - 1];
    if (last && Math.abs(last.time - a.time) < 1e-6) {
      // 保留后一段（段边界以新段为准），仅当关节集合有效
      if (a._phase === 'SETTLE' || a._phase === 'E-settle') deduped[deduped.length - 1] = a;
    } else {
      deduped.push(a);
    }
  });

  // P1架构修复：重力规则解析——在五段切片路径中也插入必须的固定动作（crouch/land/stand/stop）
  // 之前 resolveTransitionActions 只在 buildActionChainSequence 中被调用，五段切片路径完全跳过了重力规则
  const transitionActions = (() => {
    try {
      const sig = transition?.signals || computeTransitionSignals(sJoints, eJoints);
      const startPose = classifyStartPose(sig) || 'ground';
      const deepSquat = (sig.avgKneeStart || 0) > 1.2;
      // 推断尾帧动作族：armDelta大→attack/cast，kneeDelta大→jump/kick，否则idle
      let toAction = 'idle';
      if (sig.armDelta > 1.5) toAction = 'attack';
      else if (sig.kneeDelta > 1.0 || sig.legAsym > 0.6) toAction = 'kick';
      const required = resolveTransitionActions('pose', toAction, { startPose, deepSquatStart: deepSquat });
      return { required, startPose, toAction, deepSquat };
    } catch (e) {
      return { required: [], startPose: 'ground', toAction: 'idle', error: e.message };
    }
  })();

  if (transitionActions.required && transitionActions.required.length > 0 && deduped.length > 1) {
    // 计算过渡动作总duration
    let actionTotalDur = 0;
    const actionRows = [];
    const firstFrameTime = deduped[0].time;
    // P1修复：动作行从首帧后0.1秒开始（不使用首帧duration，因为duration=3是总时长）
    let cursor = firstFrameTime + 0.1;
    for (const actId of transitionActions.required) {
      const dur = getTransitionActionDuration(actId) || 0.3;
      actionRows.push({
        type: actId,
        time: Number(cursor.toFixed(3)),
        duration: Number(dur.toFixed(3)),
        _phase: 'gravity-transition',
        _source: 'resolveTransitionActions',
        _transitionRule: transitionActions.startPose === 'air' ? 'airborneMustLand' : (transitionActions.deepSquat ? 'skipCrouch(alreadySquat)' : 'groundedMustCrouchBeforeExplosive'),
      });
      cursor += dur;
      actionTotalDur += dur;
    }
    // 将后续所有pose帧的时间后移，给过渡动作腾出空间
    for (let i = 1; i < deduped.length; i++) {
      deduped[i].time = Number((deduped[i].time + actionTotalDur).toFixed(3));
    }
    // 插入动作行到首帧之后
    deduped.splice(1, 0, ...actionRows);
    // 重新排序
    deduped.sort((a, b) => a.time - b.time);
  }

  // 构建 meta
  const meta = {
    source: 'pose-sequence-builder',
    sequence: true,
    transition: true,
    keyframeCount: deduped.length,
    interpolation: 'per-segment',
    segments: finalSegs.map(s => s.id),
    signals: transition?.signals ? {
      kneeDelta: +transition.signals.kneeDelta.toFixed(2),
      torsoDelta: +transition.signals.torsoDelta.toFixed(2),
      armDelta: +transition.signals.armDelta.toFixed(2),
      legAsym: +transition.signals.legAsym.toFixed(2),
      supportSwap: transition.signals.supportSwap,
      actionLeg: transition.signals.actionLeg,
    } : null,
    paramOverrides: transition?.paramOverrides || {},
    // P1架构修复：重力规则解析结果——五段切片路径中插入的固定动作
    gravityTransitions: {
      required: transitionActions.required || [],
      startPose: transitionActions.startPose,
      toAction: transitionActions.toAction,
      deepSquat: transitionActions.deepSquat,
      applied: (transitionActions.required && transitionActions.required.length > 0),
    },
    // S12：动作链建议（M2 对照表输出）——识别信号推断"中间该插什么引擎动作"
    actionChain: transition?.actionChain ? {
      chain: transition.actionChain.chain,
      actionChainHint: transition.actionChain.actionChainHint,
      blends: transition.actionChain.blends,
      intensity: transition.actionChain.intensity,
      notes: transition.actionChain.notes,
    } : null,
    hasRootMotion: rootKeyframes.length > 0,
    startTime: opts.startTime,
    endTime: opts.endTime,
    baseStartTime: opts.startTime,
    baseEndTime: opts.endTime,
    interval,
    startJointsMissing: [],
    endJointsMissing: [],
    enableStagger: opts.enableStagger,
    enableJointClamp: opts.enableJointClamp,
    totalClampedJoints: totalClamped,
    clampedFrames: clampedFrames.length,
    startClamped,
    endClamped,
    // S14：端点识别值超解剖限位明细（只记录不修改，保真优先；供 API 顾问判断是否需人工微调）
    endpointOverflow: clampedFrames.filter(f => f.overflowOnly).map(f => ({
      frame: f.frame, joints: f.joints,
    })),
    generatedAt: new Date().toISOString(),
  };

  let resultSequence = {
    character: { id: opts.characterId, actions: deduped },
    meta,
  };

  // 弹簧物理（参数可被过渡规则覆盖）
  if (opts.enableSpringPhysics && (opts.springStrength > 0 || transition?.paramOverrides?.springStrength)) {
    const strength = transition?.paramOverrides?.springStrength ?? opts.springStrength;
    resultSequence = applySpringPhysicsToSequence(resultSequence, { strength, fps: 30 });
  }

  // S13 M3 人性化接入：序列中间 pose 帧"过直"轻拉（算法内默认应用，页面无感；首尾识别帧不动）
  if (opts.enableHumanization !== false) {
    const n = resultSequence.character.actions.length;
    resultSequence = {
      ...resultSequence,
      character: {
        ...resultSequence.character,
        actions: resultSequence.character.actions.map((a, i) => {
          const isPoseRow = a.type === 'pose' || a.type === 'character_pose';
          if (!isPoseRow || i === 0 || i === n - 1) return a;
          return { ...a, joints: humanizeSequenceJoints(a.joints, { neutralScale: opts.humanizationScale ?? 0.3 }) };
        }),
      },
      meta: { ...resultSequence.meta, enableHumanization: true, humanizationScale: opts.humanizationScale ?? 0.3 },
    };
  }

  return resultSequence;
}

/**
 * P9：计算地面对齐补偿（普通插值路径用）
 * 依据：API建议——普通路径只做y方向地面对齐，保证脚不穿地
 * 根据左右膝屈程度估算身体下沉量，root.y为负值表示下沉
 * @param {Object} joints - 18关节角度
 * @returns {Object} { y, dx, dz, mode }
 */
function computeGroundAlignment(joints) {
  if (!joints) return { y: 0, dx: 0, dz: 0, mode: 'grounded' };
  // 根据膝屈程度估算下沉量（shin.x越大，膝屈越深，身体下沉越多）
  const leftShin = joints.leftShin?.x ?? 0;
  const rightShin = joints.rightShin?.x ?? 0;
  const avgKneeFlex = (leftShin + rightShin) / 2;
  // 线性映射：膝屈0→0下沉，膝屈1.0→0.06下沉（保守估计）
  const sinkAmount = Math.min(0.08, avgKneeFlex * 0.06);
  return {
    y: -sinkAmount,  // 负值表示下沉
    dx: 0,
    dz: 0,
    mode: 'grounded'
  };
}

/**
 * 构建姿态序列
 * @param {Object} startJoints - 首帧关节角度
 * @param {Object} endJoints - 尾帧关节角度
 * @param {Object} options - 配置选项（见 DEFAULT_SEQUENCE_OPTIONS）
 * @returns {Object|null} 姿态序列宏语言，失败返回null
 */
export function buildPoseSequence(startJoints, endJoints, options = {}) {
  // P1：从动作资产初始化姿态库（只执行一次）
  initPoseLibraryFromActions();

  // 合并配置
  const opts = { ...DEFAULT_SEQUENCE_OPTIONS, ...options };

  // 验证并补全关节数据
  const startValid = validateJoints(startJoints);
  const endValid = validateJoints(endJoints);

  if (!startValid.joints || !endValid.joints) {
    console.warn('[pose-sequence-builder] 关节数据无效，无法构建序列');
    return null;
  }

  const sJoints = startValid.joints;
  const eJoints = endValid.joints;
  const interpolator = getInterpolator(opts.interpolation);

  // === A1：API顾问 slices 驱动路径选择（优先于本地 detectTransitionSlices）===
  // 如果 API 顾问返回了带 action 字段的切片，直接用这些 action 作为动作链，
  // 避免本地检测漏信号导致 API 建议的动作（如 crouch 蓄力）从未被插入
  if (opts.apiAdvisor && Array.isArray(opts.apiAdvisor.slices)) {
    const apiChain = [];
    const seen = new Set();
    for (const sl of opts.apiAdvisor.slices) {
      const act = sl && sl.action;
      if (!act || act === 'pose') continue;  // 过滤纯姿态切片
      if (!seen.has(act)) {
        seen.add(act);
        apiChain.push(act);
      }
    }
    if (apiChain.length > 0) {
      const chainResult = buildActionChainSequence(sJoints, eJoints, {
        chain: apiChain,
        intensity: 1.0,
        startPose: opts.apiAdvisor.scenario?.startAction || 'ground',
        anchorStart: opts.anchorStart || null,
        anchorEnd: opts.anchorEnd || null,
        startPoseHold: 0.5,
        endPoseHold: 0.7,
      });
      if (chainResult) {
        // 可选增强：把 API slices 的 joints 数值并入序列（API 意图起拉动作用）
        try {
          const merged = mergeApiKeyframes(chainResult, opts.apiAdvisor.slices);
          if (merged) {
            chainResult.character.actions = merged.character.actions;
            chainResult.meta = { ...chainResult.meta, ...merged.meta };
          }
        } catch (e) { /* merge 失败不阻断主路径 */ }
        try { applyFootIK(chainResult); } catch (e) { chainResult.meta.footIK = { applied: false, error: e.message }; }
        chainResult.meta = chainResult.meta || {};
        chainResult.meta.apiAdvisorDriven = true;
        chainResult.meta.apiChain = apiChain;
        return chainResult;
      }
    }
  }

  // === 过渡切片路由：检测到大幅跨状态过渡时走动作链（引入已有动作）或五段切片生成 ===
  if (opts.enableTransitionSlices !== false) {
    // S18l：动作链语义判定用识别锚点（宏逆推值视觉正常但膝屈/抬腿被求解器压缩→信号失真→踢击被判成挥击）。
    // 锚点=宏 JSON 的 anchors 字段（dwpose 原始输出）；无锚点时回退宏值。
    const sigPoseA = opts.anchorStart || sJoints;
    const sigPoseB = opts.anchorEnd || eJoints;
    const transition = detectTransitionSlices(sigPoseA, sigPoseB);
    if (transition && transition.segments.length >= 2) {
      // S18e 动作链优先：检测到引擎动作建议（jump/kick/attack 等）时，中间过渡引入"已有动作"（actions.json 资产）
      // 原则：优先复用引擎既有动作；无动作特征（场景5）时退回本地五段切片兜底
      const chain = transition.actionChain?.chain || [];
      if (opts.enableActionChain !== false && chain.length > 0) {
        // P14修复：动作链路径也需要应用foot IK（骨盆适配+膝屈+foot-lock）
        const chainResult = buildActionChainSequence(sJoints, eJoints, {
          chain,
          intensity: transition.actionChain.intensity ?? 1.0,
          actionLeg: transition.actionChain.actionLeg,
          actionChainHint: transition.actionChain.actionChainHint,
          phaseMasks: transition.actionChain.phaseMasks,
          startPose: transition.startPose || 'ground',
          anchorStart: opts.anchorStart || null,
          anchorEnd: opts.anchorEnd || null,
          startPoseHold: 0.5,
          endPoseHold: 0.7,
        });
        if (chainResult) {
          try { applyFootIK(chainResult); } catch (e) { chainResult.meta.footIK = { applied: false, error: e.message }; }
        }
        return chainResult;
      }
      // P14修复：动作链路径也需要应用foot IK（骨盆适配+膝屈+foot-lock）
      const transitionResult = buildTransitionSequence(sJoints, eJoints, opts, transition);
      if (transitionResult) {
        try { applyFootIK(transitionResult); } catch (e) { transitionResult.meta.footIK = { applied: false, error: e.message }; }
      }
      return transitionResult;
    }
  }

  // 计算时间轴（含预备+跟随）
  const baseTimeDiff = opts.endTime - opts.startTime;
  if (baseTimeDiff <= 0) {
    console.warn('[pose-sequence-builder] 时间差必须大于0');
    return null;
  }

  // 预备动作时间（在startTime之前）
  const anticipationDuration = opts.enableAnticipation ? baseTimeDiff * opts.anticipationTimeRatio : 0;
  // 跟随动作时间（在endTime之后）
  const followThroughDuration = opts.enableFollowThrough ? baseTimeDiff * opts.followThroughTimeRatio : 0;

  // 实际序列时间范围
  const actualStartTime = opts.startTime - anticipationDuration;
  const actualEndTime = opts.endTime + followThroughDuration;
  const totalTimeDiff = actualEndTime - actualStartTime;

  const stepCount = Math.max(1, Math.floor(baseTimeDiff / opts.interval));
  const actions = [];
  let totalClamped = 0;
  const clampedFrames = [];

  // === 阶段1：预备动作帧（Anticipation）===
  // 在主动作开始前，插入1-2帧反向蓄力姿态
  if (opts.enableAnticipation && anticipationDuration > 0) {
    const anticipationPose = generateAnticipationPose(sJoints, eJoints, opts.anticipationAmount);
    const anticipationTime = actualStartTime;
    // 预备帧跳过关节限位：反向蓄力本身就是短暂超出正常范围的动作
    // 如果启用限位，会把预备效果钳制掉，失去"蓄力"感
    actions.push({
      type: 'character_pose',
      time: Number(anticipationTime.toFixed(3)),
      duration: opts.duration,
      joints: JSON.parse(JSON.stringify(anticipationPose)),
      // P9：预备帧root字段（轻微下沉表示蓄力）
      root: { y: -0.03, dx: 0, dz: 0, mode: 'sink' },
      _phase: 'anticipation'
    });
  }

  // === 阶段2：主动作插值帧（含首帧和尾帧）===
  for (let i = 0; i <= stepCount; i++) {
    const t = i / stepCount;
    const time = opts.startTime + baseTimeDiff * t;
    let joints;

    if (i === 0) {
      joints = sJoints; // 首帧保持原始
    } else if (i === stepCount) {
      joints = eJoints; // 尾帧保持原始
    } else {
      // 中间帧：应用错峰插值（如果启用）
      if (opts.enableStagger) {
        joints = interpolateJointsStaggered(sJoints, eJoints, t, interpolator);
      } else {
        joints = interpolator(sJoints, eJoints, t);
      }
      // 中间帧关节限位钳制（如果启用）
      if (opts.enableJointClamp) {
        const clamped = clampJointsToHumanLimits(joints);
        if (clamped.clampedCount > 0) {
          totalClamped += clamped.clampedCount;
          clampedFrames.push({ frame: i, time, joints: clamped.clampedJoints });
        }
        joints = clamped.joints;
      }
    }

    actions.push({
      type: 'character_pose',
      time: Number(time.toFixed(3)),
      duration: opts.duration,
      joints: JSON.parse(JSON.stringify(joints)),
      // P9：普通插值路径添加root字段（地面对齐补偿）
      // 依据：API建议——普通路径不做位移（x/z恒为0），只做y方向地面对齐
      // 首尾帧强制root.y=0（站在地面上），中间帧根据膝屈程度估算下沉量
      root: (i === 0 || i === stepCount)
        ? { y: 0, dx: 0, dz: 0, mode: 'grounded' }
        : computeGroundAlignment(joints),
      _phase: i === 0 ? 'start' : (i === stepCount ? 'end' : 'transition')
    });
  }

  // === 阶段3：跟随动作帧（Follow-through）===
  // 在主动作结束后，插入1-2帧惯性过冲姿态，然后回收
  if (opts.enableFollowThrough && followThroughDuration > 0) {
    const followPose = generateFollowThroughPose(sJoints, eJoints, opts.followThroughAmount);
    const followTime = opts.endTime + followThroughDuration * 0.5;
    // 过冲帧跳过关节限位：惯性过冲本身就是短暂超出正常范围的动作
    // 如果启用限位，会把过冲效果钳制掉，失去"惯性"感
    actions.push({
      type: 'character_pose',
      time: Number(followTime.toFixed(3)),
      duration: opts.duration,
      joints: JSON.parse(JSON.stringify(followPose)),
      // P9：过冲帧root字段（轻微抬升表示惯性）
      root: { y: 0.02, dx: 0, dz: 0, mode: 'grounded' },
      _phase: 'follow-through-overshoot'
    });
    // 回收帧：回到目标姿态（尾帧）
    actions.push({
      type: 'character_pose',
      time: Number(actualEndTime.toFixed(3)),
      duration: opts.duration,
      joints: JSON.parse(JSON.stringify(eJoints)),
      // P9：回收帧root字段（回到地面）
      root: { y: 0, dx: 0, dz: 0, mode: 'grounded' },
      _phase: 'follow-through-settle'
    });
  }

  // 按时间排序（确保预备帧在最前，跟随帧在最后）
  actions.sort((a, b) => a.time - b.time);

  // 构建meta
  const meta = {
    source: 'pose-sequence-builder',
    sequence: true,
    keyframeCount: actions.length,
    interpolation: opts.interpolation,
    startTime: actualStartTime,
    endTime: actualEndTime,
    baseStartTime: opts.startTime,
    baseEndTime: opts.endTime,
    interval: opts.interval,
    startJointsMissing: startValid.missing,
    endJointsMissing: endValid.missing,
    enableStagger: opts.enableStagger,
    enableJointClamp: opts.enableJointClamp,
    // 高级动作物理
    enableAnticipation: opts.enableAnticipation,
    anticipationAmount: opts.enableAnticipation ? opts.anticipationAmount : 0,
    enableFollowThrough: opts.enableFollowThrough,
    followThroughAmount: opts.enableFollowThrough ? opts.followThroughAmount : 0,
    totalClampedJoints: totalClamped,
    clampedFrames: clampedFrames.length,
    generatedAt: new Date().toISOString()
  };

  // 包含皮肤信息
  if (opts.includeSkin) {
    if (opts.skinStart) meta.startSkin = opts.skinStart;
    if (opts.skinEnd) meta.endSkin = opts.skinEnd;
  }

  // 构建初始序列对象
  let resultSequence = {
    character: {
      id: opts.characterId,
      actions
    },
    meta
  };

  // === 阶段4：弹簧物理次级运动（后处理）===
  // 为远端关节（前臂/手腕/头部/小腿/踝关节）应用惯性跟随效果
  if (opts.enableSpringPhysics && opts.springStrength > 0) {
    resultSequence = applySpringPhysicsToSequence(resultSequence, {
      strength: opts.springStrength,
      fps: 30
    });
  }

  // === 阶段5：关节人性化（普通路径接入，S18b）===
  // 中间帧肘/膝向中性微弯调整（消除预览求解的"站直/反折"），首尾帧保持识别/预览原样
  if (opts.enableHumanization !== false) {
    resultSequence.character.actions = applyHumanizationToSequence(resultSequence.character.actions, {
      neutralScale: opts.humanizationScale ?? 0.3,
      applyTo: opts.humanizationApplyTo || ['shin', 'forearm']
    });
  }

  // P1架构修复：重力规则解析——普通插值路径也插入必须的固定动作（crouch/land/stand/stop）
  // 之前只有 buildActionChainSequence 和 buildTransitionSequence 路径处理重力规则，普通插值路径完全跳过
  if (opts.enableGravityTransitions !== false && resultSequence.character.actions.length > 1) {
    try {
      const sig = computeTransitionSignals(sJoints, eJoints);
      const startPose = classifyStartPose(sig) || 'ground';
      const deepSquat = (sig.avgKneeStart || 0) > 1.2;
      let toAction = 'idle';
      if (sig.armDelta > 1.5) toAction = 'attack';
      else if (sig.kneeDelta > 1.0 || sig.legAsym > 0.6) toAction = 'kick';
      const required = resolveTransitionActions('pose', toAction, { startPose, deepSquatStart: deepSquat });
      if (required && required.length > 0) {
        let actionTotalDur = 0;
        const actionRows = [];
        const firstFrame = resultSequence.character.actions[0];
        // P1修复：动作行从首帧后0.1秒开始（不使用首帧duration，因为duration=3是总时长）
        let cursor = (firstFrame.time || 0) + 0.1;
        for (const actId of required) {
          const dur = getTransitionActionDuration(actId) || 0.3;
          actionRows.push({
            type: actId,
            time: Number(cursor.toFixed(3)),
            duration: Number(dur.toFixed(3)),
            _phase: 'gravity-transition',
            _source: 'resolveTransitionActions',
            _transitionRule: startPose === 'air' ? 'airborneMustLand' : (deepSquat ? 'skipCrouch(alreadySquat)' : 'groundedMustCrouchBeforeExplosive'),
          });
          cursor += dur;
          actionTotalDur += dur;
        }
        // 后续帧时间后移
        for (let i = 1; i < resultSequence.character.actions.length; i++) {
          resultSequence.character.actions[i].time = Number((resultSequence.character.actions[i].time + actionTotalDur).toFixed(3));
        }
        resultSequence.character.actions.splice(1, 0, ...actionRows);
        resultSequence.character.actions.sort((a, b) => a.time - b.time);
        resultSequence.meta.gravityTransitions = {
          required, startPose, toAction, deepSquat, applied: true, path: 'normal-interpolation'
        };
      }
    } catch (e) {
      resultSequence.meta.gravityTransitions = { required: [], error: e.message, applied: false };
    }
  }

  // P11：Foot IK后处理（对feet.contact=true的帧调整膝屈角度让脚落地）
  try {
    applyFootIK(resultSequence);
  } catch (e) {
    resultSequence.meta.footIK = { applied: false, error: e.message };
  }

  return resultSequence;
}

/**
 * P11-P12：Foot IK + Pelvis Adaptation后处理（两遍处理）
 * 依据：ozz-animation foot_ik、anima two-bone leg IK、API骨盆适配设计
 * 执行顺序：Pass 1 骨盆适配（先定骨盆高度）→ Pass 2 Foot IK（再解腿）
 * 原理：基于leg/shin角度估算脚部位置，腿够不着时下沉pelvis(root.y)，然后调整膝屈让脚落地
 */
const BONE_LENGTHS = { thigh: 0.7371, shin: 0.63, foot: 0.15 };
let MAX_REACH = (BONE_LENGTHS.thigh + BONE_LENGTHS.shin) * 0.98;
// P15修复：站立时脚相对于root的Y位置（leg.x=0, shin.x=0时），作为地面基准
// 之前误把-0.02当阈值，导致所有正常站立的脚都被误判为穿地，过度屈膝
const STANDING_FOOT_Y = -(BONE_LENGTHS.thigh + BONE_LENGTHS.shin); // ≈ -1.3671

// P14：允许外部设置骨骼长度（从Three.js骨架反推）
export function setBoneLengths(thigh, shin, foot) {
  if (thigh > 0) BONE_LENGTHS.thigh = thigh;
  if (shin > 0) BONE_LENGTHS.shin = shin;
  if (foot > 0) BONE_LENGTHS.foot = foot;
  MAX_REACH = (BONE_LENGTHS.thigh + BONE_LENGTHS.shin) * 0.98;
}

export function estimateFootY(joints, root, side) {
  const leg = joints[side + 'Leg'] || { x: 0, y: 0, z: 0 };
  const shin = joints[side + 'Shin'] || { x: 0, y: 0, z: 0 };
  const thighY = BONE_LENGTHS.thigh * Math.cos(leg.x || 0);
  const shinY = BONE_LENGTHS.shin * Math.cos((shin.x || 0) - (leg.x || 0));
  return (root?.y || 0) - thighY - shinY;
}

export function estimateFootPos(joints, root, side) {
  // P2：估算ankle在root空间下的3D位置（用于foot-lock锁定点 + Pass2水平偏差计算）
  // P2优化：正确考虑leg.z（腿外展）对X/Z分量的影响
  // 模型：leg.x=矢状面旋转（前后摆），leg.z=额状面旋转（外展）
  // 分解：先由leg.x在X-Y平面旋转，再由leg.z在Z-Y平面旋转（正交球面坐标）
  // 长度守恒：thighX²+thighY²+thighZ² = thigh²（已验证）
  const leg = joints[side + 'Leg'] || { x: 0, y: 0, z: 0 };
  const shin = joints[side + 'Shin'] || { x: 0, y: 0, z: 0 };
  const legX = leg.x || 0;
  const legZ = leg.z || 0;
  const shinAbsAngle = legX - (shin.x || 0);  // 小腿相对于垂直方向的绝对角度
  const cosZ = Math.cos(legZ);
  // 大腿：外展压缩前后投影和垂直分量，产生Z偏移
  const thighX = BONE_LENGTHS.thigh * Math.sin(legX) * cosZ;
  const thighY = BONE_LENGTHS.thigh * Math.cos(legX) * cosZ;
  const thighZ = BONE_LENGTHS.thigh * Math.sin(legZ);
  // 小腿：继承大腿的leg.z外展（小腿不单独外展）
  const shinX = BONE_LENGTHS.shin * Math.sin(shinAbsAngle) * cosZ;
  const shinY = BONE_LENGTHS.shin * Math.cos(shinAbsAngle) * cosZ;
  const shinZ = BONE_LENGTHS.shin * Math.sin(legZ);
  return {
    x: (root?.dx || 0) + thighX + shinX,
    y: (root?.y || 0) - thighY - shinY,
    z: (root?.dz || 0) + thighZ + shinZ
  };
}

function computePelvisSink(action) {
  // P12 Pass 1：计算骨盆下沉需求（腿够不着时下沉pelvis）
  if (!action.joints) return 0;
  const feet = action.feet || { left: { contact: true }, right: { contact: true } };
  let maxSink = 0;
  for (const side of ['left', 'right']) {
    if (!feet[side]?.contact) continue;
    const footY = estimateFootY(action.joints, action.root, side);
    // P15修复：footY是脚相对于root的位置，站立时≈-1.367
    // 穿地量 = 实际footY - 站立footY（负值表示脚低于站立位置，即穿地）
    const penetration = footY - STANDING_FOOT_Y;
    if (penetration < -0.02) {
      const sink = Math.abs(penetration) * 0.5; // 下沉量为穿地量的50%（其余由膝屈吸收）
      maxSink = Math.max(maxSink, sink);
    }
  }
  return Math.min(maxSink, 0.15); // 最大下沉15cm
}

export function applyFootIK(sequence) {
  if (!sequence?.character?.actions) return sequence;
  const actions = sequence.character.actions;
  let ikApplied = 0;
  let pelvisApplied = 0;

  // Pass 1：骨盆适配（逐帧计算下沉量，用ease平滑）
  let sinkState = 0;
  const sinkRate = 8.0; // 平滑速率
  for (let i = 0; i < actions.length; i++) {
    const action = actions[i];
    if (!action.joints) continue;
    // A2: 若API已通过_apiRoot标记指定root.y，则跳过自动骨盆下沉计算
    const apiRootLocked = !!(action.root && action.root._apiRoot === true);
    // A3: 腾空帧（双脚swing/contact=false）不下沉骨盆
    const frameFeet = action.feet || { left: { contact: true, phase: 'stance' }, right: { contact: true, phase: 'stance' } };
    const isAirborne = (!frameFeet.left?.contact && !frameFeet.right?.contact)
      || (frameFeet.left?.phase === 'swing' && frameFeet.right?.phase === 'swing');
    const sinkRaw = (apiRootLocked || isAirborne) ? 0 : computePelvisSink(action);
    if (isAirborne && !apiRootLocked) {
      action._airborneSkipPelvis = true;
    }
    // 临界阻尼平滑（简化为ease）——sinkState仍随sinkRaw=0自然衰减，但不应用到API帧
    sinkState += (sinkRaw - sinkState) * (1 - Math.exp(-sinkRate * 0.033));
    if (apiRootLocked) {
      // 保留API指定的root.y，不写入_pelvisSink；打诊断标记
      action._apiRootPreserved = true;
      pelvisApplied++;
    } else if (sinkState > 0.005) {
      if (!action.root) action.root = { y: 0, dx: 0, dz: 0 };
      action.root.y = Number((action.root.y - sinkState).toFixed(4));
      action._pelvisSink = Number(sinkState.toFixed(4));
      pelvisApplied++;
    }
  }

  // Pass 2：Foot IK（用新的root位置求解膝屈）
  // P2增强：先做plantWorld水平偏差调整（leg.z/leg.x），再做Y方向穿地检测→膝屈调整
  const totalFrames = actions.length;
  for (let i = 0; i < actions.length; i++) {
    const action = actions[i];
    if (!action.joints) continue;
    const feet = action.feet || { left: { contact: true, phase: 'stance' }, right: { contact: true, phase: 'stance' } };
    const isFirstLast = (i === 0 || i === totalFrames - 1);

    for (const side of ['left', 'right']) {
      const foot = feet[side];
      if (!foot || !foot.contact) continue;

      // === P2：plantWorld水平偏差调整（仅中间帧，首尾帧是识别锚点不动） ===
      const plantWorld = foot.plantWorld;
      const hasValidPlant = Array.isArray(plantWorld) && plantWorld.length === 3
        && typeof plantWorld[0] === 'number' && typeof plantWorld[1] === 'number' && typeof plantWorld[2] === 'number';
      let plantAdjust = null;
      if (hasValidPlant && !isFirstLast) {
        const legKey = side + 'Leg';
        if (!action.joints[legKey]) action.joints[legKey] = { x: 0, y: 0, z: 0 };
        // 用优化后的estimateFootPos算当前脚位置
        const currentPos = estimateFootPos(action.joints, action.root, side);
        const dx = plantWorld[0] - currentPos.x;
        const dz = plantWorld[2] - currentPos.z;
        const hDist = Math.sqrt(dx * dx + dz * dz);
        if (hDist > 0.02) { // 2cm阈值
          const legLimit = JOINT_LIMITS[legKey] || { x: [-1.5, 1.5], z: [-1.0, 1.0] };
          const legZDelta = dz * 0.5;   // 外展方向调整，增益0.5
          const legXDelta = dx * 0.3;   // 前后方向微调，增益0.3（主要靠膝屈）
          const oldLegZ = action.joints[legKey].z || 0;
          const oldLegX = action.joints[legKey].x || 0;
          // 钳制leg.z到[-0.8, 0.8]，leg.x到JOINT_LIMITS
          const newLegZ = Math.max(-0.8, Math.min(0.8, oldLegZ + legZDelta));
          const newLegX = Math.max(legLimit.x[0], Math.min(legLimit.x[1], oldLegX + legXDelta));
          action.joints[legKey].z = Number(newLegZ.toFixed(4));
          action.joints[legKey].x = Number(newLegX.toFixed(4));
          plantAdjust = {
            dx: Number(dx.toFixed(4)), dz: Number(dz.toFixed(4)), hDist: Number(hDist.toFixed(4)),
            legZDelta: Number((newLegZ - oldLegZ).toFixed(4)), legXDelta: Number((newLegX - oldLegX).toFixed(4))
          };
        }
      }

      // === 原有Y方向穿地检测 → 膝屈调整（全帧生效，包括首尾帧） ===
      const footY = estimateFootY(action.joints, action.root, side);
      // P15修复：footY是脚相对于root的位置，站立时≈-1.367
      // 穿地量 = 实际footY - 站立footY（负值表示脚低于站立位置，即穿地）
      const penetration = footY - STANDING_FOOT_Y;
      const threshold = 0.02;

      if (penetration < -threshold) {
        const shinKey = side + 'Shin';
        const currentShin = action.joints[shinKey]?.x || 0;
        // A3: 根据foot.phase动态调整IK增益——stance强IK(1.2)，swing弱IK(0.3)
        const ikGain = (foot.phase === 'swing') ? 0.3 : 1.2;
        const adjustment = -penetration * ikGain; // 增益系数（骨盆适配后降低）
        const newShinX = Math.max(0, Math.min(3.2, currentShin + adjustment));

        if (!action.joints[shinKey]) action.joints[shinKey] = { x: 0, y: 0, z: 0 };
        action.joints[shinKey].x = Number(newShinX.toFixed(4));
        action._footIK = action._footIK || {};
        action._footIK[side] = {
          penetration: Number(penetration.toFixed(4)), adjustment: Number(adjustment.toFixed(4)),
          originalShin: currentShin, phase: foot.phase || 'stance', gain: ikGain,
          ...(plantAdjust ? { plantAdjust } : {})
        };
        ikApplied++;
      } else if (plantAdjust) {
        // 即使没有穿地，也记录水平调整诊断
        action._footIK = action._footIK || {};
        action._footIK[side] = { penetration: Number(penetration.toFixed(4)), adjustment: 0, originalShin: action.joints[side + 'Shin']?.x || 0, plantAdjust };
      }
    }
  }

  // Pass 3：Foot-Lock（接触期间锁定ankle位置，防止滑动）
  // 依据：API建议——锁定点用root空间下的ankle位置，接触开始时记录，接触期间求解IK到锁定点
  const lockState = { left: null, right: null };
  let lockApplied = 0;
  for (let i = 0; i < actions.length; i++) {
    const action = actions[i];
    if (!action.joints) continue;
    const feet = action.feet || { left: { contact: true, phase: 'stance' }, right: { contact: true, phase: 'stance' } };

    for (const side of ['left', 'right']) {
      const foot = feet[side];
      const isContact = foot && foot.contact;

      if (isContact && !lockState[side]) {
        // 接触开始：记录锁定点（root空间下的ankle位置）
        lockState[side] = {
          pos: estimateFootPos(action.joints, action.root, side),
          startFrame: i
        };
      } else if (!isContact && lockState[side]) {
        // 接触结束：解锁
        lockState[side] = null;
      }

      if (lockState[side] && i > lockState[side].startFrame) {
        // 接触期间：求解IK到锁定点
        const currentPos = estimateFootPos(action.joints, action.root, side);
        const lockPos = lockState[side].pos;
        const dx = currentPos.x - lockPos.x;
        const dy = currentPos.y - lockPos.y;
        const error = Math.sqrt(dx * dx + dy * dy);

        if (error > 0.01) { // 1cm阈值
          // 调整shin.x和ankle.x，让脚回到锁定点
          const shinKey = side + 'Shin';
          const ankleKey = side + 'Ankle';
          const currentShin = action.joints[shinKey]?.x || 0;
          const currentAnkle = action.joints[ankleKey]?.x || 0;
          // 简化：根据dy调整shin.x（垂直方向），根据dx调整ankle.x（水平方向）
          const shinAdjust = -dy * 0.8;
          const ankleAdjust = -dx * 0.5;
          const newShinX = Math.max(0, Math.min(3.2, currentShin + shinAdjust));
          const newAnkleX = Math.max(-1.0, Math.min(0.5, currentAnkle + ankleAdjust));

          if (!action.joints[shinKey]) action.joints[shinKey] = { x: 0, y: 0, z: 0 };
          if (!action.joints[ankleKey]) action.joints[ankleKey] = { x: 0, y: 0, z: 0 };
          action.joints[shinKey].x = Number(newShinX.toFixed(4));
          action.joints[ankleKey].x = Number(newAnkleX.toFixed(4));
          action._footLock = action._footLock || {};
          action._footLock[side] = { error: Number(error.toFixed(4)), dx: Number(dx.toFixed(4)), dy: Number(dy.toFixed(4)) };
          lockApplied++;
        }
      }
    }
  }

  sequence.meta.footIK = {
    applied: ikApplied > 0 || pelvisApplied > 0 || lockApplied > 0,
    ikCount: ikApplied,
    pelvisCount: pelvisApplied,
    lockCount: lockApplied,
    method: 'pelvis-adaptation + two-bone-ik + foot-lock',
    passes: 3
  };
  return sequence;
}

/**
 * P0-1 多关键帧分段插值（KeyframeNet 阶段2 本地版）
 * 输入：startJoints/endJoints、keyframes=[{time(绝对秒), joints}]（中间关键帧，如"落地帧/起跳帧"）
 * 原理：把 [startTime..endTime] 按关键帧切分为多段，每段复用 buildPoseSequence 常规插值
 *       （ease/错峰/限位），段间去重边界帧后拼接，最后统一弹簧+限位。
 * 意义：真正"插入新的中间动作"（API 顾问/本地规则预测出的关键帧可在此落地），
 *       而非 mergeApiKeyframes 的"改数值"——分段保证 C0/C1 连续。
 */
export function buildPoseSequenceWithKeyframes(startJoints, endJoints, keyframes = [], options = {}) {
  const opts = { ...DEFAULT_SEQUENCE_OPTIONS, ...options };
  if (!startJoints || !endJoints) return null;
  const kfs = (keyframes || [])
    .filter(k => k && k.joints && Number.isFinite(k.time))
    .map(k => ({ time: +k.time.toFixed(3), joints: k.joints }))
    .sort((a, b) => a.time - b.time)
    .filter(k => k.time > opts.startTime && k.time < opts.endTime);

  const segs = [];
  let cursor = { time: opts.startTime, joints: startJoints };
  for (const k of kfs) {
    segs.push({ from: cursor, to: { time: k.time, joints: k.joints } });
    cursor = { time: k.time, joints: k.joints };
  }
  segs.push({ from: cursor, to: { time: opts.endTime, joints: endJoints } });

  const allActions = [];
  let totalClamped = 0;
  for (const seg of segs) {
    const dur = seg.to.time - seg.from.time;
    if (dur <= 0.001) continue;
    const sub = buildPoseSequence(seg.from.joints, seg.to.joints, {
      ...opts,
      startTime: seg.from.time,
      endTime: seg.to.time,
      enableTransitionSlices: false,
      enableAnticipation: false,
      enableFollowThrough: false,
    });
    if (!sub) continue;
    for (const a of sub.character.actions) {
      // 段内首帧跳过（与上一段尾帧重复）；首段首帧保留
      if (a.time === seg.from.time && allActions.length > 0) continue;
      allActions.push({ ...a, joints: JSON.parse(JSON.stringify(a.joints)) });
    }
    totalClamped += sub.meta.totalClampedJoints || 0;
  }
  if (!allActions.length) return null;
  allActions.sort((a, b) => a.time - b.time);
  const merged = {
    character: { id: startJoints.id || 'a', actions: allActions },
    meta: { ...opts, startTime: opts.startTime, endTime: opts.endTime, keyframeCount: allActions.length, totalClampedJoints: totalClamped, multiKeyframes: kfs.length },
  };
  return opts.enableSpringPhysics === false ? merged : applySpringPhysicsToSequence(merged, opts);
}

/**
 * P0-2 双向缝合（Dual Posture Stitching 简化版，可选模式，默认关闭）
 * 原理：正向路径 F(t)（现有生成结果）与反向参考 R(t)=lerp(end→start, 1-t_norm) 按权重混合：
 *       M(t) = w·F + (1-w)·R，w 用余弦缓动 0→1。t=0 时 M=start、t=1 时 M=end（端点不变），
 *       中间路径被"从终点回推的接近方式"拉拢，接近尾帧更顺滑。
 * 注意：会稀释段意图（BURST 蹬伸等），故默认 off，由调用方显式开启（如用户对"接近尾帧生硬"抱怨时）。
 */
export function applyBidirectionalBlend(sequence, startJoints, endJoints, options = {}) {
  if (!sequence || !startJoints || !endJoints) return sequence;
  const st = sequence.meta?.startTime ?? 0;
  const et = sequence.meta?.endTime ?? 3;
  const span = Math.max(0.001, et - st);
  const lerpJ = (ja, jb, t) => {
    const out = {};
    for (const name of Object.keys(ja)) {
      if (!jb[name]) { out[name] = JSON.parse(JSON.stringify(ja[name])); continue; }
      out[name] = {
        x: (ja[name].x || 0) + t * ((jb[name].x || 0) - (ja[name].x || 0)),
        y: (ja[name].y || 0) + t * ((jb[name].y || 0) - (ja[name].y || 0)),
        z: (ja[name].z || 0) + t * ((jb[name].z || 0) - (ja[name].z || 0)),
      };
    }
    return out;
  };
  const actions = sequence.character.actions.map(a => ({ ...a, joints: JSON.parse(JSON.stringify(a.joints)) }));
  for (const a of actions) {
    const tn = Math.max(0, Math.min(1, (a.time - st) / span));
    const w = 0.5 - 0.5 * Math.cos(Math.PI * tn); // 余弦缓动：0→1
    const r = lerpJ(endJoints, startJoints, 1 - tn); // 反向参考 R(t)
    for (const [name, axes] of Object.entries(a.joints)) {
      if (!r[name]) continue;
      a.joints[name] = {
        x: (axes.x || 0) * w + (r[name].x || 0) * (1 - w),
        y: (axes.y || 0) * w + (r[name].y || 0) * (1 - w),
        z: (axes.z || 0) * w + (r[name].z || 0) * (1 - w),
      };
    }
  }
  return {
    character: { id: sequence.character.id, actions },
    meta: { ...sequence.meta, bidirectional: true },
  };
}

/**
 * 把 API 顾问切片的 joints 数值融合进序列（API 应用模式，意图化而非硬插）
 * 输入：sequence（buildPoseSequence/buildTransitionSequence 输出）、slices（已通过 validateAdvisorSlices 的切片，含 tStart(0-1 比例) 与 joints 18关节）
 * 原理（P1 意图化融合）：API 切片是"合理中间姿态意图"。
 *   1) 对每个切片，计算该时刻本地插值路径的姿态 P_local（相邻帧线性插值）
 *   2) 意图增量 Δ = clamp(API.joints − P_local, ±0.5)——只取"本地路径与API建议的偏差"
 *   3) 把 Δ 按距离权重分摊到该时刻 ±0.3s 内的已有帧——本地插值器保证平滑，API 意图起拉动作用
 *   4) 帧数不变（不硬插新帧，避免破坏 C1 速度连续）；首尾帧不受影响（跳过时间端点）
 * 返回新序列对象（不改原对象）；meta 记录 apiSlicesApplied / apiSlicesSkipped
 * 用途：页面"AI顾问→应用切片"——API 出意图数值，本地保证平滑与格式合法
 */
export function mergeApiKeyframes(sequence, slices, opts = {}) {
  if (!sequence || !Array.isArray(slices) || !slices.length) return sequence;
  const st = sequence.meta?.startTime ?? 0;
  const et = sequence.meta?.endTime ?? (opts.duration ?? 3);
  const actions = sequence.character.actions.map(a => ({ ...a, joints: JSON.parse(JSON.stringify(a.joints)) }));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerpJoints = (ja, jb, t) => {
    const out = {};
    for (const name of Object.keys(ja)) {
      if (!jb[name]) { out[name] = JSON.parse(JSON.stringify(ja[name])); continue; }
      out[name] = {
        x: (ja[name].x || 0) + t * ((jb[name].x || 0) - (ja[name].x || 0)),
        y: (ja[name].y || 0) + t * ((jb[name].y || 0) - (ja[name].y || 0)),
        z: (ja[name].z || 0) + t * ((jb[name].z || 0) - (ja[name].z || 0)),
      };
    }
    return out;
  };
  const lookup = (t) => { // 该时刻本地路径姿态（线性插值相邻帧）
    let before = null, after = null;
    for (const a of actions) {
      if (a.time <= t + 0.001) before = a;
      else { after = a; break; }
    }
    if (!before) return actions[0]?.joints || null;
    if (!after || after === before) return before.joints;
    const tt = clamp((t - before.time) / (after.time - before.time), 0, 1);
    return lerpJoints(before.joints, after.joints, tt);
  };

  // 1) 计算每个切片的意图增量（时间 → delta）
  const deltas = new Map();
  const rootDeltas = new Map();     // P0: root语义标记（y/dx/dz/mode）
  const feetDeltas = new Map();     // P0: feet接触/相位标记（供applyFootIK使用）
  const coverageDeltas = new Map(); // P0: coverage诊断信息
  let applied = 0, skipped = 0;
  for (const s of slices) {
    const j = s.joints;
    if (!j || typeof j !== 'object') { skipped++; continue; }
    const t = Number(s.tStart);
    if (!Number.isFinite(t)) { skipped++; continue; }
    const time = +(st + t * (et - st)).toFixed(3);
    if (time <= st + 0.001 || time >= et - 0.001) { skipped++; continue; } // 不动首尾帧
    const local = lookup(time);
    if (!local) { skipped++; continue; }
    const delta = {};
    for (const name of Object.keys(j)) {
      if (!local[name]) continue;
      const dx = (j[name].x || 0) - (local[name].x || 0);
      const dy = (j[name].y || 0) - (local[name].y || 0);
      const dz = (j[name].z || 0) - (local[name].z || 0);
      if (Math.abs(dx) < 0.02 && Math.abs(dy) < 0.02 && Math.abs(dz) < 0.02) continue;
      delta[name] = { x: clamp(dx, -0.5, 0.5), y: clamp(dy, -0.5, 0.5), z: clamp(dz, -0.5, 0.5) };
    }
    if (Object.keys(delta).length) { deltas.set(time, delta); applied++; }
    else skipped++;
    // P0: 消费root/feet/coverage语义字段（与joints delta相同的端点保护）
    if (s.root && typeof s.root === 'object') rootDeltas.set(time, s.root);
    if (s.feet && typeof s.feet === 'object') feetDeltas.set(time, s.feet);
    if (s.coverage && typeof s.coverage === 'object') coverageDeltas.set(time, s.coverage);
  }
  if (!applied && !rootDeltas.size && !feetDeltas.size && !coverageDeltas.size) return sequence;

  // 2) 把意图增量按距离权重分摊到该时刻 ±0.3s 内的已有帧（平滑拉动，不破坏 C1）
  for (const [time, delta] of deltas) {
    const near = [];
    actions.forEach((a, i) => { const d = Math.abs(a.time - time); if (d <= 0.3) near.push({ i, d }); });
    if (!near.length) continue;
    const totalW = near.reduce((s, x) => s + Math.max(0.001, 0.3 - x.d), 0);
    for (const { i, d } of near) {
      const w = Math.max(0.001, 0.3 - d) / totalW;
      const a = actions[i];
      for (const [name, axes] of Object.entries(delta)) {
        a.joints[name] = {
          x: (a.joints[name]?.x || 0) + axes.x * w,
          y: (a.joints[name]?.y || 0) + axes.y * w,
          z: (a.joints[name]?.z || 0) + axes.z * w,
        };
      }
    }
  }
  // P0: 把root/feet/coverage语义标记写入离time最近的单个action（不需要权重分摊，因为是语义标记而非连续量）
  const writeNearest = (time, fn) => {
    let best = null, bestD = Infinity;
    actions.forEach((a, i) => { const d = Math.abs(a.time - time); if (d < bestD) { bestD = d; best = i; } });
    if (best !== null) fn(actions[best]);
  };
  for (const [time, root] of rootDeltas) writeNearest(time, a => { a.root = { ...(a.root || {}), ...root, _apiRoot: true }; });
  for (const [time, feet] of feetDeltas) writeNearest(time, a => { a.feet = { ...(a.feet || {}), ...feet }; });
  for (const [time, coverage] of coverageDeltas) writeNearest(time, a => { a.meta = { ...(a.meta || {}), coverage }; });
  return {
    character: { id: sequence.character.id, actions },
    meta: { ...sequence.meta, keyframeCount: actions.length, apiSlicesApplied: applied, apiSlicesSkipped: skipped }
  };
}

/**
 * 从宏语言中提取关节角度（用于从macroOutput框读取）
 * @param {Object|string} macro - 宏语言对象或JSON字符串
 * @returns {Object|null} 关节角度，失败返回null
 */
export function extractJointsFromMacro(macro) {
  try {
    const obj = typeof macro === 'string' ? JSON.parse(macro) : macro;

    // 格式1：DWPose真实输出——顶层直接有joints字段
    // 如 { frame:"start", timestamp:..., joints:{...}, camera:{...}, keypoints:{...} }
    if (obj.joints && typeof obj.joints === 'object' && !Array.isArray(obj.joints)) {
      // 验证至少有一个关节
      const jointKeys = Object.keys(obj.joints);
      if (jointKeys.length > 0) {
        return JSON.parse(JSON.stringify(obj.joints));
      }
    }

    // 格式2：嵌套宏语言——character.actions[].joints
    // 如 { character:{ id:"a", actions:[{type:"character_pose", joints:{...}}] } }
    const actions = obj.character ? obj.character.actions : [];
    const poseAction = actions.find(a => a.type === 'character_pose' || a.type === 'pose');
    if (poseAction && poseAction.joints) {
      return JSON.parse(JSON.stringify(poseAction.joints));
    }

    return null;
  } catch (e) {
    console.warn('[pose-sequence-builder] 提取joints失败:', e.message);
    return null;
  }
}

/**
 * 分析序列根运动，判别"位移性切片" → 引擎移动动作建议
 * 依据：引擎宏语言位移正规通道 = walk/run path=.. speed=7档枚举；jump=程序化跳跃（自带蓄力/弹道/落地缓冲）
 * pose 关键帧是原地姿态（applyPose 只设 pivot 旋转），位移必须走引擎动作行才能被导入
 * @param {Object} sequence - buildPoseSequence/buildTransitionSequence 的返回
 * @returns {Object|null} { maxY, totalDx, totalDz, horiz, actions:[{type,..}] } | null
 */
export function analyzeRootMotion(sequence) {
  if (!sequence?.character?.actions) return null;
  const rootFrames = [];
  sequence.character.actions.forEach(a => {
    if (a.root) rootFrames.push({ time: a.time, ...a.root });
  });
  if (rootFrames.length === 0) return null;

  let horiz = 0;
  for (let i = 1; i < rootFrames.length; i++) {
    horiz += Math.abs(rootFrames[i].dx - rootFrames[i - 1].dx) + Math.abs(rootFrames[i].dz - rootFrames[i - 1].dz);
  }
  const maxY = Math.max(...rootFrames.map(f => f.y));
  const totalDx = rootFrames[rootFrames.length - 1].dx - rootFrames[0].dx;
  const totalDz = rootFrames[rootFrames.length - 1].dz - rootFrames[0].dz;
  const actions = [];

  // 腾空（y 抬升）→ 引擎 jump 动作接管（程序化跳跃，自带蓄力/弹道/落地缓冲）
  if (maxY > 0.05) {
    actions.push({ type: 'jump', evidence: `maxY=${maxY.toFixed(2)}` });
  }
  // 水平位移 → 引擎 walk path（引擎位移唯一正规通道；速度取 schema 7 档中最近档）
  const dist = Math.sqrt(totalDx * totalDx + totalDz * totalDz);
  if (dist > 0.15 || horiz > 0.25) {
    const SPEED_STEPS = [1.2, 2.0, 2.5, 3.0, 3.5, 5.0, 6.0];
    const dur = 2; // 默认约 2 秒走完
    const speed = SPEED_STEPS.find(s => s >= dist / dur) || SPEED_STEPS[SPEED_STEPS.length - 1];
    actions.push({
      type: 'walk',
      path: [[0, 0, 0], [Number(totalDx.toFixed(2)), 0, Number(totalDz.toFixed(2))]],
      speed,
      dx: totalDx,
      dz: totalDz,
      evidence: `dx=${totalDx.toFixed(2)} dz=${totalDz.toFixed(2)}`,
    });
  }

  if (actions.length === 0) return null;
  return { maxY: Number(maxY.toFixed(3)), totalDx: Number(totalDx.toFixed(3)), totalDz: Number(totalDz.toFixed(3)), horiz: Number(horiz.toFixed(3)), actions };
}

/**
 * 将姿态序列转换为影棚文本格式（默认与引擎宏语言构架对齐）
 * 对齐依据：macro-system.js parseActionLine 只解析 dur/joints/path/speed/intensity/blend/blend2d/target，
 * 不解析 root=；引擎 applyPose 只消费关节角；位移正规通道是 walk/run path=。故默认输出纯 pose 行。
 * @param {Object} sequence - buildPoseSequence返回的序列对象
 * @param {string} skin - 皮肤标识（如 'hero'）
 * @param {string} pos - 初始位置（如 '0,15,0'）
 * @param {Object} opts - { includeRoot:是否附带root扩展（默认false，非引擎字段）, emitEngineActions:是否把位移性切片转成引擎 walk/jump 动作行（默认false） }
 * @returns {string} 影棚格式文本
 */
export function sequenceToStudioFormat(sequence, skin = 'hero', pos = '0,15,0', opts = {}) {
  if (!sequence || !sequence.character) return '';

  const includeRoot = !!opts.includeRoot;
  const emitEngineActions = !!opts.emitEngineActions;
  const lines = [];
  lines.push('[场景]');
  lines.push('type=plains time=day');
  lines.push('');
  lines.push('[人物A]');
  lines.push(`skin=${skin} pos=${pos}`);

  const rootMotion = emitEngineActions ? analyzeRootMotion(sequence) : null;
  // 位移性动作占用的总时长（pose 行时间轴整体后移，保证同角色动作不重叠）
  let engineOffset = 0;
  const firstT = sequence.character.actions.length > 0 ? sequence.character.actions[0].time : 0;
  // 角色初始位置解析（引擎 path 为世界绝对坐标，以 pos 为起点）
  const posParts = String(pos).split(',').map(Number);
  const baseX = posParts[0] || 0, baseY = posParts[1] || 15, baseZ = posParts[2] || 0;
  if (rootMotion) {
    // 位移性动作行置于姿态序列之前（时间错开：先移动/腾空，落地后做姿态）
    let cursor = Math.max(0, firstT - 1.0);
    for (const act of rootMotion.actions) {
      if (act.type === 'jump') {
        lines.push(`// engine-hint: 位移性切片→jump（引擎程序化跳跃，自带蓄力/弹道/落地缓冲） ${act.evidence}`);
        lines.push(`${cursor.toFixed(1)}: jump`);
        cursor += 1.0;
        engineOffset += 1.0;
      } else if (act.type === 'walk') {
        lines.push(`// engine-hint: 位移性切片→walk path（引擎位移正规通道） ${act.evidence}`);
        // path 使用世界绝对坐标：起点=角色当前 pos，终点=起点+位移
        const endX = baseX + (act.dx || 0), endZ = baseZ + (act.dz || 0);
        const pts = `${baseX},${baseY},${baseZ};${Number(endX.toFixed(2))},${baseY},${Number(endZ.toFixed(2))}`;
        lines.push(`${cursor.toFixed(1)}: walk path=${pts} speed=${act.speed}`);
        cursor += Math.max(1.0, Math.sqrt(act.dx * act.dx + act.dz * act.dz) / act.speed);
        engineOffset += Math.max(1.0, Math.sqrt(act.dx * act.dx + act.dz * act.dz) / act.speed);
      }
    }
  }

  sequence.character.actions.forEach(act => {
    const t = emitEngineActions && engineOffset > 0 ? Number((act.time + engineOffset).toFixed(3)) : act.time;
    if (act.joints) {
      // P2修复：有关节数据→输出pose行（首帧/尾帧/带快照的动作行）
      let line = `${t}: pose dur=${act.duration} joints=${JSON.stringify(act.joints)}`;
      if (includeRoot && act.root) {
        line += ` root=${act.root.y},${act.root.dx},${act.root.dz}`;
      }
      lines.push(line);
    } else if (act.type && act.type !== 'pose') {
      // P2修复：无joints但有type→输出引擎动作行（5010端按type播放真实动画，格式：t: type dur=X intensity=Y blend=Z）
      let line = `${t}: ${act.type} dur=${act.duration}`;
      if (act.intensity != null) line += ` intensity=${act.intensity}`;
      if (act.blend != null) line += ` blend=${act.blend}`;
      if (act.blend2d != null) line += ` blend2d=${JSON.stringify(act.blend2d)}`;
      if (includeRoot && act.root) {
        line += ` root=${act.root.y},${act.root.dx},${act.root.dz}`;
      }
      lines.push(line);
    }
    // 跳过完全无效的action（无joints且无有效type）
  });

  return lines.join('\n');
}

// ============================================================
// 弹簧物理次级运动系统（移植自引擎 animation-engine.js）
// 解决"掰玩具"感：远端关节（前臂/手腕/头部/小腿/踝关节）
// 不会立即跟随近端关节，而是有惯性延迟和过冲回收
// ============================================================

/**
 * 简化版弹簧关节（用于离线序列生成）
 * 与引擎SpringJoint相同的物理模型，但不需要实时冲量检测
 */
class SpringJointOffline {
  constructor(stiffness, damping) {
    this.stiffness = stiffness;
    this.damping = damping;
    this.current = 0;
    this.velocity = 0;
    this.target = 0;
  }

  /** 设置目标值 */
  setTarget(target) {
    this.target = target;
  }

  /** 物理更新 */
  update(dt) {
    dt = Math.min(dt, 1 / 30); // 钳制dt防止大步长爆炸
    const springForce = -this.stiffness * (this.current - this.target);
    const dampForce = -this.damping * this.velocity;
    const accel = springForce + dampForce;
    this.velocity += accel * dt;
    this.current += this.velocity * dt;
    return this.current;
  }

  /** 重置到目标值（跳过弹簧动画） */
  snapTo(value) {
    this.current = value;
    this.target = value;
    this.velocity = 0;
  }
}

/**
 * 远端关节弹簧参数（移植自引擎SecondaryMotionSystem）
 * stiffness越高跟随越紧，damping越高振荡越少
 */
const SPRING_JOINT_CONFIG = {
  // 前臂 — 跟随上臂，有轻微惯性
  leftForearm:  { x: [80, 14], z: [70, 12] },
  rightForearm: { x: [80, 14], z: [70, 12] },
  // 手腕 — 更柔更慢
  leftWrist:  { x: [50, 10], z: [45, 9] },
  rightWrist: { x: [50, 10], z: [45, 9] },
  // 头部 — 跟随颈部，有惯性
  head: { x: [45, 10], y: [40, 9], z: [42, 9] },
  // 颈部 — 跟随躯干
  neck: { x: [55, 11], z: [50, 10] },
  // 小腿 — 跟随大腿
  leftShin:  { x: [65, 12] },
  rightShin: { x: [65, 12] },
  // 踝关节 — 适应地面
  leftAnkle:  { x: [70, 13] },
  rightAnkle: { x: [70, 13] },
};

/**
 * 对序列应用弹簧物理次级运动
 * 为远端关节创建弹簧，按时间顺序逐帧更新，用弹簧输出替换直接插值结果
 * @param {Object} sequence - buildPoseSequence生成的序列对象
 * @param {Object} options - 配置选项
 * @param {number} [options.strength=1.0] - 全局强度缩放（0~2）
 * @param {number} [options.fps=30] - 序列帧率（用于计算dt）
 * @returns {Object} 应用弹簧物理后的序列（新对象，不修改原序列）
 */
export function applySpringPhysicsToSequence(sequence, options = {}) {
  if (!sequence || !sequence.character || !sequence.character.actions) {
    console.warn('[spring-physics] 无效序列，跳过弹簧物理');
    return sequence;
  }

  const strength = Math.max(0, Math.min(2, options.strength ?? 1.0));
  const fps = options.fps || 30;

  if (strength === 0) return sequence; // 强度为0时跳过

  // 深拷贝序列
  const result = JSON.parse(JSON.stringify(sequence));
  const actions = result.character.actions;

  if (actions.length < 2) {
    console.warn('[spring-physics] 序列帧数不足，跳过弹簧物理');
    return result;
  }

  // 为每个远端关节的每个轴创建弹簧
  const springs = {};
  for (const [jointName, axes] of Object.entries(SPRING_JOINT_CONFIG)) {
    springs[jointName] = {};
    for (const [axis, [stiffness, damping]] of Object.entries(axes)) {
      springs[jointName][axis] = new SpringJointOffline(stiffness, damping);
    }
  }

  // 第一帧：用首帧值初始化所有弹簧（snapTo，跳过弹簧动画）
  const firstJoints = actions[0].joints || {};
  for (const [jointName, axes] of Object.entries(springs)) {
    const jointData = firstJoints[jointName];
    if (!jointData) continue;
    for (const axis of Object.keys(axes)) {
      const value = jointData[axis] ?? 0;
      axes[axis].snapTo(value);
    }
  }

  // 按时间顺序逐帧更新弹簧
  // S14 修复：循环上界减一——尾帧是识别锚点（必须保持识别姿势），不得被弹簧系统改动；首帧 snapTo 已不动
  const SUBSTEPS = 10; // 子步长数量：每帧之间分10次更新，保持物理精度
  for (let i = 1; i < actions.length - 1; i++) {
    const prevTime = actions[i - 1].time ?? 0;
    const currTime = actions[i].time ?? 0;
    const frameDt = Math.max(0.001, (currTime - prevTime)); // 帧时间差（秒）
    const subDt = frameDt / SUBSTEPS; // 子步长

    const joints = actions[i].joints || {};

    // 设置所有弹簧的目标值
    for (const [jointName, axes] of Object.entries(springs)) {
      const jointData = joints[jointName];
      if (!jointData) continue;
      for (const [axis, spring] of Object.entries(axes)) {
        const targetValue = jointData[axis] ?? 0;
        spring.setTarget(targetValue);
      }
    }

    // 子步长更新（保持物理精度，避免大步长导致弹簧立即收敛）
    for (let s = 0; s < SUBSTEPS; s++) {
      for (const axes of Object.values(springs)) {
        for (const spring of Object.values(axes)) {
          spring.update(subDt);
        }
      }
    }

    // 用弹簧输出替换直接插值结果（按强度混合）
    for (const [jointName, axes] of Object.entries(springs)) {
      const jointData = joints[jointName];
      if (!jointData) continue;
      for (const [axis, spring] of Object.entries(axes)) {
        const targetValue = jointData[axis] ?? 0;
        const springValue = spring.current;
        // strength=1时完全使用弹簧值，strength=0时保持原值
        jointData[axis] = targetValue + (springValue - targetValue) * strength;
      }
    }
  }

  // 更新meta
  if (!result.meta) result.meta = {};
  result.meta.enableSpringPhysics = true;
  result.meta.springStrength = strength;
  result.meta.springJoints = Object.keys(SPRING_JOINT_CONFIG).length;

  return result;
}

// ===== 暴露到window（便于页面调试和调用） =====
if (typeof window !== 'undefined') {
  window.PoseSequenceBuilder = {
    JOINT_NAMES,
    JOINT_GROUPS,
    STAGGER_DELAY,
    JOINT_LIMITS,
    INTERPOLATION_TYPES,
    DEFAULT_SEQUENCE_OPTIONS,
    validateJoints,
    interpolateJointsLinear,
    interpolateJointsEaseInOut,
    interpolateJointsStaggered,
    clampJointsToHumanLimits,
    getJointGroup,
    getInterpolator,
    applyEase,
    generateAnticipationPose,
    generateFollowThroughPose,
    applySpringPhysicsToSequence,
    buildPoseSequence,
    extractJointsFromMacro,
    sequenceToStudioFormat,
    applyFootIK,
    setBoneLengths
  };
}

// ===== P2 姿态/动作库雏形（内存库，非API线资产）=====
// 意义：Motion Graphs/Motion Matching 思路的本地最小版——"中间该插什么动作"可以从库中检索，
//       而非只靠枚举规则。跨会话持久化（服务端JSON/localStorage）留待后续，先在算法文件内验证检索逻辑。
const POSE_LIBRARY = [];

function extractLibraryFeatures(joints) {
  const g = n => joints[n] || {};
  return {
    lShin: g('leftShin').x || 0, rShin: g('rightShin').x || 0,
    lLegZ: g('leftLeg').z || 0, rLegZ: g('rightLeg').z || 0,
    lArm: g('leftArm').x || 0, rArm: g('rightArm').x || 0,
    bodyX: g('body').x || 0,
  };
}

/**
 * 注册一个识别姿态入库（每次识别的 joints 都可登记，供后续"中间帧检索"）
 * @param {Object} joints - 18关节对象
 * @param {Object} meta - { label, src } 等来源信息
 * @returns {number} 库内 id
 */
export function registerPoseToLibrary(joints, meta = {}) {
  if (!joints || typeof joints !== 'object') return -1;
  const rec = {
    id: POSE_LIBRARY.length + 1,
    joints: JSON.parse(JSON.stringify(joints)),
    features: extractLibraryFeatures(joints),
    meta,
    registeredAt: Date.now(),
  };
  POSE_LIBRARY.push(rec);
  return rec.id;
}

/**
 * 检索与查询姿态最接近的库内姿态（中间帧候选）
 * @param {Object} queryJoints - 查询姿态（如过渡中间态）
 * @param {Object} opts - { topK }
 * @returns {Object} { matches:[{id,label,src,dist,joints}], note }
 */
export function retrieveIntermediatePose(queryJoints, opts = {}) {
  const k = opts.topK ?? 3;
  if (!queryJoints || typeof queryJoints !== 'object') return { matches: [], note: '查询姿态无效' };
  if (!POSE_LIBRARY.length) return { matches: [], note: '库为空（先 registerPoseToLibrary）' };
  const q = extractLibraryFeatures(queryJoints);
  const scored = POSE_LIBRARY
    .map(r => ({ ...r, dist: +Math.sqrt(Object.keys(q).reduce((s, kk) => s + (q[kk] - r.features[kk]) ** 2, 0)).toFixed(3) }))
    .sort((a, b) => a.dist - b.dist);
  return {
    matches: scored.slice(0, k).map(r => ({ id: r.id, label: r.meta.label || ('姿态' + r.id), src: r.meta.src, dist: r.dist, joints: r.joints })),
    note: '8维特征欧氏距离，越小越接近',
  };
}

/** 库状态（诊断用） */
export function getPoseLibraryStats() {
  return { size: POSE_LIBRARY.length, labels: POSE_LIBRARY.map(r => r.meta.label || ('姿态' + r.id)) };
}

// ===== P1：从动作资产初始化姿态库（只执行一次） =====
let _poseLibraryInitialized = false;

/**
 * 从动作资产初始化姿态库（只执行一次）
 * 遍历所有固定动作（isFixedAction=true），每个采样3个相位点（progress=0.0/0.5/1.0）
 * 优先从action-registry获取相位快照（crouch/land支持progress），
 * 回退到action-assets的单姿态快照（8个有快照的动作），无快照的动作跳过
 */
export function initPoseLibraryFromActions() {
  if (_poseLibraryInitialized) return;
  _poseLibraryInitialized = true;

  const PROGRESS_POINTS = [0.0, 0.5, 1.0];
  // 默认关节补全（部分覆盖快照补全缺失特征关节，保证extractLibraryFeatures能取到值）
  const DEFAULT_JOINT = { x: 0, y: 0, z: 0 };
  const FEATURE_JOINTS = ['leftShin','rightShin','leftLeg','rightLeg','leftArm','rightArm','body'];

  for (const actionId of Object.keys(EXTERNAL_ACTION_ASSETS)) {
    // 跳过移动动作（walk/run）
    if (!externalIsFixed(actionId)) continue;

    for (const prog of PROGRESS_POINTS) {
      // 优先从action-registry获取相位快照（crouch/land支持progress参数）
      let joints = null;
      try {
        joints = getRegistryPose(actionId, prog);
      } catch (e) { joints = null; }

      // 回退到action-assets的单姿态快照（无progress概念，3个相位点都用同一快照）
      if (!joints) {
        try {
          joints = getActionPoseSnapshot(actionId);
        } catch (e) { joints = null; }
      }

      if (!joints) continue; // 无快照的动作跳过

      // 补全特征关节（部分覆盖快照只含动作相关关节，其余补默认值0）
      const filled = JSON.parse(JSON.stringify(joints));
      for (const jn of FEATURE_JOINTS) {
        if (!filled[jn]) filled[jn] = { ...DEFAULT_JOINT };
      }

      registerPoseToLibrary(filled, {
        label: `${actionId}@${prog.toFixed(1)}`,
        src: 'action-asset',
        progress: prog,
      });
    }
  }
}

// ============================================================
// S12 动作级插帧（M1 动作链 + M2 对照表对接 + M3 人性化）
// 原则：优先复用引擎 25 个动作 + transitions.json 过渡参数（既定格式），不发明新动作/新字段。
// ============================================================

// 引擎动作资产（S18w：已外置到 js/actions/action-assets.js，对齐5010 actions.json/SSOT v1.2）
// 此处保留 export 别名以向后兼容；真实数据源是 EXTERNAL_ACTION_ASSETS（26个动作：22基础+2辅助+2过渡）
export const ENGINE_ACTION_ASSETS = EXTERNAL_ACTION_ASSETS;

// 引擎动作过渡参数（来源 docs/SINGLE_SOURCE_OF_TRUTH.md 3.3 显式过渡矩阵 45 对 + 3.2 分类 fallback）
// S18 复盘：动作链（buildActionChainSequence）传的是 actions.json 短名（jump/kick/attack/...），
//   旧版 key 用 characters.js 内部状态名（jumping/kicking/...）导致 getTransitionDuration 永远查不到显式对、
//   全部走 fallback——命名不匹配=对照表实际未生效（半拉子根因）。本版统一用短名 + 补全 SSOT 45 对。
export const ENGINE_TRANSITION_PARAMS = {
  // A. 循环动作之间（柔和较长，3 对）
  'idle→walk':       { duration: 0.30, curve: 'easeInOutSine', mode: 'immediate' },
  'idle→run':        { duration: 0.35, curve: 'easeInOutSine', mode: 'immediate' },
  'walk→run':        { duration: 0.20, curve: 'easeInOutCubic', mode: 'immediate' },
  // B. 一次性动作进入（快速启动，14 对）
  'idle→wave':       { duration: 0.15, curve: 'easeOutCubic', mode: 'immediate' },
  'idle→attack':     { duration: 0.10, curve: 'easeOutCubic', mode: 'immediate' },
  'idle→kick':       { duration: 0.10, curve: 'easeOutCubic', mode: 'immediate' },
  'idle→uppercut':   { duration: 0.10, curve: 'easeOutCubic', mode: 'immediate' },
  'idle→cast':       { duration: 0.18, curve: 'easeOutCubic', mode: 'immediate' },
  'idle→jump':       { duration: 0.08, curve: 'easeOutCubic', mode: 'immediate' },
  'idle→cheer':      { duration: 0.15, curve: 'easeOutCubic', mode: 'immediate' },
  'idle→point':      { duration: 0.15, curve: 'easeOutCubic', mode: 'immediate' },
  'idle→bow':        { duration: 0.25, curve: 'easeInOutSine', mode: 'immediate' },
  'idle→nod':        { duration: 0.12, curve: 'easeOutCubic', mode: 'immediate' },
  'idle→shake_head': { duration: 0.12, curve: 'easeOutCubic', mode: 'immediate' },
  'idle→look_around':{ duration: 0.15, curve: 'easeOutCubic', mode: 'immediate' },
  'idle→shrug':      { duration: 0.15, curve: 'easeOutCubic', mode: 'immediate' },
  'idle→stretch':    { duration: 0.25, curve: 'easeInOutSine', mode: 'immediate' },
  // C. 一次性动作退出（自然回收，at_end，14 对）
  'wave→idle':       { duration: 0.20, curve: 'easeOutSine', mode: 'at_end' },
  'attack→idle':     { duration: 0.25, curve: 'easeOutSine', mode: 'at_end' },
  'kick→idle':       { duration: 0.25, curve: 'easeOutSine', mode: 'at_end' },
  'uppercut→idle':   { duration: 0.25, curve: 'easeOutSine', mode: 'at_end' },
  'cast→idle':       { duration: 0.30, curve: 'easeOutSine', mode: 'at_end' },
  'jump→idle':       { duration: 0.20, curve: 'easeOutSine', mode: 'at_end' },
  'cheer→idle':      { duration: 0.25, curve: 'easeOutSine', mode: 'at_end' },
  'point→idle':      { duration: 0.20, curve: 'easeOutSine', mode: 'at_end' },
  'bow→idle':        { duration: 0.30, curve: 'easeInOutSine', mode: 'at_end' },
  'stretch→idle':    { duration: 0.30, curve: 'easeInOutSine', mode: 'at_end' },
  'nod→idle':        { duration: 0.15, curve: 'easeOutSine', mode: 'at_end' },
  'shake_head→idle': { duration: 0.15, curve: 'easeOutSine', mode: 'at_end' },
  'look_around→idle':{ duration: 0.20, curve: 'easeOutSine', mode: 'at_end' },
  'shrug→idle':      { duration: 0.20, curve: 'easeOutSine', mode: 'at_end' },
  // D. 姿态变化（较长过渡，5 对）
  'idle→sit':        { duration: 0.40, curve: 'easeInOutCubic', mode: 'immediate' },
  'sit→idle':        { duration: 0.40, curve: 'easeInOutCubic', mode: 'immediate' },
  'sit→stand':       { duration: 0.35, curve: 'easeInOutCubic', mode: 'immediate' },
  'stand→sit':       { duration: 0.35, curve: 'easeInOutCubic', mode: 'immediate' },
  'idle→stand':      { duration: 0.30, curve: 'easeInOutSine', mode: 'immediate' },
  // E. 受击 / 闪避（极短即时响应，6 对）
  'idle→hit':        { duration: 0.06, curve: 'easeOutQuart', mode: 'immediate' },
  'hit→idle':        { duration: 0.20, curve: 'easeOutSine', mode: 'at_end' },
  'idle→dodge':      { duration: 0.08, curve: 'easeOutQuart', mode: 'immediate' },
  'dodge→idle':      { duration: 0.18, curve: 'easeOutSine', mode: 'at_end' },
  'idle→backstep':   { duration: 0.12, curve: 'easeOutCubic', mode: 'immediate' },
  'backstep→idle':   { duration: 0.20, curve: 'easeOutSine', mode: 'at_end' },
  // F. 行走相关动作之间（较短过渡，3 对）
  'walk→backstep':   { duration: 0.15, curve: 'easeInOutCubic', mode: 'immediate' },
  'walk→dodge':      { duration: 0.10, curve: 'easeOutQuart', mode: 'immediate' },
  'walk→jump':       { duration: 0.08, curve: 'easeOutCubic', mode: 'immediate' },
  // 类别回退（SSOT 3.2 分类级 fallback 7 条，未显式配置时生效）
  fallback: {
    same_category: 0.15,          // 同分类内切换
    pose_to_any: 0.40,            // pose → 任意其他分类
    locomotion_to_combat: 0.30,   // locomotion → combat（at_end）
    combat_to_locomotion: 0.30,   // combat → locomotion（at_end）
    social_to_combat: 0.35,       // social → combat
    default: 0.25,                // 其他跨分类兜底
    first_transition: 0.15,       // 首次转换
  },
};

// ===== S18v：过渡场景解析规则（来源 js/prompt-kb/fixed-action-scenarios.json） =====
// 核心重力规则：空中必须先落地、爆发前必须下蹲、坐姿必须先站起、移动中攻击必须先停步
// 用于替代硬编码相位帧——优先从动作注册表(crouch/land)获取真实快照，硬编码降级为 fallback
export const TRANSITION_GRAVITY_RULES = {
  airborneMustLand: '空中姿态(jump/flying/leap)过渡到任何地面姿态前，必须插入 land 缓冲',
  groundedMustCrouchBeforeExplosive: '站立姿态过渡到爆发动作(jump/kick/attack)前，必须插入 crouch 蓄力',
  sitMustStandBeforeNonPose: '坐姿(sit)过渡到非pose动作前，必须经过 stand',
  movingMustStopBeforeCombat: '移动中(walk/run)过渡到攻击前，必须经过 stop 停步',
};

/** 动作族分类（与 fixed-action-scenarios.json actionFamilies 对齐） */
const ACTION_FAMILY = {
  idle: 'neutral', sit: 'grounded', stand: 'neutral',
  walk: 'locomotion', run: 'locomotion',
  jump: 'airborne', kick: 'combat', attack: 'combat', uppercut: 'combat',
  cast: 'combat', hit: 'combat', dodge: 'combat', backstep: 'combat',
  wave: 'social', nod: 'social', shake_head: 'social', look_around: 'social',
  point: 'social', bow: 'social', shrug: 'social',
  cheer: 'emotion', stretch: 'emotion',
  crouch: 'transition', land: 'transition',
};

/** 判断动作是否空中姿态 */
function isAirborneAction(act) {
  return ACTION_FAMILY[act] === 'airborne';
}

/** 判断动作是否爆发类（需要蓄力） */
function isExplosiveAction(act) {
  return ['jump', 'kick', 'attack', 'uppercut'].includes(act);
}

/**
 * 解析过渡场景，返回必须插入的固定动作列表
 * @param {string} fromAction - 首帧动作族（或 'pose' 表示通用姿态）
 * @param {string} toAction - 尾帧动作族（或 chain 中首个动作）
 * @param {Object} options - { startPose: 'ground'|'air'|'squat', deepSquatStart: bool }
 * @returns {Array<string>} 必须插入的过渡固定动作 id 列表（crouch/land/stand/stop）
 */
export function resolveTransitionActions(fromAction, toAction, options = {}) {
  const required = [];
  const startPose = options.startPose || 'ground';
  const fromFamily = ACTION_FAMILY[fromAction] || 'neutral';
  const toFamily = ACTION_FAMILY[toAction] || 'neutral';

  // 规则1：空中→任何地面姿态，必须先 land
  if (startPose === 'air' || isAirborneAction(fromAction)) {
    if (toFamily !== 'airborne') {
      required.push('land');
    }
  }
  // 规则2：站立/地面→爆发动作，必须先 crouch（深蹲态已蓄力则跳过）
  if (isExplosiveAction(toAction) && startPose !== 'squat' && !options.deepSquatStart) {
    required.push('crouch');
  }
  // 规则3：坐姿→非pose，必须先 stand
  if (fromAction === 'sit' && toFamily !== 'pose' && toAction !== 'stand') {
    required.push('stand');
  }
  return required;
}

/**
 * 从动作注册表获取过渡动作快照（crouch/land）
 * 未注册或获取失败时返回 null（调用方回退到硬编码相位帧）
 * @param {string} actionId - 'crouch' | 'land'
 * @param {number} progress - 0~1
 * @param {Object} baseJoints - 基座 joints（用于合并未覆盖关节）
 * @returns {Object|null} 合并后的 joints
 */
// S18z6：过渡动作的"主导关节"——land/crouch只覆盖下半身+躯干，上半身保留baseJoints避免手臂突变
const TRANSITION_DOMINANT_JOINTS = {
  land: ['leftLeg','rightLeg','leftShin','rightShin','leftAnkle','rightAnkle','body','waist'],
  crouch: ['leftLeg','rightLeg','leftShin','rightShin','leftAnkle','rightAnkle','body','waist'],
};

export function getTransitionActionJoints(actionId, progress, baseJoints) {
  const dominant = TRANSITION_DOMINANT_JOINTS[actionId]; // null=覆盖全部关节
  // 优先从 action-registry 获取（crouch/land 等过渡固定动作，有完整多帧快照）
  const snap = getRegistryPose(actionId, progress);
  if (snap) {
    const out = {};
    // P2修复：baseJoints为null时用JOINT_NAMES初始化，否则out为空对象导致所有赋值被跳过
    if (baseJoints) {
      for (const k of Object.keys(baseJoints)) out[k] = { ...(baseJoints[k] || {}) };
    } else {
      for (const jn of JOINT_NAMES) out[jn] = { x: 0, y: 0, z: 0 };
    }
    // snap 的关节值是标量（弧度），转为 {x: value} 格式
    for (const [jk, val] of Object.entries(snap)) {
      if (jk === 'root') continue; // root 单独处理
      if (dominant && !dominant.includes(jk)) continue; // S18z6：非主导关节保留baseJoints
      if (out[jk]) out[jk].x = val;
    }
    return out;
  }
  // S18z：回退到 ACTION_POSE_SNAPSHOTS（26个动作的代表性姿态，预烘焙自5010动作库）
  // 支持所有固定动作作为过渡姿态，不只是 crouch/land
  const poseSnap = ACTION_POSE_SNAPSHOTS[actionId];
  if (poseSnap) {
    const out = {};
    if (baseJoints) {
      for (const k of Object.keys(baseJoints)) out[k] = { ...(baseJoints[k] || {}) };
    } else {
      for (const jn of JOINT_NAMES) out[jn] = { x: 0, y: 0, z: 0 };
    }
    for (const [jk, v] of Object.entries(poseSnap)) {
      if (dominant && !dominant.includes(jk)) continue; // S18z6：非主导关节保留baseJoints
      if (out[jk]) { for (const [ax, val] of Object.entries(v)) out[jk][ax] = val; }
    }
    return out;
  }
  return null;
}

/** 获取过渡动作时长（从注册表优先，未注册从动作资产获取，最后默认值） */
export function getTransitionActionDuration(actionId) {
  const regDur = getRegistryDuration(actionId);
  if (regDur) return regDur;
  // S18z：回退到 ENGINE_ACTION_ASSETS 的 duration（26个动作资产）
  const asset = ENGINE_ACTION_ASSETS[actionId];
  if (asset && asset.duration) return asset.duration;
  return (actionId === 'crouch' ? 0.3 : 0.25);
}

/**
 * P0架构修复：采样动作在指定progress的完整18关节值（用于5000端预览播放动作行）
 * 与 getTransitionActionJoints 的区别：不合并baseJoints，不限制主导关节，返回完整姿态
 * 优先从 action-registry 获取多帧快照，回退到 ACTION_POSE_SNAPSHOTS 代表性姿态
 *
 * 断点②修复：返回结构从「裸 joints 对象」改为「{ joints, root }」。
 *   root 来自动作资产快照（jumping/attacking/kicking 等 getPoseSnapshot 携带 root），
 *   约定 {x,y,z}：y=垂直偏移、x/z=水平位移；此处归一化为序列 actions[].root 的同款
 *   {y,dx,dz} 语义（y=垂直、dx=水平x、dz=水平z），供 expandSequenceToSampleFrames /
 *   exportCleanFrames 把「动作链中间动作的位移」无损带进采样帧与宏导出。
 *
 * @param {string} actionId - 动作ID（crouch/land/jump/kick/attack/cast等）
 * @param {number} progress - 0~1
 * @returns {Object|null} { joints:18关节 {jointName:{x,y,z}}, root:{y,dx,dz}|null }，未找到返回 null
 */
export function sampleActionPoseFull(actionId, progress) {
  if (!actionId || actionId === 'character_pose' || actionId === 'pose') return null;
  const p = Math.max(0, Math.min(1, progress || 0));
  // 优先从 action-registry 获取（crouch/land 有完整多帧快照）
  const snap = getRegistryPose(actionId, p);
  if (snap) {
    const out = {};
    for (const jn of JOINT_NAMES) {
      out[jn] = { x: 0, y: 0, z: 0 };
    }
    for (const [jk, val] of Object.entries(snap)) {
      if (jk === 'root') continue;
      if (out[jk]) out[jk].x = typeof val === 'number' ? val : (val.x || 0);
    }
    // 根运动位移：动作资产 root {x,y,z} → 序列 root {y,dx,dz}（y=垂直、dx/dz=水平位移）
    let root = null;
    if (snap.root && typeof snap.root === 'object') {
      root = { y: Number(snap.root.y || 0), dx: Number(snap.root.x || 0), dz: Number(snap.root.z || 0) };
    }
    return { joints: out, root };
  }
  // 回退到 ACTION_POSE_SNAPSHOTS（26个动作的代表性姿态，预烘焙自5010动作库）
  // 注：此回退快照无 root 位移（代表性姿态只含关节），root 置 null（调用方按无位移处理）
  const poseSnap = ACTION_POSE_SNAPSHOTS[actionId];
  if (poseSnap) {
    const out = {};
    for (const jn of JOINT_NAMES) out[jn] = { x: 0, y: 0, z: 0 };
    for (const [jk, v] of Object.entries(poseSnap)) {
      if (out[jk]) {
        if (typeof v === 'number') out[jk].x = v;
        else for (const [ax, val] of Object.entries(v)) out[jk][ax] = val;
      }
    }
    return { joints: out, root: null };
  }
  return null;
}

/**
 * P0架构修复：将序列中的动作行展开为采样关键帧列表（用于5000端预览）
 * pose行直接保留（含 root 位移），动作行（walk/jump/kick 等引擎动作）在其duration内
 * 采样5个点（0/0.25/0.5/0.75/1.0），并把动作资产里的 root 位移一并带进采样帧。
 *
 * 断点②修复（根因）：此前「动作行」判断用的是 `action.joints` 存在性——但 buildActionChainSequence
 * 给每个动作行都附了代表性 joints（makeActionPoseSnapshot 永不返回 null），导致动作行被误当成
 * pose 行只 push 一帧，其 root 位移（jump 弧线/attack 前冲）既没被采样、也没进帧。现按 `type`
 * 区分 pose 行与引擎动作行：引擎动作行按 5 点采样 root（joints 保留代表性快照，行为不回退），
 * 使位移进入采样帧 → exportCleanFrames → cleanFramesTo5010Macro 导出链。
 *
 * @param {Object} sequence - 宏语言序列 {character: {actions: [...]}}
 * @returns {Array<{time:number, joints:Object, root:Object|undefined}>} 采样关键帧列表
 */
export function expandSequenceToSampleFrames(sequence) {
  if (!sequence || !sequence.character || !Array.isArray(sequence.character.actions)) return [];
  const frames = [];
  for (const action of sequence.character.actions) {
    if (!action) continue;
    const isPoseRow = !action.type || action.type === 'pose' || action.type === 'character_pose';
    if (isPoseRow) {
      // pose行：直接加入（root 随 action.root {y,dx,dz} 带入；可能为 undefined）
      if (action.joints) frames.push({ time: action.time || 0, joints: action.joints, root: action.root });
    } else {
      // 动作行（walk/jump/kick 等引擎动作）：在duration内采样5个点，root 位移一并采样。
      // joints 优先保留代表性快照（继承首帧关节，避免采样把非主导关节清零导致观感回退）；
      // 无代表性快照时回退到采样 joints。root 取采样值（jump 弧线等），无则 action.root。
      const dur = action.duration || getTransitionActionDuration(action.type) || 0.5;
      const samples = [0, 0.25, 0.5, 0.75, 1.0];
      for (const sp of samples) {
        const s = sampleActionPoseFull(action.type, sp);
        const joints = action.joints || (s && s.joints);
        if (!joints) continue;
        frames.push({
          time: (action.time || 0) + sp * dur,
          joints,
          root: (s && s.root) || action.root || null,
        });
      }
    }
  }
  // 按时间排序
  frames.sort((a, b) => a.time - b.time);
  return frames;
}

/**
 * 查动作对过渡时长（显式表优先，未列出走类别回退）
 * @param {string} from - 引擎动作名（pose 用 'pose' 占位）
 * @param {string} to - 引擎动作名
 * @returns {Object} { duration, curve, mode, source }
 */
export function getTransitionDuration(from, to) {
  const key = `${from}→${to}`;
  const direct = ENGINE_TRANSITION_PARAMS[key];
  if (direct) return { ...direct, source: 'explicit' };
  // 类别回退（SSOT 3.2 分类级 fallback 7 条；S18 复盘：补全 locomotion→combat / combat→locomotion / social→combat / same_category）
  const cat = a => (ENGINE_ACTION_ASSETS[a] || {}).category;
  const fc = ENGINE_TRANSITION_PARAMS.fallback;
  if (from === 'pose' || to === 'pose') return { duration: fc.pose_to_any, curve: 'easeInOutSine', mode: 'immediate', source: 'fallback:pose_to_any' };
  if (cat(from) === 'locomotion' && cat(to) === 'locomotion') return { duration: fc.same_category, curve: 'easeInOutSine', mode: 'immediate', source: 'fallback:same_category' };
  if (cat(from) === cat(to) && cat(from)) return { duration: fc.same_category, curve: 'easeInOutSine', mode: 'immediate', source: 'fallback:same_category' };
  if (cat(from) === 'locomotion' && cat(to) === 'combat') return { duration: fc.locomotion_to_combat, curve: 'easeInOutSine', mode: 'at_end', source: 'fallback:locomotion_to_combat' };
  if (cat(from) === 'combat' && cat(to) === 'locomotion') return { duration: fc.combat_to_locomotion, curve: 'easeInOutSine', mode: 'at_end', source: 'fallback:combat_to_locomotion' };
  if (cat(from) === 'social' && cat(to) === 'combat') return { duration: fc.social_to_combat, curve: 'easeInOutSine', mode: 'immediate', source: 'fallback:social_to_combat' };
  return { duration: fc.default, curve: 'easeInOutSine', mode: 'immediate', source: 'fallback:default' };
}

/**
 * S18j：构造相位姿态帧（克隆 base + 覆盖 overrides + 软钳制）
 * 软钳制（缺口5，API 建议）：arm.x>1.57 或 forearm.x<-1.57 时按超出量 50% 回拉，缓解超限又不破坏识别保真
 */
function makePhasePose(baseJoints, overrides) {
  const out = {};
  Object.keys(baseJoints).forEach(n => {
    out[n] = {};
    Object.keys(baseJoints[n] || {}).forEach(k => out[n][k] = baseJoints[n][k]);
  });
  Object.keys(overrides).forEach(n => {
    out[n] = out[n] || {};
    Object.assign(out[n], overrides[n]);
  });
  // 软钳制（仅中间插帧；识别锚点不受影响）
  ['leftArm', 'rightArm'].forEach(n => {
    const v = (out[n] || {}).x;
    if (v != null && v > 1.57) out[n].x = +(1.57 + (v - 1.57) * 0.5).toFixed(3);
    else if (v != null && v < -1.57) out[n].x = +(-1.57 + (v + 1.57) * 0.5).toFixed(3);
  });
  ['leftForearm', 'rightForearm'].forEach(n => {
    const v = (out[n] || {}).x;
    if (v != null && v < -1.57) out[n].x = +(-1.57 + (v + 1.57) * 0.5).toFixed(3);
    else if (v != null && v > 1.57) out[n].x = +(1.57 + (v - 1.57) * 0.5).toFixed(3);
  });
  return out;
}

/**
 * S18z 动作链覆盖率检查（参考 three.ws MIN_COVERAGE 思路）
 * 检查 chain 中的每个动作是否在 ENGINE_ACTION_ASSETS 中存在，返回覆盖率和缺失动作
 * @param {string[]} chain - 动作名数组
 * @returns {Object} { valid, coverage, matched, total, missing[] }
 */
export function validateActionChain(chain) {
  if (!Array.isArray(chain) || chain.length === 0) {
    return { valid: false, coverage: 0, matched: 0, total: 0, missing: [], note: '动作链为空' };
  }
  const matched = [];
  const missing = [];
  for (const act of chain) {
    if (ENGINE_ACTION_ASSETS[act]) {
      matched.push(act);
    } else {
      missing.push(act);
    }
  }
  const coverage = matched.length / chain.length;
  return {
    valid: coverage >= 0.5, // 参考 three.ws MIN_COVERAGE=0.5
    coverage: +coverage.toFixed(2),
    matched: matched.length,
    total: chain.length,
    missing,
    note: coverage >= 0.5 ? '覆盖率达标' : `覆盖率过低(${coverage.toFixed(2)})，缺失: ${missing.join(',')}`,
  };
}

/**
 * 信号 → 动作链映射（M2 对照表，非API线）
 * 输入 detectTransitionSlices 的 signals + startPose 分类，输出引擎动作链（中间该插什么动作）。
 * 规则依据：动作资产语义 + 引擎过渡表 + S18f API 顾问修订
 *   （落地态接踢不该再 jump→退回切片落地缓冲；深蹲态直接踢；站立→踢用 jump+kick=Anticipation；
 *    缺"站立→起跳"场景补 jump；jump 参数化压缩 phaseMask 只播蓄力+蹬伸）。
 * @param {Object} signals - detectTransitionSlices 输出的 signals
 * @param {string} startPose - classifyStartPose 分类（squat/air/ground）
 * @returns {Object} { chain:[动作名], blends:[{from,to,duration,curve}], intensity, phaseMasks, note }
 */
export function inferActionChain(signals, startPose = 'ground') {
  const s = signals || {};
  const startFlex = s.startKneeFlex ?? 0;   // 首帧膝屈（max，>1.2 深蹲/落地）
  const endFlex = s.endKneeFlex ?? 0;       // 尾帧膝屈（max）
  const legOpenEnd = s.legOpenEnd ?? 0;     // 尾帧腿开合（>0.3 踢/张腿）
  const legAsym = s.legAsym ?? 0;           // S18k API 复诊修正：尾帧双腿大腿不对称（踢击=单腿高抬，识别态膝深屈故 endKneeFlex 不可靠）
  const kickSignal = legAsym > 0.8 || legOpenEnd > 0.3; // 踢击特征优先识别（尾帧实为踢击时不再被 armDelta 抢判 attack）
  const actionLeg = s.actionLeg || 'left';
  const intensity = Math.max(0.3, Math.min(1.5, 0.6 + (s.kneeDelta ?? 0) * 0.08 + (s.armDelta ?? 0) * 0.04));

  const chain = [];
  const notes = [];
  const phaseMasks = {};
  // 场景1：深蹲（蓄力态）→ 踢击——已蓄力，直接踢出，无需 jump 腾空（S18f API 顾问修订）
  if (startPose === 'squat' && kickSignal) {
    chain.push('kick');
    notes.push('深蹲→踢击：已蓄力态直接踢出（kick），无需起跳');
  }
  // 场景1b：落地/腾空态 → 踢击——需要先落地缓冲（动作库无独立 landing，退回五段切片 A-landing→C-burst）
  else if (startPose === 'air' && kickSignal) {
    notes.push('落地/腾空→踢击：需要落地缓冲再蓄力踢出，退回过渡切片（A-landing 落地缓冲→C-burst 踢出）');
  }
  // 场景2：深蹲/落地 → 起跳（仅腾空）——S18u：加"腿部主导"约束（kneeDelta>armDelta），
  //   避免 cast（双臂对称前伸+膝微屈，armDelta 大）被 jump 抢判（jump=蹬伸腿部主导）
  else if (startPose === 'squat' && endFlex < 0.8 && (s.kneeDelta ?? 0) > (s.armDelta ?? 0)) {
    chain.push('jump');
    notes.push('深蹲→伸展：中间插 jump(腾空)');
  }
  // 场景3：站立 → 踢击（Anticipation 预备动作：先下蹲蓄力再起跳踢出；jump 参数化压缩只播蓄力+蹬伸）
  else if (kickSignal) {
    chain.push('jump', 'kick');
    phaseMasks.jump = { durationScale: 0.4, phase: [0, 0.3] }; // API 顾问：站→踢的 jump 只取蓄力+蹬伸段，压缩腾空
    notes.push('站立→踢击：先下蹲蓄力再起跳踢出（Anticipation），jump 压缩为短蓄力跳 + kick(踢出)');
  }
  // 场景4：站立 → 挥击/施法（臂主导；已排除踢击特征）——S18u：加"臂主导"约束（armDelta>=kneeDelta）
  //   cast 施法=双臂对称前伸（armSym>0.6）→ cast 链（引擎 cast 动画）；attack 挥击=单臂主导不对称 → attack 链
  else if ((s.armDelta ?? 0) > 2.5 && (s.armDelta ?? 0) >= (s.kneeDelta ?? 0)) {
    if ((s.armSym ?? -1) > 0.6) {
      chain.push('cast');
      notes.push('臂主导对称过渡：双臂对称前伸=施法（cast），不再误判 attack');
    } else {
      chain.push('attack');
      notes.push('臂主导过渡：中间插 attack(挥击)');
    }
  }
  // 场景6（S18f 新增）：站立/落地 → 起跳——尾帧膝屈明显伸展（<0.6）且膝屈变化大（kneeDelta>0.6）、无腿开合
  else if (endFlex < 0.6 && (s.kneeDelta ?? 0) > 0.6 && (s.legOpenEnd ?? 0) <= 0.3) {
    chain.push('jump');
    notes.push('站立→起跳：中间插 jump(蓄力起跳)');
  }
  // P7共识算法扩展：基于新信号的上半身动作识别（只做加法，不破坏现有场景）
  // 这些动作不需要腿部过渡，直接插入对应固定动作
  else if ((s.headNod ?? 0) > 0.3 && (s.headNod ?? 0) > (s.headShake ?? 0)) {
    chain.push('nod');
    notes.push('头部前后运动：中间插 nod(点头)');
  }
  else if ((s.headShake ?? 0) > 0.3) {
    chain.push('shake_head');
    notes.push('头部左右运动：中间插 shake_head(摇头)');
  }
  else if ((s.shoulderShrug ?? 0) > 0.2) {
    chain.push('shrug');
    notes.push('肩部上下运动：中间插 shrug(耸肩)');
  }
  else if (s.pointSignal && (s.armSym ?? -1) < 0) {
    chain.push('point');
    notes.push('单臂前伸：中间插 point(指向)');
  }
  else if ((s.armDelta ?? 0) > 1.5 && (s.armSym ?? -1) > 0.5 && (s.shoulderDelta ?? 0) > 0.3) {
    chain.push('cheer');
    notes.push('双臂对称上举+肩部运动：中间插 cheer(欢呼)');
  }
  else if ((s.torsoDelta ?? 0) > 0.4 && (s.torsoLeanStart ?? 0) > 0.1) {
    chain.push('bow');
    notes.push('躯干前倾运动：中间插 bow(鞠躬)');
  }
  else if ((s.armDelta ?? 0) > 1.0 && (s.forearmDelta ?? 0) > 0.5 && (s.armSym ?? -1) < 0) {
    chain.push('wave');
    notes.push('单臂摆动+前臂运动：中间插 wave(挥手)');
  }
  // P4动作覆盖率扩展：更多过渡动作识别（只做加法）
  // uppercut上勾拳：单臂上挥+肘屈+不对称
  else if ((s.armDelta ?? 0) > 1.2 && (s.forearmDelta ?? 0) > 0.4 && (s.armSym ?? -1) < 0 && (s.shoulderDelta ?? 0) > 0.2) {
    chain.push('uppercut');
    notes.push('单臂上挥+肘屈+肩部运动：中间插 uppercut(上勾拳)');
  }
  // dodge闪避：躯干侧移后仰+双腿屈
  else if ((s.torsoDelta ?? 0) > 0.3 && (s.kneeDelta ?? 0) > 0.5 && (s.bodyDelta ?? 0) > 0.3) {
    chain.push('dodge');
    notes.push('躯干侧移+双腿屈：中间插 dodge(闪避)');
  }
  // hit受击：躯干后仰+双臂回收
  else if ((s.bodyDelta ?? 0) > 0.3 && (s.armDelta ?? 0) > 0.8 && (s.armSym ?? -1) > 0.3) {
    chain.push('hit');
    notes.push('躯干后仰+双臂对称回收：中间插 hit(受击)');
  }
  // backstep后撤：躯干后移+双腿后摆
  else if ((s.legDelta ?? 0) > 0.5 && (s.bodyDelta ?? 0) > 0.2 && (s.kneeDelta ?? 0) < 0.8) {
    chain.push('backstep');
    notes.push('双腿后摆+躯干后移：中间插 backstep(后撤)');
  }
  // stretch伸展：双臂对称上举+躯干伸展
  else if ((s.armDelta ?? 0) > 1.0 && (s.armSym ?? -1) > 0.5 && (s.shoulderDelta ?? 0) > 0.3 && (s.torsoDelta ?? 0) > 0.2) {
    chain.push('stretch');
    notes.push('双臂对称上举+躯干伸展：中间插 stretch(伸展)');
  }
  // look_around环顾：头部左右转动（headShake大但headNod小）
  else if ((s.headShake ?? 0) > 0.2 && (s.headNod ?? 0) < 0.2 && (s.neckDelta ?? 0) > 0.2) {
    chain.push('look_around');
    notes.push('头部左右转动+颈部运动：中间插 look_around(环顾)');
  }
  // 场景5：无明确动作特征 → 纯关节插值（动作链为空，退回 buildPoseSequence）
  else {
    notes.push('无明确动作特征，动作链为空（退回关节插值）');
  }

  // 生成动作对过渡参数（pose→首个动作、动作间、末动作→pose）
  const blends = [];
  let prev = 'pose';
  for (const act of chain) {
    blends.push({ from: prev, to: act, ...getTransitionDuration(prev, act) });
    prev = act;
  }
  blends.push({ from: prev, to: 'pose', ...getTransitionDuration(prev, 'pose') });

  // S18z：动作链覆盖率检查（参考 three.ws MIN_COVERAGE），过滤掉动作库中不存在的动作
  const chainCheck = validateActionChain(chain);
  let finalChain = chain;
  if (!chainCheck.valid && chainCheck.missing.length > 0) {
    finalChain = chain.filter(act => ENGINE_ACTION_ASSETS[act]);
    notes.push(`覆盖率检查: 过滤缺失动作 [${chainCheck.missing.join(',')}]，有效链=[${finalChain.join(',')}]`);
  }

  return { chain: finalChain, blends, intensity: +intensity.toFixed(2), actionLeg, phaseMasks, notes, actionChainHint: finalChain.join('→'), chainCoverage: chainCheck };
}

/**
 * 动作链代表性姿态快照（S18w：已外置到 js/actions/action-assets.js ACTION_POSE_SNAPSHOTS）
 * 用途：页面 3D 播放器渲染动作行；导出引擎时仍按 type 播放真实动画（joints 仅预览用）。
 * 方向约定（S13 锚定）：leg.x 正=髋屈前摆/负=髋伸后坐；shin.x∈[0,2.8] 正=膝屈；
 *   forearm.x∈[-2.8,0] 负=肘后屈；arm.x 正=前摆；body.x 负=后仰；leg.z 正=腿张开。
 */
const ACTION_POSE_SNAPSHOTS = EXTERNAL_POSE_SNAPSHOTS;

/**
 * 合并代表性姿态到基础 joints（克隆首帧 + 覆盖动作关节 + 作用侧方向处理）
 * @param {Object} baseJoints - 首帧识别 joints
 * @param {string} action - 引擎动作名
 * @param {string} actionLeg - 动作腿（'left'/'right'），用于 kick 类单侧动作
 * @returns {Object} 合并后的姿态快照（新对象，不污染 baseJoints）
 */
function makeActionPoseSnapshot(baseJoints, action, actionLeg = 'left') {
  const snap = ACTION_POSE_SNAPSHOTS[action];
  if (!snap) {
    // P0修复：无快照时克隆baseJoints作为默认姿态返回，避免下游applyFootIK/播放器读取action.joints.leftShin时报错
    const fb = {};
    for (const k of Object.keys(baseJoints || {})) fb[k] = { ...(baseJoints[k] || {}) };
    return fb;
  }
  const out = {};
  for (const k of Object.keys(baseJoints || {})) out[k] = { ...(baseJoints[k] || {}) };
  for (const [jk, v] of Object.entries(snap)) {
    if (out[jk]) { for (const [ax, val] of Object.entries(v)) out[jk][ax] = val; }
  }
  // 单侧腿动作（kick）按 actionLeg 对侧翻转：快照默认 left=踢击腿，若 actionLeg=right 则左右互换
  if (action === 'kick' && actionLeg === 'right' && out.leftLeg && out.rightLeg) {
    const tmpLeg = { ...out.leftLeg }; out.leftLeg = { ...out.rightLeg }; out.rightLeg = tmpLeg;
    const tmpShin = { ...out.leftShin }; out.leftShin = { ...out.rightShin }; out.rightShin = tmpShin;
  }
  return out;
}


/**
 * 动作级插帧序列（M1，非API线）：首帧 pose + 中间引擎动作行 + 尾帧 pose
 * 中间动作行按引擎既定接口（{time,type,duration,intensity,blend,blend2d}）由引擎资产播放；
 * S18e 起动作行附代表性姿态 joints（页面预览可见），导出引擎仍按 type 播放真实动画。
 * @param {Object} startJoints - 首帧 joints
 * @param {Object} endJoints - 尾帧 joints
 * @param {Object} options - { chain:[动作名], intensity, actionLeg, startPoseHold, endPoseHold, actionChainHint }
 * @returns {Object} { character:{actions}, meta } 与 buildPoseSequence 同构（宏语言可直接序列化）
 */
export function buildActionChainSequence(startJoints, endJoints, options = {}) {
  const sJoints = validateJoints(startJoints).joints;
  const eJoints = validateJoints(endJoints).joints;
  const chain = options.chain || [];
  const intensity = options.intensity ?? 1.0;
  const startHold = options.startPoseHold ?? 0.6;
  const endHold = options.endPoseHold ?? 0.8;
  const actionLeg = options.actionLeg || 'left';
  const phaseMasks = options.phaseMasks || {}; // S18f API 顾问：动作参数化压缩（如 jump 只播蓄力+蹬伸段）
  const startPose = options.startPose || 'ground'; // S18i：首帧姿态分类（squat 深蹲态不再插蓄力帧）
  // S18l：尾帧踢击特征用识别锚点判定（宏逆推值被求解器压缩→legAsym 失真）；无锚点回退宏值
  const eSig = options.anchorEnd || eJoints;
  const eAsym = Math.abs((eSig.leftLeg?.x || 0) - (eSig.rightLeg?.x || 0));
  const kickTail = chain.includes('kick') && eAsym > 0.8; // 尾帧实为踢击（单腿高抬）→ kick 后插收腿回稳

  const actions = [];
  let t = 0;
  // 首帧 pose（保持，作为动作前姿态）
  // P9：首帧添加root字段（y=0，站在地面上）
  actions.push({ time: +t.toFixed(2), type: 'pose', duration: +startHold.toFixed(2), joints: sJoints, root: { y: 0, dx: 0, dz: 0, mode: 'grounded' } });
  t += startHold;
  // 中间引擎动作行（S18e：附代表性姿态 joints，页面预览可见动作形态；引擎导出仍按 type 播放真实动画）
  // S18i：chain 含 jump 时按 API 相位数值插"蓄力帧(jump-charge)"与"落地缓冲帧(jump-land)"，修"起跳无动量来源/腾空后无落地"观感
  const blends = [];
  let prev = 'pose';
  for (const act of chain) {
    if (act === 'jump' && startPose !== 'squat') {
      // S18v：蓄力相位优先从 crouch 动作注册表获取真实快照（符合5010规范），硬编码降级为 fallback
      const crouchSnap = getTransitionActionJoints('crouch', 0.7, sJoints);
      const crouchDur = getTransitionActionDuration('crouch');
      if (crouchSnap) {
        actions.push({ time: +t.toFixed(2), type: 'pose', duration: +crouchDur.toFixed(2), joints: crouchSnap, root: { y: -0.15 }, _phase: 'crouch-charge', _source: 'action-registry' });
        t += crouchDur;
      } else {
        // fallback：硬编码蓄力相位（API：shin 0.60/body -0.15/arm -0.40/root.y -0.18，ease-in 预压缩）——起跳动量来源
        const charge = {};
        Object.keys(sJoints).forEach(n => {
          charge[n] = {};
          Object.keys(sJoints[n] || {}).forEach(k => charge[n][k] = sJoints[n][k]);
        });
        const cj = { body: { x: -0.15 }, leftShin: { x: 0.60 }, rightShin: { x: 0.60 }, leftArm: { x: -0.40 }, rightArm: { x: -0.40 }, leftLeg: { x: 0.06 }, rightLeg: { x: 0.06 } };
        Object.keys(cj).forEach(n => { charge[n] = charge[n] || {}; Object.assign(charge[n], cj[n]); });
        actions.push({ time: +t.toFixed(2), type: 'pose', duration: 0.2, joints: charge, _phase: 'jump-charge', _source: 'hardcoded-fallback' });
        t += 0.2;
      }
    }
    // S18s API 复诊：jump/kick 图识别链=kick（不含 jump）时前置段不触发，首帧深屈膝(avgKnee>1.2)→kick 快照近伸直 0.5s 内硬切（>2.0rad 超指标）——
    //   条件放宽：prev==='jump' 或 首帧深屈膝蓄力态（落地缓冲/蓄力语义）都插前置段；深屈膝用识别锚点判（宏值被求解器压缩失真，avgKnee 2.1→0.4）
    const sSig = options.anchorStart || sJoints;
    const deepSquatStart = ((sSig.leftShin?.x || 0) + (sSig.rightShin?.x || 0)) / 2 > 1.2;
    // S18u（通用性验证）：前置落地缓冲适用于所有 combat 单发（kick/attack/cast）当首帧深蹲/落地
    //   ——jump→cast 此前直接深蹲切 cast 快照（无落地缓冲跳变）；现统一先落地稳定再预备
    const combatSingle = ['kick', 'attack', 'cast'].includes(act);
    if (combatSingle && (prev === 'jump' || deepSquatStart)) {
      // S18v：落地缓冲优先从 land 动作注册表获取真实快照（符合5010规范），硬编码降级为 fallback
      // prepBase 定义在 if/else 外——kick-prep 帧在两个分支后都需要基座
      const prepBase = {};
      Object.keys(sJoints).forEach(n => {
        prepBase[n] = {};
        Object.keys(sJoints[n] || {}).forEach(k => prepBase[n][k] = sJoints[n][k]);
      });
      const landSnap = getTransitionActionJoints('land', 0.3, sJoints); // impact→absorb 中段
      const landDur = getTransitionActionDuration('land');
      if (landSnap) {
        actions.push({ time: +t.toFixed(2), type: 'pose', duration: +landDur.toFixed(2), joints: landSnap, root: { y: -0.12 }, _phase: 'land-buffer', _source: 'action-registry' });
        t += landDur;
      } else {
        // fallback：硬编码落地缓冲（稳定 0.20 + 过渡 0.15，总 0.35s 重心稳定）
        const stable = makePhasePose(prepBase, { body: { x: -0.08 }, leftShin: { x: 1.20 }, rightShin: { x: 1.20 } });
        actions.push({ time: +t.toFixed(2), type: 'pose', duration: 0.20, joints: stable, root: { y: -0.08 }, _phase: 'land-stable', _source: 'hardcoded-fallback' });
        t += 0.20;
        const transit = makePhasePose(prepBase, { body: { x: -0.12 }, leftShin: { x: 0.60 }, rightShin: { x: 0.60 } });
        actions.push({ time: +t.toFixed(2), type: 'pose', duration: 0.15, joints: transit, root: { y: -0.05 }, _phase: 'land-transit', _source: 'hardcoded-fallback' });
        t += 0.15;
      }
      // kick 特有：预备抬膝 + 支撑脚切换（attack/cast 不需要踢击语义的抬膝预备）
      if (act === 'kick') {
      // 缺口1：kick 预备段（0.30s，蓄力：踢击腿 leftShin 0.90 抬膝预备、支撑腿 rightShin 0.55 储能、躯干后仰 -0.22、臂后摆）
      //   S18s2 API 复诊：旧 prep 无抬膝（leftShin 0.35 近伸直），1.25s 左臂 -0.15→1.8 大幅跳变；现踢击腿抬膝 + 左臂后摆过渡
      const prep = makePhasePose(prepBase, {
        body: { x: -0.22 }, head: { x: 0.05 },
        leftShin: { x: 0.90 }, leftLeg: { x: 0.00, z: 0.05 },
        rightShin: { x: 0.55 }, rightLeg: { x: -0.05, z: 0.08 },
        leftArm: { x: -0.35 }, rightArm: { x: 0.25 }, leftForearm: { x: -1.80 }, // S18z6：从首帧-2.76逐步过渡，不突变到-0.20
      });
      actions.push({ time: +t.toFixed(2), type: 'pose', duration: 0.30, joints: prep, root: { y: -0.05 }, _phase: 'kick-prep' });
      t += 0.30;
      // 缺口2：支撑脚切换帧（0.10s：重心转移完成、踢击腿前移 0.15、躯干回正）
      const sw = makePhasePose(prepBase, {
        body: { x: -0.15 },
        leftShin: { x: 0.70 }, leftLeg: { x: 0.15, z: 0 },
        rightShin: { x: 0.45 }, rightLeg: { x: 0, z: 0.12 },
        leftArm: { x: -0.15 }, rightArm: { x: 0.10 }, leftForearm: { x: -2.20 }, // S18z6：保持前臂连续过渡，不跳回prepBase
      });
      actions.push({ time: +t.toFixed(2), type: 'pose', duration: 0.10, joints: sw, root: { y: -0.02 }, _phase: 'kick-support-switch' });
      t += 0.10;
      }
    }
    const asset = ENGINE_ACTION_ASSETS[act];
    const dur = asset ? asset.duration : 1.0;
    const blendInfo = getTransitionDuration(prev, act);
    blends.push({ from: prev, to: act, ...blendInfo });
    const actionRow = { time: +t.toFixed(2), type: act, duration: +dur.toFixed(2), intensity: +intensity.toFixed(2), blend: +blendInfo.duration.toFixed(2) };
    if (asset && asset.blend2d) actionRow.blend2d = asset.blend2d;
    // P9：动作行添加root字段（站在地面上，引擎动作自身处理位移）
    actionRow.root = { y: 0, dx: 0, dz: 0, mode: 'grounded' };
    const pm = phaseMasks[act];
    if (pm) { // S18f API 顾问：动作参数化压缩（引擎可读则只播指定相位，不读则原样播放）
      if (pm.durationScale) actionRow.durationScale = pm.durationScale;
      if (pm.phase) actionRow.phaseMask = pm.phase;
    }
    const snap = makeActionPoseSnapshot(sJoints, act, actionLeg);
    if (snap) {
      actionRow.joints = snap; // 代表性姿态（近似，仅预览用）
      if (!ACTION_POSE_SNAPSHOTS[act]) actionRow._snapshotFallback = true; // P0诊断标记：无真实快照，使用baseJoints克隆
    }
    actions.push(actionRow);
    t += dur;
    // 落地缓冲相位（S18v：优先从 land 动作注册表获取真实快照，硬编码降级为 fallback）
    if (act === 'jump' && chain.length > 1) {
      const landSnap2 = getTransitionActionJoints('land', 0.6, eJoints); // absorb→recover 中段
      if (landSnap2) {
        actions.push({ time: +t.toFixed(2), type: 'pose', duration: 0.15, joints: landSnap2, root: { y: -0.08 }, _phase: 'jump-land', _source: 'action-registry' });
        t += 0.15;
      } else {
        const land = {};
        Object.keys(eJoints).forEach(n => {
          land[n] = {};
          Object.keys(eJoints[n] || {}).forEach(k => land[n][k] = eJoints[n][k]);
        });
        const lj = { body: { x: -0.10 }, leftShin: { x: 0.30 }, rightShin: { x: 0.30 } };
        Object.keys(lj).forEach(n => { land[n] = land[n] || {}; Object.assign(land[n], lj[n]); });
        actions.push({ time: +t.toFixed(2), type: 'pose', duration: 0.15, joints: land, _phase: 'jump-land', _source: 'hardcoded-fallback' });
        t += 0.15;
      }
    }
    // S18l→S18n→S18o API 复诊迭代：
    // ① kick-recover 收腿段**不插**——尾帧锚点是"踢击爆发态"（leftShin 2.977 抬膝/leftForearm -2.915 屈肘/body -0.60 后仰），
    //    收腿段插在踢出与踢击爆发之间="踢出→收回→再踢出"语义往返（S18j 同一教训）。
    // ② 尾帧是踢击爆发时，kick 行后插 **kick-burst 踢击爆发过渡段**（0.3s，逼近尾帧锚点方向）——
    //    修"kick 踢出(近直) → 尾帧抬膝爆发"之间 2.6rad 大跨度靠 0.2s blend 硬扛的断裂；
    //    爆发帧与尾帧差 <0.8rad → boundary-blend 自动不触发，衔接干净。
    if (act === 'kick' && kickTail) {
      // 数值基座=宏值（渲染/视觉一致），按尾帧方向小幅增强（抬膝/屈肘/后仰各 +0.2~0.6），
      // 保证与宏尾帧差 <0.8 → boundary-blend 自动不触发，衔接顺。锚点仅用于踢击判定（legAsym）。
      // S18r：加 root.dz=+0.15（API 顾问：踢击爆发时重心前移落脚——"前进一步"的水平位移表达，与 kick 踢出方向一致）
      const burst = {};
      Object.keys(eJoints).forEach(n => {
        burst[n] = {};
        Object.keys(eJoints[n] || {}).forEach(k => burst[n][k] = eJoints[n][k]);
      });
      const bj = {
        leftShin: { x: +Math.min((eJoints.leftShin?.x || 0) + 0.5, 2.8).toFixed(3) }, // S18z6：修复toFixed字符串bug+超限钳制
        rightShin: { x: +((eJoints.rightShin?.x || 0) + 0.2).toFixed(3) },
        leftForearm: { x: +Math.max((eJoints.leftForearm?.x || 0) - 0.6, -2.8).toFixed(3) }, // S18z6：修复字符串bug
        body: { x: +((eJoints.body?.x || 0) - 0.1).toFixed(3) },
        leftLeg: { x: +Math.min((eJoints.leftLeg?.x || 0) + 0.3, 1.5).toFixed(3) }, // S18z6：leftLeg限位[-1.5,1.5]钳制
      };
      Object.keys(bj).forEach(n => { burst[n] = burst[n] || {}; Object.assign(burst[n], bj[n]); });
      actions.push({ time: +t.toFixed(2), type: 'pose', duration: 0.3, joints: burst, root: { y: 0, dz: 0.15 }, _phase: 'kick-burst' });
      t += 0.3;
    }
    // S18r：attack（前冲发力）后插落脚帧——攻击动作带前冲位移，踢出/挥出后重心前移落脚（root.dz=+0.15，body 微前倾过渡）
    else if (act === 'attack' && (options.stepSignal !== false)) {
      const land = {};
      Object.keys(eJoints).forEach(n => {
        land[n] = {};
        Object.keys(eJoints[n] || {}).forEach(k => land[n][k] = eJoints[n][k]);
      });
      const lj = { body: { x: 0.10 }, leftShin: { x: 0.40 }, rightShin: { x: 0.40 } };
      Object.keys(lj).forEach(n => { land[n] = land[n] || {}; Object.assign(land[n], lj[n]); });
      actions.push({ time: +t.toFixed(2), type: 'pose', duration: 0.15, joints: land, root: { y: 0, dz: 0.15 }, _phase: 'attack-land' });
      t += 0.15;
    }
    prev = act;
  }
  // S18h API 顾问：边界跳变预算——末帧（上一 pose 行，可能是 kick-burst 等相位帧）与尾帧关节差>0.8rad 时插过渡帧
  const lastAct = chain[chain.length - 1];
  const lastSnap = lastAct ? makeActionPoseSnapshot(sJoints, lastAct, actionLeg) : null;
  const lastRow = actions[actions.length - 1]; // S18o：kick-burst 等相位帧已插时，blend 应从该帧算（而非旧动作快照）
  const blendFrom = (lastRow && lastRow.joints) || lastSnap;
  if (blendFrom) {
    const maxDiff = Math.max(0, ...Object.keys(blendFrom).map(n => {
      const a = blendFrom[n] || {}, b = eJoints[n] || {};
      return Math.max(0, ...Object.keys(a).map(k => Math.abs((a[k] || 0) - (b[k] || 0))));
    }));
    if (maxDiff > 0.8) {
      // S18j API 复诊修正：删除 kick-recover/kick-settle——尾帧锚点是踢出峰值，收腿段在尾帧前=语义倒挂（踢完又踢）；
      // S18o：kick-burst 已把上一 pose 行逼近尾帧（diff<0.8 不触发）；大差异时用统一半程帧兜底
      const mid = {};
      Object.keys(blendFrom).forEach(n => {
        const a = blendFrom[n] || {}, b = eJoints[n] || {};
        mid[n] = {};
        Object.keys(a).forEach(k => mid[n][k] = +((a[k] || 0) + ((b[k] || 0) - (a[k] || 0)) * 0.5).toFixed(3));
      });
      actions.push({ time: +t.toFixed(2), type: 'pose', duration: kickTail ? 0.2 : 0.1, joints: mid, _phase: 'boundary-blend' });
      t += kickTail ? 0.2 : 0.1;
    }
  }
  // 尾帧 pose（收势保持，回到识别尾帧姿态）
  // P9：尾帧添加root字段（y=0，站在地面上）
  const lastBlend = getTransitionDuration(prev, 'pose');
  blends.push({ from: prev, to: 'pose', ...lastBlend });
  actions.push({ time: +t.toFixed(2), type: 'pose', duration: +endHold.toFixed(2), joints: eJoints, root: { y: 0, dx: 0, dz: 0, mode: 'grounded' } });

  return {
    character: { id: 'a', actions },
    meta: {
      source: 'pose-sequence-builder',
      sequence: true,
      mode: 'action-chain',
      chain,
      actionChainHint: chain.join('→'),
      blends,
      intensity,
      startTime: 0,
      endTime: +(t + endHold).toFixed(2),
      startJointsMissing: [],
      endJointsMissing: [],
      generatedAt: new Date().toISOString(),
      note: '中间动作行由引擎资产播放，衔接用引擎过渡参数（blend 时长）；首尾 pose 帧为识别姿态',
    },
  };
}

// ===== M3 人性化数值版（单图识别 applyJointHumanization 经验反向应用）=====
// layered-lock NEUTRAL_POSE：shin.x=0.35（膝自然微弯20°）、forearm.x=-0.5（肘自然微弯-30°）
// 仅对"过直"中间帧轻拉（防止机械直挺），首尾识别帧不动。
const HUMANIZE_NEUTRAL = {
  leftShin: { x: 0.35 }, rightShin: { x: 0.35 },
  leftForearm: { x: -0.5 }, rightForearm: { x: -0.5 },
};
const HUMANIZE_STRAIGHT_THRESHOLD = { shin: 0.12, forearm: -0.7 }; // 超过此值视为"过直"

/**
 * 单帧关节人性化（数值近似版，无3D依赖）
 * @param {Object} joints - 18关节
 * @param {Object} opts - { neutralScale(默认0.3), applyTo:['shin','forearm'] }
 * @returns {Object} 人性化后的 joints 副本
 */
export function humanizeSequenceJoints(joints, opts = {}) {
  const scale = opts.neutralScale ?? 0.3;
  const applyTo = opts.applyTo || ['shin', 'forearm'];
  const out = JSON.parse(JSON.stringify(joints));
  let applied = 0;
  for (const name of Object.keys(out)) {
    if (!applyTo.some(t => name.toLowerCase().includes(t))) continue;
    const neutral = HUMANIZE_NEUTRAL[name];
    if (!neutral) continue;
    const isShin = name.includes('Shin');
    const isForearm = name.includes('Forearm');
    const cur = out[name];
    if (isShin && cur.x < HUMANIZE_STRAIGHT_THRESHOLD.shin) {
      cur.x = cur.x + (neutral.x - cur.x) * scale;
      applied++;
    }
    if (isForearm && cur.x > HUMANIZE_STRAIGHT_THRESHOLD.forearm) {
      cur.x = cur.x + (neutral.x - cur.x) * scale;
      applied++;
    }
  }
  return out;
}

/**
 * 对序列所有 pose 中间帧应用人性化（首尾帧保持识别原样）
 * 兼容两种序列格式：action-chain 的 type:'pose' 与 buildPoseSequence 的 type:'character_pose'
 * @param {Array} actions - character.actions（含 pose/character_pose 行）
 * @param {Object} opts - 透传 humanizeSequenceJoints
 * @returns {Array} 新 actions 数组
 */
export function applyHumanizationToSequence(actions, opts = {}) {
  const n = actions.length;
  return actions.map((a, i) => {
    const isPoseRow = a.type === 'pose' || a.type === 'character_pose';
    if (!isPoseRow || i === 0 || i === n - 1) return a;
    return { ...a, joints: humanizeSequenceJoints(a.joints, opts) };
  });
}

// ============================================================
// 渲染器中间对齐层：干净帧导出 + 5010宏语言转换
// 设计原则：渲染器作为规范化层，输出即干净端口
// 第一次转换：算法原始数据 → 渲染器插值+限位 → 干净帧
// 第二次转换：干净帧 → 5010文本宏语言（关键帧提取+位移识别）
// ============================================================

/**
 * 关节限位表（对齐5010 characters.js的ROM范围，简化版）
 * 用于渲染器导出时的规范化，确保输出在5010可播放范围内
 */
const EXPORT_ROM_LIMITS = {
  waist:        { x: [-0.8, 0.8],  y: [-1.2, 1.2], z: [-0.5, 0.5] },
  body:         { x: [-0.6, 0.6],  y: [-0.8, 0.8], z: [-0.4, 0.4] },
  neck:         { x: [-0.5, 0.5],  y: [-0.6, 0.6], z: [-0.3, 0.3] },
  head:         { x: [-0.6, 0.6],  y: [-0.8, 0.8], z: [-0.4, 0.4] },
  leftShoulder: { x: [-2.5, 0.5],  y: [-1.5, 1.5], z: [-0.5, 1.5] },
  rightShoulder:{ x: [-2.5, 0.5],  y: [-1.5, 1.5], z: [-1.5, 0.5] },
  leftArm:      { x: [-2.0, 0.2],  y: [-1.0, 1.0], z: [-0.5, 0.5] },
  rightArm:     { x: [-2.0, 0.2],  y: [-1.0, 1.0], z: [-0.5, 0.5] },
  leftForearm:  { x: [-0.2, 2.2],  y: [-0.5, 0.5], z: [-0.3, 0.3] },
  rightForearm: { x: [-0.2, 2.2],  y: [-0.5, 0.5], z: [-0.3, 0.3] },
  leftWrist:    { x: [-0.8, 0.8],  y: [-0.6, 0.6], z: [-0.5, 0.5] },
  rightWrist:   { x: [-0.8, 0.8],  y: [-0.6, 0.6], z: [-0.5, 0.5] },
  leftLeg:      { x: [-1.8, 0.8],  y: [-0.6, 0.6], z: [-0.5, 0.5] },
  rightLeg:     { x: [-1.8, 0.8],  y: [-0.6, 0.6], z: [-0.5, 0.5] },
  leftShin:     { x: [-0.1, 2.2],  y: [-0.3, 0.3], z: [-0.2, 0.2] },
  rightShin:    { x: [-0.1, 2.2],  y: [-0.3, 0.3], z: [-0.2, 0.2] },
  leftAnkle:    { x: [-0.6, 0.6],  y: [-0.4, 0.4], z: [-0.3, 0.3] },
  rightAnkle:   { x: [-0.6, 0.6],  y: [-0.4, 0.4], z: [-0.3, 0.3] },
};

/**
 * 单关节限位（对齐5010可播放范围）
 */
function _clampJointForExport(name, angles) {
  const limits = EXPORT_ROM_LIMITS[name];
  if (!limits || !angles) return angles;
  const out = {};
  for (const axis of ['x', 'y', 'z']) {
    const v = angles[axis] || 0;
    const [min, max] = limits[axis];
    out[axis] = Math.max(min, Math.min(max, v));
  }
  return out;
}

/**
 * 【第一次转换】从姿态序列导出渲染器级别的干净帧
 * 模拟渲染器的播放循环：插值+关节限位+root计算
 * 输出的帧数据不包含任何算法中间字段，是纯粹的可播放姿态
 *
 * @param {Object} sequence - buildPoseSequence/buildTransitionSequence的返回
 * @param {Object} opts - { fps(默认30), applyHumanization(默认true), clampROM(默认true) }
 * @returns {Object} { duration, fps, frames: [{time, joints(18关节), root:{x,y,z}}] }
 */
export function exportCleanFrames(sequence, opts = {}) {
  if (!sequence || !sequence.character || !sequence.character.actions) {
    return { duration: 0, fps: 30, frames: [] };
  }

  const fps = opts.fps || 30;
  const applyHuman = opts.applyHumanization !== false;
  const doClamp = opts.clampROM !== false;

  // 1. 展开序列为采样帧（动作行展开为5个采样点）
  const sampleFrames = expandSequenceToSampleFrames(sequence);
  if (sampleFrames.length === 0) return { duration: 0, fps, frames: [] };

  // 2. 计算总时长
  const duration = sampleFrames[sampleFrames.length - 1].time;
  const totalSamples = Math.max(2, Math.ceil(duration * fps) + 1);

  // 3. 辅助函数：在采样帧之间插值
  const getJointsAt = (time) => {
    if (time <= sampleFrames[0].time) return sampleFrames[0].joints;
    if (time >= sampleFrames[sampleFrames.length - 1].time) return sampleFrames[sampleFrames.length - 1].joints;
    for (let i = 0; i < sampleFrames.length - 1; i++) {
      const a1 = sampleFrames[i], a2 = sampleFrames[i + 1];
      if (time >= a1.time && time <= a2.time) {
        const t = (time - a1.time) / (a2.time - a1.time || 1);
        const eased = -(Math.cos(Math.PI * t) - 1) / 2; // ease-in-out
        return interpolateJointsEaseInOut(a1.joints, a2.joints, eased);
      }
    }
    return sampleFrames[sampleFrames.length - 1].joints;
  };

  const getRootAt = (time) => {
    // 断点②修复：root 位移改为从「采样帧」插值，而非直接读 actions[].root。
    //   采样帧（expandSequenceToSampleFrames）现已为动作行补入 root 位移（jump 弧线/attack 前冲），
    //   因此动作链中间动作的位移能进干净帧；pose 行行为不变（其 root 原样进入采样帧）。
    if (time <= sampleFrames[0].time) {
      const r = sampleFrames[0].root || { y: 0, dx: 0, dz: 0 };
      return { x: r.dx || 0, y: r.y || 0, z: r.dz || 0 };
    }
    if (time >= sampleFrames[sampleFrames.length - 1].time) {
      const r = sampleFrames[sampleFrames.length - 1].root || { y: 0, dx: 0, dz: 0 };
      return { x: r.dx || 0, y: r.y || 0, z: r.dz || 0 };
    }
    for (let i = 0; i < sampleFrames.length - 1; i++) {
      const a1 = sampleFrames[i], a2 = sampleFrames[i + 1];
      if (time >= a1.time && time <= a2.time) {
        const span = a2.time - a1.time;
        const t = span > 0 ? (time - a1.time) / span : 0;
        const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        const r1 = a1.root || { y: 0, dx: 0, dz: 0 };
        const r2 = a2.root || { y: 0, dx: 0, dz: 0 };
        return {
          x: (r1.dx || 0) + ((r2.dx || 0) - (r1.dx || 0)) * eased,
          y: (r1.y || 0) + ((r2.y || 0) - (r1.y || 0)) * eased,
          z: (r1.dz || 0) + ((r2.dz || 0) - (r1.dz || 0)) * eased,
        };
      }
    }
    const last = sampleFrames[sampleFrames.length - 1].root || { y: 0, dx: 0, dz: 0 };
    return { x: last.dx || 0, y: last.y || 0, z: last.dz || 0 };
  };

  // 4. 按帧率采样，生成干净帧
  const frames = [];
  const firstJoints = sampleFrames[0].joints;
  const lastJoints = sampleFrames[sampleFrames.length - 1].joints;

  for (let i = 0; i < totalSamples; i++) {
    const time = Math.min(duration, (i / (totalSamples - 1)) * duration);
    let joints = getJointsAt(time);

    // 人性化：中间帧轻拉过直关节（首尾帧不动）
    if (applyHuman && i > 0 && i < totalSamples - 1) {
      joints = humanizeSequenceJoints(joints, { neutralScale: 0.3 });
    }

    // 关节限位：对齐5010可播放范围
    if (doClamp) {
      const clamped = {};
      for (const [name, angles] of Object.entries(joints)) {
        clamped[name] = _clampJointForExport(name, angles);
      }
      joints = clamped;
    }

    const root = getRootAt(time);
    frames.push({
      time: Number(time.toFixed(3)),
      joints: JSON.parse(JSON.stringify(joints)),
      root: { x: Number(root.x.toFixed(4)), y: Number(root.y.toFixed(4)), z: Number(root.z.toFixed(4)) },
    });
  }

  return {
    duration: Number(duration.toFixed(3)),
    fps,
    frameCount: frames.length,
    frames,
    meta: {
      firstJoints: firstJoints ? Object.keys(firstJoints).length : 0,
      lastJoints: lastJoints ? Object.keys(lastJoints).length : 0,
      sourceActions: sequence.character.actions.length,
      sampleFrames: sampleFrames.length,
    },
  };
}

/**
 * 【第二次转换】从干净帧提取关键帧并转换为5010宏语言文本
 *
 * 关键帧提取策略：
 * 1. 首帧和尾帧必须保留
 * 2. 关节角度变化超过阈值的帧（极值点）
 * 3. root位移方向变化的帧（动作切换点）
 *
 * 位移识别：
 * - 水平位移(dx/dz) > 阈值 → walk/run动作行
 * - 垂直位移(y) > 阈值 → jump/crouch提示
 * - 纯姿态 → pose行（带joints）
 *
 * @param {Object} cleanFrames - exportCleanFrames的返回
 * @param {Object} opts - { skin, pos, jointThreshold(默认0.08), rootThreshold(默认0.05), minPoseDur(默认0.15) }
 * @returns {string} 5010宏语言文本
 */
export function cleanFramesTo5010Macro(cleanFrames, opts = {}) {
  if (!cleanFrames || !cleanFrames.frames || cleanFrames.frames.length === 0) return '';

  const skin = opts.skin || 'hero';
  const pos = opts.pos || '0,15,0';
  const jointThreshold = opts.jointThreshold || 0.08;
  const rootThreshold = opts.rootThreshold || 0.05;
  const minPoseDur = opts.minPoseDur || 0.15;

  const frames = cleanFrames.frames;
  const posParts = String(pos).split(',').map(Number);
  const baseX = posParts[0] || 0, baseY = posParts[1] || 15, baseZ = posParts[2] || 0;

  // 1. 关键帧提取
  const keyframes = [];
  keyframes.push({ ...frames[0], isKey: true, reason: 'first' });

  for (let i = 1; i < frames.length - 1; i++) {
    const prev = frames[i - 1];
    const cur = frames[i];
    const next = frames[i + 1];

    // 关节变化量：所有关节的最大角度变化
    let maxJointDelta = 0;
    for (const name of Object.keys(cur.joints)) {
      const p = prev.joints[name] || { x: 0, y: 0, z: 0 };
      const c = cur.joints[name] || { x: 0, y: 0, z: 0 };
      const n = next.joints[name] || { x: 0, y: 0, z: 0 };
      const delta1 = Math.abs(c.x - p.x) + Math.abs(c.y - p.y) + Math.abs(c.z - p.z);
      const delta2 = Math.abs(n.x - c.x) + Math.abs(n.y - c.y) + Math.abs(n.z - c.z);
      // 极值点：变化方向改变
      if (delta1 > jointThreshold && delta2 > jointThreshold &&
          (c.x - p.x) * (n.x - c.x) < 0) {
        maxJointDelta = Math.max(maxJointDelta, delta1 + delta2);
      }
      maxJointDelta = Math.max(maxJointDelta, delta1);
    }

    // root位移变化
    const rootDelta = Math.abs(cur.root.y - prev.root.y) +
                      Math.abs(cur.root.x - prev.root.x) +
                      Math.abs(cur.root.z - prev.root.z);

    // 时间间隔检查：与上一个关键帧至少间隔minPoseDur
    const lastKey = keyframes[keyframes.length - 1];
    const timeGap = cur.time - lastKey.time;

    if ((maxJointDelta > jointThreshold * 2 || rootDelta > rootThreshold) && timeGap >= minPoseDur) {
      keyframes.push({ ...cur, isKey: true, reason: maxJointDelta > rootDelta ? 'joint_extremum' : 'root_change' });
    }
  }

  // 尾帧必须保留
  const lastFrame = frames[frames.length - 1];
  const lastKey = keyframes[keyframes.length - 1];
  if (lastFrame.time - lastKey.time >= minPoseDur * 0.5) {
    keyframes.push({ ...lastFrame, isKey: true, reason: 'last' });
  } else {
    // 替换最后一个关键帧为真正的尾帧
    keyframes[keyframes.length - 1] = { ...lastFrame, isKey: true, reason: 'last' };
  }

  // 2. 分析整体位移（用于判断是否需要walk/jump动作行）
  let totalDx = 0, totalDz = 0, maxY = 0, minY = 0;
  for (const f of frames) {
    totalDx = Math.max(totalDx, Math.abs(f.root.x));
    totalDz = Math.max(totalDz, Math.abs(f.root.z));
    maxY = Math.max(maxY, f.root.y);
    minY = Math.min(minY, f.root.y);
  }
  const horizDist = Math.sqrt(totalDx * totalDx + totalDz * totalDz);
  const verticalRange = maxY - minY;

  // 3. 生成宏语言
  const lines = [];
  lines.push('[场景]');
  lines.push('type=plains time=day');
  lines.push('');
  lines.push('[人物A]');
  lines.push(`skin=${skin} pos=${pos}`);

  // 位移性动作：水平移动→walk，垂直腾空→jump
  let engineOffset = 0;
  if (horizDist > 0.5) {
    const endX = baseX + (frames[frames.length - 1].root.x || 0);
    const endZ = baseZ + (frames[frames.length - 1].root.z || 0);
    const walkDur = Math.max(0.5, horizDist / 3.0);
    const pts = `${baseX},${baseY},${baseZ};${Number(endX.toFixed(2))},${baseY},${Number(endZ.toFixed(2))}`;
    lines.push(`// export-hint: 水平位移${horizDist.toFixed(2)}格→walk`);
    lines.push(`0: walk path=${pts} speed=3`);
    engineOffset = walkDur;
  }
  if (verticalRange > 0.3) {
    lines.push(`// export-hint: 垂直范围${verticalRange.toFixed(2)}→jump（引擎程序化跳跃）`);
    lines.push(`${engineOffset.toFixed(1)}: jump dur=1.0`);
    engineOffset += 1.0;
  }

  // 姿态关键帧：转换为pose行
  for (let i = 0; i < keyframes.length; i++) {
    const kf = keyframes[i];
    const nextKf = keyframes[i + 1];
    const dur = nextKf ? Number((nextKf.time - kf.time).toFixed(2)) : 0.3;
    const actualDur = Math.max(minPoseDur, dur);
    const t = Number((kf.time + engineOffset).toFixed(3));

    // 只导出有joints的关键帧
    if (kf.joints && Object.keys(kf.joints).length > 0) {
      const jointsJson = JSON.stringify(kf.joints);
      lines.push(`${t}: pose dur=${actualDur} joints=${jointsJson}`);
    }
  }

  return lines.join('\n');
}

/**
 * 便捷函数：一步完成 序列→干净帧→5010宏语言
 * @param {Object} sequence - buildPoseSequence的返回
 * @param {Object} opts - 透传exportCleanFrames和cleanFramesTo5010Macro的参数
 * @returns {Object} { cleanFrames, macroText, duration, keyframeCount }
 */
export function exportSequenceTo5010(sequence, opts = {}) {
  const cleanFrames = exportCleanFrames(sequence, opts);
  const macroText = cleanFramesTo5010Macro(cleanFrames, opts);
  return {
    cleanFrames,
    macroText,
    duration: cleanFrames.duration,
    frameCount: cleanFrames.frameCount,
    keyframeCount: (macroText.match(/: pose /g) || []).length,
  };
}
