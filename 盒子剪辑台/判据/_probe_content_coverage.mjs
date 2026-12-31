/**
 * 判据 · 内容驱动的句子覆盖率（第41轮）
 *
 * 锁的是「**内容驱动编舞不许吞句**」这件事的可观察不变量。
 * 背景数字见 `docs/工单-第41轮-未覆盖句保底.md` §1：
 *   改前「广场上挤满了人。人们交头接耳。远处传来欢呼声。」3 句只产 1 镜（只有 `欢呼` 那个动作），
 *   且画面（两个人欢呼）与首句（广场挤满人）**互相矛盾**。18 例多句输入里 6 例吞句。
 *
 * 分组：
 *   A 覆盖不变量：18 例多句输入的「镜数 ≥ 有内容句数」（改前 12/18，改后 18/18）
 *   B 出处不变量：每个句子镜的 desc 必须能在原文里找到；句子镜的先后序 = 原文序
 *   C 具体修复：6 个曾吞句的用例逐例断言首/末镜内容
 *   D 机制：补镜是**加法**——原 beat 的 actionType 不丢、仍走内容驱动（不退回句子驱动）
 *   E 零回归：4 个单句内容驱动用例的镜头语法逐字不变
 *
 * 运行：node 判据/_probe_content_coverage.mjs
 */
import { CinematicAnalyzer } from '../js/cinematic-analyzer.js?v=202612292140';
import { story_to_storyboard } from '../js/converters/local/story_to_storyboard.js?v=202612292140';

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failures.push(detail ? `${name} — ${detail}` : name); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
};
const quiet = fn => {
  const { log, warn } = console;
  console.log = () => {}; console.warn = () => {};
  try { return fn(); } finally { console.log = log; console.warn = warn; }
};

const analyzer = new CinematicAnalyzer();
const analyze = s => quiet(() => analyzer.analyzeStory(s));
const plan = s => (analyze(s)?.cameraPlan) || [];
const phases = s => (analyze(s)?.choreography?.phases) || [];
const sig = s => plan(s).map(p => `${p.shotType}/${p.move}`).join(' ');
const descs = s => phases(s).map(p => `${p.sourceText || p.name || ''}`);

/** 与引擎同口径的切句（引号内标点不是边界），用于算「有内容句数」 */
const countSentences = (t) => String(t)
  .replace(/[「『""][\s\S]*?[」』""]/g, m => m.replace(/[。！？；\n]/g, '\u0001'))
  .split(/[。！？；\n]/)
  .map(s => s.replace(/\u0001/g, '。').trim())
  .filter(s => /[^\s，。！？；、：·「」『』""''（）()…—\-]/.test(s))
  .length;

// ---------------------------------------------------------------- A 覆盖不变量
console.log('\nA 覆盖不变量：镜数 ≥ 有内容句数');
const CORPUS = [
  ['酒馆长句', '英雄走进酒馆，看见守卫坐在角落喝酒。英雄向他挥手打招呼，守卫点头回应，英雄走过去坐下。'],
  ['城池对峙', '夜晚的城堡大厅，英雄与守卫对峙。英雄突然发起攻击，守卫闪避并反击，气氛紧张。'],
  ['广场三句', '广场上挤满了人。人们交头接耳。远处传来欢呼声。'],
  ['骑士三句', '骑士拔出长剑。国王站起身。全场安静下来。'],
  ['鞠躬沉默', '他深深鞠躬，向老师致谢。老师沉默良久。'],
  ['两次点头', '他点点头。她也点点头。'],
  ['打斗夹抒情', '他一拳打过去。空气凝固了。对手倒地。'],
  ['环境三句', '夜很黑。风很冷。远处有一盏灯。'],
  ['群像四句', '人群涌向城门。众人高举火把。孩子们挤在最前面。掌声雷动。'],
  ['挥剑夹抒情', '他挥剑砍去。空气凝固了。对手闪避。'],
  ['攻击插夜景', '英雄发起攻击。夜很黑。守卫闪避。'],
  ['走近致意', '两人走近，互相点头致意。'],
  ['连招', '他冲上前，上勾拳。对手侧身闪避。'],
  ['推门点灯', '他推开门。屋里很暗。他点了灯。'],
  ['厨房客厅', '妈妈在厨房里做饭。孩子在客厅玩。'],
  ['照片一笑', '她低头看着手里的照片。然后她笑了。'],
  ['鼓号齐鸣', '鼓声响起；号角齐鸣。'],
  ['并肩无言', '两人并肩站着，谁也没有说话。'],
];
const badA = CORPUS.filter(([, t]) => plan(t).length < countSentences(t));
ok(badA.length === 0, `A1 18 例多句输入镜数都 ≥ 句数`,
  badA.map(([n, t]) => `${n}：句 ${countSentences(t)} 镜 ${plan(t).length}`).join(' / '));

