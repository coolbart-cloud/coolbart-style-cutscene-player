#!/usr/bin/env node
/**
 * P-w15-0-dock-dialogue-fixture.mjs — WP15-0 码头连续对白验收夹具。
 *
 * 用固定故事/动作/字幕/汇流组夹具验证：
 * 1. 自动绑定按说话人找到承载动作；
 * 2. 三句对白依次延长 a1→b1→a2；话轮衔接处顺延下游，第三句窗内的他轨反应不触发跨轨 ripple；
 * 3. 当前字幕不被自身 ripple 推走，后续字幕/汇流组跟随；
 * 4. 应用后按原 cue 重算零增量；Undo 恢复完整初始状态。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildMacroPlaybackAutoPlan,
  applyMacroPlaybackAutoPlan,
} from '../js/macro-playback-application.mjs?v=202612292140';
import { undoTimingBatch } from '../js/timing-batch-transaction.mjs?v=202612292140';
import { storyboard_to_macro } from '../js/converters/local/storyboard_to_macro.js?v=202612292140';
import { normalizeLocalDialogueCarriers } from '../js/converters/local/_dialogue-carrier.mjs?v=202612292140';
import { annotateMacroWithNids } from '../js/converters/local/_nid-group.mjs?v=202612292140';
import { parseMacroLanguage } from '../js/macro-system.js?v=202612292140';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'docs', 'w11-evidence', 'fixtures', 'wp15-dock-dialogue-20261224.json'), 'utf8'));

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-6;
const clone = (v) => JSON.parse(JSON.stringify(v));

function makeHost() {
  return clone(FIXTURE.initial);
}

function flatten(host) {
  const tracks = Object.fromEntries(host.tracks.flatMap((t) => t.nodes.map((n) => [n.id, n])));
  const subtitles = Object.fromEntries(host.subtitles.map((s) => [s.id, s]));
  const groups = Object.fromEntries(host.cameraTrack.nodes.map((g) => [g.id, g]));
  return { tracks, subtitles, groups };
}

function snapshot(host) {
  return JSON.stringify(makeComparable(host));
}

function makeComparable(host) {
  const f = flatten(host);
  return {
    tracks: Object.fromEntries(Object.entries(f.tracks).map(([id, n]) => [id, { time: n.time, duration: n.duration }])),
    subtitles: Object.fromEntries(Object.entries(f.subtitles).map(([id, n]) => [id, { time: n.time, duration: n.duration }])),
    groups: Object.fromEntries(Object.entries(f.groups).map(([id, n]) => [id, { time: n.time, duration: n.duration }])),
  };
}

console.log('A. 码头夹具自动规划');
const host = makeHost();
const initialSnapshot = snapshot(host);
const plan = buildMacroPlaybackAutoPlan(host, { cues: clone(FIXTURE.cues) });
const durationOps = plan.operations.filter((op) => [
  'timing.setNodeDuration',
  'timing.setPlaybackPolicy',
  'timing.holdNodeTail',
].includes(op.op));
const shiftOps = plan.operations.filter((op) => op.op === 'timing.shiftTimelineRange');

ok('1 三句对白均生成对应动作时长候选',
  plan.scope === 'timeline-global'
  && durationOps.length === 3
  && Object.entries(FIXTURE.expected.durationTargets).every(([id, dur]) =>
    durationOps.some((op) => op.target.id === id && near(op.args.duration, dur))),
  JSON.stringify({
    scope: plan.scope,
    status: plan.status,
    durations: durationOps.map((op) => [op.target.id, op.args.duration]),
    conflicts: plan.conflicts.map((c) => c.code),
  }));
ok('1 话轮衔接产生两段下游 shift 且无重复幂等键；第三句由同轨空档吸收，不跨轨推 B 反应',
  shiftOps.length === 2
  && near(shiftOps[0].args.delta, 0.2)
  && near(shiftOps[1].args.delta, 0.5)
  && new Set(plan.operations.map((op) => op.idempotencyKey)).size === plan.operations.length,
  JSON.stringify({ shiftCount: shiftOps.length, shifts: shiftOps.map((op) => [op.args.delta, op.args.closure?.nodeIds, op.args.groupExtension]) }));

console.log('B. 整批应用与结果对齐');
const applied = applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true, allowRipple: true });
ok('2 整批应用成功', applied.ok === true, JSON.stringify(applied));

const actual = makeComparable(host);
for (const [id, exp] of Object.entries(FIXTURE.expected.final.tracks)) {
  ok(`2 动作 ${id} 时间正确`,
    near(actual.tracks[id].time, exp.time) && near(actual.tracks[id].duration, exp.duration),
    JSON.stringify({ actual: actual.tracks[id], expected: exp }));
}
for (const [id, exp] of Object.entries(FIXTURE.expected.final.subtitles)) {
  ok(`2 字幕 ${id} 时间正确`,
    near(actual.subtitles[id].time, exp.time) && near(actual.subtitles[id].duration, exp.duration),
    JSON.stringify({ actual: actual.subtitles[id], expected: exp }));
}
for (const [id, exp] of Object.entries(FIXTURE.expected.final.groups)) {
  ok(`2 汇流组 ${id} 窗口正确`,
    near(actual.groups[id].time, exp.time) && near(actual.groups[id].duration, exp.duration),
    JSON.stringify({ actual: actual.groups[id], expected: exp }));
}

console.log('C. 幂等与撤销');
const replay = buildMacroPlaybackAutoPlan(host, { cues: clone(FIXTURE.cues) });
const replayDurations = replay.operations.filter((op) => [
  'timing.setNodeDuration',
  'timing.setPlaybackPolicy',
  'timing.holdNodeTail',
].includes(op.op));
ok('3 应用后按原 cue 重算不产生新的延长候选', replayDurations.length === 0,
  JSON.stringify(replayDurations.map((op) => [op.target.id, op.args])));

const undone = undoTimingBatch(host);
ok('3 Undo 恢复完整初始时间线', undone.ok === true && snapshot(host) === initialSnapshot,
  JSON.stringify({ undone, restored: snapshot(host) === initialSnapshot }));

// ── D 真实页面形态：动作延长撞下游镜头/汇流组时，主镜头作者节点、前一镜 dur、总时长一并联动 ──
console.log('D. 主镜头作者节点 + 前镜时长 + 尾帧联动');
{
  const camHost = {
    tracks: [{ id: 'A', characterId: 'A', position: [0, 0, 0], nodes: [
      { id: 'a1', characterId: 'A', type: 'nod', time: 12.5, duration: 2 },
      { id: 'a2', characterId: 'A', type: 'walk', time: 16, duration: 4.5 },
    ] }],
    cameraTrack: { nodes: [
      { id: 'c1', type: 'cut', shotType: 'medium', subject: 'A', time: 0, duration: 12.5 },
      { id: 'c2', type: 'cut', shotType: 'medium_close', subject: 'A', time: 12.5, duration: 3.5 },
      { id: 'c3', type: 'cut', shotType: 'wide', subject: 'A', time: 16, duration: 4.5 },
      { id: 'c3lane1', type: 'cut', shotType: 'wide', subject: 'A', time: 16, duration: 4.5, copyOf: 'c3', lane: 1 },
      { id: 'g1', type: 'group', group: 'A', convergeId: 'g1', time: 16, duration: 4.5 },
    ] },
    subtitles: [{ id: 'sub1', time: 12.5, duration: 5.5, speaker: 'A', text: '好吧，两枚就两枚，快上船，别再耽搁。', metadata: { speaker: 'A' } }],
    dependencies: [],
    tailDuration: 20.5,
  };
  const camPlan = buildMacroPlaybackAutoPlan(camHost, {
    cues: [{ cueId: 'sub1', captionId: 'sub1', start: 12.5, end: 18, speaker: 'A', text: '好吧，两枚就两枚，快上船，别再耽搁。' }],
  });
  const camShift = camPlan.operations.find((op) => op.op === 'timing.shiftTimelineRange');
  ok('4 生成 shift 联动操作', Boolean(camShift), JSON.stringify(camPlan.operations.map((op) => op.op)));
  const camApplied = applyMacroPlaybackAutoPlan(camHost, camPlan, { allowConfirmation: true, allowRipple: true });
  ok('4 联动批次应用成功', camApplied.ok === true, JSON.stringify(camApplied));
  const camById = Object.fromEntries(camHost.cameraTrack.nodes.map((n) => [n.id, n]));
  const actA1 = camHost.tracks[0].nodes.find((n) => n.id === 'a1');
  ok('4 承载动作延长到对白终点', near(actA1.duration, 5.5), JSON.stringify(actA1));
  ok('4 同刻主镜头作者节点 c3 与机位副本 c3lane1 一起后移 16→18',
    near(camById.c3.time, 18) && near(camById.c3lane1.time, 18) && near(camById.g1.time, 18),
    JSON.stringify({ c3: camById.c3.time, c3lane1: camById.c3lane1.time, g1: camById.g1.time }));
  ok('4 承载动作所在前一镜 c2 的 duration 同步拉长到新切点 5.5',
    near(camById.c2.duration, 5.5), JSON.stringify(camById.c2));
  ok('4 总时长 tailDuration 随下游终点由 20.5 外扩到 22.5',
    near(camHost.tailDuration, 22.5), String(camHost.tailDuration));
  undoTimingBatch(camHost);
  ok('4 Undo 恢复主镜头/前镜/总时长', near(camHost.cameraTrack.nodes.find((n) => n.id === 'c3').time, 16)
    && near(camHost.cameraTrack.nodes.find((n) => n.id === 'c2').duration, 3.5)
    && near(camHost.tailDuration, 20.5), JSON.stringify({ tail: camHost.tailDuration }));
}

// ── E 真实 API 形态：同说话人同刻“表演卡 + 位移卡”消歧，优先非移动承载卡 ──
console.log('E. 同刻表演卡与位移卡绑定消歧');
{
  const bindHost = {
    tracks: [{ id: 'B', characterId: 'B', position: [0, 0, 0], nodes: [
      { id: 'sh0', characterId: 'B', type: 'shake_head', time: 0, duration: 2 },
      { id: 'w0', characterId: 'B', type: 'walk', time: 0, duration: 2, path: [[0, 0, 0], [3, 0, 0]] },
    ] }],
    cameraTrack: { nodes: [
      { id: 'cut1', type: 'cut', shotType: 'medium', subject: 'B', time: 0, duration: 5 },
    ] },
    subtitles: [{ id: 'subB', time: 0, duration: 4, speaker: 'B', text: '这面怎么这么少，我赶了一天的路，根本吃不饱！', metadata: { speaker: 'B' } }],
    dependencies: [],
    tailDuration: 5,
  };
  const bindPlan = buildMacroPlaybackAutoPlan(bindHost, {
    cues: [{ cueId: 'subB', captionId: 'subB', start: 0, end: 4, speaker: 'B', text: '这面怎么这么少，我赶了一天的路，根本吃不饱！' }],
  });
  const bindConflicts = bindPlan.conflicts || [];
  const durationOps = (bindPlan.operations || []).filter((op) => op.op === 'timing.setNodeDuration');
  ok('5 同刻 shake_head + walk 不再报 binding-ambiguous',
    !bindConflicts.some((c) => String(c.code || c).includes('binding-ambiguous')),
    JSON.stringify(bindConflicts.slice(0, 3)));
  ok('5 自动绑定到非移动表演卡 sh0 并生成 2s→4s 延长候选',
    durationOps.length === 1 && String(durationOps[0].target?.id) === 'sh0' && near(durationOps[0].args?.duration, 4),
    JSON.stringify(durationOps));
}

// ── F 降级 local 路径：场景/镜头方言 + 对白承载校准 + nid 全局唯一 ──
console.log('F. 本地/降级路径对白承载与身份收口');
{
  const sb = [
    '[场景]',
    'interior | 情绪基调：warm_and_empathetic | 时间/光线：rainy_night',
    '',
    '[人物A]',
    'skin=hero pos=-4,15,0',
    '0.0: walk path=-4,15,0;0,15,0 speed=2.5',
    '5.0: bow dur=1.5',
    '',
    '[人物B]',
    'skin=guard pos=4,15,0',
    '0.0: shake_head dur=1.0',
    '5.0: talk dur=2.0',
    '8.5: wave dur=2.4',
    '',
    '[镜头]',
    '0.0-5.0: medium subject=A',
    '5.0-8.5: close_up subject=A',
    '8.5-12.0: medium subject=B',
    '12.0-17.0: wide subject=A',
    '',
    '[字幕]',
    '0.0: B "这面怎么这么少？" dur=4',
    '5.0: A "对不住，我再给您加半碗，马上就好。" dur=3',
    '8.5: B "算了算了。" dur=3',
  ].join('\n');
  const local = storyboard_to_macro(sb);
  ok('6 本地分镜转宏成功且场景首词归一为 interior',
    local.ok === true && /^type=interior$/m.test(local.output || ''),
    JSON.stringify({ ok: local.ok, scene: (String(local.output).match(/^type=.+$/m) || [''])[0], errors: local.errors }));
  const authored = String(local.output || '').split('\n')
    .filter(l => /^\d+(?:\.\d+)?: cut shot=/.test(l) && !/copyOf=/.test(l));
  ok('6 镜头范围行转为 4 条作者 cut（不再被解析器静默忽略）',
    authored.length === 4
    && ['0:', '5:', '8.5:', '12:'].every(t => authored.some(l => l.startsWith(t))),
    JSON.stringify(authored));
  const ast = parseMacroLanguage(String(local.output || ''));
  const allNids = (ast.characters || []).flatMap(c => (c.actions || []).map(a => a.nodeId).filter(Boolean));
  ok('6 本地宏动作 nid 全局唯一',
    allNids.length >= 5 && new Set(allNids).size === allNids.length,
    JSON.stringify(allNids));
  const groupLines = String(local.output || '').split('\n').filter(l => /^\d+(?:\.\d+)?: group\b/.test(l));
  ok('6 自动注入的汇流组带确定性 convergeId',
    groupLines.length >= 2 && groupLines.every(l => /\bconvergeId=g-[\w-]+/.test(l)),
    JSON.stringify(groupLines));
  const carrierOK = (ast.subtitles || []).every(sub => {
    const ch = (ast.characters || []).find(c => c.id === sub.speaker);
    if (!ch) return false;
    return (ch.actions || []).some(a => a && a.type !== 'walk'
      && Math.abs(Number(a.time) - Number(sub.time)) <= 0.1
      && Number.isFinite(a.duration) && a.duration < Number(sub.duration));
  });
  ok('6 三条字幕均有同角色自然时长承载卡（保留对白缺口给播放态）',
    (ast.subtitles || []).length === 3 && carrierOK,
    JSON.stringify(ast.subtitles?.map(s => [s.time, s.speaker, s.duration])));

  // 空档/仅有位移卡的真实降级形态：平移后的动作不在字幕起点，必须补 talk 承载。
  const shifted = [
    '[场景]',
    'type=interior',
    '',
    '[人物A]',
    'skin=hero pos=-4,15,0',
    '0.0: walk path=-4,15,0;0,15,0 speed=2.5 dur=1.6',
    '5.3: bow dur=1.5',
    '',
    '[人物B]',
    'skin=guard pos=4,15,0',
    '0.5: shake_head dur=4',
    '',
    '[字幕]',
    '0.0: A "这面怎么这么少？" dur=4',
    '5.0: A "对不住，我再给您加半碗，马上就好。" dur=3',
  ].join('\n');
  const norm = normalizeLocalDialogueCarriers(shifted);
  const normAst = parseMacroLanguage(norm.text);
  const aActions = (normAst.characters || []).find(c => c.id === 'A')?.actions || [];
  const talk0 = aActions.find(a => a.type === 'talk' && Math.abs(a.time - 0) <= 1e-6);
  const talk5 = aActions.find(a => a.type === 'talk' && Math.abs(a.time - 5) <= 1e-6);
  ok('6 空档/仅有位移卡时在字幕起点补 talk 承载',
    norm.added === 2 && talk0 && talk5,
    JSON.stringify({ added: norm.added, notes: norm.notes, actions: aActions.map(a => [a.type, a.time, a.duration]) }));
  ok('6 补出的 talk 按自然基准/可用空档封顶，不预填整句台词时长',
    talk0 && near(talk0.duration, 2) && talk5 && near(talk5.duration, 0.3),
    JSON.stringify({ talk0: talk0 && talk0.duration, talk5: talk5 && talk5.duration }));
  const norm2 = normalizeLocalDialogueCarriers(norm.text);
  ok('6 对白承载收口幂等（重跑文本逐字节不变）',
    norm2.text === norm.text && norm2.added === 0 && norm2.adjusted === 0,
    JSON.stringify({ added: norm2.added, adjusted: norm2.adjusted }));

  const dupSrc = [
    '[场景]',
    'type=interior',
    '',
    '[人物A]',
    'skin=hero pos=-4,15,0',
    '0: nod nid=n001 dur=1',
    '',
    '[人物B]',
    'skin=guard pos=4,15,0',
    '0: shake_head nid=n001 dur=1',
    '5: bow',
    '',
  ].join('\n');
  const nidNotes = [];
  const deduped = annotateMacroWithNids(dupSrc, nidNotes);
  const ids = [...deduped.matchAll(/\bnid=([\w-]+)/g)].map(m => m[1]);
  ok('6 跨角色重复 nid 去重后全局唯一并记录说明',
    ids.length === 3 && new Set(ids).size === 3 && nidNotes.length === 1,
    JSON.stringify({ ids, notes: nidNotes }));
}

console.log(JSON.stringify({ judgment: 'P-w15-0-dock-dialogue-fixture', passed, failed: 0 }));