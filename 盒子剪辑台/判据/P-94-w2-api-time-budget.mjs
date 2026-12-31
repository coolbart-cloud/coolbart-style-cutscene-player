#!/usr/bin/env node
/**
 * P-94-w2-api-time-budget — 第94轮 W2：API 1→2 时间预算进提问、节奏进修复但不否决。
 *
 * A 账本入提问（W2-A）：buildTimeBudgetSheet 只从 time-cost.js 派生（台词清单逐条
 *   speechSeconds + 动作自然成本对照表）；有台词时两级 prompt 都注入；无台词故事
 *   两级 prompt 与改前逐字节相同（反向锚）；账本数值必须 == speechSeconds(text)。
 * B 规则13扩写（W2-B）：>56 拆镜 / 字幕起点余量 / dur 来源 / 节奏进修复 六条齐备，
 *   原三条要点文字仍在。
 * C 门禁余量（W2-C）：字幕「自 at 起到镜尾余量 < 台词秒」必红；at 在镜首与旧口径
 *   等价（零变化）；9s 长镜独白 at=镜首不红（证明未加 >8s 硬门禁）。
 * D 节奏进修复（W2-D）：mock 固定输出 9s 镜 + rhythmRules{2.5,8} → ok===true、
 *   rounds 上升到上限、rhythmIssues 带出、trace 含 repair_trigger、notes 含未修尽；
 *   rhythmRules=null → rounds===0 且 rhythmIssues===0（零回归）；节奏不进 conformanceErrors。
 * E 终止性：mock 恒输出同越窗镜 → 轮数 == maxRepairRounds，不抛异常。
 *
 * sideEffect none，纯 Node 离线。
 */
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612152151';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };

const pipe = await imp('js/converters/storyboard-ir-pipeline.js');
const sbir = await imp('js/converters/storyboard-ir.js');
const tc = await imp('js/time-cost.js');
const { buildTimeBudgetSheet, buildBeatPrompt, buildShotPrompt, runStoryboardIrPipeline } = pipe;
const { validateStoryboardIR } = sbir;
const { speechSeconds } = tc;

// ── A 账本入提问 ──────────────────────────────────────────────
{
  const line = '字'.repeat(64);
  const story = `他低声说道：「${line}」`;
  const need = speechSeconds(line);                    // 9s
  const sheet = buildTimeBudgetSheet(story);
  ok(sheet.includes(`需 ${need}s`) && sheet.includes('台词合计'), `A1 账本含台词清单与合计（64字→需 ${need}s）`);
  ok(sheet.includes('台词合计：' + need + 's'), 'A2 账本合计 == speechSeconds 逐条相加（单一真源，手改常量必红）');
  ok(sheet.includes('动作自然成本') && sheet.includes('wave '), 'A3 动作成本对照表来自 ACTION_COST_TABLE');
  ok(sheet.includes('>8s'), 'A4 >8s 台词标注拆镜提示（生成侧约束，非门禁）');

  const bp = buildBeatPrompt(story, '', '', sheet);
  ok(bp.includes('台词合计') && bp.includes('时间跨度足以容纳'), 'A5 beat prompt 注入账本 + 开放性说明');
  const sp = buildShotPrompt(story, [], '', sheet);
  ok(sp.includes('台词合计') && sp.includes('每条台词所需秒数见上表'), 'A6 shot prompt 注入同一账本');

  // 反向锚：无台词故事 prompt 逐字节不变
  const noDlg = '英雄走进酒馆，看见守卫坐在角落喝酒。';
  ok(buildTimeBudgetSheet(noDlg) === '', 'A7 无台词 → 账本整段不注入（空串）');
  ok(buildBeatPrompt(noDlg, '', '', '') === buildBeatPrompt(noDlg), 'A8 无台词 beat prompt 与改前逐字节相同');
  ok(buildShotPrompt(noDlg, [], '', '') === buildShotPrompt(noDlg, []), 'A9 无台词 shot prompt 与改前逐字节相同');

  // 负向：账本若写第二份语速常量（如 6字/s）数值会偏离 speechSeconds
  const s2 = buildTimeBudgetSheet('他说：「一二三四五六七八九十一二三四五六七八九十」');   // 20字 → 4s
  ok(s2.includes('需 4s'), 'A10 负向锚：20 字台词需 4s（ceil(20/8)+1，偏离即红）');
}

// ── B 规则13扩写 ──────────────────────────────────────────────
{
  const p = buildShotPrompt('测试故事。', []);
  ok(p.includes('>56') && p.includes('必须拆到 ≥2 个镜头'), 'B1 规则13 含 >56 拆镜条');
  ok(p.includes('字幕起点余量') && p.includes('(at − 镜at) + 台词秒 ≤ 镜dur + 0.05s'), 'B2 规则13 含字幕起点余量条');
  ok(p.includes('不得臆造'), 'B3 规则13 含 dur 来源条（显式优先，否则对照表）');
  ok(p.includes('修复触发器'), 'B4 规则13 含「越界会进入修复回注」条');
  ok(p.includes('ceil(可念字数/8) + 1s') && p.includes('表演型动作') && p.includes('[2.5, 8]'), 'B5 反向锚：原三条要点文字仍在');
  ok(p.includes('subtitles:[{at:0,…,dur:4.5},{at:4.5,…,dur:4.5}]'), 'B6 正例（拆镜+拆字幕+at落各镜首）写进 prompt');
}

