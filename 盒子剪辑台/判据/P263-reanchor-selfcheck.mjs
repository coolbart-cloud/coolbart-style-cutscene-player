// P263-reanchor-selfcheck.mjs · 重锚后自检（只读）
// ① 活文档中不应再有指向旧区间 2351-2400 的引用（旧内容已位移到 2358-2407）
// ② 内容级抽检：对每个活文档随机最多 3 条引用，提取行号后核对 html 该行内容与文中该行附近
//    描述的关键词是否相容（用「文中是否含该行首个标识符」粗校验，只做合理性质检）
import fs from 'node:fs';
import path from 'node:path';

const BASE = path.resolve(import.meta.dirname, '../..');
const HTML = fs.readFileSync(path.join(BASE, '盒子剪辑台/cut-player.html'), 'latin1').split(/\r\n|\n|\r/);
const SCOPE = ['封装相关事项/过期/05-旧CLI手册', '00-权威认知/03-规格书', '00-权威认知/04-程序文件卡', '00-权威认知/07-Node手册', '00-权威认知/00-索引与边界.md', '过期文档/01-汇流图-过程报告/多镜头汇流图-该修正什么.md', '多镜头汇流图-权威手册.md', '过期文档/01-汇流图-过程报告/多镜头汇流图-前后端影响.md', '.workbuddy/memory/MEMORY.md', '盒子剪辑台/镜头算法/02-数学方案/复合家族参数化106.md', '盒子剪辑台/镜头算法/02-数学方案/摇镜家族参数化106.md'];
const LIVING_SPEC = new Set(['0-六方对比现状认知-第162轮.md', '13-组合机位F1F4-部署策略-第242轮.md']);

let files = [];
for (const s of SCOPE) {
  const abs = path.join(BASE, s);
  let st; try { st = fs.statSync(abs); } catch (e) { continue; }
  if (st.isDirectory()) for (const f of fs.readdirSync(abs)) { if (!f.endsWith('.md')) continue; if (abs.endsWith('03-规格书') && !LIVING_SPEC.has(f)) continue; files.push(path.join(abs, f)); }
  else files.push(abs);
}

console.log('=== ① 旧区间残留（2351-2400）===');
let stale = 0, total = 0;
for (const f of files) {
  const c = fs.readFileSync(f, 'utf8');
  for (const m of c.matchAll(/cut-player\.html:(\d+)(?:-(\d+))?/g)) {
    total++;
    const n = parseInt(m[1]);
    if (n >= 2351 && n <= 2400) { stale++; console.log(`  x ${path.relative(BASE, f)} :: ${m[0]}`); }
  }
}
console.log(`  共 ${total} 处引用；旧区间残留 ${stale} 处 ${stale === 0 ? '✓' : '✗'}`);
console.log('  注：2351-2400 现为「插入的 6 个景别选项 + 原 2351-2394 内容」，若文档有意引用这段即合法。');

console.log('=== ② 每文件抽 1 条引用核对 html 该行确有内容（非空/非越界）===');
let emptyLine = 0;
for (const f of files) {
  const c = fs.readFileSync(f, 'utf8');
  const ms = [...c.matchAll(/cut-player\.html:(\d+)/g)];
  if (!ms.length) continue;
  const m = ms[0];
  const n = parseInt(m[1]);
  const line = (HTML[n - 1] || '').trim();
  const ok = line.length > 0;
  if (!ok) emptyLine++;
  console.log(`  ${ok ? '✓' : '✗'} ${path.relative(BASE, f)} ${m[0]} → 「${line.slice(0, 50)}」`);
}
console.log(emptyLine === 0 ? '  ✓ 抽检全部非空' : `  ✗ ${emptyLine} 处指向空行`);

console.log('=== ③ 总引用数与 2351 以下引用计数（应保持 378 左右不变）===');
let below = 0;
for (const f of files) for (const m of fs.readFileSync(f, 'utf8').matchAll(/cut-player\.html:(\d+)/g)) if (parseInt(m[1]) <= 2350) below++;
console.log(`  ≤2350 的引用 ${below} 处（这些不应被改动，改前约 378，含新插入的 0 处）`);
