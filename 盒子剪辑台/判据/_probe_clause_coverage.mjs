// 第42轮判据 · 子句级覆盖（台词残句补镜，非台词残句不补）
//
// 为什么这些断言：
//   A 切分：台词边界必须能切开（「他低声说道：「你好。」她点了点头」无逗号，切不开就永远只有 1 镜）
//   B 顺序：说话镜必须排在反应镜之前（台词在播时观众先看到说话的人）
//   C 不退化（本轮核心纪律）：非台词残句**不许**补镜 —— 补出来的是重复镜/抽象短语特写
//   D 可追溯：句子镜的 `sourceText` 必须是原文子串（取景指令落点与 B1 都依赖它）
//   E 零回归：与台词无关的用例镜头语法逐字不变
import { CinematicAnalyzer } from '../js/cinematic-analyzer.js?v=202612292140';
import { story_to_storyboard } from '../js/converters/local/story_to_storyboard.js?v=202612292140';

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

const D1 = '他低声说道：「你好。」她点了点头。';
const D2 = '他低声说道：「你好，好久不见。」她点了点头。';
const D3 = '「走吧。」他点了点头。';
const D4 = '「你来干什么？」他问。';
const R4 = '他深深鞠躬，向老师致谢。';
const M1 = '他站起身，拔出长剑，冲向敌人。';
const M2 = '他冲向敌人，挥拳猛击。';
const M4 = '夜晚的城堡大厅，英雄与守卫对峙。英雄突然发起攻击，守卫闪避并反击，气氛紧张。';
const M7 = '广场上挤满了人。人们交头接耳。远处传来欢呼声。';
const M9 = '他点点头。她也点点头。';

// ---------------------------------------------------------------- A 切分
// ★ 第97轮 W1 方案A改判（不是迁就实现）：旧口径「整句含台词就不切片」让 D1 的点头只能
//   k=1 一镜；新口径「beat 自己的子句含台词才阻断」——「她点了点头」子句无台词 ⇒ 正常切片
//   2 片。锁住的不变量不变：说话镜在前、字幕完整、反应动作不被台词抢走。
ok(phases(D1).length === 3, 'A1 台词句切分：说话镜 + 反应动作正常切片 2 片 = 3 段（第97轮方案A）', `镜=${phases(D1).length}`);
ok((phases(D1)[0].sourceText || '').includes('他低声说道') && !(phases(D1)[0].sourceText || '').includes('点头'),
  'A2 第 1 镜只承载说话半句，不沾「点头」', phases(D1)[0].sourceText);
ok(phases(D2)[0].sourceText === '他低声说道：「你好，好久不见。」',
  'A3 引号内逗号不是子句边界（整段台词完整，不出现半个引号）', phases(D2)[0].sourceText);
ok(phases(D3).length === 3 && (phases(D3)[0].sourceText || '').startsWith('「走吧。」'),
  'A4 台词在句首：台词镜在前 + 反应动作切片 2 片（第97轮方案A）', phases(D3).map(p => p.sourceText).join(' ‖ '));
ok(phases(D4).length === 1, 'A5 纯台词单句不被切碎（无动作可编排）', `镜=${phases(D4).length}`);

// ---------------------------------------------------------------- B 顺序与归属
ok(phases(D1)[0].sentence === true && phases(D1)[0].actionType === null,
  'B1 说话镜是句子镜（不拿动作假装）', String(phases(D1)[0].actionType));
ok(phases(D1)[1].actionType === 'nod', 'B2 反应镜仍是 nod beat（动作没被抢走）', String(phases(D1)[1].actionType));
const d1Shots = shotLines(D1);
ok(d1Shots.length === 3 && d1Shots[0].includes('低声说道') && d1Shots[1].includes('点头') && d1Shots[2].includes('点头'),
  'B3 分镜行 desc 顺序 = 说话 → 点头切片×2（第97轮方案A）', d1Shots.map(l => l.slice(0, 30)).join(' ‖ '));
ok(d1Shots[0].includes('中景') && d1Shots[1].includes('中景') && d1Shots[2].includes('特写'),
  'B4 说话镜中景 + 点头切片景别递进（中景→特写，不塌成一张）（第97轮方案A）', d1Shots.map(l => l.slice(0, 14)).join(' ‖ '));

