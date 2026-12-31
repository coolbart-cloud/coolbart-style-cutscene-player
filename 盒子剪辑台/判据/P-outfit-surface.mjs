#!/usr/bin/env node
/**
 * P-outfit-surface — 换装入口「能力面」判据（第 7 轮 W-03 落地后新建）
 *
 * 守什么。守的是**换装这件事从哪儿够得着，以及够得着的时候它是不是同一个东西**。
 *
 *   v4 之前，换装/换肤/姿态三段控件只注入 `#studioEquipPanel`，用户必须先
 *   「进入影棚 → 建造模式 → 👕 装备」才摸得到。做镜头时看不见角色穿什么 ——
 *   这是验收线 A（功能可见性）上的缺口，W-03 就是它。
 *
 * 为什么本判据不拉 server、不开浏览器。
 *   它守的全部是**源码层面的结构不变量**：入口在不在、控件是不是只有一份、
 *   建库时有没有先落位、盔甲有没有登记归属。这些都能从源码文本判定，
 *   不需要一像素、不需要一次点击。浏览器侧的对应实测在 `03-UI缺口工单.md`
 *   的 W-03 节（CDP 三关 + 盔甲四态），那条是「本判据守的这些结构真的能跑」。
 *   两件事分开：本判据守「结构没被改坏」，工单记录守「结构当时确实跑通」。
 *
 * 口径要点（都是踩过的坑）。
 *
 *   ① 不能复制 DOM。`#v4OutfitControls` 里的 select/button 靠**固定 id** 取到并绑事件
 *      （`outfit-panel.js:_bindArmorSelect` 用 `getElementById('armorSelect')`）。
 *      复制第二份 = 重复 id，事件只会绑到第一份，第二份变成「看得见、点不动」的假控件。
 *      所以 A3 断言「创建点只有一处」，这一条红了就意味着有人复制了一份 DOM。
 *
 *   ② 建库路径必须显式传节点。首版 `_mountOutfitControls` 内部用
 *      `getElementById('v4OutfitControls')` 取节点，但首次建库时该节点还没进文档 ⇒
 *      取回 null ⇒ 返回 false ⇒ `_buildOutfitControls` 直接放弃初始化（静默无控件）。
 *      A4 守的就是「建库路径带第二个参数」。
 *
 *   ③ 旧入口不许删。影棚里的「👕 装备」是建造工作流的一部分（换装 + 装备槽并列）。
 *      W-03 要求的是「加一条主界面入口」，不是「把换装从影棚里搬走」。
 *
 *   ④ 盔甲 wrapper 挂在 scene 上（靠骨骼世界矩阵跟随，不能塞进 char.group），
 *      但必须登记归属。`characterMgr.spawn()` 对同 id 是 `if (has(id)) remove(id)`，
 *      重建主角（回放 / 换角都会走）时若不摘旧盔甲 ⇒ 场景留下指向已销毁骨骼的孤儿网格，
 *      而 `_armorWrapper` 仍非空、下拉框仍显示 xbot ⇒ **界面说穿了、场景里是裸体素**。
 *      A6/A7 守这一组。
 *
 * 断言清单（9 条）。
 *   A1 主界面入口三件套齐（`#charPanelBtn` / `#charPanel` / `#charPanelBody`）
 *   A2 影棚旧入口未删（`#studioEquipBtn` / `#studioEquipPanel` / `#studioEquipList`）
 *   A3 控件单实例：`index.html` 不含 `v4OutfitControls`（静态壳里不许预置一份），
 *      且 `js/game.js` 里给 `wrap.id` 赋 `v4OutfitControls` 的位置只有一处
 *   A4 建库路径显式把节点传给落位函数（`_mountOutfitControls(null, wrap)`），
 *      而不是靠函数内部 `getElementById`
 *   A5 落位函数两条路径都在：显式 host（搬家）与 null（回默认归宿，插在装备槽列表前）
 *   A6 盔甲登记归属：`_attachArmorWrapper` 内调 `attachExternal`，并保存反注册闭包
 *   A7 主角重建前摘盔甲：`characterMgr.spawn` 包装里对 `_mainCharId` 调 `_clearArmorWrapperOnly`，
 *      且摘掉后调 `_resetArmorUIAfterRebuild` 把界面回位
 *   A8 两个入口都接到同一份控件：主界面 open 迁到 `#charPanelBody`，影棚 toggle 迁回默认归宿
 *   A9 落位失败要大声：`_buildOutfitControls` 在落位失败时 `return`（不留半初始化的 OutfitPanel）
 *
 * 用法：node 判据/P-outfit-surface.mjs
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

const htmlPath = path.join(ROOT, 'index.html');
const gamePath = path.join(ROOT, 'js', 'game.js');
const cssPath = path.join(ROOT, 'styles', 'main.css');

for (const p of [htmlPath, gamePath, cssPath]) {
  if (!fs.existsSync(p)) {
    console.log('NO  缺文件：' + path.relative(ROOT, p));
    process.exit(1);
  }
}
const html = fs.readFileSync(htmlPath, 'utf8');
const game = fs.readFileSync(gamePath, 'utf8');
const css = fs.readFileSync(cssPath, 'utf8');

group('A1 主界面入口三件套');
ok(/id="charPanelBtn"/.test(html), 'index.html 有 #charPanelBtn（主界面换装入口）');
ok(/id="charPanel"/.test(html), 'index.html 有 #charPanel（浮层容器）');
ok(/id="charPanelBody"/.test(html), 'index.html 有 #charPanelBody（控件宿主）');
ok(/id="charPanelBtn"[^>]*class="ctrl-btn"|class="ctrl-btn"[^>]*id="charPanelBtn"/.test(html),
  '#charPanelBtn 用 .ctrl-btn（与镜头面板按钮同级，说明它真的在主控制栏里）');

group('A2 影棚旧入口未删');
ok(/id="studioEquipBtn"/.test(html), '#studioEquipBtn 仍在（影棚建造工作流的入口）');
ok(/id="studioEquipPanel"/.test(html), '#studioEquipPanel 仍在');
ok(/id="studioEquipList"/.test(html), '#studioEquipList 仍在（装备槽列表，W-03 负向判据）');

group('A3 控件单实例');
ok(!/id\s*=\s*["']v4OutfitControls["']/.test(html),
  'index.html 没有 id="v4OutfitControls" 的元素（静态壳里不许预置一份，否则必然重复 id；注释里提到这个名字不算）');
ok(cnt(game, /wrap\.id\s*=\s*'v4OutfitControls'/) === 1,
  'game.js 里 wrap.id = v4OutfitControls 只有一处',
  '实际 ' + cnt(game, /wrap\.id\s*=\s*'v4OutfitControls'/));

group('A4 建库路径显式传节点');
ok(/_mountOutfitControls\(\s*null\s*,\s*wrap\s*\)/.test(game),
  '_buildOutfitControls 用 _mountOutfitControls(null, wrap) 落位（节点还没进文档，getElementById 取不到）');

group('A5 落位函数两条路径');
ok(/_mountOutfitControls\s*\(\s*host\s*,\s*node\s*\)/.test(game),
  '_mountOutfitControls(host, node) 签名带 node 参数');
ok(/const\s+wrap\s*=\s*node\s*\|\|\s*document\.getElementById\('v4OutfitControls'\)/.test(game),
  '取节点逻辑：优先用传入的 node，再次搬家才按 id 取');
ok(/studioPanel\.insertBefore\(\s*wrap\s*,\s*studioList\s*\)/.test(game),
  '默认归宿插在 #studioEquipList 之前（保持原位置，不改装备槽顺序）');

group('A6 盔甲登记归属');
const attachFn = game.slice(game.indexOf('_attachArmorWrapper('));
const attachBody = attachFn.slice(0, attachFn.indexOf('\n  _clearArmor('));
ok(/attachExternal\s*\(/.test(attachBody),
  '_attachArmorWrapper 调了 ch.attachExternal（盔甲挂 scene 但归属该角色）');
ok(/_armorUnregister\s*=\s*ch\.attachExternal/.test(attachBody),
  '保存反注册闭包 _armorUnregister');
ok(/this\._armorUnregister\s*\(\s*\)/.test(game),
  '_clearArmorWrapperOnly 里执行反注册（不留悬空闭包）');

group('A7 重建前摘盔甲 + 界面回位');
const spawnIdx = game.indexOf('this.characterMgr.spawn = ');
const spawnBody = game.slice(spawnIdx, spawnIdx + 1400);
ok(spawnIdx > 0, '找到 characterMgr.spawn 的包装函数');
ok(/_clearArmorWrapperOnly\s*\(\s*\)/.test(spawnBody),
  'spawn 包装里先摘旧盔甲（否则重建后留孤儿网格、界面却仍显示已穿）');
ok(/id\s*===\s*this\._mainCharId/.test(spawnBody), '只对主角色做摘除');
ok(/_resetArmorUIAfterRebuild\s*\(\s*\)/.test(spawnBody),
  '摘掉后调 _resetArmorUIAfterRebuild 把下拉框与文案回位（验收线 B）');
ok(/_resetArmorUIAfterRebuild\s*\(\s*\)\s*\{[\s\S]{0,400}sel\.value\s*=\s*'none'/.test(game),
  '_resetArmorUIAfterRebuild 把 #armorSelect 回位到 none 选项（W-10 后首项值是 none，置空会得到 selectedIndex=-1 的空显示）');

group('A8 双入口接同一份控件');
ok(/_mountOutfitControls\(document\.getElementById\('charPanelBody'\)\)/.test(game),
  '主界面 open 时迁到 #charPanelBody');
ok(/if\s*\(id\s*===\s*'studioEquipPanel'\)\s*\{[\s\S]{0,400}_mountOutfitControls\(null\)/.test(game),
  '影棚 toggle 打开 studioEquipPanel 时迁回默认归宿');
ok(/const\s+close\s*=\s*\(\)\s*=>\s*\{[\s\S]{0,200}_mountOutfitControls\(null\)/.test(game),
  '主界面 close 时也迁回默认归宿（不把节点留在隐藏面板里）');

group('A9 落位失败要大声');
ok(/if\s*\(!this\._mountOutfitControls\(null,\s*wrap\)\)\s*\{[\s\S]{0,300}return;/.test(game),
  '落位失败直接 return（不留半初始化状态：OutfitPanel 会在取不到节点时静默绑不上事件）');
ok(/换装控件无宿主可挂/.test(game), '落位失败有可读告警，不是静默吞掉');

group('A10 换装写进宏（W-10）');
ok(/['"]none['"]\s*,\s*['"]占位方块（裸体素）['"]/.test(game),
  'armorSelect 首项值是 none（不是空字符串 —— 空值写进宏会变成 garment= 被正则静默丢弃）');
ok(!/\[\['',\s*'占位方块/.test(game), 'armorSelect 不再用空字符串当"无"');
ok(/_applyArmor\s*\(choice\)\s*\{[\s\S]{0,400}choice\s*!==\s*'none'/.test(game),
  '_applyArmor 把空值与 none 归一到同一口径');
ok(/_injectGarmentIntoMacro\s*\(text\)\s*\{/.test(game), '存在 _injectGarmentIntoMacro');
ok(/if\s*\(kind\s*===\s*'none'\)\s*return\s*\{\s*text,\s*changed:\s*false,\s*reason:\s*'sparse'\s*\}/.test(game),
  '稀疏：选「占位方块」直接返回原文（没碰过换装的用户宏逐字节不变）');
ok(/reason:\s*'already-has-garment'/.test(game),
  '不覆盖手写：段里已有 garment= 就跳过并如实告知');
ok(/kind\s*!==\s*'soldier'\s*&&\s*kind\s*!==\s*'xbot'\s*&&\s*kind\s*!==\s*'mc'/.test(game),
  '取值白名单：只写 soldier/xbot/mc（与 macro-system 解析口径一致）');
ok(/_injectGarmentIntoMacro\(text\)/.test(game.slice(0, game.indexOf('_injectGarmentIntoMacro(text) {'))),
  '投递入口 _openCutPlayerAndImport 真的调了注入（不是只定义不接线）');

group('附带 CSS');
ok(/\.char-panel\s*\{[\s\S]{0,120}right:\s*\d+px/.test(css), '.char-panel 单独落位（不与镜头面板重叠）');

console.log('P-outfit-surface — 换装入口能力面');
console.log(lines.join('\n'));
console.log('');
console.log(`合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
