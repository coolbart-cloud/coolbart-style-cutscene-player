#!/usr/bin/env node
/**
 * P-77-dialogue — 对话景别层序与说话者归属（第77轮）
 *
 * 守什么。守「对话场景必须出过肩」这一层。
 *
 *   病灶：`decidePhaseShot` 的层序里，唯一产出 `OVER_SHOULDER` 的是第 8 层（默认层）。
 *   句子 phase 的 `emotionShot` 被 `_buildSentencePhase` 默认写成 'MEDIUM'
 *   （cinematic-analyzer.js:762），层 5 恒命中 ⇒ 层 6/7/8 全是死代码。
 *   实测：8 句对话故事，改前过肩 0 个。
 *
 *   修法：在层 3 与层 4 之间插入对话层（层 3.5）。段落级判定，命中人名的句数 >= 2
 *   即视为对话段。位移（walk/run）与战斗（FIGHT_BEATS）不许被过肩压掉。
 *
 * 断言分层。
 *   A 正向：对话段出过肩、交替、首末镜降级、归属只在 A/B 两值。
 *   B 反向锚：同一份文本，去掉对话性（换纯动作文本）过肩必须归零。
 *   C 负向控制：纯动作、单镜对话、位移段都不许出过肩。
 *   D 台词判定的纯函数单测：五种写法逐条。
 *   E 零回归：`decidePhaseShot` 不传 dialogue 时行为不变。
 *
 * sideEffect: none。纯 Node 离线，不启服务、不写文件。
 */
import {
  CinematicAnalyzer, _buildSpeakerMap, _dialogueOfPhase,
} from '../js/cinematic-analyzer.js?v=202612292140';
import { decidePhaseShot } from '../js/shot-lexicon.js?v=202612292140';

const results = [];
const assert = (name, ok, detail = '') => results.push({ name, ok, detail });

// —— 输入样本 ——
const DIALOGUE_STORY = '昏暗的餐厅里，两个杀手面对面坐在餐桌旁。'
  + '文森特咬了一口汉堡，抬手比划着谈论欧洲旅行。'
  + '朱尔斯点点头，抬手打断他，说起昨晚做的梦。'
  + '文森特挑了挑眉，不以为然地耸耸肩。'
  + '朱尔斯压低声音，左右扫了两眼，凑近说起可怕的细节。'
  + '两人对视一眼，同时点头，起身离开。';

const ACTION_STORY = '两名剑客对视。两人拔剑冲出。甲挥剑劈砍。乙侧身闪避。'
  + '甲追击踢腿。乙还击上勾拳。两人僵持。';

const WALK_STORY = '文森特沿长廊向前。朱尔斯跟在后面。两人转过拐角。文森特停下脚步。';

function planOf(story) {
  const a = new CinematicAnalyzer();
  const an = a.analyzeStory(story);
  return (an && an.cameraPlan) || [];
}
const otsOf = (plan) => plan.filter(c => c && c.shotType === 'OVER_SHOULDER');

// ══ A组：对话段正向 ══
{
  const plan = planOf(DIALOGUE_STORY);
  const ots = otsOf(plan);

  assert('A1 对话段过肩数 >= 4', ots.length >= 4, `实测 ${ots.length} / 总镜 ${plan.length}`);
  assert('A2 首镜为 WIDE（建立镜，不参与过肩）',
    plan[0] && plan[0].shotType === 'WIDE', plan[0] && plan[0].shotType);
  assert('A3 末镜为 MEDIUM_WIDE（收束镜，不参与过肩）',
    plan[plan.length - 1] && plan[plan.length - 1].shotType === 'MEDIUM_WIDE',
    plan[plan.length - 1] && plan[plan.length - 1].shotType);

  // 相邻两个过肩不许同向。不相邻的不算（中间隔着反应镜是正常剪法）。
  const dirOf = (t) => (String(t || '').includes('B') ? 'B' : 'A');
  let adjacentSame = null;
  for (let i = 1; i < plan.length; i++) {
    if (plan[i].shotType !== 'OVER_SHOULDER' || plan[i - 1].shotType !== 'OVER_SHOULDER') continue;
    if (dirOf(plan[i].type) === dirOf(plan[i - 1].type)) {
      adjacentSame = `${plan[i - 1].time}s(${plan[i - 1].type}) → ${plan[i].time}s(${plan[i].type})`;
      break;
    }
  }
  assert('A4 相邻两个过肩不同向', adjacentSame === null, adjacentSame || '无相邻同向');

  const badType = ots.filter(c => !['A', 'B'].includes(String(c.type)));
  assert('A5 过肩归属只取 A 或 B（不出现 reverse_B）', badType.length === 0,
    badType.map(c => String(c.type)).join(',') || 'ok');

  assert('A6 过肩无重复目标（至少出现两个不同归属）',
    new Set(ots.map(c => dirOf(c.type))).size >= 2,
    ots.map(c => dirOf(c.type)).join(','));
}

// ══ B组：反向锚（证明「对话性」是原因，不是别的因素） ══
{
  const dlgPlan = planOf(DIALOGUE_STORY);
  const actPlan = planOf(ACTION_STORY);
  assert('B1 对话段有过肩，纯动作段过肩为 0（同引擎同参数，只换文本）',
    otsOf(dlgPlan).length > 0 && otsOf(actPlan).length === 0,
    `对话=${otsOf(dlgPlan).length} 动作=${otsOf(actPlan).length}`);

  const empty = _dialogueOfPhase({ sourceText: '文森特说道：你好。' }, {});
  assert('B2 人名映射为空时对话层不生效（返回 null）', empty === null, JSON.stringify(empty));
}

