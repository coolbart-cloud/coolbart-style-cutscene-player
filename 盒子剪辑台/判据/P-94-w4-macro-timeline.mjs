#!/usr/bin/env node
/**
 * P-94-w4-macro-timeline — 第94轮 W4：API 2→3 时间窗单一出口、重盖章生效、
 * 确定性回压、空窗可见、门禁补齐。
 *
 * A 时间窗出口（W4-A）：extractShotWindows 自由文本 → source='freeform' 且窗与
 *   parseShotLine 同；五区块（含 fade 行）→ source='blocks' 且不含 fade；缺 dur 行
 *   跳过并记 note（不臆造默认 2s）。
 * B 重盖章生效（W4-B）：五区块输入 → notes 含「时间轴重盖章」且 IR camera 被盖成
 *   分镜行真值；自由文本输入同样生效（零回归：摘要仍为「通过（0 越界）」）。
 * C 空窗可见（W4-C）：无时间分镜 → trace「未执行（无镜头时间窗）」+ note；ok 语义
 *   不变（不因不可见信息而红）。
 * D 确定性回压（W4-D）：4s 镜内 wave{0.5,5} → dur 压到 ≤3.5 且 ≥1.68（自然×0.7）
 *   且 time+dur ≤ 4.05；字幕{time:3,需2s} → time 提前 ≤2.0；不越窗样本逐字段不变
 *   且无 note；自然下限超镜长 → 不回压、保留错误、有 note。
 * E 门禁补齐（W4-E）：字幕余量/字幕落镜/动作落镜三条各自正反向；9s 独白不红；
 *   shots=[] 仍返回 []。
 * F 依赖与零回归：macro-ir-pipeline 复用 window-fit 共享件（不写第二份拟合实现）。
 *
 * sideEffect none，纯 Node 离线。
 */
import path from 'node:path';
import fs from 'node:fs';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612152151';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };

const rp = await imp('js/converters/reverse-parse.js');
const mp = await imp('js/converters/macro-ir-pipeline.js');
const mi = await imp('js/converters/macro-ir.js');
const ta = await imp('js/translation-agent.js');
const { extractShotWindows } = rp;
const { runMacroIrPipeline, clampIrActionsToShotWindows, normalizeIrSubtitleTiming, normalizeDialogueCarrierDurations, buildIrSystemPrompt } = mp;
const { validateMacroTimeline, ensureSpeechActions, normalizeMacroIR } = mi;
const { parseShotLine } = ta;

// ── A 时间窗出口 ──────────────────────────────────────────────
{
  const free = '镜头1 (0-4s)：中景·平视 | 距离5 | 他挥手 → 固定机位\n镜头2 (4-8s)：特写 | 守卫抬头 → 固定机位';
  const fw = extractShotWindows(free);
  const line1 = parseShotLine(free.split('\n')[0]);
  ok(fw.source === 'freeform' && fw.windows.length === 2, 'A1 自由文本 → source=freeform，2 窗');
  ok(fw.windows[0].startT === line1.startT && fw.windows[0].endT === line1.endT, 'A2 反向锚：窗 == parseShotLine 起止（精度不走 toFixed(1) 转写）');

  const blocks = ['[镜头]', '0: fade_in dur=1.0', '0: cut dur=4', '4: cut dur=4'].join('\n');
  const bw = extractShotWindows(blocks);
  ok(bw.source === 'blocks' && bw.windows.length === 2, 'A3 五区块 → source=blocks，fade 不计窗（转场不是镜头）');
  ok(bw.windows[0].startT === 0 && bw.windows[0].endT === 4 && bw.windows[1].startT === 4 && bw.windows[1].endT === 8,
    'A4 五区块窗 == time..time+dur');
  const neg = extractShotWindows(blocks);
  ok(neg.windows.every(w => !(w.startT === 0 && w.endT === 1)) && neg.windows.length !== 3,
    'A5 负向：fade 行算进 windows 必红（windows 数 ≠ 镜头行数）');

  const miss = extractShotWindows(['[镜头]', '0: cut dur=4', '4: cut'].join('\n'));
  ok(miss.windows.length === 1 && miss.notes.some(n => n.includes('缺有效 dur')),
    'A6 缺 dur 行跳过并记 note（不臆造默认 2s）');
}

