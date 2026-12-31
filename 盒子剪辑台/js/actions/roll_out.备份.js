/**
 * roll_out — 滚地脱出（第68轮·武器攻/守扩编 · 第72轮甲组重排 H5）
 * 守方 D=6.0 不变。四段：起势 1.85s 察觉来袭压低重心（深蹲蓄势，前 0.30s 真静止 R4 同值帧）｜
 * 发展 2.27s 团身侧滚（body.x 前倾 + waist.y 侧拧约一周 + 双腿大幅屈伸表达翻滚动势，
 * 蓄力 linear，滚动本身全用关节角度表达）｜高潮 0.18s 滚出弹道瞬间（punchIn：旋转到位、
 * 身体最低，hitAt=0.70×6=4.20s 落段内，守方 hitstop 0.10s）｜余韵 1.70s 收势保持
 * （同值段直接赋值）。
 *
 * 43 号 §14 H5：不移位则来袭武器照原轨迹穿身——1.8 格侧移（侧=+x）是硬要求，
 * p=hitAt 时必须走完全程：x = x0 + 1.8×easeOutCubic(min(1, pEff/0.70))，hitAt 后保持。
 * isFixed 的原地约束由 R8 的授权侧移覆盖（滚地动势本身仍全用关节角度表达）。
 *
 * 第72轮·甲组改造（R1~R9）：
 *  - R1 update 改归一进度 p（pEff）驱动，分段边界直接写 KEYFRAMES 的 t 值，消灭绝对秒；
 *  - R3 重排：相邻帧对各关节 |Δ| 总和最大的（团身到位帧→拄剑收势帧，≈23.16 rad，
 *    waist.y 6.28→0 为主）放进 0.18s 高潮段 t2=0.6867 / t3=0.7167（4.12~4.30s）；
 *    发展帧（团身启动/展开波/再度团身）按原节奏比例重排在 [t1,t2]（原 P1→P5 段内
 *    位置比 0.2917/0.5833/0.8333）；收势帧数值因此出现在 t3 与 t=1 两处——t=1 为
 *    原终帧位保留（非新增姿态数值），t3→1 同值段直接赋值，快照与分段才覆盖全程
 *    （余韵=收势保持，settleOut 因同值未动用）；
 *  - R4 起势最前插与 t=0 完全同值的帧 t=0.05 造真静止（唯一新增关键帧）；
 *  - R5 曲线显式化：全部经 seg(ctx,a,b,t,curve)（起势 easeOutCubic／蓄力 linear／
 *    高潮 punchIn），不读 ctx._currentEasing；同值段直接赋值；
 *  - R6 LAG 滞后表（waist 0 → 腕 0.026），t_j = max(0, (t−LAG[j])/(1−LAG[j]))，
 *    所有插值段生效；
 *  - R7 hitstop：p∈(0.70, 0.70+0.10/6) 冻结在 0.70，全关节 pEff 驱动；
 *  - R8 位移：侧移 1.8 格（+x），hitAt(0.70) 时走完全程并保持；x0 首帧缓存；
 *  - R9 快照镜像：getPoseSnapshot 结构不动，逐段 ease 常量取 CURVES 表与 update
 *    各段曲线一一对应；相邻关键帧间隔 ≥0.05s×duration（最短为高潮段 0.18s），无弹推。
 *
 * 关节数值如实对应 KEYFRAMES（第72轮重排只动 t 与分段曲线，姿态数值一个不改）。
 * 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动
 * （来袭 spawn→fly 至我方原位落空→fly 侧翼悬停 R3 hold）。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）
import { applyEase } from '../animation-engine.js?v=202612131909';

export const id = 'roll_out';
const HIT = getActionMeta(id).hitAt;   // 命中时刻唯一真源 = 注册表（第83轮 L53 单源化，禁止手抄镜像）
export const category = 'combat';
export const duration = 1.60;     // 起势0.40 + 发展0.56 + 高潮0.16 + 余韵0.48（第75轮 A 阶段，43 §18.3）

/** hitstop 重映射（第76轮 L52 提为模块级：update 与 getPoseSnapshot 共用同一份，防两通道口径漂移） */
function _hitRemap(p) {
  const H = HIT;
  return p <= H ? p : (p < H + 0.10 / duration ? H : Math.min(1, H + (p - H - 0.10 / duration) * (1 - H) / (1 - H - 0.10 / duration)));
}
export const isOneShot = true;
export const isFixed = true;     // 滚地用关节角度表达；R8 授权侧移 1.8 格（+x）覆盖原地约束

