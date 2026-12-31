/**
 * _probe_shot_priority.mjs — 景别优先级表判据（第38轮 · 工单 L6）
 *
 * 守卫四件事：
 *   A 闭合：`ACTION_FRAMING` 的键/锚点/景别三域全在权威表内，且「头面系不得配远景、
 *     战斗系不得配特写族」；`PHASE_ACTION_TYPE` 的键必须是真实模板阶段名。
 *   B 次序：`decidePhaseShot` 六层优先级逐条断言（动作 > 情绪、动作 > 收束、建立 > 动作、
 *     单镜不被结构位独占、未知动作不干预）。
 *   C 端到端：七个真实故事产出「对得上故事」的景别（含第38轮修的 3 类误判）。
 *   D 零回归：无信号故事（风景/静立）产物与改前逐字节一致（首 远景、末 大远景、恒 6 镜）。
 *   E 可执行：`look_at` 必须带 target 进宏（否则执行器看向 undefined）。
 *
 * 只读、离线、零 server。返回码：0 全绿 / 1 有红。
 */
import {
  ACTION_FRAMING, SHOT_LEXICON, decidePhaseShot, shotSizeRank, DISPLACEMENT_BEATS,
} from '../js/shot-lexicon.js?v=202612292140';
import { ANCHOR_GROUPS, ACTION_LEXICON } from '../js/cinematic-grammar.js?v=202612292140';
import { PHASE_ACTION_TYPE, ACTION_CHOREOGRAPHY, CinematicAnalyzer } from '../js/cinematic-analyzer.js?v=202612292140';
import { story_to_storyboard } from '../js/converters/local/story_to_storyboard.js?v=202612292140';
import { story_to_macro } from '../js/converters/local/story_to_macro.js?v=202612292140';

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, msg, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (detail ? ' — ' + detail : '')); }
};
// 分析器会往 stdout 打旁白，测试里静音（只保留本判据自己的行）
const quiet = (fn) => {
  const log = console.log, warn = console.warn;
  console.log = () => {}; console.warn = () => {};
  try { return fn(); } finally { console.log = log; console.warn = warn; }
};
const shotsOf = (out) => String(out).split('\n').filter(l => /^镜头\d+/.test(l.trim()));
const shotNameOf = (line) => (line.split('：')[1] || '').split('·')[0].trim();

