/**
 * sweep_cut — 横斩（第68轮·武器攻/守扩编 · 第72轮 H 系列手感重排）
 * 四段式（43 号文档 §14~§15）：D=5.0，起势 1.54s / 发展(蓄力) 1.88s / 高潮 0.18s / 余韵 1.40s。
 *   起势 0~1.54s：0~0.3s 真静止（R4），随后剑引向左侧、waist.y 右拧蓄力（easeOutCubic 快起缓收）；
 *   发展 1.54~3.42s：腰回拧带动右臂水平横扫过体前（linear 匀速储备动能）；
 *   高潮 3.42~3.60s：最大 |Δ| 关节对（打击到位→收势）0.18s 鞭梢甩收（punchIn t⁴，末端斜率最大），
 *                    hitAt×D=3.50s 落段内，hitstop 0.06s 钳在命中瞬间；
 *   余韵 3.60~5.0s：linear 顺势收住（第82轮C：原 settleOut 末端斜率 0 致非契约尾停，
 *                    静止占比 20.2% 破 L58 的 ≤20% 门槛），其后保持终帧。
 *
 * 【第72轮 R3 重排依据】相邻关键帧对 Σ|Δ|：P0→P1≈5.84 / P1→P2≈5.79 / P2→P3≈1.59 /
 *   P3→P4≈6.92（最大）→ 该对放进高潮段 [t2=0.684, t3=0.72]；其余关键帧按原顺序填
 *   起势（结束帧 t1=1.54/5=0.308）与余韵（[t3,1] 均匀分布，不贴 t3）。
 *
 * 【第72轮 R8 镜像声明】getPoseSnapshot 与 update 共用 samplePose()（仍是分段扫描 +
 *   逐关节插值 + 纯函数），但每段 ease 常量与 update 各段曲线严格镜像
 *   （easeOutCubic / linear / punchIn / linear（第82轮C，原 settleOut））——原 smoothstep 的边界零速带属于
 *   「lerp 的偶然减速」（43 号 §15.1 明文不要这种静止），已消灭。
 *   hitstop（pEff 钳制）只活在 update 实时通道；快照是纯进度函数，不镜像钳制。
 *
 * 【第72轮 R6 滞后表】LAG 按段内进度扣减（t_j = max(0, t − LAG[j])，所有段生效）：
 *   躯干近端先动、腕踝最后甩出，鞭梢传导。
 *
 * 武器轨道不是本模块的事：由 ACTIONS 表 propScript 展开的 prop_* 事件驱动
 * （武器全程在手，propScript 仅 ensure 一行，收尾即 R1 退化形态）。
 */
import { seg } from './_context.js?v=202612131909';
import { getActionMeta } from '../node-registry.js?v=202612131909';   // L53：hitAt/blockAt 消费点（§15.5 第 4 条）

export const id = 'sweep_cut';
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

// ── 姿态常量（R2：关节姿态数值一个不改，原五帧如实搬移，只动时间与曲线）──
// waist 为 rotation.y（腰拧主导横扫，快照用 {x,y,z} 对象形式），其余关节为 rotation.x
const P_READY = { waist: { x: 0, y: 0, z: 0 }, body: 0, neck: 0, head: 0,
  leftShoulder: 0, leftArm: 0, leftForearm: 0, leftWrist: 0,
  rightShoulder: 0, rightArm: 0, rightForearm: 0, rightWrist: 0,
  rightLeg: 0, leftLeg: 0, rightShin: 0, leftShin: 0, rightAnkle: 0, leftAnkle: 0 };
// P1 蓄力（原 t=0.24）：剑引向左侧，waist.y 右拧蓄力（+1.1），重心下沉预载
const P_WIND = { waist: { x: 0, y: 1.1, z: 0 }, body: -0.06, neck: 0.04, head: 0.03,
  leftShoulder: 0.5, leftArm: 0.9, leftForearm: -1.4, leftWrist: -0.35,
  rightShoulder: -0.15, rightArm: -0.35, rightForearm: -0.7, rightWrist: 0,
  rightLeg: 0.06, leftLeg: -0.04, rightShin: 0.14, leftShin: 0.10, rightAnkle: 0.02, leftAnkle: 0 };
