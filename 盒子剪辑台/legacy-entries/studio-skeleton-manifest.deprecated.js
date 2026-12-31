/**
 * 【已归档 deprecated · 2026-11-12】原路径 studio/js/skeleton-manifest.js
 * 归档理由：第 24 步收口复核，影棚运行时角色链路已绑定根 v4 模块
 * （../../js/characters.js + ../../js/skeleton-manifest.js）；本旧 manifest 副本仅被同簇旧
 * characters.js / animation-engine.js 内部引用，外部运行时 js、index.html、建造/导入链零 import。
 * 冻结保留作为线索，不再被加载；归档簇内相对导入已指向新文件名。根 js/skeleton-manifest.js 才是现役真值。
 */

/**
 * skeleton-manifest.js — 骨架手性、朝向与关节身份的单一真值源
 *
 * 为什么要有它。
 *   本项目「左右」这件事此前没有过任何声明：`left` 落在哪一侧只存在于
 *   `characters.js` 四个 `-1/1` 实参里，而同一事实在 `dwpose_detector.py`、
 *   `pose-keymapper`、转换器 MAP 里各被手抄了一遍。六份副本互不引用，也没有
 *   任何机制能发现它们对不上——直到肉眼看见动画错乱。
 *
 *   本文件把这件事变成**一处声明**。判据 `P-chirality` 读它并与实测比对，
 *   声明与实现不一致即红。改骨架几何时只改这里一处 + 几何一处，其余全部派生。
 *
 * 字段含义。
 *   chirality  'standard' = 标准右手系：面朝 +Z、上 +Y 时，角色左手在 +X
 *              'mirrored' = 对标准体做过一次 X 反射：左手在 −X
 *   forward    脸朝向的世界轴。`mouth 世界坐标 − head 世界坐标` 的水平投影符号为准，
 *              不用 Head 局部 +Z（CMU 等外部素材的局部轴普遍相反）。
 *   up         头顶朝向的世界轴。
 *   restPose   静止姿态。'T' 指双臂水平外展。
 *
 * 当前值为什么是 'standard'。
 *   第 12 轮 L1 把 `js/characters.js` 与 `studio/js/characters.js` 四处 dir 实参
 *   对调（left 由 −1 改 +1，right 由 +1 改 −1），79 个动作文件同批换键。
 *   `P-chirality` 实测 rest 下 leftWrist.x = +0.4410、leftLeg.x = +0.1596，
 *   与 'standard' 一致。切换前的读数（−0.4410 / −0.1596）已随翻转消失。
 *
 * 红线一：不许在别处再写一份 `chirality` 字面量。需要判断哪一侧，读本文件。
 * 红线二：`JOINTS` 是全项目唯一一份 18 条关节清单。使用方
 *   （`characters.js` 的 `POSE_JOINT_MAP`、`animation-engine.js` 的 `JOINT_NAMES`、
 *   `pose-sequence-builder.js` 的 `JOINT_NAMES`）一律派生，不许再手写第二份。
 * 红线三：`side` 只描述「这根骨骼属于角色的哪一侧」，与它此刻在世界 +X 还是 −X
 *   无关。世界半平面由 `LEFT_X_SIGN` 换算。判断左右禁止解析 id 字符串前缀。
 */

export const SKELETON = {
  chirality: 'standard',
  forward: '+Z',
  up: '+Y',
  restPose: 'T',
};

/**
 * 18 条关节身份表。顺序 = 引擎快照的遍历顺序（中轴 → 左臂 → 右臂 → 左腿 → 右腿），
 * 派生出的清单保持该顺序，避免改动既有遍历语义。
 *
 *   id     快照 / 动作数据里的关节键（`getPoseSnapshot` 用它）
 *   pivot  角色实例上的 Three.js Group 属性名（`_applyPoseJoints` 用它）
 *   side   'L' 角色左侧 / 'R' 角色右侧 / 'C' 中轴
 */
export const JOINTS = Object.freeze([
  { id: 'waist',         pivot: 'waistPivot',         side: 'C' },
  { id: 'body',          pivot: 'bodyPivot',          side: 'C' },
  { id: 'neck',          pivot: 'neckPivot',          side: 'C' },
  { id: 'head',          pivot: 'headPivot',          side: 'C' },

  { id: 'leftShoulder',  pivot: 'leftShoulderPivot',  side: 'L' },
  { id: 'leftArm',       pivot: 'leftArmPivot',       side: 'L' },
  { id: 'leftForearm',   pivot: 'leftForearmPivot',   side: 'L' },
  { id: 'leftWrist',     pivot: 'leftWristPivot',     side: 'L' },

  { id: 'rightShoulder', pivot: 'rightShoulderPivot', side: 'R' },
  { id: 'rightArm',      pivot: 'rightArmPivot',      side: 'R' },
  { id: 'rightForearm',  pivot: 'rightForearmPivot',  side: 'R' },
  { id: 'rightWrist',    pivot: 'rightWristPivot',    side: 'R' },

  { id: 'leftLeg',       pivot: 'leftLegPivot',       side: 'L' },
  { id: 'leftShin',      pivot: 'leftShinPivot',      side: 'L' },
  { id: 'leftAnkle',     pivot: 'leftAnklePivot',     side: 'L' },

  { id: 'rightLeg',      pivot: 'rightLegPivot',      side: 'R' },
  { id: 'rightShin',     pivot: 'rightShinPivot',     side: 'R' },
  { id: 'rightAnkle',    pivot: 'rightAnklePivot',    side: 'R' },
]);

/** 18 个关节 id，按引擎顺序。`pose-sequence-builder` 的快照键清单。 */
export const JOINT_IDS = Object.freeze(JOINTS.map(j => j.id));

/** 18 个 pivot 属性名，按引擎顺序。`animation-engine` 的 `JOINT_NAMES`。 */
export const JOINT_PIVOT_NAMES = Object.freeze(JOINTS.map(j => j.pivot));

/** 关节 id → pivot 属性名。`characters.js` 的 `POSE_JOINT_MAP`。 */
export const POSE_JOINT_MAP = Object.freeze(
  Object.fromEntries(JOINTS.map(j => [j.id, j.pivot])),
);

/** 关节 id → 归属侧（'L' / 'R' / 'C'）。禁止用 id 前缀自行推断。 */
export const JOINT_SIDE = Object.freeze(
  Object.fromEntries(JOINTS.map(j => [j.id, j.side])),
);

/**
 * 标准右手系下 left 应落在的 X 符号。
 * 供判据与转换器直接比较，避免各自写 `'standard' ? +1 : -1` 这类分支。
 */
export const LEFT_X_SIGN = SKELETON.chirality === 'standard' ? 1 : -1;
