/**
 * W8-2 交换时间内核。
 *
 * 边界约定：
 * - 内部播放仍使用秒；本模块只负责秒、帧、SRT 毫秒时间码、FCPXML 有理秒之间的交换。
 * - 镜头/字幕区间统一采用结束排他语义：[startFrame, endFrameExclusive)。
 * - 同一物理切点只量化一次，避免 start/duration 分别取整后产生相邻帧重叠或缝隙。
 * - 不把播放 rate、UI 刷新节流或浏览器 delta 当成工程 fps。
 */

export const DEFAULT_INTERCHANGE_FPS = 30;

const SRT_TIME_RE = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/;
const TIMECODE_RE = /^(\d{1,2}):(\d{2}):(\d{2})[:.](\d{1,3})$/;

function isFinitePositiveNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function gcd(a, b) {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y) [x, y] = [y, x % y];
  return x || 1;
}

/**
 * 归一化帧率。支持：
 * - 30
 * - "30000/1001"
 * - { numerator: 30000, denominator: 1001 } / { num, den }
 * 返回每秒对应的有理帧数 rateNum/rateDen。
 */
export function normalizeFps(fps = DEFAULT_INTERCHANGE_FPS) {
  if (fps == null) fps = DEFAULT_INTERCHANGE_FPS;

  if (isFinitePositiveNumber(fps)) {
    return { rateNum: fps, rateDen: 1, rational: false };
  }

  if (typeof fps === 'string') {
    const text = fps.trim();
    const slash = text.match(/^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/);
    if (slash) {
      const numerator = Number(slash[1]);
      const denominator = Number(slash[2]);
      if (isFinitePositiveNumber(numerator) && isFinitePositiveNumber(denominator)) {
        return { rateNum: numerator, rateDen: denominator, rational: true };
      }
    }
    const numeric = Number(text);
    if (isFinitePositiveNumber(numeric)) {
      return { rateNum: numeric, rateDen: 1, rational: false };
    }
  }

  if (typeof fps === 'object') {
    const numerator = Number(fps.numerator ?? fps.num ?? fps.rateNum);
    const denominator = Number(fps.denominator ?? fps.den ?? fps.rateDen ?? 1);
    if (isFinitePositiveNumber(numerator) && isFinitePositiveNumber(denominator)) {
      return { rateNum: numerator, rateDen: denominator, rational: denominator !== 1 };
    }
  }

  throw new TypeError(`invalid fps: ${String(fps)}`);
}

/** 秒 → 帧索引（四舍五入到最近帧；调用方负责切点共享量化）。 */
export function secondsToFrames(seconds, fps = DEFAULT_INTERCHANGE_FPS) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) {
    throw new TypeError(`seconds must be finite number, got ${String(seconds)}`);
  }
  if (seconds < 0) throw new RangeError(`seconds must be >= 0, got ${seconds}`);
  const { rateNum, rateDen } = normalizeFps(fps);
  return Math.round((seconds * rateNum) / rateDen);
}

/** 帧索引 → 秒。 */
export function framesToSeconds(frame, fps = DEFAULT_INTERCHANGE_FPS) {
  if (!Number.isInteger(frame) || frame < 0) {
    throw new RangeError(`frame must be non-negative integer, got ${String(frame)}`);
  }
  const { rateNum, rateDen } = normalizeFps(fps);
  return (frame * rateDen) / rateNum;
}

function pad(value, length) {
  return String(Math.trunc(value)).padStart(length, '0');
}

