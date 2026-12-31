/**
 * 数学函数曲线系统
 * 用于镜头和人物的平滑移动控制
 * 
 * 设计理念：
 * 1. 使用缓动函数避免突兀的速度变化
 * 2. 支持函数片段执行（只执行函数的一部分）
 * 3. 提供多种曲线类型适应不同场景
 * 4. 限制最大速度和加速度，避免晕眩
 */

// ============== 缓动函数库 ==============

/**
 * 缓动函数集合
 * 每个函数接收 t (0-1)，返回插值比例 (0-1)
 */
export const EasingFunctions = {
  // 线性 - 匀速
  linear: (t) => t,
  
  // 平方缓动
  easeInQuad: (t) => t * t,
  easeOutQuad: (t) => t * (2 - t),
  easeInOutQuad: (t) => t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t,
  
  // 立方缓动
  easeInCubic: (t) => t * t * t,
  easeOutCubic: (t) => (--t) * t * t + 1,
  easeInOutCubic: (t) => t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1,
  
  // 正弦缓动 - 最平滑，适合镜头移动
  easeInSine: (t) => 1 - Math.cos(t * Math.PI / 2),
  easeOutSine: (t) => Math.sin(t * Math.PI / 2),
  easeInOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  
  // 四次方缓动
  easeInQuart: (t) => t * t * t * t,
  easeOutQuart: (t) => 1 - (--t) * t * t * t,
  easeInOutQuart: (t) => t < 0.5 ? 8 * t * t * t * t : 1 - 8 * (--t) * t * t * t,
  
  // 指数缓动 - 非常平滑
  easeInExpo: (t) => t === 0 ? 0 : Math.pow(2, 10 * (t - 1)),
  easeOutExpo: (t) => t === 1 ? 1 : 1 - Math.pow(2, -10 * t),
  easeInOutExpo: (t) => {
    if (t === 0 || t === 1) return t;
    return t < 0.5
      ? Math.pow(2, 20 * t - 10) / 2
      : (2 - Math.pow(2, -20 * t + 10)) / 2;
  },
  
  // 弹性缓动 - 适合跳跃等动作
  easeInElastic: (t) => {
    if (t === 0 || t === 1) return t;
    return -Math.pow(2, 10 * (t - 1)) * Math.sin((t - 1.1) * 5 * Math.PI);
  },
  easeOutElastic: (t) => {
    if (t === 0 || t === 1) return t;
    return Math.pow(2, -10 * t) * Math.sin((t - 0.1) * 5 * Math.PI) + 1;
  },
  easeInOutElastic: (t) => {
    if (t === 0 || t === 1) return t;
    t *= 2;
    return t < 1
      ? -0.5 * Math.pow(2, 10 * (t - 1)) * Math.sin((t - 1.1) * 5 * Math.PI)
      : 0.5 * Math.pow(2, -10 * (t - 1)) * Math.sin((t - 1.1) * 5 * Math.PI) + 1;
  },
  
  // 回弹缓动 - 适合碰撞等效果
  easeInBack: (t) => {
    const s = 1.70158;
    return t * t * ((s + 1) * t - s);
  },
  easeOutBack: (t) => {
    const s = 1.70158;
    return --t * t * ((s + 1) * t + s) + 1;
  },
  easeInOutBack: (t) => {
    const s = 1.70158 * 1.525;
    t *= 2;
    return t < 1
      ? (t * t * ((s + 1) * t - s)) / 2
      : ((t -= 2) * t * ((s + 1) * t + s) + 2) / 2;
  }
};

// ============== 曲线类型 ==============

/**
 * 曲线类型枚举
 */
export const CurveType = {
  LINEAR: 'linear',
  EASE_IN: 'easeIn',
  EASE_OUT: 'easeOut',
  EASE_IN_OUT: 'easeInOut',
  BEZIER: 'bezier',
  SPLINE: 'spline',
  CIRCULAR: 'circular',
  SINUSOIDAL: 'sinusoidal'
};

// ============== 移动曲线类 ==============

/**
 * 移动曲线基类
 * 用于控制位置、旋转等属性的平滑变化
 */