// 四段关键帧（t 归一 0~1；秒值 = t×6：0 / 0.30 / 1.85 / 2.51 / 3.17 / 3.74 / 4.12 / 4.30 / 6.00。
// waist 用 {x,y,z}（y=腰拧一周），rightLeg/leftLeg 用 {x,y,z}（z=腿张开）。
// 姿态数值与第68轮逐字一致；发展帧 t 按原节奏比例重排，见头注释 R3）
const KEYFRAMES = [
  // t=0.00 起手（中立）
  { t: 0.0, waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: 0,
    leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0,
    rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0,
    rightLeg: { x: 0, y: 0, z: 0 }, leftLeg: { x: 0, y: 0, z: 0 },
    rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // R4 真静止帧：与 t=0 完全同值（唯一允许新增的关键帧）
  { t: 0.1, waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: 0,
    leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0,
    rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0,
    rightLeg: { x: 0, y: 0, z: 0 }, leftLeg: { x: 0, y: 0, z: 0 },
    rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 },
  // 起势结束帧 t1=1.85/6=0.3083：深蹲蓄势，双臂防御抬起
  { t: 0.25, waist: { x: 0.10, y: 0, z: 0 }, body: 0.30, neck: 0.08, head: 0.05,
    leftShoulder: 0.40, leftArm: 0.70, leftForearm: -1.30, leftWrist: -0.20,
    rightShoulder: 0.35, rightArm: 0.60, rightForearm: -1.10, rightWrist: -0.15,
    rightLeg: { x: 1.55, y: 0, z: 0.18 }, leftLeg: { x: 1.55, y: 0, z: 0.18 },
    rightShin: 2.15, leftShin: 2.15, rightAnkle: 0.35, leftAnkle: 0.35 },
  // 发展·团身启动：低头抱膝，腰拧第 1/4 圈（原 0.36 → 按比例 0.4187）
  { t: 0.3521, waist: { x: 0.15, y: 1.80, z: 0 }, body: 1.05, neck: 0.35, head: 0.30,
    leftShoulder: 0.60, leftArm: 1.35, leftForearm: -2.10, leftWrist: -0.50,
    rightShoulder: 0.60, rightArm: 1.35, rightForearm: -2.10, rightWrist: -0.45,
    rightLeg: { x: 2.20, y: 0, z: 0.35 }, leftLeg: { x: 2.20, y: 0, z: 0.35 },
    rightShin: 2.60, leftShin: 2.60, rightAnkle: 0.50, leftAnkle: 0.50 },
  // 发展·滚动展开波：腰拧过半，双腿伸展一波（原 0.50 → 0.5290）
  { t: 0.4541, waist: { x: -0.10, y: 3.40, z: 0 }, body: 0.65, neck: 0.15, head: 0.10,
    leftShoulder: 0.45, leftArm: 1.00, leftForearm: -1.70, leftWrist: -0.30,
    rightShoulder: 0.45, rightArm: 1.00, rightForearm: -1.70, rightWrist: -0.25,
    rightLeg: { x: 1.10, y: 0, z: 0.25 }, leftLeg: { x: 1.10, y: 0, z: 0.25 },
    rightShin: 1.50, leftShin: 1.50, rightAnkle: 0.20, leftAnkle: 0.20 },
  // 发展·再度团身：滚转加速，第 3/4 圈（原 0.62 → 0.6236）
  { t: 0.5417, waist: { x: 0.12, y: 4.90, z: 0 }, body: 1.15, neck: 0.40, head: 0.35,
    leftShoulder: 0.65, leftArm: 1.45, leftForearm: -2.20, leftWrist: -0.55,
    rightShoulder: 0.65, rightArm: 1.45, rightForearm: -2.20, rightWrist: -0.50,
    rightLeg: { x: 2.30, y: 0, z: 0.40 }, leftLeg: { x: 2.30, y: 0, z: 0.40 },
    rightShin: 2.70, leftShin: 2.70, rightAnkle: 0.55, leftAnkle: 0.55 },
  // 高潮起点 t2=(1.85+2.27)/6=0.6867：团身到位（|Δ| 最大帧对起点），旋转约一周、身体最低
  { t: 0.6, waist: { x: 0.18, y: 6.28, z: 0 }, body: 1.25, neck: 0.45, head: 0.40,
    leftShoulder: 0.50, leftArm: 1.20, leftForearm: -1.90, leftWrist: -0.40,
    rightShoulder: 0.50, rightArm: 1.20, rightForearm: -1.90, rightWrist: -0.35,
    rightLeg: { x: 2.35, y: 0, z: 0.45 }, leftLeg: { x: 2.35, y: 0, z: 0.45 },
    rightShin: 2.75, leftShin: 2.75, rightAnkle: 0.60, leftAnkle: 0.60 },
  // 高潮终点 t3=t2+0.18/6=0.7167（hitAt 0.70×6=4.20s 落段内）：滚出弹道，起身收势到位
  { t: 0.7, waist: { x: 0, y: 0, z: 0 }, body: 0.18, neck: 0.05, head: 0.02,
    leftShoulder: 0.25, leftArm: 0.45, leftForearm: -0.05, leftWrist: 0,
    rightShoulder: 0.10, rightArm: 0.20, rightForearm: -0.60, rightWrist: 0,
    rightLeg: { x: 0.40, y: 0, z: 0.10 }, leftLeg: { x: 0.70, y: 0, z: 0.12 },
    rightShin: 0.80, leftShin: 1.15, rightAnkle: 0.20, leftAnkle: 0.28 },
  // 余韵（t=1 原终帧位保留）：与 t3 同值 → 同值段直接赋值，拄剑收势保持到动作结束
  { t: 1.0, waist: { x: 0, y: 0, z: 0 }, body: 0.320, neck: 0.100, head: 0.120,
    leftShoulder: 0.30, leftArm: 0.680, leftForearm: -0.200, leftWrist: 0,
    rightShoulder: 0.14, rightArm: 0.380, rightForearm: -0.66, rightWrist: 0,
    rightLeg: { x: 0.44, y: 0, z: 0.10 }, leftLeg: { x: 0.74, y: 0, z: 0.12 },
    rightShin: 0.86, leftShin: 1.21, rightAnkle: 0.24, leftAnkle: 0.32 },
]; // 第76轮 B：终帧改收势微沉（原与 t=0.7 同值定格 0.48s，settleOut 缓收）

// R9 段曲线表：与 KEYFRAMES 相邻对一一对应，getPoseSnapshot 与 update 共用同一份常量
// （hold=同值段直接赋值；起势 easeOutCubic／蓄力 linear／高潮 punchIn／余韵因同值取 hold）
const CURVES = [
  'hold',          // 0→0.05 真静止（R4 同值段直接赋值）
  'easeOutCubic',  // 起势：压低重心深蹲蓄势
  'linear',        // 发展 1/4：团身启动（蓄力 linear）
  'linear',        // 发展 2/4：滚动展开波
  'linear',        // 发展 3/4：再度团身
  'linear',        // 发展 4/4：团身到位
  'punchIn',       // 高潮：滚出弹道瞬间，起身收势（hitAt 落段内）
  'linear',     // 余韵：收势缓沉（第76轮 B：原 hold 同值定格）
];

// R6 LAG 滞后表（段内 local t 单位）：躯干领先、末端关节渐次跟进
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

// 标量关节（x 轴）；waist 走 x/y/z、双腿走 x/z 三通道，单独处理
const SCALAR_JOINTS = [
  'body', 'neck', 'head',
  'leftShoulder', 'leftArm', 'leftForearm', 'leftWrist',
  'rightShoulder', 'rightArm', 'rightForearm', 'rightWrist',
  'rightShin', 'leftShin', 'rightAnkle', 'leftAnkle',
];
const LEG_JOINTS = ['rightLeg', 'leftLeg'];

function lerpJoint(a, b, ease) {
  if (typeof a === 'number') return a + (b - a) * ease;
  return { x: a.x + (b.x - a.x) * ease, y: a.y + (b.y - a.y) * ease, z: a.z + (b.z - a.z) * ease };
}
function snapshotOf(kf) {
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of Object.keys(kf)) {
    if (k === 't') continue;
    const v = kf[k];
    out[k] = typeof v === 'number' ? v : { x: v.x, y: v.y, z: v.z };
  }
  // 引擎口径（frame-render _jointsForApply）：非 root 关节只收标量（rotation.x），
  // y/z 拧转活在 update 实时通道 —— 对象值在此收敛为 x 标量，防 A3 口径红与静默丢轴。
  for (const k of Object.keys(out)) {
    if (k !== 'root' && typeof out[k] !== 'number') out[k] = out[k].x ?? 0;
  }
  return out;
}

