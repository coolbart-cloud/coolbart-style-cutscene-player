#!/usr/bin/env node
/**
 * P-w18-2-dialogue-window-ripple.mjs — WP18-2：对白窗作用域 ripple 与转场联动。
 *
 * WP17 真实车站样本缺陷 P1：
 *   talk 12.0 dur0.5 按 12–18s 字幕延长到 6.0s（delta 5.5）后，旧 ripple 从拍平的
 *   全角色轨求最近下游并整体平移，把 B 轨 13s 的听者反应也推到 18.5s（离开对白窗）；
 *   而片尾 fade_out 因不属于 cuts 选择器/闭包集合，停在 30s 不跟随，形成转场倒挂。
 *
 * 本判据用最小同构工程锁定：
 *   1. A 同轨紧邻动作后移到 18，与延长后的 talk 零重叠；
 *   2. B 轨对白窗内反应卡保留在 13s（keptInDialogueWindow 可诊断）；
 *   3. fade_out 作为 transition 进入闭包并从 30 平移到 35.5；
 *   4. 整批撤销恢复基线；再次规划幂等（无新延长/ripple）。
 */
import {
  buildMacroPlaybackAutoPlan,
  applyMacroPlaybackAutoPlan,
} from '../js/macro-playback-application.mjs?v=202612292140';
import { undoTimingBatch } from '../js/timing-batch-transaction.mjs?v=202612292140';
import { projectTimeline } from '../js/interchange/timeline-projection.mjs?v=202612292140';

let passed = 0;
let failed = 0;
function ok(name, cond, detail = '') {
  if (cond) {
    passed += 1;
    console.log('  ok  ' + name);
  } else {
    failed += 1;
    console.log('  ✗ ' + name + (detail ? ` — ${detail}` : ''));
  }
}

const CUE = [{ cueId: 's1', captionId: 's1', start: 12, end: 18, speaker: 'A', text: '你好' }];

function makeStationLikeHost() {
  return {
    tracks: [
      {
        id: 'A', characterId: 'A', position: [0, 0, 0],
        nodes: [
          { id: 'talk-a', characterId: 'A', type: 'talk', time: 12, duration: 0.5, convergeId: 'g1' },
          { id: 'nod-a', characterId: 'A', type: 'nod', time: 12.5, duration: 1.5, convergeId: 'g1' },
        ],
      },
      {
        id: 'B', characterId: 'B', position: [1, 0, 0],
        nodes: [
          // 对白进行期间（12–18）的听者反应：旧实现会被错误后移。
          { id: 'nod-b', characterId: 'B', type: 'nod', time: 13, duration: 1.5, convergeId: 'g1' },
        ],
      },
    ],
    cameraTrack: {
      nodes: [
        { id: 'g1', type: 'group', subjects: 'A,B', time: 12, duration: 6, convergeId: 'g1' },
        // 片尾转场：旧投影 cuts 选择器不含 fade_out，ripple 闭包漏掉它。
        { id: 'fade-end', type: 'fade_out', time: 30, duration: 1.5 },
      ],
    },
    subtitles: [{ id: 's1', time: 12, duration: 6, speaker: 'A', text: '你好' }],
    dependencies: [],
    tailDuration: 34.5,
    headlessStub: true,
    invalidatePlaybackCache() {},
  };
}

console.log('A. 投影层：fade_out 是独立 transition，不混入 effective.cuts');
{
  const projection = projectTimeline(makeStationLikeHost());
  const transitionIds = (projection.effective.transitions || []).map((t) => t.sourceNodeId || t.id);
  const cutIds = (projection.effective.cuts || []).map((c) => c.sourceNodeId || c.id);
  ok('A1 effective.transitions 含 fade-end', transitionIds.includes('fade-end'), JSON.stringify(transitionIds));
  ok('A2 effective.cuts 不把 fade_out 当硬切', !cutIds.includes('fade-end'), JSON.stringify(cutIds));
  const authoringIds = (projection.authoring.transitions || []).map((t) => t.sourceNodeId || t.id);
  ok('A3 authoring.transitions 同样保留', authoringIds.includes('fade-end'), JSON.stringify(authoringIds));
}

