/**
 * P-w9-timing-plan.mjs — W9-02 对白节奏只读 Plan 判据。
 */
import assert from 'node:assert/strict';

const root = new URL('../', import.meta.url);
const timingModule = await import(new URL('js/dialogue-timing-plan.mjs', root));
const projectionModule = await import(new URL('js/interchange/timeline-projection.mjs', root));
const shotPlanModule = await import(new URL('js/dialogue-shot-plan.mjs', root));

const { buildDialogueTimingPlan, W9_TIMING_PLAN_SCHEMA } = timingModule;
const { projectTimeline } = projectionModule;
const { buildDialogueShotPlan, SHOT_PLAN_SCHEMA } = shotPlanModule;

let passed = 0;
function ok(cond, label, detail) {
  assert.ok(cond, detail ? `${label}: ${JSON.stringify(detail)}` : label);
  passed += 1;
  console.log(`  PASS ${label}`);
}
function eq(actual, expected, label) {
  assert.equal(actual, expected, `${label}: expected=${expected}, actual=${actual}`);
  passed += 1;
  console.log(`  PASS ${label}`);
}
const approx = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 1e-6;
const cue = (cueId, start, end, speaker = 'A', text = cueId) => ({ cueId, start, end, speaker, text });

function longWindowMacro() {
  return {
    tailDuration: 12,
    characters: [
      {
        id: 'A',
        actions: [
          { nodeId: 'a1', time: 4, type: 'combo', duration: 4, convergeId: 'g1' },
          { nodeId: 'after1', time: 9, type: 'wave', duration: 1, convergeId: 'g1' },
        ],
      },
    ],
    camera: [
      { id: 'grp1', time: 4, type: 'group', subjects: 'A,B', duration: 4, convergeId: 'g1' },
      { id: 'c2', time: 8, type: 'cut', duration: 1, convergeId: 'g1' },
    ],
    subtitles: [
      { id: 's1', time: 4, duration: 4, speaker: 'A', text: '长台词' },
      { id: 's2', time: 8.4, duration: 1, speaker: 'B', text: '后续字幕' },
    ],
    dependencies: [
      { id: 'dep1', from: 'a1', to: 'after1', on: 'onComplete' },
    ],
  };
}

console.log('A. 台词短于窗口：no-change 且无操作');
{
  const macro = {
    characters: [{ id: 'A', actions: [{ nodeId: 'a1', time: 4, type: 'face', duration: 4 }] }],
    camera: [{ id: 'g1', time: 4, type: 'group', subjects: 'A', duration: 4, convergeId: 'g1' }],
    subtitles: [],
  };
  const projection = projectTimeline(macro);
  const plan = buildDialogueTimingPlan({
    projection,
    cues: [cue('c1', 4.2, 5.0)],
    nodes: [{ id: 'a1', type: 'face', duration: 4 }],
    binding: { nodeId: 'a1', targetType: 'track' },
  }, { convergeId: 'g1' });

  eq(plan.schema, W9_TIMING_PLAN_SCHEMA, 'schema 固定');
  eq(plan.status, 'no-change', '状态 no-change');
  eq(plan.operations.length, 0, 'operations 为空');
  eq(plan.gaps[0].deficit, 0, 'deficit=0');
  eq(plan.readOnly, true, '只读标记');
  JSON.stringify(plan);
  ok(true, '计划可 JSON 序列化');
}

console.log('B. 台词长 1.2s：keyed 动作走 hold-tail 候选 + ripple 预览 + 需确认');
{
  const macro = longWindowMacro();
  const projection = projectTimeline(macro);
  const plan = buildDialogueTimingPlan({
    projection,
    cues: [cue('s1', 4, 9.2)],
    nodes: [{ id: 'a1', type: 'combo', duration: 4 }],
    binding: { nodeId: 'a1', targetType: 'track' },
  }, { convergeId: 'g1', ripple: 'ask' });

  eq(plan.status, 'needs-confirmation', '有 ripple 时仍需确认');
  const durationOp = plan.operations.find((op) => op.op === 'timing.holdNodeTail');
  ok(durationOp, '生成 timing.holdNodeTail 候选而不是均匀拉伸 keyed 动作');
  eq(durationOp.target.id, 'a1', '目标为绑定动作');
  ok(approx(durationOp.args.delta, 1.2), '精确 delta=1.2', durationOp.args);
  ok(approx(durationOp.args.duration, 5.2), '尾部保持窗口 duration=5.2', durationOp.args);
  eq(durationOp.reason.playback.mode, 'hold-tail', '原因记录 hold-tail 播放消费');
  eq(durationOp.risk, 'ripple', '存在下游时风险为 ripple');
  eq(durationOp.requiresConfirmation, true, 'ripple 存在时延长操作要求确认');

  const shiftOp = plan.operations.find((op) => op.op === 'timing.shiftTimelineRange');
  ok(shiftOp, '生成 shiftTimelineRange ripple 候选');
  ok(approx(shiftOp.args.delta, 1.2), 'ripple delta=1.2');
  ok(shiftOp.args.closure.nodeIds.includes('after1'), '依赖后继 after1 进入闭包', shiftOp.args.closure);
  ok(shiftOp.args.closure.captionIds.includes('s2'), '后续字幕进入影响集合', shiftOp.args.closure);
  ok(shiftOp.args.closure.cameraCopyIds.includes('c2'), '后续相机进入影响集合', shiftOp.args.closure);
  ok(shiftOp.args.closure.dependencyEdgeIds.includes('dep1'), '依赖边进入闭包', shiftOp.args.closure);
  ok(plan.gaps[0].ripple, 'gap 挂载只读 ripple 预览');
}