/** 关节快照（0~1）：供 pose-sequence-builder / frame-render 校正姿态。纯函数。
 *  L61·第79轮：与 update 同式（seg + R6 逐关节滞后），消灭快照/update 双轨。 */
export function getPoseSnapshot(progress) {
  const p = _hitRemap(Math.max(0, Math.min(1, progress))); // 第76轮 L52：与 update 同一 hitstop 口径
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      const curve = CURVES[i];
      const out = { root: { x: 0, y: 0, z: 0 } };
      for (const k of SCALAR_JOINTS) {
        out[k] = curve === 'hold' ? b[k]
          : seg(null, a[k], b[k], Math.max(0, (localT - LAG[k]) / (1 - LAG[k])), curve);
      }
      // waist 三轴 / 双腿 x/z：与 applySegment 同式（收敛前保留三值，末尾统一收 x）
      const tw = Math.max(0, (localT - LAG.waist) / (1 - LAG.waist));
      out.waist = curve === 'hold' ? { x: b.waist.x, y: b.waist.y, z: b.waist.z } : {
        x: seg(null, a.waist.x, b.waist.x, tw, curve),
        y: seg(null, a.waist.y, b.waist.y, tw, curve),
        z: seg(null, a.waist.z, b.waist.z, tw, curve),
      };
      for (const k of LEG_JOINTS) {
        const tl = Math.max(0, (localT - LAG[k]) / (1 - LAG[k]));
        out[k] = curve === 'hold' ? { x: b[k].x, y: 0, z: b[k].z } : {
          x: seg(null, a[k].x, b[k].x, tl, curve),
          y: 0,
          z: seg(null, a[k].z, b[k].z, tl, curve),
        };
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

/** 把某一关键帧对按 seg（显式曲线）逐关节写到 ctx 关节枢轴（waist 走 x/y/z、腿走 x/z），
 *  R6：逐关节 t_j = max(0, (t − LAG[j]) / (1 − LAG[j]))，所有插值段生效。 */
function applySegment(ctx, a, b, t, curve) {
  const tw = Math.max(0, (t - LAG.waist) / (1 - LAG.waist));
  ctx.waistPivot.rotation.x = seg(ctx, a.waist.x, b.waist.x, tw, curve);
  ctx.waistPivot.rotation.y = seg(ctx, a.waist.y, b.waist.y, tw, curve);
  ctx.waistPivot.rotation.z = seg(ctx, a.waist.z, b.waist.z, tw, curve);
  for (const k of SCALAR_JOINTS) {
    ctx[k + 'Pivot'].rotation.x = seg(ctx, a[k], b[k], Math.max(0, (t - LAG[k]) / (1 - LAG[k])), curve);
  }
  for (const k of LEG_JOINTS) {
    const tl = Math.max(0, (t - LAG[k]) / (1 - LAG[k]));
    ctx[k + 'Pivot'].rotation.x = seg(ctx, a[k].x, b[k].x, tl, curve);
    ctx[k + 'Pivot'].rotation.z = seg(ctx, a[k].z, b[k].z, tl, curve);
  }
}

/** 同值段直接赋值（R4 真静止段 / 余韵收势保持段，不做插值） */
function applyHold(ctx, kf) {
  ctx.waistPivot.rotation.x = kf.waist.x;
  ctx.waistPivot.rotation.y = kf.waist.y;
  ctx.waistPivot.rotation.z = kf.waist.z;
  for (const k of SCALAR_JOINTS) ctx[k + 'Pivot'].rotation.x = kf[k];
  for (const k of LEG_JOINTS) {
    ctx[k + 'Pivot'].rotation.x = kf[k].x;
    ctx[k + 'Pivot'].rotation.z = kf[k].z;
  }
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;
  // R1 时间轴单一化：归一进度 p，分段边界直接写 KEYFRAMES 的 t 值
  //（真静止 0.05=0.30s / 起势 0.3083=1.85s / 高潮 0.6867~0.7167=4.12~4.30s / 余韵至 1）
  const p = Math.min(ctx.actElapsed, ctx.actDuration) / ctx.actDuration;
  // R7 hitstop：守方受击顿帧 0.10s，冻结在 hitAt=0.70（高潮段内）
  const HS = 0.10;
  const pEff = _hitRemap(p);

  const K = KEYFRAMES;
  if (pEff < K[1].t) {
    // 起势·真静止（R4 同值段直接赋值）
    applyHold(ctx, K[1]);
  } else if (pEff < K[2].t) {
    // 起势：察觉来袭，压低重心深蹲蓄势
    applySegment(ctx, K[1], K[2], (pEff - K[1].t) / (K[2].t - K[1].t), 'easeOutCubic');
  } else if (pEff < K[3].t) {
    // 发展·团身启动：低头抱膝，腰拧第 1/4 圈（蓄力 linear）
    applySegment(ctx, K[2], K[3], (pEff - K[2].t) / (K[3].t - K[2].t), 'linear');
  } else if (pEff < K[4].t) {
    // 发展·滚动展开波：腰拧过半，双腿伸展一波
    applySegment(ctx, K[3], K[4], (pEff - K[3].t) / (K[4].t - K[3].t), 'linear');
  } else if (pEff < K[5].t) {
    // 发展·再度团身：滚转加速，第 3/4 圈
    applySegment(ctx, K[4], K[5], (pEff - K[4].t) / (K[5].t - K[4].t), 'linear');
  } else if (pEff < K[6].t) {
    // 发展·团身到位：旋转约一周、身体最低
    applySegment(ctx, K[5], K[6], (pEff - K[5].t) / (K[6].t - K[5].t), 'linear');
  } else if (pEff < K[7].t) {
    // 高潮：滚出弹道瞬间，起身收势到位（hitAt 0.70 落段内，punchIn）
    applySegment(ctx, K[6], K[7], (pEff - K[6].t) / (K[7].t - K[6].t), 'punchIn');
  } else {
    // 余韵：拄剑收势缓沉（第76轮 B：定格改微变，settleOut 缓收；边界一律引用帧表，
    // 旧分母 0.3083/0.4187/… 为重排残留，段间会跳变，一并废除）
    applySegment(ctx, K[7], K[8], (pEff - K[7].t) / (K[8].t - K[7].t), 'linear');
  }

  // R8 位移（43 号 §14 H5 硬要求）：侧移 1.8 格（+x），hitAt(0.70) 时走完全程并保持；x0 首帧缓存
  const x0 = (ctx._w72x0 ??= ctx.group.position.x);
  ctx.group.position.x = x0 + 1.8 * applyEase(Math.min(1, pEff / HIT), 'easeOutCubic');

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle'; // 保持终帧（拄剑收势），不调 ctx._resetPose()
  }
}
