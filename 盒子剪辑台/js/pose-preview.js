/**
 * pose-preview.js — 3D 角色预览与截屏模块（v4 兼容层）
 *
 * 本批次说明（反思）：
 *   旧项目 pose-preview.js（59KB）是独立预览场景 + 宏动作播放，角色由旧 20+ 关节骨架
 *   支撑。这里保留其页面调用面（PosePreview 类：场景/相机/双渲染器/部位锁定/视角/截屏/
 *   多视角候选），内部角色换成 v4 VoxelCharacter（76 pivot，贴地基准 Y=0）；纯函数
 *   applyPose/resetPose（程序化姿态示意）保留导出，签名不变。
 *
 * 降级口径（D3 检测链未接服务前不伪造关键点）：
 *   - applyPoseFromKeypoints / playActionSequence / playAction 为安全桩，返回 0 / 空操作；
 *   - 服装上色 setClothing、头身比 setBodyProportion 记录参数但不改 v4 固定 Q 版比例；
 *   - 无 depthContainer 时深度投影回退到彩色渲染器画布。
 */

import * as THREE from 'three';
import { VoxelCharacter, CHARACTER_SKINS } from './characters.js?v=202612292140';
import { POSE_JOINT_MAP } from './skeleton-manifest.js?v=202612292140';

/* ============================================================
 * 纯函数：程序化姿态示意（idle/walk/wave），每帧由外部驱动 time 累计。
 * 保留旧导出签名 applyPose(char, pose, time) / resetPose(char)。
 * ============================================================ */

/**
 * 对角色施加一个程序化姿态（每帧调用，time 累计）。
 * @param {VoxelCharacter} char
 * @param {'idle'|'walk'|'wave'} pose
 * @param {number} time  累计秒
 */
export function applyPose(char, pose, time) {
  if (pose === 'idle') {
    char.bodyPivot.position.y = Math.sin(time * 1.5) * 0.02;
    char.headPivot.rotation.x = Math.sin(time * 0.8) * 0.02;
    char.leftArmPivot.rotation.x = Math.sin(time * 0.7) * 0.03;
    char.rightArmPivot.rotation.x = -Math.sin(time * 0.7) * 0.03;
    // ── 例外说明（jaw 细分关节直写，批次6 标注，不改行为）─────────────────────
    // jaw 属于细分关节，按 v4「细分关节恒等、不写关键帧」规则本应保持恒等。
    // 此处是该规则的唯一刻意例外：姿态预览是给人看的示意场景，需要下颌/口型的
    // 轻微开合来带出呼吸/说话感；幅度刻意压小（±0.06 rad），且只在本预览链路
    // 内写，不进动作库关键帧、不进 PoseSnapshot 快照链路。
    char.jawPivot.rotation.x = Math.sin(time * 2.0) * 0.06;
  } else if (pose === 'walk') {
    const t = time * 5;
    char.leftLegPivot.rotation.x = Math.sin(t) * 0.4;
    char.rightLegPivot.rotation.x = -Math.sin(t) * 0.4;
    char.leftArmPivot.rotation.x = -Math.sin(t) * 0.3;
    char.rightArmPivot.rotation.x = Math.sin(t) * 0.3;
    char.bodyPivot.rotation.x = Math.sin(t * 2) * 0.05;
    char.jawPivot.rotation.x = 0;
  } else if (pose === 'wave') {
    char.rightArmPivot.rotation.x = -2.5;
    char.rightForearmPivot.rotation.z = Math.sin(time * 3) * 0.3;
    char.jawPivot.rotation.x = 0;
  }

  // 披风程序化摆动
  if (char.garmentMesh && char.garmentMesh.visible) {
    char.neckPivot.rotation.z = Math.sin(time * 1.5) * 0.05;
  }
}

