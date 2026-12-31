#!/usr/bin/env node
/**
 * P-w8-dialogue-shot-plan.mjs — W8-5 对白镜头单纯规划层。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const dialogue = await import(pathToFileURL(path.join(ROOT, 'js/dialogue-shot-plan.mjs')).href);
const projectionModule = await import(pathToFileURL(path.join(ROOT, 'js/interchange/timeline-projection.mjs')).href);
const transcript = await import(pathToFileURL(path.join(ROOT, 'js/interchange/transcript-adapter.mjs')).href);

const { buildDialogueShotPlan, SHOT_PLAN_SCHEMA } = dialogue;
const { projectTimeline } = projectionModule;
const { normalizeTranscript } = transcript;

let green = 0;
let red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) {
    green++;
    console.log('  ok  ' + label);
  } else {
    red++;
    fails.push(label + (detail ? ` — ${detail}` : ''));
    console.log('  ✗ ' + label + (detail ? ` — ${detail}` : ''));
  }
}
const approx = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-6;
const ranges = plan => plan.shots.map(s => [s.start, s.end]);
const cue = (cueId, start, end, speaker = 'A', text = cueId) => ({ cueId, start, end, speaker, text });
const speakerMap = { global: { A: 'lead', B: 'support', N: 'narrator' } };

console.log('A 组 交替对白与 lane 模板');
{
  const cues = [
    cue('c1', 4, 4.8, 'A'), cue('c2', 5, 5.8, 'B'),
    cue('c3', 6, 6.8, 'A'), cue('c4', 7, 7.8, 'B'),
  ];
  const plan = buildDialogueShotPlan({ cues }, {
    convergeId: 'g1', groupWindow: { start: 4, end: 8 }, speakerMap, templateLanes: 4,
  });
  ok(plan.ok === true && plan.schema === SHOT_PLAN_SCHEMA, 'A1 四镜计划成功');
  ok(JSON.stringify(ranges(plan)) === JSON.stringify([[4, 5], [5, 6], [6, 7], [7, 8]]),
    'A2 镜头按说话人起点硬切并由组窗口闭合', JSON.stringify(ranges(plan)));
  ok(plan.shots.map(s => s.speakerRole).join(',') === 'lead,support,lead,support',
    'A3 speakerMap 映射 lead/support');
  ok(plan.shots.every(s => s.shotIntent === 'OTS_CLOSE'), 'A4 对白意图为 OTS_CLOSE，F1–F4 配方变化留给模板层');
  ok(plan.shots.map(s => s.laneHint).join(',') === '0,1,2,3', 'A5 未超容量时顺序映射 lane');
  ok(plan.shots.every(s => s.sourceCueIds.length === 1), 'A6 每镜保留来源 cue id');
}

console.log('B 组 连续同人合并');
{
  const plan = buildDialogueShotPlan({
    cues: [cue('a1', 4, 4.5, 'A'), cue('a2', 4.5, 5, 'A'), cue('b1', 5, 6, 'B')],
  }, { convergeId: 'g2', groupWindow: { start: 4, end: 7 }, speakerMap });
  ok(plan.dialogueShotCount === 2, 'B1 相邻同人合并为两个对白镜', String(plan.dialogueShotCount));
  ok(plan.shots[0].sourceCueIds.join('+') === 'a1+a2' && plan.shots[0].metadata.merged === true,
    'B2 合并镜保留全部 cue id 与合并标记');
  ok(approx(plan.shots[0].end, 5) && approx(plan.shots[1].end, 7), 'B3 合并后区间连续并闭合');
}

console.log('C 组 组外字幕与开场全景');
{
  const plan = buildDialogueShotPlan({
    cues: [cue('old', 2, 3, 'A'), cue('first', 5, 6, 'B')],
  }, { convergeId: 'g3', groupWindow: { start: 4, end: 8 }, speakerMap });
  ok(plan.warnings.some(w => w.code === 'cues-outside-group-filtered' && w.count === 1),
    'C1 组外字幕被过滤并计数');
  ok(plan.shots[0].speakerRole === 'wide' && plan.shots[0].shotIntent === 'WIDE'
    && approx(plan.shots[0].start, 4) && approx(plan.shots[0].end, 5),
    'C2 首句前生成 WIDE 开场区间');
  ok(approx(plan.shots[1].start, 5) && approx(plan.shots[1].end, 8), 'C3 首句后保持到组窗口结束');
}

console.log('D 组 未映射 speaker 与旁白');
{
  const plan = buildDialogueShotPlan({
    cues: [cue('x', 4, 5, 'X'), cue('n', 5, 6, 'N')],
  }, { convergeId: 'g4', groupWindow: { start: 4, end: 7 }, speakerMap });
  const xShot = plan.shots.find(s => s.sourceCueIds.includes('x'));
  const nShot = plan.shots.find(s => s.sourceCueIds.includes('n'));
  ok(xShot.speakerRole === null && plan.warnings.some(w => w.code === 'unmapped-speaker'),
    'D1 未确认角色保持 null 并告警，不静默指派');
  ok(nShot.speakerRole === 'wide' && nShot.shotIntent === 'WIDE',
    'D2 narrator 映射为旁白全景意图');
}

console.log('E 组 重叠插话与最短时长缺口');
{
  const overlap = buildDialogueShotPlan({
    cues: [cue('a', 4, 5.5, 'A'), cue('b', 5.2, 6.2, 'B')],
  }, { convergeId: 'g5', groupWindow: { start: 4, end: 8 }, speakerMap });
  ok(JSON.stringify(ranges(overlap)) === JSON.stringify([[4, 5.2], [5.2, 8]]),
    'E1 重叠语音按后一说话人起点硬切，区间不重叠', JSON.stringify(ranges(overlap)));
  ok(overlap.warnings.some(w => w.code === 'overlapping-dialogue'), 'E2 保留重叠/插话诊断且不删 cue');

  const short = buildDialogueShotPlan({
    cues: [cue('a', 4, 4.1, 'A'), cue('b', 4.2, 4.3, 'B')],
  }, { convergeId: 'g5b', groupWindow: { start: 4, end: 5 }, speakerMap, minimumShotDuration: 1.2 });
  ok(short.warnings.some(w => w.code === 'minimum-shot-shortfall'),
    'E3 短于请求时长时记录 shortfall；纯规划层不伪造拉伸或 ripple');
  ok(approx(short.shots.at(-1).end, 5), 'E4 即使有时长缺口，输出仍在组窗口内连续闭合');
}

console.log('F 组 超模板容量策略');
{
  const cues = Array.from({ length: 9 }, (_, i) =>
    cue(`l${i}`, 4 + i * 0.4, 4.35 + i * 0.4, i % 2 ? 'B' : 'A'));
  const blocked = buildDialogueShotPlan({ cues }, {
    convergeId: 'g6', groupWindow: { start: 4, end: 8 }, speakerMap, templateLanes: 4,
  });
  ok(blocked.ok === false && blocked.code === 'unsupported-shot-count'
    && blocked.required === 9 && blocked.templateLanes === 4,
    'F1 9 个对白镜超过 4 lane 且无策略时显式失败', JSON.stringify({ code: blocked.code, n: blocked.required }));
  ok(blocked.shots.length >= 9, 'F2 失败结果仍保留全部镜头，不静默丢台词');

  const cycled = buildDialogueShotPlan({ cues }, {
    convergeId: 'g6', groupWindow: { start: 4, end: 8 }, speakerMap,
    template: { lanes: 4, capacityPolicy: 'cycle' },
  });
  ok(cycled.ok === true, 'F3 显式 cycle 策略允许继续映射');
  ok(cycled.shots.slice(0, 5).map(s => `${s.laneHint}:${s.templateCycle}`).join(',')
    === '0:0,1:0,2:0,3:0,0:1', 'F4 lane 循环且记录 templateCycle');
}

console.log('G 组 无对白、组窗口和投影集成');
{
  const empty = buildDialogueShotPlan({ cues: [] }, {
    convergeId: 'g7', groupWindow: { start: 4, end: 8 },
  });
  ok(empty.ok === false && empty.code === 'no-dialogue-cues' && empty.source === 'recipe-fallback',
    'G1 无字幕时返回 recipe-fallback，由旧配方路径处理');

  const noGroup = buildDialogueShotPlan({ cues: [cue('a', 0, 1)] }, { convergeId: 'missing' });
  ok(noGroup.ok === false && noGroup.code === 'group-window-unresolved', 'G2 无组窗口时不猜测闭合区间');

  const macro = {
    duration: 10,
    characters: [
      { id: 'A', actions: [{ nodeId: 'n3', time: 4, type: 'face', duration: 4 }] },
      { id: 'B', actions: [{ nodeId: 'n4', time: 4, type: 'face', duration: 4 }] },
    ],
    camera: [
      { time: 4, type: 'group', subjects: 'A,B', duration: 4, convergeId: 'g8' },
      { time: 4, type: 'cut', duration: 1, convergeId: 'g8' },
      { time: 5, type: 'cut', duration: 1, convergeId: 'g8' },
      { time: 6, type: 'cut', duration: 1, convergeId: 'g8' },
      { time: 7, type: 'cut', duration: 1, convergeId: 'g8' },
    ],
    subtitles: [
      { time: 4, duration: 1, speaker: 'A', text: '第一句' },
      { time: 5, duration: 1, speaker: 'B', text: '第二句' },
    ],
    dependencies: [],
  };
  const projection = projectTimeline(macro);
  const plan = buildDialogueShotPlan(projection, { convergeId: 'g8', speakerMap, templateLanes: 4 });
  ok(plan.ok && approx(plan.groupWindow.start, 4) && approx(plan.groupWindow.end, 8),
    'G3 可直接消费 W8-4 投影并解析显式组窗口', JSON.stringify(plan.groupWindow));
  ok(plan.dialogueShotCount === 2 && plan.shots.map(s => s.sourceCueIds[0]).join(',') !== '',
    'G4 投影字幕转为 ShotPlan cue 且保留来源');
}

console.log('H 组 外部转写归一化');
{
  const normalized = normalizeTranscript({
    segments: [
      { start: 0, end: 1.2, speaker: 'SPEAKER_00', text: '你好' },
      { start: 1.2, end: 2, speaker: 'SPEAKER_01', text: '收到' },
      { start: 2, end: 1 },
    ],
  }, { source: 'whisperx-style' });
  ok(normalized.cues.length === 2 && normalized.errors.length === 1, 'H1 有效片段保留，坏时间进入 errors');
  ok(normalized.cues[0].duration === 1.2 && normalized.cues[0].source === 'whisperx-style',
    'H2 转写时长与来源被标记');
}

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) console.log('失败项：\n' + fails.map(x => ' - ' + x).join('\n'));
process.exit(red ? 1 : 0);
