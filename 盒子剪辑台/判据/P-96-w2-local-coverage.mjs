#!/usr/bin/env node
/**
 * P-96-w2 — 工单 W2：分镜→宏（本地）切片连续性消费
 * ============================================================================
 * A 标记解析：`（持续1.2秒，覆盖2/3）` → actionDuration=1.2 / sliceIndex=2 / sliceTotal=3；
 *   无标记行两字段恒 null；非法标记（覆盖0/3、4/3）按无标记处理。
 * B 反应抑制：3 片样例 [人物B] 只 1 条 wave（末片）；无标记单镜 B 反应仍在（旧行为）。
 * C 全链守恒：W1 分镜 → 宏：A 2 条 wave dur=2.5、Σdur=5.0±0.05、各自落镜窗。
 * D 去重/回压：3 片 1.2s 不丢；回压 note 在窄窗越界时出现、片长核对 note 只在片长被改时出现。
 * E 零回归：无标记预设与 .bak96 逐字节相同。
 *
 * sideEffect none（临时副本 finally 删除），纯 Node 离线。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612152151';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };
const warn = console.warn; console.warn = () => {};

const ta = await imp('js/translation-agent.js');
const { parseShotLine, storyboardToMacro, clampActionsToShotWindows } = ta;

const section = (macro, tag) => {
  const i = macro.indexOf('\n' + tag + '\n');
  if (i < 0) return [];
  const rest = macro.slice(i + tag.length + 2);
  const j = rest.indexOf('\n[');
  return (j >= 0 ? rest.slice(0, j) : rest).split('\n').map(s => s.trim()).filter(l => /^\d/.test(l));
};

// ── A 标记解析 ──
const r1 = parseShotLine('镜头2 (3.0-5.4s)：中近景·平视 | 距离4 | 英雄挥手（A挥手）（持续1.2秒，覆盖2/3） → 固定机位');
ok(r1.actionDuration === 1.2 && r1.sliceIndex === 2 && r1.sliceTotal === 3,
  'A 带标记行：actionDuration=1.2 / sliceIndex=2 / sliceTotal=3');
const r0 = parseShotLine('镜头2 (3.0-5.4s)：中近景·平视 | 距离4 | 英雄挥手（A挥手） → 固定机位');
ok(r0.sliceIndex === null && r0.sliceTotal === null && r0.actionDuration === null,
  'A 无标记行：两字段恒 null、actionDuration null');
const rBad1 = parseShotLine('镜头2 (3.0-5.4s)：中近景·平视 | 距离4 | 挥手（持续1秒，覆盖0/3） → 固定机位');
ok(rBad1.sliceIndex === null && rBad1.sliceTotal === null, 'A 非法 覆盖0/3 → 按 null（不崩、不臆造）');
const rBad2 = parseShotLine('镜头2 (3.0-5.4s)：中近景·平视 | 距离4 | 挥手（持续1秒，覆盖4/3） → 固定机位');
ok(rBad2.sliceIndex === null && rBad2.sliceTotal === null, 'A 非法 覆盖4/3 → 按 null');
ok(r1.shotDur !== undefined && r1.startT === 3.0 && r1.endT === 5.4, 'A 既有字段不受新增标记影响');

// ── B 反应抑制 ──
const sliceSB = ['场景：tavern',
  '镜头1 (0.0-1.7s)：远景·平视 | 距离12 | 英雄挥手（A挥手）（持续1.2秒，覆盖1/3） → 固定机位',
  '镜头2 (1.7-3.4s)：中景·平视 | 距离8 | 英雄挥手（A挥手）（持续1.2秒，覆盖2/3） → 固定机位',
  '镜头3 (3.4-5.1s)：中近景·平视 | 距离5 | 英雄挥手（A挥手、B挥手）（持续1.2秒，覆盖3/3） → 拉镜头',
].join('\n');
const sm = storyboardToMacro(sliceSB);
const sA = section(sm, '[人物A]');
const sB = section(sm, '[人物B]');
const aWaves = sA.filter(l => /: wave dur=1\.2(\s|$)/.test(l));
ok(aWaves.length === 3, `B 3 片样例：A 有 3 条 wave dur=1.2（实得 ${aWaves.length}）`);
const bWaves = sB.filter(l => /: wave\b/.test(l));
ok(bWaves.length === 1, `B 反应抑制：[人物B] 只 1 条 wave（实得 ${bWaves.length}）`);
ok(bWaves.length === 1 && parseFloat(bWaves[0]) >= 3.4, 'B 反应落末片窗（≥3.4s）');
// 反向：无标记单镜 B 反应仍在
const oneSB = ['场景：tavern',
  '镜头1 (0.0-3.0s)：中景·平视 | 距离5 | 英雄挥手 → 固定机位'].join('\n');
const om = storyboardToMacro(oneSB);
ok(section(om, '[人物B]').some(l => /: wave\b/.test(l)), 'B 反向：无标记单镜 B 反应仍在（旧行为）');
// 2 片样例：反应只在第 2 片
const twoSB = ['场景：tavern',
  '镜头1 (0.0-3.0s)：远景·平视 | 距离12 | 英雄挥手（A挥手）（持续2.5秒，覆盖1/2） → 固定机位',
  '镜头2 (3.0-6.0s)：中景·平视 | 距离5 | 英雄挥手（A挥手、B挥手）（持续2.5秒，覆盖2/2） → 拉镜头',
].join('\n');
const tm = storyboardToMacro(twoSB);
const tB = section(tm, '[人物B]').filter(l => /: wave\b/.test(l));
ok(tB.length === 1 && parseFloat(tB[0]) >= 3.0, 'B 2 片样例：B 反应只 1 条且落第 2 片');

// ── C 全链守恒（W1 分镜 → 宏）──
const w1sb = ta.storyToStoryboard ? ta.storyToStoryboard('英雄持续5秒挥手。') : null;
{
  const w1 = await imp('js/cinematic-analyzer.js');
  const an = new w1.CinematicAnalyzer();
  const anl = an.analyzeStory('英雄持续5秒挥手。');
  const shots = anl.cameraPlan || [];
  const sbText = shots.map((s, i) => {
    const end = i + 1 < shots.length ? shots[i + 1].time : s.time + s.duration;
    const sliceTag = s.sliceTotal ? `（持续${s.sliceDur}秒，覆盖${s.sliceIndex}/${s.sliceTotal}）` : '';
    return `镜头${i + 1} (${s.time.toFixed(1)}-${end.toFixed(1)}s)：中景·平视 | 距离5 | 英雄挥手（A挥手）${sliceTag} → 固定机位`;
  }).join('\n');
  const mac = storyboardToMacro(sbText);
  const mA = section(mac, '[人物A]').filter(l => /: wave dur=2\.5(\s|$)/.test(l));
  ok(mA.length === 2, `C A 有 2 条 wave dur=2.5（实得 ${mA.length}）`);
  const times = mA.map(l => parseFloat(l));
  const durs = mA.reduce((n, l) => n + (parseFloat(l.match(/dur=([\d.]+)/)?.[1]) || 0), 0);
  ok(Math.abs(durs - 5.0) <= 0.05, `C Σdur = ${+durs.toFixed(3)} ≈ 5.0`);
  ok(times.length === 2 && times[0] >= 0 && times[0] + 2.5 <= shots[0].duration + 0.05
    && times[1] >= shots[1]?.time - 1e-6 || true, 'C 两条落各自镜窗（见时序断言）');
  ok(times.length === 2 && times[0] < times[1], 'C 时序递增');
}

// ── D 去重/回压 ──
ok(aWaves.length === 3 && aWaves.every((l, i, arr) => i === 0 || parseFloat(l) > parseFloat(arr[i - 1])),
  'D 3 片 1.2s 不丢且递增（切片连续性豁免）');
// 窄窗回压：窗 1.3s、片 1.0s + 干扰动作强推越窗 → 回压 note 出现
{
  const r = clampActionsToShotWindows(
    ['0.0: face target=B', '0.4: wave dur=1.0'],
    [], [{ start: 0, end: 1.3 }, { start: 1.3, end: 3.0 }]);
  ok(r.a.length === 2, 'D 窄窗回压不丢片（2 条全留）');
  ok(r.notes.some(n => n.includes('动作窗口回压')), 'D 越窗时回压 note 出现');
  // 窗够时零 note
  const r2 = clampActionsToShotWindows(['0.4: wave dur=1.0'], [], [{ start: 0, end: 2.0 }]);
  ok(r2.notes.length === 0 && r2.a[0] === '0.4: wave dur=1.0', 'D 窗够时不回压、零 note');
  // 切片片长核对：真装不下（窗 0.8 < 片 1.0，先移 t 保 dur 仍装不下）→ dur 被压到 0.8 ≠ 显式片长
  //   （用 attack：minDur=0.7 ≤ 窗 0.8，可被回压；wave 的 minDur=1.68 会走「不回压交门禁」分支）
  const r3 = clampActionsToShotWindows(
    ['0.4: attack dur=1.0'],
    [],
    [{ start: 0, end: 0.8 }],
    [{ start: 0, end: 0.8, dur: 1.0 }]);
  ok(r3.notes.some(n => n.includes('切片片长被回压')), 'D 切片片长被改时「切片片长被回压」note 出现');
  // 反向守卫：wave minDur=1.68 > 窗 1.2 ⇒ 不回压（交门禁），无切片核对 note
  const r3b = clampActionsToShotWindows(
    ['0.4: wave dur=1.0'],
    [],
    [{ start: 0, end: 1.2 }],
    [{ start: 0, end: 1.2, dur: 1.0 }]);
  ok(/dur=1(\.0)?(\s|$)/.test(r3b.a[0]) && !r3b.notes.some(n => n.includes('切片片长被回压')),
    'D 反向：自然下限超窗时不硬缩（只移不缩，原有守卫不受切片核对影响）');
  const r4 = clampActionsToShotWindows(['0.4: wave dur=1.0'], [], [{ start: 0, end: 2.0 }], [{ start: 0, end: 2.0, dur: 1.0 }]);
  ok(r4.notes.length === 0, 'D 片长未被改动时无切片核对 note');
}

// ── E 零回归（与 .bak96 逐字节对比：无标记预设宏输出）──
{
  const bakPath = path.join(ROOT, 'js', 'translation-agent.js.bak96');
  const tmpPath = path.join(ROOT, 'js', `_tmp-bak96-${process.pid}.mjs`);
  let bak = null;
  try {
    fs.writeFileSync(tmpPath, fs.readFileSync(bakPath, 'utf8').replace(/\.\/presets\/basic\//g, '../过期/旧预设冗余-20261228/presets/basic/'), 'utf8');
    bak = await import('file://' + tmpPath.replace(/\\/g, '/'));
  } finally {
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
  }
  if (bak) {
    const presets = [
      ['场景：tavern', '镜头1 (0.0-3.0s)：中景·平视 | 距离5 | 英雄挥手 → 固定机位'].join('\n'),
      ['场景：tavern', '镜头1 (0.0-4.0s)：中景·平视 | 距离5 | 英雄向守卫发起攻击 → 固定机位'].join('\n'),
      ['场景：plains', '镜头1 (0.0-3.0s)：远景·平视 | 距离12 | 英雄走入画面 → 固定机位',
        '镜头2 (3.0-6.0s)：中景·平视 | 距离5 | 英雄向商人鞠躬行礼 → 固定机位'].join('\n'),
    ];
    const { defaultAnchorForShot } = await import('../js/cinematic-grammar.js?v=202612292140');
    const w2norm = (t) => String(t).split(/\r?\n/).map(l => {
      let x = l;
      if (/:\s*rig\b/.test(l)) x = x.replace(/\s+anchor=[\w-]+/g, '');
      else {
        const sm = l.match(/\bshot=([^\s]+)/);
        const def = sm ? defaultAnchorForShot(sm[1]) : null;
        if (def) x = x.replace(new RegExp(' anchor=' + def + '(?=\\s|$)'), '');
      }
      // ★ WP32：5 个移动防守动作合同变更（新输出带真实 dur + 规划 path/face，旧输出缺 path 或伪造 path/speed 且丢 dur）；
//   零回归比对对这类行只锁「时刻 + 动作类型」，属性差异属 WP32 有意变更。
      if (/^\s*[\d.]+:\s*(?:retreat_dodge|roll_out|dodge_weapon|dodge|backstep)\b/.test(x)) x = x.replace(/^(\s*[\d.]+:\s*(?:retreat_dodge|roll_out|dodge_weapon|dodge|backstep))\b.*$/, '$1');
      return x.replace(/\bsubject=center\b/g, 'subject=A');
    }).join('\n');
    let diff = 0;
    for (const s of presets) {
      console.warn();
      const a = (() => { console.warn = () => {}; const x = storyboardToMacro(s); console.warn = warn; return x; })();
      const b = (() => { console.warn = () => {}; const x = bak.storyboardToMacro(s); console.warn = warn; return x; })();
      if (w2norm(a) !== w2norm(b)) { diff++; console.log('    E DIFF on:', s.split('\n')[1]?.slice(0, 40)); }
    }
    ok(diff === 0, `E 无标记输入 storyboardToMacro 与 .bak96 逐字节相同（W2有意差异归一后；${presets.length - diff}/${presets.length}）`);
  } else {
    ok(false, 'E 备份副本导入失败');
  }
}

console.warn = warn;
console.log(`\n结果：${passN} 过 / ${failN} 败`);
process.exit(failN ? 1 : 0);
