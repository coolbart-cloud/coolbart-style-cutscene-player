/**
 * ue5-retarget-map.js — UE5 骨架（Quaternius UAL）→ 我们 76 关节的绑定级全量映射
 *
 * 用途：男素体 UAL1_Standard.glb（UE5 命名 pelvis/spine_01..03/clavicle_l/…）走
 *       bind-pipeline 蒙皮绑骨时，把源骨逐一映射到 ourPivot 属性。
 *       工坊现有 实验页/rigs/ue5-quaternius.mjs 只有 18 核心关节，是【动画重定向】口径；
 *       本表是【蒙皮绑定】口径 —— 与 mixamo-retarget-map.js 的 BODY_MAP 同级：
 *       每个源骨一个 ourPivot，null = 如实不映射（leaf/twist 类尖节）。
 *
 * 手性红线（与 mixamo 侧一致）：
 *   - UE5 后缀 _l = 角色左手 = 我们的 +X 侧（left*Pivot）
 *   - UE5 后缀 _r = 角色右手 = 我们的 −X 侧（right*Pivot）
 *
 * 覆盖口径（与 UAL1_Standard.glb 实测 65 关节逐一对账）：
 *   - 映射 52：pelvis + spine×3 + neck + Head + 双臂链×4 + 双手 30 指骨 + 双腿链×4
 *   - 不映射 13：root（骨架根，无对应体素段）+ 10 个 *_04_leaf（指尖叶节）+ 2 个 ball_leaf（趾尖叶节）
 *   - jawPivot：UAL 无面部骨，不映射（同 Mixamo 口径）
 */

/** UE5 源骨 → 我们的 pivot 属性名（null = 如实 MISSING，不硬凑） */
export const UE5_BODY_MAP = Object.freeze({
  // ===== 脊柱 / 头颈（6）=====
  'pelvis':   'waistPivot',        // 骨盆 → 腰（与 Mixamo Hips 同位）
  'spine_01': 'bodyPivot',         // 下脊柱 → 躯干主段（与 Mixamo Spine 同位）
  'spine_02': 'abdomenPivot',      // 中脊柱 → 腹（与 Mixamo Spine1 同位）
  'spine_03': 'upperChestPivot',   // 上脊柱 → 上胸（与 Mixamo Spine2 同位）
  'neck_01':  'neckPivot',
  'Head':     'headPivot',

  // ===== 左臂链（4）=====
  'clavicle_l': 'leftShoulderPivot',
  'upperarm_l': 'leftArmPivot',
  'lowerarm_l': 'leftForearmPivot',
  'hand_l':     'leftWristPivot',

  // ===== 左手指（15：每指 3 节全命中；_04_leaf 如实不映射）=====
  'thumb_01_l':  'leftThumbPivot',
  'thumb_02_l':  'leftThumbMidPivot',
  'thumb_03_l':  'leftThumbTipPivot',
  'thumb_04_leaf_l': null,
  'index_01_l':  'leftIndexPivot',
  'index_02_l':  'leftIndexMidPivot',
  'index_03_l':  'leftIndexTipPivot',
  'index_04_leaf_l': null,
  'middle_01_l': 'leftMiddlePivot',
  'middle_02_l': 'leftMiddleMidPivot',
  'middle_03_l': 'leftMiddleTipPivot',
  'middle_04_leaf_l': null,
  'ring_01_l':   'leftRingPivot',
  'ring_02_l':   'leftRingMidPivot',
  'ring_03_l':   'leftRingTipPivot',
  'ring_04_leaf_l': null,
  'pinky_01_l':  'leftPinkyPivot',
  'pinky_02_l':  'leftPinkyMidPivot',
  'pinky_03_l':  'leftPinkyTipPivot',
  'pinky_04_leaf_l': null,

  // ===== 右臂链（4，镜像）=====
  'clavicle_r': 'rightShoulderPivot',
  'upperarm_r': 'rightArmPivot',
  'lowerarm_r': 'rightForearmPivot',
  'hand_r':     'rightWristPivot',

  // ===== 右手指（15，镜像）=====
  'thumb_01_r':  'rightThumbPivot',
  'thumb_02_r':  'rightThumbMidPivot',
  'thumb_03_r':  'rightThumbTipPivot',
  'thumb_04_leaf_r': null,
  'index_01_r':  'rightIndexPivot',
  'index_02_r':  'rightIndexMidPivot',
  'index_03_r':  'rightIndexTipPivot',
  'index_04_leaf_r': null,
  'middle_01_r': 'rightMiddlePivot',
  'middle_02_r': 'rightMiddleMidPivot',
  'middle_03_r': 'rightMiddleTipPivot',
  'middle_04_leaf_r': null,
  'ring_01_r':   'rightRingPivot',
  'ring_02_r':   'rightRingMidPivot',
  'ring_03_r':   'rightRingTipPivot',
  'ring_04_leaf_r': null,
  'pinky_01_r':  'rightPinkyPivot',
  'pinky_02_r':  'rightPinkyMidPivot',
  'pinky_03_r':  'rightPinkyTipPivot',
  'pinky_04_leaf_r': null,

  // ===== 左腿链（4）=====
  'thigh_l':  'leftLegPivot',
  'calf_l':   'leftShinPivot',
  'foot_l':   'leftAnklePivot',
  'ball_l':   'leftToeBallPivot',   // 跖球 → 跖球 pivot（Mixamo 侧是 LeftToeBase）
  'ball_leaf_l': null,

  // ===== 右腿链（4，镜像）=====
  'thigh_r':  'rightLegPivot',
  'calf_r':   'rightShinPivot',
  'foot_r':   'rightAnklePivot',
  'ball_r':   'rightToeBallPivot',
  'ball_leaf_r': null,

  // ===== 骨架根：无对应体素段，如实不映射 =====
  'root': null,
});

