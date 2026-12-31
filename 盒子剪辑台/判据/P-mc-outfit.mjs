#!/usr/bin/env node
/**
 * P-mc-outfit — 第111轮 W1/W2 后：MC 服装层结构判据（新契约）。
 *
 * 旧契约（单色方盒 + 固定黑眼 + 手/脚沿用素体）已由用户拍板废弃：
 *   MC 是挂在 76 关节骨骼上的一整套 64×64 UV 服装（base+overlay），
 *   穿 MC 时隐藏全部素体（含掌指/脚趾）与 O 链身体，detach 按 body 状态恢复。
 * UV 数值另见 P-mc-skin-uv；皮肤资产见 P-skin-library。
 *
 * 用法：node 判据/P-mc-outfit.mjs
 */

import fs from 'node:fs';
import path from 'node:path';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');

let pass = 0, fail = 0;
const lines = [];
function group(n) { lines.push(''); lines.push('【' + n + '】'); }
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
const cnt = (s, re) => (s.match(re) || []).length;

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const mc = read('js/mc-outfit.js');
const spec = read('js/mc-skin-spec.js');
const imp = read('js/mc-skin-import.js');
const game = read('js/game.js');
const char = read('js/characters.js');
const macro = read('js/macro-system.js');
const cut = read('cut-player.html');

