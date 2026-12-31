/**
 * mixamo-retarget-map.js — Mixamo 骨架 → 我们 76 关节的重定向映射表（v4，覆盖率 100%）
 *
 * 用途：导入外部服装/角色模型（Mixamo FBX / glTF，标准 mixamorig: 命名）时，
 *       把源骨架骨骼逐一映射到我们 skeleton-manifest.js v4 的 pivot 属性。
 *
 * 手性红线（与 skeleton-manifest 一致）：
 *   - Mixamo Left = 角色左手 = 我们的 +X 侧（left*Pivot）
 *   - Mixamo Right = 角色右手 = 我们的 −X 侧（right*Pivot）
 *   - 映射时 left→left*，right→right*，禁止左右颠倒
 *
 * 映射策略：
 *   - BODY_MAP 的 key 为标准 Mixamo 骨名（带 mixamorig: 前缀）
 *   - value 为我们的 pivot 属性名；value === null 表示该 Mixamo 骨骼在我们骨架里
 *     没有严格对应的 pivot（如实记 MISSING，不硬凑）
 *   - MIXAMO_BONES 为标准 Mixamo 身体骨骼基准清单（52 个），computeCoverage 据此算覆盖率
 *
 * v4 变化：补全 10 个手指中节（Left/Right Hand*2）映射到 left/right*MidPivot，
 *          基准 52 骨骼全部命中，覆盖率 100%。
 *
 * 本文件只做映射声明，不加载模型、不读 glTF；纯数据 + 纯函数，便于单测与面板展示。
 */

// Mixamo 导出骨骼的标准命名前缀（FBX 自带，glTF 导入时常被剥离，需自行补回）
export const MIXAMO_PREFIX = 'mixamorig:';

/**
 * 身体骨骼映射表：Mixamo 骨名 → 我们的 pivot 属性名（null = MISSING）
 *
 * 覆盖标准 Mixamo 身体骨骼 52 个 + 可选 Jaw 1 个（部分带面部骨的 Mixamo 角色会带）。
 *
 * 手指：Mixamo 每指 3 节（1=根节/proximal, 2=中节/middle, 3=远节/distal）；
 *       v4 我们每指也是 3 节（根节 + 中节 Mid + 尖节 Tip），三节全部命中。
 */