// ══ C组：负向控制 ══
{
  assert('C1 纯动作故事过肩为 0', otsOf(planOf(ACTION_STORY)).length === 0,
    String(otsOf(planOf(ACTION_STORY)).length));

  const single = decidePhaseShot({
    actionType: null, intensity: 0.5, isFirst: true, isLast: true, phaseCount: 1,
    contentShot: null, emotionShot: 'MEDIUM', emotionMove: null, allowStructural: true,
    dialogue: { scene: true, target: 'A' },
  });
  assert('C2 单镜对话（phaseCount=1）不出过肩',
    single.shotType !== 'OVER_SHOULDER', single.shotType);

  const disp = decidePhaseShot({
    actionType: 'walk', intensity: 0.5, isFirst: false, isLast: false, phaseCount: 3,
    contentShot: null, emotionShot: 'MEDIUM', emotionMove: null, allowStructural: true,
    dialogue: { scene: true, target: 'A' },
  });
  assert('C3 位移节拍（walk）不被过肩压掉', disp.shotType !== 'OVER_SHOULDER', disp.shotType);

  const fight = decidePhaseShot({
    actionType: 'attack', intensity: 0.5, isFirst: false, isLast: false, phaseCount: 3,
    contentShot: null, emotionShot: 'MEDIUM', emotionMove: null, allowStructural: true,
    dialogue: { scene: true, target: 'A' },
  });
  assert('C4 战斗节拍（attack）不被过肩压掉', fight.shotType !== 'OVER_SHOULDER', fight.shotType);

  assert('C5 位移故事（walk/run）过肩为 0', otsOf(planOf(WALK_STORY)).length === 0,
    String(otsOf(planOf(WALK_STORY)).length));
}

// ══ D组：台词判定纯函数 ══
{
  const map = { 文森特: 'A', 朱尔斯: 'B' };
  const d1 = _dialogueOfPhase({ sourceText: '文森特说：好。' }, map);
  assert('D1 句首归属「文森特说：」→ A',
    d1 && d1.role === 'speaker' && d1.who === 'A', JSON.stringify(d1));

  const d2 = _dialogueOfPhase({ sourceText: '文森特抬手比划着说：好。' }, map);
  assert('D2 句中归属「文森特抬手比划着说：」→ A',
    d2 && d2.role === 'speaker' && d2.who === 'A', JSON.stringify(d2));

  const d3 = _dialogueOfPhase({ sourceText: '「好。」' }, map);
  assert('D3 引号连排无归属 → listener 且 known=false',
    d3 && d3.role === 'listener' && d3.known === false, JSON.stringify(d3));

  const d4 = _dialogueOfPhase({ sourceText: '朱尔斯点点头，说起昨晚的梦。' }, map);
  assert('D4 句中归属「朱尔斯…说起」→ B',
    d4 && d4.role === 'speaker' && d4.who === 'B', JSON.stringify(d4));

  const d5 = _dialogueOfPhase({ sourceText: '雨下得很大。' }, map);
  assert('D5 纯叙述句 → null（不误判为对话）', d5 === null, JSON.stringify(d5));

  const d6 = _dialogueOfPhase({ sourceText: '插入镜不参与对话', insert: true }, map);
  assert('D6 插入镜（insert=true）不进对话层', d6 === null, JSON.stringify(d6));

  const m1 = _buildSpeakerMap(DIALOGUE_STORY);
  assert('D7 人名映射取到两人，且首现早者记 A',
    m1['文森特'] === 'A' && m1['朱尔斯'] === 'B', JSON.stringify(m1));

  const m2 = _buildSpeakerMap('雨下得很大。窗外的树叶被吹落。街灯摇晃。');
  assert('D8 无人名文本映射为空对象', Object.keys(m2).length === 0, JSON.stringify(m2));
}

// ══ E组：零回归（不传 dialogue 时行为不变） ══
{
  const noDlg = decidePhaseShot({
    actionType: 'nod', intensity: 0.5, isFirst: false, isLast: false, phaseCount: 3,
    contentShot: null, emotionShot: 'MEDIUM', emotionMove: null, allowStructural: true,
    dialogue: null,
  });
  assert('E1 不传 dialogue：nod 仍走动作语义层（MEDIUM_CLOSE_UP）',
    noDlg.shotType === 'MEDIUM_CLOSE_UP' && noDlg.layer === 'action',
    `${noDlg.shotType} / ${noDlg.layer}`);

  const plain = decidePhaseShot({
    actionType: null, intensity: 0.5, isFirst: false, isLast: false, phaseCount: 3,
    contentShot: null, emotionShot: 'MEDIUM', emotionMove: null, allowStructural: true,
    dialogue: null,
  });
  assert('E2 不传 dialogue：无动作句仍落情绪景别层（MEDIUM）',
    plain.shotType === 'MEDIUM' && plain.layer === 'emotion_framing',
    `${plain.shotType} / ${plain.layer}`);

  const noDiff = planOf(ACTION_STORY).filter(c => c.shotType === 'OVER_SHOULDER').length === 0;
  assert('E3 纯动作段不含任何过肩（非对话路径零污染）', noDiff, '');
}

let pass = 0, fail = 0;
for (const r of results) {
  console.log((r.ok ? '✓' : '✗') + ' ' + r.name + (r.detail ? '  [' + r.detail + ']' : ''));
  r.ok ? pass++ : fail++;
}
console.log(`\nP-77-dialogue: 通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
