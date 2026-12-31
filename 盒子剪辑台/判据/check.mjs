#!/usr/bin/env node
/**
 * 判据/check.mjs — 判据层一致性检查
 *
 * 七条断言（任一红即退出 1）：
 *   C1 脚本 ↔ manifest 双向一致：磁盘上每个脚本都在 manifest 里；manifest 每条都有文件
 *   C2 基准：存在的必须被声明；声明 missing 的不许真的存在（否则声明过期）
 *   C3 本目录不得出现过程产物（*.out / *.log / *result*.json / *-mutate*.json / *.bak* / profile 目录）
 *   C3b 工作台根与回归目录不得重新长出过程目录（含 tmp_dwpose / tmp_rtmpose 这类下划线命名）
 *   C4 认知文档引用判据时必须写 id，且 id 必须真实存在
 *   C5 认知文档不得引用 .out（过程产物）或已删除的校验器文件名
 *   C6 功能链（manifest.chain）：段 id/status 合法、criteria 真实、probe 命中数相符、
 *      ok 必须有判据且不得已知红、broken 必须有 probe、unverified 必须写 reason、
 *      remediation 锚点必须在文档里真实存在、requires:python 的判据不许成孤岛、
 *      envCheck 声明的 Python 模块必须真的可导入（标 ok 却导不进 = 红）
 *
 * 用法：node 判据/check.mjs [--quiet]
 */
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');
const SITE = path.resolve(ROOT, '..');
const quiet = process.argv.includes('--quiet');

let red = 0, blue = 0, gap = 0;
const ok = (m) => { blue++; if (!quiet) console.log('  ✓ ' + m); };
const bad = (m) => { red++; console.log('  ✗ ' + m); };
const miss = (m) => { gap++; console.log('  △ ' + m); };
const head = (m) => { if (!quiet) console.log('\n' + m); };

const M = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));
const ids = new Set(M.judgments.map(j => j.id));
const files = new Set(M.judgments.map(j => j.file));

/**
 * 姿态解释器解析 —— 与 server.mjs 的 resolvePosePython() 逐条一致。
 * 两边必须同源：否则 check 验的解释器和 server 实际用的解释器可以不是同一个，
 * 「标 ok 就必须导得进」这条断言会变成各说各话。
 */
function posePythonBin() {
  if (process.env.POSEPYTHON) return process.env.POSEPYTHON;
  try {
    const cfg = path.join(ROOT, 'posepython.txt');
    if (fs.existsSync(cfg)) {
      const line = fs.readFileSync(cfg, 'utf8').split(/\r?\n/)
        .map(s => s.trim()).find(s => s && !s.startsWith('#'));
      if (line) return line;
    }
  } catch { /* 读不到就回落 */ }
  return 'python';
}

// ── C1 ────────────────────────────────────────────────
head('C1 脚本 ↔ manifest 双向一致');
const onDisk = fs.readdirSync(DIR, { withFileTypes: true })
  .filter(e => e.isFile() && /\.(mjs|cjs|sh|py|ps1)$/.test(e.name)).map(e => e.name)
  .filter(f => !['check.mjs', 'run.mjs'].includes(f));
for (const f of onDisk) { if (!files.has(f)) bad(`磁盘有脚本但 manifest 无登记：${f}`); }
for (const f of files) { if (!fs.existsSync(path.join(DIR, f))) bad(`manifest 登记但磁盘缺文件：${f}`); }
if (red === 0) ok(`${onDisk.length} 个脚本全部登记且存在`);
// ── C1b（第67轮）：manifest id 唯一键。上面的 ids 是 Set，重复 id 会被静默去重 ——
//    P-combo-overlap-duration 曾重复登记两整条而全绿。按数组计数断言，Set 不许替代。
{
  const dup = [...M.judgments.map(j => j.id)].reduce((m, id) => (m[id] = (m[id] || 0) + 1, m), {});
  const dups = Object.entries(dup).filter(([, n]) => n > 1);
  if (dups.length) dups.forEach(([id, n]) => bad(`manifest id 重复登记 ${n} 条：${id}`));
  else ok(`manifest ${M.judgments.length} 条 id 全部唯一`);
}

