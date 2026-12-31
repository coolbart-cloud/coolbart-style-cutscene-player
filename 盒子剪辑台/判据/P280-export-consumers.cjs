// 一次性审计（T2 导出残留盘查）——2026-10-21 第279轮。判定修好后即删。
// 上一版用 execSync+grep '\b' 统计判据侧，在 Git Bash 下恒返回 0（_flowSvg 实际有 3 个消费者却报 0），
// 结论因此不可信。本版改为在内存里统计，并打印每个符号的判据文件清单供人工抽样复核。
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const VER = __dirname;

const prod = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
const syms = [...new Set((prod.match(/window\._[A-Za-z0-9_]*\s*=/g) || []).map(s => s.replace(/^window\./, '').replace(/\s*=$/, '')))].sort();

// 判据侧语料：判据 顶层脚本（不含本审计脚本、不含 .P257-base.html 这类基线副本）
//   ★ 第282轮修正：**扫描范围就是判据本身**。原版只扫 判据/ 顶层 ⇒ 漏掉 镜头算法/ 下的 53 个 CDP 探针，
//   导致 `_miniPreviewDebug` 被误判成「零消费者」（真正消费者 probe-ui-5010.cjs:174 在镜头算法/03-原型验证/）。
//   凡「零消费者」结论，必须先声明扫描了哪些目录 —— 范围不全时该结论系统性偏高，会误删合法诊断出口。
//   排除：node_modules（体积）、归档（历史备份）、过期文档（证据归档，非消费者）。
const SKIP_DIRS = new Set(['node_modules', '归档', '过期文档', 'tmp_dwpose', 'dwpose_models', '.git', '._backup']);
const SCRIPT_RE = /\.(cjs|mjs|js|sh)$/;
function collectScripts(dir, out = []) {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (e.name.startsWith('.')) continue;                 // .P257-base.html / .bak 等基线副本
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) collectScripts(p, out); }
    else if (SCRIPT_RE.test(e.name)) out.push(p);
  }
  return out;
}
// ★ 第5轮：`05-实证` 已从扫描范围移除。该目录只有 PNG 截图，SCRIPT_RE 匹配不到任何脚本，
//   列在 VDIRS 里是「看起来扫了、实际零贡献」的假范围。语料数按 vcorpus.length 自证，不写死。
const VDIRS = ['判据', '镜头算法', 'studio', 'lib'];
const vcorpus = [];
for (const d of VDIRS) {
  const abs = path.join(ROOT, d);
  if (!fs.existsSync(abs)) continue;
  for (const p of collectScripts(abs)) {
    if (path.basename(p) === path.basename(__filename)) continue;   // 不含本审计脚本
    vcorpus.push({ f: path.relative(ROOT, p).replace(/\\/g, '/'), t: fs.readFileSync(p, 'utf8') });
  }
}

// 产品侧语料：cut-player.html 自身 + js/*
const pjs = fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js')).map(f => ({ f: 'js/' + f, t: fs.readFileSync(path.join(ROOT, 'js', f), 'utf8') }));

const rows = syms.map(s => {
  const esc = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const reG = new RegExp('\\b' + esc + '\\b', 'g');   // 计数必须带 g：上一版漏了 g，match() 只返首个 ⇒ 产品内引用恒算成 0
  const re = new RegExp('\\b' + esc + '\\b');
  const assignRe = new RegExp('window\\.' + esc + '\\s*=', 'g');
  const prodRefs = ((prod.match(reG) || []).length) - ((prod.match(assignRe) || []).length);
  const jsRefs = pjs.filter(x => re.test(x.t)).map(x => x.f);
  const vwho = vcorpus.filter(x => re.test(x.t)).map(x => x.f);
  return { s, prodRefs, jsRefs, vwho };
});

const pad = (s, n) => s + ' '.repeat(Math.max(0, n - s.length));
console.log(pad('符号', 30) + pad('产品内', 8) + pad('判据', 6) + '消费者');
for (const r of rows) console.log(pad(r.s, 30) + pad(String(r.prodRefs), 8) + pad(String(r.vwho.length), 6) + (r.vwho.join(',') || '—') + (r.jsRefs.length ? ' | js:' + r.jsRefs.join(',') : ''));

const dead = rows.filter(r => r.prodRefs === 0 && r.jsRefs.length === 0 && r.vwho.length === 0);
const onlyVerify = rows.filter(r => r.prodRefs === 0 && r.jsRefs.length === 0 && r.vwho.length > 0);
console.log('\n=== 汇总 ===');
console.log('扫描语料', vcorpus.length, '份（' + VDIRS.join(' / ') + ' 递归，排除 node_modules/归档/过期文档）');
console.log('总导出', rows.length);
console.log('仅判据消费（产品自身不读）', onlyVerify.length, ':', onlyVerify.map(r => r.s).join(' '));
console.log('完全无消费者', dead.length, ':', dead.map(r => r.s).join(' '));
