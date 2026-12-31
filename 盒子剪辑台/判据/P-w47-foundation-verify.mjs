/**
 * P-w47-foundation-verify
 *
 * WP47 底座复核四项局部修复的离线回归判据（纯 Node，sideEffect=none）：
 * 1. 相机非零 roll 改为绕视线轴四元数后乘，不再用 Euler XYZ 的 rotation.z；
 * 2. 自动配对（autoBindCombatPairs，含 proposal-fallback 兜底）尊重武器卡片预设白名单；
 *    显式 bindCombatNodes / combatRelations 仍允许非预设组合，但在 preflight / applied 结果
 *    透出 cardPreset 与 weapon-pair-outside-card-preset 旁路诊断，不改变几何预检 status；
 * 3. CLI/适配层 combat curve set 透传四键包络参数（approachEnvelope/speedCap/peakFrac/maxPeakDelta），
 *    输出与服务层 setCombatEdgeDualAxisCurve 同源，且拒绝缺 approachSpeed 的空包络误清空曲线；
 * 4. W9 对白承载不再自动拉长带自然动作弧的表演手势（natural-performance-window），
 *    字幕作画面提示、不触发时长延长和下游涟漪；talk、显式 dialogueCarrier 标记与手动时长编辑不变。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { CameraController } from '../js/cinematic.js?v=202612292140';
import {
  matchWeaponCardPreset,
} from '../js/w10-pair-presets.mjs?v=202612292140';
import {
  autoBindCombatPairs,
  bindCombatNodes,
  preflightCombatEdge,
  setCombatEdgeDualAxisCurve,
} from '../js/combat-pair-service.mjs?v=202612292140';
import { setCombatCurveForHost, setCombatCurveCommand, combatMutationHelp } from '../lib/cli-combat-mutations.mjs?v=202612292140';
import { resolvePairEngagement } from '../js/w10-engagement-profile.mjs?v=202612292140';
import { resolveDurationExtensionDecision } from '../js/duration-contract.mjs?v=202612292140';
import { buildDialogueTimingPlan } from '../js/dialogue-timing-plan.mjs?v=202612292140';
import { projectTimeline } from '../js/interchange/timeline-projection.mjs?v=202612292140';
import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: Boolean(cond), detail });
  if (!cond) console.log('  x', name, detail ? `-> ${detail}` : '');
}

// ── A. 非零相机滚转四元数化 ────────────────────────────────────────────────
const rollCam = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 500);
const rollCtrl = new CameraController(rollCam);
rollCtrl.hardCut([3, 19.2, 4], [0, 16.8, 0], 55);
const qBeforeZeroRoll = rollCam.quaternion.clone();
rollCtrl.roll = 0;
rollCtrl._applyRoll();
check('零 roll 不改动 lookAt 四元数（仅浮点精度误差）', rollCam.quaternion.angleTo(qBeforeZeroRoll) < 1e-6);

let maxRollErr = 0;
let maxForwardDrift = 0;
let minUpTilt = Infinity;
let maxUpTilt = 0;
const rollRad = 0.35;
for (let deg = 0; deg < 360; deg += 15) {
  const az = (deg * Math.PI) / 180;
  rollCtrl.hardCut([Math.cos(az) * 4.5, 19.4, Math.sin(az) * 4.5], [0, 16.8, 0], 55);
  const q0 = rollCam.quaternion.clone();
  const forward0 = new THREE.Vector3(0, 0, -1).applyQuaternion(q0);
  const up0 = new THREE.Vector3(0, 1, 0).applyQuaternion(q0);
  rollCtrl.roll = rollRad;
  rollCtrl._applyRoll();
  maxRollErr = Math.max(maxRollErr, Math.abs(rollCam.quaternion.angleTo(q0) - rollRad));
  const forward1 = new THREE.Vector3(0, 0, -1).applyQuaternion(rollCam.quaternion);
  const up1 = new THREE.Vector3(0, 1, 0).applyQuaternion(rollCam.quaternion);
  maxForwardDrift = Math.max(maxForwardDrift, forward0.distanceTo(forward1));
  const tilt = up0.angleTo(up1);
  minUpTilt = Math.min(minUpTilt, tilt);
  maxUpTilt = Math.max(maxUpTilt, tilt);
}
check('全 24 方位非零滚转相对角误差 < 1e-6 rad', maxRollErr < 1e-6, `maxErr=${maxRollErr}`);
check('滚转不改变视线朝向 forward（漂移 < 1e-9）', maxForwardDrift < 1e-9, `maxDrift=${maxForwardDrift}`);
check('up 向量绕视轴倾斜角恒等于 roll 设定值（含俯仰机位）', Math.abs(minUpTilt - rollRad) < 1e-6 && Math.abs(maxUpTilt - rollRad) < 1e-6, `min=${minUpTilt} max=${maxUpTilt}`);

const cinematicSrc = fs.readFileSync(path.join(ROOT, 'js', 'cinematic.js'), 'utf8');
const rollMethodMatch = cinematicSrc.match(/_applyRoll\(\)\s*\{[\s\S]*?\n  \}/);
check('_applyRoll 源码为四元数 multiply 且不再写 rotation.z', Boolean(rollMethodMatch)
  && rollMethodMatch[0].includes('quaternion.multiply')
  && !rollMethodMatch[0].includes('rotation.z = this.roll'), rollMethodMatch ? rollMethodMatch[0] : 'missing');

// ── B. 自动配对白名单 + 显式组合旁路诊断 ───────────────────────────────────
const presetMatchHit = matchWeaponCardPreset('thrust_step', 'sword_parry');
const presetMatchMiss = matchWeaponCardPreset('thrust_step', 'pin_press');
const presetMatchMultiDefense = matchWeaponCardPreset('thrust_step', 'low_stop');
const presetMatchUnarmed = matchWeaponCardPreset('kick', 'dodge');
check('matchWeaponCardPreset 合法武器组合 match=true', presetMatchHit.applies === true && presetMatchHit.match === true && presetMatchMultiDefense.match === true);
check('matchWeaponCardPreset 非预设武器组合 match=false 且带推荐表', presetMatchMiss.applies === true && presetMatchMiss.match === false && presetMatchMiss.recommendedDefenses.includes('sword_parry'));
check('matchWeaponCardPreset 非预设表徒手组合 applies=false 不误判', presetMatchUnarmed.applies === false && presetMatchUnarmed.match === true);

const makePairTracks = (attackType, defenseType, attackTime = 2, defenseTime = 2.2) => ({
  tracks: [
    { id: 'A', nodes: [{ id: 'atk1', type: attackType, time: attackTime, duration: 2 }] },
    { id: 'B', nodes: [{ id: 'def1', type: defenseType, time: defenseTime, duration: 2 }] },
  ],
});

const nonPresetHost = makePairTracks('overhead_swing', 'low_stop');
const nonPresetAuto = autoBindCombatPairs(nonPresetHost, { source: 'wp47-test' });
check('自动配对不再把武器攻招配到非卡片预设防守（0 applied）', nonPresetAuto.applied.length === 0 && (nonPresetHost._w10Combat?.edges || []).length === 0, JSON.stringify(nonPresetAuto.applied));
check('自动配对排除非预设组合时给出可读 advisories（含被排除项与推荐表）', nonPresetAuto.advisories.some((a) => a.code === 'weapon-pair-outside-card-preset' && a.excludedDefenseTypes.includes('low_stop') && a.recommendedDefenses.length > 0));

const explicitNonPreset = bindCombatNodes(nonPresetHost, { attackNodeId: 'atk1', defenseNodeId: 'def1' });
check('显式 bindCombatNodes 非预设组合仍按原合同允许绑定', explicitNonPreset.ok === true && explicitNonPreset.edge !== null);
check('显式绑定结果的 feasibility.cardPreset.match=false 且带旁路 advisories', explicitNonPreset.feasibility?.cardPreset?.match === false && explicitNonPreset.feasibility?.advisories?.[0]?.code === 'weapon-pair-outside-card-preset');
const preNonPreset = preflightCombatEdge(nonPresetHost, explicitNonPreset.edge.id, {});
check('preflight 返回 cardPreset 字段且保留几何预检 status 字段', preNonPreset.cardPreset?.match === false && typeof preNonPreset.status === 'string' && Array.isArray(preNonPreset.advisories));

const goodPresetHost = makePairTracks('thrust_step', 'sword_parry');
const goodPresetAuto = autoBindCombatPairs(goodPresetHost, { source: 'wp47-test' });
check('合法武器预设组合自动配对照常建立 1 条边且无 advisories', goodPresetAuto.applied.length === 1 && goodPresetAuto.advisories.length === 0);

const unarmedHost = makePairTracks('kick', 'dodge');
const unarmedAuto = autoBindCombatPairs(unarmedHost, { source: 'wp47-test' });
check('徒手 kick+dodge 自动配对不受影响', unarmedAuto.applied.length === 1);

const legacyThrownHost = makePairTracks('throw_heavy', 'sword_parry');
const legacyThrownBind = bindCombatNodes(legacyThrownHost, { attackNodeId: 'atk1', defenseNodeId: 'def1' });
check('P-w21 既有合同：throw_heavy+sword_parry 显式绑定与 thrown 模式保留', legacyThrownBind.ok === true && resolvePairEngagement('throw_heavy', 'sword_parry').mode === 'thrown');

const legacyBatchHost = makePairTracks('overhead_swing', 'parry_kick');
const legacyBatchBind = bindCombatNodes(legacyBatchHost, { attackNodeId: 'atk1', defenseNodeId: 'def1' });
check('P-w14 既有合同：overhead_swing+parry_kick 显式绑定保留', legacyBatchBind.ok === true);

// 显式关系时间偏差过大落空后，proposal-fallback 自动兜底也不应“各挑各的”重配非预设组合。
const player = createHeadlessCutPlayer().player;
player.importMacroLanguage([
  '[场景]', 'type=plains', 'time=day', 'duration=30', '',
  '[人物A]', 'skin=hero pos=-1,0,0', '10: overhead_swing dur=2 target=B', '',
  '[人物B]', 'skin=guard pos=1,0,0', '10: low_stop dur=2 target=A', '',
].join('\n'));
const proposalRes = player.applyCombatRelationsFromProposal([{
  id: 'rel_off',
  attacker: 'A',
  defender: 'B',
  attackAction: 'overhead_swing',
  defenseAction: 'low_stop',
  attackTime: 25,
  defenseTime: 25,
}], { timeTolerance: 0.2 });
check('proposal-fallback 对落空显式关系不再用自动配对把非预设组合“各挑各的”配上', proposalRes.fallbackUsed === true
  && (player._w10Combat?.edges || []).length === 0, JSON.stringify({ skipped: proposalRes.skipped.length, edges: (player._w10Combat?.edges || []).length, fallback: proposalRes.fallbackSummary }));

// ── C. CLI / 适配层四键包络参数透传 ────────────────────────────────────────
const curveHost = makePairTracks('thrust_step', 'sword_parry');
const curveBind = bindCombatNodes(curveHost, { attackNodeId: 'atk1', defenseNodeId: 'def1', distance: 2.2 });
const curveEdgeId = curveBind.edge.id;
const envelopeOpts = {
  edgeId: curveEdgeId,
  approachSpeed: 1.6,
  separateSpeed: 1.2,
  approachEnvelope: true,
  speedCap: 2.5,
  peakFrac: 0.5,
  maxPeakDelta: 1.0,
  before: 0.8,
  after: 0.7,
};
const curveForHost = setCombatCurveForHost(curveHost, envelopeOpts);
check('setCombatCurveForHost 四键包络生成 4 个距离键且保留双轴 speed 读数', curveForHost.ok === true
  && curveForHost.keys.length === 4
  && curveForHost.axes?.approach?.speed === 1.6
  && curveForHost.axes?.separate?.speed === 1.2, JSON.stringify(curveForHost.keys));

const serviceHost = makePairTracks('thrust_step', 'sword_parry');
const serviceBind = bindCombatNodes(serviceHost, { attackNodeId: 'atk1', defenseNodeId: 'def1', distance: 2.2 });
setCombatEdgeDualAxisCurve(serviceHost, serviceBind.edge.id, {
  approachSpeed: envelopeOpts.approachSpeed,
  separateSpeed: envelopeOpts.separateSpeed,
  approachEnvelope: true,
  speedCap: envelopeOpts.speedCap,
  peakFrac: envelopeOpts.peakFrac,
  maxPeakDelta: envelopeOpts.maxPeakDelta,
  before: envelopeOpts.before,
  after: envelopeOpts.after,
});
check('适配层 setCombatCurveForHost 与服务层 setCombatEdgeDualAxisCurve 输出键完全同源',
  JSON.stringify(curveForHost.keys) === JSON.stringify(serviceHost._w10Combat.edges[0].distanceKeys));

const commandPlayer = createHeadlessCutPlayer().player;
commandPlayer.importMacroLanguage([
  '[场景]', 'type=plains', 'time=day', 'duration=20', '',
  '[人物A]', 'skin=hero pos=-1,0,0', '2: thrust_step dur=2 target=B', '',
  '[人物B]', 'skin=guard pos=1,0,0', '2.2: sword_parry dur=2 target=A', '',
].join('\n'));
const cmdAtkNode = commandPlayer.tracks.find((t) => t.id === 'A').nodes[0];
const cmdDefNode = commandPlayer.tracks.find((t) => t.id === 'B').nodes[0];
const cmdBind = bindCombatNodes(commandPlayer, { attackNodeId: cmdAtkNode.id, defenseNodeId: cmdDefNode.id, distance: 2.2 });
const projectText = JSON.stringify(commandPlayer.exportProjectDocument({ name: 'wp47-curve-test' }));
const curveCmd = setCombatCurveCommand(projectText, { ...envelopeOpts, edgeId: cmdBind.edge.id });
check('setCombatCurveCommand 全链（建对→导出→重导校验→写回）透传四键成功',
  curveCmd.code === 0 && curveCmd.result?.ok === true && curveCmd.result?.keys?.length === 4,
  JSON.stringify({ code: curveCmd.code, keys: curveCmd.result?.keys?.length }));

const noSpeedRes = setCombatCurveForHost(curveHost, { edgeId: curveEdgeId, approachEnvelope: true });
check('缺 --approach-speed 的 --approach-envelope 返回明确错误且不抹掉原曲线', noSpeedRes.ok === false
  && noSpeedRes.code === 'approach-envelope-requires-speed'
  && curveHost._w10Combat.edges[0].distanceKeys.length === 4);

const badNumRes = setCombatCurveForHost(curveHost, { ...envelopeOpts, speedCap: 'not-a-number' });
check('非数字 speedCap 被适配层拦截且不改原曲线', badNumRes.ok === false && curveHost._w10Combat.edges[0].distanceKeys.length === 4);

const mutHelp = combatMutationHelp();
check('combatMutationHelp 完整列出四键包络四个参数', mutHelp.includes('--approach-envelope')
  && mutHelp.includes('--speed-cap') && mutHelp.includes('--peak-frac') && mutHelp.includes('--max-peak-delta'));

const cliSrc = fs.readFileSync(path.join(ROOT, 'cli.mjs'), 'utf8');
check('cli.mjs 布尔旗标解析与 curveOptions 均接上四键包络参数', cliSrc.includes("arg === '--approach-envelope'")
  && cliSrc.includes("approachEnvelope: values.approachEnvelope === true")
  && cliSrc.includes("speedCap: numberOrUndefined(values['--speed-cap'])")
  && cliSrc.includes("peakFrac: numberOrUndefined(values['--peak-frac'])")
  && cliSrc.includes("maxPeakDelta: numberOrUndefined(values['--max-peak-delta'])"));

// ── D. W9 自然表演手势不被对白自动拉长 ──────────────────────────────────────
const gestureDecision = resolveDurationExtensionDecision({ type: 'look_around', node: { duration: 2.75 }, asDialogueCarrier: true });
check('asDialogueCarrier=true 时 look_around 返回 gesture-not-dialogue-carrier 阻断', gestureDecision.blocked === true && gestureDecision.code === 'gesture-not-dialogue-carrier');
const manualDecision = resolveDurationExtensionDecision({ type: 'look_around', node: { duration: 2.75 } });
check('非对白用途的通用时长编辑（asDialogueCarrier 未传）不受影响', manualDecision.op === 'timing.setNodeDuration');
const optInDecision = resolveDurationExtensionDecision({ type: 'look_around', node: { duration: 2.75, asDialogueCarrier: true }, asDialogueCarrier: true });
check('节点显式声明 asDialogueCarrier=true 时允许按对白窗口处理', optInDecision.blocked !== true);

function makePlanForType(nodeType, extraNodeProps = {}) {
  const host = {
    tracks: [{ id: 'A', label: 'A', nodes: [{ id: 'n_a1', type: nodeType, time: 0, duration: 2.75, ...extraNodeProps }] }],
    cameraTrack: { nodes: [] },
    subtitles: [],
  };
  const proj = projectTimeline(host);
  const cues = [{ cueId: 's1', captionId: 's1', start: 0.2, end: 3.25, speaker: '旁白', speakerId: 'A', text: '开场旁白测试句子' }];
  return buildDialogueTimingPlan(
    { projection: proj, cues, tracks: host.tracks },
    { extendAction: 'allow', ripple: 'allow', usePlaybackPolicies: false },
  );
}

const gesturePlan = makePlanForType('look_around');
const gestureOps = gesturePlan.operations.map((op) => op.op);
check('look_around 规划不产生 setNodeDuration 与下游 shift 操作', !gestureOps.includes('timing.setNodeDuration') && !gestureOps.includes('timing.shiftTimelineRange'), JSON.stringify(gestureOps));
check('look_around 跳过原因是字幕作画面提示而非阻塞错误', gesturePlan.status !== 'blocked' && gesturePlan.gaps.some((g) => g.skippedAsDialogueCarrier === true && g.reasons.includes('gesture-not-dialogue-carrier')), JSON.stringify(gesturePlan.status));
check('talk 对白承载仍正常生成承载操作（不受手势规则影响）', makePlanForType('talk').operations.length > 0);
check('face/nod 说话伴随动作保留 W15 既定对白承载合同不被误伤', resolveDurationExtensionDecision({ type: 'face', node: { duration: 2 }, asDialogueCarrier: true }).blocked !== true
  && makePlanForType('nod').operations.some((op) => op.op === 'timing.setNodeDuration'));
{
  const hostSub = {
    tracks: [{ id: 'A', label: 'A', nodes: [{ id: 'n_a1', type: 'look_around', time: 0, duration: 2.75 }] }],
    cameraTrack: { nodes: [] },
    subtitles: [{ id: 's1', time: 0.2, duration: 0.5, speaker: 'A', text: '开场旁白测试句子' }],
  };
  const projSub = projectTimeline(hostSub);
  const planSub = buildDialogueTimingPlan(
    { projection: projSub, cues: [{ cueId: 's1', captionId: 's1', start: 0.2, end: 3.25, speaker: '旁白', speakerId: 'A', text: '开场旁白测试句子' }], tracks: hostSub.tracks, subtitles: hostSub.subtitles },
    { extendAction: 'allow', ripple: 'allow', usePlaybackPolicies: false },
  );
  const subOps = planSub.operations.map((op) => op.op);
  check('look_around 跳过拉长但不吞掉字幕自身区间对齐 alignSubtitleRange', subOps.includes('timing.alignSubtitleRange') && !subOps.includes('timing.setNodeDuration'), JSON.stringify(subOps));
}

const pass = results.filter((r) => r.ok).length;
const failed = results.length - pass;
console.log(`P-w47-foundation-verify: ${pass}/${pass + failed} 通过 ${pass} / 失败 ${failed}`);
console.log(JSON.stringify({ judgment: 'P-w47-foundation-verify', passed: pass, failed }));
process.exit(failed ? 1 : 0);
