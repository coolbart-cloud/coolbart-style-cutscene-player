#!/usr/bin/env node
/**
 * P-zoom-layer-geometry — 三帧放大层几何判据（第46轮建，第44轮·L33 按契约重写 A/B/C）
 *
 * 守什么。三帧放大层（#frameZoomLayer）是 #flowExpand 的 position:absolute 子元素。
 *   契约 `31` §6.1 规定「尺寸与位置：运行时读 `#viewport.getBoundingClientRect()`，
 *   四个值一次读全（left / top / width / height），不写死常数」，理由是用户原话
 *   「相当于是上一级的那个页面的中间区域的播放，大概是这样的一个占比关系」——
 *   放大层必须与主画面**同一矩形**，两者才能直接对照。
 *
 *   ① 位置：viewport 的页面坐标必须**换算**到 flowExpand 坐标系（`left = vpRect.left - feRect.left`）。
 *      直接抄 `rect.left/rect.top` 会右移 240、下移 48 —— 这才是第46轮真正踩到的 bug；
 *   ② 尺寸：width/height 取 `vpRect` 自己的（不是 flowExpand 的）。第46轮把四个值一起换成 feRect，
 *      位置修对了，尺寸却从主画面 1034×859 变成整个汇流区 1574×815（宽差 540px），本条判据当时
 *      连这个越界一起锁进了 C1~C4。L33 修产品、本条判据同步改回契约；
 *   ③ canvas 按视频宽高比约束后居中（不拉伸填满 body 区）；
 *   ④ 「直接抄 viewport 页面坐标」这条旧路径必须仍被禁止（防回归到偏移 bug）。
 *
 * 为什么不拉浏览器：本判据只守源码结构与算法口径，不跑 DOM。
 *   浏览器端到端实测由 `P-card-form` 的 H4 常设（放大层矩形 == 主画面矩形）。
 *
 * 用法：node 判据/P-zoom-layer-geometry.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');
const HTML = path.join(ROOT, 'cut-player.html');

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}

const src = fs.readFileSync(HTML, 'utf8');

// 提取 layoutZoomLayer 函数体（从函数声明到下一个函数声明之前）
const funcMatch = src.match(/function layoutZoomLayer\(\)\s*\{([\s\S]*?)\n\}/);
ok(!!funcMatch, 'A1: layoutZoomLayer 函数存在', '未找到函数');
const funcBody = funcMatch ? funcMatch[1] : '';

// ══ A 组 · 两个基准各司其职（位置=flowExpand 坐标系，尺寸=主画面）════
group('A 位置基准 flowExpand / 尺寸基准主画面');
{
  ok(funcBody.includes("getElementById('flowExpand')") || funcBody.includes('getElementById("flowExpand")'),
    'A2: 函数体内读取 #flowExpand（位置坐标系）');
  ok(funcBody.includes('fe.getBoundingClientRect()') || funcBody.includes('feRect'),
    'A3: 用 flowExpand 的 rect 做坐标换算基准');
  ok(funcBody.includes("getElementById('viewport')") || funcBody.includes('getElementById("viewport")'),
    'A4: 函数体内读取 #viewport（尺寸与位置的来源，31 §6.1）');
}

// ══ B 组 · 「直接抄页面坐标」这条旧路径必须仍被禁止 ═══════════════
group('B 旧「直接抄页面坐标」路径已移除');
{
  // B1：不得把 viewport 的 left/top 直接当 CSS 值（缺一不可，缺了就是右移 240/下移 48 的旧 bug）
  const copiesPageCoord = /_zoomLayer\.style\.(left|top)\s*=\s*(vpRect|rect)\.(left|top)\s*\+/.test(funcBody);
  ok(!copiesPageCoord, 'B1: 不把 viewport 的页面坐标直接赋给 zoomLayer left/top（必须换算）',
    copiesPageCoord ? '仍在直接抄 rect.left/rect.top' : '已换算');

  // B2：换算必须真的发生（left 与 top 都要减 flowExpand 的原点）
  const convLeft = /vpRect\.left\s*-\s*feRect\.left/.test(funcBody);
  const convTop = /vpRect\.top\s*-\s*feRect\.top/.test(funcBody);
  ok(convLeft && convTop, 'B2: left/top 都做了「viewport 原点 - flowExpand 原点」换算',
    `left=${convLeft} top=${convTop}`);
}

// ══ C 组 · 尺寸与位置（第118轮重锚：动态比例居中口径）══════════════
// 第44轮·L33 旧口径「同一矩形」在 11-06 高清放大功能（zoomResSelect + 动态比例）
// 引入后过期：层现在按所选分辨率比例取 canvas 尺寸、居中于 viewport 区域。
// 守卫精神保留两件事：① 坐标必须换算到 flowExpand 坐标系（B 组 convLeft/convTop）；
// ② 层不得越出主画面可用空间（availW/availH 从 vpRect 推导，构造上 layer ≤ viewport）。
group('C 放大层几何（动态比例居中，不越出主画面）');
{
  ok(/vpLeft\s*=\s*vpRect\.left\s*-\s*feRect\.left/.test(funcBody),
    'C1: 层 left 基于换算基准 vpLeft = vpRect.left - feRect.left（L33 防偏移回归）');
  ok(/layerLeft\s*=\s*vpLeft\s*\+\s*\(vpRect\.width\s*-\s*layerW\)\s*\/\s*2/.test(funcBody),
    'C1b: 层在 viewport 区域内水平居中（动态比例口径）');
  ok(/_zoomLayer\.style\.left\s*=\s*layerLeft\s*\+/.test(funcBody),
    'C1c: style.left 写入的是 layerLeft（换算+居中结果），不是页面裸坐标');
  ok(/vpTop\s*=\s*vpRect\.top\s*-\s*feRect\.top/.test(funcBody),
    'C2: 层 top 基于换算基准 vpTop = vpRect.top - feRect.top（L33 防偏移回归）');
  ok(/layerTop\s*=\s*vpTop\s*\+\s*\(vpRect\.height\s*-\s*layerH\)\s*\/\s*2/.test(funcBody),
    'C2b: 层在 viewport 区域内垂直居中（动态比例口径）');
  ok(/_zoomLayer\.style\.top\s*=\s*layerTop\s*\+/.test(funcBody),
    'C2c: style.top 写入的是 layerTop（换算+居中结果），不是页面裸坐标');
  ok(/layerW\s*=\s*canvasW/.test(funcBody) && /_zoomLayer\.style\.width\s*=\s*layerW\s*\+/.test(funcBody),
    'C3: 层宽 = canvas 宽（包住画面），写入 layerW');
  ok(/availW\s*=\s*vpRect\.width\s*-\s*2/.test(funcBody) && /canvasW\s*=\s*availW/.test(funcBody),
    'C3b: 不越界来源：canvas 从 vpRect.width-2 可用宽取最大（L33 防铺满 flowExpand 回归）');
  ok(/layerH\s*=\s*metaH\s*\+\s*canvasH\s*\+\s*footerH/.test(funcBody) && /_zoomLayer\.style\.height\s*=\s*layerH\s*\+/.test(funcBody),
    'C4: 层高 = meta + canvas + footer（包住组成），写入 layerH');
  ok(/availH\s*=\s*vpRect\.height\s*-\s*metaH\s*-\s*footerH\s*-\s*2/.test(funcBody),
    'C4b: 不越界来源：canvas 高度约束在 vpRect.height 内（扣 meta/footer）');
}

// ══ D 组 · canvas 按视频宽高比约束 ══════════════════════════════
group('D canvas 宽高比约束');
{
  ok(/videoAspect/.test(funcBody), 'D1: 有 videoAspect 常量');
  ok(/1\.6/.test(funcBody), 'D2: 宽高比约 1.6');
  ok(/canvasH\s*=\s*canvasW\s*\/\s*videoAspect/.test(funcBody),
    'D3: canvasH 由 canvasW / videoAspect 推导');
  ok(/if\s*\(canvasH\s*>\s*availH\)/.test(funcBody),
    'D4: 有高度溢出回退（canvasH > availH 时按高度约束；availH 为第118轮改名后的变量名）');
  ok(/canvasW\s*=\s*canvasH\s*\*\s*videoAspect/.test(funcBody),
    'D5: 回退时 canvasW 由 canvasH * videoAspect 推导');
}

// ══ E 组 · DOM 结构不变（zoomLayer 在 flowExpand 内）═══════════════
group('E DOM 结构保持');
{
  // frameZoomLayer 必须在 flowExpand 内部（通过 HTML 顺序判断）
  const feIdx = src.indexOf('id="flowExpand"');
  const zlIdx = src.indexOf('id="frameZoomLayer"');
  const feCloseIdx = src.indexOf('</div>', src.indexOf('class="flow-canvas"'));
  ok(feIdx > -1 && zlIdx > feIdx, 'E1: frameZoomLayer 在 flowExpand 之后');

  // frameZoomBody 必须有 flex 居中（让 canvas 自动居中）
  const bodyMatch = src.match(/id="frameZoomBody"[^>]*style="([^"]*)"/);
  ok(bodyMatch && /align-items:\s*center/.test(bodyMatch[1]),
    'E2: frameZoomBody 垂直居中');
  ok(bodyMatch && /justify-content:\s*center/.test(bodyMatch[1]),
    'E3: frameZoomBody 水平居中');
}

// ── 输出 ──────────────────────────────────────────────────────
console.log(lines.join('\n'));
console.log(`\n通过 ${pass} / 失败 ${fail}`);
if (fail) console.log('（失败项见上方 NO 行）');
process.exit(fail ? 1 : 0);
