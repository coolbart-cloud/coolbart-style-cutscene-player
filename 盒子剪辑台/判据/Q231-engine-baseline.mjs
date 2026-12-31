/**
 * Q231-engine-baseline.mjs — 第231轮 · 转换引擎（translation-engine）行为基线 + 死步检测
 *
 * 为什么需要这个脚本（而不是读代码下结论）：
 *   第225轮得出「前 8 步对产物零贡献」的结论，但它只覆盖 `story_to_storyboard` 一个方向。
 *   本轮实读发现 `storyboard_to_macro` 的最后一步**真的消费**了前 6 步写入的 ctx 键
 *   ⇒「假节点」**不可推广到全部方向**。凡「某某步骤是假的」这类断言，
 *   只有**禁用该步骤后产物是否变化**才能证明 —— 这就是死步检测。
 *
 * 两种模式：
 *   --save        存档当前产物 md5（改代码前必须先跑）
 *   （默认）       比对模式：逐用例比对 md5，产物变了就红
 *   --deadsteps   死步检测：逐个禁用某步骤，看产物 md5 是否变化
 *
 * 用法：
 *   node 判据/Q231-engine-baseline.mjs --save
 *   node 判据/Q231-engine-baseline.mjs
 *   node 判据/Q231-engine-baseline.mjs --deadsteps
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = path.join(__dirname, '基准/BASELINE-engine.json');

const { translationEngine, PROCEDURES } = await import('../js/translation-engine.js?v=202612292140');

// ── 用例：每个方向给「自由文本」与「结构化」两类输入（结构化会走快速路径，行为不同）──
const STORY = '英雄走进酒馆，看见守卫坐在角落喝酒。英雄向他挥手打招呼，守卫点头回应，英雄走过去坐下。';
const STORY_FIGHT = '夜晚的城堡大厅，英雄与守卫对峙。英雄突然发起攻击，守卫闪避并反击，气氛紧张。';
const SB_FREE = [
  '镜头1 (0-2.6s)：远景·俯视 | 英雄走进场景 → 降镜',
  '镜头2 (2.6-6.2s)：中景·平视 | 守卫鞠躬 → 固定机位',
].join('\n');
// ★ 判别用：带**场景关键词**的自由文本分镜（否则 `_agentDetectSceneType` 回落 plains，
//   「场景配置提取」这一步的贡献**不可观测** —— 首版就因此把它误判成装饰节点）
const SB_FREE_SCENE = [
  '镜头1 (0-2.6s)：远景·俯视 | 英雄走进森林，夜晚的雾气中 → 降镜',
  '镜头2 (2.6-6.2s)：中景·平视 | 守卫鞠躬 → 固定机位',
].join('\n');
// ★ 判别用：带**交战**的自由文本分镜（用于观察「回合制编排」是否真的往 B 里塞反应动作）
const SB_FREE_FIGHT = [
  '镜头1 (0-2s)：中景·平视 | 英雄攻击守卫 → 快速跟拍',
  '镜头2 (2-4s)：近景·仰视 | 守卫闪避 → 微摇',
].join('\n');
const SB_STRUCT = [
  '[场景]', 'type=forest', 'time=night',
  '[人物A]', 'skin=hero', '1: wave dur=2',
  '[镜头]', '0: cut shot=wide',
].join('\n');
const MACRO = [
  '[场景]', 'type=plains',
  '[人物A]', 'skin=hero', '0.5: sit dur=2.5',
  '[镜头]', '0.5: cut shot=wide', '3.1: move trajectory=拉镜 dur=2',
].join('\n');

const CASES = [
  ['story→storyboard（自由文本）', 'story', 'storyboard', STORY],
  ['story→storyboard（交战）', 'story', 'storyboard', STORY_FIGHT],
  ['storyboard→macro（自由文本分镜）', 'storyboard', 'macro', SB_FREE],
  ['storyboard→macro（场景+氛围）', 'storyboard', 'macro', SB_FREE_SCENE],
  ['storyboard→macro（交战）', 'storyboard', 'macro', SB_FREE_FIGHT],
  ['storyboard→macro（结构化分镜）', 'storyboard', 'macro', SB_STRUCT],
  ['macro→storyboard', 'macro', 'storyboard', MACRO],
  ['storyboard→story（自由文本分镜）', 'storyboard', 'story', SB_FREE],
  ['storyboard→story（结构化分镜）', 'storyboard', 'story', SB_STRUCT],
  ['story→macro（跨级两段）', 'story', 'macro', STORY],
  ['macro→story（跨级两段）', 'macro', 'story', MACRO],
];

const md5 = s => crypto.createHash('md5').update(s, 'utf8').digest('hex');
const short = s => (s || '').replace(/\s+/g, ' ').slice(0, 40);

// ★ 兜底计数器：`convert()` 末尾是 `ctx.output || this._directGenerate(...)`。
//   若某步骤负责设置 ctx.output，禁用后 `ctx.output` 为 undefined ⇒ 兜底会**重算同一份产物**，
//   产物 md5 不变 —— 探针会把「有贡献的步骤」误判成装饰（首版就这样误判了 3 个合成步骤）。
//   因此必须同时观测「是否新启用了兜底」。
let fallbackCount = 0;
{
  const real = translationEngine._directGenerate.bind(translationEngine);
  translationEngine._directGenerate = (...args) => { fallbackCount++; return real(...args); };
}

function runCase([, from, to, input]) {
  const fbBefore = fallbackCount;
  try {
    const r = translationEngine.convert(from, to, input);
    const out = r.output || '';
    return {
      ok: out.length > 0, len: out.length, md5: md5(out),
      traceLen: (r.reasoning?.trace || []).length,
      usedFallback: fallbackCount > fbBefore,
      // 存产物正文：只存 md5/len 时基线一旦漂移无法从基线文件还原旧产物做 diff（WP19 收口补）
      output: out,
    };
  } catch (e) {
    return { ok: false, len: 0, md5: 'THROW', err: e.message, usedFallback: fallbackCount > fbBefore };
  }
}

const SAVE = process.argv.includes('--save');
const DEAD = process.argv.includes('--deadsteps');

// ══════════════════════════════════════════════════════════
// 模式 1/2：产物基线
// ══════════════════════════════════════════════════════════
if (!DEAD) {
  const now = CASES.map(c => ({ name: c[0], ...runCase(c) }));

  if (SAVE) {
    fs.writeFileSync(BASE, JSON.stringify({
      note: '第231轮 引擎行为基线（B1 节点化前）',
      savedAt: new Date().toISOString(),
      cases: now,
    }, null, 1) + '\n');
    console.log(`[engine-baseline] 已存档 ${now.length} 个用例 → ${path.basename(BASE)}`);
    for (const c of now) console.log(`  ${c.ok ? 'ok ' : 'REJ'} ${c.name.padEnd(34)} len=${String(c.len).padStart(5)} md5=${c.md5.slice(0, 12)}`);
    process.exit(0);
  }

  if (!fs.existsSync(BASE)) { console.error('[engine-baseline] 基线不存在，请先 --save'); process.exit(2); }
  const base = JSON.parse(fs.readFileSync(BASE, 'utf8'));
  if (base.cases.length !== now.length) {
    console.error(`[engine-baseline] 用例数不一致：基线 ${base.cases.length} vs 现在 ${now.length}`);
    process.exit(1);
  }
  let diff = 0;
  now.forEach((c, i) => {
    const b = base.cases[i];
    if (c.name !== b.name || c.md5 !== b.md5 || c.ok !== b.ok) {
      diff++;
      console.log(`  ✗ ${c.name}：基线 ok=${b.ok} len=${b.len} md5=${b.md5.slice(0, 12)}`
        + ` → 现在 ok=${c.ok} len=${c.len} md5=${c.md5.slice(0, 12)}`);
      if (typeof b.output === 'string' && typeof c.output === 'string') {
        const bl = b.output.split('\n'), cl = c.output.split('\n');
        let shown = 0;
        for (let k = 0; k < Math.max(bl.length, cl.length) && shown < 8; k++) {
          if ((bl[k] ?? '<无>') !== (cl[k] ?? '<无>')) {
            console.log(`      旧 L${k + 1}: ${bl[k] ?? '<无>'}`);
            console.log(`      新 L${k + 1}: ${cl[k] ?? '<无>'}`);
            shown++;
          }
        }
        if (!shown) console.log('      （正文相同但 md5/长度/ok 不同：检查不可见字符/换行）');
      }
    } else {
      console.log(`  ✓ ${c.name}（len=${c.len} md5=${c.md5.slice(0, 12)}）`);
    }
  });
  console.log(diff === 0
    ? `\n[engine-baseline] 全部 ${now.length} 个用例**逐字节一致** ✓`
    : `\n[engine-baseline] ${diff} 个用例产物发生变化 ⇒ 需逐个人工确认`);
  console.log(`通过 ${now.length - diff} / 失败 ${diff}`);
  process.exit(diff === 0 ? 0 : 1);
}

// ══════════════════════════════════════════════════════════
// 模式 3：死步检测（逐步骤禁用 → 产物是否变化）
// ══════════════════════════════════════════════════════════
// 口径：某步骤「有贡献」= 禁用它之后，**至少一个用例**的产物 md5 变化。
//   全部用例都不变 ⇒ 该步骤只影响 trace/summary，未参与产物（装饰节点）。
console.log('[deadsteps] 逐步骤禁用 → 产物 md5 对比\n');

const procKeys = Object.keys(PROCEDURES);
const results = [];

for (const pk of procKeys) {
  const proc = PROCEDURES[pk];
  // 该方向对应的用例（跨级 story→macro / macro→story 会递归调用两个方向，故一并纳入观察）
  const relevant = CASES.filter(([, from, to]) => {
    if (`${from}_to_${to}` === pk) return true;
    // 跨级方向会走 pk 作为其中一段
    return (`${from}_to_${to}` === 'story_to_macro' && (pk === 'story_to_storyboard' || pk === 'storyboard_to_macro'))
      || (`${from}_to_${to}` === 'macro_to_story' && (pk === 'macro_to_storyboard' || pk === 'storyboard_to_story'));
  });
  if (relevant.length === 0) continue;

  const beforeRun = relevant.map(c => runCase(c));

  for (let i = 0; i < proc.steps.length; i++) {
    const step = proc.steps[i];
    const saved = step.execute;
    step.execute = () => ({ summary: '[disabled]' });
    let afterRun;
    try {
      afterRun = relevant.map(c => runCase(c));
    } finally {
      step.execute = saved;
    }
    const changed = relevant.filter((_, k) => afterRun[k].md5 !== beforeRun[k].md5).map(c => c[0]);
    if (process.env.Q231_DEBUG) {
      console.log(`[dbg] ${pk} #${i + 1} before=${beforeRun.map(x => x.usedFallback ? 'FB' : '-').join(',')}`
        + ` after=${afterRun.map(x => x.usedFallback ? 'FB' : '-').join(',')} changed=${changed.length}`);
    }
    // 该步骤原本负责产出、禁用后改由兜底接手 ⇒ 也是「有贡献」（产物被兜底复现，md5 才没变）
    const masked = relevant
      .filter((_, k) => afterRun[k].md5 === beforeRun[k].md5
        && !beforeRun[k].usedFallback && afterRun[k].usedFallback)
      .map(c => c[0]);

    let verdict;
    if (changed.length > 0) verdict = '有贡献';
    else if (masked.length > 0) verdict = '有贡献（被兜底掩盖）';
    else verdict = '装饰（仅 trace）';

    results.push({
      procedure: pk, index: i + 1, name: step.name, steps: proc.steps.length,
      contrib: changed.length + masked.length,
      changedCases: [...changed, ...masked.map(n => n + '(兜底)')],
      verdict,
    });
  }
}

const pad = (s, n) => String(s).padEnd(n);
console.log(pad('方向', 22) + pad('#', 3) + pad('步骤', 18) + pad('影响用例', 9) + '判定');
console.log('-'.repeat(78));
for (const r of results) {
  console.log(pad(r.procedure, 22) + pad(`${r.index}/${r.steps}`, 3) + pad(r.name, 18)
    + pad(r.contrib, 9) + r.verdict);
}

const deco = results.filter(r => r.verdict.startsWith('装饰'));
const contrib = results.length - deco.length;
console.log(`\n[deadsteps] 共 ${results.length} 步；有贡献 ${contrib}；装饰 ${deco.length}`);
if (deco.length) {
  console.log('装饰步骤（禁用后产物不变，只喂 trace/analysis）：');
  for (const r of deco) console.log(`  · ${r.procedure} #${r.index} ${r.name}`);
}
console.log(`\n通过 ${results.length} / 失败 0`);