console.log('C. 手动锁定 duration：manual-override-conflict 且不生成写入');
{
  const macro = longWindowMacro();
  const projection = projectTimeline(macro);
  const plan = buildDialogueTimingPlan({
    projection,
    cues: [cue('s1', 4, 9.2)],
    nodes: [{ id: 'a1', type: 'combo', duration: 4, manualOverride: true }],
    binding: { nodeId: 'a1', targetType: 'track' },
  }, { convergeId: 'g1' });

  eq(plan.status, 'blocked', '锁定冲突默认 blocked');
  ok(plan.conflicts.some((x) => x.code === 'manual-override-conflict'), '返回 manual-override-conflict');
  eq(plan.operations.filter((op) => op.op === 'timing.setNodeDuration').length, 0, '未授权覆盖时不生成 duration 写入');
}

console.log('D. 无稳定绑定：binding-unresolved，不猜 id');
{
  const plan = buildDialogueTimingPlan({
    cues: [cue('c1', 4, 6)],
  }, { convergeId: 'missing-group' });

  eq(plan.status, 'needs-confirmation', '身份/绑定缺失需选择');
  ok(plan.conflicts.some((x) => x.code === 'binding-unresolved'), '返回 binding-unresolved');
  eq(plan.gaps[0].trackId, null, '不猜 trackId');
  eq(plan.gaps[0].cameraId, null, '不猜 cameraId');
  eq(plan.operations.length, 0, '无绑定不生成操作');
}

console.log('E. 重叠 cue 不删除、不合并说话内容');
{
  const cues = [cue('a', 4, 5.5, 'A', '第一句'), cue('b', 5.2, 6.4, 'B', '插话')];
  const plan = buildDialogueTimingPlan({ cues }, { convergeId: 'g-overlap' });

  ok(plan.conflicts.some((x) => x.code === 'overlapping-dialogue'), '保留 overlapping-dialogue 冲突');
  eq(plan.cueCount, 2, '两条 cue 均保留');
  eq(cues.length, 2, '输入数组未被修改');
  ok(cues[0].text === '第一句' && cues[1].text === '插话', '说话文本未被合并或删除');
}

console.log('F. 硬切相机自身 duration 短，但有效组区间较长');
{
  const macro = {
    characters: [{ id: 'A', actions: [{ nodeId: 'a1', time: 4, type: 'face', duration: 4 }] }],
    camera: [
      { id: 'grp1', time: 4, type: 'group', subjects: 'A', duration: 4, convergeId: 'g1' },
      { id: 'cut1', time: 4, type: 'cut', duration: 1, convergeId: 'g1' },
    ],
    subtitles: [],
  };
  const projection = projectTimeline(macro);
  const effectiveCut = projection.effective.cuts.find((x) => x.sourceNodeId === 'cut1');
  eq(effectiveCut.durationSource, 'group-window-close', '投影由组窗口闭合而非短 camera.duration');
  ok(approx(effectiveCut.end, 8), '有效镜头结束为 8');

  const plan = buildDialogueTimingPlan({
    projection,
    cues: [cue('c1', 4.1, 7.4)],
    nodes: [{ id: 'cut1', type: 'cut', duration: 1, convergeId: 'g1' }],
    binding: { nodeId: 'cut1', targetType: 'cameraNode' },
  }, { convergeId: 'g1' });

  eq(plan.status, 'no-change', '台词未超过有效组区间');
  eq(plan.gaps[0].availableDuration, 4, 'availableDuration 使用有效投影 4s');
  eq(plan.gaps[0].durationRole, 'camera-coverage-boundary', '硬切仍标记为覆盖边界');
  eq(plan.operations.length, 0, '不对硬切生成伪 duration 延长');
}

