/**
 * prop-timing-compile.mjs — WP12-H：道具 propScript 时间编译层（纯函数，无 DOM / 无注册表依赖）。
 *
 * 背景（W9-00 / WP09C 口径）：
 *   - `expandPropSteps` 在宏展开期把 `step.at` 写成「动作起点 + 作者偏移秒」。这是作者时间（静态产物），
 *     节点 `duration` 之后被编辑 / W11 自动时长 / playback 策略改变时，道具事件不会跟着身体走。
 *   - 动作身体的姿态由 `playback-time-map.mjs` 把窗口时间 w 映射到源进度 u（legacy/fill/hold-tail/loop
 *     都可能含顿帧 hold 段或变速段）。道具要在「手到达同一姿态」的那一帧出手，必须和身体消费同一张 map。
 *
 * 本模块的语义（v1，相位绑定）：
 *   1. 作者窗口 A = 动作注册表 `meta.duration`（无则退回素材 clip 时长 C）。`step.at` 是作者在
 *      这个规范窗口（默认 legacy 策略）下的偏移秒。
 *   2. 作者相位 u_at = mapWindowToSource(authoredMap(A, legacy), clamp(at, 0, endW)).u；
 *   3. 当前窗口偏移 w = mapSourcePhaseToWindow(currentMap(D, 现在节点的 playback), u_at).arriveW；
 *      若当前窗口内身体走不到该相位（如 hold-tail 提前结束 / 短窗截断在命中前），夹到 map.endW
 *      并给 warning `prop-phase-unreached-clamped-window-end`；
 *   4. 飞行自身时长 / 镜头焦点放手后的墙钟增量（follow 类）**不缩放**：飞行是世界物理秒，
 *      由 `kind:'follow'` 以 anchor 相位落点 + delta 计算（否则 release 会早于落地）。
 *   5. 默认窗口且 legacy 策略（D == A 且 mode == 'legacy'）走恒等快路径：偏移原样返回——
 *      与现行播放逐位一致（包括恰好作者在顿帧窗内的步骤）。
 *   6. 作者偏移超出 [0, A] 时不做相位映射（outOfRange，调用方保持宏展开原时刻）。
 *
 * 边界（不在 v1）：
 *   - loop 策略的相位落点只取第一个周期（与 mapSourcePhaseToWindow 现有契约一致）。
 *   - 仅动作注册表带 `propScript` 预设的武器动作参与编译；无预设动作的显式自定义 prop 键
 *     （walk/wave 上 `prop_spawn=...` 等）没有规范作者窗口，保持绝对偏移。
 */

import {
  compilePlaybackTimeMap,
  mapWindowToSource,
  mapSourcePhaseToWindow,
} from './playback-time-map.mjs?v=202612292140';

export const PROP_TIMING_COMPILE_SCHEMA = 'voxel.prop-timing-compile/v1';

export const PROP_TIMING_WARNINGS = Object.freeze({
  OUT_OF_AUTHORED_WINDOW: 'prop-offset-outside-authored-window',
  PHASE_UNREACHED: 'prop-phase-unreached-clamped-window-end',
});

const EPS = 1e-6;

