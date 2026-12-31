/**
 * root-motion.mjs — W11 WP-03 表演 root 位移唯一算术
 *
 * 表演态角色世界位置 = 动作进入时基座 base + 当前源进度的 rootOffset(u)。
 * 实时 tick、seek 求值、三格取帧都必须经此模块，避免再出现「实时只写 y、
 * 取帧写 xyz」的双通道分叉（B-02）。
 *
 * 第一版语义与 frame-render 既有 applyRootOffset 一致：世界轴直接相加
 * （D5 若拍板 local→world 旋转，只在本模块加 yaw 旋转，调用方不变）。
 */

const EPS = 1e-9;

export function hasRootMotion(root, eps = EPS) {
  if (!root || typeof root !== 'object') return false;
  return Math.abs(Number(root.x) || 0) > eps
    || Math.abs(Number(root.y) || 0) > eps
    || Math.abs(Number(root.z) || 0) > eps;
}

/**
 * @param {{x:number,y:number,z:number}} base 动作基座（进入/首帧位置）
 * @param {{x?:number,y?:number,z?:number}} root 源 root 偏移
 * @param {{yaw?:number, space?:'world'|'local'}} [opts] D5 预留；当前仅 world。
 * @returns {{x:number,y:number,z:number}}
 */
export function addRootOffset(base, root, opts = {}) {
  const b = base || { x: 0, y: 0, z: 0 };
  const rx = Number(root?.x) || 0;
  const ry = Number(root?.y) || 0;
  const rz = Number(root?.z) || 0;
  // D5 预留：space==='local' 且给 yaw 时，把 (x,z) 按角色朝向旋转。
  // 当前默认 world（与历史取帧逐位一致），不引入未授权的朝向行为变化。
  if (opts.space === 'local' && Number.isFinite(opts.yaw)) {
    const c = Math.cos(opts.yaw);
    const s = Math.sin(opts.yaw);
    return {
      x: b.x + rx * c + rz * s,
      y: b.y + ry,
      z: b.z - rx * s + rz * c,
    };
  }
  return { x: b.x + rx, y: b.y + ry, z: b.z + rz };
}

/**
 * 直接写到 THREE 风格 group.position（具备 set 方法）。
 * @returns {boolean} 是否写入（无 group/无位移返回 false）
 */
export function applyRootToGroup(group, base, root, opts) {
  if (!group || !group.position || typeof group.position.set !== 'function') return false;
  // 注意：不能用 hasRootMotion 跳过全 0 —— root 曲线回到 0 的那一帧必须把
  // 角色绝对写回基座，否则会停在上一帧的非零位移上。只在「根本没有 root 字段」时让位。
  if (!root || typeof root !== 'object') return false;
  const p = addRootOffset(base, root, opts);
  group.position.set(p.x, p.y, p.z);
  return true;
}

export function isFiniteRootNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v === 'string' && v.trim() !== '') return Number.isFinite(Number(v));
  return false;
}

function rootNumber(v, fallback = NaN) {
  return isFiniteRootNumber(v) ? Number(v) : fallback;
}

function finiteVec3(v) {
  return !!v
    && isFiniteRootNumber(v.x)
    && isFiniteRootNumber(v.y)
    && isFiniteRootNumber(v.z);
}

/**
 * 解析一次 root 写入应使用的绝对基座。
 *
 * WP06 E3：timeline.seek() 会以 dt=0 执行动作 update，角色当前位置已经是
 * “动作基座 + root(u)”。三格取帧随后再显式 applyRootOffset 时，不能把这个
 * 已含 root 的当前位置误当成新基座，否则同一 root 被加两次。活动数据动作的
 * `_actBasePos` 是第一权威；旧手写/外部调用没有该字段时，沿用按 seek 世代
 * 缓存的 `_rootBase`；世代变化或无缓存时才从当前位置重建。
 */
export function resolveRootWriteBase(args = {}) {
  const { actBasePos, rootBase, rootGen, seekGen, currentPosition } = args;
  if (finiteVec3(actBasePos)) {
    return { x: Number(actBasePos.x), y: Number(actBasePos.y), z: Number(actBasePos.z) };
  }
  if (finiteVec3(rootBase) && rootGen === seekGen) {
    return { x: Number(rootBase.x), y: Number(rootBase.y), z: Number(rootBase.z) };
  }
  if (finiteVec3(currentPosition)) {
    return {
      x: Number(currentPosition.x),
      y: Number(currentPosition.y),
      z: Number(currentPosition.z),
    };
  }
  return { x: 0, y: 0, z: 0 };
}

/**
 * 动作运行时地面钳制后的 y 归属。
 *
 * 普通循环移动仍由地面系统每帧对齐；固定一次性表演动作的 root.y 是源片段
 * 垂直表演（蹲伏/跃起等），地面系统不能在 root 写入后无条件覆盖。
 * 地表高度变化时保留进入动作时 base 与地面的高差，避免把角色传送到地表原点。
 */
export function resolveGroundedScriptedY(args = {}) {
  const {
    groundY,
    baseY,
    groundRefY,
    rootY,
    scriptedVertical = false,
  } = args;
  const gy = rootNumber(groundY, 0);
  if (!scriptedVertical) return gy;
  // 注意：不能用 Number.isFinite(Number(null))，因为 Number(null)===0；
  // seek 首帧/reset 后的 null 必须回退到当前地面，而不是地表原点 0。
  const refY = rootNumber(groundRefY, gy);
  const by = rootNumber(baseY, refY);
  const ry = rootNumber(rootY, 0);
  return gy + (by - refY) + ry;
}
