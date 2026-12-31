/**
 * cinematic-bridge.js — 旧 CharacterManager 接口 → 新 VoxelCharacter 的适配层
 *
 * 批次3 背景：
 *   cinematic.js 的 Timeline 期望 ctx.characterMgr 是旧 CharacterManager
 *   （Map + get/spawn/walk/run/wave/attack/... + char.group / char.setFacing /
 *     char.stopWalking / char._actionIntensity / char._secondaryMotion /
 *     char._microMotion / char._blender / char.applyPose / char.poseMode）。
 *   新 VoxelCharacter（characters.js）只有 76 关节 pivot + group + 服装方法，
 *   没有 walkAlong/wave/_blender 这些旧动画状态机。
 *
 * 本桥做两件事：
 *   1. 把 VoxelCharacter 实例「包装」成 Timeline 认识的 char 形状——直接在实例上
 *      挂 setFacing/stopWalking 和 null 占位字段，避免 Proxy 性能开销。
 *   2. 提供一个极简 CharacterManager：预注册的 id → VoxelCharacter，walk/run 用
 *      每帧线性插值 group.position 实现，手势（wave/attack/…）通过 hooks.onPose
 *      回调抛给 index.html，由现有的 applyPose(char, pose, time) 驱动。
 *
 * 不实现：武器/道具/_blender/secondaryMotion（演示时间线不用；相关字段置 null
 *   让 Timeline 的预处理 if 判断安全跳过）。
 */
import * as THREE from 'three';

/** 弧长参数化：把 path 采样到 s∈[0,1] 对应的 [x,y,z]。 */
function samplePathAt(path, s) {
  if (!path || path.length === 0) return null;
  if (path.length === 1) return path[0];
  // 累计弧长
  const cum = [0];
  for (let i = 1; i < path.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(
      path[i][0] - path[i - 1][0],
      path[i][2] - path[i - 1][2],
    ));
  }
  const total = cum[cum.length - 1];
  if (total <= 0) return path[0];
  const target = s * total;
  for (let i = 1; i < cum.length; i++) {
    if (cum[i] >= target) {
      const f = (target - cum[i - 1]) / (cum[i] - cum[i - 1]);
      return [
        path[i - 1][0] + (path[i][0] - path[i - 1][0]) * f,
        path[i - 1][1] + (path[i][1] - path[i - 1][1]) * f,
        path[i - 1][2] + (path[i][2] - path[i - 1][2]) * f,
      ];
    }
  }
  return path[path.length - 1];
}

export class CharacterManagerBridge {
  /**
   * @param {object} opts
   * @param {Object<string, import('./characters.js?v=202612292140').VoxelCharacter>} opts.chars
   *        预注册：{ A: voxelCharInstance, B: ... }
   * @param {object} opts.hooks
   * @param {(id:string, pose:string, duration:number)=>void} [opts.hooks.onPose]
   *        手势动作（wave/attack/bow/...）触发；index.html 收到后切 currentPose。
   * @param {(id:string)=>void} [opts.hooks.onMoveStart]
   * @param {(id:string)=>void} [opts.hooks.onMoveEnd]
   * @param {(id:string)=>void} [opts.hooks.onMoveStop]
   */
  constructor({ chars = {}, hooks = {} } = {}) {
    this.characters = new Map();
    this.hooks = hooks;
    for (const [id, vc] of Object.entries(chars)) this._register(id, vc);
  }

  _register(id, vc) {
    // —— 在 VoxelCharacter 实例上挂 Timeline 期望的旧接口 ——
    vc.__bridgeState = {
      id,
      move: null,   // { path, t, duration, startFacing, endFacing, totalLen }
    };
    vc.setFacing = (rad) => { vc.group.rotation.y = rad; };
    vc.stopWalking = () => {
      const st = vc.__bridgeState;
      if (st.move) {
        st.move = null;
        this.hooks.onMoveStop?.(id);
      }
    };
    // Timeline 预处理（cinematic.js:1556）会读这几个字段；置 null 让 if 分支跳过。
    vc._actionIntensity = 1;
    vc._secondaryMotion = null;
    vc._microMotion = null;
    vc._blender = null;
    // character_pose 事件（cinematic.js:1881）会调；演示时间线不发该事件，给 no-op 兜底。
    vc.poseMode = false;
    vc.applyPose = () => {};
    vc.clearPose = () => {};
    vc.setMoveBlend2D = () => {};
    // movementProgress() 读这两个；我们每帧更新。
    vc._moveWalkedLen = 0;
    vc._moveTotalLen = 0;
    this.characters.set(id, vc);
  }

  get(id) { return this.characters.get(id); }

  /** spawn：演示时间线里出现的 id 都应预注册；没注册就 warn 并返回 null。 */
  spawn(id, _skin, position) {
    const vc = this.characters.get(id);
    if (!vc) {
      console.warn(`[bridge] spawn("${id}") 未预注册，忽略。预注册 id:`, [...this.characters.keys()]);
      return null;
    }
    if (position) vc.group.position.set(position[0], position[1], position[2]);
    return vc;
  }

  remove(id) { this.characters.delete(id); }
  clear() { this.characters.clear(); }

