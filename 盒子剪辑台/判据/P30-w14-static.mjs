#!/usr/bin/env node
// 【第30轮】W14 静态锚判据：6 断言锚定修复代码存在。
// 注意：静态锚只证明代码存在，运行时行为由 _probe_scene_audit.cjs S13 时序采样判定（需 5010）。
import fs from 'node:fs';
let pass = 0, fail = 0; const fails = [];
const ok = (c, m, d) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; fails.push(m + (d ? ' —— ' + d : '')); console.log('  ✗ ' + m + (d ? ' —— ' + d : '')); } };
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

const html = read('cut-player.html');
const js = read('js/cut-player.js');
const ms = read('js/macro-system.js');

// A1 编辑态占用表暴露
ok(html.includes('window._editCharIds = () =>'), 'A1 cut-player.html 暴露 window._editCharIds（EDIT_CHARS 键列表）');
// A2 _applyHandProps 让渡守卫
ok(js.includes('editHeld'), 'A2 cut-player.js _applyHandProps 存在编辑态占用守卫（editHeld）');
ok(/editHeld[^{]*\{[\s\S]{0,200}?if \(!editHeld\)/.test(js) || js.includes('if (!editHeld)'), 'A2b 守卫形式为 if (!editHeld) 跳过写入');
// A3 setTrackVisible 同款守卫
{
  const seg = js.slice(js.indexOf('setTrackVisible(trackId, visible)'), js.indexOf('removeTrack(trackId)'));
  ok(seg.includes('editHeld'), 'A3 setTrackVisible 内含同款让渡守卫', '片段 ' + seg.length + ' 字符');
}
// A4 importMacroLanguage 清真身
{
  const seg = js.slice(js.indexOf('importMacroLanguage(text)'), js.indexOf('importMacroLanguage(text)') + 4000);
  ok(seg.includes('characterMgr.clear()'), 'A4 importMacroLanguage 换工程清 characterMgr（W14-2）');
}
// A5 char-limit 告警
ok(ms.includes("reason: 'char-limit'"), 'A5 macro-system.js 解析层 char-limit 告警（W14-3）');
// A6 addTrackBtn 上限拒点
{
  const seg = html.slice(html.indexOf("getElementById('addTrackBtn')"), html.indexOf("getElementById('addTrackBtn')") + 900);
  ok(seg.includes('>= 3'), 'A6 addTrackBtn 3 人上限拒点（W14-3）');
}
// A7 小地图 move 分支：起点圆点 + 终点人形（人形恰 1 次）
{
  const i0 = html.indexOf("if (item.kind === 'move') {");
  const i1 = html.indexOf("} else if (item.kind === 'fixed') {", i0);
  const seg = html.slice(i0, i1);
  const nAvatar = (seg.match(/drawCharAvatar\(/g) || []).length;
  ok(nAvatar === 1, 'A7 move 分支 drawCharAvatar 恰 1 次（终点；起点降圆点）', '实际 ' + nAvatar);
  ok(seg.includes('drawPoint('), 'A7b move 分支起点走 drawPoint 圆点');
}
// A8 fixed 分支：非当前降圆点
{
  const i0 = html.indexOf("} else if (item.kind === 'fixed') {");
  // 【第52轮·修判据锚失效】此处原文写死 'if (active && isCur) drawFacingArrow' 作切片终点，
  //   而第51轮 P1 已把该行条件改成 `if (active && (isCur || isArmed)) drawFacingArrow`
  //   ⇒ indexOf 返回 -1 ⇒ slice(i0,-1) 吞掉文件后半段，A8/A8b 变成**恒真**（判据自己失效，
  //   看起来"一直绿"，实际什么也没验）。这里锁定现行唯一行文，并在取不到时直接判红。
  const term = 'if (active && (isCur || isArmed)) drawFacingArrow';
  const i1 = html.indexOf(term, i0);
  ok(i1 > i0, 'A8 切片终点可定位（判据锚自身有效）', 'indexOf=' + i1);
  const seg = html.slice(i0, i1);
  ok(seg.includes('isFocus'), 'A8 fixed 分支存在 isFocus 焦点判定（非焦点不画人形）');
  // 【第52轮·P2】非焦点站的可视化由"灰圆点"升级为"小胸像（是谁）+ 锚点圆点（在哪）"，
  //   两条都必须存在于该分支 —— 只画胸像会丢位置语义，只画圆点则回到"分不清是谁"。
  ok(seg.includes('drawMiniBust('), 'A8b fixed 分支非焦点走小胸像（带人物身份色）');
  ok(seg.includes('drawPoint('), 'A8c fixed 分支保留锚点圆点（位置语义不丢）');
}

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败项:'); fails.forEach(f => console.log('  - ' + f)); process.exit(1); }