export const BODY_MAP = Object.freeze({
  // ===== 脊柱 / 头颈（7 条，含可选 Jaw）=====
  'mixamorig:Hips':      'waistPivot',       // 骨盆 → 腰
  'mixamorig:Spine':     'bodyPivot',        // 脊柱主段 → 躯干
  'mixamorig:Spine1':    'abdomenPivot',     // 下腹（细分）
  'mixamorig:Spine2':    'upperChestPivot',  // 上胸（细分）
  'mixamorig:Neck':      'neckPivot',
  'mixamorig:Head':      'headPivot',
  'mixamorig:Jaw':       'jawPivot',         // 可选：带面部骨的角色才有

  // ===== 左臂链（4 条）=====
  'mixamorig:LeftShoulder': 'leftShoulderPivot',
  'mixamorig:LeftArm':      'leftArmPivot',
  'mixamorig:LeftForeArm':  'leftForearmPivot',
  'mixamorig:LeftHand':     'leftWristPivot',

  // ===== 左手指（15 条：每指 3 节，根/中/尖全部命中）=====
  'mixamorig:LeftHandThumb1':  'leftThumbPivot',
  'mixamorig:LeftHandThumb2':  'leftThumbMidPivot',    // v4 中节
  'mixamorig:LeftHandThumb3':  'leftThumbTipPivot',
  'mixamorig:LeftHandIndex1':  'leftIndexPivot',
  'mixamorig:LeftHandIndex2':  'leftIndexMidPivot',    // v4 中节
  'mixamorig:LeftHandIndex3':  'leftIndexTipPivot',
  'mixamorig:LeftHandMiddle1': 'leftMiddlePivot',
  'mixamorig:LeftHandMiddle2': 'leftMiddleMidPivot',   // v4 中节
  'mixamorig:LeftHandMiddle3': 'leftMiddleTipPivot',
  'mixamorig:LeftHandRing1':  'leftRingPivot',
  'mixamorig:LeftHandRing2':  'leftRingMidPivot',     // v4 中节
  'mixamorig:LeftHandRing3':  'leftRingTipPivot',
  'mixamorig:LeftHandPinky1': 'leftPinkyPivot',
  'mixamorig:LeftHandPinky2': 'leftPinkyMidPivot',    // v4 中节
  'mixamorig:LeftHandPinky3': 'leftPinkyTipPivot',

  // ===== 右臂链（4 条，镜像）=====
  'mixamorig:RightShoulder': 'rightShoulderPivot',
  'mixamorig:RightArm':      'rightArmPivot',
  'mixamorig:RightForeArm':  'rightForearmPivot',
  'mixamorig:RightHand':     'rightWristPivot',

  // ===== 右手指（15 条，镜像；每指 3 节全部命中）=====
  'mixamorig:RightHandThumb1':  'rightThumbPivot',
  'mixamorig:RightHandThumb2':  'rightThumbMidPivot',
  'mixamorig:RightHandThumb3':  'rightThumbTipPivot',
  'mixamorig:RightHandIndex1':  'rightIndexPivot',
  'mixamorig:RightHandIndex2':  'rightIndexMidPivot',
  'mixamorig:RightHandIndex3':  'rightIndexTipPivot',
  'mixamorig:RightHandMiddle1': 'rightMiddlePivot',
  'mixamorig:RightHandMiddle2': 'rightMiddleMidPivot',
  'mixamorig:RightHandMiddle3': 'rightMiddleTipPivot',
  'mixamorig:RightHandRing1':  'rightRingPivot',
  'mixamorig:RightHandRing2':  'rightRingMidPivot',
  'mixamorig:RightHandRing3':  'rightRingTipPivot',
  'mixamorig:RightHandPinky1': 'rightPinkyPivot',
  'mixamorig:RightHandPinky2': 'rightPinkyMidPivot',
  'mixamorig:RightHandPinky3': 'rightPinkyTipPivot',

  // ===== 左腿链（4 条）=====
  'mixamorig:LeftUpLeg':   'leftLegPivot',
  'mixamorig:LeftLeg':     'leftShinPivot',
  'mixamorig:LeftFoot':    'leftAnklePivot',
  'mixamorig:LeftToeBase': 'leftToeBallPivot',

  // ===== 右腿链（4 条，镜像）=====
  'mixamorig:RightUpLeg':   'rightLegPivot',
  'mixamorig:RightLeg':     'rightShinPivot',
  'mixamorig:RightFoot':    'rightAnklePivot',
  'mixamorig:RightToeBase': 'rightToeBallPivot',
});

/**
 * 服装锚点映射（可选，一对多）：Mixamo 骨名 → 我们的服装 pivot 数组
 *
 * 这些锚点是我们自己加的服装/道具节点，不是 Mixamo 身体骨骼；
 * 导入外部服装时，用对应 Mixamo 骨骼的运动来驱动这些锚点。
 */
export const GARMENT_MAP = Object.freeze({
  'mixamorig:Spine2': ['chestArmorPivot'],
  'mixamorig:Hips':   ['beltPivot', 'skirtFrontPivot', 'skirtBackPivot', 'skirtLeftPivot', 'skirtRightPivot'],
  'mixamorig:Neck':   ['capePivot'],
});

/**
 * 标准 Mixamo 身体骨骼基准清单（52 个）。
 * 用于 computeCoverage 的覆盖率分母。
 * 注意：不含 Jaw（标准 Mixamo auto-rigger 输出没有面部骨；带 Jaw 的角色属少数情况）。
 */
