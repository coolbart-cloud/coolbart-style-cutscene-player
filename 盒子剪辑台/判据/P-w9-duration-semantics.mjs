/**
 * P-w9-duration-semantics.mjs
 * W9-00 时长语义分类器专项判据。
 *
 * 运行：node 判据/P-w9-duration-semantics.mjs
 */
import assert from 'node:assert/strict';

const root = new URL('../', import.meta.url);
const semantics = await import(new URL('js/duration-semantics.mjs', root));
const registry = await import(new URL('js/node-registry.js', root));

const {
  DURATION_SEMANTICS_SCHEMA,
  cameraDurationConsumed,
  classifyDurationConsumer,
  auditNodeDuration,
} = semantics;
const { getActionMeta } = registry;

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

console.log('A. 模块契约');
eq(DURATION_SEMANTICS_SCHEMA, 'voxel.w9-duration-semantics/v1', 'schema 版本固定');
ok(typeof classifyDurationConsumer === 'function', '导出 classifyDurationConsumer');
ok(typeof auditNodeDuration === 'function', '导出 auditNodeDuration');
ok(typeof cameraDurationConsumed === 'function', '导出纯相机门控函数');

console.log('B. 循环走位与一次性位移');
const walkMeta = getActionMeta('walk');
const walk = classifyDurationConsumer('walk', walkMeta);
eq(walk.durationRole, 'locomotion-path-window', 'walk 归类为路径/步态窗口');
eq(walk.movement, true, 'walk 标记 movement');
eq(walk.oneshot, false, 'walk 标记非 oneshot');
eq(walk.safeStrategies.length, 0, '未验证自动策略前不把 walk 标为安全变速/循环');
ok(walk.candidateStrategies.includes('speed-scale'), 'walk 保留 speed-scale 候选');
ok(walk.candidateStrategies.includes('loop'), 'walk 保留 loop 候选');
ok(walk.risks.some((x) => x.includes('speed')), 'walk 风险包含路径速度派生');
ok(walk.evidence.some((x) => x.includes('walking.js')), 'walk 证据指向步态消费者');

const run = classifyDurationConsumer('run', getActionMeta('run'));
eq(run.durationRole, 'locomotion-path-window', 'run 与 walk 同类');

const fly = classifyDurationConsumer('fly', getActionMeta('fly'));
eq(fly.durationRole, 'oneshot-path-window', 'fly 归类为一次性路径窗口');
eq(fly.movement, true, 'fly 是 movement');
eq(fly.oneshot, true, 'fly 是 oneshot');
eq(fly.safeStrategies.length, 0, 'fly 不默认承诺末帧保持或自动变速安全');

console.log('C. hitAt 与 propScript 混合事件模型');
const thrustMeta = getActionMeta('thrust_step');
ok(Number.isFinite(thrustMeta.hitAt), '真实 thrust_step 注册表存在 hitAt');
ok(Array.isArray(thrustMeta.propScript) && thrustMeta.propScript.length > 0, '真实 thrust_step 注册表存在 propScript');
const thrust = classifyDurationConsumer('thrust_step', thrustMeta);
eq(thrust.durationRole, 'keyed-performance-window', '武器动作归类为关键事件表演窗口');
eq(thrust.hasHitAt, true, '分类结果暴露 hasHitAt');
eq(thrust.hasPropScript, true, '分类结果暴露 hasPropScript');
eq(thrust.safeStrategies.length, 0, '关键事件动作没有已验证的自动时长策略');
ok(thrust.risks.some((x) => x.includes('hitAt')), '风险区分 hitAt 时间模型');
ok(thrust.risks.some((x) => x.includes('propScript-at')), '风险区分 propScript.at 时间模型');
// W11 WP-05 / D7：hold-tail 已由 playback-time-map + data-action 消费，不再只是禁用候选。
ok(thrust.candidateOperations.includes('timing.holdNodeTail'), 'hold-tail 保留在关键表演窗口操作集');
eq(thrust.holdTailStatus, 'implemented', 'hold-tail 状态已从候选演进为已实现');
ok(/playback-time-map/.test(thrust.holdTailConsumer || '')
  && /data-action\.js/.test(thrust.holdTailConsumer || ''),
  'hold-tail 证据指向 W11 时间映射与播放消费模块');

const auditedThrust = auditNodeDuration(
  { id: 'a1', type: 'thrust_step', duration: 6 },
  thrustMeta,
);
eq(auditedThrust.durationValid, true, '正数 duration 合法');
eq(auditedThrust.hitAt, thrustMeta.hitAt, '审计保留归一化 hitAt');
eq(auditedThrust.hitTimingModel.unit, 'normalized-progress', 'hitAt 单位是归一化进度');
eq(auditedThrust.propScript.eventCount, thrustMeta.propScript.length, '审计统计 propScript 事件数');
ok(Number.isFinite(auditedThrust.propScript.maxAuthoredOffsetSec), '审计计算 propScript 最大作者时间水平');

