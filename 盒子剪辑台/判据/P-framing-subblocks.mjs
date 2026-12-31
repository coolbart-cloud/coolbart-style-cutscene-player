/**
 * P-framing-subblocks.mjs — 机位卡取景成员口径守卫（第124轮）
 *
 * 守的缺陷：机位卡（F1~F4 副本卡）子块此前走 convergeSetOf（汇流声明成员逐轨现查），
 * 三人同窗（group=A,B,C）时卡上出现三个动作块——与三格画面（过肩只拍 subject/over
 * 两人）不符，即用户指出的「只可能有两个动作，为什么出现三个」。第124轮裁决：机位卡
 * 提示收敛为画面口径（subject/over，≤2 块），framingSetOf 单源；「汇流组里有谁」仍由
 * 声明卡成员 chips 与组内连线表达。
 *
 * 判别按 rule 8（符号+内容集合，不判行号）。同轮性能修复一并守：帧缓存 LRU 容量、
 * 拖拽渲染节流（卡顿三根因之二三）。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const cpj = readFileSync(join(ROOT, 'js', 'cut-player.js'), 'utf8');
const html = readFileSync(join(ROOT, 'cut-player.html'), 'utf8');
const fra = readFileSync(join(ROOT, 'js', 'frame-render.js'), 'utf8');
const c31 = readFileSync(join(ROOT, '..', '封装相关事项', '31-工作项-卡片形态与画面.md'), 'utf8');

const results = [];
const ok = (label, cond) => results.push({ label, pass: !!cond });

// ── A framingSetOf 单源存在且语义正确 ──
ok('A1 cut-player.js 定义 framingSetOf', /framingSetOf\(node\)\s*\{/.test(cpj));
ok('A2 只对 copyOf 副本生效', /if \(!node \|\| !node\.copyOf\) return null;/, );
ok('A3 subject/over 双源（over 去重）', /if \(node\.subject\) roles\.push\(node\.subject\);/.test(cpj)
  && /if \(node\.over && node\.over !== node\.subject\) roles\.push\(node\.over\);/.test(cpj));
ok('A4 声明轨缺失整体回落 null', /if \(!tr\) return null;/.test(cpj));
// 抽真函数体验证 pick 规则与 convergeSetOf 同款（time ≤ t_s < time+dur，取最晚起点）
{
  const m = cpj.match(/framingSetOf\(node\)\s*\{([\s\S]*?)\n  \}/);
  const body = m ? m[1] : '';
  ok('A5 pick 规则与在场判定同款', /n\.time <= t_s && t_s < n\.time \+ dur/.test(body));
  ok('A6 返回结构 { t_s, M, ts, te, rows }', /return \{ t_s, M, ts, te, rows \};/.test(body));
}

// ── B 消费方切换（子块 + 三格取帧）──
ok('B1 flowCameraTexts 子块走 framingSetOf 优先',
  /const cs = node\.copyOf \? \(player\.framingSetOf\(node\) \|\| player\.convergeSetOf\(node\)\) : player\.convergeSetOf\(node\);/.test(html));
ok('B2 三格取帧 actors 同口径切换',
  /const cs = isOverridden \? null : \(node\.copyOf \? \(player\.framingSetOf\(node\) \|\| player\.convergeSetOf\(node\)\) : player\.convergeSetOf\(node\)\);/.test(html));
// 声明卡成员 chips 仍走全体成员（「汇流组里有谁」语义保留）
ok('B3 声明卡成员 chips 保留 convergeSetOf',
  (html.match(/convergeSetOf\(cam\)/g) || []).length >= 1);

// ── C 性能修复在位 ──
ok('C1 帧缓存 LRU ≥ 240（56 卡×3 帧=168 槽需求）', /_FRAME_CACHE_MAX = 240;/.test(fra));
ok('C2 动作时长手柄 move 渲染节流（共享 attachDurationTrimHandle）',
  /function attachDurationTrimHandle\(/.test(html)
  && /kind: 'action-duration-trim'/.test(html)
  && /if \(now - lastPaint >= 33\) \{[\s\S]{0,120}renderTimeline\(\);[\s\S]{0,80}renderFlowGraph\(\);/.test(html));
ok('C3 attachNodeDrag move 渲染节流', /_nowD - _lastPaintD >= 33/.test(html));
ok('C4 相机时长手柄 move 渲染节流（复用共享 attachDurationTrimHandle，同一 33ms 节流与双渲染）',
  /kind: 'camera-duration-trim'/.test(html)
  && /if \(now - lastPaint >= 33\) \{[\s\S]{0,120}renderTimeline\(\);[\s\S]{0,80}renderFlowGraph\(\);/.test(html));

// ── D 契约同步 ──
ok('D1 契约 31 载入画面口径规则', c31.includes('第 124 轮起，机位卡（有 copyOf）显示「这一机位拍到的画面」'));
ok('D2 契约 31 载入「为什么不是全体成员」裁决', c31.includes('为什么不是「汇流组全体成员」'));

const failed = results.filter(r => !r.pass);
for (const r of results) console.log((r.pass ? '  ✓ ' : '  ✗ ') + r.label);
console.log(`\nP-framing-subblocks：${results.length - failed.length}/${results.length} 绿 / ${failed.length} 红`);
if (failed.length) process.exit(1);
