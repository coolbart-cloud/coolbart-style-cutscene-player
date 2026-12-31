// P262-doc-reanchor.mjs · P19 插入（cut-player.html +7 行）后的活文档行号重锚
// 用法：node 判据/P262-doc-reanchor.mjs --dry   （只报告不写）
//       node 判据/P262-doc-reanchor.mjs --write （验证全过后才写）
// 纪律：
//   1. 逐条引用内容等价验证：OLD_html[N-1] === NEW_html[N+7-1]，不满足即拒改并报告。
//   2. 只处理 `cut-player.html:N` 与 `cut-player.html:N-M` 两种规范形态；异形报告不猜。
//   3. 跨插入点的区间（N<=2350<M）：起点不动、终点 +7，单独列出人工复核。
//   4. 只改 cut-player.html 的行号；其它文件（js/*.js 等）一律不碰。
//   5. 历史 dated 文档（memory 日志/05 变更日志/06 盘点报告/_verify 证据/备份）不在范围内。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASE = path.resolve(ROOT, '..');                       // 像素方块世界
const NEW_HTML = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8').split(/\r\n|\n|\r/);
const OLD_HTML = fs.readFileSync(path.resolve(BASE, '归档/备份-2026-10-20-P19景别UI/html/cut-player.html'), 'utf8').split(/\r\n|\n|\r/);
const SHIFT = 7, BOUNDARY = 2350;   // 插入在旧 2351 之前 ⇒ 旧行号 > 2350 的引用 +7

const SCOPE = [
  // 2026-10-27：`00-权威认知/02-CLI手册` 16 篇已整体移入 `封装相关事项/过期/05-旧CLI手册/`（原文一字未改）
  '封装相关事项/过期/05-旧CLI手册', '00-权威认知/03-规格书', '00-权威认知/04-程序文件卡', '00-权威认知/07-Node手册',
  '00-权威认知/00-索引与边界.md',
  '过期文档/01-汇流图-过程报告/多镜头汇流图-该修正什么.md', '多镜头汇流图-权威手册.md', '过期文档/01-汇流图-过程报告/多镜头汇流图-前后端影响.md',
  '.workbuddy/memory/MEMORY.md',
  '盒子剪辑台/镜头算法/02-数学方案/复合家族参数化106.md', '盒子剪辑台/镜头算法/02-数学方案/摇镜家族参数化106.md',
];
// 03-规格书 只重锚「活状态/策略」两类，dated 轮次报告不重锚（保留当时行号）
const LIVING_SPEC = new Set(['0-六方对比现状认知-第162轮.md', '13-组合机位F1F4-部署策略-第242轮.md']);

const DRY = process.argv.includes('--dry') || !process.argv.includes('--write');

let files = [];
for (const s of SCOPE) {
  const abs = path.join(BASE, s);
  let st; try { st = fs.statSync(abs); } catch (e) { console.log('  ! 不存在，跳过: ' + s); continue; }
  if (st.isDirectory()) {
    for (const f of fs.readdirSync(abs)) {
      if (!f.endsWith('.md')) continue;
      if (abs.endsWith('03-规格书') && !LIVING_SPEC.has(f)) continue;   // 只取活的两篇
      files.push(path.join(abs, f));
    }
  } else files.push(abs);
}

const RE = /cut-player\.html:(\d+)(?:-(\d+))?/g;
let stats = { files: 0, refsA: 0, refsB: 0, crossing: [], exotic: [], unverified: 0 };
const crossingList = [];

for (const f of files) {
  let content = fs.readFileSync(f, 'utf8');
  const matches = [...content.matchAll(RE)];
  if (!matches.length) continue;
  stats.files++;

  // 收集替换（从后往前 splice，避免索引失效）
  const ops = [];
  for (const m of matches) {
    const n = parseInt(m[1]), e = m[2] ? parseInt(m[2]) : null;
    const full = m[0];
    let newN = n, newE = e, kind = 'D';
    if (e == null) {
      if (n > BOUNDARY) { newN = n + SHIFT; kind = 'A'; stats.refsA++; }
    } else {
      if (n > BOUNDARY && e > BOUNDARY) { newN = n + SHIFT; newE = e + SHIFT; kind = 'B'; stats.refsB++; }
      else if (n <= BOUNDARY && e > BOUNDARY) { newE = e + SHIFT; kind = 'C'; crossingList.push(f + ' :: ' + full); }
      else if (e < n) { kind = 'X'; stats.exotic.push(f + ' :: ' + full + '（终点小于起点）'); continue; }
      else kind = 'D';
    }
    if (kind === 'D' || kind === 'X') continue;

    // 内容等价验证：旧引用 N 处的内容必须与新的 N+7 处一致
    if (n > BOUNDARY) {
      const oldLine = OLD_HTML[n - 1], newLine = NEW_HTML[n + SHIFT - 1];
      if (oldLine !== newLine) {
        stats.unverified++;
        stats.exotic.push(f + ' :: ' + full + '（内容不等价：\n  OLD=' + String(oldLine).trim().slice(0, 60) + '\n  NEW=' + String(newLine).trim().slice(0, 60) + '）');
        continue;   // 拒改
      }
    }
    if (newE != null && e > BOUNDARY) {
      const oldLine = OLD_HTML[e - 1], newLine = NEW_HTML[e + SHIFT - 1];
      if (oldLine !== newLine) {
        stats.unverified++;
        stats.exotic.push(f + ' :: ' + full + '（终点内容不等价）');
        continue;
      }
    }
    const replacement = newE == null ? `cut-player.html:${newN}` : `cut-player.html:${newN}-${newE}`;
    ops.push({ start: m.index, end: m.index + full.length, replacement });
  }

  // 异形检测：cut-player.html 后面跟了非规范形态（如全角冒号、顿号枚举第二个数）
  const exoticRe = /cut-player\.html(?:[：:]\s*[^\d\n]{0,3}|[：:]?\s*[、,，]\s*\d+)[^\s]{0,12}|cut-player\.html(?![:：]\d)/g;
  for (const m of content.matchAll(exoticRe)) {
    if (/^cut-player\.html[:：]\d/.test(m[0])) continue;
    stats.exotic.push(f + ' :: 异形「' + m[0].slice(0, 40) + '」');
  }

  if (!DRY && ops.length) {
    // 从后往前替换
    ops.sort((a, b) => b.start - a.start);
    let out = content;
    for (const op of ops) out = out.slice(0, op.start) + op.replacement + out.slice(op.end);
    fs.writeFileSync(f, out);
  }
  if (ops.length) console.log(`  ${DRY ? '[dry]' : '[写]'} ${path.relative(BASE, f)}：${ops.length} 处`);
}

console.log('');
console.log('=== 汇总 ===');
console.log(`涉及文件 ${stats.files} 个；单引用 +7 ${stats.refsA} 处；区间两端 +7 ${stats.refsB} 处`);
console.log(`跨插入点区间（起点不动终点+7，需人工复核）${crossingList.length} 处：`);
crossingList.forEach(x => console.log('    ' + x));
console.log(`未通过内容等价验证（拒改）${stats.unverified} 处；异形/异常 ${stats.exotic.length} 处：`);
stats.exotic.slice(0, 20).forEach(x => console.log('    ' + x));
if (stats.exotic.length > 20) console.log(`    …… 其余 ${stats.exotic.length - 20} 条见完整输出`);
console.log('');
if (stats.unverified > 0) { console.log('✗ 存在未验证项，按纪律拒写（--dry 模式安全）'); process.exitCode = 1; }
else console.log(DRY ? '✓ 全部通过内容等价验证；加 --write 执行' : '✓ 已写入');
