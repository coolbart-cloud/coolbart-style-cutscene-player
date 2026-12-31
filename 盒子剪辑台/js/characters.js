/**
 * characters.js — 木偶节段体素人偶（76 关节骨架 + 体素身体 + 11 服装/道具锚点）
 * 比例取向：偏向正常人类比例；骨骼/pivot 冻结，只换挂在 pivot 下的体块网格。
 *
 * 本批次说明（反思）：
 *   原项目 js/characters.js（122KB）是 20+ 关节旧骨架系统，深度依赖旧 skeleton-manifest
 *   （POSE_JOINT_MAP）、animation-engine、actions/action-registry、voxel.js 区块引擎，
 *   与 v4 76 关节 / 新绑定管线不兼容。这里以 prototype.html 的 VoxelCharacter 为唯一
 *   事实来源抽离为 ES 模块：18 身体 pivot 手工层级 + 47 细分 + 11 锚点，逐字保留几何。
 *
 * 导出：class VoxelCharacter
 */
import * as THREE from 'three';
import { JOINTS, SUBDIVISION_JOINTS, EXTRA_JOINTS, POSE_JOINT_MAP, ALL_POSE_JOINT_MAP, JOINT_PIVOT_NAMES } from './skeleton-manifest.js?v=202612292140';
import { VOXEL_SIZE as s, PALETTE as C, makeVoxelBox, makeVoxelTaper, makeVoxelLoft, makeVoxelPrism, makeVoxelJoint, makeVoxelPlane, isSolid, isPassable, findPath } from './voxel.js?v=202612292140';
// v4 动作运行时：兼容层 CharacterManager 的旧动作接口转发到 enterAction/tickAction/stopAction。
// 依赖方向 characters.js → action-runtime → action-registry → 动作文件，无反向回环。
import {
  enterAction, stopAction, tickAction, seekActionClock, startLocomotion, stopLocomotion,
} from './actions/action-runtime.js?v=202612292140';
import { addRootOffset, resolveRootWriteBase } from './root-motion.mjs?v=202612292140';
// 【第 14 轮 W-13】通用次级运动层 + 微动作层。挂成角色的 `_secondaryMotion` / `_microMotion`
// 两个真对象：cinematic.js:1646-1647 早就在调它们的 setStrength(action.intensity)，
// v4 此前没有对象 ⇒ 两行恒假（不报错、静默失效）。对象由本层提供，接线不新增调用点。
// 这两个对象**每帧真的在写关节**（action-runtime.tickAction 顶部 undo、尾部 tick），不是空壳。
import { SecondaryMotion, MicroMotion } from './secondary-motion.js?v=202612292140';
// 第107轮：手部两态表（拳形/展开 + 道具握持变换），纯叶子模块。
import { handJointPose, HAND_PROP_GRIP, HAND_FINGER_SIZES, HAND_FINGER_PARTS } from './hand-pose.js?v=202612292140';

// 服装/道具锚点的局部摆放（单位 s）。与 prototype 逐字一致。
const ANCHOR_OFFSETS = {
  chestArmor:   { x: 0,    y: 1.4,  z: 0 },
  belt:         { x: 0,    y: 0.45, z: 0 },
  leftSleeve:   { x: 0,    y: -0.1, z: 0 },
  rightSleeve:  { x: 0,    y: -0.1, z: 0 },
  skirtFront:   { x: 0,    y: -0.15,z: 0.40 },
  skirtBack:    { x: 0,    y: -0.15,z: -0.40 },
  skirtLeft:    { x: 0.65, y: -0.15,z: 0 },
  skirtRight:   { x: -0.65,y: -0.15,z: 0 },
  cape:         { x: 0,    y: 0.0,  z: -0.55 },
  leftProp:     { x: 0,    y: -0.35,z: 0.2 },
  rightProp:    { x: 0,    y: -0.35,z: 0.2 },
};

/**
 * 18 核心身体 pivot 名（动作只允许写这一组；细分 47 与服装/道具锚点不被动作写入）。
 * 真值源 = skeleton-manifest.JOINT_PIVOT_NAMES（18 条冻结链），这里保留同名别名供本文件使用。
 */
const ACTION_CORE_PIVOTS = JOINT_PIVOT_NAMES;

// 上半身链（颈/头 + 双臂链）与下半身链（髋/腰 + 双腿链）按 manifest JOINTS 派生，
// 不维护第二份 pivot 字面量清单；关节增删只改 skeleton-manifest.js。
const _ARM_JOINT_IDS = new Set(
  JOINTS.filter(j => j.side !== 'C' && /Shoulder|Arm|Forearm|Wrist/.test(j.id)).map(j => j.id),
);
const _LEG_JOINT_IDS = new Set(
  JOINTS.filter(j => j.side !== 'C' && /Leg|Shin|Ankle/.test(j.id)).map(j => j.id),
);

/**
 * 叠加层（social/emotion 上半身动作）有权覆盖的核心 pivot：颈/头 + 双臂链。
 * 髋部（waist/body）与双腿链归属基础层，叠加层不覆盖下肢/髋部。
 */
const UPPER_BODY_PIVOTS = Object.freeze(
  JOINTS.filter(j => ['neck', 'head'].includes(j.id) || _ARM_JOINT_IDS.has(j.id)).map(j => j.pivot),
);

/**
 * 基础层专属核心 pivot：髋部 + 双腿链。叠加层分发后从基础快照整体恢复，
 * 保证叠加上半身动作不会把走路/跑步的下肢摆动清零。
 */
const LOWER_BODY_PIVOTS = Object.freeze(
  JOINTS.filter(j => ['waist', 'body'].includes(j.id) || _LEG_JOINT_IDS.has(j.id)).map(j => j.pivot),
);

export { ACTION_CORE_PIVOTS, UPPER_BODY_PIVOTS, LOWER_BODY_PIVOTS };

/**
 * 旧宏语言地面基准 Y（旧平坦草原表面=15）。v4 贴地高度由世界地表驱动，
 * 旧绝对 Y=15 不直接沿用；命中该基准（含 undefined/null）一律 remap 到当前 x/z 地表。
 */
export const LEGACY_GROUND_Y = 15;
export function isLegacyGroundY(y) {
  return y === undefined || y === null || Math.abs(y - LEGACY_GROUND_Y) <= 0.5;
}

/** C2 脱困阈值：连续多少帧前向推进不足才判定卡住（帧，按 ~60fps 折算）。 */
const _STUCK_FRAMES = 8;
/** 侧移持续多少帧仍未接近目标 → 升级 BFS 重寻路（不要求单帧两侧同时贴墙）。 */
const _STUCK_RETRY_FRAMES = 22;

export class VoxelCharacter {
  /**
   * @param {THREE.Object3D} parent  场景或分组（构建完会把 group 挂上去）
   */
  constructor(parent) {
    this.group = new THREE.Group();
    this._buildSkeleton();
    this._buildBodyVoxels();
    this._buildGarments();
    parent.add(this.group);
    this._initActionCtx();
  }

  /**
   * 动作运行时上下文初始化（B2 批次）。
   * 角色实例同时充当动作 update(ctx) 的 ctx：动作只读 18 核心 pivot 并回写其姿态，
   * 这里补齐动作文件读取的时间进度、缓动、脚步下沉、位移追踪与混合空间占位字段。
   * 完整状态机/位移寻路/2D 混合空间收口属 C1，本方法只铺最小可跑口径。
   */
  _initActionCtx() {
    // 动作状态与时间进度
    this.state = 'idle';
    this.prevState = 'idle';
    this._time = 0;
    this._s = s;                       // 体素边长（动作脚位/下沉量按 _s 缩放）
    this._currentEasing = 'easeInOutSine';
    this._footSink = 0;
    this.groundY = 0;                   // 站立地表高度；有世界时由 refreshGround() 按当前格顶面取
    this.world = null;                  // 体素世界引用（C2）；null = 平地基准 Y=0

    // 循环移动动作相位
    this.walkPhase = 0;
    this.walkSpeed = 4;
    // 第43轮 步态轴：'male' | 'female'。缺省 male（方头/男素体）；女素体落位时
    //   由剪辑台 attachBody 写 'female'（工单-第43轮 D3：从素体推导，不新增 UI，
    //   不进宏）。只影响 walkAlong/runAlong 挑哪套步态模块，不影响速度与判定。
    this.gait = 'male';

    // 通用一次性动作计时（泛化分发组 39 个动作读 actElapsed/actDuration）
    this.actDuration = 0;
    this.actElapsed = 0;

    // 位移追踪：起点/总长/已走长度；逐帧位移由运行时按朝向+速度驱动（C1）
    this._moveTotalLen = 0;
    this._moveWalkedLen = 0;
    this._moveVariant = null;
    this._w72x0 = 0;
    this._w72z0 = 0;

    // C1 动作状态机：基础层（locomotion/pose/combat 全身）+ 叠加层（social/emotion 上半身）
    // base: 当前基础动作 id；overlay: 当前叠加动作 id（null = 无叠加）；
    // overlayWeight: 叠加层淡入权重 0~1；transition: 基础动作切换的旧姿态快照过渡。
    this._sm = {
      base: 'idle',
      overlay: null,
      overlayWeight: 0,
      transition: null,
      baseUpper: null,
      overlayExiting: null,   // 叠层出场淡出中 { weight, t, duration }；权重归零后再干净还原基础层
      overlayFadeDuration: null, // 本次叠层的淡入/淡出时长（第 13 轮：blend= 生效通道；null = 用 _overlayBlendDuration）
    };
    this._blendDuration = 0.25;        // 基础动作切换过渡时长（秒，帧级插值）
    this._overlayBlendDuration = 0.2;  // 叠加层淡入时长（秒）
    // 【第 13 轮 W-12】本次动作事件的一次性过渡时长覆盖（宏 blend= 的目标位）。
    // 语义：由 cinematic 的 applyActionBlend 写入，动作入口 takeBlendOverride 取一次即清。
    // 为什么不在构造后常驻：见 transition-config.js 的 applyActionBlend 注释——
    // 常驻会让后续没写 blend 的动作继承上一次的手动值，状态对查表永远读不到。
    this._blendOverride = null;

    // C1 位移与朝向（朝向阻尼；C2 起水平碰撞/台阶爬升/地表高度追踪接世界，见 moveWithCollision/refreshGround）
    this.facingAngle = 0;
    this._locomotion = {
      moving: false,
      heading: 0,          // 移动目标朝向（弧度，atan2(x, z) 口径）
      targetHeading: 0,
      speed: 0,            // 当前水平位移速度（m/s）
      walked: 0,           // 本次会话已走水平距离（m）
    };

    // C1 2D 混合空间记录：速度 × 转向两轴连续加权（idle/walk/run）；
    // turnNorm 为归一化转向（0 直行 ~ 1 急转），权重落这里供调试与观测。
    this._locomotionBlend = { speedNorm: 0, turn: 0, turnNorm: 0, weights: { idle: 1, walk: 0, run: 0 } };

    // 混合空间占位对象：记录激活态与混合值；完整权重驱动重算属 C1 blendspace
    this._combatBlendSpace = { active: false, blendValue: 0 };
    this._emotionBlendSpace = { active: false, blendValue: 0 };
    this._waveBlendSpace = { active: false, blendValue: 0 };

    // 第100轮 W1：坐/站过渡权重必须有初值——历史上只被 standing.js/sitting.js 读写、
    //   从未初始化，`stand` 一进入 `undefined - dt*4 = NaN` 即把全身关节打 NaN
    //   （137/150 网格 matrixWorld NaN，角色只剩 2 个方块）。0=站 1=坐。
    this.sitBlend = 0;
    this.isSitting = false;

    // 路径跟随（折线折点插值 + 终点回调）：bridge 驱动期间让位运行时直线位移。
    this.path = null;                 // THREE.Vector3[] 折点（仅 x/z 参与，y 走贴地）
    this.pathIndex = 0;
    this.moveSpeed = 0;
    this.moveCallback = null;
    this.isMoving = false;
    this._moveMode = 'loop';          // 'loop'（walk/run）｜'oneshot'（fly/leap/slide）
    this._moveVariant = null;
    this._moveAnimDuration = 1;
    this._moveStartFacing = null;
    this._moveEndFacing = null;
    this.__bridgeState = { move: false };

    // C2 贴墙脱困：连续 N 帧无推进时先侧移/转向，仍卡则对目标重算 BFS；
    // retried 防止同一段路径反复重寻；warnOnce 保证不可达只告警一次。
    this._stuck = { frames: 0, phase: 0, sidestep: 1, retried: false, warned: false };

    // 静态姿态定格（character_pose 事件）：poseMode 下跳过动作管线，关节级回写 18 核心 pivot。
    this.poseMode = false;
    this._staticJoints = null;
    this._poseTransition = null;

    // 手持物（左右手独立装备）；道具组随腕 pivot 摆动。
    this._handPropMeshes = { left: null, right: null };

    // 第107轮：手部两态动作通道（0=紧实捏合拳形 默认 · 1=自然展开）。
    //   每帧由 tickAction 清零 → 动作写 _handOpenCh.left/right → tickAction 末尾 _syncHandPose()。
    this._handOpenCh = { left: 0, right: 0 };

    // 【第 14 轮 W-13】次级运动 / 微动作通用层（每个角色一份，弹簧与噪声状态互不串味）。
    // 强度由 cinematic 的动作预处理按 action.intensity 写入；未写入时保持 1（旧版默认同值）。
    this._secondaryMotion = new SecondaryMotion();
    this._microMotion = new MicroMotion();

    // 记录 18 核心 pivot 的构造期静止位姿，供 _resetPose 复原（细分/服装锚点不参与）
    this._restPose = {};
    ACTION_CORE_PIVOTS.forEach(name => {
      const p = this[name];
      if (p) this._restPose[name] = { pos: p.position.clone(), rot: p.rotation.clone() };
    });
  }

  /* ============================================
     第107轮：手部两态驱动（默认「紧实捏合方块」↔ 动作展开）
     ============================================ */

  /** 把某只手的 15 个手指 pivot 按 openness（0=捏合拳形，1=自然展开）写成角度插值。 */
  _applyHandPose(side, openness) {
    const n = Number(openness);
    const t = Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
    const pose = handJointPose(side, t);
    for (const jointId of Object.keys(pose)) {
      const p = this[jointId + 'Pivot'];
      if (!p) continue;
      const r = pose[jointId];
      p.rotation.set(r.x, r.y, r.z);
    }
    if (!this._handOpenState) this._handOpenState = { left: 0, right: 0 };
    this._handOpenState[side] = t;
  }

  /**
   * 每帧同步手态：读动作通道 `_handOpenCh[side]`（0~1）。
   * 【有道具 / 无道具差别】该侧掌中握有道具（_handPropMeshes[side] 非空）时强制 0：
   *   握持手锁在拳形（握柄从四指中节与掌面之间穿过），动作的「展开」不作用于握持手；
   *   空手一侧才按通道值展开。值未变化不重写（30 个 pivot 零开销）。
   */
  _syncHandPose() {
    if (!this._handOpenState) this._handOpenState = { left: -1, right: -1 };
    const ch = this._handOpenCh || { left: 0, right: 0 };
    for (const side of ['left', 'right']) {
      const n = Number(ch[side]);
      let v = Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
      if (this._handPropMeshes && this._handPropMeshes[side]) v = 0;
      if (this._handOpenState[side] !== v) this._applyHandPose(side, v);
    }
  }

