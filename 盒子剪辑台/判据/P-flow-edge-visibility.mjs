/**
 * P-flow-edge-visibility · D-125-1：汇流图连线显影口径（第125轮）
 *
 * 背景：清点实证（07-探针/第125轮-连线追溯/）汇流图默认态 150 条常驻紫线
 * （成员→声明 38 + 声明→副本 112），信息与范围带/成员 chips/副本 subject-over 子块
 * 三重冗余，是全图噪声主源。第125轮裁决：组内连线按需显影（B8 2-4「选中才画
 * 关系线」先例），默认不画；时序边降权（x 即时间，位置已表序）；图例补全四种线。
 *
 * 守六件事（静态符号判别，不判行号）：
 *   G1 显影门在位：selInvolved 条件 + if (!selInvolved) continue
 *   G2 显影条件三分支：声明卡本身 / 成员动作 / 该组副本（copyOf 链）
 *   G3 门的位置：先于成员连线循环（否则默认态照画）
 *   G4 两处时序边都带 opacity 0.55
 *   G5 图例含紫实线说明
 *   G6 契约 31 同步裁决文
 */
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const ok = (label, cond) => { if (cond) { pass++; } else { fail++; console.error('  ✗ ' + label); } };

const html = readFileSync(new URL('../cut-player.html', import.meta.url), 'utf8');

// ── G1 显影门在位 ──
ok('G1a selInvolved 条件声明', /const selInvolved = selectedNodeId && \(/.test(html));
ok('G1b 显影闸 continue', /if \(!selInvolved\) continue;/.test(html));

// ── G2 三分支齐全 ──
ok('G2a 声明卡分支 C.id === selectedNodeId', /C\.id === selectedNodeId/.test(html));
ok('G2b 成员分支 cs\.M\.some\(m => m\.id === selectedNodeId\)', /cs\.M\.some\(m => m\.id === selectedNodeId\)/.test(html));
ok('G2c 副本分支（copyOf 链）', /n\.id === selectedNodeId && n\.copyOf && cs\.M\.some\(m => m\.id === n\.copyOf\)/.test(html));

// ── G3 门在成员连线循环之前 ──
const gatePos = html.indexOf('if (!selInvolved) continue;');
const memberLoopPos = html.indexOf('成员动作 → C');
const copyLoopPos = html.indexOf('C → F 副本');
ok('G3a 门先于成员循环', gatePos > 0 && memberLoopPos > gatePos);
ok('G3b 门先于副本循环', gatePos > 0 && copyLoopPos > gatePos);

// ── G4 时序边降权（两处）──
const seqDim = (html.match(/edge\.setAttribute\('opacity', '0\.55'\);   \/\/ 【第125轮】x 即时间/g) || []).length;
ok('G4 两处时序边 opacity 0.55', seqDim === 2);

// ── G5 图例 ──
ok('G5 图例含紫实线说明', html.includes('紫实线=汇流组关系（选中声明/成员/副本卡时显影）'));

// ── G6 契约同步 ──
const contract = readFileSync(new URL('../../封装相关事项/31-工作项-卡片形态与画面.md', import.meta.url), 'utf8');
ok('G6 契约 31 载明显影裁决', contract.includes('第 125 轮起组内连线按需显影'));

console.log(`\nP-flow-edge-visibility: 通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
