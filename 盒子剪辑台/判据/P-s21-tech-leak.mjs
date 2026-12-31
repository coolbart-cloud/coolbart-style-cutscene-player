/**
 * P-s21-tech-leak.mjs — 第92轮·05-U2 判据：2→1 本地分支 2 技术词零泄漏
 * ============================================================
 * 守什么：自由文本分镜（分支 2）里的全部枚举技术词（景别/视角/运镜/距离）经
 *   storyboardToStory 剥取器白描化后，产出零技术碎片。
 * 口径统一（05 §8 边界）：复用 06 的 verifyStory（TECH_PATTERNS）当对拍器——
 *   两键的 verify 口径同源，不建第二份黑名单。
 *
 * 清单纪律（R32）：词表从 translation-agent 源码枚举提取（不手抄）；清单外坏样本 =
 *   一个不在剥取器词表内的技术词（「像素抖动」）——按当前诚实边界（05 §6 K3：
 *   枚举外新词泄漏）断言它**会**泄漏进产出。若未来词表扩大覆盖，此断言应同步改判。
 *
 * 用法：node 判据/P-s21-tech-leak.mjs
 */
import { storyboard_to_story } from '../js/converters/local/storyboard_to_story.js?v=202612292140';
import { verifyStory } from '../js/converters/storyboard-to-story-pipeline.js?v=202612292140';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const ok = (cond, label) => {
  if (cond) { pass++; console.log('  ✓', label); }
  else { fail++; console.log('  ✗', label); }
};

// ── 词表提取（单一真源）──────────────────────────────────────────
const src = readFileSync(new URL('../js/translation-agent.js', import.meta.url), 'utf8');
const shotLine = src.split('\n').find(l => l.includes('const SHOT_VIEW_RE'));
const mm = shotLine.match(/\^\((.+)\)\(\[·•\.\]\?\((.+)\)\)\?\$/);
const shotTerms = mm[1].split('|');
const viewTerms = mm[2].split('|');
const moveLine = src.split('\n').find(l => l.includes('const CAMERA_MOVE_RE'));
const moveTerms = moveLine.match(/\^\((.+)\)\$/)[1].split('|');

// ── 造输入：每个技术词一行自由文本分镜（景别/视角/运镜/距离）───────
const lines = ['场景：黄昏的广场'];
let n = 0;
for (const t of shotTerms) lines.push(`镜头${++n} (0.0-2.0s)：${t} | 挥手（A挥手）`);
for (const t of viewTerms) lines.push(`镜头${++n} (0.0-2.0s)：中景·${t} | 挥手（A挥手）`);
for (const t of moveTerms) lines.push(`镜头${++n} (0.0-2.0s)：中景 | 挥手（A挥手） | ${t}`);
lines.push(`镜头${++n} (0.0-2.0s)：中景 | 挥手（A挥手） | 距离6`);
const SB = lines.join('\n');

// ── A组：主断言——产出零技术碎片 ────────────────────────────────
const r = storyboard_to_story(SB);
ok(r.ok === true && (r.output || '').trim().length > 0, 'A1 分支 2 产出非空');
ok((r.errors || []).length === 0, 'A2 无错误');
const frag = verifyStory(r.output).filter(e => e.includes('残留技术碎片'));
ok(frag.length === 0, `A2b 产出零技术碎片（${n + 1} 行全枚举对拍 verifyStory）${frag.length ? JSON.stringify(frag.slice(0, 3)) : ''}`);

// ── B组：内容没被吃掉（白描化 ≠ 丢内容）─────────────────────────
ok(r.output.includes('挥手'), 'B1 动作内容「挥手」保留');
ok(r.output.includes('距人物6米'), 'B2 距离白描（停在近处（距人物6米））');
ok(!r.output.includes('距离6'), 'B3 距离技术键不回显');

// ── C组：清单外坏样本（枚举外新词 = 登记过的诚实边界）────────────
const badSb = '场景：广场\n镜头1 (0.0-2.0s)：中景 | 像素抖动';
const rb = storyboard_to_story(badSb);
ok(rb.ok === true && rb.output.includes('像素抖动'),
  'C1 枚举外词（像素抖动）按 05 §6 K3 边界泄漏——若词表将来覆盖此词，本断言同步改判');

console.log(`\n[P-s21-tech-leak] 通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