const customPropAudit = auditNodeDuration(
  { type: 'custom_keyed' },
  {
    propScript: [
      { at: 0.2, act: 'fly', duration: 0.6 },
      { at: 1.0, act: 'focus' },
    ],
  },
);
eq(customPropAudit.propScript.maxAuthoredOffsetSec, 1.0, 'propScript 最大结束时间考虑 at 与自身 duration');

console.log('D. 相机过渡与硬切覆盖边界');
eq(cameraDurationConsumed({ type: 'cut' }), false, '无运动/机位/rig/跟随关系的 cut 不消费过渡 duration');
eq(
  cameraDurationConsumed({ type: 'cut', isMovement: true, azimuthEnd: 2 }),
  true,
  '带终点机位的运动 cut 消费 duration',
);
eq(cameraDurationConsumed({ type: 'cut', rig: 'dolly' }), true, '带 rig 的 cut 消费 duration');
eq(cameraDurationConsumed({ type: 'shot', relation: 'follows' }), true, 'follows 镜头消费 duration');
eq(cameraDurationConsumed({ type: 'move' }), true, '非 cut/shot 相机类型沿用现有默认消费门');

const hardCut = classifyDurationConsumer('cut', {}, {
  consumerKind: 'camera',
  durationConsumed: false,
});
eq(hardCut.durationRole, 'camera-coverage-boundary', '硬切归类为覆盖边界而非过渡时长');
eq(hardCut.safeStrategies.length, 0, '硬切 duration 不被当作有效镜头长度');
ok(hardCut.candidateOperations.includes('timing.shiftTimelineRange'), '覆盖问题进入区间移动/切点操作');
ok(hardCut.candidateOperations.includes('coverage.upsertCameraShot'), '覆盖问题可进入镜头覆盖编译操作');

const movingCam = classifyDurationConsumer('move', {}, {
  consumerKind: 'camera',
  durationConsumed: true,
});
eq(movingCam.durationRole, 'camera-transition-duration', '运动相机归类为过渡时长');
ok(movingCam.safeStrategies.includes('window-only'), '已确认过渡窗口可做窗口字段写入，但不代表覆盖区间');
ok(movingCam.risks.some((x) => x.includes('effective-shot-coverage')), '明确有效覆盖来自投影');

console.log('E. 字幕显示窗口');
const subtitle = auditNodeDuration({
  id: 's1',
  time: 2.5,
  speaker: 'A',
  text: '你好',
  duration: 1.25,
  durationSource: 'explicit',
});
eq(subtitle.consumerKind, 'subtitle', '由 speaker/text 结构识别字幕');
eq(subtitle.durationRole, 'subtitle-display-window', '字幕归类为显示窗口');
ok(subtitle.safeStrategies.includes('window-only'), '字幕 duration 是显示窗口');
eq(subtitle.subtitle.start, 2.5, '字幕审计开始时间');
eq(subtitle.subtitle.end, 3.75, '字幕审计结束时间');
eq(subtitle.subtitle.durationSource, 'explicit', '保留 durationSource');
ok(subtitle.risks.some((x) => x.includes('not-speech-duration')), '禁止把字幕窗口当真实语音时长');

console.log('F. 未知类型与非法时长保守处理');
const unknown = classifyDurationConsumer('definitely_not_registered', {});
eq(unknown.durationRole, 'unknown-action-consumer', '未知动作不猜成安全表演窗口');
ok(unknown.safeStrategies.includes('unknown'), '未知类型只给 unknown 保守策略');
eq(unknown.automationStatus, 'verification-required', '未知类型要求人工/播放验证');

const invalid = auditNodeDuration({ id: 'bad', type: 'walk', duration: 0 }, walkMeta);
eq(invalid.durationValid, false, '0 不是合法正时长');
eq(invalid.duration, 0, '审计保留原始数值供调用方报错');

console.log('G. 路径长度与 walk/run 速度审计');
const pathAudit = auditNodeDuration({
  type: 'walk',
  duration: 2,
  path: [[0, 0, 0], [3, 0, 4]],
}, walkMeta);
eq(pathAudit.path.pointCount, 2, '统计路径点');
eq(pathAudit.path.polylineLength, 5, '按 XZ 折线计算长度');
eq(pathAudit.path.derivedWalkSpeed, 2.5, 'walk 速度=折线长度/duration');

console.log(`\nW9-00 duration semantics: ${passed} assertions passed`);