export const MIXAMO_BONES = Object.freeze([
  // 脊柱头颈（6）
  'mixamorig:Hips', 'mixamorig:Spine', 'mixamorig:Spine1', 'mixamorig:Spine2',
  'mixamorig:Neck', 'mixamorig:Head',
  // 左臂链 + 左手指（19）
  'mixamorig:LeftShoulder', 'mixamorig:LeftArm', 'mixamorig:LeftForeArm', 'mixamorig:LeftHand',
  'mixamorig:LeftHandThumb1', 'mixamorig:LeftHandThumb2', 'mixamorig:LeftHandThumb3',
  'mixamorig:LeftHandIndex1', 'mixamorig:LeftHandIndex2', 'mixamorig:LeftHandIndex3',
  'mixamorig:LeftHandMiddle1', 'mixamorig:LeftHandMiddle2', 'mixamorig:LeftHandMiddle3',
  'mixamorig:LeftHandRing1', 'mixamorig:LeftHandRing2', 'mixamorig:LeftHandRing3',
  'mixamorig:LeftHandPinky1', 'mixamorig:LeftHandPinky2', 'mixamorig:LeftHandPinky3',
  // 右臂链 + 右手指（19）
  'mixamorig:RightShoulder', 'mixamorig:RightArm', 'mixamorig:RightForeArm', 'mixamorig:RightHand',
  'mixamorig:RightHandThumb1', 'mixamorig:RightHandThumb2', 'mixamorig:RightHandThumb3',
  'mixamorig:RightHandIndex1', 'mixamorig:RightHandIndex2', 'mixamorig:RightHandIndex3',
  'mixamorig:RightHandMiddle1', 'mixamorig:RightHandMiddle2', 'mixamorig:RightHandMiddle3',
  'mixamorig:RightHandRing1', 'mixamorig:RightHandRing2', 'mixamorig:RightHandRing3',
  'mixamorig:RightHandPinky1', 'mixamorig:RightHandPinky2', 'mixamorig:RightHandPinky3',
  // 左腿链（4）
  'mixamorig:LeftUpLeg', 'mixamorig:LeftLeg', 'mixamorig:LeftFoot', 'mixamorig:LeftToeBase',
  // 右腿链（4）
  'mixamorig:RightUpLeg', 'mixamorig:RightLeg', 'mixamorig:RightFoot', 'mixamorig:RightToeBase',
]);

/**
 * 我们 76 关节里、Mixamo 标准骨架没有的 pivot（外部模型需忽略/不驱动）。
 * 分两类：
 *   - 身体/细分多出：twist 旋拧骨 6 个 + 三趾细分 6 个 + Jaw 1 个 = 13 个
 *     （v4 手指中节已对应 Mixamo *2 骨，不再是"多出"）
 *   - 服装/道具锚点 11 个（我们自己加的，外部模型本来就不驱动）
 */
export const OUR_EXTRA_PIVOTS = Object.freeze([
  // twist 旋拧（6）
  'leftElbowTwistPivot', 'rightElbowTwistPivot',
  'leftWristTwistPivot',  'rightWristTwistPivot',
  'leftKneeTwistPivot',   'rightKneeTwistPivot',
  // 三趾细分（6，Mixamo 只有 ToeBase 一个跖球）
  'leftToe1Pivot', 'leftToe2Pivot', 'leftToe3Pivot',
  'rightToe1Pivot', 'rightToe2Pivot', 'rightToe3Pivot',
  // 下颌（1，标准 Mixamo 无面部骨）
  'jawPivot',
  // 服装/道具锚点（11，我们自己的扩展节点）
  'chestArmorPivot', 'beltPivot', 'leftSleevePivot', 'rightSleevePivot',
  'skirtFrontPivot', 'skirtBackPivot', 'skirtLeftPivot', 'skirtRightPivot', 'capePivot',
  'leftPropPivot', 'rightPropPivot',
]);

/**
 * 计算重定向覆盖率。
 * @param {string[]} [baseline=MIXAMO_BONES] - 基准 Mixamo 骨骼清单
 * @returns {{
 *   total: number,       // 基准骨骼总数
 *   hits: number,         // 严格命中（BODY_MAP 中有非 null pivot）数量
 *   missing: string[],   // 找不到对应（BODY_MAP[bone] === null）的 Mixamo 骨名
 *   extraOurs: string[],  // 我们多出、外部模型需忽略的 pivot
 *   coveragePct: number   // 覆盖率百分比（0~100，保留 2 位小数）
 * }}
 */
export function computeCoverage(baseline = MIXAMO_BONES) {
  const missing = [];
  let hits = 0;
  for (const bone of baseline) {
    const pivot = BODY_MAP[bone];
    if (pivot) {
      hits++;
    } else {
      // BODY_MAP[bone] === null 或 undefined 都算 MISSING
      missing.push(bone);
    }
  }
  const total = baseline.length;
  const coveragePct = total === 0 ? 0 : Math.round((hits / total) * 10000) / 100;
  return {
    total,
    hits,
    missing,
    extraOurs: [...OUR_EXTRA_PIVOTS],
    coveragePct,
  };
}
