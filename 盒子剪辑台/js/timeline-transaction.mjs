/**
 * W8-7 调度事务：把 W8-6 只读调度报告变成可撤销的原子落盘操作。
 *
 * 能力：
 * - 快照 → 静态时间 ripple → 幂等 approach walk → 几何位置迁移 → 缓存失效 → 复算 → 提交/恢复。
 * - walk 幂等键：convergeId + moverId + phase=approach + targetCutId。
 *   旧节点无键时仅在「同 mover、type=walk、无键、落在 approach 窗口内」时做一次性兼容匹配；
 *   不按 label 删除用户 walk。
 * - 只改静态 node.time / position / 插入或替换 approach walk；不写 _resolvedTimes，不改依赖图方向。
 * - 失败（含注入故障、复算不符）整组恢复，不允许只回滚 walk 留下已迁移位置和已偏移字幕。
 *
 * 输入 host 为类 CutPlayer 状态：{ tracks, cameraTrack:{nodes}, subtitles, dependencies, tailDuration? }。
 */

import { projectTimeline } from './interchange/timeline-projection.mjs?v=202612292140';

export const TIMELINE_TRANSACTION_SCHEMA = 'voxel.timeline-transaction/v1';
export const WALK_APPROACH_PHASE = 'approach';
const SCHEDULE_REPORT_SCHEMA = 'voxel.schedule-report/v1';
const EPS = 1e-3;
const VERIFY_TOLERANCE = 2e-3;
const MOVE_RE = /^(walk|run|fly|leap_fwd|leap_back|slide|jump)$/i;

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function cloneSafe(value) {
  if (value === undefined) return null;
  try {
    return clone(value);
  } catch {
    // 外部 mutation 可能返回带函数/循环引用的配方计划；回执只保留可 JSON 化的诊断。
    return { unserializable: true };
  }
}

