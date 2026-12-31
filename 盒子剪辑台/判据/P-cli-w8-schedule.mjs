#!/usr/bin/env node
/**
 * P-cli-w8-schedule.mjs — W8CLI-04 声明式调度 plan/apply/batch。
 *
 * 事务数学本身由 P-w8-timeline-transaction / P-w8-sequence-batch-transaction 覆盖；
 * 本判据只验证 CLI 边界：JSON 请求、headless CutPlayer 桥接、导出再导入、
 * ripple 确认门、批次失败不写输出和不支持步骤显式拒绝。
 */

import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  planScheduleCommand,
  applyScheduleCommand,
  applyScheduleBatchCommand,
} from '../lib/cli-schedule.mjs?v=202612292140';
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

function makeSchedulePlayer() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 30;
  player.tracks = [
    {
      id: 'A',
      characterId: 'A',
      position: [-4, 0, 0],
      nodes: [
        {
          id: 'faceA', characterId: 'A', type: 'face', time: 1, duration: 4,
          convergeId: 'g1', position: [-4, 0, 0], target: 'B',
        },
        {
          id: 'afterA', characterId: 'A', type: 'wave', time: 8, duration: 1,
          position: [-4, 0, 0],
        },
      ],
    },
    {
      id: 'B',
      characterId: 'B',
      position: [4, 0, 0],
      nodes: [
        {
          id: 'reactB', characterId: 'B', type: 'reaction', time: 1, duration: 4,
          convergeId: 'g1', position: [4, 0, 0],
        },
      ],
    },
    {
      id: 'C',
      characterId: 'C',
      position: [20, 0, 0],
      nodes: [
        { id: 'lateC', characterId: 'C', type: 'wave', time: 20, duration: 1, position: [20, 0, 0] },
      ],
    },
  ];
  player.cameraTrack = {
    nodes: [
      { id: 'grp1', type: 'group', group: 'A,B', subjects: 'A,B', time: 1, duration: 4, convergeId: 'g1' },
      { id: 'camF1', type: 'cut', time: 1, duration: 1, convergeId: 'g1' },
      { id: 'camF2', type: 'cut', time: 2, duration: 1, convergeId: 'g1', copyOf: 'faceA', lane: 1 },
      { id: 'camF3', type: 'cut', time: 3, duration: 1, convergeId: 'g1' },
      { id: 'camF4', type: 'cut', time: 4, duration: 1, convergeId: 'g1' },
    ],
  };
  player.subtitles = [
    { id: 'sub1', time: 1.4, duration: 1, speaker: 'A', text: '第一句' },
    { id: 'sub2', time: 25, duration: 1, speaker: 'C', text: '无关' },
  ];
  player.dependencies = [
    { id: 'dep1', from: 'faceA', to: 'reactB', on: 'onComplete', delay: 0 },
    { id: 'dep2', from: 'reactB', to: 'afterA', on: 'onComplete', delay: 0 },
  ];
  return player;
}

function projectText() {
  return JSON.stringify(makeSchedulePlayer().exportProjectDocument({ name: 'cli-schedule-fixture' }));
}

function request(overrides = {}) {
  return {
    schema: 'voxel.cli-schedule-request/v1',
    convergeId: 'g1',
    moverId: 'A',
    memberIds: ['A', 'B'],
    from: [-4, 0, 0],
    toward: [4, 0, 0],
    targetCutId: 'camF1',
    ...overrides,
  };
}

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
  });
}

const text = projectText();
const hashOf = (value) => crypto.createHash('sha256').update(value).digest('hex');
const originalHash = hashOf(text);

process.stdout.write('A 组 schedule plan 只读报告与指纹\n');
{
  const res = planScheduleCommand(text, JSON.stringify(request()));
  ok(res.code === 0 || res.code === 1, 'plan 命令完成分析（算法 blocked 也属于有效报告）', res.stdout);
  const data = res.result;
  ok(data.phase === 'plan' && data.applied === false && data.verified === false, 'plan 不应用、不验证写回');
  ok(/^[0-9a-f]{64}$/.test(data.inputFingerprint), '返回工程输入指纹');
  ok(/^[0-9a-f]{64}$/.test(data.planFingerprint), '返回计划指纹');
  ok(data.convergeId === 'g1', '回显 convergeId');
  ok(['ready', 'need-ripple'].includes(data.reportStatus), `报告进入可执行状态：${data.reportStatus}`);

  const stale = applyScheduleCommand(text, JSON.stringify(request({ inputFingerprint: 'deadbeef' })), {
    allowRipple: true,
  });
  ok(stale.code === 1 && stale.result.error.code === 'PLAN_STALE', '请求指纹不匹配时拒绝 apply');
}

