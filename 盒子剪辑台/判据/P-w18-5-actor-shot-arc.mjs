/**
 * P-w18-5-actor-shot-arc.mjs
 * WP18-5：句子级施事归属、字幕 speaker 对齐、共享景别弧线策略与本地景别分支。
 * 样本覆盖对白争论、单人动手、追逐位移、环境氛围四类，不用单一车站样本调参。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const u = (p) => pathToFileURL(path.join(ROOT, p)).href;

let passed = 0;
let failed = 0;
function ok(label, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const { matchActionOccurrences } = await import(u('js/translation-rules.js'));
const {
  attributeActionOccurrences,
  alignSubtitleSpeakers,
} = await import(u('js/narrative/actor-attribution.mjs'));
const {
  validateShotScaleArc,
  suggestShotScales,
  SHOT_ARC_GUIDANCE,
} = await import(u('js/converters/shot-arc-policy.mjs'));
const { decidePhaseShot } = await import(u('js/shot-lexicon.js'));
const { buildShotPrompt, continuityCheck } = await import(u('js/converters/storyboard-ir-pipeline.js'));

const aliases = { A: ['英雄'], B: ['村民'] };
function attributedActions(text) {
  return attributeActionOccurrences(text, matchActionOccurrences(text), { roleAliases: aliases });
}
function actorsFor(text, actionId) {
  return attributedActions(text).filter((o) => o.id === actionId).map((o) => o.actor);
}

// ① 双人对白/争论：明确主语不能按奇偶轮转。
{
  const text = '村民抬手指向钟楼。英雄点头，随后摇头。';
  const pointActors = actorsFor(text, 'point');
  const nodActors = actorsFor(text, 'nod');
  const shakeActors = actorsFor(text, 'shake_head');
  ok('WP18-5/1 村民指向归 B，不被轮转成 A', pointActors.length > 0 && pointActors.every((a) => a === 'B'), JSON.stringify(pointActors));
  ok('WP18-5/2 英雄点头/摇头归 A', nodActors.every((a) => a === 'A') && shakeActors.every((a) => a === 'A'),
    JSON.stringify({ nodActors, shakeActors }));

  const subs = alignSubtitleSpeakers('英雄：你迟到了。\n村民：钟楼那边出了点事。', { roleAliases: aliases });
  ok('WP18-5/3 字幕 speaker 与角色名映射为 A/B', subs.length === 2 && subs[0].speaker === 'A' && subs[1].speaker === 'B', JSON.stringify(subs));
}

// ② 单人动手/修理：所有可识别动作不能被凭空分给 B。
{
  const text = '英雄拧紧螺丝，拿起锤子敲打，然后坐下检查零件。';
  const hits = attributedActions(text);
  const known = hits.filter((h) => h.actor);
  ok('WP18-5/4 单人段落已识别动作均归 A 或未知，绝不轮转 B',
    known.length > 0 && known.every((h) => h.actor === 'A'), JSON.stringify(hits.map((h) => [h.id, h.actor])));
}

// ③ 行进/追逐：位移按各自分句主语归属，显式动作优先于景别弧线。
{
  const text = '英雄沿街道奔跑。村民在后面追赶。';
  const hits = attributedActions(text);
  const actors = hits.map((h) => h.actor);
  ok('WP18-5/5 追逐段动作保留 A/B 主语归属，不出现未知奇偶分配',
    hits.length > 0 && actors.every((a) => a === 'A' || a === 'B') && new Set(actors).size >= 1,
    JSON.stringify(hits.map((h) => [h.id, h.actor])));

  const fight = decidePhaseShot({
    actionType: 'kick', intensity: 1.1, isFirst: false, isLast: false, phaseCount: 6,
    phaseText: '英雄一脚踢开木门。',
  });
  ok('WP18-5/6 战斗动作仍由 ACTION_FRAMING 优先，不被景别弧线改成大远景',
    fight.shotType === 'MEDIUM' && String(fight.layer).startsWith('action'), JSON.stringify(fight));
}

// ④ 环境氛围：原文没有挥手/告别证据时，匹配层不得产生这些动作。
{
  const text = '正午的旧车站空无一人，风卷起尘土，远处钟声回荡。';
  const ids = matchActionOccurrences(text).map((o) => o.id);
  ok('WP18-5/7 环境样本不产生挥手/行走等幻觉动作命中',
    !ids.includes('wave') && !ids.includes('walk'), JSON.stringify(ids));
}

// 景别策略：合法词表、建立/收束建议与软诊断。
const cameraKb = JSON.parse(fs.readFileSync(path.join(ROOT, 'js/prompt-kb/camera.json'), 'utf8'));
const validKeys = new Set(Object.keys(cameraKb.shotTypes || {}));
{
  const establish = suggestShotScales({ functionTag: 'establish' });
  const closure = suggestShotScales({ text: '英雄走向远方，身影消失在暮色里。', isLast: true });
  ok('WP18-5/8 建立/收束候选全部是 camera.json 合法键',
    [...establish.candidates, ...closure.candidates].every((k) => validKeys.has(k)),
    JSON.stringify({ establish, closure }));

  const arc = validateShotScaleArc({
    shots: [
      { shotType: 'closeup', note: '手部细节' },
      { shotType: 'closeup', note: '眼神' },
      { shotType: 'closeup', note: '皱眉' },
      { shotType: 'closeup', note: '沉默' },
      { shotType: 'closeup', note: '英雄远去消失' },
    ],
  });
  const codes = arc.warnings.map((w) => w.code);
  ok('WP18-5/9 弧线软诊断报告缺建立/缺收束/单调近景，但不抛硬错误',
    arc.ok === true
    && codes.includes('missing-opening-establish')
    && codes.includes('missing-closure-return')
    && codes.includes('monotone-framing-run'),
    JSON.stringify(codes));

  const ir = {
    shots: [{ at: 0, beatIndex: 0 }, { at: 2, beatIndex: 1 }],
    beats: [{ emotion: '起' }, { emotion: '承' }],
    actions: [],
    characters: [],
  };
  ok('WP18-5/10 景别诊断不进入 continuityCheck 硬错误',
    continuityCheck(ir).length === 0, JSON.stringify(continuityCheck(ir)));
}

// 本地 decidePhaseShot 接线：句子 phase 的明确环境建立/收束可命中。
{
  const opening = decidePhaseShot({
    phaseCount: 6, isFirst: true, allowStructural: false,
    phaseText: '正午，旧车站广场在阳光下铺开。',
  });
  ok('WP18-5/11 首句环境建立即使 allowStructural=false 也给 WIDE',
    opening.shotType === 'WIDE' && opening.layer === 'narrative_establish', JSON.stringify(opening));

  const closing = decidePhaseShot({
    phaseCount: 6, isLast: true, allowStructural: false,
    phaseText: '列车驶向远方，车站渐渐消失在夜色里。',
  });
  ok('WP18-5/12 末句收束在情绪默认前给 EXTREME_WIDE/DOLLY_OUT',
    closing.shotType === 'EXTREME_WIDE' && closing.move === 'DOLLY_OUT'
    && closing.layer === 'narrative_closing', JSON.stringify(closing));

  const dialogue = decidePhaseShot({
    phaseCount: 6, isFirst: false, isLast: false, allowStructural: false,
    dialogue: { scene: true, target: 'B' },
    phaseText: '“我不同意。”英雄看着村民。',
  });
  ok('WP18-5/13 对白中段保留过肩结构，不被纯特写策略切碎',
    dialogue.shotType === 'OVER_SHOULDER' && dialogue.layer === 'dialogue', JSON.stringify(dialogue));
}

// API prompt 共享同一份策略文本。
{
  const prompt = buildShotPrompt('测试故事', [{ emotion: '平静', intensity: 0.4 }]);
  ok('WP18-5/14 storyboard-ir shot prompt 注入景别组织原则',
    prompt.includes('景别组织') && prompt.includes(SHOT_ARC_GUIDANCE.slice(0, 24)),
    'shot arc guidance missing');
}

console.log(`PASS P-w18-5-actor-shot-arc: ${passed}/${passed + failed}`);
if (failed) process.exit(1);