console.log('G. 字幕区间与 cue 边界不一致：生成对齐候选');
{
  const macro = {
    characters: [{ id: 'A', actions: [{ nodeId: 'a1', time: 4, type: 'face', duration: 2 }] }],
    camera: [{ id: 'g1', time: 4, type: 'group', subjects: 'A', duration: 2, convergeId: 'g1' }],
    subtitles: [{ id: 's1', time: 4, duration: 0.5, speaker: 'A', text: '短字幕' }],
  };
  const projection = projectTimeline(macro);
  const plan = buildDialogueTimingPlan({
    projection,
    cues: [cue('s1', 4, 5)],
    nodes: [{ id: 'a1', type: 'face', duration: 2 }],
    binding: { nodeId: 'a1', targetType: 'track' },
  }, { convergeId: 'g1' });

  const align = plan.operations.find((op) => op.op === 'timing.alignSubtitleRange');
  ok(align, '生成字幕对齐操作');
  eq(align.target.id, 's1', '目标字幕 id 稳定');
  ok(approx(align.args.end, 5), '对齐到 cue.end');
  eq(plan.status, 'needs-confirmation', '字幕改写仍需确认');
}

console.log('H. 旧 ShotPlan schema 字段不被 W9 改名');
{
  const shotPlan = buildDialogueShotPlan({
    cues: [cue('a', 4, 4.8, 'A'), cue('b', 5, 5.8, 'B')],
  }, {
    convergeId: 'g-old',
    groupWindow: { start: 4, end: 7 },
    speakerMap: { global: { A: 'lead', B: 'support' } },
  });

  eq(shotPlan.schema, SHOT_PLAN_SCHEMA, '旧 schema 不变');
  const shot = shotPlan.shots.find((item) => item.sourceCueIds.includes('a'));
  for (const key of [
    'shotId', 'start', 'end', 'speakerRole', 'shotIntent',
    'sourceCueIds', 'reactionToCueId', 'durationSource', 'laneHint', 'templateCycle',
  ]) {
    ok(Object.prototype.hasOwnProperty.call(shot, key), `旧字段存在：${key}`);
  }
  eq(shot.reactionToCueId, null, 'reactionToCueId 仍由旧模块固定为 null');

  const timing = buildDialogueTimingPlan({
    cues: [cue('a', 4, 4.8, 'A'), cue('b', 5, 5.8, 'B')],
    shotPlan,
  }, { convergeId: 'g-old' });
  eq(timing.turnCount, 2, '可消费旧 ShotPlan turns');
}

console.log('I. 动作起点晚于 cue 起点：头部偏移不重复叠加进时长');
{
  const macro = {
    characters: [{ id: 'A', actions: [{ nodeId: 'a1', time: 4.4, type: 'face', duration: 2 }] }],
    camera: [{ id: 'g1', time: 4, type: 'group', subjects: 'A', duration: 4, convergeId: 'g1' }],
    subtitles: [],
  };
  const projection = projectTimeline(macro);
  const plan = buildDialogueTimingPlan({
    projection,
    cues: [cue('c1', 4, 7)],
    nodes: [{ id: 'a1', type: 'face', duration: 2 }],
    binding: { nodeId: 'a1', targetType: 'track' },
  }, { convergeId: 'g1' });
  const durationOp = plan.operations.find((op) => op.op === 'timing.setNodeDuration');
  ok(durationOp, '尾端差 0.6s 仍生成延长候选');
  ok(approx(durationOp.args.delta, 0.6), 'delta 只含尾端差 0.6', durationOp.args);
  ok(approx(durationOp.args.duration, 2.6), '新时长 2.6（不把 0.4s 头部偏移算进去）', durationOp.args);

  const macroEnough = {
    characters: [{ id: 'A', actions: [{ nodeId: 'a1', time: 4.4, type: 'face', duration: 2.6 }] }],
    camera: [{ id: 'g1', time: 4, type: 'group', subjects: 'A', duration: 4, convergeId: 'g1' }],
    subtitles: [],
  };
  const planEnough = buildDialogueTimingPlan({
    projection: projectTimeline(macroEnough),
    cues: [cue('c1', 4, 7)],
    nodes: [{ id: 'a1', type: 'face', duration: 2.6 }],
    binding: { nodeId: 'a1', targetType: 'track' },
  }, { convergeId: 'g1' });
  eq(planEnough.operations.length, 0, '尾端已覆盖时不再因头部偏移重复生成长度候选');
}

console.log(`\nW9-02 timing plan: ${passed} assertions passed`);
