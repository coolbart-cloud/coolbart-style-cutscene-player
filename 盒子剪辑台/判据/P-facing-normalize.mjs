/**
 * P-facing-normalize.mjs — 守 04-U1（K2 facing 值域归一，第89轮修 + 第93轮判据收口）
 * ============================================================
 * 守什么：
 *   A. FACING_WORDS 单一真源（macro-system.js:37）：中文键 北/东/南/西 与英文同值；
 *   B. normalizeMacroIR 规则11b（macro-ir.js:365）：方向词（north/北/east/东…）→ 弧度，
 *      facing:null 删键等同省略（对齐序列化 !==null 跳过语义）；
 *   C. validateMacroIR 朝向硬校验（macro-ir.js:463）：怪词报错进 repair_loop，不静默丢；
 *   D. 提示词面：buildIrSystemPrompt 明示「接受方向词 north/east/south/west/北/东/南/西」。
 * 背景：第84轮登记「解析器只吃数字弧度」被第85轮实读修正；第89轮 08-API 迭代补齐
 *   中文键 + 规则11b + 硬校验 + 提示词，但验收判据当时未落——本判据补上。
 * R31 纪律：断言锚引用判据原文事实（键名/值），不引刚写完的代码。
 */
const lines = [];
let pass = 0, fail = 0;
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}

const ROOT = new URL('../', import.meta.url);

// ── A. FACING_WORDS 单一真源 ─────────────────────────────
group('A FACING_WORDS 单一真源（macro-system）');
const { FACING_WORDS, parseMacroLanguage } = await import(new URL('js/macro-system.js', ROOT));
ok(FACING_WORDS['北'] === 0 && FACING_WORDS.north === 0, 'A1 北=north=0（同值同键族）');
ok(FACING_WORDS['东'] === Math.PI / 2 && FACING_WORDS.east === Math.PI / 2, 'A2 东=east=π/2');
ok(FACING_WORDS['南'] === Math.PI && FACING_WORDS.south === Math.PI, 'A3 南=south=π');
ok(FACING_WORDS['西'] === -Math.PI / 2 && FACING_WORDS.west === -Math.PI / 2, 'A4 西=west=-π/2（顺时针为正约定）');

// ── B. 规则11b 归一 ─────────────────────────────────────
group('B normalizeMacroIR 规则11b（方向词→弧度 / null 删键）');
const { normalizeMacroIR, validateMacroIR, FACING_FIELDS } = await import(new URL('js/converters/macro-ir.js', ROOT));
ok(Array.isArray(FACING_FIELDS) && FACING_FIELDS.join(',') === 'facing,startFacing,endFacing',
  'B0 FACING_FIELDS 三字段（单一真源清单）', JSON.stringify(FACING_FIELDS));

const mkIR = (actions) => ({
  scene: { type: 'plains' },
  camera: [],
  characters: [{ skin: 'hero', position: [0, 15, 0], actions }],
  subtitles: [], dependencies: [], effects: [],
});

{
  const n = normalizeMacroIR(mkIR([
    { time: 0.5, type: 'wave', duration: 1, facing: '北' },
    { time: 1.5, type: 'nod', duration: 1, facing: 'east' },
  ]));
  const a = n.ir.characters[0].actions;
  ok(a[0].facing === 0, 'B1 facing:"北" → 0（弧度数字落 IR）', JSON.stringify(a[0].facing));
  ok(a[1].facing === Math.PI / 2, 'B2 facing:"east" → π/2', JSON.stringify(a[1].facing));
  ok(n.notes.length >= 2, 'B3 归一产生可读 notes（不静默）', JSON.stringify(n.notes));
}
{
  const n = normalizeMacroIR(mkIR([
    { time: 0.5, type: 'wave', duration: 1, facing: null },
    { time: 1.5, type: 'nod', duration: 1, facing: '' },
  ]));
  const a = n.ir.characters[0].actions;
  ok(!('facing' in a[0]) && !('facing' in a[1]),
    'B4 facing:null/空串删键（等同省略，不误拦 LLM「不指定」形态）', JSON.stringify(a));
}
{
  const n = normalizeMacroIR(mkIR([
    { time: 2, type: 'walk', duration: 2, path: '0,0,0;4,0,0', startFacing: '南', endFacing: '西' },
  ]));
  const a = n.ir.characters[0].actions[0];
  ok(a.startFacing === Math.PI && a.endFacing === -Math.PI / 2,
    'B5 移动类 startFacing/endFacing 同受规则11b', JSON.stringify({ s: a.startFacing, e: a.endFacing }));
}

// ── C. 朝向硬校验（怪词报错，不静默丢）──────────────────
group('C validateMacroIR 朝向硬校验');
{
  const n = normalizeMacroIR(mkIR([{ time: 0.5, type: 'wave', duration: 1, facing: '乱写的方向' }]));
  const errs = validateMacroIR(n.ir);
  ok(errs.length > 0 && errs.join(' ').includes('facing'),
    'C1 怪词 facing → validate 报错（进 repair_loop）', JSON.stringify(errs));
  const nOk = normalizeMacroIR(mkIR([{ time: 0.5, type: 'wave', duration: 1, facing: 1.57 }]));
  ok(validateMacroIR(nOk.ir).length === 0, 'C2 合法弧度 facing → 0 错误');
}

// ── D. 提示词面 ────────────────────────────────────────
group('D 提示词明示方向词值域');
const { buildIrSystemPrompt } = await import(new URL('js/converters/macro-ir-pipeline.js', ROOT));
{
  const sys = buildIrSystemPrompt();
  ok(sys.includes('北/东/南/西') && sys.includes('north/east/south/west'),
    'D1 提示词 facing 行明示中英方向词（第89轮补的 b 项）');
  ok(sys.includes('自动转弧度'), 'D2 提示词写明「自动转弧度」（LLM 知道可以写方向词）');
}

// ── E. 端到端：宏文本 face=中文方向词 → node.facing 弧度 ──
group('E 端到端（宏文本 → parseMacroLanguage）');
{
  const macro = [
    '[场景]', 'type=plains', '',
    '[人物A]', 'skin=hero pos=0,0,0', '0.5: wave dur=2 face=北 dur=2', '',
    '[人物B]', 'skin=guard pos=3,0,0', '1.0: nod dur=2', '',
    '[镜头]', '0: fade_in dur=1.0', '0: cut shot=WIDE subject=A dur=3', '9: fade_out dur=1.0',
  ].join('\n');
  const p = parseMacroLanguage(macro);
  const act = p.characters[0].actions.find(a => a.type === 'wave');
  ok(act && typeof act.facing === 'number',
    'E1 宏 face=北 → node.facing 数字（解析侧 normalizeFacing 同表）', JSON.stringify(act));
}

console.log(lines.join('\n'));
console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
