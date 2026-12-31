/**
 * P-storyboard-lang-unity.mjs — 分镜两种方言的桥接一致性（第59轮 P2）
 * ============================================================
 * 背景：2 层产出两种语言——
 *   local 侧：`镜头N (a-b)：景别·视角 | 距离 | 描述 → 运镜`（4 槽自由文本）
 *   api 侧：  `[场景] / [人物A] / [镜头] 0: cut shot=…`（五区块结构化）
 * 两者互不认 ⇒ 12 条路径不能自由组合。
 *
 * 本判据守什么（不裁语言，只守桥通）：
 *   U1 语言检测器互斥（同一份文本不会同时被认成两种）
 *   U2 桥幂等（五区块输入原样返回，不二次改写）
 *   U3 桥单向有效（4 槽 → 五区块，且结果被检测器认作结构化）
 *   U4 4 槽产物喂 07（local 分镜→宏）能出 shot=
 *   U5 五区块产物喂 07 也能出 shot=（02 产物喂 07）
 *   U6 4 槽产物喂 08 管线（api 分镜→宏）时，进 LLM 的 prompt 已是五区块（01 产物喂 08）
 *   U7 五区块入参在 prompt 中不被二次改写（shot=medium 原样）
 *   U8 负向控制：散文不是分镜，桥不得硬造 [镜头]
 *   U9 桥只有单点：macro-ir-pipeline.js 里 normalizeStoryboardDialect 调用恰 1 处
 *   U10 负向锚：api 转换器仍 import local 同一份算法（两面不是两套代码）
 *
 * 用法：node 判据/P-storyboard-lang-unity.mjs
 */
import { readFileSync } from 'node:fs';
import {
  normalizeStoryboardDialect, isStructuredStoryboard, isFreeformStoryboard, parseBlocks,
} from '../js/converters/reverse-parse.js?v=202612292140';
import { storyboard_to_macro } from '../js/converters/local/storyboard_to_macro.js?v=202612292140';
import { runMacroIrPipeline } from '../js/converters/macro-ir-pipeline.js?v=202612292140';

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; fails.push(name); console.log(`  ✗ ${name}${extra ? ' | ' + extra : ''}`); }
}

// ── 固定样本（确定性，不依赖 LLM）────────────────────────────
const FREE = '镜头1 (0-2s)：中景·平视 | 距离5 | 英雄站立 → 固定机位';
const BLOCK = [
  '[场景]', 'type=grassland',
  '[人物A]', 'skin=hero', 'pos=0,16,0',
  '[镜头]', '0: cut shot=medium dist=5',
].join('\n');
const PROSE = '黄昏草原上英雄向好友挥手。';

// ── U1 语言检测器互斥 ─────────────────────────────────────────
console.log('\n── U1 语言检测器 ──────────────────────────────────');
ok(isStructuredStoryboard(BLOCK) === true, 'U1a 五区块被认成结构化');
ok(isFreeformStoryboard(FREE) === true, 'U1b 4 槽被认成自由文本');
ok(isStructuredStoryboard(FREE) === false, 'U1c 4 槽不被认成结构化（互斥）');
ok(isFreeformStoryboard(BLOCK) === false, 'U1d 五区块不被认成自由文本（互斥）');

// ── U2 桥幂等 ────────────────────────────────────────────────
console.log('\n── U2 桥幂等 ──────────────────────────────────────');
ok(normalizeStoryboardDialect(BLOCK) === BLOCK, 'U2a 五区块入参原样返回（不二次改写）');

// ── U3 桥单向有效 ────────────────────────────────────────────
console.log('\n── U3 4 槽 → 五区块 ───────────────────────────────');
{
  const norm = normalizeStoryboardDialect(FREE);
  ok(norm !== FREE, 'U3a 4 槽确实被改写（不是原样返回）');
  // 口径说明：isStructuredStoryboard 判的是「骨架齐」([场景]+[人物A])，桥接只翻镜头段，
  // 不补骨架（补就是造数据）。桥的真实消费方是 parseBlocks，故此处断言消费方，不断言骨架。
  ok(parseBlocks(norm).ok === true, 'U3b 改写结果能被 parseBlocks 消费（消费方口径）');
  ok(/^\[镜头\]/m.test(norm) && /shot=/.test(norm), 'U3c 改写结果含 [镜头] 与 shot=', norm.slice(0, 60));
  // 反向锚：归一产物既不算骨架结构化、也不再是自由文本 ⇒ 只许喂 LLM prompt，不许喂 local 门禁。
  ok(isStructuredStoryboard(norm) === false && isFreeformStoryboard(norm) === false,
    'U3d 归一产物两个检测器都不认（只许喂 08 的 prompt，不许喂 07 的入口门禁）');
}

