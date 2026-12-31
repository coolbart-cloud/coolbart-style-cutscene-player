#!/usr/bin/env node
/**
 * P250-bare-lines.mjs —— 文档裸行号通用校验器
 *   第275轮·任务 #38 批次 1 初版（3 份顶层文档）
 *   第277轮·任务 #140 批次 2 扩展（02-CLI手册 16 篇、整目录模式、内容比对信号；该 16 篇已于 2026-10-27 移入 封装相关事项/过期/05-旧CLI手册/，--dir 示例见下）
 *
 * 目的：文档中散落的裸行号引用（如 `cut-player.html:8098`）会随代码改动静默漂移。
 *      本脚本提取目标文档里的全部裸行号引用，逐条验证。
 *
 * 状态码：
 *   OK        —— 行号在范围内且该行有实质内容
 *   BLANK     —— 该行是空行（行号漂移，高概率过期）
 *   COMMENT   —— 该行是纯注释行（行号可能仍指向注释，需人工判断）
 *   OOB       —— 行号超出文件末尾（必然过期）
 *   UNKNOWN_FILE —— 文件名不在 SRC_MAP 且磁盘上找不到
 *   SRC_MISSING  —— SRC_MAP 里有，但磁盘上不存在
 *   SKIP      —— 指向 .md/.json 等非代码文件，只验范围
 *
 * 内容信号（仅对 OK 计算，用于抓 MISREF / DRIFT）：
 *   把文档行里的反引号片段拆成标识符（英文驼峰 / 中文词组 / 数字字段名），
 *   在源文件「该行 ±NEAR」窗口内搜索：
 *     MATCH   —— 该行本身命中
 *     NEARBY  —— 邻近命中，near=命中行号（疑似行号漂移，给出候选正解）
 *     NOMATCH —— 窗口内全不命中（疑似 MISREF / GONE）
 *
 * 用法：
 *   node 判据/P250-bare-lines.mjs <doc1.md> [doc2.md ...]
 *   node 判据/P250-bare-lines.mjs --dir ../封装相关事项/过期/05-旧CLI手册
 *   node 判据/P250-bare-lines.mjs --all-top      # 权威手册 + 2 份已归档过程文档（第278轮移入 过期文档/01）
 *   node 判据/P250-bare-lines.mjs --json         # JSON 输出
 *   node 判据/P250-bare-lines.mjs --near 12      # 邻近搜索半径（默认 8）
 *
 * 纪律：
 *   1. 只读，不写任何文件。
 *   2. 行号口径 = 文件物理行（grep -an / split('\n') 一致）。
 *   3. BLANK/OOB 不代表内容错误，只代表行号高概率过期——必须人工核对后改。
 *   4. 本脚本不自动修正任何行号。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');   // 盒子剪辑台/

// ── 源文件映射：文档里怎么写 → 磁盘上在哪（候选数组，按序尝试） ──
const SRC_MAP = {
  'cut-player.html':        ['cut-player.html'],
  'cut-player.js':          ['js/cut-player.js', 'cut-player.js'],
  'cinematic.js':           ['js/cinematic.js', 'cinematic.js'],
  'macro-system.js':        ['js/macro-system.js', 'macro-system.js'],
  'cam-param-guard.js':     ['js/cam-param-guard.js'],
  'node-registry.js':       ['js/node-registry.js'],
  'cinematic-grammar.js':   ['js/cinematic-grammar.js', 'cinematic-grammar.js'],
  'cinematic-analyzer.js':  ['js/cinematic-analyzer.js'],
  'translation-agent.js':   ['js/translation-agent.js'],
  'translation-engine.js':  ['js/translation-engine.js'],
  'output-validator.js':    ['js/output-validator.js'],
  'animation-engine.js':    ['js/animation-engine.js'],
  'registry.js':            ['js/converters/registry.js'],
  'game.js':                ['js/game.js'],
  'index.html':             ['index.html'],
  'server.mjs':             ['server.mjs'],
  'cli-contract.json':      ['docs/cli-contract.json'],
  'SKILL.md':               ['refs/storyboard-tool/.agents/skills/storyboard/SKILL.md', '判据/refs/storyboard-tool/.agents/skills/storyboard/SKILL.md'],
  'AUDIT-r178b-remaining.md': ['判据/AUDIT-r178b-remaining.md', '../判据/AUDIT-r178b-remaining.md'],
};

const CODE_EXT = new Set(['.js', '.mjs', '.html', '.css']);
const SKIP_EXT = new Set(['.md', '.json', '.txt']);

// 文件名 token：可带路径前缀，扩展名白名单
const FILE_TOKEN = String.raw`(?:[A-Za-z0-9_.\-]+/)*[A-Za-z0-9_.\-]+\.(?:js|mjs|html|json|css|md|txt)`;
const LINE_REF = new RegExp(`(${FILE_TOKEN})[：:][ \\t]*(\\d{2,5})`, 'g');

const srcLineCache = new Map();

function readLines(abs) {
  if (srcLineCache.has(abs)) return srcLineCache.get(abs);
  let lines = null;
  try { lines = fs.readFileSync(abs, 'utf-8').split('\n'); } catch { lines = null; }
  srcLineCache.set(abs, lines);
  return lines;
}

/** 文档里写的文件名 → 磁盘路径（先查表，再按原名/ js/ / docs/ 试） */
function resolveSrc(written) {
  const base = path.basename(written);
  const cands = [];
  if (SRC_MAP[written]) cands.push(...SRC_MAP[written]);
  if (SRC_MAP[base]) cands.push(...SRC_MAP[base]);
  cands.push(written, `js/${base}`, `docs/${base}`, base);
  for (const rel of cands) {
    const abs = path.resolve(ROOT, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return { rel: path.relative(ROOT, abs).replace(/\\/g, '/'), abs };
  }
  return null;
}

function classifyLine(line) {
  if (line === undefined) return 'OOB';
  const t = line.trim();
  if (t === '') return 'BLANK';
  if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('<!--') || t.startsWith('#')) return 'COMMENT';
  return 'OK';
}

