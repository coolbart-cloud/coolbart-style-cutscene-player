/**
 * 判据 · 句子类型 → 景别（第40轮）
 *
 * 锁的是「一句一镜之后，景别要跟着句子语义走」这件事的**可观察不变量**。
 * 背景数字见 `docs/工单-第40轮-句子类型景别.md` §1：
 *   改前 13 类输入 24 镜里 22 镜中景 ——「夜很黑，风很冷」（该远景）与
 *   「他握紧拳头」（该特写）同景别同距离（`MEDIUM / 距离5`）。
 *
 * 分组：
 *   A 词典闭合：四类齐全、景别 ∈ SHOT_SIZE_RANK、PERSON 不干预、单字词已被双字化
 *   B 分类正确率：37 条调参样本 + 8 条留出样本（留出集是改规则的唯一依据，必须留档）
 *   C 层序（纯函数）：contentShot 生效 / null 落下一层 / 在 gram **之前** / 继承运镜 / 非法值忽略
 *   D 端到端：环境→远景、微表情→特写、群像→远景、三句混搭三景别、PERSON 不干预
 *   E 零回归：5 个有动作故事的镜头语法逐字不变
 *
 * 运行：node 判据/_probe_sentence_framing.mjs
 */
import { CinematicAnalyzer } from '../js/cinematic-analyzer.js?v=202612292140';
import { decidePhaseShot, classifySentence, SENTENCE_TYPE, SHOT_SIZE_RANK } from '../js/shot-lexicon.js?v=202612292140';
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
const shots = s => plan(s).map(p => p.shotType);

// ---------------------------------------------------------------- A 词典闭合
console.log('\nA 词典闭合');
ok(['CROWD', 'MICRO', 'MICRO_MOVE', 'ENV', 'PERSON'].every(t => Object.hasOwn(SENTENCE_TYPE, t)),
  'A1 五类齐全（CROWD/MICRO/MICRO_MOVE/ENV/PERSON；MICRO_MOVE 是第44轮 K13 的分叉）');
ok(Object.values(SENTENCE_TYPE).every(v => v.shot === null || Object.hasOwn(SHOT_SIZE_RANK, v.shot)),
  'A2 景别值域 ∈ SHOT_SIZE_RANK（null 表示不干预，合法）');
ok(SENTENCE_TYPE.PERSON.shot === null,
  'A3 PERSON 不干预（不是兜底 MEDIUM —— 粗判据不许压细判据）');
ok(SENTENCE_TYPE.ENV.shot === 'WIDE' && SENTENCE_TYPE.CROWD.shot === 'WIDE' && SENTENCE_TYPE.MICRO.shot === 'CLOSE_UP',
  'A4 环境/群像 → 远景，微表情 → 特写');
ok(classifySentence('') === null && classifySentence('。') === null && classifySentence('，。！') === null,
  'A5 空句/纯标点 → null（不产镜头）');
ok(classifySentence('树叶在风里颤动').type === 'ENV',
  'A6 单字「颤」已双字化（否则环境句被误判微表情）',
  `实际 ${classifySentence('树叶在风里颤动').type}`);
ok(classifySentence('她站在人群外').type !== 'CROWD',
  'A7 「人群」带负向断言（人群外的单人不是群像）',
  `实际 ${classifySentence('她站在人群外').type}`);

// ---------------------------------------------------------------- B 分类正确率
console.log('\nB 分类正确率');

const GROUPS = [
  ['ENV', [
    '夜很黑，风很冷', '远处有一盏灯', '黄昏的草原上，风吹过草丛', '窗外下着雨', '雨声敲在玻璃上',
    '房间里很安静', '雪落了一整夜', '清晨的院子里空无一人', '远处传来脚步声', '天色渐渐暗了下来',
    '街角的路灯忽明忽暗', '桌上放着一封未拆的信', '风声越来越大', '屋檐滴着水', '雨停了',
  ]],
  ['MICRO', [
    '他握紧拳头，指节发白', '她咬着嘴唇，不敢抬头', '他皱起眉头，沉默不语', '他缓缓抬起头，眼睛里有光',
    '她眼眶红了', '他的呼吸变得急促', '她抿了抿嘴角', '他额头上渗出冷汗', '掌心全是汗',
  ]],
  ['CROWD', [
    '广场上人群涌动', '孩子们追逐嬉戏', '村民们围了过来', '众人议论纷纷', '街道上人来人往', '台下掌声雷动',
  ]],
  ['PERSON', [
    '他站在门口，一动不动', '少年独自站在山坡上，想起了三年前的那个约定', '她坐在窗边', '他低声说着什么',
    '心里想着远方的母亲', '老师沉默良久', '他冲上前，爆发全力一击', '她跳下马背', '老师站在窗边',
    '他把信放在桌上', '她说不出话', '她站在人群外', '没有人知道答案', '窗外有人影闪过',
    '他沉默了很久，终于开口', '两个孩子并排坐着',
  ]],
];
for (const [want, list] of GROUPS) {
  const bad = list.filter(s => classifySentence(s)?.type !== want);
  ok(bad.length === 0, `B-${want} ${list.length} 句全判对`, bad.map(s => `「${s}」→${classifySentence(s)?.type}`).join(' / '));
}

