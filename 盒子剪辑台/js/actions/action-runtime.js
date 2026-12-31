/**
 * action-runtime.js — v4 动作运行时桥（C1 批次 · 状态机收口）
 * ============================================================
 * 职责：把动作注册表（action-registry）里的 update(ctx, dt) 接到 v4 角色实例。
 * 角色实例本身充当 ctx（18 核心 pivot + 运行时字段已在 characters.js `_initActionCtx` 补齐）。
 *
 * C1 口径（在 B2 最小可跑基础上收口）：
 *   - 完整状态机：基础层（locomotion/pose/combat 全身）+ 叠加层（social/emotion 上半身）；
 *     未知动作显式 warn 并回退 idle，不抛错、不残留上一姿态。
 *   - 切换过渡：进新基础动作时捕获旧姿态快照，按可配过渡时长做帧级淡入淡出（easeInOutSine）。
 *   - 真实位移与朝向：循环移动动作由运行时按朝向 + 速度逐帧驱动 group x/z；
 *     朝向阻尼对准移动方向；C2 起 groundY 由世界地表高度驱动，水平碰撞/台阶爬升接世界。
 *   - 2D 混合空间：速度 × 转向两轴连续加权（idle/walk/run），权重记录到
 *     _locomotionBlend；三态在过渡带连续插值，不做速度阈值硬切。
 *   - 多动作叠层：基础下肢/髋部 + 叠加上半身（走路 + 挥手同播），叠加层不覆盖下肢/髋部。
 *
 * 红线：动作文件零改动；本模块不直接写细分/服装关节，只通过动作回写 18 核心 pivot。
 */

import {
  dispatch,
  resolveActionId,
  getDuration,
  list,
  ids,
  getAction,
} from './action-registry.js?v=202612292140';
import { getActionMeta } from '../node-registry.js?v=202612292140';
import { applyEase } from '../animation-engine.js?v=202612292140';
// 【第 13 轮 W-12】过渡时长查表单源（手动 blend > 状态对查表 > 角色基础值 > 0.25）。
// 纯叶子模块，无依赖；cinematic 的 applyActionBlend 与本文件共用同一张表。
// 【第 17 轮 W-14】补第 2 列：缓动曲线查表（resolveTransitionCurve，默认 easeInOutSine）。
import { resolveTransitionDuration, resolveTransitionCurve } from '../transition-config.js?v=202612292140';
// 【第 14 轮 W-13】通用次级运动 / 微动作层。协议两条：
//   ① 分发之前 undo（撤销上一帧叠加，保证动作读到的是自己写的基础值，也让弹簧不自我追逐）；
//   ② 姿态定稿之后 tick（叠加本帧的惯性/余韵与有机微动）。
import { undoSecondary, tickSecondary } from '../secondary-motion.js?v=202612292140';
import { resolveGroundedScriptedY, isFiniteRootNumber } from '../root-motion.mjs?v=202612292140';

/**
 * 一次性动作的前缀清单。进入新基础动作时按前缀派生清零
 * `<prefix>Elapsed/Duration/BaseY/StartX/StartY/StartZ/Phase/Blend`，
 * 未在某动作上使用的派生字段写 0 无副作用。
 */
const ONE_SHOT_PREFIXES = [
  'attack', 'backstep', 'bow', 'cast', 'cheer', 'crouch', 'dodge', 'dodgeWeapon',
  'face', 'fallBackStiff', 'fly', 'hangOffEdge', 'hit', 'jump', 'kick', 'kneelCough',
  'land', 'leapBack', 'leap', 'lookAround', 'nod', 'pantKnee', 'parryKick', 'point',
  'shakeHead', 'shrug', 'slide', 'stagger', 'stop', 'stretch', 'talk', 'throw',
  'throwHeavy', 'uppercut', 'wave',
];

/** 跨前缀的专项位移/相位/方向字段名。 */
const SPECIAL_RESET_FIELDS = [
  'faceTargetYaw', 'dodgeDir', 'dodgeWeaponDir',
  'attackStartX', 'attackStartZ', 'crouchStartY', 'fallBackStiffStartY', 'hitStartY',
  'jumpStartY', 'landStartY', 'staggerStartX', 'staggerStartY', 'staggerStartZ',
  'throwHeavyStartZ',
];

/** 叠加层分类：只覆盖上半身（颈/头/双臂链），下肢与髋部归基础层。 */
const OVERLAY_CATEGORIES = new Set(['social', 'emotion']);

/** 循环移动动作 id（运行时按朝向+速度驱动真实位移）。
 *  第43轮：步态四口——walking_female/running_female 与 walking/running 同为
 *  循环移动（characters.js walkAlong/runAlong 按 char.gait 选 id，见工单 D4）。 */
const LOCOMOTION_IDS = new Set(['walking', 'running', 'walking_female', 'running_female']);

