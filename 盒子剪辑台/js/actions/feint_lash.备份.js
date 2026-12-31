/**
 * feint_lash — 虚点变撩（第68轮·武器攻/守扩编；第72轮·乙组改版：时间轴单一化 + 手感重排）
 * 假点面门、中途变撩下盘的节奏欺骗攻击。起势 1.77s：举剑对准面门并做短促虚点（easeOutCubic）；
 * 发展 2.16s：沉身蓄力变招（linear 匀速蓄力）；高潮 0.18s：由下向上撩向目标下盘（punchIn，接触帧速度最大）；
 * 余韵 1.39s：收剑回体侧（settleOut）。
 *
 * 【第72轮·乙组】改动说明：
 *  - R0 时间轴单一化：update 用归一 p = min(actElapsed, actDuration)/actDuration 驱动，
 *    分段边界直接读 KEYFRAMES[i].t，文件内无绝对秒分段。
 *  - R3 重排：相邻关键帧对中「各关节 |Δ| 总和最大」的一对（回撤→沉身变招，Σ|Δ|≈7.67）
 *    放进固定 0.18s 高潮段：t2=(1.77+2.16)/5.5=0.7145、t3=t2+0.18/5.5=0.7473，
 *    hitAt×D=0.73×5.5=4.015s 落在段内；其余关键帧按原顺序填入起势（结束帧 t1=1.77/5.5=0.3218）
 *    与余韵（两帧均匀分布 [t3,1]，不贴 t3）。
 *  - R4 起势真静止：最前插一个与 t=0 完全同值的关键帧 t=0.30/5.5≈0.0545（全文件唯一新增帧）。
 *  - R5 曲线：起势 easeOutCubic / 蓄力 linear / 高潮 punchIn / 余韵 settleOut；
 *    插值全部走 seg(ctx,a,b,t,curve)，同值段直接赋值。
 *  - R6 LAG 滞后表（update 侧、所有段生效，t_j = max(0, t − LAG[j])）：
 *    腰 0 / 躯干 0.004 / 颈·头 0.006 / 肩 0.008 / 上臂 0.014 / 前臂 0.020 / 腕 0.026 /
 *    腿 0.010 / 小腿 0.016 / 踝 0.022。
 *  - R7 hitstop：HS=0.06s，p ∈ (0.73, 0.73+0.06/5.5) 钳在 0.73，全关节 pEff 驱动。
 *  - R9 快照镜像：getPoseSnapshot 结构不动，逐段 ease 常量镜像 update 各段曲线。
 *    无弹推：相邻关键帧间隔均 ≥0.05s（×duration），最短段 0.2998s（起势真静止帧）。
 * 关节数值如实对应 KEYFRAMES（第72轮未改任何姿态数值）；rootZ 无位移（isFixed 原地表演，
 * 沉身/起身全部用腿部关节角度表达，不做世界位移）。
 * 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）
import { applyEase } from '../animation-engine.js?v=202612131909';

export const id = 'feint_lash';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）
export const category = 'combat';
export const duration = 1.80;     // 起势0.45 + 发展0.63 + 高潮0.12 + 余韵0.60（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  const H = HIT;
  return p <= H ? p : (p < H + 0.06 / duration ? H : Math.min(1, H + (p - H - 0.06 / duration) * (1 - H) / (1 - H - 0.06 / duration)));
}
export const isOneShot = true;
export const isFixed = true;     // 原地表演，无世界位移

// 段边界（归一，t×duration=秒）：0 → 0.0545(0.30s 静止) → 0.1716(0.94s) → 0.3218(t1=1.77s)
// → 0.7145(t2=3.93s) → 0.7473(t3=4.11s, 0.18s 高潮) → 0.8736(4.80s) → 1.00(5.5s)
// 每帧 c = 该帧出发段的曲线（末帧无出段，不写）。
const KEYFRAMES = [
  { t: 0.0, c: 'easeOutCubic', waist: 0, body: 0, neck: 0, head: 0, rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0, rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0, rightLeg: 0.08, leftLeg: -0.08, rightShin: 0.12, leftShin: 0.10, rightAnkle: -0.04, leftAnkle: -0.04 },
  { t: 0.1, c: 'easeOutCubic', waist: 0, body: 0, neck: 0, head: 0, rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0, rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0, rightLeg: 0.08, leftLeg: -0.08, rightShin: 0.12, leftShin: 0.10, rightAnkle: -0.04, leftAnkle: -0.04 },
  { t: 0.1333, c: 'easeOutCubic', waist: 0, body: -0.05, neck: 0, head: 0.06, rightShoulder: -0.25, leftShoulder: 0.7, rightArm: -0.45, leftArm: 1.4, rightForearm: -0.75, leftForearm: -1.4, rightWrist: 0, leftWrist: -0.35, rightLeg: 0.08, leftLeg: -0.08, rightShin: 0.12, leftShin: 0.10, rightAnkle: -0.04, leftAnkle: -0.04 },
  { t: 0.25, c: 'linear', waist: 0, body: 0.06, neck: 0, head: 0.05, rightShoulder: -0.3, leftShoulder: 0.5, rightArm: -0.5, leftArm: 1.7, rightForearm: -0.8, leftForearm: -1.0, rightWrist: 0, leftWrist: 0.1, rightLeg: 0.08, leftLeg: -0.08, rightShin: 0.12, leftShin: 0.10, rightAnkle: -0.04, leftAnkle: -0.04 },
  { t: 0.6, c: 'punchIn', waist: 0.08, body: 0.18, neck: 0, head: 0.08, rightShoulder: -0.35, leftShoulder: -0.5, rightArm: -0.55, leftArm: -0.6, rightForearm: -0.9, leftForearm: -0.5, rightWrist: 0, leftWrist: 0.25, rightLeg: 0.55, leftLeg: 0.65, rightShin: 1.0, leftShin: 1.15, rightAnkle: -0.3, leftAnkle: -0.3 },
  { t: 0.6667, c: 'settleOut', waist: 0.06, body: 0.12, neck: 0, head: 0.06, rightShoulder: -0.4, leftShoulder: -0.9, rightArm: -0.6, leftArm: 1.9, rightForearm: -0.95, leftForearm: -0.3, rightWrist: 0, leftWrist: 0.35, rightLeg: 0.35, leftLeg: 0.4, rightShin: 0.65, leftShin: 0.75, rightAnkle: -0.15, leftAnkle: -0.15 },
  { t: 0.8333, c: 'linear', waist: 0.06, body: 0.06, neck: 0.02, head: 0.04, rightShoulder: -0.2, leftShoulder: -0.15, rightArm: -0.3, leftArm: -0.25, rightForearm: -0.5, leftForearm: -0.35, rightWrist: -0.05, leftWrist: -0.55, rightLeg: 0.12, leftLeg: -0.1, rightShin: 0.22, leftShin: 0.18, rightAnkle: -0.06, leftAnkle: -0.05 },
  { t: 1.0, waist: 0.06, body: 0.140, neck: 0.070, head: 0.100, rightShoulder: -0.2, leftShoulder: -0.15, rightArm: -0.3, leftArm: -0.25, rightForearm: -0.5, leftForearm: -0.35, rightWrist: 0.070, leftWrist: -0.430, rightLeg: 0.12, leftLeg: -0.1, rightShin: 0.22, leftShin: 0.18, rightAnkle: -0.06, leftAnkle: -0.05 },
];

// 【第72轮·H3】LAG 滞后表（秒→归一减量，update 侧所有段生效）：远端关节晚于近端发力
const LAG = {
  waist: 0, body: 0.004, neck: 0.006, head: 0.006,
  rightShoulder: 0.008, leftShoulder: 0.008,
  rightArm: 0.014, leftArm: 0.014,
  rightForearm: 0.020, leftForearm: 0.020,
  rightWrist: 0.026, leftWrist: 0.026,
  rightLeg: 0.010, leftLeg: 0.010,
  rightShin: 0.016, leftShin: 0.016,
  rightAnkle: 0.022, leftAnkle: 0.022,
};

const JOINTS = [
  'waist', 'body', 'neck', 'head',
  'rightShoulder', 'leftShoulder', 'rightArm', 'leftArm',
  'rightForearm', 'leftForearm', 'rightWrist', 'leftWrist',
  'rightLeg', 'leftLeg', 'rightShin', 'leftShin', 'rightAnkle', 'leftAnkle',
];

/** 关节快照（0~1）：供 pose-sequence-builder / frame-render 校正姿态。纯函数。
 *  R9：逐段 ease 常量镜像 update 各段曲线（起势 easeOutCubic / 蓄力 linear /
 *  高潮 punchIn / 余韵 settleOut），结构不变。 */
