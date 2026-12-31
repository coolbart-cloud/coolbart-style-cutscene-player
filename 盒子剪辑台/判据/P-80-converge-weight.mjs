/**
 * P-80-converge-weight — 汇流取景权重通路判据（工单-第80轮）。
 *
 * 守什么。汇流镜头此前只取包围盒中心，所有人等权（Cinemachine Target Group
 * 对比项：每成员带 Weight）。工单-第80轮只建通路、不接调用方：
 *   ① computeGroupBounds(positions, weights) —— weights 无效（null / 长度不符 /
 *      含非有限值）⇒ 返回与改前逐字段相同（无 weightedCenter 键）；有效 ⇒ 额外
 *      返回 weightedCenter（x/y/z 全加权平均）。center / size / radius 永不因
 *      权重改写（取景半径必须覆盖全体，缩半径会裁切人物）。
 *   ② convergeShotPose —— lookAt 的 x/z 改用 weightedCenter（缺失回落 center）；
 *      y 仍用 center.y + SHOT_LOOK_HEIGHT.MEDIUM_WIDE（第78轮口径）；pos 恒用
 *      center（机位在群体中心正前方，不跟权重偏）。
 *
 * 断言组：
 *   A 零回归 —— weights=null 逐字段同改前备份；等权时 weightedCenter ≡ center；
 *      不传权重时 pos/lookAt 与改前逐位相同。
 *   B 权重生效 —— 偏置向高权重角色；radius/center 不被权重改写。
 *   C 负向控制 —— NaN 权重 / 长度不符 ⇒ 回落；单角色 ⇒ weightedCenter = 该角色。
 *   D 注视高度 —— lookAt[1] − center.y = SHOT_LOOK_HEIGHT.MEDIUM_WIDE。
 *
 * sideEffect: none。纯 Node 离线；改前基线取自 .备份-第80轮前（复制临时 .mjs 导入）。
 */
