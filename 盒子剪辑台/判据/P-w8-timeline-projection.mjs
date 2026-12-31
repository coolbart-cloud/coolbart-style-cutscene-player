#!/usr/bin/env node
/**
 * P-w8-timeline-projection.mjs — W8-4 只读有效时间投影 IR。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const macroSystem = await import(pathToFileURL(path.join(ROOT, 'js/macro-system.js')).href);
const projectionModule = await import(pathToFileURL(path.join(ROOT, 'js/interchange/timeline-projection.mjs')).href);

const { parseMacroLanguage } = macroSystem;
const { projectTimeline, resolveGroupWindow, PROJECTION_SCHEMA } = projectionModule;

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
const approx = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const byId = (items, id) => items.find(item => item.id === id || item.sourceNodeId === id);

const W7_MACRO = `[场景]
type=plains
duration=10

[镜头]
4: group group=A,B subjects=A,B side=left radius=8 dur=4
4: cut shot=OTS_CLOSE subject=A over=B dist=4.75 dur=4 anchor=head recipe=reverse_close fx=0.3 fov=16.18
4: cut shot=OTS_CLOSE subject=A over=B dist=4.75 dur=4 anchor=head copyOf=n3 lane=1 recipe=reverse_close convergeId=g-w7 fx=0.3 fov=16.18
5: cut shot=OTS_CLOSE subject=B over=A dist=4.75 dur=3 anchor=head copyOf=n4 lane=2 recipe=reverse_close convergeId=g-w7 fx=-0.3 fov=16.18
6: cut shot=CLOSE_UP subject=A dist=2 dur=2 anchor=head copyOf=n3 lane=3 recipe=reverse_close convergeId=g-w7 fx=0.33 fov=32.08
7: cut shot=CLOSE_UP subject=B dist=2 dur=1 anchor=head copyOf=n4 lane=4 recipe=reverse_close convergeId=g-w7 fx=-0.33 fov=32.08

[人物A]
skin=hero pos=-4,0,0
1: walk nid=walk-a path=-4,0,0;1.5,0,0 speed=2 dur=2.75
4: face nid=n3 dur=4 target=B

[人物B]
skin=guard pos=4,0,0
4: face nid=n4 dur=4 target=A

[字幕]
8: A "收尾台词" dur=1.5
9: B "缺省时长"
`;

console.log('A 组 W7a 黄金宏投影');
{
  const macro = parseMacroLanguage(W7_MACRO);
  const before = JSON.stringify(macro);
  const projection = projectTimeline(macro);
  const after = JSON.stringify(macro);

  ok(projection.schema === PROJECTION_SCHEMA, 'A1 schema 为 voxel.timeline-projection/v1');
  ok(before === after, 'A2 投影不修改解析后的宏对象');
  ok(projection.format.fps === 30 && projection.format.fpsSource === 'exchange-default',
    'A3 30fps 明确标记为交换缺省值', JSON.stringify(projection.format));
  ok(projection.diagnostics.some(d => d.code === 'fps-exchange-default-only'),
    'A4 fps 缺省产生信息诊断，不冒充项目帧率');

  const walk = byId(projection.authoring.tracks, 'walk-a');
  ok(walk && approx(walk.start, 1) && approx(walk.end, 3.75) && approx(walk.duration, 2.75),
    'A5 walk 显式 dur 优先，区间为 [1,3.75)', JSON.stringify(walk));
  ok(walk.durationSource === 'explicit-action-duration', 'A6 walk 时长来源是显式 duration');

  const faceA = byId(projection.authoring.tracks, 'n3');
  const faceB = byId(projection.authoring.tracks, 'n4');
  ok(faceA && approx(faceA.end, 8) && faceA.metadata.target === 'B',
    'A7 A 的 face 区间闭合到 8s');
  ok(faceB && approx(faceB.end, 8) && faceB.metadata.target === 'A',
    'A8 B 的 face 区间闭合到 8s');

  const group = resolveGroupWindow('g-w7', projection);
  ok(group && approx(group.start, 4) && approx(group.end, 8)
    && group.durationSource === 'explicit-group-window',
    'A9 convergeId 通过同起点成员匹配到显式 4s 组窗口', JSON.stringify(group));

  const cuts = projection.effective.cuts;
  ok(cuts.length === 4, 'A10 同刻基础镜头被 F1 覆盖后形成 4 个有效硬切区间', String(cuts.length));
  const spans = cuts.map(c => [c.start, c.end]);
  ok(JSON.stringify(spans) === JSON.stringify([[4, 5], [5, 6], [6, 7], [7, 8]]),
    'A11 F1–F4 有效区间为 4-5/5-6/6-7/7-8', JSON.stringify(spans));
  ok(cuts.every(c => c.convergeId === 'g-w7' && c.recipe === 'reverse_close'),
    'A12 有效镜头保留 convergeId 与 recipe');
  ok(cuts.map(c => c.lane).join(',') === '1,2,3,4', 'A13 lane 顺序为 1/2/3/4');

  const f1 = cuts[0];
  ok(f1.copyOf === 'n3' && f1.metadata.sourceActionStart === 4
    && approx(f1.metadata.offsetFromSource, 0),
    'A14 F1 copyOf=n3 且相对源动作偏移 0', JSON.stringify(f1.metadata));
  ok(cuts[1].copyOf === 'n4' && approx(cuts[1].metadata.offsetFromSource, 1),
    'A15 F2 copyOf=n4 且偏移 1s');
  ok(cuts[2].copyOf === 'n3' && approx(cuts[2].metadata.offsetFromSource, 2),
    'A16 F3 copyOf=n3 且偏移 2s');
  ok(cuts[3].copyOf === 'n4' && approx(cuts[3].metadata.offsetFromSource, 3),
    'A17 F4 copyOf=n4 且偏移 3s');
  ok(cuts[3].durationSource === 'group-window-close',
    'A18 末镜由组窗口闭合，而不是被下一硬切截断', cuts[3].durationSource);
  ok(cuts[0].durationFrames === 30 && cuts[3].endFrameExclusive === 240,
    'A19 秒区间复用 W8-2 内核生成 30fps 帧区间');

  const captions = projection.authoring.captions;
  ok(captions.length === 2, 'A20 两条字幕均投影');
  ok(approx(captions[0].end, 9.5) && captions[0].durationSource === 'explicit-subtitle-duration',
    'A21 显式字幕 dur=1.5 不被默认值覆盖');
  ok(approx(captions[1].end, 11) && captions[1].durationSource === 'default-subtitle-duration',
    'A22 缺省字幕统一按 2s 闭合');

  const overrideDiag = projection.diagnostics.filter(d => d.code === 'same-time-cut-override');
  ok(overrideDiag.length === 1, 'A23 同刻基础 cut 与 F1 副本产生覆盖诊断', String(overrideDiag.length));
}

console.log('B 组 无 copyOf 的 W6f 型组时间回退');
{
  const macro = parseMacroLanguage(`[镜头]
4: cut shot=OTS_CLOSE subject=A over=B dur=1 convergeId=g-nocopy recipe=reverse_close
5: cut shot=OTS_CLOSE subject=B over=A dur=1 convergeId=g-nocopy recipe=reverse_close
6: cut shot=CLOSE_UP subject=A dur=1 convergeId=g-nocopy recipe=reverse_close
7: cut shot=CLOSE_UP subject=B dur=1 convergeId=g-nocopy recipe=reverse_close
`);
  const projection = projectTimeline(macro);
  const group = resolveGroupWindow('g-nocopy', projection);
  ok(group && group.durationSource === 'convergence-camera-min-max'
    && approx(group.start, 4) && approx(group.end, 8),
    'B1 无显式组节点和 copyOf 时，由同组镜头声明时长 min/max 闭合', JSON.stringify(group));
  ok(projection.effective.cuts.at(-1).durationSource === 'group-window-close',
    'B2 末镜仍可获得组窗口结束点');
}

console.log('C 组 路径估算、双时间轨与类播放器输入');
{
  const macro = parseMacroLanguage(`[人物A]
0: walk path=0,0,0;3,0,0 speed=1.5
`);
  const projection = projectTimeline(macro);
  const walk = projection.authoring.tracks[0];
  ok(approx(walk.duration, 2) && walk.durationSource === 'path-speed-estimate',
    'C1 缺 dur 时按 XZ 路径长/speed 估算', JSON.stringify(walk));

  const resolved = projectTimeline(macro, {
    resolvedTimes: { [walk.sourceNodeId]: 5 },
  });
  const author = resolved.authoring.tracks[0];
  const effective = resolved.effective.tracks[0];
  ok(approx(author.start, 0) && approx(author.end, 2),
    'C2 作者静态时间不被 resolvedTimes 改写');
  ok(approx(effective.start, 5) && approx(effective.end, 7)
    && effective.metadata.timeSource === 'resolved-times',
    'C3 effective 使用播放解析时间并保持时长不变');

  const playerLike = projectTimeline({
    tailDuration: 4,
    tracks: [{
      id: 'A',
      nodes: [{ id: 'n1', startTime: 0, type: 'wave', duration: 2 }],
    }],
    cameraTrack: { nodes: [] },
    subtitles: [{ startTime: 1, speaker: 'A', text: '播放器字幕' }],
    dependencies: [],
  });
  ok(playerLike.authoring.tracks[0].start === 0
    && playerLike.authoring.tracks[0].metadata.characterId === 'A',
    'C4 支持 tracks/nodes/startTime 形态输入');
  ok(playerLike.authoring.captions[0].start === 1
    && playerLike.authoring.captions[0].end === 3,
    'C5 播放器字幕缺省时长仍为 2s');

  const unresolved = projectTimeline({
    characters: [{ id: 'A', actions: [{ time: 0, type: 'nod' }] }],
    camera: [{ time: 1, type: 'cut', shotType: 'close_up' }],
    subtitles: [],
    dependencies: [],
  });
  ok(unresolved.diagnostics.some(d => d.code === 'action-duration-uses-compiler-default'),
    'C6 未知隐式动作时长进入诊断，而不是伪造精确结束点');
  ok(unresolved.diagnostics.some(d => d.code === 'unclosed-final-cut'),
    'C7 无下一镜/组窗口/尾帧/工程时长/镜头 dur 的末镜进入未闭合诊断');
}

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) console.log('失败项：\n' + fails.map(x => ' - ' + x).join('\n'));
process.exit(red ? 1 : 0);
