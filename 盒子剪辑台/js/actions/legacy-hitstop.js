/**
 * legacy-hitstop.js — 手写动作旧顿帧公式与播放 map 源进度解析
 *
 * W11 WP08-B：ground_skimmer / hover_threat / pin_press / hover_parley 原本各自
 * 复制一份 _hitRemap，且 update、getPoseSnapshot 都在“窗口归一进度”上再做顿帧。
 * 新播放内核（playback-time-map）已经把 hold-tail/fill/顿帧编译成分段 map；
 * 若动作模块再 remap 一次，会产生双重冻结/余段压缩。
 *
 * 本模块只保留两个纯口径：
 *  1. legacyHitRemap：无 node.playback map 的旧实时路径，逐字保持旧公式；
 *  2. resolveLegacyActionProgress：有 map 时只返回 map 解出的 raw source u，
 *     无 map 时才回退 legacyHitRemap。
 */

import { compilePlaybackTimeMap, mapWindowToSource } from '../playback-time-map.mjs?v=202612292140';

const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

/**
 * 旧手写动作顿帧重映射。
 * @param {number} progress 窗口归一进度 0~1
 * @param {object} opts
 * @param {number} opts.hitAt 命中/接触相位（源归一）
 * @param {number} opts.seconds 顿帧墙钟秒数
 * @param {number} opts.clipDuration 源片段时长（秒）
 * @returns {number}
 */
export function legacyHitRemap(progress, {
  hitAt = 0.5,
  seconds = 0,
  clipDuration = 1,
} = {}) {
  const p = clamp01(progress);
  const H = Number(hitAt);
  const C = Number(clipDuration);
  const hs = Number(seconds) > 0 && C > 0 ? Number(seconds) / C : 0;
  if (!Number.isFinite(H) || H <= 0 || H >= 1 || hs <= 0 || H + hs >= 1) return p;
  if (p <= H) return p;
  if (p < H + hs) return H;
  return Math.min(1, H + (p - H - hs) * (1 - H) / (1 - H - hs));
}

function validMap(map) {
  return !!map && map.ok !== false && Array.isArray(map.segments) && map.segments.length > 0;
}

/**
 * 解析手写动作当前要求值的源进度。
 *
 * @param {object} opts
 * @param {number} opts.elapsed 当前动作窗口内时间（秒）
 * @param {number} opts.total 当前动作窗口时长 W（秒）
 * @param {number} opts.hitAt 命中相位
 * @param {number} opts.hitstopSeconds 旧内置顿帧秒数（仅无 map 回退使用）
 * @param {number} opts.clipDuration 源片段时长 C（秒）
 * @param {object|null} [opts.playbackTimeMap] 宿主预编译播放 map
 * @param {object|null} [opts.playbackPolicy] 宿主策略；seek 直驱且未给 map 时懒编译
 * @param {object|null} [opts.cacheOwner] 懒编译 map 的缓存宿主（通常是角色 ctx）
 * @returns {number} raw source progress u
 */
export function resolveLegacyActionProgress({
  elapsed = 0,
  total = 0,
  hitAt = 0.5,
  hitstopSeconds = 0,
  clipDuration = 1,
  playbackTimeMap = null,
  playbackPolicy = null,
  cacheOwner = null,
} = {}) {
  let map = validMap(playbackTimeMap) ? playbackTimeMap : null;

  if (!map && playbackPolicy && Number(hitAt) > 0 && Number(hitAt) < 1 && total > 0 && clipDuration > 0) {
    const owner = cacheOwner || {};
    const key = [
      total,
      clipDuration,
      hitAt,
      hitstopSeconds,
      JSON.stringify(playbackPolicy),
    ].join('|');
    if (owner._legacyPbMapKey !== key || !validMap(owner._legacyPbMap)) {
      owner._legacyPbMapKey = key;
      owner._legacyPbMap = compilePlaybackTimeMap({
        clipDuration: Number(clipDuration),
        windowDuration: Number(total),
        contactPhase: Number(hitAt),
        policy: playbackPolicy,
        meta: { hitstopSeconds: Number(hitstopSeconds) },
      });
    }
    if (validMap(owner._legacyPbMap)) map = owner._legacyPbMap;
  }

  if (map) {
    const endW = Number.isFinite(map.endW) && map.endW > 0 ? map.endW : Number(total);
    const w = Math.max(0, Math.min(Number(elapsed) || 0, endW));
    return clamp01(mapWindowToSource(map, w).u);
  }

  const p = Number(total) > 0 ? (Number(elapsed) || 0) / Number(total) : 0;
  return legacyHitRemap(p, { hitAt, seconds: hitstopSeconds, clipDuration });
}