// ── B/C 管线：重盖章生效 + 空窗可见 ───────────────────────────
{
  const ir = {
    scene: { type: 'plains' },
    camera: [{ time: 0, type: 'cut', shotType: 'medium', subject: 'A', duration: 4, support: 'locked_off' }],
    characters: [{ skin: 'hero', position: [-4, 15, 0], actions: [{ time: 0.5, type: 'wave', duration: 5 }] }, { skin: 'guard', position: [4, 15, 0], actions: [] }],
    subtitles: [], dependencies: [], effects: [],
  };
  const structured = '[场景]\ntype=plains\n\n[人物A]\nskin=hero\npos=-4,15,0\n\n[人物B]\nskin=guard\npos=4,15,0\n\n[镜头]\n0: cut shot=medium subject=A dur=4';
  const rs = await runMacroIrPipeline({ storyboard: structured, llmInvoke: async () => JSON.stringify(ir), maxRepairRounds: 0 });
  ok((rs.normalizeNotes || []).some(n => n.includes('时间轴重盖章')), 'B1 E11 五区块：重盖章生效（改前静默跳过）');
  const cam = ((rs.ir || {}).camera || []).find(c => c.type === 'cut');
  ok(cam && cam.time === 0 && cam.duration === 4, 'B2 IR camera 被盖成分镜行真值（time=0, dur=4）');
  ok((rs.normalizeNotes || []).some(n => n.includes('时间窗回压')), 'B3 越窗动作被确定性回压并记 note');
  const act = (((rs.ir || {}).characters || [])[0].actions || [])[0];
  ok(act && act.time + act.duration <= 4 + 0.05 && act.duration >= 1.68,
    'B4 wave 0.5+5s/4s 镜 → 回压后 end ≤ 4.05 且 dur ≥ 1.68（自然×0.7 下限）');

  const freeform = '镜头1 (0.0-4.0s)：中景·平视 | 距离5 | 他挥手 → 固定机位';
  const rf = await runMacroIrPipeline({ storyboard: freeform, llmInvoke: async () => JSON.stringify(ir), maxRepairRounds: 0 });
  ok((rf.normalizeNotes || []).some(n => n.includes('时间轴重盖章')), 'B5 E12 自由文本：重盖章同样生效');
  const tc = rf.trace.find(t => t.name === 'timeline_conformance');
  ok(tc && tc.summary === '通过（0 越界）', 'B6 反向锚：有窗 0 越界摘要仍为「通过（0 越界）」逐字节不变');
  ok(rf.trace.some(t => t.name === 'shot_windows' && t.summary.includes('freeform')), 'B7 窗口来源单列 trace（shot_windows）');

  // C 空窗可见
  const noWin = await runMacroIrPipeline({
    storyboard: '[人物A]\nskin=hero\npos=0,15,0',
    llmInvoke: async () => JSON.stringify({ scene: { type: 'plains' }, camera: [], characters: [{ skin: 'hero', position: [0, 15, 0], actions: [] }], subtitles: [], dependencies: [], effects: [] }),
    maxRepairRounds: 0,
  });
  const tcN = noWin.trace.find(t => t.name === 'timeline_conformance');
  ok(tcN && tcN.summary.includes('未执行'), 'C1 无时间分镜 → trace「未执行（无镜头时间窗）」（消灭静默通过）');
  ok((noWin.normalizeNotes || []).some(n => n.includes('无镜头时间窗')), 'C2 note 含「无镜头时间窗」');
  ok(noWin.ok === true, 'C3 负向：无窗时 ok 仍为 true（不因不可见信息而红）');
}

// ── D 确定性回压（单元级）─────────────────────────────────────
{
  const wins4 = [{ startT: 0, endT: 4 }];
  const ir1 = { characters: [{ actions: [{ time: 0.5, type: 'wave', duration: 5 }] }], subtitles: [{ time: 3, text: '一二三四五六七八' }] };
  const n1 = [];
  clampIrActionsToShotWindows(ir1, wins4, n1);
  normalizeIrSubtitleTiming(ir1, wins4, n1);
  const a1 = ir1.characters[0].actions[0];
  ok(a1.time + a1.duration <= 4.05 && a1.duration <= 3.5 && a1.duration >= 1.68,
    `D1 4s 镜内 wave{0.5,5} → dur=${a1.duration} ∈ [1.68,3.5] 且 end ≤ 4.05`);
  ok(ir1.subtitles[0].time <= 2.0, `D2 字幕{time:3,需2s} → 提前到 ${ir1.subtitles[0].time} ≤ 2.0`);
  ok(n1.some(n => n.includes('时间窗回压')) && n1.some(n => n.includes('字幕时间回压')), 'D3 回压 note 可见');

  const ir2 = { characters: [{ actions: [{ time: 0.5, type: 'wave', duration: 1 }] }], subtitles: [] };
  const n2 = [];
  clampIrActionsToShotWindows(ir2, wins4, n2);
  normalizeIrSubtitleTiming(ir2, wins4, n2);
  ok(JSON.stringify(ir2) === JSON.stringify({ characters: [{ actions: [{ time: 0.5, type: 'wave', duration: 1 }] }], subtitles: [] }) && n2.length === 0,
    'D4 反向锚：不越窗样本逐字段不变且无 note（零回归）');

  const ir3 = { characters: [{ actions: [{ time: 0, type: 'look_around', duration: 2.0 }] }], subtitles: [] };
  const n3 = [];
  clampIrActionsToShotWindows(ir3, [{ startT: 0, endT: 1.5 }], n3);
  ok(JSON.stringify(ir3.characters[0].actions[0]) === '{"time":0,"type":"look_around","duration":2}'
    && n3.some(n => n.includes('不回压') && n.includes('交门禁')),
    'D5 负向：自然下限(2.1s)超镜长(1.5s) → 不回压、有 note、保留错误交门禁');
}

