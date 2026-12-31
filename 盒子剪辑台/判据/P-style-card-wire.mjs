// P-style-card-wire.mjs — WO-03B 风格卡与材质覆盖实际接入生成判据
import { loadRules, generate } from '../studio/js/building-grammar.js';
import { createBox } from '../studio/js/building-box.js';
import { grammarOutputToSpatialPlanV3, buildWithSequencerV3 } from '../studio/js/building-sequencer.js';
import { loadMappingData, mapIntentToParams } from '../studio/js/building-mapper.js';
import fs from 'node:fs';

const ROOT = new URL('../studio/data/rules/', import.meta.url);
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

const mapping = await loadMappingData();
const intent = { type: 'house', scale: 'small', style: 'medieval', materials: ['stone_bricks', 'glass'], rooms: ['living_room', 'bedroom'], features: [], constraints: {} };
const p = mapIntentToParams(intent, mapping, { seed: 12345 });
check('medieval风格卡存在', p.styleCard && p.styleCard.roof === 'gable', JSON.stringify(p.styleCard));
check('未知风格兜底default卡', mapIntentToParams({ ...intent, style: 'no_such_style' }, mapping, { seed: 1 }).styleCard?.roof === 'gable');
check('materialOverrides含wall', p.materialOverrides.wall === 'stone_bricks', JSON.stringify(p.materialOverrides));

const rulesJSON = JSON.parse(fs.readFileSync(new URL(`${p.ruleFile}.json`, ROOT), 'utf8'));
function run(overrides, styleCard) {
  const engine = loadRules(rulesJSON);
  const startBox = createBox(0, 0, 0, p.width, p.height, p.depth, p.ruleFile);
  const gen = generate(engine, startBox, p.ruleFile, { seed: p.seed });
  const plan = grammarOutputToSpatialPlanV3(gen, p);
  return buildWithSequencerV3(plan, { verbose: false, materialOverrides: overrides, styleCard });
}
const baseline = run(null, null);
const styled = run(p.materialOverrides, p.styleCard);
check('无覆盖时外墙默认planks', baseline.blocks.some(b => b.type === 'planks'));
check('有medieval覆盖时外墙出现stone_bricks', styled.blocks.some(b => b.type === 'stone_bricks'));
check('有medieval覆盖时外墙planks计数下降', styled.blocks.filter(b => b.type === 'planks').length < baseline.blocks.filter(b => b.type === 'planks').length,
  `styled=${styled.blocks.filter(b => b.type === 'planks').length} base=${baseline.blocks.filter(b => b.type === 'planks').length}`);
check('地基基座被覆盖为cobblestone', styled.blocks.some(b => b.type === 'cobblestone'));
check('context携带styleCard', styled.context.styleCard && styled.context.styleCard.pitch === 'steep');

console.log(`\n结果: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);