export function getPoseSnapshot(progress) {
  const p = _hitRemap(Math.max(0, Math.min(1, progress))); // 第76轮 L52：与 update 同一 hitstop 口径
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = b.t > a.t ? (p - a.t) / (b.t - a.t) : 1;
      const out = { root: { x: 0, y: 0, z: 0 } };
      for (const k of JOINTS) {
        // L61·第79轮：与 update 同式（同值关节取 b；其余 seg + R6 逐关节滞后，曲线取帧上 a.c）
        out[k] = a[k] === b[k] ? b[k]
          : seg(null, a[k], b[k], Math.max(0, (localT - LAG[k]) / (1 - LAG[k])), a.c);
      }
      return out;
    }
  }
  const last = KEYFRAMES[KEYFRAMES.length - 1];
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of JOINTS) {
    out[k] = last[k];
  }
  return out;
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;
  // R0 时间轴单一化：归一 p 驱动，边界只读 KEYFRAMES[i].t
  const p = Math.min(ctx.actElapsed, ctx.actDuration) / ctx.actDuration;

  // R7 hitstop：接触帧钳 0.06s（p ∈ (0.63, 0.63+HS/D) 一律停在 hitAt）
  const HS = 0.06;
  const pEff = _hitRemap(p);

  let segIdx = KEYFRAMES.length - 2;
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    if (pEff >= KEYFRAMES[i].t && pEff <= KEYFRAMES[i + 1].t) { segIdx = i; break; }
  }
  const a = KEYFRAMES[segIdx], b = KEYFRAMES[segIdx + 1];
  const span = b.t - a.t;
  const t = span > 0 ? (pEff - a.t) / span : 1;
  for (const k of JOINTS) {
    if (a[k] === b[k]) {                    // 同值段直接赋值（含起势真静止帧）
      ctx[k + 'Pivot'].rotation.x = b[k];
      continue;
    }
    // R6 滞后：t_j = max(0, t − LAG[j])；R5 曲线显式传 seg
    ctx[k + 'Pivot'].rotation.x = seg(ctx, a[k], b[k], Math.max(0, (t  - LAG[k]) / (1 - LAG[k])), a.c);
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle';   // 保持终帧（反手提剑收势），不调 ctx._resetPose()
  }
}
