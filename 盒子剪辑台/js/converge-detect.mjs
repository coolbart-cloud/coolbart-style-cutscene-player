// js/converge-detect.mjs
// 自动汇流候选检测（纯 ES Module，零 DOM / 零 CutPlayer 实例依赖）
// 浏览器与 CLI/Node 共用同一份扫描逻辑。
//
// 设计：时间扫描线 + 群体包围盒聚类。
//   1. 收集每条轨所有动作的起止时刻，排成时间扫描线；
//   2. 每个小区间取每条轨在区间中点的位置（resolveTrackPosAt，与 CutPlayer._trackPosAt 同口径）；
//   3. 枚举成员子集，选「包围盒半径 ≤ radius」的最大簇（n≤6 时子集数可忽略）；
//   4. 相邻、成员集相同的区间合并成一个窗口；
//   5. 跳过已被现有 group/converge 节点覆盖的窗口（幂等：重复扫描不重复生成）。
//
// 复用 cinematic-grammar.js 的 computeGroupBounds / CONVERGE_RADIUS_DEFAULT，
// 不重写包围盒数学（P2：单源是调用，不是再写一份）。

import { computeGroupBounds, CONVERGE_RADIUS_DEFAULT } from './cinematic-grammar.js?v=202612292140';

// 与 cut-player.js:174 isMovementType / macro-system.js:35 isMovementType 同集合。
// 这里复制最小集而非 import CutPlayer（避免浏览器↔Node 反向依赖整棵播放器）；
// 三源一致性由判据 P-converge-detect 守护（漂移即红）。
export function isMovementType(type) {
  return type === 'walk' || type === 'run' || type === 'fly' ||
         type === 'leap_fwd' || type === 'leap_back' || type === 'slide';
}

/**
 * 纯版 _trackPosAt：某轨在 atTime 时刻的位置。
 * 口径与 CutPlayer._trackPosAt（cut-player.js:3107）逐位对齐：
 *   - 取 time ≤ atTime 的最近动作；无 → 出生点；
 *   - 该动作显式 position 优先；
 *   - 移动动作 → path 起点；
 *   - 固定动作无 position → 回溯同轨最近移动动作 path 终点；再无 → 出生点。
 *
 * @param {Array} actions 该轨动作（每个含 time/duration/type/position?/path?）
 * @param {[number,number,number]} spawnPos 出生点
 * @param {number} atTime 时刻
 * @param {number} [surfaceY=15] 地面高度
 * @returns {[number,number,number]|null}
 */
export function resolveTrackPosAt(actions, spawnPos, atTime, surfaceY = 15) {
  if (!Array.isArray(actions)) return spawnPos ? [...spawnPos] : null;
  let best = null;
  for (const n of actions) {
    if (!Number.isFinite(n.time) || n.time > atTime) continue;
    if (best === null || n.time >= best.time) best = n;
  }
  if (!best) return spawnPos ? [spawnPos[0], surfaceY, spawnPos[2]] : null;
  if (Array.isArray(best.position)) return [...best.position];
  if (isMovementType(best.type) && Array.isArray(best.path) && best.path.length) {
    return [...best.path[0]];
  }
  const idx = actions.indexOf(best);
  for (let i = idx - 1; i >= 0; i--) {
    const p = actions[i];
    if (isMovementType(p.type) && Array.isArray(p.path) && p.path.length) {
      return [...p.path[p.path.length - 1]];
    }
  }
  return spawnPos ? [spawnPos[0], surfaceY, spawnPos[2]] : null;
}

/**
 * 纯版「某轨在 atTime 正在进行的那个动作节点」（第48轮·A03 抽公共件）。
 *
 * 与 resolveTrackPosAt 的区别：后者取「起点 ≤ atTime 的最近动作」，不判该动作是否已结束
 *   （位置需要向后延续）；本函数只在动作仍处 [time, time+duration) 内时返回节点，
 *   用于取动作身份（nodeId）与时长（叠层分母 D 的来源）。
 *
 * 单源理由：CLI（lib/cli-core.mjs convergeScanMacro）与转换器（js/converters/local/_nid-group.mjs）
 *   都要做这件事，两处各写一份就必然口径漂移；两边本来就都 import 本模块。
 *
 * @param {Array<{time:number,duration?:number,nodeId?:string}>} actions 该轨动作（AST 归一后）
 * @param {number} atTime 时刻
 * @returns {object|null} 进行中的动作节点；无 / 未标注 duration 时 null
 */
export function resolveActiveNodeAt(actions, atTime) {
  if (!Array.isArray(actions)) return null;
  let best = null;
  for (const n of actions) {
    if (!Number.isFinite(n.time) || n.time > atTime) continue;
    if (best === null || n.time >= best.time) best = n;
  }
  if (!best) return null;
  return (Number.isFinite(best.duration) && atTime < best.time + best.duration) ? best : null;
}

/**
 * 把宏文本里的 path 字符串 "x,y,z;x,y,z" 归一为 [[x,y,z],...]。
 * 已是数组则原样返回；非法 → null。供 CLI 把宏 AST 喂给扫描器。
 */
export function normalizeMacroPath(path) {
  if (Array.isArray(path)) return path;
  if (typeof path !== 'string' || !path.trim()) return null;
  const pts = path.split(';')
    .map(seg => seg.split(',').map(Number))
    .filter(a => a.length >= 3 && a.slice(0, 3).every(Number.isFinite));
  return pts.length ? pts : null;
}

/**
 * 选成员子集里包围盒半径 ≤ radius 的最大簇（并列时取半径最小者）。
 * @param {Array<{track:string,pos:[number,number,number]}>} members
 * @param {number} radius
 * @returns {Array<{track:string,pos}>}
 */
