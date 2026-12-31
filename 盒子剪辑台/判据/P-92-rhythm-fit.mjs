#!/usr/bin/env node
/**
 * P-92-rhythm-fit — 时间成本表与镜头窗口拟合（第92轮）
 *
 * 守什么：
 *   A 时间成本表（js/time-cost.js）：动作自然时长来自 actions 模块（单一真源，
 *     表内禁写字面量时长）；台词语速 8 字/秒 + 1s 起收；句子镜时长 = max(旧字数口径,
 *     台词秒数) 夹 [2.5,8]，超长台词句成本下限必须生效（改前 6.0 → 改后 7.0 的绑定案例）。
 *   B 2→3 窗口拟合（translation-agent.js planSocialBeats）：动作链尾 ≤ 镜尾-0.3 时
 *     输出逐字不变（零回归锚）；3.0s 窗口的挥手+行走链必须压进窗口（T3）；改窗口必须
 *     改变动作行（T4 反匀速）；走位提速不缩时（speed 升、path 不变）。
 *   C intensity 口径（storyboard-ir.js normalizeAction）：钳制 [0,2]；1.8 保留、
 *     3.5→2、负值→0（Node 手册 04：1.0 标准，>1 夸张；消费端最大 2.0）。
 *   D API 时间 conformance 三项（storyboard-ir.js validateStoryboardIR）：镜长越窗、
 *     台词秒数>镜长、动作越镜尾，各自正反向（越界必红、合格必绿）。
 *
 * sideEffect none，纯 Node 离线。
 */
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612152151';
const imp = (p) => import('file://' + path.join(ROOT, p).replace(/\\/g, '/') + V);

let passN = 0, failN = 0;
const pass = (m) => { passN++; console.log('  ✓ ' + m); };
const fail = (m) => { failN++; console.log('  ✗ ' + m); };
const ok = (cond, m) => (cond ? pass(m) : fail(m));

// ── A 时间成本表 ─────────────────────────────────────────
{
  const tc = await imp('js/time-cost.js');
  ok(tc.ACTION_COST_TABLE.wave === 2.4, `A1 wave 自然时长=2.4（实为 ${tc.ACTION_COST_TABLE.wave}）`);
  ok(tc.ACTION_COST_TABLE.nod > 0.9 && tc.ACTION_COST_TABLE.nod < 1.1, 'A2 nod 自然时长≈1.0（来自 nodding.js）');
  ok(tc.ACTION_COST_TABLE.walk === undefined, 'A3 walk 不在表内（时长由路径长/速度反推）');
  ok(tc.speechSeconds('他低声说道：「你终于来了，我等了你整整十年，今天总算可以一起回家了。」') === 4,
    'A4 24字台词 = ceil(24/8)+1 = 4s');
  ok(tc.sentenceShotDuration('他说：「从今天起你就是这个山谷的守夜人了，每到黄昏就点燃灯塔，直到最后一盏灯熄灭为止，这是我们的约定。」') === 7,
    'A5 绑定案例：42字台词句镜长 7.0s（旧公式给 6.0）');
  ok(tc.sentenceShotDuration('他点了点头。') === 3, 'A6 短句仍走旧字数口径下限 3s（零回归锚）');
  // 单一真源：time-cost.js 源码里不得出现动作时长字面量（FIXED_COST 两个位姿值除外）
  const fsMod = await import('node:fs');
  const src = fsMod.readFileSync(path.join(ROOT, 'js', 'time-cost.js'), 'utf8');
  const literals = [...src.matchAll(/duration:\s*[\d.]+/g)];
  ok(literals.length === 0, 'A7 time-cost.js 无动作时长字面量（单一真源，数据来自 actions 模块）');
}