export class MotionCurve {
  /**
   * @param {object} options - 配置选项
   * @param {string} options.type - 曲线类型
   * @param {number} options.duration - 持续时间（秒）
   * @param {number} options.startTime - 开始时间（秒）
   * @param {number} options.startValue - 起始值
   * @param {number} options.endValue - 结束值
   * @param {number} options.startProgress - 函数起始进度（0-1），用于只执行函数的一部分
   * @param {number} options.endProgress - 函数结束进度（0-1），用于只执行函数的一部分
   * @param {string} options.easing - 缓动函数名称
   */
  constructor(options = {}) {
    this.type = options.type || CurveType.LINEAR;
    this.duration = options.duration || 1;
    this.startTime = options.startTime || 0;
    this.startValue = options.startValue || 0;
    this.endValue = options.endValue || 1;
    this.startProgress = options.startProgress || 0;
    this.endProgress = options.endProgress || 1;
    this.easing = options.easing || 'easeInOutSine';
    this.easingFn = EasingFunctions[this.easing] || EasingFunctions.easeInOutSine;
  }

  /**
   * 获取指定时间点的值
   * @param {number} time - 当前时间（秒）
   * @returns {number} 插值后的值
   */
  getValue(time) {
    // 检查是否在时间范围内
    if (time < this.startTime) return this.startValue;
    if (time > this.startTime + this.duration) return this.endValue;

    // 计算进度 (0-1)
    const rawProgress = (time - this.startTime) / this.duration;
    
    // 应用函数片段限制
    const progress = this.startProgress + rawProgress * (this.endProgress - this.startProgress);
    
    // 应用缓动函数
    const easedProgress = this.easingFn(progress);
    
    // 线性插值
    return this.startValue + (this.endValue - this.startValue) * easedProgress;
  }

  /**
   * 检查曲线是否已完成
   * @param {number} time - 当前时间（秒）
   * @returns {boolean}
   */
  isComplete(time) {
    return time >= this.startTime + this.duration;
  }
}

/**
 * 3D 向量移动曲线
 * 用于控制位置、旋转等3D属性
 */
export class Vector3Curve {
  /**
   * @param {object} options - 配置选项
   * @param {string} options.type - 曲线类型
   * @param {number} options.duration - 持续时间（秒）
   * @param {number} options.startTime - 开始时间（秒）
   * @param {Array} options.startValue - 起始值 [x, y, z]
   * @param {Array} options.endValue - 结束值 [x, y, z]
   * @param {number} options.startProgress - 函数起始进度（0-1）
   * @param {number} options.endProgress - 函数结束进度（0-1）
   * @param {string} options.easing - 缓动函数名称
   */
  constructor(options = {}) {
    this.type = options.type || CurveType.LINEAR;
    this.duration = options.duration || 1;
    this.startTime = options.startTime || 0;
    this.startValue = options.startValue || [0, 0, 0];
    this.endValue = options.endValue || [0, 0, 0];
    this.startProgress = options.startProgress || 0;
    this.endProgress = options.endProgress || 1;
    this.easing = options.easing || 'easeInOutSine';
    this.easingFn = EasingFunctions[this.easing] || EasingFunctions.easeInOutSine;

    // 为每个分量创建独立的曲线
    this.curves = [
      new MotionCurve({
        ...options,
        startValue: this.startValue[0],
        endValue: this.endValue[0]
      }),
      new MotionCurve({
        ...options,
        startValue: this.startValue[1],
        endValue: this.endValue[1]
      }),
      new MotionCurve({
        ...options,
        startValue: this.startValue[2],
        endValue: this.endValue[2]
      })
    ];
  }

  /**
   * 获取指定时间点的值
   * @param {number} time - 当前时间（秒）
   * @returns {Array} 插值后的值 [x, y, z]
   */
  getValue(time) {
    return [
      this.curves[0].getValue(time),
      this.curves[1].getValue(time),
      this.curves[2].getValue(time)
    ];
  }

  /**
   * 检查曲线是否已完成
   * @param {number} time - 当前时间（秒）
   * @returns {boolean}
   */
  isComplete(time) {
    return this.curves[0].isComplete(time);
  }
}

// ============== 镜头运动控制器 ==============

/**
 * 镜头运动控制器
 * 管理镜头的位置、旋转、跟随等运动
 */
export class CameraMotionController {
  constructor() {
    this.positionCurve = null;
    this.lookAtCurve = null;
    this.fovCurve = null;
    this.currentMotion = null;
  }

