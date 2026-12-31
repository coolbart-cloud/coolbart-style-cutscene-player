/**
 * spiral_unload — 绞卸（第72轮·乙组手感改版：时间轴单一化 + 重排 + 滞后 + hitstop）
 * 剑刃相搭后立圆绞转，把直线来力旋偏：起势 1.85s 蓄势迎敌｜发展 2.27s 立圆绞转｜
 * 高潮 0.18s 全序列关节位移最大的相邻姿态对压进接触段（腕部最后一压）｜
 * 余韵 1.70s 收剑回胸前沿，成正握剑指收势。
 *
 * 【第72轮改版说明（授权项）】
 * - R0 时间轴单一化：update 只算归一进度 p = elapsed/duration，分段边界直接引用
 *   KEYFRAMES 的 t 值，正文不再出现绝对秒（四段秒数只在注释对账）。
 * - R3 重排：相邻关键帧对中「各关节 |Δ| 总和最大」的一对（原 0s 全零帧 →
 *   原 0.23s 迎敌蓄势帧，|Δ|Σ≈6.83）固定进高潮段 t2=0.6867~t3=0.7167（0.18s），
 *   hitAt×D=4.20s 落段内；其余帧按原顺序回填：起势结束帧 t1=0.3083，发展两帧
 *   均分 [t1,t2]，余韵两帧均分 [t3,1]。
 * - R4 起势真静止：t=0.05 插入与 t=0 完全同值的关键帧（唯一允许新增），前 0.3s 零运动。
 * - R5 曲线：全部插值改逐关节 seg(ctx,a,b,t,curve)（不再用 elerp/整帧缓动）——
 *   起势 easeOutCubic、发展（蓄力）linear、高潮 punchIn、余韵 linear（第82轮C 自 settleOut 改）、同值段直接赋值。
 * - R6 关节滞后：LAG 表归一公式 t_j = max(0, (t − LAG[j]) / (1 − LAG[j]))，
 *   末梢关节晚起步、与躯干同刻到位，所有插值段生效。
 * - R7 hitstop：守方 0.10s，p ∈ (0.70, 0.70 + 0.10/6) 时 pEff 恒为 0.70，全关节冻结。
 * - R9 快照镜像：getPoseSnapshot 结构不动，各段 ease 常量经 SEG_CURVES 与 update
 *   曲线一一镜像。禁止弹推：相邻关键帧间隔全部 ≥0.05s（×duration，最短为高潮 0.18s）。
 * - R2 关节数值一个不改；duration/id/导出结构不动；rootZ 无位移（isFixed 原地表演，
 *   垫步/撤步/滚地全部用腿部关节角度表达，不做世界位移）。
 * - 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）
import { applyEase } from '../animation-engine.js?v=202612131909';

export const id = 'spiral_unload';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）        // 必须与文件名一致
export const category = 'combat';
export const duration = 1.40;     // 起势0.35 + 发展0.49 + 高潮0.16 + 余韵0.40（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  const H = HIT;
  return p <= H ? p : (p < H + 0.10 / duration ? H : Math.min(1, H + (p - H - 0.10 / duration) * (1 - H) / (1 - H - 0.10 / duration)));
}
export const isOneShot = true;
export const isFixed = true;

// 四段关键帧（t = 归一进度，保留 4 位；段落：起势 0~0.3083 / 发展 0.3083~0.6867 /
// 高潮 0.6867~0.7167 / 余韵 0.7167~1.0。waist 为 {x,y,z}（腰拧协同走 y 轴），
// 其余关节为 x 轴标量。帧序为 R3 重排后的顺序，括注原帧位）
const KEYFRAMES = [
  // —— 起势 1.85s：刃搭点上挑蓄势（原「圈·上」帧作起点）——
  { t: 0.0,
    waist: { x: 0.05, y: 0.40, z: 0 }, body: -0.08, neck: -0.03, head: -0.05,
    rightShoulder: 0.38, leftShoulder: 0.55, rightArm: 0.60, leftArm: 1.35,
    rightForearm: -1.05, leftForearm: -1.45, rightWrist: -0.15, leftWrist: 0.45,
    rightLeg: 0.10, leftLeg: 0.06, rightShin: 0.18, leftShin: 0.14, rightAnkle: 0, leftAnkle: 0 },
  // R4 真静止帧：与 t=0 完全同值（唯一新增帧），前 0.3s 零运动
  { t: 0.1,
    waist: { x: 0.05, y: 0.40, z: 0 }, body: -0.08, neck: -0.03, head: -0.05,
    rightShoulder: 0.38, leftShoulder: 0.55, rightArm: 0.60, leftArm: 1.35,
    rightForearm: -1.05, leftForearm: -1.45, rightWrist: -0.15, leftWrist: 0.45,
    rightLeg: 0.10, leftLeg: 0.06, rightShin: 0.18, leftShin: 0.14, rightAnkle: 0, leftAnkle: 0 },
  // 起势结束帧 t1=1.85/6（原「圈·前下」帧：绞转下压，直线来力被带入圆周）
  { t: 0.25,
    waist: { x: 0.08, y: 0.15, z: 0 }, body: 0.05, neck: 0.04, head: 0.06,
    rightShoulder: 0.30, leftShoulder: 0.35, rightArm: 0.50, leftArm: 0.95,
    rightForearm: -1.15, leftForearm: -1.75, rightWrist: -0.15, leftWrist: -0.55,
    rightLeg: 0.16, leftLeg: 0.12, rightShin: 0.28, leftShin: 0.24, rightAnkle: 0, leftAnkle: 0 },
  // —— 发展 2.27s：立圆绞转整圈（原「圈·回勾」「绞转完成」帧均分 [t1,t2]）——
  // 圈·回勾：下位回勾，来力方向被拧偏
  { t: 0.3666,
    waist: { x: 0.06, y: -0.20, z: 0 }, body: -0.02, neck: 0, head: -0.02,
    rightShoulder: 0.32, leftShoulder: 0.45, rightArm: 0.52, leftArm: 1.05,
    rightForearm: -1.08, leftForearm: -1.60, rightWrist: -0.15, leftWrist: 0.35,
    rightLeg: 0.13, leftLeg: 0.09, rightShin: 0.23, leftShin: 0.19, rightAnkle: 0, leftAnkle: 0 },
  // 绞转完成：回到搭点偏侧（blockAt 0.70 前的姿态准备）
  { t: 0.4834,
    waist: { x: 0.07, y: 0.55, z: 0 }, body: -0.10, neck: -0.06, head: -0.08,
    rightShoulder: 0.38, leftShoulder: 0.60, rightArm: 0.58, leftArm: 1.40,
    rightForearm: -1.05, leftForearm: -1.50, rightWrist: -0.15, leftWrist: 0.50,
    rightLeg: 0.10, leftLeg: 0.06, rightShin: 0.18, leftShin: 0.14, rightAnkle: 0, leftAnkle: 0 },
  // —— 高潮 0.18s：R3 全序列 |Δ| 最大的相邻对（原 0s 全零帧 → 原 0.23s 迎敌蓄势帧），
  // 绞转把来力彻底旋偏的爆发一压（hitstop 冻结在 p=0.70）——
  { t: 0.6,
    waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: 0,
    rightShoulder: 0, leftShoulder: 0, rightArm: 0, leftArm: 0,
    rightForearm: 0, leftForearm: 0, rightWrist: 0, leftWrist: 0,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  { t: 0.7143,
    waist: { x: 0.04, y: 0.30, z: 0 }, body: -0.06, neck: -0.04, head: -0.06,
    rightShoulder: 0.35, leftShoulder: 0.50, rightArm: 0.55, leftArm: 1.25,
    rightForearm: -1.10, leftForearm: -1.55, rightWrist: -0.20, leftWrist: -0.35,
    rightLeg: 0.10, leftLeg: 0.06, rightShin: 0.18, leftShin: 0.14, rightAnkle: 0, leftAnkle: 0 },
  // —— 余韵 1.70s：收剑回胸前沿（原「偏角最大」「收势」帧均分 [t3,1]；
  // 终帧=收势族·正握剑指：右手持剑收于右腰侧、左前臂前伸剑指、直立微侧，不是中立姿态）——
  { t: 0.8572,
    waist: { x: 0.10, y: 0.65, z: 0 }, body: -0.12, neck: -0.08, head: -0.10,
    rightShoulder: 0.40, leftShoulder: 0.50, rightArm: 0.65, leftArm: 1.10,
    rightForearm: -1.00, leftForearm: -1.85, rightWrist: -0.15, leftWrist: -0.70,
    rightLeg: 0.14, leftLeg: 0.10, rightShin: 0.24, leftShin: 0.20, rightAnkle: 0, leftAnkle: 0 },
  { t: 1.0,
    waist: { x: 0.02, y: -0.12, z: 0 }, body: 0.04, neck: 0.02, head: 0,
    rightShoulder: 0.40, leftShoulder: 0.30, rightArm: 0.95, leftArm: 0.55,
    rightForearm: -0.35, leftForearm: -1.35, rightWrist: 0.05, leftWrist: -0.20,
    rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
];

const SCALAR_JOINTS = [
  'body', 'neck', 'head', 'rightShoulder', 'leftShoulder', 'rightArm', 'leftArm',
  'rightForearm', 'leftForearm', 'rightWrist', 'leftWrist',
  'rightLeg', 'leftLeg', 'rightShin', 'leftShin', 'rightAnkle', 'leftAnkle',
];

// R6 关节滞后表（归一）：末梢关节晚起步、与躯干同刻到位，所有插值段生效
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

function lagT(t, j) {
  const lag = LAG[j] ?? 0;
  return Math.max(0, (t - lag) / (1 - lag));
}

// R9 快照镜像：段号 → 缓动常量，与 update 各分支曲线一一对应
const SEG_CURVES = [null, 'easeOutCubic', 'linear', 'linear', 'linear', 'punchIn', 'linear', 'linear'];

function lerpJoint(a, b, ease) {
  const out = { root: { x: 0, y: 0, z: 0 } };
  out.waist = {
    x: a.waist.x + (b.waist.x - a.waist.x) * ease,
    y: a.waist.y + (b.waist.y - a.waist.y) * ease,
    z: a.waist.z + (b.waist.z - a.waist.z) * ease,
  };
  for (const k of SCALAR_JOINTS) out[k] = a[k] + (b[k] - a[k]) * ease;
  // 引擎口径（frame-render _jointsForApply）：非 root 关节只收标量（rotation.x），
  // y/z 拧转活在 update 实时通道 —— 对象值在此收敛为 x 标量，防 A3 口径红与静默丢轴。
  for (const k of Object.keys(out)) {
    if (k !== 'root' && typeof out[k] !== 'number') out[k] = out[k].x ?? 0;
  }
  return out;
}

function snapshotOf(kf) {
  const out = { root: { x: 0, y: 0, z: 0 } };
  out.waist = { x: kf.waist.x, y: kf.waist.y, z: kf.waist.z };
  for (const k of SCALAR_JOINTS) out[k] = kf[k];
  // 引擎口径（frame-render _jointsForApply）：非 root 关节只收标量（rotation.x），
  // y/z 拧转活在 update 实时通道 —— 对象值在此收敛为 x 标量，防 A3 口径红与静默丢轴。
  for (const k of Object.keys(out)) {
    if (k !== 'root' && typeof out[k] !== 'number') out[k] = out[k].x ?? 0;
  }
  return out;
}

/** 关节快照（0~1）：供 pose-sequence-builder / frame-render 校正姿态。纯函数。
 *  L61·第79轮：与 update 同式（seg + R6 逐关节滞后）；同值段取 b（applySegment 同分支）。 */
