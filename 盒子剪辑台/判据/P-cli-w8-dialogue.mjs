#!/usr/bin/env node
/**
 * P-cli-w8-dialogue.mjs — W8CLI-03 对白镜头规划只读 CLI。
 *
 * 覆盖：稳定 planId/fingerprint、汇流组窗口、显式时间窗、说话人映射告警、
 * 多根组歧义、配方 lane 容量策略、真实 CLI 子进程和输入只读。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { planDialogueCommand } from '../lib/cli-dialogue.mjs?v=202612292140';
import { createTimelineHostFromDocument } from '../lib/timeline-project-host.mjs?v=202612292140';
import { serializeProjectDocument, parseProjectDocument } from '../js/interchange/project-document.mjs?v=202612292140';
import { resolveProjectDialogueInput } from '../js/w8-page-adapter.mjs?v=202612292140';
import { buildDialogueShotPlan } from '../js/dialogue-shot-plan.mjs?v=202612292140';
import { projectTimeline, resolveGroupWindow } from '../js/interchange/timeline-projection.mjs?v=202612292140';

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

function approx(a, b) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-6;
}

const GROUP_MACRO = [
  '[场景]',
  'type=plains duration=10',
  '',
  '[镜头]',
  '4: converge group=A,B dur=4 convergeId=g1',
  '4: cut shot=OTS_CLOSE dur=1 convergeId=g1',
  '5: cut shot=OTS_CLOSE dur=1 convergeId=g1',
  '6: cut shot=OTS_CLOSE dur=1 convergeId=g1',
  '7: cut shot=OTS_CLOSE dur=1 convergeId=g1',
  '',
  '[字幕]',
  '4: A "第一句" dur=1',
  '5: B "第二句" dur=1',
  '6: X "未映射角色" dur=1',
  '',
].join('\n');

const NO_GROUP_MACRO = [
  '[场景]',
  'type=plains duration=5',
  '',
  '[字幕]',
  '1: A "无组对白" dur=1',
  '2: B "第二句" dur=1',
  '',
].join('\n');

const MULTI_GROUP_MACRO = [
  '[场景]',
  'type=plains duration=10',
  '',
  '[镜头]',
  '1: converge group=A,B dur=2 convergeId=root-a',
  '4: converge group=B,C dur=2 convergeId=root-b',
  '',
  '[字幕]',
  '1: A "第一组" dur=1',
  '4: B "第二组" dur=1',
  '',
].join('\n');

function projectText(macroText, speakerMaps = {
  global: { A: 'lead', B: 'support' },
  byConvergence: {},
}) {
  return JSON.stringify(serializeProjectDocument({ macroText, state: { speakerMaps } }));
}

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
  });
}

process.stdout.write('A 组 汇流组窗口、cue 选择与页面适配器同源\n');
{
  const text = projectText(GROUP_MACRO);
  const res = await planDialogueCommand(text, { converge: 'g1' });
  ok(res.code === 0, 'dialogue plan 返回 0', res.stdout);
  const data = res.result;

  ok(data.schema === 'voxel.cli-dialogue-plan/v1', '使用 CLI 对白计划 schema');
  ok(/^dialogue-plan:[0-9a-f]{16}$/.test(data.planId), '生成稳定 planId');
  ok(/^[0-9a-f]{64}$/.test(data.inputFingerprint), '生成 64 位输入指纹');
  ok(approx(data.window.start, 4) && approx(data.window.end, 8), '从汇流组解析 4-8 秒窗口');
  ok(data.cueSelection.total === 3 && data.cueSelection.inWindow === 3, '3 条字幕全部入窗');
  ok(data.sequence.dialogueShotCount === 3, '生成 3 个对白镜');
  ok(JSON.stringify(data.sequence.shots.map((s) => s.speakerRole)) === JSON.stringify(['lead', 'support', null]), 'speakerMap 映射 lead/support，未映射保持 null');
  ok(data.unmappedSpeakers.some((item) => item.speaker === 'X'), '汇总未映射说话人 X');
  ok(data.sequence.usedCueIds.length === 3, '每个 cue 都能在镜头 sourceCueIds 中回溯');
  ok(data.sequence.roundCount === 1, '无循环模板时轮次为 1');

  const again = await planDialogueCommand(text, { converge: 'g1' });
  ok(again.result.planId === data.planId, '相同输入重复生成相同 planId');
  ok(again.result.inputFingerprint === data.inputFingerprint, '相同输入重复生成相同 fingerprint');

  const doc = parseProjectDocument(text);
  const timeline = createTimelineHostFromDocument(doc);
  const projection = projectTimeline(timeline.macro, { tailDuration: timeline.host.tailDuration });
  const group = resolveGroupWindow('g1', projection);
  const dialogueInput = resolveProjectDialogueInput({
    player: { subtitles: timeline.host.subtitles, w8SpeakerMaps: timeline.speakerMaps },
    includeProjectCues: true,
  });
  const pagePlan = buildDialogueShotPlan(
    { cues: dialogueInput.cues },
    { convergeId: 'g1', groupWindow: group, speakerMap: timeline.speakerMaps }
  );
  const pageCueIds = pagePlan.shots.flatMap((shot) => shot.sourceCueIds || []);
  ok(approx(group.start, data.window.start) && approx(group.end, data.window.end), 'CLI 与页面投影得到同一组窗口');
  ok(JSON.stringify(data.sequence.usedCueIds) === JSON.stringify(Array.from(new Set(pageCueIds))), 'CLI 与 resolveProjectDialogueInput 消费同一批 cue 身份');
  ok(data.shotPlan.warnings.map((w) => w.code).includes('unmapped-speaker'), 'CLI 保留页面规划器警告码');
}

process.stdout.write('B 组 无汇流组时显式时间窗\n');
{
  const res = await planDialogueCommand(projectText(NO_GROUP_MACRO), { start: 0, end: 3 });
  ok(res.code === 0, '显式 --start/--end 可在无组工程中规划', res.stdout);
  ok(res.result.window.source === 'cli-range', '窗口来源标记为 cli-range');
  ok(res.result.cueSelection.inWindow === 2, '两条字幕均在显式窗口内');
  ok(res.result.sequence.dialogueShotCount === 2, '生成两个对白镜');

  const bad = await planDialogueCommand(projectText(NO_GROUP_MACRO), { start: 3, end: 1 });
  ok(bad.code === 2 && bad.result.error.code === 'INVALID_TIME_RANGE', '非法时间窗返回退出码 2');

  const missing = await planDialogueCommand(projectText(NO_GROUP_MACRO), {});
  ok(missing.code === 1 && missing.result.error.code === 'GROUP_WINDOW_REQUIRED', '无组且无显式窗口时不猜测');
}

process.stdout.write('C 组 多汇流根组歧义与显式消除\n');
{
  const ambiguous = await planDialogueCommand(projectText(MULTI_GROUP_MACRO), {});
  ok(ambiguous.code === 2, '多个根组未指定 converge 时退出码 2');
  ok(ambiguous.result.error.code === 'AMBIGUOUS_CONVERGE', '返回 AMBIGUOUS_CONVERGE');
  ok(ambiguous.result.error.candidates.length === 2, '列出两个候选根组');

  const explicit = await planDialogueCommand(projectText(MULTI_GROUP_MACRO), { converge: 'root-a' });
  ok(explicit.code === 0, '显式 root id 消除歧义', explicit.stdout);
  ok(explicit.result.window.start === 1 && explicit.result.window.end === 3, '使用 root-a 窗口');

  const missing = await planDialogueCommand(projectText(MULTI_GROUP_MACRO), { converge: 'nope' });
  ok(missing.code === 1 && missing.result.error.code === 'SCOPE_NOT_FOUND', '不存在的 converge 返回 SCOPE_NOT_FOUND');
}

process.stdout.write('D 组 配方 lane 容量与循环轮次\n');
{
  const manyLines = [
    '[场景]',
    'type=plains duration=10',
    '',
    '[镜头]',
    '4: converge group=A,B dur=4 convergeId=g6',
    '',
    '[字幕]',
  ];
  for (let i = 0; i < 10; i += 1) {
    const t = 4 + i * 0.36;
    manyLines.push(`${t.toFixed(2)}: ${i % 2 ? 'B' : 'A'} "第${i + 1}句" dur=0.3`);
  }
  const macro = manyLines.join('\n');
  const text = projectText(macro);

  const blocked = await planDialogueCommand(text, { converge: 'g6', recipe: 'reverse_close' });
  ok(blocked.code === 1, '超过配方 4 lane 且默认 error 策略时不伪装成功');
  ok(blocked.result.error.code === 'unsupported-shot-count', '透传 unsupported-shot-count');
  ok(blocked.result.shotPlan.required >= 10, '失败结果保留所需镜头数和完整 shotPlan');

  const cycled = await planDialogueCommand(text, {
    converge: 'g6',
    recipe: 'reverse_close',
    capacityPolicy: 'cycle',
  });
  ok(cycled.code === 0, '显式 cycle 策略允许生成计划', cycled.stdout);
  ok(cycled.result.recipe.laneCount === 4, '读取 reverse_close 的 4 条 lane');
  ok(cycled.result.sequence.roundCount >= 2, '超过一轮 lane 时报告多轮');
  ok(cycled.result.sequence.shots.slice(0, 4).every((s, i) => s.laneHint === i && s.templateCycle === 0), '首轮 lane/cycle 编号正确');

  const badPolicy = await planDialogueCommand(text, { converge: 'g6', capacityPolicy: 'cycle' });
  ok(badPolicy.code === 2 && badPolicy.result.error.code === 'CAPACITY_POLICY_REQUIRES_RECIPE', '容量策略不能脱离配方');
}

process.stdout.write('E 组 真实 CLI 接线与只读性\n');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w8-cli-dialogue-'));
try {
  const projectPath = path.join(dir, 'dialogue.voxel.json');
  const original = projectText(GROUP_MACRO);
  fs.writeFileSync(projectPath, original, 'utf8');

  const run = runCli(['dialogue', 'plan', projectPath, '--converge', 'g1', '--json']);
  ok(run.status === 0, 'CLI dialogue plan 退出码 0', run.stderr);
  const parsed = JSON.parse(run.stdout);
  ok(parsed.ok === true && parsed.command === 'dialogue.plan', 'CLI 输出统一命令 envelope');
  ok(parsed.sequence.dialogueShotCount === 3, 'CLI 输出 3 个对白镜');
  ok(fs.readFileSync(projectPath, 'utf8') === original, '只读命令不修改工程文件');

  const explicitRun = runCli([
    'dialogue', 'plan', projectPath,
    '--start', '4', '--end', '8', '--json',
  ]);
  ok(explicitRun.status === 0, 'CLI 显式时间窗退出码 0', explicitRun.stderr);

  const badRun = runCli(['dialogue', 'plan', projectPath, '--converge', 'missing', '--json']);
  ok(badRun.status === 1, '未知 converge CLI 退出码 1');
  const badJson = JSON.parse(badRun.stdout);
  ok(badJson.ok === false && badJson.error.code === 'SCOPE_NOT_FOUND', 'CLI 返回结构化错误');

  const noFile = runCli(['dialogue', 'plan', path.join(dir, 'missing.json'), '--json']);
  ok(noFile.status === 1, '缺失工程文件退出码 1');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

process.stdout.write(`\n结果：${pass} 通过 / ${fail} 失败\n`);
if (fail) {
  process.stdout.write(`失败项：\n${failures.map((item) => ` - ${item}`).join('\n')}\n`);
  process.exit(1);
}
