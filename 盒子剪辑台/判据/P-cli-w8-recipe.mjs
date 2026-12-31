#!/usr/bin/env node
/**
 * P-cli-w8-recipe.mjs — W8CLI-05 配方放置服务与 recipe CLI。
 *
 * 覆盖：
 * - placement key 含 root/recipe/step/ripple 前窗口/稳定源/lane/shotIntent；
 * - 新建、重复幂等、手动修改漂移保护；
 * - headless CutPlayer.createCopy + 批次事务 + 导出 sidecar + 重导入；
 * - 真实 CLI -o 写盘且失败不覆盖输入。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  buildCameraPlacementKey,
  planRecipePlacements,
  applyRecipePlacementPlan,
} from '../js/recipe-application-service.mjs?v=202612292140';
import { applyRecipeCommand, planRecipeCommand } from '../lib/cli-recipe.mjs?v=202612292140';
import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';
import { parseProjectDocument } from '../js/interchange/project-document.mjs?v=202612292140';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const CLI = path.join(ROOT, 'cli.mjs');

let pass = 0;
let fail = 0;
const failures = [];

function ok(cond, msg, detail = '') {
  if (cond) {
    pass += 1;
    process.stdout.write(`  ✓ ${msg}\n`);
  } else {
    fail += 1;
    failures.push(msg);
    process.stdout.write(`  ✗ ${msg}${detail ? ` — ${detail}` : ''}\n`);
  }
}

function makeProjectText() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 30;

  const a = player.addTrack('hero', [-4, 15, 0]);
  const b = player.addTrack('hero', [4, 15, 0]);
  const face = player.addNode(a.id, { type: 'face', duration: 4, target: b.id }, 1);
  const react = player.addNode(b.id, { type: 'reaction', duration: 4, target: a.id }, 1);
  face.nodeId = 'faceA';
  react.nodeId = 'reactB';
  face.convergeId = 'g1';
  react.convergeId = 'g1';

  const group = player.addCameraNode({
    type: 'converge',
    group: `${a.id},${b.id}`,
    subjects: `${a.id},${b.id}`,
    convergeId: 'g1',
    duration: 4,
  }, 1);
  group.duration = 4;

  return {
    text: JSON.stringify(player.exportProjectDocument({ name: 'cli-recipe-fixture' })),
    memberIds: [a.id, b.id],
  };
}

function recipeRequest(memberIds, overrides = {}) {
  return {
    schema: 'voxel.cli-recipe-request/v1',
    recipeId: 'reverse_close',
    convergeId: 'g1',
    start: 1,
    end: 5,
    duration: 4,
    windowStartOriginal: 1,
    memberIds,
    leadId: memberIds[0],
    supportId: memberIds[1],
    positions: {
      lead: { x: -4, z: 0 },
      support: { x: 4, z: 0 },
    },
    ...overrides,
  };
}

function fakeHost(nodes = []) {
  let seq = 0;
  return {
    cameraTrack: { nodes },
    createCopy(sourceActionId, lane) {
      const node = {
        id: `cam-new-${++seq}`,
        type: 'cut',
        copyOf: sourceActionId,
        lane,
        time: 1,
        duration: 1,
      };
      nodes.push(node);
      return { ok: true, node };
    },
  };
}

process.stdout.write('A 组 稳定 placement key 与纯放置规划\n');
{
  const key1 = buildCameraPlacementKey({
    rootConvergeId: 'g1',
    recipeId: 'reverse_close',
    recipeStepIndex: 0,
    windowStartOriginal: 1.2,
    sourceActionId: 'faceA',
    lane: 1,
    shotIntent: 'OTS_CLOSE',
  });
  const key2 = buildCameraPlacementKey({
    rootConvergeId: 'g1',
    recipeId: 'reverse_close',
    recipeStepIndex: 0,
    windowStartOriginal: 1.2,
    sourceActionId: 'faceA',
    lane: 1,
    shotIntent: 'OTS_CLOSE',
  });
  const movedWindowKey = buildCameraPlacementKey({
    rootConvergeId: 'g1',
    recipeId: 'reverse_close',
    recipeStepIndex: 0,
    windowStartOriginal: 2.2,
    sourceActionId: 'faceA',
    lane: 1,
    shotIntent: 'OTS_CLOSE',
  });

  ok(!!key1 && key1 === key2, '相同 ripple 前窗口与来源生成稳定 key', key1);
  ok(key1.includes('g1') && key1.includes('reverse_close') && key1.includes('w-1.2')
    && key1.includes('faceA') && key1.includes('lane-1') && key1.includes('OTS_CLOSE'),
  'key 包含工单要求的全部身份维度');
  ok(key1 !== movedWindowKey, '原始窗口变化后 key 不同，允许新窗口放置而非覆盖旧窗口');

  const placement = {
    sourceActionId: 'runtime-face',
    sourceKey: 'faceA',
    lane: 1,
    time: 1,
    duration: 4,
    shotIntent: 'OTS_CLOSE',
    fields: { time: 1, duration: 4, shotType: 'OTS_CLOSE' },
  };
  const plan1 = planRecipePlacements({
    cameraNodes: [],
    placements: [placement],
    rootConvergeId: 'g1',
    recipeId: 'reverse_close',
    windowStartOriginal: 1,
    managedFields: ['time', 'duration', 'shotType'],
  });
  ok(plan1.ok && plan1.summary.create === 1, '无旧节点时规划 create', JSON.stringify(plan1.summary));

  const host = fakeHost();
  const applied1 = applyRecipePlacementPlan(host, plan1);
  ok(applied1.createdIds.length === 1, '通过宿主 createCopy 创建副本');
  const created = host.cameraTrack.nodes[0];
  ok(created.recipePlacementKey === plan1.actions[0].key && created.recipeSourceKey === 'faceA',
    '写入 placement key 与稳定 source key');

  const plan2 = planRecipePlacements({
    cameraNodes: host.cameraTrack.nodes,
    placements: [placement],
    rootConvergeId: 'g1',
    recipeId: 'reverse_close',
    windowStartOriginal: 1,
    managedFields: ['time', 'duration', 'shotType'],
  });
  ok(plan2.summary.noop === 1 || plan2.summary.update === 1, '同一 key 第二次不新增', JSON.stringify(plan2.summary));
  applyRecipePlacementPlan(host, plan2);
  ok(host.cameraTrack.nodes.length === 1, '重复应用不创建第二条副本');

  created.duration = 99;
  const manualPlan = planRecipePlacements({
    cameraNodes: host.cameraTrack.nodes,
    placements: [placement],
    rootConvergeId: 'g1',
    recipeId: 'reverse_close',
    windowStartOriginal: 1,
    managedFields: ['time', 'duration', 'shotType'],
  });
  ok(manualPlan.actions[0].op === 'skip' && manualPlan.actions[0].reason === 'manual-drift',
    '检测到配方指纹外的手动修改后跳过', JSON.stringify(manualPlan.actions[0]));
  const before = created.duration;
  applyRecipePlacementPlan(host, manualPlan);
  ok(created.duration === before, '手动修改值不被自动配方覆盖');
}

process.stdout.write('B 组 headless recipe plan/apply 与 sidecar 往返\n');
const fixture = makeProjectText();
let appliedText = null;
let firstKeys = [];
{
  const req = recipeRequest(fixture.memberIds);
  const plan = await planRecipeCommand(fixture.text, JSON.stringify(req));
  ok(plan.code === 0, 'recipe plan 成功', plan.stdout);
  ok(plan.result.plan.placementPlan.summary.create === 4,
    'reverse_close 四条 lane 均规划创建', JSON.stringify(plan.result.plan.placementPlan.summary));
  ok(plan.result.plan.placementPlan.actions.every((a) => !a.key || a.key.includes('w-1')),
    'placement key 使用原始窗口起点 1');

  const applied = await applyRecipeCommand(fixture.text, JSON.stringify(req));
  ok(applied.code === 0, 'recipe apply 成功', applied.stdout);
  ok(applied.result.applied && applied.result.verified, 'applied/verified=true');
  ok(applied.result.mutation.createdIds.length === 4, '实际创建 4 个相机副本',
    JSON.stringify(applied.result.mutation));
  ok(applied.result.verification.recipePlacementCount >= 4, '重导入后仍读到 placement key');
  appliedText = applied.documentText;
  firstKeys = applied.result.planFingerprint ? [] : [];

  const doc = parseProjectDocument(appliedText);
  const sidecarCameras = doc.sidecar?.cameraNodes || [];
  const recipeRecords = sidecarCameras.filter((item) => item.recipePlacementKey);
  ok(recipeRecords.length === 4, '4 条配方身份进入工程 sidecar', String(recipeRecords.length));
  ok(recipeRecords.every((item) => item.recipeSourceKey && item.windowStartOriginal === 1
    && item.recipeStepIndex === 0 && item.shotIntent),
  'sidecar 保存 sourceKey/原始窗口/步骤/镜头意图');
  ok(doc.macroText.includes('recipe=reverse_close') && doc.macroText.includes('convergeId=g1'),
    '宏真源保留 recipe 与根汇流身份');

  const repeat = await applyRecipeCommand(appliedText, JSON.stringify(req));
  ok(repeat.code === 0, '重复 apply 成功', repeat.stdout);
  ok(repeat.result.changed === false && repeat.result.summary.create === 0,
    '跨导出/重导入后重复应用不新增', JSON.stringify(repeat.result.summary));
  ok(repeat.result.verification.recipePlacementCount >= 4, '第二次导出仍保留全部 key');
}

process.stdout.write('C 组 原始窗口变化不与旧窗口互相覆盖\n');
{
  const shifted = recipeRequest(fixture.memberIds, {
    start: 2,
    end: 6,
    windowStartOriginal: 2,
  });
  const plan = await planRecipeCommand(appliedText, JSON.stringify(shifted));
  ok(plan.code === 0, '新窗口 plan 成功', plan.stdout);
  const creates = plan.result.plan.placementPlan.summary.create;
  ok(creates === 4, '不同原始窗口生成新 placement，而不是更新旧窗口副本', JSON.stringify(plan.result.plan.placementPlan));
}

process.stdout.write('D 组 真实 CLI 写盘\n');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w8-cli-recipe-'));
try {
  const projectPath = path.join(dir, 'recipe.voxel.json');
  const requestPath = path.join(dir, 'request.json');
  const outPath = path.join(dir, 'out.voxel.json');
  fs.writeFileSync(projectPath, fixture.text, 'utf8');
  fs.writeFileSync(requestPath, JSON.stringify(recipeRequest(fixture.memberIds)), 'utf8');

  const run = spawnSync(process.execPath, [
    CLI, 'recipe', 'apply', projectPath, '--request', requestPath, '-o', outPath, '--json',
  ], { cwd: ROOT, encoding: 'utf8', timeout: 30000 });
  ok(run.status === 0, 'CLI recipe apply -o 退出 0', run.stderr || run.stdout);
  ok(fs.existsSync(outPath), '输出工程文件存在');
  const outDoc = parseProjectDocument(fs.readFileSync(outPath, 'utf8'));
  ok((outDoc.sidecar?.cameraNodes || []).some((n) => n.recipePlacementKey), '输出文件含配方 sidecar');
  ok(fs.readFileSync(projectPath, 'utf8') === fixture.text, '未指定 --in-place 时输入文件不变');

  const bad = spawnSync(process.execPath, [
    CLI, 'recipe', 'apply', projectPath, '--request', path.join(dir, 'missing.json'), '-o', outPath,
  ], { cwd: ROOT, encoding: 'utf8', timeout: 30000 });
  ok(bad.status !== 0, '请求文件不存在时非零退出');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

process.stdout.write(`\nP-cli-w8-recipe：${pass} 通过 / ${fail} 失败\n`);
if (fail) {
  for (const message of failures) process.stdout.write(`FAIL: ${message}\n`);
  process.exit(1);
}
