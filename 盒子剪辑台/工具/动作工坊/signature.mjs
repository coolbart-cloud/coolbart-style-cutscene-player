/**
 * signature.mjs — 动作语义签名
 *
 * 一句话：不看角度，只看「手和脚最后到了哪儿」。
 *
 * 为什么不信角度：轴表的语义只在静止位成立。父关节一转，子关节的局部轴跟着转，
 * 「+x 是后」在复合姿态里可能不再是后。唯一稳的判据是世界坐标 ——
 * 把快照喂给真实骨架，量末端位置，跟静止基准比。
 *
 * 用法（供 cli.mjs）：
 *   const sig = await computeAll();      // 79 个动作的签名
 *   const one = await computeSignature('waving');
 */
import { createRig, applySnapshot, measure, restPose } from './rig.mjs?v=202612292140';
import { ids as allIds, getAction } from '../../js/actions/action-registry.js?v=202612292140';

const STEPS = 20;              // 采样点数（p = i/20，含 0 与 1）
const LEG_KEYS = ['leftLeg', 'rightLeg', 'leftShin', 'rightShin', 'leftAnkle', 'rightAnkle'];
const ARM_KEYS = ['leftShoulder', 'rightShoulder', 'leftArm', 'rightArm', 'leftForearm', 'rightForearm', 'leftWrist', 'rightWrist'];

function zeros() {
  return {
    handR_up: -99, handR_fwd: -99, handL_up: -99, handL_fwd: -99,
    footR_fwd: -99, footR_up: -99, footL_fwd: -99, footL_up: -99,
    hip_drop: 0, head_drop: 0, motion: 0,
    legAmp: 0, armAmp: 0,
  };
}

/** 单个动作的签名。返回 null 表示模块没有可用快照。 */
export function computeSignature(id, rig) {
  const mod = getAction(id);
  if (!mod || typeof mod.getPoseSnapshot !== 'function') return null;
  const { ch } = rig;
  const rest = rig.rest;
  const m = zeros();
  let prev = null;
  let ok = 0;

  for (let i = 0; i <= STEPS; i++) {
    const p = i / STEPS;
    let snap;
    try { snap = mod.getPoseSnapshot(p); } catch { continue; }
    if (!snap || typeof snap !== 'object') continue;
    ok++;
    applySnapshot(ch, snap);
    const w = measure(ch);

    m.handR_up = Math.max(m.handR_up, w.wristR.y - rest.shoulderR.y);
    m.handR_fwd = Math.max(m.handR_fwd, w.wristR.z - rest.wristR.z);
    m.handL_up = Math.max(m.handL_up, w.wristL.y - rest.shoulderL.y);
    m.handL_fwd = Math.max(m.handL_fwd, w.wristL.z - rest.wristL.z);
    m.footR_fwd = Math.max(m.footR_fwd, w.ankleR.z - rest.ankleR.z);
    m.footR_up = Math.max(m.footR_up, w.ankleR.y - rest.ankleR.y);
    m.footL_fwd = Math.max(m.footL_fwd, w.ankleL.z - rest.ankleL.z);
    m.footL_up = Math.max(m.footL_up, w.ankleL.y - rest.ankleL.y);
    m.hip_drop = Math.min(m.hip_drop, w.waist.y - rest.waist.y);
    m.head_drop = Math.min(m.head_drop, w.head.y - rest.head.y);

    if (prev) m.motion += w.wristR.distanceTo(prev.wR) + w.ankleR.distanceTo(prev.aR);
    prev = { wR: w.wristR, aR: w.ankleR };

    // 关节幅度直接读快照：这是「有没有腿」的唯一可靠口径
    // 标量 = |x|；向量 = 三轴最大分量（动捕数据动作口径，2026-11-09）
    const ampOf = (v) => typeof v === 'number' ? Math.abs(v)
      : (v && typeof v === 'object') ? Math.max(Math.abs(v.x || 0), Math.abs(v.y || 0), Math.abs(v.z || 0)) : 0;
    for (const k of LEG_KEYS) m.legAmp = Math.max(m.legAmp, ampOf(snap[k]));
    for (const k of ARM_KEYS) m.armAmp = Math.max(m.armAmp, ampOf(snap[k]));
  }

  if (!ok) return null;
  m.samples = ok;
  m.id = id;
  m.category = mod.category || '';
  m.duration = typeof mod.duration === 'number' ? mod.duration : null;
  return m;
}

export function createSession() {
  const rig = createRig();
  rig.rest = restPose(rig.ch);
  return rig;
}

export function computeAll() {
  const rig = createSession();
  const out = {};
  for (const id of allIds()) {
    const s = computeSignature(id, rig);
    if (s) out[id] = s;
  }
  return out;
}

/** 舍入到 3 位，便于存盘比对 */
export function roundSig(sig) {
  const o = {};
  for (const [k, v] of Object.entries(sig)) {
    o[k] = typeof v === 'number' ? +v.toFixed(3) : v;
  }
  return o;
}
