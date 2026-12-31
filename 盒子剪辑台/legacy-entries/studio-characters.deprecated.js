/**
 * 【已归档 deprecated · 2026-11-12】原路径 studio/js/characters.js
 * 归档理由：第 24 步收口复核，影棚工人已换成根 v4 VoxelCharacter
 * （../../js/characters.js，11 锚点 / 11 皮肤分区，76 pivot 骨架）；本旧 v3 角色副本
 * （旧 CharacterManager + 20+ 关节旧骨架）运行时零 import，仅同簇内部互引。
 * 冻结保留作为线索，不再被加载。
 */

/**
 * 体素角色系统 v3
 * 骨骼层级架构 + 20+关节 + 23种动画
 * 改进：正确骨骼父子层级、颈部/肩/腕/踝/腰新关节、更接近真实人体比例
 * 架构：group → waistPivot → bodyPivot → {neckPivot→headPivot, shoulder→arm→forearm→wrist}
 *                   waistPivot → {legPivot→shinPivot→anklePivot}
 */

import * as THREE from 'three';
import { isSolid } from '../studio/js/voxel.js';
import {
  applyEase, easeLerp, PoseSnapshot, TransitionBlender, TransitionConfig,
  SecondaryMotionSystem, MicroMotionSystem,
  getActionIntensity, getEasingForState,
  smoothDamp, damp, dampAngle,
  getActionCategory, isOneShotAction, isLoopingAction, isSameCategory,
  ACTION_CATEGORIES,
  NestedStateMachine,
  ProceduralBlendSpace1D, bracket1D,
  ProceduralBlendSpace2D,
} from './studio-animation-engine.deprecated.js';
import { POSE_JOINT_MAP } from './studio-skeleton-manifest.deprecated.js';

/* ============================================
   静态姿态关节映射表（applyPose / _applyPoseJoints 共用）
   关节名 → pivot 属性名
   ============================================ */
export { POSE_JOINT_MAP };

/* ============================================
   预设配色方案 v3 — 更丰富的分区着色
   ============================================ */