  // ===== 骨架：18 身体 pivot + 47 细分 + 11 服装/道具锚点 =====
  _buildSkeleton() {
    // 中轴链：waist → body → neck → head
    this.waistPivot = new THREE.Group();
    this.waistPivot.position.set(0, s * 2.9, 0);
    this.group.add(this.waistPivot);

    this.bodyPivot = new THREE.Group();
    this.bodyPivot.position.set(0, 0, 0);
    this.waistPivot.add(this.bodyPivot);

    this.neckPivot = new THREE.Group();
    this.neckPivot.position.set(0, s * 2.1, 0);
    this.bodyPivot.add(this.neckPivot);

    this.headPivot = new THREE.Group();
    this.headPivot.position.set(0, s * 0.3, 0);
    this.neckPivot.add(this.headPivot);

    // 横向 X 派生系数（v4 几何，单位 s；left 正 / right 负，与 LEFT_X_SIGN 一致）。
    // 派生式：shoulderX = s * 1.05 * dir，hipX = s * 0.35 * dir（dir=+1 左 / -1 右）。
    // 门禁 P-chirality E7 静态解析这两个系数，与下方 pivot position 保持同一真值。
    const SHOULDER_X_K = 1.05;
    const HIP_X_K = 0.35;

    // 左臂链
    this.leftShoulderPivot = new THREE.Group();
    this.leftShoulderPivot.position.set(s * SHOULDER_X_K, s * 1.85, 0);
    this.bodyPivot.add(this.leftShoulderPivot);

    this.leftArmPivot = new THREE.Group();
    this.leftArmPivot.position.set(0, -s * 0.15, 0);
    this.leftShoulderPivot.add(this.leftArmPivot);

    this.leftForearmPivot = new THREE.Group();
    this.leftForearmPivot.position.set(0, -s * 1.1, 0);
    this.leftArmPivot.add(this.leftForearmPivot);

    this.leftWristPivot = new THREE.Group();
    this.leftWristPivot.position.set(0, -s * 1.0, 0);
    this.leftForearmPivot.add(this.leftWristPivot);

    // 右臂链（镜像）
    this.rightShoulderPivot = new THREE.Group();
    this.rightShoulderPivot.position.set(-s * SHOULDER_X_K, s * 1.85, 0);
    this.bodyPivot.add(this.rightShoulderPivot);

    this.rightArmPivot = new THREE.Group();
    this.rightArmPivot.position.set(0, -s * 0.15, 0);
    this.rightShoulderPivot.add(this.rightArmPivot);

    this.rightForearmPivot = new THREE.Group();
    this.rightForearmPivot.position.set(0, -s * 1.1, 0);
    this.rightArmPivot.add(this.rightForearmPivot);

    this.rightWristPivot = new THREE.Group();
    this.rightWristPivot.position.set(0, -s * 1.0, 0);
    this.rightForearmPivot.add(this.rightWristPivot);

    // 左腿链
    this.leftLegPivot = new THREE.Group();
    this.leftLegPivot.position.set(s * HIP_X_K, -s * 0.3, 0);
    this.waistPivot.add(this.leftLegPivot);

    this.leftShinPivot = new THREE.Group();
    this.leftShinPivot.position.set(0, -s * 1.3, 0);
    this.leftLegPivot.add(this.leftShinPivot);

    this.leftAnklePivot = new THREE.Group();
    this.leftAnklePivot.position.set(0, -s * 1.2, 0);
    this.leftShinPivot.add(this.leftAnklePivot);

    // 右腿链（镜像）
    this.rightLegPivot = new THREE.Group();
    this.rightLegPivot.position.set(-s * HIP_X_K, -s * 0.3, 0);
    this.waistPivot.add(this.rightLegPivot);

    this.rightShinPivot = new THREE.Group();
    this.rightShinPivot.position.set(0, -s * 1.3, 0);
    this.rightLegPivot.add(this.rightShinPivot);

    this.rightAnklePivot = new THREE.Group();
    this.rightAnklePivot.position.set(0, -s * 1.2, 0);
    this.rightShinPivot.add(this.rightAnklePivot);

    // v4 细分关节（47 个）：父先于子，localOffset 逐字使用
    const pivotById = {};
    JOINTS.forEach(j => { pivotById[j.id] = this[j.pivot]; });

    // 第11轮：手单元静态基准容器（普通 Group，非关节，不进 manifest / 关节计数）。
    // 腕局部 +Z 朝前、指根沿 +Z 排布。容器挂腕 pivot 下：动作写腕 rotation 不覆盖容器基准，
    // _resetPose 归零腕也不影响它。
    // 【第107轮】朝向从「只绕 X 俯仰 57.7°（掌心朝后下、拇指朝内、滚转差 90°）」改为
    //   「自然垂手」：臂链垂于体侧（臂局部 −Y 向下的静止位）时——
    //     左：指根 +Z → 下 −Y，拇指侧 −X → 前 +Z，掌心法线 −Y → 内 −X；
    //     右：镜像（拇指侧 +X → 前 +Z，掌心法线 −Y → 内 +X）。
    //   欧拉 XYZ 实测：左 (x=+90°, y=0, z=−90°)，右 (x=+90°, y=0, z=+90°)。
    //   左右不是同一欧拉角（有符号镜像），不能共用常量。
    const HAND_BASE_EULER = {
      left: new THREE.Euler(Math.PI / 2, 0, -Math.PI / 2, 'XYZ'),
      right: new THREE.Euler(Math.PI / 2, 0, Math.PI / 2, 'XYZ'),
    };
    this.leftHandBase = new THREE.Group();
    this.leftHandBase.rotation.copy(HAND_BASE_EULER.left);
    this.leftWristPivot.add(this.leftHandBase);
    this.rightHandBase = new THREE.Group();
    this.rightHandBase.rotation.copy(HAND_BASE_EULER.right);
    this.rightWristPivot.add(this.rightHandBase);
    // 接管 parentJoint = wrist 的细分关节（指根/腕旋）与道具锚点，使其随容器一起转。
    pivotById['leftWrist'] = this.leftHandBase;
    pivotById['rightWrist'] = this.rightHandBase;

    SUBDIVISION_JOINTS.forEach(sd => {
      const grp = new THREE.Group();
      grp.position.set(sd.localOffset.x * s, sd.localOffset.y * s, sd.localOffset.z * s);
      const parent = pivotById[sd.parentJoint];
      if (!parent) {
        console.warn('[characters] 细分关节找不到父节点:', sd.id, '→', sd.parentJoint);
        return;
      }
      parent.add(grp);
      this[sd.pivot] = grp;
      pivotById[sd.id] = grp;
    });
    this._pivotById = pivotById;

    // 服装/道具锚点（11 个）
    this.anchorPivots = {};
    this.anchorMarkers = [];
    EXTRA_JOINTS.forEach(ej => {
      const grp = new THREE.Group();
      const off = ANCHOR_OFFSETS[ej.id] || { x: 0, y: 0, z: 0 };
      grp.position.set(off.x * s, off.y * s, off.z * s);
      const parent = pivotById[ej.parentJoint];
      if (!parent) {
        console.warn('[characters] 锚点找不到父节点:', ej.id, '→', ej.parentJoint);
        return;
      }
      parent.add(grp);
      this[ej.pivot] = grp;
      pivotById[ej.id] = grp;

      const isProp = ej.jointType === 'prop';
      const markerColor = isProp ? 0xffaa00 : 0x00ffff;
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(0.035, 10, 8),
        new THREE.MeshBasicMaterial({ color: markerColor, transparent: true, opacity: 0.6, wireframe: true, depthTest: false }),
      );
      marker.renderOrder = 999;
      marker.visible = false;
      grp.add(marker);
      this.anchorMarkers.push(marker);

      this.anchorPivots[ej.id] = {
        id: ej.id, description: ej.description, type: ej.jointType,
        pivot: grp, marker, garmentMesh: null,
      };
    });

