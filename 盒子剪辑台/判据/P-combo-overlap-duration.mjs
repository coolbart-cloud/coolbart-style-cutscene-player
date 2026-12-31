#!/usr/bin/env node
/**
 * P-combo-overlap-duration — F1–F4 正反打「叠层时长模型 + 切分点」判据（第54轮）
 *
 * 守什么。第49轮把 4 条副本按 slot=dur/4 等长错峰铺，但副本 duration 恒 0
 *   （createCopy→addCameraNode 不传 duration→camDefaultDuration(cut)=0），于是：
 *   泳道上画成零长细条、占比无从谈起、也不能调。播放序列靠错峰起播碰巧对了，
 *   但「时长条空」是数据层硬伤。
 * 本判据守住替换后的叠层模型：
 *   ① 分母 D = 成员动作时长 max（根因修：group.duration 是连续重叠窗口，不是表演时长 max）；
 *   ② 4 条副本都带非 0 duration，且按 cuts 分层（默认 1.0/0.75/0.5/0.25·D）；
 *   ③ 四条都在 group.time+D 同一尾收束（从后往前叠，配合 rank 遮挡出正反打序列）；
 *   ④ 切分点归一化：单调递增、相邻最小间隔 0.05、不允许交叉；
 *   ⑤ 宏行携带 dur=（CLI 往返保副本时长）；
 *   ⑥ CLI converge --combo=reverse 接 --cuts 覆盖；
 *   ⑦ 浏览器接线：副本落 duration 走 player.setNodeDuration；#flowExpand 内滑杆面板 #overlapCutsPanel
 *      与刷新钩子 _overlapCutsRefresh 存在；版本戳 combo-presets.mjs?v=3。
 *
 * 用法：node 判据/P-combo-overlap-duration.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  REVERSE_LANE_MAP,
  buildReversePresetPlan,
  copySpecToMacroLine,
  buildComboApplyLines,
  normalizeOverlapCuts,
  OVERLAP_CUT_MIN_GAP,
} from '../js/combo-presets.mjs?v=202612292140';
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
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ══ A 组 · 导出 ════════════════════════════════════════════════════
group('A 导出');
{
  ok(typeof normalizeOverlapCuts === 'function', 'A1: normalizeOverlapCuts 导出');
  ok(Number(OVERLAP_CUT_MIN_GAP) === 0.05, 'A2: 相邻最小间隔 0.05', String(OVERLAP_CUT_MIN_GAP));
}

// ══ B 组 · 默认 cuts 下 duration 分层 1.0/0.75/0.5/0.25·D + 同尾 ═══════
group('B 默认 cuts 分层与同尾');
{
  // D=4（显式给 sourceDurations），group.time=1
  const plan = buildReversePresetPlan({
    group: { time: 1, duration: 99 },           // group.duration=99 是干扰项，应被 sourceDurations 顶掉
    charA: { id: 'A', x: -3, z: 0 }, charB: { id: 'B', x: 0, z: 0 },
    sourceNodeId: 'n-a1', sourceDurations: [4],
  });
  ok(plan.length === 4, 'B1: 仍 4 条副本', String(plan.length));
  const durs = plan.map(p => p.duration);
  // 默认保留底镜开场 0.17D（reverse.baseLeadFraction），其余 0.83D 按配方 durationFraction 切分：
  // D=4 → lead=0.68；absTime 1.68/2.51/3.34/4.17；duration 3.32/2.49/1.66/0.83
  ok(near(durs[0], 3.32, 1e-6) && near(durs[1], 2.49, 1e-6) && near(durs[2], 1.66, 1e-6) && near(durs[3], 0.83, 1e-6),
    'B2: 底镜开场 0.17D 后按切分点分层 duration=3.32/2.49/1.66/0.83（D=4）', JSON.stringify(durs));
  ok(durs.every(d => d > 0), 'B3: 四条 duration 全非 0（不再零长细条）', JSON.stringify(durs));
  // 同尾：absTime+duration 都 = group.time+D = 5
  const tails = plan.map(p => Math.round((p.absTime + p.duration) * 1000) / 1000);
  ok(tails.every(t => near(t, 5, 1e-6)), 'B4: 四条都在 group.time+D=5 同尾收束', JSON.stringify(tails));
  const offs = plan.map(p => p.timeOffset);
  ok(near(offs[0], 0.68, 1e-6) && near(offs[1], 1.51, 1e-6) && near(offs[2], 2.34, 1e-6) && near(offs[3], 3.17, 1e-6),
    'B5: 起播错峰 0.68/1.51/2.34/3.17（底镜开场 0.68s 可见）', JSON.stringify(offs));
}

// ══ C 组 · 分母根因修：D = max(成员动作时长) ═════════════════════════
group('C 分母 D=max(成员时长)');
{
  const plan = buildReversePresetPlan({
    group: { time: 0, duration: 2 },           // 重叠窗口=2
    charA: { id: 'A' }, charB: { id: 'B' },
    sourceNodeId: 'x', sourceDurations: [2, 5], // 较长一方 5
  });
  // D 应=5，不是 group.duration=2
  ok(near(plan[0].duration, 4.15, 1e-6), 'C1: D=max(成员时长)=5，扣底镜开场 0.85s 后 F1 dur=4.15', String(plan[0].duration));
  const tail = Math.round((plan[3].absTime + plan[3].duration) * 100) / 100;
  ok(near(tail, 5, 1e-6), 'C2: 尾落在 D=5（覆盖较长表演整段）', String(tail));
  // 未给 sourceDurations → 回落 group.duration（向后兼容）
  const fallback = buildReversePresetPlan({
    group: { time: 0, duration: 2 }, charA: { id: 'A' }, charB: { id: 'B' }, sourceNodeId: 'x',
  });
  ok(near(fallback[0].duration, 1.66, 1e-6), 'C3: 未给 sourceDurations 回落 group.duration=2（底镜开场 0.34s，F1 dur=1.66）', String(fallback[0].duration));
}

// ══ D 组 · 自定义 cuts ═════════════════════════════════════════════
group('D 自定义 cuts');
{
  const plan = buildReversePresetPlan({
    group: { time: 10, duration: 0 },           // dur=0 触发兜底，但 sourceDurations 顶掉
    charA: { id: 'A' }, charB: { id: 'B' }, sourceNodeId: 'x',
    cuts: [0.1, 0.5, 0.9], sourceDurations: [10],
  });
  // D=10；底镜 lead=1.7；F2=10+1.7+0.1×8.3=12.53；F3=15.85；F4=19.17；尾=20
  const nearD = (a, b) => Math.abs(a - b) <= 0.011;
  ok(nearD(plan[0].absTime, 11.7) && nearD(plan[1].absTime, 12.53) && nearD(plan[2].absTime, 15.85) && nearD(plan[3].absTime, 19.17),
    'D1: 自定义 cuts 在底镜开场后起播（11.7/12.53/15.85/19.17）', JSON.stringify(plan.map(p => p.absTime)));
  const tails = plan.map(p => Math.round((p.absTime + p.duration) * 100) / 100);
  ok(tails.every(t => near(t, 20, 1e-6)), 'D2: 自定义 cuts 下仍同尾在 20', JSON.stringify(tails));
}

// ══ E 组 · 切分点单调约束 ══════════════════════════════════════════
group('E 切分点单调约束');
{
  ok(JSON.stringify(normalizeOverlapCuts(undefined, 4)) === JSON.stringify([0.25, 0.5, 0.75]),
    'E1: 缺省 0.25/0.5/0.75', JSON.stringify(normalizeOverlapCuts(undefined, 4)));
  // 交叉乱序 → 排序回正
  const sorted = normalizeOverlapCuts([0.9, 0.1, 0.5], 4);
  ok(JSON.stringify(sorted) === JSON.stringify([0.1, 0.5, 0.9]),
    'E2: 乱序交叉输入排序为单调递增', JSON.stringify(sorted));
  // 挤在一起 → 相邻拉到最小间隔 0.05
  const tight = normalizeOverlapCuts([0.3, 0.31, 0.32], 4);
  ok(near(tight[1] - tight[0], 0.05, 1e-6) && near(tight[2] - tight[1], 0.05, 1e-6),
    'E3: 相邻最小间隔 0.05（0.3/0.31/0.32 拉开成 0.3/0.35/0.4）', JSON.stringify(tight));
  // 端点不越界
  const edge = normalizeOverlapCuts([0.0, 1.0, 0.5], 4);
  ok(edge[0] >= 0.05 && edge[2] <= 0.95, 'E4: 端点吸附在 (0.05, 0.95) 内', JSON.stringify(edge));
  // N=2 机位 → 1 个切分点
  ok(JSON.stringify(normalizeOverlapCuts(undefined, 2)) === JSON.stringify([0.5]),
    'E5: N=2 机位 → cuts 长度=1（N<4 自适应口子）', JSON.stringify(normalizeOverlapCuts(undefined, 2)));
}

// ══ F 组 · 宏行带 dur= ════════════════════════════════════════════
group('F 宏行携带 duration');
{
  const plan = buildReversePresetPlan({
    group: { time: 1, duration: 2 }, charA: { id: 'A' }, charB: { id: 'B' }, sourceNodeId: 'n-a1',
  });
  const lines = plan.map(copySpecToMacroLine);
  ok(lines.every(l => / dur=\d/.test(l)), 'F1: 每条副本宏行都带 dur=', lines.join(' | '));
  ok(lines[0].includes('dur=1.66 ') && lines[3].includes('dur=0.41 '),
    'F2: 底镜开场 0.34s 后 F1 dur=1.66 / F4 dur=0.41', lines.join(' | '));
  ok(lines[0].indexOf('dur=') < lines[0].indexOf('copyOf='), 'F3: dur= 在 copyOf= 前（与序列化同序）', lines[0]);
}

// ══ G 组 · CLI --cuts ══════════════════════════════════════════════
group('G CLI --cuts');
{
  const macro = [
    '[人物A]', 'pos=-3,15,0', '1.0: wave dur=2 nid=n-a1',
    '[人物B]', 'pos=0,15,0',  '1.0: wave dur=2 nid=n-b1',
    '[镜头]',
  ].join('\n');
  const def = convergeScanMacro(macro, { apply: true, combo: 'reverse' });
  const defTimes = [...def.stdout.matchAll(/^([\d.]+): cut/gm)].map(m => parseFloat(m[1]));
  ok(JSON.stringify(defTimes) === JSON.stringify([1.34, 1.76, 2.17, 2.59]),
    'G1: 默认配方底镜开场 0.34s → 副本时刻 1.34/1.76/2.17/2.59', JSON.stringify(defTimes));
  const cutLines = def.stdout.split('\n').filter(l => /: cut/.test(l));
  ok(cutLines.every(l => /dur=/.test(l)), 'G2: CLI 副本行全部带 dur=', cutLines.join(' | '));
  const alt = convergeScanMacro(macro, { apply: true, combo: 'reverse', cuts: [0.1, 0.5, 0.9] });
  const altTimes = [...alt.stdout.matchAll(/^([\d.]+): cut/gm)].map(m => parseFloat(m[1]));
  ok(JSON.stringify(altTimes) === JSON.stringify([1.34, 1.51, 2.17, 2.83]),
    'G3: --cuts=0.1,0.5,0.9 → 底镜开场后起播点 1.34/1.51/2.17/2.83（默认被覆盖）', JSON.stringify(altTimes));
  // 不带 combo 零回归
  const plain = convergeScanMacro(macro, { apply: true });
  ok(!plain.stdout.includes('cut shot='), 'G4: 不带 --combo 仍零回归', plain.stdout.trim());
}

// ══ H 组 · 浏览器接线 ══════════════════════════════════════════════
group('H 浏览器接线');
{
  const html = read('cut-player.html');
  ok(html && countOf(html, 'player.setNodeDuration(node.id, spec.duration)') === 2,
    'H1: 副本落时长走既有 player.setNodeDuration（不新造写入口；第59轮起单配方+序列两分支各 1 次）');
  // 版本戳只守「带戳、不吃旧缓存」这件事。具体数字会随模块改动递增，
  // 把它写死会让每次正常的模块更新都误报一条红（第51轮实测：v=4→v=5 即红）。
  ok(html && /import\('\.\/js\/combo-presets\.mjs\?v=\d+'\)/.test(html),
    'H2: combo-presets.mjs 以带版本戳的方式动态 import（不吃旧缓存）');
  ok(html && countOf(html, "id = 'overlapCutsPanel'") === 1,
    'H3: 切分点滑杆面板 #overlapCutsPanel 由 createElement 创建');
  ok(html && countOf(html, 'window._overlapCutsRefresh') >= 1,
    'H4: 滑杆刷新钩子 _overlapCutsRefresh 暴露并在 refreshAll 末尾调用');
  ok(html && countOf(html, '_nearestConvergeNode(src) !== C') === 1,
    'H5: 滑杆按 copyOf→源动作所属组 解析 4 副本簇');
  // 原写法数 `panel.style.display = ` 出现 ≥2 次。产品把面板宿主从 panel 改名为 host
  // （panel 另指扫描面板，两者不是同一样东西），于是计数归零。
  // 而「出现两次」本来也不够：两次都是 none 也能过，那等于面板永远不显示。
  // ★ 也不能写成不限宿主的 `.style.display = 'block'` —— 页面别的元素也赋 block，
  //   把 host 的两处 block 全改成 none 后，那条断言照样绿（已实测）。
  //   必须同时限定「哪个宿主」与「哪两种值」，这才是「隐藏/显示两态都在」。
  ok(html && /host\.style\.display\s*=\s*'none'/.test(html)
     && /host\.style\.display\s*=\s*'block'/.test(html),
    'H6: 未选中组/未展开时 panel 隐藏、选中后显示（同一宿主 host 的 none/block 两态都在）');
  ok(html && countOf(html, 'Math.max(x, prev + GAP)') === 1,
    'H7: 拖动单调约束（相邻最小间隔 GAP=0.05）在前端 clampCuts 落地');
}

// ── 输出 ──────────────────────────────────────────────────────────
for (const l of lines) console.log(l);
console.log('');
console.log(`P-combo-overlap-duration：${pass} / ${pass + fail}` + (fail ? `　红 ${fail} 条` : '　全绿'));
process.exit(fail ? 1 : 0);
