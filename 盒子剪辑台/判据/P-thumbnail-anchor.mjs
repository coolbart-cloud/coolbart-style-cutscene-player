#!/usr/bin/env node
/**
 * P-thumbnail-anchor — 三帧缩略图按锚点取景（不藏角色）判据（第62轮）
 *
 * 守什么。第48轮已知限制：三帧缩略图 renderCardFrames 在 per-frame seek 循环**之前**用
 *   编辑态 track 位置算死静态机位，锚点世界坐标须 live 关节 seek 到 t 才能解析 ⇒ 锚点没生效 ⇒
 *   相机瞄身体中心 ⇒ 框太宽把旁边角色拍进来（缩略图里角色变多）。
 * 本轮真修（不藏 char.group.visible）：
 *   ① frame-render.js 引入 resolveAnchorWorldPosition（复用，不改其算法）；
 *   ② renderCardFrames 在 seek(t) 之后、渲染之前，对静态相机按 card.anchor 现算锚点世界坐标
 *      作 lookAt（动态相机仍走 read()，互不干扰）；
 *   ③ 调用点把 node.anchor 带进 card（action 与 copy/free 两路）；
 *   ④ 红线：不碰 resolveShotPose/computeAxis 机位数学，不改主播放器，不藏角色。
 *
 * 用法：node 判据/P-thumbnail-anchor.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const countOf = (h, n) => (h ? h.split(n).length - 1 : -1);

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}

const fr = read('js/frame-render.js');
const html = read('cut-player.html');

group('A frame-render 引入并复用锚点解析');
ok(/resolveAnchorWorldPosition/.test(fr), 'A1: frame-render.js 引用 resolveAnchorWorldPosition');
// 版本戳（?v=YYYYMMDDHHmm）与裸路径指向同一模块，断言允许其后跟可选查询串。
ok(/import\s*\{[^}]*resolveAnchorWorldPosition[^}]*\}\s*from\s*['"]\.\/cinematic-grammar\.js(?:\?[^'"]*)?['"]/.test(fr),
  'A2: 从 cinematic-grammar.js 导入（复用，不新写解析）');

group('B seek 后现算锚点 lookAt（静态相机）');
// 定位 renderCardFrames 函数体
const i = fr.indexOf('export function renderCardFrames');
const body = fr.slice(i, fr.indexOf('\n}\n', i));
ok(/else if \(card\.anchor/.test(body),
  'B1: 静态相机分支在 seek 后判 card.anchor（与动态 read() 并列）');
ok(/resolveAnchorWorldPosition\(char,\s*card\.anchor\)/.test(body),
  'B2: seek 后用 resolveAnchorWorldPosition 把 anchor 解析成世界坐标');
ok(/shotCam\.lookAt\(new THREE\.Vector3\(aw\.x,\s*aw\.y,\s*aw\.z\)\)/.test(body),
  'B3: 锚点世界坐标作 lookAt（特写=头 ⇒ 头部居中）');
// 必须在 seek(t) 之后：锚点块要出现在 timeline.seek(t) 之后
const seekPos = body.indexOf('timeline.seek(t)');
const anchorPos = body.indexOf('else if (card.anchor');
ok(seekPos >= 0 && anchorPos > seekPos,
  'B4: 锚点解析在 timeline.seek(t) 之后（live 关节态）', `seek@${seekPos} anchor@${anchorPos}`);

group('C 调用点把 anchor 带进 card');
ok(/kind:\s*'action'[^}]*anchor:\s*node\.anchor/.test(html),
  'C1: 动作卡 card 带 anchor: node.anchor');
ok(/kind:\s*isFreeCam\s*\?\s*'free'\s*:\s*'copy'[^}]*anchor:\s*node\.anchor/.test(html),
  'C2: 副本/自由卡 card 带 anchor: node.anchor');

group('D 红线：不藏角色、不动机位数学');
ok(!/char\.group\.visible\s*=\s*false/.test(fr),
  'D1: 缩略图管线不藏 char.group.visible');
ok(!/function resolveShotPose/.test(fr),
  'D2: frame-render 不重写 resolveShotPose（只调用）');
ok(!/function computeAxis/.test(fr) && !/computeAxis\(/.test(fr),
  'D3: frame-render 不定义也不调用 computeAxis（仅注释提及红线）');

console.log(lines.join('\n'));
console.log('');
console.log(`P-thumbnail-anchor：${pass} / ${pass + fail}` + (fail ? `　红 ${fail} 条` : '　全绿'));
process.exit(fail ? 1 : 0);