process.stdout.write('B 组 ripple 确认门与 apply 导出闭环\n');
let appliedText = null;
{
  const gated = applyScheduleCommand(text, JSON.stringify(request()), { allowRipple: false });
  if (gated.result.reportStatus === 'need-ripple') {
    ok(gated.code === 2 && gated.result.error.code === 'RIPPLE_CONFIRMATION_REQUIRED', 'need-ripple 未确认时不应用');
  } else {
    ok(gated.code === 0, '报告无需 ripple 时可直接应用');
  }

  const res = applyScheduleCommand(text, JSON.stringify(request()), { allowRipple: true });
  ok(res.code === 0, 'apply 成功', res.stdout);
  ok(res.result.applied && res.result.verified, 'applied/verified 均为 true');
  ok(typeof res.documentText === 'string', '返回导出的新工程文本');
  ok(!!res.result.walkKey && res.result.walkKey.includes('g1|A|approach'), '回执包含稳定 walkIdemKey', res.result.walkKey);
  ok(res.result.verification.walkCount >= 1, '导出文本重新导入后仍能读到 walk 身份');

  const doc = parseProjectDocument(res.documentText);
  ok(doc.schema === 'voxel.project/v1', '输出仍是合法 .voxel.json 工程');
  ok(doc.macroText.includes('convergeId=g1'), '宏文本保留汇流身份');
  appliedText = res.documentText;

  const repeat = applyScheduleCommand(text, JSON.stringify(request()), { allowRipple: true });
  ok(repeat.code === 0, '同一请求重复 apply 不失败（幂等键复用）', repeat.stdout);
  ok(repeat.result.walkMode === 'replaced-keyed' || repeat.result.walkMode === 'inserted'
    || repeat.result.walkMode === 'replaced-legacy', '重复应用走幂等写入模式', repeat.result.walkMode);
}

process.stdout.write('C 组 batch 中途失败回滚且不产出文件\n');
{
  const batch = {
    schema: 'voxel.schedule-batch-request/v1',
    steps: [
      { stepKey: 'step-ok', kind: 'convergence', request: request(), allowRipple: true },
      {
        stepKey: 'step-missing-group',
        kind: 'convergence',
        request: request({ convergeId: 'missing-group', targetCutId: 'ghost' }),
        allowRipple: true,
      },
    ],
  };
  const res = applyScheduleBatchCommand(text, JSON.stringify(batch), { allowRipple: true });
  ok(res.code === 1, '批次中第二步失败时命令返回 1');
  ok(res.result.status === 'rolled-back', '批次状态为 rolled-back', JSON.stringify(res.result));
  ok(res.result.error.failedStep === 1, '指出失败步骤下标');
  ok(res.result.error.restored === true, '事务内核确认已恢复批次前快照');
  ok(!res.documentText, '失败批次不返回可写工程文本');
}

process.stdout.write('D 组 不支持的声明步骤不伪装执行\n');
{
  const bad = applyScheduleBatchCommand(text, JSON.stringify({
    steps: [
      { stepKey: 'browser-closure', kind: 'dom-click-script', script: 'not-serializable' },
    ],
  }));
  ok(bad.code === 2 && bad.result.error.code === 'UNSUPPORTED_CLI_STEP', '未知闭包步骤返回 UNSUPPORTED_CLI_STEP');
}

process.stdout.write('E 组 真实 CLI 写盘与失败不覆盖\n');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w8-cli-schedule-'));
try {
  const projectPath = path.join(dir, 'schedule.voxel.json');
  const requestPath = path.join(dir, 'request.json');
  const batchPath = path.join(dir, 'batch.json');
  const outPath = path.join(dir, 'out.voxel.json');
  fs.writeFileSync(projectPath, text, 'utf8');
  fs.writeFileSync(requestPath, JSON.stringify(request()), 'utf8');

  const okRun = runCli([
    'schedule', 'apply', projectPath,
    '--request', requestPath,
    '--allow-ripple',
    '-o', outPath,
    '--json',
  ]);
  ok(okRun.status === 0, 'CLI apply 退出码 0', okRun.stderr);
  ok(fs.existsSync(outPath), '输出工程文件存在');
  const outDoc = parseProjectDocument(fs.readFileSync(outPath, 'utf8'));
  ok(outDoc.macroText.length > 0, '输出工程宏文本非空');
  const inputAfter = fs.readFileSync(projectPath, 'utf8');
  ok(hashOf(inputAfter) === originalHash, '未指定 --in-place 时输入文件字节不变');

  const failedOut = path.join(dir, 'failed.voxel.json');
  const failedBatch = {
    steps: [
      { stepKey: 'ok', request: request(), allowRipple: true },
      { stepKey: 'bad', request: request({ convergeId: 'nope', targetCutId: 'ghost' }), allowRipple: true },
    ],
  };
  fs.writeFileSync(batchPath, JSON.stringify(failedBatch), 'utf8');
  const failRun = runCli([
    'schedule', 'batch', projectPath,
    '--steps', batchPath,
    '--allow-ripple',
    '-o', failedOut,
    '--json',
  ]);
  ok(failRun.status === 1, '失败批次 CLI 退出码 1');
  ok(!fs.existsSync(failedOut), '失败批次不创建输出文件');
  const failJson = JSON.parse(failRun.stdout);
  ok(failJson.status === 'rolled-back' && failJson.error.failedStep === 1, 'CLI JSON 含回滚状态和失败步骤');

  const planRun = runCli([
    'schedule', 'plan', projectPath,
    '--request', requestPath,
    '--json',
  ]);
  ok(planRun.status === 0 || planRun.status === 1, 'plan 子进程可运行且不写盘');
  const planJson = JSON.parse(planRun.stdout);
  ok(planJson.phase === 'plan' && planJson.applied === false, 'plan JSON 标记未应用');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

process.stdout.write(`\n结果：${pass} 通过 / ${fail} 失败\n`);
if (fail) {
  process.stdout.write(`失败项：\n${failures.map((item) => ` - ${item}`).join('\n')}\n`);
  process.exit(1);
}
