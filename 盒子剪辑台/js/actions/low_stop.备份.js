/**
 * low_stop — 下截（第72轮·乙组重做版：绝对秒单一化 + 合规 burst）
 *
 * 重做背景（乙组）：上一版 update 用绝对秒分段（if (e < 1.1)），KEYFRAMES 的 t
 * 与分段边界是两套时间源，会互相漂移。本版按 R0 单一化：update 改归一
 * p = min(actElapsed, actDuration) / actDuration 推进，分段边界直写 KEYFRAMES
 * 的 t 值，消灭绝对秒。
 *
 * 四段秒数：起势 1.22s（p 0→0.2711，含前 0.30s 真静止）｜蓄力 1.49s（p 0.2711→
 * 0.6022，持剑腰间蓄势同值保持）｜高潮 0.18s（p 0.6022→0.6422）｜余韵 1.61s
 * （p 0.6422→1）。hitAt=0.62（注册表），hitstop=0.10s。
 *
 * 重排原则（R3）：原相邻关键帧对里各关节 |Δ| 总和最大的一对是「发展段对」
 * （持剑腰间→剑横下路，Δ合计 6.68 > 起势对 5.88 > 收势对 3.67），放进固定
 * 0.18s 高潮段：t2=(1.22+1.49)/4.5=0.6022、t3=t2+0.18/4.5=0.6422，
 * hitAt×D=2.79s 落段内。原「保持截势」同值双帧保留同值语义，与收势帧一起
 * 均匀铺在 [t3, 1]（0.7615 / 0.8807 / 1.00，各 ≈0.54s）；起势结束帧
 * t1=1.22/4.5=0.2711。R4：最前插一个与 t=0 完全同值的真静止帧
 * （t=0.30/4.5≈0.0667，全文件唯一新增帧）。
 *
 * 禁止弹推：任何相邻关键帧间隔 ×duration ≥0.05s（本文件最短段即高潮 0.18s），
 * 不做贴高潮终点的微段刷 burst。
 *
 * 方案A（快照镜像，R9）：getPoseSnapshot 结构不动，每段 ease 改查 SEG_CURVES
 * 表，与 update 各段 seg() 的 curve 常量逐段相同（起势 easeOutCubic / 蓄力
 * linear / 高潮 punchIn / 收势 settleOut，同值保持段直接赋值）——快照与驱动
 * 缓动同源，取帧画面与实机姿态不脱节。
 *
 * 手感三件套：hitstop 0.10s（R7，冻结在 hitAt=0.62 即 2.79s，落在高潮段内）、
 * 发力链滞后 LAG（R6，腰→腕逐级递增，所有插值段生效）、分段显式曲线 seg()
 * （R5，不读 ctx._currentEasing）。关节数值一个不改（R2）；rootZ 无位移
 * （isFixed 原地表演）。
 * 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动
 * （来袭 blade 飞向本方下路段 y≈0.7，被截住后飞向侧下悬停 R3 hold）。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）
import { applyEase } from '../animation-engine.js?v=202612131909';

export const id = 'low_stop';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）            // 必须与文件名一致
export const category = 'combat';
export const duration = 1.30;     // 起势0.32 + 发展0.46 + 高潮0.16 + 余韵0.36（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  const H = HIT;
  return p <= H ? p : (p < H + 0.10 / duration ? H : Math.min(1, H + (p - H - 0.10 / duration) * (1 - H) / (1 - H - 0.10 / duration)));
}
export const isOneShot = true;
export const isFixed = true;

// 四段关键帧（R0/R3/R4 重排：只动时间分配与帧位次，姿态数值原样保留；
// t = 累计秒 ÷ 4.5，保留 4 位）：
// 0~0.0667 起势真静止（R4 同值帧，0.30s）｜0.0667~0.2711 起势持剑腰间（至 1.22s）
// ｜0.2711~0.6022 蓄力同值保持（至 2.71s）｜0.6022~0.6422 高潮 0.18s：最大位移对
// 持剑腰间→剑横下路（hitAt×D=2.79s 落段内）
// ｜0.6422~0.7615~0.8807~1.00 余韵：截势微沉→保持截势（同值双帧）→收剑拄剑（各 ≈0.54s）
const KEYFRAMES = [
  { t: 0.0, waist: 0, body: 0, neck: 0, head: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightShoulder: 0, rightArm: 0, rightForearm: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.0985, waist: 0, body: 0, neck: 0, head: 0, leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0, rightShoulder: 0, rightArm: 0, rightForearm: 0, rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.2462, waist: -0.104, body: 0.065, neck: -0.065, head: 0.065, leftShoulder: 0.390, leftArm: 0.780, leftForearm: -1.950, leftWrist: -0.390, rightShoulder: 0.195, rightArm: -0.520, rightForearm: -1.170, rightLeg: 0.325, leftLeg: 0.325, rightShin: 0.585, leftShin: 0.585, rightAnkle: 0.065, leftAnkle: 0.065 },
  { t: 0.6, waist: 0.20, body: 0.12, neck: -0.05, head: 0.05, leftShoulder: -0.50, leftArm: -0.40, leftForearm: -1.90, leftWrist: -0.32, rightShoulder: 0.18, rightArm: -0.46, rightForearm: -0.96, rightLeg: 0.45, leftLeg: 0.45, rightShin: 0.75, leftShin: 0.75, rightAnkle: 0.06, leftAnkle: 0.06 }, // 第76轮 B：发展段承担真实预备运动（持剑腰间→拧腰剑后引深蹲，Δ≈2.6 rad；原与 K2 同值定格 0.46s）
  { t: 0.7231, waist: 0.10, body: 0.12, neck: 0.08, head: 0.10, leftShoulder: -0.6, leftArm: -0.95, leftForearm: -0.25, leftWrist: 0.25, rightShoulder: -0.3, rightArm: -0.35, rightForearm: -0.6, rightLeg: 0.45, leftLeg: 0.45, rightShin: 0.8, leftShin: 0.8, rightAnkle: 0.1, leftAnkle: 0.1 },
  { t: 0.8154, waist: 0.14, body: 0.18, neck: 0.10, head: 0.12, leftShoulder: -0.7, leftArm: -1.25, leftForearm: -0.15, leftWrist: 0.4, rightShoulder: -0.35, rightArm: -0.45, rightForearm: -0.7, rightLeg: 0.55, leftLeg: 0.55, rightShin: 0.95, leftShin: 0.95, rightAnkle: 0.12, leftAnkle: 0.12 },
  { t: 0.9077, waist: 0.14, body: 0.260, neck: 0.10, head: 0.12, leftShoulder: -0.600, leftArm: -1.25, leftForearm: -0.15, leftWrist: 0.4, rightShoulder: -0.250, rightArm: -0.45, rightForearm: -0.7, rightLeg: 0.55, leftLeg: 0.55, rightShin: 0.95, leftShin: 0.95, rightAnkle: 0.12, leftAnkle: 0.12 },
  { t: 1.0, waist: 0.05, body: 0.10, neck: 0.04, head: 0.000, leftShoulder: -0.5, leftArm: -1.5, leftForearm: 0.050, leftWrist: 0.05, rightShoulder: -0.1, rightArm: -0.070, rightForearm: -0.25, rightLeg: 0.3, leftLeg: 0.3, rightShin: 0.5, leftShin: 0.5, rightAnkle: 0.06, leftAnkle: 0.06 },
];

// 段曲线表（方案A镜像，R9）：索引与 KEYFRAMES 相邻对一一对应，与 update 各段
// seg() 的 curve 常量逐段相同——快照镜像 update，两处同源不许漂移。
// 第 0/2/5 段为同值保持段：同值帧插值恒等于该值，update 侧直接赋值（R5）。
const SEG_CURVES = ['linear', 'easeOutCubic', 'linear', 'easeInSine', 'linear', 'linear', 'linear'];

/** 关节快照（0~1）：供 pose-sequence-builder / frame-render 校正姿态。纯函数。 */
export function getPoseSnapshot(progress) {
  const p = _hitRemap(Math.max(0, Math.min(1, progress))); // 第76轮 L52：与 update 同一 hitstop 口径
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);

      const out = { root: { x: 0, y: 0, z: 0 } };
      for (const k of Object.keys(a)) {
        if (k === 't') continue;
                const tl = Math.max(0, (localT - LAG[k]) / (1 - LAG[k])); // 第76轮 L52：补 R6 逐关节滞后，与 update 同口径
        out[k] = a[k] + (b[k] - a[k]) * applyEase(tl, SEG_CURVES[i]);
      }
      return out;
    }
  }
  const last = KEYFRAMES[KEYFRAMES.length - 1];
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of Object.keys(last)) {
    if (k === 't') continue;
    out[k] = last[k];
  }
  return out;
}

