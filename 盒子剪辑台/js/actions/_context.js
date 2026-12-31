/**
 * _context.js — 动作模块共享辅助
 *
 * 提供动作模块通用的工具函数，避免每个动作文件重复引入依赖。
 * 动作模块直接解构使用：import { elerp, ease } from './_context.js?v=202612292140';
 *
 * 注意：这些函数依赖 ctx（角色实例）上的 _currentEasing 与 _elerp/_ease 方法，
 * 与 characters.js 原有实现保持完全一致（直接转发到 ctx 的方法）。
 */

import { applyEase, easeLerp } from '../animation-engine.js?v=202612292140';

/**
 * 缓动 lerp：使用角色当前状态的缓动类型
 * 等价于 characters.js 里的 ctx._elerp(a, b, t)
 * @param {object} ctx - 角色实例
 * @param {number} a - 起点
 * @param {number} b - 终点
 * @param {number} t - 进度 0-1
 * @returns {number}
 */
export function elerp(ctx, a, b, t) {
  return easeLerp(a, b, t, ctx._currentEasing);
}

/**
 * 对进度值应用角色当前状态的缓动
 * 等价于 characters.js 里的 ctx._ease(t)
 * @param {object} ctx - 角色实例
 * @param {number} t - 进度 0-1
 * @returns {number}
 */
export function ease(ctx, t) {
  return applyEase(t, ctx._currentEasing);
}

/**
 * 段插值：曲线由调用点显式给，不读 ctx._currentEasing（第72轮·H1）。
 * 与 elerp 的差别只有一点：缓动类型是参数，不是角色当前状态。
 * lag 由调用点先算好再传 t（t_j = max(0, t − lag_j)，见 43 号文档 §14 H3）。
 * @param {object} ctx - 角色实例
 * @param {number|{x,y,z}} a - 起点
 * @param {number|{x,y,z}} b - 终点
 * @param {number} t - 进度 0-1（调用点已减滞后并钳 0）
 * @param {string} curve - applyEase 的类型名（linear/easeOutCubic/punchIn/settleOut…）
 * @returns {number|{x,y,z}}
 */
export function seg(ctx, a, b, t, curve) {
  const e = applyEase(Math.max(0, Math.min(1, t)), curve || 'linear');
  if (typeof a === 'number' && typeof b === 'number') {
    return a + (b - a) * e;
  }
  const out = { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, z: a.z + (b.z - a.z) * e };
  return out;
}

/**
 * 动作结束的统一收尾：切回 idle + 复位姿态
 * 等价于原有 case 分支末尾的 this.state='idle'; this._resetPose();
 * @param {object} ctx - 角色实例
 */
export function finishToIdle(ctx) {
  ctx.state = 'idle';
  ctx._resetPose();
  // W11 WP-03：动作结束后释放三轴基座；下一次 enterAction/首帧重新捕获，
  // 避免跨动作沿用上一个动作的世界坐标基座。
  ctx._actBasePos = null;
  ctx._actRootOffset = null;
  ctx._actGroundRefY = null;
  ctx._actVerticalOwned = false;
}

/**
 * 安全取跳跃基准高度：优先 jumpStartY，回退到当前 group.position.y
 * 等价于原有 (this.jumpStartY ?? this.group.position.y)
 * @param {object} ctx - 角色实例
 * @returns {number}
 */
export function jumpBaseY(ctx) {
  return ctx.jumpStartY ?? ctx.group.position.y;
}
