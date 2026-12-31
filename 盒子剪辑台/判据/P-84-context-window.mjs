#!/usr/bin/env node
/**
 * P-84-context-window — 长文本跨段上下文（第84轮 E4 · W84-3）
 *
 * 守什么：
 *   A1 导出：segmentStory / summarizeSegmentStates / buildSummaryPromptBlock /
 *      CONTEXT_WINDOW_SHOTS / CONTEXT_OVERLAP_SHOTS。
 *   A2 正向：前段摘要携带已产出镜头的角色、场景、最近动作。
 *   A3 摘要只引用已产出状态键：摘要角色 ⊆ 快照在场键，不推断未出现角色。
 *   B1 负向控制：短文本单段、零摘要段；空快照摘要为 null，prompt 块为空串。
 *   B2 零回归：单段输入摘要块为空串，不向 prompt 追加字符。
 *   B3 接线：分镜管线接分段/摘要口径，trace 记 context_window；server 透传 contextSummary。
 *
 * 夹具为内存构造快照；不启服务、不写仓库。sideEffect none，纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  CONTEXT_WINDOW_SHOTS, CONTEXT_OVERLAP_SHOTS,
  segmentStory, summarizeSegmentStates, buildSummaryPromptBlock,
  storyboardActionsForSummary,
} from '../js/converters/trace-feedback-audit.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const pipelineSrc = fs.readFileSync(path.join(ROOT, 'js', 'converters', 'storyboard-ir-pipeline.js'), 'utf8');
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');

let passN = 0, failN = 0;
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const pass = (m) => { passN++; console.log('  ✓ ' + m); };
const snap = (o) => JSON.stringify(o);

// ── A1 导出与常量 ────────────────────────────────────────
{
  const fns = [segmentStory, summarizeSegmentStates, buildSummaryPromptBlock, storyboardActionsForSummary];
  if (fns.every(f => typeof f === 'function') &&
    Number.isInteger(CONTEXT_WINDOW_SHOTS) && Number.isInteger(CONTEXT_OVERLAP_SHOTS)) {
    pass('分段/摘要函数与窗口/重叠常量全部导出');
  } else fail('分段/摘要导出缺失');
  if (CONTEXT_WINDOW_SHOTS > CONTEXT_OVERLAP_SHOTS && CONTEXT_OVERLAP_SHOTS >= 0) {
    pass(`窗口 ${CONTEXT_WINDOW_SHOTS} 镜 > 重叠 ${CONTEXT_OVERLAP_SHOTS} 镜（口径自洽）`);
  } else fail(`窗口/重叠常量不自洽：${CONTEXT_WINDOW_SHOTS}/${CONTEXT_OVERLAP_SHOTS}`);
}

// ── A2 正向：摘要携带角色/场景/最近动作 ─────────────────────
{
  const snapshot = {
    shots: [
      { index: 0, at: 0, states: { A: { subject: 'A', handProps: { right: 'sword' } } } },
      { index: 1, at: 2, states: { A: { subject: 'A' }, B: { subject: 'B' } } },
    ],
  };
  const view = {
    actions: [{ at: 0, char: 'A', actionType: 'wave', target: '' }],
    scene: 'plains',
  };
  const summary = summarizeSegmentStates(snapshot, view);
  if (summary && summary.scene === 'plains'
    && summary.characters.includes('A') && summary.characters.includes('B')
    && summary.recentActions.length === 1 && summary.recentActions[0].actionType === 'wave') {
    pass('前段摘要携带角色/场景/最近动作');
  } else fail(`摘要缺项：${snap(summary)}`);
}

// ── A3 摘要只引用已产出状态键，不推断未出现角色 ─────────────
{
  const snapshot = {
    shots: [{ index: 0, at: 0, states: { A: { subject: 'A' } } }],
  };
  const summary = summarizeSegmentStates(snapshot, { actions: [], scene: '' });
  const snapshotKeys = new Set(Object.keys(snapshot.shots[0].states));
  const leaked = summary.characters.filter(c => !snapshotKeys.has(c));
  if (summary.characters.length === 1 && summary.characters[0] === 'A' && leaked.length === 0) {
    pass('摘要角色全部来自已产出快照键（无未出现角色）');
  } else fail(`摘要混入快照外角色：${snap(summary)}`);
}

// ── B1 负向：短文本单段；空快照摘要 null；prompt 块为空 ──────
{
  const short = segmentStory('A 挥手示意。');
  if (!short.isSegmented && short.segments.length === 1) pass('短文本不切段（单段，零摘要段）');
  else fail(`短文本误切段：${snap(short)}`);

  const empty = summarizeSegmentStates({ shots: [] }, { actions: [], scene: '' });
  if (empty === null) pass('空快照返回 null（无已产出镜头）');
  else fail(`空快照未返 null：${snap(empty)}`);

  if (buildSummaryPromptBlock(null) === '' && buildSummaryPromptBlock(empty) === '') {
    pass('无摘要时 prompt 块为空串');
  } else fail('空摘要块未返回空串');
}

// ── B2 零回归：摘要块为空时不追加字符 ───────────────────────
{
  const block = buildSummaryPromptBlock(null);
  if (block === '') pass('单段输入摘要块为空串（prompt 逐字节零回归）');
  else fail(`空摘要块非空：${snap(block)}`);
}

// ── B3 接线 ──────────────────────────────────────────────
{
  if (/segmentStory/.test(pipelineSrc) && /context_window/.test(pipelineSrc)) {
    pass('分镜管线接分段与 context_window 追溯');
  } else fail('分镜管线未接跨段上下文');

  if (/contextSummary/.test(serverSrc)) pass('server.mjs 透传 contextSummary');
  else fail('server.mjs 未透传 contextSummary');
}

console.log(`\n通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