// ── C2 ────────────────────────────────────────────────
head('C2 基准');
for (const b of M.baselines) {
  const p = path.join(DIR, '基准', b.file);
  const has = fs.existsSync(p);
  if (b.missing && has) bad(`基准 ${b.file} 声明为缺失，但文件存在（声明过期，请改 missing:false）`);
  else if (!b.missing && !has) bad(`基准 ${b.file} 声明存在，但文件不在`);
  else if (b.missing) miss(`基准 ${b.file} 缺失（已声明的缺口，不补造）：${b.note}`);
  else ok(`基准 ${b.file}${b.reproducible ? '（可重算：' + b.generator + '）' : '（冻结）'}`);
}
for (const f of fs.readdirSync(path.join(DIR, '基准'))) {
  if (!M.baselines.some(b => b.file === f)) bad(`基准目录有未声明的文件：${f}`);
}

// ── C3 ────────────────────────────────────────────────
head('C3 本目录不得有过程产物');
const junk = [];
for (const e of fs.readdirSync(DIR, { withFileTypes: true })) {
  if (e.isDirectory()) { if (e.name !== '基准') junk.push(e.name + '/'); continue; }
  if (/\.(out|log)$/.test(e.name) || /\.bak|_backup_|~$/.test(e.name)
      || /result.*\.json$/i.test(e.name) || /[-_]mutate.*\.json$/i.test(e.name)
      || /^(r\d+ok|pristine)$/.test(e.name)) junk.push(e.name);
}
if (junk.length) bad(`发现 ${junk.length} 项过程产物：${junk.slice(0, 8).join(', ')}`);
else ok('无 .out / .log / 备份 / 结果 json');

// ── C3b 工作台根与回归目录不得重新长出过程目录 ─────────────
// 背景（第4轮实测）：`verify-fixed-rig144` 曾把 Edge profile 写到 `./._verify/edge-r144`，
// 跑一次 F01 就在仓库里重建 367 个文件的过程目录。只扫 `判据/` 抓不到。
head('C3b 根目录与回归目录不得重新长出过程目录');
const stray = [];
for (const e of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (!e.isDirectory()) continue;
  if (e.name === '._verify' || e.name === '归档' || e.name === 'logs'
      || /^edge-/.test(e.name) || /^tmp[-_]/.test(e.name)) stray.push(e.name + '/');
}
const proto = path.join(ROOT, '镜头算法', '03-原型验证');
if (fs.existsSync(proto)) {
  for (const e of fs.readdirSync(proto, { withFileTypes: true })) {
    if (e.isDirectory() && /^edge-/.test(e.name)) stray.push('镜头算法/03-原型验证/' + e.name + '/');
  }
}
if (stray.length) bad(`工作台根出现了 ${stray.length} 个过程目录：${stray.slice(0, 6).join(', ')}（应写到系统临时目录）`);
else ok('无 ._verify / 归档 / edge-* / tmp[-_]* 过程目录');

