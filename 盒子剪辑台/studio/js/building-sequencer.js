/**
 * building-sequencer.js — 顺序构建管线调度器（Stage 骨架）
 *
 * 项目混合架构：
 *   - Box-Split Grammars（building-grammar.js）做空间规划：确定房间在哪里；
 *   - 本模块做结构填充：按真实建筑工序，分 7 个顺序阶段逐步把建筑建出来。
 *
 * 工序顺序（关键设计：阶段 2 建完整实心墙，阶段 5 才清除方块开门窗，
 * 不是建墙时留洞）：
 *   1. buildFoundation  地基      seq-foundation.js
 *   2. buildWalls       外墙      seq-walls.js
 *   3. buildFloors      楼板      seq-floors.js
 *   4. buildRoof        屋顶      seq-roof.js
 *   5. buildOpenings    门窗洞口  seq-openings.js
 *   6. buildInteriors   室内结构  seq-interiors.js
 *   7. buildDetails     细部装饰  seq-details.js
 *
 * 纯函数风格，ESM 模块，零项目依赖（仅串联本目录 7 个阶段模块）。
 * 方块格式统一为 {x, y, z, type}，type 为字符串（如 'stone'/'planks'）。
 */

import { buildFoundation } from './seq-foundation.js?v=202612292140';
import { normalizeTerrain } from './terrain-query.js';
import { buildWalls } from './seq-walls.js?v=202612292140';
import { buildFloors, buildFloorsTower } from './seq-floors.js?v=202612292140'; // [H4] 追加 buildFloorsTower
import { buildRoof } from './seq-roof.js?v=202612292140';
import { buildOpenings } from './seq-openings.js?v=202612292140';
import { buildInteriors } from './seq-interiors.js?v=202612292140';
import { buildDetails } from './seq-details.js?v=202612292140';
import { grammarToSpatialPlan as grammarToSpatialPlanStd } from './spatial-plan.js?v=202612292140';
// === V2.1 扩展房间标签（只做加法：追加 import） ===
import { grammarToSpatialPlanV2 as grammarToSpatialPlanExpanded } from './spatial-plan.js?v=202612292140';
// === V2 阶段函数（只做加法：追加 import，不修改上方任何现有 import） ===
import { buildRoofV2 } from './seq-roof.js?v=202612292140';
import { buildOpeningsV2 } from './seq-openings.js?v=202612292140'; // @deprecated 悬空import，未使用
import { buildOpeningsV2_1 } from './seq-openings.js?v=202612292140'; // V2.1 贴墙匹配窗户（追加） // @deprecated 悬空import，未使用
import { buildOpeningsV2_2 } from './seq-openings.js?v=202612292140'; // V2.2 二楼外门（追加）
import { buildDetailsV2 } from './seq-details.js?v=202612292140'; // @deprecated 悬空import，未使用
import { buildDetailsV2_1 } from './seq-details.js?v=202612292140'; // V2.1 楼板避让照明（追加） // @deprecated 悬空import，未使用
import { buildDetailsV2_2 } from './seq-details.js?v=202612292140'; // V2.2 门窗避让照明+室外火把（追加）
import { buildDetailsV3 } from './seq-details.js?v=202612292140'; // V3 比例锚定细部装饰（追加）
// === P4 非方形原语适配层（只做加法：追加 import，不修改上方任何现有 import） ===
import { extractShapeFeatures, applyShapeFeatures } from './shape-primitives-sequencer.js?v=202612292140';
// === V3 比例锚定管线（只做加法：追加 import，不修改上方任何现有 import） ===
import { computeScale } from './scale-anchor.js?v=202612292140';
import { buildWallsV3 } from './seq-walls.js?v=202612292140';
import { buildFloorsV3 } from './seq-floors.js?v=202612292140';
import { buildOpeningsV3 } from './seq-openings.js?v=202612292140';

/* ================ 随机数生成器（自包含副本，不 import building-grammar） ================ */

/**
 * mulberry32 — 可复现伪随机数生成器。
 * 与 building-grammar.js 中实现一致，此处自包含一份，避免跨模块耦合。
 * @param {number} seed 整数种子
 * @returns {function(): number} 返回 [0,1) 的函数
 */
