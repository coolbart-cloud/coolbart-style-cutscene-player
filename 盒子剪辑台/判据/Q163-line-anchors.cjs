#!/usr/bin/env node
/**
 * Q163-line-anchors.cjs · 规格书 / 手册关键符号锚点守卫
 *
 * ★ 为什么从 c161-guard.sh 抽出来（第278轮）：原实现是 `"$N" -e "...大段脚本..."`，
 *   双引号内 JS 注释里出现的反引号会被 shell 当作**命令替换**先执行，
 *   stderr 报错而 stdout 仍打印全绿 —— 这是**假绿**。此文件就是落实
 *   「校验逻辑一律写成独立 .cjs，绝不内联 node -e」。
 *
 * ★ 第7轮（rule 8）：判别对象从「行号」改为「符号 + 数量」。
 *   原形态是 [文件, 行号, 正则, 标签]，断言「正则在第 N 行命中」——判别对象是位置。
 *   合法重构（插一行注释）即红；语义改写若留在原行反而绿。误报漏报同时存在。
 *   现形态是 [文件, 正则, 期望命中数, 标签]，断言「正则全文命中 N 次」。
 *   行号降级为输出信息（供文档重锚参考），不再参与判别。
 *   正则逐条收紧到能区分同名兄弟；源码真重复的地方如实写期望 2，不假装唯一。
 *
 * 用法：node 判据/Q163-line-anchors.cjs
 * 退出码：0 全绿 / 1 有漂移
 */
const fs = require('fs');
const path = require('path');

const ROOT = process.cwd();

const CHECKS = [
  // ★ 2026-11-09 期望 1→2：Wave2B 批次（2026-11-08，orbit 有限角度 sweep）新增 seek/预览侧
  //   轨道定位（js/cinematic.js:699，按 revolutions/endAngle 现算 angle 后取 action.height），
  //   与执行层 camera_orbit 派发（js/cinematic.js:2195，action.height 传 cameraCtrl.orbit 第三参）
  //   语义不同、都是真消费点。两处均已逐行核验（:699 在 orbit seek 分支，:2195 在执行层 case）。
  //   行 907 的 `action.height, // 注释` 因尾注释不匹配本正则，仍被排除——「无尾注释」口径不变。
  ['js/cinematic.js', /action\.height,\s*$/m, 2, 'height 真值（orbit seek 定位 + 执行层派发，两处真消费）'],
  ['js/cinematic.js', /action\.radius \?\? 20/, 1, 'radius 真值'],
  // ★ 第33轮·工单B：camera_move 分支改为 `let endLookAt = action.lookAt || …`
  //   （anchor 接线需要条件覆盖缺省 lookAt），正则同步更新，语义不变（move 缺省看向那份）。
  ['js/cinematic.js', /endLookAt = action\.lookAt \|\|/m, 1, 'lookAt（独立成行那份）'],
  ['js/cut-player.js', /node\.launchAz = camDef\.launchAz/, 2, 'addCameraNode 存 launchAz（源码真重复 2 处）'],
  ['js/cut-player.js', /setCameraParam\(nodeId, key, value\)/, 1, 'setCameraParam 定义'],
  ['js/cut-player.js', /for \(const track of this\.tracks\) \{\s*\n\s*const n =/, 1, 'findNode 只扫 tracks'],
  ['js/cinematic-grammar.js', /export const SHOT_DISTANCE/, 1, 'SHOT_DISTANCE 定义'],
  ['js/cinematic-grammar.js', /def\.pos\.riseTotal != null \? def\.pos\.riseTotal/, 1, 'rigParams.rise 消费点'],
  ['cut-player.html', /function sampleNodeCameraTrajectory\(/, 2, '采样器定义（源码真重复 2 处）'],
  ['cut-player.html', /const subj0 = \(\(\) =>/, 1, 'subj0（subject 修复点）'],
  ['cut-player.html', /const basePose = resolveShotPose/, 1, 'basePose（rig 退化根因）'],
  ['cut-player.html', /function setPending\(/, 1, 'setPending'],
  ['cut-player.html', /function deployPendingEdits\(/, 1, 'deployPendingEdits'],
];

let bad = 0;
for (const [f, re, want, label] of CHECKS) {
  const abs = path.join(ROOT, f);
  if (!fs.existsSync(abs)) {
    console.log('  x ' + label + ': 文件不存在 ' + f);
    bad++;
    continue;
  }
  const t = fs.readFileSync(abs, 'latin1');
  const flags = re.flags.includes('m') ? 'gm' : 'g';
  const hits = [...t.matchAll(new RegExp(re.source, flags))];
  const lines = hits.map(h => t.slice(0, h.index).split(/\r\n|\n|\r/).length);
  if (hits.length !== want) {
    console.log('  x ' + label + ': 命中 ' + hits.length + ' 次 / 期望 ' + want + ' 次  行:' + lines.join(','));
    bad++;
  } else {
    console.log('  ok ' + label + '  命中 ' + hits.length + '/' + want + '  行:' + lines.join(','));
  }
}

console.log(bad === 0
  ? '  ok 关键符号锚点全部命中 (' + CHECKS.length + ')'
  : '  x ' + bad + ' 个锚点漂移');

// 附加提示：文件总行数漂移（不判红，只提示）
const SIZE_BASE = {
  'cut-player.html': 12377,
  'js/cut-player.js': 3382,
  'js/cinematic.js': 2444,
  'js/cinematic-grammar.js': null,
};
let drift = [];
for (const [f, base] of Object.entries(SIZE_BASE)) {
  const abs = path.join(ROOT, f);
  if (!fs.existsSync(abs) || base === null) continue;
  const arr = fs.readFileSync(abs, 'utf8').split(/\r\n|\n|\r/);
  const n = arr[arr.length - 1] === '' ? arr.length - 1 : arr.length;
  if (n !== base) drift.push(f + ' ' + base + '->' + n);
}
if (drift.length) console.log('  ! 行数相对基准已变：' + drift.join(' / ') + '（锚点若全中即为纯位移）');

process.exit(bad ? 1 : 0);