import { readFileSync, readdirSync, copyFileSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passCount = 0, failCount = 0;
const ok = (cond, label, detail = '') => {
  if (cond) { passCount++; console.log(`  ✓ ${label}${detail ? '（' + detail + '）' : ''}`); }
  else { failCount++; console.log(`  ✗ ${label}${detail ? '（' + detail + '）' : ''}`); }
};

const P = (x, y, z) => ({ x, y, z });
const J = JSON.stringify;

const { computeGroupBounds, convergeShotPose, SHOT_LOOK_HEIGHT } =
  await import(`../js/cinematic-grammar.js?v=202612292140`);

// —— 改前基线（备份 → 临时 .mjs → 导入；.备份 扩展名 Node 不能直接 import）——
const backupPath = path.join(ROOT, 'js', 'cinematic-grammar.js.备份-第80轮前');
const tmpPath = path.join(ROOT, 'js', '_tmp-cg-baseline-p80.mjs');
copyFileSync(backupPath, tmpPath);
let oldM;
try {
  oldM = await import(`file:///${tmpPath.replace(/\\/g, '/')}?v=202612151515`);
} finally {
  unlinkSync(tmpPath);
}

const CASES = [
  [P(0, 0, 0), P(3, 0, 2), P(-2, 1, -4)],
  [P(5, 0, 5)],
  [P(0, 0, 0), P(6, 0, 0)],
];

// ============ A 组 零回归 ============
console.log('\n── A 组 零回归 ──');
{
  let same = 0;
  for (const cs of CASES) {
    if (J(oldM.computeGroupBounds(cs)) === J(computeGroupBounds(cs))) same++;
    const b = oldM.computeGroupBounds(cs);
    if (J(oldM.convergeShotPose(b)) === J(convergeShotPose(computeGroupBounds(cs)))) same++;
  }
  ok(same === CASES.length * 2,
    `A1/A3 weights=null 时 bounds 与 pose 逐位同改前备份（${same}/${CASES.length * 2} 组）`);
}
{
  // 等权 weightedCenter ≡ center 只在对称分布下成立（center 是 AABB 中点，加权平均
  // 是算术均值；工单 A2 的字面断言隐含了对称输入，此处用对称三点兑现其意图）。
  const sym = [P(-3, 0, 0), P(0, 0, 0), P(3, 0, 0)];
  const b = computeGroupBounds(sym, [1, 1, 1]);
  const c = computeGroupBounds(sym);
  ok(Math.abs(b.weightedCenter.x - c.center.x) < 1e-9
    && Math.abs(b.weightedCenter.y - c.center.y) < 1e-9
    && Math.abs(b.weightedCenter.z - c.center.z) < 1e-9,
    'A2 等权 [1,1,1] 时 weightedCenter ≡ center（对称输入，误差 < 1e-9）');
  // 非对称分布：等权 weightedCenter = 算术均值 ≠ AABB 中点（登记工单 §6 复盘）
  const asyIn = [P(0, 0, 0), P(3, 0, 2), P(-2, 1, -4)];
  const asy = computeGroupBounds(asyIn, [1, 1, 1]);
  const asyCenter = computeGroupBounds(asyIn).center;
  ok(Math.abs(asy.weightedCenter.x - 1 / 3) < 1e-9 && Math.abs(asyCenter.x - 0.5) < 1e-9,
    `A2b 非对称时等权均值=1/3、AABB 中点=0.5（两概念不同，语义如实）`);
}

// ============ B 组 权重生效 ============
console.log('\n── B 组 权重生效 ──');
{
  const cs = [P(0, 0, 0), P(2, 0, 0), P(10, 0, 0)];
  const bw = computeGroupBounds(cs, [1, 1, 4]);
  const be = computeGroupBounds(cs, [1, 1, 1]);
  ok(bw.weightedCenter.x > 4,
    `B1 权重 [1,1,4] 时 weightedCenter.x 向 x=10 偏（= ${bw.weightedCenter.x.toFixed(3)} > 4）`);
  ok(bw.radius === be.radius,
    'B2 radius 与等权时逐位相同（半径不被权重缩）');
  ok(bw.center.x === be.center.x && bw.center.y === be.center.y && bw.center.z === be.center.z,
    'B3 center 与等权时逐位相同');
  // 加权平均精确值：x = (0·1 + 2·1 + 10·4) / 6 = 42/6 = 7
  ok(Math.abs(bw.weightedCenter.x - 7) < 1e-9,
    `B3b 加权平均精确（期望 7，得 ${bw.weightedCenter.x}）`);
}

// ============ C 组 负向控制 ============
console.log('\n── C 组 负向控制 ──');
{
  const cs = [P(0, 0, 0), P(3, 0, 2), P(-2, 1, -4)];
  const base = computeGroupBounds(cs);
  ok(J(computeGroupBounds(cs, [1, NaN, 1])) === J(base),
    'C1 权重含 NaN ⇒ 逐字段同 weights=null');
  ok(J(computeGroupBounds(cs, [1, 1])) === J(base),
    'C2 权重长度不符 ⇒ 逐字段同 weights=null');
  ok(J(computeGroupBounds(cs, [1, 1, Infinity])) === J(base),
    'C2b 权重含 Infinity ⇒ 逐字段同 weights=null');
  const single = computeGroupBounds([P(5, 1, 7)], [3]);
  ok(single.weightedCenter && single.weightedCenter.x === 5
    && single.weightedCenter.y === 1 && single.weightedCenter.z === 7,
    'C3 单角色 + 有效权重 ⇒ weightedCenter = 该角色位置');
}

// ============ D 组 注视高度 ============
console.log('\n── D 组 注视高度 ──');
{
  // 用 B 组同一输入：positions x=0/2/10，权重 [1,1,4] ⇒ weightedCenter.x=7、center.x=5
  const cs = [P(0, 0, 0), P(2, 0, 0), P(10, 0, 0)];
  const bounds = computeGroupBounds(cs, [1, 1, 4]);
  const pose = convergeShotPose(bounds);
  const diff = pose.lookAt[1] - bounds.center.y;
  ok(Math.abs(diff - SHOT_LOOK_HEIGHT.MEDIUM_WIDE) < 0.01,
    `D1 lookAt[1] − center.y = SHOT_LOOK_HEIGHT.MEDIUM_WIDE（${diff.toFixed(4)} ≈ ${SHOT_LOOK_HEIGHT.MEDIUM_WIDE}）`);
  // 权重生效时 lookAt x/z 用 weightedCenter；pos 仍用 center
  ok(pose.lookAt[0] === 7 && pose.pos[0] === 5,
    'D2 lookAt x 跟权重（=7），pos x 恒 center（=5）——权重用于主次，不用于裁切');
}

console.log(`\n结果：${passCount} 过 / ${failCount} 败`);
process.exit(failCount ? 1 : 0);