function mulberry32(seed) {
  let a = (seed | 0) || 1;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ================ 阶段注册表 ================ */

/** 7 个阶段：名称 + 函数引用，按建筑工序顺序排列 */
const STAGES = [
  { name: 'foundation', fn: buildFoundation },
  { name: 'walls', fn: buildWalls },
  { name: 'floors', fn: buildFloors },
  { name: 'roof', fn: buildRoof },
  { name: 'openings', fn: buildOpenings },
  { name: 'interiors', fn: buildInteriors },
  { name: 'details', fn: buildDetails },
];

/* ================ 终端 → 房间分类 ================ */

/** 结构终端（不是房间）：sequencer 会自己重建结构，不提取为 rooms */
const STRUCTURAL_TERMINALS = new Set([
  'wall', 'floor', 'roof', 'fill', 'air', 'door', 'window', 'stairs',
  'ceiling', 'pillar', 'foundation', 'slab', 'void', 'exterior', 'shell',
  'ground', 'footing', 'beam', 'column', 'porch', 'step',
]);

/**
 * classifyTerminalAsRoom — 判断一个 grammar 终端是否代表一个房间，
 * 若是则返回房间类型字符串，否则返回 null。
 *
 * 规则：terminal 名命中结构终端表 → 不是房间；
 * 否则在 terminal 名 + box.label 中按关键词推断房间类型。
 *
 * @param {string} terminalName grammar 终端名（如 'living'、'wall'）
 * @param {string} [boxLabel] 盒子文法标签（兜底参考）
 * @returns {string|null}
 */
function classifyTerminalAsRoom(terminalName, boxLabel) {
  const t = String(terminalName || '').toLowerCase();
  if (STRUCTURAL_TERMINALS.has(t)) return null;

  const combined = `${t} ${String(boxLabel || '').toLowerCase()}`;
  if (/living/.test(combined)) return 'living';
  if (/bedroom|bed/.test(combined)) return 'bedroom';
  if (/kitchen/.test(combined)) return 'kitchen';
  if (/bath|toilet|wash/.test(combined)) return 'bathroom';
  if (/dining/.test(combined)) return 'dining';
  if (/study|office/.test(combined)) return 'study';
  if (/room|chamber|wing/.test(combined)) return 'room';
  return null;
}

/* ================ grammar 输出 → spatialPlan 转换 ================ */

/**
 * grammarOutputToSpatialPlan — 把 Box-Split Grammars 的 generate() 输出
 * 转换为顺序构建管线所需的 spatialPlan 格式。
 *
 * @deprecated 过期：被 grammarOutputToSpatialPlanV2_1 替代（V2.1 支持扩展房间标签，
 *             castle/tower/church/modern 均可提取房间）。仅作参考，将于未来版本移除。
 *
 * rooms 只从【房间类终端】提取；wall/floor/roof 等结构终端被丢弃
 * （结构由 sequencer 的 7 阶段自行重建）。
 * boundary 从 params 的尺寸字段计算（与 server-grammar.mjs 中
 * createBox(0,0,0,width,height,depth,type) 对应）。
 *
 * @param {{terminals?: Array<{box:{origin:{x:number,y:number,z:number},
 *        size:{dx:number,dy:number,dz:number}, label?:string}, terminal:string}>}} gen
 *        grammar 引擎 generate() 的返回对象（只用 terminals）
 * @param {object} params mapIntentToParams 的参数，含 { ruleFile, width, height, depth, seed }
 * @returns {{rooms: Array<{x:number,y:number,z:number,dx:number,dy:number,dz:number,
 *          type:string,label:string}>, boundary:{width:number,height:number,depth:number},
 *          buildingType:string, seed:number}}
 */
export function grammarOutputToSpatialPlan(gen, params) {
  const p = params || {};

  const boundary = {
    width: p.width != null ? p.width : 10,
    height: p.height != null ? p.height : 10,
    depth: p.depth != null ? p.depth : 10,
  };

  const rooms = [];
  for (const t of (gen && gen.terminals) || []) {
    const roomType = classifyTerminalAsRoom(t.terminal, t.box && t.box.label);
    if (!roomType) continue;
    const box = t.box;
    rooms.push({
      x: box.origin.x,
      y: box.origin.y,
      z: box.origin.z,
      dx: box.size.dx,
      dy: box.size.dy,
      dz: box.size.dz,
      type: roomType,
      label: t.terminal,
    });
  }

  return {
    rooms,
    boundary,
    buildingType: p.ruleFile || p.buildingType || 'house',
    seed: p.seed != null ? p.seed : 0,
  };
}

/* ================ 主入口 ================ */

/**
 * buildWithSequencer — 按顺序执行 7 阶段构建管线（V1）。
 *
 * @deprecated 过期：被 buildWithSequencerV2 替代（V2 使用空心屋顶/连通开口/按房间照明/
 *             结构契约过滤石柱）。仅作参考，将于未来版本移除。
 *
 * @param {object} spatialPlan 空间规划结果：
 *   { rooms: [{x,y,z,dx,dy,dz,type,label}],
 *     boundary: { width, height, depth },
 *     buildingType: string, seed: number }
 * @param {object} [options]
 * @param {number} [options.maxStage=7] 只执行前 N 阶段（调试用，1-7）
 * @param {boolean} [options.verbose=false] 输出每阶段统计
 * @returns {{blocks: Array<{x:number,y:number,z:number,type:string}>,
 *          context: object,
 *          stageStats: Array<{stage:number,name:string,blockCount:number}>}}
 */
export function buildWithSequencer(spatialPlan, options) {
  const opts = options || {};
  const wanted = opts.maxStage != null ? Math.max(1, Math.min(opts.maxStage, STAGES.length)) : STAGES.length;

  // 初始上下文
  let context = {
    rooms: spatialPlan.rooms || [],
    boundary: spatialPlan.boundary,
    buildingType: spatialPlan.buildingType || 'house',
    seed: spatialPlan.seed != null ? spatialPlan.seed : 0,
    rng: mulberry32(spatialPlan.seed != null ? spatialPlan.seed : 0),
  };

  let blocks = [];
  const stageStats = [];

  for (let i = 0; i < wanted; i++) {
    const stage = STAGES[i];
    const result = stage.fn(blocks, context);
    blocks = result.blocks;
    context = result.context;

    stageStats.push({
      stage: i + 1,
      name: stage.name,
      blockCount: blocks.length,
    });

    if (opts.verbose) {
      console.log(`  [stage ${i + 1} ${stage.name}] blocks=${blocks.length}`);
    }
  }

  return { blocks, context, stageStats };
}

export default { buildWithSequencer, grammarOutputToSpatialPlan };

/* ================ V2：从 trace 提取房间（追加，不修改上方任何函数） ================ */

/**
 * grammarOutputToSpatialPlanV2 — 标准化空间规划转换（V2）。
 *
 * @deprecated 过期：被 grammarOutputToSpatialPlanV2_1 替代（V2.1 扩展房间标签集合，
 *             支持 castle/tower/church/modern）。仅作参考，将于未来版本移除。
 *
 * 与原 grammarOutputToSpatialPlan 的区别：
 *   - 原版只遍历 gen.terminals，而 room 是非终结符（被展开为 floor/air），
 *     导致 rooms 恒为空数组；
 *   - V2 委托给 spatial-plan.js，从 gen.trace 中提取 label==='room' 的条目。
 *
 * 返回值同时包含：
 *   - 兼容字段：rooms / boundary / buildingType / seed（供 buildWithSequencer 使用）；
 *   - 标准结构字段：building / walls / stairs。
 *
 * rooms 元素同时携带旧字段（dx/dy/dz/label）与新字段（width/height/depth/id/floor/adjacency），
 * 以保证下游 7 阶段（读取 dx/dy/dz）不破坏。
 *
 * @param {object} gen - grammar 引擎 generate() 返回值
 * @param {object} params - { ruleFile|buildingType, width, height, depth, seed }
 * @returns {object} 空间规划
 */
export function grammarOutputToSpatialPlanV2(gen, params) {
  const p = params || {};
  const buildingType = p.ruleFile || p.buildingType || 'house';

  // 调用标准空间规划模块（从 trace 提取 room）
  const std = grammarToSpatialPlanStd(gen, buildingType, p);

  // 兼容旧格式：把 width/height/depth 映射回 dx/dy/dz，并保留 label
  const compatRooms = std.rooms.map((r) => ({
    ...r,
    dx: r.width,
    dy: r.height,
    dz: r.depth,
    label: r.type,
  }));

  return {
    // 标准结构
    building: std.building,
    rooms: compatRooms,
    walls: std.walls,
    stairs: std.stairs,
    // 兼容旧字段
    boundary: {
      width: p.width != null ? p.width : 10,
      height: p.height != null ? p.height : 10,
      depth: p.depth != null ? p.depth : 10,
    },
    buildingType,
    seed: p.seed != null ? p.seed : 0,
  };
}

/* ================ V2.1：扩展房间标签的空间规划转换（追加，不修改上方任何函数） ================ */

/**
 * grammarOutputToSpatialPlanV2_1 — 扩展房间标签识别的空间规划转换（V2.1）。
 *
 * 与 grammarOutputToSpatialPlanV2 的区别：
 *   - V2 调用 grammarToSpatialPlan（只提取 label='room'），
 *     导致 castle/tower/church/modern 房间数=0；
 *   - V2.1 调用 grammarToSpatialPlanV2（扩展 ROOM_LABELS 集合 +
 *     filterContainedBoxes 去嵌套 + normalizeRoomLabel 标准化类型），
 *     支持全部5种建筑类型的房间提取。
 *
 * 返回格式与 grammarOutputToSpatialPlanV2 完全一致，可直接替换使用。
 *
 * @param {object} gen - grammar 引擎 generate() 返回值
 * @param {object} params - { ruleFile|buildingType, width, height, depth, seed }
 * @returns {object} 空间规划（含 rooms/boundary/buildingType/seed/building/walls/stairs）
 * @deprecated 过期：被 grammarOutputToSpatialPlanV3 替代（V3比例锚定管线，透传 doorHeight）。仅作兼容保留，将于未来版本移除。
 */
export function grammarOutputToSpatialPlanV2_1(gen, params) {
  const p = params || {};
  const buildingType = p.ruleFile || p.buildingType || 'house';

  // 调用扩展房间标签的标准空间规划模块
  const std = grammarToSpatialPlanExpanded(gen, buildingType, p);

  // 兼容旧格式：把 width/height/depth 映射回 dx/dy/dz
  const compatRooms = std.rooms.map((r) => ({
    ...r,
    dx: r.width,
    dy: r.height,
    dz: r.dz,
    label: r.label || r.type,
  }));

  return {
    building: std.building,
    rooms: compatRooms,
    walls: std.walls,
    stairs: std.stairs,
    boundary: {
      width: p.width != null ? p.width : 10,
      height: p.height != null ? p.height : 10,
      depth: p.depth != null ? p.depth : 10,
    },
    buildingType,
    seed: p.seed != null ? p.seed : 0,
  };
}

/* ================ V3：透传 doorHeight 的空间规划转换（追加，不修改上方任何函数） ================ */

/**
 * grammarOutputToSpatialPlanV3 — 在 V2.1 基础上透传 doorHeight 到返回值。
 *
 * 与 grammarOutputToSpatialPlanV2_1 的区别：
 *   - 调用 V2_1 获取基础 spatialPlan；
 *   - 若 params 中含 doorHeight，挂载到 result.doorHeight；
 *   - 若 params 中无 doorHeight，不挂载该字段（buildWithSequencerV3 会用默认 8）。
 *
 * 返回格式与 V2_1 完全一致，额外可能多一个 doorHeight 字段。
 *
 * @param {object} gen - grammar 引擎 generate() 返回值
 * @param {object} params - { ruleFile|buildingType, width, height, depth, seed, doorHeight? }
 * @returns {object} 空间规划（含 rooms/boundary/buildingType/seed/building/walls/stairs，可选 doorHeight）
 */
export function grammarOutputToSpatialPlanV3(gen, params) {
  const result = grammarOutputToSpatialPlanV2_1(gen, params);
  const p = params || {};
  if (p.doorHeight != null) {
    result.doorHeight = p.doorHeight;
  }
  return result;
}

/* ================ V2：串联全部 V2 阶段的顺序构建管线（追加，不修改上方任何函数） ================ */

/**
 * V2 阶段注册表：与 STAGES 顺序一致，但 roof/openings/details 三阶段替换为 V2 实现。
 *   foundation / walls / floors / interiors 沿用原阶段函数（不变）。
 */
const STAGES_V2 = [
  { name: 'foundation', fn: buildFoundation },
  { name: 'walls', fn: buildWalls },
  { name: 'floors', fn: buildFloors },
  { name: 'roof', fn: buildRoofV2 },        // 空心屋顶
  { name: 'openings', fn: buildOpeningsV2_2 }, // 房间连通图开口（V2.2 二楼外门）
  { name: 'interiors', fn: buildInteriors },
  { name: 'details', fn: buildDetailsV2_2 },   // 按房间照明（V2.2 门窗避让+室外火把）
];

/* ================ V3：比例锚定管线（追加，不修改上方任何函数） ================ */

/**
 * V3 阶段注册表：与 STAGES_V2 顺序一致，walls/floors/openings 三阶段替换为 V3 版本。
 *   foundation / roof / interiors / details 沿用 V2 版本（它们从 context.walls/context.floors
 *   读取尺寸，会自动适配 V3 输出的新尺寸）。
 *
 * V3 与 V2 的核心区别：
 *   - 入口处调用 computeScale({ doorHeight }, boundary.height) 推导全部比例参数；
 *   - 把 scale 挂载到 context.scale；
 *   - 将 boundary.height 调整为 scale.adjustedHeight（用户输入高度可能不足以容纳比例锚定层高）；
 *   - walls/floors/openings 三个 V3 阶段全部从 context.scale 读取竖向尺寸。
 */
const STAGES_V3 = [
  { name: 'foundation', fn: buildFoundation },
  { name: 'walls', fn: buildWallsV3 },
  { name: 'floors', fn: buildFloorsV3 },
  { name: 'roof', fn: buildRoofV2 },
  { name: 'openings', fn: buildOpeningsV3 },
  { name: 'interiors', fn: buildInteriors },
  { name: 'details', fn: buildDetailsV3 },
];

/**
 * getStageFn — 按建筑类型动态选择某阶段的执行函数（[H4] 追加，只做加法）。
 *
 * 背景（复盘 P1）：STAGES_V2 是为普通房屋设计的固定 7 阶段管线。
 * tower 的 grammar（tower_body → tower_floor ×3）生成了竖向 3 层结构，
 * 但通用 buildFloors 只铺 y=0/y=4 两层楼板，导致 tower 与 modern 几何雷同、
 * 无竖向分层。
 *
 * 本函数不修改 STAGES_V2 数组本身（那会影响所有类型），而是在 buildWithSequencerV2
 * 的循环里按 context.buildingType 选用：
 *   - tower 的 floors 阶段 → buildFloorsTower（按 rooms 的多层 Y 坐标铺每层楼板）；
 *   - 其他阶段 / 其他类型 → 沿用 STAGES_V2 原函数。
 *
 * @param {string} stageName - 阶段名（foundation/walls/floors/...）
 * @param {string} buildingType - 建筑类型
 * @returns {Function} 该阶段应执行的函数
 */
function getStageFn(stageName, buildingType) {
  const isTower = String(buildingType || '').toLowerCase() === 'tower';
  if (stageName === 'floors' && isTower) {
    return buildFloorsTower;
  }
  const stage = STAGES_V2.find((s) => s.name === stageName);
  return stage ? stage.fn : buildFloors;
}

/**
 * buildWithSequencerV2 — 按顺序执行 V2 阶段构建管线。
 *
 * 与 buildWithSequencer 结构完全相同，唯一区别是使用 STAGES_V2
 * （roof/openings/details 替换为 V2 版本）。返回格式一致：
 * { blocks, context, stageStats }。
 *
 * @param {object} spatialPlan 空间规划（建议由 grammarOutputToSpatialPlanV2 产出，
 *        含 rooms/boundary/buildingType/seed，可选 building/walls/stairs）
 * @param {object} [options] 同 buildWithSequencer（maxStage/verbose）
 * @returns {{blocks: Array<{x:number,y:number,z:number,type:string}>,
 *          context: object,
 *          stageStats: Array<{stage:number,name:string,blockCount:number}>}}
 */
export function buildWithSequencerV2(spatialPlan, options) {
  const opts = options || {};
  const wanted = opts.maxStage != null
    ? Math.max(1, Math.min(opts.maxStage, STAGES_V2.length))
    : STAGES_V2.length;

  // 初始上下文（与 buildWithSequencer 一致；V2 spatialPlan 多出的 building/walls/stairs 一并带入）
  let context = {
    rooms: spatialPlan.rooms || [],
    boundary: spatialPlan.boundary,
    buildingType: spatialPlan.buildingType || 'house',
    seed: spatialPlan.seed != null ? spatialPlan.seed : 0,
    rng: mulberry32(spatialPlan.seed != null ? spatialPlan.seed : 0),
    building: spatialPlan.building,
    walls: spatialPlan.walls,
    stairs: spatialPlan.stairs,
  };

  let blocks = [];
  const stageStats = [];

  for (let i = 0; i < wanted; i++) {
    const stage = STAGES_V2[i];
    // [H4] 按建筑类型动态选择阶段函数：tower 的 floors 用 buildFloorsTower
    const stageFn = getStageFn(stage.name, context.buildingType);
    const result = stageFn(blocks, context);
    blocks = result.blocks;
    context = result.context;

    stageStats.push({
      stage: i + 1,
      name: stage.name,
      blockCount: blocks.length,
    });

    if (opts.verbose) {
      console.log(`  [V2 stage ${i + 1} ${stage.name}] blocks=${blocks.length}`);
    }
  }

  // === P4 第8阶段 shape_features（只做加法：追加在 details 之后，不修改上方 7 阶段循环） ===
  // 仅在完整跑完 7 阶段（wanted === STAGES_V2.length）时执行；
  // 调试用 maxStage 截断（wanted < 7）时跳过，保持既有调试语义不变。
  if (wanted === STAGES_V2.length) {
    const features = extractShapeFeatures(spatialPlan);
    if (features.length > 0) {
      const before = blocks.length;
      blocks = applyShapeFeatures(blocks, context, features);
      stageStats.push({
        stage: STAGES_V2.length + 1,
        name: 'shape_features',
        blockCount: blocks.length,
      });
      if (opts.verbose) {
        console.log(`  [V2 stage ${STAGES_V2.length + 1} shape_features] features=${features.length} +${blocks.length - before} blocks=${blocks.length}`);
      }
    }
  }

  return { blocks, context, stageStats };
}

/* ================ V3：比例锚定管线主入口（追加，不修改上方任何函数） ================ */

/**
 * buildWithSequencerV3 — 按顺序执行 V3 比例锚定构建管线。
 *
 * 与 buildWithSequencerV2 结构一致，关键区别：
 *   1. 入口处调用 computeScale({ doorHeight }, boundary.height) 推导全部比例参数；
 *   2. 将 context.boundary.height 调整为 scale.adjustedHeight（用户输入高度可能不足）；
 *   3. 把 scale 挂载到 context.scale；
 *   4. walls/floors/openings 三阶段使用 V3 实现（从 context.scale 读取竖向尺寸）；
 *   5. shape_features 第8阶段与 V2 完全一致。
 *
 * tower 类型：buildFloorsV3 统一用 scale.floorLevels 处理所有建筑类型，不需要
 * getStageFn 的特殊分支。
 *
 * @param {object} spatialPlan 空间规划，需含 boundary: { width, height, depth }、
 *        rooms: []、buildingType、seed；可选 doorHeight（门高锚点，默认 8）
 * @param {object} [options] 同 buildWithSequencerV2（maxStage/verbose）
 * @returns {{blocks: Array, context: object, stageStats: Array}}
 */
export function buildWithSequencerV3(spatialPlan, options) {
  const opts = options || {};
  const wanted = opts.maxStage != null
    ? Math.max(1, Math.min(opts.maxStage, STAGES_V3.length))
    : STAGES_V3.length;

  // ---- 1. 比例锚定：以门高为基准推导全部尺寸 ----
  const doorHeight = spatialPlan.doorHeight || (options && options.doorHeight) || 8;
  const scale = computeScale({ doorHeight }, spatialPlan.boundary.height);

  // ---- 2. 初始上下文（与 V2 一致；把 boundary.height 调整为 scale.adjustedHeight） ----
  // 规划一致性：grammar 按原始高度分出的上层房间，在 V3 比例锚定后若实际楼层数不足容纳该层，
  // 属于不会落成楼板/墙体的“幻觉房间”。若不剔除会参与 openings/interiors/details 与校验，
  // 导致按错误 y 开洞、家具/灯光错层或校验重复。这里按实际 totalFloors 过滤上下文房间。
  const rawRooms = Array.isArray(spatialPlan.rooms) ? spatialPlan.rooms : [];
  const rooms = rawRooms.filter((r) => {
    if (!r) return false;
    if (!Number.isInteger(r.floor)) return true;
    return r.floor >= 0 && r.floor < scale.totalFloors;
  });
  let context = {
    rooms,
    _roomFilter: { raw: rawRooms.length, kept: rooms.length, droppedGhost: rawRooms.length - rooms.length },
    boundary: {
      ...spatialPlan.boundary,
      height: scale.adjustedHeight, // 用户输入高度可能不足以容纳比例锚定后的层高
    },
    buildingType: spatialPlan.buildingType || 'house',
    seed: spatialPlan.seed != null ? spatialPlan.seed : 0,
    rng: mulberry32(spatialPlan.seed != null ? spatialPlan.seed : 0),
    building: spatialPlan.building,
    walls: spatialPlan.walls,
    stairs: spatialPlan.stairs,
    scale, // ---- 3. 挂载比例参数 ----
    // [WO-03B] 意图映射层的风格材质覆盖与风格卡（此前只回显未接入生成；现在供各阶段消费，缺省时阶段走原逻辑）
    materialOverrides: (opts.materialOverrides && typeof opts.materialOverrides === 'object') ? opts.materialOverrides : null,
    styleCard: opts.styleCard || null,
    // [WO-02] 可选地形查询（spatialPlan.terrain 或 options.terrain）；缺省 null，地基保持平地行为
    terrainQuery: normalizeTerrain(opts.terrain || spatialPlan.terrain),
  };

  let blocks = [];
  const stageStats = [];

  // ---- 4. 执行 STAGES_V3 ----
  for (let i = 0; i < wanted; i++) {
    const stage = STAGES_V3[i];
    const result = stage.fn(blocks, context);
    blocks = result.blocks;
    context = result.context;

    stageStats.push({
      stage: i + 1,
      name: stage.name,
      blockCount: blocks.length,
    });

    if (opts.verbose) {
      console.log(`  [V3 stage ${i + 1} ${stage.name}] blocks=${blocks.length}`);
    }
  }

  // ---- 5. 第8阶段 shape_features（与 V2 完全一致：完整跑完7阶段后才执行） ----
  if (wanted === STAGES_V3.length) {
    const features = extractShapeFeatures(spatialPlan);
    if (features.length > 0) {
      const before = blocks.length;
      blocks = applyShapeFeatures(blocks, context, features);
      stageStats.push({
        stage: STAGES_V3.length + 1,
        name: 'shape_features',
        blockCount: blocks.length,
      });
      if (opts.verbose) {
        console.log(`  [V3 stage ${STAGES_V3.length + 1} shape_features] features=${features.length} +${blocks.length - before} blocks=${blocks.length}`);
      }
    }
  }

  return { blocks, context, stageStats };
}

/* ================ P4 非方形原语接入点分析结论（追加，不修改上方任何函数） ================
 *
 * 接入点选择：第8阶段 shape_features，追加在 details（第7阶段）之后。
 *
 * 理由：
 *   1. 不侵入现有 7 阶段管线：foundation/walls/floors/roof/openings/interiors/details
 *      各自有严格工序语义（先建实心墙后开洞、先结构后装饰），插入非方形原语会破坏
 *      既有阶段间的方块依赖与去重假设；追加在末尾对既有阶段零影响。
 *   2. 原语多为装饰/功能外挂件（圆塔顶部 cylinder、入口 arch、室内 spiral_stairs、
 *      地面 circle/polygon 图案），语义上属于"主体建成后附加"，与 details 同属后置层。
 *   3. 类型桥接集中在 shape-primitives-sequencer.js（算法外置），sequencer 只做
 *      extractShapeFeatures → applyShapeFeatures 两次调用，符合"只做加法/算法外置"约束。
 *
 * 数据挂载字段：spatialPlan.shapeFeatures（首选直接数组）或 rooms[].type 以
 *   'shape_' 前缀标记（如 'shape_circle'）。不修改现有 room 格式。
 * ================ */
