/**
 * rig.mjs — 无头骨架台座
 *
 * 为什么要有它：动作文件写的是 18 个 pivot 的 rotation，光看角度判断不了
 * 「手到底抬没抬起来」。本模块用仓库自带的 three（node_modules/three）
 * 把真实的 VoxelCharacter 造出来，只打桩掉 DOM 相关的名牌贴图，
 * 于是可以在 node 里量「手腕/脚踝/头/腰」的世界坐标。
 *
 * 口径与三格取帧完全一致（js/frame-render.js 的 _jointsForApply）：
 *   快照里的标量 = rotation.x；root 是位移；其余两轴不参与。
 * 向量姿态（ACTION_LIBRARY 的 type:'pose' 条目）走 applyVectorPose。
 */
import * as THREE from 'three';
import { VoxelCharacter, POSE_JOINT_MAP } from '../../js/characters.js?v=202612292140';

// 只跳过名牌贴图（它会 document.createElement('canvas')）；其余构建逻辑全用真身
VoxelCharacter.prototype._createNameTag = function () {};

export const JOINTS = Object.entries(POSE_JOINT_MAP);
export const JOINT_NAMES = JOINTS.map(([k]) => k);

export function createRig() {
  const scene = new THREE.Scene();
  const ch = new VoxelCharacter(scene, 'hero', new THREE.Vector3(0, 0, 0));
  return { ch, scene };
}

export function resetPose(ch) {
  for (const [, pivot] of JOINTS) {
    const j = ch[pivot];
    if (j) j.rotation.set(0, 0, 0);
  }
  ch.group.position.set(0, 0, 0);
}

/** 与 frame-render.js 的 _jointsForApply + applyPose 同义：铺零后标量写 x、向量三轴全量 */
export function applySnapshot(ch, snap) {
  resetPose(ch);
  if (!snap || typeof snap !== 'object') return;
  for (const [key, pivot] of JOINTS) {
    const v = snap[key];
    const j = ch[pivot];
    if (!j) continue;
    if (typeof v === 'number') j.rotation.set(v, 0, 0);            // 标量 = rotation.x（既有口径）
    else if (v && typeof v === 'object') j.rotation.set(v.x || 0, v.y || 0, v.z || 0); // 向量（动捕数据动作口径，2026-11-09）
  }
  const r = snap.root;
  if (r && typeof r === 'object') ch.group.position.set(r.x || 0, r.y || 0, r.z || 0);
}

/** 向量姿态：ACTION_LIBRARY 的 pose 条目走这条路（applyPose 收 {x,y,z}） */
export function applyVectorPose(ch, joints) {
  resetPose(ch);
  if (!joints || typeof joints !== 'object') return;
  for (const [key, v] of Object.entries(joints)) {
    const j = ch[key + 'Pivot'];
    if (j && v && typeof v === 'object') j.rotation.set(v.x || 0, v.y || 0, v.z || 0);
  }
}

const _v = new THREE.Vector3();
function world(ch, obj) {
  if (!obj) return new THREE.Vector3();
  ch.group.updateMatrixWorld(true);
  return obj.getWorldPosition(_v).clone();
}

/** 量一具骨架的关键末端世界坐标 */
export function measure(ch) {
  return {
    wristL: world(ch, ch.leftWristPivot),
    wristR: world(ch, ch.rightWristPivot),
    ankleL: world(ch, ch.leftAnklePivot),
    ankleR: world(ch, ch.rightAnklePivot),
    head: world(ch, ch.headPivot),
    waist: world(ch, ch.waistPivot),
    shoulderL: world(ch, ch.leftShoulderPivot),
    shoulderR: world(ch, ch.rightShoulderPivot),
  };
}

/** 静止基准（每次新建台座算一次，作为所有「前伸/升高」的零点） */
export function restPose(ch) {
  resetPose(ch);
  return measure(ch);
}
