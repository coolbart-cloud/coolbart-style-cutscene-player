#!/usr/bin/env node
/**
 * P-w18-5-action-matrix.mjs — WP18-5-2 动作匹配仲裁与 80 键处置对照表
 *
 * A. 闭合对照表：ACTION_CHOREO_POLICY 键集 == ACTION_VOCABULARY id 集 == ACTION_LEXICON anchor 集；
 *    原生取景 28 键与 ACTION_FRAMING 严格一致；75 beat 键全部可解析取景；非 beat 5 键(Face/talk/stop/idle/remove)显式处置；
 * B. 负向反例（构词边界）：单字关键词不得跨构词误命中（拿起/敲打/指节/建立/停车场/打扫/打算/反击…）；
 * C. 正向仍命中：站起/指向/点头/挥手/躲开/踹门/奔跑；
 * D. 最长匹配仲裁不变：不同意→shake_head 非 nod；打招呼→wave 非 attack；
 * E. 默认入口 matchActionOccurrences 行为不变（零回归锚：不传 constrained 时旧结果保留）。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612251125';
const imp = (p) => import(pathToFileURL(path.join(ROOT, p)).href + V);

let pass = 0, fail = 0;
const ok = (cond, msg, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (detail ? ' — ' + detail : '')); }
};

const RULES = await imp('js/translation-rules.js');
const { ACTION_FRAMING, ACTION_LEXICON } = await imp('js/shot-lexicon.js').then(async (sl) => {
  const g = await imp('js/cinematic-grammar.js');
  return { ACTION_FRAMING: sl.ACTION_FRAMING, ACTION_LEXICON: g.ACTION_LEXICON };
}).catch(async () => {
  const g = await imp('js/cinematic-grammar.js');
  const sl = await imp('js/shot-lexicon.js');
  return { ACTION_FRAMING: sl.ACTION_FRAMING, ACTION_LEXICON: g.ACTION_LEXICON };
});
const POL = await imp('js/narrative/action-choreo-policy.mjs');
const policy = POL.ACTION_CHOREO_POLICY;

// —— A 闭合对照表 ——
{
  const vocabIds = RULES.ACTION_VOCABULARY.map(a => a.id).sort();
  const policyIds = Object.keys(policy).sort();
  ok(JSON.stringify(vocabIds) === JSON.stringify(policyIds), `A1 处置表 ${policyIds.length} 键 == 动作词表 ${vocabIds.length} 键`, `${vocabIds.length}/${policyIds.length}`);
  const lexAnchors = [...new Set(ACTION_LEXICON.map(x => x.anchor).filter(Boolean))].sort();
  ok(JSON.stringify(lexAnchors) === JSON.stringify(vocabIds), `A2 词典 anchor ${lexAnchors.length} 键 == 词表键集`);
  const unmapped = policyIds.filter(id => policy[id].dispatch === 'unmapped' || policy[id].dispatch === 'unknown');
  ok(unmapped.length === 0, 'A3 无 unmapped/unknown 处置键', unmapped.join(','));
  const nativeMismatch = policyIds.filter(id => policy[id].nativeFraming !== Object.hasOwn(ACTION_FRAMING, id));
  ok(nativeMismatch.length === 0, 'A4 nativeFraming 与 ACTION_FRAMING 严格一致', nativeMismatch.join(','));
  const beatIds = policyIds.filter(id => policy[id].dispatch === 'beat');
  const noFraming = beatIds.filter(id => !POL.resolveActionFraming(id, ACTION_FRAMING));
  ok(beatIds.length === 76 && noFraming.length === 0, `A5 beat 键 ${beatIds.length}/76 全部可解析取景（缺 ${noFraming.join(',') || '无'}）`);
  const nonBeat = policyIds.filter(id => policy[id].dispatch !== 'beat').sort();
  ok(JSON.stringify(nonBeat) === JSON.stringify(['face', 'idle', 'remove', 'stop', 'talk']), 'A6 非 beat 5 键显式处置', nonBeat.join(','));
  ok(POL.resolveActionFraming('draw_sword', ACTION_FRAMING)?.anchor === 'hands' && POL.resolveActionFraming('talk', ACTION_FRAMING) === null,
    'A7 补充取景族可解析（draw_sword→hands），非 beat 动作无取景');
  ok(POL.isCombatBeat('attack') && POL.isCombatBeat('stagger') && !POL.isCombatBeat('wave') && POL.isLocomotionAction('walk') && !POL.isLocomotionAction('sit'),
    'A8 战斗节拍/位移谓词仅由表派生');
  const cf = Object.keys(await import(pathToFileURL(path.join(ROOT, 'js/cinematic-analyzer.js')).href + V).then(m => m));
  ok(cf.length > 0, 'A9 analyzer 模块可加载');
}

const idsOf = (text, opts = { constrained: true }) => RULES.matchActionOccurrences(text, opts).map(h => h.id);

// —— B 负向反例 ——
{
  const negs = [
    ['英雄拿起锤子', 'stand', '起'],
    ['他敲打木桩', 'attack', '打'],
    ['英雄敲打铁门', 'attack', '打'],
    ['他打扫房间', 'attack', '打'],
    ['村民打算离开', 'attack', '打'],
    ['他指节发白', 'point', '指'],
    ['他建立营地', 'stand', '立'],
    ['英雄独立前行', 'stand', '立'],
    ['他走进停车场', 'stop', '停车场'],
    ['他不停摇头', 'stop', '不停'],
    ['道路向前延伸', 'stretch', '延伸'],
    ['他跑道上热身', 'run', '跑道'],
    ['英雄反击敌人', 'dodge', '反击'],
  ];
  const bad = [];
  for (const [text, id, why] of negs) {
    if (idsOf(text).includes(id)) bad.push(`${text}→误中${id}(${why})`);
  }
  ok(bad.length === 0, `B1 ${negs.length} 条负向反例无误命中`, bad.join('；'));
  const dodgeHits = RULES.matchActionOccurrences('英雄反击敌人', { constrained: true, droppedOut: [] });
  ok(!dodgeHits.some(h => h.id === 'dodge' && h.kw === '反击'), 'B2 「反击」不再映射为 dodge');
}

// —— C 正向仍命中 ——
{
  const pos = [
    ['英雄站起来', 'stand'], ['英雄站起身', 'stand'], ['英雄指向钟楼', 'point'], ['村民点头', 'nod'],
    ['英雄挥手', 'wave'], ['英雄踹开木门', 'kick'], ['英雄躲开', 'dodge'], ['英雄奔跑', 'run'],
    ['英雄微笑站立不动', 'idle'],
  ];
  const bad = [];
  for (const [text, id] of pos) if (!idsOf(text).includes(id)) bad.push(`${text} 漏 ${id}`);
  ok(bad.length === 0, `C1 ${pos.length} 条正向仍命中`, bad.join('；'));
}

// —— D 最长匹配仲裁不变 ——
{
  const dis = idsOf('他不同意', {});
  ok(dis.includes('shake_head') && !dis.includes('nod'), 'D1 不同意→shake_head 非 nod', dis.join(','));
  const greet = idsOf('打招呼', {});
  ok(greet.includes('wave') && !greet.includes('attack'), 'D2 打招呼→wave 非 attack', greet.join(','));
  const run = RULES.matchActionOccurrences('英雄奔跑', { constrained: true });
  ok(!run.some(h => h.id === 'run' && h.kw === '奔'), 'D3 奔跑长词胜出，单字「奔」折叠', run.map(h => h.id + ':' + h.kw).join(','));
}

// —— E 默认入口零回归 ——
{
  const legacy = idsOf('英雄拿起锤子', { constrained: false });
  ok(legacy.includes('stand'), 'E1 默认入口仍保留旧「起→stand」行为（constrained 才启用边界）', legacy.join(','));
  const constrained = idsOf('英雄拿起锤子', { constrained: true });
  ok(!constrained.includes('stand'), 'E2 constrained 入口拦截「拿起」', constrained.join(','));
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);