// ── U4 / U5 两侧产物都能喂 07 ────────────────────────────────
console.log('\n── U4/U5 产物喂 07（local 分镜→宏）────────────────');
{
  const r4 = storyboard_to_macro(FREE);
  ok(r4.ok === true && /shot=/.test(r4.output || ''), 'U4 4 槽（01 产物）喂 07 出 shot=',
    r4.ok ? '' : JSON.stringify(r4.errors || []));
  const r5 = storyboard_to_macro(BLOCK);
  ok(r5.ok === true && /shot=/.test(r5.output || ''), 'U5 五区块（02 产物）喂 07 出 shot=',
    r5.ok ? '' : JSON.stringify(r5.errors || []));
}

// ── U6 / U7 两侧产物都能喂 08（进 LLM 的 prompt）──────────────
console.log('\n── U6/U7 产物喂 08（api 分镜→宏）──────────────────');
{
  let capFree = '', capBlock = '';
  const mock = (sink) => async (sys, user) => { sink.v = user; return '{}'; };
  const s1 = { v: '' }, s2 = { v: '' };
  await runMacroIrPipeline({ storyboard: FREE, llmInvoke: mock(s1), maxRepairRounds: 0 });
  await runMacroIrPipeline({ storyboard: BLOCK, llmInvoke: mock(s2), maxRepairRounds: 0 });
  capFree = s1.v; capBlock = s2.v;
  ok(capFree.includes('[镜头]') && /shot=/.test(capFree),
    'U6 4 槽（01 产物）进 prompt 时已是五区块');
  ok(capBlock.includes('shot=medium'), 'U7 五区块入参不被二次改写（shot=medium 原样）');
}

// ── U8 负向控制：散文不硬造分镜 ───────────────────────────────
console.log('\n── U8 负向控制 ────────────────────────────────────');
ok(normalizeStoryboardDialect(PROSE) === PROSE, 'U8 散文入参原样返回（不硬造 [镜头]）');
ok(!/^\[镜头\]/m.test(normalizeStoryboardDialect(PROSE)), 'U8b 散文归一后仍无 [镜头] 行');

