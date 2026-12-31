#!/usr/bin/env node
/**
 * P-w8-ui-srt-mapping.mjs — W8UI-03 非阻塞 SRT 映射确认条。
 *
 * Node 层覆盖浏览器/CLI 共享作用域解析与 HTML 接线；真实 setInputFiles、下拉切换、
 * 点击确认和重复导入由浏览器验收补充。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  listSpeakerScopeCandidates,
  listSpeakerScopeOptions,
  resolveSpeakerScope,
  resolveInitialUiSpeakerScope,
  speakerMappingAtScope,
} from '../js/w8-speaker-scope.mjs?v=202612292140';
import { resolveSpeakerScope as cliResolveSpeakerScope } from '../lib/cli-srt.mjs?v=202612292140';
import { normalizeSpeakerMap, rememberSpeakerMapping } from '../js/w8-cue-importer.mjs?v=202612292140';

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

function hostWithRoots() {
  return {
    cameraTrack: {
      nodes: [
        { id: 'g1', type: 'group', convergeId: 'root-a', time: 1, duration: 2, group: ['A', 'B'] },
        { id: 'g2', type: 'converge', convergeId: 'root-b', time: 5, duration: 2, subjects: ['A', 'C'] },
        { id: 'cam', type: 'cut', copyOf: 'a1', time: 1.2, duration: 1 },
      ],
    },
  };
}

process.stdout.write('A 组 共享作用域解析\n');
{
  const host = hostWithRoots();
  const candidates = listSpeakerScopeCandidates(host);
  ok(candidates.length === 2, '只把 group/converge 相机节点列为根候选');
  ok(candidates[0].start === 1 && candidates[0].end === 3, '候选带时间窗');
  ok(Array.isArray(candidates[0].members), '候选带成员信息');

  const options = listSpeakerScopeOptions(host);
  ok(options[0].value === 'global' && options[1].value === '*', 'UI 选项固定以全局和默认组开头');
  ok(options.some((item) => item.value === 'root:root-a'), 'UI 选项包含 root-a');
  ok(options.some((item) => item.value === 'root:root-b'), 'UI 选项包含 root-b');

  const ambiguous = resolveSpeakerScope({ requested: 'auto', host });
  ok(!ambiguous.ok && ambiguous.code === 'AMBIGUOUS_CONVERGE', '多根组且无当前选中时返回歧义');

  const preferred = resolveSpeakerScope({ requested: 'auto', host, preferredRootId: 'root-b' });
  ok(preferred.ok && preferred.writeScope === 'root-b' && preferred.source === 'preferred-selection',
    'UI 当前选中的根组优先于多候选歧义');

  const initialAmbiguous = resolveInitialUiSpeakerScope({ host });
  ok(initialAmbiguous.ok && initialAmbiguous.writeScope === 'global',
    'UI 多候选且无选中组时默认 global，不猜 root');

  const initialPreferred = resolveInitialUiSpeakerScope({ host, preferredRootId: 'root-a' });
  ok(initialPreferred.ok && initialPreferred.writeScope === 'root-a',
    'UI 当前选中组作为初始作用域');

  const explicitA = resolveSpeakerScope({ requested: 'root:root-a', host });
  ok(explicitA.ok && explicitA.writeScope === 'root-a' && explicitA.resolveConvergeId === 'root-a',
    '显式 root 作用域可解析');

  const globalScope = resolveSpeakerScope({ requested: 'global', host });
  ok(globalScope.ok && globalScope.writeScope === 'global' && globalScope.resolveConvergeId === '*',
    'global 是写入位置，但 cue 读取回退使用 *');

  const defaultScope = resolveSpeakerScope({ requested: '*', host });
  ok(defaultScope.ok && defaultScope.writeScope === '*', '默认 * 作用域可解析');

  const missing = resolveSpeakerScope({ requested: 'root:nope', host });
  ok(!missing.ok && missing.code === 'SCOPE_NOT_FOUND', '不存在 root 明确报错');

  const step = resolveSpeakerScope({ requested: 'step:seq-1', host });
  ok(!step.ok && step.code === 'UNSUPPORTED_STEP_SCOPE', 'step 作用域不静默降级为根组');

  const invalid = resolveSpeakerScope({ requested: 'weird', host });
  ok(!invalid.ok && invalid.code === 'INVALID_SCOPE', '未知作用域明确报错');

  const empty = resolveSpeakerScope({ requested: 'auto', host: { cameraTrack: { nodes: [] } } });
  ok(empty.ok && empty.writeScope === '*' && empty.kind === 'default', '无根组时 auto 回退默认 *');

  ok(cliResolveSpeakerScope === resolveSpeakerScope
    || cliResolveSpeakerScope.toString().includes('listSpeakerScopeCandidates'),
    'CLI 导出的 resolveSpeakerScope 与浏览器共享模块同源');
}

process.stdout.write('B 组 作用域映射读写\n');
{
  let maps = normalizeSpeakerMap();
  maps = rememberSpeakerMapping(maps, 'A', 'lead', 'root-a');
  maps = rememberSpeakerMapping(maps, 'B', 'support', '*');
  maps.global.C = 'narrator';

  ok(speakerMappingAtScope(maps, 'root-a').A === 'lead', '读取 root-a 独立映射');
  ok(speakerMappingAtScope(maps, '*').B === 'support', '读取默认组映射');
  ok(speakerMappingAtScope(maps, 'global').C === 'narrator', '读取全局映射');
  ok(!speakerMappingAtScope(maps, 'root-b').A, '未写入的 root-b 不串组');
}

process.stdout.write('C 组 字幕面板内非阻塞 UI 接线\n');
{
  const html = read('cut-player.html');
  const js = read('js/cut-player.js');

  for (const id of [
    'srtImportPanel',
    'srtScopeSelect',
    'srtSpeakerList',
    'srtPreviewBtn',
    'srtConfirmBtn',
    'srtCancelBtn',
    'srtImportMessage',
    'importSrtFile',
    'subList',
  ]) {
    ok(html.includes(`id="${id}"`), `现有字幕面板包含 #${id}`);
  }

  const srtBlockStart = html.indexOf('W8UI-03：SRT 文件仍从原字幕面板进入');
  const srtBlockEnd = html.indexOf('// 运镜动作库', srtBlockStart);
  const srtBlock = srtBlockStart >= 0 && srtBlockEnd > srtBlockStart
    ? html.slice(srtBlockStart, srtBlockEnd)
    : '';
  ok(srtBlock.length > 1000, '能定位 W8UI-03 SRT 控制器代码块');
  ok(!/window\.prompt\s*\(/.test(srtBlock), 'SRT 导入流程不再调用阻塞 prompt（说明性注释除外）');
  ok(srtBlock.includes('listSpeakerScopeOptions'), '作用域下拉选项来自共享模块');
  ok(srtBlock.includes('resolveSpeakerScope'), '作用域切换复用共享解析');
  ok(srtBlock.includes('resolveInitialUiSpeakerScope'), '初始作用域使用 UI 专用共享规则');
  ok(srtBlock.includes('extractSrtSpeakerNames'), '重复导入时从 cues 全量提取说话人，不只依赖未知候选');
  ok(srtBlock.includes('planCueImport'), '仅预览复用 cue 导入计划，不另写差异算法');
  ok(srtBlock.includes('player.importSrtText'), '确认后仍走既有 SRT 导入内核');
  ok(srtBlock.includes('pendingDraftMaps'), '确认前角色修改只保存在面板草稿');
  ok(/addCount[\s\S]*updateCount/.test(srtBlock), '预览展示新增/更新数量');
  ok(/result\.added[\s\S]*result\.updated/.test(srtBlock), '确认后展示新增/更新结果');
  ok(srtBlock.includes('closeSrtImportPanel'), '取消/关闭清理待导入会话');

  ok(js.includes('importSrtText(text, options'), 'CutPlayer 保留 SRT 导入 API');
  ok(js.includes('setW8SpeakerMapping'), '旧单条映射 API 未删除，CLI/其他调用方可继续使用');
}

process.stdout.write(`\n${fail ? '✗' : '✓'} P-w8-ui-srt-mapping：${pass} 通过 / ${fail} 失败\n`);
if (fail) {
  for (const name of failures) process.stderr.write(`FAIL: ${name}\n`);
  process.exit(1);
}
