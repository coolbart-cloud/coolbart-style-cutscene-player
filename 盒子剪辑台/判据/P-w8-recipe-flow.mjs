#!/usr/bin/env node
/**
 * P-w8-recipe-flow.mjs — W8-9a 配方按钮编排：
 * 确认门、阻断不生成、ripple+配方生成同一事务、撤销删除新副本、静态配方直连。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const flowMod = await import(pathToFileURL(path.join(ROOT, 'js/recipe-schedule-flow.mjs')).href);
const playerMod = await import(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href);
const projectionMod = await import(pathToFileURL(path.join(ROOT, 'js/interchange/timeline-projection.mjs')).href);
const scheduleMod = await import(pathToFileURL(path.join(ROOT, 'js/convergence-schedule.mjs')).href);
const fixtureMod = await import(pathToFileURL(path.join(ROOT, 'js/testing-w8-dual-shot.mjs')).href);

const { runScheduledRecipeFlow } = flowMod;
const { CutPlayer } = playerMod;
const { projectTimeline } = projectionMod;
const { buildConvergenceSchedule } = scheduleMod;
const { createDualShotPlayer, dualShotScheduleOptions } = fixtureMod;

let green = 0;
let red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ` — ${detail}` : '')); console.log('  ✗ ' + label + (detail ? ` — ${detail}` : '')); }
}
const approx = (a, b, eps = 1e-3) => Math.abs(Number(a) - b) <= eps;

console.log('A 组 门控：未确认 ripple 与 blocked 都不能生成');
{
  CutPlayer.prototype._init = function () {};
  const { player } = createDualShotPlayer(CutPlayer);
  const report = buildConvergenceSchedule(projectTimeline(player), dualShotScheduleOptions());
  let calls = 0;
  const applyRecipe = () => { calls++; return {}; };

  const needConfirm = runScheduledRecipeFlow({
    player, report, recipe: { id: 'reverse_close' }, applyRecipe, allowRipple: false,
  });
  ok(needConfirm.ok === false && needConfirm.code === 'ripple-confirmation-required'
    && needConfirm.affected.cameras === 4 && calls === 0,
    'A1 need-ripple 未确认时不调配方生成', JSON.stringify(needConfirm));

  const blocked = runScheduledRecipeFlow({
    player,
    report: { schema: report.schema, status: 'blocked', code: 'x' },
    recipe: { id: 'r' }, applyRecipe,
  });
  ok(blocked.ok === false && blocked.code === 'schedule-blocked' && calls === 0,
    'A2 blocked 报告不生成、不平移');
}

console.log('B 组 首次生成：先 ripple，再按新窗口生成 F1–F4，撤销整组回滚');
{
  CutPlayer.prototype._init = function () {};
  const { player, ids } = createDualShotPlayer(CutPlayer);
  const report = buildConvergenceSchedule(projectTimeline(player), dualShotScheduleOptions());
  const generated = [];
  const fakeApplyRecipe = (recipe, context) => {
    for (let i = 0; i < 4; i++) {
      const node = {
        id: `new-${recipe.id}-${i}`,
        type: 'cut',
        time: context.group.time + i,
        duration: 1,
        lane: i + 1,
        copyOf: ids.faceA,
        convergeId: 'g1',
        recipe: recipe.id,
      };
      player.cameraTrack.nodes.push(node);
      generated.push(node);
    }
    return { created: generated.map(n => n.id), groupTime: context.group.time };
  };

  const result = runScheduledRecipeFlow({
    player,
    report,
    recipe: { id: 'reverse_close' },
    recipeContext: { leadPos: [-4, 0, 0], supportPos: [4, 0, 0] },
    applyRecipe: fakeApplyRecipe,
    allowRipple: true,
  });

  ok(result.ok === true && result.mode === 'transaction',
    'B1 组合流程以事务模式提交', JSON.stringify(result).slice(0, 240));
  ok(generated.length === 4 && generated.map(n => n.time).join(',') === '3,4,5,6',
    'B2 新副本直接生成在后移窗口 3,4,5,6', generated.map(n => n.time).join(','));
  const oldCams = ids.cameras.map(id => player.cameraTrack.nodes.find(n => n.id === id));
  ok(oldCams.map(n => n.time).join(',') === '3,4,5,6', 'B3 旧闭包相机同样后移，相对间隔不变');
  ok(result.createdIds.length >= 4, 'B4 编排结果收集到新建节点 id', JSON.stringify(result.createdIds));

  const undo = player.undoScheduleTransaction();
  ok(undo.ok === true, 'B5 组合事务撤销成功');
  const stillGenerated = generated.filter(n => player.cameraTrack.nodes.some(c => c.id === n.id));
  ok(stillGenerated.length === 0, 'B6 撤销快照包含配方新副本，生成节点一并移除');
  const restored = ids.cameras.map(id => player.cameraTrack.nodes.find(n => n.id === id));
  ok(restored.map(n => n.time).join(',') === '1,2,3,4', 'B7 旧相机时间回到 1,2,3,4');
}

console.log('C 组 无走位计划的 ready 静态配方直接生成，不伪造 walk 事务');
{
  const calls = [];
  const player = { applyScheduleTransaction: () => ({ ok: false, code: 'should-not-use-tx' }) };
  const report = {
    schema: 'voxel.schedule-report/v1',
    status: 'ready',
    convergeId: 'g2',
    cutTime: 2,
    endTime: 6,
    ripple: { delta: 0 },
    walkPlan: null,
  };
  const result = runScheduledRecipeFlow({
    player,
    report,
    recipe: { id: 'static_wide' },
    recipeContext: { group: { time: 0, duration: 4 } },
    applyRecipe: (recipe, ctx) => { calls.push(ctx.group); return { ok: true }; },
  });
  ok(result.ok && result.mode === 'direct' && calls.length === 1
    && approx(calls[0].time, 2) && approx(calls[0].duration, 4),
    'C1 静态 ready 报告直接以报告窗口生成', JSON.stringify(result));
}

console.log('D 组 W8-7b 多 mover 报告进入同一事务并透传 walk 句柄');
{
  let txOptions = null;
  let recipeWindow = null;
  const player = {
    applyScheduleTransaction(report, options) {
      txOptions = { report, options };
      options.mutate({
        delta: 0,
        cutTime: report.cutTime,
        endTime: report.endTime,
        walkNodeIds: ['walkA', 'walkB'],
        walks: [
          { moverId: 'A', walkNodeId: 'walkA' },
          { moverId: 'B', walkNodeId: 'walkB' },
        ],
        targetCutId: 'grp1',
        targetKey: 'dual-key',
      });
      return {
        ok: true,
        status: 'committed',
        moverIds: ['A', 'B'],
        walkNodeIds: ['walkA', 'walkB'],
        mutationResult: { createdIds: ['cam1', 'cam2'] },
      };
    },
  };
  const report = {
    schema: 'voxel.schedule-report/v1',
    status: 'ready',
    convergeId: 'g1',
    cutTime: 1,
    endTime: 5,
    ripple: { delta: 0 },
    walkPlans: [
      { moverId: 'A', ok: true, startTime: 0, arrival: 1, duration: 1 },
      { moverId: 'B', ok: true, startTime: 0, arrival: 1, duration: 1 },
    ],
  };
  const result = runScheduledRecipeFlow({
    player,
    report,
    recipe: { id: 'dual_close' },
    targetKey: 'dual-key',
    targetKeys: { A: 'dual-key:A', B: 'dual-key:B' },
    applyRecipe: (recipe, context) => {
      recipeWindow = context.scheduleWindow;
      return { createdIds: ['cam1', 'cam2'] };
    },
  });

  ok(result.ok === true && result.mode === 'transaction', 'D1 多 walkPlans 不被误判为缺少走位计划');
  ok(txOptions?.options?.targetKey === 'dual-key'
    && txOptions.options.targetKeys.A === 'dual-key:A',
    'D2 批量稳定键映射透传到事务层');
  ok(recipeWindow?.walkNodeIds.join(',') === 'walkA,walkB'
    && recipeWindow.walks.length === 2,
    'D3 配方 mutation 窗口包含两个 walk 结果', JSON.stringify(recipeWindow));
}

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) console.log('失败项：\n' + fails.map(x => ' - ' + x).join('\n'));
process.exit(red ? 1 : 0);
