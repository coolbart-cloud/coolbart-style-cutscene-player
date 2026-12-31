/**
 * Q232-verify-ir-loss.mjs — 第232轮 · 宏往返保真 + 损失声明守卫
 *
 * 三组断言：
 *   T 组 · `trajectory` 三段齐备（解析 / 序列化 / 消费），证明它不是白名单塞进去的死字段
 *   L 组 · **损失声明**：把「哪些东西往返会变」写成断言。宁可显式承认，也不假装无损。
 *   M 组 · **结构等价**：`parse(render(parse(x)))` 与 `parse(x)` 在声明的归一规则下深比较相等
 *          —— 这才是「IR 是否完整」的判据；文本逐字节不相等是格式问题，结构必须稳。
 *
 * 运行：node 判据/Q232-verify-ir-loss.mjs
 */
import { parseMacroLanguage, macroToLanguage } from '../js/macro-system.js?v=202612292140';
import { macroToStoryboard } from '../js/translation-agent.js?v=202612292140';
import { translationEngine } from '../js/translation-engine.js?v=202612292140';
import { lintMacro } from '../lib/cli-core.mjs?v=202612292140';

let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  [' + extra + ']' : '')); }
};

const MOVE = ['[场景]', 'type=plains', '[人物A]', 'skin=hero', '0.5: sit dur=2.5',
  '[镜头]', '0.5: cut shot=wide', '3.1: move trajectory=拉镜 dur=2'].join('\n');
const MOVE_PLAIN = ['[场景]', 'type=plains', '[人物A]', 'skin=hero', '0.5: sit dur=2.5',
  '[镜头]', '0.5: cut shot=wide', '3.1: move dur=2'].join('\n');

// ══════════════════════════════════════════════════════════
// T 组 · trajectory 三段齐备
// ══════════════════════════════════════════════════════════
console.log('\nT 组 · trajectory 三段齐备（解析/序列化/消费）');
{
  const bd = parseMacroLanguage(MOVE);
  const moveCam = (bd.camera || []).find(c => c.type === 'move');
  ok(moveCam && moveCam.trajectory === '拉镜', 'T1 解析：cam.trajectory === 拉镜', JSON.stringify(moveCam));

  const bd2 = parseMacroLanguage(MOVE_PLAIN);
  const plainCam = (bd2.camera || []).find(c => c.type === 'move');
  ok(plainCam && plainCam.trajectory === undefined, 'T2 缺省：无该键时 undefined（不伪造默认值）');

  const rendered = macroToLanguage(bd);
  ok(rendered.includes('trajectory=拉镜'), 'T3 序列化：渲染文本含 trajectory=拉镜', rendered.split('\n').find(l => l.includes('move')));

  const plainRendered = macroToLanguage(bd2);
  ok(!plainRendered.includes('trajectory='), 'T4 缺省不写：无轨迹的 move 行不产出该键（稀疏风格不变）');

  // macroToStoryboard 返回**字符串**（不是 {output}）—— 首版按 {output} 写，直接 undefined.includes 崩掉
  const display = macroToStoryboard(MOVE) || '';
  ok(display.includes('拉镜') && !display.includes('推拉'), 'T5 消费：3→2 显示具体运镜名（非泛化「推拉」）', display.split('\n').filter(Boolean)[0]);

  const bd3 = parseMacroLanguage(rendered);
  const moveCam3 = (bd3.camera || []).find(c => c.type === 'move');
  ok(moveCam3 && moveCam3.trajectory === '拉镜', 'T6 幂等：渲染→再解析 值不变');
}

// ══════════════════════════════════════════════════════════
// L 组 · 损失声明（显式断言「会变」，避免有人以为无损）
// ══════════════════════════════════════════════════════════
console.log('\nL 组 · 损失声明（把会变的写死成断言）');
const RICH = [
  '[场景]', 'type=forest', 'time=night', 'weather=rain', 'fog=0.3', 'particles=fireflies',
  '# 情绪基调：压抑',
  '[人物A]', 'skin=hero pos=-4,15,0',
  '0.5: sit dur=2.5 intensity=0.8',
  '3.1: wave target=B dur=2',
  '[人物B]', 'skin=guard pos=4,15,0',
  '6.1: nod dur=1',
  '[镜头]', '0.0: fade_in dur=1.0',
  '0.5: cut shot=wide view=high',
  '3.1: move trajectory=拉镜 dur=2',
  '7.2: fade_out dur=1.5',
  '[字幕]', '3.0: 英雄, 你好！, 2',
].join('\n');
const richOut = macroToLanguage(parseMacroLanguage(RICH));
{
  ok(!richOut.includes('情绪基调'), 'L1 声明损失：`#` 注释行不进 IR（解析无承载 → 渲染不产出）');
  ok(!richOut.includes('translation'), 'L2 声明损失：注释里的任意文本都不保留（同上）');
  ok(/0\.5: sit dur=2\.5 intensity=0\.8/.test(richOut), 'L3 非默认 intensity 保留（0.8）');
  const bd = parseMacroLanguage(RICH);
  const sat = bd.characters[0].actions.find(a => a.type === 'sit');
  ok(sat.intensity === 0.8, 'L4 解析侧 intensity=0.8 正确');
  ok(/0: fade_in dur=1\b/.test(richOut), 'L5 声明归一：`0.0` → `0`、`dur=1.0` → `dur=1`（语义不变）');
  ok(parseMacroLanguage(richOut).camera.find(c => c.type === 'fade_in').duration === 1, 'L6 归一后语义等价（duration=1）');
  ok(!richOut.includes('3.0: 英雄, 你好！, 2') && richOut.includes('英雄 "你好！" dur=2'),
    'L7 声明归一：字幕行逗号格式 → 引号格式（text/speaker 保留）', richOut.split('\n').pop());
}