// ---------------------------------------------------------------- C 不退化（核心）
// ★ WP32：dodge 改移动动作后不再切覆盖片；attack 切 2 片 ⇒ 定场 + 攻击×2 + 闪避×1 = 4 镜（「气氛紧张」仍不补）
ok(phases(M4).length === 4, 'C1 战斗+氛围残句不补镜（定场 + 攻击切 2 片 + 闪避移动单镜 = 4 镜；「气氛紧张」仍不补）', `镜=${phases(M4).length}`);
ok(!shotLines(M4).some(l => l.includes('气氛紧张')), 'C2 分镜里不出现「气氛紧张」镜',
  shotLines(M4).map(l => l.slice(0, 24)).join(' ‖ '));
// ★ 第96轮：bow D=3.0 → 切 2 片（致谢残句与 bow 同子句 ⇒ 仍不补重复镜）
ok(phases(R4).length === 2, 'C3 鞠躬+致谢：2 镜（bow 切 2 片，残句不补重复镜）', `镜=${phases(R4).length}`);
// ★ 第43轮改判（不是迁就实现）：C4 的原意是「**同一句的多个未覆盖子句并成一镜**，
//   不许一子句一张镜」。「他站起身，拔出长剑，冲向敌人」3 子句，改前 1 镜（拔剑、冲锋全丢），
//   第43轮后 2 镜 = `stand` beat + 「拔出长剑，冲向敌人」插入镜。
//   ⇒ 上界仍是「不按子句逐张」（3 子句 → 2 镜），且新增的那一镜是**有实体线索的动作**（剑），
//     属工单 §4 验收表第一行的预期。若改成 `=== 1` 就是要求"文本继续消失"，与本轮目的相反。
// R7-B/C 审计改判：三子句 = stand occurrence + 拔剑残段（无位移 → CLOSE_UP 插入）+ run occurrence（位移中远）
//   = 3 镜；不是"每子句泛补"，而是每个语义单位各一张，且位移自身绝不特写。
ok(phases(M1).length === 3 && phases(M1)[1]?.name.includes('拔出长剑') && phases(M1)[1]?.insert === true,
  'C4 三动作句 = 3 个语义单位（站起 + 拔剑插入特写 + 位移事件中远）', `镜=${phases(M1).length}`);
// ★ 第96轮：attack D=2.5 → 切 2 片（同句双动作仍不按子句逐张——这 2 镜是同一 attack 的覆盖截片）
ok(phases(M2).length === 2, 'C5 同句双动作不被切碎（attack 切 2 片是覆盖截片，非子句切碎）', `镜=${phases(M2).length}`);
ok(!shotLines(D1).some(l => l.includes('画面在说谎')), 'C6 台词例不再「说话的人被派去点头」',
  d1Shots.map(l => l.slice(0, 20)).join(' ‖ '));

// ---------------------------------------------------------------- D 可追溯
const ALL = [D1, D2, D3, D4, R4, M1, M2, M4, M7, M9,
  '夜晚的城堡大厅，英雄发起攻击，守卫闪避并反击。',
  '英雄走进酒馆，看见守卫坐在角落喝酒。英雄向他挥手打招呼，守卫点头回应，英雄走过去坐下。',
  '两人走近，互相点头致意。', '他冲上前，上勾拳。对手侧身闪避。',
  '他鞠躬致谢，老师点头。', '夜很黑。风很冷。远处有一盏灯。',
  '人群涌向城门。众人高举火把。孩子们挤在最前面。掌声雷动。',
  '骑士拔出长剑。国王站起身。全场安静下来。',
  '老人缓缓抬起头，看了他一眼，又低下头。他把手中的碗放下，站起身，走向门口。',
  '他推开门，走进屋里，把灯点上。', '她弯腰捡起信，折好，放进怀里。'];
const badSrc = [];
for (const t of ALL) {
  for (const p of phases(t)) {
    if (p.sentence && p.sourceText && !t.includes(p.sourceText)) badSrc.push(`${t} ⇒ ${p.sourceText}`);
  }
}
ok(badSrc.length === 0, 'D1 句子镜 sourceText 必是原文子串（取景落点依赖）', badSrc.slice(0, 2).join(' | '));

// ---------------------------------------------------------------- E 零回归锚点
// ★ WP32：attack 切 2 片 + dodge 改移动动作不切覆盖片
ok(sig('夜晚的城堡大厅，英雄发起攻击，守卫闪避并反击。') === 'MEDIUM_WIDE/STATIC MEDIUM_CLOSE_UP/DOLLY_OUT MEDIUM/DOLLY_OUT', 'E1 战斗两句（攻击切 2 片 + 闪避移动单镜）',
  sig('夜晚的城堡大厅，英雄发起攻击，守卫闪避并反击。'));