// ── C4 / C5 文档侧 ─────────────────────────────────────
// 【迁移适配】原实现无条件 walk(SITE/00-权威认知)，在 TailorRig 工作区里该目录不在站点根
//   （认知文档留在源项目 D:\workbuddy\方块世界\），readdirSync 直接 ENOENT 崩掉整个 check，
//   连 C1~C3 已通过的结论都拿不到。改为「缺目录 ⇒ 降级为 gap 并说明」，不崩、不静默通过：
//   崩了会让人以为判据体系坏了；静默通过会让人以为文档一致性验过了 —— 两者都比 gap 糟。
const DOCS = [];
const COGN_ROOT = path.join(SITE, '00-权威认知');
const HAS_COGN = fs.existsSync(COGN_ROOT);
if (HAS_COGN) {
  (function walk(d, depth = 0) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < 2) walk(p, depth + 1); }
      else if (e.name.endsWith('.md')) DOCS.push(p);
    }
  })(COGN_ROOT);
} else {
  // 降级：只扫工作台根**顶层** md（不递归，避免把 js/ 下的碎片文档当成认知文档误报）
  head('C4/C5 文档侧（降级）');
  miss('站点根没有 00-权威认知/ ⇒ C4/C5 只扫工作台根顶层 md；认知文档一致性未验证，补齐迁移后自动恢复全量扫描');
  for (const e of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (e.isFile() && e.name.endsWith('.md')) DOCS.push(path.join(ROOT, e.name));
  }
}
for (const f of ['多镜头汇流图-权威手册.md', 'README.md']) {
  const p = path.join(SITE, f);
  if (fs.existsSync(p)) DOCS.push(p);
}

head('C4 文档引用判据的 id 必须存在');
const cited = new Map();
const archived = new Map();
for (const doc of DOCS) {
  const t = fs.readFileSync(doc, 'utf8');
  for (const m of t.matchAll(/判据\/([A-Za-z][A-Za-z0-9_\-]*)(?:\.[A-Za-z]+)?/g)) {
    // 判据目录自身的文件（manifest.json / README.md / run.mjs / check.mjs / gen-index.mjs）不是判据 id
    if (['manifest', 'README', 'run', 'check', 'gen-index', '基准'].includes(m[1])) continue;
    if (!cited.has(m[1])) cited.set(m[1], new Set());
    cited.get(m[1]).add(path.relative(SITE, doc));
  }
  for (const m of t.matchAll(/已归档\/([A-Za-z][A-Za-z0-9_\-]*)/g)) {
    if (!archived.has(m[1])) archived.set(m[1], new Set());
    archived.get(m[1]).add(path.relative(SITE, doc));
  }
}
for (const [id, docs] of cited) {
  if (!ids.has(id)) bad(`文档引用了不存在的判据 id：${id}  ← ${[...docs].slice(0, 2).join(' / ')}`);
}
for (const [id, docs] of archived) {
  if (ids.has(id)) bad(`已归档/${id} 与在册判据同名（自相矛盾）  ← ${[...docs].slice(0, 2).join(' / ')}`);
}
const ghost = [...cited.keys()].filter(i => !ids.has(i));
if (!ghost.length) ok(`${cited.size} 个被引用的判据 id 全部存在`);
ok(`另有 ${archived.size} 个「已归档/」显式声明（不拦，但必须带前缀，不许伪装成在册）`);

head('C5 文档不得引用 .out');
let outHits = 0;
for (const doc of DOCS) {
  const t = fs.readFileSync(doc, 'utf8');
  const n = (t.match(/[A-Za-z0-9_.\-]+\.out\b/g) || []).length;
  if (n) { outHits += n; bad(`${path.relative(SITE, doc)} 引用 .out ${n} 处`); }
}
if (!outHits) ok('无 .out 引用');

