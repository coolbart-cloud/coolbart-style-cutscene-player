#!/usr/bin/env node
/**
 * P-blocking.mjs — 时间轴重盖章 + 位移伴生层判据（第72轮）
 * ============================================================
 * 守两件事：
 *   B组 时间轴：2→3 管线的 camera time/duration 必须取自分镜行起止秒，
 *     动作时刻不得越出总时长。病灶（工单-第72轮取证）：LLM 把 5.3s 的片
 *     写成 8s、动作落在 6s——分镜行的真值被丢弃，LLM 自行发明时长。
 *   C组 位移：分镜 desc 明写位移动词（走向/逼近/后退）时，宏必须出现方向正确的
 *     walk path；无位移动词时必须零注入（负向控制——判据必须能变红才算有判别力）。
 *
 * 全程 mock llmInvoke（管线设计的注入依赖），不依赖 5010，不调真 LLM。
 *
 * sideEffect: none（只读：纯函数管线，不写文件、不开浏览器、不碰 5010）
 * requires: none（纯 Node 离线）
 */
import { runMacroIrPipeline } from '../js/converters/macro-ir-pipeline.js?v=202612292140';
import { planBlocking } from '../js/converters/blocking-planner.js?v=202612292140';

const results = [];
const assert = (name, ok, detail = '') => results.push({ name, ok, detail });

// ── mock LLM：刻意产「漂移时间轴 + 发明坐标」的 IR（还原第72轮取证的病灶形态）──
function mockIr(drift = true, inventedPos = true) {
  return JSON.stringify({
    scene: { type: 'plains' },
    camera: [
      { time: drift ? 0 : 0, type: 'cut', shotType: 'wide', subject: 'A', duration: drift ? 8 : 5.3 },
      { time: drift ? 0 : 0, type: 'cut', shotType: 'medium', subject: 'B', duration: drift ? 2 : 1.2 },
      { time: drift ? 2 : 1.2, type: 'cut', shotType: 'close', subject: 'A', duration: 2 },
    ],
    characters: [
      { skin: 'hero', position: inventedPos ? [0, 0, 0] : [-4, 15, 0], actions: [{ time: drift ? 6 : 0, type: 'look_at', duration: 2, target: 'B' }] },
      { skin: 'guard', position: inventedPos ? [9, 9, 9] : [4, 15, 0], actions: [{ time: 0, type: 'idle', duration: 3 }] },
    ],
    subtitles: [],
  });
}
const run = (storyboard, irJson) => runMacroIrPipeline({
  storyboard,
  llmInvoke: async () => irJson,
  maxRepairRounds: 0,
});

// ── 共同输入：3 镜行式分镜（0-5.3 / 0-1.2 / 1.2-2.6）────────────────────
const SB_BASE = [
  '镜头1 (0-5.3s)：远景·平视 | 距离5 | A注视B，B待机 → 固定机位',
  '镜头2 (0-1.2s)：特写·平视 | 距离5 | A注视B → 固定机位',
  '镜头3 (1.2-2.6s)：过肩·平视 | 距离5 | A对话，B对话 → 固定机位',
].join('\n');

// ══ B组：时间轴重盖章 ══
{
  const r = await run(SB_BASE, mockIr(true, true));
  assert('B1 管线成功', r.ok === true, r.ok ? '' : JSON.stringify(r.conformanceErrors || r.lintErrors || []).slice(0, 200));
  const ir = r.ir || {};
  const cams = ir.camera || [];
  const expect = [[0, 5.3], [0, 1.2], [1.2, 1.4]];
  const bad = [];
  cams.forEach((c, i) => {
    if (c.time !== expect[i][0]) bad.push(`cam[${i}].time=${c.time} 期望${expect[i][0]}`);
    if (Math.abs((c.duration || 0) - expect[i][1]) > 1e-6) bad.push(`cam[${i}].dur=${c.duration} 期望${expect[i][1]}`);
  });
  assert('B2 camera time/duration 与分镜行起止秒一致', cams.length === 3 && bad.length === 0, bad.join('；') || '3 镜全一致');
  const acts = (ir.characters || []).flatMap(c => c.actions || []);
  const overflow = acts.filter(a => typeof a.time === 'number' && a.time + (a.duration || 0) > 5.3 + 1e-6);
  assert('B3 动作时刻全部钳回总时长内', overflow.length === 0, overflow.length ? `越界 ${overflow.length} 处（如 time=${overflow[0].time}）` : '0 处越界');
  assert('B4 重盖章有 note 留痕', (r.normalizeNotes || []).some(n => n.includes('时间轴重盖章')),
    (r.normalizeNotes || []).join(' | ').slice(0, 200));

  // B5 负向控制：LLM 时间正确（drift=false）时重盖章不改变任何值（幂等）
  const r2 = await run(SB_BASE, mockIr(false, false));
  const cams2 = (r2.ir || {}).camera || [];
  const same = cams2.length === 3 && cams2.every((c, i) => c.time === expect[i][0] && Math.abs((c.duration || 0) - expect[i][1]) < 1e-6);
  assert('B5 负向控制：LLM 时间本就正确时重盖章幂等', r2.ok === true && same,
    same ? '幂等' : JSON.stringify(cams2.map(c => [c.time, c.duration])));

  // B6 位置确定性覆盖：LLM 发明的 [0,0,0]/[9,9,9] 必须被 planner 初值覆盖
  const pos = (r.ir.characters || []).map(c => c.position);
  assert('B6 characters.position 被 planner 初值覆盖（LLM 不发明坐标）',
    JSON.stringify(pos) === JSON.stringify([[-4, 15, 0], [4, 15, 0]]), JSON.stringify(pos));
}