  // ===== 移动类 =====
  _startMove(id, path, duration, poseName, facingOpts) {
    const vc = this.characters.get(id);
    if (!vc || !path || !path.length) return;
    // 路径总长（用于 _moveWalkedLen/_moveTotalLen）
    let totalLen = 0;
    for (let i = 1; i < path.length; i++) {
      totalLen += Math.hypot(path[i][0] - path[i - 1][0], path[i][2] - path[i - 1][2]);
    }
    vc._moveWalkedLen = 0;
    vc._moveTotalLen = totalLen;
    vc.__bridgeState.move = {
      path, t: 0,
      duration: Math.max(duration || 1, 0.001),
      startFacing: facingOpts?.startFacing,
      endFacing: facingOpts?.endFacing,
      totalLen,
      poseName,
    };
    // 起点先 snap 到 path[0]（与旧引擎一致：walk 事件立即把角色放到路径起点）
    const p0 = path[0];
    vc.group.position.set(p0[0], p0[1], p0[2]);
    if (facingOpts?.startFacing !== undefined) vc.group.rotation.y = facingOpts.startFacing;
    this.hooks.onMoveStart?.(id, poseName);
  }

  walk(id, path, _speed, _onComplete, _intensity, facingOpts, duration) {
    this._startMove(id, path, duration ?? 2, 'walk', facingOpts);
  }
  run(id, path, _speed, _onComplete, _intensity, facingOpts, duration) {
    this._startMove(id, path, duration ?? 1.2, 'run', facingOpts);
  }
  oneShotMove(id, _animState, path, duration, _variant, facingOpts) {
    this._startMove(id, path, duration ?? 1, 'jump', facingOpts);
  }
  stop(id) {
    const vc = this.characters.get(id);
    if (vc) vc.stopWalking();
  }

  // ===== 手势类：统一抛给 onPose =====
  _gesture(id, pose, duration) { this.hooks.onPose?.(id, pose, duration ?? 1); }
  wave(id, d)            { this._gesture(id, 'wave', d); }
  attack(id, d)          { this._gesture(id, 'attack', d); }
  cast(id, d)            { this._gesture(id, 'wave', d); }        // 没施法pose，用挥手占位
  sit(id)                { this._gesture(id, 'idle', 0); }
  stand(id)              { this._gesture(id, 'idle', 0); }
  jump(id, d)            { this._gesture(id, 'jump', d); }
  bow(id, d)             { this._gesture(id, 'wave', d); }
  nod(id, d)             { this._gesture(id, 'idle', d); }
  shakeHead(id, d)       { this._gesture(id, 'idle', d); }
  lookAround(id, d)      { this._gesture(id, 'idle', d); }
  point(id, d)           { this._gesture(id, 'wave', d); }
  cheer(id, d)           { this._gesture(id, 'wave', d); }
  hit(id, d)             { this._gesture(id, 'idle', d); }
  dodge(id, d)           { this._gesture(id, 'idle', d); }
  talk(id, d)            { this._gesture(id, 'idle', d); }
  // 旧引擎 v3 手势：桥接层无状态机，统一抛给 onPose 占位（与既有手势一致）
  setFacing(id, rad) {
    const vc = this.characters.get(id);
    if (vc) vc.setFacing(rad);
  }
  shrug(id, d)           { this._gesture(id, 'idle', d); }
  kick(id, d)            { this._gesture(id, 'attack', d); }
  uppercut(id, d)        { this._gesture(id, 'attack', d); }
  backstep(id, d)        { this._gesture(id, 'idle', d); }
  stretch(id, d)         { this._gesture(id, 'idle', d); }
  // 武器/复合动作：演示时间线不发，给 no-op 防崩溃
  playWeaponAction()     {}
  drawSword()            {}
  sheatheSword()         {}
  swordParry()           {}
  bladeShatter()         {}
  plantStaff()           {}
  whipLash()             {}
  slamDesk()             {}
  raiseFistHalf()        {}
  pumpFist()             {}
  throwHeadBackYell()    {}
  comboAction()          {}
  stagger()              {}
  kneelCough()           {}
  pantOnKnee()           {}
  fallBackStiff()        {}
  hangOffEdge()          {}
  throwWeapon()          {}
  throwHeavyWeapon()     {}
  parryKick()            {}
  dodgeWeapon()          {}

  lookAt(id, target) {
    const vc = this.characters.get(id);
    if (!vc || !target) return;
    const dx = target[0] - vc.group.position.x;
    const dz = target[2] - vc.group.position.z;
    vc.group.rotation.y = Math.atan2(dx, dz);
  }

  showName() { /* 演示不做名字牌 */ }

  /**
   * 每帧推进移动。必须在 index.html 的 render loop 里调用。
   */
  update(dt) {
    for (const vc of this.characters.values()) {
      const st = vc.__bridgeState;
      if (!st.move) continue;
      const m = st.move;
      m.t += dt;
      const s = Math.min(1, m.t / m.duration);
      const pos = samplePathAt(m.path, s);
      if (pos) vc.group.position.set(pos[0], pos[1], pos[2]);
      vc._moveWalkedLen = m.totalLen * s;
      // 朝向插值
      if (m.startFacing !== undefined && m.endFacing !== undefined) {
        vc.group.rotation.y = m.startFacing + (m.endFacing - m.startFacing) * s;
      }
      if (s >= 1) {
        m.move = null;
        st.move = null;
        this.hooks.onMoveEnd?.(st.id, m.poseName);
      }
    }
  }
}