// ── C6 功能链（manifest.chain）──────────────────────────
// 为什么要有这一段：链段的「状态」如果只写在人读文档里，它一定会烂。
// 这里把每条声明都变成可执行断言 —— 特别是 probe（文件 + 正则 + 命中次数）：
// 改了 server.mjs / cut-player.html 之后，命中数一变就红，逼你面对「链路声明要不要同步」。
// 不用行号，因为行号必漂（server.mjs 3600+ 行、cut-player.html 12000+ 行）。
head('C6 功能链（manifest.chain）');
const CH = (M.chain && Array.isArray(M.chain.segments)) ? M.chain.segments : [];
if (!CH.length) bad('manifest 缺 chain.segments（功能链没有唯一机读权威）');
const STATUS = new Set(['ok', 'broken', 'unverified']);
const seenSeg = new Set();
const byId = new Map(M.judgments.map(j => [j.id, j]));
for (const s of CH) {
  const tag = `C6[${s.id || '?'}]`;
  // C6-1 id 唯一 + status 合法
  if (!s.id || seenSeg.has(s.id)) bad(`${tag} id 缺失或重复`);
  seenSeg.add(s.id);
  if (!STATUS.has(s.status)) bad(`${tag} status 非法：${s.status}（只允许 ok / broken / unverified）`);
  // C6-2 criteria 必须真实存在
  for (const c of s.criteria || []) {
    if (!byId.has(c)) bad(`${tag} criteria 引用不存在的判据：${c}`);
  }
  // C6-3 probe：文件存在、正则命中次数相符；broken 必须有 probe
  const probes = s.probe || [];
  if (s.status === 'broken' && !probes.length) bad(`${tag} 标 broken 却无 probe（断在哪一层必须可证）`);
  for (const p of probes) {
    const fp = path.join(ROOT, p.file);
    if (!fs.existsSync(fp)) { bad(`${tag} probe 文件不存在：${p.file}`); continue; }
    if (!p.regex) continue;
    const t = fs.readFileSync(fp, 'utf8');
    const n = (t.match(new RegExp(p.regex, 'g')) || []).length;
    if (n !== p.count) bad(`${tag} probe 漂移：${p.file} 中 /${p.regex}/ 命中 ${n} 次，声明 ${p.count} 次`);
  }
  // C6-4 ok 必须有判据守，且不得是已知红
  if (s.status === 'ok') {
    if (!(s.criteria || []).length) bad(`${tag} 标 ok 但没有任何判据守它（ok 必须是「有断言且绿」）`);
    for (const c of s.criteria || []) if (byId.get(c)?.knownRed) bad(`${tag} 标 ok，但判据 ${c} 是已知红`);
  }
  // C6-5 unverified 必须写 reason —— 诚实标注不拦，但空着就是含糊
  if (s.status === 'unverified' && !s.reason) bad(`${tag} 标 unverified 必须写 reason（未验证的原因）`);
  // C6-6 remediation 必须指向真实文档，且锚点标题真的存在
  if (s.remediation) {
    const rp = path.resolve(DIR, s.remediation.file);
    // 【迁移适配】区分两种"找不到"，语义完全不同：
    //   父目录在、文件不在 ⇒ bad（文档被删或改了名，remediation 真的失效，链段没救）。
    //   父目录都不在     ⇒ gap（整个文档目录没随迁，属工作区迁移未完成，不是链段本身坏了）。
    //   不区分会把「迁移没做完」误报成「链路断裂」，让真正的红被淹没。
    if (!fs.existsSync(rp)) {
      if (!fs.existsSync(path.dirname(rp))) {
        miss(`${tag} remediation 目录未随迁：${s.remediation.file}（父目录 ${path.dirname(rp)} 不存在）`);
      } else {
        bad(`${tag} remediation 指向的文档不存在：${s.remediation.file}`);
      }
    } else if (s.remediation.anchor) {
      const hit = fs.readFileSync(rp, 'utf8').split(/\r?\n/)
        .some(l => l.trimStart().startsWith(s.remediation.anchor));
      if (!hit) bad(`${tag} remediation 锚点「${s.remediation.anchor}」在 ${path.basename(rp)} 里找不到（章节被删或改号）`);
    }
  }
  // C6-8 环境探测：标 ok 的段，其声明的外部依赖必须真的可导入
  //   为什么必须有这一条：C6-4 只查「有没有判据」，查不出「判据现在是红的」。
  //   实测（第5轮变异2）：把 L2 从 broken 手改成 ok，C6-4 不响 —— 因为 P-dwpose-e2e 确实存在、也确实不是 knownRed。
  //   于是「跑都没跑就销案」畅通无阻。这里改成去问解释器本人，不问声明。
  //   解释器解析规则与 server.mjs 的 resolvePosePython() 逐条一致：
  //   POSEPYTHON > 盒子剪辑台/posepython.txt 第一条非注释行 > 'python'。
  //   两边必须同源，否则 check 验的解释器和 server 用的解释器可以不是同一个，这条断言就失去意义。
  // C6-9 浏览器探测：标 ok 且依赖浏览器运行时的段，Edge 可执行文件必须真的存在
  //   为什么加这一条：T1 的 ok 现在由 P-text-entry-dom 支撑，那条判据只有真浏览器能跑。
  //   pythonModules 分支守的是「解释器能导入模块」，这一条守的是「浏览器在场」。
  //   两者同构：都是去问运行时本人，不问声明。
  //   5010 的可达性**不**在这里探 —— check 保持离线。判据自己 require，服务没起就退出码 2。
  if (s.envCheck && s.envCheck.browserExecutable) {
    const cands = [process.env.EDGE_PATH,
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].filter(Boolean);
    const hitEdge = cands.find((c) => fs.existsSync(c));
    if (s.status === 'ok' && !hitEdge) {
      bad(`${tag} 标 ok，但环境探测失败：找不到 Edge 可执行文件（改回 broken，或设 EDGE_PATH）`);
    } else if (s.status === 'broken' && !hitEdge) {
      ok(`${tag} 环境探测如实复现断开：找不到 Edge 可执行文件`);
    } else if (s.status === 'ok' && hitEdge) {
      ok(`${tag} 浏览器探测通过：${hitEdge}`);
    }
  }
  if (s.envCheck && s.envCheck.pythonModules) {
    const py = posePythonBin();
    const miss2 = [];
    for (const mod of s.envCheck.pythonModules) {
      try {
        cp.execFileSync(py, ['-c', `import ${mod}`], { timeout: 30000, stdio: 'pipe' });
      } catch { miss2.push(mod); }
    }
    if (s.status === 'ok' && miss2.length) {
      bad(`${tag} 标 ok，但环境探测失败：「${py}」导不进 ${miss2.join(' / ')}（改回 broken，或先按 requirements.txt 装好）`);
    } else if (s.status === 'broken' && miss2.length) {
      ok(`${tag} 环境探测如实复现断开：缺 ${miss2.join(' / ')}`);
    } else if (s.status === 'ok' && !miss2.length) {
      ok(`${tag} 环境探测通过：「${py}」可导入 ${s.envCheck.pythonModules.join(' / ')}`);
    }
  }
}
// C6-7 反向：需要 python 的判据必须被某个链段引用，不许成孤岛
for (const j of M.judgments) {
  if ((j.requires || []).includes('python') && !CH.some(s => (s.criteria || []).includes(j.id)))
    bad(`C6[${j.id}] 需要 python，却没有被任何链段 criteria 引用（孤岛判据：坏了不影响任何段的结论）`);
}
if (CH.length) {
  const cnt = { ok: 0, broken: 0, unverified: 0 };
  for (const s of CH) cnt[s.status]++;
  ok(`chain ${CH.length} 段：ok ${cnt.ok} / broken ${cnt.broken} / unverified ${cnt.unverified}`);
}

