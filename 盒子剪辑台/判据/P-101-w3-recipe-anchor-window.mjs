#!/usr/bin/env node
/**
 * P-101-w3 — 第101轮 W3：组合层配方 lane 锚点透传 + 组窗主轨上界（windowEnd）
 *
 * 病灶：① 第51轮删掉 lane.anchor 后，配方副本行无 anchor=（双人汇流 F1–F4 四个机位
 *   不知道看向人物哪个部位）；② 组窗长度只按源动作时长算，不看主轨下一切点 ⇒ 副本行
 *   越过下一作者 cut 继续占住画面（conversation 5s 作者 ots_close 被 19.25 lane4 覆盖）。
 * 修法：reverse.mjs 四条 lane 恢复 anchor:'head'；applyRecipe spec 增 anchor（经
 *   normalizeAnchorKeyStrict 严格归一，未声明 → null）；copySpecToMacroLine 在 over= 之后、
 *   az= 之前输出 anchor=；组窗 D 再按 windowEnd（下一主轨 cut/shot）夹逼，越界（dur≤0.02）lane 不产出；
 *   injectGroupCopiesIntoMacro 取候选时刻之后最近主轨 cut 作 windowEnd 传入。
 *
 * sideEffect: none。纯 Node 离线。
 */
import reverse from '../js/combo-recipes/reverse.mjs?v=202612292140';
import { applyRecipe, buildReversePresetPlan, copySpecToMacroLine } from '../js/combo-presets.mjs?v=202612292140';
import { injectGroupCopiesIntoMacro } from '../js/converters/local/_nid-group.mjs?v=202612292140';

let passN = 0, failN = 0;
const ok = (cond, m, d = '') => {
  if (cond) { passN++; console.log('  ✓ ' + m); }
  else { failN++; console.log('  ✗ ' + m + (d ? `  → ${d}` : '')); }
};

const ARGS = {
  group: { time: 17, duration: 3 },
  leadPos: { id: 'A', x: -8, z: 0 },
  supportPos: { id: 'B', x: 5, z: 0 },
  sourceNodeId: 'n-a1',
};
const times = (plan) => plan.map(x => x.absTime);
const durs = (plan) => plan.map(x => x.duration);

// ── A 配方 lane 锚点透传 + 序列化顺序 ──
{
  ok(reverse.lanes.length === 4 && reverse.lanes.every(l => l.anchor === 'head'),
    'A1 reverse.mjs 四条 lane 均声明 anchor=head', JSON.stringify(reverse.lanes.map(l => l.anchor)));
  const plan = applyRecipe(reverse, ARGS);
  ok(plan.length === 4 && plan.every(x => x.anchor === 'head'),
    'A2 applyRecipe(REVERSE) 四条 spec 均 anchor=head', JSON.stringify(plan.map(x => x.anchor)));
  const l0 = copySpecToMacroLine(plan[0]);
  ok(/\banchor=head\b/.test(l0), 'A3 copySpecToMacroLine 输出含 anchor=head', l0);
  const iShot = l0.indexOf('shot='), iSub = l0.indexOf('subject='), iOver = l0.indexOf('over='), iAnchor = l0.indexOf('anchor=');
  ok(iShot >= 0 && iShot < iSub && iSub < iOver && iOver < iAnchor,
    'A4 字段顺序 shot→subject→over→anchor', `shot=${iShot} sub=${iSub} over=${iOver} anchor=${iAnchor}`);
  const l2 = copySpecToMacroLine(plan[2]);
  const ia = l2.indexOf('anchor='), iaz = l2.indexOf('az=');
  ok(/\bshot=CLOSE_UP\b/.test(l2) && ia > 0 && iaz > ia, 'A5 特写 lane 输出 anchor= 在 az= 之前', l2);
}

// ── B 未声明 anchor 的配方：零回归（null + 无 anchor=） ──
{
  const custom = {
    id: 'x', name: 'x', description: 'x', needsMembers: 2,
    lanes: [{ lane: 1, shotType: 'CLOSE_UP', subjectRole: 'lead', sourceRole: 'lead', overRole: null,
      frameH: 1.87, framex: 0.33, azRelDeg: 30, durationFraction: 1 }],
  };
  const plan = applyRecipe(custom, ARGS);
  ok(plan.length === 1 && plan[0].anchor === null, 'B1 未声明 anchor → spec.anchor === null', String(plan[0].anchor));
  const line = copySpecToMacroLine(plan[0]);
  ok(!/\banchor=/.test(line), 'B2 序列化无 anchor=（零回归）', line);
}

