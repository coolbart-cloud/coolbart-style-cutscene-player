#!/usr/bin/env node
/**
 * P-84-decision-trace — 决策理由结构化与节奏回检（第84轮 E4 · W84-4）
 *
 * 守什么：
 *   A1 导出：auditRhythmStoryboard / auditRhythmMacro / rhythmIntervalFromRules /
 *      buildShotDecision。
 *   A2 决策四段：每镜 decision 含 trigger / shotTypeBasis / alternatives / durationBasis；
 *      动作词进 trigger，景别键进 shotTypeBasis。
 *   A3 节奏三项占比可读：镜长分布（min/max/mean/median）、动作镜占比、对话镜占比。
 *   A4 节奏越界：镜长越出 W83-1 规则区间报 rhythm.duration.outOfRange，定位镜下标。
 *   B1 无依据字段留空：无景别/时长/备选机位时四段对应字段为 ''，不填默认词。
 *   B2 区间真源：rhythmIntervalFromRules 取自 rules.json rhythm 段；缺边界返回 null，不臆造。
 *   B3 接线：管线记 decision_trace / rhythm_check；server 透传 decisionTraces / rhythmStats。
 *
 * 夹具为内存构造 IR；不启服务、不写仓库。sideEffect none，纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  auditRhythmStoryboard, auditRhythmMacro, rhythmIntervalFromRules, buildShotDecision,
} from '../js/converters/trace-feedback-audit.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const pipelineSrc = fs.readFileSync(path.join(ROOT, 'js', 'converters', 'storyboard-ir-pipeline.js'), 'utf8');
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'js', 'prompt-kb', 'rules.json'), 'utf8'));

let passN = 0, failN = 0;
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const pass = (m) => { passN++; console.log('  ✓ ' + m); };
const snap = (o) => JSON.stringify(o);

const interval = rhythmIntervalFromRules(rules.rhythm);

// ── A1 导出 ──────────────────────────────────────────────
{
  const fns = [auditRhythmStoryboard, auditRhythmMacro, rhythmIntervalFromRules, buildShotDecision];
  if (fns.every(f => typeof f === 'function')) pass('决策/节奏审计函数全部导出');
  else fail('决策/节奏审计函数导出缺失');
}

// ── B2 区间真源：rules.json rhythm 段归一 ───────────────────
{
  if (interval && interval.min === rules.rhythm.minShotDuration && interval.max === rules.rhythm.maxShotDuration) {
    pass(`节奏区间取自 rules.json：[${interval.min}, ${interval.max}]s`);
  } else fail(`区间归一不符：${snap(interval)}`);
  if (rhythmIntervalFromRules(null) === null && rhythmIntervalFromRules({}) === null) {
    pass('区间缺边界返回 null（不臆造默认上下界）');
  } else fail('缺边界区间未返 null');
}

// ── A2/A3/A4 分镜 IR：四段结构 + 占比 + 越界报项 ─────────────
{
  const ir = {
    characters: [{ skin: 'hero', pos: [-4, 15, 0] }, { skin: 'guard', pos: [4, 15, 0] }],
    beats: [{ at: 0, emotion: '对峙', note: '两人对峙' }],
    shots: [
      { at: 0, cameraType: 'cut', shotType: 'MEDIUM', subject: 'A', dur: 3, beatIndex: 0 },
      { at: 3, cameraType: 'cut', shotType: 'CLOSE_UP', subject: 'B', dur: 10, beatIndex: 0 },
    ],
    actions: [{ _charIndex: 0, at: 0, actionType: 'wave', target: '' }],
    subtitles: [{ at: 3, speaker: 'B', text: '别动' }],
  };
  const result = auditRhythmStoryboard(ir, interval);
  const { stats, issues, decisions } = result;

  if (decisions.length === 2 && decisions.every(d =>
    ['trigger', 'shotTypeBasis', 'alternatives', 'durationBasis'].every(k => k in d))) {
    pass('每镜决策四段（trigger/shotTypeBasis/alternatives/durationBasis）齐备');
  } else fail(`决策四段缺项：${snap(decisions)}`);

  const d0 = decisions[0];
  if (d0.trigger === 'wave' && d0.shotTypeBasis === 'MEDIUM' && d0.alternatives === ''
    && d0.durationBasis === 'rhythm.minShotDuration/maxShotDuration') {
    pass('动作词进 trigger / 景别键进 shotTypeBasis / 备选机位留空 / 时长依据挂规则键');
  } else fail(`决策四段不符：${snap(d0)}`);

  if (stats.totalShots === 2 && stats.actionShots === 1 && stats.dialogueShots === 1
    && stats.actionShotRatio === 0.5 && stats.dialogueShotRatio === 0.5
    && stats.duration.min === 3 && stats.duration.max === 10) {
    pass(`镜长分布与动作/对话占比可读（动作 ${stats.actionShotRatio} / 对话 ${stats.dialogueShotRatio}）`);
  } else fail(`节奏统计不符：${snap(stats)}`);

  const out = issues.filter(i => i.code === 'rhythm.duration.outOfRange');
  if (out.length === 1 && out[0].shotIndex === 1) {
    pass('镜长 10s 越出节奏区间，报 rhythm.duration.outOfRange 定位 shots[1]');
  } else fail(`越界未报项：${snap(issues)}`);
}

// ── B1 无依据字段留空（不填默认词）─────────────────────────
{
  const ir = {
    beats: [], shots: [{ at: 0, cameraType: 'cut', subject: 'A' }],
    actions: [], subtitles: [],
  };
  const { decisions } = auditRhythmStoryboard(ir, interval);
  const d = decisions[0];
  if (d.shotTypeBasis === '' && d.alternatives === '' && d.durationBasis === '') {
    pass('无景别/时长/备选依据时留空（不填默认词）');
  } else fail(`留空字段被填值：${snap(d)}`);

  // 区间缺省：时长依据同样留空
  const ir2 = { beats: [], shots: [{ at: 0, cameraType: 'cut', subject: 'A', dur: 3 }], actions: [], subtitles: [] };
  const { decisions: d2 } = auditRhythmStoryboard(ir2, null);
  if (d2[0].durationBasis === '') pass('区间缺省时 durationBasis 留空');
  else fail(`区间缺省 durationBasis 被填值：${snap(d2[0])}`);
}

// ── 宏 IR 视图同口径 ─────────────────────────────────────
{
  const ir = {
    camera: [
      { time: 0, type: 'cut', shotType: 'MEDIUM', subject: 'A', duration: 3 },
      { time: 3, type: 'cut', shotType: 'CLOSE_UP', subject: 'B', duration: 10 },
    ],
    characters: [
      { position: [-4, 0, 0], actions: [{ time: 0, type: 'wave' }] },
      { position: [4, 0, 0], actions: [] },
    ],
    subtitles: [{ time: 3, speaker: 'B', text: '别动' }],
  };
  const result = auditRhythmMacro(ir, interval);
  if (result.stats.totalShots === 2 && result.stats.actionShots === 1 && result.stats.dialogueShots === 1
    && result.issues.length === 1 && result.issues[0].shotIndex === 1) {
    pass('宏 IR 节奏统计与越界报项同口径');
  } else fail(`宏 IR 节奏不符：${snap(result.stats)} / ${snap(result.issues)}`);
}

// ── B3 接线 ──────────────────────────────────────────────
{
  if (/decision_trace/.test(pipelineSrc) && /rhythm_check/.test(pipelineSrc)) {
    pass('分镜管线记 decision_trace / rhythm_check 追溯段');
  } else fail('分镜管线未接决策追溯/节奏回检');

  if (/decisionTraces/.test(serverSrc) && /rhythmStats/.test(serverSrc)) {
    pass('server.mjs 透传决策追溯与节奏统计');
  } else fail('server.mjs 未透传决策追溯/节奏统计');
}

console.log(`\n通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
