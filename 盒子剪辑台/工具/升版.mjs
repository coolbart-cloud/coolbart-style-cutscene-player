#!/usr/bin/env node
/**
 * 升版.mjs —— 全站模块版本戳同步器（单一真源：盒子剪辑台/asset-version.json）
 *
 * 为什么需要它
 *   1. ES 模块按**解析后的 URL**去重，`./x.js` 与 `./x.js?v=1` 与 `./x.js?v=2` 是三个实例。
 *      同一个模块在不同页面/不同模块里戳值不一致，就会出现「同一份源码、两套状态」。
 *      P-card-form L34 已经踩过一次：判据在错实例上建渲染器，F7 常红。
 *   2. 反过来「都不带版本」也不是解 —— 那样版本号机制就没了，排查时也没有线索可对。
 *   3. 散落手写的版本号有 30 种取值、有的引用干脆没戳，靠人记必漏。
 *
 * 用法
 *   node 工具/升版.mjs --check    只校验，不一致退出码 1（判据 P-asset-version 用这个）
 *   node 工具/升版.mjs --bump     生成新戳（当前时间 YYYYMMDDHHmm）→ 写真源 → 全站改写
 *   node 工具/升版.mjs            按真源现有 v 全站改写（补齐漏戳、覆盖旧戳）
 *
 * 只改行内文本，不增删行 —— cut-player.html 行数被 P265/Q161/Q162 按行号锁定。
 *
 * 扫描范围（全库递归，排除证据/第三方目录）：
 *   盒子剪辑台 下所有 .html/.htm/.js/.mjs/.cjs（含 js/**、studio/**、styles/**、cli.mjs、lib/**、
 *   判据/**、工具/**、镜头算法/**），统一改写其中本地模块引用。
 * 排除目录及理由：
 *   备份/ 、 legacy-entries/ 、 docs/ 、 截图库/ 等历史快照 + 过程归集，改了就是污染证据
 *   vendor/                          第三方，冻结。更硬的理由：importmap 把 'three' 映到
 *                                    ./vendor/three.module.js（无 query），若给同文件加戳，
 *                                    同页面就出现两个 three 实例，instanceof 全线崩
 * ★ 为什么 Node 侧（cli.mjs / lib / 工具 / 判据 / 镜头算法）也在扫描范围内：
 *   ES 模块按解析后的 URL 去重，`./x.mjs` 与 `./x.mjs?v=...` 在 Node 里也是两个实例。
 *   WP14-H 实测：只给浏览器侧加戳、Node 侧不加，会让 lib 委派函数与测试导入的同一模块
 *   `===` 不相等（P-w12-w10-repair-browser A2 等假红/身份分裂）。因此全仓静态 import 必须同戳；
 *   `判据/field-extract.cjs` 等正则字面量里的 `\?v=` 不是说明符，不会被本工具改写。
 *   判据里手写 `pathToFileURL(...).href` / `new URL(...).href` 动态导入时，优先复用
 *   `lib/asset-version-url.mjs` 的 withAssetVersion()/versionedFileUrl()/importVersioned() 跟随真源，
 *   不要在各文件里复制读 asset-version.json 的样板；CJS 判据至少要从真源读 v 再拼 `?v=`。
 */

import { readFileSync, writeFileSync, statSync, readdirSync, existsSync } from 'node:fs';
import { join, extname, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);                       // 盒子剪辑台/
const TRUTH = join(ROOT, 'asset-version.json');

const SKIP_DIRS = new Set(['备份', 'backup', '_backup', 'vendor', 'legacy-entries', 'node_modules', '.git', '截图库', 'artifacts', '_artifacts', 'docs', 'models', 'dwpose_models', '归档', '过期文档', '交接序列', '过期']);
const SCAN_EXT = new Set(['.html', '.htm', '.js', '.mjs', '.css']);
const MOD_EXT = /\.(?:js|mjs|css)$/;

/** 全库递归，靠黑名单排除。判据/ 与 工具/ 必须在范围内 —— 它们也 import 产品模块，
 *  漏掉就会在 Node 侧按 URL 分裂成两个实例（实测：P-secondary-motion C0a 就是这么红的）。 */
const SCAN_ROOTS = [
  { dir: ROOT, onlyExt: new Set(['.html', '.htm', '.js', '.mjs', '.cjs']), recurse: true },
];