// ── A. 闭合：表的三域必须全在权威表内 ─────────────────────────────
console.log('\n── A. 表闭合（键/锚点/景别三域）────────────────');
{
  const actionTypes = new Set(ACTION_LEXICON.map(e => e.anchor));
  const badKey = Object.keys(ACTION_FRAMING).filter(k => !actionTypes.has(k));
  ok(badKey.length === 0, `${Object.keys(ACTION_FRAMING).length} 个动作键全在 ACTION_LEXICON（80 type）内`, badKey.join(','));

  const badAnchor = Object.entries(ACTION_FRAMING).filter(([, v]) => !Object.hasOwn(ANCHOR_GROUPS, v.anchor));
  ok(badAnchor.length === 0, 'anchor 全在 ANCHOR_GROUPS（30）内', badAnchor.map(([k]) => k).join(','));

  const badShot = Object.entries(ACTION_FRAMING).filter(([, v]) => !Object.hasOwn(SHOT_LEXICON, v.shot));
  ok(badShot.length === 0, 'shot 全在 SHOT_LEXICON（15）内', badShot.map(([k]) => k).join(','));

  // 头面系：锚点是头/肩的动作，景别必须比中景近（否则"点头"拍成远景，等于没拍）
  const headAnchors = new Set(['head', 'neck', 'shoulder']);
  const headBad = Object.entries(ACTION_FRAMING)
    .filter(([, v]) => headAnchors.has(v.anchor))
    .filter(([, v]) => (shotSizeRank(v.shot) ?? -1) < (shotSizeRank('MEDIUM_CLOSE_UP') ?? 0));
  ok(headBad.length === 0, '头面系动作（head/neck/shoulder）不得配中景以远', headBad.map(([k, v]) => `${k}:${v.shot}`).join(','));

  // 战斗系：景别不得进特写族（特写看不到拳脚）
  const combat = ['attack', 'kick', 'uppercut', 'combo', 'cast', 'dodge', 'backstep', 'hit', 'stagger'];
  const combatBad = combat.filter(k => (shotSizeRank(ACTION_FRAMING[k]?.shot) ?? 99) > (shotSizeRank('MEDIUM') ?? 0));
  ok(combatBad.length === 0, '战斗系动作不得配特写族（特写看不见身体）', combatBad.join(','));

  // 位移集合必须是登记过的动作（否则「首镜保留远景」的特例挂在空处）
  const badDisp = [...DISPLACEMENT_BEATS].filter(k => !Object.hasOwn(ACTION_FRAMING, k));
  ok(badDisp.length === 0, 'DISPLACEMENT_BEATS 全在 ACTION_FRAMING 内', badDisp.join(','));

  // 模板阶段登记表：键必须是真实存在的阶段名（改名即红，不静默失效）
  const phaseNames = new Set();
  for (const tpl of Object.values(ACTION_CHOREOGRAPHY)) {
    for (const p of (tpl.phases || [])) phaseNames.add(p.name);
  }
  const badPhase = Object.keys(PHASE_ACTION_TYPE).filter(n => !phaseNames.has(n));
  ok(badPhase.length === 0, `PHASE_ACTION_TYPE 的 ${Object.keys(PHASE_ACTION_TYPE).length} 个阶段名全在 ACTION_CHOREOGRAPHY 内`, badPhase.join(','));
  const badPhaseVal = Object.values(PHASE_ACTION_TYPE).filter(v => !Object.hasOwn(ACTION_FRAMING, v));
  ok(badPhaseVal.length === 0, 'PHASE_ACTION_TYPE 的值全 ∈ ACTION_FRAMING', badPhaseVal.join(','));
}

// ── B. 次序：六层优先级逐条 ─────────────────────────────────────
console.log('\n── B. 次序（decidePhaseShot 纯函数）──────────────');
{
  const d = (p) => decidePhaseShot(p);

  const a1 = d({ actionType: 'attack', intensity: 1.2, isFirst: false, isLast: false, phaseCount: 4 });
  ok(a1.shotType === 'MEDIUM' && a1.layer === 'action',
    '动作 > 情绪：CLIMAX 里的 attack 仍是中景（第38轮核心反例）', `${a1.shotType}/${a1.layer}`);

  const e1 = d({ actionType: null, intensity: 1.2, isFirst: false, isLast: false, phaseCount: 4 });
  ok(e1.shotType === 'CLOSE_UP' && e1.move === 'DOLLY_IN' && e1.layer === 'emotion_peak',
    '无动作时情绪峰值 → 特写·推镜', `${e1.shotType}/${e1.move}`);

  const e2 = d({ actionType: null, intensity: 0.6, isFirst: false, isLast: false, phaseCount: 4 });
  ok(e2.shotType === 'OVER_SHOULDER' && e2.layer === 'default', '无动作未过闸 → 正反打（过肩）', e2.shotType);

  const s1 = d({ actionType: 'walk', isFirst: true, isLast: false, phaseCount: 3 });
  ok(s1.shotType === 'WIDE' && s1.layer === 'structure_establish', '首镜 + 位移 → 建立镜头（远景）', `${s1.shotType}/${s1.layer}`);

  const s2 = d({ actionType: 'bow', isFirst: true, isLast: false, phaseCount: 3 });
  ok(s2.shotType === 'MEDIUM_WIDE' && s2.layer === 'action', '首镜 + 非位移动作 → 动作赢，不许吞成远景', `${s2.shotType}/${s2.layer}`);

  const s3 = d({ actionType: 'bow', isFirst: true, isLast: true, phaseCount: 1 });
  ok(s3.shotType === 'MEDIUM_WIDE', '单镜头故事不被结构位独占（n=1 首末同镜）', s3.shotType);

  const s4 = d({ actionType: null, isFirst: false, isLast: true, phaseCount: 3 });
  ok(s4.shotType === 'EXTREME_WIDE' && s4.move === 'DOLLY_OUT', '末镜无动作 → 收束（大远景·拉镜）', `${s4.shotType}/${s4.move}`);

  const s5 = d({ actionType: 'nod', isFirst: false, isLast: true, phaseCount: 3 });
  ok(s5.shotType === 'MEDIUM_CLOSE_UP' && s5.move === 'DOLLY_OUT',
    '收束打不过动作：末镜「点头」是中近景（运镜仍是拉）', `${s5.shotType}/${s5.move}`);

  // R7-D 审计改判：80 键里未显式登记取景的 combat 动作（flower_thrust）按 category 族取 MEDIUM；
  //   真正不在词表里的未知 actionType 仍不干预景别，让情绪/内容层接管。
  const u1 = d({ actionType: 'flower_thrust', intensity: 0.5, phaseCount: 2 });
  ok(u1.layer === 'action' && u1.shotType === 'MEDIUM', '已登记动作键按 category 族取景（combat → MEDIUM）', `${u1.shotType}/${u1.layer}`);
  const u2 = d({ actionType: 'no_such_action_xyz', intensity: 0.5, phaseCount: 2, emotionShot: 'CLOSE_UP' });
  ok(u2.layer !== 'action', '词表外未知动作不干预景别', `${u2.shotType}/${u2.layer}`);
}

