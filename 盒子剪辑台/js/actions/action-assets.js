/**
 * action-assets.js — 5000项目外置动作资产库（桥接5010盒子剪辑台动作库）
 *
 * 桥接机制（S18x）：
 *   - category：完全从5010动作文件 import（/engine-actions/xxx.js），消除5000本地硬编码
 *   - duration：对齐 js/prompt-kb/actions.json（与5010 actions.json 一致，SSOT v1.2）
 *   - blend2d：从 actions.json blendSpace 结构化对象提取 2D 混合空间坐标
 *   - poseSnapshot：5000特有（页面3D预览用），5010动作文件无此概念
 *   - 过渡动作 crouch/land：5010已补充独立动作文件，两端共享
 *
 * 设计原则：
 *   1. 本文件是 builder/pose-advisor 唯一的动作资产来源——消除 builder 内 ENGINE_ACTION_ASSETS 硬编码
 *   2. category 完全来自5010动作库，5010新增/修改后5000自动生效
 *   3. poseSnapshot 仅用于页面预览（引擎导出仍按 type 播放真实动画）
 *   4. 固定动作定义：category !== 'locomotion' 或 isFixed===true（walk/run 除外）
 */

// ===== 从5010动作库 import 所有动作的 category（完全调用，消除本地副本） =====
// 5010动作文件名是状态名（attacking/walking），5000用短名（attack/walk），此处建立映射
import { category as idle_cat } from './idle.js?v=202612292140';
import { category as walk_cat } from './walking.js?v=202612292140';
import { category as run_cat } from './running.js?v=202612292140';
import { category as sit_cat } from './sitting.js?v=202612292140';
import { category as stand_cat } from './standing.js?v=202612292140';
import { category as wave_cat } from './waving.js?v=202612292140';
import { category as nod_cat } from './nodding.js?v=202612292140';
import { category as shake_head_cat } from './shaking_head.js?v=202612292140';
import { category as look_around_cat } from './looking_around.js?v=202612292140';
import { category as point_cat } from './pointing.js?v=202612292140';
import { category as bow_cat } from './bowing.js?v=202612292140';
import { category as shrug_cat } from './shrugging.js?v=202612292140';
import { category as cheer_cat } from './cheering.js?v=202612292140';
import { category as stretch_cat } from './stretching.js?v=202612292140';
import { category as attack_cat } from './attacking.js?v=202612292140';
import { category as kick_cat } from './kicking.js?v=202612292140';
import { category as uppercut_cat } from './uppercutting.js?v=202612292140';
import { category as cast_cat } from './casting.js?v=202612292140';
import { category as jump_cat } from './jumping.js?v=202612292140';
import { category as hit_cat } from './hit.js?v=202612292140';
import { category as dodge_cat } from './dodge.js?v=202612292140';
import { category as backstep_cat } from './backstepping.js?v=202612292140';
import { category as face_cat } from './face.js?v=202612292140';
import { category as stop_cat } from './stop.js?v=202612292140';
import { category as crouch_cat } from './crouch.js?v=202612292140';
import { category as land_cat } from './land.js?v=202612292140';
import { category as flying_cat } from './flying.js?v=202612292140';
import { category as leap_forward_cat } from './leap-forward.js?v=202612292140';
import { category as leap_backward_cat } from './leap-backward.js?v=202612292140';
import { category as slide_landing_cat } from './slide-landing.js?v=202612292140';

/** 5010动作 category 映射（短名 → 5010 category） */
const ENGINE_CATEGORY = {
  idle: idle_cat, walk: walk_cat, run: run_cat, sit: sit_cat, stand: stand_cat,
  wave: wave_cat, nod: nod_cat, shake_head: shake_head_cat, look_around: look_around_cat,
  point: point_cat, bow: bow_cat, shrug: shrug_cat, cheer: cheer_cat, stretch: stretch_cat,
  attack: attack_cat, kick: kick_cat, uppercut: uppercut_cat, cast: cast_cat, jump: jump_cat,
  hit: hit_cat, dodge: dodge_cat, backstep: backstep_cat,
  face: face_cat, stop: stop_cat, crouch: crouch_cat, land: land_cat,
  flying: flying_cat, leap_forward: leap_forward_cat, leap_backward: leap_backward_cat, slide_landing: slide_landing_cat,
};