/**
 * UE5 rig 绑定配置：bind-pipeline 第 2/4/5 步的臂链对、朝向判据骨、缩放基准骨、串侧判定。
 * 命名与 RIG_MIXAMO（bind-pipeline.js 内）逐字段对应 —— 字段结构不变，只换骨名与侧别判定。
 */
export const UE5_BODY_RIG = Object.freeze({
  name: 'ue5',
  map: UE5_BODY_MAP,
  // 绑定姿态口径：'target' = 不改源骨（2026-11-19 实证：对 UAL 克隆骨写四元数会触发
  // three 内部 matrixWorld 状态异常），改为 bind-pipeline 第 5.5 步把我方臂临时摆成
  // 源 T-pose 臂向、捕获 boneInverses 后还原。Mixamo rig 无此字段 = 原路径零回归。
  bindPose: 'target',
  // rest 对齐：T-pose 臂 → 下垂（第 2 步）
  armChains: Object.freeze([
    Object.freeze({ upper: 'upperarm_l', forearm: 'lowerarm_l' }),
    Object.freeze({ upper: 'upperarm_r', forearm: 'lowerarm_r' }),
  ]),
  // 朝向判定：左肩世界 X vs 右肩世界 X（第 4 步）
  yawBones: Object.freeze({ left: 'clavicle_l', right: 'clavicle_r' }),
  // 自动缩放基准：髋骨 + 肩臂骨（第 5 步）
  hipsBone: 'pelvis',
  shoulderBones: Object.freeze(['upperarm_l', 'clavicle_l']),
  // 串侧诊断（第 7 步）：UE5 侧别是后缀 _l/_r，不是前缀 Left/Right
  isLeftSide: (n) => /_l$/.test(n),
  isRightSide: (n) => /_r$/.test(n),
});

/**
 * UE5 映射覆盖率（对账用，口径同 mixamo 侧 computeCoverage）。
 * 基准 = 本表内非 null 条目（52 项），断言 mappedBoneCount ≥ 52 用。
 */
export function computeUE5Coverage() {
  let hits = 0, total = 0;
  const missing = [];
  for (const [bone, pivot] of Object.entries(UE5_BODY_MAP)) {
    total++;
    if (pivot) hits++; else missing.push(bone);
  }
  return { total, hits, missing, coveragePct: Math.round((hits / total) * 10000) / 100 };
}

// ==================================================================
// 【2026-11-19 实证】Eldmark 镜像的 UAL1/UAL2_Standard.glb（Blender I/O v4.5.48
// 再导出）蒙皮残缺：65 joints 的 skin，两个 primitive 的 JOINTS_0 只有 0..23/0..22
// —— 全部顶点只挂在"脊柱+左臂链+左手指"，右半身与双腿无权重（体块渲染即爆炸）。
// 该文件在工坊只当【动画源】用（从不渲染其网格），故此前未暴露。
// 官方 Godot 导出版（J-Ponzo 镜像 itch.io 2025-06-10 包，Blender I/O v4.3.47）
// JOINTS_0 覆盖全部 53 joints —— 蒙皮完整，换用它做男素体外观：
//   models/UAL1_Mannequin.glb（gltf+bin 打包为单文件；同一官方 Mannequin 人形，
//   顶点 3390+5157 与残缺版 3389+5157 同源）。
// 骨名是 Blender DEF-* 命名（UE5 命名是 Eldmark 再导出时改的名），故另立一张表：
// ==================================================================

