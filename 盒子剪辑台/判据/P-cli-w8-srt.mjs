#!/usr/bin/env node
/**
 * P-cli-w8-srt.mjs — W8 CLI M2a：SRT 解析/导入计划/说话人映射。
 *
 * 本判据只覆盖只读 plan 与 state.speakerMaps 写盘；字幕宏行导入写回属于下一施工切片。
 * 临时工程/SRT/输出均位于系统 temp。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  parseSrtCommand,
  planSrtCommand,
  listSpeakersCommand,
  mapSpeakerCommand,
  importSrtCommand,
} from '../lib/cli-srt.mjs?v=202612292140';
import { parseMacroLanguage } from '../js/macro-system.js?v=202612292140';
import { serializeProjectDocument, parseProjectDocument } from '../js/interchange/project-document.mjs?v=202612292140';
import { parseSrt } from '../js/interchange/srt-adapter.mjs?v=202612292140';
import {
  planCueImport,
  mergeCuesIntoCaptionList,
} from '../js/w8-cue-importer.mjs?v=202612292140';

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
  '0: cut shot=wide',
  '',
].join('\n');

const MULTI_GROUP_MACRO = [
  MACRO,
  '1: group group=A,B convergeId=root-a',
  '2: group group=B,C convergeId=root-b',
  '',
].join('\n');

const CLEAN_MACRO = [
  '[场景]',
  'type=plains',
  '',
  '[镜头]',
  '0: cut shot=wide',
  '',
].join('\n');

const MACRO_WITH_SUBTITLE = [
  CLEAN_MACRO,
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

function projectText(overrides = {}) {
  return JSON.stringify(serializeProjectDocument({
    macroText: MACRO,
    state: {
      speakerMaps: {
        global: { A: 'lead' },
        byConvergence: { '*': { B: 'support' } },
      },
    },
    ...overrides,
  }));
}

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
  });
}

process.stdout.write('A SRT 解析与特殊正文\n');
{
  const res = parseSrtCommand(SRT);
  const json = JSON.parse(res.stdout);
  ok(res.code === 0, '合法 SRT parse 退出码 0', res.stdout);
  ok(json.cueCount === 3, '解析 3 条 cue');
  ok(json.cues[0].speaker === 'A', '识别已知风格 A 前缀（未确认也保留候选）');
  ok(json.cues[0].text.includes('“你好”'), '中文引号正文不被截断');
  ok(json.cues[1].text.includes('第一行\n第二行'), '多行正文保留换行');
  ok(json.cues[2].speaker === null && json.cues[2].text === '没有说话人的正文', '无前缀字幕不伪造 speaker');
}

process.stdout.write('B 导入计划、作用域与临时映射\n');
{
  const res = planSrtCommand(projectText(), SRT, { scope: '*' });
  const json = JSON.parse(res.stdout);
  ok(res.code === 0, 'plan 退出码 0', res.stdout);
  ok(json.added === 3 && json.updated === 0, '空工程首次计划新增 3 条', JSON.stringify({ a: json.added, u: json.updated }));
  ok(json.operations[0].incoming.speakerId === 'lead', 'global A 映射解析为 lead');
  ok(json.operations[1].incoming.speakerId === 'support', '* 作用域 B 映射解析为 support');
  ok(json.operations[2].incoming.speakerId === null, '空 speaker 不映射为角色');
  ok(json.operations[0].incoming.sourceCueIds[0].startsWith('srt:1:'), 'cue 带稳定 cueId');
  ok(json.scope.writeScope === '*', '显式 * 作用域被保留');

  const mapped = planSrtCommand(projectText(), SRT, {
    scope: '*',
    mappings: [{ speaker: 'C', role: 'extra' }],
  });
  const mappedJson = JSON.parse(mapped.stdout);
  ok(mapped.code === 0, '临时 --map 不阻断计划');
  ok(mappedJson.appliedMappings[0].scope === '*', '临时映射写入指定计划作用域');
  ok(mappedJson.added === 3, '临时映射不修改输入工程，仍为新增计划');
}

process.stdout.write('C 幂等合并内核（写回命令前的直接保证）\n');
{
  const parsed = parseSrt(SRT, { preserveUnknownPrefix: true });
  const speakerMap = {
    global: { A: 'lead' },
    byConvergence: { '*': { B: 'support' } },
  };
  const first = planCueImport([], parsed.cues, { speakerMap, convergeId: '*' });
  ok(first.added === 3, '首次内核计划新增 3 条');

  const merged = mergeCuesIntoCaptionList([], parsed.cues, { speakerMap, convergeId: '*' });
  const second = planCueImport(merged.subtitles, parsed.cues, { speakerMap, convergeId: '*' });
  ok(second.added === 0 && second.updated === 3, '同 cueId 第二次全部更新，不新增');
  ok(merged.subtitles.length === 3, '合并后字幕数组仍为 3 条');
  ok(merged.subtitles.every((item) => Array.isArray(item.sourceCueIds) && item.sourceCueIds.length === 1), '每条字幕保留 sourceCueIds');
}

process.stdout.write('D 多组歧义与 step 作用域拒绝\n');
{
  const multi = JSON.stringify(serializeProjectDocument({ macroText: MULTI_GROUP_MACRO }));
  const ambiguous = planSrtCommand(multi, SRT, {});
  const ambiguousJson = JSON.parse(ambiguous.stdout);
  ok(ambiguous.code === 2, '多个稳定根组且未指定 scope 时退出码 2');
  ok(ambiguousJson.error.code === 'AMBIGUOUS_CONVERGE', '返回 AMBIGUOUS_CONVERGE');
  ok(Array.isArray(ambiguousJson.error.candidates) && ambiguousJson.error.candidates.length === 2, '列出两个候选根组');

  const rootA = planSrtCommand(multi, SRT, { scope: 'root:root-a' });
  const rootAJson = JSON.parse(rootA.stdout);
  ok(rootA.code === 0 && rootAJson.scope.writeScope === 'root-a', '显式 root:<id> 可消除歧义');

  const step = planSrtCommand(multi, SRT, { scope: 'step:seq-1' });
  const stepJson = JSON.parse(step.stdout);
  ok(step.code === 1 && stepJson.error.code === 'UNSUPPORTED_STEP_SCOPE', 'step 作用域未接通时明确拒绝，不静默落到根组');

  const missingRoot = planSrtCommand(multi, SRT, { scope: 'root:nope' });
  ok(missingRoot.code === 1, '不存在的 root id 返回错误');

  const ambiguousMap = mapSpeakerCommand(multi, 'E', 'x');
  ok(ambiguousMap.code === 2 && ambiguousMap.result.error.code === 'AMBIGUOUS_CONVERGE', '写映射同样不能在多根组时猜默认作用域');
}

process.stdout.write('E speaker list / map 与真实 CLI 写盘\n');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w8-cli-srt-'));
try {
  const projectPath = path.join(tmpDir, 'sample.voxel.json');
  const outputPath = path.join(tmpDir, 'mapped.voxel.json');
  const original = projectText();
  fs.writeFileSync(projectPath, original, 'utf8');

  const listRun = runCli(['speaker', 'list', projectPath, '--json']);
  ok(listRun.status === 0, 'speaker list CLI 退出码 0', listRun.stderr);
  const listJson = JSON.parse(listRun.stdout);
  ok(listJson.global.A === 'lead', 'CLI 列出 global 映射');
  ok(listJson.scopes.some((s) => s.scope === '*' && s.mapping.B === 'support'), 'CLI 列出 * 作用域映射');

  const mapRun = runCli([
    'speaker', 'map', projectPath, 'C', 'third',
    '--scope', '*', '-o', outputPath, '--json',
  ]);
  ok(mapRun.status === 0, 'speaker map -o CLI 退出码 0', mapRun.stderr);
  ok(fs.existsSync(outputPath), '输出新工程文件存在');
  ok(fs.readFileSync(projectPath, 'utf8') === original, '未指定 --in-place 时原工程不变');

  const outputDoc = parseProjectDocument(fs.readFileSync(outputPath, 'utf8'));
  ok(outputDoc.state.speakerMaps.byConvergence['*'].C === 'third', '新映射写入输出工程');
  ok(outputDoc.state.speakerMaps.global.A === 'lead', '已有 global 映射保留');
  ok(outputDoc.state.speakerMaps.byConvergence['*'].B === 'support', '已有 * 映射保留');
  ok(outputDoc.macroText === JSON.parse(original).macroText, 'speaker map 不改动 macroText');

  const inPlaceRun = runCli([
    'speaker', 'map', outputPath, 'D', 'fourth',
    '--scope', 'global', '--in-place', '--json',
  ]);
  ok(inPlaceRun.status === 0, '--in-place 映射退出码 0', inPlaceRun.stderr);
  const inPlaceDoc = parseProjectDocument(fs.readFileSync(outputPath, 'utf8'));
  ok(inPlaceDoc.state.speakerMaps.global.D === 'fourth', 'global 作用域可原地写入');

  const missingOutput = runCli(['speaker', 'map', projectPath, 'E', 'x', '--json']);
  ok(missingOutput.status === 2, '未提供 -o 或 --in-place 时拒绝写盘');

  const noOutput = mapSpeakerCommand(original, 'E', 'x', '*');
  ok(noOutput.code === 0 && typeof noOutput.documentText === 'string', '纯函数返回待写工程文本，是否落盘由 CLI 决定');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

process.stdout.write('F SRT import 行级写回、sidecar 与重复导入\n');
{
  const first = importSrtCommand(
    projectText({ macroText: MACRO_WITH_SUBTITLE }),
    SRT,
    { scope: '*' }
  );
  ok(first.code === 0, '首次 import 生成工程文本', first.stdout);
  ok(first.result.added === 3 && first.result.updated === 0, '首次导入新增 3 条');
  ok(typeof first.documentText === 'string', '返回完整工程 JSON 文本');

  const firstDoc = parseProjectDocument(first.documentText);
  const firstMacro = parseMacroLanguage(firstDoc.macroText);
  ok(firstMacro.subtitles.length === 4, '宏字幕段保留旧字幕并追加 3 条');
  ok(firstDoc.macroText.includes('// 导入前注释必须保留'), '字幕段注释逐字保留');
  ok(firstDoc.macroText.includes('[依赖]') && firstDoc.macroText.includes('from=A@1'), '后续依赖段不被重排或删除');
  const firstCueRecords = firstDoc.sidecar.captions.filter((c) => Array.isArray(c.sourceCueIds) && c.sourceCueIds.length);
  ok(firstCueRecords.length === 3, '3 条导入 cue 生成带 sourceCueIds 的 sidecar 记录');
  ok(firstCueRecords.every((c) => c.sourceCueIds[0].startsWith('srt:')), 'sidecar 保存稳定 cueId');
  ok(firstDoc.sidecar.captions.some((c) => c.durationSource === 'explicit'), '旧字幕显式时长来源仍按既有 sidecar 规则保留');
  ok(firstDoc.state.speakerMaps.byConvergence['*'].B === 'support', 'speakerMaps 随导入保留');

  const firstCueText = firstMacro.subtitles.find((s) => s.text.includes('第一行'));
  ok(firstCueText && firstCueText.text.includes('\n第二行'), '多行字幕写回宏后仍保留换行语义');

  const second = importSrtCommand(first.documentText, SRT, { scope: '*' });
  ok(second.code === 0, '重复 import 仍成功', second.stdout);
  ok(second.result.added === 0 && second.result.updated === 3, '同 cueId 第二次全部更新且不新增');
  const secondDoc = parseProjectDocument(second.documentText);
  const secondMacro = parseMacroLanguage(secondDoc.macroText);
  ok(secondMacro.subtitles.length === 4, '重复导入后宏字幕总数仍为 4');
  const secondCueRecords = secondDoc.sidecar.captions.filter((c) => Array.isArray(c.sourceCueIds) && c.sourceCueIds.length);
  ok(secondCueRecords.length === 3, '重复导入后 cue sidecar 记录数仍为 3');
  const cueIds = secondCueRecords.flatMap((c) => c.sourceCueIds || []);
  ok(new Set(cueIds).size === 3, '每条 cue 身份唯一，未产生重复 sourceCueIds');

  const changedSrt = SRT.replace('你好', '你好（修订）');
  const revised = importSrtCommand(first.documentText, changedSrt, { scope: '*' });
  const revisedDoc = parseProjectDocument(revised.documentText);
  const revisedMacro = parseMacroLanguage(revisedDoc.macroText);
  ok(revisedMacro.subtitles.some((s) => s.text.includes('你好（修订）')), '同 cueId 文本修订走更新而不是新增');
  ok(revisedMacro.subtitles.length === 4, '文本修订不增加字幕行数');

  const mappedImport = importSrtCommand(
    projectText({ macroText: MACRO_WITH_SUBTITLE }),
    SRT,
    { scope: '*', mappings: [{ speaker: 'A', role: 'lead_v2' }] }
  );
  const mappedDoc = parseProjectDocument(mappedImport.documentText);
  ok(mappedDoc.state.speakerMaps.byConvergence['*'].A === 'lead_v2', 'import 的临时 --map 写入指定作用域 speakerMaps');
  ok(mappedDoc.sidecar.captions.some((c) => c.speakerId === 'lead_v2'), '映射角色进入 caption speakerId');

  const tailMacro = MACRO.replace('type=plains', 'type=plains\nduration=0.5');
  const rejected = importSrtCommand(projectText({ macroText: tailMacro }), SRT, { scope: '*' });
  ok(rejected.code === 1, '存在超出尾帧的 cue 时拒绝生成导入工程');
  const rejectedJson = JSON.parse(rejected.stdout);
  ok(rejectedJson.error.code === 'CUE_BEYOND_TAIL_DURATION', '返回 CUE_BEYOND_TAIL_DURATION');
}

process.stdout.write('G import CLI 原子写盘\n');
const importDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w8-cli-srt-import-'));
try {
  const projectPath = path.join(importDir, 'sample.voxel.json');
  const outPath = path.join(importDir, 'imported.voxel.json');
  const srtPath = path.join(importDir, 'dialogue.srt');
  const original = projectText({ macroText: MACRO_WITH_SUBTITLE });
  fs.writeFileSync(projectPath, original, 'utf8');
  fs.writeFileSync(srtPath, SRT, 'utf8');

  const run = runCli(['srt', 'import', projectPath, srtPath, '--scope', '*', '-o', outPath, '--json']);
  ok(run.status === 0, 'CLI srt import -o 退出码 0', run.stderr);
  ok(fs.readFileSync(projectPath, 'utf8') === original, '未指定 --in-place 时输入工程不变');
  const outDoc = parseProjectDocument(fs.readFileSync(outPath, 'utf8'));
  ok(!outDoc.macroText.includes('srt:1:'), 'cue 身份不被塞进宏文本，只进入 sidecar');
  ok(parseMacroLanguage(outDoc.macroText).subtitles.length === 4, '输出工程可重新解析且字幕数正确');

  const inPlace = runCli(['srt', 'import', outPath, srtPath, '--scope', '*', '--in-place', '--json']);
  ok(inPlace.status === 0, 'CLI --in-place 重复导入退出码 0', inPlace.stderr);
  const inPlaceDoc = parseProjectDocument(fs.readFileSync(outPath, 'utf8'));
  ok(parseMacroLanguage(inPlaceDoc.macroText).subtitles.length === 4, '原地重复导入不新增字幕');

  const noOutput = runCli(['srt', 'import', projectPath, srtPath, '--scope', '*']);
  ok(noOutput.status === 2, '缺少 -o/--in-place 时不写盘');
} finally {
  fs.rmSync(importDir, { recursive: true, force: true });
}

process.stdout.write(`\n结果：${pass} 通过 / ${fail} 失败\n`);
if (fail) {
  for (const msg of failures) process.stderr.write(`FAIL: ${msg}\n`);
  process.exit(1);
}
