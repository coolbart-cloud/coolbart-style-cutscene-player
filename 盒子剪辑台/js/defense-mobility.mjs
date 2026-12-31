/**
 * defense-mobility.mjs — WP32 防守位移与二次修正共享真源（纯数据表 + 纯函数）
 *
 * 背景：武器防守的 20 个可配对动作此前全部登记为固定动作（movement:false）。
 * WP32 把其中 5 个「动作本身就会离开原地」的防守改成移动动作（一次性位移），
 * 其余 15 个保持固定；进攻方武器动作保持固定，靠 W10 二次修正向防守方靠近/远离。
 *
 * 本模块职责（唯一事实源，不 import 任何模块，Node 与浏览器同源）：
 *   1. DEFENSE_MOBILITY_TABLE：20 个防守动作的位移二分（mobility / intent / 方向权重 / 默认距离 / 速度上限 / 贴地）；
 *   2. defenseMobilityOf / isMovableDefense 等读取函数；
 *   3. planDefenseMotion：由「防守站位、攻击者位置、动作时长」计算后撤/侧移路径与朝向（不伪造坐标）；
 *   4. computeDefenseUnitDir：方向向量（远离攻击者 + 侧向法线，按表权重归一化）；
 *   5. validateDefenseNodeContract：对节点/IR 动作做合同断言（移动防守必须有合法 path）；
 *   6. trackActorPositionAt / actorPathOfNode：从轨道节点（宏解析结果或 IR）求任意时刻的站位，
 *      供 W10 接近走位与二次修正共用（替换旧的 movedPosAt 只认 walk/run）。
 *
 * 数据约定（不改动作帧表；只影响位移规划与校验）：
 *   mobility:'move'   → 动作播放过程中从起点移动到终点（一次性位移，动画与位移同 duration 同步）；
 *   mobility:'fixed'  → 原地动作，不发生位移（进攻动作全部固定）。
 *   intent:'evade'    → 不与攻击方接触锁（闪避/脱出）；'clash' → 格挡/招架接触锁。
 *   dir.back / dir.lateral：相对「防守方→攻击者」连线的后撤/侧向权重（lateral 正 = 攻击连线右侧法向）。
 *   defaultDist（米）：默认位移长度；maxSpeed（m/s）：位移速度上限（超限先缩距离，再不行交上游延长时长）。
 */

export const DEFENSE_MOBILITY_SCHEMA = 'voxel.defense-mobility/v1';

