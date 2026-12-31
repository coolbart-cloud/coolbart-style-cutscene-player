/**
 * P-88-dialect-roundtrip.mjs — 第88轮 E5 · 方言归一收口 + 12 路径互转矩阵
 * ============================================================================
 * 守什么（W88-1 / W88-2）：
 *   A1 归一/判定模块唯一出口：reverse-parse.js 导出四类谓词。
 *   A2 转换器层无第二份方言判定副本（旧栈文件登记在册，理由见 OLD_STACK）。
 *   A3 归一幂等：五区块结构化输入原样返回、重复归一不变；自由文本归一后重复不变；散文不变。
 *   A4 12 路径矩阵：6 按钮 × local/api 两模式，输入方言 → 转换器 → 产物；断言不报错、非空、槽位不丢。
 *   B1 非法输入被格式门禁拒绝，不进解析器；两类谓词均判 false。
 *
 * 不做产物逐字节相等断言；api 离线降级到 local 属既有口径，不在本探针断言 LLM 抽样质量。
 * 用法：node 判据/P-88-dialect-roundtrip.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeStoryboardDialect,
  isStructuredStoryboard,
  isFreeformStoryboard,
  hasBlockHead,
} from '../js/converters/reverse-parse.js?v=202612292140';
import {
  CONVERTER_KEYS,
  setConvertMode,
  convert,
} from '../js/converters/registry.js?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; fails.push(name); console.log(`  ✗ ${name}${extra ? ' | ' + extra : ''}`); }
}

// ── A1 模块唯一出口 ──────────────────────────────────────────────────────
console.log('\n── A1 归一/判定模块导出 ─────────────────────────────');
for (const [fn, name] of [
  [normalizeStoryboardDialect, 'normalizeStoryboardDialect'],
  [isStructuredStoryboard, 'isStructuredStoryboard'],
  [isFreeformStoryboard, 'isFreeformStoryboard'],
  [hasBlockHead, 'hasBlockHead'],
]) {
  ok(typeof fn === 'function', `A1 导出谓词「${name}」为函数`);
}

// ── A2 转换器层无第二份方言判定副本 ────────────────────────────────────────
console.log('\n── A2 方言判定单一真源 ─────────────────────────────');
// 旧栈（E6 W86-3 两代栈收口范围）：不在本单元转换器层，登记理由，不判第二副本。
const OLD_STACK = [
  { file: 'js/output-validator.js', reason: '旧栈校验器，两代栈收口归第86轮 E6 范围，本单元不改' },
  { file: 'js/dynamic-prompt-engine.js', reason: '旧栈场景检测引擎，非分镜方言判定，两代栈收口范围' },
];
// 方言判定正则形态（与 reverse-parse.js 真源同形）
const DIALECT_PATTERNS = [
  /\[\s*(?:场景|scene)\s*\]/i,          // 结构化：场景块
  /^\s*镜头\s*\d+\s*[（(]/m,            // 自由文本：镜头N (
  /人物A|角色A|人物B|角色B/,            // 区块头白名单
];
const REGEX_LIT = /\/((?:\\.|[^/\\])+)\/[gimsuy]*/g;
function walkDir(dir, out) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) walkDir(abs, out);
    else if (/\.js$/.test(e.name)) out.push(abs);
  }
}
// 剥除注释与字符串字面量，只留可执行代码，避免注释/文案里的块名误报为正则副本。
function stripNoise(src) {
  let s = src;
  s = s.replace(/\/\*[\s\S]*?\*\//g, '');                 // 块注释
  s = s.replace(/'(?:\\.|[^'\\])*'/g, "''");               // 单引号串
  s = s.replace(/"(?:\\.|[^"\\])*"/g, '""');               // 双引号串
  s = s.replace(/`(?:\\.|[^`\\])*`/g, '``');               // 反引号串
  s = s.replace(/\/\/[^\n]*/g, '');                         // 行注释
  return s;
}
const scanFiles = [];
walkDir(path.join(ROOT, 'js', 'converters'), scanFiles);
scanFiles.push(path.join(ROOT, 'js', 'translation-agent.js'), path.join(ROOT, 'js', 'translation-engine.js'));
const oldStackRel = new Set(OLD_STACK.map(o => o.file));
const secondCopies = [];
const predicateRefs = ['isStructuredStoryboard', 'isFreeformStoryboard', 'normalizeStoryboardDialect', 'hasBlockHead'];
for (const abs of scanFiles) {
  const rel = 'js/' + path.relative(path.join(ROOT, 'js'), abs).replace(/\\/g, '/');
  if (rel === 'js/converters/reverse-parse.js') continue;           // 真源本体
  if (/备份/.test(rel)) continue;                                    // 历史备份
  if (oldStackRel.has(rel)) continue;                                // 旧栈在册
  const raw = fs.readFileSync(abs, 'utf8');
  const code = stripNoise(raw);
  let m;
  REGEX_LIT.lastIndex = 0;
  while ((m = REGEX_LIT.exec(code))) {
    const body = m[1];
    if (DIALECT_PATTERNS.some(p => p.test(body))) secondCopies.push(`${rel} :: ${m[0]}`);
  }
  // 引用判定谓词必须来自 reverse-parse 导入，不许本地再定义一份同名谓词。
  for (const ref of predicateRefs) {
    if (new RegExp(`\\bfunction\\s+${ref}\\s*\\(`).test(code)) {
      secondCopies.push(`${rel} :: 本地定义谓词 ${ref}`);
    }
  }
}
ok(secondCopies.length === 0, 'A2a 转换器层无内联方言判定正则/谓词副本', secondCopies.join(' | '));
ok(OLD_STACK.length === 2 && OLD_STACK.every(o => o.reason), 'A2b 旧栈排除项在册且带理由');

// ── A3 归一幂等 ──────────────────────────────────────────────────────────
console.log('\n── A3 归一幂等 ─────────────────────────────');
const STRUCTURED = [
  '[场景]', 'type=forest',
  '[人物A]', 'skin=hero pos=-4,15,0',
  '[人物B]', 'skin=guard pos=4,15,0',
  '[镜头]', '0: follow target=A dur=2',
  '[字幕]', '3: A "你好" dur=2',
].join('\n');
const FREEFORM = '镜头1 (0-3s)：中景·平视 | 两人对峙 → 固定机位';
const PROSE = '今天天气不错，我们去公园散步。';
ok(normalizeStoryboardDialect(STRUCTURED) === STRUCTURED, 'A3a 五区块结构化输入原样返回');
ok(normalizeStoryboardDialect(normalizeStoryboardDialect(STRUCTURED)) === STRUCTURED, 'A3b 结构化重复归一不变');
const freeNorm = normalizeStoryboardDialect(FREEFORM);
ok(normalizeStoryboardDialect(freeNorm) === freeNorm, 'A3c 自由文本归一后重复归一不变');
ok(normalizeStoryboardDialect(PROSE) === PROSE, 'A3d 散文输入原样返回');

// ── A4 12 路径互转矩阵 ────────────────────────────────────────────────────
console.log('\n── A4 12 路径互转矩阵 ─────────────────────────────');
const STORY = '黄昏草原上，英雄向好友挥手致意。';
const SB_LOCAL = '镜头1 (0-2.6s)：远景·俯视 | 英雄走进场景 → 降镜\n镜头2 (2.6-6.2s)：中景·平视 | 守卫鞠躬 → 固定机位';
const SB_API = [
  '[场景]', 'type=forest',
  '[人物A]', 'skin=hero pos=-4,15,0',
  '[镜头]', '0: follow target=A dur=2',
  '[字幕]', '3: A "你好" dur=2',
].join('\n');
const MAC = [
  '[场景]', 'type=forest', 'time=night',
  '[人物A]', 'skin=hero', 'pos=-4,15,0', '0.5: nod target=B dur=1',
  '[人物B]', 'skin=guard', 'pos=4,15,0', '6.1: nod dur=1',
  '[镜头]', '0.5: cut shot=wide view=high', '3.1: cut shot=close',
  '[字幕]', '3: A "你好" dur=2',
].join('\n');
// 基元 → 输入语料（故事 / 分镜 / 宏）
const INPUTS = {
  story_to_storyboard: STORY,
  story_to_macro: STORY,
  storyboard_to_story: SB_LOCAL,
  storyboard_to_macro: SB_LOCAL,
  macro_to_storyboard: MAC,
  macro_to_story: MAC,
};
const MATRIX_KEYS = CONVERTER_KEYS.filter(k => k in INPUTS);
const matrix = [];
for (const mode of ['local', 'api']) {
  setConvertMode(mode);
  for (const key of MATRIX_KEYS) {
    const r = await convert(key, INPUTS[key]);
    const okCell = r.ok === true && (r.output || '').trim().length > 0;
    matrix.push({ mode, key, ok: okCell, len: (r.output || '').length, errors: (r.errors || []).join(';') });
    ok(okCell, `A4 ${mode} · ${key} 跑通非空`, r.errors.join(';').slice(0, 60));
  }
}
// 槽位对账：宏 → 分镜回推，主体代号 A/B 不丢
setConvertMode('local');
const sbBack = await convert('macro_to_storyboard', MAC);
ok((sbBack.output || '').includes('A') && (sbBack.output || '').includes('B'),
  'A4 槽位对账：宏→分镜回推主体代号 A/B 保留', sbBack.output.slice(0, 80));
// 分镜 → 宏：主体 A 不丢
const macOut = await convert('storyboard_to_macro', SB_LOCAL);
ok((macOut.output || '').includes('A'), 'A4 槽位对账：分镜→宏主体 A 保留', macOut.output.slice(0, 80));
// api 方言样例（五区块）可经 2→3 门禁
const sbApiOut = await convert('storyboard_to_macro', SB_API);
ok(sbApiOut.ok === true && (sbApiOut.output || '').trim().length > 0, 'A4 api 方言五区块样例经 2→3 门禁', sbApiOut.errors.join(';').slice(0, 60));

// ── B1 非法输入门禁 ──────────────────────────────────────────────────────
console.log('\n── B1 非法输入拒绝 ─────────────────────────────');
setConvertMode('local');
const junk = '今天天气不错，我们去公园散步，聊了聊最近的计划。';
ok(isStructuredStoryboard(junk) === false && isFreeformStoryboard(junk) === false, 'B1a 散文两类谓词均判 false');
const gate = await convert('storyboard_to_macro', junk);
ok(gate.ok === false, 'B1b 非法分镜输入被 storyboard→macro 门禁拒绝', gate.errors.join(';').slice(0, 60));
const sbStruct = isStructuredStoryboard(STRUCTURED);
ok(sbStruct === true, 'B1c 五区块样例方言识别为结构化（对照）');

// ── 汇总 ────────────────────────────────────────────────────────────────
console.log(`\n${'═'.repeat(50)}`);
console.log(`P-88-dialect-roundtrip：通过 ${pass} / 失败 ${fail}`);
console.log(`矩阵格：${matrix.length}（${MATRIX_KEYS.length} 键 × 2 模式）`);
if (fail > 0) console.log(`失败项：${fails.join(' | ')}`);
process.exit(fail ? 1 : 0);
