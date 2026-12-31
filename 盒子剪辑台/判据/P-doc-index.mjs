/**
 * P-doc-index · 封装相关事项 目录的索引完整性
 *
 * 守什么：本目录是「逐项推进」的入口。索引断了，人就迷路。
 *   A0  本目录至少有一份文档
 *   A1  全部 .md（含 过期/ 子目录）非空，且恰有一个一级标题
 *   A2  00-总策略.md 引用的每份文档都真实存在（含 `过期/xx/NN-*.md` 全路径）
 *   A3  顶层全部 NN-*.md 都出现在总策略的索引里（守「新建了却忘了登记」）
 *   A3-2 至少存在一份工作项文档
 *   A4  互链都指向存在的文档
 *   A5  同一目录内编号前缀不重复
 *
 * ★ 2026-10-27 口径变更（归档区引入）：
 *   本目录新增 `过期/` 子树，13 份历史文档移入，分类为 01-工作项归档 / 02-轮次审计与复盘 /
 *   03-过程追溯 / 04-进度流水。三处口径随之改变，**全部是加严，没有一处放宽**：
 *
 *   1. A1 从「顶层」扩到「递归全部 .md」。归档件也必须是完整文档，不许是半截。
 *   2. A2/A4 支持 `过期/<类>/<文件>.md` 全路径，并且**验它存在**。
 *      原实现的正则排除含 `/` 的串（为了跳过 `00-权威认知/02-CLI手册/12-*.md` 这类跨目录引用），
 *      那会让 94 处改写后的链接全部免检。现改为：以 `过期/` 开头的串必须按相对路径命中。
 *   3. A4 对**归档件内部**的裸名链接不校验。理由：归档纪律是「正文一字不改」，
 *      它们的链接指向归档前的目录结构，改成新路径等于改原文。
 *      归档区入口 `过期/00-归档索引.md` 的表用裸名，因为表头已按目录分组。
 *   4. A5 改为「同一目录内」去重。原实现全目录统计前缀，
 *      会让 `00-总策略.md` 与 `过期/00-归档索引.md` 被判成「00 重复」。
 *
 * 为什么只查互链、不查代码路径：
 *   代码路径会随重命名变化，且文档里有「待新建」的文件，区分「待新建」与「写错了」需要人工判断。
 *   带豁免清单的断言最后会被关掉，比没有断言更糟。代码路径存在性作为人工验收步骤。
 *
 * requires: none —— 纯静态读文件，不启服务、不依赖解释器
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DOCS = path.resolve(HERE, '..', '..', '封装相关事项');
const ARCH = '过期';

let pass = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; return; }
  bad.push({ name, detail: detail || '' });
}

if (!fs.existsSync(DOCS)) {
  console.log('✗ 目录不存在：' + DOCS);
  console.log('\n通过 0 / 失败 1');
  process.exit(1);
}

// ── 收集：相对路径（posix 分隔符）→ 绝对路径 ─────────────────
const relToAbs = new Map();
const topLevel = fs.readdirSync(DOCS).filter((f) => f.endsWith('.md')).sort();
for (const f of topLevel) relToAbs.set(f, path.join(DOCS, f));

function walk(dirAbs, dirRel) {
  for (const e of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    const rel = dirRel + '/' + e.name;
    const abs = path.join(dirAbs, e.name);
    if (e.isDirectory()) walk(abs, rel);
    else if (e.name.endsWith('.md')) relToAbs.set(rel, abs);
  }
}
const archAbs = path.join(DOCS, ARCH);
if (fs.existsSync(archAbs)) walk(archAbs, ARCH);

const rels = [...relToAbs.keys()].sort();
ok(rels.length > 0, 'A0 本目录至少有一份文档', '空目录');

const texts = new Map();
for (const r of rels) texts.set(r, fs.readFileSync(relToAbs.get(r), 'utf8'));

const isArch = (rel) => rel === ARCH || rel.startsWith(ARCH + '/');

/**
 * 归档件「原文一字不改」豁免 —— 只豁免 A1 与 A5，且范围钉死到这一个目录。
 *
 * ★ 为什么要豁免：`过期/00-归档索引.md` §1 第 1 条写死「不删，不并，**不改原文**」。
 *   `过期/05-旧CLI手册/` 的 16 份是旧体系（第184轮）的 CLI 手册，原文里用 `# ` 作分节标题、
 *   文件名用单位数字编号（`9-宏语言…`）。A1（每份恰一个 H1）与 A5（两位编号前缀）是
 *   **现行封装文档的书写规范**，与归档纪律直接冲突，只能取一 —— 取「原文不改」。
 *
 * ★ 为什么不豁免 A2/A3/A4：那三条查的是「引用是否指向存在的文档」，与原文写法无关。
 *   归档件若引用了不存在的文件，仍然是文档缺陷，该红就红。
 *
 * ★ 为什么不把它挪出 `封装相关事项/`：挪出去等于给「本目录规范」开一个后门，
 *   将来任何不合规的文档都能以「归档」为名搬到一个不被检查的目录里。范围钉死在一个
 *   具名目录、且只放行两条书写规范，比开一个总豁免口安全。
 */
const RAW_PRESERVED = '过期/05-旧CLI手册/';
const isRawPreserved = (rel) => rel.startsWith(RAW_PRESERVED);