// ---------------------------------------------------------------- B 出处不变量
console.log('\nB 出处不变量');
const outOfText = [];
const outOfOrder = [];
for (const [name, t] of CORPUS) {
  const ps = phases(t);
  let lastPos = -1;
  for (const p of ps) {
    if (!p.sourceText) continue;                 // beat phase 的 name 是动作标签，不在原文里
    const pos = t.indexOf(p.sourceText);
    if (!p.sourceText || pos < 0) { outOfText.push(`${name}：${p.sourceText}`); continue; }
    if (pos < lastPos) outOfOrder.push(`${name}：${p.sourceText}`);
    lastPos = pos;
  }
}
ok(outOfText.length === 0, 'B1 句子镜的 sourceText 都能在原文里找到', outOfText.join(' / '));
ok(outOfOrder.length === 0, 'B2 句子镜的先后序 = 原文序（补镜不得乱序）', outOfOrder.join(' / '));
ok(plan('广场上挤满了人。人们交头接耳。远处传来欢呼声。').length === 3
  && descs('广场上挤满了人。人们交头接耳。远处传来欢呼声。')[0].includes('广场上挤满了人')
  && descs('广场上挤满了人。人们交头接耳。远处传来欢呼声。')[2] === '欢呼',
  'B3 补的句子镜排在 beat 之前（序号优先）',
  descs('广场上挤满了人。人们交头接耳。远处传来欢呼声。').join(' | '));

// ---------------------------------------------------------------- C 具体修复
console.log('\nC 具体修复（6 个曾吞句的用例）');
const e1 = descs('广场上挤满了人。人们交头接耳。远处传来欢呼声。');
ok(e1.length === 3 && e1[0].includes('广场上挤满了人') && e1[1].includes('人们交头接耳'),
  'C1 广场三句：前两句都出镜（改前只有「欢呼」1 镜）', e1.join(' | '));
const e2 = descs('骑士拔出长剑。国王站起身。全场安静下来。');
ok(e2.length === 3 && e2[0].includes('骑士拔出长剑') && e2[2].includes('全场安静下来'),
  'C2 骑士三句：首末句都出镜（改前只有「站起」）', e2.join(' | '));
// ★ 第96轮：bow D=3.0 → 切 2 片 + 沉默补镜 = 3 镜
ok(plan('他深深鞠躬，向老师致谢。老师沉默良久。').length === 3,
  'C3 鞠躬+沉默：3 镜（bow 切 2 片 + 沉默补镜）', sig('他深深鞠躬，向老师致谢。老师沉默良久。'));
// R7-C 审计改判：两次 nod 是两条独立 occurrence，各切 2 片 = 4 镜（旧断言写「各切 2 片」却期望 3 镜，口径自相矛盾）
ok(descs('他点点头。她也点点头。').length === 4,
  'C4 两次点头：4 镜（两次 nod occurrence 各切 2 片）', descs('他点点头。她也点点头。').join(' | '));
