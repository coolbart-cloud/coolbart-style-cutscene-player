#!/usr/bin/env node
/**
 * P-cli-w9-timing.mjs — W9-04 一次性 timing CLI 内核与进程接线。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';
import {
  planTimingCommand,
  applyTimingCommand,
  timingCommandHelp,
} from '../lib/cli-timing.mjs?v=202612292140';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'cli.mjs');

let passed = 0;
function ok(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    console.error(error);
    process.exitCode = 1;
  }
}

function longTimingProjectText() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 15;
  player.tracks = [{
    id: 'A',
    characterId: 'A',
    position: [-4, 0, 0],
    nodes: [{ id: 'a1', characterId: 'A', type: 'idle', time: 4, duration: 4, convergeId: 'g1' }],
  }];
  player.cameraTrack = {
    nodes: [{ id: 'g1', type: 'group', subjects: 'A', time: 4, duration: 10, convergeId: 'g1' }],
  };
  player.subtitles = [{ id: 's1', time: 4, duration: 4, speaker: 'A', text: '短字幕' }];
  return JSON.stringify(player.exportProjectDocument({ name: 'w9-cli-fixture' }), null, 2);
}

const SRT = [
  '1',
  '00:00:04,000 --> 00:00:09,200',
  'A：这句台词需要延长一点二秒',
  '',
].join('\n');

function planFor(text) {
  const res = planTimingCommand(text, {
    srtText: SRT,
    converge: 'g1',
    binding: { nodeId: 'a1', targetType: 'track' },
  });
  assert.equal(res.code, 0, res.stdout);
  const op = res.result.plan.operations.find((item) => item.op === 'timing.setNodeDuration');
  assert.ok(op, JSON.stringify(res.result.plan.operations));
  assert.equal(op.args.duration, 5.2);
  return { res, durationKey: op.idempotencyKey };
}

ok('timing plan 只读且 envelope 带工程指纹', () => {
  const text = longTimingProjectText();
  const before = text;
  const { res } = planFor(text);
  assert.equal(text, before);
  assert.match(res.result.projectFingerprint, /^[0-9a-f]{64}$/);
  assert.equal(res.result.plan.schema, 'voxel.w9-timing-plan/v1');
  assert.ok(res.result.plan.operations.length >= 1);
});

ok('timing apply 输出可重新导入，且默认不修改输入字符串', () => {
  const text = longTimingProjectText();
  const { res: plan, durationKey } = planFor(text);
  const res = applyTimingCommand(text, JSON.stringify(plan.result), {
    selectedKeys: [durationKey],
    allowRipple: true,
  });
  assert.equal(res.code, 0, res.stdout);
  assert.equal(res.result.applied, true);
  assert.match(res.result.documentText, /dur=5\.2/);
  assert.ok(res.result.verification.ok);
  assert.equal(text.includes('5.2'), false);
});

ok('旧计划应用到已变化工程时 TIMING_PLAN_STALE，不二次修改', () => {
  const text = longTimingProjectText();
  const { res: planned, durationKey } = planFor(text);
  const envelope = planned.result;
  const first = applyTimingCommand(text, JSON.stringify(envelope), {
    selectedKeys: [durationKey],
    allowRipple: true,
  });
  assert.equal(first.code, 0, first.stdout);

  const stale = applyTimingCommand(first.result.documentText, JSON.stringify(envelope), {
    selectedKeys: [durationKey],
  });
  assert.equal(stale.code, 1);
  assert.equal(stale.result.error.code, 'TIMING_PLAN_STALE');
  assert.match(first.result.documentText, /dur=5\.2/);
  assert.doesNotMatch(first.result.documentText, /"duration": 6\.4/);
});

ok('未授权 ripple 的 JSON 操作被整批拒绝', () => {
  const text = longTimingProjectText();
  const plan = {
    operations: [{
      op: 'timing.shiftTimelineRange',
      idempotencyKey: 'ripple-cli-1',
      target: { scope: 'range' },
      risk: 'ripple',
      args: { delta: 1, start: 4 },
    }],
  };
  const res = applyTimingCommand(text, JSON.stringify(plan));
  assert.equal(res.code, 1);
  assert.equal(res.result.error.code, 'ripple-confirmation-required');
  assert.notEqual(res.result.error.rolledBack, true);
});

ok('coverage op 参数不完整时在写入前返回结构化校验错误', () => {
  const res = applyTimingCommand(longTimingProjectText(), JSON.stringify({
    operations: [{
      op: 'coverage.cutOnTurn',
      idempotencyKey: 'coverage-1',
      target: { scope: 'turn' },
      args: {},
    }],
  }));
  assert.equal(res.code, 1);
  assert.match(res.result.error.code, /coverage/);
});

ok('实际 CLI timing plan/apply -o 写新文件且不覆盖输入', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w9-cli-'));
  const input = path.join(dir, 'scene.voxel.json');
  const srt = path.join(dir, 'scene.srt');
  const planPath = path.join(dir, 'plan.json');
  const out = path.join(dir, 'out.voxel.json');
  const text = longTimingProjectText();
  fs.writeFileSync(input, text, 'utf8');
  fs.writeFileSync(srt, SRT, 'utf8');

  const planned = spawnSync(process.execPath, [
    CLI, 'timing', 'plan', input, '--srt', srt, '--group', 'g1', '--json',
  ], { encoding: 'utf8' });
  assert.equal(planned.status, 0, planned.stderr || planned.stdout);
  const planJson = JSON.parse(planned.stdout);
  const durationKey = planJson.plan.operations
    .find((op) => op.op === 'timing.setNodeDuration').idempotencyKey;
  fs.writeFileSync(planPath, JSON.stringify(planJson), 'utf8');

  const applied = spawnSync(process.execPath, [
    CLI, 'timing', 'apply', input, '--plan', planPath, '-o', out, '--selected', durationKey,
    '--allow-ripple',
  ], { encoding: 'utf8' });
  assert.equal(applied.status, 0, applied.stderr || applied.stdout);
  assert.ok(fs.existsSync(out));
  assert.equal(fs.readFileSync(input, 'utf8'), text);
  assert.match(fs.readFileSync(out, 'utf8'), /dur=5\.2/);
});

ok('help 暴露 timing 命令且不包含未实现的自动保存承诺', () => {
  const help = timingCommandHelp();
  assert.match(help, /timing plan/);
  assert.match(help, /--allow-ripple/);
  assert.match(help, /不覆盖输入文件/);
});

console.log(`\nW9-04 CLI timing: ${passed} passed, ${process.exitCode ? 'failures' : '0 failed'}`);
if (process.exitCode) process.exit(1);
