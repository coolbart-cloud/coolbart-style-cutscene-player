#!/usr/bin/env node
/**
 * P-frame-zoom — 三帧卡「点开放大层有画面」判据（第61轮）
 *
 * 守什么。第61轮浏览器现场诊断结论：
 *   · #frameZoomLayer 点开即 display:flex（位置基准走 flowExpand 坐标系；第44轮·L33 起尺寸取主画面）；
 *   · 有画面卡（F1–F4 副本）点开放大层 canvas = 真体素（绿草地，非零像素 >0）——这条本就成立；
 *   · 唯一缺口：自由镜头（lane 0、无 copyOf）卡此前被 `cam && cs` 误杀——它不是汇流成员 ⇒
 *     cs=null ⇒ frameResult=null ⇒ 三格全空、点开放大层只画「无画面」。
 * 本判据守住修法：
 *   ① 自由镜头（isFreeCam=!node.copyOf）不再要求 cs 才取帧：门控改为 `(cam && (isFreeCam || cs))`；
 *   ② 自由镜头用节点自己的区间（node.time / node.duration）seek，不借汇流成员区间；
 *   ③ 放大层有 srcCanvas（卡上三格有画）必 drawImage 到放大层 canvas，不落到「无画面」兜底；
 *   ④ 放大层位置基准走 #flowExpand 坐标系、尺寸取主画面 #viewport（第44轮·L33）、视频宽高比 1.6。
 *
 * 离线可测：这些都是 cut-player.html 里的结构事实（函数体抽取，花括号配对，C7 非行号）。
 *
 * 用法：node 判据/P-frame-zoom.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');
const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
const countOf = (hay, needle) => (hay ? hay.split(needle).length - 1 : -1);

function extractBody(source, sig) {
  const i = source.indexOf(sig);
  if (i < 0) return null;
  const start = source.indexOf('{', i);
  let depth = 0;
  for (let j = start; j < source.length; j++) {
    const ch = source[j];
    if (ch === '/' && source[j + 1] === '/') { while (j < source.length && source[j] !== '\n') j++; continue; }
    if (ch === '/' && source[j + 1] === '*') { j += 2; while (j < source.length && !(source[j] === '*' && source[j + 1] === '/')) j++; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { const q = ch; j++; while (j < source.length && source[j] !== q) { if (source[j] === '\\') j++; j++; } continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return source.slice(start + 1, j); }
  }
  return null;
}

group('A 自由镜头不再被 cs 误杀');
// 机位卡取帧段：找 renderCardFrames 的调用（form='cam' 路径）
const camCall = extractBody(html, "form === 'cam'") || '';
// 直接定位 isFreeCam 门控
ok(/isFreeCam\s*=\s*!node\.copyOf/.test(html), 'A1: 自由镜头由 !node.copyOf 判定');
ok(/cam\s*&&\s*\(isFreeCam\s*\|\|\s*cs\)/.test(html),
  'A2: 取帧门控改为 (cam && (isFreeCam || cs))——自由镜头不再要求 cs');
ok(countOf(html, 'cam && cs ? renderCardFrames') === 0,
  'A3: 旧门控 cam && cs ? renderCardFrames 已不存在');

group('B 自由镜头用自己的区间');
ok(/isFinite\(node\.time\)/.test(html) && /node\.duration/.test(html),
  'B1: 自由镜头区间取 node.time / node.duration（不借汇流成员区间）');
ok(/kind:\s*isFreeCam\s*\?\s*'free'\s*:\s*'copy'/.test(html),
  'B2: card.kind 按自由/副本区分（free / copy）');

group('C 放大层有画必 drawImage');
const renderZoom = extractBody(html, 'function renderZoomFrame()');
ok(renderZoom !== null, 'C1: 能抽到 renderZoomFrame 函数体');
if (renderZoom) {
  ok(/srcCanvas\s*&&\s*srcCanvas\.width\s*>\s*0/.test(renderZoom),
    'C2: 有 srcCanvas 且 width>0 才画（有画卡必走此分支）');
  ok(/ctx\.drawImage\(srcCanvas/.test(renderZoom),
    'C3: 有画卡 drawImage(srcCanvas) 到放大层 canvas（非零像素）');
  ok(/无画面/.test(renderZoom),
    'C4: 仅无 srcCanvas 时才落「无画面」兜底（不静默吞）');
}

group('D 尺寸基准 flowExpand / 1.6');
const layout = extractBody(html, 'function layoutZoomLayer()');
ok(layout !== null, 'D1: 能抽到 layoutZoomLayer');
if (layout) {
  ok(/getElementById\('flowExpand'\)/.test(layout),
    'D2: 位置基准取 #flowExpand 坐标系（不直接抄 viewport 的页面坐标：left/top 相对 flowExpand 解释）');
  ok(/videoAspect\s*=\s*1\.6/.test(layout),
    'D3: 视频宽高比 1.6');
}
const openZoom = extractBody(html, 'function openFrameZoomLayer(');
ok(openZoom !== null && /style\.display\s*=\s*'flex'/.test(openZoom),
  'D4: 点开即 display:flex（#frameZoomLayer 不隐藏）');

console.log(lines.join('\n'));
console.log('');
console.log(`P-frame-zoom：${pass} / ${pass + fail}` + (fail ? `　红 ${fail} 条` : '　全绿'));
process.exit(fail ? 1 : 0);