export const CHARACTER_SKINS = {
  hero: {
    head: 0xFFCC99, hair: 0x4A2C17,
    torso: 0x3B82F6, chest: 0x2563EB,   // 胸甲色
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
};

/* ============================================
   体素角色类 v3 — 骨骼层级架构
   ============================================ */
export class VoxelCharacter {
  constructor(scene, skinName = 'hero', position = new THREE.Vector3(0, 0, 0)) {
    this.scene = scene;
    this.skin = CHARACTER_SKINS[skinName] || CHARACTER_SKINS.hero;
    this.skinName = skinName;

    this.group = new THREE.Group();
    this.group.position.copy(position);

    this._buildBody();

    scene.add(this.group);
    console.log('[VoxelCharacter v3] 角色3创建:', {
      skin: skinName, position: position.toArray(),
      joints: this._jointCount,
    });

    // 动画状态
    this.state = 'idle';
    this.prevState = 'idle';
    this._time = 0;

    // walk
    this.walkPhase = 0;
    this.walkSpeed = 4;

    // wave
    this.wavePhase = 0;
    this.waveDuration = 0;
    this.waveElapsed = 0;

    // attack
    this.attackDuration = 0;
    this.attackElapsed = 0;
    this.attackStartX = 0;
    this.attackStartZ = 0;

    // cast
    this.castDuration = 0;
    this.castElapsed = 0;

    // ground reference for safety fallbacks
    this.groundY = 15;

    // jump
    this.jumpDuration = 0;
    this.jumpElapsed = 0;
    this.jumpStartY = null; // null = use group.position.y as ground reference

    // sit/stand
    this.isSitting = false;
    this.sitBlend = 0;
    this.sitTarget = 0;

    // bow
    this.bowDuration = 0;
    this.bowElapsed = 0;

    // nod
    this.nodDuration = 0;
    this.nodElapsed = 0;

    // shake head
    this.shakeHeadDuration = 0;
    this.shakeHeadElapsed = 0;

    // look around
    this.lookAroundDuration = 0;
    this.lookAroundElapsed = 0;

    // point
    this.pointDuration = 0;
    this.pointElapsed = 0;

    // cheer
    this.cheerDuration = 0;
    this.cheerElapsed = 0;

    // hit
    this.hitDuration = 0;
    this.hitElapsed = 0;
    this.hitStartY = null;

    // dodge
    this.dodgeDuration = 0;
    this.dodgeElapsed = 0;
    this.dodgeStartX = null;
    this.dodgeStartZ = 0;
    this.dodgeDir = 1;

    // shrug (v3 new)
    this.shrugDuration = 0;
    this.shrugElapsed = 0;

    // kick (v3 new)
    this.kickDuration = 0;
    this.kickElapsed = 0;
    this.kickStartY = 0;

    // uppercut (v3 new)
    this.uppercutDuration = 0;
    this.uppercutElapsed = 0;

    // backstep (v3 new)
    this.backstepDuration = 0;
    this.backstepElapsed = 0;
    this.backstepStartX = 0;
    this.backstepStartZ = 0;

    // stretch (v3 new)
    this.stretchDuration = 0;
    this.stretchElapsed = 0;

    // 过渡
    this.blendTime = 0;
    this.blendDuration = 0.25;

    // 路径移动
    this.path = null;
    this.pathIndex = 0;
    this.moveSpeed = 3;
    this.isMoving = false;
    this.moveCallback = null;

    // 朝向
    this.facingAngle = 0;

    // ====== v4 动画引擎系统 ======
    // 借鉴 animouse (jango-git/animouse) 的可配置过渡设计
    // 按状态对配置不同的过渡时间和缓动曲线，替代固定0.22秒
    this._transitionConfig = VoxelCharacter._buildDefaultTransitionConfig();
    this._blender = new TransitionBlender(0.22, this._transitionConfig);

    // ====== P6: 嵌套状态机 — 5大动作分类 ======
    // 顶层分类(locomotion/pose/social/emotion/combat) + 叶节点动作(22个)
    // 未显式配置的状态对，由状态机按分类规则给出默认过渡时长/模式；
    // 显式 TransitionConfig.set() 配置始终优先（在 getDuration/getMode 中先查显式）
    this._stateMachine = new NestedStateMachine();
    // 静态姿态模式（pose-studio输出的关节级控制）
    this.poseMode = false;
    this._poseJoints = null;
    this._poseTransition = null;  // pose 平滑过渡状态（applyPose/clearPose 带 transition 参数时使用）
    this._stateMachine.reset(this.state);
    this._transitionConfig.categoryDurationFallback =
      (from, to) => this._stateMachine.getTransitionDuration(from, to);
    this._transitionConfig.categoryModeFallback =
      (from, to) => this._stateMachine.getTransitionMode(from, to);
    /** P6: 最近一次状态切换的转换信息（调试/扩展用） */
    this._lastTransitionInfo = null;

    // ====== 夸张动作系统（Exaggeration） ======
    // _actionIntensity 作为夸张系数：1.0=标准幅度，>1.0=夸张放大
    // 由 Timeline._executeAction 预处理统一设置（所有 character_* 事件）
    this._actionIntensity = 1.0;
    // 夸张层缓存：idle 基准姿态（用于差值放大）+ 当前姿态快照
    this._exaggerationBase = new PoseSnapshot();
    this._exaggerationCur = new PoseSnapshot();
    this._exaggerationBaseReady = false;

    // ====== 建筑物躲避（碰撞滑移） ======
    // world 引用：用于路径移动时查询体素方块，撞到固体建筑/地形自动滑移绕开
    this.world = null;

    // 1D 移动混合空间 — 借鉴 Godot AnimationNodeBlendSpace1D
    // 速度轴: 0=idle, 1=walking（未来可扩展 running=2）
    this._moveBlendSpace = new ProceduralBlendSpace1D('speed', 0, 1);
    this._moveBlendSpace.addPoint('idle', 0);
    this._moveBlendSpace.addPoint('walking', 1);
    this._moveBlendPose = new PoseSnapshot();  // 用于捕获 idle 姿态进行混合

    // 1D 情绪混合空间 — idle(0) ↔ cheering(1)，按兴奋度混合
    // 用于庆祝、欢呼等场景，根据情绪强度连续混合，消除硬切感
    this._emotionBlendSpace = new ProceduralBlendSpace1D('excitement', 0, 1);
    this._emotionBlendSpace.addPoint('idle', 0);
    this._emotionBlendSpace.addPoint('cheering', 1);
    this._emotionBlendPose = new PoseSnapshot();  // 用于捕获 idle 姿态进行混合

    // 1D 战斗混合空间 — idle(0) ↔ attacking(1)，按攻击强度混合
    // 用于蓄势、轻击、重击等场景，根据攻击强度连续混合
    this._combatBlendSpace = new ProceduralBlendSpace1D('attackIntensity', 0, 1);
    this._combatBlendSpace.addPoint('idle', 0);
    this._combatBlendSpace.addPoint('attacking', 1);
    this._combatBlendPose = new PoseSnapshot();  // 用于捕获 idle 姿态进行混合

    // 1D 社交混合空间 — idle(0) ↔ waving(1)，按热情度混合
    // 用于打招呼、道别等场景，从冷淡的微挥到热情的高举
    this._waveBlendSpace = new ProceduralBlendSpace1D('warmth', 0, 1);
    this._waveBlendSpace.addPoint('idle', 0);
    this._waveBlendSpace.addPoint('waving', 1);
    this._waveBlendPose = new PoseSnapshot();  // 用于捕获 idle 姿态进行混合

    // 1D 姿态混合空间 — idle(0) ↔ sitting(1)，按放松度混合
    // 用于坐下、休息等场景，从站立到完全坐下
    this._sitBlendSpace = new ProceduralBlendSpace1D('relaxation', 0, 1);
    this._sitBlendSpace.addPoint('idle', 0);
    this._sitBlendSpace.addPoint('sitting', 1);
    this._sitBlendPose = new PoseSnapshot();  // 用于捕获 idle 姿态进行混合

    // 2D 混合空间 — idle/waving/cheering 三动作连续混合
    // X轴=社交热情度(0=冷淡, 1=热情), Y轴=兴奋度(0=平静, 1=兴奋)
    // 参考 Godot AnimationNodeBlendSpace2D，三角形加权插值
    this._blendSpace2D = new ProceduralBlendSpace2D('warmth', 'excitement');
    this._blendSpace2D.addPoint('idle', 0, 0);        // 冷淡+平静
    this._blendSpace2D.addPoint('waving', 1, 0);      // 热情+平静
    this._blendSpace2D.addPoint('cheering', 0.5, 1);  // 中等热情+兴奋
    this._blend2DPose1 = new PoseSnapshot();  // 捕获第一个动作姿态
    this._blend2DPose2 = new PoseSnapshot();  // 捕获第二个动作姿态
    this._blend2DPose3 = new PoseSnapshot();  // 捕获第三个动作姿态

    // P10: 2D 移动混合空间 — idle/walking/running 三动作连续混合
    // X轴=移动速度(0=静止, 1=行走), Y轴=冲刺强度(0=正常, 1=冲刺)
    // 用于静止→慢走→快跑的连续过渡，消除硬切感
    this._moveBlendSpace2D = new ProceduralBlendSpace2D('speed', 'sprint');
    this._moveBlendSpace2D.addPoint('idle', 0, 0);        // 静止
    this._moveBlendSpace2D.addPoint('walking', 1, 0);      // 行走
    this._moveBlendSpace2D.addPoint('running', 0.5, 1);    // 跑步
    this._moveBlend2DPose1 = new PoseSnapshot();  // 捕获 idle 姿态
    this._moveBlend2DPose2 = new PoseSnapshot();  // 捕获 walking 姿态

    // P12: 战斗类 2D 混合空间 — idle/attacking/kicking 三动作连续混合
    // X轴=攻击强度(0=戒备, 1=全力攻击), Y轴=踢腿倾向(0=拳法, 1=腿法)
    this._combatBlendSpace2D = new ProceduralBlendSpace2D('attackIntensity', 'kickBias');
    this._combatBlendSpace2D.addPoint('idle', 0, 0);          // 戒备姿态
    this._combatBlendSpace2D.addPoint('attacking', 1, 0);      // 拳法攻击
    this._combatBlendSpace2D.addPoint('kicking', 0.5, 1);      // 腿法踢击
    this._combatBlend2DPose1 = new PoseSnapshot();  // 捕获 idle 姿态
    this._combatBlend2DPose2 = new PoseSnapshot();  // 捕获 attacking 姿态
    this._combatBlend2DPose3 = new PoseSnapshot();  // 捕获 kicking 姿态

    // P12: 社交类扩展 2D 混合空间 — idle/waving/bowing 三动作连续混合
    // X轴=热情度(0=冷淡, 1=热情), Y轴=恭敬度(0=平等, 1=恭敬)
    this._socialBlendSpace2D = new ProceduralBlendSpace2D('warmth', 'respect');
    this._socialBlendSpace2D.addPoint('idle', 0, 0);        // 冷淡平静
    this._socialBlendSpace2D.addPoint('waving', 1, 0);      // 热情打招呼
    this._socialBlendSpace2D.addPoint('bowing', 0.5, 1);    // 恭敬行礼
    this._socialBlend2DPose1 = new PoseSnapshot();  // 捕获 idle 姿态
    this._socialBlend2DPose2 = new PoseSnapshot();  // 捕获 waving 姿态
    this._socialBlend2DPose3 = new PoseSnapshot();  // 捕获 bowing 姿态

    this._preFramePose = new PoseSnapshot();
    this._secondaryMotion = new SecondaryMotionSystem();
    this._microMotion = new MicroMotionSystem();
    this._currentEasing = 'easeInOutSine';
    this._transitioning = false;
  }

  /**
   * P6: 当前动作所属的顶层分类
   * @returns {string|null} locomotion/pose/social/emotion/combat
   */
  get stateCategory() {
    return this._stateMachine ? this._stateMachine.currentCategory : null;
  }

  /**
   * 构建默认的状态对过渡配置
   * 借鉴 animouse 的可配置过渡设计：不同动作对使用不同的过渡时长和曲线
   * 原则：
   *   - 循环动作之间（idle↔walking）：较长，柔和过渡
   *   - 一次性动作进入（attacking/waving）：较短，快速启动
   *   - 一次性动作退出：中等，自然回收
   *   - 姿态变化（sitting↔standing）：较长
   *   - 受击/闪避：极短，即时响应
   */
  static _buildDefaultTransitionConfig() {
    const cfg = new TransitionConfig();
    cfg.defaultDuration = 0.22;
    cfg.defaultCurve = 'easeInOutSine';

    // === 循环动作之间：柔和较长过渡 ===
    cfg.set('idle', 'walking', 0.30, 'easeInOutSine');
    cfg.set('idle', 'running', 0.35, 'easeInOutSine');
    cfg.set('walking', 'running', 0.20, 'easeInOutCubic');

    // === 一次性动作进入：快速启动 ===
    cfg.set('idle', 'waving', 0.15, 'easeOutCubic');
    cfg.set('idle', 'attacking', 0.10, 'easeOutCubic');
    cfg.set('idle', 'kicking', 0.10, 'easeOutCubic');
    cfg.set('idle', 'uppercutting', 0.10, 'easeOutCubic');
    cfg.set('idle', 'casting', 0.18, 'easeOutCubic');
    cfg.set('idle', 'jumping', 0.08, 'easeOutCubic');
    cfg.set('idle', 'cheering', 0.15, 'easeOutCubic');
    cfg.set('idle', 'pointing', 0.15, 'easeOutCubic');
    cfg.set('idle', 'bowing', 0.25, 'easeInOutSine');
    cfg.set('idle', 'nodding', 0.12, 'easeOutCubic');
    cfg.set('idle', 'shaking_head', 0.12, 'easeOutCubic');
    cfg.set('idle', 'looking_around', 0.15, 'easeOutCubic');
    cfg.set('idle', 'shrugging', 0.15, 'easeOutCubic');
    cfg.set('idle', 'stretching', 0.25, 'easeInOutSine');

    // === 一次性动作退出：自然回收（at_end 模式，等旧动作完成再过渡）===
    // 借鉴 Godot AnimationNodeStateMachineTransition.SwitchMode.AT_END
    // 避免一次性动作被中途打断导致动作不连贯
    cfg.set('waving', 'idle', 0.20, 'easeOutSine', 'at_end');
    cfg.set('attacking', 'idle', 0.25, 'easeOutSine', 'at_end');
    cfg.set('kicking', 'idle', 0.25, 'easeOutSine', 'at_end');
    cfg.set('uppercutting', 'idle', 0.25, 'easeOutSine', 'at_end');
    cfg.set('casting', 'idle', 0.30, 'easeOutSine', 'at_end');
    cfg.set('jumping', 'idle', 0.20, 'easeOutSine', 'at_end');
    cfg.set('cheering', 'idle', 0.25, 'easeOutSine', 'at_end');
    cfg.set('pointing', 'idle', 0.20, 'easeOutSine', 'at_end');
    cfg.set('bowing', 'idle', 0.30, 'easeInOutSine', 'at_end');
    cfg.set('stretching', 'idle', 0.30, 'easeInOutSine', 'at_end');
    cfg.set('nodding', 'idle', 0.15, 'easeOutSine', 'at_end');
    cfg.set('shaking_head', 'idle', 0.15, 'easeOutSine', 'at_end');
    cfg.set('looking_around', 'idle', 0.20, 'easeOutSine', 'at_end');
    cfg.set('shrugging', 'idle', 0.20, 'easeOutSine', 'at_end');

    // === 姿态变化：较长过渡 ===
    cfg.set('idle', 'sitting', 0.40, 'easeInOutCubic');
    cfg.set('sitting', 'idle', 0.40, 'easeInOutCubic');
    cfg.set('sitting', 'standing', 0.35, 'easeInOutCubic');
    cfg.set('standing', 'sitting', 0.35, 'easeInOutCubic');
    cfg.set('idle', 'standing', 0.30, 'easeInOutSine');

    // === 受击/闪避：极短即时响应（进入用 immediate，退出用 at_end）===
    cfg.set('idle', 'hit', 0.06, 'easeOutQuart');
    cfg.set('hit', 'idle', 0.20, 'easeOutSine', 'at_end');
    cfg.set('idle', 'dodge', 0.08, 'easeOutQuart');
    cfg.set('dodge', 'idle', 0.18, 'easeOutSine', 'at_end');
    cfg.set('idle', 'backstepping', 0.12, 'easeOutCubic');
    cfg.set('backstepping', 'idle', 0.20, 'easeOutSine', 'at_end');

    // === 行走相关动作之间：较短过渡 ===
    cfg.set('walking', 'backstepping', 0.15, 'easeInOutCubic');
    cfg.set('walking', 'dodge', 0.10, 'easeOutQuart');
    cfg.set('walking', 'jumping', 0.08, 'easeOutCubic');

    return cfg;
  }

  /* ============================================
     骨骼构建 v3 — 正确的层级架构
     ============================================ */
  _buildBody() {
    const s = 0.42;
    this._s = s;
    this._jointCount = 0;

    // 材质
    const mat = (color) => new THREE.MeshLambertMaterial({ color });
    const headMat = mat(this.skin.head);
    const hairMat = mat(this.skin.hair);
    const torsoMat = mat(this.skin.torso);
    const chestMat = mat(this.skin.chest);
    const upperArmMat = mat(this.skin.upperArm);
    const foreArmMat = mat(this.skin.foreArm);
    const handMat = mat(this.skin.hand);
    const thighMat = mat(this.skin.thigh);
    const shinMat = mat(this.skin.shin);
    const bootMat = mat(this.skin.boot);
    const beltMat = mat(this.skin.belt);
    const padMat = mat(this.skin.shoulderPad);
    const weaponMat = new THREE.MeshLambertMaterial({
      color: this.skin.weapon,
      emissive: this.skin.weapon,
      emissiveIntensity: 0.15,
    });
    const guardMat = mat(this.skin.weaponGuard);

    const mkBox = (w, h, d, m) => new THREE.Mesh(new THREE.BoxGeometry(s * w, s * h, s * d), m);

    /* ---- 比例参数（更接近真实人体，头:身 ≈ 1:6.5） ----
       总高 ≈ s*7.2 (脚底到头顶)
       脚踝 Y=0, 膝 Y≈s*1.3, 髋 Y≈s*2.65
       腰 Y≈s*2.65, 胸 Y≈s*4.5, 肩 Y≈s*4.7
       颈 Y≈s*4.9, 头中心 Y≈s*5.5, 头顶 Y≈s*6.2
    */

    // ====== waistPivot: 腰部枢纽（连接上身和下身） ======
    this.waistPivot = new THREE.Group();
    this.waistPivot.position.set(0, s * 2.925, 0);  // 修复：确保脚底在 Y=0
    this._jointCount++;

    // 骨盆
    const pelvisMesh = mkBox(1.3, 0.5, 0.7, beltMat);
    pelvisMesh.position.set(0, 0, 0);
    this.waistPivot.add(pelvisMesh);
    this.group.add(this.waistPivot);

    // ====== bodyPivot: 躯干（挂在 waistPivot 下） ======
    this.bodyPivot = new THREE.Group();
    this.bodyPivot.position.set(0, 0, 0);  // 相对 waistPivot
    this._jointCount++;
    this.waistPivot.add(this.bodyPivot);

    // 躯干主体（从骨盆到肩膀）
    const torsoMesh = mkBox(1.5, 2.0, 0.7, torsoMat);
    torsoMesh.position.set(0, s * 1.0, 0);  // 相对 waistPivot 向上
    this.bodyPivot.add(torsoMesh);

    // 胸甲装饰
    const chestMesh = mkBox(1.4, 0.8, 0.72, chestMat);
    chestMesh.position.set(0, s * 1.6, 0);
    this.bodyPivot.add(chestMesh);

    // 腰带
    const beltMesh = mkBox(1.55, 0.25, 0.72, beltMat);
    beltMesh.position.set(0, s * 0.15, 0);
    this.bodyPivot.add(beltMesh);

    // ====== neckPivot: 颈部（挂在 bodyPivot 下） ======
    this.neckPivot = new THREE.Group();
    this.neckPivot.position.set(0, s * 2.15, 0);  // 相对 bodyPivot
    this._jointCount++;
    this.bodyPivot.add(this.neckPivot);

    // 颈部方块
    const neckMesh = mkBox(0.5, 0.3, 0.5, headMat);
    neckMesh.position.set(0, s * 0.15, 0);
    this.neckPivot.add(neckMesh);

    // ====== headPivot: 头部（挂在 neckPivot 下） ======
    this.headPivot = new THREE.Group();
    this.headPivot.position.set(0, s * 0.3, 0);  // 相对 neckPivot
    this._jointCount++;
    this.neckPivot.add(this.headPivot);

    // 头部主体
    const headMesh = mkBox(1.3, 1.3, 1.3, headMat);
    headMesh.position.set(0, s * 0.65, 0);
    this.headPivot.add(headMesh);

    // 头发
    const hairMesh = mkBox(1.35, 0.4, 1.35, hairMat);
    hairMesh.position.set(0, s * 1.2, 0);
    this.headPivot.add(hairMesh);

    // 眼睛
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x222222 });
    const eyeGeo = new THREE.BoxGeometry(s * 0.2, s * 0.2, s * 0.08);
    const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
    leftEye.position.set(-s * 0.3, s * 0.7, s * 0.65);
    this.headPivot.add(leftEye);
    const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
    rightEye.position.set(s * 0.3, s * 0.7, s * 0.65);
    this.headPivot.add(rightEye);

    // 嘴
    const mouthGeo = new THREE.BoxGeometry(s * 0.35, s * 0.08, s * 0.08);
    const mouthMesh = new THREE.Mesh(mouthGeo, eyeMat);
    mouthMesh.position.set(0, s * 0.3, s * 0.65);
    this.headPivot.add(mouthMesh);

    // ====== 左肩 → 左臂 → 左前臂 → 左腕（全部挂在 bodyPivot 下） ======
    this._buildArm('left', 1, s, this.bodyPivot, {
      padMat, upperArmMat, foreArmMat, handMat,
      weaponMat, guardMat, mkBox, hasWeapon: false,
    });

    // ====== 右肩 → 右臂 → 右前臂 → 右腕 ======
    this._buildArm('right', -1, s, this.bodyPivot, {
      padMat, upperArmMat, foreArmMat, handMat,
      weaponMat, guardMat, mkBox, hasWeapon: true,
    });

    // ====== 左腿 → 左小腿 → 左踝（挂在 waistPivot 下） ======
    this._buildLeg('left', 1, s, this.waistPivot, {
      thighMat, shinMat, bootMat, mkBox,
    });

    // ====== 右腿 → 右小腿 → 右踝 ======
    this._buildLeg('right', -1, s, this.waistPivot, {
      thighMat, shinMat, bootMat, mkBox,
    });

    // 保存材质引用，供装备系统动态改色
    this._materials = {
      head: headMat, hair: hairMat, torso: torsoMat, chest: chestMat,
      upperArm: upperArmMat, foreArm: foreArmMat, hand: handMat,
      thigh: thighMat, shin: shinMat, boot: bootMat, belt: beltMat,
      shoulderPad: padMat, weapon: weaponMat, weaponGuard: guardMat,
    };

    // 名字标签
    this._createNameTag();
  }

  /** 构建手臂链：shoulderPivot → armPivot → forearmPivot → wristPivot */
  _buildArm(side, dir, s, parent, mats) {
    const shoulderX = s * 1.05 * dir;
    const shoulderY = s * 1.85;  // 相对 bodyPivot 的肩部高度

    // 肩关节
    const shoulderPivot = new THREE.Group();
    shoulderPivot.position.set(shoulderX, shoulderY, 0);
    this._jointCount++;
    parent.add(shoulderPivot);

    // 肩甲
    const padMesh = mats.mkBox(0.7, 0.4, 0.7, mats.padMat);
    padMesh.position.set(0, 0, 0);
    shoulderPivot.add(padMesh);

    // 上臂 pivot
    const armPivot = new THREE.Group();
    armPivot.position.set(0, -s * 0.15, 0);  // 稍微偏下
    this._jointCount++;
    shoulderPivot.add(armPivot);

    // 上臂方块（V9: +35%长度）
    const armMesh = mats.mkBox(0.55, 1.485, 0.55, mats.upperArmMat);
    armMesh.position.set(0, -s * 0.7425, 0);
    armPivot.add(armMesh);

    // 前臂 pivot（肘关节）
    const forearmPivot = new THREE.Group();
    forearmPivot.position.set(0, -s * 1.485, 0);
    this._jointCount++;
    armPivot.add(forearmPivot);

    // 前臂方块（V9: +35%长度）
    const forearmMesh = mats.mkBox(0.5, 1.35, 0.5, mats.foreArmMat);
    forearmMesh.position.set(0, -s * 0.675, 0);
    forearmPivot.add(forearmMesh);

    // 腕关节 pivot
    const wristPivot = new THREE.Group();
    wristPivot.position.set(0, -s * 1.25, 0);
    this._jointCount++;
    forearmPivot.add(wristPivot);

    // 手
    const handMesh = mats.mkBox(0.52, 0.4, 0.52, mats.handMat);
    handMesh.position.set(0, -s * 0.2, 0);
    wristPivot.add(handMesh);

    // 武器（仅右手）
    if (mats.hasWeapon) {
      const weaponGeo = new THREE.BoxGeometry(s * 0.12, s * 2.5, s * 0.12);
      const weaponMesh = new THREE.Mesh(weaponGeo, mats.weaponMat);
      weaponMesh.position.set(0, -s * 1.5, s * 0.1);
      wristPivot.add(weaponMesh);

      // 护手
      const guardMesh = mats.mkBox(0.5, 0.15, 0.5, mats.guardMat);
      guardMesh.position.set(0, -s * 0.35, s * 0.1);
      wristPivot.add(guardMesh);
    }

    // 保存引用
    const prefix = side;  // 'left' or 'right'
    this[`${prefix}ShoulderPivot`] = shoulderPivot;
    this[`${prefix}ArmPivot`] = armPivot;
    this[`${prefix}ForearmPivot`] = forearmPivot;
    this[`${prefix}WristPivot`] = wristPivot;
  }

  /** 构建腿部链：legPivot → shinPivot → anklePivot */
  _buildLeg(side, dir, s, parent, mats) {
    const hipX = s * 0.38 * dir;
    const hipY = -s * 0.1;  // 相对 waistPivot

    // 髋关节
    const legPivot = new THREE.Group();
    legPivot.position.set(hipX, hipY, 0);
    this._jointCount++;
    parent.add(legPivot);

    // 大腿方块（V9: +35%长度）
    const thighMesh = mats.mkBox(0.55, 1.755, 0.55, mats.thighMat);
    thighMesh.position.set(0, -s * 0.8775, 0);
    legPivot.add(thighMesh);

    // 膝关节
    const shinPivot = new THREE.Group();
    shinPivot.position.set(0, -s * 1.755, 0);
    this._jointCount++;
    legPivot.add(shinPivot);

    // 小腿方块（V9: +35%长度）
    const shinMesh = mats.mkBox(0.5, 1.62, 0.5, mats.shinMat);
    shinMesh.position.set(0, -s * 0.81, 0);
    shinPivot.add(shinMesh);

    // 踝关节
    const anklePivot = new THREE.Group();
    anklePivot.position.set(0, -s * 1.5, 0);
    this._jointCount++;
    shinPivot.add(anklePivot);

    // 靴子
    const bootMesh = mats.mkBox(0.55, 0.35, 0.85, mats.bootMat);
    bootMesh.position.set(0, -s * 0.15, s * 0.12);
    anklePivot.add(bootMesh);

    const prefix = side;
    this[`${prefix}LegPivot`] = legPivot;
    this[`${prefix}ShinPivot`] = shinPivot;
    this[`${prefix}AnklePivot`] = anklePivot;
  }

  /** 创建名字标签 */
  _createNameTag() {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.lineTo(248, 0);
    ctx.arcTo(256, 0, 256, 8, 8);
    ctx.lineTo(256, 56);
    ctx.arcTo(256, 64, 248, 64, 8);
    ctx.lineTo(8, 64);
    ctx.arcTo(0, 64, 0, 56, 8);
    ctx.lineTo(0, 8);
    ctx.arcTo(0, 0, 8, 0, 8);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(this.skin.name || '', 128, 42);

    const texture = new THREE.CanvasTexture(canvas);
    const spriteMat = new THREE.SpriteMaterial({ map: texture, transparent: true });
    this.nameSprite = new THREE.Sprite(spriteMat);
    this.nameSprite.scale.set(2.5, 0.6, 1);
    this.nameSprite.position.set(0, 3.0, 0);
    this.nameSprite.visible = false;
    this.group.add(this.nameSprite);
  }

  /** 显示/隐藏名字 */
  showName(show) {
    if (this.nameSprite) this.nameSprite.visible = show;
  }

  /** 应用装备颜色覆盖（overrides 形如 { hair, torso, weapon, boots, head, chest }） */
  applyEquipmentOverrides(overrides) {
    if (!this._materials || !overrides) return;
    const keyMap = { boots: 'boot', weaponGuard: 'weaponGuard' };
    for (const [part, color] of Object.entries(overrides)) {
      const key = keyMap[part] || part;
      const mat = this._materials[key];
      if (mat) mat.color.setHex(color);
    }
  }

  /** 设置位置 */
  setPosition(x, y, z) {
    this.group.position.set(x, y, z);
  }

  /** 设置朝向角度（弧度） */
  setFacing(angle) {
    this.facingAngle = angle;
    this.group.rotation.y = angle;
  }

  /**
   * 注入世界引用（建筑物躲避依赖）
   * @param {World} world - 体素世界实例
   */
  setWorld(world) {
    this.world = world;
  }

  /**
   * 检测某水平坐标处是否被固体方块阻挡（建筑/地形）
   * 检测身体占据的两层：脚层(groundY) 和 头层(groundY+1)
   * @param {number} x - 世界X坐标
   * @param {number} z - 世界Z坐标
   * @returns {boolean} true=被阻挡
   */
  _isBlockedAt(x, z) {
    if (!this.world) return false;
    const bx = Math.floor(x);
    const bz = Math.floor(z);
    const yFeet = Math.floor(this.groundY);
    const yHead = yFeet + 1;
    return isSolid(this.world.getBlock(bx, yFeet, bz)) ||
           isSolid(this.world.getBlock(bx, yHead, bz));
  }

  /** 沿路径行走 */
  // FIX-P1-16: 增加 intensity 参数，用于控制行走动画幅度（手臂摆动/身体起伏）
  // 风险：现有调用方传3个参数(waypoints, speed, onComplete)时，intensity取默认1.0，不影响行为
  // 盲点：intensity目前仅用于调整混合值，未直接控制骨骼动画幅度
  // 缓解：通过blendValue *= intensity间接影响动画幅度，与wave/attack的intensity语义一致
  walkAlong(waypoints, speed = 3, onComplete = null, intensity = 1.0) {
    if (waypoints.length < 1) return;
    this.path = waypoints.map(p => new THREE.Vector3(p[0], p[1], p[2]));
    this.pathIndex = 0;
    this.moveSpeed = speed;
    this.moveIntensity = intensity;
    // FIX-REVIEW-2: 与wave/attack接口一致，设置_actionIntensity供次级运动/微动作使用
    // 风险：直接调用mgr.walk()时_actionIntensity被覆盖，但这是预期行为
    // 盲点：如果cinematic.js预处理已设置了不同的intensity，这里会覆盖
    // 缓解：cinematic.js预处理在事件触发时设置，walkAlong在方法内设置，两者值相同（都来自action.intensity）
    this._actionIntensity = intensity;
    if (this._secondaryMotion) this._secondaryMotion.setStrength(intensity);
    if (this._microMotion) this._microMotion.setStrength(intensity);
    this.isMoving = true;
    this._changeState('walking');
    this.moveCallback = onComplete;
    // 1D 移动混合：根据行走速度自动设置混合值，intensity调整幅度
    // speed=1→0.33(慢速,更多idle), speed=2→0.67(中速), speed=3→1.0(快速,完全walking)
    const blendValue = Math.min(1, Math.max(0.2, speed / 3)) * Math.min(1.5, Math.max(0.3, intensity));
    this.setMoveBlend(Math.min(1, blendValue));

    // P11: 当速度较快时自动启用2D移动混合（idle/walking/running连续混合）
    // speed<=3: 仅用1D混合（idle-walking）
    // speed>3: 启用2D混合，y值随速度递增向running顶点靠近
    if (speed > 3 && this._moveBlendSpace2D) {
      const blend2dY = Math.min(1, (speed - 3) / 3);  // speed=3→0, speed=6→1
      const blend2dX = 0.5 + (1 - blend2dY) * 0.3;    // 从walking方向(0.8)向running顶点(0.5)过渡
      this.setMoveBlend2D(blend2dX, blend2dY);
    }
  }

  /** 停止移动 */
  stopWalking() {
    this.isMoving = false;
    this.path = null;
    this._changeState('idle');
    // FIX-P1-4: jumpStartY钳制到groundY，防止悬空时被设为空中位置导致越跳越高
    // 风险：如果角色站在高于groundY的平台上，jumpStartY会被错误拉低
    // 盲点：平台高度未被追踪
    // 缓解：取当前位置和groundY的较大值
    this.jumpStartY = Math.max(this.group.position.y, this.groundY);
    this._resetPose();
    // 停止移动时关闭 1D 移动混合
    this.setMoveBlend(null);
    // P10: 停止移动时关闭 2D 移动混合
    if (this._moveBlendSpace2D && this._moveBlendSpace2D.active) {
      this.disableMoveBlend2D();
    }
  }

  /**
   * P10: 跑步移动 — 类似于 walkAlong 但状态为 running
   * @param {Array} waypoints - 路径点数组 [[x,y,z], ...]
   * @param {number} speed - 移动速度（默认5，比walking快）
   * @param {Function} onComplete - 完成回调
   * @param {number} intensity - 动画强度（默认1.0）
   */
  runAlong(waypoints, speed = 5, onComplete = null, intensity = 1.0) {
    if (waypoints.length < 1) return;
    this.path = waypoints.map(p => new THREE.Vector3(p[0], p[1], p[2]));
    this.pathIndex = 0;
    this.moveSpeed = speed;
    this.moveIntensity = intensity;
    // FIX-REVIEW-2: 同walkAlong，设置_actionIntensity
    this._actionIntensity = intensity;
    if (this._secondaryMotion) this._secondaryMotion.setStrength(intensity);
    if (this._microMotion) this._microMotion.setStrength(intensity);
    this.isMoving = true;
    this._changeState('running');
    this.moveCallback = onComplete;
    // P10: 跑步时自动设置 2D 移动混合（running 顶点），intensity调整混合幅度
    if (this._moveBlendSpace2D) {
      const intensityClamped = Math.min(1.5, Math.max(0.3, intensity));
      this.setMoveBlend2D(0.5, Math.min(1, intensityClamped));  // running 顶点
    }
  }

  // ====== 动画触发方法 ======

  /**
   * P6: 状态切换统一入口 — 先经嵌套状态机记录分类/子状态转换，再写入 this.state
   * @param {string} newState - 目标叶节点动作
   * @returns {object} 转换信息 {fromCategory, toCategory, fromState, toState, sameCategory, transitionType}
   */
  _changeState(newState) {
    this._lastTransitionInfo = this._stateMachine.transitionTo(newState);
    this.state = newState;
    return this._lastTransitionInfo;
  }

  wave(duration = 2, intensity = 1.0) {
    this._changeState('waving');
    this.waveDuration = duration;
    this.waveElapsed = 0;
    // P7: 根据 intensity 自动设置社交混合空间
    // 映射：intensity 0.4~1.0 → waveBlend 0~1（线性映射）
    // intensity<0.4 时完全 idle（冷淡），intensity>=1.0 时完全 waving（热情）
    const blendValue = Math.min(1, Math.max(0, (intensity - 0.4) / 0.6));
    if (blendValue > 0.01) {
      this.setWaveBlend(blendValue);
    }
    // P12: 根据 intensity 自动设置社交类扩展 2D 混合（偏 idle-waving 边）
    this.setSocialBlend2D(Math.min(1, intensity), 0);
  }

  attack(duration = 1, intensity = 1.0) {
    this._changeState('attacking');
    this.attackDuration = duration;
    this.attackElapsed = 0;
    this.attackStartX = this.group.position.x;
    this.attackStartZ = this.group.position.z;
    // P5: 根据 intensity 自动设置战斗混合空间
    // 映射：intensity 0.5~1.3 → combatBlend 0~1（线性映射）
    // intensity<0.5 时完全 idle（戒备状态），intensity>=1.3 时完全 attacking
    const blendValue = Math.min(1, Math.max(0, (intensity - 0.5) / 0.8));
    if (blendValue > 0.01) {
      this.setCombatBlend(blendValue);
    }
    // P12: 根据 intensity 自动设置战斗类 2D 混合（偏 idle-attacking 边）
    this.setCombatBlend2D(Math.min(1, intensity), 0);
  }

  cast(duration = 2) {
    this._changeState('casting');
    this.castDuration = duration;
    this.castElapsed = 0;
    this.jumpStartY = this.group.position.y;
  }

  sit(intensity = 1.0) {
    this._changeState('sitting');
    this.isSitting = true;
    this.sitBlend = 0;
    this.sitTarget = 1;
    // P7: 根据 intensity 自动设置姿态混合空间
    // 映射：intensity 0.5~1.0 → sitBlend 0~1（线性映射）
    // intensity<0.5 时完全 idle（站立），intensity>=1.0 时完全 sitting（坐下）
    const blendValue = Math.min(1, Math.max(0, (intensity - 0.5) / 0.5));
    if (blendValue > 0.01) {
      this.setSitBlend(blendValue);
    }
  }

  stand() {
    if (this.isSitting) {
      this._changeState('standing');
      this.sitBlend = 1;
      this.sitTarget = 0;
      // P7: 站起时自动关闭姿态混合空间
      if (this._sitBlendSpace.active) {
        this.setSitBlend(null);
      }
    }
  }

  jump(duration = 1) {
    this._changeState('jumping');
    this.jumpDuration = duration;
    this.jumpElapsed = 0;
    this.jumpStartY = this.group.position.y;
  }

  bow(duration = 1.5) {
    this._changeState('bowing');
    this.bowDuration = duration;
    this.bowElapsed = 0;
    // P12: 自动设置社交类扩展 2D 混合到 bowing 顶点
    this.setSocialBlend2D(0.5, 1);
  }

  nod(duration = 1) {
    this._changeState('nodding');
    this.nodDuration = duration;
    this.nodElapsed = 0;
  }

  shakeHead(duration = 1) {
    this._changeState('shaking_head');
    this.shakeHeadDuration = duration;
    this.shakeHeadElapsed = 0;
  }

  lookAround(duration = 3) {
    this._changeState('looking_around');
    this.lookAroundDuration = duration;
    this.lookAroundElapsed = 0;
  }

  point(duration = 2) {
    this._changeState('pointing');
    this.pointDuration = duration;
    this.pointElapsed = 0;
  }

  cheer(duration = 2, intensity = 1.0) {
    this._changeState('cheering');
    this.cheerDuration = duration;
    this.cheerElapsed = 0;
    this.jumpStartY = this.group.position.y;
    // P5: 根据 intensity 自动设置情绪混合空间
    // 映射：intensity 0.3~1.0 → emotionBlend 0~1（线性映射）
    // intensity<0.3 时完全 idle（不混合），intensity>=1.0 时完全 cheering
    const blendValue = Math.min(1, Math.max(0, (intensity - 0.3) / 0.7));
    if (blendValue > 0.01) {
      this.setEmotionBlend(blendValue);
    }
  }

  hit(duration = 0.5) {
    this._changeState('hit');
    this.hitDuration = duration;
    this.hitElapsed = 0;
    this.hitStartY = this.group.position.y ?? this.groundY;
  }

  dodge(duration = 0.6, dir = 1) {
    this._changeState('dodge');
    this.dodgeDuration = duration;
    this.dodgeElapsed = 0;
    this.dodgeStartX = this.group.position.x ?? 0;
    this.dodgeStartZ = this.group.position.z;
    this.dodgeDir = dir;
  }

  // ====== v3 新增动画触发 ======

  shrug(duration = 1) {
    this._changeState('shrugging');
    this.shrugDuration = duration;
    this.shrugElapsed = 0;
  }

  kick(duration = 0.8) {
    this._changeState('kicking');
    this.kickDuration = duration;
    this.kickElapsed = 0;
    this.kickStartY = this.group.position.y;
    // P12: 自动设置战斗类 2D 混合到 kicking 顶点
    this.setCombatBlend2D(0.5, 1);
  }

  uppercut(duration = 1) {
    this._changeState('uppercutting');
    this.uppercutDuration = duration;
    this.uppercutElapsed = 0;
  }

  backstep(duration = 0.7) {
    this._changeState('backstepping');
    this.backstepDuration = duration;
    this.backstepElapsed = 0;
    this.backstepStartX = this.group.position.x;
    this.backstepStartZ = this.group.position.z;
  }

  stretch(duration = 2) {
    this._changeState('stretching');
    this.stretchDuration = duration;
    this.stretchElapsed = 0;
  }

  /**
   * 夸张动作层（Exaggeration Layer）—— 核心
   *
   * 语义：动作的"标准幅度"是以 rest pose（关节零位）为基准的偏离量。
   * 夸张 = 把该偏离量按 _actionIntensity 放大，同时钳制到人体关节极限，
   * 避免穿透身体（符合生理结构）。
   *
   * 公式：exaggerated = rest + (current - rest) × factor
   *       factor = 1 + (_actionIntensity - 1) × EXAGGERATION_GAIN
   *       rest ≈ 0（所有关节的 rest pose 是零位）
   * 因此等价于：exaggerated = current × factor，再逐关节钳制。
   *
   * 只对"动作类"状态（social/emotion/combat）生效；
   * locomotion（idle/walking/running）与 pose（sitting/standing）不夸张，
   * 因为它们要么是功能性移动、要么是放松姿态，放大反而失真。
   *
   * 每关节设独立的生理极限钳制（弧度），防止夸张过头。
   */
  _applyExaggeration() {
    if (!(this._actionIntensity > 1.0)) return;
    const cat = this._stateMachine.currentCategory || this._getStateCategory();
    if (cat === 'locomotion' || cat === 'pose') return;

    // 夸张增益：intensity=1→1.0（不变），intensity=2→1.6，intensity=3→2.2
    const EXAGGERATION_GAIN = 0.6;
    const factor = 1 + (this._actionIntensity - 1) * EXAGGERATION_GAIN;

    // 各关节的生理极限钳制（弧度），超出的部分会破坏人体结构
    const LIMITS = {
      waist: { x: 0.6, y: 0.9, z: 0.6 },
      body:  { x: 0.9, y: 0.5, z: 0.7 },
      neck:  { x: 0.7, y: 0.8, z: 0.7 },
      head:  { x: 0.7, y: 0.9, z: 0.6 },
      leftShoulder: { x: 3.0, y: 2.0, z: 3.0 },
      rightShoulder:{ x: 3.0, y: 2.0, z: 3.0 },
      leftArm:  { x: 2.5, y: 2.0, z: 2.5 },
      rightArm: { x: 2.5, y: 2.0, z: 2.5 },
      leftForearm: { x: 2.8, y: 2.0, z: 2.0 },
      rightForearm:{ x: 2.8, y: 2.0, z: 2.0 },
      leftWrist: { x: 1.2, y: 1.2, z: 1.2 },
      rightWrist:{ x: 1.2, y: 1.2, z: 1.2 },
      leftLeg:  { x: 2.0, y: 1.5, z: 1.2 },
      rightLeg: { x: 2.0, y: 1.5, z: 1.2 },
      leftShin: { x: 2.2, y: 0.5, z: 0.5 },
      rightShin:{ x: 2.2, y: 0.5, z: 0.5 },
      leftAnkle:{ x: 1.0, y: 0.5, z: 0.5 },
      rightAnkle:{x: 1.0, y: 0.5, z: 0.5 },
    };

    for (const [jointName, pivotName] of Object.entries(POSE_JOINT_MAP)) {
      const pivot = this[pivotName];
      if (!pivot) continue;
      const lim = LIMITS[jointName];
      if (!lim) continue;
      const rx = pivot.rotation.x, ry = pivot.rotation.y, rz = pivot.rotation.z;
      // 放大 + 钳制到生理极限
      pivot.rotation.x = Math.max(-lim.x, Math.min(lim.x, rx * factor));
      pivot.rotation.y = Math.max(-lim.y, Math.min(lim.y, ry * factor));
      pivot.rotation.z = Math.max(-lim.z, Math.min(lim.z, rz * factor));
    }
  }

  /** 获取当前状态的语义分类（供夸张层判断，避免依赖状态机实例） */
  _getStateCategory() {
    const map = {
      idle: 'locomotion', walking: 'locomotion', running: 'locomotion',
      sitting: 'pose', standing: 'pose',
      waving: 'social', nodding: 'social', shaking_head: 'social',
      looking_around: 'social', pointing: 'social', bowing: 'social', shrugging: 'social',
      cheering: 'emotion', stretching: 'emotion',
      attacking: 'combat', kicking: 'combat', uppercutting: 'combat', casting: 'combat',
      jumping: 'combat', hit: 'combat', dodge: 'combat', backstepping: 'combat',
    };
    return map[this.state] || 'locomotion';
  }

  /** 重置所有关节 v3 */
  _resetPose() {
    // 腰部
    this.waistPivot.rotation.set(0, 0, 0);
    this.waistPivot.position.set(0, this._s * 2.925, 0);  // 修复：确保脚底在 Y=0

    // 躯干
    this.bodyPivot.rotation.set(0, 0, 0);
    this.bodyPivot.position.set(0, 0, 0);

    // 颈部
    if (this.neckPivot) this.neckPivot.rotation.set(0, 0, 0);
    // 头部
    if (this.headPivot) this.headPivot.rotation.set(0, 0, 0);

    // 手臂链
    for (const side of ['left', 'right']) {
      const sp = this[`${side}ShoulderPivot`];
      const ap = this[`${side}ArmPivot`];
      const fp = this[`${side}ForearmPivot`];
      const wp = this[`${side}WristPivot`];
      if (sp) sp.rotation.set(0, 0, 0);
      if (ap) ap.rotation.set(0, 0, 0);
      if (fp) fp.rotation.set(0, 0, 0);
      if (wp) wp.rotation.set(0, 0, 0);
    }

    // 腿部链
    for (const side of ['left', 'right']) {
      const lp = this[`${side}LegPivot`];
      const sp = this[`${side}ShinPivot`];
      const ap = this[`${side}AnklePivot`];
      if (lp) lp.rotation.set(0, 0, 0);
      if (sp) sp.rotation.set(0, 0, 0);
      if (ap) ap.rotation.set(0, 0, 0);
    }

    // 保留 jumpStartY 作为地面基准，不清除
    // 确保 jumpStartY 始终有有效值，防止角色消失
    if (!this.jumpStartY) {
      this.jumpStartY = this.group.position.y;
    }

    // v4: 同步重置弹簧到归零姿态，防止弹簧残留旧值导致晃动
    if (this._secondaryMotion) {
      this._secondaryMotion.resetAll(this);
    }
  }

  /* ============================================
     v4 辅助方法
     ============================================ */

  /** 对进度值应用当前状态的缓动 */
  _ease(t) {
    return applyEase(t, this._currentEasing);
  }

  /** 缓动lerp：使用当前状态缓动类型 */
  _elerp(a, b, t) {
    return easeLerp(a, b, t, this._currentEasing);
  }

  /* ============================================
     每帧更新 v4 — 增强动画状态机
     架构：安全检查 → 路径移动 → [快照→状态机→过渡混合→弹簧→微动作]
     ============================================ */
  update(dt) {
    this._time += dt;

    // P6: 嵌套状态机同步 — 若外部/内部直接赋值了 this.state，同步到状态机
    // （保持向后兼容：直接 char.state = 'xxx' 仍然有效）
    if (this._stateMachine.currentState !== this.state) {
      this._stateMachine.transitionTo(this.state);
    }

    const s = this._s;

    // ---- 安全Y值钳制：防止角色掉入地下或飞上天 ----
    // FIX-P1-3: 原来只检查 y < groundY-1，现在双向钳制，上限设为 groundY+8（允许跳跃高度）
    // 风险：如果有合法的高空动作（如飞行）会被错误钳制；当前角色无飞行能力，8格上限足够跳跃
    // 盲点：地面高度可能随地形变化，目前 groundY 固定为15；若未来支持地形需改为动态查询
    // 缓解：上限留8格余量，跳跃峰值通常3-5格，不会误钳
    if (this.group.position.y < this.groundY - 1) {
      this.group.position.y = this.groundY;
    } else if (this.group.position.y > this.groundY + 8) {
      this.group.position.y = this.groundY + 8;
    }

    // ---- 路径移动 ----
    if (this.isMoving && this.path && this.pathIndex < this.path.length) {
      const target = this.path[this.pathIndex];
      const pos = this.group.position;
      const dx = target.x - pos.x;
      const dz = target.z - pos.z;
      const dist = Math.sqrt(dx * dx + dz * dz);

      if (dist < 0.15) {
        pos.x = target.x;
        pos.z = target.z;
        // FIX-P0-1: 到达路径点时Y值钳制到地面，不直接使用输入的target.y
        // 风险：如果路径设计需要上下坡/台阶，钳制会导致角色贴地而非沿路径高度
        // 盲点：输入路径点的Y值可能是有意设计的高度（如站在台子上）
        // 缓解：取 target.y 和 groundY 的较大值，允许高于地面的合法平台位置
        pos.y = Math.max(target.y, this.groundY);
        this.pathIndex++;
        if (this.pathIndex >= this.path.length) {
          this.isMoving = false;
          this.state = 'idle';
          // FIX-P1-4: jumpStartY钳制到groundY，防止悬空时越跳越高
          this.jumpStartY = Math.max(this.group.position.y, this.groundY);
          if (this.moveCallback) this.moveCallback();
        }
      } else {
        const step = Math.min(this.moveSpeed * dt, dist);
        const nx = dx / dist;
        const nz = dz / dist;
        // 建筑物躲避：轴向分离碰撞滑移（axis-separated collision sliding）
        // 把移动拆成 X/Z 两轴独立尝试：撞墙的轴被挡住，另一轴继续 → 角色沿墙面滑行
        // 无 world 引用时保持原行为（纯路径插值）
        if (this.world) {
          const tryX = pos.x + nx * step;
          const tryZ = pos.z + nz * step;
          const blockedX = this._isBlockedAt(tryX, pos.z);
          const blockedZ = this._isBlockedAt(pos.x, tryZ);
          if (!blockedX) pos.x = tryX;
          if (!blockedZ) pos.z = tryZ;
        } else {
          pos.x += nx * step;
          pos.z += nz * step;
        }
        // FIX-P0-2: 移动过程中持续将Y值钳制到地面，防止悬空累积
        // 风险：如果角色正在跳跃中同时移动，钳制会打断跳跃轨迹
        // 盲点：跳跃状态(jumping)下不应钳制Y值
        // 缓解：仅在非跳跃状态下钳制Y值；跳跃状态由跳跃动画逻辑控制Y
        if (this.state !== 'jumping') {
          pos.y = this.groundY;
        }
        const targetAngle = Math.atan2(nx, nz);
        let angleDiff = targetAngle - this.facingAngle;
        while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
        while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
        this.facingAngle += angleDiff * Math.min(1, dt * 8);
        this.group.rotation.y = this.facingAngle;
      }
    }

    // ====== 静态姿态模式（poseMode）======
    // 如果开启poseMode，直接应用预设的关节角度，跳过动态动画管线
    if (this.poseMode && this._poseJoints) {
      this._updatePoseTransition(dt);
      return;  // 跳过动画更新，保持静态姿态
    }

    // ====== v4 动画管线 ======

    // 1. 设置当前缓动类型
    this._currentEasing = getEasingForState(this.state);

    // 2. 过渡混合器：检测状态变化并捕获旧姿态（仅状态变化时捕获）
    // 2.1 检查过渡模式：如果是 at_end 模式，计算旧动作剩余时间作为覆盖过渡时间
    // 借鉴 Godot AnimationNodeStateMachineTransition.SwitchMode.AT_END
    let overrideDuration = null;
    if (this._blender.lastState !== null && this._blender.lastState !== this.state) {
      const mode = this._transitionConfig.getMode(this._blender.lastState, this.state);
      if (mode === 'at_end') {
        const remaining = this._getActionRemainingTime(this._blender.lastState);
        if (remaining > 0) {
          const configDuration = this._transitionConfig.getDuration(this._blender.lastState, this.state);
          overrideDuration = Math.max(configDuration, remaining);
        }
      }
    }
    const transitioning = this._blender.preUpdate(this, this.state, dt, overrideDuration);

    // 2.5 交叉淡入淡出（Crossfade）— 借鉴 animouse (jango-git/animouse)
    // 过渡期间同时运行新旧两个状态的动画逻辑，按权重混合关节旋转
    // 替代原来的"旧姿态冻结快照"，让过渡更自然连贯
    const oldState = this._blender._transitionFrom;
    const needCrossfade = transitioning && oldState && oldState !== this.state;

    // 把 switch-case 包装成局部函数，便于过渡期间调用两次（旧状态+新状态）
    const applyCurrentPose = () => {

    // 3. 运行动画状态机（switch-case设置关节旋转）
    switch (this.state) {

      case 'idle': {
        // v4: 增强idle — 多频率呼吸 + 重心微移 + 手臂有机摆动
        const t = this._time;
        // 主呼吸（慢）+ 次呼吸（快）= 更有机的胸腔起伏
        const breath = Math.sin(t * 1.5) * 0.018 + Math.sin(t * 3.2) * 0.005;
        this.bodyPivot.position.y = breath;
        // 头部有机微动（多频率叠加替代单频率sin）
        this.headPivot.rotation.x = Math.sin(t * 0.8) * 0.008 + Math.sin(t * 2.3) * 0.004;
        this.headPivot.rotation.z = Math.sin(t * 0.6) * 0.005;
        // 颈部独立微动
        this.neckPivot.rotation.y = Math.sin(t * 0.45) * 0.015;
        // 手臂自然摆动 — 使用不同频率避免对称机械感
        this.leftArmPivot.rotation.x = Math.sin(t * 0.7) * 0.025 + Math.sin(t * 1.9) * 0.008;
        this.rightArmPivot.rotation.x = -Math.sin(t * 0.7 + 0.3) * 0.025 - Math.sin(t * 1.9 + 0.5) * 0.008;
        // 肩部呼吸跟随
        this.leftShoulderPivot.rotation.x = Math.sin(t * 1.5) * 0.01;
        this.rightShoulderPivot.rotation.x = Math.sin(t * 1.5) * 0.01;
        break;
      }

      case 'walking': {
        this.walkPhase += dt * this.walkSpeed;
        const swing = Math.sin(this.walkPhase) * 0.7;
        const swingAbs = Math.abs(swing);
        // v4: 手臂前后摆动 + Z轴微展（更自然的行走摆臂）
        this.leftArmPivot.rotation.x = swing;
        this.rightArmPivot.rotation.x = -swing;
        this.leftArmPivot.rotation.z = swingAbs * 0.08;
        this.rightArmPivot.rotation.z = -swingAbs * 0.08;
        // 前臂微弯 — 弯曲量随摆动幅度变化（后摆臂更弯）
        this.leftForearmPivot.rotation.x = (swing > 0 ? swingAbs * 0.4 : swingAbs * 0.2) + 0.15;
        this.rightForearmPivot.rotation.x = (swing < 0 ? swingAbs * 0.4 : swingAbs * 0.2) + 0.15;
        // 腕关节自然微调
        this.leftWristPivot.rotation.x = -swingAbs * 0.12;
        this.rightWristPivot.rotation.x = -swingAbs * 0.12;
        // 腿部摆动
        this.leftLegPivot.rotation.x = -swing;
        this.rightLegPivot.rotation.x = swing;
        // 小腿弯曲 — 后腿弯更大（用平滑曲线替代max函数）
        this.leftShinPivot.rotation.x = Math.max(0, -swing) * 0.5 + Math.max(0, -swing) * Math.max(0, -swing) * 0.2;
        this.rightShinPivot.rotation.x = Math.max(0, swing) * 0.5 + Math.max(0, swing) * Math.max(0, swing) * 0.2;
        // 踝关节弯曲适应地面
        this.leftAnklePivot.rotation.x = Math.max(0, swing) * 0.2;
        this.rightAnklePivot.rotation.x = Math.max(0, -swing) * 0.2;
        // v4: 身体上下浮动 — 用cos替代abs(sin)消除V形尖角
        this.bodyPivot.position.y = (1 - Math.cos(this.walkPhase * 2)) * 0.06;
        this.bodyPivot.rotation.z = Math.sin(this.walkPhase) * 0.06;
        // v4: 行走时身体微前倾（重心前移，模拟动量）
        this.bodyPivot.rotation.x = 0.06;
        // v4: 肩部反向旋转（对侧手臂腿同步，自然行走韵律）
        this.leftShoulderPivot.rotation.z = swingAbs * 0.05;
        this.rightShoulderPivot.rotation.z = -swingAbs * 0.05;
        // 腰部微扭（行走时躯干自然扭转）
        this.waistPivot.rotation.y = Math.sin(this.walkPhase) * 0.05;
        // 颈部+头部微摆
        this.neckPivot.rotation.z = Math.sin(this.walkPhase) * 0.04;
        this.headPivot.rotation.z = Math.sin(this.walkPhase) * 0.02;
        break;
      }

      case 'running': {
        // P10: 跑步动作 — 基于 walking 但更快、更有力量
        // 特点：步频2x、手臂摆动更大、身体前倾、膝盖抬高、上下浮动更大
        this.walkPhase += dt * this.walkSpeed * 2.0;  // 步频2倍
        const swing = Math.sin(this.walkPhase) * 1.0;  // 摆动幅度更大
        const swingAbs = Math.abs(swing);
        // 手臂前后摆动更大 + Z轴展开
        this.leftArmPivot.rotation.x = swing * 1.2;
        this.rightArmPivot.rotation.x = -swing * 1.2;
        this.leftArmPivot.rotation.z = swingAbs * 0.12;
        this.rightArmPivot.rotation.z = -swingAbs * 0.12;
        // 前臂弯曲更大（跑步时手臂弯曲约90度）
        this.leftForearmPivot.rotation.x = 0.8 + swingAbs * 0.2;
        this.rightForearmPivot.rotation.x = 0.8 + swingAbs * 0.2;
        // 腕关节
        this.leftWristPivot.rotation.x = -swingAbs * 0.15;
        this.rightWristPivot.rotation.x = -swingAbs * 0.15;
        // 腿部摆动更大
        this.leftLegPivot.rotation.x = -swing * 1.1;
        this.rightLegPivot.rotation.x = swing * 1.1;
        // 小腿弯曲更大（膝盖抬高）
        this.leftShinPivot.rotation.x = Math.max(0, -swing) * 0.8 + Math.max(0, -swing) * Math.max(0, -swing) * 0.3;
        this.rightShinPivot.rotation.x = Math.max(0, swing) * 0.8 + Math.max(0, swing) * Math.max(0, swing) * 0.3;
        // 踝关节
        this.leftAnklePivot.rotation.x = Math.max(0, swing) * 0.3;
        this.rightAnklePivot.rotation.x = Math.max(0, -swing) * 0.3;
        // 身体上下浮动更大（跑步时有腾空阶段）
        this.bodyPivot.position.y = (1 - Math.cos(this.walkPhase * 2)) * 0.12;
        this.bodyPivot.rotation.z = Math.sin(this.walkPhase) * 0.08;
        // 身体前倾更大（冲刺姿态）
        this.bodyPivot.rotation.x = 0.15;
        // 肩部反向旋转更大
        this.leftShoulderPivot.rotation.z = swingAbs * 0.08;
        this.rightShoulderPivot.rotation.z = -swingAbs * 0.08;
        // 腰部扭转更大
        this.waistPivot.rotation.y = Math.sin(this.walkPhase) * 0.08;
        // 颈部+头部微低（冲刺时注视前方）
        this.neckPivot.rotation.x = 0.1;
        this.neckPivot.rotation.z = Math.sin(this.walkPhase) * 0.05;
        this.headPivot.rotation.x = 0.05;
        this.headPivot.rotation.z = Math.sin(this.walkPhase) * 0.03;
        break;
      }

      case 'waving': {
        this.waveElapsed += dt;
        this.wavePhase += dt * 6;
        // 右臂高举（通过肩关节）
        this.rightShoulderPivot.rotation.x = -Math.PI * 0.7;
        this.rightArmPivot.rotation.x = -Math.PI * 0.1;
        // 腕关节摆动
        this.rightWristPivot.rotation.z = Math.sin(this.wavePhase) * 0.6 - 0.2;
        this.rightForearmPivot.rotation.z = Math.sin(this.wavePhase) * 0.3 - 0.1;
        // 身体微微摇摆
        this.bodyPivot.rotation.z = Math.sin(this.wavePhase * 0.5) * 0.04;
        // 颈部跟随
        this.neckPivot.rotation.z = Math.sin(this.wavePhase * 0.5) * 0.03;
        if (this.waveElapsed >= this.waveDuration) {
          this.state = 'idle';
          this._resetPose();
          // P7: 动作结束时自动关闭社交混合空间
          if (this._waveBlendSpace.active) {
            this.setWaveBlend(null);
          }
        }
        break;
      }

      case 'attacking': {
        this.attackElapsed += dt;
        const p = this.attackElapsed / this.attackDuration;

        if (p < 0.25) {
          // 蓄力：腰部扭转+右臂后拉
          const t = p / 0.25;
          this.waistPivot.rotation.y = this._elerp(0, -0.35, t);
          this.rightShoulderPivot.rotation.x = this._elerp(0, 0.6, t);
          this.rightArmPivot.rotation.x = this._elerp(0, 0.8, t);
          this.rightForearmPivot.rotation.x = this._elerp(0, -1.2, t);
          this.rightWristPivot.rotation.x = this._elerp(0, -0.3, t);
          this.bodyPivot.rotation.x = this._elerp(0, -0.1, t);
          this.bodyPivot.position.z = this._elerp(0, 0.2, t);
          // 左臂保持平衡
          this.leftArmPivot.rotation.x = this._elerp(0, -0.3, t);
          this.leftForearmPivot.rotation.x = this._elerp(0, -0.5, t);
        } else if (p < 0.55) {
          // 挥砍：腰部回正+右臂前冲
          const t = (p - 0.25) / 0.30;
          this.waistPivot.rotation.y = this._elerp(-0.35, 0.25, t);
          this.rightShoulderPivot.rotation.x = this._elerp(0.6, -0.5, t);
          this.rightArmPivot.rotation.x = this._elerp(0.8, -1.4, t);
          this.rightForearmPivot.rotation.x = this._elerp(-1.2, 0.4, t);
          this.rightWristPivot.rotation.x = this._elerp(-0.3, 0.2, t);
          this.bodyPivot.rotation.x = this._elerp(-0.1, 0.2, t);
          this.bodyPivot.position.z = this._elerp(0.2, -0.4, t);
          // 前冲位移
          this.group.position.z = this.attackStartZ - t * 0.5;
          // 头部跟随
          this.neckPivot.rotation.x = this._elerp(0, 0.08, t);
        } else if (p < 0.85) {
          // 力尽保持
          const t = (p - 0.55) / 0.30;
          this.waistPivot.rotation.y = this._elerp(0.25, 0, t);
          this.rightShoulderPivot.rotation.x = this._elerp(-0.5, -0.2, t);
          this.rightArmPivot.rotation.x = this._elerp(-1.4, -0.8, t);
          this.rightForearmPivot.rotation.x = this._elerp(0.4, 0.2, t);
          this.bodyPivot.rotation.x = this._elerp(0.2, 0.05, t);
          this.bodyPivot.position.z = this._elerp(-0.4, 0, t);
          this.group.position.z = this._elerp(this.attackStartZ - 0.5, this.attackStartZ, t);
        } else {
          // 收招
          this._resetPose();
          this.group.position.x = this.attackStartX;
          this.group.position.z = this.attackStartZ;
        }

        if (this.attackElapsed >= this.attackDuration) {
          this.state = 'idle';
          this._resetPose();
          this.group.position.x = this.attackStartX;
          this.group.position.z = this.attackStartZ;
          // P5: 动作结束时自动关闭战斗混合空间
          if (this._combatBlendSpace.active) {
            this.setCombatBlend(null);
          }
        }
        break;
      }

      case 'casting': {
        this.castElapsed += dt;
        const p = this.castElapsed / this.castDuration;
        // v4: 用(1-cos)/2替代sin，悬浮更自然（无突然方向变化）
        const float = (1 - Math.cos(p * Math.PI * 3)) * 0.12;
        // 渐进式悬浮强度
        const intensity = applyEase(Math.min(p * 2, 1), 'easeInOutSine');

        // 悬浮
        this.group.position.y = (this.jumpStartY ?? this.group.position.y) + float * intensity;
        // v4: 双臂渐进上举（从体侧到头顶）
        const armRaise = this._elerp(0, -Math.PI * 0.7, intensity);
        this.leftShoulderPivot.rotation.x = armRaise;
        this.rightShoulderPivot.rotation.x = armRaise;
        this.leftArmPivot.rotation.x = this._elerp(0, -0.2, intensity);
        this.rightArmPivot.rotation.x = this._elerp(0, -0.2, intensity);
        // 前臂上举
        this.leftForearmPivot.rotation.x = this._elerp(0, -0.3, intensity);
        this.rightForearmPivot.rotation.x = this._elerp(0, -0.3, intensity);
        // v4: 腕关节旋转（施法手势）+ 前臂微颤（能量引导）
        const channelTremor = Math.sin(this._time * 12) * 0.08 * intensity;
        this.leftWristPivot.rotation.z = Math.sin(this._time * 8) * 0.3 * intensity + channelTremor;
        this.rightWristPivot.rotation.z = -Math.sin(this._time * 8) * 0.3 * intensity - channelTremor;
        this.leftWristPivot.rotation.x = channelTremor;
        this.rightWristPivot.rotation.x = channelTremor;
        // 头部仰起 — 渐进
        this.neckPivot.rotation.x = this._elerp(0, -0.2, intensity);
        this.headPivot.rotation.x = this._elerp(0, -0.15, intensity);
        // 身体微微后仰 + 施法时身体微摇
        this.bodyPivot.rotation.x = this._elerp(0, -0.05, intensity);
        this.bodyPivot.rotation.z = Math.sin(this._time * 2) * 0.03 * intensity;
        // v4: 腰部微扭（能量汇聚）
        this.waistPivot.rotation.y = Math.sin(this._time * 3) * 0.04 * intensity;

        if (this.castElapsed >= this.castDuration) {
          this.state = 'idle';
          this.group.position.y = this.jumpStartY ?? this.group.position.y;
          this._resetPose();
        }
        break;
      }

      case 'sitting': {
        // 平滑过渡到坐姿
        this.sitBlend = Math.min(1, this.sitBlend + dt * 4);
        const t = this.sitBlend;
        // 整体下降
        this.group.position.y = (this.jumpStartY ?? this.group.position.y) - t * 0.5;
        // 腿弯曲
        this.leftLegPivot.rotation.x = this._elerp(0, -Math.PI / 2, t);
        this.rightLegPivot.rotation.x = this._elerp(0, -Math.PI / 2, t);
        this.leftShinPivot.rotation.x = this._elerp(0, Math.PI / 2, t);
        this.rightShinPivot.rotation.x = this._elerp(0, Math.PI / 2, t);
        // 踝关节自然下垂
        this.leftAnklePivot.rotation.x = this._elerp(0, -0.3, t);
        this.rightAnklePivot.rotation.x = this._elerp(0, -0.3, t);
        // 身体微微前倾
        this.bodyPivot.rotation.x = this._elerp(0, 0.08, t);
        // 手臂放在膝上
        this.leftArmPivot.rotation.x = this._elerp(0, 0.4, t);
        this.rightArmPivot.rotation.x = this._elerp(0, 0.4, t);
        this.leftForearmPivot.rotation.x = this._elerp(0, -0.6, t);
        this.rightForearmPivot.rotation.x = this._elerp(0, -0.6, t);
        break;
      }

      case 'standing': {
        this.sitBlend = Math.max(0, this.sitBlend - dt * 4);
        const t = this.sitBlend;
        this.group.position.y = (this.jumpStartY ?? this.group.position.y) - t * 0.5;
        this.leftLegPivot.rotation.x = this._elerp(0, -Math.PI / 2, t);
        this.rightLegPivot.rotation.x = this._elerp(0, -Math.PI / 2, t);
        this.leftShinPivot.rotation.x = this._elerp(0, Math.PI / 2, t);
        this.rightShinPivot.rotation.x = this._elerp(0, Math.PI / 2, t);
        this.leftAnklePivot.rotation.x = this._elerp(0, -0.3, t);
        this.rightAnklePivot.rotation.x = this._elerp(0, -0.3, t);
        this.bodyPivot.rotation.x = this._elerp(0, 0.08, t);
        this.leftArmPivot.rotation.x = this._elerp(0, 0.4, t);
        this.rightArmPivot.rotation.x = this._elerp(0, 0.4, t);
        this.leftForearmPivot.rotation.x = this._elerp(0, -0.6, t);
        this.rightForearmPivot.rotation.x = this._elerp(0, -0.6, t);
        if (this.sitBlend <= 0) {
          this.isSitting = false;
          this.state = 'idle';
          this._resetPose();
        }
        break;
      }

      case 'jumping': {
        this.jumpElapsed += dt;
        const p = this.jumpElapsed / this.jumpDuration;

        if (p < 0.2) {
          // 蓄力下蹲
          const t = p / 0.2;
          this.leftLegPivot.rotation.x = this._elerp(0, 0.3, t);
          this.rightLegPivot.rotation.x = this._elerp(0, 0.3, t);
          this.leftShinPivot.rotation.x = this._elerp(0, 0.6, t);
          this.rightShinPivot.rotation.x = this._elerp(0, 0.6, t);
          this.bodyPivot.position.y = -t * 0.15;
        } else if (p < 0.7) {
          // 起跳+空中伸展
          const t = (p - 0.2) / 0.5;
          const arc = Math.sin(t * Math.PI) * 2.5;
          this.group.position.y = (this.jumpStartY ?? this.group.position.y) + arc;
          // 腿部伸展+微弯
          this.leftLegPivot.rotation.x = this._elerp(0.3, -0.2, t);
          this.rightLegPivot.rotation.x = this._elerp(0.3, -0.2, t);
          this.leftShinPivot.rotation.x = this._elerp(0.6, 0.3, t);
          this.rightShinPivot.rotation.x = this._elerp(0.6, 0.3, t);
          // 手臂上举
          this.leftShoulderPivot.rotation.x = this._elerp(0, -0.5, t);
          this.rightShoulderPivot.rotation.x = this._elerp(0, -0.5, t);
          this.leftArmPivot.rotation.x = this._elerp(0, -0.3, t);
          this.rightArmPivot.rotation.x = this._elerp(0, -0.3, t);
          // 身体伸展
          this.bodyPivot.position.y = this._elerp(-0.15, 0, t);
        } else {
          // 落地恢复
          const t = (p - 0.7) / 0.3;
          this.group.position.y = this.jumpStartY ?? this.group.position.y;
          this._resetPose();
          // 落地缓冲
          this.leftLegPivot.rotation.x = this._elerp(0, 0.2, Math.sin(t * Math.PI));
          this.rightLegPivot.rotation.x = this._elerp(0, 0.2, Math.sin(t * Math.PI));
          this.leftShinPivot.rotation.x = this._elerp(0, 0.3, Math.sin(t * Math.PI));
          this.rightShinPivot.rotation.x = this._elerp(0, 0.3, Math.sin(t * Math.PI));
        }

        if (this.jumpElapsed >= this.jumpDuration) {
          this.state = 'idle';
          this.group.position.y = this.jumpStartY ?? this.group.position.y;
          this._resetPose();
        }
        break;
      }

      case 'bowing': {
        this.bowElapsed += dt;
        const p = this.bowElapsed / this.bowDuration;
        // 弯腰鞠躬（通过腰部）
        const bow = Math.sin(Math.min(p, 1) * Math.PI) * 0.6;
        this.bodyPivot.rotation.x = bow;
        // 颈部跟随
        this.neckPivot.rotation.x = bow * 0.3;
        // 头部低垂
        this.headPivot.rotation.x = bow * 0.2;
        // 手臂自然下垂
        this.leftArmPivot.rotation.x = bow * 0.2;
        this.rightArmPivot.rotation.x = bow * 0.2;
        // 膝盖微弯
        this.leftLegPivot.rotation.x = bow * 0.1;
        this.rightLegPivot.rotation.x = bow * 0.1;

        if (this.bowElapsed >= this.bowDuration) {
          this.state = 'idle';
          this._resetPose();
        }
        break;
      }

      case 'nodding': {
        this.nodElapsed += dt;
        const p = this.nodElapsed / this.nodDuration;
        // 颈部上下运动（独立于头部）
        const nod = Math.sin(p * Math.PI * 4) * 0.25;
        this.neckPivot.rotation.x = nod;
        this.headPivot.rotation.x = nod * 0.4;

        if (this.nodElapsed >= this.nodDuration) {
          this.state = 'idle';
          this._resetPose();
        }
        break;
      }

      case 'shaking_head': {
        this.shakeHeadElapsed += dt;
        const p = this.shakeHeadElapsed / this.shakeHeadDuration;
        // 颈部左右摇（独立于身体）
        const shake = Math.sin(p * Math.PI * 6) * 0.3;
        this.neckPivot.rotation.y = shake;
        this.headPivot.rotation.y = shake * 0.3;

        if (this.shakeHeadElapsed >= this.shakeHeadDuration) {
          this.state = 'idle';
          this._resetPose();
        }
        break;
      }

      case 'looking_around': {
        this.lookAroundElapsed += dt;
        const p = this.lookAroundElapsed / this.lookAroundDuration;
        // 颈部Y轴旋转360度 + X轴微动
        this.neckPivot.rotation.y = Math.sin(p * Math.PI * 2) * 0.8;
        this.neckPivot.rotation.x = Math.sin(p * Math.PI * 6) * 0.1;
        this.headPivot.rotation.x = Math.sin(p * Math.PI * 4) * 0.05;

        if (this.lookAroundElapsed >= this.lookAroundDuration) {
          this.state = 'idle';
          this._resetPose();
        }
        break;
      }

      case 'pointing': {
        this.pointElapsed += dt;
        const p = this.pointElapsed / this.pointDuration;
        // 右臂前伸（肩+臂+腕）
        const point = Math.sin(Math.min(p, 1) * Math.PI * 0.5);
        this.rightShoulderPivot.rotation.x = -point * 1.2;
        this.rightArmPivot.rotation.x = -point * 0.3;
        this.rightForearmPivot.rotation.x = -point * 0.1;
        this.rightWristPivot.rotation.x = -point * 0.05;
        // 颈部+头部跟随指向
        this.neckPivot.rotation.x = -point * 0.1;

        if (this.pointElapsed >= this.pointDuration) {
          this.state = 'idle';
          this._resetPose();
        }
        break;
      }

      case 'cheering': {
        this.cheerElapsed += dt;
        const p = this.cheerElapsed / this.cheerDuration;
        // v4: 用(1-cos)/2替代abs(sin)消除V形尖角，弹跳更自然
        const bounce = (1 - Math.cos(p * Math.PI * 8)) * 0.15;
        this.group.position.y = (this.jumpStartY ?? this.group.position.y) + bounce;
        // 双臂高举（通过肩关节）— 加入轻微上下浮动
        const armBase = -Math.PI * 0.7;
        const armBob = Math.sin(p * Math.PI * 4) * 0.08;
        this.leftShoulderPivot.rotation.x = armBase + armBob;
        this.rightShoulderPivot.rotation.x = armBase + armBob;
        // 前臂摆动
        this.leftForearmPivot.rotation.z = Math.sin(p * Math.PI * 8) * 0.3;
        this.rightForearmPivot.rotation.z = -Math.sin(p * Math.PI * 8) * 0.3;
        // 腕关节上下
        this.leftWristPivot.rotation.x = Math.sin(p * Math.PI * 8) * 0.2;
        this.rightWristPivot.rotation.x = Math.sin(p * Math.PI * 8) * 0.2;
        // 头部上仰 — 加入跟随弹跳的微动
        this.neckPivot.rotation.x = -0.15 + Math.sin(p * Math.PI * 8) * 0.03;
        this.headPivot.rotation.x = -0.1;
        // 身体左右摇摆
        this.bodyPivot.rotation.z = Math.sin(p * Math.PI * 4) * 0.05;
        // v4: 腰部跟随弹跳微弯
        this.waistPivot.rotation.x = Math.sin(p * Math.PI * 8) * 0.03;

        if (this.cheerElapsed >= this.cheerDuration) {
          this.state = 'idle';
          this.group.position.y = this.jumpStartY ?? this.group.position.y;
          this._resetPose();
          // P5: 动作结束时自动关闭情绪混合空间
          if (this._emotionBlendSpace.active) {
            this.setEmotionBlend(null);
          }
        }
        break;
      }

      case 'hit': {
        this.hitElapsed += dt;
        const p = this.hitElapsed / this.hitDuration;
        // 身体后仰+下沉
        const recoil = Math.sin(Math.min(p, 1) * Math.PI);
        this.bodyPivot.rotation.x = -recoil * 0.3;
        this.group.position.y = (this.hitStartY ?? this.group.position.y) - recoil * 0.2;
        // 头部后仰
        this.neckPivot.rotation.x = -recoil * 0.3;
        this.headPivot.rotation.x = -recoil * 0.2;
        // 手臂张开
        this.leftArmPivot.rotation.x = -recoil * 0.5;
        this.rightArmPivot.rotation.x = -recoil * 0.5;
        this.leftShoulderPivot.rotation.z = recoil * 0.3;
        this.rightShoulderPivot.rotation.z = -recoil * 0.3;
        // 腿部弯曲（被打退）
        this.leftLegPivot.rotation.x = recoil * 0.2;
        this.rightLegPivot.rotation.x = recoil * 0.2;

        if (this.hitElapsed >= this.hitDuration) {
          this.state = 'idle';
          this.group.position.y = this.hitStartY ?? this.group.position.y;
          this._resetPose();
        }
        break;
      }

      case 'dodge': {
        this.dodgeElapsed += dt;
        const p = this.dodgeElapsed / this.dodgeDuration;
        const dodge = Math.sin(Math.min(p, 1) * Math.PI);
        // 侧向位移
        const offset = dodge * 1.2 * this.dodgeDir;
        this.group.position.x = (this.dodgeStartX ?? this.group.position.x) + offset;
        // 身体侧倾
        this.bodyPivot.rotation.z = -dodge * 0.3 * this.dodgeDir;
        this.waistPivot.rotation.z = -dodge * 0.2 * this.dodgeDir;
        // 腿部弯曲
        this.leftLegPivot.rotation.x = dodge * 0.3;
        this.rightLegPivot.rotation.x = dodge * 0.3;
        this.leftShinPivot.rotation.x = dodge * 0.2;
        this.rightShinPivot.rotation.x = dodge * 0.2;
        // 手臂收拢
        this.leftArmPivot.rotation.x = dodge * 0.4;
        this.rightArmPivot.rotation.x = dodge * 0.4;
        // 头部偏转
        this.neckPivot.rotation.z = -dodge * 0.15 * this.dodgeDir;

        if (this.dodgeElapsed >= this.dodgeDuration) {
          this.state = 'idle';
          this.group.position.x = this.dodgeStartX ?? this.group.position.x;
          this._resetPose();
        }
        break;
      }

      // ====== v3 新增动画 ======

      case 'shrugging': {
        this.shrugElapsed += dt;
        const p = this.shrugElapsed / this.shrugDuration;
        const shrug = Math.sin(Math.min(p, 1) * Math.PI);
        // 肩关节上耸（核心展示）
        this.leftShoulderPivot.rotation.z = shrug * 0.4;
        this.rightShoulderPivot.rotation.z = -shrug * 0.4;
        // 手臂微微外张
        this.leftArmPivot.rotation.z = shrug * 0.2;
        this.rightArmPivot.rotation.z = -shrug * 0.2;
        // 前臂微弯
        this.leftForearmPivot.rotation.x = shrug * 0.3;
        this.rightForearmPivot.rotation.x = shrug * 0.3;
        // 头部微侧
        this.neckPivot.rotation.z = Math.sin(this._time * 3) * 0.05;
        // 嘴部动作不可用，但身体微动
        this.bodyPivot.position.y = shrug * 0.05;

        if (this.shrugElapsed >= this.shrugDuration) {
          this.state = 'idle';
          this._resetPose();
        }
        break;
      }

      case 'kicking': {
        this.kickElapsed += dt;
        const p = this.kickElapsed / this.kickDuration;

        if (p < 0.35) {
          // 蓄力：抬腿
          const t = p / 0.35;
          this.rightLegPivot.rotation.x = this._elerp(0, -0.8, t);
          this.rightShinPivot.rotation.x = this._elerp(0, 0.6, t);
          this.rightAnklePivot.rotation.x = this._elerp(0, -0.3, t);
          // 身体后仰保持平衡
          this.bodyPivot.rotation.x = this._elerp(0, -0.1, t);
          // 左臂前摆
          this.leftArmPivot.rotation.x = this._elerp(0, -0.3, t);
        } else if (p < 0.65) {
          // 踢出：快速前踢
          const t = (p - 0.35) / 0.30;
          this.rightLegPivot.rotation.x = this._elerp(-0.8, -1.4, t);
          this.rightShinPivot.rotation.x = this._elerp(0.6, -0.2, t);
          this.rightAnklePivot.rotation.x = this._elerp(-0.3, 0.3, t);
          this.bodyPivot.rotation.x = this._elerp(-0.1, -0.15, t);
          // 右臂后摆
          this.rightArmPivot.rotation.x = this._elerp(0, 0.4, t);
        } else {
          // 收腿恢复
          const t = (p - 0.65) / 0.35;
          this._resetPose();
          this.rightLegPivot.rotation.x = this._elerp(-1.4, 0, Math.sin(t * Math.PI * 0.5));
        }

        if (this.kickElapsed >= this.kickDuration) {
          this.state = 'idle';
          this._resetPose();
        }
        break;
      }

      case 'uppercutting': {
        this.uppercutElapsed += dt;
        const p = this.uppercutElapsed / this.uppercutDuration;

        if (p < 0.3) {
          // 蓄力：下蹲+腰部扭转
          const t = p / 0.3;
          this.waistPivot.rotation.y = this._elerp(0, -0.3, t);
          this.leftLegPivot.rotation.x = this._elerp(0, 0.3, t);
          this.rightLegPivot.rotation.x = this._elerp(0, 0.3, t);
          this.leftShinPivot.rotation.x = this._elerp(0, 0.4, t);
          this.rightShinPivot.rotation.x = this._elerp(0, 0.4, t);
          this.bodyPivot.position.y = -t * 0.2;
          // 右臂下拉
          this.rightShoulderPivot.rotation.x = this._elerp(0, 0.5, t);
          this.rightArmPivot.rotation.x = this._elerp(0, 0.6, t);
          this.rightForearmPivot.rotation.x = this._elerp(0, -1.0, t);
        } else if (p < 0.6) {
          // 上勾：腰部猛转+右臂上冲
          const t = (p - 0.3) / 0.30;
          this.waistPivot.rotation.y = this._elerp(-0.3, 0.2, t);
          this.leftLegPivot.rotation.x = this._elerp(0.3, 0, t);
          this.rightLegPivot.rotation.x = this._elerp(0.3, 0, t);
          this.bodyPivot.position.y = this._elerp(-0.2, 0.1, t);
          this.rightShoulderPivot.rotation.x = this._elerp(0.5, -1.2, t);
          this.rightArmPivot.rotation.x = this._elerp(0.6, -0.5, t);
          this.rightForearmPivot.rotation.x = this._elerp(-1.0, -0.3, t);
          this.rightWristPivot.rotation.x = this._elerp(0, -0.2, t);
          // 跳起一点
          this.group.position.y = (this.jumpStartY ?? this.group.position.y) + Math.sin(t * Math.PI) * 0.3;
          // 颈部跟随
          this.neckPivot.rotation.x = this._elerp(0, 0.1, t);
        } else {
          // 收招
          const t = (p - 0.6) / 0.40;
          this._resetPose();
          this.group.position.y = this.jumpStartY ?? this.group.position.y;
        }

        if (this.uppercutElapsed >= this.uppercutDuration) {
          this.state = 'idle';
          this.group.position.y = this.jumpStartY ?? this.group.position.y;
          this._resetPose();
        }
        break;
      }

      case 'backstepping': {
        this.backstepElapsed += dt;
        const p = this.backstepElapsed / this.backstepDuration;

        if (p < 0.5) {
          // 后撤步：整体后移
          const t = p / 0.5;
          const step = Math.sin(t * Math.PI) * 0.8;
          this.group.position.z = this.backstepStartZ + step;
          // 后腿弯曲
          this.leftLegPivot.rotation.x = this._elerp(0, 0.4, t);
          this.leftShinPivot.rotation.x = this._elerp(0, 0.3, t);
          this.leftAnklePivot.rotation.x = this._elerp(0, 0.2, t);
          // 前腿伸直
          this.rightLegPivot.rotation.x = this._elerp(0, -0.2, t);
          // 身体后仰
          this.bodyPivot.rotation.x = this._elerp(0, -0.08, t);
          // 手臂前伸保持平衡
          this.leftArmPivot.rotation.x = this._elerp(0, -0.3, t);
          this.rightArmPivot.rotation.x = this._elerp(0, -0.3, t);
        } else {
          // 恢复
          const t = (p - 0.5) / 0.5;
          this._resetPose();
          this.group.position.z = this._elerp(this.backstepStartZ + 0.8, this.backstepStartZ, t);
        }

        if (this.backstepElapsed >= this.backstepDuration) {
          this.state = 'idle';
          this.group.position.z = this.backstepStartZ;
          this._resetPose();
        }
        break;
      }

      case 'stretching': {
        this.stretchElapsed += dt;
        const p = this.stretchElapsed / this.stretchDuration;
        const stretch = Math.sin(Math.min(p, 1) * Math.PI);

        // 双臂上举伸展（肩关节完全打开）
        this.leftShoulderPivot.rotation.x = -stretch * Math.PI * 0.8;
        this.rightShoulderPivot.rotation.x = -stretch * Math.PI * 0.8;
        // 前臂伸直
        this.leftForearmPivot.rotation.x = -stretch * 0.1;
        this.rightForearmPivot.rotation.x = -stretch * 0.1;
        // 腕关节后弯
        this.leftWristPivot.rotation.x = stretch * 0.15;
        this.rightWristPivot.rotation.x = stretch * 0.15;
        // 腰部伸展（后仰）
        this.bodyPivot.rotation.x = -stretch * 0.1;
        this.waistPivot.rotation.x = -stretch * 0.05;
        // 头部上仰
        this.neckPivot.rotation.x = -stretch * 0.2;
        this.headPivot.rotation.x = -stretch * 0.15;
        // 微微踮脚
        this.leftAnklePivot.rotation.x = -stretch * 0.15;
        this.rightAnklePivot.rotation.x = -stretch * 0.15;

        if (this.stretchElapsed >= this.stretchDuration) {
          this.state = 'idle';
          this._resetPose();
        }
        break;
      }

    } // end switch

    }; // end applyCurrentPose

    // 交叉淡入淡出（Crossfade）：过渡期间先运行旧状态动画并捕获姿态，再运行新状态
    // 这样旧姿态在过渡期间也在持续动画，而不是冻结在快照上
    if (needCrossfade) {
      // 备份动画状态变量（时间进度等），防止旧状态通道污染新状态的时间线
      const stateBackup = this._backupAnimationState();
      const savedState = this.state;
      // 临时切换到旧状态，运行旧状态的动画逻辑
      this.state = oldState;
      applyCurrentPose();
      // 每帧重新捕获旧姿态，让旧姿态在过渡期间也"活着"
      this._blender.fromPose.capture(this);
      // 恢复状态变量和当前状态
      this._restoreAnimationState(stateBackup);
      this.state = savedState;
    }

    // 运行新状态动画（正常通道）
    applyCurrentPose();

    // ====== 1D 移动混合空间 — 借鉴 Godot AnimationNodeBlendSpace1D ======
    // 当移动混合激活且当前状态为 walking 时，额外运行 idle 姿态并按速度权重混合
    // 效果：速度=0 完全 idle，速度=1 完全 walking，中间值连续混合，消除硬切感
    if (this._moveBlendSpace.active && this.state === 'walking') {
      const weights = this._moveBlendSpace.getWeights();
      const idleEntry = weights.find(w => w.name === 'idle');
      if (idleEntry && idleEntry.weight > 0.001) {
        // 备份状态变量，防止 idle 通道污染 walking 的时间进度
        const stateBackup = this._backupAnimationState();
        const savedState = this.state;
        // 运行 idle 姿态
        this.state = 'idle';
        applyCurrentPose();
        // 捕获 idle 姿态
        this._moveBlendPose.capture(this);
        // 恢复状态变量和当前状态
        this._restoreAnimationState(stateBackup);
        this.state = savedState;
        // 重新运行 walking 姿态（覆盖关节旋转）
        applyCurrentPose();
        // 按 idle 权重混合 idle 姿态到当前 walking 姿态
        this._moveBlendPose.blendToward(this, idleEntry.weight);
      }
    }

    // 当情绪混合激活且当前状态为 cheering 时，额外运行 idle 姿态并按兴奋度权重混合
    // 效果：兴奋度=0 完全 idle，兴奋度=1 完全 cheering，中间值连续混合
    if (this._emotionBlendSpace.active && this.state === 'cheering') {
      const weights = this._emotionBlendSpace.getWeights();
      const idleEntry = weights.find(w => w.name === 'idle');
      if (idleEntry && idleEntry.weight > 0.001) {
        // 备份状态变量，防止 idle 通道污染 cheering 的时间进度
        const stateBackup = this._backupAnimationState();
        const savedState = this.state;
        // 运行 idle 姿态
        this.state = 'idle';
        applyCurrentPose();
        // 捕获 idle 姿态
        this._emotionBlendPose.capture(this);
        // 恢复状态变量和当前状态
        this._restoreAnimationState(stateBackup);
        this.state = savedState;
        // 重新运行 cheering 姿态（覆盖关节旋转）
        applyCurrentPose();
        // 按 idle 权重混合 idle 姿态到当前 cheering 姿态
        this._emotionBlendPose.blendToward(this, idleEntry.weight);
      }
    }

    // 当战斗混合激活且当前状态为 attacking 时，额外运行 idle 姿态并按攻击强度权重混合
    // 效果：攻击强度=0 完全 idle，攻击强度=1 完全 attacking，中间值连续混合
    if (this._combatBlendSpace.active && this.state === 'attacking') {
      const weights = this._combatBlendSpace.getWeights();
      const idleEntry = weights.find(w => w.name === 'idle');
      if (idleEntry && idleEntry.weight > 0.001) {
        // 备份状态变量，防止 idle 通道污染 attacking 的时间进度
        const stateBackup = this._backupAnimationState();
        const savedState = this.state;
        // 运行 idle 姿态
        this.state = 'idle';
        applyCurrentPose();
        // 捕获 idle 姿态
        this._combatBlendPose.capture(this);
        // 恢复状态变量和当前状态
        this._restoreAnimationState(stateBackup);
        this.state = savedState;
        // 重新运行 attacking 姿态（覆盖关节旋转）
        applyCurrentPose();
        // 按 idle 权重混合 idle 姿态到当前 attacking 姿态
        this._combatBlendPose.blendToward(this, idleEntry.weight);
      }
    }

    // 当社交混合激活且当前状态为 waving 时，额外运行 idle 姿态并按热情度权重混合
    // 效果：热情度=0 完全 idle，热情度=1 完全 waving，中间值连续混合
    if (this._waveBlendSpace.active && this.state === 'waving') {
      const weights = this._waveBlendSpace.getWeights();
      const idleEntry = weights.find(w => w.name === 'idle');
      if (idleEntry && idleEntry.weight > 0.001) {
        const stateBackup = this._backupAnimationState();
        const savedState = this.state;
        this.state = 'idle';
        applyCurrentPose();
        this._waveBlendPose.capture(this);
        this._restoreAnimationState(stateBackup);
        this.state = savedState;
        applyCurrentPose();
        this._waveBlendPose.blendToward(this, idleEntry.weight);
      }
    }

    // 当姿态混合激活且当前状态为 sitting 时，额外运行 idle 姿态并按放松度权重混合
    // 效果：放松度=0 完全 idle（站立），放松度=1 完全 sitting（坐下），中间值连续混合
    if (this._sitBlendSpace.active && this.state === 'sitting') {
      const weights = this._sitBlendSpace.getWeights();
      const idleEntry = weights.find(w => w.name === 'idle');
      if (idleEntry && idleEntry.weight > 0.001) {
        const stateBackup = this._backupAnimationState();
        const savedState = this.state;
        this.state = 'idle';
        applyCurrentPose();
        this._sitBlendPose.capture(this);
        this._restoreAnimationState(stateBackup);
        this.state = savedState;
        applyCurrentPose();
        this._sitBlendPose.blendToward(this, idleEntry.weight);
      }
    }

    // 当 2D 混合空间激活时，执行 idle/waving/cheering 三动作连续混合
    // 参考 Godot AnimationNodeBlendSpace2D，三角形加权插值
    if (this._blendSpace2D.active) {
      const weights = this._blendSpace2D.getWeights();
      if (weights.length > 0) {
        // 备份状态变量
        const stateBackup = this._backupAnimationState();
        const savedState = this.state;

        // 运行 idle，捕获姿态
        this.state = 'idle';
        applyCurrentPose();
        this._blend2DPose1.capture(this);

        // 恢复状态变量，运行 waving，捕获姿态
        this._restoreAnimationState(stateBackup);
        this.state = 'waving';
        this.waveElapsed = 0.5;
        this.waveDuration = 2;
        applyCurrentPose();
        this._blend2DPose2.capture(this);

        // 恢复状态变量，运行 cheering 作为当前姿态
        this._restoreAnimationState(stateBackup);
        this.state = 'cheering';
        this.cheerElapsed = 0.5;
        this.cheerDuration = 2;
        applyCurrentPose();

        // 按权重混合 idle 和 waving 姿态到当前 cheering 姿态
        for (const w of weights) {
          if (w.name === 'idle' && w.weight > 0.001) {
            this._blend2DPose1.blendToward(this, w.weight);
          } else if (w.name === 'waving' && w.weight > 0.001) {
            this._blend2DPose2.blendToward(this, w.weight);
          }
        }

        // 找到权重最大的动作，保持该状态（避免恢复 idle 后 v4 管线重置姿态）
        let maxWeightAction = savedState;
        let maxWeight = 0;
        for (const w of weights) {
          if (w.weight > maxWeight) {
            maxWeight = w.weight;
            maxWeightAction = w.name;
          }
        }

        // 最后恢复状态变量，但保持权重最大的动作状态
        this._restoreAnimationState(stateBackup);
        this.state = maxWeightAction;
      }
    }

    // P10: 当 2D 移动混合空间激活且状态为 walking/running 时，执行三动作连续混合
    // idle/walking/running，参考 Godot AnimationNodeBlendSpace2D
    if (this._moveBlendSpace2D.active && (this.state === 'walking' || this.state === 'running')) {
      const weights = this._moveBlendSpace2D.getWeights();
      if (weights.length > 0) {
        // 备份状态变量
        const stateBackup = this._backupAnimationState();
        const savedState = this.state;

        // 运行 idle，捕获姿态
        this.state = 'idle';
        applyCurrentPose();
        this._moveBlend2DPose1.capture(this);

        // 恢复状态变量，运行 walking，捕获姿态
        this._restoreAnimationState(stateBackup);
        this.state = 'walking';
        this.walkPhase = stateBackup.walkPhase || 0;
        this.walkSpeed = stateBackup.walkSpeed || 3;
        applyCurrentPose();
        this._moveBlend2DPose2.capture(this);

        // 恢复状态变量，运行 running 作为当前姿态
        this._restoreAnimationState(stateBackup);
        this.state = 'running';
        this.walkPhase = stateBackup.walkPhase || 0;
        this.walkSpeed = stateBackup.walkSpeed || 3;
        applyCurrentPose();

        // 按权重混合 idle 和 walking 姿态到当前 running 姿态
        for (const w of weights) {
          if (w.name === 'idle' && w.weight > 0.001) {
            this._moveBlend2DPose1.blendToward(this, w.weight);
          } else if (w.name === 'walking' && w.weight > 0.001) {
            this._moveBlend2DPose2.blendToward(this, w.weight);
          }
        }

        // 恢复状态变量和原始状态（不改变 state，确保下一帧继续执行混合）
        this._restoreAnimationState(stateBackup);
        this.state = savedState;
      }
    }

    // P12: 战斗类 2D 混合空间 — idle/attacking/kicking 三动作连续混合
    // X轴=攻击强度, Y轴=踢腿倾向，参考 Godot AnimationNodeBlendSpace2D
    if (this._combatBlendSpace2D.active && (this.state === 'attacking' || this.state === 'kicking')) {
      const weights = this._combatBlendSpace2D.getWeights();
      if (weights.length > 0) {
        // 备份状态变量；attacking 会改写 group 水平位置，需保存/恢复以免破坏正常通道的前冲位移
        const stateBackup = this._backupAnimationState();
        const savedState = this.state;
        const savedGroupX = this.group.position.x;
        const savedGroupZ = this.group.position.z;

        // 运行 idle，捕获姿态 → Pose1
        this.state = 'idle';
        applyCurrentPose();
        this._combatBlend2DPose1.capture(this);

        // 恢复状态变量，运行 attacking（挥击中段），捕获姿态 → Pose2
        this._restoreAnimationState(stateBackup);
        this.state = 'attacking';
        this.attackDuration = stateBackup.attackDuration ?? 1;
        this.attackElapsed = this.attackDuration * 0.4;
        this.attackStartX = stateBackup.attackStartX ?? savedGroupX;
        this.attackStartZ = stateBackup.attackStartZ ?? savedGroupZ;
        applyCurrentPose();
        this._combatBlend2DPose2.capture(this);

        // 恢复状态变量，运行 kicking 作为当前姿态
        this._restoreAnimationState(stateBackup);
        this.state = 'kicking';
        this.kickDuration = stateBackup.kickDuration ?? 0.8;
        this.kickElapsed = stateBackup.kickElapsed ?? this.kickDuration * 0.5;
        applyCurrentPose();

        // 按权重混合 idle 和 attacking 姿态到当前 kicking 姿态
        for (const w of weights) {
          if (w.name === 'idle' && w.weight > 0.001) {
            this._combatBlend2DPose1.blendToward(this, w.weight);
          } else if (w.name === 'attacking' && w.weight > 0.001) {
            this._combatBlend2DPose2.blendToward(this, w.weight);
          }
        }

        // 恢复状态变量、原始状态与 group 水平位置（确保下一帧继续执行混合）
        this._restoreAnimationState(stateBackup);
        this.state = savedState;
        this.group.position.x = savedGroupX;
        this.group.position.z = savedGroupZ;
      }
    }

    // P12: 社交类扩展 2D 混合空间 — idle/waving/bowing 三动作连续混合
    // X轴=热情度, Y轴=恭敬度，参考 Godot AnimationNodeBlendSpace2D
    if (this._socialBlendSpace2D.active && (this.state === 'waving' || this.state === 'bowing')) {
      const weights = this._socialBlendSpace2D.getWeights();
      if (weights.length > 0) {
        // FIX-P1-5: 备份状态变量和group水平位置
        // waving/bowing 动画逻辑可能改写 group 位置，需保存/恢复以免破坏正常通道
        // 风险：如果waving/bowing确实有合法的位置偏移（如鞠躬时重心前移），恢复会抵消该效果
        // 盲点：waving/bowing的位置偏移量目前未单独追踪
        // 缓解：与战斗混合空间保持一致的处理方式，确保混合空间不污染主通道位置
        const stateBackup = this._backupAnimationState();
        const savedState = this.state;
        const savedGroupX = this.group.position.x;
        const savedGroupZ = this.group.position.z;

        // 运行 idle，捕获姿态 → Pose1
        this.state = 'idle';
        applyCurrentPose();
        this._socialBlend2DPose1.capture(this);

        // 恢复状态变量，运行 waving，捕获姿态 → Pose2
        this._restoreAnimationState(stateBackup);
        this.state = 'waving';
        this.waveElapsed = stateBackup.waveElapsed ?? 0.5;
        this.waveDuration = stateBackup.waveDuration ?? 2;
        applyCurrentPose();
        this._socialBlend2DPose2.capture(this);

        // 恢复状态变量，运行 bowing 作为当前姿态
        this._restoreAnimationState(stateBackup);
        this.state = 'bowing';
        this.bowDuration = stateBackup.bowDuration ?? 1.5;
        this.bowElapsed = stateBackup.bowElapsed ?? this.bowDuration * 0.5;
        applyCurrentPose();

        // 按权重混合 idle 和 waving 姿态到当前 bowing 姿态
        for (const w of weights) {
          if (w.name === 'idle' && w.weight > 0.001) {
            this._socialBlend2DPose1.blendToward(this, w.weight);
          } else if (w.name === 'waving' && w.weight > 0.001) {
            this._socialBlend2DPose2.blendToward(this, w.weight);
          }
        }

        // FIX-P1-5: 恢复状态变量、原始状态与 group 水平位置
        this._restoreAnimationState(stateBackup);
        this.state = savedState;
        this.group.position.x = savedGroupX;
        this.group.position.z = savedGroupZ;
      }
    }

    // ====== v4 后处理管线 ======

    // 4. 过渡混合：将旧姿态逐步混合到新动画姿态
    {
      const weight = this._blender.postUpdate();
      if (weight > 0.001) {
        this._blender.fromPose.blendToward(this, weight);
      }
    }

    // 4.5 夸张动作层：按 _actionIntensity 放大动作幅度（非 locomotion/pose 类）
    // 在过渡混合之后、次级运动之前应用，确保夸张作用于"稳定动作姿态"而非过渡中间态
    this._applyExaggeration();

    // 5. 弹簧物理次级运动：前臂/手腕/头部/小腿的惯性随动
    const intensity = getActionIntensity(this.state);
    this._secondaryMotion.apply(this, dt, intensity);

    // 6. 程序化微动作叠加层：呼吸/重心转移/头部微动
    this._microMotion.apply(this, dt, this.state, intensity);

    // 7. 地面垂直钳制：idle/walk时确保身体垂直，仅空中允许大幅倾斜
    const onGround = this.group.position.y <= this.groundY + 0.1;
    const needsUpright = (this.state === 'idle' || this.state === 'walking' ||
                          this.state === 'waving' || this.state === 'pointing' ||
                          this.state === 'cheering' || this.state === 'nodding' ||
                          this.state === 'shaking_head' || this.state === 'looking_around' ||
                          this.state === 'standing');
    if (onGround && needsUpright) {
      // 身体和腰部X/Z旋转清零（Y轴旋转保留用于朝向）
      this.bodyPivot.rotation.x *= 0.1;
      this.bodyPivot.rotation.z *= 0.1;
      this.waistPivot.rotation.x *= 0.1;
      this.waistPivot.rotation.z *= 0.1;
      // group绝对不允许X/Z倾斜
      this.group.rotation.x = 0;
      this.group.rotation.z = 0;
    }
  }

  /**
   * 获取指定一次性动作的剩余时间（用于 at_end 过渡模式）
   * 借鉴 Godot AnimationNodeStateMachineTransition.SwitchMode.AT_END
   * @param {string} state - 动作状态名
   * @returns {number} 剩余时间（秒），如果不是一次性动作则返回 0
   */  /**
   * 应用静态姿态（18个关节角度）— 用于pose-studio输出的关节级控制
   * @param {Object} joints - 18个关节的{x,y,z}弧度角度
   * @returns {number} 实际应用的关节数量
   */
  applyPose(joints, opts = {}) {
    if (!joints) return 0;
    const transition = (opts && typeof opts.transition === 'number') ? opts.transition : 0;
    this._poseJoints = joints;
    this.poseMode = true;

    // ★ 平滑过渡进入：如果指定 transition>0，捕获当前姿态作为起点，
    //   逐帧插值逼近目标姿态，消除"瞬切(snap)"。
    //   复用 PoseSnapshot + 缓动曲线，与动画状态机的 TransitionBlender 同源算法。
    if (transition > 0) {
      this._poseTransition = {
        from: new PoseSnapshot(),
        to: joints,
        elapsed: 0,
        duration: transition,
        easing: 'easeInOutCubic',
        phase: 'enter',  // enter=进入目标姿态；leave=回动态动画
      };
      this._poseTransition.from.capture(this);
    } else {
      this._poseTransition = null;
      // 无过渡：直接定格（原有行为）
      this._applyPoseJoints(joints);
    }

    let count = 0;
    for (const jointName of Object.keys(POSE_JOINT_MAP)) {
      if (joints[jointName] && this[POSE_JOINT_MAP[jointName]]) count++;
    }
    console.log(`[VoxelCharacter] 静态姿态已应用: ${count}个关节, poseMode=true, 过渡=${transition}s`);
    return count;
  }

  /**
   * 清除静态姿态，恢复动态动画
   * @param {Object} [opts] - { transition: 秒 }，>0 时平滑回动态动画而非瞬切
   */
  clearPose(opts = {}) {
    const transition = (opts && typeof opts.transition === 'number') ? opts.transition : 0;
    if (transition > 0 && this.poseMode && this._poseJoints) {
      // ★ 平滑过渡退出：先保持 poseMode，捕获当前(定格)姿态，
      //   过渡到 idle 的基准姿态（全零 + 呼吸微动由动态管线接管），过渡完再真正关闭 poseMode。
      this._poseTransition = {
        from: new PoseSnapshot(),
        to: null,           // null 表示目标 = 动态动画的 idle 基准
        elapsed: 0,
        duration: transition,
        easing: 'easeInOutCubic',
        phase: 'leave',
      };
      this._poseTransition.from.capture(this);
      return;
    }
    this.poseMode = false;
    this._poseJoints = null;
    this._poseTransition = null;
    console.log('[VoxelCharacter] 静态姿态已清除, 恢复动态动画');
  }

  /**
   * 内部：每帧应用静态姿态关节角度（在poseMode下的update中调用）
   */
  _applyPoseJoints(joints) {
    for (const [jointName, pivotName] of Object.entries(POSE_JOINT_MAP)) {
      if (joints[jointName] && this[pivotName]) {
        const j = joints[jointName];
        this[pivotName].rotation.set(j.x || 0, j.y || 0, j.z || 0);
      }
    }
  }

  /**
   * 内部：poseMode 下的每帧更新，支持平滑过渡
   * 无过渡 → 直接定格到目标姿态；有过渡 → 逐帧插值（from→to 或 from→idle）
   */
  _updatePoseTransition(dt) {
    const tr = this._poseTransition;

    // 无过渡：直接定格（原有行为）
    if (!tr) {
      this._applyPoseJoints(this._poseJoints);
      return;
    }

    tr.elapsed += dt;
    const progress = Math.min(1, tr.elapsed / tr.duration);
    // 缓动：进入用 easeInOutCubic（蓄势→到位），退出同样平滑
    const eased = applyEase(progress, tr.easing);

    if (tr.phase === 'enter') {
      // 进入：from 快照 → 目标 joints，逐关节插值
      // 注意：PoseSnapshot.capture 用 Pivot 后缀 key（如 rightArmPivot），
      //       而 POSE_JOINT_MAP 的 key 是关节名（rightArm），访问 from 快照时须用 pivotName
      for (const [jointName, pivotName] of Object.entries(POSE_JOINT_MAP)) {
        const pivot = this[pivotName];
        if (!pivot) continue;
        const target = tr.to[jointName];
        const from = tr.from.rotations[pivotName];
        if (!target && !from) continue;
        const tx = target ? (target.x || 0) : 0;
        const ty = target ? (target.y || 0) : 0;
        const tz = target ? (target.z || 0) : 0;
        const fx = from ? from.x : 0;
        const fy = from ? from.y : 0;
        const fz = from ? from.z : 0;
        pivot.rotation.set(
          fx + (tx - fx) * eased,
          fy + (ty - fy) * eased,
          fz + (tz - fz) * eased,
        );
      }
      if (progress >= 1) {
        // 过渡完成，进入定格
        this._poseTransition = null;
        this._applyPoseJoints(this._poseJoints);
      }
    } else if (tr.phase === 'leave') {
      // 退出：from 快照 → idle 基准（全零），逐关节插值
      for (const [jointName, pivotName] of Object.entries(POSE_JOINT_MAP)) {
        const pivot = this[pivotName];
        if (!pivot) continue;
        const from = tr.from.rotations[pivotName];
        if (!from) continue;
        pivot.rotation.set(
          from.x * (1 - eased),
          from.y * (1 - eased),
          from.z * (1 - eased),
        );
      }
      if (progress >= 1) {
        // 过渡完成，交还动态动画管线
        this._poseTransition = null;
        this.poseMode = false;
        this._poseJoints = null;
        this._resetPose();
      }
    }
  }


  _getActionRemainingTime(state) {
    const actionInfo = {
      'waving':       { elapsed: this.waveElapsed,       duration: this.waveDuration },
      'attacking':    { elapsed: this.attackElapsed,     duration: this.attackDuration },
      'casting':      { elapsed: this.castElapsed,       duration: this.castDuration },
      'jumping':      { elapsed: this.jumpElapsed,       duration: this.jumpDuration },
      'bowing':       { elapsed: this.bowElapsed,        duration: this.bowDuration },
      'nodding':      { elapsed: this.nodElapsed,        duration: this.nodDuration },
      'shaking_head': { elapsed: this.shakeHeadElapsed,  duration: this.shakeHeadDuration },
      'looking_around':{elapsed: this.lookAroundElapsed, duration: this.lookAroundDuration },
      'pointing':     { elapsed: this.pointElapsed,      duration: this.pointDuration },
      'cheering':     { elapsed: this.cheerElapsed,      duration: this.cheerDuration },
      'hit':          { elapsed: this.hitElapsed,         duration: this.hitDuration },
      'dodge':        { elapsed: this.dodgeElapsed,       duration: this.dodgeDuration },
      'shrugging':    { elapsed: this.shrugElapsed,       duration: this.shrugDuration },
      'kicking':      { elapsed: this.kickElapsed,        duration: this.kickDuration },
      'uppercutting': { elapsed: this.uppercutElapsed,    duration: this.uppercutDuration },
      'backstepping': { elapsed: this.backstepElapsed,    duration: this.backstepDuration },
      'stretching':   { elapsed: this.stretchElapsed,     duration: this.stretchDuration },
    };
    const info = actionInfo[state];
    if (!info || !info.duration || info.duration <= 0) return 0;
    return Math.max(0, info.duration - info.elapsed);
  }

  /**
   * 备份所有动画状态变量（时间进度等）
   * 用于交叉淡入淡出：运行旧状态动画前备份，防止旧状态的时间进度污染新状态
   * @returns {Object} 状态变量的备份对象
   */
  _backupAnimationState() {
    // FIX-P2-6: 扩展备份范围，增加 facingAngle / group.rotation / group.position
    // 原来只备份动画时间变量，混合空间中运行子动作（如attacking前冲）可能修改朝向和位置
    // 风险：备份字段增多会略微增加每帧开销（混合空间激活时），但量级可忽略
    // 盲点：如果未来新增关节position动画（非rotation），PoseSnapshot仍不会捕获position
    // 缓解：当前体素角色关节仅用rotation驱动，position在构建时固定；已在战斗/社交混合空间手动保护group.position
    const keys = [
      '_time',
      'facingAngle',
      'walkPhase', 'walkSpeed',
      'wavePhase', 'waveElapsed', 'waveDuration',
      'attackElapsed', 'attackDuration',
      'castElapsed', 'castDuration',
      'jumpElapsed', 'jumpDuration', 'jumpStartY',
      'bowElapsed', 'bowDuration',
      'nodElapsed', 'nodDuration',
      'shakeHeadElapsed', 'shakeHeadDuration',
      'lookAroundElapsed', 'lookAroundDuration',
      'pointElapsed', 'pointDuration',
      'cheerElapsed', 'cheerDuration',
      'hitElapsed', 'hitDuration',
      'dodgeElapsed', 'dodgeDuration',
      'shrugElapsed', 'shrugDuration',
      'kickElapsed', 'kickDuration',
      'uppercutElapsed', 'uppercutDuration',
      'backstepElapsed', 'backstepDuration', 'backstepStartZ',
      'stretchElapsed', 'stretchDuration',
      'sitBlend',
    ];
    const backup = {};
    for (const key of keys) {
      if (this[key] !== undefined) {
        backup[key] = this[key];
      }
    }
    // 额外备份 group 旋转（facingAngle 是逻辑值，group.rotation.y 是实际渲染值）
    if (this.group) {
      backup._groupRotY = this.group.rotation.y;
      backup._groupRotX = this.group.rotation.x;
      backup._groupRotZ = this.group.rotation.z;
    }
    return backup;
  }

  /**
   * 恢复动画状态变量
   * @param {Object} backup - _backupAnimationState() 返回的备份对象
   */
  _restoreAnimationState(backup) {
    for (const key of Object.keys(backup)) {
      if (key.startsWith('_groupRot')) {
        continue; // group旋转单独处理
      }
      this[key] = backup[key];
    }
    // FIX-P2-6: 恢复 group 旋转，防止混合空间中子动作污染朝向
    if (this.group && backup._groupRotY !== undefined) {
      this.group.rotation.y = backup._groupRotY;
      this.group.rotation.x = backup._groupRotX ?? 0;
      this.group.rotation.z = backup._groupRotZ ?? 0;
    }
  }

  /**
   * 设置移动混合值（1D 移动混合空间）— 借鉴 Godot AnimationNodeBlendSpace1D
   * @param {number|null} value - 混合值 0~1（0=完全idle，1=完全walking，中间值连续混合）
   *                              传 null 关闭混合，恢复正常状态机
   */
  setMoveBlend(value) {
    if (value === null || value === undefined) {
      this._moveBlendSpace.disable();
    } else {
      this._moveBlendSpace.setValue(Math.max(0, Math.min(1, value)));
    }
  }

  /**
   * 获取当前移动混合值
   * @returns {number|null} 混合值，未激活时返回 null
   */
  getMoveBlend() {
    return this._moveBlendSpace.active ? this._moveBlendSpace.blendValue : null;
  }

  /**
   * 设置情绪混合值（idle ↔ cheering，按兴奋度混合）
   * @param {number|null} value - 兴奋度 0~1（0=完全idle，1=完全cheering），传 null 关闭混合
   */
  setEmotionBlend(value) {
    if (value === null || value === undefined) {
      this._emotionBlendSpace.disable();
    } else {
      this._emotionBlendSpace.setValue(Math.max(0, Math.min(1, value)));
    }
  }

  /**
   * 获取当前情绪混合值
   * @returns {number|null} 混合值，未激活时返回 null
   */
  getEmotionBlend() {
    return this._emotionBlendSpace.active ? this._emotionBlendSpace.blendValue : null;
  }

  /**
   * 设置战斗混合值（idle ↔ attacking，按攻击强度混合）
   * @param {number|null} value - 攻击强度 0~1（0=完全idle，1=完全attacking），传 null 关闭混合
   */
  setCombatBlend(value) {
    if (value === null || value === undefined) {
      this._combatBlendSpace.disable();
    } else {
      this._combatBlendSpace.setValue(Math.max(0, Math.min(1, value)));
    }
  }

  /**
   * 获取当前战斗混合值
   * @returns {number|null} 混合值，未激活时返回 null
   */
  getCombatBlend() {
    return this._combatBlendSpace.active ? this._combatBlendSpace.blendValue : null;
  }

  /**
   * 设置社交混合值（idle ↔ waving，按热情度混合）
   * @param {number|null} value - 热情度 0~1（0=完全idle，1=完全waving），传 null 关闭混合
   */
  setWaveBlend(value) {
    if (value === null || value === undefined) {
      this._waveBlendSpace.disable();
    } else {
      this._waveBlendSpace.setValue(Math.max(0, Math.min(1, value)));
    }
  }

  /**
   * 获取当前社交混合值
   * @returns {number|null} 混合值，未激活时返回 null
   */
  getWaveBlend() {
    return this._waveBlendSpace.active ? this._waveBlendSpace.blendValue : null;
  }

  /**
   * 设置姿态混合值（idle ↔ sitting，按放松度混合）
   * @param {number|null} value - 放松度 0~1（0=完全idle站立，1=完全sitting坐下），传 null 关闭混合
   */
  setSitBlend(value) {
    if (value === null || value === undefined) {
      this._sitBlendSpace.disable();
    } else {
      this._sitBlendSpace.setValue(Math.max(0, Math.min(1, value)));
    }
  }

  /**
   * 获取当前姿态混合值
   * @returns {number|null} 混合值，未激活时返回 null
   */
  getSitBlend() {
    return this._sitBlendSpace.active ? this._sitBlendSpace.blendValue : null;
  }

  /**
   * 设置 2D 混合值（idle/waving/cheering 三动作连续混合）
   * @param {number} x - X轴值（社交热情度 0~1）
   * @param {number} y - Y轴值（兴奋度 0~1）
   */
  setBlend2D(x, y) {
    this._blendSpace2D.setValue(x, y);
  }

  /**
   * 获取当前 2D 混合值
   * @returns {{x:number, y:number}|null} 混合值，未激活时返回 null
   */
  getBlend2D() {
    return this._blendSpace2D.active ? { x: this._blendSpace2D.blendX, y: this._blendSpace2D.blendY } : null;
  }

  /**
   * 禁用 2D 混合空间
   */
  disableBlend2D() {
    this._blendSpace2D.disable();
  }

  /**
   * P10: 设置 2D 移动混合值（idle/walking/running 三动作连续混合）
   * @param {number} x - X轴值（移动速度 0~1，0=静止，1=行走）
   * @param {number} y - Y轴值（冲刺强度 0~1，0=正常，1=冲刺）
   */
  setMoveBlend2D(x, y) {
    this._moveBlendSpace2D.setValue(x, y);
  }

  /**
   * P10: 获取当前 2D 移动混合值
   * @returns {{x:number, y:number}|null} 混合值，未激活时返回 null
   */
  getMoveBlend2D() {
    return this._moveBlendSpace2D.active ? { x: this._moveBlendSpace2D.blendX, y: this._moveBlendSpace2D.blendY } : null;
  }

  /**
   * P10: 禁用 2D 移动混合空间
   */
  disableMoveBlend2D() {
    this._moveBlendSpace2D.disable();
  }

  /**
   * P12: 设置战斗类 2D 混合值（idle/attacking/kicking）
   * @param {number} x - X轴值（攻击强度 0~1，0=戒备，1=全力攻击）
   * @param {number} y - Y轴值（踢腿倾向 0~1，0=拳法，1=腿法）
   */
  setCombatBlend2D(x, y) {
    this._combatBlendSpace2D.setValue(x, y);
  }

  /**
   * P12: 获取当前战斗类 2D 混合值
   * @returns {{x:number, y:number}|null} 混合值，未激活时返回 null
   */
  getCombatBlend2D() {
    return this._combatBlendSpace2D.active ? { x: this._combatBlendSpace2D.blendX, y: this._combatBlendSpace2D.blendY } : null;
  }

  /**
   * P12: 禁用战斗类 2D 混合空间
   */
  disableCombatBlend2D() {
    this._combatBlendSpace2D.disable();
  }

  /**
   * P12: 设置社交类扩展 2D 混合值（idle/waving/bowing）
   * @param {number} x - X轴值（热情度 0~1，0=冷淡，1=热情）
   * @param {number} y - Y轴值（恭敬度 0~1，0=平等，1=恭敬）
   */
  setSocialBlend2D(x, y) {
    this._socialBlendSpace2D.setValue(x, y);
  }

  /**
   * P12: 获取当前社交类扩展 2D 混合值
   * @returns {{x:number, y:number}|null} 混合值，未激活时返回 null
   */
  getSocialBlend2D() {
    return this._socialBlendSpace2D.active ? { x: this._socialBlendSpace2D.blendX, y: this._socialBlendSpace2D.blendY } : null;
  }

  /**
   * P12: 禁用社交类扩展 2D 混合空间
   */
  disableSocialBlend2D() {
    this._socialBlendSpace2D.disable();
  }
}