function largestConvergeCluster(members, radius) {
  const n = members.length;
  if (n < 2) return [];
  let best = [], bestR = Infinity;
  for (let mask = (1 << n) - 1; mask >= 0; mask--) {
    const subset = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) subset.push(members[i]);
    if (subset.length < 2) continue;
    const b = computeGroupBounds(subset.map(m => ({ x: m.pos[0], y: m.pos[1], z: m.pos[2] })));
    if (!b) continue;
    if (b.radius <= radius) {
      if (subset.length > best.length ||
          (subset.length === best.length && b.radius < bestR)) {
        best = subset; bestR = b.radius;
      }
    }
  }
  return best;
}

/**
 * 扫描全部轨，返回汇流候选 group 镜头定义（纯计算，不落盘、不建节点）。
 *
 * @param {Array<{id:string,position:[number,number,number],nodes:Array}>} tracks
 *   tracks[].nodes 每项含 time/duration/type，可选 position:[x,y,z]、path:[[x,y,z],...]
 * @param {object} [opts]
 * @param {number} [opts.radius=8]         汇流半径（格）
 * @param {number} [opts.minOverlap=0.5]  最短窗口时长（秒），过滤擦边微重叠
 * @param {number} [opts.surfaceY=15]
 * @param {Array}  [opts.existingGroups=[]] 现有 group/converge 节点，幂等去重
 * @returns {Array<{time:number,duration:number,group:string,radius:number}>}
 */
export function detectConvergeCandidates(tracks, opts = {}) {
  const radius = Number.isFinite(opts.radius) ? opts.radius : CONVERGE_RADIUS_DEFAULT;
  const minOverlap = Number.isFinite(opts.minOverlap) ? opts.minOverlap : 0.5;
  const surfaceY = Number.isFinite(opts.surfaceY) ? opts.surfaceY : 15;

  const times = new Set();
  for (const tr of tracks) {
    for (const n of (tr.nodes || [])) {
      if (!Number.isFinite(n.time)) continue;
      const dur = Number.isFinite(n.duration) ? n.duration : 2;
      times.add(n.time);
      times.add(n.time + dur);
    }
  }
  const sorted = [...times].sort((a, b) => a - b);
  if (sorted.length < 2) return [];

  const raw = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const t0 = sorted[i], t1 = sorted[i + 1];
    if (t1 - t0 < 1e-6) continue;
    const tm = (t0 + t1) / 2;
    const members = [];
    for (const tr of tracks) {
      // 仅当该轨在 tm 有「正在进行」的动作才计入：找 time≤tm 的最近动作，
      // 且 tm 仍落在它的 [time, time+dur) 内。无动作/动作已结束的角色不算「在场」
      // （否则出生点上的闲站角色会被误判成汇流参与方）。
      let best = null;
      for (const n of (tr.nodes || [])) {
        if (!Number.isFinite(n.time) || n.time > tm) continue;
        if (best === null || n.time >= best.time) best = n;
      }
      if (!best) continue;
      const bestDur = Number.isFinite(best.duration) ? best.duration : 2;
      if (tm >= best.time + bestDur) continue;
      const pos = resolveTrackPosAt(tr.nodes, tr.position, tm, surfaceY);
      if (pos) members.push({ track: tr.id, pos });
    }
    const cluster = largestConvergeCluster(members, radius);
    if (cluster.length >= 2) {
      raw.push({ t0, t1, members: cluster.map(m => m.track).sort() });
    }
  }

  // 合并相邻、成员集相同的区间
  const merged = [];
  for (const c of raw) {
    const key = c.members.join(',');
    const last = merged[merged.length - 1];
    if (last && last.key === key && Math.abs(c.t0 - last.t1) < 1e-6) {
      last.t1 = c.t1;
    } else {
      merged.push({ key, t0: c.t0, t1: c.t1, members: c.members });
    }
  }

  const longEnough = merged.filter(m => (m.t1 - m.t0) >= minOverlap);

  // 幂等去重：候选窗口被同成员集的现有 group 完全覆盖则跳过
  // 【第122轮】覆盖判定从「候选窗完全落在 group 窗内」放宽为「交集 ≥ 候选窗长一半」——
  //   候选窗从动作起点起算、group 行由作者/LLM手写时常从窗口中段起（如动作 0-6、group 0.5-6.5），
  //   旧口径 t0=0 < 0.5 判「不是同一拍摄」⇒ 重复注入 group 行（幂等失效）。
  const existing = opts.existingGroups || [];
  return longEnough.filter(c => {
    return !existing.some(g => {
      const gMembers = String(g.group || 'all').split(',').map(s => s.trim()).filter(Boolean).sort();
      if (gMembers.join(',') !== c.members.join(',')) return false;
      const gStart = Number.isFinite(g.time) ? g.time : 0;
      const gEnd = gStart + (Number.isFinite(g.duration) ? g.duration : 2);
      const overlap = Math.min(c.t1, gEnd) - Math.max(c.t0, gStart);
      return overlap >= (c.t1 - c.t0) * 0.5;
    });
  }).map(c => ({
    time: Math.round(c.t0 * 100) / 100,
    duration: Math.round((c.t1 - c.t0) * 100) / 100,
    group: c.members.join(','),
    radius,
  }));
}

/**
 * 把候选序列化成宏 [镜头] 行文本（CLI --apply 用）。
 * 格式与现有 group 镜头行一致：`1.5: group group=A,B radius=8 dur=2.0`
 */
export function candidateToMacroLine(c) {
  const t = (Math.round(c.time * 100) / 100).toString();
  const d = (Math.round(c.duration * 100) / 100).toString();
  return `${t}: group group=${c.group} radius=${c.radius} dur=${d}`;
}
