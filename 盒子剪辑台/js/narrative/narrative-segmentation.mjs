/**
 * narrative-segmentation.mjs — WP18-5-1 引号掩码与分句/子句切分单一底座
 *
 * 设计不变量（判据 P-w18-5-segmentation 锁定）：
 *   1. maskDialogue(text).maskedText 与原文**等长**（每 1 个 UTF-16 code unit 对 1 个），
 *      引号区间内（含引号本身）一律替换为私用区掩码字符 MASK_CHAR；
 *      任何在 maskedText 上跑的 regex/indexOf 偏移都能直接映射回原文，不左移。
 *   2. segmentNarrative(text) 产出的每个 sentence/clause 都满足
 *        text === 原文.slice(start, end)            （原文连续切片不变量）
 *      引号内的 `。！？；，,` 不是边界；闭合引号后紧跟非标点文字时切一刀。
 *   3. 支持「…」『…』“…”以及 ASCII "…"（成对翻转）；未闭合引号保守掩到文末并在 span.closed=false 标记。
 *
 * 纯函数模块：不依赖 DOM、引擎或 analyzer，Node 与浏览器通用。
 */

export const MASK_CHAR = '\uE000';

const PAIRED_OPEN = { '「': '」', '『': '』', '“': '”' };
const PAIRED_CLOSE = new Set(['」', '』', '”']);

/** 标点集合：句末/分句边界（引号外的这些字符才是边界） */
const SENTENCE_BOUNDARY = new Set(['。', '！', '？', '；', '\n']);
const CLAUSE_BOUNDARY = new Set(['，', ',']);
const TRAILING_PUNCT = new Set(['，', ',', '。', '！', '？', '；', '：', '、', '…', '.', '!', '?', ';', ':', '\n', '\r', '\t', ' ']);

/**
 * 扫描引号区间并生成等长掩码文本。
 * @param {string} text
 * @returns {{maskedText:string, spans:Array<{start:number,end:number,contentStart:number,contentEnd:number,open:string,close:string,closed:boolean}>}}
 */
export function maskDialogue(text) {
  const s = String(text == null ? '' : text);
  const chars = s.split('');
  const spans = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (PAIRED_OPEN[ch]) {
      const closeCh = PAIRED_OPEN[ch];
      // 允许同名引号嵌套（如「他说「好」」）：用层数配对
      let depth = 1;
      let j = i + 1;
      for (; j < s.length; j++) {
        if (s[j] === ch) depth++;
        else if (s[j] === closeCh) { depth--; if (depth === 0) break; }
      }
      const closed = j < s.length && depth === 0;
      const end = closed ? j + 1 : s.length;
      for (let k = i; k < end; k++) chars[k] = MASK_CHAR;
      spans.push({ start: i, end, contentStart: i + 1, contentEnd: closed ? j : s.length, open: ch, close: closeCh, closed });
      i = end;
      continue;
    }
    if (ch === '"') {
      // ASCII 双引号：成对翻转；找下一个未被占用的 "
      let j = i + 1;
      for (; j < s.length; j++) if (s[j] === '"') break;
      const closed = j < s.length;
      const end = closed ? j + 1 : s.length;
      for (let k = i; k < end; k++) chars[k] = MASK_CHAR;
      spans.push({ start: i, end, contentStart: i + 1, contentEnd: closed ? j : s.length, open: '"', close: '"', closed });
      i = end;
      continue;
    }
    if (PAIRED_CLOSE.has(ch)) {
      // 孤立的闭引号（无对应开引号）：按普通字符处理，不当边界也不掩码
      i++;
      continue;
    }
    i++;
  }
  return { maskedText: chars.join(''), spans };
}

/** 叙述文本：把引号区间（含引号）替换为等长掩码，供 regex 匹配“画面动作”时使用。 */
export function narrateText(text) {
  return maskDialogue(text).maskedText;
}

