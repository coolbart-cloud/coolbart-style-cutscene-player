/**
 * playback-time-map.mjs — W11 播放时间映射内核（唯一真源）
 *
 * 三层时间模型（本文件为唯一真源）：
 *   W 窗口时间：节点在时间线上的 duration（秒），时间线投影/拖拽/字幕/W9 锁的真源。
 *   u 表演源进度：动作自身 clip 的归一化进度 [0,1]（或 loop 的周期进度）。
 *   派生事件窗：contactWindow（命中/接触到达的窗口时刻）、freezeWindow（顿帧墙钟段）、
 *               tailStartW（表演源播完、余窗开始的时刻）。
 *
 * 设计约束：
 *   - 纯函数、无 DOM/THREE/fs/全局可变状态，可被 Node 判据与浏览器同时消费。
 *   - 无 node.playback 的旧工程 = legacy 模式，数值与 data-action.js 旧 hitRemap 逐位等价
 *     （现网 hitAt∈(0,1)、hsNorm=0.10/clipDur，且 hitAt+hsNorm<1）。
 *   - 任何非法输入返回 { ok:false, code, segments:[] }，不抛异常、不产生 NaN/负长度段。
 *
 * 段（segment）：
 *   { w0,w1, u0,u1, kind:'play'|'hold' }
 *   play：窗口 [w0,w1] 内源进度线性 u0→u1；hold：源进度恒定 u0（顿帧/定格）。
 */

export const PLAYBACK_POLICY_MODES = ['legacy', 'fill', 'hold-tail', 'loop'];
export const PLAYBACK_TAIL_MODES = ['hold-last', 'idle'];

/** R7/W11 默认顿帧墙钟秒数（D4：统一 0.10s；动作元数据 hitstopSeconds 可覆盖）。 */
export const DEFAULT_HITSTOP_SEC = 0.10;

/** loop 模式保护：窗口内周期数超过该值视为异常（防超长 duration/极短 clip 造段爆炸）。 */
export const LOOP_CYCLE_LIMIT = 1000;

const EPS = 1e-9;