function finiteNumber(value) {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * 作者窗口 A：注册表 meta.duration 优先（武器动作的作者规范窗口），否则退回素材 clip 时长。
 * @param {object|null} meta
 * @param {number|null} clipDuration
 * @returns {number|null}
 */
export function resolvePropAuthoredWindow(meta, clipDuration) {
  const metaDuration = finiteNumber(meta && meta.duration);
  if (metaDuration !== null && metaDuration > 0) return metaDuration;
  const clip = finiteNumber(clipDuration);
  if (clip !== null && clip > 0) return clip;
  return null;
}

/**
 * 编译一次道具时间上下文（一个动作一个上下文）。
 *
 * @param {object} args
 * @param {string|null} [args.actionType]
 * @param {number|null} args.authoredWindow 作者窗口 A
 * @param {number} args.windowDuration 当前窗口 D（节点/事件时长）
 * @param {number|null} [args.clipDuration] 素材 clip 时长 C
 * @param {number|null} [args.contactPhase] 接触相位 φ（0~1）
 * @param {number|undefined} [args.hitstopSeconds] 顿帧墙钟秒（meta.hitstopSeconds）
 * @param {object|null} [args.playbackPolicy] 当前节点 playback（null → legacy）
 * @returns {object}
 */
export function compilePropTiming(args = {}) {
  const windowDuration = finiteNumber(args.windowDuration);
  const authoredWindow = finiteNumber(args.authoredWindow);
  const clipDuration = finiteNumber(args.clipDuration);
  const contactPhase = finiteNumber(args.contactPhase);
  const hitstopSeconds = finiteNumber(args.hitstopSeconds);
  const playbackPolicy = args.playbackPolicy ?? null;

  const base = {
    schema: PROP_TIMING_COMPILE_SCHEMA,
    ok: false,
    code: null,
    actionType: args.actionType ?? null,
    authoredWindow: authoredWindow !== null && authoredWindow > 0 ? authoredWindow : null,
    windowDuration: windowDuration !== null && windowDuration > 0 ? windowDuration : null,
    clipDuration,
    contactPhase,
    identity: false,
    mode: 'absolute',
    authoredMap: null,
    map: null,
    warnings: [],
  };

  if (windowDuration === null || windowDuration <= 0) {
    return { ...base, code: 'window-duration-invalid' };
  }
  if (authoredWindow === null || authoredWindow <= 0) {
    return { ...base, code: 'authored-window-missing' };
  }

  const metaArg = { hitstopSeconds: hitstopSeconds === null ? undefined : hitstopSeconds };
  const clip = clipDuration !== null && clipDuration > 0 ? clipDuration : null;
  const phi = contactPhase !== null && contactPhase > 0 && contactPhase < 1 ? contactPhase : null;

  // 作者时间基准：规范窗口 + 默认 legacy 策略（作者写 at 时的播放形态）。
  const authoredMap = compilePlaybackTimeMap({
    clipDuration: clip,
    windowDuration: authoredWindow,
    contactPhase: phi,
    policy: null,
    meta: metaArg,
  });
  if (!authoredMap || !authoredMap.ok) {
    return { ...base, code: (authoredMap && authoredMap.code) || 'authored-map-invalid' };
  }

  // 当前播放形态：当前窗口 + 节点 playback（null 归一 legacy）。
  const map = compilePlaybackTimeMap({
    clipDuration: clip,
    windowDuration,
    contactPhase: phi,
    policy: playbackPolicy,
    meta: metaArg,
  });
  if (!map || !map.ok) {
    return { ...base, code: (map && map.code) || 'current-map-invalid' };
  }

  const identity = Math.abs(windowDuration - authoredWindow) <= EPS && map.mode === 'legacy';
  return {
    ...base,
    ok: true,
    identity,
    mode: identity ? 'identity' : 'phase',
    authoredMap,
    map,
  };
}

/**
 * 作者偏移 at → 当前窗口偏移 w。
 *
 * @param {object} compiled `compilePropTiming` 的返回
 * @param {number} at 作者偏移秒（相对动作起点）
 * @returns {{ok:boolean, code:string|null, offsetW:number|null, phase:number|null, clamped:boolean, outOfRange:boolean, warning:string|null}}
 */
export function mapPropOffsetToWindow(compiled, at) {
  if (!compiled || !compiled.ok) {
    return {
      ok: false,
      code: (compiled && compiled.code) || 'prop-timing-not-compiled',
      offsetW: null,
      phase: null,
      clamped: false,
      outOfRange: false,
      warning: null,
    };
  }
  const raw = finiteNumber(at);
  const x = raw === null ? 0 : raw;
  const authoredEnd = compiled.authoredMap.endW;

  if (x < -EPS || x > authoredEnd + EPS) {
    // 作者偏移在规范窗口之外：保持既有绝对偏移，不做相位映射。
    return {
      ok: true,
      code: null,
      offsetW: x,
      phase: null,
      clamped: false,
      outOfRange: true,
      warning: PROP_TIMING_WARNINGS.OUT_OF_AUTHORED_WINDOW,
    };
  }

  const clampedX = Math.max(0, Math.min(authoredEnd, x));
  const phase = mapWindowToSource(compiled.authoredMap, clampedX).u;

  if (compiled.identity) {
    return {
      ok: true,
      code: null,
      offsetW: clampedX,
      phase,
      clamped: false,
      outOfRange: false,
      warning: null,
    };
  }

  const hit = mapSourcePhaseToWindow(compiled.map, phase);
  if (hit && Number.isFinite(hit.arriveW)) {
    return {
      ok: true,
      code: null,
      offsetW: Math.max(0, Math.min(compiled.windowDuration, hit.arriveW)),
      phase,
      clamped: false,
      outOfRange: false,
      warning: null,
    };
  }

  const endW = Number.isFinite(compiled.map.endW) ? compiled.map.endW : compiled.windowDuration;
  return {
    ok: true,
    code: null,
    offsetW: Math.max(0, Math.min(compiled.windowDuration, endW)),
    phase,
    clamped: true,
    outOfRange: false,
    warning: PROP_TIMING_WARNINGS.PHASE_UNREACHED,
  };
}

/**
 * 事件级便捷函数：根据 `propTiming`（offset / follow）计算新的偏移。
 *   - kind 'offset'：返回 { offsetW, ... }（相对动作起点）
 *   - kind 'follow'：返回 { offsetW: anchorOffset + delta, anchorOffsetW, delta }
 *
 * @param {object} compiled
 * @param {{kind?:string, at?:number, delta?:number}} timing
 */
export function resolvePropEventOffset(compiled, timing = {}) {
  const r = mapPropOffsetToWindow(compiled, timing && timing.at);
  if (!r.ok) return r;
  if (timing && timing.kind === 'follow') {
    const delta = finiteNumber(timing.delta) ?? 0;
    return {
      ...r,
      anchorOffsetW: r.offsetW,
      delta,
      offsetW: r.offsetW + delta,
    };
  }
  return { ...r, anchorOffsetW: r.offsetW, delta: 0 };
}