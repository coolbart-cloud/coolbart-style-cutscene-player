#!/usr/bin/env node
/**
 * P-cli-w8-project.mjs — W8 CLI M1：.voxel.json 只读检查命令。
 *
 * 覆盖：
 *   1. 纯函数 inspect/validate 对合法工程、坏 JSON、sidecar 形状错误的结论。
 *   2. 真 CLI 子进程 project inspect / timeline stats / project validate 接线。
 *   3. 只读：命令不得改写输入工程。
 *
 * 不依赖 5010、浏览器或网络；临时文件只写系统 temp。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  inspectProjectText,
  validateProjectText,
} from '../lib/cli-project.mjs?v=202612292140';
import {
  serializeProjectDocument,
  captionFingerprint,
} from '../js/interchange/project-document.mjs?v=202612292140';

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

const MACRO = [
  '[场景]',
  'type=plains',
  '',
  '[镜头]',
  '0: cut shot=wide subject=center',
  '',
  '[字幕]',
  '1: A "你好" dur=1.2',
  '',
].join('\n');

function makeProject(overrides = {}) {
  return serializeProjectDocument({
    macroText: MACRO,
    name: 'CLI M1 夹具',
    state: {
      speakerMaps: {
        global: { A: 'lead' },
        byConvergence: { '*': { B: 'support' } },
      },
    },
    sidecar: {
      schema: 'voxel.project-sidecar/v1',
      version: 1,
      nodes: [],
      cameraNodes: [],
      captions: [{
        id: 'cap-1',
        fingerprint: captionFingerprint({ time: 1, duration: 1.2, speaker: 'A', text: '你好' }),
        time: 1,
        speaker: 'A',
        text: '你好',
        sourceCueIds: ['srt:1:1000:2200'],
        cueIndex: 0,
        durationSource: 'explicit',
      }],
    },
    ...overrides,
  });
}

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
  });
}

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

process.stdout.write('A 纯函数检查\n');
{
  const text = JSON.stringify(makeProject());
  const res = inspectProjectText(text, { json: true });
  const parsed = JSON.parse(res.stdout);

  ok(res.code === 0, '合法工程 inspect 退出码为 0', res.stderr);
  ok(parsed.ok === true, 'JSON 结果 ok=true');
  ok(parsed.project?.name === 'CLI M1 夹具', '返回工程名');
  ok(parsed.macro?.cameraNodes === 1, '统计到 1 个镜头节点', JSON.stringify(parsed.macro));
  ok(parsed.macro?.subtitles === 1, '统计到 1 条字幕', JSON.stringify(parsed.macro));
  ok(parsed.sidecar?.captions === 1, '统计到 1 条 caption sidecar');
  ok(parsed.sidecar?.captionCueLinks === 1, '统计到 sourceCueIds 链接');
  ok(parsed.speakerMaps?.globalSpeakers === 1, '统计到 1 个 global speaker');
  ok(
    parsed.speakerMaps?.scopes.some((s) => s.scope === '*' && s.speakers === 1),
    '统计到默认作用域映射'
  );
  ok(parsed.sidecarMerge?.matchedCaptions === 1, '字幕 sidecar 经指纹匹配 1 条');
  ok(parsed.sidecarMerge?.assignedFields === 3, '回填 3 个字幕扩展字段', JSON.stringify(parsed.sidecarMerge));
  ok(parsed.format?.filmAspect != null, 'format 经工程文档归一化后存在');
}

process.stdout.write('B 错误输入\n');
{
  const badJson = inspectProjectText('{not-json', { json: true });
  const bad = JSON.parse(badJson.stdout);
  ok(badJson.code === 1, '坏 JSON 退出码为 1');
  ok(bad.ok === false && bad.errors[0]?.code === 'project-invalid-json', '返回结构化 JSON 错误码');

  const wrongSchema = inspectProjectText(JSON.stringify({ schema: 'other', macroText: '' }), { json: true });
  const wrong = JSON.parse(wrongSchema.stdout);
  ok(wrongSchema.code === 1, '错误 schema 退出码为 1');
  ok(wrong.errors.some((e) => e.code === 'project-unsupported-schema'), '识别不支持的 schema');

  const badSidecar = validateProjectText(JSON.stringify(makeProject({
    sidecar: { schema: 'voxel.project-sidecar/v1', nodes: 'not-array' },
  })), { json: true });
  const sidecarResult = JSON.parse(badSidecar.stdout);
  ok(badSidecar.code === 1, 'sidecar 形状错误时 validate 退出码为 1');
  ok(
    sidecarResult.errors.some((e) => e.code === 'SIDECAR_FIELD_NOT_ARRAY'),
    '返回 SIDECAR_FIELD_NOT_ARRAY'
  );
}

process.stdout.write('C 旧工程缺省字段与真实夹具\n');
{
  const legacyDoc = serializeProjectDocument({ macroText: MACRO, state: {} });
  delete legacyDoc.sidecar;
  const legacy = inspectProjectText(JSON.stringify(legacyDoc), { json: true });
  const legacyJson = JSON.parse(legacy.stdout);
  ok(legacy.code === 0, 'state={} 旧工程仍可检查');
  ok(legacyJson.speakerMaps?.globalSpeakers === 0, '缺 speakerMaps 时归一化为空映射');
  ok(legacyJson.sidecarMerge === null, '无 sidecar 时不伪造合并结果');

  const fixturePath = path.join(
    ROOT,
    'docs', 'w8-evidence', 'fixtures', 'w8-browser',
    'w8-seq-three-way-202612191413.voxel.json'
  );
  if (fs.existsSync(fixturePath)) {
    const fixtureText = fs.readFileSync(fixturePath, 'utf8');
    const fixtureRun = inspectProjectText(fixtureText, { json: true });
    const fixtureJson = JSON.parse(fixtureRun.stdout);
    ok(fixtureRun.code === 0, '三人序列真实工程 inspect 成功', fixtureRun.stderr);
    ok(
      fixtureJson.sidecarMerge?.matchedCameraNodes === fixtureJson.sidecar?.cameraNodes,
      '真实序列相机 sidecar 全部经 id/指纹匹配',
      JSON.stringify(fixtureJson.sidecarMerge)
    );
    ok(
      (fixtureJson.sidecarMerge?.missingCameraNodeIds || []).length === 0,
      '真实序列无缺失相机 sidecar'
    );
  } else {
    ok(true, '三人序列夹具存在（跳过：当前工作树未找到该证据文件）');
  }
}

process.stdout.write('D 真实 CLI 接线与只读性\n');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w8-cli-project-'));
try {
  const projectPath = path.join(tmpDir, 'sample.voxel.json');
  const originalText = JSON.stringify(makeProject(), null, 2);
  fs.writeFileSync(projectPath, originalText, 'utf8');
  const beforeHash = sha256(fs.readFileSync(projectPath, 'utf8'));

  const inspectRun = runCli(['project', 'inspect', projectPath, '--json']);
  ok(inspectRun.status === 0, 'CLI project inspect 退出码 0', inspectRun.stderr);
  let cliJson;
  try {
    cliJson = JSON.parse(inspectRun.stdout);
  } catch (error) {
    cliJson = null;
    ok(false, 'CLI stdout 是合法 JSON', inspectRun.stdout);
  }
  if (cliJson) {
    ok(cliJson.schema === 'voxel.cli-project-result/v1', 'CLI 返回统一结果 schema');
    ok(cliJson.command === 'project.inspect', '命令名为 project.inspect');
    ok(cliJson.sidecar?.captionCueLinks === 1, 'CLI 输出 cue 链接统计');
    ok(cliJson.sidecarMerge?.matchedCaptions === 1, 'CLI 输出 sidecar 指纹匹配结果');
  }

  const statsRun = runCli(['timeline', 'stats', projectPath, '--json']);
  ok(statsRun.status === 0, 'timeline stats 别名退出码 0', statsRun.stderr);
  const statsJson = JSON.parse(statsRun.stdout);
  ok(statsJson.command === 'timeline.stats', 'timeline stats 保留独立命令名');

  const validateRun = runCli(['project', 'validate', projectPath, '--json']);
  ok(validateRun.status === 0, 'project validate 合法工程退出码 0', validateRun.stderr);
  const validateJson = JSON.parse(validateRun.stdout);
  ok(validateJson.valid === true, 'validate JSON valid=true');

  const badPath = path.join(tmpDir, 'bad.voxel.json');
  fs.writeFileSync(badPath, '{broken', 'utf8');
  const badRun = runCli(['project', 'inspect', badPath, '--json']);
  ok(badRun.status === 1, '坏工程 CLI 退出码 1');
  ok(!/at\s+\S+\s+\(node:internal/.test(badRun.stderr), '可预期错误不打印 Node 内部堆栈');
  const badCliJson = JSON.parse(badRun.stdout);
  ok(badCliJson.errors[0]?.code === 'project-invalid-json', 'CLI 坏 JSON 输出结构化错误');

  const afterHash = sha256(fs.readFileSync(projectPath, 'utf8'));
  ok(beforeHash === afterHash, '检查命令不修改输入工程');

  const missingRun = runCli(['project', 'inspect']);
  ok(missingRun.status === 2, '缺少文件参数退出码 2');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

process.stdout.write(`\n结果：${pass} 通过 / ${fail} 失败\n`);
if (fail) {
  for (const msg of failures) process.stderr.write(`FAIL: ${msg}\n`);
  process.exit(1);
}