// ===== 22个基础动作 + 2辅助 + 2过渡 = 26个动作资产 =====
export const ACTION_ASSETS = {
  // --- locomotion（移动动作，3个）---
  idle:       { duration: 2.0, category: ENGINE_CATEGORY.idle, oneShot: false, blend2d: null, isFixed: true },
  walk:       { duration: 3.0, category: ENGINE_CATEGORY.walk, oneShot: false, blend2d: null, isFixed: false },
  run:        { duration: 2.0, category: ENGINE_CATEGORY.run, oneShot: false, blend2d: { x: 0.5, y: 1 }, isFixed: false },

  // --- pose（姿态动作，2个基础 + 2辅助 face/stop）---
  sit:        { duration: 2.5, category: ENGINE_CATEGORY.sit, oneShot: true, blend2d: null, isFixed: true },
  stand:      { duration: 2.0, category: ENGINE_CATEGORY.stand, oneShot: true, blend2d: null, isFixed: true },
  face:       { duration: 0.3, category: ENGINE_CATEGORY.face, oneShot: false, blend2d: null, isFixed: true },
  stop:       { duration: 0.4, category: ENGINE_CATEGORY.stop, oneShot: true, blend2d: null, isFixed: true },

  // --- social（社交动作，7个）---
  wave:       { duration: 2.0, category: ENGINE_CATEGORY.wave, oneShot: true, blend2d: null, isFixed: true },
  nod:        { duration: 1.0, category: ENGINE_CATEGORY.nod, oneShot: true, blend2d: null, isFixed: true },
  shake_head: { duration: 1.0, category: ENGINE_CATEGORY.shake_head, oneShot: true, blend2d: null, isFixed: true },
  look_around:{ duration: 3.0, category: ENGINE_CATEGORY.look_around, oneShot: true, blend2d: null, isFixed: true },
  point:      { duration: 2.0, category: ENGINE_CATEGORY.point, oneShot: true, blend2d: null, isFixed: true },
  bow:        { duration: 1.5, category: ENGINE_CATEGORY.bow, oneShot: true, blend2d: { x: 0.5, y: 1 }, isFixed: true },
  shrug:      { duration: 1.0, category: ENGINE_CATEGORY.shrug, oneShot: true, blend2d: null, isFixed: true },

  // --- emotion（情绪动作，2个）---
  cheer:      { duration: 2.0, category: ENGINE_CATEGORY.cheer, oneShot: true, blend2d: null, isFixed: true },
  stretch:    { duration: 2.0, category: ENGINE_CATEGORY.stretch, oneShot: true, blend2d: null, isFixed: true },

  // --- combat（战斗动作，8个基础 + 2过渡 crouch/land）---
  attack:     { duration: 1.0, category: ENGINE_CATEGORY.attack, oneShot: true, blend2d: { x: 1, y: 0 }, isFixed: true },
  kick:       { duration: 0.8, category: ENGINE_CATEGORY.kick, oneShot: true, blend2d: { x: 0.5, y: 1 }, isFixed: true },
  uppercut:   { duration: 1.0, category: ENGINE_CATEGORY.uppercut, oneShot: true, blend2d: null, isFixed: true },
  cast:       { duration: 2.0, category: ENGINE_CATEGORY.cast, oneShot: true, blend2d: null, isFixed: true },
  jump:       { duration: 1.0, category: ENGINE_CATEGORY.jump, oneShot: true, blend2d: null, isFixed: true, parabolaHeight: 2.5 },
  hit:        { duration: 0.5, category: ENGINE_CATEGORY.hit, oneShot: true, blend2d: null, isFixed: true },
  dodge:      { duration: 0.6, category: ENGINE_CATEGORY.dodge, oneShot: true, blend2d: null, isFixed: true },
  backstep:   { duration: 0.7, category: ENGINE_CATEGORY.backstep, oneShot: true, blend2d: null, isFixed: true },
  crouch:     { duration: 0.3, category: ENGINE_CATEGORY.crouch, oneShot: true, blend2d: null, isFixed: true, source: 'action-registry' },
  land:       { duration: 0.25, category: ENGINE_CATEGORY.land, oneShot: true, blend2d: null, isFixed: true, source: 'action-registry' },

  // --- locomotion（移动动作，P3新增4个，对齐5010端）---
  flying:      { duration: 2.5, category: ENGINE_CATEGORY.flying, oneShot: true, blend2d: null, isFixed: false },
  leap_forward:{ duration: 1.0, category: ENGINE_CATEGORY.leap_forward, oneShot: true, blend2d: null, isFixed: false },
  leap_backward:{ duration: 1.0, category: ENGINE_CATEGORY.leap_backward, oneShot: true, blend2d: null, isFixed: false },
  slide_landing:{ duration: 1.2, category: ENGINE_CATEGORY.slide_landing, oneShot: true, blend2d: null, isFixed: false },
};

