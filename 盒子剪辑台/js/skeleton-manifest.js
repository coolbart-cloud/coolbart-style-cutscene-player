/**
 * skeleton-manifest.js v4 — 骨架手性、朝向、关节身份与扩展关节的单一真值源
 *
 * 本文件是 v4 扩展版，在 v3（66 关节）基础上补全 Mixamo 标准手指三节：
 *   - 新增 10 个手指中节（leftThumbMid/IndexMid/MiddleMid/RingMid/PinkyMid + 右手镜像）
 *   - 每根手指链：根节 → 中节 → 尖节（Tip 的 parentJoint 由根节改为中节）
 *   - 至此 Mixamo 手指三节（1=根/2=中/3=尖）全部命中，映射覆盖率 100%
 *
 * v4 总数：18 身体 + 47 细分 + 11 服装/道具 = 76 关节（TailorRig 52~128 区间内）。
 *
 * v3 及更早兼容：
 *   - 18 条 JOINTS / 11 条 EXTRA_JOINTS 逐字节冻结（83 个动作文件依赖）
 *   - v3 已有的 37 个细分关节，除 10 个 Tip 的 parentJoint 改为指向新中节外，id/pivot/localOffset 不变
 *   - SKELETON / JOINT_IDS / JOINT_PIVOT_NAMES / POSE_JOINT_MAP / JOINT_SIDE / LEFT_X_SIGN 行为不变
 *
 * 手性红线（不可违反）：
 *   - standard 右手系（forward +Z / up +Y），LEFT_X_SIGN = +1
 *   - left 半侧 X 偏移为正，right 半侧 X 偏移为负（乘 dir=+1/-1）
 *   - 判断左右禁止靠 id 字符串前缀，必须用 side 字段或 LEFT_X_SIGN
 */

// ============================================
// v1 原有部分（完全不变）
// ============================================

export const SKELETON = {
  chirality: 'standard',
  forward: '+Z',
  up: '+Y',
  restPose: 'T',
};

/**
 * 18 条身体关节身份表。
 * v2 新增 jointType 字段，全部为 'body'。
 */
export const JOINTS = Object.freeze([
  { id: 'waist',         pivot: 'waistPivot',         side: 'C', jointType: 'body' },
  { id: 'body',          pivot: 'bodyPivot',          side: 'C', jointType: 'body' },
  { id: 'neck',          pivot: 'neckPivot',          side: 'C', jointType: 'body' },
  { id: 'head',          pivot: 'headPivot',          side: 'C', jointType: 'body' },

  { id: 'leftShoulder',  pivot: 'leftShoulderPivot',  side: 'L', jointType: 'body' },
  { id: 'leftArm',       pivot: 'leftArmPivot',       side: 'L', jointType: 'body' },
  { id: 'leftForearm',  pivot: 'leftForearmPivot',   side: 'L', jointType: 'body' },
  { id: 'leftWrist',     pivot: 'leftWristPivot',     side: 'L', jointType: 'body' },

  { id: 'rightShoulder', pivot: 'rightShoulderPivot', side: 'R', jointType: 'body' },
  { id: 'rightArm',      pivot: 'rightArmPivot',      side: 'R', jointType: 'body' },
  { id: 'rightForearm',  pivot: 'rightForearmPivot',  side: 'R', jointType: 'body' },
  { id: 'rightWrist',    pivot: 'rightWristPivot',    side: 'R', jointType: 'body' },

  { id: 'leftLeg',       pivot: 'leftLegPivot',       side: 'L', jointType: 'body' },
  { id: 'leftShin',      pivot: 'leftShinPivot',      side: 'L', jointType: 'body' },
  { id: 'leftAnkle',     pivot: 'leftAnklePivot',     side: 'L', jointType: 'body' },

  { id: 'rightLeg',      pivot: 'rightLegPivot',      side: 'R', jointType: 'body' },
  { id: 'rightShin',     pivot: 'rightShinPivot',     side: 'R', jointType: 'body' },
  { id: 'rightAnkle',    pivot: 'rightAnklePivot',    side: 'R', jointType: 'body' },
]);

