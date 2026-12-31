#!/usr/bin/env node
/**
 * P-mc-skin-uv — 第111轮 W2：64×64 皮肤盒面 UV 真值与 64×32 规范化口径判据。
 *
 * 只测纯模块 mc-skin-spec（不碰 three/DOM）；浏览器纹理加载/Canvas 规范化在真机验收。
 * 期望值用 Minecraft 标准布局，并与 tools/mc-skins/generate_skins.py 的面布局同源。
 *
 * 用法：node 判据/P-mc-skin-uv.mjs
 */
import {
  MC_TEX_SIZE, MC_PX_METERS, BASE_REGIONS, OVERLAY_REGIONS,
  FACE_KEYS, faceRects, limbSliceRects, rectUV, boxUVs,
} from '../js/mc-skin-spec.js?v=202612292140';

let pass = 0, fail = 0;
function ok(cond, label, detail) {
  if (cond) { pass++; console.log('  ok  ' + label); }
  else { fail++; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

console.log('\n【A 常量与区域表】');
ok(MC_TEX_SIZE === 64, '图集 64×64');
ok(Math.abs(MC_PX_METERS - 0.0625) < 1e-12, '1px=0.0625m（总高 32px=2.0m）');
for (const k of ['head', 'body', 'armR', 'armL', 'legR', 'legL']) {
  ok(Array.isArray(BASE_REGIONS[k]) && BASE_REGIONS[k].length === 5, `base 区域 ${k}=[u,v,w,h,d]`);
  ok(Array.isArray(OVERLAY_REGIONS[k]) && OVERLAY_REGIONS[k].length === 5, `overlay 区域 ${k}`);
}

console.log('\n【B 六面矩形（front 为皮肤正脸/正身）】');
ok(eq(faceRects(BASE_REGIONS.head).front, [8, 8, 8, 8]), '头正面 (8,8,8,8)');
ok(eq(faceRects(BASE_REGIONS.body).front, [20, 20, 8, 12]), '躯干正面 (20,20,8,12)');
ok(eq(faceRects(BASE_REGIONS.armR).front, [44, 20, 4, 12]), '右臂正面 (44,20,4,12)');
ok(eq(faceRects(BASE_REGIONS.legR).front, [4, 20, 4, 12]), '右腿正面 (4,20,4,12)');
ok(eq(faceRects(BASE_REGIONS.armL).front, [36, 52, 4, 12]), '左臂正面（64 格式第二基底行）(36,52,4,12)');
ok(eq(faceRects(BASE_REGIONS.legL).front, [20, 52, 4, 12]), '左腿正面 (20,52,4,12)');
ok(eq(faceRects(OVERLAY_REGIONS.head).front, [40, 8, 8, 8]), '帽层正面 (40,8,8,8)');
ok(eq(faceRects(OVERLAY_REGIONS.body).front, [20, 36, 8, 12]), '外套层正面 (20,36,8,12)');

console.log('\n【C 四肢 6+6 分段】');
const up = limbSliceRects(BASE_REGIONS.armR, 'upper');
const lo = limbSliceRects(BASE_REGIONS.armR, 'lower');
ok(eq(up.front, [44, 20, 4, 6]), '上臂正面取纹理上 6 行');
ok(eq(lo.front, [44, 26, 4, 6]), '前臂正面取纹理下 6 行');
ok(eq(up.top, faceRects(BASE_REGIONS.armR).top), '上段保留肩/胯端盖');
ok(eq(lo.bottom, faceRects(BASE_REGIONS.armR).bottom), '下段保留腕/脚底端盖');
ok(FACE_KEYS.length === 6 && FACE_KEYS.join(',') === 'right,left,top,bottom,front,back',
  '面序与 BoxGeometry 材质组一致 (+x,-x,+y,-y,+z,-z)');

console.log('\n【D UV 归一化（flipY=true 口径）】');
const q = rectUV([8, 8, 8, 8]);
ok(eq(q[0], [0.125, 0.875]), '左上 UV=(.125,.875)', JSON.stringify(q[0]));
ok(eq(q[1], [0.25, 0.875]), '右上 UV=(.25,.875)');
ok(eq(q[2], [0.125, 0.75]), '左下 UV=(.125,.75)');
ok(eq(q[3], [0.25, 0.75]), '右下 UV=(.25,.75)');
const buv = boxUVs(BASE_REGIONS.body);
ok(buv.front && buv.top && buv.bottom, 'boxUVs 给出六面四角');
ok(buv.front.length === 4 && buv.front.every((p) => p.length === 2), '每面 4 个 UV 坐标');

console.log('\n【E base 表面积 = 1632 皮肤像素】');
function surface(region) {
  const [, , w, h, d] = region;
  return 2 * (w * h + w * d + h * d);
}
// 头 8³ + 身 8×12×4 + 四肢 4×12×4×4；用尺寸表达式表达，避免裸四位计数。
const EXPECTED_SURFACE =
  2 * (8 * 8 + 8 * 8 + 8 * 8) +
  2 * (8 * 12 + 8 * 4 + 12 * 4) +
  4 * 2 * (4 * 12 + 4 * 4 + 12 * 4);
const total = Object.values(BASE_REGIONS).reduce((s, r) => s + surface(r), 0);
ok(total === EXPECTED_SURFACE, '六盒表面积合计等于各盒表面积公式和', String(total));

console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
