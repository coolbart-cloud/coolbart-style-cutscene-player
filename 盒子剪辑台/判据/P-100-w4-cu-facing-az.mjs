#!/usr/bin/env node
/**
 * P-100-w4 — 第100轮 W4：特写 az 以人物朝向为基准（solveAzimuth 朝向基准 + 背面区兜底）
 *
 * A 朝向基准：facings={lead:0,support:0}、A(-4,0)/B(4,0) → CLOSE_UP 两 lane 的 az 有限、
 *   落在人物正面区（|wrap(az)| ≤ 0.7）；facing=π/2 → az = π/2 ± rel。
 * B 背面区兜底：azRelDeg>90 的极端输入经 applyRecipe 后 |wrap(az − facing)| ≤ π/2。
 * C 零回归：不给 facings → 旧「组关系轴」输出逐位不变（A(-4,0)/B(4,0) → -2.09 / 2.09）。
 * D 源码锚：solveAzimuth 含朝向分支与折回；1→2 硬规则含「特写族只取 -0.6~0.6」。
 *
 * sideEffect: none。纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildReversePresetPlan, applyRecipe } from '../js/combo-presets.mjs?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); } };
const ROOT = path.resolve(import.meta.dirname, '..');
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const GEOM = { group: { time: 10, duration: 2 }, charA: { id: 'A', x: -4, z: 0 }, charB: { id: 'B', x: 4, z: 0 }, sourceNodes: { lead: 'n004', support: 'n004-d1' }, sourceDurations: [4, 4] };

// ── A 朝向基准 ──
{
  const plan = buildReversePresetPlan({ ...GEOM, facings: { lead: 0, support: 0 } });
  ok(plan[2].shotType === 'CLOSE_UP' && plan[3].shotType === 'CLOSE_UP', 'A1 F3/F4 为 CLOSE_UP');
  ok(Number.isFinite(plan[2].az) && Number.isFinite(plan[3].az),
    `A2 两特写 az 有限（${plan[2].az} / ${plan[3].az}）`);
  ok(Math.abs(wrap(plan[2].az)) <= 0.7 && Math.abs(wrap(plan[3].az)) <= 0.7,
    'A3 朝向 +Z 时 az 落正面区（|az| ≤ 0.7，旧轴基准是 -2.09/2.09 ≈ 背面）');
  ok(Math.abs(wrap(plan[2].az - 0)) <= Math.PI / 2 && Math.abs(wrap(plan[3].az - 0)) <= Math.PI / 2,
    'A4 机位相对人物朝向都在正面半平面（|Δ| ≤ π/2）');

  const planT = buildReversePresetPlan({ ...GEOM, facings: { lead: Math.PI / 2, support: Math.PI / 2 } });
  ok(Math.abs(wrap(planT[2].az - Math.PI / 2)) <= Math.PI / 2 + 1e-9
    && Math.abs(wrap(planT[3].az - Math.PI / 2)) <= Math.PI / 2 + 1e-9,
    `A5 facing=π/2 → az = π/2 ± rel（${planT[2].az} / ${planT[3].az}）`);
}

// ── B 背面区兜底（自定义配方 azRelDeg=200） ──
{
  const recipe = {
    id: 'test_fold', name: 't', description: 't', needsMembers: 2,
    lanes: [{ lane: 1, shotType: 'CLOSE_UP', subjectRole: 'lead', sourceRole: 'lead', overRole: null, frameH: 1.87, framex: 0.33, azRelDeg: 200, durationFraction: 1.0 }],
  };
  const plan = applyRecipe(recipe, {
    group: GEOM.group,
    leadPos: GEOM.charA, supportPos: GEOM.charB,
    sourceNodes: GEOM.sourceNodes, sourceDurations: GEOM.sourceDurations,
    facings: { lead: 0, support: 0 },
  });
  ok(plan.length === 1 && Number.isFinite(plan[0].az), 'B1 自定义配方可产出 az');
  ok(Math.abs(wrap(plan[0].az - 0)) <= Math.PI / 2 + 1e-9,
    `B2 azRelDeg=200 折回正面区（az=${plan[0].az}）`);
}

// ── C 零回归（不给 facings → 旧轴基准逐位不变） ──
{
  const plan0 = buildReversePresetPlan(GEOM);
  ok(plan0[2].az === -2.09 && plan0[3].az === 2.09,
    `C1 无 facings：轴基准输出逐位不变（${plan0[2].az} / ${plan0[3].az}）`);
  const planSide = buildReversePresetPlan({ ...GEOM, side: 'right' });
  ok(planSide[2].az === -1.05 && planSide[3].az === 1.05,
    `C2 无 facings 且 side=right 旧行为不变（${planSide[2].az} / ${planSide[3].az}）`);
}

// ── D 源码锚 ──
{
  const cp = fs.readFileSync(path.join(ROOT, 'js/combo-presets.mjs'), 'utf8');
  ok(/facings\[role\]/.test(cp) && /Number\.isFinite\(facings\[role\]\)/.test(cp),
    'D1 solveAzimuth 读 context.facings（按角色）');
  ok(/Math\.PI - Math\.abs\(delta\)/.test(cp),
    'D2 背面区折回兜底存在');
  const ir = fs.readFileSync(path.join(ROOT, 'js/converters/storyboard-ir.js'), 'utf8');
  ok(/CLOSE_UP\/MEDIUM_CLOSE_UP\/EXTREME_CLOSE 只取 -0\.6~0\.6/.test(ir),
    'D3 1→2 硬规则：特写族 azimuth 正面区约束已注入');
  ok(/未提供朝向时保持原行为|旧路径：组关系轴/.test(cp),
    'D4 旧路径保留（未给朝向 = 既有口径）');
}

console.log(`\nP-100-w4-cu-facing-az：${passN}/${passN + failN}` + (failN ? `　红 ${failN}` : '　全绿'));
process.exit(failN ? 1 : 0);