// ── 文档行 → 代码 token（用于内容比对） ──
const STOP = new Set(['html', 'true', 'false', 'null', 'undefined', 'const', 'this', 'new', 'function', 'return', 'width', 'height']);
function docTokens(docLine) {
  const toks = new Set();
  // 反引号里的片段
  const spans = docLine.match(/`[^`]{1,80}`/g) || [];
  for (const span of spans) {
    const body = span.slice(1, -1);
    // 去掉本身是文件引用的部分，避免自证
    const cleaned = body.replace(new RegExp(FILE_TOKEN, 'g'), ' ');
    for (const w of cleaned.match(/[A-Za-z_$][A-Za-z0-9_$.]{2,}/g) || []) {
      if (w.length >= 4 && !STOP.has(w)) toks.add(w);
    }
    for (const w of cleaned.match(/[\u4e00-\u9fa5]{2,8}/g) || []) toks.add(w);
  }
  return [...toks];
}

function contentSignal(docLine, lines, lineNo, near) {
  const toks = docTokens(docLine);
  if (toks.length === 0) return { signal: 'NOTOKEN' };
  const hitAt = (idx) => {
    const text = lines[idx] ?? '';
    for (const t of toks) if (text.includes(t)) return t;
    return null;
  };
  const self = hitAt(lineNo - 1);
  if (self) return { signal: 'MATCH', token: self };
  const lo = Math.max(0, lineNo - 1 - near), hi = Math.min(lines.length - 1, lineNo - 1 + near);
  for (let i = lo; i <= hi; i++) {
    if (i === lineNo - 1) continue;
    const t = hitAt(i);
    if (t) return { signal: 'NEARBY', token: t, near: i + 1, delta: i + 1 - lineNo };
  }
  return { signal: 'NOMATCH' };
}

// ── 内容定位：按文档侧「代码锚点」在源文件里找回真实行号（DRIFT 判定的唯一依据） ──
// 说明：不使用任何数字偏移量。锚点取自文档行反引号里的代码片段，
//       要求「锚点在源文件中唯一命中一行」且「该行原文包含锚点核心串」才算命中。
const ANCHOR_ID = /[A-Za-z_$][A-Za-z0-9_$]*/g;

function anchorsOf(docLine) {
  const out = [];
  for (const span of docLine.match(/`[^`]{6,120}`/g) || []) {
    let body = span.slice(1, -1);
    if (new RegExp(`^${FILE_TOKEN}(:\\d+)?$`).test(body.trim())) continue;   // 纯文件引用，跳过
    body = body.replace(/^[^:]{1,40}:\s*/, '');                              // 去掉 "js/x.js: " 前缀
    const ids = (body.match(ANCHOR_ID) || []).filter(w => w.length >= 4 && !STOP.has(w));
    const cjk = (body.match(/[\u4e00-\u9fa5]{3,10}/g) || []);
    if (ids.length === 0 && cjk.length === 0) continue;
    const norm = body.replace(/\s+/g, '');
    out.push({ body: body.trim(), ids: [...new Set(ids)], cjk, norm, core: norm.slice(0, 30) });
  }
  return out;
}