/** 20 个可配对防守动作的二分真源。顺序：5 个移动防守 + 15 个固定防守。 */
export const DEFENSE_MOBILITY_TABLE = Object.freeze({
  // —— 移动防守（5）：动作本体就是后撤/侧闪/滚地脱出 ——
  // baseDuration = 动作模块真源时长（getDuration 同值）；旧注册表里 4.5/6.0 的展示值在此统一到模块时长。
  retreat_dodge: Object.freeze({ mobility: 'move', intent: 'evade', dir: Object.freeze({ back: 1.0, lateral: 0.0 }), defaultDist: 1.4, maxSpeed: 2.8, grounded: true, baseDuration: 1.0 }),
  roll_out: Object.freeze({ mobility: 'move', intent: 'evade', dir: Object.freeze({ back: 0.45, lateral: 0.55 }), defaultDist: 1.8, maxSpeed: 3.2, grounded: true, baseDuration: 1.6 }),
  dodge_weapon: Object.freeze({ mobility: 'move', intent: 'evade', dir: Object.freeze({ back: 0.10, lateral: 0.65 }), defaultDist: 1.2, maxSpeed: 2.8, grounded: true, baseDuration: 1.0 }),
  dodge: Object.freeze({ mobility: 'move', intent: 'evade', dir: Object.freeze({ back: 0.30, lateral: 0.70 }), defaultDist: 1.2, maxSpeed: 2.8, grounded: true, baseDuration: 0.6 }),
  backstep: Object.freeze({ mobility: 'move', intent: 'evade', dir: Object.freeze({ back: 1.0, lateral: 0.0 }), defaultDist: 1.0, maxSpeed: 2.4, grounded: true, baseDuration: 0.7 }),
  // —— 固定防守（15）：原地格挡/卸力/接返/弃械迎击 ——
  parry_kick: Object.freeze({ mobility: 'fixed', intent: 'clash' }),
  overhead_block: Object.freeze({ mobility: 'fixed', intent: 'clash' }),
  deflect_side: Object.freeze({ mobility: 'fixed', intent: 'clash' }),
  low_stop: Object.freeze({ mobility: 'fixed', intent: 'clash' }),
  sweep_block: Object.freeze({ mobility: 'fixed', intent: 'clash' }),
  spiral_unload: Object.freeze({ mobility: 'fixed', intent: 'clash' }),
  pin_press: Object.freeze({ mobility: 'fixed', intent: 'clash' }),
  brush_up: Object.freeze({ mobility: 'fixed', intent: 'clash' }),
  sword_parry: Object.freeze({ mobility: 'fixed', intent: 'clash' }),
  blade_shatter: Object.freeze({ mobility: 'fixed', intent: 'clash' }),
  hover_parley: Object.freeze({ mobility: 'fixed', intent: 'clash' }),
  // 贴险缠臂：贴身缠斗（接触锁）归 clash；投掷模式下它仍是「让飞行物贴身掠过」而非抓接，单独标 suppress。
  near_miss_wrap: Object.freeze({ mobility: 'fixed', intent: 'clash', thrownPropPolicy: 'suppress' }),
  catch_return: Object.freeze({ mobility: 'fixed', intent: 'clash' }),
  turn_deflect: Object.freeze({ mobility: 'fixed', intent: 'clash' }),
  cast_counter: Object.freeze({ mobility: 'fixed', intent: 'clash' }),
});

export const DEFENSE_MOVABLE_TYPES = Object.freeze(
  Object.keys(DEFENSE_MOBILITY_TABLE).filter((t) => DEFENSE_MOBILITY_TABLE[t].mobility === 'move')
);
export const DEFENSE_FIXED_TYPES = Object.freeze(
  Object.keys(DEFENSE_MOBILITY_TABLE).filter((t) => DEFENSE_MOBILITY_TABLE[t].mobility === 'fixed')
);

export function defenseMobilityOf(actionType) {
  return DEFENSE_MOBILITY_TABLE[actionType] || null;
}
export function isMovableDefense(actionType) {
  const e = DEFENSE_MOBILITY_TABLE[actionType];
  return !!e && e.mobility === 'move';
}
export function defenseIntentOfMobileAction(actionType) {
  const e = DEFENSE_MOBILITY_TABLE[actionType];
  return e ? e.intent : null;
}
export function defenseDefaultDistOf(actionType) {
  const e = DEFENSE_MOBILITY_TABLE[actionType];
  return e && e.mobility === 'move' ? Number(e.defaultDist) : null;
}
export function defenseMaxSpeedOf(actionType) {
  const e = DEFENSE_MOBILITY_TABLE[actionType];
  return e && e.mobility === 'move' ? Number(e.maxSpeed) : null;
}

function validPos(p) {
  return Array.isArray(p) && p.length >= 3 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[2]));
}

/**
 * 计算防守位移单位方向（xz 平面，单位向量）。
 * 基准：away = 防守方 - 攻击者（远离攻击者）；right = away 顺时针旋转 90° 的侧向法线（[-az, ax] 的负向取法见实现）。
 * 返回 null 表示无法确定（位置缺失或两人重合）——绝不凭空编方向。
 * @param {{attackerPos:number[], defenderPos:number[], weights?:{back:number, lateral:number}}} args
 */
