#!/usr/bin/env node
/**
 * P-walkability-sim.mjs — 体素模拟玩家可通行性判据（Mason 风格）
 *
 * 覆盖：
 *  A. 静态旧 BFS 会“凭空升层”的竖井：真实玩家不能爬空气柱，上层房间必须判不可达；
 *  B. 无楼梯但上层有楼板/房间 → 不可达；
 *  C. 真实逐级楼梯 + 上层楼梯跑上方留空 → 可达；若上层楼板封住楼梯顶段 → 不可达；
 *  D. V3 主链路集成：validator programme 透传实际楼层房间/门开口，跳过 grammar 幻觉楼层/墙缝微房间；
 *     5 类型生成后模拟玩家可从门走到各层房间，二层楼板不封顶楼梯跑。
 */
import { simulateWalkability } from '../studio/js/walkability-sim.js';
import { checkConnectivity, validateAndFix } from '../studio/js/building-validator.js';
import { buildValidatorProgramme, annotateLayerSemantics } from '../studio/js/structural-semantics.js';
import { annotateDesignIntent } from '../studio/js/structure-contract.js';
import { adaptForValidator } from '../studio/js/sequencer-adapter.js';
import { loadRules, generate } from '../studio/js/building-grammar.js';
import { createBox } from '../studio/js/building-box.js';
import { grammarOutputToSpatialPlanV3, buildWithSequencerV3 } from '../studio/js/building-sequencer.js';
import { loadMappingData, mapIntentToParams } from '../studio/js/building-mapper.js';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
function ok(cond, name, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

const STONE = 3, PLANKS = 31, DOOR = 12, OAK_STAIRS = 77;

function makeTwoFloorBase() {
  const blocks = [];
  for (let x = 0; x <= 6; x++) for (let z = 0; z <= 6; z++) blocks.push({ x, y: 0, z, type: PLANKS });
  // 四周墙 y=1..7，门在 (2,1..2,0)
  for (let y = 1; y <= 7; y++) {
    for (let x = 0; x <= 6; x++) {
      if (!(x === 2 && (y === 1 || y === 2))) blocks.push({ x, y, z: 0, type: STONE });
      blocks.push({ x, y, z: 6, type: STONE });
    }
    for (let z = 1; z <= 5; z++) {
      blocks.push({ x: 0, y, z, type: STONE });
      blocks.push({ x: 6, y, z, type: STONE });
    }
  }
  blocks.push({ x: 2, y: 1, z: 0, type: DOOR });
  return blocks;
}
const has = (blocks, x, y, z) => blocks.find(b => b.x === x && b.y === y && b.z === z);
const removeAt = (blocks, x, y, z) => blocks.filter(b => !(b.x === x && b.y === y && b.z === z));
const programmeTwoFloor = [
  { y_base: 0, height: 4, rooms: [{ name: '下层', x: 1, z: 1, w: 5, d: 5 }], openings: [] },
  { y_base: 4, height: 4, rooms: [{ name: '上层', x: 1, z: 1, w: 5, d: 5 }], openings: [] },
];

// A. 竖井：上层楼板有 1x1 洞口，但没有楼梯，真实玩家不能从空气柱升上去
{
  let blocks = makeTwoFloorBase();
  for (let x = 1; x <= 5; x++) for (let z = 1; z <= 5; z++) {
    if (x === 2 && z === 2) continue; // 竖井洞口
    blocks.push({ x, y: 4, z, type: PLANKS });
  }
  const sim = simulateWalkability(blocks, { floors: programmeTwoFloor });
  ok(!sim.ok && sim.unreachableFloors.includes(4), '竖井无楼梯：上层判不可达（旧BFS会凭空升层）',
    `ok=${sim.ok} unreachFloors=${JSON.stringify(sim.unreachableFloors)}`);
  ok(sim.unreachableRooms.some(r => r.name === '上层'), '竖井无楼梯：上层房间判不可达');
}

// B. 修正楼梯与上层楼板：楼梯跑上方留空 + 顶层台阶可上到上层落脚平台 → 可达
function buildStairsCase(blockTopSlab) {
  let blocks = makeTwoFloorBase();
  for (let x = 1; x <= 5; x++) for (let z = 1; z <= 5; z++) {
    // 上层楼板：x=1..2,z=1..4 为楼梯跑与楼梯井，留空；其余铺楼板（z=5 作上层落脚平台）
    if (x <= 2 && z <= 4) continue;
    blocks.push({ x, y: 4, z, type: PLANKS });
  }
  // 楼梯：沿 z 逐级上升，z=1..4 对应 y=0..3
  for (let k = 0; k < 4; k++) for (let x = 1; x <= 2; x++) blocks.push({ x, y: k, z: 1 + k, type: OAK_STAIRS });
  if (blockTopSlab) {
    // 模拟修复前缺陷：上层楼板盖在楼梯跑顶段上方
    blocks.push({ x: 1, y: 4, z: 4, type: PLANKS });
    blocks.push({ x: 2, y: 4, z: 4, type: PLANKS });
  }
  return blocks;
}
{
  const good = buildStairsCase(false);
  const simGood = simulateWalkability(good, { floors: programmeTwoFloor });
  ok(simGood.ok && simGood.reachableLevels.includes(5), '逐级楼梯+楼板留空：模拟玩家可上到上层',
    `ok=${simGood.ok} reachY=${JSON.stringify(simGood.reachableLevels)}`);
  const bad = buildStairsCase(true);
  const simBad = simulateWalkability(bad, { floors: programmeTwoFloor });
  ok(!simBad.ok && !simBad.reachableLevels.includes(5), '上层楼板封住楼梯顶段：上层判不可达（可捕获旧bug）',
    `ok=${simBad.ok} reachY=${JSON.stringify(simBad.reachableLevels)}`);
}

// C. checkConnectivity 已切换到模拟玩家（不再用 dy=±1 空气柱扩散）
{
  let blocks = makeTwoFloorBase();
  for (let x = 1; x <= 5; x++) for (let z = 1; z <= 5; z++) {
    if (x === 2 && z === 2) continue;
    blocks.push({ x, y: 4, z, type: PLANKS });
  }
  const conn = checkConnectivity(blocks, { floors: programmeTwoFloor });
  ok(conn.all_rooms_reachable === false, 'checkConnectivity 使用模拟行走并拒绝竖井假连通');
  ok(conn.walkability && Array.isArray(conn.walkability.reachableLevels), 'connectivity 返回 walkability 摘要');
}

// D. V3 主链路集成：5 类型 × medium/large
{
  const ROOT = fileURLToPath(new URL('../studio/data/rules/', import.meta.url));
  const mapping = await loadMappingData();
  for (const type of ['house', 'castle', 'tower', 'church', 'modern']) {
    for (const scale of ['medium', 'large']) {
      const intent = { type, scale, style: 'medieval', materials: ['stone_bricks', 'oak_planks', 'glass'], rooms: ['bedroom', 'living_room', 'kitchen'], features: [], constraints: {} };
      const p = mapIntentToParams(intent, mapping, { seed: 12345 });
      const rulesJSON = JSON.parse(fs.readFileSync(`${ROOT}/${p.ruleFile}.json`, 'utf8'));
      const gen = generate(loadRules(rulesJSON), createBox(0, 0, 0, p.width, p.height, p.depth, p.ruleFile), p.ruleFile, { seed: p.seed });
      const plan = grammarOutputToSpatialPlanV3(gen, p);
      const seq = buildWithSequencerV3(plan, { verbose: false });
      const annotated = annotateLayerSemantics(annotateDesignIntent(seq.blocks, seq.context), seq.context);
      const blocks = adaptForValidator(annotated);
      const vp = buildValidatorProgramme(seq.context);
      const val = validateAndFix(blocks, vp);
      const conn = val.report.connectivity;
      const okCase = conn.all_rooms_reachable === true && vp.floors.length === (seq.context.floors?.levels?.length || 1);
      ok(okCase, `V3 ${type} ${scale}：模拟玩家可达`, `levels=${vp.floors.length} rooms=${vp.floors.reduce((s, f) => s + (f.rooms?.length || 0), 0)} reachY=${JSON.stringify(conn.walkability?.reachableLevels || [])} issue=${conn.issue?.message || ''}`);
      if (type === 'house' && scale === 'medium') {
        ok(seq.context._roomFilter?.droppedGhost === 4 && vp.floors.length === 1, 'medium 房屋：V3 按实际1层剔除4个grammar二层幻觉房间，不压回一层', `droppedGhost=${seq.context._roomFilter?.droppedGhost} keptRooms=${seq.context.rooms?.length}`);
      }
      if (type === 'house' && scale === 'large') {
        const upperRooms = vp.floors[1]?.rooms?.length || 0;
        const reachUpper = conn.walkability?.reachableLevels?.includes(12);
        ok(vp.floors.length === 2 && upperRooms > 0 && reachUpper, 'large 房屋：二层真实房间被校验且模拟玩家可走到', `upperRooms=${upperRooms} reachUpper=${reachUpper}`);
      }
      if (scale === 'large') {
        const upperY = vp.floors[1]?.y_base;
        const reachUpper = conn.walkability?.reachableLevels?.includes(upperY + 1);
        ok(reachUpper === true, `${type} large：楼梯顶段未被上层楼板封顶`, `upperStandY=${upperY + 1}`);
      }
    }
  }
}

console.log(`\n结果：${pass} PASS / ${fail} FAIL`);
process.exit(fail > 0 ? 1 : 0);