/** 叠加动作 id → 其 elapsed 字段前缀（收尾检测用；与动作文件 ctxField 口径一致）。 */
const OVERLAY_ID_PREFIX = {
  waving: 'wave', nodding: 'nod', cheering: 'cheer', talk: 'talk',
  shrugging: 'shrug', pointing: 'point', shaking_head: 'shakeHead',
  looking_around: 'lookAround', bowing: 'bow', stretching: 'stretch',
};

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/**
 * 复位角色上的动作运行时状态（不动姿态；姿态复位走 _resetPose）。
 * @param {VoxelCharacter} char
 */
function resetActionState(char) {
  ONE_SHOT_PREFIXES.forEach(p => {
    ['Elapsed', 'Duration', 'BaseY', 'StartX', 'StartY', 'StartZ', 'Phase', 'Blend']
      .forEach(suffix => { char[`${p}${suffix}`] = 0; });
  });
  SPECIAL_RESET_FIELDS.forEach(f => { char[f] = 0; });

  // 通用一次性计时
  char.actElapsed = 0;
  char.actDuration = 0;

  // W11 WP-02/03：播放时间映射与单次收尾闸、root 位移基座（enterAction 成功后按 opts 重挂）。
  char.playbackTimeMap = null;
  char.playbackPolicy = null;
  char._finishFired = false;
  char._actBasePos = null;
  char._actRootOffset = null;
  char._actGroundRefY = null;
  char._actVerticalOwned = false;
  char._pbMapKey = null;
  char._pbMap = null;

  // 循环动作相位
  char.walkPhase = 0;

  // 位移追踪
  char._moveTotalLen = 0;
  char._moveWalkedLen = 0;
  char._moveVariant = null;
  char._w72x0 = 0;
  char._w72z0 = 0;

  // 脚步下沉
  char._footSink = 0;

  // 第107轮：手部两态通道清零（默认捏合拳形；有道具一侧 _syncHandPose 再锁 0）
  if (!char._handOpenCh) char._handOpenCh = { left: 0, right: 0 };
  char._handOpenCh.left = 0;
  char._handOpenCh.right = 0;

  // 关闭混合空间占位
  char.setCombatBlend(null);
  char.setEmotionBlend(null);
  char.setWaveBlend(null);
}

/** 叠加层计时字段轻量复位（不动基础层 Duration/基准高度/位移基准）。 */
function resetOverlayState(char) {
  Object.values(OVERLAY_ID_PREFIX).forEach(p => {
    ['Elapsed', 'Phase', 'Blend'].forEach(suffix => { char[`${p}${suffix}`] = 0; });
  });
}

/** 未知动作/未命中模块的默认落点：回 idle，清位移与叠加层，复原 18 核心姿态。 */
function fallbackToIdle(char) {
  char._sm.base = 'idle';
  char._sm.overlay = null;
  char._sm.overlayWeight = 0;
  char._sm.transition = null;
  char._sm.baseUpper = null;
  char._sm.overlayExiting = null;
  char.state = 'idle';
  char.stopLocomotion();
  char._resetPose();
}

/**
 * 【第 13 轮 W-12】取用一次性过渡时长覆盖（consume-once）。
 *
 * 为什么是「取一次就清」而不是读常驻字段：宏 `blend=0.6` 只针对这一条动作事件。
 * 常驻会让后续没写 blend 的动作继承 0.6，状态对查表（transition-config）就永远读不到值。
 * 清空动作放在读取处，而不是依赖调用方事后复位——调用方（cinematic 的 40 个 case）
 * 有分支不进动作（pose/face/remove），靠它们复位必然漏。
 * @returns {number|null} 本次生效的手动覆盖；无则 null
 */
function takeBlendOverride(char) {
  const v = char._blendOverride;
  if (char._blendOverride !== null && char._blendOverride !== undefined) char._blendOverride = null;
  return (typeof v === 'number' && Number.isFinite(v) && v >= 0) ? v : null;
}

/**
 * 【第 17 轮 W-14】读旧一次性动作的剩余播放时间（at_end crossfade 用）。
 *
 * 计时字段取值（第 48 轮修正）：基础一次性动作既有手写版（waving 等按前缀字段
 * waveElapsed/waveDuration 计时），也有数据动作（attacking 等导出 ctxField='act'，
 * 由 data-action 读写 actElapsed/actDuration）。因此先读模块自己的 ctxField，读不到
 * 合法值再回落到按 ONE_SHOT_PREFIXES 反推的前缀字段。
 *
 * 注意：必须在 enterBaseAction 开头、resetActionState 与「给所有前缀重写 Duration」
 * 之前调用；否则读到的是新动作清零/覆盖后的时长，at_end 会退化成「新动作时长」。
 *
 * @returns {number|null} 剩余秒数（>1e-3）；已收尾/读不到进度时 null
 */