    // 细分关节可视化球（47 个，默认隐藏）
    this.subdivMarkers = [];
    SUBDIVISION_JOINTS.forEach(sd => {
      const p = this[sd.pivot];
      if (!p) return;
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.05, 8, 6),
        new THREE.MeshBasicMaterial({ color: 0xff66ff, transparent: true, opacity: 0.7, depthTest: false }),
      );
      dot.renderOrder = 998;
      dot.visible = false;
      p.add(dot);
      this.subdivMarkers.push(dot);
    });
  }

  // ===== 木偶节段体素身体（人类比例）=====
  _buildBodyVoxels() {
    // C3 皮肤分区登记表：partition → 体素 mesh 列表。
    // 分区口径对齐 CHARACTER_SKINS 字段：head/hair/torso/chest/shoulderPad/
    // upperArm/foreArm/hand/thigh/shin/boot；腰带/武器属服装锚点网格，在 _buildGarments 登记。
    this._skinParts = {};
    const tag = (mesh, part) => {
      if (!mesh) return mesh;
      mesh.userData.partition = part;
      mesh.userData.defaultColor = mesh.material.color.getHex();
      (this._skinParts[part] || (this._skinParts[part] = [])).push(mesh);
      return mesh;
    };

    // 躯干（贴身层）：三段截面 loft 塑胸廓/腰凹/胯宽——胸段肩胸最宽、中段胸前微隆，
    // 腰段中段内收最细，骨盆段中段胯部外扩。段长按相邻 pivot 间距端点对接（纵向骨架锁定，
    // 不动 pivot），只改截面与收分；分区着色口径不变。
    //   骨盆 2.555~3.125（waistPivot 2.900 / 大腿顶 2.555）
    //   腰   3.125~3.725（骨盆顶 3.125）
    //   胸   3.725~4.975（腰顶 3.725 / 下颌底 4.975，同时承担颈段）
    const pelvis = tag(makeVoxelLoft(1.04, 0.54, 1.10, 0.58, 1.06, 0.54, 0.57, C.PANTS, -0.06), 'thigh');
    this.waistPivot.add(pelvis);
    const waist = tag(makeVoxelLoft(1.04, 0.54, 0.98, 0.50, 1.04, 0.54, 0.60, C.SHIRT, 0.525), 'torso');
    this.bodyPivot.add(waist);
    // 第13轮：胸块改下宽上小梯形（顶窄底宽），收住肩胸外撑；段长/挂点/分区不动。
    // 截面 顶1.06/0.57 → 中1.09/0.58 → 底1.11/0.59，底宽顺接腰与骨盆、不外凸。
    const chest = tag(makeVoxelLoft(1.06, 0.57, 1.09, 0.58, 1.11, 0.59, 1.25, C.SHIRT, 1.45), 'chest');
    this.bodyPivot.add(chest);
    // 肩片：三角肌隆起盖肩外；第13轮随胸顶收窄缩宽内移（宽0.20、中心±0.67），保留肩峰不外挑。
    const shoulderPadL = tag(makeVoxelPrism(0.20, 0.50, 0.475, C.SHIRT, 1.8375, 0.67, 0), 'shoulderPad');
    this.bodyPivot.add(shoulderPadL);
    const shoulderPadR = tag(makeVoxelPrism(0.20, 0.50, 0.475, C.SHIRT, 1.8375, -0.67, 0), 'shoulderPad');
    this.bodyPivot.add(shoulderPadR);

    // 头部（人类比例：头宽由 1.10 收至 0.86，五官/发/耳随新轮廓内移；头身比下调）。
    // 第七轮口径：附件收进脸外轮廓（|X|≤半宽、|Z|≤半厚）；本轮半宽/半厚 = 0.43。
    // 脸用八角棱柱柔化颅面轮廓；下巴四棱台向下颌线内收。
    const face = tag(makeVoxelLoft(0.62, 0.70, 0.74, 0.80, 0.56, 0.66, 0.82, C.SKIN, 0.44), 'head');
    this.headPivot.add(face);
    const chin = tag(makeVoxelTaper(0.56, 0.66, 0.50, 0.58, 0.22, C.SKIN, -0.11, 0, 0), 'head');
    this.headPivot.add(chin);
    // 鼻/眼用独立分区名（不在 CHARACTER_SKINS 取值域内）⇒ 换肤时回退构造期默认色，仍保持固定色。
    const nose = tag(makeVoxelBox(0.14, 0.16, 0.08, 0xE0B890, 0, 0.08, 0.43), 'nose');
    this.headPivot.add(nose);
    // 双眼贴回脸面：脸中截面前沿 0.41，眼块 Z 0.385~0.435（嵌入少量、微凸）。
    const eyeL = tag(makeVoxelBox(0.14, 0.14, 0.05, C.EYE, -0.22, 0.16, 0.41), 'eye');
    const eyeR = tag(makeVoxelBox(0.14, 0.14, 0.05, C.EYE, 0.22, 0.16, 0.41), 'eye');
    this.headPivot.add(eyeL); this.headPivot.add(eyeR);
    // 耳贴脸侧：脸半宽 0.38，耳 X 0.375~0.425。
    const earL = tag(makeVoxelBox(0.05, 0.20, 0.20, C.SKIN, -0.40, 0.12, 0), 'head');
    const earR = tag(makeVoxelBox(0.05, 0.20, 0.20, C.SKIN, 0.40, 0.12, 0), 'head');
    this.headPivot.add(earL); this.headPivot.add(earR);
    // 发壳：顶盖盖颅顶与颞上；后枕块包后脑；两侧鬓发下延贴脸侧。前脸 +Z 在眉以下留空给五官。
    const hair = tag(makeVoxelPrism(0.76, 0.82, 0.42, C.HAIR, 0.65), 'hair');
    this.headPivot.add(hair);
    const hairBack = tag(makeVoxelBox(0.68, 0.72, 0.18, C.HAIR, 0, 0.42, -0.35), 'hair');
    this.headPivot.add(hairBack);
    const sideburnL = tag(makeVoxelBox(0.05, 0.38, 0.66, C.HAIR, 0.39, 0.27, 0), 'hair');
    this.headPivot.add(sideburnL);
    const sideburnR = tag(makeVoxelBox(0.05, 0.38, 0.66, C.HAIR, -0.39, 0.27, 0), 'hair');
    this.headPivot.add(sideburnR);

    // 左臂（木偶节段：上臂近肩粗、中段肌肉隆起、向肘渐细；前臂屈肌中段微隆、向腕收窄；
    // 肘/腕用八面体球节填缝过渡）。段长按相邻 pivot 间距对接，不动 pivot。
    this.voxelArmMeshes = [];
    const shoulderL = tag(makeVoxelBox(0.44, 0.41, 0.44, C.SHIRT, 0, -0.045, 0), 'upperArm');
    this.leftShoulderPivot.add(shoulderL);
    const upperArmL = tag(makeVoxelLoft(0.44, 0.44, 0.43, 0.43, 0.36, 0.36, 0.9, C.SHIRT, -0.55), 'upperArm');
    this.leftArmPivot.add(upperArmL);
    const elbowJointL = tag(makeVoxelJoint(0.19, C.SHIRT, 0, 0.0125, 0), 'foreArm');
    this.leftForearmPivot.add(elbowJointL);
    const foreArmL = tag(makeVoxelLoft(0.37, 0.37, 0.36, 0.36, 0.30, 0.30, 0.85, C.SHIRT, -0.5), 'foreArm');
    this.leftForearmPivot.add(foreArmL);
    const wristJointL = tag(makeVoxelJoint(0.16, C.SHIRT, 0, 0.0375, 0), 'hand');
    this.leftWristPivot.add(wristJointL);
    // 第11轮：掌由近正方体压成扁板（宽 X0.32 / 深 Z0.26 / 厚 Y0.11，中心 z0.13 盖到指根），
    // 挂 handBase 随单元一起转；腕关节过渡块 wristJointL 留在腕 pivot 上不跟手转。
    const handL = tag(makeVoxelPrism(0.36, 0.27, 0.14, C.HAND_L, 0, 0, 0.135), 'hand');
    this.leftHandBase.add(handL);
    // 拇指对掌垫（大鱼际隆起）：左手拇指在 X 负侧；第107轮改到掌心侧（−Y）
    // 贴掌根、沿 Z 从腕侧托到拇指根，给「横过掌前」的拇指一个自然的掌内隆起。
    const thumbPadL = tag(makeVoxelBox(0.11, 0.10, 0.17, C.HAND_L, -0.135, -0.10, 0.155), 'hand');
    this.leftHandBase.add(thumbPadL);
    this.voxelArmMeshes.push(shoulderL, upperArmL, elbowJointL, foreArmL, wristJointL, handL, thumbPadL);

    // 右臂（镜像，手涂蓝色）
    const shoulderR = tag(makeVoxelBox(0.44, 0.41, 0.44, C.SHIRT, 0, -0.045, 0), 'upperArm');
    this.rightShoulderPivot.add(shoulderR);
    const upperArmR = tag(makeVoxelLoft(0.44, 0.44, 0.43, 0.43, 0.36, 0.36, 0.9, C.SHIRT, -0.55), 'upperArm');
    this.rightArmPivot.add(upperArmR);
    const elbowJointR = tag(makeVoxelJoint(0.19, C.SHIRT, 0, 0.0125, 0), 'foreArm');
    this.rightForearmPivot.add(elbowJointR);
    const foreArmR = tag(makeVoxelLoft(0.37, 0.37, 0.36, 0.36, 0.30, 0.30, 0.85, C.SHIRT, -0.5), 'foreArm');
    this.rightForearmPivot.add(foreArmR);
    const wristJointR = tag(makeVoxelJoint(0.16, C.SHIRT, 0, 0.0375, 0), 'hand');
    this.rightWristPivot.add(wristJointR);
    const handR = tag(makeVoxelPrism(0.36, 0.27, 0.14, C.HAND_R, 0, 0, 0.135), 'hand');
    this.rightHandBase.add(handR);
    // 拇指对掌垫：右手拇指在 X 正侧，镜像左手（掌心侧 −Y）。
    const thumbPadR = tag(makeVoxelBox(0.11, 0.10, 0.17, C.HAND_R, 0.135, -0.10, 0.155), 'hand');
    this.rightHandBase.add(thumbPadR);
    this.voxelArmMeshes.push(shoulderR, upperArmR, elbowJointR, foreArmR, wristJointR, handR, thumbPadR);

    // 左腿（木偶节段：大腿根最粗、中段股肌隆起、向膝渐细；小腿腓肠肌上段隆起、向踝收窄；
    // 膝关节八面体球节过渡）。段长按 pivot 间距对接，不动 pivot。
    this.voxelLegMeshes = [];
    const thighTopL = tag(makeVoxelLoft(0.52, 0.50, 0.48, 0.46, 0.40, 0.38, 1.45, C.PANTS, -0.77), 'thigh');
    this.leftLegPivot.add(thighTopL);
    const kneeJointL = tag(makeVoxelJoint(0.21, C.PANTS, 0, 0, 0), 'shin');
    this.leftShinPivot.add(kneeJointL);
    const shinL = tag(makeVoxelLoft(0.42, 0.40, 0.40, 0.38, 0.34, 0.32, 0.95, C.PANTS, -0.52), 'shin');
    this.leftShinPivot.add(shinL);
    const ankleJointL = tag(makeVoxelBox(0.38, 0.195, 0.38, C.BOOT, 0, 0.1075, 0), 'boot');
    this.leftAnklePivot.add(ankleJointL);
    const footL = tag(makeVoxelBox(0.48, 0.32, 0.58, C.BOOT, 0, -0.15, 0.12), 'boot');
    this.leftAnklePivot.add(footL);

    // 右腿（镜像）
    const thighTopR = tag(makeVoxelLoft(0.52, 0.50, 0.48, 0.46, 0.40, 0.38, 1.45, C.PANTS, -0.77), 'thigh');
    this.rightLegPivot.add(thighTopR);
    const kneeJointR = tag(makeVoxelJoint(0.21, C.PANTS, 0, 0, 0), 'shin');
    this.rightShinPivot.add(kneeJointR);
    const shinR = tag(makeVoxelLoft(0.42, 0.40, 0.40, 0.38, 0.34, 0.32, 0.95, C.PANTS, -0.52), 'shin');
    this.rightShinPivot.add(shinR);
    const ankleJointR = tag(makeVoxelBox(0.38, 0.195, 0.38, C.BOOT, 0, 0.1075, 0), 'boot');
    this.rightAnklePivot.add(ankleJointR);
    const footR = tag(makeVoxelBox(0.48, 0.32, 0.58, C.BOOT, 0, -0.15, 0.12), 'boot');
    this.rightAnklePivot.add(footR);
    this.voxelLegMeshes.push(thighTopL, kneeJointL, shinL, ankleJointL, thighTopR, kneeJointR, shinR, ankleJointR);

    // 细分关节可见体素（截面随主躯干收分，四周单边内缩 0.02 格留避让缝）：
    //   腹段/上腹段挂独立细分 pivot（Spine1/Spine2），动作期随脊柱独立旋转，
    //   若与主筒同截面会在侧面短暂共面/穿插；段长、pivot 挂点、分区着色一律不动。
    const abdomenBox = tag(makeVoxelTaper(0.96, 0.48, 0.96, 0.48, 0.3, C.SHIRT, 0), 'torso');
    this.abdomenPivot.add(abdomenBox);
    // 第13轮：上腹细分体素随胸块梯形收分（顶窄底宽），四周内缩避让主筒，避免脊柱转动帧共面/穿插。
    const upperChestBox = tag(makeVoxelTaper(1.02, 0.53, 1.06, 0.55, 0.35, C.SHIRT, 0), 'chest');
    this.upperChestPivot.add(upperChestBox);
    // 下颌（挂 jawPivot，该 pivot 本身在 z=0.15）⇒ 局部 z 必须取 −0.15 才能落回脸面半宽内，
    // 取 0 会整块前飘。截面四周内缩避让新脸底截面（0.64×0.72），避免侧面共面/下沿穿插闪面；段高、挂点不动。
    const jawBox = tag(makeVoxelTaper(0.52, 0.60, 0.46, 0.54, 0.20, C.SKIN, -0.05, 0, -0.15), 'head');
    this.jawPivot.add(jawBox);

    // 五指三段链（左手红、右手蓝；默认色按手性标记存底，换肤时按 hand 分区统一为肤色）
    const fingerTriples = [
      ['leftThumbPivot', 'leftThumbMidPivot', 'leftThumbTipPivot', C.HAND_L],
      ['leftIndexPivot', 'leftIndexMidPivot', 'leftIndexTipPivot', C.HAND_L],
      ['leftMiddlePivot', 'leftMiddleMidPivot', 'leftMiddleTipPivot', C.HAND_L],
      ['leftRingPivot', 'leftRingMidPivot', 'leftRingTipPivot', C.HAND_L],
      ['leftPinkyPivot', 'leftPinkyMidPivot', 'leftPinkyTipPivot', C.HAND_L],
      ['rightThumbPivot', 'rightThumbMidPivot', 'rightThumbTipPivot', C.HAND_R],
      ['rightIndexPivot', 'rightIndexMidPivot', 'rightIndexTipPivot', C.HAND_R],
      ['rightMiddlePivot', 'rightMiddleMidPivot', 'rightMiddleTipPivot', C.HAND_R],
      ['rightRingPivot', 'rightRingMidPivot', 'rightRingTipPivot', C.HAND_R],
      ['rightPinkyPivot', 'rightPinkyMidPivot', 'rightPinkyTipPivot', C.HAND_R],
    ];
    fingerTriples.forEach(([rootName, midName, tipName, color], i) => {
      // 指别基准（每组五指序：拇/食/中/无名/小）：中指最粗，食/无名次之，小指最短最细；
      // 三段（根/中/尖）截面逐级收窄到圆钝指尖。段数、pivot、每段独立旋转一处未动 ——
      // 单转任一根 root，仍只有该指的三块跟着走（颗粒度红线）。
      // 【第107轮】指宽按「指根中心距 0.07~0.08 格、留 0.009~0.017 指缝」重定：
      //   旧值根宽 0.11~0.15 使相邻指根重叠 45~50%（伸出也无缝、捏拢必穿插）。
      //   厚度同步压薄（Y 0.068 → 0.052，三段逐级收），捏合时指块不再鼓成团。
      // 【第108/109轮】指块尺寸改由 hand-pose.js 的 HAND_FINGER_SIZES 单一真值给出（美漫粗根收尖楔形，
      //   四指根宽 0.068~0.076、厚 0.104~0.112；拇指单独一列短粗：根长 0.18/中 0.24/尖 0.13）。
      const fingerKind = i % 5; // 0 拇 1 食 2 中 3 无名 4 小
      // 指段尺寸单一真值在 hand-pose.js（HAND_FINGER_SIZES）；此处只按 fingerKind 取用并建盒。
      for (let pi = 0; pi < 3; pi++) {
        const part = HAND_FINGER_PARTS[pi];
        const pvName = [rootName, midName, tipName][pi];
        const sz = HAND_FINGER_SIZES;
        const pick = (v) => Array.isArray(v) ? v[fingerKind] : v; // 第109轮：len/cz 可按指别给数组（拇指短粗），旧标量写法兼容
        this[pvName].add(tag(makeVoxelBox(sz.w[part][fingerKind], sz.h[part][fingerKind], pick(sz.len[part]), color, 0, 0, pick(sz.cz[part])), 'hand'));
      }
    });
    // 第107轮：手部两态初始化——构造期即落到默认「紧实捏合方块」手态（openness=0）。
    // 动作期由 action-runtime 每帧经 `_handOpenCh` 通道 + `_syncHandPose()` 驱动（0~1 插值）。
    this._handOpenCh = { left: 0, right: 0 };
    this._handOpenState = { left: -1, right: -1 };
    this._syncHandPose();

    // 脚趾：跖球 + 三趾（趾距 0.08，趾宽加到 0.13 后三趾相切连成整块；段数与 pivot 不动）
    ['left', 'right'].forEach(side => {
      this[`${side}ToeBallPivot`].add(tag(makeVoxelBox(0.44, 0.15, 0.20, C.BOOT, 0, 0, 0.11), 'boot'));
      [1, 2, 3].forEach(n => {
        this[`${side}Toe${n}Pivot`].add(tag(makeVoxelBox(0.13, 0.13, 0.15, C.BOOT, 0, 0, 0.06), 'boot'));
      });
    });

    // 阴影
    this.group.traverse(obj => { if (obj.isMesh) obj.castShadow = true; });

    // 穿盔甲时手指也一并隐藏。
    // 注意：只收体素方块（BoxGeometry），不要把细分关节的洋红标记球（SphereGeometry）
    // 卷进来——否则脱盔甲时 setVoxelLimbsVisible(true) 会把标记球错误点亮。
    fingerTriples.forEach(([rootName, midName, tipName]) => {
      [rootName, midName, tipName].forEach(pivotName => {
        const pivot = this[pivotName];
        if (pivot) pivot.children.forEach(ch => {
          if (ch.isMesh && ch.geometry.type === 'BoxGeometry') this.voxelArmMeshes.push(ch);
        });
      });
    });
  }

  // ===== 11 个服装/道具占位网格 =====
  _buildGarments() {
    const mkGarmentBox = (anchorId, w, h, d, color, x = 0, y = 0, z = 0, opts = {}) => {
      const anchor = this.anchorPivots[anchorId];
      if (!anchor) return null;
      let mesh;
      if (opts.plane) {
        mesh = makeVoxelPlane(w, h, color, opts);
      } else {
        mesh = makeVoxelBox(w, h, d, color, x, y, z);
      }
      mesh.position.set(x * s, y * s, z * s);
      if (opts.rotX) mesh.rotation.x = opts.rotX;
      anchor.pivot.add(mesh);
      anchor.garmentMesh = mesh;
      // C3：存构造期默认色，换肤复位时按底色调回；腰带/武器分区参与皮肤着色。
      mesh.userData.defaultColor = mesh.material.color.getHex();
      return mesh;
    };

    mkGarmentBox('chestArmor', 1.55, 0.9, 0.88, 0xC0392B);
    mkGarmentBox('belt', 1.3, 0.25, 0.78, 0x5D4037);
    mkGarmentBox('leftSleeve', 0.72, 0.75, 0.72, 0xC0392B, 0, -0.2, 0);
    mkGarmentBox('rightSleeve', 0.72, 0.75, 0.72, 0xC0392B, 0, -0.2, 0);
    mkGarmentBox('skirtFront',  1.45, 0.85, 0.08, 0x2E7D32, 0, -0.45, 0);
    mkGarmentBox('skirtBack',   1.45, 0.85, 0.08, 0x2E7D32, 0, -0.45, 0);
    mkGarmentBox('skirtLeft',   0.08, 0.85, 1.45, 0x2E7D32, 0, -0.45, 0);
    mkGarmentBox('skirtRight',  0.08, 0.85, 1.45, 0x2E7D32, 0, -0.45, 0);
    const capeMesh = mkGarmentBox('cape', 2.0, 3.0, 0.0, 0x742A2A, 0, -1.5, 0, {
      plane: true, doubleSide: true, opacity: 0.85, rotX: 0.15,
    });
    this.garmentMesh = capeMesh;
    mkGarmentBox('leftProp', 0.18, 0.18, 0.5, 0xFFC100);
    mkGarmentBox('rightProp', 0.18, 0.18, 0.5, 0xFFC100);

    // 穿真盔甲时这些占位方块服装隐藏（不含左右道具）
    const PLACEHOLDER_IDS = [
      'chestArmor', 'belt', 'leftSleeve', 'rightSleeve',
      'skirtFront', 'skirtBack', 'skirtLeft', 'skirtRight', 'cape',
    ];
    this.placeholderGarments = PLACEHOLDER_IDS
      .map(id => this.anchorPivots[id] && this.anchorPivots[id].garmentMesh)
      .filter(Boolean);
    this.placeholderForcedHidden = false;

    this.outfitState = 2;   // 0=全装 / 1=半装 / 2=无装（默认无装：内衬体素直接外露，便于核对几何）
    this.applyOutfit();
  }

  /** 换装三态。只改可见性，DOM 文案由 outfit-panel 负责。 */
  applyOutfit() {
    const halfOnly = new Set(['chestArmor', 'cape']);
    Object.values(this.anchorPivots).forEach(a => {
      if (!a.garmentMesh) return;
      if (this.outfitState === 0) a.garmentMesh.visible = true;
      else if (this.outfitState === 1) a.garmentMesh.visible = halfOnly.has(a.id);
      else a.garmentMesh.visible = false;
    });
    if (this.placeholderForcedHidden && this.placeholderGarments) {
      this.placeholderGarments.forEach(m => { m.visible = false; });
    }
    return ['全装', '半装', '无装'][this.outfitState];
  }

  /** 穿/脱真盔甲时联动体素手臂/腿 + 占位服装显隐。 */
  setVoxelLimbsVisible(v) {
    // 【素体三型】body 模式（男/女素体接管）下，体素四肢必须保持隐藏——
    //   否则盔甲/MC 壳的脱装路径会 setVoxelLimbsVisible(true) 把体素四肢
    //   重新点亮，插进男/女素体身体里。素体状态优先级高于服装显隐。
    const eff = this.__bodyHidden ? false : v;
    if (this.voxelArmMeshes) this.voxelArmMeshes.forEach(m => { m.visible = eff; });
    if (this.voxelLegMeshes) this.voxelLegMeshes.forEach(m => { m.visible = eff; });
  }

  /**
   * 【素体三型 · 第36轮】男/女素体模式的全量体素隐显。
   * 隐藏集合 = _skinParts 全部分区（头/发/脸/眼/鼻/躯干/胸/肩片/四肢/手/靴/趾）——
   * 这是体素素体的完整登记表（_buildBodyVoxels 的 tag() 逐一登记）；
   * 服装层（anchorPivots 的占位方块/garmentMesh）不在 _skinParts 里，不受影响。
   * v=true 恢复后由调用方按服装态补齐：armor wrapper 在场则 setVoxelLimbsVisible(false)。
   * 只切显隐，不改颜色、不碰 pivot 姿态、不动 76 关节与 _restPose。
   */
  setBodyVisible(v) {
    this.__bodyHidden = (v === false);
    if (!this._skinParts) return;
    Object.values(this._skinParts).forEach((list) => {
      list.forEach((m) => { m.visible = v; });
    });
    // 兜底：_skinParts 登记表若与实际体素网格有出入，臂/腿清单是第二重保险。
    // （正常构造下两者是子集关系，此处幂等。）
    if (v === false) {
      if (this.voxelArmMeshes) this.voxelArmMeshes.forEach(m => { m.visible = false; });
      if (this.voxelLegMeshes) this.voxelLegMeshes.forEach(m => { m.visible = false; });
    }
  }

  /**
   * MC 外壳模式下隐藏/恢复素体头面部分区（脸/下颌/耳/发/鬓/眼/鼻）。
   * MC 头壳替代整头；脱 MC 壳时恢复构造期可见态。只切显隐，不改颜色、不碰 pivot 姿态。
   * 分区口径与 _skinParts 登记表一致；eye/nose 不在皮肤取值域，回退构造期默认色。
   */
  setHeadPartsVisible(v) {
    if (!this._skinParts) return;
    // 【素体三型】body 模式接管时头面体素必须保持隐藏（同 setVoxelLimbsVisible 的守卫理由）：
    //   MC 壳 detach 会调 setHeadPartsVisible(true)，不能把男/女素体下的体素头点亮。
    const eff = this.__bodyHidden ? false : v;
    ['head', 'hair', 'eye', 'nose'].forEach((part) => {
      (this._skinParts[part] || []).forEach((m) => { m.visible = eff; });
    });
  }

  /**
   * 【第111轮 MC 服装】MC 外壳模式下统一隐藏/恢复整个体素素体。
   * 与 setVoxelLimbsVisible/setHeadPartsVisible 的区别：这里遍历 _skinParts 全部分区，
   * 覆盖躯干、手掌与 30 个指节、脚掌、脚趾等旧 MC 壳漏藏的网格；只切显隐，不改颜色/pivot。
   * 不写 __bodyHidden 标志：男/女 O 链身体的隐藏由 body 通道与 MC 模块各自负责，
   * 恢复时若 body 模式仍接管（__bodyHidden=true），体素必须保持隐藏。
   */
  setMcBaseHidden(hidden) {
    if (!this._skinParts) return;
    const eff = hidden ? false : (this.__bodyHidden ? false : true);
    Object.values(this._skinParts).forEach((list) => {
      (list || []).forEach((m) => { if (m && m.isMesh) m.visible = eff; });
    });
    // 第二重保险：臂/腿清单（手指盒在构建期被追加进 voxelArmMeshes）。
    if (this.voxelArmMeshes) this.voxelArmMeshes.forEach((m) => { m.visible = eff; });
    if (this.voxelLegMeshes) this.voxelLegMeshes.forEach((m) => { m.visible = eff; });
  }

  /* ============================================
     C3 皮肤分区着色
     - 取值域只从 CHARACTER_SKINS 读取，不在角色/组件里二次硬编码皮肤名；
     - 按分区重着色现有体素 mesh 的材质颜色；皮肤未覆盖的分区回退构造期默认色；
     - 只改材质颜色，不碰服装/盔甲显隐，不写任何 pivot 姿态；换装（盔甲显隐/三态）
       与换皮肤（分区配色）相互独立，动作播放不受影响。
     ============================================ */

  /** 服装锚点 id → 皮肤分区字段（武器护手暂无独立网格，不登记）。 */
  static GARMENT_SKIN_PARTS = Object.freeze({
    belt: 'belt',
    leftProp: 'weapon',
    rightProp: 'weapon',
  });

  /** 外挂盔甲 wrapper 的换肤字段：整件外衣复用胸甲(chest)配色；皮肤未覆盖时回退归一主色。 */
  static EXTERNAL_SKIN_PART = 'chest';

  /**
   * 切换皮肤分区配色。
   * @param {string|null} skinName CHARACTER_SKINS 键；传 null / 'default' / 未知值 → 恢复 PALETTE 基线
   * @returns {string} 当前皮肤显示名（基线为「默认配色」）
   */
  setSkin(skinName) {
    const skin = (skinName && CHARACTER_SKINS[skinName]) || null;
    // 【第111轮】skinName 保留原始 id（含皮肤库 manifest 中的新 id / 宏指定 id），
    //   不能因不在旧 CHARACTER_SKINS 六表里就置 null——MC 贴图通道要按它加载
    //   models/skins/<id>.png；旧纯色分区染色仍只在 skin 命中六表时取覆盖色，否则回退 defaultColor。
    this.skinName = skinName || null;

    // 身体体素分区
    Object.entries(this._skinParts || {}).forEach(([part, meshes]) => {
      meshes.forEach(mesh => {
        const color = (skin && skin[part] !== undefined) ? skin[part] : mesh.userData.defaultColor;
        mesh.material.color.setHex(color);
      });
    });

    // 服装锚点分区：腰带 / 左右武器
    Object.entries(this.anchorPivots || {}).forEach(([id, anchor]) => {
      const part = VoxelCharacter.GARMENT_SKIN_PARTS[id];
      const mesh = anchor.garmentMesh;
      if (!part || !mesh) return;
      const color = (skin && skin[part] !== undefined) ? skin[part] : mesh.userData.defaultColor;
      mesh.material.color.setHex(color);
    });

    // 外挂盔甲 wrapper 分区：glb 整件外衣复用胸甲(chest)配色；MC 外壳按各段 mcPart
    // （chest/upperArm/foreArm/thigh/shin）取对应皮肤分区。材质已过材质归一关卡通一纯色口径。
    if (this._externals) {
      const extPart = VoxelCharacter.EXTERNAL_SKIN_PART;
      this._externals.forEach((obj) => {
        if (!obj) return;
        // 【第111轮】MC 服装走 64×64 贴图换肤（异步按 id 加载），不参与纯色分区染色；
        //   applySkin 内部对缺图/未知 id 回退 MC_DEFAULT 纯色。
        if (obj.userData && obj.userData.mc && typeof obj.userData.applySkin === 'function') {
          obj.userData.applySkin(this.skinName || null);
          return;
        }
        // MC 外壳 mesh 挂在 pivot 子级、不在 wrapper 子树，走 mcMeshes 引用清单；
        // glb 盔甲 mesh 在 wrapper 子树，走 traverse。
        const list = (obj.userData.mcMeshes && obj.userData.mcMeshes.length)
          ? obj.userData.mcMeshes : null;
        const applyColor = (mesh) => {
          if (!mesh.isMesh) return;
          const pd = mesh.userData.partition;
          // 【第41轮】素体层（partition='body'、无 mcPart）：皮肤通道按素体分流——
          // 素体 GLB 无部位拆分，整体染服装主色 torso；未覆盖时回退构造期 defaultColor。
          // （第36轮素体特意改用 body 分区避开 chest 涂色，当时皮肤对素体整层无效；
          //  现在把 body 纳入染色域，主色口径取 torso，与 armor 层 chest 口径区分。）
          if (pd === 'body' && !mesh.userData.mcPart) {
            const color = (skin && skin.torso !== undefined) ? skin.torso : mesh.userData.defaultColor;
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            mats.forEach((m) => { if (m && m.color) m.color.setHex(color); });
            return;
          }
          if (pd !== 'armor') return;
          const part = mesh.userData.mcPart || extPart;
          const color = (skin && skin[part] !== undefined) ? skin[part] : mesh.userData.defaultColor;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach((m) => { if (m && m.color) m.color.setHex(color); });
        };
        if (list) list.forEach(applyColor); else obj.traverse(applyColor);
      });
    }

    return skin ? skin.name : '默认配色';
  }

  /** 当前各分区材质颜色读数（hex），供调试/实测核对；未登记分区不在表内。 */
  getSkinColors() {
    const out = {};
    Object.entries(this._skinParts || {}).forEach(([part, meshes]) => {
      if (meshes[0]) out[part] = meshes[0].material.color.getHex();
    });
    Object.entries(VoxelCharacter.GARMENT_SKIN_PARTS).forEach(([id, part]) => {
      const anchor = this.anchorPivots && this.anchorPivots[id];
      if (anchor && anchor.garmentMesh) out[part] = anchor.garmentMesh.material.color.getHex();
    });
    if (this._externals) {
      this._externals.forEach((obj) => {
        if (!obj) return;
        const list = (obj.userData.mcMeshes && obj.userData.mcMeshes.length)
          ? obj.userData.mcMeshes : null;
        const read = (m) => {
          if (!m.isMesh || !m.material || !m.material.color) return;
          // 【第41轮】素体层（body 分区、无 mcPart）读数记为 torso 分区（与 setSkin 口径一致）
          if (m.userData.partition === 'body' && !m.userData.mcPart) {
            out.torso = m.material.color.getHex();
            return;
          }
          if (m.userData.partition === 'armor' && m.material && m.material.color) {
            const part = m.userData.mcPart || VoxelCharacter.EXTERNAL_SKIN_PART;
            out[part] = m.material.color.getHex();
          }
        };
        if (list) list.forEach(read); else obj.traverse(read);
      });
    }
    return out;
  }

  /* ============================================
     动作运行时 ctx 方法（B2 批次）
     动作 update(ctx) 回调这些方法；只动 18 核心 pivot，不碰细分/服装锚点。
     ============================================ */

  /**
   * 每帧/收尾时把 18 核心 pivot 复原到构造期静止位姿。
   * 腰/躯干纵向偏移按动作口径复位（waist 基线 _s*2.9，body 清零）；其余关节
   * 位置用构造期 rest 快照复原，rotation 全部归零。
   */
  _resetPose() {
    // root 偏移先收回基线：否则「重置姿态」只复位关节、人留在半空/半陷地里。
    //   _rootBase 只在 applyRootOffset 之后存在（三格取帧路径）；实时播放恒为 null，这行是空操作。
    this.cancelRootOffset();
    // 第 14 轮 W-13：整体复位把每个轴都绝对写过一遍 ⇒ 叠加层的撤销账本失效，直接丢弃
    // （留着也不会误减：undo 只在「值仍等于本层写下的值」时才减，见 secondary-motion.js）。
    if (this._secondaryMotion) this._secondaryMotion.clearApplied();
    if (this._microMotion) this._microMotion.clearApplied();
    const rest = this._restPose || {};
    this.waistPivot.rotation.set(0, 0, 0);
    this.waistPivot.position.set(0, this._s * 2.9, 0);
    this.bodyPivot.rotation.set(0, 0, 0);
    this.bodyPivot.position.set(0, 0, 0);
    ACTION_CORE_PIVOTS.forEach(name => {
      if (name === 'waistPivot' || name === 'bodyPivot') return;
      const p = this[name];
      if (!p) return;
      p.rotation.set(0, 0, 0);
      const r = rest[name];
      if (r) p.position.copy(r.pos);
    });
    // 保留地面基准，避免角色悬空消失
    if (!this.jumpStartY) this.jumpStartY = this.group.position.y;
    // 第107轮：复位含手部两态——回默认「紧实捏合方块」，清动作手态通道。
    //   （旧实现只归零 18 核心，手指停在上一动作写过的帧角度上，clearPose 回不到 rest。）
    if (!this._handOpenCh) this._handOpenCh = { left: 0, right: 0 };
    this._handOpenCh.left = 0;
    this._handOpenCh.right = 0;
    this._handOpenState = { left: -1, right: -1 };
    this._syncHandPose();
  }

  /* ============================================
     C1 状态机辅助：18 核心姿态快照 / 分层混合 / 位移朝向
     只读写 18 核心 pivot；细分 47 与服装/道具锚点不参与。
     ============================================ */

  /** 捕获 18 核心 pivot 的当前 rotation/position（过渡 blend 的旧姿态源）。 */
  _captureCorePose() {
    const snap = {};
    ACTION_CORE_PIVOTS.forEach(name => {
      const p = this[name];
      if (!p) return;
      snap[name] = {
        rot: { x: p.rotation.x, y: p.rotation.y, z: p.rotation.z },
        pos: { x: p.position.x, y: p.position.y, z: p.position.z },
      };
    });
    return snap;
  }

  /**
   * 构造期 rest 静止位姿快照（与 _captureCorePose 同形）。
   * 供 stopAction 过渡显式以 rest 为目标：idle 每帧只回写部分轴（rotation.x 为主），
   * 若过渡目标取「实时当前姿态」，未被 idle 覆写的 y/z 会停留在上一帧混合值上冻结残留。
   */
  _restSnapshot() {
    const snap = {};
    ACTION_CORE_PIVOTS.forEach(name => {
      const r = this._restPose && this._restPose[name];
      if (!r) return;
      snap[name] = {
        rot: { x: r.rot.x, y: r.rot.y, z: r.rot.z },
        pos: { x: r.pos.x, y: r.pos.y, z: r.pos.z },
      };
    });
    return snap;
  }

  /**
   * 把 18 核心 pivot 从快照姿态按权重插值到目标姿态。
   * @param {object} from  _captureCorePose() 返回的旧姿态
   * @param {number} weight 0~1，0 = 完全旧姿态，1 = 完全目标姿态
   * @param {object} [to] 目标姿态快照；缺省取实时当前姿态（基础动作切换：新动作已在当前姿态上）。
   *                      停止/叠层卸载场景必须显式传 rest 快照，避免未被 idle 覆写的轴残留。
   */
  _blendCorePose(from, weight, to) {
    if (!from) return;
    const w = Math.max(0, Math.min(1, weight));
    const inv = 1 - w;
    ACTION_CORE_PIVOTS.forEach(name => {
      const p = this[name];
      const f = from[name];
      if (!p || !f) return;
      const t = to && to[name];
      const tx = t ? t.rot.x : p.rotation.x;
      const ty = t ? t.rot.y : p.rotation.y;
      const tz = t ? t.rot.z : p.rotation.z;
      p.rotation.x = f.rot.x * inv + tx * w;
      p.rotation.y = f.rot.y * inv + ty * w;
      p.rotation.z = f.rot.z * inv + tz * w;
      const px = t ? t.pos.x : p.position.x;
      const py = t ? t.pos.y : p.position.y;
      const pz = t ? t.pos.z : p.position.z;
      p.position.x = f.pos.x * inv + px * w;
      p.position.y = f.pos.y * inv + py * w;
      p.position.z = f.pos.z * inv + pz * w;
    });
  }

  /** 保存上半身核心 pivot 当前值（叠加层分发前的基础层结果）。 */
  _saveUpperPose() {
    const saved = {};
    UPPER_BODY_PIVOTS.forEach(name => {
      const p = this[name];
      if (!p) return;
      saved[name] = {
        rot: { x: p.rotation.x, y: p.rotation.y, z: p.rotation.z },
      };
    });
    return saved;
  }

  /**
   * 从基础快照整体恢复下肢/髋部（rotation + position）。
   * 叠加动作即便把腿/髋写零，也由基础层走路/跑步姿态覆盖回来。
   * @param {object} saved _captureCorePose() 返回的基础层快照
   */
  _restoreLowerPose(saved) {
    if (!saved) return;
    LOWER_BODY_PIVOTS.forEach(name => {
      const p = this[name];
      const f = saved[name];
      if (!p || !f) return;
      p.rotation.x = f.rot.x;
      p.rotation.y = f.rot.y;
      p.rotation.z = f.rot.z;
      p.position.x = f.pos.x;
      p.position.y = f.pos.y;
      p.position.z = f.pos.z;
    });
  }

  /**
   * 从基础快照整体恢复上半身（颈/头/双臂链，rotation + position）。
   * 叠层收尾时调用：把被叠层改写的上半身轴（含 idle 不覆写的 y/z）还原到基础层姿态，
   * 不依赖叠层 onFinish 是否显式 _resetPose。
   * @param {object} saved _captureCorePose() 返回的基础层快照
   */
  _restoreUpperPose(saved) {
    if (!saved) return;
    UPPER_BODY_PIVOTS.forEach(name => {
      const p = this[name];
      const f = saved[name];
      if (!p || !f) return;
      p.rotation.x = f.rot.x;
      p.rotation.y = f.rot.y;
      p.rotation.z = f.rot.z;
      p.position.x = f.pos.x;
      p.position.y = f.pos.y;
      p.position.z = f.pos.z;
    });
  }

  /**
   * 上半身按权重在基础保存值与叠加结果之间混合；下肢/髋部不进叠加层。
   * @param {object} saved _saveUpperPose() 保存的基础层上半身
   * @param {number} weight 叠加层权重 0~1
   */
  _blendUpperPose(saved, weight) {
    if (!saved) return;
    const w = Math.max(0, Math.min(1, weight));
    const inv = 1 - w;
    UPPER_BODY_PIVOTS.forEach(name => {
      const p = this[name];
      const f = saved[name];
      if (!p || !f) return;
      p.rotation.x = f.rot.x * inv + p.rotation.x * w;
      p.rotation.y = f.rot.y * inv + p.rotation.y * w;
      p.rotation.z = f.rot.z * inv + p.rotation.z * w;
    });
  }

  /**
   * 启动/更新水平位移驱动（C1 最小可行；无寻路、无碰撞，归 C2）。
   * @param {object} opts { moving?, heading?, speed? }
   */
  setLocomotion(opts = {}) {
    if (opts.moving !== undefined) this._locomotion.moving = !!opts.moving;
    if (opts.heading !== undefined) {
      this._locomotion.targetHeading = opts.heading;
      this._locomotion.heading = opts.heading;
    }
    if (opts.speed !== undefined) this._locomotion.speed = opts.speed;
  }

  /** 停止水平位移（姿态层另由 stopAction 回 idle）。 */
  stopLocomotion() {
    this._locomotion.moving = false;
    this._locomotion.speed = 0;
  }

  /* ============================================
     C2 世界对接：地表高度对齐 / 水平碰撞 / 台阶爬升
     世界引用可空：无世界时退化为平地基准 Y=0、自由位移。
     ============================================ */

  /** 注入体素世界引用，并按当前位置刷新站立高度。 */
  attachWorld(world) {
    this.world = world || null;
    this.refreshGround();
  }

  /** 按当前 x/z 查询世界地表顶面高度，刷新 groundY 并把脚底贴到该高度；无世界时回到平地基准 0。 */
  refreshGround() {
    if (!this.world) { this.groundY = 0; return; }
    const x = Math.floor(this.group.position.x);
    const z = Math.floor(this.group.position.z);
    this.groundY = this.world.getSurfaceHeight(x, z);
    this.group.position.y = this.groundY;
  }

  /**
   * 逐帧推进单角色（第20轮回收；旧版同名 API 的回归位）。
   * 旧版 VoxelCharacter.update(dt)（旧 characters.js:1615）在 v4 重构时被拆成
   * 模块级 tickAction + manager.updateAll 调度，类上不再有 update——但旧通道
   * 调用方（cut-player.html 拼接视图预览 tick 循环 :7313）仍按旧契约调
   * char.update(dt) ⇒ TypeError 每帧抛出 ⇒ 预览 3D 视口整条渲染链断裂
   * （卫星相机/锚点轨道/热区投影/renderer.render 全部跳过，画面永远空帧，
   * 用户看到「图形化变成文字、锚点不在身上」）。
   * 本方法与 CharacterManager.updateAll 的逐角色体**完全同序**（单一推进语义，
   * 不另造第二套顺序）：先路径跟随，poseMode 定格走姿态过渡+贴地，其余 tickAction。
   */
  update(dt) {
    if (this.isMoving && typeof this._tickPath === 'function') this._tickPath(dt);
    if (this.poseMode && this._staticJoints) {
      this._tickPoseTransition(dt);
      if (typeof this.refreshGround === 'function') this.refreshGround();
    } else {
      tickAction(this, dt);
    }
  }

  /** 该 (x, feetY, z) 处脚位/头位是否被固体挡住（水/空气可穿过）。 */
  _cellBlocked(x, feetY, z) {
    const fx = Math.floor(x), fz = Math.floor(z), fy = Math.floor(feetY);
    return isSolid(this.world.getBlock(fx, fy, fz)) ||
           isSolid(this.world.getBlock(fx, fy + 1, fz));
  }

  /**
   * 水平位移（带碰撞与台阶爬升）。
   * 轴向分离滑动：某一轴撞墙就只挡该轴，另一轴仍可贴墙滑动；前方地表高差在
   * 台阶容限内自动爬上去，超出容限（高墙）被挡住不穿墙。下坡允许（MVP 不做滑坡/跳跃）。
   * @param {number} dx,dz 本帧水平位移（世界格单位）
   */
  moveWithCollision(dx, dz) {
    if (!this.world) {
      this.group.position.x += dx;
      this.group.position.z += dz;
      return;
    }
    const STEP_TOL = 1; // 可自动爬上的台阶高度（格）；更高的墙属阻挡
    const pos = this.group.position;

    const tryAxis = (ddx, ddz) => {
      const nx = pos.x + ddx;
      const nz = pos.z + ddz;
      const gy = this.world.getSurfaceHeight(nx, nz);
      // 上坡超容限 → 挡；下坡放行
      if (gy - this.groundY > STEP_TOL) return;
      if (this._cellBlocked(nx, gy, nz)) return;
      pos.x = nx;
      pos.z = nz;
      this.groundY = gy;
    };
    if (dx) tryAxis(dx, 0);
    if (dz) tryAxis(0, dz);
  }

  /**
   * 脚底接地下沉（Foot IK 简化版）：取离地更近的支撑脚，返回需要下沉的量。
   * groundY 由世界地表高度驱动（无世界时平地基准 0）；台阶/平台逐帧追踪见 refreshGround。
   * 下沉量做指数低通，避免支撑脚交替时抖动。
   * @returns {number} 身体需下沉的量（0 = 已贴地）
   */
  _computeFootGroundSink() {
    if (!this.leftAnklePivot || !this.rightAnklePivot) return 0;
    this.group.updateMatrixWorld(true);
    const lf = new THREE.Vector3();
    const rf = new THREE.Vector3();
    this.leftAnklePivot.getWorldPosition(lf);
    this.rightAnklePivot.getWorldPosition(rf);
    const bootDrop = this._s * 0.325;
    const lGap = lf.y - bootDrop - this.groundY;
    const rGap = rf.y - bootDrop - this.groundY;
    const supportGap = Math.min(lGap, rGap);
    if (supportGap <= this._s * 0.02) {
      this._footSink = (this._footSink || 0) * 0.9;
      return this._footSink;
    }
    const prev = this._footSink || 0;
    this._footSink = prev + (supportGap - prev) * 0.5;
    this._footGrounding = {
      lFootY: +(lf.y - bootDrop).toFixed(4),
      rFootY: +(rf.y - bootDrop).toFixed(4),
      supportGap: +supportGap.toFixed(4),
      sink: +this._footSink.toFixed(4),
    };
    return this._footSink;
  }

  /**
   * 战斗混合占位（idle ↔ attacking/kicking）。
   * 【占位边界】本批只记录激活态与混合值；按权重驱动两动作逐帧重算属 C1 blendspace。
   * @param {number|null} value 0~1，传 null 关闭混合
   */
  setCombatBlend(value) {
    if (value === null || value === undefined) {
      this._combatBlendSpace.active = false;
    } else {
      this._combatBlendSpace.active = true;
      this._combatBlendSpace.blendValue = Math.max(0, Math.min(1, value));
    }
  }

  /** 情绪混合占位（idle ↔ cheering），口径同 setCombatBlend。 */
  setEmotionBlend(value) {
    if (value === null || value === undefined) {
      this._emotionBlendSpace.active = false;
    } else {
      this._emotionBlendSpace.active = true;
      this._emotionBlendSpace.blendValue = Math.max(0, Math.min(1, value));
    }
  }

  /** 社交混合占位（idle ↔ waving），口径同 setCombatBlend。 */
  setWaveBlend(value) {
    if (value === null || value === undefined) {
      this._waveBlendSpace.active = false;
    } else {
      this._waveBlendSpace.active = true;
      this._waveBlendSpace.blendValue = Math.max(0, Math.min(1, value));
    }
  }

  /* ============================================
     旧链路兼容桩（v4 批次尚未实现的旧接口，先给 no-op 安全壳，
     避免 cinematic/game 旧分支直调抛 TypeError；不伪造姿态效果）。
     ============================================ */

  /**
   * 静态姿态定格（旧 character_pose 事件）：按 18 核心关节快照把角度写到对应 pivot。
   * 细分/服装关节不写；目标 joints 形如 { waist:{x,y,z}, body:..., leftArm:... }。
   * @param {object} joints 关节角度（弧度）；缺省字段保持当前值
   * @param {object} [opts] { transition?: 过渡秒数；>0 时从当前姿态逐帧插值到目标 }
   * @returns {number} 实际命中的关节数
   */
  applyPose(joints, opts = {}) {
    if (!joints) return 0;
    const transition = (opts && typeof opts.transition === 'number') ? opts.transition : 0;
    this._staticJoints = joints;
    this.poseMode = true;

    if (transition > 0) {
      this._poseTransition = {
        from: this._captureCorePose(),
        to: joints,
        elapsed: 0,
        duration: transition,
        phase: 'enter',
      };
    } else {
      this._poseTransition = null;
      this._applyPoseJoints(joints);
    }

    let count = 0;
    for (const jointName of Object.keys(POSE_JOINT_MAP)) {
      if (joints[jointName] && this[POSE_JOINT_MAP[jointName]]) count++;
    }
    return count;
  }

  /**
   * 作废 root 基线：把位置还原到基线（= 撤销 root 偏移），并清空记录。
   *
   * 谁在用：`Timeline.seek` 在重放事件**之前**对每个角色调用一次。
   *   为什么必须在之前而不是之后：seek 只会给「有 spawn / 有 path」的角色重写位置，
   *   其余角色会保留上一帧的画面位置（含上一帧的 root 偏移）。若只在之后清空，
   *   这些角色就会带着旧偏移被当成新基线 ⇒ 跨帧累积。在之前还原，则两种角色都干净：
   *   被 seek 重写的自然有新位置，没被重写的回到真实基线。
   */
  cancelRootOffset() {
    if (this._rootBase && this.group) {
      this.group.position.set(this._rootBase.x, this._rootBase.y, this._rootBase.z);
    }
    this._rootBase = null;
    this._rootGen = null;
  }

  /**
   * 应用 root 位移（世界偏移），以「本次 seek 落定后的位置」为基线，**幂等**。
   *
   * 为什么需要它（P4 · 三格取帧与实时播放口径不一致）：
   *   实时播放里 root 由动作模块直接写 `ctx.group.position`（`action-runtime.js:218`
   *   `char.group.position.y = char.groundY` / `attacking.js:100` `= attackBaseY + s.root.y`），
   *   所以会离地。而三格取帧走 `Timeline.seek()` + `applyPose()`：
   *   - `seek` 只按 walk/run 的 path 摆位置，不读快照 root；
   *   - `applyPose → _applyPoseJoints` 只遍历 `POSE_JOINT_MAP / ALL_POSE_JOINT_MAP`，
   *     快照里的 `root`（不是关节名）**静默丢掉**。
   *   ⇒ 同一份快照两条通道两种结果：缩略图里跳跃/倒地/悬挂的人站在原地，点开播放才动。
   *
   * 为什么不能简单 `position.y += root.y`：
   *   三格要对同一张卡取 ts / 中 / te 三个时刻，每个时刻先 seek 再摆姿态。
   *   若直接累加，三次调用会在同一基线上叠三次 ⇒ 人越飞越高。必须记基线、下次先还原。
   *
   * 世代的必要性：
   *   seek 每次都会重写 group.position（spawn 重放 / path 落点）。基线的有效期就是
   *   「两次 seek 之间」。世代号由 `Timeline.seek` 递增并由调用方透传，同世代重复调用
   *   走还原分支，跨世代则重采基线 —— 这样既不会跨帧累积，也不需要 seek 反过来改角色。
   *
   * @param {{x?:number,y?:number,z?:number}|null|undefined} root 快照里的 root（米，相对基线）
   * @param {number} [gen] 位置世代号；缺省 -1 表示「不区分世代」（一次性调用，立即生效）
   * @returns {boolean} 是否真的应用了偏移（无 root / 无 group ⇒ false）
   */
  applyRootOffset(root, gen) {
    if (!this.group || !this.group.position) return false;
    if (!root || typeof root !== 'object') return false;
    const g = (gen === undefined || gen === null) ? -1 : gen;

    // WP06 E3：seek 恢复已经让 group 位于“动作基座 + root”。三格取帧再次显式
    // 应用同一 root 时，必须优先回到动作 _actBasePos，不能把含 root 的当前
    // group 位置捕获成 _rootBase，否则 root 被二次叠加。
    this._rootBase = resolveRootWriteBase({
      actBasePos: this._actBasePos,
      rootBase: this._rootBase,
      rootGen: this._rootGen,
      seekGen: g,
      currentPosition: this.group.position,
    });
    this._rootGen = g;

    // 幂等来自「从基线绝对值 set」而不是累加：同一基线 + 同一 root 算两次结果一样。
    const rx = Number(root.x) || 0;
    const ry = Number(root.y) || 0;
    const rz = Number(root.z) || 0;
    // W11 WP-03：三轴加法统一走 root-motion（实时 data-action 同一份算术）。
    // WP26-A：与 data-action 同口径按角色当前朝向做 local→world，避免取帧与实时分叉。
    const p = addRootOffset(this._rootBase, { x: rx, y: ry, z: rz }, {
      space: 'local',
      yaw: Number(this.group.rotation.y) || 0,
    });
    this.group.position.set(p.x, p.y, p.z);
    return true;
  }

  /** 清除静态姿态，交还动作运行时驱动；transition>0 时先平滑回到静止基线再退出定格。 */
  clearPose(opts = {}) {
    const transition = (opts && typeof opts.transition === 'number') ? opts.transition : 0;
    if (transition > 0 && this.poseMode && this._staticJoints) {
      this._poseTransition = {
        from: this._captureCorePose(),
        to: null,
        elapsed: 0,
        duration: transition,
        phase: 'leave',
      };
      return;
    }
    this.poseMode = false;
    this._staticJoints = null;
    this._poseTransition = null;
    this._resetPose();
  }

  /**
   * 内部：把静态姿态关节角度写到 pivot。
   *
   * 两级口径（2026-11-12 扩到 76，v4 骨架重塑的对齐）：
   *   ① `POSE_JOINT_MAP`（18 冻结核心）—— 既有通道，行为一字不变；
   *   ② `ALL_POSE_JOINT_MAP` 里除 18 之外的 47 细分 + 11 服装/道具 —— 追加通道。
   *
   * 为什么必须补第二级：骨架已经是 76，通道停在 18 就等于「手指/脚趾/旋拧骨
   * 的数值传进来、静默丢掉，画面照样有帧」。79 个 v1 时代动作恰好只用 18 个
   * 核心关节（实测无一个快照键越界），所以今天补与不补都看不出差别 —— 但只要
   * 接一条 Mixamo 重定向动作（手指有值），就会出现「手指不动」且不报错的静默
   * 缺陷。补齐是拆雷，不是修 bug。
   *
   * 兼容性：18 核心先写、二级跳过已写过的 id，故既有动作逐字节等价。
   */
  _applyPoseJoints(joints) {
    for (const [jointName, pivotName] of Object.entries(POSE_JOINT_MAP)) {
      const j = joints && joints[jointName];
      const pivot = this[pivotName];
      if (!j || !pivot) continue;
      pivot.rotation.set(j.x || 0, j.y || 0, j.z || 0);
    }
    // 二级通道：细分/服装关节（v4 扩展面）。缺省快照里没有这些键 ⇒ 一层循环就 return，零开销。
    for (const [jointName, pivotName] of Object.entries(ALL_POSE_JOINT_MAP)) {
      if (POSE_JOINT_MAP[jointName]) continue;          // 18 核心已处理
      const j = joints && joints[jointName];
      if (!j) continue;
      const pivot = this[pivotName];
      if (!pivot) continue;
      pivot.rotation.set(j.x || 0, j.y || 0, j.z || 0);
    }
  }

  /** poseMode 下逐帧推进定格过渡（enter=从当前姿态逼近目标；leave=从定格退回静止基线）。 */
  _tickPoseTransition(dt) {
    const tr = this._poseTransition;
    if (!tr) { this._applyPoseJoints(this._staticJoints); return; }

    tr.elapsed += dt;
    const progress = Math.min(1, tr.elapsed / tr.duration);
    const eased = progress * progress * (3 - 2 * progress); // easeInOutSine 近似（无缓动表依赖）

    if (tr.phase === 'enter') {
      for (const [jointName, pivotName] of Object.entries(POSE_JOINT_MAP)) {
        const pivot = this[pivotName];
        if (!pivot) continue;
        const target = tr.to && tr.to[jointName];
        const from = tr.from && tr.from[pivotName];
        const tx = target ? (target.x || 0) : 0;
        const ty = target ? (target.y || 0) : 0;
        const tz = target ? (target.z || 0) : 0;
        const fx = from ? from.rot.x : 0;
        const fy = from ? from.rot.y : 0;
        const fz = from ? from.rot.z : 0;
        pivot.rotation.set(
          fx + (tx - fx) * eased,
          fy + (ty - fy) * eased,
          fz + (tz - fz) * eased,
        );
      }
      if (progress >= 1) {
        this._poseTransition = null;
        this._applyPoseJoints(this._staticJoints);
      }
    } else {
      for (const [, pivotName] of Object.entries(POSE_JOINT_MAP)) {
        const pivot = this[pivotName];
        const from = tr.from && tr.from[pivotName];
        if (!pivot || !from) continue;
        pivot.rotation.set(
          from.rot.x * (1 - eased),
          from.rot.y * (1 - eased),
          from.rot.z * (1 - eased),
        );
      }
      if (progress >= 1) {
        this._poseTransition = null;
        this.poseMode = false;
        this._staticJoints = null;
        this._resetPose();
      }
    }
  }

  /** 2D 移动混合空间占位（速度 × 转向）；真实多点三角混合归 C2。 */
  setMoveBlend2D(x, y) {
    this._moveBlend2D = { x: x || 0, y: y || 0 };
  }

  /** 名牌显隐占位：v4 体素人偶暂无名牌网格。 */
  showName(show = true) { this._nameVisible = !!show; }

  /* ============================================
     手持物系统（左右手独立装备）
     propId ∈ { sword, staff, bow, hammer, shield, torch, dagger } 或 null（空手）。
     道具组挂在腕 pivot 下随骨骼摆动；世界离体道具与手持物共用同一形状源。
     ============================================ */

  /** 手持物形状定义：每件物品一个方块列表（相对手腕原点，单位≈体素格）。 */
  static HAND_PROP_SHAPES = Object.freeze({
    sword:  { label: '铁剑', boxes: [ { w:0.14, h:2.4, d:0.14, x:0, y:-1.4, z:0.1 }, { w:0.5, h:0.14, d:0.5, x:0, y:-0.3, z:0.1 } ] },
    staff:  { label: '法杖', boxes: [ { w:0.14, h:2.8, d:0.14, x:0, y:-1.4, z:0.1 }, { w:0.4, h:0.4, d:0.4, x:0, y:-2.7, z:0.1 } ] },
    bow:    { label: '弓',   boxes: [ { w:0.12, h:2.2, d:0.12, x:0, y:-1.1, z:0.25 }, { w:0.12, h:0.9, d:0.12, x:0, y:-1.9, z:0.25, rotZ:0.9 }, { w:0.12, h:0.9, d:0.12, x:0, y:-0.3, z:0.25, rotZ:-0.9 } ] },
    hammer: { label: '战锤', boxes: [ { w:0.14, h:2.0, d:0.14, x:0, y:-1.2, z:0.1 }, { w:0.7, h:0.55, d:0.55, x:0, y:-2.0, z:0.1 } ] },
    shield: { label: '盾牌', boxes: [ { w:1.4, h:1.8, d:0.18, x:0, y:-0.9, z:0.3 } ] },
    torch:  { label: '火把', boxes: [ { w:0.13, h:1.6, d:0.13, x:0, y:-1.0, z:0.1 }, { w:0.45, h:0.5, d:0.45, x:0, y:-1.7, z:0.1, emissive:0xF59E0B } ] },
    dagger: { label: '匕首', boxes: [ { w:0.12, h:1.1, d:0.12, x:0, y:-0.7, z:0.1 } ] },
  });

  /**
   * 道具组构造（世界道具与手持物共用同一形状源）。
   * @param {string} propId HAND_PROP_SHAPES 键；词表外返回 null
   * @param {number} color hex 颜色
   * @param {number} scale 体素格比例（手持物用角色 _s；世界道具用标准 0.42）
   * @returns {THREE.Group|null}
   */
  static buildPropGroup(propId, color = 0xC0C0C0, scale = 0.42) {
    const shape = VoxelCharacter.HAND_PROP_SHAPES[propId];
    if (!shape) return null;
    const group = new THREE.Group();
    const mat = new THREE.MeshLambertMaterial({ color });
    for (const b of shape.boxes) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(scale * b.w, scale * b.h, scale * b.d), mat);
      // 【第107轮】盒心偏移同步乘 scale：旧实现几何大小按 scale、位置却按原始格值，
      //   scale=0.3 时剑刃（中心 y=-1.4）与护手（y=-0.3）相距 1.1 世界单位（3.7 格）散成两截；
      //   乘 scale 后形状表口径统一（剑总长 2.6 格≈0.78m，护手贴住刃根），世界/手持共用。
      mesh.position.set(scale * b.x, scale * b.y, scale * b.z);
      if (b.rotZ) mesh.rotation.z = b.rotZ;
      group.add(mesh);
    }
    group.userData.propId = propId;
    // 构造比例记账：adoptHandProp 收编世界道具（0.42 格）时要按实际比例反推握持偏移
    group.userData.propScale = scale;
    return group;
  }

  /** 遍历子树销毁几何/材质（道具组材质逐组独占，可安全销毁）。 */
  disposeWalk(root = this.group) {
    const seenGeo = new Set();
    const seenMat = new Set();
    root.traverse((o) => {
      if (o.geometry && !seenGeo.has(o.geometry)) { seenGeo.add(o.geometry); o.geometry.dispose(); }
      const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (const m of mats) {
        if (!m || seenMat.has(m)) continue;
        seenMat.add(m);
        m.dispose();
      }
    });
  }

  /**
   * 挂一份「外挂资源」到本角色名下，返回注销函数。
   *
   * 为什么不在调用处直接 `scene.remove(wrapper)` 了事：真盔甲、手持道具这类资源的父节点
   * 往往是 scene 而不是 char.group（盔甲需要世界矩阵烘焙顶点，挂在会被旋转/平移的 group 下会算错）。
   * 父级不在 char.group 里，`CharacterManager.remove` 就摘不到它，角色重 spawn 后必留孤儿。
   * 这个接口把「资源归属」和「资源父级」解耦：父级随便挂，归属记在这里。
   *
   * @param {THREE.Object3D} obj 挂到场景里的对象
   * @returns {() => void} 注销函数（幂等）
   */
  /**
   * 外挂盔甲 wrapper 的根站位补偿。
   *
   * 绑定管线把盔甲几何 bake 成世界 rest 坐标，skeleton 只负责动作形变（旋转/抬手），
   * 根站位平移不进蒙皮；wrapper 又挂在 scene 而非 char.group 子级，骨骼世界矩阵的
   * 平移分量被 boneInverse 抵消。单角色站在场景原点时看不出问题，多角色并排
   * （A=-3 / B=0 / C=3）时盔甲会全堆在原点，穿到站位为原点的角色身上。
   *
   * 因此每帧把 armor wrapper 的站位对齐到本角色 group：
   *   - x/z 补绝对站位：bake 顶点 rest 在世界原点，站位偏移全在 group.x/z 里。
   *   - y 只补相对挂载基准的起落增量：bake 顶点已含 rest 基准高度，直接叠绝对 group.y
   *     会双份抬高；动作里跳跃/下蹲/攻击/受击的根 y 弧线（group.position.y = 基准 + root.y）
   *     由「当前 y − 挂载基准 y」这一增量跟随，rest 时增量为 0，不抬不压。
   */
  _syncExternalStance() {
    if (!this._externals || !this.group) return;
    const gp = this.group.position;
    this._externals.forEach((obj) => {
      // 素体三型（第36轮）：body wrapper 与盔甲同样 bake 世界 rest + 挂 scene，站位同步同权；
      // 分区名不同（'body'）是为了 setSkin 不把它当盔甲涂 chest 色。
      if (!obj || (obj.userData.partition !== 'armor' && obj.userData.partition !== 'body')) return;
      // 【第37轮】绑定空间修复后，管线产出的 wrapper 顶点已烘进角色世界系
      //   （userData.bakedCharSpace）：根平移/转向/关节运动全部由蒙皮 M_j = P(t)·P(bind)⁻¹
      //   单份携带，wrapper 必须恒等——再补 gp.x/z 会变成 2 倍根运动（女体"移动时
      //   割裂分散"根因之一），补 y 也会双份抬高。
      if (obj.userData.bakedCharSpace) return;
      // MC 外壳分段挂在 pivot 子级，随骨骼/根平移自动跟随，不补 wrapper 站位。
      if (obj.userData.mc) return;
      obj.position.x = gp.x;
      obj.position.z = gp.z;
      if (typeof obj.userData.baseY !== 'number' || !Number.isFinite(obj.userData.baseY)) {
        obj.userData.baseY = gp.y;
      }
      obj.position.y = gp.y - obj.userData.baseY;
    });
  }

  attachExternal(obj) {
    if (!this._externals) this._externals = new Set();
    this._externals.add(obj);
    this._syncExternalStance();
    // 挂载后重放当前皮肤：先有皮肤再挂甲时，外壳段直接继承当前分区配色，不停在模块
    // 默认色（glb 整件 chest 与 MC 分段都走 setSkin 的外部遍历；基线皮肤回退 defaultColor）。
    if (typeof this.setSkin === 'function') this.setSkin(this.skinName || null);
    return () => {
      if (this._externals && this._externals.has(obj)) this._externals.delete(obj);
      // MC 外壳的 mesh 挂在 pivot 子级、wrapper 只是登记句柄，走自带 detach 逐段摘除；
      // glb 盔甲 wrapper 直接挂场景，按 parent.remove 摘除。
      if (obj && typeof obj.userData && typeof obj.userData.detach === 'function') obj.userData.detach();
      else if (obj && obj.parent) obj.parent.remove(obj);
    };
  }

  /**
   * 角色销毁前清空全部外挂资源（由 CharacterManager.remove 调用）。
   * 只摘除、不 dispose：几何/材质来自共享的 glb 池，池里的模型还要给下一个角色复用。
   */
  disposeAttachments() {
    if (!this._externals || !this._externals.size) return 0;
    let n = 0;
    for (const obj of [...this._externals]) {
      if (obj && typeof obj.userData && typeof obj.userData.detach === 'function') obj.userData.detach();
      else if (obj && obj.parent) obj.parent.remove(obj);
      this._externals.delete(obj);
      n++;
    }
    return n;
  }

  /** 当前皮肤的武器配色（未知皮肤回退中性灰）。 */
  _weaponColor() {
    const skin = this.skinName && CHARACTER_SKINS[this.skinName];
    return (skin && skin.weapon) || 0xC0C0C0;
  }

  /**
   * 设置某只手的手持物（动态挂/卸 mesh，随骨骼摆动）。
   * @param {'left'|'right'} side
   * @param {string|null} propId null = 空手
   * @param {number|null} colorOverride 可选 hex 覆盖
   * @returns {boolean} 是否生效
   */
  setHandProp(side, propId, colorOverride = null) {
    const base = this[`${side}HandBase`] || this[`${side}WristPivot`];
    if (!base) return false;
    if (this._handPropMeshes && this._handPropMeshes[side]) {
      const old = this._handPropMeshes[side];
      base.remove(old);
      this.disposeWalk(old);
      this._handPropMeshes[side] = null;
    }
    if (!propId) {
      this._syncHandPose();   // 放下道具 → 该手解除握持锁，回默认捏合/可展开
      return true;
    }
    const group = VoxelCharacter.buildPropGroup(propId, colorOverride || this._weaponColor(), this._s || 0.42);
    if (!group) return false;
    base.add(group);
    this._applyHandPropGrip(group, this._s || 0.42);
    this._handPropMeshes[side] = group;
    this._syncHandPose();     // 有道具 → 该手锁 0（握持拳形）
    return true;
  }

  /**
   * 第107轮：把道具组摆成「被拳握住」的姿态（handBase 局部系）。
   * 形状比例 k（世界单位/格）与手的格比例 sc 可不同（世界道具 0.42 格 → 收编后缩放 1.4×），
   * 偏移按 k 反推：杆身中线落 gripY、杆顶落 gripTopZ（见 hand-pose.js HAND_PROP_GRIP）。
   * @param {THREE.Object3D} mesh
   * @param {number} k 道具几何的比例（buildPropGroup 时的 scale）
   */
  _applyHandPropGrip(mesh, k) {
    const sc = this._s || 0.3;
    const kk = (typeof k === 'number' && k > 0) ? k : sc;
    mesh.rotation.set(HAND_PROP_GRIP.rotationX, 0, 0);
    mesh.position.set(
      0,
      HAND_PROP_GRIP.gripY * sc - HAND_PROP_GRIP.bodySpanZ * kk,
      HAND_PROP_GRIP.gripTopZ * sc + HAND_PROP_GRIP.bodyTopY * kk,
    );
  }

  /** 收编一个已构建的道具组为手持物（世界 → 手腕锚点转移，几何不重建）。 */
  adoptHandProp(side, mesh) {
    const base = this[`${side}HandBase`] || this[`${side}WristPivot`];
    if (!base || !mesh) return false;
    if (this._handPropMeshes && this._handPropMeshes[side]) {
      const old = this._handPropMeshes[side];
      base.remove(old);
      this.disposeWalk(old);
      this._handPropMeshes[side] = null;
    }
    base.add(mesh);
    // 第107轮：收编后摆成握持姿态（旧实现归零位置/旋转，道具斜挂/穿掌）
    this._applyHandPropGrip(mesh, mesh.userData && typeof mesh.userData.propScale === 'number' ? mesh.userData.propScale : (this._s || 0.3));
    this._handPropMeshes[side] = mesh;
    this._syncHandPose();
    return true;
  }

  /** 交出当前手持物（手腕 → 调用方），几何不销毁；空手返回 null。 */
  releaseHandProp(side) {
    const mesh = this._handPropMeshes ? this._handPropMeshes[side] : null;
    if (!mesh) return null;
    const base = this[`${side}HandBase`] || this[`${side}WristPivot`];
    if (base) base.remove(mesh);
    this._handPropMeshes[side] = null;
    this._syncHandPose();   // 放下 → 解除握持锁
    return mesh;
  }

  /** 查询某手当前手持物 id；空手返回 null。 */
  getHandProp(side) {
    return (this._handPropMeshes && this._handPropMeshes[side])
      ? this._handPropMeshes[side].userData.propId : null;
  }

  /* ============================================
     路径跟随（折线折点插值 + 终点回调）
     bridge 驱动期间置 __bridgeState.move=true，动作运行时直线位移让位，避免双向打架。
     ============================================ */

  /** 解析旧宏路径点：旧绝对 Y=15 是地面基准，v4 贴地高度按 x/z 地表取，不沿用旧 Y。 */
  _waypointFrom(p) {
    const x = Array.isArray(p) ? p[0] : p.x;
    const z = Array.isArray(p) ? p[2] : p.z;
    const y = Array.isArray(p) ? p[1] : p.y;
    return new THREE.Vector3(x || 0, isLegacyGroundY(y) ? 0 : (y || 0), z || 0);
  }

  /** 路径跟随公共装配：记录折点/速度/朝向/回调，置 bridge 驱动态。 */
  _startPath(waypoints, speed, mode, variant, onComplete, facingOpts, duration) {
    if (!Array.isArray(waypoints) || waypoints.length < 1) return false;
    this.path = waypoints.map(p => this._waypointFrom(p));
    this.pathIndex = 0;
    this._moveMode = mode || 'loop';
    this._moveVariant = variant || null;
    this.moveCallback = onComplete || null;
    this._moveStartFacing = facingOpts && facingOpts.startFacing !== undefined ? facingOpts.startFacing : null;
    this._moveEndFacing = facingOpts && facingOpts.endFacing !== undefined ? facingOpts.endFacing : null;

    this._moveTotalLen = 0;
    for (let k = 1; k < this.path.length; k++) {
      this._moveTotalLen += Math.hypot(this.path[k].x - this.path[k - 1].x, this.path[k].z - this.path[k - 1].z);
    }
    // 【2026-12-29 修单边终点朝向被忽略】旧实现 _tickPath 只有 start/end 同时非空才做朝向插值；
    //   用户在小地图只调「终点朝向」（只写 endFacing、startFacing 缺省）时，播放端永远走
    //   路径切线分支 ⇒ 调的朝向完全不生效。这里只用「路径首段行进方向」补齐缺省的起点朝向，
    //   让单边 endFacing 与双朝向走同一条插值链；若同时显式写了 startFacing 则保持原值不动。
    if (this._moveEndFacing !== null && this._moveStartFacing === null) {
      for (let k = 1; k < this.path.length; k++) {
        const sdx = this.path[k].x - this.path[k - 1].x;
        const sdz = this.path[k].z - this.path[k - 1].z;
        if (Math.hypot(sdx, sdz) > 1e-6) { this._moveStartFacing = Math.atan2(sdx, sdz); break; }
      }
    }
    // macro 写 dur=N 时反推速度=总长/时长，使角色恰好在 duration 秒内走完路径。
    let effSpeed = speed || 1.6;
    if (duration && duration > 0 && this._moveTotalLen > 0) effSpeed = this._moveTotalLen / duration;
    this.moveSpeed = effSpeed;
    this._moveAnimDuration = Math.max(0.05, duration || 1);
    this._moveWalkedLen = 0;
    this._stuck = { frames: 0, phase: 0, sidestep: 1, retried: false, warned: false };
    // WP32：一次性位移是否贴地（oneShotMoveAlong 的 opts.grounded；loop 模式恒贴地由 _tickPath 自行判断）
    this._moveGrounded = false;

    this.isMoving = true;
    this.__bridgeState.move = true;
    if (this._moveStartFacing !== null) this.setFacing(this._moveStartFacing);
    return true;
  }

  /** 沿折线行走（循环动作；走完路径回 idle）。
   *  第43轮：按 gait 挑步态模块——female ⇒ walking_female，male/方头 ⇒ walking。
   *  'walking' 的 id 与 dispatch 语义不动（兼容红线：宏/事件/注册表不改）。 */
  walkAlong(waypoints, speed = 3, onComplete = null, intensity = 1.0, facingOpts = null, duration = null) {
    enterAction(this, this.gait === 'female' ? 'walking_female' : 'walking', duration !== null && duration !== undefined ? { duration } : undefined);
    if (!this._startPath(waypoints, speed, 'loop', null, onComplete, facingOpts, duration)) return;
    startLocomotion(this, { speed: this.moveSpeed, heading: this.facingAngle });
  }

  /** 沿折线跑步（循环动作；口径同 walkAlong）。第43轮：gait 路由同 walkAlong。 */
  runAlong(waypoints, speed = 5, onComplete = null, intensity = 1.0, facingOpts = null, duration = null) {
    enterAction(this, this.gait === 'female' ? 'running_female' : 'running', duration !== null && duration !== undefined ? { duration } : undefined);
    if (!this._startPath(waypoints, speed, 'loop', null, onComplete, facingOpts, duration)) return;
    startLocomotion(this, { speed: this.moveSpeed, heading: this.facingAngle });
  }

  /** 一次性移动动作（飞行/前跃/后跃/滑行/位移防守）：动画与位移在同一 duration 内同步完成。
   *  WP32：opts 可带 { grounded, playbackTimeMap, playbackPolicy }：
   *   - grounded=true：地面型位移每帧 refreshGround 贴地（否则保留旧行为：Y 由姿态模块控制）；
   *   - playbackTimeMap/Policy：透传 W11 时长策略，保证与 playWeaponAction 入口同一套时长映射。 */
  oneShotMoveAlong(animState, waypoints, duration = 1, variant = 'neutral', onComplete = null, facingOpts = null, opts = null) {
    const enterOpts = { duration, variant };
    if (opts) {
      if (opts.playbackTimeMap !== undefined) enterOpts.playbackTimeMap = opts.playbackTimeMap;
      if (opts.playbackPolicy !== undefined) enterOpts.playbackPolicy = opts.playbackPolicy;
    }
    enterAction(this, animState, enterOpts);
    this._startPath(waypoints, null, 'oneshot', variant, onComplete, facingOpts, duration);
    this._moveGrounded = !!(opts && opts.grounded === true);
  }

  /** 停止路径移动并退出 bridge 驱动态。 */
  stopWalking() {
    this.isMoving = false;
    this.path = null;
    this.__bridgeState.move = false;
    this._moveMode = 'loop';
    this._moveVariant = null;
    this.moveCallback = null;
    this._stuck = { frames: 0, phase: 0, sidestep: 1, retried: false, warned: false };
    this.stopLocomotion();
  }

  /** 路径走完收尾：退出 bridge、停位移、触发终点回调。 */
  _finishPath() {
    const finishedMode = this._moveMode;
    this.isMoving = false;
    this.path = null;
    this.__bridgeState.move = false;
    this._moveMode = 'loop';
    this._moveVariant = null;
    this._stuck = { frames: 0, phase: 0, sidestep: 1, retried: false, warned: false };
    this.stopLocomotion();
    // 【2026-12-29】路径收尾时把终点朝向真正落到位：旧实现在到达最后一点前就 return，
    //   双朝向插值到不了 progress=1；只写 endFacing 的情况此前更是从未生效。
    if (this._moveEndFacing !== null && Number.isFinite(this._moveEndFacing)) {
      this.setFacing(this._moveEndFacing);
    }
    const cb = this.moveCallback;
    this.moveCallback = null;
    if (finishedMode === 'loop') stopAction(this);
    if (cb) { try { cb(); } catch (e) { console.warn('[VoxelCharacter] 路径完成回调异常:', e && e.message); } }
  }

  /**
   * 逐帧推进路径跟随（manager.updateAll 在 tickAction 前调用）。
   * 折点分段位移 + 朝向插值/切线转向；到达终点触发回调。
   */
  _tickPath(dt) {
    if (!this.isMoving || !this.path || this.pathIndex >= this.path.length) return;
    const target = this.path[this.pathIndex];
    const pos = this.group.position;
    const dx = target.x - pos.x;
    const dz = target.z - pos.z;
    const dist = Math.hypot(dx, dz);

    const stepLen = Math.min(this.moveSpeed * Math.max(0, dt), dist);
    if (dist - stepLen <= 1e-4) {
      pos.x = target.x;
      pos.z = target.z;
      this.pathIndex++;
      if (this.pathIndex >= this.path.length) {
        // WP32：地面型一次性位移到达时贴地吸附（与循环移动同口径），再收尾
        if (this._moveMode === 'oneshot' && this._moveGrounded) {
          if (typeof this.refreshGround === 'function') this.refreshGround();
          pos.y = this.groundY;
        }
        this._finishPath();
        return;
      }
    } else {
      const step = stepLen;
      const nx = dx / dist;
      const nz = dz / dist;
      const distBefore = Math.hypot(target.x - pos.x, target.z - pos.z);
      if (typeof this.moveWithCollision === 'function') this.moveWithCollision(nx * step, nz * step);
      else { pos.x += nx * step; pos.z += nz * step; }
      // 循环移动贴地；一次性移动（飞行/跃/滑行）Y 由姿态模块控制，不钳地；
      // WP32：地面型位移防守（_moveGrounded）与循环移动同口径贴地。
      if (this._moveMode !== 'oneshot' || this._moveGrounded) { this.refreshGround(); pos.y = this.groundY; }

      this._moveWalkedLen += step;

      // C2 贴墙脱困：以"到目标距离是否缩短"判定卡住——侧滑沿墙面不算接近目标，
      // 避免被位移量误判为推进；phase 只升不降（BFS 成功后由脱困梯内部复位）。
      if (this._moveMode !== 'oneshot' && this.world) {
        const distAfter = Math.hypot(target.x - pos.x, target.z - pos.z);
        if (step > 1e-4 && distAfter >= distBefore - step * 0.05) this._stuck.frames++;
        else this._stuck.frames = 0;
        if (this._stuck.frames >= _STUCK_FRAMES) this._tryStuckEscape(dt, nx, nz, target);
      }

      if (this._moveStartFacing !== null && this._moveEndFacing !== null) {
        const progress = this._moveTotalLen > 0 ? Math.min(1, this._moveWalkedLen / this._moveTotalLen) : 0;
        this.facingAngle = this._moveStartFacing + (this._moveEndFacing - this._moveStartFacing) * progress;
        this.group.rotation.y = this.facingAngle;
      } else {
        const targetAngle = Math.atan2(nx, nz);
        let diff = targetAngle - this.facingAngle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.facingAngle += diff * Math.min(1, dt * 8);
        this.group.rotation.y = this.facingAngle;
      }
    }
  }

  /**
   * C2 贴墙脱困梯（不穿墙：所有侧移/重寻路都过 moveWithCollision / BFS 可通行判定）。
   *   phase 0：连续卡住先沿垂直前进方向小步侧移，两侧都贴墙再升级；
   *   phase 1：对当前路径终点重算 BFS，拿到绕行折线则替换剩余路径；
   *   phase 2：BFS 仍不可达 → 保持原直线，只告警一次，不死循环重寻。
   */
  _tryStuckEscape(dt, nx, nz, target) {
    const stuck = this._stuck;
    if (stuck.phase === 2 || !this.world) return;
    const pos = this.group.position;

    if (stuck.phase === 0) {
      const px = -nz, pz = nx;
      const sideStep = Math.min(0.5, this.moveSpeed * dt * 2.5);
      const beforeX = pos.x, beforeZ = pos.z;
      this.moveWithCollision(px * sideStep * stuck.sidestep, pz * sideStep * stuck.sidestep);
      let advanced = Math.hypot(pos.x - beforeX, pos.z - beforeZ);
      if (advanced < sideStep * 0.2) {
        // 当前侧贴墙：翻向另一侧再试
        stuck.sidestep *= -1;
        const bx2 = pos.x, bz2 = pos.z;
        this.moveWithCollision(px * sideStep * stuck.sidestep, pz * sideStep * stuck.sidestep);
        advanced = Math.hypot(pos.x - bx2, pos.z - bz2);
      }
      // 两侧都贴墙，或侧移持续足够帧仍未接近目标 → 升级 BFS 重寻路。
      if (advanced < sideStep * 0.2 || stuck.frames >= _STUCK_RETRY_FRAMES) stuck.phase = 1;
      return;
    }

    // phase 1：重算 BFS 绕行（同一段路径只重试一次，避免每帧膨胀寻路）。
    if (!stuck.retried) {
      const end = this.path[this.path.length - 1];
      let grid = null;
      try {
        grid = findPath(this.world, pos.x, pos.z, end.x, end.z, Math.floor(this.groundY));
      } catch (e) {
        console.warn('[VoxelCharacter] 脱困重寻路异常:', e && e.message);
      }
      if (grid && grid.length >= 2) {
        const pts = grid.map(([gx, gz]) => new THREE.Vector3(gx, this.groundY, gz));
        pts[pts.length - 1] = new THREE.Vector3(+end.x.toFixed(1), this.groundY, +end.z.toFixed(1));
        this.path = pts;
        this.pathIndex = 0;
        stuck.retried = true;
        stuck.phase = 0;
        stuck.frames = 0;
      } else {
        stuck.phase = 2;
        if (!stuck.warned) {
          console.warn('[VoxelCharacter] 脱困重寻路仍不可达，保持直线（贴墙边界）:',
            { x: +pos.x.toFixed(1), z: +pos.z.toFixed(1), ex: +end.x.toFixed(1), ez: +end.z.toFixed(1) });
          stuck.warned = true;
        }
      }
    }
  }

  /** 设置朝向角度（弧度）。 */
  setFacing(angle) {
    this.facingAngle = angle;
    this.group.rotation.y = angle;
  }
}

