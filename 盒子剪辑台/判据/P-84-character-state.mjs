#!/usr/bin/env node
/**
 * P-84-character-state — 跨镜角色状态快照与连续性核对（第84轮 E3 · W84-1）
 *
 * 守什么：
 *   A1 模块导出：buildStoryboardStates / auditStoryboardStates / auditStoryboardIr /
 *      buildMacroStates；状态键只复用 STATE_KEYS（subject/facing/startFacing/handProps/
 *      position/target），不新增宏字段。
 *   A2 正向：上一镜持剑、下一镜空手 → 报手持物突变（定位到镜下标）。
 *   A3 正向：同角色跨镜 subject 键一致；无实质变化时状态延续（零突变报项）。
 *   A4 正向：跨镜缺失（先出现、隔镜再出现）记 state.missing，定位到镜下标。
 *   B1 负向控制：单镜输入零连续性核对项。
 *   B2 只读性：审计不回写修改入参 IR（前后深比较相等）。
 *   B3 接线：分镜管线接 auditStoryboardIr；server.mjs 透传 characterStates/stateIssues。
 *
 * 夹具为内存构造 IR；不启服务、不写仓库。sideEffect none，纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  STATE_KEYS,
  buildStoryboardStates, auditStoryboardStates, auditStoryboardIr,
  buildMacroStates,
} from '../js/converters/state-coverage-audit.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const pipelineSrc = fs.readFileSync(path.join(ROOT, 'js', 'converters', 'storyboard-ir-pipeline.js'), 'utf8');
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');

let passN = 0, failN = 0;
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const pass = (m) => { passN++; console.log('  ✓ ' + m); };

const charsAB = [
  { skin: 'hero', pos: [-4, 15, 0] },
  { skin: 'guard', pos: [4, 15, 0] },
];

/** 构造分镜 IR：shots/actions 为夹具数组；extras 透传动作侧状态槽。 */
function makeSbIr(shots, actions, characters = charsAB) {
  return { characters, beats: [{ at: 0, emotion: '对峙' }], shots, actions, subtitles: [] };
}

const snap = (o) => JSON.stringify(o);

// ── A1 导出与键集合 ──────────────────────────────────────
{
  if (typeof buildStoryboardStates === 'function' && typeof auditStoryboardStates === 'function'
    && typeof auditStoryboardIr === 'function' && typeof buildMacroStates === 'function') {
    pass('状态快照/连续性审计函数全部导出');
  } else fail('状态审计函数导出缺失');

  const expectKeys = ['subject', 'facing', 'startFacing', 'handProps', 'position', 'target'];
  if (STATE_KEYS.join(',') === expectKeys.join(',')) pass('STATE_KEYS 与工单口径一致（6 个既有键）');
  else fail(`STATE_KEYS 不符：${STATE_KEYS.join(',')}`);

  const ir = makeSbIr(
    [{ at: 0, cameraType: 'cut', subject: 'A' }],
    [{ _charIndex: 0, at: 0, actionType: 'wave', extras: { hand_right: 'sword' } }]);
  const states = buildStoryboardStates(ir).shots[0].states;
  const allKeys = new Set(Object.values(states).flatMap(e => Object.keys(e)));
  const extra = [...allKeys].filter(k => !STATE_KEYS.includes(k));
  if (!extra.length) pass('快照键全部 ∈ STATE_KEYS（无新造宏字段）');
  else fail(`快照出现新键：${extra.join(',')}`);
}

// ── A2 正向：持剑 → 空手 报突变 ───────────────────────────
{
  const ir = makeSbIr(
    [
      { at: 0, cameraType: 'cut', subject: 'A' },
      { at: 2, cameraType: 'cut', subject: 'A' },
    ],
    [
      { _charIndex: 0, at: 0, actionType: 'wave', extras: { hand_right: 'sword' } },
      { _charIndex: 0, at: 2, actionType: 'idle', extras: { hand_right: null } },
    ]);
  const issues = auditStoryboardStates(ir);
  const mut = issues.filter(i => i.code === 'state.handProps.mutation');
  if (mut.length === 1 && mut[0].shotIndex === 1 && mut[0].char === 'A') {
    pass('持剑→空手记手持物突变，定位到 shots[1]');
  } else fail(`持剑→空手未报突变：${snap(issues)}`);
}