/** DEF-*（Blender 通用人形）源骨 → 我们的 pivot 属性名（null = 如实不映射） */
export const DEF_BODY_MAP = Object.freeze({
  // ===== 根 / 脊柱 / 头颈（8）=====
  'root':           null,              // 骨架根，无对应体素段（同 UE5 口径）
  'DEF-hips':       'waistPivot',
  'DEF-spine.001':  'bodyPivot',
  'DEF-spine.002':  'abdomenPivot',
  'DEF-spine.003':  'upperChestPivot',
  'DEF-neck':       'neckPivot',
  'DEF-head':       'headPivot',

  // ===== 左臂链（4）=====
  'DEF-shoulder.L':  'leftShoulderPivot',
  'DEF-upper_arm.L': 'leftArmPivot',
  'DEF-forearm.L':   'leftForearmPivot',
  'DEF-hand.L':      'leftWristPivot',

  // ===== 左手五指（15：每指 3 节全命中）=====
  'DEF-f_index.01.L':  'leftIndexPivot',
  'DEF-f_index.02.L':  'leftIndexMidPivot',
  'DEF-f_index.03.L':  'leftIndexTipPivot',
  'DEF-f_middle.01.L': 'leftMiddlePivot',
  'DEF-f_middle.02.L': 'leftMiddleMidPivot',
  'DEF-f_middle.03.L': 'leftMiddleTipPivot',
  'DEF-f_pinky.01.L':  'leftPinkyPivot',
  'DEF-f_pinky.02.L':  'leftPinkyMidPivot',
  'DEF-f_pinky.03.L':  'leftPinkyTipPivot',
  'DEF-f_ring.01.L':   'leftRingPivot',
  'DEF-f_ring.02.L':   'leftRingMidPivot',
  'DEF-f_ring.03.L':   'leftRingTipPivot',
  'DEF-thumb.01.L':    'leftThumbPivot',
  'DEF-thumb.02.L':    'leftThumbMidPivot',
  'DEF-thumb.03.L':    'leftThumbTipPivot',

  // ===== 右臂链（4，镜像）=====
  'DEF-shoulder.R':  'rightShoulderPivot',
  'DEF-upper_arm.R': 'rightArmPivot',
  'DEF-forearm.R':   'rightForearmPivot',
  'DEF-hand.R':      'rightWristPivot',

  // ===== 右手五指（15，镜像）=====
  'DEF-f_index.01.R':  'rightIndexPivot',
  'DEF-f_index.02.R':  'rightIndexMidPivot',
  'DEF-f_index.03.R':  'rightIndexTipPivot',
  'DEF-f_middle.01.R': 'rightMiddlePivot',
  'DEF-f_middle.02.R': 'rightMiddleMidPivot',
  'DEF-f_middle.03.R': 'rightMiddleTipPivot',
  'DEF-f_pinky.01.R':  'rightPinkyPivot',
  'DEF-f_pinky.02.R':  'rightPinkyMidPivot',
  'DEF-f_pinky.03.R':  'rightPinkyTipPivot',
  'DEF-f_ring.01.R':   'rightRingPivot',
  'DEF-f_ring.02.R':   'rightRingMidPivot',
  'DEF-f_ring.03.R':   'rightRingTipPivot',
  'DEF-thumb.01.R':    'rightThumbPivot',
  'DEF-thumb.02.R':    'rightThumbMidPivot',
  'DEF-thumb.03.R':    'rightThumbTipPivot',

  // ===== 左腿链（4）=====
  'DEF-thigh.L': 'leftLegPivot',
  'DEF-shin.L':  'leftShinPivot',
  'DEF-foot.L':  'leftAnklePivot',
  'DEF-toe.L':   'leftToeBallPivot',

  // ===== 右腿链（4，镜像）=====
  'DEF-thigh.R': 'rightLegPivot',
  'DEF-shin.R':  'rightShinPivot',
  'DEF-foot.R':  'rightAnklePivot',
  'DEF-toe.R':   'rightToeBallPivot',
});

/**
 * DEF rig 绑定配置：字段结构与 UE5_BODY_RIG 逐字段对应（bind-pipeline 同一套消费）。
 * 蒙皮绑定同样走 bindPose:'target'（第 5.5 步摆我方骨架），不对源骨写四元数。
 * 手性红线：.L 后缀 = 角色左手 = 我们的 +X 侧（left*Pivot）。
 */
export const DEF_BODY_RIG = Object.freeze({
  name: 'def-ual1',
  map: DEF_BODY_MAP,
  bindPose: 'target',
  armChains: Object.freeze([
    Object.freeze({ upper: 'DEF-upper_arm.L', forearm: 'DEF-forearm.L' }),
    Object.freeze({ upper: 'DEF-upper_arm.R', forearm: 'DEF-forearm.R' }),
  ]),
  yawBones: Object.freeze({ left: 'DEF-shoulder.L', right: 'DEF-shoulder.R' }),
  hipsBone: 'DEF-hips',
  shoulderBones: Object.freeze(['DEF-upper_arm.L', 'DEF-shoulder.L']),
  // 串侧诊断（第 7 步）：侧别判定吃的是 stripPrefix 清洗后的骨名（bind-pipeline 统一去点），
  // 所以这里用 /L$/、/R$/.test —— 不能写 /\.L$/（点在清洗时已被去掉）。
  isLeftSide: (n) => /L$/.test(n),
  isRightSide: (n) => /R$/.test(n),
});

/** DEF 映射覆盖率（53 = 1 root 不映射 + 52 映射）。 */
export function computeDEFCoverage() {
  let hits = 0, total = 0;
  const missing = [];
  for (const [bone, pivot] of Object.entries(DEF_BODY_MAP)) {
    total++;
    if (pivot) hits++; else missing.push(bone);
  }
  return { total, hits, missing, coveragePct: Math.round((hits / total) * 10000) / 100 };
}