  /**
   * 设置移动曲线
   * @param {object} motion - 运动配置
   * @param {string} motion.type - 运动类型（move/orbit/follow）
   * @param {number} motion.duration - 持续时间
   * @param {number} motion.startTime - 开始时间
   * @param {Array} motion.from - 起始位置
   * @param {Array} motion.to - 结束位置
   * @param {Array} motion.lookAt - 目标点
   * @param {string} motion.easing - 缓动函数
   * @param {number} motion.startProgress - 函数起始进度
   * @param {number} motion.endProgress - 函数结束进度
   */
  setMotion(motion) {
    this.currentMotion = motion;
    
    if (motion.type === 'move' || motion.type === 'follow') {
      this.positionCurve = new Vector3Curve({
        duration: motion.duration,
        startTime: motion.startTime,
        startValue: motion.from,
        endValue: motion.to,
        startProgress: motion.startProgress || 0,
        endProgress: motion.endProgress || 1,
        easing: motion.easing || 'easeInOutSine'
      });
      
      if (motion.lookAt) {
        this.lookAtCurve = new Vector3Curve({
          duration: motion.duration,
          startTime: motion.startTime,
          startValue: motion.lookAt,
          endValue: motion.lookAt,
          startProgress: motion.startProgress || 0,
          endProgress: motion.endProgress || 1,
          easing: 'linear'
        });
      }
    } else if (motion.type === 'orbit') {
      // 环绕运动使用三角函数
      this.currentMotion = {
        ...motion,
        angle: 0,
        startAngle: motion.startAngle || 0,
        endAngle: motion.endAngle || Math.PI * 2
      };
    }
  }

  /**
   * 获取指定时间点的镜头状态
   * @param {number} time - 当前时间（秒）
   * @returns {object} 镜头状态 { position, lookAt, fov }
   */
  getState(time) {
    if (!this.currentMotion) return null;

    const motion = this.currentMotion;
    
    if (motion.type === 'orbit') {
      // 计算环绕角度
      const progress = (time - motion.startTime) / motion.duration;
      const clampedProgress = Math.max(0, Math.min(1, progress));
      
      // 应用函数片段限制
      const angleProgress = motion.startProgress + clampedProgress * (motion.endProgress - motion.startProgress);
      const angle = motion.startAngle + (motion.endAngle - motion.startAngle) * angleProgress;
      
      // 计算环绕位置
      const x = motion.center[0] + motion.radius * Math.cos(angle);
      const y = motion.height;
      const z = motion.center[2] + motion.radius * Math.sin(angle);
      
      return {
        position: [x, y, z],
        lookAt: motion.center,
        fov: motion.fov || 60
      };
    } else {
      // 线性/曲线移动
      const position = this.positionCurve ? this.positionCurve.getValue(time) : motion.to;
      const lookAt = this.lookAtCurve ? this.lookAtCurve.getValue(time) : motion.lookAt;
      
      return {
        position,
        lookAt,
        fov: motion.fov || 60
      };
    }
  }

  /**
   * 检查运动是否已完成
   * @param {number} time - 当前时间（秒）
   * @returns {boolean}
   */
  isComplete(time) {
    if (!this.currentMotion) return true;
    
    if (this.currentMotion.type === 'orbit') {
      return time >= this.currentMotion.startTime + this.currentMotion.duration;
    }
    
    return this.positionCurve ? this.positionCurve.isComplete(time) : true;
  }

  /**
   * 清空当前运动
   */
  clear() {
    this.positionCurve = null;
    this.lookAtCurve = null;
    this.fovCurve = null;
    this.currentMotion = null;
  }
}

// ============== 人物运动控制器 ==============

/**
 * 人物运动控制器
 * 管理人物的位置、旋转、动画等
 */
export class CharacterMotionController {
  constructor() {
    this.positionCurve = null;
    this.rotationCurve = null;
    this.currentMotion = null;
  }

  /**
   * 设置移动曲线
   * @param {object} motion - 运动配置
   * @param {string} motion.type - 运动类型（walk/run/jump/idle）
   * @param {number} motion.duration - 持续时间
   * @param {number} motion.startTime - 开始时间
   * @param {Array} motion.from - 起始位置
   * @param {Array} motion.to - 结束位置
   * @param {string} motion.easing - 缓动函数
   * @param {number} motion.startProgress - 函数起始进度
   * @param {number} motion.endProgress - 函数结束进度
   */
  setMotion(motion) {
    this.currentMotion = motion;
    
    if (motion.type === 'walk' || motion.type === 'run') {
      this.positionCurve = new Vector3Curve({
        duration: motion.duration,
        startTime: motion.startTime,
        startValue: motion.from,
        endValue: motion.to,
        startProgress: motion.startProgress || 0,
        endProgress: motion.endProgress || 1,
        easing: motion.easing || 'linear'
      });
    }
  }

