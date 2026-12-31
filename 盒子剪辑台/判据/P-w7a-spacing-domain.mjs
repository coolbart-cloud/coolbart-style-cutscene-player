#!/usr/bin/env node
/**
 * P-w7a-spacing-domain.mjs — W7a：汇流配方间距域与共享走位策略
 *
 * 本判据只锁定已由代码/数值探针确认的边界：
 *   - reverse_close 近景胸像：目标 2.5、超过 3 触发强收敛；
 *   - 远档 OVER_SHOULDER：当前求解器 gap=4 起恢复可达，4–6 为候选视觉区间；
 *   - 同框宽镜只锁定画幅宽度估算，不把未经真机验收的最大间距伪装成硬阈值；
 *   - 行进/单人/序列配方不得被误判为近景双人强收敛；
 *   - 时间线规划器与宏注入器共享阈值/强配方判定。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
let green = 0, red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ` — ${detail}` : '')); console.log('  ✗ ' + label + (detail ? ` — ${detail}` : '')); }
}
const approx = (a, b, eps = 0.02) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

const spacing = await import(pathToFileURL(path.join(ROOT, 'js/combo-spacing.mjs')).href);
const presets = await import(pathToFileURL(path.join(ROOT, 'js/combo-presets.mjs')).href);
const translation = await import(pathToFileURL(path.join(ROOT, 'js/translation-agent.js')).href);

const {
  NEAR_OTS_WALK,
  WIDE_OTS_SPACING,
  COMBO_SPACING_RECIPE_IDS,
  resolveRecipeSpacing,
  isStrongConvergenceRecipe,
  evaluateGapDomain,
  estimateFrameWorldWidth,
  estimateSameFrameMaxCenterGap,
  planStraightConvergence,
} = spacing;

console.log('A 组 配方分类覆盖');
{
  const known = presets.KNOWN_RECIPE_IDS;
  const missing = known.filter(id => !COMBO_SPACING_RECIPE_IDS.includes(id));
  const extra = COMBO_SPACING_RECIPE_IDS.filter(id => !known.includes(id));
  ok(missing.length === 0, 'A1 KNOWN_RECIPE_IDS 全部有间距域分类', missing.join(','));
  ok(extra.length === 0, 'A2 间距表没有已下线/未知的多余配方 id', extra.join(','));

  for (const id of known) {
    const s = resolveRecipeSpacing(id);
    ok(s && s.domain !== 'unknown' && s.blocking !== 'none', `${id} 有明确 domain/blocking`, JSON.stringify(s));
  }
}

console.log('B 组 已验证间距阈值');
{
  const near = resolveRecipeSpacing('reverse_close');
  ok(near.domain === 'ots-near' && near.blocking === 'converge-before-cut' && near.autoConverge === true,
    'B1 reverse_close 是近景 OTS 强收敛域');
  ok(near.targetGap === 2.5 && near.triggerMaxGap === 3 && near.speed === 2 && near.arriveMargin === 0.25,
    'B2 近景收敛参数为 2.5/3/2/0.25', JSON.stringify(near));
  ok(isStrongConvergenceRecipe('reverse_close') === true, 'B3 字符串 id 可判定强收敛');
  ok(isStrongConvergenceRecipe({ id: 'future_ots', forceOtsConverge: true }) === true,
    'B4 未知 id 但显式 forceOtsConverge=true 也进入强收敛（兼容未来配方）');

  const gap8 = evaluateGapDomain('reverse_close', 8);
  ok(gap8.code === 'too-far-needs-converge' && gap8.hard === true,
    'B5 gap=8 判定为需要 cut 前收敛', gap8.code);
  const gap25 = evaluateGapDomain('reverse_close', 2.5);
  ok(gap25.code === 'within-domain' && gap25.hard === false,
    'B6 gap=2.5 在近景域内', gap25.code);

  for (const id of ['reverse', 'insert_reverse', 'over_the_shoulder_push', 'standard_coverage']) {
    const s = resolveRecipeSpacing(id);
    ok(s.minGap === WIDE_OTS_SPACING.MIN_GAP && WIDE_OTS_SPACING.MIN_GAP === 4,
      `${id} 声明远档 OTS 当前求解下限 4`, JSON.stringify({ min: s.minGap }));
    ok(evaluateGapDomain(id, 2.5).code === 'too-close-for-domain',
      `${id} gap=2.5 为远档过近硬约束`);
    ok(evaluateGapDomain(id, 5).code === 'within-domain',
      `${id} gap=5 位于 4–6 候选区间`);
  }

  const wide = resolveRecipeSpacing('master_wide');
  ok(wide.domain === 'same-frame-wide' && wide.maxGap === null,
    'B7 同框宽镜不提前冻结未经真机验收的 maxGap');
  ok(approx(estimateFrameWorldWidth(7.5, 1.45), 10.875, 0.001),
    'B8 frameH=7.5、aspect=1.45 的估算可见宽为 10.875 格');
  const maxGap = estimateSameFrameMaxCenterGap(7.5, { aspect: 1.45, bodyWidth: 0.94, edgeMargin: 0.35 });
  ok(approx(maxGap, 9.235, 0.001), 'B9 同框最大中心间距一阶估算约 9.24 格（待 W7e 真机确认）', String(maxGap));
}

console.log('C 组 不得误收敛的配方');
{
  for (const id of ['walk_and_talk', 'steadicam_follow', 'hero_orbit_360', 'vertigo_point']) {
    const s = resolveRecipeSpacing(id);
    ok(s.autoConverge === false && s.blocking !== 'converge-before-cut',
      `${id} 不触发静态 cut 前双人收敛`, JSON.stringify({ domain: s.domain, blocking: s.blocking }));
  }
  const three = resolveRecipeSpacing('three_way');
  ok(three.pairMode === 'sequence' && three.domain === 'sequence-pair',
    'C1 three_way 是序列配对域，需按 pair/时间窗规划');
  const reaction = resolveRecipeSpacing('reaction_cut');
  ok(reaction.blocking === 'hold-and-face' && reaction.autoConverge === false,
    'C2 反应镜头保持站位/朝向，不套用 OTS 距离');
}

console.log('D 组 共享几何与双通道接线');
{
  const aToB = planStraightConvergence({
    from: [-4, 15, 0], toward: [4, 15, 0], gap: 8, cutTime: 10,
  });
  ok(aToB.target.join(',') === '1.5,15,0' && approx(aToB.duration, 2.75)
    && aToB.startTime === 7 && aToB.arrival === 9.75,
    'D1 lead 几何：-4→1.5、2.75s、7s 起走、9.75s 到位', JSON.stringify(aToB));

  const bToA = planStraightConvergence({
    from: [4, 15, 0], toward: [-4, 15, 0], gap: 8, cutTime: 10,
  });
  ok(bToA.target.join(',') === '-1.5,15,0' && bToA.endFacing === -1.5708,
    'D2 support 反向几何与到位朝向正确', JSON.stringify(bToA));

  ok(translation.OTS_TIGHT_WALK
    && translation.OTS_TIGHT_WALK.GAP_TARGET === NEAR_OTS_WALK.GAP_TARGET
    && translation.OTS_TIGHT_WALK.GAP_MAX === NEAR_OTS_WALK.GAP_MAX
    && translation.OTS_TIGHT_WALK.SPEED === NEAR_OTS_WALK.SPEED
    && translation.OTS_TIGHT_WALK.ARRIVE_MARGIN === NEAR_OTS_WALK.ARRIVE_MARGIN,
    'D3 translation-agent 保留 OTS_TIGHT_WALK 导出且阈值与共享内核一致（Node 下 query 会产生模块副本，不比较对象引用）');

  const timelineSrc = fs.readFileSync(path.join(ROOT, 'js/ots-timeline-blocking.mjs'), 'utf8');
  const translationSrc = fs.readFileSync(path.join(ROOT, 'js/translation-agent.js'), 'utf8');
  ok(/from '\.\/combo-spacing\.mjs/.test(timelineSrc)
    && /planStraightConvergence/.test(timelineSrc),
    'D4 时间线规划器接入 combo-spacing 阈值与直线收敛几何');
  ok(/from '\.\/combo-spacing\.mjs/.test(translationSrc)
    && /isStrongConvergenceRecipe\(cut\.recipe\)/.test(translationSrc)
    && !/_STRONG_OTS_RECIPES/.test(translationSrc),
    'D5 宏注入器接入共享强配方判定，旧私有 Set 已移除');
}

console.log('E 组 宏注入行为未因收口改变');
{
  const macro = `[人物A]\npos=-4,0,0\n[人物B]\npos=4,0,0\n[镜头]\n4: cut shot=ots_close subject=A over=B recipe=reverse_close fx=0.3 fov=16.18 dist=4.75 dur=4`;
  const r = translation.injectOtsTightWalkIntoMacro(macro);
  ok(r.changed && r.inserted.length === 1
    && r.inserted[0].line === '1: walk path=-4,0,0;1.5,0,0 speed=2',
    'E1 小写 ots_close + reverse_close 显式 dist/fov 仍由共享强判定触发单侧注入',
    JSON.stringify(r.inserted));

  const upperMacro = macro.replace('shot=ots_close', 'shot=OTS_CLOSE');
  const upper = translation.injectOtsTightWalkIntoMacro(upperMacro);
  ok(upper.changed && upper.inserted.length === 1
    && upper.inserted[0].line === '1: walk path=-4,0,0;1.5,0,0 speed=2',
    'E2 规范大写 OTS_CLOSE 的按钮导出宏也必须识别并注入（大小写归一）',
    JSON.stringify({ changed: upper.changed, inserted: upper.inserted, skipped: upper.skipped }));
}

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) console.log('失败项：\n' + fails.map(x => ' - ' + x).join('\n'));
process.exit(red ? 1 : 0);