/**
 * 动作代表性姿态快照（用于页面预览，引擎导出仍按 type 播放真实动画）
 * 方向约定（S13锚定）：leg.x 正=髋屈前摆/负=髋伸后坐；shin.x∈[0,2.8] 正=膝屈；
 *   forearm.x∈[-2.8,0] 负=肘后屈；arm.x 正=前摆；body.x 负=后仰；leg.z 正=腿张开。
 * 覆盖规则：只覆盖动作相关关节，其余继承首帧识别值。
 */
export const ACTION_POSE_SNAPSHOTS = {
  jump: { // 蹬伸中段：膝近伸直、双臂前上摆、躯干前倾送力
    body: { x: 0.05 },
    leftLeg: { x: 0.10 }, rightLeg: { x: 0.10 },
    leftShin: { x: 0.20 }, rightShin: { x: 0.20 },
    leftArm: { x: 1.10 }, rightArm: { x: 1.10 },
  },
  kick: { // 爆发段：踢出 shin 近伸直 + 支撑腿微屈 + 躯干后仰平衡 + 同侧臂前摆/对侧臂后摆
    body: { x: -0.25 },
    leftShin: { x: 0.10 }, rightShin: { x: 0.35 },
    leftLeg: { x: 1.20 }, rightLeg: { x: 0 },
    leftArm: { x: 1.80 }, rightArm: { x: -1.00 },
  },
  attack: { // 挥击：主臂前挥、躯干前倾送力、双腿稳定微屈
    body: { x: 0.25 },
    leftArm: { x: 1.60 }, rightArm: { x: -0.50 },
    leftShin: { x: 0.30 }, rightShin: { x: 0.30 },
  },
  uppercut: { // 上勾：主臂前上挥、肘屈、躯干前倾
    body: { x: 0.20 },
    leftArm: { x: 1.20 }, leftForearm: { x: 0.60 },
    rightArm: { x: -0.40 },
  },
  hit: { // 受击：躯干后仰、双臂回收、膝微屈
    body: { x: -0.35 },
    leftArm: { x: -0.60 }, rightArm: { x: -0.60 },
    leftShin: { x: 0.80 }, rightShin: { x: 0.80 },
  },
  dodge: { // 闪避：躯干侧移后仰、双腿屈
    body: { x: -0.20, z: 0.60 },
    leftShin: { x: 0.90 }, rightShin: { x: 0.90 },
  },
  backstep: { // 后撤：躯干后移、双腿后摆
    body: { z: 0.35 },
    leftLeg: { x: -0.35 }, rightLeg: { x: -0.35 },
    leftShin: { x: 0.50 }, rightShin: { x: 0.50 },
  },
  cast: { // 施法：主臂前伸、肘微屈、躯干微前倾
    body: { x: 0.10 },
    leftArm: { x: 0.90 }, leftForearm: { x: 0.40 },
  },
  wave: { // 挥手：右臂上举、前臂微屈摆动、躯干微右转
    body: { z: 0.20 },
    rightArm: { x: 1.80 }, rightForearm: { x: 0.30 },
  },
  nod: { // 点头：颈部前屈、头随之前低
    head: { x: 0.15 }, neck: { x: 0.10 },
  },
  shake_head: { // 摇头：头左右yaw、颈小幅跟随
    head: { y: 0.30 }, neck: { y: 0.10 },
  },
  look_around: { // 环顾：头较大幅度左右转、颈跟随
    head: { y: 0.60 }, neck: { y: 0.20 },
  },
  point: { // 指向：右臂前伸、右前臂近伸直
    rightArm: { x: 1.40 }, rightForearm: { x: 0.05 },
  },
  bow: { // 鞠躬：躯干大幅前倾、双臂自然下垂
    body: { x: 0.70 },
    leftArm: { x: -0.15 }, rightArm: { x: -0.15 },
  },
  shrug: { // 耸肩：双臂微屈外展、对称上抬
    leftArm: { x: -0.05, z: 0.10 }, rightArm: { x: -0.05, z: -0.10 },
  },
  cheer: { // 欢呼：双臂上举、躯干微后仰、头微仰
    body: { x: -0.10 },
    leftArm: { x: 1.90 }, rightArm: { x: 1.90 },
    head: { x: -0.10 },
  },
  stretch: { // 伸展：双臂对称上举、躯干伸展微后仰
    body: { x: -0.15 },
    leftArm: { x: 1.95 }, rightArm: { x: 1.95 },
    leftForearm: { x: 0.10 }, rightForearm: { x: 0.10 },
  },
  idle: { // 待机：双腿微屈、双臂自然下垂、躯干中立
    leftShin: { x: 0.10 }, rightShin: { x: 0.10 },
    leftArm: { x: -0.10 }, rightArm: { x: -0.10 },
  },
  sit: { // 坐姿：髋屈前摆、膝深屈、躯干直立微前倾
    body: { x: 0.05 },
    leftLeg: { x: 1.20 }, rightLeg: { x: 1.20 },
    leftShin: { x: 2.00 }, rightShin: { x: 2.00 },
  },
  stand: { // 站立：双腿近伸直、双臂自然下垂
    leftShin: { x: 0.05 }, rightShin: { x: 0.05 },
    leftArm: { x: -0.05 }, rightArm: { x: -0.05 },
  },
  face: { // 表情：头颈部微动
    head: { x: 0.05, y: 0.05 }, neck: { x: 0.03 },
  },
  stop: { // 停步：躯干微后倾、双腿微屈制动
    body: { x: -0.15 },
    leftShin: { x: 0.30 }, rightShin: { x: 0.30 },
  },
  walk: { // 行走：左腿前迈、右腿后摆、对侧摆臂、膝微屈
    body: { x: 0.05 },
    leftLeg: { x: 0.40 }, rightLeg: { x: -0.30 },
    leftShin: { x: 0.25 }, rightShin: { x: 0.35 },
    leftArm: { x: -0.30 }, rightArm: { x: 0.30 },
  },
  run: { // 奔跑：双腿前后大步、双臂屈肘前后摆动、躯干前倾
    body: { x: 0.15 },
    leftLeg: { x: 0.70 }, rightLeg: { x: -0.60 },
    leftShin: { x: 0.40 }, rightShin: { x: 0.50 },
    leftArm: { x: 0.40 }, rightArm: { x: -0.40 },
    leftForearm: { x: -0.80 }, rightForearm: { x: -0.80 },
  },
  crouch: { // 下蹲：深膝屈、髋前屈、躯干前倾
    body: { x: 0.20 },
    leftLeg: { x: 0.30 }, rightLeg: { x: 0.30 },
    leftShin: { x: 1.00 }, rightShin: { x: 1.00 },
  },
  land: { // 落地：膝屈吸收冲击、躯干前倾、双臂微张缓冲
    body: { x: 0.15 },
    leftShin: { x: 0.60 }, rightShin: { x: 0.60 },
    leftArm: { x: -0.20 }, rightArm: { x: -0.20 },
  },

  // --- P3新增：5010端对齐的4个locomotion动作快照 ---
  flying: { // 超人式飞行：身体平俯、双腿后伸并拢、双臂前伸贴体、头微抬
    body: { x: 0.80 },
    leftLeg: { x: -0.30 }, rightLeg: { x: -0.30 },
    leftShin: { x: 0.10 }, rightShin: { x: 0.10 },
    leftArm: { x: 0.30 }, rightArm: { x: 0.30 },
    head: { x: -0.10 },
  },
  leap_forward: { // 前跃空中伸展：躯干前倾、左腿前迈、右腿后摆、双臂后摆
    body: { x: 0.25 },
    leftLeg: { x: 0.50 }, rightLeg: { x: -0.30 },
    leftShin: { x: 0.15 }, rightShin: { x: 0.30 },
    leftArm: { x: -0.40 }, rightArm: { x: -0.40 },
  },
  leap_backward: { // 后跃空中：躯干后仰、双腿前收、双臂前摆平衡
    body: { x: -0.30 },
    leftLeg: { x: 0.30 }, rightLeg: { x: 0.30 },
    leftShin: { x: 0.40 }, rightShin: { x: 0.40 },
    leftArm: { x: 0.30 }, rightArm: { x: 0.30 },
  },
  slide_landing: { // 落地滑行：躯干后仰减速、左腿伸直前伸贴地、右腿弯曲支撑、双臂后摆
    body: { x: -0.40 },
    leftLeg: { x: -0.50 }, leftShin: { x: 0.10 },
    rightLeg: { x: 0.60 }, rightShin: { x: 0.50 },
    leftArm: { x: -0.30 }, rightArm: { x: -0.30 },
  },
};

