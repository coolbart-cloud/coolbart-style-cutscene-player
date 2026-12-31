#!/usr/bin/env node
/**
 * P-copy-anchor-ui.mjs — 第48轮：副本「机位副本(copy)」锚点三处缺口的回归守护。
 *
 * 守什么（根因回归，不是表面删改）：
 *   背景：锚点系统（ANCHOR_GROUPS / resolveAnchorWorldPosition / cameraOfCopy 读 anchor /
 *     cinematic.js camera_cut 注入 subject._anchor）早已齐全。但副本路径漏了三处 UI/投影：
 *     (a) initCopyPoseUI 副本快速编辑区能调景别/方位/距离/俯仰/焦段，唯独没有锚点下拉；
 *     (b) drawCopyCamMarkers 只画机位点 + 10px 朝向短线，没有普通动作 drawCameraMarker
 *         那条「机位→被框主体」的青色虚线；
 *     (c) frame-render.js _subjectXZ 只返 {x,z} 不带 _anchor —— 本轮判为已知限制
 *         （静态机位在 per-frame seek 之前一次算死，live 关节未 seek 到 refTime，干净接入
 *         要么读旧关节要么中途 seek 共享时间轴），不在本判据内强行断言修复。
 *
 * 本判据全部为源码静态守护（不用行号，C7）：
 *   A 组 · 副本快速编辑区锚点下拉（缺口 a）：
 *     A1 动态编辑区内 createElement 出 id=copyPoseAnchor 的 select；
 *     A2 fillAnchorSelect 的选项单一真源是 ANCHOR_GROUPS（Object.entries 遍历），
 *         不在副本区另写一份锚点 id 清单（C8）；
 *     A3 选中后经既有 applyEnum('anchor', …) 写回（与景别/焦段同一条写入口）；
 *     A4 renderRow 回显 node.anchor；
 *     A5 锚点行插在 #camCopyPoseHint 之前（动态注入，不在 ~2060 附近插静态 HTML）。
 *   B 组 · 小地图副本机位→主体虚线（缺口 b）：
 *     B1 旧的 10px 朝向短线（ux*6 / ux*16）已删除；
 *     B2 改画到 lookAt 点 l 的完整虚线（setLineDash([3,3]) + lineTo(l.x,l.y)）；
 *     B3 视觉对齐普通动作：有效副本用青色 rgba(34,211,238,0.45)；
 *     B4 落点直接用 computeCopyCamMarkers 已算出的 lookX/lookZ（静态分支 = basePose.lookAt，
 *         早已在 sampleNodeCameraTrajectory 内把 anchor 解析进 subjForPose._anchor），
 *         不在 drawCopyCamMarkers 里另起 resolveAnchorWorldPosition（避免第二份解析，C8）；
 *     B5 回归：副本机位点（arc）与 F 标签仍在。
 *
 * 用法：node 判据/P-copy-anchor-ui.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');
const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');

let pass = 0, fail = 0;
const lines = [];
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
const countOf = (needle) => html.split(needle).length - 1;

// initCopyPoseUI IIFE 区段（按函数名圈定，不按行号）：
const poseStart = html.indexOf('(function initCopyPoseUI()');
const poseEnd = html.indexOf('})();', poseStart);
const pose = poseStart >= 0 ? html.slice(poseStart, poseEnd) : '';

// ══ A 组 · 副本快速编辑区锚点下拉 ════════════════════════
lines.push('【A 副本快速编辑区锚点下拉】');
ok(pose.length > 0, 'A0 initCopyPoseUI IIFE 区段可定位', 'len=' + pose.length);

ok(countOf('copyPoseAnchor') >= 3,
  'A1 动态编辑区内 createElement 出 id=copyPoseAnchor 的 select（声明/回显/绑定至少 3 处引用）',
  'refs=' + countOf('copyPoseAnchor'));

ok(/function fillAnchorSelect\(/.test(pose) && /Object\.entries\(ANCHOR_GROUPS\)/.test(pose),
  'A2 fillAnchorSelect 选项单一真源 = ANCHOR_GROUPS（Object.entries 遍历，不另列清单）');

// 防回归：副本区不得自己硬抄一份锚点 id 清单（C8）。
// ANCHOR_GROUPS 的 key 全集是 full/upper/lower/head/neck/shoulder/left_hand/right_hand/
// left_arm/right_arm/left_leg/right_leg/hip/hands/feet。副本区若出现这些 key 排成数组字面量即红。
const hardcodedList = /\[\s*['"]full['"]\s*,\s*['"]upper['"]/.test(pose);
ok(!hardcodedList, 'A2b 副本区未硬抄锚点 id 清单（复用 ANCHOR_GROUPS）');

ok(/applyEnum\('anchor'/.test(pose),
  'A3 选中经既有 applyEnum(\'anchor\', …) 写回（与景别/焦段同一写入口）');

ok(/fillAnchorSelect\([^)]*node\.anchor/.test(pose),
  'A4 renderRow 回显 node.anchor 进下拉',
  (pose.match(/fillAnchorSelect\([^)]*\)/g) || []).join(' | '));

ok(/insertBefore\(anchorRow,\s*row\.querySelector\('#camCopyPoseHint'\)\)/.test(pose),
  'A5 锚点行动态插在 #camCopyPoseHint 之前（不在 ~2060 附近插静态 HTML）');

// ══ B 组 · 小地图副本机位→主体虚线 ════════════════════════
lines.push('【B 小地图副本机位→被框主体虚线】');
const dStart = html.indexOf('function drawCopyCamMarkers(');
const dEnd = html.indexOf('\n  }', dStart);
const draw = dStart >= 0 ? html.slice(dStart, dEnd) : '';

ok(draw.length > 0, 'B0 drawCopyCamMarkers 函数体可定位', 'len=' + draw.length);

ok(!/ux\s*\*\s*6/.test(draw) && !/ux\s*\*\s*16/.test(draw),
  'B1 旧的 10px 朝向短线（ux*6 / ux*16）已删除');

ok(/setLineDash\(\[3,\s*3\]\)/.test(draw) && /lineTo\(l\.x,\s*l\.y\)/.test(draw),
  'B2 改画到 lookAt 点 l 的完整虚线（setLineDash([3,3]) + lineTo(l.x,l.y)）');

ok(/rgba\(34,\s*211,\s*238,\s*0\.45\)/.test(draw),
  'B3 视觉对齐普通动作 drawCameraMarker：有效副本用青色 rgba(34,211,238,0.45)');

ok(/toCanvas\(mapData,\s*mk\.lookX,\s*mk\.lookZ\)/.test(draw) && !/resolveAnchorWorldPosition\s*\(/.test(draw),
  'B4 落点直接用 computeCopyCamMarkers 已算出的 lookX/lookZ，不在本函数另起 resolveAnchorWorldPosition() 真实调用（单一真源；注释里提到该词不算）');

ok(/ctx\.arc\(c\.x,\s*c\.y,\s*6/.test(draw) && /placeLabel\('F'/.test(draw),
  'B5 回归：副本机位点（半径 6 实心圆）与 F{n} 标签仍在');

// ══ C · 已知限制登记（不强行修复，只确保没误改 frame-render 的口径）════
lines.push('【C 已知限制】');
const fr = fs.readFileSync(path.join(ROOT, 'js/frame-render.js'), 'utf8');
const subj = (fr.match(/function _subjectXZ\(player, trackId, time\)\s*\{([\s\S]*?)\n\}/) || [])[1] || '';
ok(/return\s*\{\s*x:\s*p\[0\],\s*z:\s*p\[2\]\s*\}/.test(subj),
  'C1 _subjectXZ 仍返 {x,z}（三帧缩略图锚点未接入 = 已知限制，本轮不硬改）',
  subj.trim().split('\n').pop().trim());

// ══ 输出 ════════════════════════════════════════════
console.log(lines.join('\n'));
console.log('\n通过 ' + pass + ' / 失败 ' + fail);
process.exit(fail ? 1 : 0);