// P2 横扫中（原 t=0.60）：腰回拧过体前，右臂近水平线，重心横移一步（腿部关节表达）
const P_SWEEP = { waist: { x: 0, y: -1.0, z: 0 }, body: 0.10, neck: 0.06, head: 0.04,
  leftShoulder: 0.75, leftArm: 1.35, leftForearm: -0.35, leftWrist: 0.15,
  rightShoulder: -0.2, rightArm: -0.55, rightForearm: -0.9, rightWrist: 0,
  rightLeg: -0.18, leftLeg: 0.28, rightShin: 0.30, leftShin: 0.12, rightAnkle: 0.06, leftAnkle: 0.02 };
// P3 打击到位（原 t=0.70）：扫过肩线到位，waist.y 左拧最大（-1.8）
const P_HIT = { waist: { x: 0, y: -1.8, z: 0 }, body: 0.14, neck: 0.08, head: 0.05,
  leftShoulder: 0.8, leftArm: 1.4, leftForearm: -0.2, leftWrist: 0.25,
  rightShoulder: -0.25, rightArm: -0.6, rightForearm: -1.0, rightWrist: 0,
  rightLeg: -0.22, leftLeg: 0.32, rightShin: 0.35, leftShin: 0.14, rightAnkle: 0.08, leftAnkle: 0.02 };
// P4 收势（原 t=1.00）：反手提剑——右手反握剑垂于体侧后方、剑尖朝下向后、身体微前倾
const P_REST = { waist: { x: 0, y: -0.35, z: 0 }, body: 0.12, neck: 0.10, head: 0.06,
  leftShoulder: 0.10, leftArm: -0.30, leftForearm: -0.45, leftWrist: -0.55,
  rightShoulder: -0.08, rightArm: -0.15, rightForearm: -0.30, rightWrist: 0,
  rightLeg: -0.06, leftLeg: 0.10, rightShin: 0.18, leftShin: 0.10, rightAnkle: 0.03, leftAnkle: 0.01 };

// ── 时间轴单一化（R1）：t = 累计秒 ÷ 5.0；update 分段边界直接取本表 t 值，无绝对秒 ──
const KEYFRAMES = [
  // t=0.00 起手中立
  { t: 0.0, ...P_READY },
  // t=0.06 起势真静止帧（R4：与 t=0 完全同值，唯一允许新增）
  { t: 0.1, ...P_READY },
  // t=0.308 起势末（1.54s）：蓄力到位
  { t: 0.25, ...P_WIND },
  // t=0.684 高潮段起点（3.42s）：打击到位姿态（最大 |Δ| 对的前帧）
  { t: 0.6, ...P_HIT },
  // t=0.72 高潮段末（3.60s）：鞭梢甩收至收势姿态（hitAt×D=3.50s 落段内）
  { t: 0.6667, ...P_REST },
  // t=0.86 余韵帧（4.30s，[t3,1] 均匀分布不贴 t3）：顺势收半程
  { t: 0.8333, ...P_SWEEP },
  // t=1.00 终帧（第81轮 C 阶段，43 :903 有内容的不动）：原为 clamp 保持
  //   （尾段完全静止 0.37 s）；按 :903 原文改全关节微动——收势最后一口气
  //   下沉归拢，各关节偏 0.08~0.12 rad，linear 匀速铺满 0.8333→1.0，
  //   hitstop 拉伸后每帧 hypot ≈0.022 rad 落 0.010~0.050 慢带
  { t: 1.0, ...P_SWEEP,
    waist: { x: 0, y: -0.92, z: 0 }, body: 0.20, neck: 0.14, head: 0.12,
    leftShoulder: 0.65, leftArm: 1.25, leftForearm: -0.47, leftWrist: 0.27,
    rightShoulder: -0.10, rightArm: -0.43, rightForearm: -0.80, rightWrist: 0.10,
    rightLeg: -0.08, leftLeg: 0.18, rightShin: 0.20, leftShin: 0.22, rightAnkle: 0.14, leftAnkle: 0.10 },
];

// 每段曲线（R5），与 KEYFRAMES 相邻对一一对应；null = 同值段直接赋值
//   [0,0.06] 同值段 / [0.06,0.308] 起势 easeOutCubic / [0.308,0.684] 蓄力 linear
//   / [0.684,0.72] 高潮 punchIn / [0.72,0.86] 余韵 linear（第82轮C，原 settleOut）/ [0.86,1] 末端微动 linear
const SEG_CURVES = [null, 'easeOutCubic', 'linear', 'punchIn', 'linear', 'linear']; // 第82轮C：余韵 settleOut→linear（末端斜率 0 致静止 20.2%>20%，L58 门槛）

