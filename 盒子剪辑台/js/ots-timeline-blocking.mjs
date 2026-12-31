// js/ots-timeline-blocking.mjs
// 第110轮：剪辑台时间线版「近景正反打自动走位」规划器。
// 宏文本版见 translation-agent.js 的 injectOtsTightWalkIntoMacro；
// 时间线节点持有显式 position 快照，不能只插 walk，必须同时迁移
// cut 时间窗内固定动作节点的位置（见 migrations）。

import {
  NEAR_OTS_WALK as OTS_TIGHT_WALK,
  planStraightConvergence,
} from './combo-spacing.mjs?v=202612292140';

const EPS = 1e-3;
const SIT_RE = /sit|seat|坐下|坐姿/i;

function dist2D(a, b) {
  return Math.hypot(b[0] - a[0], b[2] - a[2]);
}

/** 节点时间区间是否与 [t0,t1] 相交（端点相接不算重叠）。 */
function overlaps(n, t0, t1) {
  const s = Number(n.time) || 0;
  const e = s + (Number(n.duration) || 0);
  return s < t1 - EPS && e > t0 + EPS;
}

/**
 * 时间线近景走位纯规划。
 *
 * @param {object} args
 * @param {string[]} args.memberIds  [leadTrackId, supportTrackId]
 * @param {Object<string,number[]>} args.positions  cutTime 时刻由 _trackPosAt 取得的 [x,y,z]
 * @param {number} args.cutTime      首个近景 cut 的绝对时间（reverse-close 的 F1 = 组起点）
 * @param {number} args.endTime      本组最后一个近景/特写镜头结束时间（迁移窗口尾）
 * @param {number} [args.surfaceY=0]
 * @param {(type:string)=>boolean} args.isMoveType  剪辑台 isMovementType 单一谓词
 * @param {Object<string, Array>} args.nodesByTrack  各轨节点数组
 * @returns {{ok:boolean, changed:boolean, reason?:string,
 *            gapBefore?:number, gapAfter?:number, arrival?:number,
 *            walks:Array, migrations:Array, blocked?:{id:string,reason:string}}}
 */