// ══ C组：位移伴生层 ══
{
  // C1 规划器单测：走向B + B后退
  const SB_MOVE = [
    '镜头1 (0-4s)：远景·平视 | 距离5 | A走向B，B后退一步 → 固定机位',
  ].join('\n');
  const blk = planBlocking(SB_MOVE);
  assert('C1 规划器解析出镜头行', blk.shots.length === 1, `${blk.shots.length} 行`);
  const evA = blk.events.find(e => e.char === 'A');
  const evB = blk.events.find(e => e.char === 'B');
  assert('C2 A「走向B」产出朝向正确的 walk 事件',
    !!evA && evA.path[0][0] === -4 && evA.path[1][0] === 2 && evA.source === 'desc-verb',
    evA ? JSON.stringify(evA.path) : '无事件');
  assert('C3 B「后退」产出远离方向的 walk 事件',
    !!evB && evB.path[0][0] === 4 && evB.path[1][0] === 6,
    evB ? JSON.stringify(evB.path) : '无事件');

  // C2 管线整测：宏里必须出现这两条 walk
  const r = await run(SB_MOVE, mockIr(true, true));
  const macro = r.macroText || '';
  assert('C4 宏产物含 A→B 的 walk 行', /walk path=-4,15,0;2,15,0/.test(macro),
    (macro.match(/walk[^\n]*/) || ['无 walk 行']).join(' | ').slice(0, 120));
  assert('C5 宏产物含 B 远离的 walk 行', /walk path=4,15,0;6,15,0/.test(macro), '');

  // C3 负向控制：无位移动词 → 零注入，位置保持默认
  const rQuiet = await run(SB_BASE, mockIr(true, true));
  const macroQ = rQuiet.macroText || '';
  assert('C6 负向控制：无位移动词时分镜零 walk 注入', !/walk/.test(macroQ),
    (macroQ.match(/walk[^\n]*/) || ['无 walk']).join('').slice(0, 80));
  assert('C7 负向控制：位置仍是默认 ±4（产物与改前同形）',
    /pos=-4,15,0/.test(macroQ) && /pos=4,15,0/.test(macroQ), '');

  // C4 位置继承：镜1 A 走到 2，镜2 再「走向B」→ 从 2 出发到 2（间距2 已到位则不产事件）
  const SB_CHAIN = [
    '镜头1 (0-3s)：远景·平视 | 距离5 | A走向B → 固定机位',
    '镜头2 (3-6s)：中景·平视 | 距离5 | A逼近B → 固定机位',
  ].join('\n');
  const blk2 = planBlocking(SB_CHAIN);
  assert('C8 位置继承：第二镜逼近时 A 已在间距内则不再产事件', blk2.events.length === 1,
    `events=${JSON.stringify(blk2.events.map(e => [e.char, e.time, e.path]))}`);

  // C5 1→2 实测高频形态（第72轮活产物取证）：「A一步步逼近」无宾语、「B后撤步」
  const SB_REAL = [
    '镜头1 (0-3s)：中景·平视 | 距离5 | A一步步逼近，镜头稳定前压 → 固定机位',
    '镜头2 (3-6s)：中近景·平视 | 距离5 | B后撤步，退路被封 → 固定机位',
  ].join('\n');
  const blk3 = planBlocking(SB_REAL);
  const evA3 = blk3.events.find(e => e.char === 'A');
  const evB3 = blk3.events.find(e => e.char === 'B');
  assert('C9 无宾语「逼近」→ 主语朝对方走（1→2 压缩句式）',
    !!evA3 && evA3.path[0][0] === -4 && evA3.path[1][0] === 2,
    evA3 ? JSON.stringify(evA3.path) : '无事件');
  assert('C10 「后撤步」是远离动词（1→2 高频写法）',
    !!evB3 && evB3.path[0][0] === 4 && evB3.path[1][0] === 6,
    evB3 ? JSON.stringify(evB3.path) : '无事件');
}

const failed = results.filter(r => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  ' + r.detail : ''}`);
}
console.log(`P-blocking: 通过 ${results.length - failed.length} / 失败 ${failed.length}`);
process.exit(failed.length ? 1 : 0);
