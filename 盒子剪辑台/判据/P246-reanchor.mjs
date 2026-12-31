/**
 * P246-reanchor.mjs — RL-02 行号统一重锚（第246轮）
 *
 * 做且只做「行号替换」：把策略文件里 B1 之后漂移的代码行号按实测值改准。
 * 每条替换都报告命中数；命中数 != 1 时**不改**并报错，防止误替换。
 * 备份须先做（v4 已存 归档/备份-2026-10-18/13-…-第242轮.v4.md）。
 */
import { readFileSync, writeFileSync } from 'node:fs';

const F = new URL('../../00-权威认知/03-规格书/13-组合机位F1F4-部署策略-第242轮.md', import.meta.url);
let s = readFileSync(F, 'utf8');
const before = s;

// [说明, old, new, 期望命中数]
const RULES = [
  // NG-27 / NG-25：§6 ② 段 push 行号（B1 加了 4 行）
  ['§6 表② entry/push', '（entry 1992，push 2043）', '（entry 1992，push 2046）', 1],
  ['§6.2 插入点', '插在 `:2042`（`if (cam.offset) entry.offset = cam.offset;`）之后、`:2043` push 之前',
    '插在 `:2043`（`if (cam.offset) entry.offset = cam.offset;`）之后、`:2046` push 之前', 1],
  // NG-25 / NG-11：§6.5 循环体行号
  ['§6.5 循环体首行', '**在 `:2657`（`for (const cam of (macro.camera || [])) {` 的下一行，循环体首行）声明**',
    '**在 `:2659`（`for (const cam of (macro.camera || [])) {` 的下一行，循环体首行）声明**', 1],
  ['§6.5 落节点', '在 `:2722` 之后、`:2723` push 之前落节点', '在 `:2725` 之后、`:2729` push 之前落节点', 1],
  ['§6.5 块级作用域', '循环体内 `:2659-2668` 是 `if (mappedAttach) { … continue; }` 块，**块级作用域在 `:2668` 结束**。若把 `const mappedCopyOf` 写进那个块，`:2722` 处引用它会 ReferenceError。声明必须与 `:2658` 的 `mappedAttach` 同级，同在 for 块内。',
    '循环体内 `:2662-2669` 是 `if (mappedAttach) { … continue; }` 块，**块级作用域在 `:2669` 结束**。若把 `const mappedCopyOf` 写进那个块，`:2725` 处引用它会 ReferenceError。声明必须与 `:2661` 的 `mappedAttach` 同级，同在 for 块内。', 1],
  ['§6.5 重映射理由', '`attachTo` 命中路径本来就做了（`:2658`）', '`attachTo` 命中路径本来就做了（`:2661`）', 1],
  // NG-27：_buildPlayMacro 落点
  ['§8.3 _buildPlayMacro', '`_buildPlayMacro()`（`js/cut-player.js:2301`）', '`_buildPlayMacro()`（`js/cut-player.js:2304`）', 1],
  ['B-3 引用同样行号', '@@@B3@@@', '@@@B3@@@', 0], // 占位，稍后单独处理
];

// B-3 那行包含多个行号，单独按序替换（顺序重要：先长后短）
const SEQ = [
  ['| B-3 | §6.5 `mappedCopyOf` 声明位置若误入 `:2659-2668` 的 `if(mappedAttach)` 块，`:2722` 引用会 ReferenceError | §6.5 明写「声明在 `:2657` 循环体首行，与 `mappedAttach` 同级」 |',
   '| B-3 | §6.5 `mappedCopyOf` 声明位置若误入 `:2662-2669` 的 `if(mappedAttach)` 块，`:2725` 引用会 ReferenceError | §6.5 明写「声明在 `:2659` 的 for 循环体首行，与 `mappedAttach` 同级」 |', 1],
  // NG-27：汇流图镜头节点 mousedown 行号（4 处，replaceAll 等价）
  ['（`:8564-8573`，cursor `pointer`）', '（`:8566-8576`，cursor `pointer`）', 1],
  ['mousedown → selectNode`（`:8564-8573`）', 'mousedown → selectNode`（`:8566-8576`）', 1],
  ['| `cut-player.html:8564-8573` | 镜头节点 mousedown（只有选中） |', '| `cut-player.html:8566-8576` | 镜头节点 mousedown（只有选中） |', 1],
];

let fail = 0;
const report = [];

for (const [name, from, to, want] of [...RULES.filter(r => r[3] > 0), ...SEQ]) {
  const n = s.split(from).length - 1;
  if (n !== want) {
    report.push(`FAIL ${name}: 命中 ${n}，期望 ${want} —— 未改`);
    fail++;
    continue;
  }
  s = s.split(from).join(to);
  report.push(`ok   ${name}: ${n} 处 → 已改`);
}

writeFileSync(F, s);
report.push(`\n文件 ${before === s ? '无变化' : '已更新'}；规则 ${RULES.filter(r => r[3] > 0).length + SEQ.length} 条，失败 ${fail} 条`);
console.log(report.join('\n'));
process.exit(fail ? 1 : 0);