// ── C 门禁余量 ────────────────────────────────────────────────
{
  const text24 = '一二三四五六七八九十一二三四五六七八九十一二三四五六七八';   // 24字 → 4s
  const mkIR = (subAt, shotDur, text) => ({
    scene: { type: 'tavern', mood: '暖', time: '夜', lighting: '烛光' },
    characters: [{ skin: 'hero', name: '英雄', pos: [0, 0, 0], appearance: '斗篷' }],
    beats: [{ at: 0, emotion: '平静', intensity: 0.5, note: '开场' }],
    shots: [{ at: 0, beatIndex: 0, cameraType: 'cut', shotType: 'WIDE', subject: 'A', dur: shotDur }],
    actions: [],
    subtitles: [{ at: subAt, speaker: 'A', text }],
  });
  const errsAt = (at) => validateStoryboardIR(mkIR(at, 6, text24)).filter(e => e.includes('subtitles['));
  ok(errsAt(4).length === 1 && errsAt(4)[0].includes('仅余 2s'), 'C1 6s镜+字幕at=4+需4s → 余量不足必红（改前放行）');
  ok(errsAt(0).length === 0, 'C2 反向锚：同例 at=0 不报（4 ≤ 6，与旧口径等价）');
  const text17 = '一二三四五六七八九十一二三四五六七';   // 17字 → 4s（恰好在 at=2.0 处贴合 6s 镜尾）
  const errsTol = (at, text) => validateStoryboardIR(mkIR(at, 6, text)).filter(e => e.includes('subtitles['));
  ok(errsTol(2.04, text17).length === 0, 'C3 反向锚：贴合点 +0.04s 浮点漂移在 0.05 容差内不报');
  ok(errsTol(2.06, text17).length === 1, 'C3b 贴合点 −0.06s（真不足）必红');
  const mono = validateStoryboardIR(mkIR(0, 9, '字'.repeat(64))).filter(e => e.includes('subtitles['));
  ok(mono.length === 0, 'C4 负向：9s 长镜独白 at=镜首不红（未加 >8s 硬门禁，合法反例不误杀）');
}

// ── D 节奏进修复 + E 终止性 ────────────────────────────────────
{
  const beatPart = {
    scene: { type: 'tavern', mood: '暖' },
    characters: [{ skin: 'hero', name: '英雄', pos: [0, 0, 0], appearance: '斗篷' }],
    beats: [{ at: 0, emotion: '平静', intensity: 0.5, note: '开场' }],
    visualContract: { palette: '暖' },
  };
  const plan9s = {
    shots: [{ at: 0, beatIndex: 0, cameraType: 'cut', shotType: 'WIDE', subject: 'A', dur: 9 }],
    actions: [{ charIndex: 0, at: 1, actionType: 'wave', dur: 2 }],
    subtitles: [{ at: 0, speaker: 'A', text: '你好，守卫。' }],
  };
  const story = '英雄走进酒馆，向守卫挥手打招呼。';
  const llm = async (sys) => JSON.stringify(sys.includes('故事分析器') ? beatPart : plan9s);

  const rr = { minShotDuration: 2.5, maxShotDuration: 8 };
  const r1 = await runStoryboardIrPipeline({ story, llmInvoke: llm, maxRepairRounds: 2, rhythmRules: rr });
  ok(r1.ok === true, 'D1 节奏越界不否决：ok 仍为 true（节奏不是门禁票）');
  ok(r1.rounds === 2, `D2 节奏触发修复：rounds 上升到上限（=2，实测 ${r1.rounds}）`);
  ok(r1.rhythmIssues.length === 1, 'D3 rhythmIssues 仍带出（不吞观测）');
  ok(r1.trace.some(t => t.name === 'repair_trigger'), 'D4 trace 含 repair_trigger');
  ok(r1.notes.some(n => n.includes('未修尽')), 'D5 末轮未修尽 note（不否决，如实记录）');
  ok(!r1.conformanceErrors.some(e => /节奏/.test(e)), 'D6 负向：节奏不写进 conformanceErrors');

  const r2 = await runStoryboardIrPipeline({ story, llmInvoke: llm, maxRepairRounds: 2, rhythmRules: null });
  ok(r2.rounds === 0 && r2.rhythmIssues.length === 0 && r2.ok === true,
    'D7 零回归锚：rhythmRules=null → rounds=0、无节奏项、产物不触发修复');

  // E 终止性：恒定越窗 mock → 轮数封顶、不抛异常
  ok(r1.trace.filter(t => t.name.startsWith('repair_loop#')).length === 2, 'E1 修复轮数封顶 == maxRepairRounds（不无限循环）');
  ok(r1.trace.filter(t => t.name === 'repair_trigger').length === 2, 'E2 每轮节奏触发各记一条（终止性可审计）');
}

console.log(`P-94-w2-api-time-budget: ${passN} pass / ${failN} fail`);
process.exit(failN > 0 ? 1 : 0);
