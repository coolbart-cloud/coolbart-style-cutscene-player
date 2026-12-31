#!/usr/bin/env node
/**
 * P-84-repair-feedback — 非语法缺陷进 repair 反馈（第84轮 E4 · W84-5）
 *
 * 守什么：
 *   A1 导出：groupIssuesByShot / buildRepairFeedback。
 *   A2 正向：状态/覆盖/过肩/节奏报项按镜头下标归组，反馈行带族名 + 镜下标 + 缺失项，
 *      与 conformance / lint 错误同格式回注。
 *   A3 轮次计数可见于 trace：管线暴露 rounds，repair_loop#N 逐轮记 trace。
 *   B1 负向控制：无报项时反馈段为空（lines [] / block ''）。
 *   B2 反馈边界：不给整段重写指令；不强制 LLM 接受，最终仍以门禁为准。
 *   B3 接线：两条管线把非语法缺陷反馈接入 repair_loop；server 透传 rhythmIssues。
 *
 * 夹具为内存构造报项；不启服务、不写仓库。sideEffect none，纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { groupIssuesByShot, buildRepairFeedback } from '../js/converters/trace-feedback-audit.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const sbPipelineSrc = fs.readFileSync(path.join(ROOT, 'js', 'converters', 'storyboard-ir-pipeline.js'), 'utf8');
const macPipelineSrc = fs.readFileSync(path.join(ROOT, 'js', 'converters', 'macro-ir-pipeline.js'), 'utf8');
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');

let passN = 0, failN = 0;
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const pass = (m) => { passN++; console.log('  ✓ ' + m); };
const snap = (o) => JSON.stringify(o);

const issues = [
  { level: 'continuity', code: 'state.handProps.mutation', shotIndex: 1, char: 'A', message: 'shots[1] 手持物突变：上一镜持剑 → 本镜空手' },
  { level: 'conformance', code: 'coverage.missing', shotIndex: 0, char: 'B', message: 'shots[0] 窗口内动作角色 B 未被本镜 subject/subjects 覆盖' },
  { level: 'axis', code: 'ots.axis', shotIndex: 2, char: 'A', message: 'shots[2] 相邻过肩机位归属相同（subject=A）' },
  { level: 'rhythm', code: 'rhythm.duration.outOfRange', shotIndex: 1, char: 'B', message: 'shots[1] 镜长 10s 越出节奏区间 [2.5, 8]s' },
];

// ── A1 导出 ──────────────────────────────────────────────
{
  if (typeof groupIssuesByShot === 'function' && typeof buildRepairFeedback === 'function') {
    pass('归组/反馈组装函数全部导出');
  } else fail('归组/反馈组装函数导出缺失');
}

// ── A2 按镜头归组 + 同格式回注 ─────────────────────────────
{
  const groups = groupIssuesByShot(issues);
  const byShot = Object.fromEntries(groups.map(g => [g.shotIndex, g.items.length]));
  if (groups.length === 3 && byShot[0] === 1 && byShot[1] === 2 && byShot[2] === 1) {
    pass('报项按镜头下标归组（shots[0]/[1]/[2]）');
  } else fail(`归组不符：${snap(groups)}`);

  const { lines, block } = buildRepairFeedback(issues);
  if (lines.length === 4 && block.length > 0) {
    pass('四类非语法缺陷全部进反馈段（4 条）');
  } else fail(`反馈条数不符：${lines.length}`);

  const fmtOk = lines.every(l => /^\w+ \d+\. shots\[\d+\] /.test(l));
  const idxOk = lines.every(l => /shots\[\d+\]/.test(l));
  if (fmtOk && idxOk) pass('反馈行与 conformance/lint 同格式：族名 序号. 镜下标 缺失项');
  else fail(`反馈格式不符：${snap(lines)}`);

  if (lines[0].startsWith('coverage 1.') && lines[1].startsWith('state 2.')
    && lines[2].startsWith('rhythm 3.') && lines[3].startsWith('ots 4.')) {
    pass('族名前缀按 code 归类（state/coverage/ots/rhythm），组内保序');
  } else fail(`族名前缀不符：${snap(lines)}`);
}

// ── A3 轮次计数可见于 trace ───────────────────────────────
{
  if (/rounds/.test(sbPipelineSrc) && /repair_loop#/.test(sbPipelineSrc)
    && /rounds/.test(macPipelineSrc) && /repair_loop#/.test(macPipelineSrc)) {
    pass('两条管线暴露 rounds 计数，repair_loop#N 逐轮记 trace');
  } else fail('管线轮次计数/repair trace 不可见');
}

// ── B1 无报项反馈段为空 ───────────────────────────────────
{
  const empty = buildRepairFeedback([]);
  if (empty.lines.length === 0 && empty.block === '') pass('无报项时反馈段为空（lines [] / block ""）');
  else fail(`空报项反馈非空：${snap(empty)}`);

  const nullIssues = buildRepairFeedback(null);
  if (nullIssues.lines.length === 0 && nullIssues.block === '') pass('null 报项列表同样返空反馈段');
  else fail('null 报项未返空');
}

// ── B2 反馈边界：不整段重写；不强制接受 ────────────────────
{
  const { block } = buildRepairFeedback(issues);
  const rewrite = /整段重写|重写全文|全部推翻|重新规划全部镜头/.test(block);
  if (!rewrite && /最终仍以 conformance \/ lint \/ continuity 门禁为准/.test(block)) {
    pass('反馈不含整段重写指令；注明最终仍以门禁为准（不强制 LLM 接受）');
  } else fail(`反馈边界不符：${block}`);
}

// ── B3 接线 ──────────────────────────────────────────────
{
  if (/nonGateFeedback/.test(sbPipelineSrc) && /nonGateFeedback/.test(macPipelineSrc)) {
    pass('两条管线把非语法缺陷反馈接入 repair_loop 提示段');
  } else fail('管线未接非语法缺陷反馈');

  if (/rhythmIssues/.test(serverSrc)) pass('server.mjs 透传节奏越界报项');
  else fail('server.mjs 未透传 rhythmIssues');
}

console.log(`\n通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
