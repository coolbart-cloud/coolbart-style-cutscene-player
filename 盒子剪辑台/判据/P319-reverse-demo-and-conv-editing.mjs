#!/usr/bin/env node
/**
 * P319-reverse-demo-and-conv-editing.mjs — 2026-12-29
 * 清除时间轴“平铺正反打”冗余徽标 + 接入真实双人正反打示例 + 四机位编辑态可用性修正（离线）：
 *   R 时间轴相机轨不再存在平铺正反打检测/徽标/生成函数（冗余入口已净除）；
 *   S 内置正反打示例宏存在且通过 CLI 校验，含 A/B 对话动作、汇流组、F1–F4 四条 copyOf+1..4 机位；
 *   E 剪辑台顶栏有「正反打示例」入口，按钮事件复用统一外部宏导入流水线（不是另起加载器）；
 *   H 四机位遮挡页有可见操作提示行（拖画面/拖时间带/点源标签/键盘），源长度手柄带 ↔ 视觉标记；
 *   G 整段平移拖动/提交时播放头随位移走（baseTInRange/shiftSeekT），且激活机位判定跳过 group/converge 伪相机节点。
 *
 * 用法：node 判据/P319-reverse-demo-and-conv-editing.mjs
 */
import path from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, detail) {
  if (cond) { pass++; console.log('  ok  ' + label); }
  else { fail++; fails.push(label + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
}

console.log('\n[R] 时间轴冗余平铺正反打徽标已净除');
const cp = read('cut-player.html');
ok(!cp.includes('flat-2shot-badge'), 'R1 无 .flat-2shot-badge 样式/渲染残留');
ok(!/function\s+detectFlatTwoShots\b/.test(cp), 'R2 无 detectFlatTwoShots 相机行配对检测函数');
ok(!/function\s+applyFlatTwoShot\b/.test(cp), 'R3 无 applyFlatTwoShot 补丁生成函数');
ok(!/平铺正反打/.test(cp), 'R4 界面上不再出现“平铺正反打”文案');
const sampleRel = 'samples/shot-reverse-demo.macro.txt';
const samplePath = path.join(ROOT, sampleRel);
const sample = existsSync(samplePath) ? readFileSync(samplePath, 'utf8') : '';
console.log('\n[S] 真实双人正反打示例宏');
ok(!!sample, 'S1 示例宏文件存在');
const val = spawnSync(process.execPath, ['cli.mjs', 'validate', sampleRel], { cwd: ROOT, encoding: 'utf8' });
ok(val.status === 0 && /校验通过/.test((val.stdout || '') + (val.stderr || '')), 'S2 CLI validate 通过', (val.stdout || '') + (val.stderr || ''));
ok(/\[人物A\][\s\S]*?nid=na_talk[^\n]*talk|\[人物A\][\s\S]*?talk nid=na_talk/.test(sample), 'S3 A 轨有具名对话动作 nid=na_talk');
ok(/\[人物B\][\s\S]*?talk nid=nb_talk/.test(sample), 'S4 B 轨有具名对话动作 nid=nb_talk');
ok(/0\.5:\s*group group=A,B radius=8 dur=5\.8/.test(sample), 'S5 汇流组 group=A,B 落在 0.5s');
for (let lane = 1; lane <= 4; lane++) {
  const re = new RegExp(`lane=${lane}\\b`);
  ok(re.test(sample), `S6.${lane} 存在 F${lane} 机位（copyOf + lane=${lane}）`);
}
ok((sample.match(/copyOf=(na|nb)_talk/g) || []).length === 4, 'S7 四条机位均绑定到 A/B 对话源动作');
ok((sample.match(/recipe=reverse\b/g) || []).length === 4, 'S8 四条机位均保留 recipe=reverse 配方身份');
ok((sample.match(/convergeId=conv_reverse_demo\b/g) || []).length === 5, 'S9 汇流组与四条机位均保留同一 convergeId（共5处）');
ok(/lane=1[^\n]*recipe=reverse[^\n]*cid=c_demo_f1/.test(sample) && /lane=4[^\n]*cid=c_demo_f4/.test(sample), 'S10 四条机位带稳定 cid（F1..F4 往返认领身份）');
const f3Line = (sample.match(/^[^\n]*lane=3\b[^\n]*$/m) || [''])[0];
const f4Line = (sample.match(/^[^\n]*lane=4\b[^\n]*$/m) || [''])[0];
ok(/subject=A\b/.test(f3Line) && /\baz=-2\.09\b/.test(f3Line), 'S11 F3（拍 A）方位角为 -2.09，正面朝向 A 而非后脑勺', f3Line);
ok(/subject=B\b/.test(f4Line) && /\baz=2\.09\b/.test(f4Line), 'S12 F4（拍 B）方位角为 +2.09，与 F3 镜像对称', f4Line);

console.log('\n[E] 顶栏「正反打示例」入口复用统一导入流水线');
ok(cp.includes('id="loadReverseDemoBtn"') && cp.includes('正反打示例'), 'E1 顶栏存在正反打示例按钮');
ok(cp.includes('function applyImportedMacroText('), 'E2 外部宏文本导入已抽为共享函数');
ok(cp.includes("fetch('/samples/shot-reverse-demo.macro.txt'"), 'E3 示例按钮读取内置示例宏文件');
ok(/loadReverseDemoBtn[\s\S]{0,900}applyImportedMacroText\(text,\s*\{\s*source:\s*'macro:shot-reverse-demo'/.test(cp), 'E4 示例按钮走统一 applyImportedMacroText 流水线');

console.log('\n[H] 四机位编辑页操作提示与手柄可见性');
ok(cp.includes('id="mmConvHint"'), 'H1 四机位遮挡页存在操作提示元素');
ok(/mmConvHint[\s\S]{0,400}拖任一画面或时间带[\s\S]{0,240}拖 F4 尾部[\s\S]{0,200}拖下方刻度尺[\s\S]{0,240}点右上角动作标签/.test(cp),
  'H2 提示覆盖单镜切点/F4 尾改总长/刻度尺整段平移/源动作四类拖动');
ok(cp.includes(".mm-conv-host-end::after { content: '↔'; }"), 'H3 源长度手柄带 ↔ 视觉标记');
ok(/\.mm-conv-hint\s*\{[^}]*display:\s*none[^}]*position:\s*absolute/s.test(cp) && cp.includes('.mm-conv-title-wrap:hover .mm-conv-hint') && cp.includes('.mm-conv-title-wrap:focus-within .mm-conv-hint'),
  'H4 操作说明改为悬浮提示：默认 display:none + 绝对定位，鼠标停留/聚焦【汇流镜头 · F1–F4】标题才显示');
ok(/<span class="mm-conv-title-wrap"[^>]*>\s*<span class="mm-conv-title">汇流镜头 · F1–F4<\/span>\s*<div class="mm-conv-hint" id="mmConvHint"/.test(cp),
  'H4b 提示已从常驻块移入标题包裹层内部，不再单独占据两行高度');
ok(!cp.includes('mm-conv-foot') && !cp.includes('id="mmConvPlay"') && !cp.includes('id="mmConvScrub"') && !cp.includes('id="mmConvStart"') && !cp.includes('id="mmConvEnd"'),
  'H5 底部新增播放横条（播放/起点/终点/拖动条/时间读数）已整体移除');
ok(/\.mm-conv-strip-row\s*\{[^}]*height:\s*16px/.test(cp) && /\.mm-conv-strip-bar\s*\{[^}]*height:\s*14px/.test(cp),
  'H6 F1–F4 四条时间带常态压紧为 16px 行高 / 14px 条高');
ok(/\.mm-conv-cue-editor\s*\{[^}]*height:\s*30px/s.test(cp) && cp.includes('transform: translateY(-50%)') && cp.includes('Math.max(440') && cp.includes("row.classList.add('editing')") && cp.includes('.mm-conv-strip-row.editing .mm-conv-strip-bar { overflow: visible;'),
  'H7 台词编辑框改为悬浮放大层：至少 440px 宽、30px 高，悬浮跨行不撑开 F1–F4 行距');

console.log('\n[T] 汇流遮挡页复用标题栏小地图时间条（窗口作用域）');
ok(cp.includes('function convTimelineScope()') && cp.includes('const scope = convTimelineScope();') && /function paintTl\([\s\S]{0,900}convTimelineScope\(\)/.test(cp),
  'T1 新增汇流时间条作用域，paintTl 在遮挡页内按窗口映射 0~窗口时长');
ok(cp.includes('minimap-tl.conv-scope') && cp.includes('conv-lane-1') && cp.includes('conv-base'),
  'T2 标题栏时间条有汇流作用域样式与 F1–F4 切镜段配色');
ok(/function renderMinimapTimeline\([\s\S]{0,700}const scope = convTimelineScope\(\)/.test(cp) && cp.includes('F${part.lane} · ${part.a.toFixed(2)}–${part.b.toFixed(2)}s'),
  'T3 遮挡页内标题栏时间条改画 F1–F4 切镜段（底镜/其他段灰底），不画人物全局动作段');
ok(/function tlTimeFromEvent\([\s\S]{0,500}const scope = convTimelineScope\(\)[\s\S]{0,200}scope.start \+ \(x \/ r.width\) \* scope.span/.test(cp),
  'T4 拖动标题栏时间条只落在汇流窗口 [start,end] 内，不跳全局时间');
ok(/function syncTlLoopPlayButton\([\s\S]{0,700}const scope = convTimelineScope\(\)/.test(cp) && cp.includes('循环播放汇流镜头 · ${scope.start.toFixed(2)}–${scope.end.toFixed(2)}s'),
  'T5 循环小三角外观/显隐不变，汇流页内循环窗口取汇流镜头窗口');
ok(/function startMinimapNodeLoop\([\s\S]{0,700}const scope = convTimelineScope\(\)/.test(cp) && cp.includes("scope: 'converge'") && cp.includes('p.setClipLoop(scope.start, scope.end, { anchorKind: \'converge\''),
  'T6 循环播放改走汇流窗口 [start,end] 的 clipLoop，并可随关闭遮挡页清理');
ok(cp.includes("window._mmConvTopbarAction = (action)") && cp.includes("window._mmConvTopbarAction('play')") && cp.includes("window._mmConvTopbarAction('pause')") && cp.includes("window._mmConvTopbarAction('stop')"),
  'T7 顶栏播放/暂停/停止在汇流遮挡页打开时只控制汇流窗口，不跑全局时间线');
ok(cp.includes('transport: \'minimapHeader\'') && cp.includes('timelineScope:'),
  'T8 遮挡页状态透出 transport/timelineScope，供探针核对时间条口径');

console.log('\n[G] 整段平移保持播放态与激活机位判定');
ok(cp.includes('d.baseTInRange = d.baseT >= d.baseRange.start'), 'G1 整段平移记录拖前播放头是否在窗内');
ok(cp.includes('const previewT = (d && d.kind === \'groupShift\'') && cp.includes('d.baseT + d.currentDelta'), 'G2 拖动预览带播放头按位移走');
ok(cp.includes('shiftSeekT') && cp.includes('applyTlSeek(Math.max(r.start, Math.min(r.end, shiftSeekT)))'), 'G3 松手提交后把主时间线 seek 到平移后窗内');
ok(/x\.n\.type !== 'group' && x\.n\.type !== 'converge'/.test(cp), 'G4 激活机位判定跳过 group/converge 伪相机节点');

console.log('\n[C] 四机位顶部彩条：空心描边 + 台词落位/可填写');
const segCss = (cp.match(/\.mm-conv-strip-seg\s*\{[^}]*\}/) || [''])[0];
ok(/background:\s*transparent/.test(segCss) && /border:\s*1px solid currentColor/.test(segCss), 'C1 时间带彩色段改为空心描边（透明底+彩边）');
ok(cp.includes('el.style.color = laneColor') && cp.includes('el.style.borderColor = laneColor') && !cp.includes('el.style.background = CONV_LANE_COLORS'), 'C2 渲染写彩边色而不再涂实心背景');
ok(/function convCueIdentityOf[\s\S]{0,300}speakerId \|\| sub\.speaker/.test(cp), 'C3 台词说话人身份沿用 speakerId 优先、speaker 兜底');
ok(/function convBuildCueLayout[\s\S]{0,1800}Math\.max\(0, Math\.min\(e, seg\.b\) - Math\.max\(t, seg\.a\)\)/.test(cp), 'C4 台词按说话人候选机位最大时间重叠归属');
ok(cp.includes("cueEl.className = 'mm-conv-strip-cue'") && cp.includes("cueEl.textContent = c.sub.text || '（空台词）'"), 'C5 每机位条内按台词起点/时长渲染台词卡（空台词占位）');
ok(cp.includes('const spill = !seg || spillBefore > 0.05 || spillAfter > 0.05;') && cp.includes('.mm-conv-strip-cue.spill'), 'C6 台词超出本机位镜头区间时进入橙框溢出态');
ok(cp.includes('cueSpillCount') && cp.includes('条台词超出机位') && cp.includes('台词没有落在本机位镜头区间内'), 'C7 头部溢出提示与 title 报告橙框台词数及修法');
ok(cp.includes('function convOpenCueEditor') && cp.includes('.mm-conv-cue-input') && cp.includes('sub.text = txt'), 'C8 台词卡内联输入：点按改字并写回字幕文本');
ok(cp.includes('convOpenCueEditor(cue.dataset.subId)') && cp.includes('lastStripClick') && cp.includes('convOpenCueEditor(null, { lane: laneNo, time: t })'), 'C9 点已有台词改字；双击空心段空处补新台词');
ok(cp.includes("sub.speakerId = lane.sourceChar") && cp.includes('p.removeSubtitle(sub.id)'), 'C10 空段补台词绑定该机位源角色身份，Esc/空文本取消可回滚');
ok(cp.includes('点台词改字 / 双击空心段空处加台词'), 'C11 四机位提示行说明台词点改/双击补写');
// 示例四条台词必须各自完整落在对应说话人的机位镜头区间内（默认无橙框溢出）
const subLines = [...sample.matchAll(/^(\d+(?:\.\d+)?):\s*([^\s"]+)\s+"([^"]+)"\s+dur=([\d.]+)\s+speakerId=([AB])\s*$/gm)];
ok(subLines.length === 4, 'C12 示例宏含 4 条带 speakerId 的台词', String(subLines.length));
const laneSpans = { A: [[1.49, 6.3], [3.89, 6.3]], B: [[2.69, 6.3], [5.1, 6.3]] };
let fits = subLines.length === 4;
for (const m of subLines) {
  const t = parseFloat(m[1]); const dur = parseFloat(m[4]); const who = m[5];
  const inside = (laneSpans[who] || []).some(([a, b]) => t >= a - 1e-6 && t + dur <= b + 1e-6);
  if (!inside) { fits = false; console.log('    ✗ 台词未落在本机位：', m[0]); }
}
ok(fits, 'C13 示例四句台词默认各落在 F1–F4 各自镜头区间内（一个镜头把台词说完，零橙框）');

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
if (fail) { console.log('失败项:\n' + fails.map(f => '  - ' + f).join('\n')); process.exit(1); }