/** 把被程序化姿态改写过的 pivot 复位（切姿态前调用）。 */
export function resetPose(char) {
  char.bodyPivot.position.y = 0;
  ['bodyPivot', 'headPivot', 'leftArmPivot', 'rightArmPivot', 'jawPivot',
   'leftLegPivot', 'rightLegPivot', 'rightForearmPivot', 'neckPivot'].forEach(p => {
    if (char[p]) char[p].rotation.set(0, 0, 0);
  });
}

/* ============================================================
 * PosePreview 兼容类：独立 Three.js 预览场景，内部持有 v4 VoxelCharacter。
 * ============================================================ */

export class PosePreview {
  // 生理关节活动范围约束（类常量）。范围对齐旧版，覆盖真实 DWPose 识别值。
  static JOINT_ROM = {
    waist:      { x: [-0.5, 0.5],  y: [-0.8, 0.8],  z: [-0.3, 0.3] },
    body:       { x: [-0.6, 0.6],  y: [-0.7, 0.7],  z: [-0.8, 0.8] },
    neck:       { x: [-0.8, 0.8],  y: [-0.9, 0.9],  z: [-0.4, 0.4] },
    head:       { x: [-0.6, 0.6],  y: [-0.7, 0.7],  z: [-0.3, 0.3] },
    shoulder:   { x: [-2.5, 1.0],  y: [-1.0, 1.0],  z: [-3.14, 3.14] },
    arm:        { x: [-3.14, 1.7], y: [-1.5, 1.5],  z: [-0.5, 0.5] },
    forearm:    { x: [-3.0, 0.0],  y: [-1.0, 1.0],  z: [-0.3, 0.3] },
    wrist:      { x: [-0.8, 0.8],  y: [-0.5, 0.5],  z: [-0.4, 0.4] },
    leg:        { x: [-2.09, 1.7], y: [-0.8, 0.8],  z: [-1.57, 1.57] },
    shin:       { x: [0.0, 3.0],   y: [-0.1, 0.1],  z: [-0.1, 0.1] },
    ankle:      { x: [-0.7, 0.7],  y: [-0.3, 0.3],  z: [-0.2, 0.2] },
  };
  static JOINT_ROM_KEY = {
    waist: 'waist', body: 'body', neck: 'neck', head: 'head',
    leftShoulder: 'shoulder', rightShoulder: 'shoulder',
    leftArm: 'arm', rightArm: 'arm',
    leftForearm: 'forearm', rightForearm: 'forearm',
    leftWrist: 'wrist', rightWrist: 'wrist',
    leftLeg: 'leg', rightLeg: 'leg',
    leftShin: 'shin', rightShin: 'shin',
    leftAnkle: 'ankle', rightAnkle: 'ankle',
  };
  static clampROM(jointName, axis, value) {
    const romKey = PosePreview.JOINT_ROM_KEY[jointName];
    if (!romKey) return value;
    const rom = PosePreview.JOINT_ROM[romKey];
    if (!rom || !rom[axis]) return value;
    const [min, max] = rom[axis];
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  constructor(container, options = {}) {
    this.container = container;
    this.depthContainer = options.depthContainer || null;
    this.width = options.width || container.clientWidth || 400;
    this.height = options.height || container.clientHeight || 300;
    this.skinName = options.skin || 'hero';
    this.autoRotate = options.autoRotate !== false;
    this.rotateSpeed = options.rotateSpeed || 0.005;

    this.character = null;
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.depthRenderer = null;
    this.depthMaterial = null;
    this.clock = null;
    this.rafId = null;

    // v4 角色贴地基准 Y=0，相机按 v4 体量（高约 1.7 格）标定，不复用旧版 Y=15 口径。
    this.angle = 0;
    this.cameraDistance = 3.2;
    this.cameraHeight = 0.9;
    this.cameraTargetY = 0.9;
    this.cameraPitch = -0.38;
    this.cameraPitchLocked = false;
    this.minDistance = 1.5;
    this.maxDistance = 10;
    this.minHeight = 0.2;
    this.maxHeight = 3;
    this._resizeObserver = null;

    // 分部位锁定状态（5 个部位独立评分、合格锁定）
    this.partLocks = {
      bodyAxis: false, rightArm: false, leftArm: false, rightLeg: false, leftLeg: false,
    };
    this.lockedPartValues = {};
    this.axisLocks = { x: false, y: false, z: false };
    this.lockedAxisValues = {};
    this.angleLocked = false;
    this.lockedAngleValue = 0;
    this._flipped = false;
    this.poseMode = false;
    this._lastPose = null;

    this._init();
  }

  _init() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xffffff);