function oneShotRemain(char, prevBase) {
  const snake = (s) => s.replace(/([A-Z])/g, (m) => '_' + m.toLowerCase());
  let prefix = null;
  for (const p of ONE_SHOT_PREFIXES) {
    if (prevBase === p || prevBase === p + 'ing' || prevBase === snake(p) + 'ing') { prefix = p; break; }
  }
  if (!prefix) return null;
  const mod = getAction(prevBase);
  let ctxField = mod && typeof mod.ctxField === 'string' && mod.ctxField ? mod.ctxField : null;
  // 基础层数据动作（非叠加类）生成器统一 ctxField='act'，但导出面未单独暴露
  // ctxField；按 isDataAction + 非 social/emotion 识别，否则会误读已被清零的
  // attackElapsed 等前缀字段（第 48 轮 M3a 回归：attacking 断走到过渡=2）。
  if (!ctxField && mod && mod.isDataAction && !OVERLAY_CATEGORIES.has(mod.category)) ctxField = 'act';
  let dur = ctxField ? char[`${ctxField}Duration`] : NaN;
  let el = ctxField ? char[`${ctxField}Elapsed`] : NaN;
  if (!(typeof dur === 'number' && dur > 0) || typeof el !== 'number') {
    dur = char[`${prefix}Duration`];
    el = char[`${prefix}Elapsed`];
  }
  if (!(typeof dur === 'number' && dur > 0) || typeof el !== 'number') return null;
  const remain = dur - el;
  return remain > 1e-3 ? remain : null;
}

/**
 * 【第 17 轮 W-14】at_end 判定（照搬旧目录 animation-engine:169/:184/:1273-1287，
 * Godot AnimationNodeStateMachineTransition.SwitchMode.AT_END 语义）：
 * 旧的一次性动作还没播完、新动作又想打断时，过渡时长改用「旧动作剩余时间」——
 * 新姿态随旧动作播完同步淡入（crossfade 到收尾），消除打断感。
 *
 * 与旧目录显式 X->idle at_end 表的差异（有意收紧，见账本第 17 轮）：
 *   v4 里切到 idle 不走 enterBaseAction（idle 走 stopAction = 显式叫停，
 *   用户/宏预期立即停），且 one-shot 播完由模块自翻 idle（attacking.js:9 收尾注释），
 *   旧表 X->idle 的排队场景在 v4 已被这两个机制覆盖。故本判定只对「非 idle 新动作
 *   打断未完 one-shot」生效——即旧目录 getTransitionMode 的 combat→locomotion 规则
 *   及其超集（所有 one-shot 打断场景）。
 *
 * @returns {number|null} at_end 生效时的过渡时长（=剩余时间）；不生效 null
 */
function atEndCrossfadeDuration(char, prevBase, id, blendOverride, prevRemain) {
  if (!prevBase || prevBase === 'idle' || id === 'idle') return null;
  const mod = getAction(prevBase);
  if (!mod || !mod.isOneShot) return null;
  // 旧目录 :184 优先级：手动 blend 覆盖 > at_end 剩余时间 > 状态对查表。
  // 写了 blend= 的事件表达的是「这次切换就要这么长」，尊重手动值，不拉长。
  if (typeof blendOverride === 'number') return null;
  if (typeof prevRemain === 'number' && prevRemain > 1e-3) return prevRemain;
  return oneShotRemain(char, prevBase);
}

/**
 * 进入基础层动作（全身：locomotion/pose/combat）。
 * @returns {boolean} 是否成功进入
 */
