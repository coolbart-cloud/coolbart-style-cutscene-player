/**
 * 判据 · 句子驱动回退（第39轮）
 *
 * 锁的是「零动作故事不再套模板」这件事的**可观察不变量**，不是某个具体景别。
 * 背景数字见 `docs/工单-第39轮-句子回退.md` §1：
 *   改前 7/11 类输入回退 `ACTION_CHOREOGRAPHY` 六段模板，desc 与故事 2-gram 重合 **0%**，
 *   且「房间里很安静。」(6字) 与 33 字长文产物**完全相同**（6 镜 / 30s / 14 条动作）。
 *
 * 分组：
 *   A 回退面：零动作故事必须走句子驱动（不再落模板）
 *   B 内容保真：desc 来自故事原文；长短输入产物必须不同
 *   C 镜数/时长：一句一镜；总时长 = Σ 句时长（不再一律 30s）
 *   D 景别：句子 phase 不吃结构位（建立/收束）
 *   E 零回归：有内容动作走原路径；模板退化为纯标点兜底
 *   F 纯函数：`decidePhaseShot` 的 emotionShot / allowStructural 两参数
 *
 * 运行：node 判据/_probe_sentence_fallback.mjs
 */
import { CinematicAnalyzer, ACTION_CHOREOGRAPHY } from '../js/cinematic-analyzer.js?v=202612292140';
import { decidePhaseShot } from '../js/shot-lexicon.js?v=202612292140';
import { story_to_storyboard } from '../js/converters/local/story_to_storyboard.js?v=202612292140';

let pass = 0, fail = 0;
const failures = [];
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failures.push(detail ? `${name} — ${detail}` : name); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
};
// 分析器/转换器会打印大量排障日志，判据只看断言结果
const quiet = fn => {
  const { log, warn } = console;
  console.log = () => {}; console.warn = () => {};
  try { return fn(); } finally { console.log = log; console.warn = warn; }
};

const analyzer = new CinematicAnalyzer();
const TEMPLATE_SET = new Set(Object.values(ACTION_CHOREOGRAPHY));
const analyze = s => quiet(() => analyzer.analyzeStory(s));
const sb = s => quiet(() => story_to_storyboard(s)).output;
const shotLines = out => String(out || '').split('\n').filter(l => /^镜头/.test(l));
const shotName = line => (String(line).split('|')[0] || '');
// desc 段 = 两个竖线之间的第三段，剥掉「（器械·调度）」括注（那是注入的，不属于故事内容）
const descOf = line => {
  const seg = String(line).split('|');
  return (seg[2] || '').split('→')[0].replace(/（[^）]*）/g, '').trim();
};
const norm = s => String(s || '').replace(/[\s，。！？；、：「」""·（）()]/g, '');
// 2-gram 重合率：产物 desc 的字符对有多少比例出现在故事原文里
const overlap = (story, text) => {
  const g = new Set();
  const ns = norm(story);
  for (let i = 0; i < ns.length - 1; i++) g.add(ns.slice(i, i + 2));
  const nt = norm(text);
  if (nt.length < 2) return 0;
  let hit = 0, tot = 0;
  for (let i = 0; i < nt.length - 1; i++) { tot++; if (g.has(nt.slice(i, i + 2))) hit++; }
  return tot ? hit / tot : 0;
};

// 零动作故事（改前全部回退模板的那批）
const QUIET_STORIES = [
  '他握紧拳头，指节发白。',
  '他皱起眉头，沉默不语。',
  '她咬着嘴唇，不敢抬头。',
  '他垂下眼眸，轻轻叹了口气。',
  '黄昏的草原上，风吹过草丛。',
  '房间里很安静。',
  '夜很黑，风很冷。他站在门口，一动不动。远处有一盏灯。',
];

// ── A. 回退面 ────────────────────────────────────────────────
console.log('\n── A. 零动作故事走句子驱动（不再落模板）────────────');
{
  const bad = [];
  for (const s of QUIET_STORIES) {
    const a = analyze(s);
    if (!a || TEMPLATE_SET.has(a.choreography) || !a.choreography.sentenceDriven) bad.push(s);
  }
  ok(bad.length === 0, `${QUIET_STORIES.length} 个零动作故事全部走句子驱动`, bad.join(' | '));

  // 句子驱动的相位必须带 sentence 标记（下游景别表靠它关结构位）
  const a = analyze('他握紧拳头，指节发白。');
  ok(a.choreography.phases.every(p => p.sentence === true), '句子 phase 全带 sentence 标记', '');
  // actions 必须为空 —— 故事里没有引擎能执行的动作，编一套就是回到老问题
  ok(a.choreography.phases.every(p => Array.isArray(p.actions) && p.actions.length === 0),
    '句子 phase 的 actions 为空（不编造引擎动作）', '');
}

