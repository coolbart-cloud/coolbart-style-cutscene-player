/**
 * P246-reanchor2.mjs — RL-02 行号统一重锚（第二批）
 *
 * 第一批已改 7 条（见 P246-reanchor.mjs 输出）。本批处理剩余 4 条。
 * 每条报告命中数；命中数 != 期望时**不改**并报错退出 1。
 */
import { readFileSync, writeFileSync } from 'node:fs';

const F = new URL('../../00-权威认知/03-规格书/13-组合机位F1F4-部署策略-第242轮.md', import.meta.url);
let s = readFileSync(F, 'utf8');
const before = s;

const RULES = [
  // §14.3 B-3 行
  ['B-3 行',
   '| B-3 | §6.5 `mappedCopyOf` 声明位置若误入 `:2659-2668` 的 `if(mappedAttach)` 块，`:2722` 引用会 ReferenceError | §6.5 明写「声明在 `:2657` 循环体首行，与 `mappedAttach` 同级」 |',
   '| B-3 | §6.5 `mappedCopyOf` 声明位置若误入 `:2662-2669` 的 `if(mappedAttach)` 块，`:2725` 引用会 ReferenceError | §6.5 明写「声明在 `:2659` 的 for 循环体首行，与 `mappedAttach` 同级」 |', 1],
  // §3.2 事实 1 / §7.3 现状 / 附录 A 三处同一行号
  ['§3.2 事实1 汇流图节点', 'mousedown → selectNode`（`:8564-8573`）', 'mousedown → selectNode`（`:8566-8576`）', 1],
  ['§7.3 现状 cursor', '（`:8564-8573`，cursor `pointer`）', '（`:8566-8576`，cursor `pointer`）', 1],
  ['附录 A 锚点行', '| `cut-player.html:8564-8573` | 镜头节点 mousedown（只有选中） |', '| `cut-player.html:8566-8576` | 镜头节点 mousedown（只有选中） |', 1],
];

let fail = 0;
const report = [];
for (const [name, from, to, want] of RULES) {
  const n = s.split(from).length - 1;
  if (n !== want) { report.push(`FAIL ${name}: 命中 ${n}，期望 ${want} —— 未改`); fail++; continue; }
  s = s.split(from).join(to);
  report.push(`ok   ${name}: ${n} 处 → 已改`);
}
writeFileSync(F, s);
report.push(`\n文件 ${before === s ? '无变化' : '已更新'}；规则 ${RULES.length} 条，失败 ${fail} 条`);
console.log(report.join('\n'));
process.exit(fail ? 1 : 0);