function clamp01(v) {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function isPosFinite(v) {
  return Number.isFinite(v) && v > 0;
}

/**
 * 把任意 node.playback / 动作元数据收敛成稳定策略描述符。
 * 不合法字段丢弃并回落默认；不抛异常。
 *
 * @param {object|null|undefined} raw  node.playback
 * @param {object} [meta] 动作注册表元数据（可选 hitstopSeconds 覆盖）
 * @returns {{ok:boolean, policy:{mode:string,rate:number,hitstopSeconds:number,tail:string}, warnings:string[]}}
 */
export function normalizePlaybackPolicy(raw, meta = {}) {
  const warnings = [];
  const src = (raw && typeof raw === 'object') ? raw : {};

  let mode = typeof src.mode === 'string' ? src.mode : 'legacy';
  if (!PLAYBACK_POLICY_MODES.includes(mode)) {
    warnings.push(`playback-mode-unknown:${String(mode)}`);
    mode = 'legacy';
  }

  let rate = Number(src.rate);
  if (!Number.isFinite(rate) || rate <= 0) {
    if (src.rate !== undefined) warnings.push('playback-rate-invalid');
    rate = 1;
  } else if (rate > 8) {
    warnings.push('playback-rate-clamped');
    rate = 8;
  }

  let hs;
  if (src.hitstopSeconds !== undefined && src.hitstopSeconds !== null) {
    hs = Number(src.hitstopSeconds);
  } else if (meta && Number.isFinite(Number(meta.hitstopSeconds))) {
    hs = Number(meta.hitstopSeconds);
  } else {
    hs = DEFAULT_HITSTOP_SEC;
  }
  if (!Number.isFinite(hs) || hs < 0) {
    warnings.push('playback-hitstop-invalid');
    hs = DEFAULT_HITSTOP_SEC;
  } else if (hs > 1) {
    warnings.push('playback-hitstop-clamped');
    hs = 1;
  }

  let tail = typeof src.tail === 'string' ? src.tail : 'hold-last';
  if (!PLAYBACK_TAIL_MODES.includes(tail)) {
    warnings.push(`playback-tail-unknown:${String(tail)}`);
    tail = 'hold-last';
  }

  return { ok: warnings.length === 0, policy: { mode, rate, hitstopSeconds: hs, tail }, warnings };
}

/** 策略签名：只含影响时间映射的字段，稳定 JSON（供 W10 烘焙指纹/判据）。 */
export function playbackPolicySignature(policy) {
  const p = (policy && typeof policy === 'object') ? policy : {};
  const normalized = normalizePlaybackPolicy(p).policy;
  return JSON.stringify([normalized.mode, normalized.rate, normalized.hitstopSeconds, normalized.tail]);
}

/**
 * W11 WP-05：编辑命令的严格校验。与 normalizePlaybackPolicy 的“宽容回落/夹紧”不同，
 * 命令层越界必须零写入并返回 field/value；持久化读盘则使用 sanitizeStoredPlayback。
 *
 * @returns {{ok:true, policy:object|null}|{ok:false,code:string,field:string,value:unknown}}
 *   policy=null 表示清除策略（legacy 不落盘）。
 */
export function validatePlaybackPolicyInput(raw) {
  if (raw === null || raw === undefined) return { ok: true, policy: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, code: 'playback-invalid', field: 'playback', value: raw };
  }
  const mode = raw.mode;
  if (mode === 'legacy') return { ok: true, policy: null };
  if (!PLAYBACK_POLICY_MODES.includes(mode) || mode === 'legacy') {
    return { ok: false, code: 'playback-invalid', field: 'mode', value: mode };
  }
  if (raw.rate !== undefined) {
    const rate = Number(raw.rate);
    if (!Number.isFinite(rate) || rate <= 0 || rate > 8) {
      return { ok: false, code: 'playback-invalid', field: 'rate', value: raw.rate };
    }
  }
  if (raw.hitstopSeconds !== undefined && raw.hitstopSeconds !== null) {
    const hs = Number(raw.hitstopSeconds);
    if (!Number.isFinite(hs) || hs < 0 || hs > 1) {
      return { ok: false, code: 'playback-invalid', field: 'hitstopSeconds', value: raw.hitstopSeconds };
    }
  }
  if (raw.tail !== undefined && !PLAYBACK_TAIL_MODES.includes(raw.tail)) {
    return { ok: false, code: 'playback-invalid', field: 'tail', value: raw.tail };
  }
  const { policy } = normalizePlaybackPolicy(raw);
  return { ok: true, policy };
}

/**
 * W11 WP-05：读盘 sidecar 清洗。非法策略整体丢弃并回落 legacy，同时给出 warning code。
 * 与命令校验的区别：未知/越界旧文件不能阻断工程载入。
 */
export function sanitizeStoredPlayback(raw) {
  if (raw === null || raw === undefined) return { policy: null, warning: null };
  const checked = validatePlaybackPolicyInput(raw);
  if (!checked.ok) {
    return { policy: null, warning: 'playback-fallback' };
  }
  if (!checked.policy || checked.policy.mode === 'legacy') {
    return { policy: null, warning: null };
  }
  return { policy: checked.policy, warning: null };
}

function makeSeg(w0, w1, u0, u1, kind) {
  return { w0, w1, u0, u1, kind };
}

function validPhase(phase) {
  return Number.isFinite(phase) && phase > 0 && phase < 1;
}

/** 无有效命中相位时的整段播放。 */
function plainPlay(D) {
  return {
    segments: [makeSeg(0, D, 0, 1, 'play')],
    endW: D,
    tailStartW: null,
    contactWindow: null,
    freezeWindow: null,
  };
}