// ── B. 内容保真 ──────────────────────────────────────────────
console.log('\n── B. desc 来自故事原文 ────────────────────────');
{
  const bad = [];
  for (const s of QUIET_STORIES) {
    const descs = shotLines(sb(s)).map(descOf).join('');
    const r = overlap(s, descs);
    if (r < 0.6) bad.push(`${s.slice(0, 10)}… ${(r * 100).toFixed(0)}%`);
  }
  ok(bad.length === 0, 'desc 与故事 2-gram 重合 ≥ 60%（改前恒 0%）', bad.join(' | '));

  // 长短输入的产物必须不同（改前 6 字与 33 字完全相同）
  const short = sb('房间里很安静。');
  const long = sb('黄昏的草原上，风吹过草丛。少年独自站在山坡上，望着远方的城墙。他想起了三年前的那个约定。');
  ok(short !== long, '6 字与 33 字输入的 1→2 产物不同（改前逐字节相同）', '');
  ok(shotLines(long).length === 3, '33 字三句 → 3 镜', `${shotLines(long).length} 镜`);

  // 台词归字幕，不进画面描述（★ 只看 desc 段：整篇产物里「字幕：你好」是**正确**的归属）
  const dgDesc = descOf(shotLines(sb('他低声说道：「你好。」'))[0] || '');
  ok(!/你好/.test(dgDesc) && /他低声说道/.test(dgDesc), '台词从 desc 剥离（画面是"他在说话"，台词归字幕）', dgDesc);
  const pureDg = shotLines(sb('「你好。」'));
  ok(pureDg.length === 1 && /你好/.test(pureDg[0]), '纯台词句仍产 1 镜（不因剥离而消失）', `${pureDg.length} 镜`);

  // 行结构不被原句里的分隔符切碎
  const risky = shotLines(sb('A|B 对峙，气氛紧张 → 城门。'));
  ok(risky.length === 1 && (risky[0].match(/\|/g) || []).length === 2,
    '原句含 `|` `→` 时行结构仍是 2 个竖线（不被切碎）', `竖线 ${(risky[0] || '').match(/\|/g)?.length}`);
}

// ── C. 镜数 / 时长 ──────────────────────────────────────────
console.log('\n── C. 一句一镜、时长随时长走 ──────────────────');
{
  for (const [tag, s, n] of [
    ['1 句', '他握紧拳头，指节发白。', 1],
    ['2 句', '她咬着嘴唇，不敢抬头。心里想着远方的母亲。', 2],
    ['3 句', '夜很黑，风很冷。他站在门口，一动不动。远处有一盏灯。', 3],
    ['4 句', '广场上人群涌动。叫卖声此起彼伏。孩子们追逐嬉戏。老人坐在台阶上晒太阳。', 4],
  ]) {
    const lines = shotLines(sb(s));
    ok(lines.length === n, `${tag} → ${n} 镜`, `${lines.length} 镜`);
  }
  // 总时长 = Σ 句时长，不再一律 30s
  const a1 = analyze('房间里很安静。');
  const a4 = analyze('广场上人群涌动。叫卖声此起彼伏。孩子们追逐嬉戏。老人坐在台阶上晒太阳。');
  ok(a1.totalDuration < 30 && a4.totalDuration > a1.totalDuration,
    '总时长随句子数增长、不再恒 30s', `${a1.totalDuration}s → ${a4.totalDuration}s`);
  // 时间轴连续无重叠
  const times = shotLines(sb('夜很黑，风很冷。他站在门口，一动不动。远处有一盏灯。'))
    .map(l => l.match(/\(([\d.]+)-([\d.]+)s\)/)).filter(Boolean);
  const gapped = times.some((m, i) => i > 0 && Math.abs(parseFloat(m[1]) - parseFloat(times[i - 1][2])) > 0.05);
  ok(times.length === 3 && !gapped, '句子镜时间轴首尾相接（无缝隙/无重叠）', '');

  // ★ desc 必须**逐句一一对应**，不能重复。
  //   反例（实测踩到）：四句群像故事里第 4 镜 desc 与第 3 镜完全相同——
  //   根因是渲染层按时间查找 activePhase，而 `3.2+3.2+3.2 = 9.600000000000001` 的浮点误差
  //   让前一 phase 的上界吞掉了下一镜的起点。只断言镜数发现不了这类错位。
  const four = '广场上人群涌动。叫卖声此起彼伏。孩子们追逐嬉戏。老人坐在台阶上晒太阳。';
  const fourDescs = shotLines(sb(four)).map(descOf);
  const fourSents = four.split('。').filter(Boolean);
  const dup = fourDescs.length !== new Set(fourDescs).size;
  // R7-C 审计改判：第四句「老人坐在台阶上晒太阳」现由事件流识别为 sit occurrence，
  //   desc 是其动作标签「坐下」而非原句（每句仍一一对应、仍 4 个互不重复的 desc，浮点错位回归断言不失效）。
  const aligned = fourDescs.every((d, i) => norm(d) === norm(i === 3 ? '坐下' : fourSents[i]));
  ok(!dup && aligned, 'desc 逐句一一对应、互不重复（浮点错位回归）',
    `dup=${dup} descs=${JSON.stringify(fourDescs)}`);
}

