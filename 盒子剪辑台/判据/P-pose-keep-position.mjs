#!/usr/bin/env node
/**
 * P-pose-keep-position.mjs — 第47轮：替换型动作（pose）保留 position 的回归守护。
 *
 * 守什么（根因回归，不是表面删改）：
 *   背景 bug：replaceNodeWithPose 旧实现无条件 `delete node.path; delete node.position`。
 *     两个角色用「显式站位」（A=[-3,15,0]、B=[0,15,0]）汇流到一起——替换前扫描能扫出
 *     {group:'A,B'}；把 A 的动作替换成静态 pose（无 poseMoves）后，resolveTrackPosAt
 *     在该节点上取不到 position、type==='pose' 又不是移动类型，回溯同轨最近 walk——
 *     显式站位场景前面没有 walk → 落到出生点 [100,15,100] → 距 B 约 100 格、超半径 →
 *     汇流组丢失。行走抵达场景没事（回溯命中之前 walk 的 path 终点）。
 *
 *   本判据三组断言：
 *     D 组 · 纯模块动态行为（converge-detect.mjs 真实口径）：
 *       D1 显式站位 → 静态 pose：position 保留、汇流组 {A,B} 不丢；
 *       D2 行走抵达 → 静态 pose：回溯 walk 终点，汇流组不丢（对照组不回归）；
 *       D3 原地姿态（原节点本就无 position、靠前序 walk 回溯）→ 静态 pose：语义不变；
 *       D4 带 poseMoves：锚点 = 第一条带 path 位移的起点（不是终点/出生点）；
 *       D5 纯 jump 无 path 的 moves：原 position 保留（原地起跳语义）。
 *     S 组 · 源码静态守护（防有人把无条件 delete 加回来；不用行号）：
 *       S1 replaceNodeWithPose 区域存在 `if (moves.length > 0)` 守卫；
 *       S2 带 moves 时锚点 = firstMove.path[0] 的赋值恰好 1 处；
 *       S3 全文件 `delete node.position` 恰好 1 处（只剩 replaceNodeWithMovement
 *       移动替换那一处——移动动作用 path 不需要 position，那是正确的）；
 *       S4 旧的「pose 无移动路径」注释行 + 紧随的无条件双 delete 已不存在。
 *
 * 为什么不直接调 replaceNodeWithPose：cut-player.js import three，Node 跑不动（见文件头注释），
 *   与 P-pose-bridge 同款「静态正则 + 纯模块动态」组合。
 *
 * 用法：node 判据/P-pose-keep-position.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  detectConvergeCandidates,
  resolveTrackPosAt,
} from '../js/converge-detect.mjs?v=202612292140';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');
const SPAWN = [100, 15, 100];

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { return null; } };
const countOf = (hay, needle) => (hay ? hay.split(needle).length - 1 : -1);
// 语句行计数：trim 后以「关键字;」开头的行（排除注释行/反引号引用里的同名字样）
const countStmt = (src, re) => src.split(/\r?\n/).filter(l => re.test(l.trim())).length;

// 模拟修复后 replaceNodeWithPose 的位置分支（与 cut-player.js 第47轮实现逐位同构）：
//   无 moves：position/path 原样不动；
//   有 moves：delete path，第一条带 path 位移的起点落 position（纯 jump 无 path 则保留原 position）。
function applyPosePositionBranch(node, moves) {
  node.type = 'pose';
  node.poseKeyframes = [{ time: 0, dur: 3, joints: {} }];
  if (moves.length > 0) {
    delete node.path;
    const firstMove = moves.find(m => Array.isArray(m.path) && m.path.length > 0);
    if (firstMove) node.position = [...firstMove.path[0]];
  }
}

// ══ D 组 · 纯模块动态行为 ════════════════════════════════════
group('D 纯模块：替换成 pose 后汇流位置口径');

// D1 显式站位 → 静态 pose（无 moves）：本 bug 本体
{
  const tracks = [
    { id: 'A', position: [...SPAWN], nodes: [{ time: 1, type: 'talk', duration: 3, position: [-3, 15, 0] }] },
    { id: 'B', position: [...SPAWN], nodes: [{ time: 1, type: 'talk', duration: 3, position: [0, 15, 0] }] },
  ];
  const before = detectConvergeCandidates(tracks, { radius: 8 });
  ok(before.length === 1 && before[0].group === 'A,B',
    'D1a 替换前显式站位两轨扫出 {A,B}', JSON.stringify(before));
  applyPosePositionBranch(tracks[0].nodes[0], []);
  const n = tracks[0].nodes[0];
  ok(n.type === 'pose' && Array.isArray(n.position) && n.position[0] === -3,
    'D1b 静态 pose 保留原 position=[-3,15,0]', JSON.stringify(n.position));
  const pos = resolveTrackPosAt(tracks[0].nodes, SPAWN, 2);
  ok(pos[0] === -3, 'D1c tm=2 时 A 仍在 [-3]（不被回溯到出生点 100）', JSON.stringify(pos));
  const after = detectConvergeCandidates(tracks, { radius: 8 });
  ok(after.length === 1 && after[0].group === 'A,B',
    'D1d 替换后汇流组 {A,B} 保留（本 bug 回归已修）', JSON.stringify(after));
}

// D2 行走抵达 → 静态 pose：对照组，行为不回归
{
  const tracks = [
    { id: 'A', position: [...SPAWN], nodes: [
      { time: 0, type: 'walk', duration: 1, path: [[100, 15, 100], [-3, 15, 0]] },
      { time: 1, type: 'talk', duration: 3, position: [-3, 15, 0] },
    ]},
    { id: 'B', position: [...SPAWN], nodes: [{ time: 1, type: 'talk', duration: 3, position: [0, 15, 0] }] },
  ];
  applyPosePositionBranch(tracks[0].nodes[1], []);
  const pos = resolveTrackPosAt(tracks[0].nodes, SPAWN, 2.5);
  ok(pos[0] === -3, 'D2a 行走抵达后静态 pose：A 仍在 walk 终点 [-3]', JSON.stringify(pos));
  const r = detectConvergeCandidates(tracks, { radius: 8 });
  ok(r.length === 1 && r[0].group === 'A,B', 'D2b 行走抵达场景汇流组不丢', JSON.stringify(r));
}

// D3 原地姿态（原节点无 position、靠前序 walk 回溯）→ 静态 pose：语义不变
{
  const tracks = [
    { id: 'A', position: [...SPAWN], nodes: [
      { time: 0, type: 'walk', duration: 1, path: [[100, 15, 100], [-3, 15, 0]] },
      { time: 1, type: 'wave', duration: 3 },   // 本来就无 position
    ]},
    { id: 'B', position: [...SPAWN], nodes: [{ time: 1, type: 'wave', duration: 3, position: [0, 15, 0] }] },
  ];
  applyPosePositionBranch(tracks[0].nodes[1], []);
  ok(tracks[0].nodes[1].position === undefined,
    'D3a 原无 position 的节点替换后仍无 position（不凭空造锚点）',
    JSON.stringify(tracks[0].nodes[1].position));
  const pos = resolveTrackPosAt(tracks[0].nodes, SPAWN, 2);
  ok(pos[0] === -3, 'D3b 回溯前序 walk 终点 [-3]（原地姿态语义不变）', JSON.stringify(pos));
  const r = detectConvergeCandidates(tracks, { radius: 8 });
  ok(r.length === 1 && r[0].group === 'A,B', 'D3c 原地姿态场景汇流组不丢', JSON.stringify(r));
}

// D4 带 poseMoves：锚点 = 第一条带 path 位移的起点
{
  const tracks = [
    { id: 'A', position: [...SPAWN], nodes: [{ time: 1, type: 'talk', duration: 4, position: [-3, 15, 0] }] },
    { id: 'B', position: [...SPAWN], nodes: [{ time: 1, type: 'talk', duration: 4, position: [0, 15, 0] }] },
  ];
  applyPosePositionBranch(tracks[0].nodes[0], [
    { time: 1, type: 'walk', path: [[-3, 15, 0], [0, 15, 0]] },
  ]);
  const n = tracks[0].nodes[0];
  ok(Array.isArray(n.position) && n.position[0] === -3,
    'D4a 带 moves 时 position = 轨迹起点 [-3]（不是终点 0、不是出生点 100）',
    JSON.stringify(n.position));
  ok(!n.path, 'D4b 旧 path 已删除（轨迹由 poseMoves 承担，buildMacro 展开）');
  const pos = resolveTrackPosAt(tracks[0].nodes, SPAWN, 1.5);
  ok(pos[0] === -3, 'D4c tm=1.5 取轨迹起点 [-3]', JSON.stringify(pos));
}

// D5 纯 jump 无 path 的 moves：保留原 position
{
  const tracks = [
    { id: 'A', position: [...SPAWN], nodes: [{ time: 1, type: 'talk', duration: 3, position: [-3, 15, 0] }] },
    { id: 'B', position: [...SPAWN], nodes: [{ time: 1, type: 'talk', duration: 3, position: [0, 15, 0] }] },
  ];
  applyPosePositionBranch(tracks[0].nodes[0], [{ time: 0, type: 'jump', duration: 0.5 }]);
  ok(tracks[0].nodes[0].position[0] === -3,
    'D5a 纯 jump 无 path → 原 position 保留（原地起跳语义）',
    JSON.stringify(tracks[0].nodes[0].position));
  const r = detectConvergeCandidates(tracks, { radius: 8 });
  ok(r.length === 1 && r[0].group === 'A,B', 'D5b 汇流组保留', JSON.stringify(r));
}

// ══ S 组 · 源码静态守护（防回退，不用行号）══════════════════
group('S cut-player.js 源码守护');
{
  const src = read('js/cut-player.js');
  ok(src !== null, 'S0 cut-player.js 可读');
  if (src) {
    ok(countStmt(src, /^if \(moves\.length > 0\) \{/) === 1,
      'S1 replaceNodeWithPose 内 moves 分支守卫（块语句）恰好 1 处',
      `实际 ${countStmt(src, /^if \(moves\.length > 0\) \{/)}`);
    ok(countOf(src, 'node.position = [...firstMove.path[0]]') === 1,
      'S2 带 moves 时锚点 = 首条位移起点的赋值恰好 1 处',
      `实际 ${countOf(src, 'node.position = [...firstMove.path[0]]')}`);
    ok(countStmt(src, /^delete node\.position;/) === 1,
      'S3 delete node.position 语句全文件恰好 1 处（只剩移动替换那一处；pose 不再无条件删 position）',
      `实际 ${countStmt(src, /^delete node\.position;/)}`);
    ok(countOf(src, 'pose 无移动路径：清理 path / position') === 0,
      'S4 旧注释「pose 无移动路径：清理 path / position」已移除（无条件双 delete 的语义不存在）');
  }
}

// ── 输出 ──────────────────────────────────────────────────────────
for (const l of lines) console.log(l);
console.log('');
console.log(`P-pose-keep-position：${pass} / ${pass + fail}` + (fail ? `　红 ${fail} 条` : '　全绿'));
process.exit(fail ? 1 : 0);
