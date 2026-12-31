/**
 * fall_back_stiff — 僵直向后倒地（战斗类 · 一次性）
 * 从站立直接向后倒（不是慢动作、不是蜷缩），躯干保持相对僵直，
 * 后背/肩背着地，腿保持伸直。与 hit 的区别：hit 只后仰 0.3rad 脉冲一下，
 * fall_back_stiff 是躯干绕髋旋转约 -1.5rad（≈85°）直到平躺，且 rootY 降到地面。
 * 时长默认 1.2s，一次性：结束时停留在平躺姿态（不自动回 idle，由后续动作接管）。
 */
import { finishToIdle } from './_context.js?v=202612131909';

export const id = 'fall_back_stiff';
export const category = 'pose';
export const duration = 1.2;
export const isOneShot = true;
export const isFixed = true;

// 关键帧（progress 0~1）：
//   t=0    站立
//   t=0.6  倒到接近平躺（body -1.45rad ≈ 向后 83°），rootY 降到 -1.3（背肩接近地面）
//   t=1    完全平躺（body -1.57rad ≈ 90°，rootY -1.4），腿保持伸直不弯
// 与 hit 的差异：body 连续倒到平躺，不是 sin 脉冲；腿不弯膝（僵直），整段随躯干
// 同角度后倒成一条直线（leg=body 角度，脚踝落到躯干延长线上，脚不离地平面）。
const KEYFRAMES = [
  { t: 0.00, body: 0.0, neck: 0.0, head: 0.0, rightArm: -0.2, leftArm: -0.2, rightLeg: 0.0, leftLeg: 0.0, rightShin: 0.0, leftShin: 0.0, rootY: 0.0 },
  { t: 0.60, body: -1.45, neck: 0.0, head: 0.0, rightArm: -0.4, leftArm: -0.4, rightLeg: -1.45, leftLeg: -1.45, rightShin: 0.0, leftShin: 0.0, rootY: -1.3 },
  { t: 1.00, body: -1.57, neck: 0.0, head: 0.0, rightArm: -0.3, leftArm: -0.3, rightLeg: -1.57, leftLeg: -1.57, rightShin: 0.0, leftShin: 0.0, rootY: -1.4 },
];

function sampleFrame(p) {
  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    if (p >= a.t && p <= b.t) {
      const localT = (p - a.t) / (b.t - a.t);
      // 僵直倒地 = 刚体绕脚踝倾倒：重力矩随偏角增大而加速，慢起快落（easeInQuad）
      const ease = localT * localT;
      const out = {};
      for (const k of Object.keys(a)) {
        if (k === 't') continue;
        out[k] = a[k] + (b[k] - a[k]) * ease;
      }
      return out;
    }
  }
  return KEYFRAMES[KEYFRAMES.length - 1];
}

export function getPoseSnapshot(progress) {
  const p = Math.max(0, Math.min(1, progress));
  const f = sampleFrame(p);
  return {
    root: { x: 0, y: f.rootY, z: 0 },
    body: f.body, neck: f.neck, head: f.head,
    rightArm: f.rightArm, leftArm: f.leftArm,
    rightLeg: f.rightLeg, leftLeg: f.leftLeg,
    rightShin: f.rightShin, leftShin: f.leftShin,
  };
}

export function update(ctx, dt) {
  ctx.fallBackStiffElapsed = (ctx.fallBackStiffElapsed || 0) + dt;
  if (ctx.fallBackStiffStartY === undefined) ctx.fallBackStiffStartY = ctx.group.position.y;
  const dur = ctx.fallBackStiffDuration || 1.2;
  const p = Math.min(1, ctx.fallBackStiffElapsed / dur);
  const f = sampleFrame(p);

  // 躯干向后倒（僵直）
  ctx.bodyPivot.rotation.x = f.body;
  ctx.neckPivot.rotation.x = f.neck;
  ctx.headPivot.rotation.x = f.head;
  // 手臂自然张开一点（落地缓冲姿态）
  ctx.rightArmPivot.rotation.x = f.rightArm;
  ctx.leftArmPivot.rotation.x = f.leftArm;
  // 腿保持伸直（僵直倒下，不弯腿）
  ctx.rightLegPivot.rotation.x = f.rightLeg;
  ctx.leftLegPivot.rotation.x = f.leftLeg;
  ctx.rightShinPivot.rotation.x = f.rightShin;
  ctx.leftShinPivot.rotation.x = f.leftShin;
  // rootY 降到背肩着地高度（不复位，停留在平躺）
  ctx.group.position.y = ctx.fallBackStiffStartY + f.rootY;

  if (ctx.fallBackStiffElapsed >= dur) {
    // 不调用 finishToIdle：倒地后应保持平躺，由后续动作（站起/切镜）接管
    // 只把 state 停在本动作，等外部 _changeState 切换
  }
}