// 发力链滞后（R6，lag）：腰先动，远端关节逐级跟上；单位是段内归一 t，
// t_j = max(0, (t − LAG[j]) / (1 − LAG[j])，所有插值段生效。
const LAG = { waist: 0, body: 0.004, neck: 0.006, head: 0.006, leftShoulder: 0.008, rightShoulder: 0.008, leftArm: 0.014, rightArm: 0.014, leftForearm: 0.020, rightForearm: 0.020, leftWrist: 0.026, rightLeg: 0.010, leftLeg: 0.010, rightShin: 0.016, leftShin: 0.016, rightAnkle: 0.022, leftAnkle: 0.022 };

/** 段驱动：KEYFRAMES[i]→[i+1] 逐关节 seg 插值，每个调用点 t 先减滞后并钳 0（R6）。 */
function driveSeg(ctx, pEff, i) {
  const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
  const span = b.t - a.t;
  for (const j of Object.keys(LAG)) {
    const t = Math.max(0, ((pEff - a.t) / span - LAG[j]) / (1 - LAG[j]));
    ctx[j + 'Pivot'].rotation.x = seg(ctx, a[j], b[j], t, SEG_CURVES[i]);
  }
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;                   // 通用进度字段
  const p = Math.min(ctx.actElapsed, ctx.actDuration) / ctx.actDuration; // R0 归一，钳制后反复写终帧

  // hitstop（R7）：命中帧 hitAt=0.62 起冻结 0.10s，全部关节用 pEff 驱动；总时长与终帧不变
  const HS = 0.10;
  const pEff = _hitRemap(p); // 第76轮：旧除数 4.5 残留改正

  if (pEff < 0.0985) {
    // 起势真静止（R4 同值保持段）：直接赋值，不插值
    ctx.waistPivot.rotation.x = 0;
    ctx.bodyPivot.rotation.x = 0;
    ctx.neckPivot.rotation.x = 0;
    ctx.headPivot.rotation.x = 0;
    ctx.leftShoulderPivot.rotation.x = 0;
    ctx.leftArmPivot.rotation.x = 0;
    ctx.leftForearmPivot.rotation.x = 0;
    ctx.leftWristPivot.rotation.x = 0;
    ctx.rightShoulderPivot.rotation.x = 0;
    ctx.rightArmPivot.rotation.x = 0;
    ctx.rightForearmPivot.rotation.x = 0;
    ctx.rightLegPivot.rotation.x = 0;
    ctx.leftLegPivot.rotation.x = 0;
    ctx.rightShinPivot.rotation.x = 0;
    ctx.leftShinPivot.rotation.x = 0;
    ctx.rightAnklePivot.rotation.x = 0;
    ctx.leftAnklePivot.rotation.x = 0;
  } else if (pEff < 0.2462) {
    // 起势段（0.30~1.22s）：easeOutCubic，先快后缓地摆出持剑腰间架势
    driveSeg(ctx, pEff, 1);
  } else if (pEff < 0.6) {
    // 蓄力段（1.22~2.71s）：linear 同值保持，剑横腰间蓄势待发，为高潮段让出全部速度预算
    driveSeg(ctx, pEff, 2);
  } else if (pEff < 0.7231) {
    // 高潮段 0.18s：最大位移对（持剑腰间→剑横下路），punchIn 迟发先收，接触帧速度最大
    driveSeg(ctx, pEff, 3);
  } else if (pEff < 0.8154) {
    // 余韵前摆段：linear 匀速收住（第82轮C：settleOut 尾停滞压除），截势再沉半寸生根
    driveSeg(ctx, pEff, 4);
  } else if (pEff < 0.9077) {
    // 保持截势（第82轮C：原同值直接赋值改 driveSeg 插值——K6 注入微动，
    // 压除 0.12 s 停滞；与快照通道共用帧表，A2 镜像同源）
    driveSeg(ctx, pEff, 5);
  } else {
    // 余韵收势段：linear 匀速缓收（第82轮C），落成拄剑收势（终帧=右手拄剑于体前地面）
    driveSeg(ctx, pEff, 6);
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle';                   // 保持终帧（拄剑收势），不调 ctx._resetPose()
  }
}
