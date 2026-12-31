#!/usr/bin/env node
/**
 * P-w9-coverage-event-model.mjs — W9-06-S0
 *
 * 验证对白覆盖编译器依赖的最小现有相机模型：
 * 一个 copyOf/lane 角度绑定可被多个不同时间的 cut 事件引用；
 * createCopy() 的 lane_busy 是“创建角度副本”的占用校验，不是剪辑事件幂等 upsert。
 *
 * 不启动浏览器、不验证 WebGL 实际画面；播放期 seek/取景仍需真实浏览器 E2E。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const playerMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href));
const macroMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/macro-system.js')).href));
const projectionMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/interchange/timeline-projection.mjs')).href));
const fixtureMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/testing-w8-dual-shot.mjs')).href));

const { CutPlayer } = playerMod;
const { parseMacroLanguage } = macroMod;
const { projectTimeline } = projectionMod;
const { createDualShotPlayer, W8_FIXTURE_CONVERGE_ID } = fixtureMod;

CutPlayer.prototype._init = function initW9CoverageEventModel() {};

let passed = 0;
let failed = 0;
function ok(condition, label, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}
const approx = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

const { player, ids } = createDualShotPlayer(CutPlayer);
player.tailDuration = 30;

const first = player.createCopy(ids.faceA, 1);
ok(first.ok === true, 'S0-1 首个角度绑定可由 createCopy(lane=1) 创建', JSON.stringify(first));
if (first.node) first.node.convergeId = W8_FIXTURE_CONVERGE_ID;

const repeated = player.createCopy(ids.faceA, 1);
ok(repeated.ok === false && repeated.reason === 'lane_busy',
  'S0-2 createCopy 同动作同 lane 再次创建被拒；它不是按对白切点插入事件的 API',
  JSON.stringify(repeated));

const turnCuts = [
  { at: 2.4, duration: 0.7, turn: 'turn-b-1' },
  { at: 3.1, duration: 0.8, turn: 'turn-a-2' },
].map(({ at, duration, turn }) => {
  const cam = player.addCameraNode({
    type: 'cut',
    duration,
    copyOf: ids.faceA,
    lane: 1,
    subject: 'A',
    shotType: 'MEDIUM',
    anchor: 'upper',
  }, at);
  // addCameraNode 当前不搬运 convergeId/recipe 元数据（与既有 createDualShotPlayer 相同），
  // 调用方需在节点创建后显式赋值；S0 先锁定真实行为，不在本切片扩展相机写入白名单。
  if (cam) {
    cam.convergeId = W8_FIXTURE_CONVERGE_ID;
    cam.recipe = 'w9-coverage-event-probe';
    cam.w9TurnProbe = turn;
  }
  return cam;
});

ok(turnCuts.every(Boolean), 'S0-3 addCameraNode 允许在不同对白切点写入同一 copyOf/lane 的多个相机事件',
  JSON.stringify(turnCuts));

const eventNodes = player.cameraTrack.nodes.filter((n) => n.copyOf === ids.faceA && n.lane === 1);
ok(eventNodes.length === 3
  && eventNodes.every((n) => player.evaluateCopyValidity(n).ok),
  'S0-4 三个不同时间的相机事件均通过现有 copyOf 来源/汇流有效性校验',
  JSON.stringify(eventNodes.map((n) => ({ time: n.time, validity: player.evaluateCopyValidity(n) }))));

const macroText = player.exportMacroLanguage();
const reparsed = parseMacroLanguage(macroText);
const macroCuts = (reparsed.cameras || reparsed.camera || [])
  .filter((c) => c.copyOf === ids.faceA && Number(c.lane) === 1)
  .sort((a, b) => a.time - b.time);

ok(macroCuts.length === 3
  && macroCuts.every((c, i) => approx(c.time, [1, 2.4, 3.1][i]))
  && macroCuts.every((c) => c.convergeId === W8_FIXTURE_CONVERGE_ID),
  'S0-5 宏文本导出/解析保留同一角度绑定上的多个切点时间与 convergeId',
  JSON.stringify(macroCuts.map((c) => ({ time: c.time, copyOf: c.copyOf, lane: c.lane, convergeId: c.convergeId }))));

const projection = projectTimeline(reparsed);
const projectedCuts = (projection.effective?.cuts || [])
  .filter((c) => c.copyOf === ids.faceA)
  .sort((a, b) => a.start - b.start);
const offsets = projectedCuts.map((c) => c.metadata?.offsetFromSource);

ok(projectedCuts.length >= 3
  && [0, 1.4, 2.1].every((expected) => offsets.some((actual) => approx(actual, expected, 1e-3))),
  'S0-6 timeline projection 能把对白切点表达为相对同一源动作的 offset 区间',
  JSON.stringify(projectedCuts.map((c) => ({ start: c.start, end: c.end, offset: c.metadata?.offsetFromSource }))));

player.setNodeTime(ids.faceA, 1.2);
const shiftedTimes = player.cameraTrack.nodes
  .filter((n) => n.copyOf === ids.faceA && n.lane === 1)
  .map((n) => n.time)
  .sort((a, b) => a - b);

ok([1.2, 2.6, 3.3].every((expected, i) => approx(shiftedTimes[i], expected)),
  'S0-7 源动作整体移动时，既有 setNodeTime 按偏移守恒移动全部切点事件',
  JSON.stringify(shiftedTimes));

const removed = player.removeCopy(turnCuts[0].id);
const remaining = player.cameraTrack.nodes.filter((n) => n.copyOf === ids.faceA);
ok(removed === true
  && player.findNode(ids.faceA)
  && remaining.length === 2
  && remaining.every((n) => n.id !== turnCuts[0].id),
  'S0-8 删除单个切点事件不删除源动作和同一绑定上的其他事件',
  JSON.stringify({ removed, remaining: remaining.map((n) => n.time) }));

console.log(`\n${failed === 0 ? 'PASS' : 'FAIL'} P-w9-coverage-event-model: ${passed}/${passed + failed}`);
process.exitCode = failed ? 1 : 0;
