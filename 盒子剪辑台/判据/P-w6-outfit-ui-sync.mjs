#!/usr/bin/env node
/**
 * P-w6-outfit-ui-sync.mjs — 第111轮 W6 真机验收修复的静态接线判据。
 *
 * 守两个浏览器实测问题：
 *  1. MC 皮肤下拉首次切换时永久停在“加载中”：mc 异步清单返回前，旧 legacy
 *     desiredMode 会让续体主动放弃渲染；必须在 await 前声明 mc 目标态/代际。
 *  2. 换装面板写了 track.garment/outfit/body/skin 后，宏编辑器不刷新：
 *     面板提示“已写入宏”，但 textarea 仍停在旧身份行。
 *  3. W6d-3 反向链路：宏编辑器应用文本并重建时间线后，换装面板仍显示旧选项；
 *     macroApply 成功分支必须调用 __cpOutfitPanel.refresh()。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const catalog = fs.readFileSync(path.join(ROOT, 'js/skin-catalog.js'), 'utf8');
const player = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');

let green = 0, red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ' — ' + detail : '')); console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
}

const mcStart = catalog.indexOf("if (mc) {");
const mcAwait = catalog.indexOf('await loadSkinCatalog()', mcStart);
const mcDesiredBeforeAwait = catalog.indexOf("sel.dataset.desiredMode = 'mc'", mcStart);
const mcSeqBeforeAwait = catalog.indexOf('sel.dataset.catalogSeq = String(seq)', mcStart);
ok(mcStart >= 0 && mcAwait > mcStart, '存在 MC 皮肤异步加载分支');
ok(mcDesiredBeforeAwait > mcStart && mcDesiredBeforeAwait < mcAwait,
  'MC 目标态在 await 清单前写入，避免旧 legacy desiredMode 让首次加载放弃渲染');
ok(mcSeqBeforeAwait > mcStart && mcSeqBeforeAwait < mcAwait,
  'MC 请求代际在 await 前写入');
ok(/if \(sel\.dataset\.desiredMode !== 'mc' \|\| Number\(sel\.dataset\.catalogSeq\) !== seq\) return/.test(catalog),
  '异步返回后同时校验目标服装与请求代际，防止快速来回切换覆盖');

const legacyStart = catalog.indexOf('// 同步 legacy 前先作废旧 mc 异步续体。');
ok(legacyStart >= 0 && legacyStart < catalog.indexOf("skinOptionModel('none'", legacyStart),
  'legacy 同步在计算模型前作废旧 MC 续体');
ok(/sel\.dataset\.desiredMode = 'legacy'/.test(catalog), 'legacy 分支显式写入目标态');

function sliceBetween(startMarker, endMarker) {
  const s = player.indexOf(startMarker);
  if (s < 0) return '';
  const e = endMarker ? player.indexOf(endMarker, s) : -1;
  return player.slice(s, e > s ? e : s + 2500);
}

const helper = sliceBetween('function syncMacroAfterOutfitMutation()', 'trackSel.addEventListener');
ok(/refreshMacroEditor\(\)/.test(helper), '换装面板提供宏编辑器刷新薄封装');

const armorHandler = sliceBetween("armorSel.addEventListener('change'", "// 素体三型");
ok(/track\.garment = armorSel\.value/.test(armorHandler)
  && /paint\(\);\s*syncMacroAfterOutfitMutation\(\)/.test(armorHandler),
  '服装 change 写 track.garment 后刷新宏编辑器');

const bodyHandler = sliceBetween("if (bodySel) bodySel.addEventListener('change'", 'seg.addEventListener');
ok(/track\.body = bodySel\.value/.test(bodyHandler)
  && /paint\(\);\s*syncMacroAfterOutfitMutation\(\)/.test(bodyHandler),
  '素体 change 写 track.body 后刷新宏编辑器');

const outfitHandler = sliceBetween("seg.addEventListener('click'", 'if (skinSel) skinSel.addEventListener');
ok(/track\.outfitState = Number/.test(outfitHandler)
  && /paint\(\);\s*syncMacroAfterOutfitMutation\(\)/.test(outfitHandler),
  '三态按钮写 outfitState 后刷新宏编辑器');

const skinHandler = sliceBetween("if (skinSel) skinSel.addEventListener('change'", 'if (poseSeg)');
ok(/track\.skin = skinSel\.value/.test(skinHandler)
  && /paint\(\);\s*syncMacroAfterOutfitMutation\(\)/.test(skinHandler),
  '皮肤 change 写 track.skin 后刷新宏编辑器');

const macroApplyHandler = sliceBetween("document.getElementById('macroApplyBtn').addEventListener('click'", "} catch (e) {");
ok(/player\.applyMacroTextPreservingScheduling\(text\)/.test(macroApplyHandler),
  '宏应用按钮通过当前工程 sidecar 保留入口重建时间线（内部仍走宏解析/导入内核）');
ok(/refreshAll\(\);[\s\S]*__cpOutfitPanel\.refresh\(\)/.test(macroApplyHandler),
  '宏导入并 refreshAll 后反向刷新换装面板，避免下拉停在旧服装/皮肤');
ok(/catch \(outfitRefreshErr\)/.test(macroApplyHandler), '换装面板刷新异常不能让成功的宏导入进入解析失败分支');

ok(!/姿势按钮与皮肤下拉\*\*不写宏/.test(player), '旧“皮肤不写宏”注释已移除，避免与 W5 身份 token 契约矛盾');

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) {
  console.log('失败项：\n - ' + fails.join('\n - '));
  process.exit(1);
}