// R6 关节滞后表（段内进度单位）：躯干近端先动，腕/踝最后甩出（鞭梢传导）
const LAG = {
  waist: 0, body: 0.004, neck: 0.006, head: 0.006,
  leftShoulder: 0.008, rightShoulder: 0.008,
  leftArm: 0.014, rightArm: 0.014,
  leftForearm: 0.020, rightForearm: 0.020,
  leftWrist: 0.026, rightWrist: 0.026,
  rightLeg: 0.010, leftLeg: 0.010,
  rightShin: 0.016, leftShin: 0.016,
  rightAnkle: 0.022, leftAnkle: 0.022,
};

// 关节 → pivot 属性名（update 实时通道写 rotation.x；waist 特例走 rotation.y）
const PIVOT = {
  body: 'bodyPivot', neck: 'neckPivot', head: 'headPivot',
  leftShoulder: 'leftShoulderPivot', leftArm: 'leftArmPivot',
  leftForearm: 'leftForearmPivot', leftWrist: 'leftWristPivot',
  rightShoulder: 'rightShoulderPivot', rightArm: 'rightArmPivot',
  rightForearm: 'rightForearmPivot', rightWrist: 'rightWristPivot',
  rightLeg: 'rightLegPivot', leftLeg: 'leftLegPivot',
  rightShin: 'rightShinPivot', leftShin: 'leftShinPivot',
  rightAnkle: 'rightAnklePivot', leftAnkle: 'leftAnklePivot',
};

/**
 * 段内姿态采样（纯函数）：update 与 getPoseSnapshot 共用，保证快照与实时曲线严格镜像（R8）。
 * 分段扫描 KEYFRAMES（边界即 t 值，R1 单一化），逐关节扣 LAG 后走 seg 显式曲线插值（R5/R6）。
 */
function samplePose(ctx, pq) {
  let i = KEYFRAMES.length - 2;
  for (let k = 0; k < KEYFRAMES.length - 1; k++) {
    if (pq < KEYFRAMES[k + 1].t) { i = k; break; }
  }
  const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
  const curve = SEG_CURVES[i];
  const localT = (pq - a.t) / (b.t - a.t);
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of Object.keys(a)) {
    if (k === 't') continue;
    if (curve === null) {
      // 同值段直接赋值（R5）
      out[k] = typeof b[k] === 'number' ? b[k] : { x: b[k].x, y: b[k].y, z: b[k].z };
      continue;
    }
    const tj = Math.max(0, (localT - (LAG[k] ?? 0)) / (1 - (LAG[k] ?? 0))); // R6：t_j = max(0, t − LAG[j])
    out[k] = seg(ctx, a[k], b[k], tj, curve);
  }
  return out;
}

/** 关节快照（0~1）：供 pose-sequence-builder / frame-render 校正姿态。纯函数。 */
export function getPoseSnapshot(progress) {
  const p = _hitRemap(Math.max(0, Math.min(1, progress))); // 第76轮 L52：与 update 同一 hitstop 口径
  const raw = samplePose(null, p); // 段曲线与 update 严格镜像（R8，见文件头声明）
  const out = { root: { x: 0, y: 0, z: 0 } };
  for (const k of Object.keys(raw)) {
    if (k === 'root') continue;
    // 引擎口径（frame-render _jointsForApply）：非 root 关节只收标量（rotation.x），
    // y/z 拧转活在 update 实时通道 —— 对象值在此收敛为 x 标量，防 A3 口径红与静默丢轴。
    out[k] = typeof raw[k] === 'number' ? raw[k] : (raw[k].x ?? 0);
  }
  return out;
}

export function update(ctx, dt) {
  ctx.actElapsed += dt;
  const p = ctx.actElapsed / ctx.actDuration; // R1：归一 p 驱动

  // R7 hitstop：命中瞬间（hitAt=0.70）钳住 pEff，停 0.06s
  const HS = 0.06;
  const pEff = _hitRemap(p);

  const pose = samplePose(ctx, pEff); // 全关节 pEff 驱动，段边界=KEYFRAMES t 值
  for (const k of Object.keys(pose)) {
    if (k === 'root') continue;
    const v = pose[k];
    if (k === 'waist') { ctx.waistPivot.rotation.y = v.y; continue; } // 腰拧走 rotation.y
    ctx[PIVOT[k]].rotation.x = v;
  }

  if (ctx.actElapsed >= ctx.actDuration) {
    ctx.state = 'idle'; // 保持终帧（收势），不调 ctx._resetPose()
  }
}