// ── U9 桥只有单点 ────────────────────────────────────────────
console.log('\n── U9 单点桥接 ────────────────────────────────────');
{
  const src = readFileSync(new URL('../js/converters/macro-ir-pipeline.js', import.meta.url), 'utf8');
  const hits = (src.match(/normalizeStoryboardDialect\s*\(/g) || []).length;
  ok(hits === 1, `U9 macro-ir-pipeline.js 里桥接调用恰 1 处（防第二套归一）`, `实为 ${hits}`);
}

// ── U10 负向锚：两面不是两套代码 ──────────────────────────────
console.log('\n── U10 两面同源 ────────────────────────────────────');
{
  const api = readFileSync(new URL('../js/converters/api/storyboard_to_macro.js', import.meta.url), 'utf8');
  ok(/import\(['"]\.\.\/local\/storyboard_to_macro\.js/.test(api),
    'U10 api 转换器仍降级复用 local 同一份算法');
}

// ── V 组 · 第71轮：管线渲染器出口 = 自由文本行（K2 载体漂移修复，U4 改法 a）──
console.log('\n── V 组 第71轮渲染器出口 ───────────────────────────');
{
  const {
    irToStoryboardText, renderFreeformStoryboard, renderStoryboard, normalizeStoryboardIR,
  } = await import('../js/converters/storyboard-ir.js?v=202612292140');
  const { parseShotLine } = await import('../js/translation-agent.js?v=202612292140');
  const { matchRigByText } = await import('../js/shot-lexicon.js?v=202612292140');
  const { storyboard_to_story } = await import('../js/converters/local/storyboard_to_story.js?v=202612292140');

  // 端到端 IR 夹具：fade + 器械/关系/运镜 + 俯视 + 动作跨镜 + 字幕 + 节拍
  const IR = {
    scene: { type: 'camp' },
    characters: [
      { skin: 'A', pos: [0, 0, 0], actions: [{ at: 0.5, actionType: 'attack', target: 'B', dur: 1 }] },
      { skin: 'B', pos: [3, 0, 0], actions: [{ at: 1.5, actionType: 'dodge', dur: 1.2, path: [[3, 0, 0], [3.6, 0, 1.0]] }] },   // WP32：dodge 归移动防守（必须带 path）
    ],
    actions: [{ at: 9.6, actionType: 'walk', _charIndex: 0, path: [[0, 0, 0], [2, 0, 0]] }],
    beats: [{ at: 0, emotion: '冲突/对抗' }, { at: 9, emotion: '角色离去' }],
    shots: [
      { at: 0, dur: 3.2, cameraType: 'cut', shotType: 'MEDIUM', view: 'level', distance: 5, rig: 'dolly_in', support: 'locked_off', relation: 'holds', note: '两人对峙' },
      { at: 3.2, dur: 6, cameraType: 'rig', shotType: 'MEDIUM', view: 'level', distance: 5, rig: 'dolly_out' },
      { at: 9.2, dur: 3, cameraType: 'shot', shotType: 'MEDIUM_WIDE', view: 'high', distance: 8, subject: 'A', note: '转身离开' },
      { at: 12.2, dur: 1.5, cameraType: 'fade_out' },
    ],
    subtitles: [{ at: 1, speaker: 'A', text: '你来了', dur: 2 }],
  };

  const r = irToStoryboardText(IR);
  ok(r.ok === true, 'V0 IR 夹具渲染 ok', JSON.stringify((r.errors || []).slice(0, 2)));
  const text = r.output;
  ok(isFreeformStoryboard(text) === true, 'V1a 产物是自由文本行（镜头N ( 形态）', text.slice(0, 80));
  ok(isStructuredStoryboard(text) === false, 'V1b 产物不是五区块（无 [人物A] 区块头）');
  ok(/^\[场景\] camp$/m.test(text), 'V1c 场景行保真：[场景] 英文键单行形态（桥可读回 type=）');

  const shotLines = text.split('\n').filter(l => /^\s*镜头\s*\d+\s*[（(]/.test(l));
  ok(shotLines.length === 3, 'V2a fade 已剥除、剩 3 条镜头行', '实际 ' + shotLines.length);
  const parsed = shotLines.map(l => parseShotLine(l));
  ok(parsed.every(p => p), 'V2b 每条镜头行过 07 入口解析器 parseShotLine');
  ok(parsed.every(p => p.trajectory), 'V2c 轨迹槽非空');
  ok(parsed[0].support === 'locked_off' && parsed[0].relation === 'holds',
    'V3 器械/关系括注被 07 读回（support=locked_off relation=holds）',
    JSON.stringify({ s: parsed[0].support, r: parsed[0].relation }));
  ok(matchRigByText(parsed[0].trajectory) === 'dolly_in',
    'V4 运镜词与 1→2 同一真源（matchRigByText 认回 dolly_in）', parsed[0].trajectory);

  const m71 = storyboard_to_macro(text);
  ok(m71.ok === true && /rig=dolly_out/.test(m71.output || ''), 'V5 产物喂 07 ok 且轨迹传导进宏',
        JSON.stringify({ ok: m71.ok, errors: (m71.errors || m71.warnings || []).slice(0, 4), head: String(m71.output || '').slice(0, 400) }));
  const s71 = storyboard_to_story(text);
  ok((s71.output || '').length > 0, 'V6 产物喂 08 产物非空', '长度=' + (s71.output || '').length);
  ok(/攻击|闪避/.test(text), 'V7 IR 动作中文动词进 desc 段（2→3 动作节点依赖）');

  // 负向控制：同一 IR 的五区块渲染过不了行式门禁（门禁有判别力）
  const five = renderStoryboard(normalizeStoryboardIR(IR).ir);
  ok(isFreeformStoryboard(five) === false, 'V8a 五区块渲染过不了 V1a 门禁（判别力成立）');
  ok(/^\[场景\]/m.test(five), 'V8b 五区块渲染器仍在（区块系消费方契约不变）');

  const empty = irToStoryboardText(null);
  ok(empty.ok === true && empty.output === '', 'V9 非法 IR 渲染为空串（不抛）');
  ok(renderFreeformStoryboard(normalizeStoryboardIR(IR).ir) === text,
    'V10 renderFreeformStoryboard 与 irToStoryboardText 同源同产物');
}

// ── 汇总 ────────────────────────────────────────────────────
console.log(`\n通过 ${pass} / 失败 ${fail}`);
if (fail) { console.log('失败项：' + fails.join(' | ')); process.exit(1); }
