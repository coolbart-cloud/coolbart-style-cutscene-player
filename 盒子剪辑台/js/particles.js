/**
 * 粒子特效系统 - 火焰/烟雾/魔法等环境特效
 */
import * as THREE from 'three';

/** 粒子类型配置 */
const PARTICLE_TYPES = {
  fire: {
    color: 0xff6600,
    size: 0.3,
    lifetime: 1.5,
    speed: 2,
    spread: 0.5,
    count: 20,
    gravity: -0.5,
  },
  smoke: {
    color: 0x888888,
    size: 0.5,
    lifetime: 3,
    speed: 1,
    spread: 1,
    count: 15,
    gravity: -0.2,
  },
  magic: {
    color: 0x00ffff,
    size: 0.2,
    lifetime: 2,
    speed: 3,
    spread: 0.8,
    count: 25,
    gravity: 0,
  },
  spark: {
    color: 0xffff00,
    size: 0.15,
    lifetime: 0.8,
    speed: 5,
    spread: 1.5,
    count: 30,
    gravity: -2,
  },
  rain: {
    color: 0x4488ff,
    size: 0.1,
    lifetime: 2,
    speed: 8,
    spread: 10,
    count: 100,
    gravity: -10,
  },
  storm: {
    color: 0xb6c8e8,
    size: 0.1,
    lifetime: 2,
    speed: 10,
    spread: 12,
    count: 120,
    gravity: -12,
  },
  snow: {
    color: 0xffffff,
    size: 0.06,
    lifetime: 5,
    speed: 1,
    spread: 10,
    count: 50,
    gravity: -0.5,
  },
};

/** 单个粒子 */
class Particle {
  constructor(position, velocity, color, size, lifetime, particleType = 'default') {
    this.velocity = velocity;
    this.lifetime = lifetime;
    this.age = 0;
    this.alive = true;

    // FIX-P1-18: 根据粒子类型选择几何体形状
    // rain类型使用细长立方体模拟雨线（Y轴拉长），其他类型保持立方体
    // 风险：雨线形状在视角正对时可能看起来很细，但这是雨的正常视觉效果
    // 盲点：粒子旋转未跟随速度方向，雨线始终垂直向下；如果有横向风会不匹配
    // 缓解：当前雨粒子速度主要是Y方向（gravity:-10），垂直向下的雨线是正确的
    let geometry;
    if (particleType === 'rain') {
      // 雨线：细而长，Y轴拉长6倍
      geometry = new THREE.BoxGeometry(size * 0.3, size * 6, size * 0.3);
    } else if (particleType === 'snow') {
      // 雪花：稍大的立方体
      geometry = new THREE.BoxGeometry(size, size, size);
    } else {
      geometry = new THREE.BoxGeometry(size, size, size);
    }

    // FIX-P2-20: 透明材质设置 depthWrite:false，防止透明粒子错误遮挡角色
    // 风险：depthWrite:false可能导致粒子之间的遮挡顺序不正确（后绘制的覆盖先绘制的）
    // 盲点：大量粒子叠加时可能出现排序 artifacts
    // 缓解：粒子有淡出效果（opacity随寿命递减），叠加问题不明显；粒子系统通常都用depthWrite:false
    const material = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.position.copy(position);
  }

