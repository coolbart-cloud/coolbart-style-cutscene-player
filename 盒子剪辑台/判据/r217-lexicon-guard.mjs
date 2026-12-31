/**
 * r217-lexicon-guard.mjs — 动作词表一致性守卫（第217轮）
 * ============================================================
 * 存在理由（本轮盘点发现全仓有 6 份动作词表，此前无统一守卫）：
 *   1. js/node-registry.js      ACTIONS[].cn    ← 声明真值
 *   2. js/translation-rules.js  ACTION_VOCABULARY  ← 在用（translation-engine）
 *   3. js/cinematic-grammar.js  ACTION_LEXICON     ← 在用（matchActionFromText）
 *   4. js/action-lexicon140.js  KEYWORDS/ALL_TYPES ← 未接线（KEYWORDS 已派生）
 *   5. js/story-parser.js       ACTION_KEYWORDS    ← 孤岛（旧 schema，含非法名）
 *   6. js/cut-player.js         ACTION_LIBRARY     ← 引擎侧（动画定义，另一层）
 *
 * 本守卫断言：
 *   A. 在用的词表（2、3）的 id 集合与真值 ACTION_TYPE_KEYS 完全一致
 *   B. action-lexicon140 的 ALL_TYPES 集合与真值一致（顺序由 F6 冻结，此处查集合）
 *   C. story-parser.js 保持孤岛（零引用）——防止其旧 schema 被误用
 *
 * 用法：node 判据/r217-lexicon-guard.mjs
 * 退出码：0 = 通过；1 = 发现漂移（需修）
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const toURL = (p) => pathToFileURL(p).href;

let P = 0, F = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { P++; console.log(`  [PASS] ${name}${detail ? '  ' + detail : ''}`); }
  else { F++; console.log(`  [FAIL] ${name}${detail ? '  ' + detail : ''}`); }
};

const { ACTION_TYPE_KEYS, ACTIONS } = await import(toURL(join(ROOT, 'js/node-registry.js')));
const TRUTH = new Set(ACTION_TYPE_KEYS);

console.log('真值：js/node-registry.js ACTION_TYPE_KEYS =', ACTION_TYPE_KEYS.length, '个动作\n');

// ── A. 在用词表 1：translation-rules ACTION_VOCABULARY ─────────────────
console.log('=== A. 在用词表 ACTION_VOCABULARY（translation-rules.js）===');
{
  const mod = await import(toURL(join(ROOT, 'js/translation-rules.js')));
  const ids = mod.ACTION_VOCABULARY.map(a => a.id);
  const illegal = [...new Set(ids)].filter(t => !TRUTH.has(t));
  const missing = ACTION_TYPE_KEYS.filter(t => !ids.includes(t));
  ok(illegal.length === 0, 'A1 ★无非法 id（词表 ⊆ 真值）', illegal.length ? JSON.stringify(illegal) : '');
  ok(missing.length === 0, 'A2 ★无缺失 id（真值 ⊆ 词表）', missing.length ? JSON.stringify(missing) : '');
  ok(new Set(ids).size === ACTION_TYPE_KEYS.length, 'A3 id 数一致', `${new Set(ids).size} vs ${ACTION_TYPE_KEYS.length}`);
}

// ── A'. 在用词表 2：cinematic-grammar ACTION_LEXICON ──────────────────
console.log('\n=== A\'. 在用词表 ACTION_LEXICON（cinematic-grammar.js）===');
{
  const mod = await import(toURL(join(ROOT, 'js/cinematic-grammar.js')));
  const anchors = [...new Set(mod.ACTION_LEXICON.map(a => a.anchor))];
  const illegal = anchors.filter(a => !TRUTH.has(a));
  const missing = ACTION_TYPE_KEYS.filter(t => !anchors.includes(t));
  ok(illegal.length === 0, 'A1\' ★无非法 anchor', illegal.length ? JSON.stringify(illegal) : '');
  ok(missing.length === 0, 'A2\' ★无缺失 anchor', missing.length ? JSON.stringify(missing) : '');
}

// ── B. action-lexicon140 ALL_TYPES（集合相等；顺序由回归 F6 冻结）──────
console.log('\n=== B. action-lexicon140 ALL_TYPES（未接线文件）===');
{
  const mod = await import(toURL(join(ROOT, 'js/action-lexicon140.js')));
  const set = [...mod.ALL_TYPES].sort().join(',');
  const truthSet = [...ACTION_TYPE_KEYS].sort().join(',');
  ok(set === truthSet, 'B1 ALL_TYPES 集合与真值一致（顺序不变，集合相等）',
    set === truthSet ? '' : '★集合不一致');
  ok(mod.ALL_TYPES.length === ACTION_TYPE_KEYS.length, 'B2 数量一致', `${mod.ALL_TYPES.length}`);
  // KEYWORDS 现在是派生的，断言其键集合 == 真值
  const kwKeys = Object.keys(mod.KEYWORDS).sort().join(',');
  ok(kwKeys === truthSet, 'B3 KEYWORDS 键集合与真值一致（派生后应恒等）');
  // 派生一致性：KEYWORDS 必须逐条等于 node-registry cn
  let drift = [];
  for (const t of ACTION_TYPE_KEYS) {
    if ((mod.KEYWORDS[t] || []).join(',') !== ((ACTIONS[t].cn) || []).join(',')) drift.push(t);
  }
  ok(drift.length === 0, 'B4 ★KEYWORDS 逐条等于 node-registry cn（派生无漂移）', drift.length ? JSON.stringify(drift) : '');
}

// ── C. story-parser.js 保持孤岛（零引用）──────────────────────────────
console.log('\n=== C. story-parser.js 孤岛完整性 ===');
{
  const targets = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir)) {
      if (e === 'node_modules' || e === '._backup' || e === '.git' || e === '备份' || e === '归档' || e === '过期文档' || e === '_过期归档') continue;
      const p = join(dir, e);
      let st; try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p);
      else if (/\.(js|mjs|cjs|html)$/.test(e)) targets.push(p);
    }
  };
  walk(ROOT);
  const refs = [];
  for (const p of targets) {
    if (p.endsWith(join('js', 'story-parser.js'))) continue;
    // 跳过本守卫自己 + 备份副本目录
    if (p.includes('判据')) continue;
    let src; try { src = readFileSync(p, 'utf8'); } catch { continue; }
    if (/story-parser|parseStory|fillFormFromStory/.test(src)) refs.push(p.replace(ROOT, '.'));
  }
  ok(refs.length === 0, 'C1 ★story-parser.js 保持零引用（旧 schema 不被误用）',
    refs.length ? '被引用：' + JSON.stringify(refs) : '零引用');
  // 断言其头部有孤岛标记
  const sp = readFileSync(join(ROOT, 'js/story-parser.js'), 'utf8');
  ok(/文件状态:\s*孤岛/.test(sp), 'C2 头部保留「孤岛/已过时」状态标记');
  ok(/defend|talk_to|trade|fight/.test(sp), 'C3 明确记录了旧 schema 的非法名（保留备查，不改）');
}

// ── D. 词表清单透明化（不判红，只打印）────────────────────────────────
console.log('\n=== D. 动作词表清单（透明度）===');
{
  const files = ['js/node-registry.js', 'js/translation-rules.js', 'js/cinematic-grammar.js',
    'js/action-lexicon140.js', 'js/story-parser.js', 'js/cut-player.js'];
  for (const f of files) {
    let src; try { src = readFileSync(join(ROOT, f), 'utf8'); } catch { continue; }
    const has = /ACTIONS|ACTION_VOCABULARY|ACTION_LEXICON|KEYWORDS|ACTION_KEYWORDS|ACTION_LIBRARY/.test(src);
    console.log(`   ${has ? '有' : '无'}  ${f}`);
  }
}

console.log('\n' + '='.repeat(56));
console.log(`动作词表守卫：通过 ${P} / 失败 ${F}`);
process.exit(F === 0 ? 0 : 1);