group('A1 模块导出');
ok(/export function buildMcOutfit\s*\(/.test(mc), '导出 buildMcOutfit');
ok(/export function isMcOutfit\s*\(/.test(mc), '导出 isMcOutfit');
ok(/MC_OUTFIT_KINDS\s*=\s*Object\.freeze\(\[\s*['"]mc['"]\s*\]\)/.test(mc), 'MC_OUTFIT_KINDS=[mc]');

group('A2 十段挂点 + 6+6 肘膝拆分');
['headPivot', 'bodyPivot', 'leftArmPivot', 'rightArmPivot', 'leftForearmPivot', 'rightForearmPivot',
 'leftLegPivot', 'rightLegPivot', 'leftShinPivot', 'rightShinPivot']
  .forEach((p) => ok(new RegExp("pivot:\\s*'" + p + "'").test(mc), `段挂 ${p}`));
ok(cnt(mc, /slice:\s*'upper'/g) === 4, '四肢上段 ×4（肩肘/髋膝）');
ok(cnt(mc, /slice:\s*'lower'/g) === 4, '四肢下段 ×4');
ok(!/MC_EYES/.test(mc), '不再创建固定黑眼盒（脸部由皮肤 UV 给出）');

group('A3 分区/双层/归属标记');
ok(/part:\s*'chest'/.test(mc), '躯干 chest');
ok(/part:\s*'head'/.test(mc), '头 head');
ok(cnt(mc, /part:\s*'upperArm'/g) === 2, 'upperArm ×2');
ok(cnt(mc, /part:\s*'foreArm'/g) === 2, 'foreArm ×2');
ok(cnt(mc, /part:\s*'thigh'/g) === 2, 'thigh ×2');
ok(cnt(mc, /part:\s*'shin'/g) === 2, 'shin ×2');
ok(/mcLayer/.test(mc), '区分 base / overlay 两层 mesh');
ok(/OVERLAY_REGIONS/.test(mc), 'overlay 使用独立第二层 UV 区域');
ok(/alphaTest\s*=\s*0\.5/.test(mc), 'overlay 用 alphaTest 丢弃透明像素');
ok(/mesh\.userData\.partition\s*=\s*'armor'/.test(mc), 'mesh 打 partition=armor');
ok(/mesh\.userData\.mcPart\s*=\s*seg\.part/.test(mc), 'mesh 打 mcPart');
ok(/mesh\.userData\.defaultColor\s*=\s*color/.test(mc), '保留 defaultColor 回退色');

group('A4 贴图换肤与回退');
ok(/from '\.\/mc-skin-spec\.js/.test(mc), '引用 UV 真值模块 mc-skin-spec');
ok(/loadMcSkinTexture/.test(mc), '按皮肤 id 加载纹理');
ok(/wrapper\.userData\.applySkin\s*=\s*applySkin/.test(mc), 'wrapper 暴露 applySkin 钩子');
ok(/mat\.map\s*=\s*tex/.test(mc), '纹理写入材质 map');
ok(/resetToColor/.test(mc), '缺图/空 id 回退分区纯色');
ok(/skinToken/.test(mc), '快速换皮用代际 token 防异步竞态');
ok(/export function normalizeMcSkin/.test(imp), 'mc-skin-import 提供 64×32 规范化');
ok(/NearestFilter/.test(imp), '像素纹理最近邻过滤');
ok(/BASE_REGIONS/.test(spec), 'UV 区域表在 spec 单一真源');

group('A5 全素体显隐与 O 链身体');
ok(/setVoxelBaseHidden\(char,\s*true\)/.test(mc), '挂载时经辅助函数隐藏整个素体');
ok(/setVoxelBaseHidden\(char,\s*false\)/.test(mc), 'detach 时按 body 状态恢复素体');
ok(/char\.setMcBaseHidden\(hidden\)/.test(mc), '辅助函数优先调 characters.setMcBaseHidden');
ok(/__cpBodyWrapper/.test(mc), '处理 male/female O 链身体 wrapper');
ok(/bodyWasActive/.test(mc), '记录挂载前 body 是否接管，detach 决定是否恢复');

group('A6 登记句柄与 detach 资源释放');
ok(/wrapper\.userData\.mc\s*=\s*true/.test(mc), 'wrapper 打 mc 标记（站位同步跳过）');
ok(/wrapper\.userData\.mcMeshes\s*=\s*meshes/.test(mc), '保存 mcMeshes 清单');
ok(/wrapper\.userData\.detach\s*=\s*detach/.test(mc), '挂 detach 闭包');
ok(/m\.parent\.remove\(m\)/.test(mc), '逐段从 pivot 摘除');
ok(/m\.geometry\.dispose\(\)/.test(mc), '释放本实例几何（共享纹理不 dispose）');

group('B1 主页链路');
ok(/buildMcOutfit,\s*isMcOutfit/.test(game), 'game.js import MC 模块');
const applyArmor = game.slice(game.indexOf('_applyArmor(choice)'));
ok(/isMcOutfit\(kind\)/.test(applyArmor), '_applyArmor 判 mc 分支');
ok(/buildMcOutfit\(ch\)/.test(applyArmor), 'mc 调 buildMcOutfit');
ok(/setMcBaseHidden\(true\)/.test(game), '主页挂载后隐藏全素体');
ok(/_clearArmor[\s\S]*setMcBaseHidden\(false\)/.test(game), '主页脱装恢复全素体');
ok(/\[\s*['"]mc['"],\s*['"]MC 方块外观['"]\s*\]/.test(game), '主页下拉含 mc');

group('C1 剪辑台链路');
ok(/buildMcOutfit,\s*isMcOutfit/.test(cut), 'cut-player import MC 模块');
const attach = cut.slice(cut.indexOf('async function attachArmor'));
ok(/isMcOutfit\(kind\)/.test(attach), 'attachArmor 判 mc');
ok(/buildMcOutfit\(ch\)/.test(attach), 'mc 调 buildMcOutfit');
ok(/setMcBaseHidden\(true\)/.test(attach), '摘旧甲后再次压制全素体显隐');
ok(/<option\s+value="mc">MC 方块外观<\/option>/.test(cut), '剪辑台下拉含 value=mc');
const detach = cut.slice(cut.indexOf('function detachArmor'));
ok(/w\.userData && typeof w\.userData\.detach === 'function'/.test(detach), 'detachArmor 优先走 detach 闭包');

group('D1 characters 钩子');
ok(/setMcBaseHidden\s*\(\s*hidden\s*\)\s*\{/.test(char), '新增 setMcBaseHidden 方法');
ok(/Object\.values\(this\._skinParts\)/.test(char), '遍历 _skinParts 全分区（含指节/脚趾）');
ok(/this\.__bodyHidden\s*\?\s*false\s*:\s*true/.test(char), '恢复时遵守 __bodyHidden 守卫');
ok(/obj\.userData\.mc[\s\S]{0,120}applySkin/.test(char), 'setSkin 对 MC wrapper 走 applySkin 而非纯色染色');
ok(/typeof obj\.userData\.detach === 'function'/.test(char), '反注册/销毁仍优先 detach');
ok(/if \(obj\.userData\.mc\) return;/.test(char), '_syncExternalStance 跳过 mc');
ok(/this\.setSkin\(this\.skinName \|\| null\)/.test(char), 'attachExternal 后重放皮肤');

group('E1 宏白名单');
ok(/g === 'none' \|\| g === 'soldier' \|\| g === 'xbot' \|\| g === 'mc'/.test(macro),
  'macro-system 解析白名单含 mc');

console.log('P-mc-outfit — 第111轮 MC 服装（UV 模板化）结构判据');
console.log(lines.join('\n'));
console.log('');
console.log(`合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