/* ============================================
   角色管理器 v3
   ============================================ */
export class CharacterManager {
  constructor(scene) {
    this.scene = scene;
    this.characters = new Map();
    this.world = null;  // 体素世界引用（spawn 时注入角色，用于建筑躲避）
  }

  /**
   * 注入世界引用（建筑躲避）— 对现有和后续 spawn 的角色统一生效
   * @param {World} world - 体素世界实例
   */
  setWorld(world) {
    this.world = world;
    for (const char of this.characters.values()) {
      char.setWorld(world);
    }
  }

  spawn(id, skin, position, name = null) {
    const char = new VoxelCharacter(this.scene, skin, new THREE.Vector3(position[0], position[1], position[2]));
    if (name) char.skin.name = name;
    if (this.world) char.setWorld(this.world);
    this.characters.set(id, char);
    return char;
  }

  get(id) {
    return this.characters.get(id);
  }

  remove(id) {
    const char = this.characters.get(id);
    if (char) {
      this.scene.remove(char.group);
      this.characters.delete(id);
    }
  }

  clear() {
    for (const [id] of this.characters) {
      this.remove(id);
    }
  }

  // FIX-P1-16: walk/run 方法增加 intensity 参数，与 wave/attack/cheer 保持一致
  walk(id, path, speed, onComplete, intensity = 1.0) {
    const char = this.characters.get(id);
    if (char) char.walkAlong(path, speed, onComplete, intensity);
  }