// ===== 查询接口 =====

/** 按名取动作资产（未注册返回 null） */
export function getActionAsset(id) {
  return ACTION_ASSETS[id] || null;
}

/** 获取动作时长（未注册返回默认1.0） */
export function getActionDuration(id) {
  return ACTION_ASSETS[id]?.duration ?? 1.0;
}

/** 获取动作分类（未注册返回 'unknown'） */
export function getActionCategory(id) {
  return ACTION_ASSETS[id]?.category ?? 'unknown';
}

/** 判断是否固定动作（原地无位移） */
export function isFixedAction(id) {
  const asset = ACTION_ASSETS[id];
  if (asset) return asset.isFixed !== false;
  return id !== 'walk' && id !== 'run'; // 默认：walk/run 是移动动作，其余固定
}

/** 获取动作代表性姿态快照（未注册返回 null） */
export function getActionPoseSnapshot(id) {
  return ACTION_POSE_SNAPSHOTS[id] || null;
}

/** 列出全部动作 id */
export function listActionIds() {
  return Object.keys(ACTION_ASSETS);
}

/** 按分类列出动作 */
export function listActionsByCategory(category) {
  return Object.entries(ACTION_ASSETS)
    .filter(([_, v]) => v.category === category)
    .map(([k]) => k);
}

/** 统计 */
export function stats() {
  const byCategory = {};
  let fixed = 0, moving = 0;
  for (const [id, v] of Object.entries(ACTION_ASSETS)) {
    byCategory[v.category] = (byCategory[v.category] || 0) + 1;
    if (v.isFixed) fixed++; else moving++;
  }
  return { total: Object.keys(ACTION_ASSETS).length, fixed, moving, byCategory, withSnapshot: Object.keys(ACTION_POSE_SNAPSHOTS).length };
}