function locate(docLine, lines, anchorSlice) {
  let anchors = anchorsOf(docLine);
  if (anchors.length === 0) return { verdict: 'UNJUDGEABLE', reason: 'no-code-anchor' };
  // 一行内「N 个引用 / N 个锚点」时按序配对：第 k 个引用对应第 k 个锚点（文档书写惯例）
  if (anchorSlice && anchorSlice.count === anchors.length && anchors.length > 1) {
    anchors = [anchors[anchorSlice.idx]];
  }
  // 每行对每个锚点评分：核心串包含=3；两个以上标识符同时出现=2；单个长标识符=1
  const cands = [];
  for (let i = 0; i < lines.length; i++) {
    const norm = (lines[i] || '').replace(/\s+/g, '');
    if (norm === '') continue;
    let score = 0;
    const which = [];
    for (const a of anchors) {
      let s = 0;
      if (a.core.length >= 12 && norm.includes(a.core)) s = 3;
      else {
        const got = a.ids.filter(id => norm.includes(id)).length;
        if (got >= 2) s = 2;
        else if (a.ids.length >= 1 && a.ids.some(id => id.length >= 10 && norm.includes(id))) s = 1;
      }
      if (s) { score += s; which.push(a.body.slice(0, 40)); }
    }
    if (score > 0) cands.push({ line: i + 1, score, anchors: which, text: (lines[i] || '').trim().slice(0, 100) });
  }
  cands.sort((a, b) => b.score - a.score || Math.abs(a.line) - Math.abs(b.line));
  return { verdict: cands.length ? 'FOUND' : 'NOHIT', anchors: anchors.map(a => a.body.slice(0, 60)), cands: cands.slice(0, 4) };
}

function extractRefs(docAbs) {
  const text = fs.readFileSync(docAbs, 'utf-8');
  const lines = text.split('\n');
  const refs = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    LINE_REF.lastIndex = 0;
    let m;
    while ((m = LINE_REF.exec(line)) !== null) {
      refs.push({ file: m[1], line: parseInt(m[2], 10), docLine: i + 1, ctx: line.trim().slice(0, 140) });
    }
  }
  return refs;
}

