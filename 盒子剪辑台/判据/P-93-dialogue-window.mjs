#!/usr/bin/env node
/**
 * P-93-dialogue-window — 第93轮评估顺手修的三处算法缺陷
 *
 * A 本地 1→2 内容驱动：台词引号内的词不得当动作/入场/退场触发词
 *   （第92轮遗留 T5 实证：「…今天总算可以一起回家了。」被 leaveKw 判成「告别离去」，
 *    台词镜被吃掉）。修法：关键词与动作识别只在叙述文本上做。正向：台词句成镜+字幕在；
 *   负向锚：无台词的「他挥手告别。」仍走告别镜。
 * B 本地 2→3 窗口拟合覆盖面：第92轮只拟合 planSocialBeats 社交链，战斗链（planCombatBeats）
 *   实跑越窗；现由同一拟合器 _fitBeatLinesToWindow 覆盖战斗/入场链。
 *   正向：攻击/重击/走来的动作链尾 ≤ 镜尾；反向锚：宽裕窗口逐字原样；负向控制：
 *   拟合下限不得把原 dur 抬高。
 * C API 2→3 时间成本 conformance：第92轮成本表未接 macro-ir 管线（调用缺失）。
 *   正向：动作越镜尾 / 台词秒数>镜长必红；负向：合格 IR 与移动类跨切点豁免必绿。
 *
 * sideEffect none，纯 Node 离线。
 */
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612152151';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

let passN = 0, failN = 0;
const ok = (cond, m) => { if (cond) { passN++; console.log('  ✓ ' + m); } else { failN++; console.log('  ✗ ' + m); } };

const winOf = (sb) => [...String(sb).matchAll(/镜头\d+\s*\(([\d.]+)\s*[-–]\s*([\d.]+)s?\)/g)]
  .map(m => [parseFloat(m[1]), parseFloat(m[2])]);
const overflowOf = (sb, macro) => {
  const wins = winOf(sb);
  const lines = String(macro).split('\n');
  const ci = lines.indexOf('[镜头]');
  const actLines = (ci >= 0 ? lines.slice(0, ci) : lines).filter(l => /^[\d.]+: /.test(l));
  const bad = [];
  for (const l of actLines) {
    const m = l.match(/^([\d.]+): (.+)$/);
    if (!m) continue;
    const t = parseFloat(m[1]);
    const a = m[2];
    if (/^(cut|group|rig|orbit|fade)/.test(a)) continue;
    let dur = 0;
    const dm = a.match(/\bdur=([\d.]+)/);
    if (dm) dur = parseFloat(dm[1]);
    const wm = a.match(/^walk path=([^ ]+) speed=([\d.]+)/);
    if (wm) {
      const pts = wm[1].split(';').map(q => q.split(',').map(Number));
      let L = 0;
      for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
      dur = L / parseFloat(wm[2]);
    }
    if (!(dur > 0)) continue;
    const host = wins.find(([x, y]) => t >= x - 1e-6 && t < y);
    if (host && t + dur > host[1] + 0.05) bad.push(`${t}+${dur.toFixed(2)}>${host[1]} ${a.split(' ')[0]}`);
  }
  return bad;
};

// ── A 台词不触发动作/退场关键词（本地 1→2）───────────────────
{
  const { story_to_storyboard } = await imp('js/converters/local/story_to_storyboard.js');
  const sLine = '他低声说道：「你终于来了，我等了你整整十年，今天总算可以一起回家了。」她点了点头。';
  const out = story_to_storyboard(sLine).output;
  ok(!/告别离去|挥手|行走/.test(out.split('\n').filter(l => /^镜头/.test(l)).join('\n')),
    'A1 台词句不再被判成告别离去（引号内「回家」不触发退场）');
  ok(/字幕1/.test(out) && /回家/.test(out), 'A2 台词进入字幕行（字幕保留）');
  // ★ 第97轮 W1 方案A改判：「她点了点头」子句无台词 → 正常切片 2 片 ⇒ 3 镜（台词镜 + 点头×2）
  ok((out.match(/^镜头\d+/gm) || []).length === 3, 'A3 台词镜 + 点头子句切片 2 片 = 3 镜（第97轮方案A）');
  const m1 = out.match(/镜头1 \(0\.0-([\d.]+)s\)/);
  ok(!!m1 && parseFloat(m1[1]) >= 5.0, `A4 台词镜时长走成本表（${m1 ? m1[1] : '?'}s ≥ 台词 4s）`);
  // 反向锚：无台词的告别故事仍走告别编舞
  const waveSb = story_to_storyboard('他挥手告别。').output;
  const { storyboard_to_macro } = await imp('js/converters/local/storyboard_to_macro.js');
  const waveMacro = storyboard_to_macro(waveSb).output;
  ok(/wave dur=/.test(waveMacro) && /walk path=/.test(waveMacro), 'A5 负向锚：无台词「他挥手告别。」仍产 wave+walk');
  // 动作 beat 句内嵌长台词：phase 时长必须抬到台词秒数（旧 4.0s → 7.0s）
  const mixOut = story_to_storyboard('他点头说：「从今天起你就是这个山谷的守夜人了，每到黄昏就点燃灯塔，直到最后一盏灯熄灭为止，这是我们的约定。」').output;
  const m6 = mixOut.match(/镜头1 \(0\.0-([\d.]+)s\)/);
  ok(!!m6 && parseFloat(m6[1]) === 7, `A6 点头句内嵌 42 字台词镜长 ${m6 ? m6[1] : '?'}s = 7.0s（成本下限生效）`);
}

