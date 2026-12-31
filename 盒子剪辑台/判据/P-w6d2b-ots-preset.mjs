#!/usr/bin/env node
/**
 * P-w6d2b-ots-preset.mjs — 第111轮 W6d-2b：
 * 1) 「正反打·近景胸像」配方按经典 OTS 构图收紧：肩后胸像 frameH 1.35、主体三分线 0.30、
 *    显式 fovFloor 12 避免 18° 下限把机位强拉到前景爆框；特写 lane 收紧到 1.15；
 * 2) 四层连续正反打（A OTS → B OTS → A CU → B CU）时间/主体/焦段/距离逐项不变形；
 * 3) cut-player 播放态固定 1.45 成片画幅 letterbox，窄侧栏不再挤压水平 FOV。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
let green = 0, red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
}
function approx(a, b, eps) { return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps; }

const g = await import(pathToFileURL(path.join(ROOT, 'js/cinematic-grammar.js')).href);
const { applyRecipe } = await import(pathToFileURL(path.join(ROOT, 'js/combo-presets.mjs')).href);
const recipe = (await import(pathToFileURL(path.join(ROOT, 'js/combo-recipes/reverse-close.mjs')).href)).default;
const cutSrc = fs.readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');
const presetsSrc = fs.readFileSync(path.join(ROOT, 'js/combo-presets.mjs'), 'utf8');

// —— A. 配方声明 ——
const L = recipe.lanes;
ok(L.length === 4 && L[0].frameH === 1.35 && L[1].frameH === 1.35,
  'A1 过肩胸像两条 lane 收紧到 frameH=1.35');
ok(L[0].framex === 0.30 && L[1].framex === 0.30,
  'A2 过肩主体偏心改 0.30（三分线附近，避开前景头盒）');
ok(L[0].fovFloor === 12 && L[1].fovFloor === 12,
  'A3 过肩两条 lane 显式 fovFloor=12（50–85mm 胸像不被 18° 强拉近）');
ok(L[2].frameH === 1.15 && L[3].frameH === 1.15 && L[2].shotType === 'CLOSE_UP' && L[3].shotType === 'CLOSE_UP',
  'A4 特写两条 lane 收紧到 frameH=1.15，景别仍为 CLOSE_UP');
ok(L[2].distance === 2.0 && L[3].distance === 2.0,
  'A4b 特写两条 lane 显式钉距 distance=2.0（避免运行时 v4 缩放把画幅缩到 0.45 爆框）');
ok(/lane\.fovFloor/.test(presetsSrc) && /const fovFloor/.test(presetsSrc)
  && /lane\.distance/.test(presetsSrc) && /pinnedD/.test(presetsSrc),
  'A5 solveFraming 读取 lane.fovFloor 与 lane.distance（缺省仍回落旧契约）');

// —— B. applyRecipe 四层连续正反打 ——
const ctx = {
  group: { time: 0, duration: 4 },
  leadPos: { id: 'A', x: -1.25, z: 0 },
  supportPos: { id: 'B', x: 1.25, z: 0 },
  sourceNodeId: 'n1',
  sourceNodes: { lead: 'n1', support: 'n2' },
  sourceDurations: [4, 4],
  side: 'left',
};
const plan = applyRecipe(recipe, ctx);
ok(plan.length === 4, 'B1 配方仍产出 4 层副本');
ok(plan.map(s => s.absTime).join(',') === '0.68,1.51,2.34,3.17' && plan.map(s => s.duration).join(',') === '3.32,2.49,1.66,0.83',
  'B2 四层保留底镜开场 0.68s，尾对齐：起播 0.68/1.51/2.34/3.17s、时长 3.32/2.49/1.66/0.83s',
  plan.map(s => `${s.absTime}/${s.duration}`).join(' '));
ok(plan.map(s => `${s.shotType}:${s.subject}:${s.over}`).join('|') === 'OTS_CLOSE:A:B|OTS_CLOSE:B:A|CLOSE_UP:A:null|CLOSE_UP:B:null',
  'B3 四层次序仍为 A过肩 → B过肩 → A特写 → B特写');
ok(approx(plan[0].fov, 16.18, 0.06) && approx(plan[1].fov, 16.18, 0.06)
  && approx(plan[0].distance, 4.75, 0.02) && approx(plan[1].distance, 4.75, 0.02),
  'B4 过肩 lane fov≈16.18°（≈84mm）、dist=4.75（不再被拉到 3.63 爆框）',
  `fov=${plan[0].fov} dist=${plan[0].distance}`);
ok(plan[0].framex === 0.30 && plan[1].framex === -0.30 && plan[2].framex === 0.33 && plan[3].framex === -0.33,
  'B5 半平面/角色镜像后 framex 仍 ±0.30 / ±0.33');
ok(plan[2].distance === 2.0 && plan[3].distance === 2.0
  && approx(plan[2].fov, 32.08, 0.08) && approx(plan[3].fov, 32.08, 0.08),
  'B5b 特写实际写盘 dist=2.0、fov≈32.08（与运行时距离同源，不爆框）',
  `dist=${plan[2].distance} fov=${plan[2].fov}`);
ok(plan[2].az === -2.09 && plan[3].az === 2.09,
  'B5c 特写关系轴方位角仍为 -2.09/+2.09（人物面对面时 30° 拍脸）',
  `az=${plan[2].az}/${plan[3].az}`);
ok(plan.map(s => s.copyOf).join(',') === 'n1,n2,n1,n2',
  'B6 copyOf 仍按角色归属 n1/n2/n1/n2，不串源动作');

// —— C. 经典 OTS 构图几何 ——
const S = { x: -1.25, y: 0, z: 0 };
const O = { x: 1.25, y: 0, z: 0 };
const halfN = g.resolveHalfNormal({ x: 1, z: 0 }, 'left');
const pose = g.resolveShotPose('OTS_CLOSE', S, O, null, null, 'head', plan[0].distance, null, {
  framex: plan[0].framex, fov: plan[0].fov, aspect: 1.45, halfNormal: halfN,
});
ok(pose.reachable === true, 'C1 新参数下过肩求解器可达（不推到远景小人）');
const fwd = norm(sub(pose.lookAt, pose.pos));
const right = norm([-fwd[2], 0, fwd[0]]);
function project(point) {
  const q = sub(point, pose.pos);
  const depth = dot(q, fwd);
  const tanY = Math.tan(pose.fov * Math.PI / 360);
  const tanX = tanY * 1.45;
  return { x: dot(q, right) / (depth * tanX), depth };
}
const dS = project([S.x, 1.7, S.z]).depth;
const dO = project([O.x, 1.7, O.z]).depth;
const tanY = Math.tan(pose.fov * Math.PI / 360);
const subjHeadH = 0.469 / (2 * dS * tanY);
const overHeadH = 0.469 / (2 * dO * tanY);
const subjCenter = project([S.x, 1.7, S.z]).x;
const overCenter = project([O.x, 1.7, O.z]).x;
const sHalf = 0.2345 / (dS * tanY * 1.45);
const oHalf = 0.2345 / (dO * tanY * 1.45);
ok(subjHeadH > 0.30 && subjHeadH < 0.40,
  'C2 被看者头部占画幅高约 1/3，画面比旧 1.7 档接近胸像',
  `${(subjHeadH * 100).toFixed(1)}%`);
ok(overHeadH > 0.58 && overHeadH < 0.76,
  'C3 前景过肩者头部约占画幅 2/3，被边缘裁切但不过分压满',
  `${(overHeadH * 100).toFixed(1)}%`);
ok(approx(subjCenter, 0.30, 0.05) && approx(overCenter, -0.72, 0.05),
  'C4 被看者落右侧三分线、过肩者落左侧边缘固定位',
  `subj=${subjCenter.toFixed(2)} over=${overCenter.toFixed(2)}`);
ok((subjCenter - sHalf) - (overCenter + oHalf) > 0.20,
  'C5 前景头盒右缘与被看者头盒左缘留出安全间隙，不盖脸',
  `gap=${((subjCenter - sHalf) - (overCenter + oHalf)).toFixed(2)}`);
ok(overCenter - oHalf < -0.95,
  'C6 前景过肩者头盒越过画面左缘被裁切（只露局部后脑/肩，不要求完整）',
  `left=${(overCenter - oHalf).toFixed(2)}`);

// C7：真实运行时 subject 带 _anchor（headPivot 世界坐标），anchor 覆盖观察高度时不得把横向偏心拉回中心
const poseA = g.resolveShotPose('OTS_CLOSE', { ...S, _anchor: { x: S.x, y: 1.59, z: S.z } }, O, null, null, 'head', plan[0].distance, null, {
  framex: plan[0].framex, fov: plan[0].fov, aspect: 1.45, halfNormal: halfN,
});
const fwdA = norm(sub(poseA.lookAt, poseA.pos));
const rightA = norm([-fwdA[2], 0, fwdA[0]]);
const qA = sub([S.x, 1.59, S.z], poseA.pos);
const centerA = dot(qA, rightA) / (dot(qA, fwdA) * tanY * 1.45);
ok(approx(centerA, 0.30, 0.04) && approx(poseA.lookAt[1], 1.59, 1e-6),
  'C7 anchor=head 只覆盖观察高度，带 _anchor 后横向偏心仍保持 fx≈0.30',
  `center=${centerA.toFixed(2)} lookY=${poseA.lookAt[1]}`);

// —— D. 固定画幅 letterbox 接线 ——
ok(/FRAME_ASPECT_DEFAULT/.test(cutSrc) && /_renderFilmFrame\s*\(filmMode\)/.test(cutSrc),
  'D1 cut-player 引入 FRAME_ASPECT_DEFAULT 并走 _renderFilmFrame 渲染');
ok(/const filmMode = !!this\.isPlaying/.test(cutSrc)
  && /resolveFilmViewport\(this\.width,\s*this\.height,\s*filmMode\)/.test(cutSrc)
  && /const wantAspect = filmViewport\.aspect/.test(cutSrc),
  'D2 播放/暂停态相机宽高比走工程 format 成片框，停止态恢复自由视口（缺省仍为 1.45）');
ok(/setScissor\s*\(/.test(cutSrc) && /setViewport\s*\(/.test(cutSrc) && /0x000000/.test(cutSrc),
  'D3 画幅外以黑边 letterbox 补齐（scissor/viewport 限定成片框）');

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) {
  console.log('失败项：\n - ' + fails.join('\n - '));
  process.exit(1);
}

function sub(a, b) { return a.map((v, i) => v - b[i]); }
function dot(a, b) { return a.reduce((s, v, i) => s + v * b[i], 0); }
function norm(a) { const l = Math.hypot(...a) || 1; return a.map(v => v / l); }