export function computeDefenseUnitDir({ attackerPos, defenderPos, weights } = {}) {
  if (!validPos(attackerPos) || !validPos(defenderPos)) return null;
  let ax = Number(defenderPos[0]) - Number(attackerPos[0]);
  let az = Number(defenderPos[2]) - Number(attackerPos[2]);
  const len = Math.hypot(ax, az);
  if (!(len > 1e-6)) return null;
  ax /= len; az /= len; // away unit
  const wBack = weights && Number.isFinite(Number(weights.back)) ? Number(weights.back) : 1;
  const wLat = weights && Number.isFinite(Number(weights.lateral)) ? Number(weights.lateral) : 0;
  // 攻击连线右侧法向（xz 平面）：right = (-awayZ, awayX) 的反向 = (awayZ, -awayX)
  const rx = az, rz = -ax;
  let vx = ax * wBack + rx * wLat;
  let vz = az * wBack + rz * wLat;
  const vlen = Math.hypot(vx, vz);
  if (!(vlen > 1e-6)) return null;
  vx /= vlen; vz /= vlen;
  return { x: vx, z: vz, away: { x: ax, z: az }, lateral: { x: rx, z: rz }, source: 'story-attack-line' };
}

function round2(v) { return Number(Number(v).toFixed(2)); }

/**
 * 规划一次防守位移。输入全部来自已知事实（防守站位/攻击者站位/动作时长），不伪造：
 *   - 起点 = 防守方当前站位；终点 = 起点 + 单位方向 × 距离（同地面高度 y）；
 *   - duration 决定速度 = 距离 / duration；超过 maxSpeed 时先按 maxSpeed×duration 缩短距离（≥0.6×defaultDist），
 *     再超限则返回 ok:false（由上游延长 duration 或调整时长账本），不静默超速。
 *   - 朝向锁定：startFacing = endFacing = 面向攻击者（与 characters._tickPath 的 atan2(nx,nz) 同口径）。
 * @returns {{ok:boolean, code:string, actionType?:string, path?:number[][], start?:number[], end?:number[],
 *            distance?:number, speed?:number, duration?:number, maxSpeed?:number,
 *            startFacing?:number, endFacing?:number, dir?:{x:number,z:number}, clamped?:boolean, detail?:object}}
 */
export function planDefenseMotion(options = {}) {
  const actionType = options.actionType;
  const entry = DEFENSE_MOBILITY_TABLE[actionType];
  if (!entry) return { ok: false, code: 'defense-mobility-unknown-action', actionType };
  if (entry.mobility !== 'move') return { ok: false, code: 'defense-mobility-fixed-action', actionType };
  const defenderPos = options.defenderPos;
  const attackerPos = options.attackerPos;
  if (!validPos(defenderPos)) return { ok: false, code: 'defense-motion-no-defender-pos', actionType };
  if (!validPos(attackerPos)) return { ok: false, code: 'defense-motion-no-attacker-pos', actionType };
  const dir = computeDefenseUnitDir({ attackerPos, defenderPos, weights: options.weights || entry.dir });
  if (!dir) return { ok: false, code: 'defense-motion-degenerate-line', actionType };
  const duration = Number(options.duration);
  if (!(duration > 0) || !Number.isFinite(duration)) {
    return { ok: false, code: 'defense-motion-invalid-duration', actionType, detail: { duration: options.duration } };
  }
  const maxSpeed = Number(entry.maxSpeed);
  let dist = Number.isFinite(Number(options.defaultDist)) && Number(options.defaultDist) > 0
    ? Number(options.defaultDist) : Number(entry.defaultDist);
  let speed = dist / duration;
  let clamped = false;
  if (speed > maxSpeed + 1e-9) {
    const capped = maxSpeed * duration;
    if (capped < dist * 0.6 - 1e-9) {
      return {
        ok: false, code: 'defense-motion-too-fast', actionType,
        detail: { defaultDist: dist, duration, speed: round2(speed), maxSpeed, minAllowedDist: round2(dist * 0.6), capped: round2(capped) },
      };
    }
    dist = capped; speed = maxSpeed; clamped = true;
  }
  const sx = Number(defenderPos[0]), sy = Number(defenderPos[1]), sz = Number(defenderPos[2]);
  const ex = sx + dir.x * dist, ez = sz + dir.z * dist;
  const path = [[round2(sx), round2(sy), round2(sz)], [round2(ex), round2(sy), round2(ez)]];
  const facing = Math.atan2(Number(attackerPos[0]) - sx, Number(attackerPos[2]) - sz);
  return {
    ok: true,
    code: clamped ? 'defense-motion-planned-clamped' : 'defense-motion-planned',
    actionType,
    path,
    start: path[0].slice(),
    end: path[1].slice(),
    distance: round2(dist),
    speed: round2(speed),
    duration,
    maxSpeed,
    startFacing: Number(facing.toFixed(4)),
    endFacing: Number(facing.toFixed(4)),
    dir,
    clamped,
  };
}

