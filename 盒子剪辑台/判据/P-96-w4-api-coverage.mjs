#!/usr/bin/env node
/**
 * P-96-w4 — 工单 W4：分镜→宏（API）覆盖切片照抄
 * ============================================================================
 * A prompt：buildIrSystemPrompt 含「覆盖切片照抄」段关键句；extractShotWindows 对带
 *   `（持续…，覆盖…）` 的镜头行仍抽到正确 windows；时间成本口径关键句未被删改。
 * B 标注：带标记分镜 → notes 有「覆盖切片行 N 条」；无标记 → 无该 note。
 * C 切片保留：mock 3 片 IR → ok=true、3 条 action 全留、每条 time/dur 正确、
 *   validateMacroTimeline=[]（窗 1.7 ≥ d_i+0.5 装得下）、零回压。
 * D 窄窗行为：窗 1.2 装片 1.2 → clamp 前移不改 dur、不丢片。
 * E 软反馈：原文 3 片、IR 1 片 → ok 按门禁、coverageFeedback 含「覆盖切片」提示、
 *   conformanceErrors 为空；maxRepairRounds:0 不崩。
 *
 * sideEffect none，纯 Node 离线。
 */
const ROOT = (await import('node:path')).resolve(import.meta.dirname, '..');
const V = '?v=202612152151';
const imp = (p) => import('file://' + ROOT.replace(/\\/g, '/') + '/' + p + V);

let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };
const warn = console.warn; console.warn = () => {};

const mp = await imp('js/converters/macro-ir-pipeline.js');
const rp = await imp('js/converters/reverse-parse.js');

const sliceSB = ['场景：plains',
  '镜头1 (0.0-1.7s)：远景·平视 | 距离12 | 英雄挥手（A挥手）（持续1.2秒，覆盖1/3） → 固定机位',
  '镜头2 (1.7-3.4s)：中景·平视 | 距离8 | 英雄挥手（A挥手）（持续1.2秒，覆盖2/3） → 固定机位',
  '镜头3 (3.4-5.1s)：中近景·平视 | 距离5 | 英雄挥手（A挥手、B挥手）（持续1.2秒，覆盖3/3） → 拉镜头',
].join('\n');

// ── A prompt ──
const sp = mp.buildIrSystemPrompt('');
ok(sp.includes('覆盖切片照抄'), 'A prompt 含「覆盖切片照抄」段');
ok(sp.includes('逐镜各抽一条') && sp.includes('禁止合并') && sp.includes('不是 dur'), 'A 关键句：逐镜各抽一条 / 禁止合并 / 不是 dur');
ok(sp.includes('【时间成本口径'), 'A 既有「时间成本口径」段未被删改');
{
  const { windows } = rp.extractShotWindows(sliceSB, sliceSB);
  ok(windows.length === 3 && Math.abs(windows[0].startT - 0) < 1e-6 && Math.abs(windows[2].endT - 5.1) < 1e-6,
    `A extractShotWindows 对带标记行仍抽到 3 窗（实得 ${windows.length}）`);
}

// ── B 标注（mock 管线跑 notes）──
const ir3 = { scene: { type: 'plains' }, camera: [
    { time: 0, type: 'cut', shotType: 'WIDE', subject: 'A', duration: 1.7 },
    { time: 1.7, type: 'cut', shotType: 'MEDIUM', subject: 'A', duration: 1.7 },
    { time: 3.4, type: 'cut', shotType: 'MEDIUM_CLOSE_UP', subject: 'A', duration: 1.7 }],
  characters: [
    { skin: 'hero', position: [-4, 15, 0], actions: [
      { time: 0.2, type: 'wave', duration: 1.2 },
      { time: 1.9, type: 'wave', duration: 1.2 },
      { time: 3.6, type: 'wave', duration: 1.2 }] },
    { skin: 'guard', position: [4, 15, 0], actions: [{ time: 3.6, type: 'wave', duration: 1.2 }] }],
  subtitles: [] };
let call = 0;
const r = await mp.runMacroIrPipeline({ storyboard: sliceSB, maxRepairRounds: 0,
  llmInvoke: async () => (call++ === 0 ? JSON.stringify(ir3) : JSON.stringify(ir3)) });