function enterBaseAction(char, id, opts = {}) {
  const prevBase = char._sm.base || 'idle';
  // 切换前捕获 18 核心姿态快照，作为过渡 blend 的起点
  const snap = char._captureCorePose();
  // 第 48 轮修正：在 resetActionState 清空旧计时、以及下方把全部前缀 Duration 重写成
  // 新动作时长之前，先快照旧 one-shot 剩余时间，at_end crossfade 才读得到真实剩余。
  const prevOneShotRemain = oneShotRemain(char, prevBase);

  resetActionState(char);

  // 第100轮 W1：sitBlend/isSitting 是跨动作残留的坐/站过渡权重（standing/sitting 卡专用）。
  //   进入非坐/站基础动作时清回站姿初值，避免 sit 之后接 walk 还带着 sitBlend=1；
  //   注意不能无条件清——进入 stand 自身时清 0 会吞掉坐→站的过渡（standing.update 靠递减收尾）。
  if (id !== 'standing' && id !== 'sitting') {
    char.sitBlend = 0;
    char.isSitting = false;
  }

  // 本次切换的手动覆盖：显式参数（opts.blend）优先，否则取 cinematic 事件流写下的槽位
  const blendOverride = (typeof opts.blend === 'number') ? opts.blend : takeBlendOverride(char);

  // 时长：注册表 getDuration 优先，其次模块 duration，最后兜底 1s
  const duration = opts.duration ?? getDuration(id) ?? 1;
  char.actDuration = duration;
  char.actElapsed = 0;
  ONE_SHOT_PREFIXES.forEach(p => { char[`${p}Duration`] = duration; });

  // 记录地面/起点基准
  char.jumpStartY = char.group.position.y;
  char._w72x0 = char.group.position.x;
  char._w72z0 = char.group.position.z;
  char._moveTotalLen = 0;
  char._moveWalkedLen = 0;
  char._moveVariant = opts.variant ?? null;

  char.prevState = prevBase;
  char.state = id;
  char._sm.base = id;
  // 基础层切换时清掉旧叠加层（避免挥手挂在攻击/坐姿上）
  char._sm.overlay = null;
  char._sm.overlayWeight = 0;
  char._sm.baseUpper = null;
  char._sm.overlayExiting = null;
  // 过渡：新动作首帧姿态从旧快照按可配时长淡入
  // 【第 13 轮 W-12】时长不再是「0.25 一刀切」：优先本次事件的手动覆盖（宏 blend=），
  //   其次按 from→to 状态对查表（idle→attacking 0.10、sitting→idle 0.40…），
  //   再次角色自配基础值，最后 0.25。查表单源见 transition-config.js。
  // 【第 17 轮 W-14】补两列：
  //   ① curve——过渡缓动曲线查表（进入 one-shot 用 easeOutCubic 快出、回收用 easeOutSine），
  //     tick 的 blend 插值处按 transition.curve 消费（不再写死 easeInOutSine）；
  //   ② at_end——旧 one-shot 未播完被新动作打断时，过渡时长取旧动作剩余时间（crossfade 到
  //     收尾，不打断）。手动 blend 优先于 at_end（旧目录 animation-engine:184 同序）。
  const baseDur = resolveTransitionDuration(prevBase, id, blendOverride, char._blendDuration);
  const atEndDur = atEndCrossfadeDuration(char, prevBase, id, blendOverride, prevOneShotRemain);
  const transDur = (atEndDur !== null && atEndDur > baseDur) ? atEndDur : baseDur;
  char._sm.transition = {
    from: snap,
    t: 0,
    duration: transDur,
    curve: resolveTransitionCurve(prevBase, id),
  };

  // 位移驱动：仅循环移动动作进入 moving；一次性动作停止水平位移
  if (LOCOMOTION_IDS.has(id)) {
    // 第43轮：running_female 与 running 同为跑步档（3.0）；走路档（含女走）1.6
    char.setLocomotion({ moving: true, speed: (id === 'running' || id === 'running_female') ? 3.0 : 1.6 });
  } else {
    char.stopLocomotion();
  }
  // 第 14 轮 W-13：换了基础动作，弹簧下一帧重新对齐新姿态再开始跟随（否则旧动作的滞后
  //   会在新动作首帧弹出一次大偏移）。只清 ready，不动撤销账本 —— 上一帧的叠加仍要能撤回。
  if (char._secondaryMotion) char._secondaryMotion.invalidate();
  return true;
}

/**
 * 进入叠加层动作（上半身：social/emotion）。不改基础层姿态与位移。
 * @returns {boolean} 是否成功进入
 */
function enterOverlayAction(char, id, opts = {}) {
  resetOverlayState(char);
  const prefix = OVERLAY_ID_PREFIX[id];
  const duration = opts.duration ?? getDuration(id) ?? 1;
  if (prefix) char[`${prefix}Duration`] = duration;
  char.actDuration = duration;
  // 抓拍进入叠层前的基础层完整姿态（含 idle 不覆写的臂/腕 y/z），供收尾时干净还原；
  // 不能用收尾当帧「idle 后快照」——idle 只回写 rotation.x，其 y/z 仍带上一帧叠层残留。
  char._sm.baseUpper = char._captureCorePose();
  char._sm.overlay = id;
  char._sm.overlayWeight = 0;
  char._sm.overlayBlendT = 0;
  char._sm.overlayExiting = null;
  // 【第 13 轮 W-12】叠层淡入时长同样走查表（waving/cheering/nodding/talking 都是 social/emotion，
  //   宏里给它们写 blend= 必须能生效）。逐次记录在 _sm 上，不写死改 _overlayBlendDuration——
  //   后者是角色级基准值，改了会让后续叠层继承本次覆盖值。
  const overlayBlend = (typeof opts.blend === 'number') ? opts.blend : takeBlendOverride(char);
  char._sm.overlayFadeDuration = resolveTransitionDuration(
    char._sm.base || 'idle', id, overlayBlend, char._overlayBlendDuration);
  // 叠加动作时长记录（供收尾与 cinematic 对齐）；不覆盖基础层 state
  return true;
}