// ---------------------------------------------------------------- C 层序
console.log('\nC 层序（纯函数）');
const base = { phaseCount: 3, isFirst: false, isLast: false, allowStructural: false };
ok(decidePhaseShot({ ...base, contentShot: 'WIDE' }).layer === 'content_framing'
  && decidePhaseShot({ ...base, contentShot: 'WIDE' }).shotType === 'WIDE',
  'C1 contentShot 命中第 4 层（layer=content_framing）');
ok(decidePhaseShot({ ...base, contentShot: null, emotionShot: 'MEDIUM' }).layer === 'emotion_framing',
  'C2 contentShot=null ⇒ 落回情绪景别层（PERSON 不干预）');
ok(decidePhaseShot({ ...base, contentShot: 'WIDE', emotionShot: 'MEDIUM' }).shotType === 'WIDE',
  'C3 contentShot **压过** emotionShot（「夜很黑」的兜底 CALM/MEDIUM 不能把它拉回中景）');
ok(decidePhaseShot({ ...base, contentShot: 'CLOSE_UP', emotionMove: 'DOLLY_IN' }).move === 'DOLLY_IN',
  'C4 contentShot 只决定「拍多大」，运镜继承 emotionMove（否则「皱眉」丢推镜）');
ok(decidePhaseShot({ ...base, contentShot: 'BOGUS', emotionShot: 'MEDIUM' }).shotType === 'MEDIUM',
  'C5 非法 contentShot 当作没有，不默认成中景');
ok(decidePhaseShot({}).shotType === 'OVER_SHOULDER',
  'C6 什么都不传 ⇒ 原默认（过肩），零回归');

// ---------------------------------------------------------------- D 端到端
console.log('\nD 端到端');
const s4 = shots('夜很黑，风很冷。他站在门口，一动不动。远处有一盏灯。');
ok(s4.length === 3 && s4[0] === 'WIDE' && s4[2] === 'WIDE' && s4[1] !== 'WIDE',
  'D1 环境/人物/环境 → 远景/中景/远景（有空间起伏）', s4.join('/'));
ok(shots('他握紧拳头，指节发白。')[0] === 'CLOSE_UP',
  'D2 微表情句 → 特写', shots('他握紧拳头，指节发白。').join('/'));
ok(shots('广场上人群涌动。叫卖声此起彼伏。孩子们追逐嬉戏。').every(s => s === 'WIDE'),
  'D3 群像三句 → 远景', shots('广场上人群涌动。叫卖声此起彼伏。孩子们追逐嬉戏。').join('/'));
const e3 = shots('他站在门口，一动不动。远处有一盏灯。他握紧拳头。');
ok(new Set(e3).size === 3,
  'D4 三句混合 → 三种景别（不再三连中景）', e3.join('/'));
ok(shots('黄昏的草原上，风吹过草丛。少年独自站在山坡上，想起了三年前的那个约定。')[0] === 'WIDE',
  'D5 草原环境句 → 远景');
ok(shots('老师沉默良久。窗外天亮了。')[0] !== 'WIDE',
  'D6 「老师沉默良久」不判环境（无人物信号的保守方向：保持中景/特写）',
  shots('老师沉默良久。窗外天亮了。').join('/'));
ok(shots('他冲上前，爆发全力一击。')[0] === 'CLOSE_UP',
  'D7 PERSON 不干预 ⇒ K6（冲上前仍特写）如实保留，不在本单偷修',
  shots('他冲上前，爆发全力一击。').join('/'));
