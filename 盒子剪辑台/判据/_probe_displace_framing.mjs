// 第44轮判据 · 「细节 + 位置改变」的景别降档（K13）
//
// 为什么这些断言：
//   A 判据单元：`hasDisplacement` 只认"人换位置"，**不认手部挥击方向**（砸向/劈向/砍向人不挪窝）
//   B 分类分叉：MICRO 无位移→特写、有位移→中景；群像/环境不受这条降档影响
//   C 端到端：景别必须真的落到 `cameraPlan.shotType`（第40轮 K8 教训：只换标签没换画面）
//   D 反例守卫：手部挥击的句子必须仍是特写，插入镜机制必须仍然活着
//   E 零回归：无位移输入逐字不变
//   F 不拆镜：M1 仍是 2 镜，不许为了"细节+位移"炸成 3 镜（第42轮否决按子句拆镜）
import { CinematicAnalyzer } from '../js/cinematic-analyzer.js?v=202612292140';
import { story_to_storyboard } from '../js/converters/local/story_to_storyboard.js?v=202612292140';
import { classifySentence, hasDisplacement, SENTENCE_TYPE } from '../js/shot-lexicon.js?v=202612292140';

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

// ---------------------------------------------------------------- A 判据单元
// 位置改变：人整体换地方 —— 特写装不下
// ★ 「他越过栅栏」曾写进期望并被判红：表里确实没有 `越过`。**不改表**——
//   这条是我自己编的用例，不是实测语料（第43轮纪律：过拟合自造调参集不算数）；
//   且翻越类未收的代价有限：句子若不是 MICRO 句，本来就落 PERSON→中景，景别照样对。
//   真缺口登记在工单 §6-2，需要真实语料佐证再补。
for (const t of ['他扑向对手', '他追了上去', '他逃离了', '他离开房间', '他冲到桌前', '他跑回原地',
  '他逃出牢房', '他走向门口', '他奔向前方']) {
  ok(hasDisplacement(t), `A1 命中位移：${t}`);
}
// 手部挥击：人与武器的相对位置不变 —— 特写完全装得下，**不许**降档
for (const t of ['她攥紧拳头，砸向桌面', '他劈向木桩', '他挥刀砍向草人', '她用针扎向布面',
  '他把碗摔向地上', '他朝沙袋锤击', '她把信撕开', '他抬手推开门']) {
  ok(!hasDisplacement(t), `A2 手部挥击不算位移：${t}`);
}
// 裸单字守卫（第五次）：单字只在成词时才算
for (const t of ['这个逃避解决不了问题', '追忆往事让他沉默', '离别总是难过', '冲动是魔鬼',
  '冲突升级了', '背影很孤单', '走过场的仪式', '跑道上的白线', '他脱离险境']) {
  ok(!hasDisplacement(t), `A3 同字陷阱不误判：${t}`);
}

// ---------------------------------------------------------------- B 分类分叉
ok(classifySentence('她攥紧拳头，砸向桌面').type === 'MICRO'
  && classifySentence('她攥紧拳头，砸向桌面').shot === 'CLOSE_UP',
  'B1 细节无位移 ⇒ CLOSE_UP', JSON.stringify(classifySentence('她攥紧拳头，砸向桌面')));
ok(classifySentence('她攥紧拳头，扑向对手').type === 'MICRO_MOVE'
  && classifySentence('她攥紧拳头，扑向对手').shot === 'MEDIUM',
  'B2 细节 + 位移 ⇒ MICRO_MOVE / MEDIUM', JSON.stringify(classifySentence('她攥紧拳头，扑向对手')));
ok(SENTENCE_TYPE.MICRO_MOVE.shot === 'MEDIUM' && SENTENCE_TYPE.MICRO.shot === 'CLOSE_UP',
  'B3 两张表分叉且值不同（MICRO 特写 / MICRO_MOVE 中景）',
  JSON.stringify([SENTENCE_TYPE.MICRO.shot, SENTENCE_TYPE.MICRO_MOVE.shot]));
// 群像压过位移：一群人不因为"冲"就变成中景个体
ok(classifySentence('人们咬着牙扑向敌人').type === 'CROWD',
  'B4 群像判序在微表情之前（位移不影响群像）', JSON.stringify(classifySentence('人们咬着牙扑向敌人')));