// ── 真源 ──────────────────────────────────────────────────────────────
function readTruth() {
  if (!existsSync(TRUTH)) {
    console.error(`缺真源：${relative(ROOT, TRUTH)}`);
    process.exit(2);
  }
  let raw;
  try { raw = JSON.parse(readFileSync(TRUTH, 'utf8')); }
  catch (e) { console.error(`真源不是合法 JSON：${e.message}`); process.exit(2); }
  if (!/^\d{12}$/.test(String(raw.v || ''))) {
    console.error(`真源 v 必须是 12 位纯数字（YYYYMMDDHHmm），实际：${JSON.stringify(raw.v)}`);
    process.exit(2);
  }
  return raw;
}

function newStamp() {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}`;
}

// ── 引用抽取 / 改写 ────────────────────────────────────────────────────
// 四类语法位置。ESM 的相对说明符必须以 ./ ../ 开头（规范如此），属性值则允许 js/xxx.js 这种裸相对路径。
const RULES = [
  { kind: 'from',  re: /(\bfrom\s*)(['"])(\.{1,2}\/[^'"]+?)(\?[^'"]*)?\2/g },
  { kind: 'dyn',   re: /(\bimport\s*\(\s*)(['"])(\.{1,2}\/[^'"]+?)(\?[^'"]*)?\2/g },
  { kind: 'attr',  re: /(\b(?:src|href)\s*=\s*)(['"])([^'"\s\/][^'"]*?)(\?[^'"]*)?\2/g },
];

// 模板串动态加载（反引号说明符，无引号）：形如 反引号 + ./combo-recipes/${id}.mjs + 反引号
// 必须单独一条 —— 上面三条都要求引号，匹配不到它。漏掉的后果是实打实的：
// js/combo-presets.mjs 同时静态引入 './combo-recipes/reverse.mjs'（带戳）
// 和动态加载同一路径（原无戳），id='reverse' 时同一个文件变成两个实例。
const TPL_RE = /(\bimport\s*\(\s*`)([^`]*?\.(?:js|mjs|css))(\?[^`]*)?(`\s*\))/g;

/** 判断一个说明符是否属于「本站本地模块」——只认这三类扩展名 */
function isLocalModule(spec) {
  if (!spec || spec.includes('\\')) return false;         // 反斜杠 = 判据里的正则字面量，不碰
  if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(spec)) return false;  // 协议 / 协议相对
  if (spec.startsWith('/')) return false;                 // 站点绝对路径，不该手写
  if (/^data:/i.test(spec)) return false;
  if (/(^|\/)vendor\//.test(spec)) return false;          // 第三方冻结，见文件头
  return MOD_EXT.test(spec);
}

/**
 * 扫描一段文本，产出所有本地模块引用。
 * @returns {Array<{kind,spec,query,index,raw}>}
 */
function collectRefs(text) {
  const out = [];
  for (const { kind, re } of RULES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const spec = m[3];
      if (!isLocalModule(spec)) continue;
      out.push({ kind, spec, query: m[4] || '', index: m.index, raw: m[0] });
    }
  }
  TPL_RE.lastIndex = 0;
  let t;
  while ((t = TPL_RE.exec(text)) !== null) {
    const spec = t[2];
    if (!isLocalModule(spec)) continue;
    out.push({ kind: 'dyn-tpl', spec, query: t[3] || '', index: t.index, raw: t[0] });
  }
  return out;
}

/** 把文本里的本地模块引用全部改成 ?v=<v>。返回 {text, changed:[{spec,from,to}]} */
function rewrite(text, v) {
  const changed = [];
  for (const { re } of RULES) {
    re.lastIndex = 0;
    text = text.replace(re, (full, lead, q, spec, query) => {
      if (!isLocalModule(spec)) return full;
      const cur = (query || '').replace(/^\?/, '');
      const want = `v=${v}`;
      if (cur === want) return full;
      changed.push({ spec, from: cur || '(无)', to: want });
      return `${lead}${q}${spec}?${want}${q}`;
    });
  }
  // 模板串形态（无引号，替换格式不同，单独走一遍）
  TPL_RE.lastIndex = 0;
  text = text.replace(TPL_RE, (full, lead, spec, query, tail) => {
    if (!isLocalModule(spec)) return full;
    const cur = (query || '').replace(/^\?/, '');
    const want = `v=${v}`;
    if (cur === want) return full;
    changed.push({ spec, from: cur || '(无)', to: want });
    return `${lead}${spec}?${want}${tail}`;
  });
  return { text, changed };
}

// ── 文件遍历 ──────────────────────────────────────────────────────────
function walk(dir, onlyExt, recurse, acc = []) {
  let ents;
  try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of ents) {
    if (e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (!recurse) continue;
      if (SKIP_DIRS.has(e.name)) continue;
      if (e.name.startsWith('_trace-')) continue;
      walk(p, onlyExt, recurse, acc);
    } else if (onlyExt.has(extname(e.name).toLowerCase()) && !e.name.includes('.备份')) {
      // 第76轮补：文件名含 `.备份` 的是历史快照，改了就是污染证据。
      // 此前只有目录黑名单（`备份/`），散放的单文件漏网。实测规模：`盒子剪辑台/` 内
      // 60 个备份文件、227 处 `?v=` 引用一直在被改写（第64~76轮各批）。规则必须覆盖
      // 「目录 + 单文件」两种载体，只盖一半就是假规则。
      acc.push(p);
    }
  }
  return acc;
}

function collectFiles() {
  const seen = new Set();
  const out = [];
  for (const { dir, onlyExt, recurse } of SCAN_ROOTS) {
    for (const f of walk(dir, onlyExt, recurse)) {
      if (seen.has(f)) continue;
      seen.add(f);
      out.push(f);
    }
  }
  return out;
}

function rel(p) { return relative(ROOT, p).split(sep).join('/'); }

// ── 主流程 ────────────────────────────────────────────────────────────
const argv = new Set(process.argv.slice(2));
const CHECK = argv.has('--check');
const BUMP = argv.has('--bump');

// --list-files：干跑，只打印扫描集合（相对路径，每行一个），供判据做集合比对。
// 不加这个，判据只能拿「扫描 N 文件」这个数去猜口径 —— 而它统计的是**含引用的**文件，
// 不是收集到的文件，两者差额 300+（实测 360 vs 692），猜必错。
if (argv.has('--list-files')) {
  for (const f of collectFiles()) console.log(rel(f));
  process.exit(0);
}

let truth = readTruth();
if (BUMP) {
  truth.v = newStamp();
  truth.updated = newDateStr();
  writeFileSync(TRUTH, JSON.stringify(truth, null, 2) + '\n', 'utf8');
  console.log(`升版 → ${truth.v}`);
}
const V = truth.v;

function newDateStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const files = collectFiles();
const problems = [];        // 不一致条目
const missing = [];         // 完全没带戳的本地模块引用
const stats = { files: 0, refs: 0, fixed: 0, filesTouched: 0 };

for (const f of files) {
  let text;
  try { text = readFileSync(f, 'utf8'); } catch { continue; }
  const refs = collectRefs(text);
  if (!refs.length) continue;
  stats.files++;
  stats.refs += refs.length;

  const bad = [];
  for (const r of refs) {
    const cur = r.query.replace(/^\?/, '');
    if (!cur) { missing.push({ file: rel(f), spec: r.spec }); bad.push({ ...r, cur }); }
    else if (cur !== `v=${V}`) { problems.push({ file: rel(f), spec: r.spec, cur }); bad.push({ ...r, cur }); }
  }
  if (!bad.length) continue;

  if (!CHECK) {
    const { text: next, changed } = rewrite(text, V);
    if (next !== text) {
      writeFileSync(f, next, 'utf8');
      stats.filesTouched++;
      stats.fixed += changed.length;
      console.log(`改 ${rel(f)}  ${changed.length} 处`);
    }
  }
}

// ── 报告 ──────────────────────────────────────────────────────────────
const totalBad = problems.length + missing.length;
if (CHECK) {
  if (!totalBad) {
    console.log(`版本戳一致：${V}（扫描 ${stats.files} 文件 / ${stats.refs} 条本地模块引用）`);
    process.exit(0);
  }
  console.log(`版本戳不一致（真源 ${V}）——共 ${totalBad} 条（扫描 ${stats.files} 文件 / ${stats.refs} 条本地模块引用）：`);
  for (const p of problems) console.log(`  [旧戳] ${p.file}  ${p.spec}  ${p.cur}`);
  for (const m of missing) console.log(`  [漏戳] ${m.file}  ${m.spec}`);
  console.log(`\n修：node 工具/升版.mjs`);
  process.exit(1);
} else {
  console.log(`\n完成：真源 ${V}；扫描 ${stats.files} 文件 / ${stats.refs} 条引用；改写 ${stats.filesTouched} 文件 / ${stats.fixed} 处。`);
  if (stats.fixed === 0) console.log('（本来就一致，未写盘）');
}