export function planOtsTimelineBlocking(args) {
  const {
    memberIds, positions, cutTime, endTime,
    surfaceY = 0, isMoveType, nodesByTrack,
    // W6e：强力预设（reverse_close）优先单侧走完全程，保证“其中一个人物多走一段”。
    // 默认 false 保持第110轮双侧对称契约（旧判据零回归）。
    singleMover = false,
  } = args || {};

  const noop = (reason, extra = {}) => ({
    ok: true, changed: false, reason,
    walks: [], migrations: [], ...extra,
  });
  const fail = (reason, blocked) => ({
    ok: false, changed: false, reason, blocked,
    walks: [], migrations: [],
  });

  if (!Array.isArray(memberIds) || memberIds.length < 2) {
    return fail('members-required');
  }
  const [idA, idB] = memberIds;
  const a0 = positions && positions[idA];
  const b0 = positions && positions[idB];
  if (!Array.isArray(a0) || !Array.isArray(b0)) return fail('position-unknown');
  if (typeof isMoveType !== 'function') return fail('move-predicate-required');
  if (!(Number.isFinite(cutTime) && Number.isFinite(endTime))) return fail('time-window-invalid');

  const gap = dist2D(a0, b0);
  if (!(gap > OTS_TIGHT_WALK.GAP_MAX)) {
    return noop('gap-close', { gapBefore: gap, gapAfter: gap });
  }

  // —— 对称收敛目标（与 planOtsCloseWalk 同公式）——
  const ux = (b0[0] - a0[0]) / gap;
  const uz = (b0[2] - a0[2]) / gap;
  const cx = (a0[0] + b0[0]) / 2;
  const cz = (a0[2] + b0[2]) / 2;
  const half = OTS_TIGHT_WALK.GAP_TARGET / 2;
  const targetOf = (p, x, z) => [x, Number.isFinite(p[1]) ? p[1] : surfaceY, z];

  // W6e 强力模式：先让 lead（idA）独走全程 need，再让 support（idB）独走全程；
  // 一侧不可走（窗口被占/坐姿/位移/提前量不足）时换另一侧，而不是整体失败。
  // 两侧都走不通才回落到下方旧的对称 half/half 逻辑。
  if (singleMover) {
    const tryMover = (moverId) => {
      const isLead = moverId === idA;
      const start = isLead ? a0 : b0;
      const otherStart = isLead ? b0 : a0;
      const geom = planStraightConvergence({
        from: start,
        toward: otherStart,
        gap,
        targetGap: OTS_TIGHT_WALK.GAP_TARGET,
        speed: OTS_TIGHT_WALK.SPEED,
        arriveMargin: OTS_TIGHT_WALK.ARRIVE_MARGIN,
        cutTime,
        surfaceY,
      });
      if (!geom) return { ok: false, reason: 'position-invalid' };
      const sArrival = geom.arrival;
      const dur = geom.duration;
      const wTime = geom.startTime;
      if (wTime < -EPS) return { ok: false, reason: 'no-lead-time' };
      const target = targetOf(start, geom.target[0], geom.target[2]);
      const nodes = (nodesByTrack && nodesByTrack[moverId]) || [];
      const winStart = Math.max(0, wTime);
      const busy = nodes.find(n => overlaps(n, winStart, sArrival));
      if (busy) return { ok: false, reason: 'walk-window-busy' };
      const moving = nodes.find(n =>
        isMoveType(n.type) && overlaps(n, cutTime - EPS, cutTime + EPS));
      if (moving) return { ok: false, reason: 'still-moving-at-cut' };
      const seated = nodes.find(n =>
        SIT_RE.test(String(n.type || n.label || '')) &&
        overlaps(n, cutTime - EPS, endTime));
      if (seated) return { ok: false, reason: 'seated-anchored' };
      const nodeIds = [];
      for (const n of nodes) {
        const s = Number(n.time) || 0;
        if (s < sArrival - EPS) continue;
        if (!overlaps(n, cutTime, endTime)) continue;
        if (isMoveType(n.type)) continue;
        if (SIT_RE.test(String(n.type || n.label || ''))) continue;
        if (Array.isArray(n.position)) nodeIds.push(n.id);
      }
      const endFacing = geom.endFacing;
      const byTrack = {
        [idA]: isLead ? target.slice() : a0.slice(),
        [idB]: isLead ? b0.slice() : target.slice(),
      };
      return {
        ok: true,
        walk: {
          trackId: moverId,
          time: winStart,
          duration: +dur.toFixed(3),
          path: [start.slice(), target],
          endFacing: +endFacing.toFixed(4),
        },
        migration: { trackId: moverId, target: target.slice(), nodeIds },
        byTrack,
        arrival: sArrival,
      };
    };
    for (const moverId of [idA, idB]) {
      const got = tryMover(moverId);
      if (got.ok) {
        return {
          ok: true, changed: true, reason: 'converge-single', mode: 'single',
          gapBefore: +gap.toFixed(3), gapAfter: OTS_TIGHT_WALK.GAP_TARGET,
          cutTime, arrival: got.arrival,
          walks: [got.walk], migrations: [got.migration], byTrack: got.byTrack,
        };
      }
    }
  }

  const ta = targetOf(a0, +(cx - ux * half).toFixed(3), +(cz - uz * half).toFixed(3));
  const tb = targetOf(b0, +(cx + ux * half).toFixed(3), +(cz + uz * half).toFixed(3));
  const durA = dist2D(a0, ta) / OTS_TIGHT_WALK.SPEED;
  const durB = dist2D(b0, tb) / OTS_TIGHT_WALK.SPEED;
  const walkDur = Math.max(durA, durB);                 // 双侧同时起步、同时到位
  const arrival = +(cutTime - OTS_TIGHT_WALK.ARRIVE_MARGIN).toFixed(3);
  const t0 = +(arrival - walkDur).toFixed(3);
  if (t0 < -EPS) return fail('no-lead-time', { cutTime, walkDur, arrival });

  const plans = [
    { id: idA, start: a0, target: ta, dur: durA },
    { id: idB, start: b0, target: tb, dur: durB },
  ];

  for (const p of plans) {
    const nodes = (nodesByTrack && nodesByTrack[p.id]) || [];

    // ① 走位窗 [max(0,t0), arrival] 内已有片段：不重叠插入。
    const winStart = Math.max(0, t0);
    const busy = nodes.find(n => overlaps(n, winStart, arrival));
    if (busy) return fail('walk-window-busy', { id: p.id, nodeId: busy.id, time: busy.time });

    // ② cut 时刻仍在位移（walk/run/leap/...）：位置不可由收敛规划裁决。
    const moving = nodes.find(n =>
      isMoveType(n.type) && overlaps(n, cutTime - EPS, cutTime + EPS));
    if (moving) return fail('still-moving-at-cut', { id: p.id, nodeId: moving.id });

    // ③ 坐姿/锚定动作压在 cut 窗：不能自行走近。
    const seated = nodes.find(n =>
      SIT_RE.test(String(n.type || n.label || '')) &&
      overlaps(n, cutTime - EPS, endTime));
    if (seated) return fail('seated-anchored', { id: p.id, nodeId: seated.id });
  }

  const walks = [];
  const migrations = [];

  for (const p of plans) {
    const nodes = (nodesByTrack && nodesByTrack[p.id]) || [];

    // 迁移集合：到位之后开始、且与 [cutTime,endTime] 相交的固定动作节点。
    // 这些节点在 addNode 时被固化了旧间距 position；不迁移则 _trackPosAt
    // 在 cut 时刻仍返回旧坐标，相机按旧间距取景、fov 被钳到 18°。
    const nodeIds = [];
    for (const n of nodes) {
      const s = Number(n.time) || 0;
      if (s < arrival - EPS) continue;                 // 走位前/走位中的旧片段不动
      if (!overlaps(n, cutTime, endTime)) continue;
      if (isMoveType(n.type)) continue;                // 移动节点由 path 表达，禁止写 position
      if (SIT_RE.test(String(n.type || n.label || ''))) continue;
      if (Array.isArray(n.position)) nodeIds.push(n.id);
    }

    // 到位后面向对方（atan2(x,z) 口径，与 setNodeFacing/endFacing 一致）。
    const other = p.id === idA ? tb : ta;
    const endFacing = Math.atan2(other[0] - p.target[0], other[2] - p.target[2]);

    walks.push({
      trackId: p.id,
      time: Math.max(0, +t0.toFixed(3)),
      duration: +p.dur.toFixed(3),
      path: [p.start.slice(), p.target.slice()],
      endFacing: +endFacing.toFixed(4),
    });
    migrations.push({ trackId: p.id, target: p.target.slice(), nodeIds });
  }

  return {
    ok: true,
    changed: true,
    reason: 'converge',
    gapBefore: +gap.toFixed(3),
    gapAfter: OTS_TIGHT_WALK.GAP_TARGET,
    cutTime,
    arrival,
    walks,
    migrations,
    byTrack: Object.fromEntries(plans.map((p, i) => [p.id, migrations[i].target])),
  };
}
