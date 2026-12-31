#!/usr/bin/env node
/**
 * P-parity-storyboard-macro.mjs — 双路径同源常驻判据（第68轮·04号工单落地）
 * ============================================================
 * 守什么：同一份**中间分镜**（1→2 的真实产物），走 1→3 与走 2→3 必须逐行一致。
 *   第66轮用一次性探针验过（42 行 vs 42 行，差异 0），探针验完即删 ⇒ 此后这条
 *   同源关系没有任何东西守着。本判据把它固化成每次跑判据都检验的事实。
 *
 * 输入口径（工单 §3 第一条硬约束）：共同输入必须是 1→2 的真实产物，不许手写。
 *   第65轮的「1 行差异」假缺口就栽在手写分镜上：手写的「拉镜头」与重建故事
 *   没触发收镜节拍的「固定机位」是两份输入，比的是输入差不是管线差。
 *
 * 比对粒度（§3 第二条硬约束）：逐行比，不比整段哈希——差异为 0 才同源；
 *   非 0 时报出第一处行号与两侧行内容，能直接指认坏在哪。
 *
 * sideEffect: none（只读：转换器是纯函数，不写文件、不开浏览器、不碰 5010）
 * requires: none（纯 Node 离线）
 */
import { story_to_storyboard } from '../js/converters/local/story_to_storyboard.js?v=202612292140';
import { story_to_macro } from '../js/converters/local/story_to_macro.js?v=202612292140';
import { storyboard_to_macro } from '../js/converters/local/storyboard_to_macro.js?v=202612292140';

const STORY = 'A和B在平原上对峙。两人挥手。镜头特写他的眼睛。两人告别离去。A上前阻拦。';

const results = [];
const assert = (name, ok, detail = '') => results.push({ name, ok, detail });

// ── 共同输入：1→2 真实产物 ──
const r12 = story_to_storyboard(STORY);
const sb = (r12 && (r12.output || r12.storyboard || r12.text)) || '';
assert('A1 中间分镜非空', !!sb.trim());
assert('A2 中间分镜是镜头行形态', /^镜头1/m.test(sb), sb.split('\n')[0] || '');

// ── 两条路 ──
const m13 = String((story_to_macro(STORY) || {}).output || '');
const m23 = String((storyboard_to_macro(sb) || {}).output || '');
assert('B1 两条路都产出', !!m13.trim() && !!m23.trim());

const a = m13.split('\n');
const b = m23.split('\n');
assert('C1 行数一致', a.length === b.length, `${a.length} vs ${b.length}`);

let firstDiff = -1;
for (let i = 0; i < Math.max(a.length, b.length); i++) {
  if (a[i] !== b[i]) { firstDiff = i; break; }
}
assert('D1 逐行差异为 0（同源）', firstDiff === -1,
  firstDiff >= 0 ? `第${firstDiff + 1}行 1→3:「${a[firstDiff]}」 2→3:「${b[firstDiff]}」` : `${a.length} 行全部一致`);

// ── 输出协议：exit 0 = 全绿，exit 1 = 有红（run.mjs 按退出码判定）──
let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
  if (!r.ok) failed++;
}
console.log(`\nP-parity-storyboard-macro: ${results.length - failed}/${results.length} 断言通过${failed ? `，${failed} 红` : '，全绿'}`);
process.exit(failed ? 1 : 0);
