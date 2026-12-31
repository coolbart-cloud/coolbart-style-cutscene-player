#!/usr/bin/env node
/**
 * 判据 · 第37轮 · 取景指令 → 锚点（framing cue）
 *
 * 守四件事（对应 docs/工单-第37轮-观察项追溯.md 的 L1~L4）：
 *   ① 作用域：只认「取景指令的宾语窗口」，不把句里的**动作**部位算成取景对象；
 *   ② 具体优先：`右手/左拳` 不再同时命中泛称 `hands`（否则歧义门把正确答案丢掉）；
 *   ③ 1→2 认显式取景指令：`镜头特写他的眼睛` 必须产出特写 + `锚点=头部`，并一路传到 1→3 的宏；
 *   ④ 过肩吃锚点：执行层 resolveShotPose 的 OTS 分支不再在锚点覆盖前 return；
 *      3→2 同刻多事件取**终态**锚点。
 *
 * 零回归：无取景指令的故事，1→2 产物不含 `锚点=`（文本层面），且镜头行数与改前一致。
 *
 * 只读、离线、无浏览器；不写任何文件。
 */
import { ANCHOR_GROUPS, resolveAnchorsInFramingCue, resolveShotPose } from '../js/cinematic-grammar.js?v=202612292140';
import { story_to_storyboard } from '../js/converters/local/story_to_storyboard.js?v=202612292140';
import { story_to_macro } from '../js/converters/local/story_to_macro.js?v=202612292140';
import { macroToStoryboard } from '../js/translation-agent.js?v=202612292140';

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, msg, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (detail ? ' — ' + detail : '')); }
};
// 转换链里有 ActionCoherence 的 console.log，会淹没判据输出；跑的时候临时静音。
const quiet = (fn) => {
  const log = console.log, warn = console.warn;
  console.log = () => {}; console.warn = () => {};
  try { return fn(); } finally { console.log = log; console.warn = warn; }
};
const shotLines = (text) => String(text || '').split('\n').filter(l => /^\s*镜头\s*\d+\s*[（(]/.test(l));
const shotNames = (text) => shotLines(text).map(l => (l.match(/[）)]\s*[：:]\s*([^·|]+)/) || [])[1]?.trim() || '?');
const macroCamLines = (text) => {
  const out = []; let inCam = false;
  for (const l of String(text || '').split('\n')) {
    const tl = l.trim();
    if (tl.startsWith('[') && tl.endsWith(']')) { inCam = /镜头/.test(tl); continue; }
    if (inCam && tl) out.push(tl);
  }
  return out;
};

// ── ① 作用域：取景指令的宾语窗口 ──────────────────────────────
console.log('\n── ① 取景窗口解析（作用域） ────────────────────────');
{
  const cases = [
    ['镜头特写他的眼睛。', ['head']],
    ['镜头特写他的眼睛，握紧右拳。', ['head']],          // 动作里的「右拳」不算取景对象
    ['镜头对准他的右手。', ['right_hand']],               // 具体优先，不再同时给 hands
    ['镜头特写他的双手。', ['hands']],                    // 泛称自身仍要能命中
    ['镜头特写他的左拳。', ['left_hand']],
    ['镜头特写他的左手指尖。', ['leftIndexTip']],         // 最长者胜
    ['聚焦左手。', ['left_hand']],
    ['两人相视点头。', []],                               // 无取景指令 ⇒ 空集
    ['镜头推向远处的城门。', []],                         // 窗口里没有部位 ⇒ 不猜
    ['他抬眼看向镜头，特写他的脸。', ['head']],
  ];
  for (const [text, want] of cases) {
    const got = resolveAnchorsInFramingCue(text);
    ok(JSON.stringify(got) === JSON.stringify(want), `「${text}」→ ${JSON.stringify(want)}`, `实得 ${JSON.stringify(got)}`);
  }
}

// ── ② 具体优先（词典层） ──────────────────────────────────────
console.log('\n── ② 具体优先：泛称不吞侧别 ───────────────────────');
{
  const one = (t) => resolveAnchorsInFramingCue(t);
  ok(JSON.stringify(one('特写右手')) === '["right_hand"]', '特写右手 ⇒ 只出 right_hand');
  ok(JSON.stringify(one('特写左手')) === '["left_hand"]', '特写左手 ⇒ 只出 left_hand');
  ok(JSON.stringify(one('特写他的手')) === '["hands"]', '特写他的手 ⇒ hands（无侧别才泛称）');
  ok(JSON.stringify(one('特写右手，再特写左手')).includes('right_hand'), '双指令：右手保留');
  // 30 个锚点的中文规范名仍能被取景窗口回指自身（词典闭合不被这次收窄破坏）。
  // 只测中文 label：英文规范名是「词边界+空格」形态（right big toe），取景窗口是中文语境
  // （指令后 ≤12 字），英文名回指由 P-anchor-wiring ⑤ 的 matchAnchorFromText 断言负责 —— 两处分工。
  const bad = [];
  for (const [id, g] of Object.entries(ANCHOR_GROUPS)) {
    const got = resolveAnchorsInFramingCue(`特写${g.label}`);
    if (!got.includes(id)) bad.push(`${id}←${g.label}→${JSON.stringify(got)}`);
  }
  ok(bad.length === 0, '30 锚点 label 在取景窗口内回指自身全通过', bad.slice(0, 4).join(' | '));
}