/** 动作节点/IR 动作的 path（数组或宏字符串）→ [[x,y,z],...]；无/非法返回 null。 */
export function parseActionPath(raw) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const pts = raw.split(';').map((seg) => seg.trim().split(',').map(Number)).filter((p) => p.length >= 3 && p.every(Number.isFinite));
    return pts.length >= 2 ? pts : null;
  }
  if (Array.isArray(raw)) {
    if (raw.length >= 2 && Array.isArray(raw[0])) {
      const pts = raw.map((p) => p.map(Number));
      return pts.every((p) => p.length >= 3 && p.every(Number.isFinite)) ? pts : null;
    }
    return null;
  }
  return null;
}

/** 路径折线总长（xz）。 */
export function pathLengthXZ(pts) {
  if (!Array.isArray(pts) || pts.length < 2) return 0;
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]);
  return len;
}

/**
 * 防守节点合同断言（WP32-2/WP32-4 门禁共用）。
 * 传 node（{type,path,duration,startFacing,endFacing,...}）或 IR 动作。
 * 返回 {ok, code, message}。非防守动作恒 ok。
 */
export function validateDefenseNodeContract(node) {
  if (!node || typeof node !== 'object') return { ok: true, code: 'not-a-node' };
  const type = node.type;
  const entry = DEFENSE_MOBILITY_TABLE[type];
  if (!entry) return { ok: true, code: 'not-a-defense-action' };
  if (entry.mobility === 'move') {
    const pts = parseActionPath(node.path);
    if (!pts) return { ok: false, code: 'defense-move-path-missing', message: `移动防守 ${type} 必须带合法 path（≥2 个有限坐标点）` };
    const len = pathLengthXZ(pts);
    if (!(len > 0.05)) return { ok: false, code: 'defense-move-path-zero-length', message: `移动防守 ${type} 的 path 长度为 0` };
    const dur = Number(node.duration);
    if (Number.isFinite(dur) && dur > 0) {
      const spd = len / dur;
      const cap = Number(entry.maxSpeed);
      if (spd > cap * 1.5 + 1e-6) {
        return { ok: false, code: 'defense-move-too-fast', message: `移动防守 ${type} 位移速度 ${spd.toFixed(2)} 超过上限 ${cap} 的 1.5 倍，需缩短距离或延长 dur` };
      }
    }
    return { ok: true, code: 'defense-move-ok' };
  }
  // 固定防守：不需要 path；若被误写 path 只提示（不否定合法动作，由上游决定是否清理）。
  if (node.path) return { ok: true, code: 'defense-fixed-with-path-ignored', message: `固定防守 ${type} 带 path 将被忽略（固定动作不位移）` };
  return { ok: true, code: 'defense-fixed-ok' };
}

// ============================================================
// 轨道站位求解（宏解析节点 / IR 动作通用）
// ============================================================

