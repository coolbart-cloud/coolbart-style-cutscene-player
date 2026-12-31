#!/usr/bin/env node
/**
 * P-converge-overlap — 汇流判定「区间重叠」判据（第59轮）
 *
 * 守什么。长动作尾帧对齐（第50轮）后起点早于组窗 C.time，旧判据
 *   `if (actionNode.time < C.time) return false` 把它误判为非汇流 ⇒ 长动作仍只显示三帧。
 *   本轮把条件①从「起点≥组起点」改成「动作区间与组窗有重叠」，并把条件③半径判定时刻
 *   从 actionNode.time 改成 overlapStart（长动作早开始那段不该用它自己起点站位判）。
 *
 *   (a) 区间重叠且站位合格            → true（旧判 false 的长动作被放回）
 *   (b) 动作起点已越过组窗尾（组外）  → false
 *   (c) 动作在组窗前就结束（组前）    → false
 *   (d) 半径判定时刻取 overlapStart，不是 actionNode.time
 *   (e) 回归：正常起点落在组窗内的动作，overlapStart==actionNode.time，行为与改前逐位一致
 *
 * 为什么能离线真跑：isConvergeAction 是 CutPlayer 实例方法，cut-player.js 顶层 import 了
 *   three / voxel.js 等浏览器模块，node 无法整体 import。故本判据**从源码里真抽这个方法的
 *   函数体**（花括号配对，跳过注释与串），用 new Function 包成纯函数、以桩 this 调用——
 *   跑的是产品里的真代码，不是判据里复制的一份算法（C8 反复制清单）。桩 this 只提供
 *   _nearestConvergeNode / _convergeMemberIds / _convergeGroupRadius / convergeRadius 四个
 *   协作者，且 _convergeGroupRadius 记录被调用时刻，供 (d) 断言。
 *
 * 用法：node 判据/P-converge-overlap.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}

const src = fs.readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');

// ── 从源码抽取 isConvergeAction(trackId, actionNode) 的函数体（花括号配对，跳注释/串）──
function extractMethodBody(source, sig) {
  const i = source.indexOf(sig);
  if (i < 0) return null;
  const start = source.indexOf('{', i);
  let depth = 0;
  for (let j = start; j < source.length; j++) {
    const ch = source[j];
    if (ch === '/' && source[j + 1] === '/') { while (j < source.length && source[j] !== '\n') j++; continue; }
    if (ch === '/' && source[j + 1] === '*') { j += 2; while (j < source.length && !(source[j] === '*' && source[j + 1] === '/')) j++; continue; }
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch; j++;
      while (j < source.length && source[j] !== q) { if (source[j] === '\\') j++; j++; }
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return source.slice(start + 1, j); }
  }
  return null;
}

const SIG = 'isConvergeAction(trackId, actionNode)';
const body = extractMethodBody(src, SIG);
ok(body !== null, '能从 cut-player.js 抽到 isConvergeAction 真方法体', { sig: SIG });
if (body === null) {
  console.log(lines.join('\n'));
  console.log(`\n通过 ${pass} / 失败 ${fail}`);
  process.exit(1);
}

// 结构护栏（符号+内容集合，非行号）：确认新判据真的写进去了
group('A 组 · 结构：区间重叠口径已落地');
ok(/if\s*\(nEnd\s*<=\s*C\.time\)\s*return\s*false/.test(body), '条件①含「动作在汇流时刻前已结束 → false」守卫（nEnd <= C.time）');
ok(/overlapStart\s*=\s*Math\.max\(actionNode\.time,\s*C\.time\)/.test(body), '算 overlapStart = max(动作起点, 汇流时刻)');
ok(/_convergeGroupRadius\(C,\s*overlapStart\)/.test(body), '条件③半径判定用 overlapStart（不是 actionNode.time）');
ok(!/actionNode\.time\s*<\s*C\.time/.test(body), '旧的「actionNode.time < C.time」单向左判已移除');
ok(!/actionNode\.time\s*>=\s*cEnd/.test(body), '未引入「起点越过组窗尾」晚侧新判（晚侧由接管窗对称限定，避免误杀手建无 duration 节点）');

// ── 桩 this：协作者全部可控，并记录半径被请求的时刻 ──
function makeStub(C, radiusFn) {
  const calls = [];
  return {
    calls,
    _nearestConvergeNode: () => C,
    _convergeMemberIds: () => ['A', 'B'],
    convergeRadius: () => 8,
    _convergeGroupRadius: (_cc, atTime) => { calls.push(atTime); return radiusFn(atTime); },
  };
}
// 用真方法体造一个可调用函数；this=桩
const isConvergeAction = new Function('trackId', 'actionNode', body);
const run = (stub, trackId, act) => isConvergeAction.call(stub, trackId, act);

// 组窗固定 C.time=2, C.duration=5 ⇒ 组窗 [2, 7)
// 汇流时刻 C.time=2（手建节点无 duration ⇒ 晚侧由接管窗对称限定，不在桩里假设 cEnd）
const C = { time: 2 };

group('B 组 · 行为：区间重叠判定（汇流时刻 C.time=2，声明半径 8）');

// (a) 长动作起点 1、时长 4 ⇒ 区间 [1,5)，在 C.time=2 仍在演（重叠）；站位合格（半径 5 <= 8）
{
  const stub = makeStub(C, () => 5);
  const v = run(stub, 'A', { time: 1, duration: 4 });
  ok(v === true, '(a) 长动作早开始(起点1)且在汇流时刻仍在演、站位合格 ⇒ true（被放回汇流）', v);
  ok(stub.calls.length === 1 && Math.abs(stub.calls[0] - 2) < 1e-9,
     '(d) 半径判定时刻取 overlapStart=2（汇流时刻），不是动作起点 1', stub.calls);
}

// (b) 组外 → _nearestConvergeNode 返回 null（超出接管窗）⇒ false
{
  const stub = makeStub(null, () => 5);
  const v = run(stub, 'A', { time: 30, duration: 1 });
  ok(v === false, '(b) 超出接管窗（_nearestConvergeNode 返 null）⇒ false（组外）', v);
  ok(stub.calls.length === 0, '(b) 组外动作不该再去算半径', stub.calls);
}

// (c) 动作起点 0、时长 1 ⇒ 区间 [0,1) 在汇流时刻前就已结束
{
  const stub = makeStub(C, () => 5);
  const v = run(stub, 'A', { time: 0, duration: 1 });
  ok(v === false, '(c) 动作在汇流时刻前已结束(尾1<=2) ⇒ false', v);
  ok(stub.calls.length === 0, '(c) 已结束动作不该再去算半径', stub.calls);
}

// (e) 回归：正常动作起点落在汇流时刻上（3），overlapStart 应等于动作起点 3（与改前一致）
{
  const stub = makeStub(C, () => 4);
  const v = run(stub, 'A', { time: 3, duration: 2 });
  ok(v === true, '(e) 正常动作起点≥汇流时刻、站位合格 ⇒ true（正对照）', v);
  ok(stub.calls.length === 1 && Math.abs(stub.calls[0] - 3) < 1e-9,
     '(e) 起点≥汇流时刻时 overlapStart==actionNode.time（=3），正常路径行为逐位不变', stub.calls);
}

// (h) 晚起点不被误杀：动作起点 5（接管窗内、晚于汇流时刻）仍判 true，半径时刻=5
//     —— 锁死「不引入晚侧新判」，对应 P242B3 S2-③（t=C.time+win 边界仍 true）。
{
  const stub = makeStub(C, () => 4);
  const v = run(stub, 'A', { time: 5, duration: 1 });
  ok(v === true, '(h) 晚于汇流时刻但仍在接管窗内的动作 ⇒ true（不加晚侧越窗拒）', v);
  ok(stub.calls.length === 1 && Math.abs(stub.calls[0] - 5) < 1e-9,
     '(h) 晚起点时 overlapStart==动作起点（=5）', stub.calls);
}

// 边界：站位不合格仍 false（半径口径未被本次重叠改动旁路）
{
  const stub = makeStub(C, () => 99); // 站位远，半径 99 > 8
  const v = run(stub, 'A', { time: 1, duration: 4 });
  ok(v === false, '(f) 动作虽重叠但站位超半径(99>8) ⇒ false（重叠不旁路半径判定）', v);
}

// 成员轨判定未动（非成员轨即使区间重叠也 false）
{
  const stub = makeStub(C, () => 5);
  stub._convergeMemberIds = () => ['B']; // 'A' 不是成员
  const v = run(stub, 'A', { time: 1, duration: 4 });
  ok(v === false, '(g) 非成员轨即使区间重叠 ⇒ false（条件②成员轨未动）', v);
}

lines.push('');
lines.push(`通过 ${pass} / 失败 ${fail}`);
console.log(lines.join('\n'));
process.exit(fail === 0 ? 0 : 1);