function round3(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function timeOf(node) {
  const value = Number(node && node.time);
  return Number.isFinite(value) ? value : 0;
}

function durationOf(node) {
  const value = Number(node && node.duration);
  return Number.isFinite(value) ? value : 0;
}

function endTimeOf(node) {
  return timeOf(node) + durationOf(node);
}

function overlaps(node, start, end) {
  return timeOf(node) < end - EPS && endTimeOf(node) > start + EPS;
}

function isMovementNode(node) {
  return MOVE_RE.test(String(node && node.type || ''));
}

function generatedId(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

/**
 * W8UI-02：时间线可撤销状态域。
 *
 * 普通拖拽编辑会话与 W8 调度事务共用同一组 tracks/camera/subtitles/dependencies/
 * tailDuration 快照字段，避免两套恢复口径；但命令类型和历史栈分开，不能把拖拽伪装成
 * walk/ripple 调度事务。
 */
export function captureTimelineState(host = {}) {
  return clone({
    tracks: host.tracks || [],
    cameraNodes: host.cameraTrack?.nodes || [],
    subtitles: host.subtitles || [],
    dependencies: host.dependencies || [],
    tailDuration: host.tailDuration ?? null,
  });
}

export function restoreTimelineState(host = {}, snapshot) {
  if (!snapshot) return false;
  host.tracks = clone(snapshot.tracks) || [];
  host.cameraTrack = host.cameraTrack || {};
  host.cameraTrack.nodes = clone(snapshot.cameraNodes) || [];
  host.subtitles = clone(snapshot.subtitles) || [];
  host.dependencies = clone(snapshot.dependencies) || [];
  if (Object.prototype.hasOwnProperty.call(host, 'tailDuration')) host.tailDuration = snapshot.tailDuration;
  return true;
}

export function invalidateTimelineCaches(host = {}) {
  const cleared = [];
  if (host._resolvedTimes) { host._resolvedTimes = null; cleared.push('_resolvedTimes'); }
  if (host._playMacroCache) { host._playMacroCache = null; cleared.push('_playMacroCache'); }
  if (typeof host.invalidatePlaybackCache === 'function') {
    host.invalidatePlaybackCache();
    cleared.push('invalidatePlaybackCache');
  }
  return cleared;
}

/** walk 幂等键：convergeId + moverId + phase=approach + targetCutId。 */
export function buildWalkIdempotencyKey({ convergeId, moverId, targetCutId, phase = WALK_APPROACH_PHASE } = {}) {
  if (!convergeId || !moverId || !targetCutId || !phase) return null;
  return `${convergeId}|${moverId}|${phase}|${targetCutId}`;
}

function rejection(code, detail = {}) {
  return { ok: false, schema: TIMELINE_TRANSACTION_SCHEMA, status: 'rejected', code, ...detail };
}

export class TimelineTransaction {
  constructor(host) {
    this.host = host || {};
    this.schema = TIMELINE_TRANSACTION_SCHEMA;
    this.status = 'idle';
    this.receipt = null;
    this.snapshotBefore = null;
    this.snapshotAfter = null;
  }

  _cameraNodes() {
    const host = this.host || {};
    if (!host.cameraTrack) host.cameraTrack = { nodes: [] };
    if (!Array.isArray(host.cameraTrack.nodes)) host.cameraTrack.nodes = [];
    return host.cameraTrack.nodes;
  }

  _capture() {
    this._cameraNodes();
    return captureTimelineState(this.host);
  }

  _restore(snapshot) {
    return restoreTimelineState(this.host, snapshot);
  }

  /** 失效播放解析缓存；不写 _resolvedTimes，只清掉过期值。 */
  _invalidate() {
    return invalidateTimelineCaches(this.host);
  }

  undo() {
    if (!this.snapshotBefore || this.status !== 'committed') {
      return { ok: false, schema: this.schema, status: this.status, code: 'no-undo-snapshot' };
    }
    this._restore(this.snapshotBefore);
    const cleared = this._invalidate();
    this.status = 'undone';
    return { ok: true, schema: this.schema, status: 'undone', cleared };
  }

  redo() {
    if (!this.snapshotAfter || this.status !== 'undone') {
      return { ok: false, schema: this.schema, status: this.status, code: 'no-redo-snapshot' };
    }
    this._restore(this.snapshotAfter);
    const cleared = this._invalidate();
    this.status = 'committed';
    return { ok: true, schema: this.schema, status: 'committed', cleared };
  }

  /**
   * 应用一份 W8-6 调度报告。options:
   * - allowRipple: 是否接受 need-ripple 事务预览（默认 false，只接 ready）
   * - targetCutId: 幂等键里的目标硬切 id（缺省取闭包第一个相机副本，再退组节点）
   * - faultInject: 故障注入点 'after-shift' | 'after-walk' | 'after-migrate' | 'after-verify'
   * - walkNodeId: 新建 walk 节点 id（测试用）
   */
  apply(report, options = {}) {
    const opts = { allowRipple: false, targetCutId: null, faultInject: null, ...options };
    const host = this.host || {};

    if (!report || report.schema !== SCHEDULE_REPORT_SCHEMA) {
      return rejection('schedule-report-required');
    }
    if (report.status === 'blocked') {
      return rejection('schedule-blocked', { reportCode: report.code || null });
    }
    if (report.status === 'unsupported-shot-count') {
      return rejection('unsupported-shot-count', { reportCode: report.code || null });
    }
    if (report.status === 'need-ripple' && opts.allowRipple !== true) {
      return rejection('ripple-not-accepted', { delta: report.ripple && report.ripple.delta });
    }
    if (report.status !== 'ready' && report.status !== 'need-ripple') {
      return rejection('schedule-not-executable', { reportStatus: report.status || null });
    }
    if (report.status === 'ready' && report.executable === false) {
      return rejection('schedule-not-executable', { reportStatus: report.status });
    }

    const closure = report.ripple && report.ripple.closure || {};
    const unresolved = report.ripple && report.ripple.unresolvedDependencies || [];
    if (unresolved.length > 0) return rejection('unresolved-dependencies', { unresolved });
    const postShiftConflicts = report.ripple && report.ripple.postShiftConflicts || [];
    if (postShiftConflicts.length > 0) {
      return rejection('post-shift-conflicts', { postShiftConflicts });
    }

    const normalizedWalkPlans = (Array.isArray(report.walkPlans) && report.walkPlans.length
      ? report.walkPlans
      : [report.walkPlan]).filter(Boolean).map((plan, index) => ({
      ...plan,
      moverId: plan.moverId || report.moverId,
      stepIndex: Number.isInteger(plan.stepIndex) ? plan.stepIndex : index,
      migrationNodeIds: Array.isArray(plan.migrationNodeIds)
        ? plan.migrationNodeIds
        : (Array.isArray(plan.migration?.nodeIds) ? plan.migration.nodeIds : null),
      target: plan.target || plan.migrationTarget || null,
    }));
    if (!normalizedWalkPlans.length) {
      return rejection('walk-plan-required', { moverId: report.moverId || null });
    }
    for (const walkPlan of normalizedWalkPlans) {
      const moverId = walkPlan.moverId;
      if (walkPlan.ok === false || !moverId || !Number.isFinite(walkPlan.duration)
        || !Number.isFinite(walkPlan.startTime) || !Number.isFinite(walkPlan.arrival)) {
        return rejection('walk-plan-required', { moverId: moverId || null, stepIndex: walkPlan.stepIndex ?? null });
      }
    }
    if (!report.convergeId || !Number.isFinite(report.cutTime) || !Number.isFinite(report.endTime)) {
      return rejection('group-window-required');
    }

    const tracks = host.tracks || [];
    for (const walkPlan of normalizedWalkPlans) {
      if (!tracks.find(track => track.id === walkPlan.moverId)) {
        return rejection('mover-track-required', { moverId: walkPlan.moverId });
      }
    }
    const primaryWalkPlan = normalizedWalkPlans[0];
    const moverId = primaryWalkPlan.moverId;
    const moverTrack = tracks.find(track => track.id === moverId);
    const cameraNodes = this._cameraNodes();
    const subtitles = host.subtitles || [];

    const delta = Number.isFinite(report.ripple && report.ripple.delta) ? report.ripple.delta : 0;
    const cutTime = report.cutTime;
    const endTime = report.endTime;

    // 过期报告保护：同一份 need-ripple 报告被重复应用到已经后移的状态会二次平移。
    const groupAnchor = (() => {
      const groupId = (closure.groupIds || [])[0];
      const groupNode = groupId ? cameraNodes.find(node => node.id === groupId) : null;
      if (groupNode && Number.isFinite(groupNode.time)) return groupNode.time;
      const cams = (closure.cameraCopyIds || [])
        .map(id => cameraNodes.find(node => node.id === id))
        .filter(node => node && Number.isFinite(node.time));
      if (!cams.length) return null;
      return Math.min(...cams.map(node => node.time));
    })();
    if (groupAnchor !== null && Math.abs(groupAnchor - cutTime) > 0.01) {
      return rejection('schedule-report-stale', { reportCutTime: cutTime, hostGroupStart: groupAnchor });
    }

    // 闭包 id 必须能在 host 中解析；否则宁可不动。
    const shiftPlan = [];
    const seen = new Set();
    const pushShift = (ids, kind) => {
      for (const rawId of ids || []) {
        const id = String(rawId);
        if (seen.has(id)) continue;
        seen.add(id);
        shiftPlan.push({ id, kind });
      }
    };
    pushShift(closure.nodeIds, 'action');
    pushShift(closure.cameraCopyIds, 'camera');
    pushShift(closure.groupIds, 'camera');
    pushShift(closure.captionIds, 'caption');

    const findActionNode = id => {
      for (const track of tracks) {
        const node = (track.nodes || []).find(item => item.id === id);
        if (node) return node;
      }
      return null;
    };
    const resolveShiftNode = ({ id, kind }) => {
      if (kind === 'camera') return cameraNodes.find(node => node.id === id) || null;
      if (kind === 'caption') return subtitles.find(node => node.id === id) || null;
      return findActionNode(id);
    };

    const unresolvedClosureIds = [];
    for (const item of shiftPlan) {
      if (!resolveShiftNode(item)) unresolvedClosureIds.push(item.id);
    }
    if (unresolvedClosureIds.length > 0) {
      return rejection('closure-ids-unresolved', { unresolvedClosureIds });
    }

    const snapshotBefore = this._capture();
    this.snapshotBefore = snapshotBefore;
    this.snapshotAfter = null;
    this.status = 'applying';
    this.receipt = null;

    let stage = 'begin';
    const abortWith = (code, detail = {}) => {
      const error = new Error('transaction-abort:' + code);
      error.abortCode = code;
      error.abortDetail = detail;
      throw error;
    };
    try {
      stage = 'ripple-shift';
      // ① 静态时间 ripple：闭包内动作、相机副本、组窗口、字幕统一 +delta，保持相对间隔。
      const shifted = [];
      if (Math.abs(delta) > EPS) {
        for (const item of shiftPlan) {
          const node = resolveShiftNode(item);
          const before = timeOf(node);
          node.time = round3(before + delta);
          shifted.push({ id: item.id, kind: item.kind, before, after: node.time });
        }
      }
      stage = 'after-shift';
      if (opts.faultInject === 'after-shift') throw new Error('fault-injection:after-shift');

      // ② 幂等 approach walks：W8-7b 支持同一时间窗内多个 mover；每个 mover 独立稳定键，
      // 但共享同一次 ripple、同一个 before/after 快照和同一条撤销历史。
      const movedCut = round3(cutTime + delta);
      const movedEnd = round3(endTime + delta);
      const commonTargetCutId = String(
        opts.targetCutId || report.targetCutId
        || (closure.cameraCopyIds || [])[0]
        || (closure.groupIds || [])[0]
        || report.convergeId,
      );
      const commonTargetKey = opts.targetKey || report.targetKey || null;
      const closureIdSet = new Set((closure.nodeIds || []).map(String));
      const walkResults = [];
      const migratedNodeIds = [];

      for (let planIndex = 0; planIndex < normalizedWalkPlans.length; planIndex += 1) {
        const walkPlan = normalizedWalkPlans[planIndex];
        const planMoverId = walkPlan.moverId;
        const planTrack = tracks.find(track => track.id === planMoverId);
        const planTargetCutId = String(
          walkPlan.targetCutId
          || opts.targetCutIds?.[planMoverId]
          || (normalizedWalkPlans.length === 1 ? commonTargetCutId : `${commonTargetCutId}:${planMoverId}`),
        );
        const planTargetKey = walkPlan.targetKey
          || opts.targetKeys?.[planMoverId]
          || report.targetKeys?.[planMoverId]
          || (normalizedWalkPlans.length === 1
            ? commonTargetKey
            : (commonTargetKey ? `${commonTargetKey}:${planMoverId}` : null));
        const idempotencyTarget = planTargetKey || planTargetCutId;
        const walkKey = buildWalkIdempotencyKey({
          convergeId: report.convergeId,
          moverId: planMoverId,
          targetCutId: idempotencyTarget,
        });
        if (!walkKey) {
          abortWith('walk-key-unresolved', { moverId: planMoverId, targetCutId: planTargetCutId, targetKey: planTargetKey });
        }

        const walkStart = round3(Math.max(0, walkPlan.startTime + delta));
        const arrival = round3(walkPlan.arrival + delta);
        let walkMode = 'replaced-keyed';
        let walkNode = (planTrack.nodes || []).find(node => node.walkIdemKey === walkKey) || null;
        if (!walkNode) {
          const legacyCandidates = (planTrack.nodes || []).filter(node => (
            String(node.type) === 'walk'
            && !node.walkIdemKey
            && (node.convergeId == null || node.convergeId === report.convergeId)
            && durationOf(node) > EPS
            && timeOf(node) >= walkStart - 0.05
            && endTimeOf(node) <= arrival + 0.05
          ));
          if (legacyCandidates.length > 1) {
            abortWith('legacy-walk-ambiguous', {
              moverId: planMoverId,
              candidates: legacyCandidates.map(node => node.id),
            });
          }
          if (legacyCandidates.length === 1) {
            walkNode = legacyCandidates[0];
            walkMode = 'replaced-legacy';
          }
        }
        if (!walkNode) {
          walkMode = 'inserted';
          walkNode = {
            id: normalizedWalkPlans.length === 1 && opts.walkNodeId
              ? opts.walkNodeId
              : generatedId('n'),
            characterId: planMoverId,
            type: 'walk',
            category: 'movement',
            time: walkStart,
            duration: round3(walkPlan.duration),
            intensity: 1.0,
            joints: null,
            transition: 0.35,
            transitionEasing: 'easeInOutCubic',
            label: '行走',
            triggers: [],
          };
          planTrack.nodes.push(walkNode);
        }
        walkNode.type = 'walk';
        walkNode.time = walkStart;
        walkNode.duration = round3(walkPlan.duration);
        if (Array.isArray(walkPlan.path) && walkPlan.path.length >= 2) {
          walkNode.path = clone(walkPlan.path);
        }
        if (Number.isFinite(walkPlan.endFacing)) walkNode.endFacing = walkPlan.endFacing;
        walkNode.convergeId = report.convergeId;
        walkNode.walkRole = WALK_APPROACH_PHASE;
        walkNode.walkConvergeId = report.convergeId;
        walkNode.walkTargetCutId = planTargetCutId;
        if (planTargetKey) walkNode.walkTargetKey = planTargetKey;
        walkNode.walkIdemKey = walkKey;
        planTrack.nodes.sort((a, b) => timeOf(a) - timeOf(b));

        // ③ 几何位置迁移：优先使用规划器显式给出的 migrationNodeIds；
        // 未给定时保持 W8-7 旧规则（闭包内、切点后、与组窗相交且有 position 的非位移节点）。
        const target = Array.isArray(walkPlan.target) ? walkPlan.target : null;
        const migratedForPlan = [];
        const explicitMigrationIds = Array.isArray(walkPlan.migrationNodeIds)
          ? new Set(walkPlan.migrationNodeIds.map(String))
          : null;
        if (target) {
          for (const node of planTrack.nodes) {
            if (node.id === walkNode.id) continue;
            if (explicitMigrationIds) {
              if (!explicitMigrationIds.has(String(node.id))) continue;
            } else {
              if (!closureIdSet.has(String(node.id))) continue;
              if (isMovementNode(node)) continue;
              if (timeOf(node) < arrival - EPS) continue;
              if (!overlaps(node, movedCut, movedEnd)) continue;
            }
            if (!Array.isArray(node.position)) continue;
            node.position = target.slice();
            migratedForPlan.push(node.id);
            migratedNodeIds.push(node.id);
          }
        }

        walkResults.push({
          moverId: planMoverId,
          stepIndex: planIndex,
          walkNodeId: walkNode.id,
          walkKey,
          targetCutId: planTargetCutId,
          targetKey: planTargetKey,
          walkMode,
          walkWindow: { start: walkStart, end: arrival },
          arrival,
          migratedNodeIds: migratedForPlan,
        });
      }
      stage = 'after-walk';
      if (opts.faultInject === 'after-walk') throw new Error('fault-injection:after-walk');
      stage = 'after-migrate';
      if (opts.faultInject === 'after-migrate') throw new Error('fault-injection:after-migrate');

      // ④ 失效过期播放解析缓存（不写 _resolvedTimes）。
      const cleared = this._invalidate();

      // ④b W8-9a：可选外部组合 mutation（如按后移窗口生成配方副本）。
      // 必须在最终快照与复算之前执行；抛错走同一 catch，连同新生成节点整组回滚，
      // 避免“时间已 ripple、镜头副本只生成一半、撤销删不掉新副本”的半截事务。
      let mutationResult = null;
      if (typeof opts.mutate === 'function') {
        stage = 'external-mutation';
        mutationResult = opts.mutate({
          delta,
          cutTime: movedCut,
          endTime: movedEnd,
          originalCutTime: cutTime,
          originalEndTime: endTime,
          walkNodeId: walkResults[0]?.walkNodeId || null,
          walkNodeIds: walkResults.map(item => item.walkNodeId),
          walks: walkResults,
          targetCutId: commonTargetCutId,
          targetKey: commonTargetKey,
          report,
        });
      }

      // ⑤ 复算校验：区间相对组窗口不变、approach walk 恰好一条、投影可生成。
      const mismatches = [];
      const generatedWalkIds = new Set(walkResults.map(item => item.walkNodeId));
      for (const item of shifted) {
        if (generatedWalkIds.has(item.id)) continue;
        const node = resolveShiftNode(item);
        if (!node) { mismatches.push({ id: item.id, reason: 'missing-after-shift' }); continue; }
        const relativeBefore = item.before - cutTime;
        const relativeAfter = timeOf(node) - movedCut;
        if (Math.abs(relativeBefore - relativeAfter) > VERIFY_TOLERANCE) {
          mismatches.push({ id: item.id, reason: 'relative-interval-changed', relativeBefore, relativeAfter });
        }
      }
      let approachWalkCount = 0;
      for (const walkResult of walkResults) {
        const planTrack = tracks.find(track => track.id === walkResult.moverId);
        const keyedApproachWalks = (planTrack?.nodes || []).filter(node => node.walkIdemKey === walkResult.walkKey);
        approachWalkCount += keyedApproachWalks.length;
        if (keyedApproachWalks.length !== 1) {
          mismatches.push({ id: walkResult.walkNodeId, moverId: walkResult.moverId, reason: 'approach-walk-count', approachWalkCount: keyedApproachWalks.length });
        }
        const currentWalk = keyedApproachWalks[0];
        if (currentWalk && Math.abs(timeOf(currentWalk) - walkResult.walkWindow.start) > VERIFY_TOLERANCE) {
          mismatches.push({ id: walkResult.walkNodeId, moverId: walkResult.moverId, reason: 'walk-start-drift', actual: timeOf(currentWalk), expected: walkResult.walkWindow.start });
        }
      }
      let projectionOk = true;
      let projectionDiagnostics = 0;
      try {
        const projection = projectTimeline(host);
        projectionDiagnostics = (projection.diagnostics || []).length;
      } catch (error) {
        projectionOk = false;
        mismatches.push({ id: null, reason: 'projection-failed', error: String(error && error.message || error) });
      }
      stage = 'after-verify';
      if (opts.faultInject === 'after-verify') throw new Error('fault-injection:after-verify');
      if (mismatches.length > 0) throw new Error('post-verify-failed:' + JSON.stringify(mismatches));
      if (!projectionOk) throw new Error('post-verify-projection-failed');

      this.snapshotAfter = this._capture();
      this.status = 'committed';
      this.receipt = {
        ok: true,
        schema: TIMELINE_TRANSACTION_SCHEMA,
        status: 'committed',
        convergeId: report.convergeId,
        moverId,
        moverIds: walkResults.map(item => item.moverId),
        targetCutId: commonTargetCutId,
        targetKey: commonTargetKey,
        walkKey: walkResults[0]?.walkKey || null,
        walkNodeId: walkResults[0]?.walkNodeId || null,
        walkMode: walkResults.length === 1 ? walkResults[0].walkMode : 'batch',
        walkWindow: walkResults[0]?.walkWindow || null,
        walks: walkResults,
        delta,
        shifted,
        migratedNodeIds,
        cleared,
        mutationResult: cloneSafe(mutationResult),
        verification: {
          ok: true,
          shiftedChecked: shifted.length,
          approachWalkCount,
          moverCount: walkResults.length,
          projectionOk,
          projectionDiagnostics,
        },
        undoable: true,
      };
      return clone(this.receipt);
    } catch (error) {
      this._restore(snapshotBefore);
      const cleared = this._invalidate();
      this.status = 'rolled-back';
      const message = String(error && error.message || error);
      if (error && error.abortCode) {
        return {
          ok: false,
          schema: TIMELINE_TRANSACTION_SCHEMA,
          status: 'rolled-back',
          code: error.abortCode,
          stage,
          detail: error.abortDetail || {},
          restored: true,
          cleared,
        };
      }
      return {
        ok: false,
        schema: TIMELINE_TRANSACTION_SCHEMA,
        status: 'rolled-back',
        code: 'transaction-failed',
        stage,
        error: message,
        restored: true,
        cleared,
      };
    }
  }
}

export default TimelineTransaction;