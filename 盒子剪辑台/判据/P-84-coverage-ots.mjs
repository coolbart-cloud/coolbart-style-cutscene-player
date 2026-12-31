#!/usr/bin/env node
/**
 * P-84-coverage-ots — 主体覆盖对账与过肩配对（第84轮 E3 · W84-2）
 *
 * 守什么：
 *   A1 模块导出：auditMacroCoverage / auditMacroOts / auditStoryboardCoverage /
 *      auditStoryboardOts / auditMacroIr。
 *   A2 正向：窗口内动作角色无 subject/subjects 覆盖 → 报 conformance 项，定位到镜头下标。
 *   A3 正向：相邻过肩机位归属相同 → 报 AXIS 类问题（ots.axis）。
 *   B1 负向控制：合格对话序列（交替过肩、主体齐全）零报警。
 *   B2 负向控制：单镜输入零覆盖核对项。
 *   B3 窗口口径：半开区间 [起幅, 下一镜起幅)；动作时刻恰为下一镜起幅归下一镜窗口。
 *   B4 只报项：审计模块不引入补镜头/后处理回填；管线接 auditMacroIr；server 透传报项。
 *
 * 夹具为内存构造 IR；不启服务、不写仓库。sideEffect none，纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  auditMacroCoverage, auditMacroOts,
  auditStoryboardCoverage, auditStoryboardOts, auditMacroIr,
} from '../js/converters/state-coverage-audit.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const auditSrc = fs.readFileSync(path.join(ROOT, 'js', 'converters', 'state-coverage-audit.mjs'), 'utf8');
const macroPipelineSrc = fs.readFileSync(path.join(ROOT, 'js', 'converters', 'macro-ir-pipeline.js'), 'utf8');
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');

let passN = 0, failN = 0;
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const pass = (m) => { passN++; console.log('  ✓ ' + m); };

const snap = (o) => JSON.stringify(o);

function macroIr(camera, characters) {
  return { camera, characters };
}

// ── A1 导出 ──────────────────────────────────────────────
{
  const fns = [auditMacroCoverage, auditMacroOts, auditStoryboardCoverage, auditStoryboardOts, auditMacroIr];
  if (fns.every(f => typeof f === 'function')) pass('覆盖/过肩审计函数全部导出');
  else fail('覆盖/过肩审计函数导出缺失');
}

// ── A2 正向：缺覆盖报项并定位镜下标 ────────────────────────
{
  const ir = macroIr(
    [
      { time: 0, type: 'cut', subject: 'A' },
      { time: 3, type: 'cut', subject: 'B' },
    ],
    [
      { position: [-4, 0, 0], actions: [{ time: 0, type: 'wave' }] },
      { position: [4, 0, 0], actions: [{ time: 1, type: 'nod' }] },
    ]);
  const issues = auditMacroCoverage(ir);
  const miss = issues.filter(i => i.code === 'coverage.missing');
  if (miss.length === 1 && miss[0].shotIndex === 0 && miss[0].char === 'B') {
    pass('窗口内 B 无覆盖报 coverage.missing，定位 camera[0]');
  } else fail(`缺覆盖未报项：${snap(issues)}`);
}

// ── A3 正向：相邻过肩同归属报 AXIS ────────────────────────
{
  const ir = macroIr(
    [
      { time: 0, type: 'cut', shotType: 'OVER_SHOULDER', subject: 'A', over: 'B' },
      { time: 2, type: 'cut', shotType: 'OVER_SHOULDER', subject: 'A', over: 'B' },
    ],
    [
      { position: [-4, 0, 0], actions: [] },
      { position: [4, 0, 0], actions: [] },
    ]);
  const issues = auditMacroOts(ir);
  const axis = issues.filter(i => i.code === 'ots.axis');
  if (axis.length === 1 && axis[0].shotIndex === 1 && axis[0].char === 'A') {
    pass('相邻过肩同归属（subject=A）报 ots.axis，定位 camera[1]');
  } else fail(`同归属未报 AXIS：${snap(issues)}`);
}

// ── B1 负向：合格交替过肩 + 主体齐全 零报警 ─────────────────
{
  const ir = macroIr(
    [
      { time: 0, type: 'cut', shotType: 'over_shoulder', subject: 'A', over: 'B' },
      { time: 2, type: 'cut', shotType: 'ots', subject: 'B', over: 'A' },
    ],
    [
      { position: [-4, 0, 0], actions: [{ time: 0, type: 'wave' }] },
      { position: [4, 0, 0], actions: [{ time: 2, type: 'nod' }] },
    ]);
  const cov = auditMacroCoverage(ir);
  const ots = auditMacroOts(ir);
  if (cov.length === 0 && ots.length === 0) pass('合格对话序列（交替过肩、主体齐全）零报警');
  else fail(`合格序列误报：覆盖 ${snap(cov)} / 过肩 ${snap(ots)}`);
}

// ── B2 负向：单镜零覆盖核对项 ─────────────────────────────
{
  const ir = macroIr(
    [{ time: 0, type: 'cut', subject: 'A' }],
    [{ position: [-4, 0, 0], actions: [{ time: 0, type: 'wave' }] }]);
  if (auditMacroCoverage(ir).length === 0) pass('单镜输入零覆盖核对项');
  else fail('单镜输入覆盖报项');
}

// ── B3 窗口半开区间：恰为下一镜起幅的动作归下一镜 ───────────
{
  const ir = macroIr(
    [
      { time: 0, type: 'cut', subject: 'A' },
      { time: 3, type: 'cut', subject: 'B' },
    ],
    [
      { position: [-4, 0, 0], actions: [{ time: 0, type: 'wave' }] },
      { position: [4, 0, 0], actions: [{ time: 3, type: 'nod' }] },
    ]);
  const issues = auditMacroCoverage(ir);
  if (issues.length === 0) pass('t=3 动作归下一镜窗口（半开区间），camera[0] 不误报缺覆盖');
  else fail(`窗口归属误报：${snap(issues)}`);
}

// ── B3b 分镜 IR 覆盖/过肩同口径 ──────────────────────────
{
  const sbIr = {
    characters: [{ skin: 'hero', pos: [-4, 15, 0] }, { skin: 'guard', pos: [4, 15, 0] }],
    beats: [{ at: 0, emotion: '对峙' }],
    shots: [
      { at: 0, cameraType: 'cut', subject: 'A' },
      { at: 3, cameraType: 'cut', shotType: 'OVER_SHOULDER', subject: 'B', over: 'A' },
    ],
    actions: [
      { _charIndex: 0, at: 0, actionType: 'wave' },
      { _charIndex: 1, at: 3, actionType: 'nod' },
    ],
    subtitles: [],
  };
  const cov = auditStoryboardCoverage(sbIr);
  const ots = auditStoryboardOts(sbIr);
  if (cov.length === 0 && ots.length === 0) pass('分镜 IR 合格序列零报警');
  else fail(`分镜 IR 误报：覆盖 ${snap(cov)} / 过肩 ${snap(ots)}`);
}

// ── B4 只报项 + 接线 ─────────────────────────────────────
{
  if (!/ensureCameraCoverageForAllActions|insertCameraLines/.test(auditSrc)) {
    pass('审计模块不含补镜头/回填逻辑（只报项）');
  } else fail('审计模块引入了补镜头逻辑');

  if (/auditMacroIr/.test(macroPipelineSrc)) pass('宏管线接入 auditMacroIr');
  else fail('宏管线未接覆盖/过肩审计');

  if (/coverageIssues/.test(serverSrc) && /otsIssues/.test(serverSrc)) {
    pass('server.mjs 透传覆盖与过肩报项');
  } else fail('server.mjs 未透传覆盖/过肩报项');
}

console.log(`\n通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
