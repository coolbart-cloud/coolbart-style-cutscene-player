// 第43轮判据 · 残句插入镜（可拍性判定）
//
// 为什么这些断言：
//   A 可拍性单元：有实体线索（身体/器物/姿势） ⇒ 补插入镜；纯评价/纯氛围 ⇒ 不补
//   B 位移排除：走向门口 / 冲向敌人 是位移不是细节（特写拍不出"走过去"）
//   C 单字陷阱：棘手/帮手/手段/剑拔弩张… 不许被"手/剑/门/杯"误判（第四次踩坑的守卫）
//   D 端到端：插入镜必须真的出现，且景别是特写、desc 是原文切片
//   E 红线（第42轮教训）：致谢不许补成重复镜、气氛紧张不许补成抽象特写
//   F 格式：总时长不许带浮点尾巴（`6.699999999999999s`）
//   G 零回归：无实体残句的用例镜头语法逐字不变
import { CinematicAnalyzer } from '../js/cinematic-analyzer.js?v=202612292140';
import { story_to_storyboard } from '../js/converters/local/story_to_storyboard.js?v=202612292140';
import { isFilmableResidual } from '../js/shot-lexicon.js?v=202612292140';

let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; return; }
  fail++;
  console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`);
};
const quiet = fn => { const { log, warn } = console; console.log = () => {}; console.warn = () => {}; try { return fn(); } finally { console.log = log; console.warn = warn; } };
const A = new CinematicAnalyzer();
const analyze = t => quiet(() => A.analyzeStory(t));
const sig = t => (analyze(t)?.cameraPlan || []).map(p => `${p.shotType}/${p.move}`).join(' ');
const phases = t => analyze(t)?.choreography?.phases || [];
const sb = t => String(quiet(() => story_to_storyboard(t)).output || '');
const shotLines = t => sb(t).split('\n').filter(l => /^镜头/.test(l));

// ---------------------------------------------------------------- A 可拍性单元
// 正例：一个镜头能拍到"手在做什么 / 什么被操作 / 姿势怎么变"
for (const t of ['拔出长剑', '他举起长剑', '咬了嘴唇', '脱下外套', '拍了拍对方的肩膀', '她攥紧了拳头', '单膝跪地', '他把碗放下', '擦了擦眼泪']) {
  ok(isFilmableResidual(t).ok, `A 可拍：${t}`, JSON.stringify(isFilmableResidual(t)));
}
// 反例：没有实体，拍出来是空镜或抽象特写
for (const t of ['气氛紧张', '向老师致谢', '一言不发', '他心里泛起一阵酸楚', '天色渐渐暗了下来', '事情变得复杂了']) {
  ok(!isFilmableResidual(t).ok, `A 不可拍：${t}`, JSON.stringify(isFilmableResidual(t)));
}

// ---------------------------------------------------------------- B 位移排除
for (const t of ['走向门口', '冲向敌人', '冲上山坡', '跑向城门']) {
  ok(!isFilmableResidual(t).ok, `B 位移不补：${t}`, JSON.stringify(isFilmableResidual(t)));
}
ok(isFilmableResidual('他抬手推开门').ok, 'B 身体动作 + 位移仍可拍（抬手推开门）',
  JSON.stringify(isFilmableResidual('他抬手推开门')));

// ---------------------------------------------------------------- C 单字陷阱（留出集）
// 每一条都是"含目标单字但语义无关"的反例；进表必须双字化或带负向断言。
for (const t of ['这件事很棘手', '他是个帮手', '两人成了对手', '他使了个手段', '他是这方面的高手',
  '剑拔弩张', '门可罗雀', '杯水车薪', '他背着手站着', '他心里有数']) {
  ok(!isFilmableResidual(t).ok, `C 单字陷阱不误判：${t}`, JSON.stringify(isFilmableResidual(t)));
}

// ---------------------------------------------------------------- D 端到端
// ★ 第44轮改判（K13，不是迁就实现）：M1 的第二镜从「特写插入镜」变成「中景句子镜」。
//   病因：这张镜的 desc 是「拔出长剑·冲向敌人」，而"冲"是**位置改变**，特写装不下。
//   保留的不变量：① 镜数仍是 2（那句没有消失）；② desc 仍含「拔出长剑」（D4 守）；
//   ③ 插入镜机制本身仍活着 —— 由 D6（举剑→CLOSE_UP 插入镜）守着，一条都不少。
const M1 = '他站起身，拔出长剑，冲向敌人。';
// R7-B/C 审计改判：事件流把「冲向敌人」接成独立 run occurrence 后，残段只剩「拔出长剑」——
//   残段本身无位移 ⇒ 合法保留为 CLOSE_UP 细节插入；位移镜 MEDIUM_WIDE 单独成镜。3 镜：
//   站起 + 拔剑插入(特写) + 奔跑(中远)。不变量：那句不消失、位移事件自身绝不特写、不重复。
ok(phases(M1).length === 3 && phases(M1)[1]?.name.includes('拔出长剑') && phases(M1)[2]?.actionType === 'run',
  'D1 三动作句 = 站起 + 拔剑插入 + 位移事件（3 镜，那句不消失）', `镜=${phases(M1).length}`);
ok(phases(M1)[1]?.insert === true, 'D2 位移被事件流单独接走后，无位移的拔剑残段允许标 insert（不与位移混镜）',
  JSON.stringify({ insert: phases(M1)[1]?.insert, type: phases(M1)[1]?.contentType }));
ok(sig(M1) === 'MEDIUM_WIDE/STATIC CLOSE_UP/STATIC MEDIUM_WIDE/DOLLY_OUT', 'D3 残段拔剑特写插入，位移事件中远独立成镜（位移镜绝不特写）', sig(M1));
ok(shotLines(M1).some(l => l.includes('拔出长剑')), 'D4 分镜里真的出现「拔出长剑」',
  shotLines(M1).map(l => l.slice(0, 34)).join(' ‖ '));
ok(shotLines(M1).some(l => /中远?景/.test(l) && l.includes('奔跑')) && shotLines(M1)[1].includes('特写'),
  'D5 位移镜是中远景能装下人换位；拔剑细节才是特写插入',
  shotLines(M1).map(l => l.slice(0, 20)).join(' ‖ '));

const M2 = '他举起长剑，指向天空。';
ok(phases(M2).length === 2 && phases(M2)[0].insert === true, 'D6 举剑 = 插入镜在前，指向在后',
  `${phases(M2).length} 镜 ${JSON.stringify(phases(M2).map(p => p.insert))}`);

const M11 = '老人缓缓抬起头，看了他一眼，又低下头。他把手中的碗放下，站起身，走向门口。';
// R7-C 审计改判：走向门口由事件流识别为独立 walk occurrence（MEDIUM_WIDE），
//   不再被并入残句/插入镜；镜数 = 第一句整句 + 放碗插入 + 站起 + 行走 = 4。
ok(phases(M11).length === 4 && phases(M11)[1]?.insert === true,
  'D7 老人长句 = 4 镜（整句 + 放碗插入、站起；走向门口单独为 walk 镜）', `镜=${phases(M11).length} insert=${phases(M11).map(p=>!!p.insert).join(',')}`);
ok(!shotLines(M11).some(l => l.includes('走向门口')), 'D8 「走向门口」没有变成特写镜',
  shotLines(M11).map(l => l.slice(0, 28)).join(' ‖ '));

// ---------------------------------------------------------------- E 红线
const R4 = '他深深鞠躬，向老师致谢。';
// ★ 第96轮：bow D=3.0 → 切 2 片（致谢残句与 bow 同子句 ⇒ 仍不补重复镜，2 镜都是 bow 的覆盖截片）
ok(phases(R4).length === 2, 'E1 鞠躬+致谢：2 镜（bow 切 2 片，不造重复镜）', `镜=${phases(R4).length}`);
const M4 = '夜晚的城堡大厅，英雄与守卫对峙。英雄突然发起攻击，守卫闪避并反击，气氛紧张。';
ok(!shotLines(M4).some(l => l.includes('气氛紧张')), 'E2 「气氛紧张」没有变成抽象特写镜',
  shotLines(M4).map(l => l.slice(0, 26)).join(' ‖ '));
const D1 = '他低声说道：「你好。」她点了点头。';
// ★ 第97轮 W1 方案A改判：点头子句无台词 → 正常切片 2 片 ⇒ 3 镜（说话镜 + 点头×2）。
//   锁住的不变量不变：说话镜在前且不是插入镜、反应动作不被台词抢走。
ok(phases(D1).length === 3 && !phases(D1)[0].insert,
  'E3 台词残句是说话镜、不是插入镜（点头子句按第97轮方案A正常切片）',
  `${phases(D1).length} 镜 insert=${JSON.stringify(phases(D1).map(p => !!p.insert))}`);

// ---------------------------------------------------------------- F 格式
const T = sb(M1).split('\n').find(l => l.startsWith('[总时长]')) || '';
ok(/^\[总时长\] \d+(\.\d)?s$/.test(T), 'F1 总时长无浮点尾巴', T);
const T2 = sb('英雄走进酒馆，看见守卫坐在角落喝酒。英雄向他挥手打招呼，守卫点头回应，英雄走过去坐下。')
  .split('\n').find(l => l.startsWith('[总时长]')) || '';
ok(/^\[总时长\] \d+(\.\d)?s$/.test(T2), 'F2 长句总时长无浮点尾巴', T2);

// ---------------------------------------------------------------- G 零回归
// ★ WP32：dodge 改移动动作后不再切覆盖片 ⇒ attack 2 片 + 闪避单镜
ok(sig('夜晚的城堡大厅，英雄发起攻击，守卫闪避并反击。') === 'MEDIUM_WIDE/STATIC MEDIUM_CLOSE_UP/DOLLY_OUT MEDIUM/DOLLY_OUT',
  'G1 战斗用例（攻击切 2 片 + 闪避移动单镜）', sig('夜晚的城堡大厅，英雄发起攻击，守卫闪避并反击。'));
// ★ 第96轮：nod 切 2 片
ok(sig('两人走近，互相点头致意。') === 'WIDE/STATIC MEDIUM/STATIC CLOSE_UP/DOLLY_OUT', 'G2 走近致意（nod 切 2 片）',
  sig('两人走近，互相点头致意。'));
// ★ WP32 实测：上勾拳 D=1.0→k=1 不切（MEDIUM/STATIC）；dodge 改移动动作不切覆盖片（MEDIUM/DOLLY_OUT）；「他冲上前」残句未成镜（与旧版一致，旧 3 镜其实是上勾拳+闪避×2）
ok(sig('他冲上前，上勾拳。对手侧身闪避。') === 'MEDIUM/STATIC MEDIUM/DOLLY_OUT', 'G3 连招（上勾拳单镜 + 闪避移动单镜）',
  sig('他冲上前，上勾拳。对手侧身闪避。'));
ok(sig('广场上挤满了人。人们交头接耳。远处传来欢呼声。') === 'WIDE/STATIC WIDE/STATIC MEDIUM_WIDE/DOLLY_OUT',
  'G4 广场三句不变', sig('广场上挤满了人。人们交头接耳。远处传来欢呼声。'));

// ---------------------------------------------------------------- 汇总
console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
process.exit(fail ? 1 : 0);