// ── E 门禁补齐 ────────────────────────────────────────────────
{
  const wins = [{ startT: 0, endT: 4 }];
  const m1 = validateMacroTimeline({ characters: [{ actions: [] }], subtitles: [{ time: 3, text: '一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十' }] }, wins);
  ok(m1.some(e => e.includes('subtitles[0]') && e.includes('仅余')), 'E1 字幕余量不足必红（time=3 起余 1s < 需 6s）');
  const m2 = validateMacroTimeline({ characters: [{ actions: [] }], subtitles: [{ time: 9, text: '你好' }] }, wins);
  ok(m2.some(e => e.includes('未落在任何镜头窗内')), 'E2 字幕落镜外必红（改前静默跳过）');
  const m3 = validateMacroTimeline({ characters: [{ actions: [{ time: 9, type: 'wave', duration: 1 }] }], subtitles: [] }, wins);
  ok(m3.some(e => e.includes('未落在任何镜头窗内')), 'E3 动作落镜外必红（改前静默跳过）');
  const m4 = validateMacroTimeline({ characters: [{ actions: [] }], subtitles: [{ time: 0, text: '字'.repeat(64) }] }, [{ startT: 0, endT: 9 }]);
  ok(m4.length === 0, 'E4 反向锚：9s 长镜独白 at=镜首不红（不加 >8s 硬门禁）');
  ok(validateMacroTimeline({ characters: [], subtitles: [] }, []).length === 0, 'E5 反向锚：shots=[] 仍返回 []（可见性由 W4-C 负责）');
  // W4-D 回压后能装下的不再报错
  const m6 = validateMacroTimeline({ characters: [{ actions: [{ time: 1, type: 'wave', duration: 2 }] }], subtitles: [{ time: 0, text: '你好' }] }, wins);
  ok(m6.length === 0, 'E6 反向锚：回压后窗内合法动作/字幕不红（0 越界）');
}

// ── G 对白→说话动作承载契约 ───────────────────────────────────
{
  const notes = [];
  const ir = {
    camera: [{ time: 4, type: 'cut', duration: 8 }],
    characters: [
      { actions: [{ time: 4, type: 'face', duration: 2 }] },
      { actions: [{ time: 7.6, type: 'dodge', duration: 1 }] },
    ],
    subtitles: [
      { time: 4, speaker: 'A', text: '已有同刻动作' },
      { time: 7, speaker: 'B', text: '这句台词需要三秒钟左右才能说完' },
      { time: 9, speaker: 'X', text: '未知说话人' },
    ],
  };
  const result = ensureSpeechActions(ir, [{ startT: 4, endT: 12 }], notes);
  ok(result.added === 1, 'G1 仅为无承载动作且有间隙的 B 字幕补 1 张 talk');
  const bActions = ir.characters[1].actions;
  ok(bActions[0].type === 'talk' && Math.abs(bActions[0].time - 7) < 1e-6, 'G2 talk 起点等于字幕起点并按时间插入');
  ok(Math.abs(bActions[0].duration - 0.6) < 1e-6, 'G3 talk 先填到下一动作前（0.6s），不与 dodge 重叠');
  ok(notes.some((n) => n.includes('talk@7')), 'G4 补卡留下可追溯 note');

  const covered = {
    characters: [{ actions: [{ time: 10.4, type: 'shake_head', duration: 2 }] }],
    subtitles: [{ time: 10.5, speaker: 'A', text: '动作区间覆盖台词起点' }],
  };
  ensureSpeechActions(covered, [{ startT: 10, endT: 14 }], []);
  ok(covered.characters[0].actions.length === 1, 'G5 已覆盖台词起点时不重复补 talk');

  const tooClose = {
    characters: [{ actions: [{ time: 7.2, type: 'dodge', duration: 1 }] }],
    subtitles: [{ time: 7, speaker: 'A', text: '下一动作很近' }],
  };
  const closeResult = ensureSpeechActions(tooClose, [{ startT: 7, endT: 10 }], []);
  ok(closeResult.added === 0 && closeResult.skipped[0]?.reason === 'upcoming-action-too-close',
    'G6 下一动作 <0.25s 时不硬塞重叠短 talk');

  const prompt = buildIrSystemPrompt('');
  ok(prompt.includes('每条字幕必须能绑定到同说话人的动作卡') && prompt.includes('"talk"'),
    'G7 2→3 prompt 明确对白说话动作契约');
}

