#!/usr/bin/env node
/**
 * P-96 — 第96轮（动作覆盖切片前置）：复核对齐四套算法时发现的两处局部 bug 修复
 * ============================================================================
 * 背景：在把「一个动作多镜覆盖」拆成四张工单、逐套重读已部署算法时，发现两处
 *       会让切片机制直接失效的局部断裂，先行修复并钉住：
 *   F1 本地 2→3 战斗段忽略分镜显式「持续N秒」——`storyboardToMacro` 的 r249 框架8
 *      覆盖逻辑只内联在社交分支，`planCombatBeats` 的产出不过覆盖，
 *      实测「发起攻击（持续2秒）」attack 仍 1.18s。已外提 `_applyExplicitActionOverride`
 *      供战斗/社交共用。
 *   F2 本地 2→3 去重闸吞掉切片——`_dedupActions` 规则2/3 与 `_dedupActionsLocal`
 *      只看起点差（<0.5s / <2s 同型即删），会把相邻镜里同型动作的后续截片静默删除。
 *      已加「切片连续性豁免」：前片带显式 dur 且本片起点不早于前片终点（容差 0.15s）。
 *
 * sideEffect none，纯 Node 离线。
 */
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612152151';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };

const ta = await imp('js/translation-agent.js');
const { storyboardToMacro } = ta;

const section = (macro, tag) => {
  const i = macro.indexOf('\n' + tag + '\n');
  if (i < 0) return [];
  const rest = macro.slice(i + tag.length + 2);
  const j = rest.indexOf('\n[');
  return (j >= 0 ? rest.slice(0, j) : rest).split('\n').map(s => s.trim()).filter(l => /^\d/.test(l));
};

const warn = console.warn; console.warn = () => {};

// ── F1 战斗段吃显式时长 ──
const combatSB = ['场景：tavern',
  '镜头1 (0.0-4.0s)：中景·平视 | 距离5 | 英雄向守卫发起攻击（持续2秒） → 固定机位'].join('\n');
const cm = storyboardToMacro(combatSB);
const cA = section(cm, '[人物A]');
ok(cA.some(l => /attack dur=2(\s|$)/.test(l)), 'F1 战斗段显式「持续2秒」生效：attack dur=2');
ok(!cA.some(l => /attack dur=1\.18/.test(l)), 'F1 反向：不再残留规划器默认 attack dur=1.18');
ok(cA.some(l => /^0\.\d+: attack dur=2/.test(l)), 'F1 位置：显式时长落在首个实质动作行（原时点保留）');

// ── F2 三镜三片连续切片保留 ──
const sliceSB = ['场景：tavern',
  '镜头1 (0.0-1.7s)：中景·平视 | 距离5 | 英雄挥手（持续1.2秒） → 固定机位',
  '镜头2 (1.7-3.4s)：中近景·平视 | 距离4 | 英雄挥手（持续1.2秒） → 固定机位',
  '镜头3 (3.4-5.1s)：特写·平视 | 距离3 | 英雄挥手（持续1.2秒） → 固定机位'].join('\n');
const sm = storyboardToMacro(sliceSB);
const sA = section(sm, '[人物A]');
const waves = sA.filter(l => /: wave dur=1\.2(\s|$)/.test(l));
ok(waves.length === 3, 'F2 三镜三片：A 的 wave 切片 3 条全部保留（旧版中间片被规则3吞掉）');
ok(waves.length === 3 && waves[0] < waves[1] && waves[1] < waves[2], 'F2 时序递增、各自落镜');
ok(sA.filter(l => /: face\b/.test(l)).length === 1, 'F2 反向：face 仍只留一条（规则1 未被豁免波及）');

// ── 零回归锚：单镜普通挥手仍只 1 条（不因豁免而多出动作） ──
console.warn = () => {};
const oneSB = ['场景：tavern',
  '镜头1 (0.0-3.0s)：中景·平视 | 距离5 | 英雄挥手 → 固定机位'].join('\n');
const om = storyboardToMacro(oneSB);
console.warn = warn;
const oA = section(om, '[人物A]');
ok(oA.filter(l => /: wave\b/.test(l)).length === 1, '零回归：单镜普通挥手仍 1 条 wave（无显式切片不多生动作）');
ok(oA.some(l => /wave dur=2\.33/.test(l)), '零回归：单镜普通挥手产物保持原值 dur=2.33');

console.log(`\n结果：${passN} 过 / ${failN} 败`);
process.exit(failN ? 1 : 0);