// ── C windowEnd 夹逼：D = min(源时长, windowEnd - group.time) ──
{
  const p19 = applyRecipe(reverse, { ...ARGS, windowEnd: 19 });
  ok(JSON.stringify(times(p19)) === JSON.stringify([17.34, 17.76, 18.17, 18.59]) && JSON.stringify(durs(p19)) === JSON.stringify([1.66, 1.24, 0.83, 0.41]),
    'C1 windowEnd=19 → D=2，底镜开场 0.34s，lane 起播 17.34/17.76/18.17/18.59（dur 1.66/1.24/0.83/0.41）',
    JSON.stringify(times(p19)) + ' / ' + JSON.stringify(durs(p19)));
  ok(p19.every(x => x.absTime < 19), 'C2 无 lane 落在 ≥19（主轨下一切点之外）');
  const pDef = applyRecipe(reverse, ARGS);
  ok(JSON.stringify(times(pDef)) === JSON.stringify([17.51, 18.13, 18.76, 19.38]),
    'C3 windowEnd 缺省 → 底镜开场 0.51s 后 17.51/18.13/18.76/19.38', JSON.stringify(times(pDef)));
  const pOld = buildReversePresetPlan({
    group: { time: 17, duration: 3 }, charA: { id: 'A', x: -8, z: 0 }, charB: { id: 'B', x: 5, z: 0 }, sourceNodeId: 'n-a1',
  });
  ok(JSON.stringify(times(pOld)) === JSON.stringify([17.51, 18.13, 18.76, 19.38]),
    'C4 buildReversePresetPlan 直接调用（无 windowEnd）同样保留底镜开场', JSON.stringify(times(pOld)));
}

// ── D windowEnd 使 lane 起点 ≥ 窗口尾 → 该 lane 不产出 ──
{
  const p = applyRecipe(reverse, { ...ARGS, windowEnd: 17.05 });
  ok(p.length === 2 && p.every(x => x.lane <= 2),
    'D1 windowEnd=17.05 → D=0.05，底镜开场 0.0085s 后 lane3/4 时长 ≤ 0.02s 取整为 0.02 不产出（剩 2 条）', JSON.stringify(p.map(x => x.lane)));
  const p0 = applyRecipe(reverse, { ...ARGS, windowEnd: 17.02 });
  ok(p0.length === 0, 'D2 windowEnd=17.02 → 全部 lane 时长不足，0 条产出', JSON.stringify(p0.map(x => x.lane)));
}

// ── E 注入器：town 夹具（17s 组、19s 主轨、源动作 dur=3）副本不越过 19s ──
{
  const FIX = [
    '[场景]', 'type=town', '',
    '[镜头]', '19: cut shot=wide subject=A', '',
    '[人物A]', 'pos=-8,15,0', '17: nod nid=n001 dur=3', '',
    '[人物B]', 'pos=5,15,0', '17: nod nid=n002 dur=3', '',
  ].join('\n');
  const out = injectGroupCopiesIntoMacro(FIX);
  const copyLines = out.split('\n').filter(l => /\bcopyOf=/.test(l));
  const ct = copyLines.map(l => parseFloat((l.trim().match(/^([\d.]+)\s*:/) || [])[1]));
  ok(copyLines.length === 4 && ct.every(t => t < 19 && Number.isFinite(t)),
    'E1 副本行时间均 < 19（被下一主轨 wide cut 夹住）', JSON.stringify(ct));
  ok(!/\b19\.25:\s*cut\b/.test(out), 'E2 原 19.25 lane4 不再出现');
  ok(/17: group group=A,B subjects=A,B\s/.test(out), 'E3 group 行仍在（17s 声明不变）');
  ok(/\b17\.34:\s*cut\b/.test(out) && /\b17\.76:\s*cut\b/.test(out) && /\b18\.17:\s*cut\b/.test(out) && /\b18\.59:\s*cut\b/.test(out),
    'E4 副本落点 17.34/17.76/18.17/18.59（D=2 底镜开场 0.34s 后叠铺）');
  ok(copyLines.every(l => /\banchor=head\b/.test(l) || /\banchor=upper\b/.test(l) || /\banchor=full\b/.test(l)),
    'E5 四条副本行均带锚点（配方 anchor 已透传到注入产物）', copyLines.join(' || ').slice(0, 200));
}

console.log(`\nP-101-w3 合计：通过 ${passN} / 失败 ${failN}`);
process.exit(failN ? 1 : 0);