/* ============================================================
 * 批次5 兼容层导出（只做加载兼容，不伪造旧角色功能）
 * ------------------------------------------------------------
 * 旧链路文件（cut-player / game / studio / playback-test 等）在 import 期引用
 * 下列符号；v4 76 关节体系下旧角色管理器 / 皮肤表 / 关节映射尚未整体对齐，
 * 这里给出薄适配与占位常量，保证旧模块「加载不报错、不抛 undefined 符号」。
 * 真实多角色管理 / 换装皮肤体系待角色系统批次按 v4 重构。
 * ============================================================ */

// 关节映射表：真值源在 skeleton-manifest.js，这里按旧 characters.js 口径 re-export。
export { POSE_JOINT_MAP };

/**
 * 预设配色方案（源旧 characters.js 取值对齐；C3 已接入 v4 体素着色）。
 * 分区字段：head/hair/torso/chest/upperArm/foreArm/hand/thigh/shin/boot/
 * belt/shoulderPad/weapon/weaponGuard/name。
 * 取值域真源：本表；`VoxelCharacter.setSkin(skinName)` 按分区重着色现有体素 mesh，
 * 未覆盖分区回退 voxel.PALETTE 构造期默认色。outfit-panel 的皮肤下拉选项也由本表派生。
 * 注：none/soldier/xbot 是盔甲（服装网格）口径，与本表皮肤配色相互独立。
 */