// ── C. 端到端：七个故事 ────────────────────────────────────────
console.log('\n── C. 端到端（故事 → 分镜）────────────────────');
{
  const sb = (s) => quiet(() => story_to_storyboard(s)).output;

  const a = shotsOf(sb('他深深鞠躬。'));
  // ★ 第96轮：bow D=3.0 → 切 2 片（远景→中景，覆盖式景别递进）
  ok(a.length === 2 && /远景/.test(shotNameOf(a[0])) && /中景/.test(shotNameOf(a[1])),
    '单镜「鞠躬」→ 切 2 镜（远景→中景递进，动作取景不被恒远景）', a.map(shotNameOf).join('/'));

  const b = shotsOf(sb('他指向远方。'));
  ok(b.length === 1 && /中远景/.test(shotNameOf(b[0])), '单镜「指向」→ 中远景', b.map(shotNameOf).join('/'));

  const c = shotsOf(sb('他抬眼看向远方。'));
  ok(c.length === 1 && /中近景/.test(shotNameOf(c[0])), '「抬眼」→ 中近景（动作层接住微动作）', c.map(shotNameOf).join('/'));

  const d = shotsOf(sb('两人走近，互相点头致意。'));
  // ★ 第96轮：nod 切 2 片，末片收紧到 特写（覆盖序列末片最紧）
  ok(d.length >= 2 && /特写/.test(shotNameOf(d[d.length - 1])), '「点头致意」末镜是 特写（nod 末片收紧；改前是大远景）', d.map(shotNameOf).join('/'));

  // ★ 第39轮改用例：原来用「他冲上前，爆发全力一击。」测这条。
  //   但「全力一击」并未登记在 `ACTION_LEXICON` 里 ⇒ 该句走**句子回退**，动作层根本没参与，
  //   用它能测到的是"词表覆盖缺口"，不是"动作压情绪"（第38轮把它当动作用例是取证不严）。
  //   换成三个都命中 `ACTION_FRAMING` 的战斗句（上勾拳/闪避/踢腿），才真正压住 CLIMAX 特效冲动。
  const e = shotsOf(sb('他一记上勾拳。守卫闪避后撤。他追击踢腿。'));
  const closeCnt = e.filter(l => /特写/.test(shotNameOf(l))).length;
  const midCnt = e.filter(l => /中景/.test(shotNameOf(l))).length;
  // ★ 第96轮：dodge/kick 各切 2 片（uppercut D=1.0 不切）⇒ 中景族（中景/中远景/中近景）≥3、零特写
  const midFamCnt = e.filter(l => /中(远|近)?景/.test(shotNameOf(l))).length;
  ok(closeCnt === 0 && midFamCnt >= 3, '动作压情绪：战斗动作全中景族、零特写（切片片景别仍在中景族内递进）', `特写${closeCnt}/中景族${midFamCnt}`);

  // 已知代价（第39轮登记，工单 §8）：词表未覆盖的行动句只有 1 镜、不演动作。
  // 这是"诚实但静态"——比模板编 8 段无关打斗好，但不是终态。
  const e2 = shotsOf(sb('他冲上前，爆发全力一击。'));
  ok(e2.length === 1 && /他冲上前/.test(e2[0]),
    '词表未覆盖的行动句 → 句子回退 1 镜、desc 忠实（代价已登记）', `${e2.length} 镜`);

  const f = sb('他走过来打招呼。');
  ok(!/攻击|受击|踢腿/.test(f), '「打招呼」不再产打斗编舞（改前是完整攻防）', (f.match(/攻击|受击|踢腿/) || []).join(','));
  ok(/挥手/.test(f), '「打招呼」→ 挥手', '');

  const g = sb('他目击了那一幕。');
  ok(!/攻击|受击|踢腿/.test(g), '「目击」不再被判战斗', '');

  // ★ 注意不能断言"产物里没有『指向』"：对话模板的「A强调」本来就用 point 演，
  //   词面出现「指向」是模板语法，不是误判。要看的是**编舞层**有没有把它当成节拍。
  const an = quiet(() => new CinematicAnalyzer().analyzeStory('他握紧拳头，指节发白。'));
  const beatNames = (an.choreography?.phases || []).map(p => p.name);
  ok(!beatNames.includes('指向'), '「指节」不再被裸「指」提成 指向 节拍（改前编舞就是 指向）', beatNames.join('/'));
}