// ── B 本地 2→3 战斗/入场链窗口拟合（同一拟合器）────────────
{
  const { story_to_storyboard } = await imp('js/converters/local/story_to_storyboard.js');
  const { storyboard_to_macro } = await imp('js/converters/local/storyboard_to_macro.js');
  const ta = await imp('js/translation-agent.js');
  for (const [name, s] of [
    ['B1 攻击/闪避/反击', '他冲上去攻击。她闪避，然后反击。'],
    ['B2 重击必杀', '他重击必杀。她倒下了。'],
    ['B3 入场走来', '他从远处走来，挥手致意。'],
  ]) {
    const sb = story_to_storyboard(s).output;
    const macro = storyboard_to_macro(sb).output;
    const bad = overflowOf(sb, macro);
    ok(bad.length === 0, `${name}：动作链尾全部 ≤ 所在镜尾（越界 ${bad.length} 项：${bad.slice(0, 3).join('; ')}）`);
  }
  // 反向锚：宽裕窗口逐字原样（不拟合不改写）
  const a1 = ta.planCombatBeats('他重击必杀', 0, 10).a;
  const a0 = ta.planCombatBeats('他重击必杀', 0).a;
  ok(JSON.stringify(a1) === JSON.stringify(a0), 'B4 宽裕窗口战斗规划逐字原样（零回归锚）');
  // 负向控制：拟合不改写 dur 为更大值（逐个动作对齐比较，A/B 各自比较）
  const tight = ta.planCombatBeats('他重击必杀', 0, 2.5);
  const durMap = (ls) => ls.map(l => { const m = l.match(/^\d+(?:\.\d+)?: (\w+) dur=([\d.]+)/); return m ? [m[1], parseFloat(m[2])] : null; }).filter(Boolean);
  const pairs = (o, f) => o.every(([t, d], i) => f[i] && f[i][0] === t && f[i][1] <= d + 1e-6);
  const okA = pairs(durMap(a0), durMap(tight.a));
  const okB = pairs(durMap(ta.planCombatBeats('他重击必杀', 0).b), durMap(tight.b));
  ok(okA && okB, `B5 拟合 dur 只缩不涨（A:${JSON.stringify(durMap(a0))}→${JSON.stringify(durMap(tight.a))}）`);
}

// ── C API 2→3 时间成本 conformance ──────────────────────────
{
  const { runMacroIrPipeline } = await imp('js/converters/macro-ir-pipeline.js');
  const SB = [
    '镜头1 (0-3s)：中景·平视 | 距离5 | A向B挥手 → 固定机位',
    '镜头2 (3-6s)：中景·平视 | 距离5 | A说话 → 固定机位',
  ].join('\n');
  const mk = (act, sub) => JSON.stringify({
    scene: { type: 'plains' },
    camera: [
      { time: 0, type: 'cut', shotType: 'medium', subject: 'A', duration: 3, support: 'locked_off' },
      { time: 3, type: 'cut', shotType: 'medium', subject: 'A', duration: 3, support: 'locked_off' },
    ],
    characters: [{ skin: 'hero', position: [-4, 15, 0], actions: [act] }],
    subtitles: sub ? [sub] : [],
  });
  const bad = await runMacroIrPipeline({
    storyboard: SB,
    llmInvoke: async () => mk(
      { time: 2.0, type: 'wave', duration: 2.0 },
      { time: 3.3, speaker: 'A', text: '从今天起你就是这个山谷的守夜人了，每到黄昏就点燃灯塔，直到最后一盏灯熄灭为止。' }),
    maxRepairRounds: 0,
  });
  // ★ 第94轮 W4-D 契约滚动：越窗动作先被确定性回压（能装下的不再报错、不再漏出），
  //   门禁只拦"回压也装不下"的真错误。C1 由「门禁必红」改为「回压回窗 + note 可见」。
  const badAct = ((bad.ir || {}).characters || [])[0]?.actions?.[0] || {};
  ok(badAct.time + badAct.duration <= 3 + 0.05
    && (bad.normalizeNotes || []).some(n => /时间窗回压/.test(n))
    && !(bad.conformanceErrors || []).some(e => /结束.*镜头尾/.test(e)),
    'C1 表演动作越镜尾被确定性回压回窗内（W4-D：可装下的不报错且不漏出）');
  // WP19 收口：门禁文案已结构化为 code/path（subtitle-time-range-invalid），旧断言只匹配中文「台词需」遂假红；
  // 行为仍是 hard gate（bad.ok=false），改为断言结构化错误码 + 定位，避免文案再改时判据失效。
  ok(bad.ok === false
    && (bad.conformanceViolations || []).some(v => v.code === 'subtitle-time-range-invalid' && v.path === 'subtitles[0]')
    && (bad.conformanceErrors || []).includes('subtitle-time-range-invalid'),
    'C2 台词秒数 > 镜长必红：结构化错误码 subtitle-time-range-invalid@subtitles[0]（API 2→3 门禁）');
  const good = await runMacroIrPipeline({
    storyboard: SB,
    llmInvoke: async () => mk({ time: 0.5, type: 'wave', duration: 1.5 }, { time: 3.3, speaker: 'A', text: '你好' }),
    maxRepairRounds: 0,
  });
  ok(good.ok === true && (good.conformanceErrors || []).length === 0, 'C3 合格 IR 必绿');
  const walk = await runMacroIrPipeline({
    storyboard: SB,
    llmInvoke: async () => mk({ time: 2.0, type: 'walk', duration: 4.0, path: [[-4, 15, 0], [1, 15, 0]] }, null),
    maxRepairRounds: 0,
  });
  ok(!(walk.conformanceErrors || []).some(e => /结束.*镜头尾/.test(e)),
    'C4 负向控制：移动类 walk 跨切点豁免（不报越尾）');
}

console.log(`\nP-93-dialogue-window: ${passN} pass / ${failN} fail`);
process.exit(failN > 0 ? 1 : 0);