// ══════════════════════════════════════════════════════════
// M 组 · 结构等价（IR 是否完整）
// ══════════════════════════════════════════════════════════
console.log('\nM 组 · 结构等价（parse→render→parse 后结构必须一致）');

/**
 * 比较用归一：**只做两项已声明的归一**，不做任何"看情况抹平"。
 *   ① 去掉值为 undefined 的键（JSON 化）
 *   ② action.intensity 缺省视为 1（渲染器对 1 采用"省略"约定，见 macroToLanguage 的 `!== 1`）
 * 除这两项外，任何字段变化都会让断言变红。
 */
function normalizeForCompare(bd) {
  const drop = v => JSON.parse(JSON.stringify(v, (k, val) => (val === undefined ? undefined : val)));
  const b = drop({ scene: bd.scene, characters: bd.characters, camera: bd.camera, subtitles: bd.subtitles });
  for (const c of (b.characters || [])) {
    for (const a of (c.actions || [])) if (a.intensity === undefined) a.intensity = 1;
  }
  return b;
}

/** 排序键的规范序列化 —— `JSON.stringify` 对键序敏感，而键序不是语义。
 *  （首版用 stringify 直接比，把 `{type,time,timeOfDay,weather}` vs `{type,weather,time,timeOfDay}`
 *    误报成结构不等。） */
function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}

const MACRO_CASES = {
  '手写全要素': RICH,
  '引擎 story→macro': translationEngine.convert('story', 'macro',
    '英雄走进酒馆，看见守卫坐在角落喝酒。英雄向他挥手打招呼，守卫点头回应，英雄走过去坐下。').output,
  '带交战与字幕': [
    '[场景]', 'type=arena', 'time=dusk',
    '[人物A]', 'skin=hero pos=-4,15,0', '0: attack dur=1.4 intensity=1.0', '2.6: hit dur=1.8 intensity=1.1',
    '[人物B]', 'skin=guard pos=4,15,0', '0.9: dodge dur=1.1 intensity=1.0',
    '[镜头]', '0: cut shot=medium', '3: cut shot=close view=low',
    '[字幕]', '1.5: 守卫, 来吧！, 2',
  ].join('\n'),
};

for (const [name, text] of Object.entries(MACRO_CASES)) {
  const bd1 = parseMacroLanguage(text);
  const bd2 = parseMacroLanguage(macroToLanguage(bd1));
  const a = canon(normalizeForCompare(bd1));
  const b = canon(normalizeForCompare(bd2));
  let detail = '';
  if (a !== b) {
    // 定位第一处差异，便于排查
    const A = normalizeForCompare(bd1), B = normalizeForCompare(bd2);
    for (const k of Object.keys(A)) {
      if (canon(A[k]) !== canon(B[k])) { detail = `${k}: ${canon(A[k]).slice(0, 90)} ≠ ${canon(B[k]).slice(0, 90)}`; break; }
    }
  }
  ok(a === b, `M ★ ${name} 往返后结构等价`, detail);
}

// ── N 组 · lint 门禁（第7轮补）────────────────────────
// 为什么补：T3 的 produces 声明「再经 lint 门禁」，而本判据此前从不调 lintMacro。
// 声明了门禁却没人验门禁 ⇒ 上游哪天把 lint 摘掉，T3 仍 ok。现补三条：
//   N1 合法宏文本 lint 零错
//   N2 含未知动作 type 的宏文本 lint 必须报错（门禁有牙齿）
//   N3 空输入 lint 必须报错（不静默放行）
{
  const goodText = [
    '[场景]', 'type=arena',
    '[人物A]', 'skin=hero pos=-4,15,0', '0: attack dur=1.4 intensity=1.0',
    '[镜头]', '0: cut shot=medium',
  ].join('\n');
  const e1 = lintMacro(goodText);
  ok(Array.isArray(e1) && e1.length === 0, 'N1 合法宏文本 lint 零错', JSON.stringify(e1).slice(0, 120));

  const badText = [
    '[人物A]', 'skin=hero pos=-4,15,0', '0: totally_bogus_action dur=1',
  ].join('\n');
  const e2 = lintMacro(badText);
  ok(Array.isArray(e2) && e2.length > 0, 'N2 未知动作 type 被 lint 报错（门禁有牙齿）',
    'lint 返回空数组 = 门禁失效');

  const e3 = lintMacro('');
  ok(Array.isArray(e3) && e3.length > 0, 'N3 空输入被 lint 报错（不静默放行）',
    'lint 返回空数组 = 空输入放行');
}

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