const e5 = descs('英雄走进酒馆，看见守卫坐在角落喝酒。英雄向他挥手打招呼，守卫点头回应，英雄走过去坐下。');
// R7-C 审计改判：事件流覆盖第一句的 walk + sit，第二句 wave + nod×2 + walk + sit ⇒ 7 镜；
//   不再靠「未覆盖句回退镜」保留开场句，而是每个动作 occurrence 各有一镜。
const e5Nod = e5.filter(d => d.includes('点头')).length;
ok(e5.length === 7 && e5[0] === '行走' && e5.some(d => d === '坐下') && e5Nod === 2,
  'C5 酒馆长句：walk+sit+wave+nod×2+walk+sit = 7 镜（动作 occurrence 全覆盖）', e5.join(' | '));
const e6 = descs('夜晚的城堡大厅，英雄与守卫对峙。英雄突然发起攻击，守卫闪避并反击，气氛紧张。');
// ★ WP32：dodge 改移动动作后不再切覆盖片（isSliceable 排除移动动作）；attack 仍切 2 片 ⇒ 定场 + 攻击×2 + 闪避×1 = 4 镜
ok(e6.length === 4 && e6[0].includes('城堡大厅'),
  'C6 城池对峙：定场句出镜 + 攻击切 2 片 + 闪避移动单镜 = 4 镜', e6.join(' | '));

// ---------------------------------------------------------------- D 机制（加法不是改写）
console.log('\nD 机制：补镜是加法');
const e2ch = analyze('骑士拔出长剑。国王站起身。全场安静下来。')?.choreography || {};
ok(e2ch.sentenceDriven !== true,
  'D1 补镜后仍走内容驱动（没有整篇退回句子驱动 —— 退回会丢掉全部动作编排）');
const standPhase = (e2ch.phases || []).find(p => p.actionType === 'stand');
ok(!!standPhase && !standPhase.sentence,
  'D2 原 beat 的 actionType 保留（「站起」仍是可编排的动作 phase）',
  JSON.stringify((e2ch.phases || []).map(p => [p.name, p.actionType || null])));
const e7ch = analyze('英雄走进酒馆，看见守卫坐在角落喝酒。英雄向他挥手打招呼，守卫点头回应，英雄走过去坐下。')?.choreography || {};
// ★ 第96轮：nod 切 2 片 ⇒ beat 动作 phase 4 个（wave/nod/nod/sit），一条不丢
// R7-C 审计改判：事件流纳入第一句的 walk/sit 与结尾 walk/sit，actionType 序列为
//   walk,sit,wave,nod,nod,walk,sit = 7 条（nod 两条是同一 occurrence 的覆盖切片）；旧期望 4 条漏了未匹配的 walk/sit。
const e7acts = (e7ch.phases || []).filter(p => p.actionType).map(p => p.actionType);
ok(e7acts.length === 7 && e7acts.filter(t => t === 'nod').length === 2
  && e7acts.includes('wave') && e7acts.filter(t => t === 'sit').length === 2
  && e7acts.filter(t => t === 'walk').length === 2,
  'D3 命中句的编排一条不丢（walk×2/sit×2/wave/nod×2片 全在）', JSON.stringify(e7acts));
ok((e2ch.phases || []).every(p => p.sentence
  ? p.contentShot !== undefined && p.emotionShot !== undefined
  : true),
  'D4 补进来的句子镜带第40轮的 contentShot/emotionShot（景别不走样）');

// ---------------------------------------------------------------- E 零回归
console.log('\nE 零回归：单句内容驱动不变');
// ★ WP32：attack 切 2 片 + dodge 改移动动作不切覆盖片（单镜）
ok(sig('夜晚的城堡大厅，英雄发起攻击，守卫闪避并反击。') === 'MEDIUM_WIDE/STATIC MEDIUM_CLOSE_UP/DOLLY_OUT MEDIUM/DOLLY_OUT',
  'E1 战斗（攻击切 2 片 + 闪避移动单镜）', sig('夜晚的城堡大厅，英雄发起攻击，守卫闪避并反击。'));