// ── C7 判据不得以行号为判别对象（rule 8）──────────────────
// 为什么要有这一条：行号会漂。判据若问「第 N 行是不是这段代码」，它守的是位置
// 不是内容 —— 合法重构（插一行注释）即红；语义改写若留在原行反而绿。
// 误报与漏报同时存在。第7轮审计实测 5 个实例（Q163 13 处 / P274 / P247 / Q162 / Q161）。
// 四种禁用形态：
//   A ['file.js', 123, ...]  文件+行号元组
//   B xxxSrc[N] / lines[N] / src[N]  源码数组数字下标当锚点（N ≥ 10）
//   C === 1234 或 1234 ===  与行号常量比较（≥4 位）
//   D offset: N  命中行 + 偏移推目标行
head('C7 判据不得以行号为判别对象（rule 8）');
{
  const judgFiles = fs.readdirSync(DIR)
    .filter(f => /\.(mjs|cjs)$/.test(f) && !['check.mjs', 'run.mjs'].includes(f));
  const FORMS = [
    ['A 行号元组', /\[\s*['"][^'"]+\.(?:js|mjs|cjs|html|md)['"]\s*,\s*\d+/g],
    ['B 数组下标锚点', /\b\w+Src\[\d{2,}\]|\blines\[\d{2,}\]|\bsrc\[\d{2,}\]/g],
    ['C 行号常量比较', /===\s*\d{4,}|\b\d{4,}\s*===/g],
    ['D 行号偏移', /\boffset\s*:\s*\d+\s*[,}]/g],
  ];
  let c7hit = 0;
  for (const f of judgFiles) {
    const t = fs.readFileSync(path.join(DIR, f), 'utf8');
    const lines = t.split(/\r?\n/);
    for (const [label, re] of FORMS) {
      // 只扫代码行。注释里提到「原断言 `行数 === 2380` 已删」是在说明教训，
      // 不是判别对象 —— 与 L5 的 probe 陷阱同构（命中注释 = 零鉴别力）。
      let n = 0;
      for (const l of lines) {
        const s = l.trim();
        if (s.startsWith('//') || s.startsWith('*') || s.startsWith('/*')) continue;
        n += (l.match(re) || []).length;
      }
      if (n > 0) { c7hit += n; bad(`C7 ${f} 命中 ${label}：${n} 处（判别对象不得是行号，改用 符号+内容集合）`); }
    }
  }
  if (!c7hit) ok(`${judgFiles.length} 个判据源码无行号判别形态`);
}