function checkDoc(docAbs, near) {
  const refs = extractRefs(docAbs);
  const out = [];
  for (const ref of refs) {
    const src = resolveSrc(ref.file);
    if (!src) { out.push({ ...ref, status: 'UNKNOWN_FILE' }); continue; }
    const lines = readLines(src.abs);
    if (!lines) { out.push({ ...ref, status: 'SRC_MISSING' }); continue; }
    const ext = path.extname(src.rel).toLowerCase();
    if (ref.line > lines.length) { out.push({ ...ref, status: 'OOB', srcLen: lines.length, src: src.rel }); continue; }
    if (SKIP_EXT.has(ext)) { out.push({ ...ref, status: 'SKIP', src: src.rel, content: (lines[ref.line - 1] ?? '').trim().slice(0, 90) }); continue; }
    const cls = classifyLine(lines[ref.line - 1]);
    const base = { ...ref, src: src.rel, content: (lines[ref.line - 1] ?? '').trim().slice(0, 110) };
    if (cls === 'BLANK') { out.push({ ...base, status: cls }); continue; }
    const sig = contentSignal(ref.ctx, lines, ref.line, near);
    out.push({ ...base, status: cls, ...sig });
  }
  return out;
}

// ── 定位模式：对每条引用判定 现算行号 (drift / gone / confirm) ──
function locateDoc(docAbs) {
  const refs = extractRefs(docAbs);
  const perLine = new Map();
  for (const r of refs) perLine.set(r.docLine, (perLine.get(r.docLine) || 0) + 1);
  const seen = new Map();
  const rows = [];
  for (const ref of refs) {
    const idx = seen.get(ref.docLine) || 0;
    seen.set(ref.docLine, idx + 1);
    const src = resolveSrc(ref.file);
    if (!src) { rows.push({ ...ref, verdict: 'UNKNOWN_FILE' }); continue; }
    const lines = readLines(src.abs);
    if (!lines) { rows.push({ ...ref, verdict: 'SRC_MISSING' }); continue; }
    const loc = locate(ref.ctx, lines, { count: perLine.get(ref.docLine), idx });
    if (loc.verdict !== 'FOUND') { rows.push({ ...ref, src: src.rel, verdict: loc.verdict, anchors: loc.anchors }); continue; }
    const top = loc.cands[0];
    const ties = loc.cands.filter(c => c.score === top.score).length;
    let verdict;
    if (top.line === ref.line) verdict = 'CONFIRM';
    else if (ties > 1) verdict = 'AMBIGUOUS';
    else verdict = 'DRIFT';
    rows.push({
      ...ref, src: src.rel, verdict,
      now: top.line, delta: top.line - ref.line,
      at: top.text, why: top.anchors,
      cur: (lines[ref.line - 1] ?? '').trim().slice(0, 100),
      srcLen: lines.length,
      alt: loc.cands.slice(1, 3).map(c => `${c.line}(${c.score})`).join(' '),
    });
  }
  return rows;
}

// ── args ──
const args = process.argv.slice(2);
let docs = [];
let jsonMode = false;
let locateMode = false;
let near = 8;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--json') jsonMode = true;
  else if (a === '--locate') locateMode = true;
  else if (a === '--near') near = parseInt(args[++i], 10) || 8;
  else if (a === '--dir') {
    const d = path.resolve(args[++i] || '.');
    for (const f of fs.readdirSync(d).filter(f => f.endsWith('.md')).sort()) {
      docs.push(path.join(d, f));
    }
  } else if (a === '--all-top') {
    docs = [
      path.resolve(ROOT, '..', '多镜头汇流图-权威手册.md'),
      path.resolve(ROOT, '..', '过期文档/01-汇流图-过程报告/多镜头汇流图-该修正什么.md'),
      path.resolve(ROOT, '..', '过期文档/01-汇流图-过程报告/多镜头汇流图-前后端影响.md'),
    ];
  } else if (!a.startsWith('--')) docs.push(path.resolve(a));
}

if (docs.length === 0) {
  console.error('用法: node P250-bare-lines.mjs <doc.md> [...] | --dir <dir> | --all-top [--json] [--near N]');
  process.exit(1);
}

