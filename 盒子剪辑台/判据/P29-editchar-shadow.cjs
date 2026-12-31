#!/usr/bin/env node
// P29-editchar-shadow：替身×真身重影修正判据（第29轮·F3，静态锚）。
// 病灶（第29轮盘查）：seek/暂停后开小地图，syncEditCharacters 无条件建替身 ⇒ 真身+替身同场
//   （时间头在动作起点时同位重叠，129轮注释自述的「同位置两个人」）。
// 修法（cut-player.html minimapModule）：替身在场 ⇒ 隐藏真身（visible=false）；
//   恢复必须覆盖全部三条清理路径，恢复值尊重 track.visible 勾选：
//     ① syncEditCharacters 清理分支（track 被删 / want 集合外）
//     ② clearEditCharacters（关图 / play / applyTlSeek 走这条，绕过①，漏恢复=真身永久隐身）
//     ③ _restoreLiveVisibility 恢复值 = track.visible !== false（不无脑 true）
// 「跳过建替身」方案已被复盘否决：会回归第128轮「改了却看不到」（拖点反馈链依赖替身位姿）。
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'cut-player.html'), 'utf8');

let pass = 0, fail = 0; const fails = [];
const ok = (cond, msg) => { if (cond) pass++; else { fail++; fails.push(msg); } };
const count = (hay, needle) => hay.split(needle).length - 1;

// —— S1 隐藏真身（替身在场时） ——
{
  ok(count(html, '【第29轮·F3】替身在场 ⇒ 隐藏播放态真身') === 1, 'S1a syncEditCharacters 隐藏真身带第29轮标注');
  ok(count(html, "if (_live && _live.group) _live.group.visible = false;") === 1, 'S1b 隐藏写入恰 1 处');
  ok(count(html, 'p.characterMgr.get(track.id) : null;') >= 1, 'S1c 按 track.id 取真身');
}

// —— S2 恢复函数本体（尊重 track.visible） ——
{
  ok(count(html, 'function _restoreLiveVisibility(id)') === 1, 'S2a 恢复函数定义恰 1 处');
  ok(count(html, 'live.group.visible = tr ? tr.visible !== false : true;') === 1,
    'S2b 恢复值尊重轨道显隐勾选（不无脑 true）');
  ok(count(html, '【第29轮·F3】恢复播放态真身可见性') === 1, 'S2c 恢复函数带第29轮标注');
}

// —— S3 三条恢复路径全部接线 ——
{
  ok(count(html, '_restoreLiveVisibility(id);   // 【第29轮·F3】恢复路径①：sync 清理分支') === 1,
    'S3a 路径① syncEditCharacters 清理分支');
  ok(count(html, '_restoreLiveVisibility(id);   // 【第29轮·F3】恢复路径②：clearEditCharacters') === 1,
    'S3b 路径② clearEditCharacters（关图/play/applyTlSeek 共用）');
  ok(count(html, '_restoreLiveVisibility(') === 3, 'S3c 恢复调用恰 3 处（定义外 2 调用点；再多=新清理路径必须补恢复）',
    '实际 ' + count(html, '_restoreLiveVisibility('));
}

// —— S4 设计前提锚（防止有人把方案改回「跳过建替身」） ——
{
  ok(count(html, '跳过建替身的方案被否') === 1, 'S4a 隐藏方案注释含否决记录（防方案回退）');
  ok(count(html, 'function clearEditCharacters()') === 1, 'S4b clearEditCharacters 定义在位');
  // 关闭小地图走 clearEditCharacters（closeMinimap 内既有调用，此处锚其存在）
  ok(/function closeMinimap\(\) \{[\s\S]{0,200}?clearEditCharacters\(\);/.test(html), 'S4c closeMinimap 经 clearEditCharacters 清理（恢复路径②覆盖）');
}

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`P29-editchar-shadow：${pass} / ${pass + fail}${fail ? '　' + fail + ' 红' : '　全绿'}`);
if (fail) { console.log('失败项:\n  - ' + fails.join('\n  - ')); process.exit(1); }
process.exit(0);