// ── A1 非空 + 恰有一个一级标题（含归档区；05-旧CLI手册 见上豁免） ──
// ★ 2026-10-27 加严前的必要修正：先剥掉围栏代码块再数 H1。
//   归档件里有大量 shell 片段，`# 前台（调试用）` 这类注释以 `# ` 开头，
//   裸扫会把它们当一级标题（实测 `过期/06-根目录旧文档/01-部署环境.md` 被数出 19 个 H1，
//   其中 18 个是代码块里的 shell 注释）。这属于**假红**，与被判对象无关。
//   口径不变：真的一级标题仍必须恰好一个。
const stripFences = (s) => s.replace(/^```[\s\S]*?^```[ \t]*$/gm, '');
const a1bad = [];
for (const [f, s] of texts) {
  if (s.trim().length === 0) { a1bad.push(`${f}: 空文件`); continue; }
  if (isRawPreserved(f)) continue;          // 原文不改 ⇒ 不要求改写标题层级
  const h1 = stripFences(s).split('\n').filter((l) => /^#\s+\S/.test(l));
  if (h1.length !== 1) a1bad.push(`${f}: 一级标题 ${h1.length} 个（期望 1）`);
}
ok(a1bad.length === 0, 'A1 每份文档非空且恰有一个一级标题（05-旧CLI手册 豁免，见源码注释）', a1bad.join(' | '));

// ── 提取互链 ────────────────────────────────────────────────
// 匹配反引号里的 `NN-*.md`，可选 `过期/<类>/` 前缀。
// ★ 保留原口径「两位数字开头」：`部署环境.md` / `多镜头汇流图-权威手册.md` / `README.md`
//   是项目根的跨目录引用，不是本目录互链，收进来会造出 7 条假红。
// ★ 含 `/` 但不以 `过期/xx/` 开头的（如 `00-权威认知/02-CLI手册/12-CLI命令手册.md`）不匹配。
const LINK_RE = /`((?:过期\/[^`\n/]+\/)?\d{2}-[^`\n/]+\.md)`/g;
const linksOf = (s) => {
  const out = new Set();
  let m;
  while ((m = LINK_RE.exec(s))) {
    const t = m[1];
    if (t.includes('/') && !t.startsWith(ARCH + '/')) continue;
    out.add(t);
  }
  return out;
};
// 把链接解析成相对 DOCS 的 key：带 `过期/` 前缀的原样；裸名按顶层解析。
const resolveLink = (t) => (t.startsWith(ARCH + '/') ? t : t);

const main = texts.get('00-总策略.md');
ok(!!main, 'A0-2 存在 00-总策略.md 作为入口');

const mainLinks = main ? linksOf(main) : new Set();

// ── A2 总策略引用的文件都存在 ──────────────────────────────
const a2bad = [...mainLinks].filter((f) => !relToAbs.has(resolveLink(f)));
ok(a2bad.length === 0, 'A2 00-总策略.md 引用的每份文档都存在', a2bad.join(', '));

// ── A3 顶层全部 NN-*.md 都登记在索引里 ─────────────────────────
// 归档件不要求在总策略登记：它们由 `过期/00-归档索引.md` 收口。
const allNumbered = topLevel.filter((f) => /^\d{2}-/.test(f) && f !== '00-总策略.md');
const a3bad = allNumbered.filter((f) => !mainLinks.has(f));
ok(a3bad.length === 0, 'A3 顶层全部 NN-*.md 文档都出现在总策略索引中', a3bad.join(', '));
const workItems = topLevel.filter((f) => /^1\d-/.test(f));
ok(workItems.length > 0, 'A3-2 至少存在一份工作项文档');

// ── A4 互链都指向存在的文档 ─────────────────────────────────
const a4bad = [];
for (const [f, s] of texts) {
  for (const t of linksOf(s)) {
    const key = resolveLink(t);
    if (relToAbs.has(key)) continue;
    // 归档件内部裸名不校验（正文一字不改，链接指向归档前结构）
    if (isArch(f) && !t.startsWith(ARCH + '/')) continue;
    a4bad.push(`${f} → ${t}`);
  }
}
ok(a4bad.length === 0, 'A4 全部互链都指向存在的文档', a4bad.slice(0, 6).join(' | '));

// ── A5 同一目录内编号前缀不重复（05-旧CLI手册 不参与：见源码 §RAW_PRESERVED） ──
const byDir = new Map();
for (const f of rels) {
  if (isRawPreserved(f)) continue;          // 旧体系文件名用单位数字编号，且原文不改
  const dir = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '.';
  const base = f.slice(f.lastIndexOf('/') + 1);
  const m = base.match(/^(\d{2})-/);
  if (!m) { bad.push({ name: `A5 文件名缺少两位编号前缀：${f}`, detail: '' }); continue; }
  if (!byDir.has(dir)) byDir.set(dir, new Map());
  const cnt = byDir.get(dir);
  cnt.set(m[1], (cnt.get(m[1]) || 0) + 1);
}
const dupPrefix = [];
for (const [dir, cnt] of byDir) {
  for (const [p, n] of cnt) if (n > 1) dupPrefix.push(`${dir}/${p} 出现 ${n} 次`);
}
ok(dupPrefix.length === 0, 'A5 同一目录内编号前缀不重复', dupPrefix.join(', '));

// ── 输出 ────────────────────────────────────────────────
for (const b of bad) {
  console.log('  ✗ ' + b.name + (b.detail ? `\n      ${b.detail}` : ''));
}
const archCount = rels.filter(isArch).length;
console.log(`\n文档 ${rels.length} 份（顶层 ${topLevel.length} / 归档 ${archCount}，工作项 ${workItems.length}）`);
console.log(`通过 ${pass} / 失败 ${bad.length}`);
process.exit(bad.length === 0 ? 0 : 1);