/**
 * 逐帧推进水平位移与朝向（基础层 locomotion；cinematic 桥驱动路径时让位）。
 */
function tickLocomotion(char, dt) {
  const loc = char._locomotion;
  // 桥接层正在按路径驱动 group 位置时，运行时位移让位，避免双向打架
  const bridgeDriving = !!(char.__bridgeState && char.__bridgeState.move);
  const isLocomotion = LOCOMOTION_IDS.has(char._sm.base);

  if (!loc.moving || !isLocomotion || bridgeDriving) return;

  // 朝向阻尼对准目标方向（atan2(x, z) 口径，与 lookAt/setFacing 一致）
  let diff = loc.targetHeading - char.facingAngle;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  char.facingAngle += diff * Math.min(1, dt * 8);
  char.group.rotation.y = char.facingAngle;
  loc.heading = char.facingAngle;

  const speed = loc.speed || 1.6;
  const dx = Math.sin(char.facingAngle) * speed * dt;
  const dz = Math.cos(char.facingAngle) * speed * dt;
  // C2：世界碰撞 + 台阶爬升；无世界时退化为自由位移
  if (typeof char.moveWithCollision === 'function') char.moveWithCollision(dx, dz);
  else { char.group.position.x += dx; char.group.position.z += dz; }
  if (typeof char.refreshGround === 'function') char.refreshGround();
  // 位移后贴到当前地表高度，不得穿地
  char.group.position.y = char.groundY;

  loc.walked = (loc.walked || 0) + speed * dt;
  char._moveWalkedLen = loc.walked;
}

/**
 * 2D 混合空间权重（速度 × 转向）连续加权。
 *
 * 两轴：速度轴 speedNorm（0 静止 ~ 1 满速）；转向轴 turnNorm（0 直行 ~ 1 急转，
 * 90° 记为满转向）。动作库只提供 idle/walk/run 三态，故在两轴上对这三态做连续权重，
 * 不臆造不存在的动作变体；转向越急等效速度越低（压 run、抬 walk/idle），
 * 三态权重在过渡带连续插值，不做速度阈值硬切。权重落 char._locomotionBlend。
 */
function tickBlendSpace(char) {
  const loc = char._locomotion;
  const maxSpeed = 3.0;
  const speedNorm = loc.moving ? clamp01(loc.speed / maxSpeed) : 0;

  // 转向角（弧度，0 = 正对目标方向，π = 掉头）
  let turn = 0;
  if (loc.moving) {
    let d = loc.targetHeading - char.facingAngle;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    turn = Math.abs(d);
  }
  const turnNorm = clamp01(turn / (Math.PI / 2));

  // 转向惩罚：急转时等效速度下调，run 权重让给 walk/idle（两轴耦合的连续加权）。
  const s = speedNorm * (1 - 0.5 * turnNorm);

  // 三态速度节点：idle≈0、walk 峰值≈0.45、run 起算≈0.55；两段连续过渡带。
  const WALK_PEAK = 0.45, RUN_START = 0.55;
  let wIdle = clamp01(1 - s / WALK_PEAK);
  let wRun = clamp01((s - RUN_START) / (1 - RUN_START));
  let wWalk = clamp01(1 - wIdle - wRun);

  // 归一化到和为 1（浮点残差不累积）；全零兜底回 idle。
  const sum = wIdle + wWalk + wRun;
  if (sum > 0) { wIdle /= sum; wWalk /= sum; wRun /= sum; }
  else { wIdle = 1; wWalk = 0; wRun = 0; }

  const w = char._locomotionBlend.weights;
  w.idle = +wIdle.toFixed(4);
  w.walk = +wWalk.toFixed(4);
  w.run = +wRun.toFixed(4);
  char._locomotionBlend.speedNorm = speedNorm;
  char._locomotionBlend.turn = turn;
  char._locomotionBlend.turnNorm = +turnNorm.toFixed(4);
}

/** 检测叠加动作是否已收尾（state 翻回 idle，或 elapsed 达到帧表/模块时长）。 */
function overlayFinished(char, overlayId, stateBefore) {
  if (char.state === 'idle' && stateBefore !== 'idle') return true;
  const prefix = OVERLAY_ID_PREFIX[overlayId];
  if (!prefix) return false;
  const elapsed = char[`${prefix}Elapsed`];
  const duration = char[`${prefix}Duration`] || getDuration(overlayId) || char.actDuration;
  return typeof elapsed === 'number' && typeof duration === 'number' && duration > 0
    && elapsed >= duration - 1e-3;
}