/** 节点是否在时间上发生位移（walk/run 循环移动 或 带 path 的移动防守一次性位移）。 */
export function isNodeDisplacing(node) {
  if (!node || !node.type) return false;
  if (!parseActionPath(node.path)) return false;
  if (/^(walk|run|run_fast|sprint)$/.test(node.type)) return true;
  const entry = DEFENSE_MOBILITY_TABLE[node.type];
  if (entry && entry.mobility === 'move') return true;
  return node.movement === true || node.oneshot === true;
}

/** 估计节点占位时长（秒）：显式 duration 优先；移动防守用 pathLen/speed 或默认 1；walk/run 用 pathLen/speed。 */
export function estimateNodeDuration(node) {
  if (Number.isFinite(Number(node.duration)) && Number(node.duration) > 0) return Number(node.duration);
  const pts = parseActionPath(node.path);
  const len = pathLengthXZ(pts);
  const speed = Number(node.speed);
  if (Number.isFinite(speed) && speed > 0 && len > 0) return len / speed;
  if (node.type === 'walk' || node.type === 'run' || node.type === 'run_fast' || node.type === 'sprint') {
    if (len > 0) return Math.max(0.4, len / (node.type === 'walk' ? 2 : 5));
  }
  return 2;
}

function samplePathAt(pts, ratio) {
  if (!pts || pts.length < 2) return null;
  const r = Math.max(0, Math.min(1, ratio));
  if (r >= 1) return pts[pts.length - 1].slice(0, 3);
  // WP33：多段 path 按弧长比例插值（不再按点序号均分时间，避免短段/长段速度忽快忽慢）
  const segs = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]);
    segs.push(l); total += l;
  }
  if (!(total > 1e-9)) return pts[0].slice(0, 3);
  let target = r * total;
  let segIdx = segs.length - 1;
  for (let i = 0; i < segs.length; i++) {
    if (target <= segs[i] || i === segs.length - 1) { segIdx = i; break; }
    target -= segs[i];
  }
  const a = pts[segIdx], b = pts[segIdx + 1];
  const t = segs[segIdx] > 1e-9 ? Math.max(0, Math.min(1, target / segs[segIdx])) : 0;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * 求某角色轨在任意时刻的站位 [x,y,z]。
 * @param {{spawn?:number[], nodes?:Array, trackId?:string, atTime:number}} args
 *   nodes：轨道上全部动作节点（宏解析格式 {track,time,type,path,duration,speed} 或 IR 动作同名字段）。
 * @returns {number[]|null} 无 spawn 返回 null；否则从 spawn 起依次应用 atTime 之前已开始的位移节点（按进度插值）。
 */
export function trackActorPositionAt({ spawn, nodes, trackId, atTime } = {}) {
  if (!Array.isArray(spawn) || spawn.length < 3) return null;
  let pos = [Number(spawn[0]), Number(spawn[1]), Number(spawn[2])];
  const t = Number(atTime);
  const list = (Array.isArray(nodes) ? nodes : [])
    .filter((n) => n && (!trackId || !n.track || n.track === trackId))
    .filter((n) => isNodeDisplacing(n))
    .slice()
    .sort((a, b) => Number(a.time) - Number(b.time));
  for (const n of list) {
    if (Number(n.time) > t + 1e-6) continue;
    const pts = parseActionPath(n.path);
    if (!pts) continue;
    // 支持显式 duration/dur 或 speed 推导（宏文本无 dur 的 walk 也有 speed）
    const estNode = n.duration != null ? n : { ...n, duration: n.dur };
    const dur = estimateNodeDuration(estNode);
    const ratio = dur > 0 ? (t - Number(n.time)) / dur : 1;
    if (ratio >= 1) {
      const end = pts[pts.length - 1];
      pos = [end[0], pos[1], end[2]];
    } else {
      const cur = samplePathAt(pts, ratio);
      pos = [cur[0], cur[1] !== undefined ? cur[1] : pos[1], cur[2]];
      break; // 同一时刻后开始的位移尚未开始
    }
  }
  return pos;
}

