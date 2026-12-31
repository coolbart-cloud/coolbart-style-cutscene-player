/**
 * W8-12a：双人汇流确定性验收 fixture。
 *
 * 固定 Y=0、固定出生点、固定时间窗，不使用随机皮肤/地形/网络图片。
 * 与 P-w8-timeline-transaction 的最小 mock 同源，但放到共享目录供 W8-9 编排、
 * W8-12b 配方矩阵和浏览器探针复用。
 *
 * 两种用法：
 * - createDualShotHost()：纯状态对象，直接喂 projectTimeline/buildConvergenceSchedule/TimelineTransaction。
 * - createDualShotPlayer(CutPlayer)：真实 CutPlayer（调用方负责把 _init 置空），用于 addNode/addCameraNode 链。
 */

export const W8_FIXTURE_ID = 'w8-dual-shot-flat-v1';
export const W8_FIXTURE_CONVERGE_ID = 'g1';
export const W8_FIXTURE_Y = 0;

export function createDualShotHost({ leadTime = 1, dependentTime = 8, captionTime = 1.4 } = {}) {
  return {
    fixtureId: W8_FIXTURE_ID,
    tracks: [
      {
        id: 'A',
        position: [-4, W8_FIXTURE_Y, 0],
        nodes: [
          {
            id: 'walkOld', characterId: 'A', type: 'walk', time: 0, duration: 0.75,
            path: [[-4, W8_FIXTURE_Y, 0], [-1.25, W8_FIXTURE_Y, 0]],
          },
          {
            id: 'faceA', characterId: 'A', type: 'face', time: leadTime, duration: 4,
            convergeId: W8_FIXTURE_CONVERGE_ID, position: [-4, W8_FIXTURE_Y, 0], target: 'B',
          },
          {
            id: 'afterA', characterId: 'A', type: 'wave', time: dependentTime, duration: 1,
            position: [-4, W8_FIXTURE_Y, 0],
          },
        ],
      },
      {
        id: 'B',
        position: [4, W8_FIXTURE_Y, 0],
        nodes: [
          {
            id: 'reactB', characterId: 'B', type: 'reaction', time: leadTime, duration: 4,
            convergeId: W8_FIXTURE_CONVERGE_ID, position: [4, W8_FIXTURE_Y, 0],
          },
        ],
      },
      {
        id: 'C',
        position: [20, W8_FIXTURE_Y, 0],
        nodes: [
          { id: 'lateC', characterId: 'C', type: 'wave', time: 20, duration: 1, position: [20, W8_FIXTURE_Y, 0] },
        ],
      },
    ],
    cameraTrack: {
      nodes: [
        { id: 'grp1', type: 'group', group: 'A,B', subjects: 'A,B', time: leadTime, duration: 4, convergeId: W8_FIXTURE_CONVERGE_ID },
        { id: 'camF1', type: 'cut', time: leadTime, duration: 1, convergeId: W8_FIXTURE_CONVERGE_ID },
        { id: 'camF2', type: 'cut', time: leadTime + 1, duration: 1, convergeId: W8_FIXTURE_CONVERGE_ID, copyOf: 'faceA' },
        { id: 'camF3', type: 'cut', time: leadTime + 2, duration: 1, convergeId: W8_FIXTURE_CONVERGE_ID },
        { id: 'camF4', type: 'cut', time: leadTime + 3, duration: 1, convergeId: W8_FIXTURE_CONVERGE_ID },
      ],
    },
    subtitles: [
      { id: 'sub1', time: captionTime, duration: 1, speaker: 'A', text: '第一句' },
      { id: 'sub2', time: 25, duration: 1, speaker: 'C', text: '无关' },
    ],
    dependencies: [
      { id: 'dep1', from: 'faceA', to: 'reactB', on: 'onComplete', delay: 0 },
      { id: 'dep2', from: 'reactB', to: 'afterA', on: 'onComplete', delay: 0 },
    ],
    tailDuration: 30,
  };
}

/**
 * 真实 CutPlayer 构造。调用前需执行 `CutPlayer.prototype._init = function(){}`。
 * 返回 player 与关键 id，供 W8-9a 组合流程判据使用。
 */
export function createDualShotPlayer(CutPlayer, { leadTime = 1, dependentTime = 8, captionTime = 1.4 } = {}) {
  const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  player.addTrack('A');
  player.addTrack('B');

  const faceA = player.addNode('A', { type: 'face', duration: 4 }, leadTime);
  const reactB = player.addNode('B', { type: 'reaction', duration: 4 }, leadTime);
  const afterA = player.addNode('A', { type: 'wave', duration: 1 }, dependentTime);
  faceA.convergeId = W8_FIXTURE_CONVERGE_ID;
  reactB.convergeId = W8_FIXTURE_CONVERGE_ID;

  const grp = player.addCameraNode(
    { type: 'group', group: 'A,B', subjects: 'A,B', duration: 4 },
    leadTime,
  );
  grp.convergeId = W8_FIXTURE_CONVERGE_ID;

  const cameras = [];
  for (let i = 0; i < 4; i++) {
    const cam = player.addCameraNode({ type: 'cut', duration: 1 }, leadTime + i);
    cam.convergeId = W8_FIXTURE_CONVERGE_ID;
    cameras.push(cam);
  }

  const caption = player.addSubtitle(captionTime, 'A', '第一句', 1);
  player.addDependency(faceA.id, reactB.id);
  player.addDependency(reactB.id, afterA.id);

  return {
    player,
    ids: { faceA: faceA.id, reactB: reactB.id, afterA: afterA.id, group: grp.id, cameras: cameras.map(c => c.id), caption: caption.id },
  };
}

export function dualShotScheduleOptions(overrides = {}) {
  return {
    convergeId: W8_FIXTURE_CONVERGE_ID,
    moverId: 'A',
    memberIds: ['A', 'B'],
    from: [-4, W8_FIXTURE_Y, 0],
    toward: [4, W8_FIXTURE_Y, 0],
    ...overrides,
  };
}
