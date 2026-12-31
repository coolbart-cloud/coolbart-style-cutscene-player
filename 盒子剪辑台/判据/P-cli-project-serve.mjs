#!/usr/bin/env node
/**
 * P-cli-project-serve.mjs — W8CLI-06 工程长会话 JSON-lines。
 *
 * 覆盖：
 * - 未 open 写方法 NOT_OPEN；
 * - open/status/diff/save/saveAs/close；
 * - 保存失败不改已保存基线，成功后 dirty/changes 清零；
 * - SRT/speaker 结构替换进入同一内存会话；
 * - schedule 批次失败回滚且不推进 dirty；
 * - schedule apply/undo/redo 复用同一 CutPlayer 的 ScheduleHistory；
 * - 连续坏 JSON 阈值；
 * - 真实 `cutcli project serve` stdio 接线。
 *
 * 临时工程位于系统 temp；本判据不访问 5010，也不写仓库基线。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  initProjectSessionState,
  handleProjectMessage,
  PROJECT_SESSION_KIND,
} from '../lib/cli-project-serve.mjs?v=202612292140';
import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';
import { serializeProjectDocument } from '../js/interchange/project-document.mjs?v=202612292140';
import { LIMITS } from '../lib/cli-serve.mjs?v=202612292140';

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

function schedulePlayer() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 30;
  player.tracks = [
    {
      id: 'A',
      characterId: 'A',
      position: [-4, 0, 0],
      nodes: [
        { id: 'faceA', characterId: 'A', type: 'face', time: 1, duration: 4, convergeId: 'g1', position: [-4, 0, 0], target: 'B' },
        { id: 'afterA', characterId: 'A', type: 'wave', time: 8, duration: 1, position: [-4, 0, 0] },
      ],
    },
    {
      id: 'B',
      characterId: 'B',
      position: [4, 0, 0],
      nodes: [
        { id: 'reactB', characterId: 'B', type: 'reaction', time: 1, duration: 4, convergeId: 'g1', position: [4, 0, 0] },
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

function scheduleProjectText() {
  return JSON.stringify(schedulePlayer().exportProjectDocument({ name: 'serve-schedule-fixture' }), null, 2);
}

const MACRO_WITH_SUBTITLE = [
  '[场景]',
  'type=plains',
  '',
  '[镜头]',
  '0: cut shot=wide',
  '',
  '[字幕]',
  '// 导入前注释必须保留',
  '0.5: OLD "旧字幕" dur=1',
  '',
  '[依赖]',
  'from=A@1 to=B@2 on=wave delay=0',
  '',
].join('\n');

const SRT = [
  '1',
  '00:00:01,000 --> 00:00:02,200',
  'A：“你好”',
  '',
  '2',
  '00:00:03,000 --> 00:00:04,500',
  'B：第一行',
  '第二行',
  '',
  '3',
  '00:00:05,000 --> 00:00:06,000',
  '没有说话人的正文',
  '',
].join('\n');

function subtitleProjectText() {
  return JSON.stringify(serializeProjectDocument({
    macroText: MACRO_WITH_SUBTITLE,
    state: { speakerMaps: { global: { A: 'lead' }, byConvergence: { '*': { B: 'support' } } } },
    name: 'serve-srt-fixture',
  }), null, 2);
}

function scheduleRequest(overrides = {}) {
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

let rpcId = 0;
async function call(state, method, params = {}, options = {}) {
  const id = ++rpcId;
  const line = JSON.stringify({ jsonrpc: '2.0', id, method, params });
  const out = await handleProjectMessage(line, state, options);
  return { state: out.state, response: out.response };
}

function io(initialFiles = {}) {
  const files = new Map(Object.entries(initialFiles));
  let failNextWrite = false;
  const writes = [];
  return {
    files,
    writes,
    setFailNextWrite(value = true) { failNextWrite = value; },
    readFile(p) {
      if (!files.has(p)) {
        const e = new Error(`ENOENT: ${p}`);
        e.code = 'ENOENT';
        throw e;
      }
      return files.get(p);
    },
    atomicWrite(p, text) {
      if (failNextWrite) {
        failNextWrite = false;
        const e = new Error('注入磁盘满');
        e.code = 'ENOSPC';
        throw e;
      }
      writes.push({ path: p, text });
      files.set(p, text);
    },
  };
}

process.stdout.write('A 组 未打开、打开与状态隔离\n');
{
  let state = initProjectSessionState();
  ok(state.kind === PROJECT_SESSION_KIND && state.open === false, '初始状态是独立 voxel-project 会话');

  let r = await call(state, 'project.status');
  state = r.state;
  ok(r.response.ok === false && r.response.error.code === 'NOT_OPEN', '未 open 时 status 返回 NOT_OPEN');

  r = await call(state, 'schedule.apply', { request: scheduleRequest() });
  state = r.state;
  ok(r.response.error.code === 'NOT_OPEN', '未 open 时写方法 schedule.apply 返回 NOT_OPEN');

  r = await call(state, 'project.open', {});
  state = r.state;
  ok(r.response.error.code === 'INVALID_PARAMS', '缺少 path 返回 INVALID_PARAMS');

  const badIo = io({});
  r = await call(state, 'project.open', { path: 'missing.voxel.json' }, badIo);
  state = r.state;
  ok(r.response.error.code === 'FILE_NOT_FOUND', '文件不存在返回 FILE_NOT_FOUND');

  const text = scheduleProjectText();
  const sessionIo = io({ 'case.voxel.json': text });
  r = await call(state, 'project.open', { path: 'case.voxel.json' }, sessionIo);
  state = r.state;
  ok(r.response.ok === true, '合法工程可打开', JSON.stringify(r.response.error || {}));
  ok(r.response.result.open === true && r.response.result.dirty === false, '打开后 dirty=false');
  ok(r.response.result.scheduleHistoryDepth?.undo === 0
    && r.response.result.scheduleHistoryDepth?.redo === 0, '新会话调度历史深度为 0');

  r = await call(state, 'project.open', { path: 'case.voxel.json' }, sessionIo);
  state = r.state;
  ok(r.response.error.code === 'ALREADY_OPEN', '重复 open 返回 ALREADY_OPEN');

  r = await call(state, 'timeline.stats');
  state = r.state;
  ok(r.response.ok === true, 'timeline.stats 可在会话内只读执行');

  r = await call(state, 'recipe.list');
  state = r.state;
  ok(r.response.ok === true && Array.isArray(r.response.result.recipes), 'recipe.list 可在会话内执行');

  r = await call(state, 'project.close');
  state = r.state;
  ok(r.response.ok === true && r.response.result.closed === true, 'close 返回 closed');
  ok(state.open === false && state.host === null && state.history === null && state.documentText === null, 'close 释放 host/document/speakerMaps/history');
}

process.stdout.write('B 组 speaker 修改、保存失败原子语义与 saveAs\n');
{
  const text = subtitleProjectText();
  const sessionIo = io({ 'speaker.voxel.json': text });
  let state = initProjectSessionState();
  let r = await call(state, 'project.open', { path: 'speaker.voxel.json' }, sessionIo);
  state = r.state;
  ok(r.response.ok === true, '打开 speaker 工程');

  r = await call(state, 'speaker.list');
  state = r.state;
  ok(r.response.ok === true && r.response.result.global.A === 'lead', 'speaker.list 可读取当前会话映射');

  r = await call(state, 'speaker.map', { speaker: 'C', role: 'lead', scope: 'global' });
  state = r.state;
  ok(r.response.ok === true, 'speaker.map 成功', JSON.stringify(r.response.error || {}));
  ok(state.dirty === true && state.changes === 1, '结构映射后仅内存 dirty，changes=1');
  ok(state.documentText.includes('"C": "lead"'), '新映射进入待保存工程文本');

  const beforeFailed = sessionIo.files.get('speaker.voxel.json');
  sessionIo.setFailNextWrite(true);
  r = await call(state, 'project.save', {}, sessionIo);
  state = r.state;
  ok(r.response.ok === false && r.response.error.code === 'SAVE_FAILED', '原子写失败返回 SAVE_FAILED');
  ok(state.dirty === true && state.changes === 1, '保存失败后内存修改仍保留且 dirty=true');
  ok(sessionIo.files.get('speaker.voxel.json') === beforeFailed, '保存失败不覆盖旧文件基线');

  r = await call(state, 'project.save', {}, sessionIo);
  state = r.state;
  ok(r.response.ok === true && r.response.result.saved === true, '重试保存成功');
  ok(state.dirty === false && state.changes === 0, '保存成功后 dirty/changes 清零');
  ok(sessionIo.writes.length === 1 && sessionIo.files.get('speaker.voxel.json').includes('"C": "lead"'), '成功内容原子写入目标');

  r = await call(state, 'project.saveAs', { path: 'speaker-copy.voxel.json' }, sessionIo);
  state = r.state;
  ok(r.response.ok === true && state.path === 'speaker-copy.voxel.json', 'saveAs 切换当前路径');
  ok(sessionIo.files.has('speaker-copy.voxel.json'), 'saveAs 写入新路径');

  r = await call(state, 'project.close');
  state = r.state;
  ok(r.response.ok === true, '关闭保存后的会话');

  const reopenedIo = io({ 'speaker-copy.voxel.json': sessionIo.files.get('speaker-copy.voxel.json') });
  r = await call(initProjectSessionState(), 'project.open', { path: 'speaker-copy.voxel.json' }, reopenedIo);
  ok(r.response.ok === true && r.response.result.dirty === false, 'saveAs 文件可重新打开且不脏');
}

process.stdout.write('C 组 SRT 导入进入同一工程会话并可保存\n');
{
  const sessionIo = io({ 'srt.voxel.json': subtitleProjectText() });
  let state = initProjectSessionState();
  let r = await call(state, 'project.open', { path: 'srt.voxel.json' }, sessionIo);
  state = r.state;

  r = await call(state, 'srt.plan', { srtText: SRT, scope: '*' });
  state = r.state;
  ok(r.response.ok === true && r.response.result.total === 3, 'srt.plan 返回 3 条 cue', JSON.stringify(r.response.error || {}));
  ok(state.dirty === false, 'srt.plan 不修改会话');

  r = await call(state, 'srt.import', { srtText: SRT, scope: '*' });
  state = r.state;
  ok(r.response.ok === true && r.response.result.added === 3, 'srt.import 在会话内新增 3 条字幕', JSON.stringify(r.response.error || {}));
  ok(state.dirty === true && state.changes === 1, '导入后会话变脏');
  ok(state.documentText.includes('你好'), '待保存文本包含导入字幕');

  r = await call(state, 'project.save', {}, sessionIo);
  state = r.state;
  ok(r.response.ok === true, '导入结果可通过 project.save 落盘');
  const savedDoc = JSON.parse(sessionIo.files.get('srt.voxel.json'));
  ok(Array.isArray(savedDoc.sidecar.captions) && savedDoc.sidecar.captions.length >= 3, '保存文件包含 caption sidecar');
}

process.stdout.write('D 组 批次失败回滚、apply/undo/redo 共用历史\n');
{
  const sessionIo = io({ 'schedule.voxel.json': scheduleProjectText() });
  let state = initProjectSessionState();
  let r = await call(state, 'project.open', { path: 'schedule.voxel.json' }, sessionIo);
  state = r.state;

  const failedBatch = {
    schema: 'voxel.schedule-batch-request/v1',
    steps: [
      { stepKey: 'step-ok', kind: 'convergence', request: scheduleRequest(), allowRipple: true },
      {
        stepKey: 'step-missing',
        kind: 'convergence',
        request: scheduleRequest({ convergeId: 'missing', targetCutId: 'ghost' }),
        allowRipple: true,
      },
    ],
  };
  r = await call(state, 'schedule.batch', { steps: failedBatch.steps, allowRipple: true });
  state = r.state;
  ok(r.response.ok === false, '失败批次返回错误响应');
  ok(r.response.error.data?.commandResult?.status === 'rolled-back', '批次内核状态为 rolled-back', JSON.stringify(r.response.error.data || {}));
  ok(r.response.error.data?.commandResult?.error?.restored === true, '失败批次确认 restored=true');
  ok(state.dirty === false && state.changes === 0, '回滚后会话不推进 dirty/changes');
  ok(state.documentText === state.originalText, '回滚后会话文本仍等于打开基线');

  r = await call(state, 'schedule.apply', { request: scheduleRequest(), allowRipple: true });
  state = r.state;
  ok(r.response.ok === true && r.response.result.applied === true, 'schedule.apply 在长会话中成功', JSON.stringify(r.response.error || {}));
  ok(state.dirty === true && state.changes === 1, 'apply 后会话变脏且 changes=1');
  ok(r.response.result.scheduleHistoryDepth?.undo >= 1, '同一 host 保留至少一条调度历史', JSON.stringify(r.response.result.scheduleHistoryDepth));
  const appliedFingerprint = r.response.result.documentFingerprint;
  const appliedDocumentText = state.documentText;

  r = await call(state, 'schedule.undo');
  state = r.state;
  ok(r.response.ok === true && r.response.result.undone === true, 'schedule.undo 复用 CutPlayer 历史');
  ok(r.response.result.documentFingerprint !== appliedFingerprint, 'undo 后导出文本指纹变化');

  r = await call(state, 'schedule.redo');
  state = r.state;
  ok(r.response.ok === true && r.response.result.redone === true, 'schedule.redo 恢复已撤销事务');
  const appliedDoc = JSON.parse(appliedDocumentText);
  const redoneDoc = JSON.parse(state.documentText);
  ok(redoneDoc.macroText === appliedDoc.macroText, 'redo 后宏文本恢复到 apply 状态');
  ok(JSON.stringify(redoneDoc.sidecar) === JSON.stringify(appliedDoc.sidecar), 'redo 后 sidecar 恢复到 apply 状态');
}

process.stdout.write('E 组 坏 JSON 阈值与未知方法\n');
{
  let state = initProjectSessionState();
  for (let i = 1; i < LIMITS.MAX_BAD_LINES; i += 1) {
    const out = await handleProjectMessage('{bad', state, {});
    state = out.state;
    ok(out.response.error.code === 'BAD_JSON', `第 ${i} 行坏 JSON 返回 BAD_JSON`);
  }
  const finalBad = await handleProjectMessage('{bad', state, {});
  ok(finalBad.exit === true, `连续 ${LIMITS.MAX_BAD_LINES} 行坏 JSON 后要求退出`);

  const opened = await call(initProjectSessionState(), 'project.open', {
    path: 'x.voxel.json',
  }, io({ 'x.voxel.json': scheduleProjectText() }));
  const unknown = await call(opened.state, 'no.such.method');
  ok(unknown.response.error.code === 'METHOD_NOT_FOUND', '未知方法返回 METHOD_NOT_FOUND');
}

process.stdout.write('F 组 真实 CLI stdio 接线\n');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w8-project-serve-'));
  const projectPath = path.join(dir, 'serve.voxel.json');
  fs.writeFileSync(projectPath, scheduleProjectText(), 'utf8');
  const lines = [
    { id: 1, method: 'ping' },
    { id: 2, method: 'project.open', params: { path: projectPath } },
    { id: 3, method: 'project.status' },
    { id: 4, method: 'project.close' },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n';

  const run = spawnSync(process.execPath, [CLI, 'project', 'serve'], {
    input: lines,
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
  });
  ok(run.status === 0, 'project serve stdin EOF 后退出码 0', run.stderr);
  const responses = run.stdout.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  ok(responses.length === 4, `stdout 恰好 4 个 JSON 响应（实际 ${responses.length}）`);
  ok(responses[0].result.pong === true, 'CLI ping 响应');
  ok(responses[1].result.open === true, 'CLI project.open 响应');
  ok(responses[2].result.path === projectPath, 'CLI status 回显路径');
  ok(responses[3].result.closed === true, 'CLI close 响应');
  ok(!run.stdout.includes('[cli]'), '人类启动日志走 stderr，不污染 stdout JSON');
}

process.stdout.write(`\n${fail ? '✗' : '✓'} P-cli-project-serve：${pass} 通过 / ${fail} 失败\n`);
if (fail) {
  for (const name of failures) process.stderr.write(`FAIL: ${name}\n`);
  process.exit(1);
}