const ph = analyze('夜很黑，风很冷。他站在门口，一动不动。远处有一盏灯。')?.choreography?.phases || [];
ok(ph.length === 3 && ph[0].contentType === 'ENV' && ph[1].contentType === 'PERSON' && ph[0].contentShot === 'WIDE',
  'D8 句子 phase 带 contentType / contentShot 留痕（排障可查）',
  JSON.stringify(ph.map(p => [p.contentType, p.contentShot])));

// ---------------------------------------------------------------- E 零回归
console.log('\nE 零回归');
const sig = story => plan(story).map(s => `${s.shotType}/${s.move}`).join(' ');
// ★ WP32：attack 切 2 片（覆盖式拍法：宽→紧）+ dodge 改移动动作不切覆盖片（单镜中景推）= 3 镜
ok(sig('夜晚的城堡大厅，英雄发起攻击，守卫闪避并反击。') === 'MEDIUM_WIDE/STATIC MEDIUM_CLOSE_UP/DOLLY_OUT MEDIUM/DOLLY_OUT',
  'E1 战斗（攻击切 2 片 + 闪避移动单镜 = 3 镜）', sig('夜晚的城堡大厅，英雄发起攻击，守卫闪避并反击。'));
// ★ 第96轮：wave D=2.4 k=1 不变；nod D=2.0 → 2 片（MEDIUM→CLOSE_UP）
// R7-A/R7-D 审计改判：首镜 walk 命中 WP18-5-6 结构建立位（位移事件允许建立远景），
//   后续 wave=MEDIUM_WIDE、nod 切 2 片 MEDIUM→CLOSE_UP。
ok(sig('英雄走进酒馆，挥手打招呼，守卫点头回应。') === 'WIDE/STATIC MEDIUM_WIDE/STATIC MEDIUM/STATIC CLOSE_UP/DOLLY_OUT',
  'E2 打招呼（开场行走建立 WIDE + wave + nod 切 2 片）', sig('英雄走进酒馆，挥手打招呼，守卫点头回应。'));
// ★ 第96轮：nod D=2.0 → 2 片
ok(sig('两人走近，互相点头致意。') === 'WIDE/STATIC MEDIUM/STATIC CLOSE_UP/DOLLY_OUT',
  'E3 走近致意（入场 + nod 切 2 片）', sig('两人走近，互相点头致意。'));
// ★ 第41轮改判：原期望 `MEDIUM_WIDE/STATIC`（1 镜）。第二句「老师沉默良久」当时**根本没拍**
//   —— 内容驱动只认命中动作的句子，其余直接丢弃。补上「未覆盖句保底」后多一镜
//   `CLOSE_UP/DOLLY_IN`（特写推镜 = 沉默的教科书拍法）。不是迁就实现：旧期望锁的是
//   「文本写了却不出镜」这个缺陷，新期望更忠于文本。
// ★ 第96轮：bow D=3.0 → 2 片（WIDE→MEDIUM）+ 沉默补镜 CLOSE_UP/DOLLY_IN
ok(sig('他深深鞠躬，向老师致谢。老师沉默良久。') === 'WIDE/STATIC MEDIUM/DOLLY_OUT CLOSE_UP/DOLLY_IN',
  'E4 鞠躬切 2 片 + 未覆盖句「老师沉默良久」补镜（第41轮改判）', sig('他深深鞠躬，向老师致谢。老师沉默良久。'));
// ★ WP32 实测（已用旧语义对照确认）：上勾拳 D=1.0→k=1 单镜 MEDIUM/STATIC；dodge 改移动动作不切覆盖片 → 单镜 MEDIUM/DOLLY_OUT；
//   旧 3 镜实为 上勾拳 + 闪避切片×2（MEDIUM_WIDE → MEDIUM_CLOSE_UP），注释里的「位移镜」从未成镜。
ok(sig('他冲上前，上勾拳。对手侧身闪避。') === 'MEDIUM/STATIC MEDIUM/DOLLY_OUT',
  'E5 连招（上勾拳单镜 + 闪避移动单镜 = 2 镜）', sig('他冲上前，上勾拳。对手侧身闪避。'));
const driven = analyze('夜晚的城堡大厅，英雄发起攻击，守卫闪避并反击。')?.choreography || {};
ok(!driven.sentenceDriven && driven.phases.every(p => p.contentShot === undefined),
  'E6 内容驱动/模板 phase 无 contentShot 字段（不进新层）');

// ---------------------------------------------------------------- 汇总
console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail) {
  console.log('\n失败项：');
  failures.forEach(f => console.log(`  · ${f}`));
  process.exit(1);
}
