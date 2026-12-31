#!/usr/bin/env node
/**
 * P-w8-ui-project-bridge.mjs — W8UI-01 主页 → 剪辑台完整工程文档桥。
 *
 * Node 侧覆盖消息构造、旧宏协议兼容、format/speakerMaps/caption sidecar 导入和
 * 工程导入清空调度历史。真实主页点击与 iframe ack 由浏览器验收补充，不能用本判据替代。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildCutPlayerImportMessage } from '../js/cut-player-bridge-protocol.mjs?v=202612292140';
import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';
import { importSrtCommand } from '../lib/cli-srt.mjs?v=202612292140';
import { serializeProjectDocument } from '../js/interchange/project-document.mjs?v=202612292140';
import { ScheduleHistory } from '../js/schedule-history.mjs?v=202612292140';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');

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

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

const MACRO = [
  '[场景]',
  'type=plains',
  '',
  '[镜头]',
  '0: cut shot=wide',
  '',
  '[字幕]',
  '0.5: OLD "旧字幕" dur=1',
  '',
].join('\n');

const SRT = [
  '1',
  '00:00:01,000 --> 00:00:02,200',
  'A：“你好”',
  '',
  '2',
  '00:00:03,000 --> 00:00:04,500',
  'B：第二句',
  '',
].join('\n');

process.stdout.write('A 组 主页消息构造兼容旧 text 协议\n');
{
  let threw = null;
  try {
    buildCutPlayerImportMessage({ text: '   ' });
  } catch (error) {
    threw = error;
  }
  ok(threw?.code === 'EMPTY_MACRO', '空宏文本拒绝构造播放消息');

  const { message } = buildCutPlayerImportMessage({
    text: MACRO,
    play: true,
    defaultSkin: 'voxel',
    origin: 'http://127.0.0.1:5010',
  });
  ok(message.type === 'cut-player:import-macro', '消息类型保持不变');
  ok(message.text === MACRO, '旧接收端依赖的 text 字段仍为最终宏文本');
  ok(message.play === true && message.defaultSkin === 'voxel', 'play/defaultSkin 兼容字段保留');
  ok(message.projectDocument?.schema === 'voxel.project/v1', '缺省时生成最小合法工程文档');
  ok(message.projectDocument.macroText === MACRO, '最小工程文档使用同一宏文本');
  ok(Array.isArray(message.projectDocument.sidecar.nodes)
    && message.projectDocument.sidecar.nodes.length === 0, '不伪造调度节点 sidecar');
  ok(Array.isArray(message.projectDocument.sidecar.captions)
    && message.projectDocument.sidecar.captions.length === 0, '不伪造字幕 sidecar');
  ok(message.projectDocument.state && Object.keys(message.projectDocument.state).length === 0,
    '没有主页映射时 state 为空对象');

  const explicit = serializeProjectDocument({
    macroText: '旧宏',
    state: { speakerMaps: { global: { A: 'lead' } } },
    format: { filmAspect: 9 / 16 },
    sidecar: { schema: 'voxel.project-sidecar/v1', version: 1, nodes: [], captions: [] },
  });
  const overridden = buildCutPlayerImportMessage({ text: MACRO, projectDocument: explicit });
  ok(overridden.message.projectDocument.macroText === MACRO,
    '主页最后一步宏管线产物覆盖文档 macroText，避免 text/projectDocument 两份真源不一致');
  ok(overridden.message.projectDocument.state.speakerMaps.global.A === 'lead',
    '显式工程文档的 speakerMaps 保留');
  ok(Math.abs(overridden.message.projectDocument.format.filmAspect - 9 / 16) < 1e-9,
    '显式工程文档的 format 保留');
}

process.stdout.write('B 组 真实 CutPlayer 恢复 speaker/caption/format 并清历史\n');
{
  const importedSrt = importSrtCommand(
    JSON.stringify(serializeProjectDocument({
      macroText: MACRO,
      state: { speakerMaps: { global: { A: 'lead' }, byConvergence: { '*': { B: 'support' } } } },
    })),
    SRT,
    { scope: '*' }
  );
  ok(importedSrt.code === 0, '测试工程通过既有 SRT 导入内核生成', importedSrt.stdout);

  const doc = JSON.parse(importedSrt.documentText);
  doc.format = { ...doc.format, filmAspect: 9 / 16 };

  const { player } = createHeadlessCutPlayer();
  player._scheduleHistory = new ScheduleHistory();
  player._scheduleHistory.commit({
    status: 'committed',
    undo() { return { ok: true }; },
    redo() { return { ok: true }; },
  });
  ok(player.getScheduleHistory().undo === 1, '导入前存在一条调度历史');

  const result = player.importProjectDocument(doc);
  ok(result.ok === true, 'importProjectDocument 返回成功');
  ok(player.w8SpeakerMaps.global.A === 'lead', 'global speakerMap 恢复到播放 host');
  ok(player.w8SpeakerMaps.byConvergence['*'].B === 'support', '作用域 speakerMap 恢复到播放 host');
  ok((player.subtitles || []).some((item) => String(item.text).includes('你好')),
    'SRT 字幕随宏文本恢复');
  ok(player.getProjectFormat().filmAspect < 0.6, 'format 画幅恢复');
  ok(player.getScheduleHistory().undo === 0 && player.getScheduleHistory().redo === 0,
    '工程导入后调度 undo/redo 历史清空');
  ok(Array.isArray(result.sidecarMerge?.missingCaptionFingerprints),
    'sidecar 合并回执包含 caption 指纹诊断数组');
  ok(result.sidecarMerge.matchedCaptions >= 2, '导入的 caption sidecar 被匹配',
    `matched=${result.sidecarMerge.matchedCaptions}`);
}

process.stdout.write('C 组 旧纯宏消息路径仍可用\n');
{
  const { player } = createHeadlessCutPlayer();
  player.importMacroLanguage(MACRO);
  ok((player.cameraTrack?.nodes || []).length >= 1, '旧 importMacroLanguage 路径仍解析镜头');
  ok((player.subtitles || []).length >= 1, '旧路径仍解析字幕');
}

process.stdout.write('D 组 主页与 iframe 接线静态契约\n');
{
  const game = read('js/game.js');
  const html = read('cut-player.html');

  ok(game.includes("from './cut-player-bridge-protocol.mjs"), 'game.js 引入桥协议模块');
  ok(game.includes('buildCutPlayerImportMessage('), 'flush 通过协议构造消息');
  ok(game.includes('_cutPlayerPendingProjectDocument'), '待发送工程文档有独立队列字段');
  ok(game.includes("type: 'cut-player:import-macro'") && game.includes('projectDocument: message.projectDocument'),
    'postMessage 保留旧消息字面类型/text，并新增 projectDocument 字段');

  ok(html.includes('d.projectDocument'), 'iframe 接收端识别 projectDocument');
  ok(html.includes('player.importProjectDocument(d.projectDocument)'),
    '新消息走完整工程导入 API');
  ok(html.includes('player.importMacroLanguage(String(d.text))'),
    '无 projectDocument 时保留旧宏导入分支');
  ok(html.includes('projectImported'), 'ack 包含 projectImported 字段');
  ok(/historyCleared/.test(html), '工程导入回执包含 historyCleared 标记（实际清空由 CutPlayer 导入判据验证）');
  ok(html.includes('missingCaptionFingerprints'), 'ack warnings 覆盖 caption sidecar 失配');
  ok(/projectImported:\s*false/.test(html), '失败/空消息回执也显式返回 projectImported=false');
}

process.stdout.write(`\n${fail ? '✗' : '✓'} P-w8-ui-project-bridge：${pass} 通过 / ${fail} 失败\n`);
if (fail) {
  for (const name of failures) process.stderr.write(`FAIL: ${name}\n`);
  process.exit(1);
}