  /**
   * P10: 跑步移动
   */
  run(id, path, speed = 5, onComplete = null, intensity = 1.0) {
    const char = this.characters.get(id);
    if (char) char.runAlong(path, speed, onComplete, intensity);
  }

  wave(id, duration, intensity = 1.0) {
    const char = this.characters.get(id);
    if (char) char.wave(duration, intensity);
  }

  attack(id, duration, intensity = 1.0) {
    const char = this.characters.get(id);
    if (char) char.attack(duration, intensity);
  }

  cast(id, duration) {
    const char = this.characters.get(id);
    if (char) char.cast(duration);
  }

  sit(id, intensity = 1.0) {
    const char = this.characters.get(id);
    if (char) char.sit(intensity);
  }

  stand(id) {
    const char = this.characters.get(id);
    if (char) char.stand();
  }

  jump(id, duration) {
    const char = this.characters.get(id);
    if (char) char.jump(duration);
  }

  bow(id, duration) {
    const char = this.characters.get(id);
    if (char) char.bow(duration);
  }

  nod(id, duration) {
    const char = this.characters.get(id);
    if (char) char.nod(duration);
  }

  shakeHead(id, duration) {
    const char = this.characters.get(id);
    if (char) char.shakeHead(duration);
  }

  lookAround(id, duration) {
    const char = this.characters.get(id);
    if (char) char.lookAround(duration);
  }