// ── A3 正向：无实质变化延续；subject 键一致 ────────────────
{
  const ir = makeSbIr(
    [
      { at: 0, cameraType: 'cut', subject: 'A' },
      { at: 2, cameraType: 'cut', subject: 'A' },
    ],
    [
      { _charIndex: 0, at: 0, actionType: 'wave', extras: { hand_right: 'sword' } },
      { _charIndex: 0, at: 2, actionType: 'nod', extras: { hand_right: 'sword' } },
    ]);
  const issues = auditStoryboardStates(ir);
  if (issues.length === 0) pass('手持物/朝向/站位无实质变化 → 状态延续，零突变报项');
  else fail(`无实质变化却报项：${snap(issues)}`);

  const states = buildStoryboardStates(ir).shots.map(s => s.states.A);
  const subjects = states.map(e => e && e.subject);
  if (subjects.every(s => s === 'A')) pass('同角色跨镜 subject 键一致（A 复用同一身份键）');
  else fail(`subject 键跨镜不一致：${snap(subjects)}`);
}

// ── A4 正向：隔镜缺失记 state.missing ─────────────────────
{
  const ir = makeSbIr(
    [
      { at: 0, cameraType: 'cut', subject: 'A' },
      { at: 2, cameraType: 'cut', subject: 'B' },
      { at: 4, cameraType: 'cut', subject: 'A' },
    ],
    [
      { _charIndex: 0, at: 0, actionType: 'wave' },
      { _charIndex: 1, at: 2, actionType: 'nod' },
      { _charIndex: 0, at: 4, actionType: 'wave' },
    ]);
  const issues = auditStoryboardStates(ir);
  const miss = issues.filter(i => i.code === 'state.missing');
  if (miss.length === 1 && miss[0].shotIndex === 2 && miss[0].char === 'A') {
    pass('角色 A 隔镜缺失记 state.missing，定位到 shots[2]');
  } else fail(`隔镜缺失未报项：${snap(issues)}`);
}

// ── B1 负向：单镜输入零核对项 ─────────────────────────────
{
  const ir = makeSbIr(
    [{ at: 0, cameraType: 'cut', subject: 'A' }],
    [{ _charIndex: 0, at: 0, actionType: 'wave' }]);
  const issues = auditStoryboardStates(ir);
  if (issues.length === 0) pass('单镜输入零连续性核对项');
  else fail(`单镜输入报项：${snap(issues)}`);
}

// ── B2 只读性：审计前后入参 IR 深比较相等 ──────────────────
{
  const ir = makeSbIr(
    [
      { at: 0, cameraType: 'cut', subject: 'A', extras: { hand_right: 'sword' } },
      { at: 2, cameraType: 'cut', subject: 'A' },
    ],
    [
      { _charIndex: 0, at: 0, actionType: 'wave', extras: { hand_right: 'sword' } },
      { _charIndex: 0, at: 2, actionType: 'idle', extras: { hand_right: null } },
    ]);
  const before = snap(ir);
  auditStoryboardIr(ir);
  if (snap(ir) === before) pass('快照/审计不回写修改入参 IR（只读）');
  else fail('审计改写了入参 IR');
}

// ── B3 接线 ───────────────────────────────────────────────
{
  if (/auditStoryboardIr/.test(pipelineSrc)) pass('分镜管线接入 auditStoryboardIr');
  else fail('分镜管线未接状态审计');

  if (/characterStates/.test(serverSrc) && /stateIssues/.test(serverSrc)) {
    pass('server.mjs 透传状态快照与连续性报项');
  } else fail('server.mjs 未透传状态报项');
}

// ── 宏 IR 状态快照键集合 ──────────────────────────────────
{
  const macroIr = {
    camera: [{ time: 0, type: 'cut', subject: 'A' }],
    characters: [{ position: [-4, 0, 0], actions: [{ time: 0, type: 'wave', handProps: { right: 'sword' } }] }],
  };
  const states = buildMacroStates(macroIr).shots[0].states;
  const allKeys = new Set(Object.values(states).flatMap(e => Object.keys(e)));
  const extra = [...allKeys].filter(k => !STATE_KEYS.includes(k));
  if (!extra.length) pass('宏 IR 快照键同样 ∈ STATE_KEYS');
  else fail(`宏快照出现新键：${extra.join(',')}`);
}

console.log(`\n通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