/** 18 个身体关节 id，按引擎顺序。 */
export const JOINT_IDS = Object.freeze(JOINTS.map(j => j.id));

/** 18 个身体 pivot 属性名，按引擎顺序。 */
export const JOINT_PIVOT_NAMES = Object.freeze(JOINTS.map(j => j.pivot));

/** 关节 id → pivot 属性名。 */
export const POSE_JOINT_MAP = Object.freeze(
  Object.fromEntries(JOINTS.map(j => [j.id, j.pivot])),
);

/** 关节 id → 归属侧（'L' / 'R' / 'C'）。 */
export const JOINT_SIDE = Object.freeze(
  Object.fromEntries(JOINTS.map(j => [j.id, j.side])),
);

/** 标准右手系下 left 应落在的 X 符号。 */
export const LEFT_X_SIGN = SKELETON.chirality === 'standard' ? 1 : -1;

// ============================================
// v2 新增部分
// ============================================

/**
 * 运动链分组（CHAIN_GROUPS）
 *
 * 把 18 个身体关节按运动链显式分组。
 * 用途：
 *   - 动作混合/汇流时，按链做权重（上半身和下半身分开混合）
 *   - 镜头锚点计算时，快速定位「这条链的末端关节」
 *   - 服装骨骼挂接时，明确「这条服装链挂在哪条身体链下」
 */
export const CHAIN_GROUPS = Object.freeze({
  spine: {
    label: '脊柱链',
    joints: ['waist', 'abdomen', 'body', 'upperChest', 'neck', 'head', 'jaw'],
  },
  left_arm: {
    label: '左臂链',
    joints: [
      'leftShoulder', 'leftArm',
      'leftForearm', 'leftElbowTwist',
      'leftWrist', 'leftWristTwist',
      'leftThumb', 'leftThumbMid', 'leftThumbTip',
      'leftIndex', 'leftIndexMid', 'leftIndexTip',
      'leftMiddle', 'leftMiddleMid', 'leftMiddleTip',
      'leftRing', 'leftRingMid', 'leftRingTip',
      'leftPinky', 'leftPinkyMid', 'leftPinkyTip',
    ],
  },
  right_arm: {
    label: '右臂链',
    joints: [
      'rightShoulder', 'rightArm',
      'rightForearm', 'rightElbowTwist',
      'rightWrist', 'rightWristTwist',
      'rightThumb', 'rightThumbMid', 'rightThumbTip',
      'rightIndex', 'rightIndexMid', 'rightIndexTip',
      'rightMiddle', 'rightMiddleMid', 'rightMiddleTip',
      'rightRing', 'rightRingMid', 'rightRingTip',
      'rightPinky', 'rightPinkyMid', 'rightPinkyTip',
    ],
  },
  left_leg: {
    label: '左腿链',
    joints: [
      'leftLeg', 'leftShin', 'leftKneeTwist',
      'leftAnkle', 'leftToeBall',
      'leftToe1', 'leftToe2', 'leftToe3',
    ],
  },
  right_leg: {
    label: '右腿链',
    joints: [
      'rightLeg', 'rightShin', 'rightKneeTwist',
      'rightAnkle', 'rightToeBall',
      'rightToe1', 'rightToe2', 'rightToe3',
    ],
  },
});

/**
 * 扩展关节表（服装/道具）
 *
 * 与 JOINTS 同结构，但 jointType 为 'garment' 或 'prop'。
 * 这些关节是身体关节的子节点，不是主骨架的一部分。
 *
 * 字段：
 *   id          关节唯一标识
 *   pivot       THREE.Group 在角色实例上的属性名
 *   side        L / R / C
 *   jointType   'garment'（服装）/ 'prop'（道具）
 *   parentJoint 父身体关节的 id（决定挂在哪条身体链下）
 *   description  中文说明
 */
