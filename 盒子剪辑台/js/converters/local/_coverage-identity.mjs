/**
 * 第106轮 W2b：覆盖身份只读对账器。
 *
 * 设计边界：
 * - 不生成宏、不改镜头、不把 covers 机械翻译成 copyOf/lane。
 * - “顺序时间切片”由 sliceIndex/sliceTotal（或动作 extras.coverIndex/Total）表达；
 *   “同刻多机位副本”由 camera.copyOf + lane 表达。
 * - 本模块只把二者映射到最终动作 nodeId，并输出机器可读 issues，供判据、API trace
 *   与后续 W3 critic/repair 使用。W2b 不把这些 issues 升级为转换硬门禁。
 */

const EPS = 1e-6;

function num(v, fallback = null) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function overlapSeconds(aStart, aEnd, bStart, bEnd) {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

function firstCharToken(text) {
  const m = String(text || '').match(/(?:^|[^A-Za-z])([AB])(?=[\u4e00-\u9fff(（\s]|$)/);
  return m ? m[1] : null;
}

/**
 * 把 macro-system.parseMacroLanguage() 的 AST 或 macro IR 展平成动作行。
 * @param {object} macro
 * @returns {Array<{char:string,time:number,duration:number,type:string,nodeId:(string|null)}>}
 */
export function flattenMacroActions(macro) {
  const out = [];
  for (const ch of macro?.characters || []) {
    const char = ch.id || ch.characterId || ch.name || null;
    for (const a of ch.actions || []) {
      if (!a || typeof a !== 'object') continue;
      out.push({
        char,
        time: num(a.time, 0),
        duration: num(a.duration, 0),
        type: a.type || null,
        nodeId: a.nodeId ?? a.nid ?? null,
      });
    }
  }
  return out.sort((a, b) => a.time - b.time || String(a.nodeId).localeCompare(String(b.nodeId)));
}

/**
 * 展平镜头事件；同时兼容解析 AST（cameras）与 macro IR（camera）。
 */
export function flattenMacroCameras(macro) {
  const list = macro?.cameras || macro?.camera || [];
  return list.map((c) => ({
    time: num(c.time, 0),
    duration: num(c.duration, 0),
    type: c.type || null,
    subject: c.subject ?? null,
    copyOf: c.copyOf ?? null,
    lane: c.lane ?? null,
  }));
}

function actionScore(action, win) {
  const aStart = action.time;
  const aDur = Math.max(0, action.duration || 0);
  const aEnd = aStart + aDur;
  const overlap = overlapSeconds(aStart, aEnd, win.start, win.end);
  // face/target 等瞬时事件 duration=0；落在窗内给极小分，不能压过真实表演段。
  if (overlap > EPS) return overlap + Math.min(aDur, 0.05) * 0.001;
  if (aStart >= win.start - EPS && aStart <= win.end + EPS) return 0.001;
  return 0;
}

function selectWindowActions(win, actions) {
  const scored = actions
    .map((action) => {
      let score = actionScore(action, win);
      if (score <= 0) return null;
      if (win.preferredChar && action.char === win.preferredChar) score += 100;
      return { action, score };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score);
  return scored.map((x) => x.action);
}

function normalizeWindow(w, index) {
  const start = num(w.startT ?? w.start ?? w.time, null);
  const end = num(w.endT ?? w.end, null);
  const sliceIndex = num(w.sliceIndex ?? w.coverIndex, null);
  const sliceTotal = num(w.sliceTotal ?? w.coverTotal, null);
  if (start == null || end == null || end <= start || sliceIndex == null || sliceTotal == null) return null;
  const coversRaw = w.covers ?? w.deepKeys?.covers ?? null;
  const covers = coversRaw == null
    ? []
    : String(coversRaw).split(',').map((s) => s.trim()).filter(Boolean);
  return {
    shotNo: num(w.shotNo, index + 1),
    start,
    end,
    duration: end - start,
    actionDuration: num(w.actionDuration, null),
    sliceIndex,
    sliceTotal,
    covers,
    preferredChar: w.preferredChar ?? firstCharToken(w.desc),
  };
}

function groupWindows(windows) {
  const sorted = [...windows].sort((a, b) => a.start - b.start || a.sliceIndex - b.sliceIndex);
  const groups = [];
  let run = null;
  let expected = 1;
  let lastTotal = null;
  let lastEnd = null;
  let lastChar = null;

  const closeRun = () => {
    if (run && run.slices.length) groups.push(run);
    run = null;
  };

  for (const w of sorted) {
    const explicitKey = w.covers.length ? `covers:${[...w.covers].sort().join('|')}` : null;
    const contiguousRun = !run
      || w.sliceIndex === 1
      || w.sliceTotal !== lastTotal
      || w.preferredChar !== lastChar
      || (lastEnd != null && Math.abs(w.start - lastEnd) > 0.35);

    if (explicitKey) {
      // 显式 covers 是更强的来源键；同键窗口归入同一逻辑行为。
      if (!run || run.sourceKey !== explicitKey) {
        closeRun();
        run = { sourceKey: explicitKey, explicitCovers: true, slices: [] };
      }
    } else if (contiguousRun || w.sliceIndex !== expected) {
      closeRun();
      run = { sourceKey: null, explicitCovers: false, slices: [] };
    }

    run.slices.push(w);
    expected = w.sliceIndex + 1;
    lastTotal = w.sliceTotal;
    lastEnd = w.end;
    lastChar = w.preferredChar;
  }
  closeRun();

  // 同 sourceKey 的非连续片段合并为一个组（保留时间顺序），并标记非连续。
  const byKey = new Map();
  const inferred = [];
  for (const g of groups) {
    if (!g.sourceKey) {
      inferred.push(g);
      continue;
    }
    if (!byKey.has(g.sourceKey)) {
      byKey.set(g.sourceKey, { sourceKey: g.sourceKey, explicitCovers: true, slices: [] });
    }
    byKey.get(g.sourceKey).slices.push(...g.slices);
  }
  return [...byKey.values(), ...inferred].map((g, i) => ({
    groupId: g.sourceKey || `slice-run-${i + 1}`,
    sourceRef: g.sourceKey?.startsWith('covers:') ? g.sourceKey.slice('covers:'.length) : null,
    explicitCovers: g.explicitCovers,
    slices: g.slices.sort((a, b) => a.start - b.start || a.sliceIndex - b.sliceIndex),
  }));
}

/**
 * 构建覆盖身份矩阵。
 *
 * @param {object} input
 * @param {Array} input.windows 解析出的切片镜头/动作窗口
 * @param {Array} [input.actions] flattenMacroActions() 结果
 * @param {Array} [input.cameras] flattenMacroCameras() 结果
 * @returns {{groups:Array,issues:Array,counts:object}}
 */
export function buildCoverageIdentity({ windows = [], actions = [], cameras = [] } = {}) {
  const normalized = windows.map(normalizeWindow).filter(Boolean);
  const groups = groupWindows(normalized);
  const issues = [];
  const allNodeIds = new Set(actions.map((a) => a.nodeId).filter(Boolean));

  for (const group of groups) {
    const usedNodes = new Set();
    const windowStarts = [];
    let lastIndex = 0;
    let expectedTotal = group.slices[0]?.sliceTotal ?? null;
    const groupNodeIds = new Set();

    for (const w of group.slices) {
      const candidates = selectWindowActions(w, actions);
      const primary = candidates[0] || null;
      const candidateIds = candidates.map((a) => a.nodeId).filter(Boolean);
      candidateIds.forEach((id) => groupNodeIds.add(id));

      if (!primary) {
        issues.push({
          code: 'slice_action_missing',
          severity: 'warning',
          groupId: group.groupId,
          shotNo: w.shotNo,
          sliceIndex: w.sliceIndex,
          sliceTotal: w.sliceTotal,
          message: `覆盖 ${w.sliceIndex}/${w.sliceTotal} 时间窗内未映射到动作节点`,
        });
      } else {
        if (primary.nodeId) {
          if (usedNodes.has(primary.nodeId)) {
            issues.push({
              code: 'slice_node_reused',
              severity: 'warning',
              groupId: group.groupId,
              nodeId: primary.nodeId,
              message: `同一动作节点 ${primary.nodeId} 被映射到多个顺序切片`,
            });
          }
          usedNodes.add(primary.nodeId);
        }
        if (w.actionDuration != null && primary.duration > 0
          && Math.abs(primary.duration - w.actionDuration) > 0.15) {
          issues.push({
            code: 'slice_duration_drift',
            severity: 'warning',
            groupId: group.groupId,
            nodeId: primary.nodeId,
            expected: w.actionDuration,
            actual: primary.duration,
            message: `切片 ${w.sliceIndex}/${w.sliceTotal} 动作时长 ${primary.duration}s 与分镜 ${w.actionDuration}s 偏差超过 0.15s`,
          });
        }
      }

      if (w.sliceTotal !== expectedTotal) {
        issues.push({
          code: 'slice_total_conflict',
          severity: 'warning',
          groupId: group.groupId,
          shotNo: w.shotNo,
          message: `同一来源组内 total 不一致：${expectedTotal} vs ${w.sliceTotal}`,
        });
        expectedTotal = w.sliceTotal;
      }
      if (w.sliceIndex !== lastIndex + 1) {
        issues.push({
          code: 'slice_index_gap',
          severity: 'warning',
          groupId: group.groupId,
          expected: lastIndex + 1,
          actual: w.sliceIndex,
          message: `切片序号不连续：期望 ${lastIndex + 1}，实际 ${w.sliceIndex}`,
        });
      }
      lastIndex = w.sliceIndex;
      windowStarts.push(w.start);
    }

    const indices = group.slices.map((w) => w.sliceIndex);
    const total = expectedTotal;
    const complete = total != null
      && group.slices.length === total
      && indices.every((v, i) => v === i + 1)
      && usedNodes.size === group.slices.length
      && !issues.some((x) => x.groupId === group.groupId
        && ['slice_action_missing', 'slice_node_reused', 'slice_index_gap', 'slice_total_conflict'].includes(x.code));

    const copyCameras = cameras
      .filter((c) => c.copyOf && groupNodeIds.has(c.copyOf))
      .map((c) => ({ ...c, identityKind: 'simultaneous_copy' }));
    const lanes = [...new Set(copyCameras.map((c) => c.lane).filter((v) => v != null))].sort((a, b) => a - b);

    for (const c of copyCameras) {
      if (!allNodeIds.has(c.copyOf)) {
        issues.push({
          code: 'dangling_copy_of',
          severity: 'error',
          groupId: group.groupId,
          copyOf: c.copyOf,
          message: `copyOf=${c.copyOf} 不指向任何动作节点`,
        });
      }
    }

    group.total = total;
    group.complete = complete;
    group.nodeIds = [...groupNodeIds];
    group.primaryNodeIds = group.slices
      .map((w) => selectWindowActions(w, actions)[0]?.nodeId || null);
    group.copyCameras = copyCameras;
    group.lanes = lanes;
    group.identityKinds = {
      temporalSlices: group.slices.length,
      simultaneousCopies: copyCameras.length,
    };
  }

  const referencedCopyIds = [...new Set(cameras.map((c) => c.copyOf).filter(Boolean))];
  const danglingCopyIds = referencedCopyIds.filter((id) => !allNodeIds.has(id));
  for (const id of danglingCopyIds) {
    if (!issues.some((x) => x.code === 'dangling_copy_of' && x.copyOf === id)) {
      issues.push({ code: 'dangling_copy_of', severity: 'error', copyOf: id, message: `copyOf=${id} 不指向任何动作节点` });
    }
  }

  return {
    mode: normalized.length ? 'slice-windows' : 'no-slice-markers',
    groups,
    issues,
    counts: {
      windows: normalized.length,
      groups: groups.length,
      completeGroups: groups.filter((g) => g.complete).length,
      temporalSlices: groups.reduce((n, g) => n + g.slices.length, 0),
      simultaneousCopies: groups.reduce((n, g) => n + g.copyCameras.length, 0),
      danglingCopyIds,
    },
  };
}

/** 从 storyboard IR 的角色动作 extras.coverIndex/Total 构造切片窗口。 */
export function windowsFromStoryboardIR(sbIr) {
  const shots = (sbIr?.shots || []).map((s) => ({
    start: num(s.at, 0),
    end: num(s.at, 0) + num(s.duration, 0),
    covers: Array.isArray(s.covers) ? s.covers : [],
  }));
  const windows = [];
  for (const ch of sbIr?.characters || []) {
    for (const a of ch.actions || []) {
      const ci = a?.extras?.coverIndex ?? a?.coverIndex;
      const ct = a?.extras?.coverTotal ?? a?.coverTotal;
      if (ci == null || ct == null) continue;
      const start = num(a.time ?? a.at, 0);
      const duration = num(a.duration, 0);
      const hitShot = shots.find((s) => start >= s.start - EPS && start <= s.end + EPS) || null;
      windows.push({
        start,
        end: start + duration,
        actionDuration: duration,
        sliceIndex: ci,
        sliceTotal: ct,
        covers: hitShot?.covers || [],
        preferredChar: ch.id || null,
        desc: a.actionType || a.type || '',
      });
    }
  }
  return windows;
}

/** 从 macro IR（未经宏文本后处理也可）构造动作/镜头输入。 */
export function identityFromIRs(sbIr, macIr) {
  return buildCoverageIdentity({
    windows: windowsFromStoryboardIR(sbIr),
    actions: flattenMacroActions(macIr),
    cameras: flattenMacroCameras(macIr),
  });
}
