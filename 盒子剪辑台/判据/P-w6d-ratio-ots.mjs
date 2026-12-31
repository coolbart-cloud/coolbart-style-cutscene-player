#!/usr/bin/env node
/**
 * P-w6d-ratio-ots.mjs — 第111轮 W6d：
 * 1) MC 服装截面按 Java 视觉模型 0.9375 缩放，纵向仍贴合 V4 pivot；
 * 2) 窄工作台画幅下 OTS_CLOSE 做水平构图补偿，避免前景宽盒盖住主体。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const mcSrc = fs.readFileSync(path.join(ROOT, 'js/mc-outfit.js'), 'utf8');
const grammar = await import(pathToFileURL(path.join(ROOT, 'js/cinematic-grammar.js')).href);

let green = 0, red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
}
function approx(a, b, eps) { return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps; }

ok(/export const MC_JAVA_VISUAL_SCALE\s*=\s*0\.9375/.test(mcSrc),
  'MC 视觉缩放显式固定为 Java 模型 0.9375');
ok(/export const MC_FIT_PX\s*=\s*PX\s*\*\s*MC_JAVA_VISUAL_SCALE/.test(mcSrc),
  'MC 拟合 texel 世界尺寸由 1/16 × 0.9375 派生');
ok(/w\s*=\s*seg\.wPx\s*\*\s*MC_FIT_PX/.test(mcSrc)
  && /d\s*=\s*seg\.dPx\s*\*\s*MC_FIT_PX/.test(mcSrc),
  '盒体宽/深使用拟合尺寸');
ok(/\(seg\.overlayExpandPx\s*\|\|\s*0\.5\)\s*\*\s*MC_FIT_PX/.test(mcSrc),
  'overlay 膨胀量使用同一拟合 texel 尺寸');
ok(/wPx:\s*8,\s*hM:\s*8\s*\*\s*MC_FIT_PX[\s\S]*?cy:\s*0\.144/.test(mcSrc),
  '头高随视觉缩放且 cy 保持头盒底边接躯干顶');
ok(/hM:\s*0\.36/.test(mcSrc) && /hM:\s*0\.39/.test(mcSrc),
  '四肢纵向长度继续贴合 V4 肘膝 pivot，不整体缩放导致接缝');

const A = { x: -1.25, y: 0, z: 0 };
const B = { x: 1.25, y: 0, z: 0 };
function cameraBasis(pose) {
  const fwd = sub(pose.lookAt, pose.pos);
  const z = norm(scale(fwd, -1));
  const x = norm(cross([0, 1, 0], z));
  const y = cross(z, x);
  return { x, y, z };
}
function projectedNdc(pose, point, halfWorldWidth) {
  const { x, y, z } = cameraBasis(pose);
  const q = sub(point, pose.pos);
  const depth = -dot(q, z);
  const tanV = Math.tan(pose.fov * Math.PI / 360);
  const tanH = tanV * pose.aspectUsed;
  const cx = dot(q, x) / (depth * tanH);
  const cy = dot(q, y) / (depth * tanV);
  const halfNdc = halfWorldWidth / (depth * tanH);
  return { depth, cx, cy, left: cx - halfNdc, right: cx + halfNdc };
}
function solve(aspect, opts = {}) {
  const pose = grammar.resolveShotPose(
    'OTS_CLOSE', A, B, null, null, 'head', null, null,
    { aspect, ...opts }
  );
  pose.aspectUsed = aspect;
  return pose;
}

const wide = solve(1.45);
const narrow = solve(0.434);
const portrait = solve(0.7);

ok(wide.fov > 19 && wide.fov < 21, `参考宽画幅 OTS_CLOSE FOV 保持约 20.3°（实测 ${wide.fov.toFixed(2)}）`);
ok(narrow.fov > 55 && narrow.fov <= 75, `窄画幅自动扩大等效取景 FOV（实测 ${narrow.fov.toFixed(2)}）`);
ok(portrait.fov > 35 && portrait.fov < 45, `0.7 中窄画幅补偿居中（实测 ${portrait.fov.toFixed(2)}）`);

const tanHWide = Math.tan(wide.fov * Math.PI / 360) * 1.45;
const tanHNarrow = Math.tan(narrow.fov * Math.PI / 360) * 0.434;
ok(approx(tanHNarrow, tanHWide, 0.018),
  '窄画幅水平半视场补偿回参考宽画幅口径',
  `wide=${tanHWide.toFixed(3)} narrow=${tanHNarrow.toFixed(3)}`);

// MC 头宽拟合后约 8*0.05859375=0.469；取半宽 0.235。
const foregroundHead = projectedNdc(narrow, [B.x, 1.72, B.z], 0.235);
ok(foregroundHead.left > 0.20,
  `前景头盒内边缘离开画面中心安全区（left=${foregroundHead.left.toFixed(2)}）`);
ok(Math.abs(projectedNdc(narrow, [A.x, 1.62, A.z], 0.18).cx) < 0.08,
  '主体头部仍接近画面中央，不被水平补偿甩偏');

const explicit = solve(0.434, { fov: 35 });
ok(approx(explicit.fov, 35, 1e-6), '显式 fov 不被窄画幅自动补偿覆盖');

const helperFallback = grammar.resolveOtsFrameHeightForAspect(1.7, 0);
ok(approx(helperFallback, 1.7, 1e-9), '非法 aspect 回退原框高，不产生 NaN');

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) {
  console.log('失败项：\n - ' + fails.join('\n - '));
  process.exit(1);
}

function sub(a, b) { return a.map((v, i) => v - b[i]); }
function scale(a, s) { return a.map(v => v * s); }
function dot(a, b) { return a.reduce((s, v, i) => s + v * b[i], 0); }
function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function norm(a) { const l = Math.hypot(...a) || 1; return scale(a, 1 / l); }