/**
 * 编译时间映射。
 *
 * @param {object} args
 * @param {number} args.windowDuration 窗口时长 D（秒，>0）
 * @param {number} [args.clipDuration] 表演源 clip 时长 C（秒，>0；legacy 顿帧归一化需要）
 * @param {number|null} [args.contactPhase] 命中/接触源相位 φ∈(0,1)，无则 null
 * @param {object} [args.policy] node.playback（缺省 legacy）
 * @returns {object} map（见文件头；失败时 ok:false 且 segments:[]）
 */
export function compilePlaybackTimeMap(args = {}) {
  const D = Number(args.windowDuration);
  const C = args.clipDuration === undefined || args.clipDuration === null ? NaN : Number(args.clipDuration);
  const phi = validPhase(Number(args.contactPhase)) ? Number(args.contactPhase) : null;
  const { policy } = normalizePlaybackPolicy(args.policy, args.meta || {});
  const { mode, rate, hitstopSeconds: hsWall, tail } = policy;

  const base = {
    ok: true,
    code: null,
    mode,
    windowDuration: Number.isFinite(D) ? D : null,
    clipDuration: Number.isFinite(C) ? C : null,
    contactPhase: phi,
    rate,
    hitstopSeconds: hsWall,
    tail,
    segments: [],
    endW: 0,
    tailStartW: null,
    contactWindow: null,
    freezeWindow: null,
  };

  if (!isPosFinite(D)) {
    return { ...base, ok: false, code: 'window-duration-invalid' };
  }

  // loop：周期循环，无命中冻结概念。
  if (mode === 'loop') {
    if (!isPosFinite(C)) {
      return { ...base, ok: false, code: 'clip-duration-invalid' };
    }
    const cycle = C / rate;
    const cycles = D / cycle;
    if (cycles > LOOP_CYCLE_LIMIT) {
      return { ...base, ok: false, code: 'loop-cycle-limit', endW: D };
    }
    const segments = [];
    let w = 0;
    while (w < D - EPS) {
      const w1 = Math.min(D, w + cycle);
      const u1 = clamp01((w1 - w) / cycle);
      segments.push(makeSeg(w, w1, 0, u1, 'play'));
      w = w1;
    }
    return { ...base, segments, endW: D };
  }

  // 其余模式都需要有效 clip；legacy 缺 clip 时退化为无顿帧整段播放（不 NaN）。
  if (!isPosFinite(C)) {
    if (mode === 'legacy') {
      return { ...base, code: 'clip-duration-invalid', ...plainPlay(D) };
    }
    return { ...base, ok: false, code: 'clip-duration-invalid' };
  }

  // legacy：与手写动作旧 hitRemap 同一条公式；hsWall 已按 policy → meta → 默认值归一。
  if (mode === 'legacy') {
    if (phi === null) return { ...base, ...plainPlay(D) };
    // 显式夹紧：旧公式在 hitAt+hsNorm>=1 时分母 <=0（B-08）；现网数据不触发，夹紧不改现值。
    const hsNorm = Math.min(hsWall / C, 1 - phi);
    const arriveW = phi * D;
    const freezeEndW = arriveW + hsNorm * D;
    const segments = [makeSeg(0, arriveW, 0, phi, 'play')];
    if (freezeEndW > arriveW + EPS) {
      segments.push(makeSeg(arriveW, freezeEndW, phi, phi, 'hold'));
    }
    if (D - freezeEndW > EPS) {
      segments.push(makeSeg(freezeEndW, D, phi, 1, 'play'));
    } else if (segments[segments.length - 1].w1 < D - EPS) {
      segments[segments.length - 1].w1 = D;
    }
    return {
      ...base,
      segments,
      endW: D,
      contactWindow: arriveW,
      freezeWindow: hsNorm > EPS ? { start: arriveW, end: Math.min(D, freezeEndW) } : null,
    };
  }

  // fill：命中时刻固定 φD，冻结固定墙钟 hs，冻结后剩余源压缩进余窗；源始终铺满 D。
  if (mode === 'fill') {
    if (phi === null) return { ...base, ...plainPlay(D) };
    const arriveW = phi * D;
    const freezeEndW = Math.min(D, arriveW + hsWall);
    const segments = [makeSeg(0, arriveW, 0, phi, 'play')];
    if (freezeEndW > arriveW + EPS) {
      segments.push(makeSeg(arriveW, freezeEndW, phi, phi, 'hold'));
    }
    if (D - freezeEndW > EPS) {
      segments.push(makeSeg(freezeEndW, D, phi, 1, 'play'));
    } else {
      // 冻结吃掉全部余窗：末段铺到 D（hold 或把最后一段 w1 补齐）。
      const last = segments[segments.length - 1];
      if (last.kind === 'hold') last.w1 = D;
      else last.w1 = D;
    }
    return {
      ...base,
      segments,
      endW: D,
      contactWindow: arriveW,
      freezeWindow: hsWall > EPS && arriveW < D ? { start: arriveW, end: freezeEndW } : null,
    };
  }

  // hold-tail：原生速率表演 + 固定顿帧；表演结束后按 tail 决定定格余窗或提前结束。
  // mode === 'hold-tail'
  if (phi === null) {
    // 无命中相位：表演时长 P=C/rate，余窗同理。
    const perform = C / rate;
    if (perform >= D - EPS) {
      return { ...base, segments: [makeSeg(0, D, 0, clamp01(D / perform), 'play')], endW: D };
    }
    const segments = [makeSeg(0, perform, 0, 1, 'play')];
    if (tail === 'hold-last' && D - perform > EPS) {
      segments.push(makeSeg(perform, D, 1, 1, 'hold'));
      return { ...base, segments, endW: D, tailStartW: perform };
    }
    return { ...base, segments, endW: perform, tailStartW: perform };
  }

  const preW = phi * C / rate;
  const postW = (1 - phi) * C / rate;
  const performW = preW + hsWall + postW;

  // 窗口装得下完整表演：按原生速率排，余窗定格/空闲。
  if (performW <= D + EPS) {
    const freezeEndW = preW + hsWall;
    const segments = [makeSeg(0, preW, 0, phi, 'play')];
    if (hsWall > EPS) segments.push(makeSeg(preW, freezeEndW, phi, phi, 'hold'));
    if (postW > EPS) segments.push(makeSeg(freezeEndW, freezeEndW + postW, phi, 1, 'play'));
    const tailStartW = freezeEndW + postW; // = performW（hs=0 时同样成立）
    if (tail === 'hold-last' && D - tailStartW > EPS) {
      segments.push(makeSeg(tailStartW, D, 1, 1, 'hold'));
      return {
        ...base, segments, endW: D, tailStartW,
        contactWindow: preW,
        freezeWindow: hsWall > EPS ? { start: preW, end: freezeEndW } : null,
      };
    }
    return {
      ...base, segments, endW: tailStartW, tailStartW,
      contactWindow: preW,
      freezeWindow: hsWall > EPS ? { start: preW, end: freezeEndW } : null,
    };
  }

  // 窗口不足：命中前按原生速率（若命中点本身超出 D，则源在窗内走不到 φ）；
  // 冻结夹进余窗；命中后剩余源压缩进 [freezeEnd, D]。
  if (preW >= D - EPS) {
    // 原生速率下 D 秒到达的源进度 = D*rate/C（不超过 φ，因为 preW>=D）。
    const uEnd = clamp01(D * rate / C);
    return {
      ...base,
      segments: [makeSeg(0, D, 0, Math.min(uEnd, phi), 'play')],
      endW: D,
      tailStartW: null,
      contactWindow: null,
      freezeWindow: null,
    };
  }

  const freezeEndW = Math.min(D, preW + hsWall);
  const segments = [makeSeg(0, preW, 0, phi, 'play')];
  if (freezeEndW > preW + EPS) {
    segments.push(makeSeg(preW, freezeEndW, phi, phi, 'hold'));
  }
  if (D - freezeEndW > EPS) {
    segments.push(makeSeg(freezeEndW, D, phi, 1, 'play'));
  } else {
    const last = segments[segments.length - 1];
    last.w1 = D;
  }
  return {
    ...base,
    segments,
    endW: D,
    tailStartW: null,
    contactWindow: preW,
    freezeWindow: hsWall > EPS && preW < D ? { start: preW, end: freezeEndW } : null,
  };
}