export const EXTRA_JOINTS = Object.freeze([
  // ===== 服装类 =====
  {
    id: 'chestArmor',
    pivot: 'chestArmorPivot',
    side: 'C',
    jointType: 'garment',
    parentJoint: 'body',
    description: '胸甲',
  },
  {
    id: 'belt',
    pivot: 'beltPivot',
    side: 'C',
    jointType: 'garment',
    parentJoint: 'waist',
    description: '腰带',
  },
  {
    id: 'leftSleeve',
    pivot: 'leftSleevePivot',
    side: 'L',
    jointType: 'garment',
    parentJoint: 'leftShoulder',
    description: '左袖',
  },
  {
    id: 'rightSleeve',
    pivot: 'rightSleevePivot',
    side: 'R',
    jointType: 'garment',
    parentJoint: 'rightShoulder',
    description: '右袖',
  },
  {
    id: 'skirtFront',
    pivot: 'skirtFrontPivot',
    side: 'C',
    jointType: 'garment',
    parentJoint: 'waist',
    description: '裙子前片',
  },
  {
    id: 'skirtBack',
    pivot: 'skirtBackPivot',
    side: 'C',
    jointType: 'garment',
    parentJoint: 'waist',
    description: '裙子后片',
  },
  {
    id: 'skirtLeft',
    pivot: 'skirtLeftPivot',
    side: 'L',
    jointType: 'garment',
    parentJoint: 'waist',
    description: '裙子左片',
  },
  {
    id: 'skirtRight',
    pivot: 'skirtRightPivot',
    side: 'R',
    jointType: 'garment',
    parentJoint: 'waist',
    description: '裙子右片',
  },
  {
    id: 'cape',
    pivot: 'capePivot',
    side: 'C',
    jointType: 'garment',
    parentJoint: 'neck',
    description: '披风',
  },

  // ===== 道具类 =====
  {
    id: 'leftProp',
    pivot: 'leftPropPivot',
    side: 'L',
    jointType: 'prop',
    parentJoint: 'leftWrist',
    description: '左手持物',
  },
  {
    id: 'rightProp',
    pivot: 'rightPropPivot',
    side: 'R',
    jointType: 'prop',
    parentJoint: 'rightWrist',
    description: '右手持物',
  },
]);

/**
 * 细分关节表（SUBDIVISION_JOINTS）v3 新增 / v4 补全手指中节
 *
 * 在 18 条身体关节完全不变的前提下，插入细分关节提升关节密度到 TailorRig 区间。
 * v4 在 v3 的 37 个基础上新增 10 个手指中节（每指根节↔尖节之间），合计 47 个；
 * 对应 Tip 的 parentJoint 由根节改为中节，形成 根→中→尖 三段链。
 * 字段：
 *   id          关节唯一标识
 *   pivot       THREE.Group 在角色实例上的属性名（id + "Pivot"）
 *   side        L / R / C
 *   jointType   'subdivision'
 *   parentJoint 父关节 id（挂在哪个现有身体关节或另一细分关节下）
 *   localOffset 相对父关节的局部偏移，单位为 s（s = 体素边长 0.3）
 *   description 中文说明
 *
 * 手性约定：left 侧 X 偏移为正，right 侧为负（镜像对称）。
 */