  point(id, duration) {
    const char = this.characters.get(id);
    if (char) char.point(duration);
  }

  cheer(id, duration, intensity = 1.0) {
    const char = this.characters.get(id);
    if (char) char.cheer(duration, intensity);
  }

  hit(id, duration) {
    const char = this.characters.get(id);
    if (char) char.hit(duration);
  }

  dodge(id, duration, dir) {
    const char = this.characters.get(id);
    if (char) char.dodge(duration, dir);
  }

  idle(id) {
    const char = this.characters.get(id);
    if (char) { char.state = 'idle'; char._resetPose(); }
  }

  stop(id) {
    const char = this.characters.get(id);
    if (char) char.stopWalking();
  }

  lookAt(id, pos) {
    const char = this.characters.get(id);
    if (!char) return;
    const dx = pos[0] - char.group.position.x;
    const dz = pos[2] - char.group.position.z;
    char.setFacing(Math.atan2(dx, dz));
  }

  // v3 新增
  shrug(id, duration) {
    const char = this.characters.get(id);
    if (char) char.shrug(duration);
  }

  kick(id, duration) {
    const char = this.characters.get(id);
    if (char) char.kick(duration);
  }

  uppercut(id, duration) {
    const char = this.characters.get(id);
    if (char) char.uppercut(duration);
  }

  backstep(id, duration) {
    const char = this.characters.get(id);
    if (char) char.backstep(duration);
  }

  showName(id, show = true) {
    const char = this.characters.get(id);
    if (char) char.showName(show);
  }

  stretch(id, duration) {
    const char = this.characters.get(id);
    if (char) char.stretch(duration);
  }

  /**
   * P12: 代理设置战斗类 2D 混合值（idle/attacking/kicking）
   */
  setCombatBlend2D(id, x, y) {
    const char = this.characters.get(id);
    if (char) char.setCombatBlend2D(x, y);
  }

  /**
   * P12: 代理设置社交类扩展 2D 混合值（idle/waving/bowing）
   */
  setSocialBlend2D(id, x, y) {
    const char = this.characters.get(id);
    if (char) char.setSocialBlend2D(x, y);
  }

  updateAll(dt) {
    for (const char of this.characters.values()) {
      char.update(dt);
    }
  }
}