export const CHARACTER_SKINS = Object.freeze({
  hero: {
    head: 0xFFCC99, hair: 0x4A2C17,
    torso: 0x3B82F6, chest: 0x2563EB,
    upperArm: 0x3B82F6, foreArm: 0x2D6BD6,
    hand: 0xFFCC99,
    thigh: 0x6B4226, shin: 0x5A3820,
    boot: 0x2D1810,
    belt: 0x1E293B, shoulderPad: 0x4A4A6E,
    weapon: 0xC0C0C0, weaponGuard: 0x8B4513,
    name: '英雄',
  },
  villager: {
    head: 0xFFCC99, hair: 0x5C2C0C,
    torso: 0x22C55E, chest: 0x16A34A,
    upperArm: 0x22C55E, foreArm: 0x1B9E4F,
    hand: 0xFFCC99,
    thigh: 0x6B4226, shin: 0x5A3820,
    boot: 0x3D2817,
    belt: 0x422006, shoulderPad: 0x5A6B3A,
    weapon: 0x8B4513, weaponGuard: 0x6B3410,
    name: '村民',
  },
  guard: {
    head: 0xFFCC99, hair: 0x1a1a1a,
    torso: 0x6B7280, chest: 0x4B5563,
    upperArm: 0x6B7280, foreArm: 0x5A6370,
    hand: 0xFFCC99,
    thigh: 0x4B5563, shin: 0x3B4553,
    boot: 0x1F2937,
    belt: 0x111827, shoulderPad: 0x374151,
    weapon: 0xA0A0A0, weaponGuard: 0x666666,
    name: '守卫',
  },
  wizard: {
    head: 0xFFCC99, hair: 0xE0E0E0,
    torso: 0x7C3AED, chest: 0x6D28D9,
    upperArm: 0x7C3AED, foreArm: 0x6B21F5,
    hand: 0xFFCC99,
    thigh: 0x4C1D95, shin: 0x3F1675,
    boot: 0x2E1065,
    belt: 0xFBBF24, shoulderPad: 0x5B21B6,
    weapon: 0x9333EA, weaponGuard: 0xFBBF24,
    name: '法师',
  },
  king: {
    head: 0xFFCC99, hair: 0xD4AF37,
    torso: 0xEAB308, chest: 0xCA8A04,
    upperArm: 0xEAB308, foreArm: 0xD4A007,
    hand: 0xFFCC99,
    thigh: 0xB91C1C, shin: 0x99171A,
    boot: 0x7F1D1D,
    belt: 0xD4AF37, shoulderPad: 0xA16207,
    weapon: 0xFFD700, weaponGuard: 0xD4AF37,
    name: '国王',
  },
  merchant: {
    head: 0xFFCC99, hair: 0x8B4513,
    torso: 0xEC4899, chest: 0xDB2777,
    upperArm: 0xEC4899, foreArm: 0xD63E8A,
    hand: 0xFFCC99,
    thigh: 0x6B4226, shin: 0x5A3820,
    boot: 0x3D2817,
    belt: 0xBE185D, shoulderPad: 0x9D174D,
    weapon: 0x8B4513, weaponGuard: 0x6B3410,
    name: '商人',
  },
});