// ── C8 清单单一真源（rule 9）──────────────────────────
// 同一份清单在两处以上出现 ⇒ 新增一个条目时，副本不会同步，判据静默漏测。
// 第7轮审计实测：拒绝表 10 键三份副本（其中一份缩成 5 键）、30 字段清单两份、
// 产品文件清单三份且互不相同、Edge 路径 28 份。
// 抓的是「多元素字符串数组（≥3 项）」在 ≥2 个文件出现。
// 口径：判据层内部重复 + 判据层↔产品层重复。产品层内部重复不归判据管。
head('C8 清单单一真源（rule 9）');
{
  const targets = [];
  for (const e of fs.readdirSync(DIR, { withFileTypes: true })) {
    if (e.isFile() && /\.(mjs|cjs)$/.test(e.name) && !['check.mjs', 'run.mjs'].includes(e.name))
      targets.push(path.join(DIR, e.name));
  }
  const jsDir = path.join(ROOT, 'js');
  if (fs.existsSync(jsDir)) {
    for (const e of fs.readdirSync(jsDir, { withFileTypes: true })) {
      if (e.isFile() && /\.js$/.test(e.name)) targets.push(path.join(jsDir, e.name));
    }
    for (const sub of ['converters', 'pose-algorithm']) {
      const d = path.join(jsDir, sub);
      if (fs.existsSync(d)) {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (e.isFile() && /\.js$/.test(e.name)) targets.push(path.join(d, e.name));
        }
      }
    }
  }
  const guard = path.join(ROOT, 'js', 'cam-param-guard.js');
  if (fs.existsSync(guard)) targets.push(guard);

  const ARR = /\[\s*['"][^'"]+['"]\s*(?:,\s*['"][^'"]+['"]\s*){2,}\]/gs;
  const map = new Map();
  for (const fp of targets) {
    let t;
    try { t = fs.readFileSync(fp, 'utf8'); } catch { continue; }
    const rel = path.relative(ROOT, fp).replace(/\\/g, '/');
    let m;
    const lines = t.split(/\r?\n/);
    while ((m = ARR.exec(t))) {
      const items = [...m[0].matchAll(/['"]([^'"]+)['"]/g)].map(x => x[1]);
      const key = items.slice().sort().join('|');
      if (key.length < 12 || items.length < 3) continue;
      // 排除 Node 运行时 API 的 stdio 描述符（['ignore','pipe','pipe'] 等）。
      // 它是语言层约定不是项目清单，两处 spawn 各写一份不构成漂移面。
      const STDIO_TOKENS = new Set(['ignore', 'pipe', 'inherit', 'ipc']);
      if (items.every(i => STDIO_TOKENS.has(i))) continue;
      // 形态区分（第7轮）：`导出值 === ['...']` 是基线断言 —— 字面量在这里的身份是
      // 「预期基准」，产品导出漂移时它就该红。这不是清单副本，是 rule 3 允许的冻结基线。
      // 真副本是「用字面量驱动行为」的那些（遍历、判断、传参）。
      const lineStart = t.slice(0, m.index).split(/\r?\n/).length;
      const line = lines[lineStart - 1] || '';
      if (/===|!==/.test(line)) continue;
      if (!map.has(key)) map.set(key, new Set());
      map.get(key).add(rel);
    }
  }
  let c8hit = 0;
  for (const [key, fs2] of map) {
    if (fs2.size < 2) continue;
    // 口径：只抓「判据层参与」的重复。产品层内部重复（js/ ↔ js/）不归判据管 ——
    // 例：shot-lexicon.js 与 shot-tag-system.js 共享同义词表是设计，不是缺陷。
    const inJudge = [...fs2].some(f => f.replace(/\\/g, '/').includes('判据/'));
    if (!inJudge) continue;
    c8hit++;
    const items = key.split('|');
    const sample = items.slice(0, 6).join(', ') + (items.length > 6 ? '…' : '');
    bad(`C8 清单重复（${items.length} 项 × ${fs2.size} 文件）：「${sample}」→ ${[...fs2].join(' , ')}`);
  }
  if (!c8hit) ok(`${targets.length} 个文件无跨文件重复清单`);
}