    this.camera = new THREE.PerspectiveCamera(45, this.width / this.height, 0.1, 100);
    this.camera.position.set(0, this.cameraHeight, this.cameraDistance);
    this.camera.lookAt(0, this.cameraTargetY, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setSize(this.width, this.height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.container.appendChild(this.renderer.domElement);

    // 深度图渲染器（可选；双栏页传 depthContainer，序列/首尾帧预览不传）
    if (this.depthContainer) {
      this.depthRenderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
      this.depthRenderer.setSize(this.width, this.height);
      this.depthRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      this.depthRenderer.setClearColor(0x000000, 1);
      this.depthContainer.appendChild(this.depthRenderer.domElement);
      this.depthRenderer.domElement.style.width = '100%';
      this.depthRenderer.domElement.style.height = '100%';
      this.depthRenderer.domElement.style.display = 'block';

      this._depthUniforms = {
        uNear: { value: 2.0 },
        uFar: { value: 5.0 },
        uGamma: { value: 1.2 },
        uMode: { value: 0.0 },
      };
      this.depthMaterial = new THREE.ShaderMaterial({
        uniforms: this._depthUniforms,
        vertexShader: `
          varying vec3 vViewPos;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vViewPos = mv.xyz;
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          uniform float uNear;
          uniform float uFar;
          uniform float uGamma;
          uniform float uMode;
          varying vec3 vViewPos;
          void main() {
            float z = -vViewPos.z;
            float t = clamp((z - uNear) / (uFar - uNear), 0.0, 1.0);
            float mapped;
            if (uMode < 0.5) { mapped = sqrt(t); }
            else if (uMode < 1.5) { mapped = pow(t, 0.4); }
            else { mapped = t; }
            float g = 1.0 - mapped;
            g = pow(g, 1.0 / uGamma);
            gl_FragColor = vec4(g, g, g, 1.0);
          }
        `,
      });
    }

    const ambient = new THREE.AmbientLight(0xffffff, 0.85);
    this.scene.add(ambient);
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
    dirLight.position.set(10, 20, 10);
    dirLight.castShadow = true;
    this.scene.add(dirLight);
    const fillLight = new THREE.DirectionalLight(0xa855f7, 0.3);
    fillLight.position.set(-10, 10, -10);
    this.scene.add(fillLight);

    // 地面参考网格 / 圆盘（v4 贴地基准 Y=0）
    const gridHelper = new THREE.GridHelper(10, 10, 0x334155, 0x1e293b);
    gridHelper.position.y = 0;
    this.scene.add(gridHelper);
    const groundGeo = new THREE.CircleGeometry(4, 32);
    const groundMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.9 });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    this.scene.add(ground);