export function getPoseSnapshot(progress) {
  const p = _hitRemap(Math.max(0, Math.min(1, progress))); // 第76轮 L52：与 update 同一 hitstop 口径
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      const curve = SEG_CURVES[i];
      const out = { root: { x: 0, y: 0, z: 0 } };
      out.waist = (curve == null || isSamePose(a, b)) ? { x: b.waist.x, y: b.waist.y, z: b.waist.z } : {
        x: seg(null, a.waist.x, b.waist.x, lagT(localT, 'waist'), curve),
        y: seg(null, a.waist.y, b.waist.y, lagT(localT, 'waist'), curve),
        z: seg(null, a.waist.z, b.waist.z, lagT(localT, 'waist'), curve),
      };
      for (const k of SCALAR_JOINTS) {
        out[k] = (curve == null || isSamePose(a, b)) ? b[k]
          : seg(null, a[k], b[k], lagT(localT, k), curve);
      }
      // 引擎口径（frame-render _jointsForApply）：非 root 关节只收标量（rotation.x），
      // y/z 拧转活在 update 实时通道 —— 对象值在此收敛为 x 标量，防 A3 口径红与静默丢轴。
      for (const k of Object.keys(out)) {
        if (k !== 'root' && typeof out[k] !== 'number') out[k] = out[k].x ?? 0;
      }
      return out;
    }
  }
  return snapshotOf(KEYFRAMES[KEYFRAMES.length - 1]);
}