/**
 * 进入（切换）一个动作。基础/叠加层按动作 category 自动路由。
 * @param {VoxelCharacter} char 角色实例（ctx）
 * @param {string} name 动作名或短名（如 'wave' / 'waving'）
 * @param {object} [opts] { duration?, blend?, variant?, heading?, speed? }
 * @returns {boolean} 是否成功进入；动作未注册时 false（已回退 idle），不抛错。
 */
export function enterAction(char, name, opts = {}) {
  // 第 14 轮 W-13：进入新动作前先撤销叠加层，保证下面 _captureCorePose 取到的是动作基础值，
  // 不把上一帧的惯性修正量烤进过渡起点快照（否则那段 delta 会成为新动作的底噪）。
  undoSecondary(char);
  const id = resolveActionId(name);
  if (!id) {
    console.warn(`[action-runtime] 动作未注册，回退 idle: ${name}`);
    fallbackToIdle(char);
    return false;
  }
  const mod = getAction(id);
  const category = (mod && mod.category) || 'pose';
  const entered = OVERLAY_CATEGORIES.has(category)
    ? enterOverlayAction(char, id, opts)
    : enterBaseAction(char, id, opts);
  // W11 WP-02：播放策略/map 在 resetActionState 之后挂载；收尾单次闸与 map 缓存复位。
  if (entered) {
    char.playbackTimeMap = opts.playbackTimeMap || null;
    char.playbackPolicy = opts.playbackPolicy || null;
    char._finishFired = false;
    char._pbMapKey = null;
    char._pbMap = null;
  }
  return entered;
}

/**
 * W11 WP-02（B-03）：seek 重放后把一次性动作的播放钟直接拨到窗口偏移 w，
 * 并用 dt=0 求值一次姿态，避免 enterAction 把 elapsed 清零后从 0 重演。
 *
 * 只拨「计时字段」与求值，不重新触发进入事件/位移；调用方负责只对
 * `event.time <= t < event.time + duration` 的最后一个动作调用。
 *
 * @param {object} char 角色实例
 * @param {number} windowElapsed 相对该动作窗口起点的秒数
 * @param {object} [opts] { playbackTimeMap?, playbackPolicy? }
 */
export function seekActionClock(char, windowElapsed, opts = {}) {
  if (!char) return false;
  const w = Math.max(0, Number(windowElapsed) || 0);
  char.actElapsed = w;
  // 数据/手写动作各自的 ctxField 计时（thrustElapsed/throwElapsed/...）；
  // resetActionState 已为全部 ONE_SHOT_PREFIXES 建过字段，这里统一拨到同一窗口时间，
  // 未被当前模块读取的字段无副作用。
  ONE_SHOT_PREFIXES.forEach(p => {
    const f = `${p}Elapsed`;
    if (f in char) char[f] = w;
  });
  char._finishFired = false;
  char._pbMapKey = null;
  char._pbMap = null;
  if (opts.playbackTimeMap) char.playbackTimeMap = opts.playbackTimeMap;
  if (opts.playbackPolicy) char.playbackPolicy = opts.playbackPolicy;
  // seek 是直接落姿态：进入过渡（from 快照 blend）不应在 dt=0 时把姿态混回起点。
  if (char._sm && char._sm.transition) char._sm.transition = null;
  try {
    tickAction(char, 0);
  } catch (e) {
    // 与 seek 快进同口径：单角色求值失败不阻断整条时间线定位。
    console.warn('[action-runtime] seekActionClock 求值失败:', e && e.message);
    return false;
  }
  return true;
}

/**
 * 逐帧驱动当前动作。
 * @param {VoxelCharacter} char 角色实例（ctx）
 * @param {number} dt 距上一帧秒数
 * @returns {string} 当前基础状态
 */