// ── C9 driver 判据必须声明状态且引用文件齐全（rule 11）──────
// 为什么要有这一条：F13-acceptance 的 PRISTINE_MD5 与当前文件不符，每次运行都在
// 第 56 行 exit 2，整条验收永不执行；它引用的 4 个脚本全部不存在。manifest 仍把它
// 登记为可用 ⇒ 坏判据给假信号。不许「登记了但从不执行」。
head('C9 driver 判据必须声明状态且引用文件齐全（rule 11）');
{
  let c9hit = 0;
  for (const j of M.judgments) {
    if (j.sideEffect !== 'driver') continue;
    const tag = `C9[${j.id}]`;
    if (!j.status || !['available', 'broken'].includes(j.status)) {
      c9hit++;
      bad(`${tag} driver 判据未声明 status（只允许 available / broken）`);
    } else if (j.status === 'broken' && !(j.missing && j.missing.length)) {
      c9hit++;
      bad(`${tag} 标 broken 但未写 missing 列明缺什么`);
    }
    // 扫描脚本源码里引用的判据文件名（xxx.cjs / xxx.mjs / xxx.sh），逐一确认存在
    const fp = path.join(DIR, j.file);
    if (!fs.existsSync(fp)) { c9hit++; bad(`${tag} 判据文件不存在：${j.file}`); continue; }
    const t = fs.readFileSync(fp, 'utf8');
    const refs = new Set();
    const re = /([\w.\-]+\.(?:cjs|mjs|sh))/g;
    let m2;
    while ((m2 = re.exec(t))) refs.add(m2[1]);
    for (const r of refs) {
      if (r === j.file || r === 'check.mjs' || r === 'run.mjs') continue;
      if (r.includes('node_modules')) continue;
      const existsHere = fs.existsSync(path.join(DIR, r));
      const existsLib = fs.existsSync(path.join(ROOT, r)) || fs.existsSync(path.join(ROOT, 'lib', r));
      const existsUp = fs.existsSync(path.join(SITE, r));
      if (existsHere || existsLib || existsUp) continue;
      // 已在 missing 里显式声明的缺失 ⇒ 缺口（诚实标注不拦）。没声明的才是红。
      if (Array.isArray(j.missing) && j.missing.includes(r)) {
        miss(`${tag} 已声明缺失：${r}`);
      } else {
        c9hit++;
        bad(`${tag} 引用脚本不存在：${r}（未在 missing 里声明）`);
      }
    }
  }
  if (!c9hit) ok('driver 判据全部声明 status 且引用文件齐全');
}

