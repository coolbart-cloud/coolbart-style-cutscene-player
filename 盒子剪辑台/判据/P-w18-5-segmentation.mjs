#!/usr/bin/env node
/**
 * P-w18-5-segmentation.mjs — WP18-5-1 引号掩码与分句切分单一底座
 *
 * 不变量（含随机矩阵，不针对单句调参）：
 *   S1 maskDialogue 等长（逐字符 1:1），span 外字符不被改；span 内全为 MASK_CHAR；
 *   S2 segmentNarrative 每个 sentence/clause 的 text === 原文.slice(start,end)；
 *   S3 引号内的句末/子句标点不是边界；未闭合引号不崩且 masks 到文末 closed=false；
 *   S4 ASCII 双引号成对翻转；同名直角引号嵌套按层数配对；
 *   S5 引号内动作词/离场词不进画面编排（analyzer 事件流 0 命中）；
 *   S6 splitActorClauses 复用同一底座：偏移升序、不切引号内逗号、text 为原文切片；
 *   S7 200 组确定性伪随机组合全部满足 S1/S2/S4 且不抛异常。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612251125';
const imp = (p) => import(pathToFileURL(path.join(ROOT, p)).href + V);

let pass = 0, fail = 0;
const ok = (cond, msg, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (detail ? ' — ' + detail : '')); }
};

const { maskDialogue, segmentNarrative, MASK_CHAR } = await imp('js/narrative/narrative-segmentation.mjs');
const { splitActorClauses } = await imp('js/narrative/actor-attribution.mjs');
const { analyzeStory } = await imp('js/cinematic-analyzer.js').then(m => ({ analyzeStory: (t) => new m.CinematicAnalyzer().analyzeStory(t) }));

function checkMask(text) {
  const { maskedText, spans } = maskDialogue(text);
  if (maskedText.length !== text.length) return 'length';
  const inside = new Uint8Array(text.length);
  for (const sp of spans) {
    for (let i = sp.start; i < sp.end; i++) {
      inside[i] = 1;
      if (maskedText[i] !== MASK_CHAR) return `inside-not-mask@${i}`;
    }
  }
  for (let i = 0; i < text.length; i++) {
    if (!inside[i] && maskedText[i] !== text[i]) return `outside-changed@${i}`;
  }
  return '';
}
function checkSeg(text) {
  const seg = segmentNarrative(text);
  const all = [...seg.sentences, ...seg.clauses];
  for (const x of all) {
    if (x.text !== text.slice(x.start, x.end)) return `slice-mismatch@${x.start}-${x.end}`;
    if (!x.text.length) return 'empty';
  }
  for (const c of seg.clauses) {
    if (!seg.sentences[c.sentenceIndex]) return 'orphan-clause';
    if (c.start < seg.sentences[c.sentenceIndex].start || c.end > seg.sentences[c.sentenceIndex].end) return 'clause-outside-sentence';
  }
  return '';
}

// —— S1-S4 定向样本 ——
{
  const samples = [
    '英雄说：「你来？还是走！」然后点头。',
    '他说“好”，她点头。',
    '老板说："Hello, world. OK?" 然后挥手。',
    '他说「外层「内层。」继续」。',
    '英雄说：「未闭合的台词。英雄点头。',
    '「你好。」村民点头。',
    '英雄点头，随后摇头。',
  ];
  let maskBad = '', segBad = '';
  for (const s of samples) {
    const mb = checkMask(s); if (mb && !maskBad) maskBad = s + ':' + mb;
    const sb = checkSeg(s); if (sb && !segBad) segBad = s + ':' + sb;
  }
  ok(!maskBad, 'S1 定向样本引号掩码等长且等位替换', maskBad);
  ok(!segBad, 'S2 定向样本句子/子句均为原文连续切片', segBad);

  const nested = segmentNarrative('他说「你来？还是走！」然后点头。');
  ok(nested.sentences.length === 1 && nested.clauses.length === 2, 'S3a 引号内问号/叹号不切句，闭引号后紧跟文字切子句', JSON.stringify(nested.clauses.map(x => x.text)));
  ok(nested.clauses[1]?.text === '然后点头', 'S3b 闭引号后的续子句内容正确', nested.clauses[1]?.text);
  const unclosed = maskDialogue('英雄说：「未闭合。英雄点头。');
  ok(unclosed.spans.length === 1 && unclosed.spans[0].closed === false && unclosed.spans[0].end === '英雄说：「未闭合。英雄点头。'.length,
    'S3c 未闭合引号保守掩到文末且 closed=false', JSON.stringify(unclosed.spans));
  const ascii = maskDialogue('老板说："Hello, world. OK?" 然后挥手。');
  ok(ascii.spans.length === 1 && ascii.spans[0].contentStart === 5 && ascii.maskedText.includes('然后挥手'), 'S4a ASCII 双引号成对掩码');
  const nqSrc = '他说「外层「内层。」继续」。';
  const nestedQ = maskDialogue(nqSrc);
  ok(nestedQ.spans.length === 1 && nestedQ.spans[0].closed === true && nqSrc.slice(nestedQ.spans[0].start, nestedQ.spans[0].end) === '「外层「内层。」继续」',
    'S4b 同名直角引号嵌套按层数配对', JSON.stringify(nestedQ.spans));
  const afterQuote = segmentNarrative('他说「你好」村民点头');
  ok(afterQuote.clauses.length === 2 && afterQuote.clauses[1].text === '村民点头', 'S3d 闭合引号后紧跟文字切子句', JSON.stringify(afterQuote.clauses.map(c => c.text)));
}

// —— S5 引号内动作词不进画面编排 ——
{
  const a = analyzeStory('英雄说：「他挥手点头，然后转身离开。」');
  ok((a.storyEvents || []).length === 0, 'S5a 引号内动作词不产 StoryEvent', JSON.stringify((a.storyEvents || []).map(e => e.actionType)));
  const b = analyzeStory('英雄说：“挥手告别。”');
  const hasBeat = b.choreography?.phases?.some(p => p.actions?.some(x => x.type === 'wave'));
  ok(!hasBeat, 'S5b 引号内「挥手告别」不触发退场/动作相位');
}

// —— S6 splitActorClauses 复用 segmentation ——
{
  const s = '英雄说「你好，村民」，然后挥手。';
  const cs = splitActorClauses(s);
  let okAll = cs.length === 2 && cs[0].text === s.slice(cs[0].start, cs[0].end) && cs[1].text === s.slice(cs[1].start, cs[1].end);
  ok(okAll, 'S6a splitActorClauses 偏移连续切片且不切引号内逗号', JSON.stringify(cs));
  ok(!cs.some(c => c.text.startsWith('村民')), 'S6b 引号内「村民」不独立成子句');
}

// —— S7 确定性伪随机 200 组 ——
{
  let seed = 0x5EED1234;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };
  const atoms = ['英雄', '村民', '点头', '挥手', '。', '！', '？', '，', '、', '「', '」', '“', '”', '"', ' ', '\n', '说', '「你好，走吧！」', '走向'];
  let bad = 0, crash = 0, n = 0;
  for (let t = 0; t < 200; t++) {
    const len = 4 + Math.floor(rnd() * 12);
    let s = '';
    for (let i = 0; i < len; i++) s += atoms[Math.floor(rnd() * atoms.length)];
    try {
      if (checkMask(s) || checkSeg(s)) { bad++; if (bad <= 2) console.log('    bad sample:', JSON.stringify(s)); }
    } catch (e) { crash++; }
    n++;
  }
  ok(crash === 0, `S7a 随机 ${n} 组不抛异常（crash=${crash}）`);
  ok(bad === 0, `S7b 随机 ${n} 组全部满足掩码等长+原文切片不变量（bad=${bad}）`);
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);