function isSamePose(a, b) {
  if (a.waist.x !== b.waist.x || a.waist.y !== b.waist.y || a.waist.z !== b.waist.z) return false;
  for (const k of SCALAR_JOINTS) if (a[k] !== b[k]) return false;
  return true;
}

/** 把某一关键帧对按 seg 逐关节写到 ctx 关节枢轴（curve 指定缓动；同值段/null 直接赋值） */
function applySegment(ctx, a, b, t, curve) {
  if (curve == null || isSamePose(a, b)) {
    // R5 同值段直接赋值（R4 真静止帧），不走缓动
    ctx.waistPivot.rotation.x = b.waist.x;
    ctx.waistPivot.rotation.y = b.waist.y;
    ctx.waistPivot.rotation.z = b.waist.z;
    for (const k of SCALAR_JOINTS) ctx[k + 'Pivot'].rotation.x = b[k];
    return;
  }
  ctx.waistPivot.rotation.x = seg(ctx, a.waist.x, b.waist.x, lagT(t, 'waist'), curve);
  ctx.waistPivot.rotation.y = seg(ctx, a.waist.y, b.waist.y, lagT(t, 'waist'), curve);
  ctx.waistPivot.rotation.z = seg(ctx, a.waist.z, b.waist.z, lagT(t, 'waist'), curve);
  for (const k of SCALAR_JOINTS) {
    ctx[k + 'Pivot'].rotation.x = seg(ctx, a[k], b[k], lagT(t, k), curve);
  }
}

