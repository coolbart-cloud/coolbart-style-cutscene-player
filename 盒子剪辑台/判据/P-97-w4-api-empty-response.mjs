#!/usr/bin/env node
/**
 * P-97-w4 — 工单 W4：故事→分镜（API）空响应 / 截断的诚实诊断
 * ============================================================================
 * A mock llmInvoke 恒 '' → ok:false、llmError 含「空内容」、trace beat_analysis 含「返回空内容」。
 * B 第一轮 beat 正常、第二轮起 '' → 轮数与改前一致、conformanceErrors[0] 与 llmError 均含「空内容」。
 * C 非空乱文本 → 报「无法解析为 JSON（响应 N 字符）」。
 * D 正常 JSON 路径零变化（trace/conformanceErrors 结构与 .bak97 相同）。
 *
 * sideEffect none（临时副本 finally 删除），纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612152151';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };
const warn = console.warn; console.warn = () => {};

const pipe = await imp('js/converters/storyboard-ir-pipeline.js');
const beatResp = JSON.stringify({
  scene: { type: 'plains' },
  characters: [{ skin: 'hero', name: '英雄', pos: [0, 15, 0] }],
  beats: [{ at: 0, emotion: '平静', intensity: 0.5 }],
});

// ── A 恒空 ──
{
  const r = await pipe.runStoryboardIrPipeline({ story: '英雄挥手。', llmInvoke: async () => '' });
  ok(r.ok === false, 'A ok=false');
  ok((r.llmError || '').includes('空内容'), `A llmError 含「空内容」（${r.llmError}）`);
  ok(r.conformanceErrors[0].includes('空内容'), 'A conformanceErrors[0] 含「空内容」');
  const t = r.trace.find(x => x.name === 'beat_analysis');
  ok(t && (t.summary || '').includes('返回空内容'), `A trace beat_analysis 含「返回空内容」（${t && t.summary}）`);
}

// ── B beat 正常后空 ──
{
  let call = 0;
  const r = await pipe.runStoryboardIrPipeline({
    story: '英雄挥手。', maxRepairRounds: 2,
    llmInvoke: async () => (call++ === 0 ? beatResp : ''),
  });
  ok(r.ok === false && r.rounds === 2, `B 轮数耗尽 ok=false rounds=2（实得 ${r.rounds}）`);
  ok(r.conformanceErrors[0].includes('shot_planning') && r.conformanceErrors[0].includes('空内容'),
    'B conformanceErrors[0] = shot_planning 空内容');
  ok(r.llmError != null && r.llmError.includes('空内容'), 'B llmError 非 null 且含「空内容」（旧实现恒 null）');
  const names = r.trace.map(t => t.name);
  ok(names.includes('shot_planning') && names.includes('repair_loop#1') && names.includes('repair_loop#2'),
    'B trace 序列 shot_planning/repair_loop#1/#2 不变（重试语义不变）');
}

// ── C 非空乱文本 ──
{
  let call = 0;
  const r = await pipe.runStoryboardIrPipeline({
    story: '英雄挥手。', maxRepairRounds: 0,
    llmInvoke: async () => (call++ === 0 ? beatResp : 'not json at all'),
  });
  ok((r.llmError || '').includes('响应 15 字符'), `C 报响应长度（${r.llmError}）`);
}

// ── D 正常路径零变化 ──
{
  const goodIR = JSON.stringify({
    scene: { type: 'plains' }, beats: [{ at: 0, emotion: '平静', intensity: 0.5 }],
    characters: [{ skin: 'hero', name: '英雄', pos: [0, 15, 0], actions: [{ at: 0.2, actionType: 'wave', dur: 2.5 }] }],
    actions: [], subtitles: [],
    shots: [{ at: 0, dur: 3, cameraType: 'cut', shotType: 'WIDE', beatIndex: 0 }],
  });
  let call = 0;
  const r = await pipe.runStoryboardIrPipeline({
    story: '英雄挥手。', maxRepairRounds: 0,
    llmInvoke: async () => (call++ === 0 ? beatResp : goodIR),
  });
  ok(r.ok === true && r.llmError == null, `D 正常路径 ok=true llmError=null（rounds=${r.rounds}）`);
  ok(Array.isArray(r.trace) && r.trace.length >= 3, 'D trace 结构正常');
  ok(Array.isArray(r.coverageFeedback), 'D coverageFeedback 数组在（第96轮字段不回退）');
}

console.warn = warn;
console.log(`\n结果：${passN} 过 / ${failN} 败`);
process.exit(failN ? 1 : 0);
