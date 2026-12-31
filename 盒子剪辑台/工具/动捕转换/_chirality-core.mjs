/**
 * _chirality-core.mjs — 左右手性变换的唯一实现
 *
 * 为什么要有它。
 *   第 11 轮建「四把尺」时，`swapKey` 一度在四个工具里各写一份、`mirrorPose` 在两处各写一份。
 *   变异测试立刻暴露了后果：把 `symmetry-check.mjs` 的 `mirrorPose` 退化成「只换键」，
 *   判据只有 B2 变红，B1（等变性）照样绿——因为它读的是 `probe-chirality.mjs` 里
 *   另一份实现。这与本项目「六份 left 定义互不引用」是同一个病。
 *   故收敛到本文件：任何关于「换键 / 镜像 / 姿态距离」的改动只在这里发生。
 *
 * 三个操作的严格区分（手册 §1.1，第 10/11 轮各实测一次）：
 *
 *   swapPose(P)     只换键，值不动。语义 = 配合几何翻正时的数据迁移。
 *                   单独使用**不是**画面镜像（实测差 2.628）。
 *   mirrorPose(P)   换键 + 欧拉 (x,−y,−z)。语义 = 画面左右镜像。
 *                   实测 FK(mirror(D)) == Mirror(FK(D)) 差 0.000e+0。
 *   poseDistance    两个姿态的逐关节最大四元数角距。阈值 1e−6（底噪 5.16e−8）。
 *
 * 铁律：判「哪一侧」只读键名前缀经 `swapKey` 归一后的结果，或读 `skeleton-manifest.js`
 * 的 chirality。禁止在别处写 `side === 'left' ? … : …` 这类符号分支。
 */

/** 左右肢体段名。换键规则的唯一清单——别处一律 import，禁止再写字面量。 */
export const SEGMENTS = ['Shoulder', 'Arm', 'Forearm', 'Wrist', 'Leg', 'Shin', 'Ankle'];

/** 四元数角距的阈值。用 2·acos(|dot|) 度量时底噪 5.16e−8，1e−9 会把对称姿态误判成非对称。 */
export const MIRROR_TOL = 1e-6;

/**
 * 键名换标：只认 7 个肢体段，中轴键（body/waist/neck/head/root）原样返回。
 * 那行 `return k` 不能省——第 10 轮实测过：写成「非 left 即 right」会让 body 变成 left。
 */
export function swapKey(k) {
  for (const s of SEGMENTS) {
    const L = 'left' + s, R = 'right' + s;
    if (k.startsWith(L)) return R + k.slice(L.length);
    if (k.startsWith(R)) return L + k.slice(R.length);
  }
  return k;
}

/** 姿态换键，值一个不动（「置换」）。 */
export function swapPose(p) {
  const out = {};
  for (const [k, v] of Object.entries(p || {})) {
    out[swapKey(k)] = (v && typeof v === 'object') ? { ...v } : v;
  }
  return out;
}

/** 画面镜像：换键 + 欧拉 (x, −y, −z)。标量值原样保留（标量只落到 rotation.x，x 不变）。 */
export function mirrorPose(p) {
  const out = {};
  for (const [k, v] of Object.entries(p || {})) {
    out[swapKey(k)] = (v && typeof v === 'object')
      ? { x: v.x || 0, y: -(v.y || 0), z: -(v.z || 0) }
      : v;
  }
  return out;
}

/** XYZ 欧拉 → 四元数（与 three.js Euler 的 'XYZ' 序一致） */
export function eulerToQuat(e) {
  const x = (e && e.x) || 0, y = (e && e.y) || 0, z = (e && e.z) || 0;
  const c1 = Math.cos(x / 2), s1 = Math.sin(x / 2);
  const c2 = Math.cos(y / 2), s2 = Math.sin(y / 2);
  const c3 = Math.cos(z / 2), s3 = Math.sin(z / 2);
  return {
    w: c1 * c2 * c3 + s1 * s2 * s3,
    x: s1 * c2 * c3 - c1 * s2 * s3,
    y: c1 * s2 * c3 + s1 * c2 * s3,
    z: c1 * c2 * s3 - s1 * s2 * c3,
  };
}

/** 四元数角距 2·acos(|dot|)，夹紧避免 acos 域外 */
export function quatAngle(a, b) {
  const dot = Math.abs(a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z);
  return 2 * Math.acos(Math.min(1, dot));
}

/**
 * 两个姿态的逐关节最大四元数角距。
 * 键集合取并集：缺失键视为零旋转（这是 applySnapshot 的真实语义——先铺零再写）。
 */
export function poseDistance(a, b) {
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  let maxDelta = 0, worst = '';
  const perJoint = {};
  for (const k of keys) {
    const d = quatAngle(eulerToQuat(a[k]), eulerToQuat(b[k]));
    perJoint[k] = d;
    if (d > maxDelta) { maxDelta = d; worst = k; }
  }
  return { maxDelta, worst, perJoint, keys: [...keys] };
}
