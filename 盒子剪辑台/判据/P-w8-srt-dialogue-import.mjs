#!/usr/bin/env node
/**
 * P-w8-srt-dialogue-import.mjs — W8-8d：
 * SRT cue 稳定身份、重复导入 upsert、speakerMap 按工程/作用域记忆、
 * sidecar + 工程 state 保存重开后的对白身份恢复。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const srtMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/interchange/srt-adapter.mjs')).href));
const importerMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/w8-cue-importer.mjs')).href));
const playerMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href));
const adapterMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/w8-page-adapter.mjs')).href));
const shotPlanMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/dialogue-shot-plan.mjs')).href));
const macroSystemMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/macro-system.js')).href));

const { parseSrt, buildSrtCueId } = srtMod;
const {
  normalizeSpeakerMap,
  rememberSpeakerMapping,
  resolveCueSpeaker,
  planCueImport,
  findCaptionMatch,
} = importerMod;
const { CutPlayer } = playerMod;
const { resolveProjectDialogueInput } = adapterMod;
const { buildDialogueShotPlan } = shotPlanMod;
const { parseMacroLanguage, macroToLanguage } = macroSystemMod;

let green = 0;
let red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ` — ${detail}` : '')); console.log('  ✗ ' + label + (detail ? ` — ${detail}` : '')); }
}

const SRT = `1
00:00:01,000 --> 00:00:02,000
A：你好

2
00:00:02,500 --> 00:00:04,000
B：再见
`;

console.log('A 组 SRT 未知前缀策略与稳定 cueId');
{
  const fallback = parseSrt(SRT);
  ok(fallback.cues.length === 2 && fallback.cues[0].speaker === null && fallback.cues[0].text.includes('A：'),
    'A1 默认不把未知正文冒号误判为 speaker', JSON.stringify(fallback.cues[0]));

  const opened = parseSrt(SRT, { preserveUnknownPrefix: true });
  ok(opened.cues[0].speaker === 'A' && opened.cues[0].text === '你好' && opened.cues[0].speakerConfirmed === false,
    'A2 显式导入模式剥离未知角色前缀并标记未确认', JSON.stringify(opened.cues[0]));
  ok(opened.cues[0].cueId === 'srt:1:1:2' && opened.cues[1].cueId === 'srt:2:2.5:4',
    'A3 cueId 由序号和时间区间稳定生成', opened.cues.map(c => c.cueId).join(','));

  const known = parseSrt(SRT, { knownSpeakers: ['A', 'B'] });
  ok(known.cues[0].speakerSource === 'known-prefix' && known.cues[0].speakerConfirmed === true,
    'A4 已知名单仍走 known-prefix 且确认');

  const idEditedText = buildSrtCueId({ index: 1, start: 1, end: 2, text: '改了文本' });
  ok(idEditedText === 'srt:1:1:2', 'A5 文本修订不改变 cueId，支持同 cue 更新');
}

console.log('B 组 speakerMap 作用域、未映射警告与幂等计划');
{
  let map = rememberSpeakerMapping(null, 'A', 'lead', 'g1');
  map = rememberSpeakerMapping(map, 'A', 'support', '*');
  map = rememberSpeakerMapping(map, 'B', 'narrator');
  ok(map.byConvergence.g1.A === 'lead' && map.byConvergence['*'].A === 'support' && map.byConvergence['*'].B === 'narrator',
    'B1 映射可按 convergeId 记忆，缺省进入 * 作用域', JSON.stringify(map));

  const scoped = resolveCueSpeaker({ speaker: 'A' }, { speakerMap: map, convergeId: 'g1' });
  const globalFallback = resolveCueSpeaker({ speaker: 'A' }, { speakerMap: map, convergeId: 'other' });
  const narrator = resolveCueSpeaker({ speaker: 'B' }, { speakerMap: map, convergeId: 'g1' });
  ok(scoped.role === 'lead' && globalFallback.role === 'support' && narrator.role === 'narrator',
    'B2 converge 优先于 *，* 优先于 global', `${scoped.role}/${globalFallback.role}/${narrator.role}`);

  const unmapped = resolveCueSpeaker({ speaker: '路人', cueId: 'x' }, { speakerMap: map });
  ok(unmapped.mapped === false && unmapped.speakerId === '路人' && unmapped.warning?.code === 'unmapped-speaker',
    'B3 未映射只警告并保留原始 speakerId，不自动指派');

  const cues = parseSrt(SRT, { preserveUnknownPrefix: true }).cues;
  const first = planCueImport([], cues, { speakerMap: map, convergeId: 'g1' });
  ok(first.added === 2 && first.updated === 0 && first.warnings.length === 0,
    'B4 首次计划新增 2 条且 A/B 已映射', JSON.stringify(first.warnings));

  const existing = first.operations.map(op => ({ id: `db-${op.incoming.cueId}`, ...op.incoming }));
  const second = planCueImport(existing, cues, { speakerMap: map, convergeId: 'g1' });
  ok(second.added === 0 && second.updated === 2 && second.operations.every(op => op.matchBy === 'source-cue-id'),
    'B5 同文件重复导入按 sourceCueIds 更新，不新增', JSON.stringify(second.operations.map(o => o.matchBy)));

  const editedCues = cues.map(cue => ({ ...cue }));
  editedCues[0].text = '你好呀';
  const edited = planCueImport(existing, editedCues, { speakerMap: map, convergeId: 'g1' });
  ok(edited.updated === 2 && edited.operations[0].incoming.text === '你好呀',
    'B6 同 cueId 文本修订仍匹配为 update');

  const legacy = [{ id: 'old1', time: 1, duration: 1, speaker: 'A', text: '你好' }];
  const fingerprintMatch = findCaptionMatch(legacy, {
    time: 1, duration: 1, speaker: 'A', text: '你好', sourceCueIds: ['new-id'],
  });
  ok(fingerprintMatch.caption?.id === 'old1' && fingerprintMatch.matchBy === 'fingerprint',
    'B7 无 cueId 的旧字幕可用时间/时长/说话人/文本指纹兜底匹配');
}

console.log('C 组真实 CutPlayer 导入、映射更新与工程往返');
{
  CutPlayer.prototype._init = function () {};
  const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  const first = player.importSrtText(SRT, { convergeId: 'g1' });
  ok(first.added === 2 && first.updated === 0 && first.warnings.some(w => w.speaker === 'A'),
    'C1 未映射首次导入写入字幕并报告 A/B 未映射', JSON.stringify(first));
  ok(player.subtitles.every(s => s.dialogueId && s.sourceCueIds?.length === 1 && s.speakerId === s.speaker),
    'C2 字幕具备 dialogueId/sourceCueIds/speakerId', JSON.stringify(player.subtitles));

  player.setW8SpeakerMapping('A', 'lead', 'g1');
  player.setW8SpeakerMapping('B', 'support', 'g1');
  const second = player.importSrtText(SRT, { convergeId: 'g1' });
  ok(second.added === 0 && second.updated === 2 && player.subtitles.length === 2,
    'C3 映射后重复导入仍为更新且字幕总数不翻倍', JSON.stringify(second));
  const a = player.subtitles.find(s => s.speaker === 'A');
  ok(a.speakerId === 'lead' && a.sourceCueIds.includes('srt:1:1:2') && a.dialogueId === 'dialogue:srt:1:1:2',
    'C4 更新后写入角色 speakerId 与稳定身份', JSON.stringify(a));

  const doc = player.exportProjectDocument({ name: 'w8-8d-roundtrip' });
  ok(doc.state?.speakerMaps?.byConvergence?.g1?.A === 'lead',
    'C5 speakerMap 进入工程 state.speakerMaps', JSON.stringify(doc.state?.speakerMaps));
  const captionRecord = doc.sidecar.captions.find(c => c.text === '你好');
  ok(captionRecord && captionRecord.dialogueId === a.dialogueId
    && captionRecord.speakerId === 'lead'
    && captionRecord.sourceCueIds.includes('srt:1:1:2'),
    'C6 sidecar caption 稀疏保存对白身份字段', JSON.stringify(captionRecord));
  ok(doc.macroText.includes('dur=1'), 'C7 宏文本保留 SRT 显式时长，作为重开指纹锚点');

  const reopened = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  const imported = reopened.importProjectDocument(JSON.stringify(doc));
  ok(imported.ok && imported.sidecarMerge.matchedCaptions >= 2,
    'C8 新实例宏重建后按指纹合并两条字幕 sidecar', JSON.stringify(imported.sidecarMerge));
  const reopenedA = reopened.subtitles.find(s => s.text === '你好');
  ok(reopenedA?.dialogueId === a.dialogueId
    && reopenedA?.speakerId === 'lead'
    && reopenedA?.sourceCueIds?.includes('srt:1:1:2'),
    'C9 保存重开后 sourceCueIds/dialogueId/speakerId 不丢', JSON.stringify(reopenedA));
  ok(reopened.w8SpeakerMaps?.byConvergence?.g1?.B === 'support',
    'C10 保存重开后按 convergeId 的 speakerMap 恢复');

  const thirdImport = reopened.importSrtText(SRT, { convergeId: 'g1' });
  ok(thirdImport.added === 0 && thirdImport.updated === 2 && reopened.subtitles.length === 2,
    'C11 重开后再次导入同一 SRT 仍幂等更新', JSON.stringify(thirdImport));
}

console.log('D 组 扫描对白入口与镜头规划器闭环');
{
  const speakerMap = rememberSpeakerMapping(rememberSpeakerMapping(null, 'A', 'lead', 'g1'), 'B', 'support', 'g1');
  const player = {
    subtitles: [
      { id: 's1', time: 4, duration: 1, speaker: 'A', text: '你好', sourceCueIds: ['srt:1:4:5'] },
      { id: 's2', time: 5, duration: 1, speaker: 'B', text: '再见', sourceCueIds: ['srt:2:5:6'] },
    ],
    w8SpeakerMaps: speakerMap,
  };

  const manual = resolveProjectDialogueInput({ player, entrySource: 'manual' });
  ok(manual.enabled === false && manual.cues === null && manual.speakerMap.byConvergence.g1.A === 'lead',
    'D1 手动配方不自动吞入工程字幕，但映射仍可被显式调用使用');

  const scan = resolveProjectDialogueInput({ player, entrySource: 'converge-scan', convergeId: 'g1' });
  ok(scan.enabled === true && scan.cues.length === 2
    && scan.cues[0].start === 4 && scan.cues[0].end === 5
    && scan.cues[0].cueId === 'srt:1:4:5',
    'D2 旧扫描建组入口把 time/duration 字幕转成规划器 start/end cue 并保留 cueId');

  const plan = buildDialogueShotPlan(
    { cues: scan.cues },
    { convergeId: 'g1', groupWindow: { start: 4, end: 6 }, speakerMap: scan.speakerMap },
  );
  ok(plan.ok && plan.shots.some(s => s.speakerRole === 'lead') && plan.shots.some(s => s.speakerRole === 'support'),
    'D3 导入字幕和按 converge 记忆的映射可直接生成对白镜头规划', JSON.stringify(plan.warnings || []));
  ok(plan.shots.some(s => (s.sourceCueIds || []).includes('srt:1:4:5')),
    'D4 ShotPlan 镜头可回溯 SRT cue id');
}

console.log('E 组 HTML 最小导入入口接线');
{
  const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  ok(html.includes('id="importSrtBtn"') && html.includes('id="importSrtFile"'),
    'E1 字幕面板存在 SRT 按钮和隐藏文件 input');
  // W8UI-03：文件读取后先进入非阻塞确认条；“仅预览”和“确认导入”是两个显式动作。
  ok(html.includes('player.previewSrtText(text')
    && html.includes('planCueImport(player.subtitles')
    && html.includes('player.importSrtText(pendingSrtImport.text'),
    'E2 文件读取后经过映射草稿/导入计划与正式导入方法');
  ok(html.includes('player.w8SpeakerMaps = maps')
    && html.includes('rememberSpeakerMapping(maps')
    && html.includes('pendingDraftMaps()'),
    'E3 确认时把面板说话人映射写入播放器；工程保存/重开由 C5/C10 覆盖');
}

console.log('F 组 字幕宏文本无损往返（空 speaker / 引号 / 换行 / 空格 speaker）');
{
  const parsedEmpty = parseMacroLanguage('[字幕]\n4:  "没有角色前缀的纯台词" dur=2.25\n');
  ok(parsedEmpty.subtitles.length === 1
    && parsedEmpty.subtitles[0].speaker === ''
    && parsedEmpty.subtitles[0].text === '没有角色前缀的纯台词'
    && parsedEmpty.subtitles[0].duration === 2.25
    && parsedEmpty.subtitles[0].durationSource === 'explicit',
    'F1 空 speaker 旧宏行不再整条丢失，且显式时长不回落为 2',
    JSON.stringify(parsedEmpty.subtitles));

  const parsedQuote = parseMacroLanguage('[字幕]\n1: A "他说\\"你好\\"" dur=1.5\n');
  ok(parsedQuote.subtitles[0]?.text === '他说"你好"',
    'F2 转义英文双引号可还原，不再被截断成“他说”',
    JSON.stringify(parsedQuote.subtitles[0]));

  const parsedSpacedSpeaker = parseMacroLanguage('[字幕]\n2: "路人 甲" "正文" dur=1\n');
  ok(parsedSpacedSpeaker.subtitles[0]?.speaker === '路人 甲'
    && parsedSpacedSpeaker.subtitles[0]?.text === '正文',
    'F3 含空白 speaker 可引号编码往返',
    JSON.stringify(parsedSpacedSpeaker.subtitles[0]));

  const macroText = macroToLanguage({
    characters: [],
    camera: [],
    subtitles: [
      { time: 1, speaker: '', text: '无前缀', duration: 1 },
      { time: 2, speaker: 'A', text: '他说"你好"', duration: 1.5 },
      { time: 3, speaker: 'B', text: '第一行\n第二行\\反斜杠', duration: 2 },
      { time: 4, speaker: '路人 甲', text: '空格角色', duration: 1 },
    ],
  });
  ok(!macroText.split('\n').some(line => line.startsWith('3:') && line.includes('\n')),
    'F4 换行被编码为单行宏，不破坏宏段行结构');
  const reparsed = parseMacroLanguage(macroText);
  ok(reparsed.subtitles.length === 4
    && reparsed.subtitles[0].speaker === ''
    && reparsed.subtitles[1].text === '他说"你好"'
    && reparsed.subtitles[2].text === '第一行\n第二行\\反斜杠'
    && reparsed.subtitles[3].speaker === '路人 甲',
    'F5 四类特殊字幕序列化后可完整解析',
    JSON.stringify(reparsed.subtitles));

  const ordinary = macroToLanguage({
    characters: [], camera: [],
    subtitles: [{ time: 4.8, speaker: '英雄', text: '你好！', duration: 2 }],
  });
  ok(ordinary.includes('4.8: 英雄 "你好！" dur=2'),
    'F6 普通字幕输出格式保持逐字节兼容', ordinary);
}

console.log('G 组 特殊字幕经真实 CutPlayer 保存重开与重复导入');
{
  CutPlayer.prototype._init = function () {};
  const SPECIAL_SRT = `1
00:00:01,000 --> 00:00:02,000
没有角色前缀

2
00:00:02,500 --> 00:00:04,000
A：他说"你好"

3
00:00:04,500 --> 00:00:06,000
B：第一行
第二行
`;
  const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  const first = player.importSrtText(SPECIAL_SRT);
  ok(first.added === 3 && player.subtitles.length === 3,
    'G1 三条特殊 SRT cue 首次全部写入', JSON.stringify(first));
  const newlineCue = player.subtitles.find(s => s.text.includes('第一行'));
  ok(newlineCue?.text === '第一行\n第二行' && newlineCue.durationSource === 'explicit-srt' && newlineCue.cueIndex === 3,
    'G2 多行正文、时长来源与 cue 序号在导入对象上保留', JSON.stringify(newlineCue));

  const doc = player.exportProjectDocument({ name: 'w8-fix1-special' });
  ok(doc.macroText.includes('\\"你好\\"') && doc.macroText.includes('第一行\\n第二行'),
    'G3 导出宏文本对引号和换行做转义编码', doc.macroText);
  const captionRecord = doc.sidecar.captions.find(c => c.cueIndex === 3);
  ok(captionRecord?.durationSource === 'explicit-srt',
    'G4 durationSource/cueIndex 进入 caption sidecar', JSON.stringify(captionRecord));

  const reopened = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  const imported = reopened.importProjectDocument(JSON.stringify(doc));
  ok(reopened.subtitles.length === 3,
    'G5 重开后空 speaker/引号/多行字幕均未丢失', JSON.stringify(reopened.subtitles.map(s => [s.speaker, s.text])));
  ok(imported.sidecarMerge.matchedCaptions >= 3,
    'G6 无损宏使三条 caption 指纹全部匹配并回填身份', JSON.stringify(imported.sidecarMerge));
  const reopenedQuote = reopened.subtitles.find(s => s.text.includes('你好'));
  const reopenedMulti = reopened.subtitles.find(s => s.text.includes('第一行'));
  ok(reopenedQuote?.text === '他说"你好"' && reopenedQuote.sourceCueIds?.length === 1,
    'G7 引号正文与 sourceCueIds 重开后保留', JSON.stringify(reopenedQuote));
  ok(reopenedMulti?.text === '第一行\n第二行' && reopenedMulti.durationSource === 'explicit-srt',
    'G8 多行正文与 durationSource 经 sidecar 恢复', JSON.stringify(reopenedMulti));

  const second = reopened.importSrtText(SPECIAL_SRT);
  ok(second.added === 0 && second.updated === 3 && reopened.subtitles.length === 3,
    'G9 重开后重复导入同一特殊 SRT 仍为更新而非新增', JSON.stringify(second));
}

console.log(`\n${red === 0 ? '✅' : '❌'} P-w8-srt-dialogue-import: ${green} green / ${red} red`);
if (red) {
  for (const fail of fails) console.error(' - ' + fail);
  process.exit(1);
}