/**
 * 兼容层角色管理器（旧 CharacterManager 接口薄适配）。
 *
 * 【待补】旧版 Manager 直接构造旧 VoxelCharacter 并持有世界引用，动作方法逐个
 * 委托给角色实例的 walkAlong / wave / attack 等旧引擎方法。v4 仅提供
 * VoxelCharacter（76 关节人偶），尚无旧版移动/动作引擎。这里：
 *   - 用 Map 维护 id → VoxelCharacter，spawn/get/remove/clear 可用；
 *   - 动作分发方法：实例上存在同名方法则透传，否则 no-op 占位，不抛错；
 *   - 朝向类方法（lookAt / setFacing）直接写 group.rotation.y；
 *   - 不重写旧世界躲避 / 寻路 / 动画状态机。
 * 多角色编排与旧动作接口待角色/动作库批次按 v4 对接。
 */
export class CharacterManager {
  constructor(scene) {
    this.scene = scene;
    this.characters = new Map();
    /** 体素世界引用占位（旧版用于建筑躲避）；v4 世界批次接入前为 null。 */
    this.world = null;
  }

  /** 注入世界引用：记录并同步到现有角色；后续 spawn 的角色在构造后挂接。 */
  setWorld(world) {
    this.world = world;
    for (const char of this.characters.values()) char.attachWorld(world);
  }

