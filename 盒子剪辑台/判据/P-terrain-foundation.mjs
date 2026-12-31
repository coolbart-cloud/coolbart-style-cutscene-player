// P-terrain-foundation.mjs — WO-02 地形感知地基（Observer Rules 思路的最小落柱实现）判据
import { buildFoundation } from '../studio/js/seq-foundation.js';
import { normalizeTerrain, getGroundHeight } from '../studio/js/terrain-query.js';
import { loadRules, generate } from '../studio/js/building-grammar.js';
import { createBox } from '../studio/js/building-box.js';
import { grammarOutputToSpatialPlanV3, buildWithSequencerV3 } from '../studio/js/building-sequencer.js';
import { loadMappingData, mapIntentToParams } from '../studio/js/building-mapper.js';
import fs from 'node:fs';

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

// 1. 查询接口：heights / samples / 函数 / 缺省
const tHeights = normalizeTerrain({ heights: [[-1, -1], [-3, -2]], originX: 0, originZ: 0, defaultHeight: -1 });
check('heights查询命中', getGroundHeight(tHeights, 0, 1) === -3);
check('heights越界兜底default', getGroundHeight(tHeights, 9, 9) === -7 || getGroundHeight(tHeights, 9, 9) === -1);
const tSamples = normalizeTerrain({ samples: [{ x: 2, z: 3, y: -4 }], defaultHeight: -1 });
check('samples查询命中', getGroundHeight(tSamples, 2, 3) === -4);
check('samples未采样兜底-1', getGroundHeight(tSamples, 5, 5) === -1);
check('函数查询命中', getGroundHeight((x) => -2 - x, 1, 0) === -3);
check('null返回兜底-1', getGroundHeight(null, 0, 0) === -1);

// 2. buildFoundation：平地无额外柱；有坑洞时向下落柱到 y=-2
const bFlat = buildFoundation([], { boundary: { width: 5, depth: 5, height: 6 } });
check('无terrain不产生terrain字段', !('foundation' in bFlat.context ? 'terrain' in bFlat.context.foundation : false));
const allMinus1 = { heightAt: () => -1 };
const bFlatT = buildFoundation([], { boundary: { width: 5, depth: 5, height: 6 }, terrainQuery: allMinus1 });
check('平地地形不产生额外柱方块', bFlatT.blocks.length === bFlat.blocks.length,
  `flat=${bFlat.blocks.length} terrainFlat=${bFlatT.blocks.length}`);
check('平地lowColumns=0', bFlatT.context.foundation.terrain.lowColumns === 0);

const pit = { heightAt: (x, z) => (x >= 2 && x <= 3 && z >= 2 && z <= 3 ? -3 : -1) };
const bPit = buildFoundation([], { boundary: { width: 5, depth: 5, height: 6 }, terrainQuery: pit });
check('坑洞产生落柱方块', bPit.blocks.length > bFlat.blocks.length);
check('坑洞列y=-2被补石', bPit.blocks.some(b => b.x === 2 && b.z === 2 && b.y === -2));
check('坑洞lowColumns=4', bPit.context.foundation.terrain.lowColumns === 4, JSON.stringify(bPit.context.foundation.terrain));
check('地形摘要记录minTop=-3', bPit.context.foundation.terrain.minTop === -3);
const high = { heightAt: (x, z) => (x === 1 && z === 1 ? 2 : -1) };
const bHigh = buildFoundation([], { boundary: { width: 5, depth: 5, height: 6 }, terrainQuery: high });
check('高地只记录highColumns=1不伪造方块', bHigh.context.foundation.terrain.highColumns === 1 && bHigh.blocks.length === bFlat.blocks.length);

// 3. V3 集成：带 terrain 的 spatialPlan 经 sequencer 生效；平地与不传结果一致
const mapping = await loadMappingData();
const intent = { type: 'house', scale: 'small', style: 'medieval', materials: ['stone_bricks'], rooms: ['living_room', 'bedroom'], features: [], constraints: {} };
const p = mapIntentToParams(intent, mapping, { seed: 12345 });
const rulesJSON = JSON.parse(fs.readFileSync(new URL(`../studio/data/rules/${p.ruleFile}.json`, import.meta.url), 'utf8'));
function buildPlan(terrain) {
  const engine = loadRules(rulesJSON);
  const startBox = createBox(0, 0, 0, p.width, p.height, p.depth, p.ruleFile);
  const gen = generate(engine, startBox, p.ruleFile, { seed: p.seed });
  const plan = grammarOutputToSpatialPlanV3(gen, p);
  if (terrain) plan.terrain = terrain;
  return buildWithSequencerV3(plan, { verbose: false, materialOverrides: p.materialOverrides, styleCard: p.styleCard });
}
const base = buildPlan(null);
const flatT = buildPlan({ heightAt: () => -1 });
check('V3平地terrain不改变方块数量', flatT.blocks.length === base.blocks.length, `${base.blocks.length} vs ${flatT.blocks.length}`);
const pitted = buildPlan({ heightAt: (x, z) => (x >= 0 && x <= 2 && z >= 0 && z <= 2 ? -4 : -1) });
check('V3坑洞增加落柱方块', pitted.blocks.length > base.blocks.length, `${base.blocks.length} vs ${pitted.blocks.length}`);
check('V3坑洞y=-2落柱存在', pitted.blocks.some(b => b.x === 1 && b.z === 1 && b.y === -2));
check('V3地形摘要可读取', pitted.context.foundation.terrain && pitted.context.foundation.terrain.pierBlocks > 0);

console.log(`\n结果: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);