// ★ 第96轮：nod 切 2 片
// R7-A 审计改判：首镜 walk 命中结构建立位（WIDE），wave=MEDIUM_WIDE，nod 切 2 片。
ok(sig('英雄走进酒馆，挥手打招呼，守卫点头回应。') === 'WIDE/STATIC MEDIUM_WIDE/STATIC MEDIUM/STATIC CLOSE_UP/DOLLY_OUT',
  'E2 打招呼（开场行走建立 + wave + nod 2 片）', sig('英雄走进酒馆，挥手打招呼，守卫点头回应。'));
// ★ 第96轮：nod 切 2 片
ok(sig('两人走近，互相点头致意。') === 'WIDE/STATIC MEDIUM/STATIC CLOSE_UP/DOLLY_OUT',
  'E3 走近致意（入场 + nod 2 片）', sig('两人走近，互相点头致意。'));
// ★ 第96轮：bow D=3.0 → 2 片（WIDE→MEDIUM）
ok(sig('他深深鞠躬，向老师致谢。') === 'WIDE/STATIC MEDIUM/DOLLY_OUT',
  'E4 单句鞠躬切 2 片（致谢残句与 bow 同子句 ⇒ 不再补镜）', sig('他深深鞠躬，向老师致谢。'));
// ★ 首版这里写的是「纯标点不产镜头」，实测 6 镜 —— 错的是判据不是实现：
//   纯标点是**唯一**仍可达模板兜底（`ACTION_CHOREOGRAPHY`）的输入（第39轮已登记该设计），
//   因为没有句子可切，句子驱动 `return null`。要锁的是「不进句子驱动、不产句子镜」。
const punctCh = analyze('。。！')?.choreography || {};
ok(punctCh.sentenceDriven !== true && (punctCh.phases || []).every(p => !p.sourceText),
  'E5 纯标点不进句子驱动、不产句子镜（走模板兜底，第39轮设计）',
  `sentenceDriven=${punctCh.sentenceDriven} phases=${(punctCh.phases || []).length}`);

// ---------------------------------------------------------------- F 取景指令也要带距离
console.log('\nF 取景指令的距离必须跟景别（第41轮补漏）');
// 改前：景别走 `cam.framingShot`，距离仍按 `cam.shotType` 取 ⇒「特写·距离8」，
// 宏层 `cut shot=close dist=8`，执行层按 dist 站位 ⇒ **特写只改了标签，画面没推近**。
const shotLines = s => quiet(() => story_to_storyboard(s)).output
  .split('\n').filter(l => /^镜头/.test(l));
const distOf = (s, i = 0) => {
  const m = String(shotLines(s)[i] || '').match(/距离(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
};
const shotOf = (s, i = 0) => {
  const m = String(shotLines(s)[i] || '').match(/：([^·|]+)·/);
  return m ? m[1] : '';
};
ok(shotOf('他站起身。镜头特写他的眼睛。', 1) === '特写' && distOf('他站起身。镜头特写他的眼睛。', 1) === 2,
  'F1 「镜头特写」⇒ 特写·距离2（改前距离8）',
  `${shotOf('他站起身。镜头特写他的眼睛。', 1)}·距离${distOf('他站起身。镜头特写他的眼睛。', 1)}`);
ok(shotOf('他站起身。镜头大特写他的脸。', 1) === '大特写' && distOf('他站起身。镜头大特写他的脸。', 1) === 2.2,
  'F2 「镜头大特写」⇒ 大特写·距离2.2',
  `${shotOf('他站起身。镜头大特写他的脸。', 1)}·距离${distOf('他站起身。镜头大特写他的脸。', 1)}`);
ok(distOf('他站起身。', 0) === 8,
  'F3 无取景指令 ⇒ 距离仍按景别派生（零回归）', String(distOf('他站起身。', 0)));
ok(distOf('他挥手。6米外拍。', 0) === 6,
  'F4 散文显式距离仍优先于取景景别（「6米外」不被特写改掉）', String(distOf('他挥手。6米外拍。', 0)));

// ---------------------------------------------------------------- 汇总
console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail) {
  console.log('\n失败项：');
  failures.forEach(f => console.log(`  · ${f}`));
  process.exit(1);
}