export function tickAction(char, dt) {
  char._time += dt;
  const sm = char._sm;

  // ---- 0. 撤销上一帧的通用次级运动/微动作叠加（必须先于任何姿态写入）----
  // 为什么在分发之前：v4 的动作只写自己的轴（idle 只写 arm.x，不写 arm.z），叠加层留下的
  // delta 若不清掉，下一帧弹簧会把「动作值 + 上一帧 delta」当成目标 ⇒ 自我追逐、逐帧漂移。
  // 旧引擎靠每帧 _resetPose 规避这件事，v4 动作不做全量复位，故由本层记账撤销。
  undoSecondary(char);

  // ---- 0.5 第107轮：手部两态通道清零（动作在 dispatch 里按需写 _handOpenCh.left/right 0~1）----
  // 默认 0 = 紧实捏合方块；写 1 的手展开（如挥手/欢呼/耸肩/伸展），值由末尾 _syncHandPose 应用；
  // 握有道具的一侧在 _syncHandPose 里强制 0（握持不展开）。
  if (!char._handOpenCh) char._handOpenCh = { left: 0, right: 0 };
  char._handOpenCh.left = 0;
  char._handOpenCh.right = 0;

  // ---- 1. 基础层分发 ----
  const baseId = sm.base || 'idle';
  const dispatched = dispatch(baseId, char, dt);
  if (!dispatched) {
    console.warn(`[action-runtime] dispatch('${baseId}') 未命中动作模块，回落 idle。`);
    fallbackToIdle(char);
    return char.state;
  }

  // ---- 2. 基础层过渡 blend：旧快照 → 目标姿态，帧级插值 ----
  // transition.to 缺省 = 实时当前姿态（基础动作切换，新动作已在当前姿态上）；
  // stopAction/叠层卸载传入 rest 快照，保证未被 idle 覆写的 y/z 也回到静止基线。
  if (sm.transition) {
    sm.transition.t += dt;
    const w = clamp01(sm.transition.t / sm.transition.duration);
    // 【第 17 轮 W-14】曲线不再写死：按状态对查表（PAIR_CURVES），旧 transition 对象
    // （无 curve 字段）与表外状态对统一回落默认 easeInOutSine——行为与改前完全一致。
    const e = applyEase(w, sm.transition.curve || 'easeInOutSine');
    char._blendCorePose(sm.transition.from, e, sm.transition.to);
    if (w >= 1) sm.transition = null;
  }

  // ---- 3. 叠加层分发（上半身；下肢/髋部保持基础层结果）----
  if (sm.overlay) {
    const saved = char._captureCorePose();
    const stateBefore = char.state;
    const ovDispatched = dispatch(sm.overlay, char, dt);
    const finished = !ovDispatched || overlayFinished(char, sm.overlay, stateBefore);

    if (finished && !sm.overlayExiting) {
      // 叠层收尾：进入出场淡出（权重在短时长内归零再干净还原），避免手臂硬切回弹。
      // 出场时长沿用本次进入时定下的淡入时长（第 13 轮：blend= 生效后进出成对，不再一边 0.6 一边 0.2）。
      sm.overlayExiting = { peak: sm.overlayWeight || 1, weight: sm.overlayWeight || 1, t: 0,
        duration: sm.overlayFadeDuration || char._overlayBlendDuration || 0.2 };
    }

    if (sm.overlayExiting) {
      const ex = sm.overlayExiting;
      ex.t += dt;
      ex.weight = ex.peak * clamp01(1 - ex.t / ex.duration);
      sm.overlayWeight = ex.weight;
      if (ex.weight > 0) {
        // 淡出中：下肢/髋部保持基础层，上半身按递减权重混入叠加结果
        char._restoreLowerPose(saved);
        char._blendUpperPose(saved, ex.weight);
      } else {
        // 权重归零：清叠层，重跑基础层并把上半身还原到进入叠层前的基础快照
        sm.overlay = null;
        sm.overlayWeight = 0;
        dispatch(sm.base, char, dt);
        // 兜底叠层 onFinish 未显式复位时，idle 不覆写的臂/腕 y/z 也不留残留抬起/扭转
        char._restoreUpperPose(sm.baseUpper || saved);
        sm.baseUpper = null;
        // 恢复基础层状态标识：finishToIdle 把 ctx.state 置回 idle，重跑基础层后需对齐回 base
        char.state = sm.base;
        sm.overlayExiting = null;
        sm.overlayFadeDuration = null;
      }
    } else {
      sm.overlayBlendT = (sm.overlayBlendT || 0) + dt;
      sm.overlayWeight = Math.min(1, sm.overlayBlendT / (sm.overlayFadeDuration || char._overlayBlendDuration || 0.2));
      // 先整体恢复基础层下肢/髋部，再把上半身按权重混入叠加结果
      char._restoreLowerPose(saved);
      char._blendUpperPose(saved, sm.overlayWeight);
    }
  }

  // ---- 4. 基础层动作自行收尾回 idle 的兜底（叠加层收尾触发的 state=idle 不在此判）----
  if (!sm.overlay && char.state === 'idle' && sm.base !== 'idle') {
    // 捕获收尾前快照，按过渡时长淡入 rest 静止位姿，避免硬复位造成姿态跳变。
    const snap = char._captureCorePose();
    sm.base = 'idle';
    char._resetPose();
    sm.transition = { from: snap, to: char._restSnapshot(), t: 0, duration: char._blendDuration ?? 0.25 };
  }

  // ---- 4.6 通用次级运动 / 微动作叠加（姿态已定稿，位移尚未驱动）----
  // 位置与旧引擎同序：过渡混合之后、地面钳制之前（legacy studio-characters:2350-2355）。
  // 只叠 18 核心 pivot 的 rotation；一个角色一帧最多 17(弹簧) + 4(微动) 次写。
  tickSecondary(char, dt);

  // ---- 4.7 第107轮：手部两态应用（动作通道 → 30 个手指 pivot；有道具一侧锁握持）----
  if (typeof char._syncHandPose === 'function') char._syncHandPose();

  // ---- 5. 位移/朝向 + 混合空间权重 ----
  tickLocomotion(char, dt);
  tickBlendSpace(char);

  // C2：非桥接路径驱动时，站立/原地姿态也按当前格地表高度对齐（桥接让位，不与路径打架）
  const bridgeDriving = !!(char.__bridgeState && char.__bridgeState.move);
  if (!bridgeDriving && typeof char.refreshGround === 'function') {
    char.refreshGround();
    if (char._actVerticalOwned && char._actBasePos) {
      if (!isFiniteRootNumber(char._actGroundRefY)) {
        char._actGroundRefY = char.groundY;
      }
      char.group.position.y = resolveGroundedScriptedY({
        groundY: char.groundY,
        baseY: char._actBasePos.y,
        groundRefY: char._actGroundRefY,
        rootY: char._actRootOffset && char._actRootOffset.y,
        scriptedVertical: true,
      });
    } else {
      char.group.position.y = char.groundY;
    }
  }

  return char.state;
}

