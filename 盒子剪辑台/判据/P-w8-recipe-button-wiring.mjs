#!/usr/bin/env node
/**
 * P-w8-recipe-button-wiring.mjs — W8-9a1 配方大按钮路由与 HTML 接线静态证据。
 *
 * 真实点击/确认框/浏览器撤销属于 W8-9c；本判据先保证：
 * - 序列/双侧未实现组合事务时显式 legacy，不冒充 W8；
 * - blocked 不生成；
 * - ripple 取消不生成；
 * - direct/transaction 路由把页面生成闭包和 targetKey 传给编排层；
 * - cut-player.html 确实导入并调用控制器，而不是只留未使用模块。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const controllerMod = await import(pathToFileURL(path.join(ROOT, 'js/w8-recipe-button-controller.mjs')).href);

const { resolveRecipeButtonRoute, executeW8RecipeRoute } = controllerMod;

let green = 0;
let red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) { green++; console.log('  ok  ' + label); }
  else {
    red++;
    fails.push(label + (detail ? ` — ${detail}` : ''));
    console.log('  ✗ ' + label + (detail ? ` — ${detail}` : ''));
  }
}

const reportBase = {
  schema: 'voxel.schedule-report/v1',
  convergeId: 'g1',
  cutTime: 1,
  endTime: 5,
  status: 'ready',
  code: 'ready',
  ripple: { delta: 0, closure: {} },
  moverId: 'A',
  walkPlan: { ok: true, moverId: 'A', duration: 2, startTime: 0, arrival: 1 },
};

console.log('A 组 路由裁决');
{
  const sequenceRoute = resolveRecipeButtonRoute({ recipe: { kind: 'sequence' }, wantsTightOts: true });
  ok(sequenceRoute.route === 'html-sequence-batch' && sequenceRoute.w8Transactional === true,
    'A1 sequence 路由声明为 HTML 批次 mutation 编排', JSON.stringify(sequenceRoute));
  ok(resolveRecipeButtonRoute({ recipe: { id: 'plain' }, wantsTightOts: false }).route === 'legacy-standard',
    'A2 非走位配方不被 W8 调度强行接管');
  ok(resolveRecipeButtonRoute({
    recipe: { id: 'dual' }, wantsTightOts: true, singleMoverSupported: false,
    classification: { primaryCode: 'unsupported-multi-mover' },
  }).route === 'legacy-composite', 'A3 双侧配方显式组合事务缺口');
  ok(resolveRecipeButtonRoute({
    recipe: { id: 'single' }, wantsTightOts: true, singleMoverSupported: true,
    classification: { primaryCode: 'blocked', reportCode: 'seated-anchored' },
  }).route === 'blocked', 'A4 blocked 不进入生成');
  ok(resolveRecipeButtonRoute({
    recipe: { id: 'single' }, wantsTightOts: true, singleMoverSupported: true,
    classification: { primaryCode: 'need-ripple', rippleDelta: 2 },
  }).route === 'w8-ripple-confirmation', 'A5 ripple 进入确认路由');
  ok(resolveRecipeButtonRoute({
    recipe: { id: 'single' }, wantsTightOts: true, singleMoverSupported: true,
    classification: { primaryCode: 'direct-ready' },
  }).route === 'w8-direct', 'A6 已贴近进入 direct');
  ok(resolveRecipeButtonRoute({
    recipe: { id: 'single' }, wantsTightOts: true, singleMoverSupported: true,
    classification: { primaryCode: 'walk-transaction-ready' },
  }).route === 'w8-transaction', 'A7 需走位进入事务');
}

console.log('B 组 执行器取消/阻断/direct');
{
  let generated = 0;
  const blocked = await executeW8RecipeRoute({
    request: {
      report: { ...reportBase, status: 'blocked', code: 'seated-anchored' },
      classification: { primaryCode: 'blocked', reportCode: 'seated-anchored' },
    },
    recipe: { id: 'single' },
    generateCopies: () => { generated++; },
  });
  ok(!blocked.ok && blocked.code === 'seated-anchored' && generated === 0,
    'B1 blocked 时不调相机生成闭包');

  const cancelled = await executeW8RecipeRoute({
    request: {
      report: { ...reportBase, status: 'need-ripple', ripple: { delta: 2, closure: {} } },
      classification: { primaryCode: 'need-ripple', rippleDelta: 2 },
      targetKey: 'k',
    },
    recipe: { id: 'single' },
    confirmRipple: async () => false,
    generateCopies: () => { generated++; },
  });
  ok(!cancelled.ok && cancelled.code === 'ripple-confirmation-cancelled' && generated === 0,
    'B2 用户取消 ripple 时不生成');

  const direct = await executeW8RecipeRoute({
    request: {
      report: { ...reportBase, walkPlan: null },
      classification: { primaryCode: 'direct-ready' },
      targetKey: 'direct-key',
    },
    recipe: { id: 'single' },
    generateCopies: (t0, duration, win) => {
      generated++;
      return { created: 2, skipped: 1, failed: 0, createdIds: ['c1', 'c2'], t0, duration, win };
    },
  });
  ok(direct.ok && direct.mode === 'direct' && direct.createdIds.length === 2
    && direct.mutation.t0 === 1 && direct.mutation.duration === 4,
    'B3 direct 路由按报告窗口调用生成闭包', JSON.stringify(direct));
}

console.log('C 组 真实事务路由使用 targetKey 与原子 mutation');
{
  const mutationWindows = [];
  const player = {
    applyScheduleTransaction(report, options = {}) {
      options.mutate?.({
        delta: 0,
        cutTime: report.cutTime,
        endTime: report.endTime,
        walkNodeId: 'walk-1',
        targetCutId: options.targetCutId,
        targetKey: options.targetKey,
      });
      return {
        ok: true,
        status: 'committed',
        delta: 0,
        walkMode: 'inserted',
        targetKey: options.targetKey,
        walkNodeId: 'walk-1',
      };
    },
  };
  const tx = await executeW8RecipeRoute({
    player,
    request: {
      report: reportBase,
      classification: { primaryCode: 'walk-transaction-ready' },
      targetCutId: null,
      targetKey: 'stable-recipe-key',
    },
    recipe: { id: 'reverse_close' },
    targetKey: 'stable-recipe-key',
    generateCopies: (t0, duration, win) => {
      mutationWindows.push({ t0, duration, win });
      return { created: 4, skipped: 0, failed: 0, createdIds: ['n1', 'n2', 'n3', 'n4'] };
    },
  });
  ok(tx.ok && tx.mode === 'transaction' && tx.transaction.targetKey === 'stable-recipe-key',
    'C1 事务路由提交并透传稳定键', JSON.stringify(tx).slice(0, 220));
  ok(mutationWindows.length === 1 && mutationWindows[0].win?.targetKey === 'stable-recipe-key',
    'C2 配方生成发生在事务 mutate 窗口内，可随事务整组回滚', JSON.stringify(mutationWindows));
}

console.log('D 组 cut-player.html 真实接线证据');
{
  const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  ok(html.includes("from './js/w8-page-adapter.mjs"), 'D1 HTML 导入 W8 页面适配层');
  ok(html.includes("from './js/w8-recipe-button-controller.mjs"), 'D2 HTML 导入配方按钮控制器');
  ok(html.includes('buildPageScheduleRequest('), 'D3 点击处理器构造页面调度请求');
  ok(html.includes('executeW8RecipeRoute('), 'D4 点击处理器执行 W8 路由');
  ok(html.includes('function generateCopiesAt('), 'D5 新旧路径共用相机生成闭包');
  ok(html.includes('generateCopiesAt(C.time, C.duration)'), 'D6 legacy 路径复用同一相机字段写入逻辑');
  ok(html.includes('applyScheduleBatchTransaction(batchSteps'), 'D7 sequence 多时间窗进入同一批次事务');
  ok(!/for \(const spec of plan\)/.test(html), 'D8 旧内联配方循环已移除，避免与生成闭包双写');
  ok(html.includes('isMoveType: isMovementType'), 'D9 页面适配请求显式传入宿主移动类型判断，避免未定义简写');
  ok(!/^\s*isMoveType,\s*$/m.test(html), 'D10 不存在会在按钮运行时抛 ReferenceError 的 isMoveType 裸简写');
  ok(html.includes('resolveDialogueEntrySchedulePolicy('),
    'D11 HTML 按手动按钮/旧扫描入口解析单双侧策略，而非全局改写 reverse_close');
  ok(html.includes('targetKeys: w8Request.targetKeys'),
    'D12 HTML 把按 mover 隔离的批量稳定键传入事务执行器');
  ok(html.includes("source: 'converge-scan'")
    && html.includes('window.__w8DialogueScanIntent'),
    'D13 旧一键扫描建组入口写入一次性 W8 对话调度意图');
  ok(html.includes("entrySource = 'converge-scan'")
    && html.includes('Math.abs(scanIntent.time - C.time) < 0.4'),
    'D14 配方按钮只消费时间窗与成员匹配的扫描意图，避免陈旧点击误路由');
  ok(html.includes("entrySource !== 'converge-scan'")
    && html.includes('recipe.forceOtsConverge === true'),
    'D15 旧 OTS 兜底规划同样区分扫描双侧入口与手动 reverse_close 单侧语义');
}

console.log('E 组 W8-7b 同窗口多 mover 控制器路由');
{
  const batchRoute = resolveRecipeButtonRoute({
    recipe: { id: 'dual_close' },
    wantsTightOts: true,
    singleMoverSupported: false,
    batchMoverSupported: true,
    classification: { primaryCode: 'walk-transaction-ready' },
  });
  ok(batchRoute.route === 'w8-transaction' && batchRoute.w8Transactional === true,
    'E1 具备批量 walkPlans 时不再回落 legacy-composite', JSON.stringify(batchRoute));

  let txOptions = null;
  const player = {
    applyScheduleTransaction(report, options = {}) {
      txOptions = options;
      options.mutate?.({
        delta: 0,
        cutTime: report.cutTime,
        endTime: report.endTime,
        walkNodeIds: ['walkA', 'walkB'],
        walks: [{ moverId: 'A' }, { moverId: 'B' }],
      });
      return { ok: true, moverIds: ['A', 'B'], walks: [{}, {}], createdIds: ['c1'] };
    },
  };
  const result = await executeW8RecipeRoute({
    player,
    request: {
      report: {
        ...reportBase,
        walkPlans: [
          { moverId: 'A', ok: true, startTime: 0, arrival: 1, duration: 1 },
          { moverId: 'B', ok: true, startTime: 0, arrival: 1, duration: 1 },
        ],
      },
      classification: { primaryCode: 'walk-transaction-ready' },
      targetKey: 'dual-key',
      targetKeys: { A: 'dual-key:A', B: 'dual-key:B' },
    },
    recipe: { id: 'dual_close' },
    generateCopies: () => ({ createdIds: ['c1'] }),
  });
  ok(result.ok && result.mode === 'transaction', 'E2 批量请求进入同一 recipe flow 事务', JSON.stringify(result).slice(0, 240));
  ok(txOptions?.targetKeys?.B === 'dual-key:B', 'E3 控制器把按 mover 隔离的 targetKeys 传入事务');

  const directDual = resolveRecipeButtonRoute({
    recipe: { id: 'reverse_close', forceOtsConverge: true },
    wantsTightOts: true,
    singleMoverSupported: false,
    batchMoverSupported: false,
    classification: { primaryCode: 'direct-ready' },
  });
  ok(directDual.route === 'w8-direct',
    'E4 扫描入口若两人已贴近且无 walkPlans，直接生成不被批量计划缺失误判为 legacy');
}

console.log(`\n${red === 0 ? '全部通过' : '存在失败'}：${green} 绿 / ${red} 红`);
if (red) {
  for (const item of fails) console.error('FAIL:', item);
  process.exit(1);
}