// ── ③ 1→2 认显式取景指令 ─────────────────────────────────────
console.log('\n── ③ 1→2 显式取景指令 ──────────────────────────────');
{
  const closeFamily = ['特写', '大特写', '极特写', '中近景', '近景'];
  const r = quiet(() => story_to_storyboard('镜头特写他的眼睛。'));
  const names = shotNames(r.output);
  ok(names.some(n => closeFamily.some(c => n.includes(c))), '「镜头特写他的眼睛」1→2 产出特写族镜头', names.join('/'));
  ok(/锚点=头/.test(r.output || ''), '1→2 该行带 `锚点=头`（中文 label，与器械=同格式）');

  const r2 = quiet(() => story_to_storyboard('镜头对准他的右手。'));
  ok(/锚点=右手/.test(r2.output || ''), '「镜头对准他的右手」→ 锚点=右手（不是双手）');

  // ★ 第39轮改判：落点按**句子索引**定位。旧断言用「镜头对准他的右手。」单句故事测
  //   "首镜不被改写成特写"——那时是 6 镜模板，首镜是建立镜头；一句一镜之后整篇就一镜，
  //   首镜即指令镜，旧断言的前提消失了（不是行为退化）。
  //   改用两句故事，锁住真正的不变量：**指令只改写它所在那一句对应的镜头**。
  const r2b = quiet(() => story_to_storyboard('他站在门口。镜头对准他的右手。'));
  const names2 = shotNames(r2b.output);
  ok(names2.length === 2
    && !closeFamily.some(c => names2[0].includes(c))
    && closeFamily.some(c => names2[1].includes(c)),
    '取景指令只改写它所在那一句的镜头（首句不被波及）', names2.join('/'));
  const seg2 = String(r2b.output).split('\n').filter(l => /^镜头/.test(l));
  ok(/锚点=右手/.test(seg2[1] || ''), '锚点跟着指令落到第 2 镜', seg2[1] || '(空)');

  // 1→3 继承：1→2 的「锚点=」经 2→3 读回，宏里出现 anchor=
  const m = quiet(() => story_to_macro('镜头特写他的眼睛。'));
  const cam = macroCamLines(m.output);
  ok(cam.some(l => /anchor=head\b/.test(l)), '1→3 宏出现 anchor=head');
  ok(cam.filter(l => /anchor=head\b/.test(l)).length >= 1 && !/anchor=hands/.test(m.output || ''),
    '1→3 不把「眼睛」注入成 hands');

  // 无取景指令 ⇒ 不产锚点（文本层面）
  const plain = quiet(() => story_to_storyboard('黄昏的草原上，两人走近，互相点头。'));
  ok(!/锚点=/.test(plain.output || ''), '无取景指令 ⇒ 1→2 不含「锚点=」');
  // ★ 第96轮：nod 切 2 片 ⇒ 3 镜（走近 + nod×2）；锚点语义断言不变
  ok(shotNames(plain.output).length === 3, '无取景指令 ⇒ 不产锚点（nod 切片后 3 镜）', String(shotNames(plain.output).length));
}

// ── ④ 过肩吃锚点 + 3→2 终态优先 ──────────────────────────────
console.log('\n── ④ 过肩锚点 / 3→2 多事件 ────────────────────────');
{
  const subj = { x: 0, y: 0, z: 0, _anchor: { x: 0.1, y: 1.62, z: 0 } };
  const otsA = resolveShotPose('OVER_SHOULDER', subj, { x: 0, z: 2 }, null, null, 'head');
  ok(Math.abs(otsA.lookAt[1] - 1.62) < 0.02 && Math.abs(otsA.lookAt[0] - 0.1) < 0.02,
    'OTS + anchor=head：lookAt 指向锚点（1.62 / x=0.1）', JSON.stringify(otsA.lookAt));
  const otsN = resolveShotPose('OVER_SHOULDER', subj, { x: 0, z: 2 }, null, null, null);
  ok(Math.abs(otsN.lookAt[1] - 1.68) < 0.02, 'OTS 无 anchor：lookAt 仍为眼高+偏移 1.68（零回归）', JSON.stringify(otsN.lookAt));

  const sbOts = quiet(() => macroToStoryboard('[人物A]\npos=0,0,0\n\n[镜头]\n0.0: cut shot=over_shoulder subject=A over=B anchor=head dur=3\n'));
  ok(/锚点=头/.test(sbOts), '3→2 过肩行回写「锚点=头」');

  const sbMerge = quiet(() => macroToStoryboard('[镜头]\n0.0: cut shot=close_up subject=A anchor=head dur=3\n0.0: shot shot=close_up subject=A rig=push_in anchor=right_hand dur=3\n'));
  ok(/锚点=右手/.test(sbMerge) && !/锚点=头/.test(sbMerge), '3→2 同刻多事件取终态锚点（右手），不取起态（头）', sbMerge.trim());

  const sbSame = quiet(() => macroToStoryboard('[镜头]\n0.0: cut shot=close_up subject=A anchor=head dur=3\n0.0: shot shot=close_up subject=A rig=push_in anchor=head dur=3\n'));
  ok(/锚点=头/.test(sbSame), '3→2 同刻同锚点保持不变（head）');
}

console.log(`\n合计 ${pass + fail}：通过 ${pass} / 失败 ${fail}`);
if (fail) { console.log('失败项：'); failures.forEach(f => console.log('  - ' + f)); process.exit(1); }