    this.clock = new THREE.Clock();
    this._createCharacter();
    this._startLoop();
    this._initMouseControl();

    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => this._autoResize());
      this._resizeObserver.observe(this.container);
    }
    window.addEventListener('resize', () => this._autoResize());
  }

  _autoResize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w > 0 && h > 0 && (w !== this.width || h !== this.height)) this.resize(w, h);
  }

  _createCharacter() {
    if (this.character) this.scene.remove(this.character.group);
    this.character = new VoxelCharacter(this.scene);
    this.character.group.position.set(0, 0, 0);
    this.character.group.rotation.y = 0;
    if (this.skinName) this.character.setSkin(this.skinName);
    this._weaponMeshes = [];
    this._detectWeapon();
    this.setWeaponVisible(false);
  }

  /** 检测手腕上的细长武器 mesh（几何高度显著大于截面）。 */
  _detectWeapon() {
    if (!this.character || !this.character.rightWristPivot) return;
    this._weaponMeshes = [];
    this.character.rightWristPivot.traverse((obj) => {
      if (obj.isMesh && obj.geometry) {
        if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
        const bb = obj.geometry.boundingBox;
        const sx = bb.max.x - bb.min.x;
        const sy = bb.max.y - bb.min.y;
        const sz = bb.max.z - bb.min.z;
        if (sy > Math.max(sx, sz) * 3) this._weaponMeshes.push(obj);
      }
    });
  }

  setWeaponVisible(visible) {
    this._weaponVisible = visible;
    (this._weaponMeshes || []).forEach(m => { m.visible = visible; });
  }

  /** 关节→pivot 映射（真值源 POSE_JOINT_MAP）。 */
  _pivotMap() {
    const map = {};
    if (!this.character) return map;
    for (const [jointName, pivotName] of Object.entries(POSE_JOINT_MAP)) {
      map[jointName] = this.character[pivotName];
    }
    return map;
  }

  /**
   * 应用静态姿态（关节级定位）。
   * @param {object} pose 关节角度 {waist:{x,y,z}, ...}；每关节弧度
   * @returns {number} 实际命中关节数
   */
  applyPose(pose) {
    if (!this.character) return 0;
    this.poseMode = true;
    this._lastPose = pose;

    const pivotMap = this._pivotMap();
    const PART_MAP = {
      bodyAxis: ['waist', 'body', 'neck', 'head'],
      rightArm: ['rightShoulder', 'rightArm', 'rightForearm', 'rightWrist'],
      leftArm: ['leftShoulder', 'leftArm', 'leftForearm', 'leftWrist'],
      rightLeg: ['rightLeg', 'rightShin', 'rightAnkle'],
      leftLeg: ['leftLeg', 'leftShin', 'leftAnkle'],
    };
    const JOINT_TO_PART = {};
    for (const [part, joints] of Object.entries(PART_MAP))
      for (const j of joints) JOINT_TO_PART[j] = part;

    // 重置所有关节（已锁定的保持）
    for (const [name, pivot] of Object.entries(pivotMap)) {
      if (!pivot) continue;
      const part = JOINT_TO_PART[name];
      if (part && this.partLocks[part]) continue;
      if (name === 'waist' || name === 'body') {
        pivot.rotation.set(
          this.axisLocks.x ? pivot.rotation.x : 0,
          this.axisLocks.y ? pivot.rotation.y : 0,
          this.axisLocks.z ? pivot.rotation.z : 0,
        );
      } else {
        pivot.rotation.set(0, 0, 0);
      }
    }

    let applied = 0;
    for (const [name, angles] of Object.entries(pose || {})) {
      const part = JOINT_TO_PART[name];
      if (part && this.partLocks[part]) continue;
      const pivot = pivotMap[name];
      if (!pivot || !angles) continue;
      const x = PosePreview.clampROM(name, 'x', angles.x || 0);
      const y = PosePreview.clampROM(name, 'y', angles.y || 0);
      const z = PosePreview.clampROM(name, 'z', angles.z || 0);
      pivot.rotation.set(
        (name === 'waist' || name === 'body') && this.axisLocks.x ? pivot.rotation.x : x,
        (name === 'waist' || name === 'body') && this.axisLocks.y ? pivot.rotation.y : y,
        (name === 'waist' || name === 'body') && this.axisLocks.z ? pivot.rotation.z : z,
      );
      applied++;
    }
    if (this.renderer && this.scene && this.camera) {
      try { this.renderer.render(this.scene, this.camera); } catch (e) { /* 隐藏容器首帧忽略 */ }
    }
    return applied;
  }

  /**
   * 公共 ROM 钳制方法（实例侧入口，委托类静态 clampROM）。
   *
   * 【v4 迁移补回】旧版 pose-preview.js:364 有此方法，重写时只剩静态 clampROM、
   *   实例方法丢失；而 js/pose-algorithm/{pose-mapper,limb-tune,abduction-tune}.js
   *   共 7 处仍以 `pp.clampJointROM(...)` 调用（pp = PosePreview 实例）⇒
   *   运行时 TypeError: pp.clampJointROM is not a function，直接打死
   *   P-l3-stage3 / P-l3-orchestration / P-m32-carrier / P-framing-subblocks /
   *   P-flow-edge-visibility 五条判据（全部 0/N 崩溃）。
   *   保留为薄委托而不是把逻辑搬进来：钳制规则的唯一真相源仍是 static clampROM。
   */
  clampJointROM(jointName, axis, value) {
    return PosePreview.clampROM(jointName, axis, value);
  }

  /** 清除静态姿态，复位到静止基线。 */
  clearPose() {
    this.poseMode = false;
    this.unlockAllParts();
    if (this.character && typeof this.character._resetPose === 'function') this.character._resetPose();
  }

  /**
   * 3D 世界坐标 → 深度/彩色画布 2D 像素坐标（Three.js 原生投影）。
   * 无深度渲染器时回退到彩色渲染器画布尺寸。
   */
  projectToDepthScreen(x, y, z) {
    if (!this.camera) return null;
    const v = new THREE.Vector3(x, y, z);
    v.project(this.camera);
    if (v.z > 1) return null;
    const canvas = (this.depthRenderer || this.renderer).domElement;
    const w = canvas.width;
    const h = canvas.height;
    return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h };
  }

  /** 取关节 pivot 世界坐标（matrixWorld，含父级旋转）。兼容 pivot 对象或 18 关节 id 字符串。 */
  getJointWorldPos(pivot) {
    if (!pivot) return null;
    if (typeof pivot === 'string' && this.character) {
      const pivotName = POSE_JOINT_MAP[pivot];
      pivot = pivotName ? this.character[pivotName] : null;
    }
    if (!pivot || typeof pivot.updateMatrixWorld !== 'function') return null;
    pivot.updateMatrixWorld(true);
    const m = pivot.matrixWorld;
    return { x: m.elements[12], y: m.elements[13], z: m.elements[14] };
  }

  // ---- 部位 / 轴 / 视角锁定 ----

  lockPart(part) {
    if (!this.character || !this.partLocks.hasOwnProperty(part)) return;
    if (this.partLocks[part]) return;
    const PART_JOINT_MAP = {
      bodyAxis: ['waist', 'body', 'neck', 'head'],
      rightArm: ['rightShoulder', 'rightArm', 'rightForearm', 'rightWrist'],
      leftArm: ['leftShoulder', 'leftArm', 'leftForearm', 'leftWrist'],
      rightLeg: ['rightLeg', 'rightShin', 'rightAnkle'],
      leftLeg: ['leftLeg', 'leftShin', 'leftAnkle'],
    };
    const c = this.character;
    this.lockedPartValues[part] = {};
    for (const jointName of PART_JOINT_MAP[part]) {
      const pivot = c[jointName + 'Pivot'];
      if (pivot) {
        this.lockedPartValues[part][jointName] = {
          x: pivot.rotation.x, y: pivot.rotation.y, z: pivot.rotation.z,
        };
      }
    }
    this.partLocks[part] = true;
  }

  unlockPart(part) {
    if (!this.partLocks.hasOwnProperty(part)) return;
    this.partLocks[part] = false;
    delete this.lockedPartValues[part];
  }

  unlockAllParts() {
    for (const part of Object.keys(this.partLocks)) this.partLocks[part] = false;
    this.lockedPartValues = {};
    this.axisLocks = { x: false, y: false, z: false };
    this.lockedAxisValues = {};
  }

  getPartLockStatus() { return { ...this.partLocks }; }

  get bodyAxisLocked() { return !!this.partLocks.bodyAxis; }

  /** 头身比：v4 为固定 Q 版比例，记录参数不改骨架缩放。 */
  setBodyProportion(proportion) { this._bodyProportion = proportion; }
  getBodyProportion() { return this._bodyProportion || 1.0; }

  /** 服装上色：D3/换装链路未接，安全记录参数，不改 v4 分区配色。 */
  setClothing(clothing) { this._clothing = clothing; }

  /**
   * 设置视角角度（度或预设名）。相机绕角色 Y 轴旋转，角色自身不转。
   */
  setViewAngle(angle, force = false) {
    if (!this.character || !this.character.group) return;
    if (this.angleLocked && !force) return;

    const presetMap = {
      front: 0, front_right: 45, right: 90, back_right: 135, back: 180,
      back_left: 225, left: 270, front_left: 315,
    };
    let degrees = typeof angle === 'string'
      ? (presetMap[angle] !== undefined ? presetMap[angle] : 0)
      : angle;
    if (typeof degrees !== 'number' || isNaN(degrees) || !isFinite(degrees)) degrees = 0;
    degrees = ((degrees % 360) + 360) % 360;

    this._viewAngle = degrees;
    this.angle = degrees * Math.PI / 180;
    this.character.group.rotation.y = 0;
    this._updateCameraPosition();
  }

  setCameraPitch(degrees) {
    if (!this.camera) return;
    const radians = degrees * Math.PI / 180;
    this.cameraPitch = Math.max(-1.05, Math.min(1.05, radians));
    this._updateCameraPosition();
  }

  getCameraPitch() { return this.cameraPitch * 180 / Math.PI; }
  lockCameraPitch() { this.cameraPitchLocked = true; }
  unlockCameraPitch() { this.cameraPitchLocked = false; }
  isCameraPitchLocked() { return this.cameraPitchLocked; }
  getViewAngle() { return this._viewAngle || 0; }
  lockAngle() { this.angleLocked = true; this.lockedAngleValue = this._viewAngle || 0; }
  unlockAngle() { this.angleLocked = false; }
  getAngleLockStatus() { return { locked: this.angleLocked, angle: this.lockedAngleValue }; }

  /** 左右镜像翻转：交换四肢链 x/z，y 取反。 */
  flipLeftRight() {
    if (!this.character) return;
    const pairs = [
      ['Shoulder', 'shoulder'], ['Arm', 'arm'], ['Forearm', 'forearm'], ['Wrist', 'wrist'],
      ['Leg', 'leg'], ['Shin', 'shin'], ['Ankle', 'ankle'],
    ];
    for (const [suffix] of pairs) {
      const leftPivot = this.character['left' + suffix + 'Pivot'];
      const rightPivot = this.character['right' + suffix + 'Pivot'];
      if (leftPivot && rightPivot) {
        const tx = leftPivot.rotation.x, tz = leftPivot.rotation.z;
        leftPivot.rotation.x = rightPivot.rotation.x;
        leftPivot.rotation.z = rightPivot.rotation.z;
        leftPivot.rotation.y = -rightPivot.rotation.y;
        rightPivot.rotation.x = tx;
        rightPivot.rotation.z = tz;
        rightPivot.rotation.y = -leftPivot.rotation.y;
      }
    }
    if (this.character.waistPivot) this.character.waistPivot.rotation.y = -this.character.waistPivot.rotation.y;
    this._flipped = !this._flipped;
  }

  isFlipped() { return this._flipped || false; }

  _startLoop() {
    const loop = () => {
      this.rafId = requestAnimationFrame(loop);
      const delta = this.clock.getDelta();

      if (this.autoRotate && this.character) {
        this.angle += this.rotateSpeed;
        this._updateCameraPosition();
      }
      // v4 角色姿态由外部 applyPose 定格驱动；预览场景不挂动作运行时，无 update 可调。
      this.renderer.render(this.scene, this.camera);

      if (this.depthRenderer && this.depthMaterial && this.character) {
        const originalOverride = this.scene.overrideMaterial;
        const originalBg = this.scene.background;
        this.character.group.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(this.character.group);
        const camInv = new THREE.Matrix4().copy(this.camera.matrixWorldInverse);
        const corners = [
          new THREE.Vector3(box.min.x, box.min.y, box.min.z),
          new THREE.Vector3(box.max.x, box.min.y, box.min.z),
          new THREE.Vector3(box.min.x, box.max.y, box.min.z),
          new THREE.Vector3(box.max.x, box.max.y, box.min.z),
          new THREE.Vector3(box.min.x, box.min.y, box.max.z),
          new THREE.Vector3(box.max.x, box.min.y, box.max.z),
          new THREE.Vector3(box.min.x, box.max.y, box.max.z),
          new THREE.Vector3(box.max.x, box.max.y, box.max.z),
        ];
        let minZ = Infinity, maxZ = -Infinity;
        for (const c of corners) {
          c.applyMatrix4(camInv);
          const dist = -c.z;
          minZ = Math.min(minZ, dist);
          maxZ = Math.max(maxZ, dist);
        }
        this._depthUniforms.uNear.value = Math.max(0.1, minZ - 0.3);
        this._depthUniforms.uFar.value = maxZ + 0.3;

        this.scene.background = new THREE.Color(0x000000);
        this.scene.overrideMaterial = this.depthMaterial;
        this.depthRenderer.render(this.scene, this.camera);
        this.scene.overrideMaterial = originalOverride;
        this.scene.background = originalBg;
      }
    };
    loop();
  }

  _initMouseControl() {
    let isDragging = false, prevX = 0, prevY = 0;
    const canvas = this.renderer.domElement;
    canvas.style.cursor = 'grab';
    canvas.style.touchAction = 'none';

    canvas.addEventListener('mousedown', (e) => {
      e.preventDefault();
      isDragging = true;
      prevX = e.clientX; prevY = e.clientY;
      canvas.style.cursor = 'grabbing';
      this.autoRotate = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      const dx = e.clientX - prevX, dy = e.clientY - prevY;
      this.angle += dx * 0.01;
      this._updateCameraPosition();
      if (Math.abs(dy) > 0.5) {
        this.cameraHeight = Math.max(this.minHeight, Math.min(this.maxHeight, this.cameraHeight + dy * 0.03));
        this._updateCameraPosition();
      }
      prevX = e.clientX; prevY = e.clientY;
    });
    window.addEventListener('mouseup', () => { if (isDragging) { isDragging = false; canvas.style.cursor = 'grab'; } });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom(e.deltaY > 0 ? 1 : -1);
    }, { passive: false });

    canvas.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) {
        isDragging = true;
        prevX = e.touches[0].clientX; prevY = e.touches[0].clientY;
        this.autoRotate = false;
      }
    });
    canvas.addEventListener('touchmove', (e) => {
      e.preventDefault();
      if (e.touches.length === 1 && isDragging) {
        const dx = e.touches[0].clientX - prevX, dy = e.touches[0].clientY - prevY;
        this.angle += dx * 0.01;
        this._updateCameraPosition();
        if (Math.abs(dy) > 0.5) {
          this.cameraHeight = Math.max(this.minHeight, Math.min(this.maxHeight, this.cameraHeight + dy * 0.03));
          this._updateCameraPosition();
        }
        prevX = e.touches[0].clientX; prevY = e.touches[0].clientY;
      }
    }, { passive: false });
    canvas.addEventListener('touchend', () => { isDragging = false; });
  }

  _updateCameraPosition() {
    if (!this.camera) return;
    const yaw = this.angle || 0;
    const camX = this.cameraDistance * Math.sin(yaw);
    const camZ = this.cameraDistance * Math.cos(yaw);
    const pitchHeight = this.cameraTargetY - this.cameraDistance * Math.tan(this.cameraPitch);
    this.camera.position.set(camX, pitchHeight, camZ);
    this.camera.lookAt(0, this.cameraTargetY, 0);
  }

  zoom(delta) {
    this.cameraDistance = Math.max(this.minDistance, Math.min(this.maxDistance, this.cameraDistance + delta));
    this._updateCameraPosition();
  }
  zoomIn() { this.zoom(-0.6); }
  zoomOut() { this.zoom(0.6); }

  capture(format = 'image/png', quality = 0.9) {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL(format, quality);
  }

  async captureAfter(waitMs = 800) {
    await new Promise(r => setTimeout(r, waitMs));
    return this.capture();
  }

  captureDepth(format = 'image/png', quality = 0.9) {
    if (this.depthRenderer) return this.depthRenderer.domElement.toDataURL(format, quality);
    return '';
  }

  captureBoth() {
    return { render: this.capture(), depth: this.captureDepth() };
  }

  /** 多视角候选：批量生成角度列表截图（左彩色右深度）；无深度渲染器时返回空数组。 */
  captureMultiViewShots(angles) {
    if (!this.character || !this.renderer || !this.depthRenderer) return [];
    const originalAngle = this.angle;
    const originalView = this._viewAngle;
    const results = [];
    try {
      for (const deg of angles) {
        this.angle = deg * Math.PI / 180;
        this._viewAngle = deg;
        this._updateCameraPosition();
        this.renderer.render(this.scene, this.camera);
        this.depthRenderer.render(this.scene, this.camera);
        const colorCanvas = this.renderer.domElement;
        const depthCanvas = this.depthRenderer.domElement;
        const w = colorCanvas.width || 512;
        const h = colorCanvas.height || 512;
        const combined = document.createElement('canvas');
        const labelH = 36;
        combined.width = w * 2;
        combined.height = h + labelH;
        const ctx = combined.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w * 2, h + labelH);
        ctx.drawImage(colorCanvas, 0, labelH, w, h);
        ctx.drawImage(depthCanvas, w, labelH, w, h);
        ctx.fillStyle = '#1a1a2e';
        ctx.fillRect(0, 0, w * 2, labelH);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 20px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(deg + '°', w, labelH / 2);
        results.push({ angle: deg, dataURL: combined.toDataURL('image/jpeg', 0.8) });
      }
    } catch (e) {
      console.error('[PosePreview] captureMultiViewShots error:', e);
    } finally {
      this.angle = originalAngle;
      this._viewAngle = originalView;
      this._updateCameraPosition();
    }
    return results;
  }

  setDepthMode(mode) {
    if (!this._depthUniforms) return;
    this._depthUniforms.uMode.value = Math.max(0, Math.min(2, Math.round(mode)));
  }

  setSkin(skinName) {
    if (!CHARACTER_SKINS[skinName]) { console.warn('[PosePreview] 未知皮肤:', skinName); return; }
    this.skinName = skinName;
    if (this.character) this.character.setSkin(skinName);
    if (this._lastPose && this.poseMode) {
      try { this.applyPose(this._lastPose); } catch (e) { console.warn('[PosePreview] 换肤后姿态恢复失败:', e && e.message); }
    }
  }

  setAutoRotate(enabled) { this.autoRotate = enabled; }

  resetView() {
    this.angle = 0;
    this.cameraDistance = 3.2;
    this.cameraHeight = 0.9;
    if (this.character) this.character.group.rotation.y = 0;
    this._updateCameraPosition();
  }

  resize(width, height) {
    this.width = width;
    this.height = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    if (this.depthRenderer) this.depthRenderer.setSize(width, height);
  }

  dispose() {
    if (this._resizeObserver) this._resizeObserver.disconnect();
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.character) this.scene.remove(this.character.group);
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode) this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
  }

  /* ---- D3 检测链降级桩（未接检测服务前不伪造关键点/动作序列） ---- */

  /** 关键点→姿态映射属 D3 检测链路；占位返回 0，不写关节。 */
  applyPoseFromKeypoints(/* keypoints, opts */) { return 0; }

  /** 动作序列播放属主时间线链路；预览场景内安全空操作。 */
  playActionSequence(/* actions */) {}

  /** 单动作播放桩。 */
  playAction(/* actionType, params */) {}
}