// R7-A/C 审计改判：第一句 walk/sit、第二句 wave/nod×2/walk/sit 全部成 occurrence 镜。
ok(sig('英雄走进酒馆，看见守卫坐在角落喝酒。英雄向他挥手打招呼，守卫点头回应，英雄走过去坐下。')
  === 'WIDE/STATIC MEDIUM_WIDE/STATIC MEDIUM_WIDE/STATIC MEDIUM/STATIC CLOSE_UP/DOLLY_OUT MEDIUM_WIDE/STATIC MEDIUM_WIDE/DOLLY_OUT', 'E2 酒馆长句（walk 建立 + sit + wave + nod×2 + walk + sit）',
  sig('英雄走进酒馆，看见守卫坐在角落喝酒。英雄向他挥手打招呼，守卫点头回应，英雄走过去坐下。'));
// ★ 第96轮：nod 切 2 片
ok(sig('两人走近，互相点头致意。') === 'WIDE/STATIC MEDIUM/STATIC CLOSE_UP/DOLLY_OUT', 'E3 走近致意（nod 切 2 片）',
  sig('两人走近，互相点头致意。'));
// ★ 第43轮改判（不是迁就实现）：M1 的镜头语法多出一张 `CLOSE_UP`（插入镜）。
//   改后序列 = 站起（MEDIUM_WIDE）+ 「拔出长剑，冲向敌人」（CLOSE_UP 插入镜）。
//   这一条从「三动作句不变」改成「三动作句多了插入镜」，正是因为**改前那句是不对的**：
//   「拔出长剑，冲向敌人」在两个层面上都不存在（不演、也不进 desc）。
//   同组里 R1~R5 的"不变"仍然锁着（E1/E2/E3/E5/E6），说明只有"有实体残句"的句子变了。
// ★ 第44轮再改判（K13，同样不是迁就实现）：那是一张**中景**，不是插入镜。
//   插入镜 = 特写细节，而这段里"冲向敌人"是位移，一帧特写装不下"人换位置"。
//   锁住的不变量仍是「这句不许消失」（补了一张镜、desc 含原文），只是档位从特写退到中景。
//   插入镜机制本身由 `_probe_insert_shot` 的 D6（举剑→CLOSE_UP）单独守着，不会因这条改判失守。
// R7-B/C 审计改判：站起 + 拔剑特写插入 + 位移事件中远；位移不并入特写、不重复。
ok(sig(M1) === 'MEDIUM_WIDE/STATIC CLOSE_UP/STATIC MEDIUM_WIDE/DOLLY_OUT', 'E4 三动作句 = 站起 + 拔剑插入（特写）+ 位移事件（中远）', sig(M1));
// ★ WP32 实测：上勾拳单镜（MEDIUM/STATIC）+ 闪避移动单镜（MEDIUM/DOLLY_OUT）；旧 3 镜实为上勾拳+闪避切片×2
ok(sig('他冲上前，上勾拳。对手侧身闪避。') === 'MEDIUM/STATIC MEDIUM/DOLLY_OUT', 'E5 连招（上勾拳单镜 + 闪避移动单镜，不补特写）',
  sig('他冲上前，上勾拳。对手侧身闪避。'));
ok(sig(M7) === 'WIDE/STATIC WIDE/STATIC MEDIUM_WIDE/DOLLY_OUT', 'E6 广场三句不变', sig(M7));
// ★ 第96轮：每次点头 D=2.0 → 各切 2 片（MEDIUM→CLOSE_UP）
// R7-C 审计改判：两次 nod occurrence 各切 2 片 = 4 镜（旧期望 3 镜自相矛盾）。
ok(sig(M9) === 'MEDIUM/STATIC CLOSE_UP/DOLLY_OUT MEDIUM/STATIC CLOSE_UP/DOLLY_OUT', 'E7 两次点头（两次 occurrence 各切 2 片 = 4 镜）', sig(M9));
// R7-A/R7-C 审计改判：定场句 WIDE/STATIC（narrative_establish）；★ WP32：attack 切 2 片 + dodge 改移动动作单镜。
ok(sig(M4) === 'WIDE/STATIC MEDIUM_WIDE/STATIC MEDIUM_CLOSE_UP/DOLLY_OUT MEDIUM/DOLLY_OUT', 'E8 城池对峙（定场 WIDE + 攻击切 2 片 + 闪避移动单镜）', sig(M4));

// ---------------------------------------------------------------- 汇总
console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
process.exit(fail ? 1 : 0);