  update(deltaTime, gravity) {
    this.age += deltaTime;
    if (this.age >= this.lifetime) {
      this.alive = false;
      return;
    }

    // 更新位置
    this.mesh.position.x += this.velocity.x * deltaTime;
    this.mesh.position.y += this.velocity.y * deltaTime;
    this.mesh.position.z += this.velocity.z * deltaTime;

    // 应用重力
    this.velocity.y += gravity * deltaTime;

    // 淡出效果
    const lifeRatio = this.age / this.lifetime;
    this.mesh.material.opacity = 1 - lifeRatio;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** 粒子发射器 */
class ParticleEmitter {
  constructor(scene, type, position, options = {}) {
    this.scene = scene;
    this.type = type;
    this.position = position.clone();
    this.config = { ...PARTICLE_TYPES[type], ...options };
    this.particles = [];
    this.emitting = true;
    this.emitInterval = 0.1; // 每0.1秒发射一次（count 为每一波的粒子数）
    // WP35-03：首波零延迟——emitTimer 初始即满一波间隔，使触发帧当帧 emit 而非晚 0.1s 才冒头
    this.emitTimer = this.emitInterval;
    // 支持 duration 选项：发射持续时长（秒），超时后自动停止发射（粒子仍继续受重力衰减完毕）
    this.duration = options.duration !== undefined ? options.duration : null;
    // WP35-07 / 特效合同：burst=1 表示单次迸发（如剑刃火花）——当帧发一波即停止发射，粒子按寿命自然衰减
    this.burst = options.burst === true || options.burst === 1 || options.burst === '1';
    this.elapsed = 0;
    this.dead = false; // 发射结束且所有存活粒子寿命耗尽后置 true，供 ParticleSystem 自动回收
    this.group = new THREE.Group();
    this.scene.add(this.group);
  }

  emit() {
    const { count, speed, spread, color, size, lifetime, gravity } = this.config;

    for (let i = 0; i < count; i++) {
      // 随机速度方向
      const velocity = new THREE.Vector3(
        (Math.random() - 0.5) * spread * speed,
        Math.random() * speed,
        (Math.random() - 0.5) * spread * speed
      );

      // 随机位置偏移
      const offset = new THREE.Vector3(
        (Math.random() - 0.5) * spread,
        0,
        (Math.random() - 0.5) * spread
      );

      const pos = this.position.clone().add(offset);
      // FIX-P1-18: 传递粒子类型给Particle，用于选择几何体形状
      const particle = new Particle(pos, velocity, color, size, lifetime, this.type);
      this.particles.push(particle);
      this.group.add(particle.mesh);
    }
  }

  update(deltaTime) {
    if (!this.group) return;

    // WP35-03 根因修正：发射开关只控制“是否继续产生新粒子”，不得提前 return 跳过存活粒子的物理与寿命更新。
    if (this.emitting) {
      if (this.burst) {
        // 单次迸发：立即发一波并停止发射（与 emitTimer 初值配合，触发帧当帧出火星）
        this.emit();
        this.emitting = false;
      } else {
        // 自动停止：duration 超时后停止发射（粒子仍继续衰减直到 alive=false）
        if (this.duration !== null) {
          this.elapsed += deltaTime;
          if (this.elapsed >= this.duration) {
            this.emitting = false;
          }
        }

        if (this.emitting) {
          this.emitTimer += deltaTime;
          if (this.emitTimer >= this.emitInterval) {
            this.emit();
            this.emitTimer = 0;
          }
        }
      }
    }

    // 更新所有存活粒子（无论是否仍在发射）
    const gravity = this.config.gravity;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const particle = this.particles[i];
      particle.update(deltaTime, gravity);

      if (!particle.alive) {
        this.group.remove(particle.mesh);
        particle.dispose();
        this.particles.splice(i, 1);
      }
    }

    // 发射已结束且全部粒子寿命耗尽 → 自动销毁空组并标记 dead（持久环境粒子 duration=null 永不进此分支）
    if (!this.emitting && this.particles.length === 0) {
      this.dead = true;
      this.dispose();
    }
  }

  /** WP35-03：seek 重放短寿命特效时按已流逝秒数预推进粒子位置/年龄/寿命，呈现真实余烬而非刚爆炸 */
  seekAdvance(seconds) {
    if (!(seconds > 0) || !this.group) return;
    let remaining = seconds;
    let guard = 0;
    while (remaining > 1e-6 && guard < 2000 && this.group) {
      if (!this.emitting && this.particles.length === 0) break;
      const dt = Math.min(0.05, remaining);
      this.update(dt);
      remaining -= dt;
      guard++;
    }
  }

  stop() {
    this.emitting = false;
  }

  dispose() {
    this.emitting = false;
    this.dead = true;
    if (!this.group) return; // 幂等保护：重复 dispose 不触碰 Three.js scene.remove(null)
    for (const particle of this.particles) {
      this.group.remove(particle.mesh);
      particle.dispose();
    }
    this.particles = [];
    this.scene.remove(this.group);
    this.group = null;
  }
}

/**
 * 20261231 天气颗粒细化：雨/暴风不再用大号方块体素，而是用 1px 细长 LineSegments 画真实雨线；
 * 雪不再用 0.2 立方体，而是用极小 Points 雪粒。所有颗粒不写深度、不遮人物，靠数量与尺度营造天气。
 */
class RainLineEmitter {
  constructor(scene, type, position, options = {}) {
    this.scene = scene;
    this.type = type;
    this.position = position.clone();
    this.dead = false;
    this.particles = [];
    const o = options || {};
    this.count = Math.max(1, Math.floor(Number(o.count) || 430));
    this.spread = Number.isFinite(Number(o.spread)) ? Number(o.spread) : 34;
    this.topY = Number.isFinite(Number(o.topY)) ? Number(o.topY) : 12;
    this.height = Math.max(6, Number.isFinite(Number(o.height)) ? Number(o.height) : this.topY);
    this.fallSpeed = Number.isFinite(Number(o.fallSpeed)) ? Number(o.fallSpeed) : 15;
    this.windX = Number.isFinite(Number(o.windX)) ? Number(o.windX) : -0.9;
    this.windZ = Number.isFinite(Number(o.windZ)) ? Number(o.windZ) : 0.2;
    this.length = Number.isFinite(Number(o.length)) ? Number(o.length) : 0.55;
    this.x0 = this.position.x - this.spread / 2;
    this.z0 = this.position.z - this.spread / 2;
    this.top = this.position.y;
    this.bottom = this.position.y - this.height;
    this._drops = new Float32Array(this.count * 3);
    this._speeds = new Float32Array(this.count);
    const positions = new Float32Array(this.count * 6);
    for (let i = 0; i < this.count; i++) {
      this._drops[i * 3] = this.x0 + Math.random() * this.spread;
      this._drops[i * 3 + 1] = this.bottom + Math.random() * this.height;
      this._drops[i * 3 + 2] = this.z0 + Math.random() * this.spread;
      this._speeds[i] = this.fallSpeed * (0.82 + Math.random() * 0.36);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this._positions = geo.getAttribute('position');
    const mat = new THREE.LineBasicMaterial({
      color: Number.isFinite(Number(o.color)) ? Number(o.color) : 0xb9d2ff,
      transparent: true,
      opacity: Number.isFinite(Number(o.opacity)) ? Number(o.opacity) : 0.46,
      depthWrite: false,
      fog: true,
    });
    this.lines = new THREE.LineSegments(geo, mat);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 6;
    this.group = this.lines;
    this.scene.add(this.group);
    this._writePositions();
  }

  _writePositions() {
    const len = Math.hypot(this.windX, this.fallSpeed, this.windZ) || 1;
    const dx = (this.windX / len) * this.length;
    const dy = (-this.fallSpeed / len) * this.length;
    const dz = (this.windZ / len) * this.length;
    const arr = this._positions.array;
    for (let i = 0; i < this.count; i++) {
      const x = this._drops[i * 3];
      const y = this._drops[i * 3 + 1];
      const z = this._drops[i * 3 + 2];
      const b = i * 6;
      arr[b] = x; arr[b + 1] = y; arr[b + 2] = z;
      // 尾点 = 头点 - 速度方向 * 线长（雨线沿下落方向，带风时自然倾斜）
      arr[b + 3] = x - dx; arr[b + 4] = y - dy; arr[b + 5] = z - dz;
    }
    this._positions.needsUpdate = true;
  }

  update(deltaTime) {
    if (!this.group) return;
    const dt = Math.min(Math.max(deltaTime || 0, 0), 0.1);
    for (let i = 0; i < this.count; i++) {
      let x = this._drops[i * 3] + this.windX * dt;
      let y = this._drops[i * 3 + 1] - this._speeds[i] * dt;
      let z = this._drops[i * 3 + 2] + this.windZ * dt;
      if (x < this.x0) x += this.spread; else if (x > this.x0 + this.spread) x -= this.spread;
      if (z < this.z0) z += this.spread; else if (z > this.z0 + this.spread) z -= this.spread;
      if (y < this.bottom) {
        y = this.top + Math.random() * 1.2;
        x = this.x0 + Math.random() * this.spread;
        z = this.z0 + Math.random() * this.spread;
      }
      this._drops[i * 3] = x; this._drops[i * 3 + 1] = y; this._drops[i * 3 + 2] = z;
    }
    this._writePositions();
  }

  seekAdvance(seconds) {
    if (seconds > 0) this.update(Math.min(5, seconds));
  }

  stop() { /* 持久天气由 dispose 回收 */ }

  dispose() {
    this.dead = true;
    if (!this.group) return;
    this.scene.remove(this.group);
    if (this.lines.geometry) this.lines.geometry.dispose();
    if (this.lines.material) this.lines.material.dispose();
    this.lines = null;
    this.group = null;
  }
}

class SnowFlakeEmitter {
  constructor(scene, type, position, options = {}) {
    this.scene = scene;
    this.type = type;
    this.position = position.clone();
    this.dead = false;
    this.particles = [];
    const o = options || {};
    this.count = Math.max(1, Math.floor(Number(o.count) || 330));
    this.spread = Number.isFinite(Number(o.spread)) ? Number(o.spread) : 32;
    this.topY = Number.isFinite(Number(o.topY)) ? Number(o.topY) : 14;
    this.height = Math.max(6, Number.isFinite(Number(o.height)) ? Number(o.height) : this.topY);
    this.fallSpeed = Number.isFinite(Number(o.fallSpeed)) ? Number(o.fallSpeed) : 1.15;
    this.windX = Number.isFinite(Number(o.windX)) ? Number(o.windX) : 0.35;
    this.windZ = Number.isFinite(Number(o.windZ)) ? Number(o.windZ) : 0.15;
    this.drift = Number.isFinite(Number(o.drift)) ? Number(o.drift) : 0.28;
    this.x0 = this.position.x - this.spread / 2;
    this.z0 = this.position.z - this.spread / 2;
    this.top = this.position.y;
    this.bottom = this.position.y - this.height;
    this.elapsed = 0;
    const positions = new Float32Array(this.count * 3);
    this._speeds = new Float32Array(this.count);
    this._phase = new Float32Array(this.count);
    for (let i = 0; i < this.count; i++) {
      positions[i * 3] = this.x0 + Math.random() * this.spread;
      positions[i * 3 + 1] = this.bottom + Math.random() * this.height;
      positions[i * 3 + 2] = this.z0 + Math.random() * this.spread;
      this._speeds[i] = this.fallSpeed * (0.7 + Math.random() * 0.6);
      this._phase[i] = Math.random() * Math.PI * 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this._positions = geo.getAttribute('position');
    const mat = new THREE.PointsMaterial({
      color: Number.isFinite(Number(o.color)) ? Number(o.color) : 0xffffff,
      size: Number.isFinite(Number(o.size)) ? Number(o.size) : 0.055,
      sizeAttenuation: true,
      transparent: true,
      opacity: Number.isFinite(Number(o.opacity)) ? Number(o.opacity) : 0.85,
      depthWrite: false,
      fog: true,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    this.group = this.points;
    this.scene.add(this.group);
  }

  update(deltaTime) {
    if (!this.group) return;
    const dt = Math.min(Math.max(deltaTime || 0, 0), 0.1);
    this.elapsed += dt;
    const arr = this._positions.array;
    for (let i = 0; i < this.count; i++) {
      let x = arr[i * 3] + (this.windX + Math.sin(this._phase[i] + this.elapsed * 1.3) * this.drift) * dt;
      let y = arr[i * 3 + 1] - this._speeds[i] * dt;
      let z = arr[i * 3 + 2] + this.windZ * dt;
      if (x < this.x0) x += this.spread; else if (x > this.x0 + this.spread) x -= this.spread;
      if (z < this.z0) z += this.spread; else if (z > this.z0 + this.spread) z -= this.spread;
      if (y < this.bottom) {
        y = this.top + Math.random() * 0.6;
        x = this.x0 + Math.random() * this.spread;
        z = this.z0 + Math.random() * this.spread;
      }
      arr[i * 3] = x; arr[i * 3 + 1] = y; arr[i * 3 + 2] = z;
    }
    this._positions.needsUpdate = true;
  }

  seekAdvance(seconds) {
    if (seconds > 0) this.update(Math.min(3, seconds));
  }

  stop() { /* 持久天气由 dispose 回收 */ }

  dispose() {
    this.dead = true;
    if (!this.group) return;
    this.scene.remove(this.group);
    if (this.points.geometry) this.points.geometry.dispose();
    if (this.points.material) this.points.material.dispose();
    this.points = null;
    this.group = null;
  }
}

/** 粒子系统管理器 */
class ParticleSystem {
  constructor(scene) {
    this.scene = scene;
    this.emitters = new Map();
  }

  /** 创建粒子发射器 */
  create(id, type, position, options = {}) {
    if (this.emitters.has(id)) {
      this.remove(id);
    }
    let emitter;
    if (type === 'rain' || type === 'storm') emitter = new RainLineEmitter(this.scene, type, position, options);
    else if (type === 'snow') emitter = new SnowFlakeEmitter(this.scene, type, position, options);
    else emitter = new ParticleEmitter(this.scene, type, position, options);
    this.emitters.set(id, emitter);
    return emitter;
  }

  /** 获取发射器 */
  get(id) {
    return this.emitters.get(id);
  }

  /** 移除发射器 */
  remove(id) {
    const emitter = this.emitters.get(id);
    if (emitter) {
      emitter.dispose();
      this.emitters.delete(id);
    }
  }

  /** 按粒子类型移除所有匹配的发射器（用于 stop fire 这类按类型停止的语义） */
  removeByType(type) {
    for (const [id, emitter] of [...this.emitters.entries()]) {
      if (emitter.type === type) {
        emitter.dispose();
        this.emitters.delete(id);
      }
    }
  }

  /** 更新所有发射器（已 dead 自动回收的发射器同步从 Map 注销，不留空壳 id） */
  update(deltaTime) {
    for (const [id, emitter] of [...this.emitters.entries()]) {
      emitter.update(deltaTime);
      if (emitter.dead) this.emitters.delete(id);
    }
  }

  /** 清空所有发射器 */
  clear() {
    for (const emitter of this.emitters.values()) {
      emitter.dispose();
    }
    this.emitters.clear();
  }

  /** WP35-03：只清理动态/宏特效发射器，保留场景持久环境粒子（萤火虫/天气），供 seek/stop/play 清场复用 */
  clearDynamic() {
    for (const [id, emitter] of [...this.emitters.entries()]) {
      if (id === 'sceneFireflies' || id === 'sceneWeather') continue;
      emitter.dispose();
      this.emitters.delete(id);
    }
  }
}

export { ParticleSystem, ParticleEmitter, RainLineEmitter, SnowFlakeEmitter, PARTICLE_TYPES };