/**
 * 停止当前动作，回 idle 并复原姿态（可配淡出 blend）。
 * @param {VoxelCharacter} char
 * @param {object} [opts] { blend?: number|false } 过渡时长秒；false = 硬复位
 */
export function stopAction(char, opts = {}) {
  // 第 14 轮 W-13：同 enterAction —— 快照必须是动作基础值，不含叠加层的 delta。
  undoSecondary(char);
  const snap = char._captureCorePose();
  // 【第 13 轮 W-12】停止也是一次「动作→idle」切换，按状态对查表（attacking→idle 0.25、
  //   hit→idle 0.20…）。from 必须在 resetActionState 之前取，否则只剩 idle→idle。
  // 【第 18 轮 W-15】fromState 优先取叠加层：waving 等上本身叠加动作被显式叫停时，
  //   被淡出的主要是叠加姿态，应查 waving->idle（0.20 + easeOutSine 自然回收）而不是
  //   idle->idle 兜底——此前叠加场景 curve 走默认 easeInOutSine，与表中回收列不符。
  const fromState = char._sm.overlay || char._sm.base || char.state || 'idle';
  const stopBlend = (typeof opts.blend === 'number') ? opts.blend : takeBlendOverride(char);
  resetActionState(char);
  char._sm.base = 'idle';
  char._sm.overlay = null;
  char._sm.overlayWeight = 0;
  char._sm.baseUpper = null;
  char._sm.overlayExiting = null;
  char.state = 'idle';
  char.stopLocomotion();

  if (opts.blend === false) {
    char._resetPose();
    char._sm.transition = null;
  } else {
    // 先复原到 rest，再以停止前快照为起点向 rest 静止位姿淡入；
    // 目标显式取 rest 快照（而非实时当前姿态），避免 idle 未覆写的臂/腕 y/z 残留抬起/扭转。
    char._resetPose();
    char._sm.transition = { from: snap, to: char._restSnapshot(), t: 0,
      // 兜底仍 0.2（本行原值），只是未配置的状态对才走到这里——不改既有停止手感
      duration: resolveTransitionDuration(fromState, 'idle', stopBlend, 0.2),
      // 【第 17 轮 W-14】回收缓动查表：one-shot 退出 easeOutSine 自然回收（旧目录 :422-439 同源）
      curve: resolveTransitionCurve(fromState, 'idle') };
  }
}

/** 启动水平位移驱动（供入口按钮/外部调用；朝向缺省沿用当前朝向）。 */
export function startLocomotion(char, opts = {}) {
  const heading = opts.heading ?? char.facingAngle ?? 0;
  char.setLocomotion({ moving: true, heading, speed: opts.speed ?? 1.6 });
}

/** 停止水平位移（姿态层另由 stopAction 回 idle）。 */
export function stopLocomotion(char) {
  char.stopLocomotion();
}

/** 调试/观测用：导出当前状态机、位移、朝向与混合空间快照。 */
export function getState(char) {
  return {
    base: char._sm.base,
    overlay: char._sm.overlay,
    overlayWeight: +(char._sm.overlayWeight || 0).toFixed(3),
    overlayExiting: !!char._sm.overlayExiting,
    transitioning: !!char._sm.transition,
    state: char.state,
    position: {
      x: +char.group.position.x.toFixed(3),
      y: +char.group.position.y.toFixed(3),
      z: +char.group.position.z.toFixed(3),
    },
    facing: +char.facingAngle.toFixed(3),
    locomotion: { ...char._locomotion },
    blend: { ...char._locomotionBlend },
  };
}

// 透传注册表查询，供入口/调试探针枚举动作。
export { list, ids, getAction, getActionMeta, resolveActionId, getDuration };