/**
 * 窗口偏移 w → 源进度与段状态。
 * @returns {{u:number, held:boolean, ended:boolean, segmentIndex:number}}
 */
export function mapWindowToSource(map, w) {
  if (!map || map.ok === false || !Array.isArray(map.segments) || map.segments.length === 0) {
    return { u: 0, held: false, ended: false, segmentIndex: -1 };
  }
  const D = map.endW;
  let x = Number(w);
  if (!Number.isFinite(x)) x = 0;
  const ended = x >= D - EPS;
  x = Math.max(0, Math.min(D, x));

  let idx = 0;
  for (let i = 0; i < map.segments.length; i++) {
    const s = map.segments[i];
    if (x >= s.w0 - EPS && x <= s.w1 + EPS) { idx = i; break; }
    if (x > s.w1) idx = i;
  }
  const s = map.segments[Math.min(idx, map.segments.length - 1)];
  const span = s.w1 - s.w0;
  let u;
  if (s.kind === 'hold' || span <= EPS) {
    u = s.u0;
  } else {
    const t = clamp01((x - s.w0) / span);
    u = s.u0 + (s.u1 - s.u0) * t;
  }
  return { u: clamp01(u), held: s.kind === 'hold', ended, segmentIndex: idx };
}

/**
 * 源相位 φ → 首次到达它的窗口时刻；冻结窗一并返回。
 * 对 loop 只取第一个周期。
 * @returns {{arriveW:number, freezeStart:number|null, freezeEnd:number|null}|null}
 */
