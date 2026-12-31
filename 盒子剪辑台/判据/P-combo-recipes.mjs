#!/usr/bin/env node
/**
 * P-combo-recipes — 组合机位配方系统判据（第55轮）
 *
 * 守什么。第55轮把硬编码正反打重构为「配方文件夹 + 动态加载 + 应用器」：
 *   · js/combo-recipes/*.mjs 一个文件 = 一个配方（声明式，不写坐标/角色 id）；
 *   · combo-presets.mjs 导出 loadRecipe(id) + applyRecipe(recipe, ctx)；
 *   · 配方 lane 格式：{ lane, shotType, subjectRole, overRole, anchor, durationFraction, azFromAxis }；
 *   · 主从（lead/support）由调用方按磁力规则推，配方不写死谁主谁从。
 * 本判据守住：
 *   ① 配方文件存在且格式正确（id/name/description/needsMembers/lanes 齐全）；
 *   ② combo-presets.mjs 导出 loadRecipe / applyRecipe / KNOWN_RECIPE_IDS；
 *   ③ applyRecipe 产出与旧 buildReversePresetPlan 逐位一致（向后兼容零回归）；
 *   ④ 配方 lane 格式单源：subjectRole ∈ lead/support/both，overRole ∈ null/lead/support，
 *      durationFraction 在 (0,1]，azFromAxis 是 boolean；
 *   ⑤ 主从不硬编码：配方里不出现具体角色 id（如 'A'/'B'），只出现 role 标签。
 *
 * 用法：node 判据/P-combo-recipes.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  loadRecipe,
  applyRecipe,
  KNOWN_RECIPE_IDS,
  buildReversePresetPlan,
} from '../js/combo-presets.mjs?v=202612292140';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');
const RECIPES_DIR = path.join(ROOT, 'js', 'combo-recipes');

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { return null; } };

// ══ A 组 · 配方目录与文件存在 ═══════════════════════════════════
group('A 配方目录与文件');
{
  ok(fs.existsSync(RECIPES_DIR), 'A1: js/combo-recipes/ 目录存在');
  ok(fs.existsSync(path.join(RECIPES_DIR, 'reverse.mjs')), 'A2: reverse.mjs 配方文件存在');
  const files = fs.readdirSync(RECIPES_DIR).filter(f => f.endsWith('.mjs') && !f.startsWith('_'));
  ok(files.length >= 1, 'A3: 目录下至少 1 个配方文件', JSON.stringify(files));
}

// ══ B 组 · 配方格式校验 ═══════════════════════════════════════
group('B 配方格式校验');
{
  const recipe = await loadRecipe('reverse');
  ok(recipe && typeof recipe === 'object', 'B1: loadRecipe("reverse") 返回配方对象');
  ok(recipe.id === 'reverse', 'B2: 配方 id = "reverse"', recipe.id);
  ok(typeof recipe.name === 'string' && recipe.name.length > 0, 'B3: 配方 name 非空');
  ok(typeof recipe.description === 'string' && recipe.description.length > 0, 'B4: 配方 description 非空');
  ok(recipe.needsMembers === 2, 'B5: needsMembers = 2（正反打需两人）', String(recipe.needsMembers));
  ok(Array.isArray(recipe.lanes) && recipe.lanes.length === 4, 'B6: lanes 恰好 4 条（F1–F4）', String(recipe.lanes.length));

  // 每条 lane 的字段校验
  const validRoles = ['lead', 'support', 'both'];
  const validOver = [null, 'lead', 'support'];
  let lanesValid = true;
  let laneDetail = '';
  for (const lane of recipe.lanes) {
    if (typeof lane.lane !== 'number' || lane.lane < 1) { lanesValid = false; laneDetail = 'lane 编号非法'; break; }
    if (typeof lane.shotType !== 'string') { lanesValid = false; laneDetail = 'shotType 非字符串'; break; }
    if (!validRoles.includes(lane.subjectRole)) { lanesValid = false; laneDetail = `subjectRole 非法: ${lane.subjectRole}`; break; }
    if (!validOver.includes(lane.overRole)) { lanesValid = false; laneDetail = `overRole 非法: ${lane.overRole}`; break; }
    if (typeof lane.durationFraction !== 'number' || lane.durationFraction <= 0 || lane.durationFraction > 1) { lanesValid = false; laneDetail = `durationFraction 越界: ${lane.durationFraction}`; break; }
    // ★ 第51轮：构图声明取代 azFromAxis（`42` §5.1）。三条为硬要求：
    //   frameH  —— 必须正有限数。它决定画面框多高，缺了就没有构图。
    //   framex  —— 必须在 [-1,1]。超界等于把主体推出画面。
    //   azRelDeg —— 单人镜必须给有限数；过肩镜必须为 null（过肩的方位由肩位解，不用偏转角）。
    if (!(Number.isFinite(lane.frameH) && lane.frameH > 0)) { lanesValid = false; laneDetail = `frameH 非正有限数: ${lane.frameH}`; break; }
    if (!(Number.isFinite(lane.framex) && Math.abs(lane.framex) <= 1)) { lanesValid = false; laneDetail = `framex 越界: ${lane.framex}`; break; }
    if (lane.overRole == null) {
      if (!Number.isFinite(lane.azRelDeg)) { lanesValid = false; laneDetail = `单人镜缺 azRelDeg: ${lane.azRelDeg}`; break; }
    } else if (lane.azRelDeg != null) {
      lanesValid = false; laneDetail = `过肩镜不应声明 azRelDeg（方位由肩位解出）: ${lane.azRelDeg}`; break;
    }
  }
  ok(lanesValid, 'B7: 所有 lane 字段格式合法（subjectRole/overRole/durationFraction/frameH/framex/azRelDeg）', laneDetail);

  // 主从不硬编码：配方里不出现具体角色 id
  const recipeSrc = read('js/combo-recipes/reverse.mjs');
  const hasHardcodedIds = /subject:\s*'[A-Z]'|over:\s*'[A-Z]'/.test(recipeSrc || '');
  ok(!hasHardcodedIds, 'B8: 配方源码不硬编码角色 id（如 subject:"A" / over:"B"）');

  // lane 顺序：1→4
  const laneNums = recipe.lanes.map(l => l.lane).join(',');
  ok(laneNums === '1,2,3,4', 'B9: lane 编号顺序 1→4', laneNums);

  // 景别分布：2 过肩 + 2 特写
  const otsCount = recipe.lanes.filter(l => l.shotType === 'OVER_SHOULDER').length;
  const cuCount = recipe.lanes.filter(l => l.shotType === 'CLOSE_UP').length;
  ok(otsCount === 2 && cuCount === 2, 'B10: 2 条过肩 + 2 条特写', `OTS=${otsCount} CU=${cuCount}`);
}

// ══ C 组 · applyRecipe 向后兼容 ═════════════════════════════════
group('C applyRecipe 向后兼容');
{
  const recipe = await loadRecipe('reverse');
  const args = {
    group: { time: 1.5, duration: 2 },
    leadPos: { id: 'A', x: -3, z: 0 },
    supportPos: { id: 'B', x: 0, z: 0 },
    sourceNodeId: 'n-a1',
  };
  const plan = applyRecipe(recipe, args);
  ok(plan.length === 4, 'C1: applyRecipe 产出 4 条副本计划', String(plan.length));
  ok(plan[0].shotType === 'OVER_SHOULDER' && plan[0].subject === 'A' && plan[0].over === 'B',
    'C2: Lane1=过肩拍 A、过 B 肩', JSON.stringify(plan[0]));
  ok(plan[1].shotType === 'OVER_SHOULDER' && plan[1].subject === 'B' && plan[1].over === 'A',
    'C3: Lane2=过肩拍 B、过 A 肩', JSON.stringify(plan[1]));
  ok(plan[2].shotType === 'CLOSE_UP' && plan[2].subject === 'A' && plan[2].over === null,
    'C4: Lane3=特写 A、无过肩', JSON.stringify(plan[2]));
  ok(plan[3].shotType === 'CLOSE_UP' && plan[3].subject === 'B' && plan[3].over === null,
    'C5: Lane4=特写 B、无过肩', JSON.stringify(plan[3]));

  // 与旧 buildReversePresetPlan 逐位一致
  const oldPlan = buildReversePresetPlan({
    group: { time: 1.5, duration: 2 },
    charA: { id: 'A', x: -3, z: 0 },
    charB: { id: 'B', x: 0, z: 0 },
    sourceNodeId: 'n-a1',
  });
  const same = JSON.stringify(plan) === JSON.stringify(oldPlan);
  ok(same, 'C6: applyRecipe 输出与 buildReversePresetPlan 逐位一致（向后兼容）');
}

// ══ D 组 · 导出与已知配方列表 ═════════════════════════════════
group('D 导出与已知配方');
{
  ok(Array.isArray(KNOWN_RECIPE_IDS) && KNOWN_RECIPE_IDS.includes('reverse'),
    'D1: KNOWN_RECIPE_IDS 含 "reverse"', JSON.stringify(KNOWN_RECIPE_IDS));
  ok(typeof loadRecipe === 'function', 'D2: loadRecipe 导出为函数');
  ok(typeof applyRecipe === 'function', 'D3: applyRecipe 导出为函数');
}

// ── 输出 ──────────────────────────────────────────────────────────
for (const l of lines) console.log(l);
console.log('');
console.log(`P-combo-recipes：${pass} / ${pass + fail}` + (fail ? `　红 ${fail} 条` : '　全绿'));
process.exit(fail ? 1 : 0);
