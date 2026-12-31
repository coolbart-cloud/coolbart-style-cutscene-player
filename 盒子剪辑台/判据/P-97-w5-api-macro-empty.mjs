#!/usr/bin/env node
/**
 * P-97-w5 — 工单 W5：分镜→宏（API）空响应 / 截断的诚实诊断（与 W4 文案同源）
 * ============================================================================
 * A mock 恒 '' → ok:false、rounds 与改前一致（默认 3）、conformanceErrors[0]/llmError 含「空内容」、
 *   trace 的 extract_fields 与 repair_loop#N 均含「返回空内容」。
 * B mock 'oops'（4 字符）→ 报「无法解析为 JSON IR（响应 4 字符）」。
 * C 首轮非法、次轮合法 → ok:true、rounds:1、成功路径 llmError 不回传脏值（null）。
 * D 正常合法 IR 零回归（ok/rounds/llmError/normalizeNotes 形状与 .bak97 相同）。
 *
 * sideEffect none，纯 Node 离线。
 */
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612152151';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };
const warn = console.warn; console.warn = () => {};

const mp = await imp('js/converters/macro-ir-pipeline.js');
const sb = ['场景：plains', '镜头1 (0.0-3.0s)：中景·平视 | 距离5 | 英雄挥手 → 固定机位'].join('\n');
const ir1 = { scene: { type: 'plains' }, camera: [{ time: 0, type: 'cut', shotType: 'MEDIUM', subject: 'A', duration: 3 }],
  characters: [{ skin: 'hero', position: [-4, 15, 0], actions: [{ time: 0.4, type: 'wave', duration: 2.33 }] }], subtitles: [] };

// ── A 恒空 ──
{
  const r = await mp.runMacroIrPipeline({ storyboard: sb, llmInvoke: async () => '' });
  ok(r.ok === false && r.rounds === 3, `A ok=false rounds=3（实得 ${r.rounds}）`);
  ok((r.conformanceErrors[0] || '').includes('空内容'), 'A conformanceErrors[0] 含「空内容」');
  ok((r.llmError || '').includes('空内容'), `A llmError 含「空内容」（${r.llmError}）`);
  const ef = r.trace.find(t => t.name === 'extract_fields');
  const r1 = r.trace.find(t => t.name === 'repair_loop#1');
  ok(ef && (ef.summary || '').includes('返回空内容'), `A trace extract_fields 含「返回空内容」（${ef && ef.summary}）`);
  ok(r1 && (r1.summary || '').includes('返回空内容'), 'A trace repair_loop#1 含「返回空内容」');
}

// ── B 非空乱文本 ──
{
  const r = await mp.runMacroIrPipeline({ storyboard: sb, llmInvoke: async () => 'oops' });
  ok((r.llmError || '').includes('响应 4 字符'), `B 报响应长度（${r.llmError}）`);
}

// ── C 首败次成 ──
{
  let call = 0;
  const r = await mp.runMacroIrPipeline({
    storyboard: sb, maxRepairRounds: 2,
    llmInvoke: async () => (call++ === 0 ? 'oops' : JSON.stringify(ir1)),
  });
  ok(r.ok === true && r.rounds === 1, `C 首败次成 ok=true rounds=1（实得 ${r.rounds}）`);
  ok(r.llmError === null, `C 成功路径 llmError=null（不回传脏值，实得 ${JSON.stringify(r.llmError)}）`);
  ok(Array.isArray(r.normalizeNotes), 'C normalizeNotes 数组在');
}

// ── D 正常 IR 零回归 ──
{
  const r = await mp.runMacroIrPipeline({ storyboard: sb, llmInvoke: async () => JSON.stringify(ir1) });
  ok(r.ok === true && r.rounds === 0 && r.llmError === null, 'D 合法 IR 一次通过 ok=true rounds=0');
  ok(Array.isArray(r.normalizeNotes) && Array.isArray(r.coverageFeedback), 'D normalizeNotes/coverageFeedback 形状不变');
}

console.warn = warn;
console.log(`\n结果：${passN} 过 / ${failN} 败`);
process.exit(failN ? 1 : 0);