console.log('G8. 码头/桥岸场景不回落平原，对白冲突不自动放大成打斗');
{
  const normalized = normalizeMacroIR({ scene: { type: '黄昏码头' }, camera: [], characters: [] });
  ok(normalized.ir.scene.type === 'bridge', 'G8 中文码头场景归一化为 bridge');
  const prompt = buildIrSystemPrompt('');
  ok(prompt.includes('码头/渡口/桥岸对应 bridge'), 'G8 prompt 要求保留明确场景语义');
  ok(prompt.includes('对白情绪不等于打斗'), 'G8 prompt 限制把语言冲突放大成攻击动作');
  const agentSrc = fs.readFileSync(path.join(ROOT, 'js/translation-agent.js'), 'utf8');
  ok(/return 'bridge'/.test(agentSrc) && /码头\|渡口/.test(agentSrc),
    'G8 1→2 确定性场景检测包含码头/桥岸分支');
}

// ── F 依赖与零回归 ────────────────────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'js/converters/macro-ir-pipeline.js'), 'utf8');
  ok(src.includes("from '../window-fit.js") && src.includes('clampEventsToWindow'),
    'F1 macro-ir-pipeline 复用 window-fit 共享件（W3-A 依赖）');
  ok(!/\bdur=\(?\[?\\?d/.test(src.replace(/[^]*?window-fit[^]*?\n/gm, '')) || !/replace\([^)]*dur=/m.test(src.split('restampTimelineFromShots')[0] === undefined ? src : src),
    'F2 负向：管线文件不含第二份 dur= 正则缩放实现');
  ok(buildIrSystemPrompt('').includes('[镜头]') && buildIrSystemPrompt('').includes('[字幕]')
    && buildIrSystemPrompt('').includes('fade_in'), 'F3 W4-F：prompt 时间成本段含五区块/字幕锚点/转场口径');
}

// ── H 字幕 duration 校准（WP15 浏览器回归补齐）────────────────
{
  const wins45 = [{ startT: 0, endT: 4.5 }];
  const longText = '这是一句需要四秒钟才能说完的长台词内容';
  const irDur = { characters: [], subtitles: [{ time: 0, text: longText, duration: 2 }] };
  const nDur = [];
  normalizeIrSubtitleTiming(irDur, wins45, nDur);
  ok(irDur.subtitles[0].duration === 4 && nDur.some((n) => n.includes('字幕时长校准')),
    `H1 字幕 duration=2 且台词需 4s → duration 校准为 ${irDur.subtitles[0].duration}，记录字幕时长校准 note`);

  const irKeep = { characters: [], subtitles: [{ time: 0, text: '短句', duration: 5 }] };
  const nKeep = [];
  normalizeIrSubtitleTiming(irKeep, [{ startT: 0, endT: 6 }], nKeep);
  ok(irKeep.subtitles[0].duration === 5 && !nKeep.some((n) => n.includes('字幕时长校准')),
    'H2 反向锚：已有更长 duration=5 不被缩短，也不产生校准 note');

  const irMove = { characters: [], subtitles: [{ time: 3, text: longText, duration: 2 }] };
  const nMove = [];
  normalizeIrSubtitleTiming(irMove, wins45, nMove);
  ok(irMove.subtitles[0].duration === 4 && irMove.subtitles[0].time <= 0.5
    && nMove.some((n) => n.includes('字幕时间回压')) && nMove.some((n) => n.includes('字幕时长校准')),
    `H3 需 4s 字幕原 time=3,dur=2 → 校准并提前到 time=${irMove.subtitles[0].time},dur=${irMove.subtitles[0].duration}`);

  const irTooLong = { characters: [], subtitles: [{ time: 0, text: '字'.repeat(64), duration: 2 }] };
  const nTooLong = [];
  normalizeIrSubtitleTiming(irTooLong, [{ startT: 0, endT: 4 }], nTooLong);
  const tooLongErrs = validateMacroTimeline(irTooLong, [{ startT: 0, endT: 4 }]);
  ok(irTooLong.subtitles[0].duration === 2 && tooLongErrs.some((e) => e.includes('仅余')),
    'H4 负向：台词秒数超过整镜长 → 不改 duration，保留错误交门禁');
}

// ── I 对白承载动作自然时长契约（WP15 上游时长语义）────────────────
{
  const longLine = '这是一句需要四秒钟才能说完的长台词内容';
  const ir = {
    characters: [
      { skin: 'hero', actions: [{ time: 0, type: 'shake_head', duration: 4.5 }] },
      { skin: 'hero', actions: [{ time: 0, type: 'talk', duration: 4 }] },
      { skin: 'hero', actions: [{ time: 0, type: 'walk', duration: 5 }] },
    ],
    subtitles: [
      { time: 0, speaker: 'A', text: longLine },
      { time: 0, speaker: 'B', text: longLine },
      { time: 0, speaker: 'C', text: longLine },
    ],
  };
  const notes = [];
  const res = normalizeDialogueCarrierDurations(ir, notes);
  ok(ir.characters[0].actions[0].duration === 1 && ir.characters[1].actions[0].duration === 2,
    `I1 对白承载 shake_head 4.5→${ir.characters[0].actions[0].duration}、talk 4→${ir.characters[1].actions[0].duration}（只留自然表演段）`);
  ok(ir.characters[2].actions[0].duration === 5, 'I2 反向锚：移动动作 walk 不缩（位移时长是物理真值）');
  ok(res.adjusted === 2 && notes.some((n) => n.includes('对白承载动作时长校准')),
    'I3 调整计数=2 且记录可追溯 note');

  const shortIr = { characters: [{ actions: [{ time: 0, type: 'nod', duration: 0.8 }] }], subtitles: [{ time: 0, speaker: 'A', text: '嗯' }] };
  const shortNotes = [];
  const shortRes = normalizeDialogueCarrierDurations(shortIr, shortNotes);
  ok(shortRes.adjusted === 0 && shortIr.characters[0].actions[0].duration === 0.8 && shortNotes.length === 0,
    'I4 反向锚：已短于自然成本的动作不被反向拉长，也不产生 note');

  const mockIr = {
    scene: { type: 'plains' },
    camera: [{ time: 0, type: 'cut', shotType: 'medium', subject: 'A', duration: 4 }],
    characters: [{ skin: 'hero', position: [0, 0, 0], actions: [{ time: 0, type: 'shake_head', duration: 4 }] }],
    subtitles: [{ time: 0, speaker: 'A', text: longLine, duration: 2 }],
    dependencies: [], effects: [],
  };
  const pipe = await runMacroIrPipeline({
    storyboard: '镜头1 (0-4s)：中景·平视 | 角色A摇头说话 → 固定机位',
    llmInvoke: async () => JSON.stringify(mockIr), maxRepairRounds: 0,
  });
  ok(pipe.ok === true && pipe.ir.characters[0].actions[0].duration === 1
    && (pipe.normalizeNotes || []).some((n) => n.includes('对白承载动作时长校准')),
    `I5 管线接线：分镜→IR→宏 后 shake_head 回落为 ${pipe.ir?.characters?.[0]?.actions?.[0]?.duration}s 并记录 note`);

  const missingIr = { characters: [{ actions: [
    { time: 0, type: 'shake_head' },
    { time: 0, type: 'walk', duration: 2 },
  ] }], subtitles: [{ time: 0, speaker: 'A', text: longLine }] };
  const missingNotes = [];
  const missingRes = normalizeDialogueCarrierDurations(missingIr, missingNotes);
  ok(missingRes.adjusted === 1 && missingIr.characters[0].actions[0].duration === 1
    && missingIr.characters[0].actions[1].duration === 2,
    'I6 省略 duration 的对白承载动作补自然成本（shake_head→1），同刻 walk 保持原位移时长');
}

console.log(`P-94-w4-macro-timeline: ${passN} pass / ${failN} fail`);
process.exit(failN > 0 ? 1 : 0);