export function mapSourcePhaseToWindow(map, phase) {
  if (!map || map.ok === false || !Array.isArray(map.segments)) return null;
  const u = clamp01(Number(phase));
  for (const s of map.segments) {
    if (s.kind === 'play' && u >= s.u0 - EPS && u <= s.u1 + EPS && s.u1 - s.u0 > EPS) {
      const t = (u - s.u0) / (s.u1 - s.u0);
      return {
        arriveW: s.w0 + t * (s.w1 - s.w0),
        freezeStart: map.freezeWindow ? map.freezeWindow.start : null,
        freezeEnd: map.freezeWindow ? map.freezeWindow.end : null,
      };
    }
    if (s.kind === 'hold' && Math.abs(u - s.u0) <= EPS) {
      return {
        arriveW: s.w0,
        freezeStart: map.freezeWindow ? map.freezeWindow.start : s.w0,
        freezeEnd: map.freezeWindow ? map.freezeWindow.end : s.w1,
      };
    }
  }
  // u=1 且末段为定格 hold：到达 1 的时刻是该 hold 段起点。
  const last = map.segments[map.segments.length - 1];
  if (last && Math.abs(u - 1) <= EPS && last.kind === 'hold') {
    return {
      arriveW: last.w0,
      freezeStart: map.freezeWindow ? map.freezeWindow.start : null,
      freezeEnd: map.freezeWindow ? map.freezeWindow.end : null,
    };
  }
  return null;
}

/** 当前窗口位置的源播放速率（源秒/墙钟秒）；hold 段为 0。 */
export function sampleRateAt(map, w) {
  if (!map || map.ok === false || !Number.isFinite(map.clipDuration)) return 0;
  const { u, segmentIndex } = mapWindowToSource(map, w);
  const s = map.segments[segmentIndex];
  if (!s || s.kind === 'hold') return 0;
  const wSpan = s.w1 - s.w0;
  if (wSpan <= EPS) return 0;
  return map.clipDuration * (s.u1 - s.u0) / wSpan;
}