ok(r.ok === true, `B/C mock 3 片端到端 ok=true（rounds=${r.rounds}）`);
ok(r.normalizeNotes.some(n => n.includes('覆盖切片行 3 条') && n.includes('k=3')), 'B notes 有「覆盖切片行 3 条（k=3，逐片抽取）」');
{
  const noMark = ['场景：plains', '镜头1 (0.0-3.0s)：中景·平视 | 距离5 | 英雄挥手 → 固定机位'].join('\n');
  const ir1 = { scene: { type: 'plains' }, camera: [{ time: 0, type: 'cut', shotType: 'MEDIUM', subject: 'A', duration: 3 }],
    characters: [{ skin: 'hero', position: [-4, 15, 0], actions: [{ time: 0.4, type: 'wave', duration: 2.33 }] }], subtitles: [] };
  const r2 = await mp.runMacroIrPipeline({ storyboard: noMark, maxRepairRounds: 0, llmInvoke: async () => JSON.stringify(ir1) });
  ok(r2.ok === true && !r2.normalizeNotes.some(n => n.includes('覆盖切片行')),
    'B 无标记分镜：无覆盖 note（零回归锚）');
  ok(r2.coverageFeedback.length === 0, 'B 无标记分镜：coverageFeedback 为空');
}

// ── C 切片保留 ──
{
  const waves = r.ir.characters[0].actions.filter(a => a.type === 'wave');
  ok(waves.length === 3, `C A 3 条 wave 全留（实得 ${waves.length}）`);
  ok(JSON.stringify(waves.map(a => [a.time, a.duration])) === JSON.stringify([[0.2, 1.2], [1.9, 1.2], [3.6, 1.2]]),
    'C 每条 time/dur 原值（0.2/1.9/3.6 × 1.2，不被重盖章/回压改值）');
  ok(r.normalizeNotes.every(n => !n.includes('时间窗回压')), 'C 零回压 note（窗 1.7 装得下）');
  ok(r.trace.some(t => t.name === 'timeline_conformance' && t.summary === '通过（0 越界）'),
    'C validateMacroTimeline=[]（summary 原文保持「通过（0 越界）」）');
}

// ── D 窄窗行为 ──
{
  const narrow = ['场景：plains',
    '镜头1 (0.0-1.2s)：中景·平视 | 距离5 | 英雄挥手（A挥手）（持续1.2秒，覆盖1/3） → 固定机位',
    '镜头2 (1.2-2.4s)：中景·平视 | 距离5 | 英雄挥手（A挥手）（持续1.2秒，覆盖2/3） → 固定机位',
    '镜头3 (2.4-3.6s)：中景·平视 | 距离5 | 英雄挥手（A挥手）（持续1.2秒，覆盖3/3） → 固定机位',
  ].join('\n');
  const irN = { scene: { type: 'plains' }, camera: [
      { time: 0, type: 'cut', shotType: 'MEDIUM', subject: 'A', duration: 1.2 },
      { time: 1.2, type: 'cut', shotType: 'MEDIUM', subject: 'A', duration: 1.2 },
      { time: 2.4, type: 'cut', shotType: 'MEDIUM', subject: 'A', duration: 1.2 }],
    characters: [{ skin: 'hero', position: [-4, 15, 0], actions: [
      { time: 0, type: 'wave', duration: 1.2 }, { time: 1.2, type: 'wave', duration: 1.2 }, { time: 2.4, type: 'wave', duration: 1.2 }] }],
    subtitles: [] };
  let c3 = 0;
  const r3 = await mp.runMacroIrPipeline({ storyboard: narrow, maxRepairRounds: 0,
    llmInvoke: async () => (c3++ === 0 ? JSON.stringify(irN) : JSON.stringify(irN)) });
  const nw = r3.ir.characters[0].actions.filter(a => a.type === 'wave');
  ok(nw.length === 3, `D 窄窗 1.2：不丢片（3 条全留，实得 ${nw.length}）`);
  ok(nw.every(a => a.duration === 1.2), 'D 窄窗：片长 1.2 不被缩水（回压先移 t）');
  ok(r3.trace.some(t => t.name === 'timeline_conformance' && t.summary === '通过（0 越界）'), 'D 窄窗恰好装下：0 越界');
}

// ── E 软反馈 ──
{
  const irMiss = JSON.parse(JSON.stringify(ir3));
  irMiss.characters[0].actions = [{ time: 3.6, type: 'wave', duration: 1.2 }];
  let c4 = 0;
  const r4 = await mp.runMacroIrPipeline({ storyboard: sliceSB, maxRepairRounds: 0,
    llmInvoke: async () => (c4++ === 0 ? JSON.stringify(irMiss) : JSON.stringify(irMiss)) });
  ok(r4.ok === true, 'E 漏片：ok 按门禁（true）');
  ok((r4.coverageFeedback || []).length === 2 && r4.coverageFeedback.every(l => l.includes('覆盖切片抽取不全')),
    'E 漏片：coverageFeedback 含「覆盖切片抽取不全」提示');
  ok(r4.conformanceErrors.length === 0, 'E 漏片：conformanceErrors 不含覆盖项（非门禁）');
}

console.warn = warn;
console.log(`\n结果：${passN} 过 / ${failN} 败`);
process.exit(failN ? 1 : 0);