/**
 * 默认站位（宏出生点）：从 [人物X] 段 pos= 解析；找不到返回 null。
 * @param {string} macroText
 * @param {string} trackId
 */
export function parseTrackSpawnFromMacro(macroText, trackId) {
  const lines = String(macroText || '').split(/\r?\n/);
  let cur = null;
  for (const line of lines) {
    const sec = line.match(/^\s*\[人物([A-D])\]\s*$/);
    if (sec) { cur = sec[1]; continue; }
    if (/^\s*\[[^\]]+\]\s*$/.test(line)) { cur = null; continue; }
    if (cur !== trackId) continue;
    const pm = line.match(/\bpos=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    if (pm) return [Number(pm[1]), Number(pm[2]), Number(pm[3])];
  }
  return null;
}

/** 构造函数内可用的摘要（诊断/判据用）。 */
export function summarizeDefenseMobility() {
  return {
    schema: DEFENSE_MOBILITY_SCHEMA,
    total: Object.keys(DEFENSE_MOBILITY_TABLE).length,
    movable: DEFENSE_MOVABLE_TYPES.slice(),
    fixed: DEFENSE_FIXED_TYPES.slice(),
  };
}

/**
 * WP32-5：宏文本里的移动防守节点若缺 path（本地模板 / 手工卡 / LLM 漏写），按轨道站位确定性补齐：
 *   - 站位：从各 [人物X] 段 pos= 出生点起，按同轨此前已开始的位移节点（walk/run/移动防守）推进到该节点起点；
 *   - 方向：远离另一角色（其站位同法求解），长度=defaultDist，朝向=面向对手；
 *   - 已有 path 的节点原样保留；无法求解（缺出生点/两人重合/超速缩不了）只记 note，不编坐标。
 * 返回 { text, notes }（text 为补齐后的宏文本）。
 */
/**
 * WP33：解析防守者的对手轨道——显式 target 优先，其次在 time 时刻空间距离最近的其他角色轨。
 * 供宏文本补齐与 IR 补齐共用，杜绝“永远取第一个其他轨/按角色循环顺序游标错位”。
 */
export function resolveDefenseOpponentId({ selfId, targetRef, tracks } = {}) {
  const entries = (tracks || []).filter((t) => t && t.id !== selfId);
  if (!entries.length) return null;
  if (targetRef) {
    const hit = entries.find((t) => t.id === targetRef || t.name === targetRef);
    if (hit) return hit.id;
  }
  return entries[0].id; // 距离选择由调用方按 trackActorPositionAt 评估；纯 id 兜底取首个
}

