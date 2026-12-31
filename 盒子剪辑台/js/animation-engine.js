/**
 * animation-engine.js — 轻量缓动与「细分关节不写关键帧」规则
 *
 * 本批次说明（反思）：原项目 animation-engine.js（45KB）是缓动曲线 + 姿态混合 + 弹簧物理
 * + 微动作的完整系统，import 旧 JOINT_PIVOT_NAMES（18 关节旧命名）。与 v4 76 关节共存时，
 * 最关键的一条规则是：47 个细分关节（twist/手指三段/脚趾三段/jaw）在本阶段一律恒等旋转，
 * 不写任何关键帧——动画只驱动冻结 18 关节。这里抽离通用缓动工具并显式声明该规则。
 */
import * as THREE from 'three';
import { JOINT_PIVOT_NAMES } from './skeleton-manifest.js?v=202612292140';

/** 18 核心 pivot 名别名；派生自 manifest，不维护第二份手写关节清单。 */
const JOINT_NAMES = JOINT_PIVOT_NAMES;

/** 缓动函数（t: 0~1） */
export function applyEase(t, type = 'easeInOutSine') {
  t = Math.max(0, Math.min(1, t));
  switch (type) {
    case 'linear': return t;
    case 'easeInSine': return 1 - Math.cos(t * Math.PI / 2);
    case 'easeOutSine': return Math.sin(t * Math.PI / 2);
    case 'easeInOutSine': return -(Math.cos(Math.PI * t) - 1) / 2;
    case 'easeOutQuad': return 1 - (1 - t) * (1 - t);
    case 'easeInOutQuad': return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    case 'easeOutCubic': return 1 - Math.pow(1 - t, 3);
    case 'easeInOutCubic': return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case 'easeOutQuart': return 1 - Math.pow(1 - t, 4);
    case 'easeInOutQuart': return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
    case 'easeOutBack': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    }
    case 'easeOutElastic': {
      if (t === 0 || t === 1) return t;
      return Math.pow(2, -10 * t) * Math.sin((t - 0.1) * 5 * Math.PI) + 1;
    }
    // 【第72轮·H1】打击曲线：接触帧速度最大（末端斜率 4.0），用于爆发段
    case 'punchIn': return Math.pow(t, 4);
    // 【第72轮·H1】收势曲线：起步还带速度，末段缓缓收住（起步斜率 4.0，末端 0），用于余韵段
    case 'settleOut': return 1 - Math.pow(1 - t, 4);
    // 快速蓄力 + 惯性收尾 —— 适合攻击/踢腿：前30%快速到达，后70%缓慢过冲回收
    case 'snapOut': {
      if (t < 0.3) return t / 0.3;
      const tt = (t - 0.3) / 0.7;
      return 1.0 + Math.sin(tt * Math.PI) * 0.08 * (1 - tt);
    }
    default: return -(Math.cos(Math.PI * t) - 1) / 2;
  }
}

/** 帧率无关的指数阻尼（每帧调用） */
export function damp(current, target, lambda, dt) {
  return THREE.MathUtils.damp(current, target, lambda, dt);
}

/** 一维平滑（线性插值） */
export function lerp(a, b, t) { return a + (b - a) * t; }

/**
 * 缓动插值：a→b 按 easing 类型插值（动作库 actions/_context.js 依赖）。
 * 纯函数，委托 applyEase；未知缓动类型由 applyEase 回退默认曲线。
 */
export function easeLerp(a, b, t, easing = 'easeInOutSine') {
  return a + (b - a) * applyEase(t, easing);
}

/**
 * 细分关节规则：本集合内的关节 id 在动画阶段恒等旋转、不写关键帧。
 * 与 skeleton-manifest.SUBDIVISION_JOINTS 对应。
 */
export const SUBDIVISION_NO_KEYFRAME = Object.freeze([
  'abdomen', 'upperChest', 'jaw',
  'leftElbowTwist', 'rightElbowTwist',
  'leftWristTwist', 'rightWristTwist',
  'leftThumb', 'leftThumbMid', 'leftThumbTip',
  'leftIndex', 'leftIndexMid', 'leftIndexTip',
  'leftMiddle', 'leftMiddleMid', 'leftMiddleTip',
  'leftRing', 'leftRingMid', 'leftRingTip',
  'leftPinky', 'leftPinkyMid', 'leftPinkyTip',
  'rightThumb', 'rightThumbMid', 'rightThumbTip',
  'rightIndex', 'rightIndexMid', 'rightIndexTip',
  'rightMiddle', 'rightMiddleMid', 'rightMiddleTip',
  'rightRing', 'rightRingMid', 'rightRingTip',
  'rightPinky', 'rightPinkyMid', 'rightPinkyTip',
  'leftKneeTwist', 'rightKneeTwist',
  'leftToeBall', 'leftToe1', 'leftToe2', 'leftToe3',
  'rightToeBall', 'rightToe1', 'rightToe2', 'rightToe3',
]);

/* ============================================================
 * PoseSnapshot（18 核心姿态快照 · C1 收敛）
 * ------------------------------------------------------------
 * 旧版按角色身上所有 Object3D 逐关节捕获，会把 47 细分 + 11 服装/道具锚点卷进快照。
 * C1 收口：capture/blendToward 只遍历 v4 冻结 18 核心 pivot（JOINT_PIVOT_NAMES）；
 * 细分关节保持恒等、不进快照（由父核心推导/被动跟随），服装/道具锚点不参与姿态混合。
 * 字段口径与动作库 getPoseSnapshot 的 18 核心键域一致。
 * ============================================================ */
export class PoseSnapshot {
  constructor() {
    /** @type {Record<string, {x:number,y:number,z:number}>} */
    this.rotations = {};
    /** @type {Record<string, {x:number,y:number,z:number}>} */
    this.positions = {};
  }

  /** 从角色捕获 18 核心 pivot 的 rotation/position。 */
  capture(char) {
    this.rotations = {};
    this.positions = {};
    if (!char) return;
    for (const name of JOINT_PIVOT_NAMES) {
      const obj = char[name];
      if (obj && obj.isObject3D && obj.rotation) {
        this.rotations[name] = {
          x: obj.rotation.x,
          y: obj.rotation.y,
          z: obj.rotation.z,
        };
        this.positions[name] = {
          x: obj.position.x,
          y: obj.position.y,
          z: obj.position.z,
        };
      }
    }
  }

  /** 将快照姿态以 weight 权重混合到角色当前姿态上（仅 18 核心）。 */
  blendToward(char, weight) {
    weight = Math.max(0, Math.min(1, weight));
    if (!char) return;
    const inv = 1 - weight;
    for (const name of JOINT_PIVOT_NAMES) {
      const pivot = char[name];
      const rot = this.rotations[name];
      if (!pivot || !rot) continue;
      pivot.rotation.x = pivot.rotation.x * inv + rot.x * weight;
      pivot.rotation.y = pivot.rotation.y * inv + rot.y * weight;
      pivot.rotation.z = pivot.rotation.z * inv + rot.z * weight;
      const pos = this.positions[name];
      if (pos) {
        pivot.position.x = pivot.position.x * inv + pos.x * weight;
        pivot.position.y = pivot.position.y * inv + pos.y * weight;
        pivot.position.z = pivot.position.z * inv + pos.z * weight;
      }
    }
  }
}
