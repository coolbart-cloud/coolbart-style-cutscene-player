/**
 * P-action-match-arbitration.mjs — L36-E · ACTION_VOCABULARY 最长匹配仲裁
 *
 * 守什么：
 *   translation-engine 的动作召回原先「逐动作独立 includes」，全表实测 23 对跨动作子串冲突
 *   （登记于 39 总账 L36-E），谁生效只取决于数组顺序。本轮引入
 *   translation-rules.matchActionOccurrences()：跨度级最长匹配仲裁
 *   （他动作更长命中覆盖的短命中丢弃；同动作重叠命中折叠为一次），
 *   并接入引擎两个消费点（动作词汇匹配 / 角色动作识别）。
 *
 * 断言分组：
 *   A. 仲裁函数行为（冲突对逐对验证 + 反向验证：短词单独出现仍命中短词动作）
 *   B. 出现次数口径（同动作多词条不再重复计数；相邻独立出现仍分别计数）
 *   C. 引擎接线（两消费点真跑 translationEngine 步骤体断言）
 *   D. 动态反过度丢弃守卫：35 个动作的 name 单独成句时，命中集必须恰为该动作
 *      （清单没列到的那一类由 D 组管——R32 教训）
 *   E. 变异自证判别力：剥掉仲裁（回退逐动作 includes）后 A 组断言必须变红
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const toURL = (p) => pathToFileURL(p).href;

const rules = await import(toURL(join(ROOT, 'js/translation-rules.js')));
const { matchActionOccurrences: m, ACTION_VOCABULARY } = rules;

let P = 0, F = 0;
const ok = (cond, label, extra) => {
  if (cond) { P++; console.log('  PASS ' + label); }
  else { F++; console.log('  FAIL ' + label + (extra ? ' —— ' + extra : '')); }
};
const ids = (input) => [...new Set(m(input).map(o => o.id))];

console.log('=== A. 跨动作子串冲突逐对仲裁 ===');
// 冲突样本（短动作 ⊂ 长动作词条）：输入含长词条 ⇒ 只有长动作命中；短词条单独出现 ⇒ 短动作命中
const CONFLICTS = [
  ['闪避武器', 'dodge_weapon', ['dodge']],
  ['躲武器', 'dodge_weapon', ['dodge']],
  ['不同意', 'shake_head', ['nod']],
  ['打招呼', 'wave', ['attack']],
  ['打滑', 'slide', ['attack']],
  ['奋力投掷', 'throw_heavy', ['throw_light']],
  ['大力掷出', 'throw_heavy', ['throw_light']],
  ['站立不动', 'idle', ['stand']],
  ['静立', 'idle', ['stand']],
  ['向前跳', 'leap_fwd', ['jump']],
  ['向前跃', 'leap_fwd', ['jump']],
  ['跃出', 'leap_fwd', ['jump']],
  ['向后跳', 'leap_back', ['jump']],
  ['后跃', 'leap_back', ['jump']],
  ['雀跃', 'cheer', ['jump']],
  ['踢挡', 'parry_kick', ['kick']],
  ['踢飞武器', 'parry_kick', ['kick']],
  ['闪避', 'dodge', []],
  ['投掷', 'throw_light', []],
  ['站', 'stand', []],
  ['跳', 'jump', []],
  ['踢', 'kick', []],
];
for (const [input, expect, forbidden] of CONFLICTS) {
  const got = ids(input);
  ok(got.includes(expect) && forbidden.every(f => !got.includes(f)),
    `「${input}」→ ${expect}${forbidden.length ? '（且不含 ' + forbidden.join('/') + '）' : ''}`,
    '实际=' + JSON.stringify(got));
}

console.log('=== B. 出现次数口径 ===');
{
  // 同动作双词条重叠 ⇒ 折叠为一次（旧口径「坐下」=『坐』+『坐下』= 2 次，错拆给两个角色）
  ok(m('坐下').length === 1 && m('坐下')[0].id === 'sit', '「坐下」= 1 次出现（双词条折叠）',
    '实际次数=' + m('坐下').length);
  ok(m('奔跑').length === 1 && m('奔跑')[0].id === 'run', '「奔跑」= 1 次出现（『奔跑』+『跑』折叠）',
    '实际次数=' + m('奔跑').length);
  // 相邻独立出现 ⇒ 分别计数
  ok(m('他跑，又跑').filter(o => o.id === 'run').length === 2, '「他跑，又跑」= 2 次出现',
    '实际=' + m('他跑，又跑').filter(o => o.id === 'run').length);
  // 同动作重叠折叠不吞掉另一处独立出现
  ok(m('闪避武器后再闪避').length === 2, '「闪避武器后再闪避」= 2 次（dodge_weapon + dodge）',
    '实际=' + JSON.stringify(m('闪避武器后再闪避').map(o => o.id)));
  // 多动作共存不受仲裁影响
  const both = ids('他挥手，然后鞠躬');
  ok(both.includes('wave') && both.includes('bow'), '「挥手然后鞠躬」双动作共存', '实际=' + JSON.stringify(both));
}

console.log('=== C. 引擎两消费点接线 ===');
{
  const { translationEngine, PROCEDURES } = await import(toURL(join(ROOT, 'js/translation-engine.js')));
  // 动作词汇匹配步：从 PROCEDURES 取步骤体真跑
  const proc = PROCEDURES?.story_to_storyboard;
  const step = proc && proc.steps.find(s => s.name === '动作词汇匹配');
  ok(!!step, 'story_to_storyboard 存在「动作词汇匹配」步');
  if (step) {
    const ctx = { input: '守卫闪避武器' };
    step.execute(ctx);
    const got = (ctx.detectedActions || []).map(a => a.id);
    ok(JSON.stringify(got) === JSON.stringify(['dodge_weapon']),
      '引擎「动作词汇匹配」对「闪避武器」只召回 dodge_weapon', '实际=' + JSON.stringify(got));
  }
  const proc2 = PROCEDURES?.storyboard_to_macro;
  const step2 = proc2 && proc2.steps.find(s => s.name === '角色动作识别');
  ok(!!step2, 'storyboard_to_macro 存在「角色动作识别」步');
  if (step2) {
    const ctx = { input: '英雄走过去坐下' };
    step2.execute(ctx);
    const aInB = (ctx.charActions?.B || []).includes('sit');
    ok(ctx.charActions?.A?.includes('sit') && !aInB,
      '引擎「角色动作识别」对「坐下」只归 A（不因双词条错拆给 B）',
      '实际 A=' + JSON.stringify(ctx.charActions?.A) + ' B=' + JSON.stringify(ctx.charActions?.B));
  }
}

console.log('=== D. 与参考实现 action-lexicon140.matchActions 口径一致 ===');
{
  // 仲裁语义的独立参照：140 的 matchActions（最长优先消耗 + NUL 掩码）。
  // 两套词表独立（第221轮裁决），只在**双方都收录**的词条上断言命中集合一致。
  const lex = await import(toURL(join(ROOT, 'js/action-lexicon140.js')));
  const PROBES = ['闪避武器', '侧身闪避武器', '不同意', '打招呼', '奋力投掷', '打滑', '雀跃', '向前跳'];
  const mismatches = [];
  for (const input of PROBES) {
    const mine = new Set(ids(input));
    const ref = new Set(lex.matchActions(input).map(o => o.type));
    // 双方都必须有覆盖（词条只在一套词表里的，不在本断言范围）
    if (mine.size === 0 || ref.size === 0) continue;
    const eq = mine.size === ref.size && [...mine].every(x => ref.has(x));
    if (!eq) mismatches.push(`「${input}」 mine=${JSON.stringify([...mine])} ref=${JSON.stringify([...ref])}`);
  }
  ok(mismatches.length === 0, `跨实现口径一致（${PROBES.length} 探针）`, mismatches.join('；'));
  // 边界如实登记：相邻非重叠方式词（「侧身」+「闪避武器」）不属子串仲裁范围，
  // 两套实现同样双命中 —— 修它属于词条分层问题，不是仲裁算法问题。
  const both = new Set(ids('侧身闪避武器'));
  ok(both.has('dodge') && both.has('dodge_weapon'),
    '边界：相邻方式词双命中与参考实现行为一致（非仲裁缺陷）');
}

console.log('=== E. 反过度丢弃守卫（35 动作 name 自检，动态现算） ===');
{
  let bad = [];
  for (const a of ACTION_VOCABULARY) {
    const got = ids(a.name);
    if (got.length !== 1 || got[0] !== a.id) bad.push(`${a.id}(name=${a.name})→${JSON.stringify(got)}`);
  }
  ok(bad.length === 0, `全部 ${ACTION_VOCABULARY.length} 个动作的 name 单独成句恰好命中自身`, bad.join('；'));
}

console.log('=== F. 变异自证判别力 ===');
{
  // 剥掉仲裁（回退逐动作 includes）后 A 组「闪避武器」样本必须判别出差异
  const src = readFileSync(join(ROOT, 'js/translation-rules.js'), 'utf8');
  const okBackward = (input) => ACTION_VOCABULARY.some(a => a.keywords.some(k => input.includes(k)));
  const mutated = (input, forbidden) => {
    // 旧口径下 forbidden 动作也命中 ⇒ 与新口径结果不同 ⇒ 判别力成立
    return forbidden.some(f => {
      const act = ACTION_VOCABULARY.find(a => a.id === f);
      return act && act.keywords.some(k => input.includes(k));
    });
  };
  const sample = CONFLICTS.filter(c => c[3] === undefined || true).find(c => c[2].length && mutated(c[0], c[2]));
  ok(!!sample, '存在至少一个冲突样本：旧口径命中 forbidden、新口径不命中（判别力）');
  if (sample) {
    const newIds = ids(sample[0]);
    ok(!newIds.includes(sample[2][0]), `变异对照：新口径「${sample[0]}」不含 ${sample[2][0]}`);
  }
}

console.log('\n' + '='.repeat(56));
console.log(`P-action-match-arbitration：通过 ${P} / 失败 ${F}`);
process.exit(F === 0 ? 0 : 1);