// ── C10 标 ok 的段，produces 字段必须被 criteria 判据读过（rule 10）──
// 为什么要有这一条：L2 的 produces 写了 camera_pose_pnp，而 P-dwpose-e2e 全文
// 从不读这个字段。下游哪天不再返回它，判据仍 7/0 绿，L3 静默拿到 {}。
// 声明式连接冒充验证式连接 —— 上游说「我产出 X」，下游说「我消费 X」，中间零断言。
head('C10 标 ok 的段，produces 字段必须被 criteria 判据读过（rule 10）');
{
  let c10hit = 0;
  for (const s of CH) {
    if (s.status !== 'ok') continue;
    const tag = `C10[${s.id}]`;
    const produces = String(s.produces || '');
    // 提取标识符形态的字段名：英数下划线，长度 ≥4，排除纯中文与常见虚词
    const words = [...produces.matchAll(/\b([A-Za-z_][A-Za-z0-9_]{3,})\b/g)].map(x => x[1])
      // 排除提取伪影：camera_* 这类通配写法会被切成 camera_，尾下划线不是字段名
      .filter(w => !w.endsWith('_'));
    const stop = new Set(['true', 'false', 'null', 'undefined', 'text', 'play', 'type', 'mode',
      'with', 'from', 'that', 'this', 'data', 'json', 'html', 'node', 'file', 'name', 'code',
      'HTTP', 'POST', 'GET', 'macro', 'joints', 'dur', 'camera', 'shot', 'pose', 'ok', 'error']);
    const fields = [...new Set(words.filter(w => !stop.has(w)))];
    if (!fields.length) continue;
    const srcs = (s.criteria || []).map(c => {
      const j = byId.get(c);
      if (!j) return '';
      let acc = '';
      try { acc += fs.readFileSync(path.join(DIR, j.file), 'utf8'); } catch { /* 缺文件由 C1 抓 */ }
      // driver 判据本体只是 shell 循环，真正的断言在它跑的目录里。
      // 不展开就等于拿「循环脚本没写字段名」误判成「断言没读字段」。
      if (j.sideEffect === 'driver') {
        const body = path.join(ROOT, '镜头算法', '03-原型验证');
        if (fs.existsSync(body)) {
          for (const e of fs.readdirSync(body)) {
            if (!/\.mjs$/.test(e.name)) continue;
            try { acc += fs.readFileSync(path.join(body, e.name), 'utf8'); } catch { /* 跳过 */ }
          }
        }
      }
      return acc;
    }).join('\n');
    if (!srcs.length) continue;
    const unread = fields.filter(w => !srcs.includes(w));
    if (unread.length) {
      c10hit++;
      bad(`${tag} produces 声明了 ${unread.join(' / ')}，但 criteria 判据源码从未读过这些字段（声明式连接）`);
    }
  }
  if (!c10hit) ok('标 ok 的段，produces 字段全部被 criteria 判据读过');
}

console.log(`\n${red ? '✗' : '✓'} check：${blue} 绿 / ${red} 红 / ${gap} 缺口`);
if (gap) console.log('  缺口 = 已声明但客观缺失，不算「通过」，也不算「不一致」。只有红才拦。');
process.exit(red ? 1 : 0);