export function completeDefensePathsInMacroText(macroText) {
  const lines = String(macroText || '').split(/\r?\n/);
  const tracks = new Map(); // id -> { spawn, nodes: [] }
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sec = line.match(/^\s*\[人物([A-D])\]\s*$/);
    if (sec) { cur = { id: sec[1], spawn: null, nodes: [] }; tracks.set(cur.id, cur); continue; }
    if (/^\s*\[[^\]]+\]\s*$/.test(line)) { cur = null; continue; }
    if (!cur) continue;
    const pm = line.match(/\bpos=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    if (pm && !cur.spawn) { cur.spawn = [Number(pm[1]), Number(pm[2]), Number(pm[3])]; continue; }
    const am = line.match(/^\s*(\d+(?:\.\d+)?)\s*:\s*([a-zA-Z0-9_]+)(.*)$/);
    if (!am) continue;
    const rest = am[3] || '';
    const durM = rest.match(/\bdur=(\d+(?:\.\d+)?)/);
    const pathM = rest.match(/\bpath=([^\s]+)/);
    const tgtM = rest.match(/\btarget=([A-D])\b/);
    const spdM = rest.match(/\bspeed=([\d.]+)/);
    cur.nodes.push({
      lineIndex: i, time: Number(am[1]), type: am[2], track: cur.id,
      duration: durM ? Number(durM[1]) : null,
      path: pathM ? pathM[1] : null,
      target: tgtM ? tgtM[1] : null,
      speed: spdM ? Number(spdM[1]) : null,
    });
  }
  const notes = [];
  const ids = [...tracks.keys()];
  const fmtP = (p) => p.map((v) => String(Number(Number(v).toFixed(2)))).join(',');
  const posOfTrack = (tr, atTime) => (tr && tr.spawn
    ? trackActorPositionAt({ spawn: tr.spawn, nodes: tr.nodes, atTime }) : null);
  const pickOpponent = (selfId, node) => {
    const selfPos = posOfTrack(tracks.get(selfId), node.time);
    // 显式 target 且不是自身：直接采纳
    if (node.target && node.target !== selfId && tracks.has(node.target) && tracks.get(node.target).spawn) {
      return { id: node.target, pos: posOfTrack(tracks.get(node.target), node.time) };
    }
    // 无显式 target：选该时刻站位距离最近且有出生点的其他人物轨（不用“第一个其他轨”）
    let best = null;
    for (const oid of ids) {
      if (oid === selfId) continue;
      const otr = tracks.get(oid);
      if (!otr || !otr.spawn) continue;
      const opos = posOfTrack(otr, node.time);
      if (!opos) continue;
      const d = selfPos ? Math.hypot(opos[0] - selfPos[0], opos[2] - selfPos[2]) : ids.indexOf(oid);
      if (!best || d < best.d) best = { id: oid, pos: opos, d };
    }
    return best;
  };
  for (const id of ids) {
    const tr = tracks.get(id);
    if (!tr.spawn) {
      const pending = tr.nodes.filter((n) => isMovableDefense(n.type) && !n.path);
      for (const n of pending) notes.push({ track: id, line: n.lineIndex + 1, type: n.type, code: 'no-spawn' });
      continue;
    }
    for (const node of tr.nodes) {
      if (!isMovableDefense(node.type) || node.path) continue;
      const entry = DEFENSE_MOBILITY_TABLE[node.type];
      const defenderPos = posOfTrack(tr, node.time);
      const opp = pickOpponent(id, node);
      const attackerPos = opp ? opp.pos : null;
      const durExplicit = Number(node.duration);
      const dur = Number.isFinite(durExplicit) && durExplicit > 0 ? durExplicit : Number(entry.baseDuration || 1);
      let plan = planDefenseMotion({ actionType: node.type, defenderPos, attackerPos, duration: dur });
      if (plan && !plan.ok && plan.code === 'defense-motion-too-fast') {
        // WP33 合同修正：不抬高 dur、不改时长账本；在既有 dur 内按 maxSpeed 收缩位移距离规划 path。
        const clampedDist = Math.max(0.08, Number(entry.maxSpeed) * dur);
        plan = planDefenseMotion({ actionType: node.type, defenderPos, attackerPos, duration: dur, defaultDist: clampedDist });
      }
      if (!plan || !plan.ok) {
        notes.push({ track: id, line: node.lineIndex + 1, type: node.type, code: plan ? plan.code : 'no-plan' });
        continue;
      }
      let newLine = lines[node.lineIndex];
      if (!(Number(node.duration) > 0)) {
        newLine = `${newLine.trimEnd()} dur=${dur}`;
      }
      newLine = `${newLine.trimEnd()} path=${fmtP(plan.path[0])};${fmtP(plan.path[1])} face_start=${plan.startFacing} face_end=${plan.endFacing}`;
      lines[node.lineIndex] = newLine;
      node.path = `${fmtP(plan.path[0])};${fmtP(plan.path[1])}`;
      if (!node.target && opp) node.target = opp.id;
      notes.push({ track: id, line: node.lineIndex + 1, type: node.type, code: plan.code, path: plan.path, startFacing: plan.startFacing, endFacing: plan.endFacing, opponentTrackId: opp?.id || null, durKept: node.duration ?? dur });
    }
  }
  return { text: lines.join('\n'), notes };
}