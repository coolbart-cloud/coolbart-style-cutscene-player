// P264-reanchor-proof.mjs · 重锚正确性的判定性验证（只读）
// 证明：对每个活文档，备份版引用多重集 M_old 与当前版 M_new 满足
//   M_new = { n+7 if n>2350 else n : n in M_old }   （严格多重集相等，含区间端点与单引用）
// 任何一条不满足即报错 ⇒ 重锚有漏改或错改。
import fs from 'node:fs';
import path from 'node:path';

const BASE = path.resolve(import.meta.dirname, '../..');
const BK = path.join(BASE, '归档/备份-2026-10-20-P19景别UI/docs');
const SCOPE = ['02-CLI手册', '03-规格书', '04-程序文件卡', '07-Node手册'];

function collect(dir) {
  const out = new Map();
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.md')) continue;
    const c = fs.readFileSync(path.join(dir, f), 'utf8');
    const nums = [...c.matchAll(/cut-player\.html:(\d+)(?:-(\d+))?/g)].flatMap(m => [parseInt(m[1]), m[2] ? parseInt(m[2]) : null]).filter(x => x != null);
    out.set(f, nums);
  }
  return out;
}

// 顶层两个目录的一对一映射
// ★ 2026-10-27：`00-权威认知/02-CLI手册` 16 篇已整体移入 `封装相关事项/过期/05-旧CLI手册/`。
//   此处跟着改指，否则 collect() 读不到目录 ⇒ 静默返回空 Map ⇒ 下面的断言在「零样本」上恒真。
const PAIRS = [
  [path.join(BASE, '封装相关事项/过期/05-旧CLI手册'), path.join(BK, '02-CLI手册')],
  [path.join(BASE, '00-权威认知/04-程序文件卡'), path.join(BK, '04-程序文件卡')],
  [path.join(BASE, '00-权威认知/07-Node手册'), path.join(BK, '07-Node手册')],
];
let allOk = true, totalChecked = 0;

for (const [cur, old] of PAIRS) {
  const A = collect(old), B = collect(cur);
  for (const [f, nums] of A) {
    const expect = nums.map(n => n > 2350 ? n + 7 : n).sort((a, b) => a - b);
    const actual = (B.get(f) || []).slice().sort((a, b) => a - b);
    totalChecked += expect.length;
    const ok = expect.length === actual.length && expect.every((v, i) => v === actual[i]);
    if (!ok) {
      allOk = false;
      console.log(`✗ ${f}：期望 ${expect.length} 个数，实际 ${actual.length} 个`);
      const miss = expect.filter(v => !actual.includes(v));
      const extra = actual.filter(v => !expect.includes(v));
      if (miss.length) console.log(`   缺（未改或改错）: ${miss.slice(0, 20).join(',')}`);
      if (extra.length) console.log(`   多（错改）: ${extra.slice(0, 20).join(',')}`);
    }
  }
}

// 03-规格书 只比活的两篇
for (const f of ['0-六方对比现状认知-第162轮.md', '13-组合机位F1F4-部署策略-第242轮.md']) {
  const op = path.join(BK, '03-规格书', f), np = path.join(BASE, '00-权威认知/03-规格书', f);
  if (!fs.existsSync(op)) { console.log('  ! 备份缺 ' + f); continue; }
  const nums = [...fs.readFileSync(op, 'utf8').matchAll(/cut-player\.html:(\d+)(?:-(\d+))?/g)].flatMap(m => [parseInt(m[1]), m[2] ? parseInt(m[2]) : null]).filter(x => x != null);
  const expect = nums.map(n => n > 2350 ? n + 7 : n).sort((a, b) => a - b);
  const actual = [...fs.readFileSync(np, 'utf8').matchAll(/cut-player\.html:(\d+)(?:-(\d+))?/g)].flatMap(m => [parseInt(m[1]), m[2] ? parseInt(m[2]) : null]).filter(x => x != null).sort((a, b) => a - b);
  totalChecked += expect.length;
  const ok = expect.length === actual.length && expect.every((v, i) => v === actual[i]);
  if (!ok) { allOk = false; console.log(`✗ 03-规格书/${f}：期望 ${expect.length}，实际 ${actual.length}`); }
}