  spawn(id, skin, position, name = null, opts = {}) {
    if (this.characters.has(id)) this.remove(id);
    const char = new VoxelCharacter(this.scene);
    char.world = this.world || null;
    if (Array.isArray(position)) {
      char.group.position.set(position[0] || 0, position[1] || 0, position[2] || 0);
    }
    // C2：有世界时按地表高度贴地；调用方显式给了非基准 y 才以显式 y 为准。
    // 旧宏 Y=15 是旧平坦草原地面基准，v4 贴地高度按 x/z 地表取，不沿用旧绝对 Y。
    char.refreshGround();
    // y 哨兵：undefined/null/旧基准 15/0 都表示「贴地由地表决定」；只有显式非零高度才覆盖。
    const yRaw = Array.isArray(position) ? position[1] : undefined;
    const sentinelY = yRaw === undefined || yRaw === null || yRaw === 0 || isLegacyGroundY(yRaw);
    if (this.world && Array.isArray(position) && !sentinelY) {
      char.group.position.y = yRaw;
    }
    // C3：按皮肤名落地分区配色；取值域来自 CHARACTER_SKINS，未知值回退 PALETTE 基线。
    char.setSkin(skin || 'hero');
    // 显式皮肤标记：宏里写了 skin= 的角色不被主界面当前皮肤回灌覆盖。
    char.skinExplicit = !!opts.skinExplicit;
    if (name) char.skin = { ...(char.skin || {}), name };
    this.characters.set(id, char);
    return char;
  }