export const SUBDIVISION_JOINTS = Object.freeze([
  // ===== 脊柱 / 头颈细分（side=C）=====
  {
    id: 'abdomen',
    pivot: 'abdomenPivot',
    side: 'C',
    jointType: 'subdivision',
    parentJoint: 'waist',
    localOffset: { x: 0, y: 0.5, z: 0 },
    description: '下腹（waist 与 body 之间）',
  },
  {
    id: 'upperChest',
    pivot: 'upperChestPivot',
    side: 'C',
    jointType: 'subdivision',
    parentJoint: 'body',
    localOffset: { x: 0, y: 1.0, z: 0 },
    description: '上胸（body 与 neck 之间）',
  },
  {
    id: 'jaw',
    pivot: 'jawPivot',
    side: 'C',
    jointType: 'subdivision',
    parentJoint: 'head',
    localOffset: { x: 0, y: -0.1, z: 0.15 },
    description: '下巴 / 下颌',
  },

  // ===== 左臂细分（dir=+1，X 正方向）=====
  {
    id: 'leftElbowTwist',
    pivot: 'leftElbowTwistPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftForearm',
    localOffset: { x: 0, y: -0.55, z: 0 },
    description: '左肘旋',
  },
  {
    id: 'leftWristTwist',
    pivot: 'leftWristTwistPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftWrist',
    localOffset: { x: 0, y: -0.15, z: 0 },
    description: '左腕旋',
  },
  {
    id: 'leftThumb',
    pivot: 'leftThumbPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftWrist',
    localOffset: { x: -0.15, y: 0, z: 0.25 },
    description: '左拇指根节',
  },
  {
    id: 'leftIndex',
    pivot: 'leftIndexPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftWrist',
    localOffset: { x: -0.07, y: 0, z: 0.3 },
    description: '左食指根节',
  },
  {
    id: 'leftMiddle',
    pivot: 'leftMiddlePivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftWrist',
    localOffset: { x: 0, y: 0, z: 0.32 },
    description: '左中指根节',
  },
  {
    id: 'leftRing',
    pivot: 'leftRingPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftWrist',
    localOffset: { x: 0.07, y: 0, z: 0.3 },
    description: '左无名指根节',
  },
  {
    id: 'leftPinky',
    pivot: 'leftPinkyPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftWrist',
    localOffset: { x: 0.14, y: 0, z: 0.25 },
    description: '左小指根节',
  },
  // v4 新增：左手中节（根节→中节→尖节，沿 +Z 约半指长）
  {
    id: 'leftThumbMid',
    pivot: 'leftThumbMidPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftThumb',
    localOffset: { x: 0, y: 0, z: 0.12 },
    description: '左拇指中节',
  },
  {
    id: 'leftIndexMid',
    pivot: 'leftIndexMidPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftIndex',
    localOffset: { x: 0, y: 0, z: 0.14 },
    description: '左食指中节',
  },
  {
    id: 'leftMiddleMid',
    pivot: 'leftMiddleMidPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftMiddle',
    localOffset: { x: 0, y: 0, z: 0.15 },
    description: '左中指中节',
  },
  {
    id: 'leftRingMid',
    pivot: 'leftRingMidPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftRing',
    localOffset: { x: 0, y: 0, z: 0.14 },
    description: '左无名指中节',
  },
  {
    id: 'leftPinkyMid',
    pivot: 'leftPinkyMidPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftPinky',
    localOffset: { x: 0, y: 0, z: 0.11 },
    description: '左小指中节',
  },
  {
    id: 'leftThumbTip',
    pivot: 'leftThumbTipPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftThumbMid',
    localOffset: { x: 0, y: 0, z: 0.2 },
    description: '左拇指尖',
  },
  {
    id: 'leftIndexTip',
    pivot: 'leftIndexTipPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftIndexMid',
    localOffset: { x: 0, y: 0, z: 0.2 },
    description: '左食指尖',
  },
  {
    id: 'leftMiddleTip',
    pivot: 'leftMiddleTipPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftMiddleMid',
    localOffset: { x: 0, y: 0, z: 0.22 },
    description: '左中指尖',
  },
  {
    id: 'leftRingTip',
    pivot: 'leftRingTipPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftRingMid',
    localOffset: { x: 0, y: 0, z: 0.2 },
    description: '左无名指尖',
  },
  {
    id: 'leftPinkyTip',
    pivot: 'leftPinkyTipPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftPinkyMid',
    localOffset: { x: 0, y: 0, z: 0.16 },
    description: '左小指尖',
  },

  // ===== 右臂细分（dir=-1，X 负方向镜像）=====
  {
    id: 'rightElbowTwist',
    pivot: 'rightElbowTwistPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightForearm',
    localOffset: { x: 0, y: -0.55, z: 0 },
    description: '右肘旋',
  },
  {
    id: 'rightWristTwist',
    pivot: 'rightWristTwistPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightWrist',
    localOffset: { x: 0, y: -0.15, z: 0 },
    description: '右腕旋',
  },
  {
    id: 'rightThumb',
    pivot: 'rightThumbPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightWrist',
    localOffset: { x: 0.15, y: 0, z: 0.25 },
    description: '右拇指根节',
  },
  {
    id: 'rightIndex',
    pivot: 'rightIndexPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightWrist',
    localOffset: { x: 0.07, y: 0, z: 0.3 },
    description: '右食指根节',
  },
  {
    id: 'rightMiddle',
    pivot: 'rightMiddlePivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightWrist',
    localOffset: { x: 0, y: 0, z: 0.32 },
    description: '右中指根节',
  },
  {
    id: 'rightRing',
    pivot: 'rightRingPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightWrist',
    localOffset: { x: -0.07, y: 0, z: 0.3 },
    description: '右无名指根节',
  },
  {
    id: 'rightPinky',
    pivot: 'rightPinkyPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightWrist',
    localOffset: { x: -0.14, y: 0, z: 0.25 },
    description: '右小指根节',
  },
  // v4 新增：右手中节（镜像左手）
  {
    id: 'rightThumbMid',
    pivot: 'rightThumbMidPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightThumb',
    localOffset: { x: 0, y: 0, z: 0.12 },
    description: '右拇指中节',
  },
  {
    id: 'rightIndexMid',
    pivot: 'rightIndexMidPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightIndex',
    localOffset: { x: 0, y: 0, z: 0.14 },
    description: '右食指中节',
  },
  {
    id: 'rightMiddleMid',
    pivot: 'rightMiddleMidPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightMiddle',
    localOffset: { x: 0, y: 0, z: 0.15 },
    description: '右中指中节',
  },
  {
    id: 'rightRingMid',
    pivot: 'rightRingMidPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightRing',
    localOffset: { x: 0, y: 0, z: 0.14 },
    description: '右无名指中节',
  },
  {
    id: 'rightPinkyMid',
    pivot: 'rightPinkyMidPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightPinky',
    localOffset: { x: 0, y: 0, z: 0.11 },
    description: '右小指中节',
  },
  {
    id: 'rightThumbTip',
    pivot: 'rightThumbTipPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightThumbMid',
    localOffset: { x: 0, y: 0, z: 0.2 },
    description: '右拇指尖',
  },
  {
    id: 'rightIndexTip',
    pivot: 'rightIndexTipPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightIndexMid',
    localOffset: { x: 0, y: 0, z: 0.2 },
    description: '右食指尖',
  },
  {
    id: 'rightMiddleTip',
    pivot: 'rightMiddleTipPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightMiddleMid',
    localOffset: { x: 0, y: 0, z: 0.22 },
    description: '右中指尖',
  },
  {
    id: 'rightRingTip',
    pivot: 'rightRingTipPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightRingMid',
    localOffset: { x: 0, y: 0, z: 0.2 },
    description: '右无名指尖',
  },
  {
    id: 'rightPinkyTip',
    pivot: 'rightPinkyTipPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightPinkyMid',
    localOffset: { x: 0, y: 0, z: 0.16 },
    description: '右小指尖',
  },

  // ===== 左腿细分（dir=+1）=====
  {
    id: 'leftKneeTwist',
    pivot: 'leftKneeTwistPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftShin',
    localOffset: { x: 0, y: -0.65, z: 0 },
    description: '左膝旋',
  },
  {
    id: 'leftToeBall',
    pivot: 'leftToeBallPivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftAnkle',
    localOffset: { x: 0, y: 0, z: 0.2 },
    description: '左跖球',
  },
  {
    id: 'leftToe1',
    pivot: 'leftToe1Pivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftToeBall',
    localOffset: { x: -0.08, y: 0, z: 0.15 },
    description: '左大趾',
  },
  {
    id: 'leftToe2',
    pivot: 'leftToe2Pivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftToeBall',
    localOffset: { x: 0, y: 0, z: 0.18 },
    description: '左中趾',
  },
  {
    id: 'leftToe3',
    pivot: 'leftToe3Pivot',
    side: 'L',
    jointType: 'subdivision',
    parentJoint: 'leftToeBall',
    localOffset: { x: 0.08, y: 0, z: 0.15 },
    description: '左小趾',
  },

  // ===== 右腿细分（dir=-1，X 负方向镜像）=====
  {
    id: 'rightKneeTwist',
    pivot: 'rightKneeTwistPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightShin',
    localOffset: { x: 0, y: -0.65, z: 0 },
    description: '右膝旋',
  },
  {
    id: 'rightToeBall',
    pivot: 'rightToeBallPivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightAnkle',
    localOffset: { x: 0, y: 0, z: 0.2 },
    description: '右跖球',
  },
  {
    id: 'rightToe1',
    pivot: 'rightToe1Pivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightToeBall',
    localOffset: { x: 0.08, y: 0, z: 0.15 },
    description: '右大趾',
  },
  {
    id: 'rightToe2',
    pivot: 'rightToe2Pivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightToeBall',
    localOffset: { x: 0, y: 0, z: 0.18 },
    description: '右中趾',
  },
  {
    id: 'rightToe3',
    pivot: 'rightToe3Pivot',
    side: 'R',
    jointType: 'subdivision',
    parentJoint: 'rightToeBall',
    localOffset: { x: -0.08, y: 0, z: 0.15 },
    description: '右小趾',
  },
]);