/** 秒 → SRT 时间码 HH:MM:SS,mmm。 */
export function secondsToSrtTime(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    throw new RangeError(`SRT time requires non-negative finite seconds, got ${String(seconds)}`);
  }
  const totalMs = Math.round(seconds * 1000);
  const ms = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const s = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const m = totalMinutes % 60;
  const h = Math.floor(totalMinutes / 60);
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)},${pad(ms, 3)}`;
}

/** SRT/VTT 时间码 → 秒；允许逗号或点作为毫秒分隔符。 */
export function srtTimeToSeconds(value) {
  if (typeof value !== 'string') throw new TypeError('SRT timestamp must be a string');
  const match = value.trim().match(SRT_TIME_RE);
  if (!match) throw new RangeError(`invalid SRT timestamp: ${value}`);
  const [, h, m, s, fraction] = match;
  const ms = Number(fraction.padEnd(3, '0'));
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + ms / 1000;
}

/**
 * 秒 → FCPXML 有理时间字符串。
 * 30fps 第 3 帧为 "3/30s"；24fps 第 114 帧为 "114/24s"。
 * 分数会约分，但不改变结束排他帧对应的物理时间。
 */
export function secondsToFcpxmlTime(seconds, fps = DEFAULT_INTERCHANGE_FPS) {
  const frame = secondsToFrames(seconds, fps);
  const { rateNum, rateDen } = normalizeFps(fps);
  const numerator = frame * rateDen;
  const denominator = rateNum;
  const divisor = gcd(numerator, denominator);
  return `${numerator / divisor}/${denominator / divisor}s`;
}

/** HH:MM:SS:FF 或 HH:MM:SS.FFF → 秒。第一版不支持 drop-frame 分隔符 `;`。 */
export function timecodeToSeconds(value, fps = DEFAULT_INTERCHANGE_FPS) {
  if (typeof value !== 'string') throw new TypeError('timecode must be a string');
  const text = value.trim();
  const match = text.match(TIMECODE_RE);
  if (!match) {
    // 允许已经是 SRT 形式。
    if (SRT_TIME_RE.test(text)) return srtTimeToSeconds(text);
    throw new RangeError(`invalid timecode: ${value}`);
  }
  const [, h, m, s, tail] = match;
  const base = Number(h) * 3600 + Number(m) * 60 + Number(s);
  // 末段两位按帧处理；三位按毫秒处理。
  if (tail.length <= 2) {
    const frame = Number(tail);
    const { rateNum, rateDen } = normalizeFps(fps);
    return base + (frame * rateDen) / rateNum;
  }
  return base + Number(tail.padEnd(3, '0')) / 1000;
}

/**
 * 把一组共享切点量化为帧。相同秒值（含浮点误差容差）复用同一帧，
 * 避免相邻镜头分别量化 start/end 后出现一帧缝隙或重叠。
 */
export function quantizeSharedBoundaries(boundaries, fps = DEFAULT_INTERCHANGE_FPS, epsilon = 1e-6) {
  if (!Array.isArray(boundaries)) throw new TypeError('boundaries must be an array');
  const cache = new Map();
  return boundaries.map((value) => {
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds < 0) {
      throw new RangeError(`boundary must be non-negative finite, got ${String(value)}`);
    }
    for (const [cachedSeconds, frame] of cache) {
      if (Math.abs(cachedSeconds - seconds) <= epsilon) {
        return { seconds, frame, shared: true };
      }
    }
    const frame = secondsToFrames(seconds, fps);
    cache.set(seconds, frame);
    return { seconds, frame, shared: false };
  });
}

/** 校验结束排他区间。 */
export function validateInterval(start, end, label = 'interval') {
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return { ok: false, code: 'non-finite', label, start, end };
  }
  if (start < 0) return { ok: false, code: 'negative-start', label, start, end };
  if (end <= start) return { ok: false, code: 'non-positive-duration', label, start, end };
  return { ok: true };
}

/**
 * 检查已按开始排序的帧区间是否重叠。
 * 结束排他：next.startFrame === prev.endFrame 是合法硬切。
 */
export function findFrameOverlaps(intervals) {
  if (!Array.isArray(intervals)) return [];
  const sorted = intervals
    .map((item, index) => ({ ...item, index }))
    .sort((a, b) => (a.startFrame - b.startFrame) || (a.endFrame - b.endFrame));
  const overlaps = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const current = sorted[i];
    if (current.startFrame < prev.endFrame) {
      overlaps.push({
        code: 'frame-overlap',
        previousIndex: prev.index,
        currentIndex: current.index,
        startFrame: current.startFrame,
        endFrame: Math.min(prev.endFrame, current.endFrame),
      });
    }
  }
  return overlaps;
}

/** 把 start/end 秒区间转换为共享帧区间；不自动合并或重排。 */
export function projectFrameInterval(start, end, fps = DEFAULT_INTERCHANGE_FPS, label = 'interval') {
  const validation = validateInterval(start, end, label);
  if (!validation.ok) return validation;
  const startFrame = secondsToFrames(start, fps);
  const endFrame = secondsToFrames(end, fps);
  if (endFrame <= startFrame) {
    return {
      ok: false,
      code: 'zero-frame-duration',
      label,
      start,
      end,
      startFrame,
      endFrame,
    };
  }
  return {
    ok: true,
    label,
    start,
    end,
    startFrame,
    endFrame,
    durationFrames: endFrame - startFrame,
  };
}
