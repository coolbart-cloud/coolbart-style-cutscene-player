#!/usr/bin/env node
/**
 * P-96-w3 — 工单 W3：故事→分镜（API）覆盖式拍法
 * ============================================================================
 * A 账本：显式时长故事出现「覆盖建议」且建议正确；无台词无显式时长 sheet===''；
 *   有台词无显式时长不出现覆盖建议。
 * B prompt 规则：buildShotPrompt 含「覆盖式拍法」/coverIndex/coverTotal/对照表原文；
 *   buildBeatPrompt 不含覆盖规则（节拍段不承担切片）。
 * C 归一/软反馈：合法 cover 进 extras；非法被丢弃+note；不进硬门禁；软反馈三触发器。
 * D 渲染：带 cover 动作出 `（持续N秒，覆盖i/k）`；无 cover IR 渲染与 .bak96 逐字节相同；
 *   parseShotLine 能读回。
 * E 端到端（mock LLM）：合法 2 片 → ok=true、渲染 2 条切片行；漏片 → ok=true 且
 *   coverageFeedback 含覆盖提示；maxRepairRounds:0 不崩。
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
const sbir = await imp('js/converters/storyboard-ir.js');
const cov = await imp('js/action-coverage.js');
const ta = await imp('js/translation-agent.js');

// ── A 账本 ──
const sheet = pipe.buildTimeBudgetSheet('英雄持续5秒挥手。');
ok(sheet.includes('覆盖建议'), 'A 显式时长故事：账本含「覆盖建议」');
ok(/「持续5秒」→ wave k=2（2\.5\+2\.5s/.test(sheet), 'A 覆盖建议值正确（wave k=2，2.5+2.5）');
ok(pipe.buildTimeBudgetSheet('英雄走进酒馆。') === '', 'A 反向锚：无台词无显式时长 → sheet===\'\'');
const dlgSheet = pipe.buildTimeBudgetSheet('英雄说「你好呀，今天天气真不错我们一起走吧」。');
ok(dlgSheet.length > 0 && !dlgSheet.includes('覆盖建议'), 'A 有台词无显式时长：账本存在但无覆盖建议段');
const sheet2 = pipe.buildTimeBudgetSheet('英雄持续2秒向守卫发起攻击。');
ok(/「持续2秒」→ attack k=2/.test(sheet2), 'A attack 覆盖建议（k=2）');

// ── B prompt ──
const shotPrompt = pipe.buildShotPrompt('英雄持续5秒挥手。', [], '', '', '');
ok(shotPrompt.includes('覆盖式拍法'), 'B buildShotPrompt 含「覆盖式拍法」');
ok(shotPrompt.includes('coverIndex') && shotPrompt.includes('coverTotal'), 'B 含 coverIndex/coverTotal 字段名');
ok(shotPrompt.includes('k = min(4, floor(D / sliceMin(type)))'), 'B 含 k 公式');
ok(shotPrompt.includes(cov.coveragePromptTable()), 'B 对照表与 coveragePromptTable() 逐字同源');
ok(shotPrompt.includes('· wave：自然 2.4s') && shotPrompt.includes('· attack：自然 1s'), 'B 对照表抽查 wave/attack 行');
ok(shotPrompt.includes('k=1 不写 coverIndex/coverTotal'), 'B k=1 语义表述存在');
const beatPrompt = pipe.buildBeatPrompt('英雄持续5秒挥手。', '', '', '');
ok(!beatPrompt.includes('覆盖式拍法') && !beatPrompt.includes('coverIndex'), 'B buildBeatPrompt 不含覆盖规则（零改动）');

// ── C 归一/软反馈 ──
{
  const rawIR = { scene: { type: 'plains' }, beats: [{ at: 0, emotion: '平静' }],
    characters: [{ skin: 'hero', pos: [0, 15, 0], actions: [
      { at: 0.2, actionType: 'wave', dur: 2.5, coverIndex: 1, coverTotal: 2 },
      { at: 3.2, actionType: 'wave', dur: 2.5, coverIndex: 2, coverTotal: 2 },
    ] }],
    actions: [], subtitles: [],
    shots: [{ at: 0, dur: 3, cameraType: 'cut' }, { at: 3, dur: 3, cameraType: 'cut' }] };
  const { ir, notes } = sbir.normalizeStoryboardIR(rawIR);
  const acts = ir.characters[0].actions;
  ok(acts.length === 2 && acts[0].extras?.coverIndex === 1 && acts[0].extras?.coverTotal === 2,
    'C 合法 cover 进 extras');
  ok(sbir.validateStoryboardIR(ir).length === 0, 'C 带 cover 的合法 IR 不触发硬门禁');
  ok(pipe.coverageConsistencyFeedback(ir, '英雄持续5秒挥手。').length === 0,
    'C 完整切片：软反馈为空');
  // 非法 cover
  const badIR = { scene: { type: 'plains' }, beats: [{ at: 0, emotion: '平静' }],
    characters: [{ skin: 'hero', pos: [0, 15, 0], actions: [
      { at: 0.2, actionType: 'wave', dur: 2.5, coverIndex: 0, coverTotal: 1 },
    ] }], actions: [], subtitles: [],
    shots: [{ at: 0, dur: 3, cameraType: 'cut' }] };
  const norm2 = sbir.normalizeStoryboardIR(badIR);
  const badActs = norm2.ir.characters[0].actions;
  ok(!(badActs[0].extras && (badActs[0].extras.coverIndex || badActs[0].extras.coverTotal)),
    'C 非法 cover（0/1）被丢弃');
  ok(norm2.notes.some(n => n.includes('覆盖标记非法')), 'C 非法 cover 有 note');
  // 漏片 / 不连续 / Σ偏差三触发器
  const miss = { characters: [{ actions: [
    { at: 0.2, actionType: 'wave', dur: 2.5, extras: { coverIndex: 1, coverTotal: 2 } }] }] };
  ok(pipe.coverageConsistencyFeedback(miss, '英雄持续5秒挥手。').some(l => l.includes('覆盖切片不完整')),
    'C 软反馈①漏片');
  const gap = { characters: [{ actions: [
    { at: 0.2, actionType: 'wave', dur: 2.5, extras: { coverIndex: 1, coverTotal: 2 } },
    { at: 4.5, actionType: 'wave', dur: 2.5, extras: { coverIndex: 2, coverTotal: 2 } }] }] };
  ok(pipe.coverageConsistencyFeedback(gap, '英雄持续5秒挥手。').some(l => l.includes('覆盖切片不连续')),
    'C 软反馈②相邻片间隔>1.5s');
  const shortSum = { characters: [{ actions: [
    { at: 0.2, actionType: 'wave', dur: 1.5, extras: { coverIndex: 1, coverTotal: 2 } },
    { at: 1.8, actionType: 'wave', dur: 1.5, extras: { coverIndex: 2, coverTotal: 2 } }] }] };
  ok(pipe.coverageConsistencyFeedback(shortSum, '英雄持续5秒挥手。').some(l => l.includes('总时长偏差')),
    'C 软反馈③Σ片长与显式 D 偏差>0.6s');
  ok(pipe.coverageConsistencyFeedback({ characters: [{ actions: [{ at: 0.2, actionType: 'wave', dur: 2.5 }] }] }).length === 0,
    'C 无 cover IR：软反馈为空（零回归锚）');
}

// ── D 渲染 ──
{
  const covIR = { scene: { type: 'plains' }, beats: [{ at: 0, emotion: '平静' }],
    characters: [{ skin: 'hero', pos: [0, 15, 0], actions: [
      { at: 0.2, actionType: 'wave', dur: 2.5, extras: { coverIndex: 1, coverTotal: 2 } },
      { at: 3.2, actionType: 'wave', dur: 2.5, extras: { coverIndex: 2, coverTotal: 2 } },
    ] }], actions: [], subtitles: [],
    shots: [{ at: 0, dur: 3, cameraType: 'cut', shotType: 'WIDE' }, { at: 3, dur: 3, cameraType: 'cut', shotType: 'MEDIUM' }] };
  const txt = sbir.renderFreeformStoryboard(covIR);
  ok(/A挥手（持续2\.5秒，覆盖1\/2）/.test(txt), 'D 渲染：A挥手（持续2.5秒，覆盖1/2）');
  const p2 = ta.parseShotLine(txt.split('\n').find(l => l.startsWith('镜头2')));
  ok(p2 && p2.actionDuration === 2.5 && p2.sliceIndex === 2 && p2.sliceTotal === 2,
    'D parseShotLine 读回 actionDuration=2.5 / slice 2/2');
  // 无 cover IR 与 .bak96 逐字节相同
  const bakPath = path.join(ROOT, 'js', 'converters', 'storyboard-ir.js.bak96');
  const tmpPath = path.join(ROOT, 'js', 'converters', `_tmp-ir-bak96-${process.pid}.mjs`);
  let bak = null;
  try {
    fs.copyFileSync(bakPath, tmpPath);
    bak = await import('file://' + tmpPath.replace(/\\/g, '/'));
  } finally {
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
  }
  const plainIR = { scene: { type: 'plains', mood: '平静' }, beats: [{ at: 0, emotion: '平静' }],
    characters: [{ skin: 'hero', pos: [0, 15, 0], actions: [{ at: 0.2, actionType: 'wave', dur: 2.5 }] }],
    actions: [], subtitles: [{ at: 0.5, speaker: 'A', text: '你好' }],
    shots: [{ at: 0, dur: 3, cameraType: 'cut', shotType: 'WIDE', subject: 'A' }] };
  if (bak) {
    const a = sbir.renderFreeformStoryboard(structuredClone(plainIR));
    const b = bak.renderFreeformStoryboard(structuredClone(plainIR));
    ok(a === b, 'D 无 cover IR 的渲染与 .bak96 逐字节相同');
  } else {
    ok(false, 'D 备份副本导入失败');
  }
}

// ── E 端到端（mock LLM）──
{
  const goodIR = { scene: { type: 'plains' }, beats: [{ at: 0, emotion: '平静' }],
    characters: [{ skin: 'hero', name: '英雄', pos: [0, 15, 0], actions: [
      { at: 0.2, actionType: 'wave', dur: 2.5, coverIndex: 1, coverTotal: 2 },
      { at: 3.2, actionType: 'wave', dur: 2.5, coverIndex: 2, coverTotal: 2 },
    ] }],
    actions: [], subtitles: [],
    shots: [{ at: 0, dur: 3, cameraType: 'cut', shotType: 'WIDE', beatIndex: 0 }, { at: 3, dur: 3, cameraType: 'cut', shotType: 'MEDIUM', beatIndex: 0 }] };
  const beatResp = JSON.stringify({ scene: { type: 'plains' }, characters: [{ skin: 'hero', name: '英雄', pos: [0, 15, 0] }], beats: [{ at: 0, emotion: '平静', intensity: 0.5 }] });
  // 合法 2 片
  const r1 = await pipe.runStoryboardIrPipeline({
    story: '英雄持续5秒挥手。', maxRepairRounds: 0,
    llmInvoke: async () => JSON.stringify(goodIR),
    _mockBeat: true,
  }).catch(e => null);
  // 注：第一阶段也会返回 goodIR（不是合法 beat 响应）→ 判定 ok 路径要看实际行为；
  // 用双段 mock：第一次返回 beatResp，第二次返回 goodIR。
  let call = 0;
  const r = await pipe.runStoryboardIrPipeline({
    story: '英雄持续5秒挥手。', maxRepairRounds: 0,
    llmInvoke: async () => (call++ === 0 ? beatResp : JSON.stringify(goodIR)),
  });
  ok(r.ok === true, `E mock 合法 2 片：ok=true（rounds=${r.rounds}）`);
  ok((r.storyboardText.match(/覆盖1\/2/g) || []).length === 1 && (r.storyboardText.match(/覆盖2\/2/g) || []).length === 1,
    'E 渲染分镜含 2 条切片行（覆盖1/2、覆盖2/2）');
  ok(Array.isArray(r.coverageFeedback) && r.coverageFeedback.length === 0, 'E 完整切片：coverageFeedback 为空');
  // 漏片 → ok 仍 true、软反馈出现
  const missIR = JSON.parse(JSON.stringify(goodIR));
  missIR.characters[0].actions = [missIR.characters[0].actions[0]];
  let call2 = 0;
  const r2 = await pipe.runStoryboardIrPipeline({
    story: '英雄持续5秒挥手。', maxRepairRounds: 0,
    llmInvoke: async () => (call2++ === 0 ? beatResp : JSON.stringify(missIR)),
  });
  ok(r2.ok === true, 'E 漏片：ok 仍 true（软反馈不进门禁）');
  ok((r2.coverageFeedback || []).some(l => l.includes('覆盖切片不完整')), 'E 漏片：coverageFeedback 含覆盖提示');
}

console.warn = warn;
console.log(`\n结果：${passN} 过 / ${failN} 败`);
process.exit(failN ? 1 : 0);
