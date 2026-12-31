#!/usr/bin/env node
/**
 * P-overlap-cuts-selection — 切分点滑杆「选中对象放宽解析」判据（第60轮）
 *
 * 守什么。第54轮的切分点滑杆只在「选中 group/converge 节点本身」时显示，
 *   用户选中汇流动作卡或 F 副本卡时滑杆直接消失 ⇒ 「5点切分滑杆看不到」。
 *   本轮把 _overlapCutsRefresh 的选中解析放宽：
 *     ① 选中 group/converge → 直接用（旧行为）；
 *     ② 选中汇流动作卡（isConvergeAction 为真）→ _nearestConvergeNode(act) 反推所属组；
 *     ③ 选中 F 副本（有 copyOf）→ findNode(copyOf) 回溯来源动作，再反推所属组；
 *     ④ 选中非汇流动作 → 仍隐藏（不放宽到任意节点）；
 *     ⑤ 有组但还没一键生成副本（cluster<2）→ 显示滑杆并提示先去生成，不直接隐藏。
 *
 * 为什么离线可测：_overlapCutsRefresh 是 initOverlapCutsSlider IIFE 内闭包，无法在 node 直调；
 *   但它暴露为 window._overlapCutsRefresh，且函数体在 cut-player.html 源码里。本判据从 HTML
 *   真抽该函数体（花括号配对）+ renderDots 体，用「符号+内容集合」断言解析分支齐全（C7 非行号）。
 *
 * 【第52轮·守点迁移】⑤ 原先四条分支内联在 _overlapCutsRefresh 里，本判据原先直接读它。
 *   此后产品做了一次架构收敛：分支搬进共享函数 window.resolveActiveConvergeGroup(node)，
 *   面板改为一行委托（注释写明「此前 _overlapCutsRefresh 和 selectedConvergeAction（renderCopyLanes 内）
 *   各有一份」）。同一次收敛里 _overlapCutsRefresh 被重写，于是 B 组五条同时红 —— 那是
 *   「判据守实现位置」而非「功能丢失」：四类选中对象仍全部能解析出组，只是解析只有一份了。
 *   守点因此上移到共享解析函数，并新增 B2「面板必须复用共享解析」—— 若将来谁又在面板里
 *   内联一份，B2 会红，而不是靠 B 组读错函数体这种偶然方式暴露。
 *   判据不因此变松：五条正则逐字未改（除 copyOf 一条按新写法收紧为「必须用 node.copyOf 调 findNode」），
 *   只是换了被检查的宿主。
 *
 * 用法：node 判据/P-overlap-cuts-selection.mjs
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

// 从源码抽一个形如 `name(...) { ... }` 的函数体（花括号配对，跳注释/串）
function extractBody(source, sig) {
  const i = source.indexOf(sig);
  if (i < 0) return null;
  const start = source.indexOf('{', i);
  let depth = 0;
  for (let j = start; j < source.length; j++) {
    const ch = source[j];
    if (ch === '/' && source[j + 1] === '/') { while (j < source.length && source[j] !== '\n') j++; continue; }
    if (ch === '/' && source[j + 1] === '*') { j += 2; while (j < source.length && !(source[j] === '*' && source[j + 1] === '/')) j++; continue; }
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch; j++;
      while (j < source.length && source[j] !== q) { if (source[j] === '\\') j++; j++; }
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return source.slice(start + 1, j); }
  }
  return null;
}

group('A 函数体可抽取');
const refreshBody = extractBody(html, 'window._overlapCutsRefresh = function');
ok(refreshBody !== null, '能从 cut-player.html 抽到 _overlapCutsRefresh 真函数体');
const resolveBody = extractBody(html, 'window.resolveActiveConvergeGroup = function');
ok(resolveBody !== null, '能抽到 resolveActiveConvergeGroup 真函数体（共享选中解析）');
const renderBody = extractBody(html, 'function renderDots()');
ok(renderBody !== null, '能抽到 renderDots 真函数体');
if (refreshBody === null || resolveBody === null || renderBody === null) {
  console.log(lines.join('\n')); console.log(`\n通过 ${pass} / 失败 ${fail}`); process.exit(1);
}

group('B 选中对象解析四分支（读共享解析，不读面板内联实现）');
ok(/node\.type\s*===\s*'group'\s*\|\|\s*node\.type\s*===\s*'converge'/.test(resolveBody),
  '① 选中 group/converge 直接作为 C（旧行为保留）');
ok(/player\._isFreeCamNode\(node\)/.test(resolveBody),
  '②③ 识别自由相机/副本节点（_isFreeCamNode 回落入口）');
ok(/player\.findNode\(node\.copyOf\)/.test(resolveBody),
  '③ F 副本经 findNode(copyOf) 回溯来源动作');
ok(/player\.isConvergeAction\(trackId,\s*act\)/.test(resolveBody),
  '② 用 isConvergeAction 判定动作卡是否落在汇流范围');
ok(/player\._nearestConvergeNode\(act\)/.test(resolveBody),
  '②③ 由动作反推所属组 C（_nearestConvergeNode）');

group('B2 面板必须复用共享解析（不许各自内联一份）');
ok(/window\.resolveActiveConvergeGroup\s*\(/.test(refreshBody),
  'B2 _overlapCutsRefresh 调用 resolveActiveConvergeGroup（四分支解析全站只有一份）');

group('C 非汇流动作仍隐藏（不放宽到任意节点）');
ok(/if\s*\(!C\)\s*\{[^}]*display\s*=\s*'none'/.test(refreshBody),
  '④ 解析不到组 C 时 panel 隐藏（非汇流动作不显示）');

group('D 有组但副本未生成：显示并提示，不直接隐藏');
// cluster<2 分支必须 display:block，且 head 提示「先一键生成」
const emptyBranch = refreshBody.match(/if\s*\(!cluster\s*\|\|\s*cluster\.length\s*<\s*2\)\s*\{([\s\S]*?)\n    \}/);
ok(!!emptyBranch, '⑤ 存在 cluster<2 分支');
if (emptyBranch) {
  const b = emptyBranch[1];
  ok(/display\s*=\s*'block'/.test(b), '⑤ cluster<2 时 panel 显示 block（不隐藏）');
  ok(/一键生成/.test(b) && /head\.textContent/.test(b), '⑤ head 提示先一键生成 F1–F4');
}

group('E renderDots 空簇不崩');
ok(/if\s*\(!state\.cluster\)\s*\{/.test(renderBody), 'renderDots 无 cluster 时画占位提示并 return（不读 state.cluster.length）');
ok(/一键生成/.test(renderBody), '占位提示文案出现');

console.log(lines.join('\n'));
console.log('');
console.log(`P-overlap-cuts-selection：${pass} / ${pass + fail}` + (fail ? `　红 ${fail} 条` : '　全绿'));
process.exit(fail ? 1 : 0);
