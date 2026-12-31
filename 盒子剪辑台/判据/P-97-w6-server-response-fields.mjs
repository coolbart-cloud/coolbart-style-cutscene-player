#!/usr/bin/env node
/**
 * P-97-w6 — 工单 W6：服务端出口断联修复（源级检查组）
 * ============================================================================
 * 进程级冒烟（mock LLM 端点 + 临时端口 server）另见 Temp/round97-smoke/w6-smoke.mjs
 * （14/0：两路由响应含 coverageFeedback/normalizeNoteList、trace summary 非空、
 *  [llm][empty-content] 日志带 finishReason/usage/promptChars/route）。本文件为离线源级检查：
 * A storyboard-to-macro handler 的 pipeline.trace 复制为三参 push(t.name, '', t.summary)
 *   ——全部 6 处均为三参（Q11 trace 错位是唯一一处两参写法，改后应零命中）。
 * B 两个成功返回对象源码含 coverageFeedback（pipeline.coverageFeedback || []）与
 *   normalizeNoteList（数组原文），且 normalizeNotes 数字字段保留（兼容不破坏）。
 * C 两处 llmInvoke 包装含 [llm][empty-content] 诊断（route 两个标识各一处、
 *   finishReason/usage/promptChars 字段在）。
 *
 * sideEffect none，纯 Node 离线（只读 server.mjs 源码文本）。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };

const src = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
const lines = src.split('\n');

// ── A trace 三参 ──
{
  const two = lines.filter(l => /for \(const t of pipeline\.trace\) push\(t\.name, t\.summary\)/.test(l));
  const three = lines.filter(l => /for \(const t of pipeline\.trace\) push\(t\.name, '', t\.summary\)/.test(l));
  ok(two.length === 0, `A 两参错位写法零命中（实得 ${two.length}）`);
  ok(three.length === 6, `A 三参写法 6 处（实得 ${three.length}）`);
}

// ── B 成功响应字段 ──
{
  const cov = lines.filter(l => /coverageFeedback: pipeline\.coverageFeedback \|\| \[\]/.test(l));
  ok(cov.length === 2, `B coverageFeedback 字段 2 处（两路由各一，实得 ${cov.length}）`);
  const nlist = lines.filter(l => /normalizeNoteList: (normalizeNotes|sbNotes),/.test(l));
  ok(nlist.length === 2, `B normalizeNoteList 字段 2 处（实得 ${nlist.length}）`);
  // normalizeNotes 数字字段保留（兼容既有消费方）
  ok(/normalizeNotes: normalizeNotes\.length,/.test(src) && /normalizeNotes: sbNotes\.length,/.test(src),
    'B normalizeNotes 数字字段保留（兼容）');
}

// ── C 空 content 诊断日志 ──
{
  const logs = lines.filter(l => l.includes('[llm][empty-content]'));
  ok(logs.length === 2, `C [llm][empty-content] 诊断 2 处（实得 ${logs.length}）`);
  ok(lines.filter(l => l.includes("route: 'storyboard->macro'")).length === 1, 'C route=storyboard->macro 1 处');
  ok(lines.filter(l => l.includes("route: 'story->storyboard'")).length === 1, 'C route=story->storyboard 1 处');
  ok(/finishReason: _ch\?\.finish_reason \?\? _raw\?\.finish_reason \?\? null,/.test(src), 'C finishReason 字段在');
  ok(/usage: _raw\?\.usage \?\? null,/.test(src), 'C usage 字段在');
  ok(src.includes('promptChars: { system: system.length, user: user.length }'), 'C promptChars 字段在');
  // 不改返回值：两处包装仍 return _out（trim 后字符串）
  ok(lines.filter(l => l.trim() === 'return _out;').length === 2, 'C 返回值仍为 trim 后字符串（return _out × 2）');
}

console.log(`\n结果：${passN} 过 / ${failN} 败`);
process.exit(failN ? 1 : 0);