/** 所有关节 id（身体 18 + 细分 47 + 扩展 11 = 76）。 */
export const ALL_JOINT_IDS = Object.freeze([
  ...JOINT_IDS,
  ...SUBDIVISION_JOINTS.map(j => j.id),
  ...EXTRA_JOINTS.map(j => j.id),
]);

/** 所有 pivot 属性名（身体 18 + 细分 47 + 扩展 11 = 76）。 */
export const ALL_JOINT_PIVOT_NAMES = Object.freeze([
  ...JOINT_PIVOT_NAMES,
  ...SUBDIVISION_JOINTS.map(j => j.pivot),
  ...EXTRA_JOINTS.map(j => j.pivot),
]);

/**
 * 按 jointType 筛选关节
 * @param {'body'|'subdivision'|'garment'|'prop'} type
 * @returns {Array} 匹配的关节条目数组
 */
export function getJointsByType(type) {
  return [...JOINTS, ...SUBDIVISION_JOINTS, ...EXTRA_JOINTS].filter(j => j.jointType === type);
}

/**
 * 按父关节查找子扩展关节
 * @param {string} parentJointId 父身体关节 id
 * @returns {Array} 匹配的扩展关节条目数组
 */
export function getChildJoints(parentJointId) {
  return EXTRA_JOINTS.filter(j => j.parentJoint === parentJointId);
}

/**
 * 关节 id → 所有关节的合并映射（身体 + 细分 + 扩展）
 */
export const ALL_POSE_JOINT_MAP = Object.freeze(
  Object.fromEntries([
    ...JOINTS.map(j => [j.id, j.pivot]),
    ...SUBDIVISION_JOINTS.map(j => [j.id, j.pivot]),
    ...EXTRA_JOINTS.map(j => [j.id, j.pivot]),
  ]),
);