function isInsideSpans(pos, spans) {
  for (const sp of spans) {
    if (pos >= sp.start && pos < sp.end) return true;
    if (pos < sp.start) break;
  }
  return false;
}

function trimRange(text, a, b) {
  let start = a, end = b;
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  return { start, end };
}

/**
 * 句子/子句切分。
 * @param {string} text
 * @returns {{sentences:Array<{text:string,start:number,end:number,index:number,clauses:Array}>,
 *            clauses:Array<{text:string,start:number,end:number,sentenceIndex:number,clauseIndex:number}>}}
 */
export function segmentNarrative(text) {
  const s = String(text == null ? '' : text);
  const out = { sentences: [], clauses: [] };
  if (!s.trim()) return out;
  const { spans } = maskDialogue(s);

  // 1) 句子边界：引号外（不在 span 内）的 。！？；\n
  const rawRanges = [];
  let segStart = 0;
  for (let i = 0; i < s.length; i++) {
    if (!SENTENCE_BOUNDARY.has(s[i])) continue;
    if (isInsideSpans(i, spans)) continue;
    rawRanges.push([segStart, i]);
    segStart = i + 1;
  }
  rawRanges.push([segStart, s.length]);

  // 2) 每句内切子句：引号外逗号；闭合引号后紧跟非标点文字
  const spanEnds = new Map();
  for (const sp of spans) if (sp.closed) spanEnds.set(sp.end, sp);

  for (const [ra, rb] of rawRanges) {
    const { start: sa, end: sb } = trimRange(s, ra, rb);
    if (sb <= sa) continue;
    const si = out.sentences.length;
    const sent = { text: s.slice(sa, sb), start: sa, end: sb, index: si, clauses: [] };
    const cuts = [sa];
    for (let i = sa; i < sb; i++) {
      if (CLAUSE_BOUNDARY.has(s[i]) && !isInsideSpans(i, spans)) {
        cuts.push(i + 1);
        continue;
      }
      // 闭引号边界：位置 i 是 clauser 之后的首字符（即 i === span.end-? no: span.end 是闭引号后一位）
      if (spanEnds.has(i)) {
        const ch = s[i];
        if (i < sb && ch && !TRAILING_PUNCT.has(ch) && !CLAUSE_BOUNDARY.has(ch)) cuts.push(i);
      }
    }
    cuts.push(sb);
    const seen = new Set();
    for (let k = 0; k < cuts.length - 1; k++) {
      const { start: ca, end: cb } = trimRange(s, cuts[k], cuts[k + 1]);
      if (cb <= ca || seen.has(ca + ':' + cb)) continue;
      seen.add(ca + ':' + cb);
      const cl = { text: s.slice(ca, cb), start: ca, end: cb, sentenceIndex: si, clauseIndex: sent.clauses.length };
      sent.clauses.push(cl);
      out.clauses.push(cl);
    }
    out.sentences.push(sent);
  }
  return out;
}

/**
 * 在子句原始区间上跑 matcher（正则或函数），只在掩码文本上匹配，返回原文真实坐标。
 * 供 analyzer / actor-attribution 复用，避免各自手写偏移换算。
 * @param {{start:number,end:number}} segment 子句
 * @param {RegExp} re 非全局正则（应为 g 或非 g 均可，内部用 exec 循环）
 * @param {string} text 原文
 * @returns {Array<{index:number, match:string}>} index 为原文绝对坐标
 */
export function findInSegment(segment, re, text) {
  const s = String(text == null ? '' : text);
  const { maskedText } = maskDialogue(s);
  const src = maskedText.slice(segment.start, segment.end);
  const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
  const rx = new RegExp(re.source, flags);
  const out = [];
  let m;
  while ((m = rx.exec(src)) !== null) {
    if (m[0].length === 0) { rx.lastIndex++; continue; }
    out.push({ index: segment.start + m.index, match: m[0] });
  }
  return out;
}

export default { MASK_CHAR, maskDialogue, narrateText, segmentNarrative, findInSegment };