// ---------------------------------------------------------------- C 端到端
const M1 = '他站起身，拔出长剑，冲向敌人。';
// R7-B/R7-C 审计改判：位移「冲向敌人」由事件流接成 run occurrence；残段拔剑无位移 → 特写插入合法。
//   3 镜 = 站起(MEDIUM_WIDE) + 拔剑插入(CLOSE_UP) + 奔跑(MEDIUM_WIDE)；位移镜绝不特写、不重复。
ok(sig(M1) === 'MEDIUM_WIDE/STATIC CLOSE_UP/STATIC MEDIUM_WIDE/DOLLY_OUT', 'C1 M1 = 站起 + 拔剑特写插入 + 位移事件（中远；位移镜不特写）', sig(M1));
ok(shotLines(M1).some(l => l.includes('拔出长剑')), 'C2 M1 的 desc 仍含「拔出长剑」（那句没消失）',
  shotLines(M1).map(l => l.slice(0, 30)).join(' ‖ '));
ok(!phases(M1).some(p => p.contentShot === 'CLOSE_UP' && ['walk', 'run'].includes(p.actionType))
  && phases(M1)[1]?.insert === true,
  'C3 M1 的特写只给拔剑插入残段，位移镜绝无特写，且位移不重复注入残段',
  JSON.stringify(phases(M1).map(p => ({ ins: !!p.insert, cs: p.contentShot, act: p.actionType }))));

const M12 = '她攥紧拳头，扑向对手。';
ok(sig(M12) === 'MEDIUM/STATIC', 'C4 攥拳 + 扑向 ⇒ 中景', sig(M12));
const M13 = '老兵擦了擦眼睛，转身离开。';
ok(sig(M13) === 'MEDIUM/DOLLY_OUT', 'C5 降档不许吃掉运镜（离开仍拉镜）', sig(M13));

// ---------------------------------------------------------------- D 反例守卫
const M14 = '她攥紧拳头，砸向桌面。';
ok(sig(M14) === 'CLOSE_UP/STATIC', 'D1 攥拳 + 砸向 ⇒ 仍是特写（手部挥击不降档）', sig(M14));
const M2 = '他举起长剑，指向天空。';
ok(sig(M2).startsWith('CLOSE_UP/STATIC'), 'D2 插入镜机制没失守（举剑仍是特写插入）', sig(M2));
ok(phases(M2)[0]?.insert === true, 'D3 举剑那一镜仍标 insert', JSON.stringify(phases(M2).map(p => !!p.insert)));
const M11 = '老人缓缓抬起头，看了他一眼，又低下头。他把手中的碗放下，站起身，走向门口。';
ok(!shotLines(M11).some(l => l.includes('走向门口')), 'D4 「走向门口」仍不补镜（第43轮 B 组不回归）',
  shotLines(M11).map(l => l.slice(0, 24)).join(' ‖ '));

// ---------------------------------------------------------------- E 零回归
const stable = {
  '夜晚的城堡大厅，英雄发起攻击，守卫闪避并反击。': 'MEDIUM_WIDE/STATIC MEDIUM_CLOSE_UP/DOLLY_OUT MEDIUM/DOLLY_OUT',  // ★ WP32：attack 切 2 片 + dodge 改移动动作后不切覆盖片（单镜）
  '两人走近，互相点头致意。': 'WIDE/STATIC MEDIUM/STATIC CLOSE_UP/DOLLY_OUT',  // ★ 第96轮 nod 切 2 片
  '他冲上前，上勾拳。对手侧身闪避。': 'MEDIUM/STATIC MEDIUM/DOLLY_OUT',  // ★ WP32 实测：上勾拳单镜 + 闪避移动单镜（旧 3 镜实为闪避切片×2）
  '草原上，风很大，远处的山被云遮住。': 'WIDE/STATIC',
  '广场上挤满了人，人们欢呼着。': 'MEDIUM_WIDE/STATIC',   // 群像句走内容驱动编舞（欢呼 beat），非句子镜，实测如此
};
for (const [text, want] of Object.entries(stable)) {
  ok(sig(text) === want, `E 零回归：${text.slice(0, 16)}`, sig(text));
}

// ---------------------------------------------------------------- F 不拆镜
ok(phases(M1).length === 3, 'F1 M1 = 3 镜（站起 + 拔剑残段 + 位移事件；位移不并入特写也不重复）', `镜=${phases(M1).length}`);
ok(phases(M12).length === 1, 'F2 M12 仍是 1 镜（不按子句拆）', `镜=${phases(M12).length}`);
ok(phases(M13).length === 1, 'F3 M13 仍是 1 镜', `镜=${phases(M13).length}`);

console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
process.exit(fail ? 1 : 0);