// ── D. 句子驱动回退（第39轮）：无信号故事不再套六段模板 ──────────
// ★ 第38轮这段断言的是"风景/静立仍 6 镜、首远景、末大远景"。那是当时**锁旧行为**用的，
//   而第39轮正是要改掉它（模板回退 ⇒ desc 与故事 2-gram 重合 0%）。断言随之改为新契约：
//   **镜数 = 句子数**。这是可观察的不变量，不依赖具体景别表。
console.log('\n── D. 句子驱动回退（镜数 = 句子数）──────────');
{
  const sb = (s) => quiet(() => story_to_storyboard(s)).output;
  for (const [tag, story, n] of [
    ['风景 1 句', '黄昏的草原上，风吹过草丛。', 1],
    ['静立 1 句', '两人相对而立，沉默不语。', 1],
    ['氛围 3 句', '夜很黑，风很冷。他站在门口，一动不动。远处有一盏灯。', 3],
    ['独白 2 句', '她咬着嘴唇，不敢抬头。心里想着远方的母亲。', 2],
  ]) {
    const lines = shotsOf(sb(story));
    ok(lines.length === n, `${tag}：镜数 = 句子数（${n}），不再恒 6 镜模板`, `${lines.length} 镜`);
  }
}

// ── E. 可执行：look_at 必须带 target ───────────────────────────
console.log('\n── E. look_at 可执行 ──────────────────────────');
{
  const mk = quiet(() => story_to_macro('他抬眼看向远方。')).output;
  ok(/look_at target=B/.test(mk), '1→3 宏里 look_at 带 target（不写就是看向 undefined）', '');
}

console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail) {
  console.log('失败项：\n  - ' + failures.join('\n  - '));
  process.exit(1);
}