// ── D. 景别不吃结构位 ──────────────────────────────────────
console.log('\n── D. 句子 phase 关闭结构位 ────────────────────');
{
  // 单句故事：n=1 本来就不该出建立/收束；改前被"首镜=建立"独占，恒 4s 远景
  const one = shotLines(sb('他握紧拳头，指节发白。')).map(shotName);
  ok(!one.some(n => /大远景|远景/.test(n)), '单句故事不出远景/大远景（改前恒远景）', one.join('/'));
  // 多句故事：末句不被拉成大远景
  const three = shotLines(sb('夜很黑，风很冷。他站在门口，一动不动。远处有一盏灯。')).map(shotName);
  ok(!/大远景/.test(three[three.length - 1] || ''), '末句不被收束成大远景', three.join('/'));
  // 情绪节拍仍在起作用：CLIMAX 句子给特写族（句子语义不因关结构位而丢失）
  const climax = shotLines(sb('他冲上前，爆发全力一击。')).map(shotName);
  ok(/特写/.test(climax[0] || ''), 'CLIMAX 句子仍给特写族（情绪景别生效）', climax.join('/'));
}

// ── E. 零回归：有内容动作走原路径 ────────────────────────────
console.log('\n── E. 有动作的故事不受影响 ────────────────────');
{
  for (const s of [
    '两人走近，互相点头致意。',
    '英雄向村民挥手打招呼。',
    '他深深鞠躬，向老师致谢。',
    '英雄突然发起攻击，守卫闪避并反击。',
  ]) {
    const a = analyze(s);
    ok(a.choreography && !a.choreography.sentenceDriven && !TEMPLATE_SET.has(a.choreography),
      `「${s.slice(0, 10)}…」仍走内容驱动（非句子/非模板）`, (a.choreography?.phases || []).map(p => p.name).join('/'));
  }
  // 模板退化为纯标点兜底：无句子可切时才用（这是最后一道防线，不是常态）
  const tpl = analyze('。');
  ok(tpl && TEMPLATE_SET.has(tpl.choreography), '纯标点文本才回退模板（兜底仍可用）', '');
}

// ── F. decidePhaseShot 纯函数 ───────────────────────────────
console.log('\n── F. decidePhaseShot 两参数 ──────────────────');
{
  // emotionShot：动作缺席时的对象线索
  const e1 = decidePhaseShot({ emotionShot: 'CLOSE_UP', emotionMove: 'DOLLY_IN', phaseCount: 1 });
  ok(e1.shotType === 'CLOSE_UP' && e1.move === 'DOLLY_IN' && e1.layer === 'emotion_framing',
    'emotionShot 生效（layer=emotion_framing）', JSON.stringify(e1));
  // 非法景别当没有，不得默认成中景
  const e2 = decidePhaseShot({ emotionShot: 'NOT_A_SHOT', phaseCount: 1 });
  ok(e2.shotType === 'OVER_SHOULDER' && e2.layer === 'default',
    '非法 emotionShot 被忽略、落到默认层（不默认成中景）', JSON.stringify(e2));
  // 动作优先于情绪景别
  const e3 = decidePhaseShot({ actionType: 'attack', emotionShot: 'CLOSE_UP', phaseCount: 1 });
  ok(e3.shotType === 'MEDIUM' && e3.layer === 'action', '动作压情绪景别（动作是对象、情绪是强度）', JSON.stringify(e3));
  // allowStructural=false 关掉建立/收束
  const s1 = decidePhaseShot({ isFirst: true, phaseCount: 3, allowStructural: true });
  const s2 = decidePhaseShot({ isFirst: true, phaseCount: 3, allowStructural: false });
  ok(s1.layer === 'structure_establish' && s2.layer !== 'structure_establish',
    'allowStructural 控制建立镜头', `${s1.layer} / ${s2.layer}`);
  const c1 = decidePhaseShot({ isLast: true, phaseCount: 3, allowStructural: true });
  const c2 = decidePhaseShot({ isLast: true, phaseCount: 3, allowStructural: false });
  ok(c1.layer === 'structure_closing' && c2.layer !== 'structure_closing',
    'allowStructural 控制收束镜头', `${c1.layer} / ${c2.layer}`);
  // 默认 true：不传该参数时行为与第38轮完全一致
  const d = decidePhaseShot({ isFirst: true, phaseCount: 3 });
  ok(d.layer === 'structure_establish', 'allowStructural 默认 true（既有调用零改动）', JSON.stringify(d));
}

console.log(`\n合计 ${pass + fail}：绿 ${pass} / 红 ${fail}`);
if (fail) {
  console.log('失败项：\n  - ' + failures.join('\n  - '));
  process.exit(1);
}
