#!/usr/bin/env node
/**
 * P-combo-presets — F1–F4 正反打组合机位预设判据（第49轮）
 *
 * 守什么。此前正反打已写好却没串起来：
 *   · shotReverseShot(charA,charB) 返回 5 镜（two_shot/ots_b/ots_a/single_a/single_b），
 *     全项目从未被 import/调用；
 *   · createCopy(actionNodeId,lane) 能建单副本，但没有「一键成套建 4 条 + 错峰」；
 *   · 副本若同刻落在来源动作时刻，_orderCameraEvents 按 rank=100+lane 让 F4 压过 F1~F3，
 *     正反打序列塌成一条。
 * 本判据守住补上的那一层「一键成套 + 错峰序列」：
 *   ① 纯模块 js/combo-presets.mjs 导出四件；不重写机位（只映射 shotReverseShot 的返回 + 错峰）；
 *   ② 天然映射：F1=ots_b(subject=A/over=B)、F2=ots_a(subject=B/over=A)、F3=single_a、F4=single_b，
 *      two_shot 是组主节点本身、不建副本；
 *   ③ 错峰：4 镜按组时长等铺，timeOffset = i * dur/4；
 *   ④ 宏行格式与既有副本行逐字一致（shot=/subject=/over=/copyOf=/lane=，单人特写不写 over=）；
 *   ⑤ CLI converge --apply --combo=reverse 在组主行后追加 4 条副本行；不带 combo 的路径零变化；
 *   ⑥ 浏览器 #comboApplyBtn / #comboPresetSelect / initComboPresets IIFE 恰好各 1 处、动态 import
 *      纯模块、幂等（同 copyOf+lane 已存在则跳过）、建副本复用 player.createCopy。
 *
 * 用法：node 判据/P-combo-presets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  REVERSE_LANE_MAP,
  buildReversePresetPlan,
  copySpecToMacroLine,
  buildComboApplyLines,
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

// ══ A 组 · 纯模块导出 ════════════════════════════════════════════
group('A 纯模块导出');
{
  ok(typeof REVERSE_LANE_MAP === 'object', 'A1: REVERSE_LANE_MAP 导出');
  ok(typeof buildReversePresetPlan === 'function', 'A2: buildReversePresetPlan 导出');
  ok(typeof copySpecToMacroLine === 'function', 'A3: copySpecToMacroLine 导出');
  ok(typeof buildComboApplyLines === 'function', 'A4: buildComboApplyLines 导出');
  ok(REVERSE_LANE_MAP.ots_b === 1 && REVERSE_LANE_MAP.ots_a === 2
     && REVERSE_LANE_MAP.single_a === 3 && REVERSE_LANE_MAP.single_b === 4,
    'A5: 天然映射 ots_b→F1 / ots_a→F2 / single_a→F3 / single_b→F4', JSON.stringify(REVERSE_LANE_MAP));
  ok(REVERSE_LANE_MAP.two_shot === undefined, 'A6: two_shot 不入 lane 表（它是组主节点，不建副本）');
}

// ══ B 组 · 计划数学：映射 + 错峰 ═════════════════════════════════
group('B 计划映射与错峰');
{
  const plan = buildReversePresetPlan({
    group: { time: 1.5, duration: 2 },
    charA: { id: 'A', x: -3, z: 0 },
    charB: { id: 'B', x: 0, z: 0 },
    sourceNodeId: 'n-a1',
  });
  ok(plan.length === 4, 'B1: 恰好产出 4 条副本计划（two_shot 被排除）', String(plan.length));
  ok(plan.map(p => p.lane).join(',') === '1,2,3,4', 'B2: lane 顺序 1→4（播放 rank F4>F3>F2>F1）',
    JSON.stringify(plan.map(p => p.lane)));
  const f1 = plan[0], f2 = plan[1], f3 = plan[2], f4 = plan[3];
  ok(f1.shotType === 'OVER_SHOULDER' && f1.subject === 'A' && f1.over === 'B',
    'B3: F1=ots_b 拍 A、过 B 肩', JSON.stringify(f1));
  ok(f2.shotType === 'OVER_SHOULDER' && f2.subject === 'B' && f2.over === 'A',
    'B4: F2=ots_a 拍 B、过 A 肩', JSON.stringify(f2));
  ok(f3.shotType === 'CLOSE_UP' && f3.subject === 'A' && f3.over === null,
    'B5: F3=single_a 特写 A、无过肩', JSON.stringify(f3));
  ok(f4.shotType === 'CLOSE_UP' && f4.subject === 'B' && f4.over === null,
    'B6: F4=single_b 特写 B、无过肩', JSON.stringify(f4));
  // 【第48轮·B7 三拆 + 单值侧一条】原断言是
  //     ok(plan.every(p => p.copyOf === 'n-a1'), 'B7: 四条副本 copyOf 都指向同一来源动作');
  //   它把本轮要消灭的缺陷写成了通过条件：四台相机拍同一个人的同一张卡。
  //   契约依据（不引实现）：
  //     · 30 术语表「机位副本：… 用 copyOf 指向一个动作节点。它有 lane 与 time」⇒ 副本必须有来源；
  //     · 31「一条机位副本只有一个 copyOf … 两条副本就是两台相机」⇒ 四副本同父与「两台相机各自一张卡」自相矛盾；
  //     · 09 §9.3 第 5 步「正反打是两角色逻辑。主轴=主人物（lead），次轴=次人物（support）」⇒ F1/F3 取 lead、F2/F4 取 support；
  //     · 33 §3.3「一条 copyOf=n-a1（拍 A），一条 copyOf=n-b1（拍 B）」被列为「用户看不出区别 ⇒ 汇流语义在屏幕上消失」的缺陷形态。
  //   拆成 4 条是为了红了能一眼看出错在哪一边：缺源 / 分错角色 / 同父 / 静默回落。
  const twoSrc = buildReversePresetPlan({
    group: { time: 1.5, duration: 2 },
    charA: { id: 'A', x: -3, z: 0 },
    charB: { id: 'B', x: 0, z: 0 },
    sourceNodes: { lead: 'n-a1', support: 'n-b1' },
  });
  ok(twoSrc.every(p => typeof p.copyOf === 'string' && p.copyOf !== ''),
    'B7a: 四条副本各自带 copyOf，不为 null/空/占位', JSON.stringify(twoSrc.map(p => p.copyOf)));
  ok(twoSrc.filter(p => p.lane === 1 || p.lane === 3).every(p => p.copyOf === 'n-a1') &&
    twoSrc.filter(p => p.lane === 2 || p.lane === 4).every(p => p.copyOf === 'n-b1'),
    'B7b: F1/F3 认 lead 的卡、F2/F4 认 support 的卡（09 §9.3 第 5 步）',
    JSON.stringify(twoSrc.map(p => p.lane + ':' + p.copyOf)));
  ok(new Set(twoSrc.map(p => p.copyOf)).size === 2,
    'B7c: 四副本 copyOf 去重恰为 2（1=四镜同父缺陷，4=认错或凭空造 id）',
    JSON.stringify([...new Set(twoSrc.map(p => p.copyOf))]));
  // 旧签名（只给单值 sourceNodeId）：lead lane 照旧，support lane 缺源必须显式标记，
  // 不许回落成 lead 的 nid —— 回落就是把「四副本认错父亲」换个形式复现（硬约束：禁止保底）。
  ok(plan.filter(p => p.lane === 1 || p.lane === 3).every(p => p.copyOf === 'n-a1') &&
    plan.filter(p => p.lane === 2 || p.lane === 4).every(p => p.copyOf === null && p.sourceMissing === true),
    'B7d: 单值输入下 support lane 缺源显式标记（不回落 lead、不静默丢）',
    JSON.stringify(plan.map(p => p.lane + ':' + p.copyOf + (p.sourceMissing ? '(缺源)' : ''))));
  // 错峰（审计修正）：reverse 声明 baseLeadFraction=0.17 保留底镜开场，其余 0.83 按切分点分配：
  // dur=2 → lead=0.34；offset 0.34,0.76,1.17,1.59；absTime = group.time + offset
  ok(f1.timeOffset === 0.34 && f2.timeOffset === 0.76 && f3.timeOffset === 1.17 && f4.timeOffset === 1.59,
    'B8: timeOffset 保留底镜开场 0.34s 后按切分点叠铺（0.34/0.76/1.17/1.59）', JSON.stringify(plan.map(p => p.timeOffset)));
  ok(f1.absTime === 1.84 && f2.absTime === 2.26 && f3.absTime === 2.67 && f4.absTime === 3.09,
    'B9: absTime = group.time + offset（底镜开场可见，错峰后不同刻）',
    JSON.stringify(plan.map(p => p.absTime)));

  // 组时长兜底：非法 dur → 2s 兜底、至少 1s
  const tiny = buildReversePresetPlan({
    group: { time: 0, duration: 0 }, charA: { id: 'A' }, charB: { id: 'B' }, sourceNodeId: 'x',
  });
  ok(tiny.length === 4 && tiny[3].timeOffset === 1.59,
    'B10: 非法组时长兜底（dur=0 → 2s 铺 4 镜，保留 0.34s 底镜开场）', JSON.stringify(tiny.map(p => p.timeOffset)));
}

// ══ C 组 · 宏行格式 ═════════════════════════════════════════════
group('C 宏行格式');
{
  const plan = buildReversePresetPlan({
    group: { time: 1, duration: 2 }, charA: { id: 'A' }, charB: { id: 'B' }, sourceNodeId: 'n-a1',
  });
  const l1 = copySpecToMacroLine(plan[0]);
  ok(l1 === '1.34: cut shot=OVER_SHOULDER subject=A over=B anchor=head dur=1.66 copyOf=n-a1 lane=1',
    'C1: OTS 行含 shot/subject/over/anchor/dur/copyOf/lane（底镜开场 0.34s 后入镜，dur=1.66）', l1);
  const l3 = copySpecToMacroLine(plan[2]);
  ok(l3 === '2.17: cut shot=CLOSE_UP subject=A anchor=head dur=0.83 copyOf=n-a1 lane=3',
    'C2: 单人特写行不写 over=，带 anchor=head 与叠层时长 dur=0.83', l3);
  // buildComboApplyLines：组主行 + 4 副本行
  const combo = buildComboApplyLines({
    candidate: { time: 1, duration: 2, group: 'A,B', radius: 8 },
    members: [{ id: 'A' }, { id: 'B' }],
    sourceNodeId: 'n-a1',
  });
  ok(combo.groupLine === '1: group group=A,B radius=8 dur=2', 'C3: 组主行与 candidateToMacroLine 逐字一致', combo.groupLine);
  ok(combo.copyLines.length === 4, 'C4: 副本行恰好 4 条', String(combo.copyLines.length));
  ok(combo.copyLines.every(l => l.startsWith('cut') || /^\d/.test(l)), 'C5: 副本行是带时刻的 cut 镜头行', combo.copyLines.join(' | '));
}

// ══ D 组 · CLI 串接 ════════════════════════════════════════════
group('D CLI convergeScanMacro --combo=reverse');
{
  const macro = [
    '[人物A]', 'pos=-3,15,0', '1.0: wave dur=2 nid=n-a1',
    '[人物B]', 'pos=0,15,0',  '1.0: wave dur=2 nid=n-b1',
    '[镜头]',
  ].join('\n');
  const combo = convergeScanMacro(macro, { apply: true, combo: 'reverse' });
  ok(combo.stdout.includes('group=A,B'), 'D1: combo 输出含组主行', combo.stdout.trim());
  ok((combo.stdout.match(/cut shot=OVER_SHOULDER/g) || []).length === 2,
    'D2: 2 条过肩副本行（F1/F2）', combo.stdout.trim());
  ok((combo.stdout.match(/cut shot=CLOSE_UP/g) || []).length === 2,
    'D3: 2 条特写副本行（F3/F4）', combo.stdout.trim());
  ok(combo.stdout.includes('copyOf=n-a1'), 'D4: 副本 copyOf 指向成员0动作 nid', combo.stdout.trim());
  // 错峰：4 条副本时刻互不相同
  const times = [...combo.stdout.matchAll(/^([\d.]+): cut/gm)].map(m => parseFloat(m[1]));
  ok(new Set(times).size === 4, 'D5: 4 条副本时刻互不相同（错峰生效）', JSON.stringify(times));

  // 不带 combo：行为零回归（只组主行）
  const plain = convergeScanMacro(macro, { apply: true });
  ok(!plain.stdout.includes('cut shot='), 'D6: 不带 --combo 的 --apply 不输出副本行（零回归）', plain.stdout.trim());
}

// ══ E 组 · 浏览器静态接线 ════════════════════════════════════════
group('E 浏览器接线');
{
  const html = read('cut-player.html');
  ok(html && countOf(html, 'initComboPresets') === 1, 'E1: initComboPresets IIFE 恰好 1 处');
  ok(html && countOf(html, "btn.id = 'comboApplyBtn'") === 1, 'E2: 一键生成按钮 id 在 JS 里赋值为 comboApplyBtn');
  ok(html && countOf(html, "sel.id = 'comboPresetSelect'") === 1, 'E3: 组合预设下拉 id 为 comboPresetSelect');
  ok(html && countOf(html, "import('./js/combo-presets.mjs") >= 1, 'E4: IIFE 动态 import 纯模块（不复制算法）');
  ok(html && countOf(html, 'player.createCopy(srcId, spec.lane)') === 2,  // 第59轮起单配方+序列两分支各 1 次
    'E5: 建副本复用既有 player.createCopy（不新造建节点方式）');
  // ★ 第51轮：来源必须按 lane 的 sourceRole 取，不许硬编码「选中的那张卡」。
  ok(html && countOf(html, 'const srcId = spec.copyOf || act.id;') === 2,  // 两分支同款解析
    'E5b: 副本来源按配方 lane 的 sourceRole 解析（spec.copyOf 优先，不硬编码选中卡）');
  ok(html && countOf(html, 'player.setNodeTime(node.id, spec.absTime)') === 2,  // 两分支同款落时刻
    'E6: 副本落错峰时刻走 player.setNodeTime');
  ok(html && countOf(html, 'n.copyOf === srcId && (n.lane ?? 0) === spec.lane') === 1,
    'E7: 幂等闸门——同 copyOf+lane 已存在则跳过');
  // ★ 第51轮：构图三量必须经既有写入口落节点（不新造 setter）。
  ok(html && countOf(html, "player.setCameraParam(node.id, 'framex', spec.framex)") === 2
    && countOf(html, "player.setCameraParam(node.id, 'fov', spec.fov)") === 2,  // 两分支同款写入口
    'E7b: 构图两量经 player.setCameraParam 落节点（framex / fov）');
  ok(html && countOf(html, 'anchor.insertAdjacentElement') >= 1,
    'E8: UI 一律 createElement 插到扫描按钮之后（不往 2060 附近插静态行）');
}

// ── 输出 ──────────────────────────────────────────────────────────
for (const l of lines) console.log(l);
console.log('');
console.log(`P-combo-presets：${pass} / ${pass + fail}` + (fail ? `　红 ${fail} 条` : '　全绿'));
process.exit(fail ? 1 : 0);