  /**
   * 获取指定时间点的人物状态
   * @param {number} time - 当前时间（秒）
   * @returns {object} 人物状态 { position, rotation, animation }
   */
  getState(time) {
    if (!this.currentMotion) return null;

    const motion = this.currentMotion;
    
    if (motion.type === 'walk' || motion.type === 'run') {
      const position = this.positionCurve ? this.positionCurve.getValue(time) : motion.to;
      
      return {
        position,
        animation: motion.type,
        speed: motion.speed || 1
      };
    }
    
    return {
      position: motion.from || [0, 0, 0],
      animation: motion.type || 'idle',
      speed: 0
    };
  }

  /**
   * 检查运动是否已完成
   * @param {number} time - 当前时间（秒）
   * @returns {boolean}
   */
  isComplete(time) {
    if (!this.currentMotion) return true;
    return this.positionCurve ? this.positionCurve.isComplete(time) : true;
  }

  /**
   * 清空当前运动
   */
  clear() {
    this.positionCurve = null;
    this.rotationCurve = null;
    this.currentMotion = null;
  }
}

// ============== 运动序列管理器 ==============

/**
 * 运动序列管理器
 * 管理多个连续的运动
 */
export class MotionSequenceManager {
  constructor() {
    this.sequences = [];
    this.currentTime = 0;
  }

  /**
   * 添加运动到序列
   * @param {object} motion - 运动配置
   */
  addMotion(motion) {
    this.sequences.push(motion);
  }

  /**
   * 清空序列
   */
  clear() {
    this.sequences = [];
    this.currentTime = 0;
  }

  /**
   * 获取指定时间点的当前运动
   * @param {number} time - 当前时间（秒）
   * @returns {object} 当前运动配置
   */
  getCurrentMotion(time) {
    for (let i = this.sequences.length - 1; i >= 0; i--) {
      const motion = this.sequences[i];
      if (time >= motion.startTime && time <= motion.startTime + motion.duration) {
        return motion;
      }
    }
    return null;
  }

  /**
   * 获取总时长
   * @returns {number} 总时长
   */
  getTotalDuration() {
    if (this.sequences.length === 0) return 0;
    const lastMotion = this.sequences[this.sequences.length - 1];
    return lastMotion.startTime + lastMotion.duration;
  }
}

// ============== 工具函数 ==============

/**
 * 解析缓动函数名称
 * @param {string} name - 缓动函数名称
 * @returns {function} 缓动函数
 */
export function parseEasingFunction(name) {
  return EasingFunctions[name] || EasingFunctions.easeInOutSine;
}

/**
 * 获取所有可用的缓动函数名称
 * @returns {Array} 缓动函数名称数组
 */
export function getAvailableEasingFunctions() {
  return Object.keys(EasingFunctions);
}

/**
 * 生成缓动函数说明
 * @returns {string} 说明文本
 */
export function generateEasingGuide() {
  return `
# 缓动函数说明

## 线性
- linear: 匀速移动

## 平方缓动
- easeInQuad: 平方加速
- easeOutQuad: 平方减速
- easeInOutQuad: 平方加速减速

## 立方缓动
- easeInCubic: 立方加速
- easeOutCubic: 立方减速
- easeInOutCubic: 立方加速减速

## 正弦缓动（推荐用于镜头）
- easeInSine: 正弦加速
- easeOutSine: 正弦减速
- easeInOutSine: 正弦加速减速（最平滑）

## 指数缓动（非常平滑）
- easeInExpo: 指数加速
- easeOutExpo: 指数减速
- easeInOutExpo: 指数加速减速

## 弹性缓动（适合跳跃）
- easeInElastic: 弹性加速
- easeOutElastic: 弹性减速
- easeInOutElastic: 弹性加速减速

## 回弹缓动（适合碰撞）
- easeInBack: 回弹加速
- easeOutBack: 回弹减速
- easeInOutBack: 回弹加速减速
`;
}