// 顶层单文件
const TOP = [['该修正什么', '过期文档/01-汇流图-过程报告/多镜头汇流图-该修正什么.md'], ['权威手册', '多镜头汇流图-权威手册.md'], ['前后端影响', '过期文档/01-汇流图-过程报告/多镜头汇流图-前后端影响.md']];
for (const [, f] of TOP) {
  const op = path.join(BK, f), np = path.join(BASE, f);
  if (!fs.existsSync(op)) continue;
  const nums = [...fs.readFileSync(op, 'utf8').matchAll(/cut-player\.html:(\d+)(?:-(\d+))?/g)].flatMap(m => [parseInt(m[1]), m[2] ? parseInt(m[2]) : null]).filter(x => x != null);
  const expect = nums.map(n => n > 2350 ? n + 7 : n).sort((a, b) => a - b);
  const actual = [...fs.readFileSync(np, 'utf8').matchAll(/cut-player\.html:(\d+)(?:-(\d+))?/g)].flatMap(m => [parseInt(m[1]), m[2] ? parseInt(m[2]) : null]).filter(x => x != null).sort((a, b) => a - b);
  totalChecked += expect.length;
  const ok = expect.length === actual.length && expect.every((v, i) => v === actual[i]);
  if (!ok) { allOk = false; console.log(`✗ ${f}：期望 ${expect.length}，实际 ${actual.length}`); }
}

// 数学方案两篇 + MEMORY.md + 0-索引
const EXTRA = [['盒子剪辑台/镜头算法/02-数学方案/复合家族参数化106.md'], ['盒子剪辑台/镜头算法/02-数学方案/摇镜家族参数化106.md'], ['.workbuddy/memory/MEMORY.md'], ['00-权威认知/00-索引与边界.md']];
for (const [rel] of EXTRA) {
  const op = path.join(BK, path.basename(rel)), np = path.join(BASE, rel);
  if (!fs.existsSync(op) || !fs.existsSync(np)) continue;
  const nums = [...fs.readFileSync(op, 'utf8').matchAll(/cut-player\.html:(\d+)(?:-(\d+))?/g)].flatMap(m => [parseInt(m[1]), m[2] ? parseInt(m[2]) : null]).filter(x => x != null);
  const expect = nums.map(n => n > 2350 ? n + 7 : n).sort((a, b) => a - b);
  const actual = [...fs.readFileSync(np, 'utf8').matchAll(/cut-player\.html:(\d+)(?:-(\d+))?/g)].flatMap(m => [parseInt(m[1]), m[2] ? parseInt(m[2]) : null]).filter(x => x != null).sort((a, b) => a - b);
  totalChecked += expect.length;
  const ok = expect.length === actual.length && expect.every((v, i) => v === actual[i]);
  if (!ok) { allOk = false; console.log(`✗ ${rel}：期望 ${expect.length}，实际 ${actual.length}`); }
}

console.log(`\n=== 判定结果 ===`);
console.log(`共核对 ${totalChecked} 个行号数字（含区间端点）`);
// ★ 零样本不许算通过。备份目录 `归档/备份-2026-10-20-P19景别UI/docs` 在干净重建后不存在
//   （与本仓其它「缺输入」同型，见 README 六.4）⇒ 每个循环都 continue 掉，totalChecked 停在 0，
//   旧版会打印「✓ 零漏改零错改」。那是把「没有样本」伪装成「样本全对」。
//   处置：显式报不可验证，退出码 2（不是 0，也不是 1）。
if (totalChecked === 0) {
  console.log('！ 零样本：备份输入缺失，本次证明不成立。这不是通过，是不可验证。');
  console.log('   缺的输入：' + BK);
  process.exit(2);
}
console.log(allOk ? '✓ 全部文档的引用多重集严格满足「>2350 → +7，≤2350 不动」⇒ 重锚零漏改零错改' : '✗ 存在不符，见上');
process.exit(allOk ? 0 : 1);