function localT(p, i) {
  const a = KEYFRAMES[i].t, b = KEYFRAMES[i + 1].t;
  return (p - a) / (b - a);
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;                   // 通用进度字段
  // R0 时间轴单一化：归一进度 p，分段边界只引用 KEYFRAMES 的 t 值
  const p = Math.min(ctx.actElapsed, ctx.actDuration) / ctx.actDuration;
  // R7 hitstop（守方 0.10s）：接触瞬间（p=0.70）姿态冻结
  const HS = 0.10;
  const pEff = _hitRemap(p);

  if (pEff < KEYFRAMES[1].t) {
    // 起势·真静止：与 t=0 同值帧，直接赋值
    applySegment(ctx, KEYFRAMES[0], KEYFRAMES[1], localT(pEff, 0), null);
  } else if (pEff < KEYFRAMES[2].t) {
    // 起势：蓄势迎敌，向绞转下压位过渡
    applySegment(ctx, KEYFRAMES[1], KEYFRAMES[2], localT(pEff, 1), 'easeOutCubic');
  } else if (pEff < KEYFRAMES[3].t) {
    // 发展·绞转 1/2：下位回勾，来力方向拧偏
    applySegment(ctx, KEYFRAMES[2], KEYFRAMES[3], localT(pEff, 2), 'linear');
  } else if (pEff < KEYFRAMES[4].t) {
    // 发展·绞转 2/2：回到搭点偏侧
    applySegment(ctx, KEYFRAMES[3], KEYFRAMES[4], localT(pEff, 3), 'linear');
  } else if (pEff < KEYFRAMES[5].t) {
    // 发展·收绞：向高潮前姿态收拢
    applySegment(ctx, KEYFRAMES[4], KEYFRAMES[5], localT(pEff, 4), 'linear');
  } else if (pEff < KEYFRAMES[6].t) {
    // 高潮：全序列 |Δ| 最大的相邻对，腕部最后一压（hitstop 冻在 p=0.70）
    applySegment(ctx, KEYFRAMES[5], KEYFRAMES[6], localT(pEff, 5), 'punchIn');
  } else if (pEff < KEYFRAMES[7].t) {
    // 余韵 1/2：卸力后回带
    applySegment(ctx, KEYFRAMES[6], KEYFRAMES[7], localT(pEff, 6), 'linear'); // 第82轮C settleOut→linear
  } else {
    // 余韵 2/2：收剑回胸前沿，成正握剑指收势
    applySegment(ctx, KEYFRAMES[7], KEYFRAMES[8], localT(pEff, 7), 'linear'); // 第82轮C 同上
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle';                   // 保持终帧（正握剑指收势），不调 _resetPose()
  }
}