  get(id) { return this.characters.get(id); }

  remove(id) {
    const char = this.characters.get(id);
    if (char) {
      // 第 6 轮：先清角色身上的「外挂资源」，再摘 group。
      //   为什么需要这一步：真盔甲 wrapper 由 bind-pipeline 挂到 **scene**（因为要拿世界矩阵烘焙顶点），
      //   不是 char.group 的子节点 ⇒ `scene.remove(char.group)` 摘不掉它。
      //   seek 会重放 spawn_character → spawn 内部先 remove 再 new，
      //   于是旧 wrapper 留在 scene 里、骨骼还指着已死角色的 pivot：
      //   画面上是一具「不动的盔甲壳」，内存里是一条永不释放的引用链。
      //   2026-11-13 实测：spawn→挂甲→同 id 再 spawn，wrappers=1 且 orphan=1、liveBound=0。
      //   用 duck-typing 的 `disposeAttachments` 而不是直接认 `__cpArmorWrapper`：
      //   这里不该知道「盔甲」这个业务概念，只负责「角色死了，挂在它名下的东西一起走」。
      if (typeof char.disposeAttachments === 'function') {
        try { char.disposeAttachments(); } catch (e) { console.warn('[CharacterManager.remove] disposeAttachments 失败:', e && e.message); }
      }
      if (this.scene && char.group) this.scene.remove(char.group);
      this.characters.delete(id);
    }
  }

  clear() {
    for (const id of [...this.characters.keys()]) this.remove(id);
  }

  /**
   * 旧 Manager 动作方法名 → v4 动作运行时 id 映射。
   * 动作本体（84 个 js 文件）零改动；这里只做旧接口名到运行时 id 的翻译。
   */
  static _ACTION_ID = {
    wave: 'waving', attack: 'attacking', cast: 'casting', sit: 'sitting',
    stand: 'standing', jump: 'jumping', bow: 'bowing', nod: 'nodding',
    shakeHead: 'shaking_head', lookAround: 'looking_around', point: 'pointing',
    cheer: 'cheering', hit: 'hit', stagger: 'stagger', kneelCough: 'kneel_cough',
    talk: 'talk', pantOnKnee: 'pant_on_knee', fallBackStiff: 'fall_back_stiff', lieDown: 'lie_down',
    hangOffEdge: 'hang_off_edge', drawSword: 'draw_sword', sheatheSword: 'sheathe_sword',
    swordParry: 'sword_parry', bladeShatter: 'blade_shatter', plantStaff: 'plant_staff',
    whipLash: 'whip_lash', slamDesk: 'slam_desk', raiseFistHalf: 'raise_fist_half',
    pumpFist: 'pump_fist', throwHeadBackYell: 'throw_head_back_yell', comboAction: 'combo',
    dodge: 'dodge', shrug: 'shrugging', kick: 'kicking', uppercut: 'uppercutting',
    backstep: 'backstepping', stretch: 'stretching', throwWeapon: 'throwing',
    throwHeavyWeapon: 'throwing_heavy', parryKick: 'parry_kicking',
    dodgeWeapon: 'dodging_weapon',
  };

  /** 进入 v4 一次性/社交/战斗动作；opts 透传 duration/variant。进入动作前先退出静态定格。 */
  _enter(id, actionId, opts = {}) {
    const char = this.characters.get(id);
    if (!char) return;
    char.clearPose({ blend: false });
    enterAction(char, actionId, opts);
  }

  /** 进入 v4 基础层动作（走路/跑步），并启动水平位移驱动。 */
  _enterLocomotion(id, actionId, speed, heading, duration) {
    const char = this.characters.get(id);
    if (!char) return;
    char.clearPose({ blend: false });
    enterAction(char, actionId, duration !== null && duration !== undefined ? { duration } : undefined);
    startLocomotion(char, { speed: speed || 1.6, heading: heading !== undefined ? heading : char.facingAngle });
  }

  walk(id, path, speed, onComplete, intensity = 1.0, facingOpts = null, duration = null) {
    const char = this.characters.get(id);
    if (!char) return;
    char.clearPose({ blend: false });
    char.walkAlong(path, speed, onComplete, intensity, facingOpts, duration);
  }
  run(id, path, speed = 5, onComplete = null, intensity = 1.0, facingOpts = null, duration = null) {
    const char = this.characters.get(id);
    if (!char) return;
    char.clearPose({ blend: false });
    char.runAlong(path, speed, onComplete, intensity, facingOpts, duration);
  }
  oneShotMove(id, animState, path, duration = 1, variant = 'neutral', facingOpts = null, opts = null) {
    const char = this.characters.get(id);
    if (!char) return;
    char.clearPose({ blend: false });
    char.oneShotMoveAlong(animState, path, duration, variant, null, facingOpts, opts);
  }
  wave(id, duration, intensity = 1.0)      { this._enter(id, CharacterManager._ACTION_ID.wave, { duration }); }
  attack(id, duration, intensity = 1.0)   { this._enter(id, CharacterManager._ACTION_ID.attack, { duration }); }
  cast(id, duration)                       { this._enter(id, CharacterManager._ACTION_ID.cast, { duration }); }
  sit(id, intensity = 1.0)                { this._enter(id, CharacterManager._ACTION_ID.sit); }
  stand(id)                               { this._enter(id, CharacterManager._ACTION_ID.stand); }
  jump(id, duration)                      { this._enter(id, CharacterManager._ACTION_ID.jump, { duration }); }
  bow(id, duration)                       { this._enter(id, CharacterManager._ACTION_ID.bow, { duration }); }
  nod(id, duration)                        { this._enter(id, CharacterManager._ACTION_ID.nod, { duration }); }
  shakeHead(id, duration)                  { this._enter(id, CharacterManager._ACTION_ID.shakeHead, { duration }); }
  lookAround(id, duration)                 { this._enter(id, CharacterManager._ACTION_ID.lookAround, { duration }); }
  point(id, duration)                      { this._enter(id, CharacterManager._ACTION_ID.point, { duration }); }
  cheer(id, duration, intensity = 1.0)     { this._enter(id, CharacterManager._ACTION_ID.cheer, { duration }); }
  hit(id, duration)                        { this._enter(id, CharacterManager._ACTION_ID.hit, { duration }); }
  stagger(id, duration)                    { this._enter(id, CharacterManager._ACTION_ID.stagger, { duration }); }
  kneelCough(id, duration)                 { this._enter(id, CharacterManager._ACTION_ID.kneelCough, { duration }); }
  talk(id, duration)                       { this._enter(id, CharacterManager._ACTION_ID.talk, { duration }); }
  pantOnKnee(id, duration)                 { this._enter(id, CharacterManager._ACTION_ID.pantOnKnee, { duration }); }
  fallBackStiff(id, duration)              { this._enter(id, CharacterManager._ACTION_ID.fallBackStiff, { duration }); }
  lieDown(id, duration)                    { this._enter(id, CharacterManager._ACTION_ID.lieDown, { duration }); }
  hangOffEdge(id, duration)                { this._enter(id, CharacterManager._ACTION_ID.hangOffEdge, { duration }); }
  dodge(id, duration, dir)                  { this._enter(id, CharacterManager._ACTION_ID.dodge, { duration }); }
  throwWeapon(id, duration)                 { this._enter(id, CharacterManager._ACTION_ID.throwWeapon, { duration }); }
  playWeaponAction(id, animState, duration, opts){ this._enter(id, animState, { duration, ...(opts || {}) }); }

/**
 * W11 WP-02（B-03）：seek 后把角色当前一次性动作的播放钟拨到 windowElapsed 并求值一帧。
 * @returns {boolean} 是否找到角色并完成求值
 */
seekOneShot(id, windowElapsed, opts = {}) {
  const char = this.characters.get(id);
  if (!char) return false;
  return seekActionClock(char, windowElapsed, opts);
}
  throwHeavyWeapon(id, duration)            { this._enter(id, CharacterManager._ACTION_ID.throwHeavyWeapon, { duration }); }
  parryKick(id, duration)                   { this._enter(id, CharacterManager._ACTION_ID.parryKick, { duration }); }
  dodgeWeapon(id, duration)                 { this._enter(id, CharacterManager._ACTION_ID.dodgeWeapon, { duration }); }
  drawSword(id, duration)                  { this._enter(id, CharacterManager._ACTION_ID.drawSword, { duration }); }
  sheatheSword(id, duration)               { this._enter(id, CharacterManager._ACTION_ID.sheatheSword, { duration }); }
  swordParry(id, duration)                 { this._enter(id, CharacterManager._ACTION_ID.swordParry, { duration }); }
  bladeShatter(id, duration)               { this._enter(id, CharacterManager._ACTION_ID.bladeShatter, { duration }); }
  plantStaff(id, duration)                 { this._enter(id, CharacterManager._ACTION_ID.plantStaff, { duration }); }
  whipLash(id, duration)                   { this._enter(id, CharacterManager._ACTION_ID.whipLash, { duration }); }
  slamDesk(id, duration)                   { this._enter(id, CharacterManager._ACTION_ID.slamDesk, { duration }); }
  raiseFistHalf(id, duration)              { this._enter(id, CharacterManager._ACTION_ID.raiseFistHalf, { duration }); }
  pumpFist(id, duration)                   { this._enter(id, CharacterManager._ACTION_ID.pumpFist, { duration }); }
  throwHeadBackYell(id, duration)          { this._enter(id, CharacterManager._ACTION_ID.throwHeadBackYell, { duration }); }
  comboAction(id, duration)                { this._enter(id, CharacterManager._ACTION_ID.comboAction, { duration }); }
  idle(id)                                 { this.stop(id); }
  stop(id) {
    const char = this.characters.get(id);
    if (!char) return;
    char.stopWalking();
    stopAction(char);
    stopLocomotion(char);
  }
  shrug(id, duration)                      { this._enter(id, CharacterManager._ACTION_ID.shrug, { duration }); }
  kick(id, duration)                        { this._enter(id, CharacterManager._ACTION_ID.kick, { duration }); }
  uppercut(id, duration)                    { this._enter(id, CharacterManager._ACTION_ID.uppercut, { duration }); }
  backstep(id, duration)                    { this._enter(id, CharacterManager._ACTION_ID.backstep, { duration }); }
  showName(id, show = true)                 { const c = this.characters.get(id); if (c) c.showName(show); }
  stretch(id, duration)                     { this._enter(id, CharacterManager._ACTION_ID.stretch, { duration }); }
  setCombatBlend2D(id, x, y)               { const c = this.characters.get(id); if (c) c.setCombatBlend(x !== undefined ? x : 0.5); }
  setSocialBlend2D(id, x, y)                { const c = this.characters.get(id); if (c) c.setEmotionBlend(x !== undefined ? x : 0.5); }

  /** 直接设置角色朝向（弧度）。WP26-A：统一走 VoxelCharacter.setFacing，同步 facingAngle 与 group.rotation.y。 */
  setFacing(id, angle) {
    const char = this.characters.get(id);
    if (char && typeof char.setFacing === 'function') char.setFacing(angle);
    else if (char) { char.facingAngle = angle; char.group.rotation.y = angle; }
  }

  /** 朝向世界坐标点（atan2 坐标系，与旧版一致）。
   *  第100轮 W2：入参守卫——非法（非数组/缺分量/非有限/与自身重合）一律不写旋转，
   *  避免 `atan2(NaN,NaN)` 把 `rotation.y` 打成 NaN（角色全体网格不可见）。 */
  lookAt(id, pos) {
    const char = this.characters.get(id);
    if (!char || !char.group) return;
    if (!Array.isArray(pos) || pos.length < 3) return;
    if (!Number.isFinite(pos[0]) || !Number.isFinite(pos[2])) return;
    const dx = pos[0] - char.group.position.x;
    const dz = pos[2] - char.group.position.z;
    if (!Number.isFinite(dx) || !Number.isFinite(dz) || (dx === 0 && dz === 0)) return;
    const yaw = Math.atan2(dx, dz);
    if (!Number.isFinite(yaw)) return;
    if (typeof char.setFacing === 'function') char.setFacing(yaw);
    else { char.facingAngle = yaw; char.group.rotation.y = yaw; }
  }

  /**
   * 逐帧推进：先消费路径跟随折点，再按姿态模式分派——
   * 静态定格（poseMode）下跳过动作管线，逐帧回写 18 核心 pivot；其余走 tickAction。
   */
  updateAll(dt) {
    for (const char of this.characters.values()) {
      if (typeof char._syncExternalStance === 'function') char._syncExternalStance();
      if (char.isMoving) char._tickPath(dt);
      if (char.poseMode && char._staticJoints) {
        char._tickPoseTransition(dt);
        if (typeof char.refreshGround === 'function') char.refreshGround();
      } else {
        tickAction(char, dt);
      }
      // 【第38轮】素体 O 链驱动器：pivot 动画写入之后、渲染之前，把映射骨跟随到
      //   qP(t)∘K（解剖学关节旋转）。绑定管线返回 driver，调用方挂 char.__bodyRetarget。
      if (char.__bodyRetarget && typeof char.__bodyRetarget.tick === 'function') char.__bodyRetarget.tick();
    }
  }
}
