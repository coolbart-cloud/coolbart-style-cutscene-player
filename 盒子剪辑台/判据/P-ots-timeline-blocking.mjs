// 判据/P-ots-timeline-blocking.mjs
// 第110轮：时间线近景正反打走位规划器判据。
// 纯 Node 离线，不启服务、不引 DOM。
import assert from 'node:assert/strict';
import { planOtsTimelineBlocking } from '../js/ots-timeline-blocking.mjs?v=202612292140';

const isMove = (t) => ['walk', 'run', 'fly', 'slide', 'leap_fwd', 'leap_back', 'jump'].includes(t);
const A = 'ta', B = 'tb';
const pos = (ax, az, bx, bz) => ({ [A]: [ax, 15, az], [B]: [bx, 15, bz] });

function run(over = {}) {
  return planOtsTimelineBlocking({
    memberIds: [A, B],
    positions: pos(-4, 0, 4, 0),
    cutTime: 10,
    endTime: 14,
    surfaceY: 15,
    isMoveType: isMove,
    nodesByTrack: { [A]: [], [B]: [] },
    ...over,
  });
}

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('  ✓', name); };

ok('A 8格间距：双侧对称收敛到 ±1.25，walk 在 cut 前 0.25s 到位', () => {
  const r = run();
  assert.equal(r.changed, true);
  assert.equal(r.gapBefore, 8);
  assert.equal(r.gapAfter, 2.5);
  assert.equal(r.walks.length, 2);
  assert.deepEqual(r.walks[0].path[1].map(v => +v.toFixed(2)), [-1.25, 15, 0]);
  assert.deepEqual(r.walks[1].path[1].map(v => +v.toFixed(2)), [1.25, 15, 0]);
  // 每侧走 2.75 格 / 速度 2 = 1.375s；t0 = 10 - 0.25 - 1.375 = 8.375
  assert.ok(Math.abs(r.walks[0].time - 8.375) < 1e-6, r.walks[0].time);
  assert.ok(Math.abs(r.arrival - 9.75) < 1e-6);
  assert.ok(Number.isFinite(r.walks[0].endFacing));
});

ok('B 间距≤3：不规划、不迁移', () => {
  const r = run({ positions: pos(-1.2, 0, 1.2, 0) });
  assert.equal(r.changed, false);
  assert.equal(r.reason, 'gap-close');
  assert.equal(r.walks.length, 0);
});

ok('C cut 前时间不足：no-lead-time，不产出半截 walk', () => {
  const r = run({ cutTime: 0.5 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no-lead-time');
  assert.equal(r.walks.length, 0);
});

ok('D 走位窗被已有片段占用：walk-window-busy', () => {
  const nodes = [{ id: 'n1', type: 'talk', time: 8.0, duration: 3.0, position: [-4, 15, 0] }];
  const r = run({ nodesByTrack: { [A]: nodes, [B]: [] } });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'walk-window-busy');
  assert.equal(r.blocked.id, A);
});

ok('E cut 时仍在 walk：still-moving-at-cut', () => {
  const nodes = [{ id: 'm1', type: 'walk', time: 9.8, duration: 2.0, path: [[-4, 15, 0], [0, 15, 0]] }];
  const r = run({ nodesByTrack: { [A]: nodes, [B]: [] } });
  assert.equal(r.reason, 'still-moving-at-cut');
});

ok('F 坐姿压窗：seated-anchored', () => {
  const nodes = [{ id: 's1', type: 'sit', time: 9.9, duration: 5, position: [-4, 15, 0] }];
  const r = run({ nodesByTrack: { [A]: nodes, [B]: [] } });
  assert.equal(r.reason, 'seated-anchored');
});

ok('G 迁移集合：cut 窗内带 position 的固定节点被收集，移动节点不收集', () => {
  const talk = { id: 'talk1', type: 'talk', time: 10, duration: 4, position: [-4, 15, 0] };
  const gesture = { id: 'g1', type: 'wave', time: 11, duration: 1, position: [-4, 15, 0] };
  const move = { id: 'mv1', type: 'walk', time: 12, duration: 1, path: [[-4, 15, 0], [-3, 15, 0]] };
  const before = { id: 'old', type: 'talk', time: 5, duration: 2, position: [-4, 15, 0] };
  const r = run({ nodesByTrack: { [A]: [talk, gesture, move, before], [B]: [] } });
  const migA = r.migrations.find(m => m.trackId === A);
  assert.deepEqual(migA.nodeIds.sort(), ['g1', 'talk1']);
});

ok('H 位置缺失：position-unknown', () => {
  const r = planOtsTimelineBlocking({
    memberIds: [A, B], positions: { [A]: [0, 0, 0] }, cutTime: 10, endTime: 14, isMoveType: isMove,
  });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'position-unknown');
});

console.log(`\nP-ots-timeline-blocking: ${n}/${n} 通过`);
