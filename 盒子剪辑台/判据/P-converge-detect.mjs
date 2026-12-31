#!/usr/bin/env node
/**
 * P-converge-detect — 自动汇流扫描判据（第45轮）
 *
 * 守什么。用户要的闭环是：「扫描两条人物轨、发现时间重叠且距离合格的动作对 → 自动生成
 *   group 镜头」。此前这一步从未实现——汇流镜头只能手动点「＋ 添加汇流镜头」建节点，
 *   播放时才用 detectConvergence 判定。本判据守住补上的自动扫描层：
 *
 *   ① 纯模块 js/converge-detect.mjs 存在并导出五件；
 *   ② 算法口径：时间重叠才成簇；半径外不成簇；非 active 轨道（动作未开始/已结束）不算在场；
 *   ③ 幂等：已被现有 group 覆盖的窗口不重复建议；成员集不同不被误去重；
 *   ④ CLI convergeScanMacro 串起 parseMacroLanguage → 扫描；--apply 输出可追加的 group 行；
 *   ⑤ 浏览器侧接线：#scanConvergeBtn 按钮与 IIFE 真的存在（删了就退回「只能手动建」）。
 *
 * 为什么不拉 server/浏览器：②③④ 全是纯函数 + 文件文本，无 DOM。浏览器交互已在
 *   `_方块世界-过程归集` 探针实测（点扫描→列候选→点生成→相机轨长出 group→重扫去重），
 *   不搬进常驻判据（避免每次改文案都红绿波动）。
 *
 * 用法：node 判据/P-converge-detect.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  detectConvergeCandidates,
  resolveTrackPosAt,
  normalizeMacroPath,
  candidateToMacroLine,
  isMovementType,
} from '../js/converge-detect.mjs?v=202612292140';
import { convergeScanMacro } from '../lib/cli-core.mjs?v=202612292140';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { return null; } };
const countOf = (hay, needle) => (hay ? hay.split(needle).length - 1 : -1);

// ══ A 组 · 纯模块导出 ════════════════════════════════════════════
group('A 纯模块导出');
{
  ok(typeof detectConvergeCandidates === 'function', 'A1: detectConvergeCandidates 导出');
  ok(typeof resolveTrackPosAt === 'function', 'A2: resolveTrackPosAt 导出');
  ok(typeof normalizeMacroPath === 'function', 'A3: normalizeMacroPath 导出');
  ok(typeof candidateToMacroLine === 'function', 'A4: candidateToMacroLine 导出');
  ok(typeof isMovementType === 'function', 'A5: isMovementType 导出');
}

// ══ B 组 · 算法：时间重叠 + 距离 ══════════════════════════════
group('B 扫描算法');
{
  const tracks = [
    { id: 'A', position: [-3, 15, 0], nodes: [{time:1, type:'wave', duration:2, position:[-3,15,0]}] },
    { id: 'B', position: [0, 15, 0],  nodes: [{time:1, type:'wave', duration:2, position:[0,15,0]}] },
    { id: 'C', position: [3, 15, 0],  nodes: [{time:1.5, type:'wave', duration:2, position:[3,15,0]}] },
  ];
  const r = detectConvergeCandidates(tracks, { radius: 8 });
  // [1,1.5) 只有 A,B active；[1.5,3) 三人 active → 两簇
  ok(r.length === 2, 'B1: 三人同期动作 → 2 个候选窗口（AB 前驱 + ABC）', JSON.stringify(r));
  ok(r[0].group === 'A,B' && r[1].group === 'A,B,C', 'B2: 成员集按区间递进（先 AB 后 ABC）', JSON.stringify(r.map(x=>x.group)));
  ok(r[1].time === 1.5 && r[1].duration === 1.5, 'B3: 窗口时长 = 重叠区间长度', JSON.stringify(r[1]));

  // 半径收紧：最近两入间距 3，r=1 半径 1.5 > 1 → 0 簇
  const tight = detectConvergeCandidates(tracks, { radius: 1 });
  ok(tight.length === 0, 'B4: 半径收紧到 1 格 → 无簇（距离判据生效）', JSON.stringify(tight));

  // 时间不重叠：B 挪到 10s
  const noOverlap = [
    { id:'A', position:[-3,15,0], nodes:[{time:1,type:'wave',duration:2,position:[-3,15,0]}] },
    { id:'B', position:[0,15,0],  nodes:[{time:10,type:'wave',duration:2,position:[0,15,0]}] },
  ];
  ok(detectConvergeCandidates(noOverlap, {radius:8}).length === 0,
    'B5: 时间不重叠的两轨 → 0 候选（闲站角色不被出生点误判在场）');
}

// ══ C 组 · 幂等去重 ═══════════════════════════════════════════
group('C 幂等去重');
{
  const tracks = [
    { id: 'A', position: [-3, 15, 0], nodes: [{time:1, type:'wave', duration:2, position:[-3,15,0]}] },
    { id: 'B', position: [0, 15, 0],  nodes: [{time:1, type:'wave', duration:2, position:[0,15,0]}] },
  ];
  // 已被 group A,B 覆盖 [1,3)
  const covered = detectConvergeCandidates(tracks, {radius:8, existingGroups:[{group:'A,B', time:1, duration:2}]});
  ok(covered.length === 0, 'C1: 窗口被同成员集现有 group 覆盖 → 去重（不重复建议）', JSON.stringify(covered));
  // 成员集不同：现有 group=A,B,C 不含本场景 → 不误杀
  const diff = detectConvergeCandidates(tracks, {radius:8, existingGroups:[{group:'A,B,C', time:1, duration:2}]});
  ok(diff.length === 1 && diff[0].group === 'A,B', 'C2: 成员集不同 → 不被误去重');
}

// ══ D 组 · path 归一 / 宏行生成 ══════════════════════════════
group('D path 与宏行');
{
  eqPath();
  function eqPath() {
    const p = normalizeMacroPath('-8,15,0;0,15,0');
    ok(Array.isArray(p) && p.length === 2 && p[0][0] === -8 && p[1][0] === 0,
      'D1: 宏 path 字符串 "-8,15,0;0,15,0" → 数组', JSON.stringify(p));
    ok(normalizeMacroPath([1,2,3]) && normalizeMacroPath([1,2,3])[0] === 1,
      'D2: 已是数组原样返回');
    const line = candidateToMacroLine({time:1.5, duration:1.5, group:'A,B,C', radius:8});
    ok(line === '1.5: group group=A,B,C radius=8 dur=1.5', 'D3: 宏行格式与既有 group 镜头行一致', line);
  }
  // 固定动作回溯最近移动动作终点
  const trA = { id:'A', position:[-8,15,0], nodes:[
    {time:0, type:'walk', duration:2, path:[[-8,15,0],[0,15,0]]},
    {time:2, type:'wave', duration:2},
  ]};
  const pos = resolveTrackPosAt(trA.nodes, trA.position, 2.5);
  ok(pos[0] === 0 && pos[1] === 15, 'D4: 固定动作无 position → 回溯同轨最近移动动作 path 终点', JSON.stringify(pos));
  ok(isMovementType('walk') && !isMovementType('wave'), 'D5: isMovementType 集合与执行层一致');
}

// ══ E 组 · CLI 串接 ═══════════════════════════════════════════
group('E CLI convergeScanMacro');
{
  const macro = [
    '[人物A]', 'pos=-3,15,0', '1.0: wave dur=2',
    '[人物B]', 'pos=0,15,0',  '1.0: wave dur=2',
    '[人物C]', 'pos=3,15,0',  '1.5: wave dur=2',
    '[镜头]',
  ].join('\n');
  const rep = convergeScanMacro(macro, {});
  ok(rep.code === 0 && rep.candidates.length === 2,
    'E1: CLI 报告 2 个候选', JSON.stringify(rep.candidates));
  const app = convergeScanMacro(macro, { apply: true });
  ok(app.stdout.includes('group=A,B,C') && app.stdout.includes('1.5:'),
    'E2: --apply 输出可追加的 group 行', app.stdout.trim());
  // 含现有 group → 去重
  const withGroup = macro + '\n1.5: group group=A,B,C radius=8 dur=1.5\n';
  const dedup = convergeScanMacro(withGroup, {});
  ok(dedup.candidates.length === 1 && dedup.candidates[0].group === 'A,B',
    'E3: CLI 读取现有 group 后幂等去重（只剩 AB 前驱）', JSON.stringify(dedup.candidates));
}

// ══ F 组 · 浏览器静态接线 ═══════════════════════════════════
group('F 浏览器接线');
{
  const html = read('cut-player.html');
  ok(html && countOf(html, 'initConvergeScanner') === 1,
    'F1: 扫描 IIFE initConvergeScanner 恰好 1 处');
  // 原写法锁 `anchor.insertAdjacentElement('afterend', btn)`。产品后来给按钮开了专属挂载点
  // `#scanSlot`（空容器），改成 `anchor.appendChild(btn)` —— 同一视觉位置（那段主按钮位），
  // 但不再依赖「某个兄弟元素必须存在」这个前提。守的事实没变：按钮运行期建、不写静态行。
  // 因此改守「有专属挂载点 + 追加进它 + 静态 HTML 里没有这颗按钮」三件事，而不是锁某个 API 名。
  ok(html && /getElementById\('scanSlot'\)/.test(html) && /anchor\.appendChild\(btn\)/.test(html),
    'F2: 按钮经 createElement 运行期注入并追加进专属挂载点 #scanSlot');
  ok(html && countOf(html, '<button id="scanConvergeBtn"') === 0,
    'F2b: 静态 HTML 里没有该按钮（证明是运行期注入，不是往静态行里插）');
  ok(html && countOf(html, "btn.id = 'scanConvergeBtn'") === 1,
    'F3: 按钮 id 在 JS 里赋值为 scanConvergeBtn（运行期才存在 DOM）');
  ok(html && countOf(html, "import('./js/converge-detect.mjs") >= 1,
    'F4: IIFE 动态 import 纯模块（不复制算法）');
  ok(html && countOf(html, 'player.addCameraNode(') >= 1,
    'F5: 生成路径复用既有 addCameraNode（不新造建节点方式）');
}

// ── 输出 ──────────────────────────────────────────────────────────
for (const l of lines) console.log(l);
console.log('');
console.log(`P-converge-detect：${pass} / ${pass + fail}` + (fail ? `　红 ${fail} 条` : '　全绿'));
process.exit(fail ? 1 : 0);