// ── main ──
if (locateMode) {
  const out = docs.map(d => ({ doc: path.basename(d), rows: locateDoc(d) }));
  if (jsonMode) { console.log(JSON.stringify(out, null, 2)); process.exit(0); }
  for (const d of out) {
    const c = {};
    for (const r of d.rows) c[r.verdict] = (c[r.verdict] || 0) + 1;
    console.log(`\n=== ${d.doc} — ${d.rows.length} 处 | 判定: ` +
      Object.entries(c).map(([k, v]) => `${k}=${v}`).join(' '));
    const drift = d.rows.filter(r => r.verdict === 'DRIFT');
    const dl = drift.map(r => r.delta);
    if (dl.length) {
      const sorted = [...dl].sort((x, y) => x - y);
      console.log(`  DRIFT 增量: min=${sorted[0]} 中位=${sorted[Math.floor(sorted.length / 2)]} max=${sorted[sorted.length - 1]} 正=${dl.filter(x => x > 0).length} 负=${dl.filter(x => x < 0).length}`);
    }
    for (const r of drift) {
      console.log(`  ${r.file}:${r.line} → ${r.now} [${r.delta > 0 ? '+' : ''}${r.delta}] 文档行${r.docLine}`);
      console.log(`     锚点: ${r.why.join(' ｜ ').slice(0, 110)}`);
      console.log(`     现位置: ${r.at.slice(0, 90)}`);
    }
    for (const r of d.rows.filter(r => r.verdict !== 'CONFIRM' && r.verdict !== 'DRIFT')) {
      console.log(`  ? ${r.file}:${r.line} [${r.verdict}] 文档行${r.docLine} | ${r.ctx.slice(0, 80)}`);
    }
  }
  process.exit(0);
}

const allResults = docs.map(d => ({ doc: path.basename(d), results: checkDoc(d, near) }));

const summary = allResults.map(d => {
  const c = {};
  for (const r of d.results) {
    c[r.status] = (c[r.status] || 0) + 1;
    if (r.status === 'OK' && r.signal) c['sig_' + r.signal] = (c['sig_' + r.signal] || 0) + 1;
  }
  return { doc: d.doc, total: d.results.length, ...c };
});

if (jsonMode) {
  console.log(JSON.stringify({ summary, details: allResults }, null, 2));
} else {
  for (const s of summary) {
    const bad = allResults.find(d => d.doc === s.doc).results
      .filter(r => ['BLANK', 'OOB', 'UNKNOWN_FILE', 'SRC_MISSING', 'COMMENT'].includes(r.status)
                || r.signal === 'NOMATCH');
    console.log(`\n=== ${s.doc} — ${s.total} 处引用 ===`);
    console.log(`  状态: OK=${s.OK || 0} BLANK=${s.BLANK || 0} OOB=${s.OOB || 0} COMMENT=${s.COMMENT || 0} SKIP=${s.SKIP || 0} UNKNOWN=${s.UNKNOWN_FILE || 0} SRC_MISSING=${s.SRC_MISSING || 0}`);
    console.log(`  内容信号(仅OK): MATCH=${s.sig_MATCH || 0} NEARBY=${s.sig_NEARBY || 0} NOMATCH=${s.sig_NOMATCH || 0} NOTOKEN=${s.sig_NOTOKEN || 0}`);
    if (bad.length) {
      console.log(`  ⚠ 需人工核对 ${bad.length} 条：`);
      for (const b of bad.slice(0, 400)) {
        const tag = b.signal === 'NOMATCH' ? 'NOMATCH' : b.status;
        console.log(`    ${b.file}:${b.line} [${tag}] 文档行${b.docLine} | ${(b.content || b.ctx || '').slice(0, 70)}`);
      }
      if (bad.length > 400) console.log(`    ... 还有 ${bad.length - 400} 条`);
    }
  }
  const tot = summary.reduce((a, s) => a + s.total, 0);
  const bad = summary.reduce((a, s) => a + (s.BLANK || 0) + (s.OOB || 0), 0);
  const nomatch = summary.reduce((a, s) => a + (s.sig_NOMATCH || 0), 0);
  console.log(`\n总计: ${tot} 处引用 | BLANK+OOB=${bad} | NOMATCH=${nomatch} | UNKNOWN=${summary.reduce((a, s) => a + (s.UNKNOWN_FILE || 0), 0)}`);
}