// ── B 2→3 窗口拟合 ───────────────────────────────────────
{
  const { story_to_storyboard } = await imp('js/converters/local/story_to_storyboard.js');
  const { storyboard_to_macro } = await imp('js/converters/local/storyboard_to_macro.js');
  // T3：3.0s 窗口的告别镜，动作链必须压进镜尾
  const sb = story_to_storyboard('他挥手告别。').output;
  const macro = storyboard_to_macro(sb).output;
  const wave = macro.match(/^([\d.]+): wave dur=([\d.]+)/m);
  const walk = macro.match(/^([\d.]+): walk path=(-?[\d.]+,15,0);(-?[\d.]+,15,0) speed=([\d.]+)/m);
  ok(!!wave && !!walk, 'B1 告别镜宏含 wave 与 walk 行');
  if (wave && walk) {
    const walkLen = Math.abs(parseFloat(walk[3].split(',')[0]) - parseFloat(walk[2].split(',')[0]));
    const walkEnd = parseFloat(walk[1]) + walkLen / parseFloat(walk[4]);
    ok(walkEnd <= 3.0 - 0.3 + 0.01, `B2 链尾 ${walkEnd.toFixed(2)}s ≤ 镜尾-0.3 = 2.70s`);
    ok(parseFloat(wave[2]) < 2.0, `B3 wave dur 被缩时（${wave[2]} < 2.0）`);
    ok(parseFloat(walk[4]) > 2, `B4 walk 提速不缩时（speed ${walk[4]} > 2，path 不变）`);
  }
  // T4：改窗口必须改动作行（反匀速）
  const retime = (t, d) => t.replace(/镜头1 \(0\.0-3\.0s\)/, `镜头1 (0.0-${d.toFixed(1)}s)`)
    .replace(/\[总时长\] 3s/, `[总时长] ${d}s`);
  const outs = [2.5, 3.0, 5.0].map(d => storyboard_to_macro(retime(sb, d)).output
    .split('\n').filter(l => /^\d+\.\d+: (wave|walk)/.test(l)).join('\n'));
  ok(new Set(outs).size === 3, 'B5 三档镜窗产出三套动作时序（T4 反匀速）');
  // 零回归锚：窗口宽裕的鞠躬镜输出必须与拟合前逐字节一致
  //   ★ 第96轮改口径：`他鞠躬。` 现在会被覆盖切片拆成 2 镜（bow D=3.0 ≥ 2×1.05），
  //     锚的本意「宽裕窗口不缩拟合」改用显式片长的单镜行验证（bow dur=3.0 原样保留不变）。
  const bowSb = '镜头1 (0.0-6.0s)：中景·平视 | 距离5 | 英雄向守卫鞠躬行礼（持续3秒） → 固定机位';
  const bowMacro = storyboard_to_macro(bowSb).output;
  ok(/0\.4: bow dur=3(\.0)?(\s|$)/.test(bowMacro), 'B6 宽裕窗口 bow dur=3 原样保留（零回归锚；显式时长 r249 通道写 dur=3）');
}

// ── C intensity 口径 ─────────────────────────────────────
{
  const ir = await imp('js/converters/storyboard-ir.js');
  const mk = (inten) => ({ characters: [{ skin: 'hero', pos: [-4, 15, 0], actions: [{ at: 0.5, actionType: 'wave', intensity: inten }] }] });
  const get = (inten) => ir.normalizeStoryboardIR(mk(inten)).ir.characters[0].actions[0]?.intensity;
  ok(get(1.8) === 1.8, 'C1 intensity 1.8 保留（>1 夸张合法）');
  ok(get(3.5) === 2, 'C2 intensity 3.5 钳到 2（消费端最大实值 uppercut 2.0）');
  ok(get(-0.5) === 0, 'C3 intensity -0.5 钳到 0');
}

// ── D API 时间 conformance 两项 ──────────────────────────
{
  const ir = await imp('js/converters/storyboard-ir.js');
  const base = { scene: { type: 'plains' }, characters: [{ skin: 'hero', pos: [-4, 15, 0] }], beats: [{ at: 0, emotion: 'calm' }] };
  const norm = (o) => ir.normalizeStoryboardIR(o).ir;
  const has = (errs, re) => errs.filter(e => re.test(e)).length;

  // 镜长窗不进硬门禁：dur=2 合法短镜不得报错（r218/P-text-convert-paths fixture 回归锚）
  const o0 = norm({ ...base, shots: [{ at: 0, dur: 2, cameraType: 'cut' }] });
  ok(ir.validateStoryboardIR(o0).length === 0, 'D0 dur=2 短镜 conformance 全过（镜长窗不硬卡）');

  // ① 台词秒数 > 镜长：正向红 / 负向绿
  const longLine = '从今天起你就是这个山谷的守夜人了，每到黄昏就点燃灯塔，直到最后一盏灯熄灭为止。';
  const o2 = norm({ ...base, shots: [{ at: 0, dur: 3, cameraType: 'cut' }], subtitles: [{ at: 0.5, speaker: 'A', text: longLine }] });
  ok(has(ir.validateStoryboardIR(o2), /台词需/) === 1, 'D1 台词 6s > 镜长 3s 必红');
  const o2g = norm({ ...base, shots: [{ at: 0, dur: 5, cameraType: 'cut' }], subtitles: [{ at: 0.5, speaker: 'A', text: '你好。' }] });
  ok(has(ir.validateStoryboardIR(o2g), /台词需/) === 0, 'D2 短台词合格必绿');

  // ② 表演型动作越镜尾：正向红 / 负向绿；移动类跨切点豁免（P-m32 实证合法语法）
  const mk3 = (at, dur, t) => ({ ...base, shots: [{ at: 0, dur: 3, cameraType: 'cut' }], actions: [{ at, actionType: t || 'wave', dur, charIndex: 0 }] });
  ok(has(ir.validateStoryboardIR(norm(mk3(2.0, 2.0))), /结束.*镜头尾/) === 1, 'D3 表演动作 wave end 4s > 镜尾 3s 必红');
  ok(has(ir.validateStoryboardIR(norm(mk3(0.4, 2.0))), /结束.*镜头尾/) === 0, 'D4 表演动作 end 2.4s ≤ 镜尾合格必绿');
  ok(has(ir.validateStoryboardIR(norm(mk3(2.5, 2.0, 'walk'))), /结束.*镜头尾/) === 0, 'D5 移动类 walk 跨切点豁免必绿');
}

console.log(`\nP-92-rhythm-fit: ${passN} pass / ${failN} fail`);
process.exit(failN > 0 ? 1 : 0);