console.log('B. 计划闭包：同轨后移、跨轨窗内反应保留、转场入闭包');
const host = makeStationLikeHost();
const plan = buildMacroPlaybackAutoPlan(host, { convergeId: 'g1', cues: CUE });
const shift = plan.operations.find((op) => op.op === 'timing.shiftTimelineRange');
{
  const closure = shift?.args?.closure || {};
  ok('B1 生成 shift 且 delta≈5.5', Boolean(shift) && Math.abs(shift.args.delta - 5.5) < 1e-6,
    JSON.stringify(shift?.args && { delta: shift.args.delta, start: shift.args.start }));
  ok('B2 A 同轨后续 nod-a 进入平移集合', (closure.nodeIds || []).includes('nod-a'),
    JSON.stringify(closure.nodeIds));
  ok('B3 B 轨对白窗内 nod-b 不进入平移集合', !(closure.nodeIds || []).includes('nod-b'),
    JSON.stringify(closure.nodeIds));
  ok('B4 fade-end 进入 transitionIds', (closure.transitionIds || []).includes('fade-end'),
    JSON.stringify(closure.transitionIds));
  const kept = shift?.args?.keptInDialogueWindow || [];
  ok('B5 keptInDialogueWindow 记录 nod-b 与原因',
    kept.some((item) => item.id === 'nod-b' && item.reason === 'parallel-reaction-inside-dialogue-window'),
    JSON.stringify(kept));
}

console.log('C. 应用结果：时间位置符合车站案例预期');
{
  const applied = applyMacroPlaybackAutoPlan(host, plan, { allowConfirmation: true, allowRipple: true });
  const byId = {};
  for (const track of host.tracks) for (const n of track.nodes) byId[n.id] = n;
  const fade = host.cameraTrack.nodes.find((n) => n.id === 'fade-end');
  ok('C1 应用成功', applied.ok === true, JSON.stringify(applied));
  ok('C2 talk-a 起点 12 不变、时长≈6',
    byId['talk-a'].time === 12 && Math.abs(byId['talk-a'].duration - 6) < 1e-6,
    JSON.stringify([byId['talk-a'].time, byId['talk-a'].duration]));
  ok('C3 A nod-a 后移到 18 且与 talk 零重叠',
    Math.abs(byId['nod-a'].time - 18) < 1e-6
    && 12 + 6 <= byId['nod-a'].time + 1e-6,
    JSON.stringify(byId['nod-a'].time));
  ok('C4 B nod-b 保留在 13（未被推出对白窗）',
    Math.abs(byId['nod-b'].time - 13) < 1e-6,
    JSON.stringify(byId['nod-b'].time));
  ok('C5 fade_out 从 30 平移到 35.5，不再早于下游动作',
    Math.abs(fade.time - 35.5) < 1e-6,
    JSON.stringify(fade.time));
}

console.log('D. 撤销与幂等');
{
  const undone = undoTimingBatch(host);
  const byId = {};
  for (const track of host.tracks) for (const n of track.nodes) byId[n.id] = n;
  const fade = host.cameraTrack.nodes.find((n) => n.id === 'fade-end');
  ok('D1 整批撤销恢复基线（talk 0.5 / nod-a 12.5 / nod-b 13 / fade 30）',
    undone.ok === true
    && Math.abs(byId['talk-a'].duration - 0.5) < 1e-6
    && Math.abs(byId['nod-a'].time - 12.5) < 1e-6
    && Math.abs(byId['nod-b'].time - 13) < 1e-6
    && Math.abs(fade.time - 30) < 1e-6,
    JSON.stringify({ talk: byId['talk-a'].duration, a: byId['nod-a'].time, b: byId['nod-b'].time, fade: fade.time }));

  // 重新应用后再规划：缺口已闭合，不应再产生延长/ripple。
  const plan2 = buildMacroPlaybackAutoPlan(host, { convergeId: 'g1', cues: CUE });
  applyMacroPlaybackAutoPlan(host, plan2, { allowConfirmation: true, allowRipple: true });
  const plan3 = buildMacroPlaybackAutoPlan(host, { convergeId: 'g1', cues: CUE });
  ok('D2 再次规划无 shift 操作（幂等）',
    !plan3.operations.some((op) => op.op === 'timing.shiftTimelineRange'),
    JSON.stringify(plan3.operations.map((op) => op.op)));
}

console.log(JSON.stringify({ judgment: 'P-w18-2-dialogue-window-ripple', passed, failed }));
process.exitCode = failed ? 1 : 0;
