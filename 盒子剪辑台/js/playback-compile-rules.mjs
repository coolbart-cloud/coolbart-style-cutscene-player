/**
 * playback-compile-rules.mjs — WP09-E：播放编译参数解析的纯规则层。
 *
 * 为什么不直接把 lookup 写在这里：动作模块（js/actions/data-action.js）属于
 * action-registry 的加载链，而 action-registry 若被 rules 静态导入会形成
 * action-registry → data-action → rules → action-registry 的循环（ESM TDZ）。
 * 因此本模块只依赖 combat-interaction 的纯相位规则，不碰任何注册表；
 * 注册表查找放在 playback-compile-context.mjs（Node/CLI/describe 与宿主侧使用）。
 */

import {
  contactPhase,
  combatRoleOfMeta,
} from './combat-interaction.mjs?v=202612292140';

export const PLAYBACK_COMPILE_CONTEXT_SCHEMA = 'voxel.playback-compile-context/v1';

function finiteNumber(value) {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function validPhase(value) {
  return Number.isFinite(value) && value > 0 && value < 1;
}

/**
 * 纯规则：已知 meta / registryClip / windowDuration 时解析编译参数。
 *
 * @param {object} sources
 * @param {string|null} sources.key 动作键
 * @param {object|null} sources.meta 动作元数据
 * @param {number|null} sources.registryClip 动作注册表 clip 时长
 * @param {number|null} sources.windowDuration 卡片窗口时长（node.duration）
 * @param {object} [options] { role, clipDurationOverride, contactPhaseOverride }
 */
export function resolvePlaybackCompileArgsFromSources(sources = {}, options = {}) {
  const key = sources.key ?? null;
  const meta = sources.meta ?? null;
  const base = {
    schema: PLAYBACK_COMPILE_CONTEXT_SCHEMA,
    key,
    role: null,
    clipDuration: null,
    clipSource: 'missing',
    contactPhase: null,
    phaseSource: 'missing',
    hitstopSeconds: null,
    meta: null,
    warnings: [],
  };

  if (key === null && !meta) {
    return { ...base, ok: false, reason: 'NODE_REQUIRED' };
  }

  const role = options.role || (meta ? combatRoleOfMeta(meta) : null);
  const windowDuration = finiteNumber(sources.windowDuration);

  // clip 优先级与 combat-playback.resolveNodeCombatTiming 对齐：
  // 调用方显式源时长 > 动作注册表 > meta.duration > 窗口时长。
  const overrideClip = finiteNumber(options.clipDurationOverride);
  const registryClip = finiteNumber(sources.registryClip);
  const metaDuration = finiteNumber(meta?.duration);
  let clipDuration = null;
  let clipSource = 'missing';
  if (overrideClip !== null && overrideClip > 0) {
    clipDuration = overrideClip; clipSource = 'override';
  } else if (registryClip !== null && registryClip > 0) {
    clipDuration = registryClip; clipSource = 'registry';
  } else if (metaDuration !== null && metaDuration > 0) {
    clipDuration = metaDuration; clipSource = 'meta';
  } else if (windowDuration !== null && windowDuration > 0) {
    clipDuration = windowDuration; clipSource = 'window';
  }

  // 相位：显式覆盖 > 战斗角色口径（防守 blockAt 优先）> 普通动作 hitAt。
  let contactPhaseValue = null;
  let phaseSource = 'missing';
  const overridePhase = finiteNumber(options.contactPhaseOverride);
  if (validPhase(overridePhase)) {
    contactPhaseValue = overridePhase; phaseSource = 'override';
  } else if (role === 'attack' || role === 'defense') {
    const phase = contactPhase(role, meta, { fallback: false });
    if (validPhase(phase)) {
      contactPhaseValue = phase;
      if (role === 'defense' && finiteNumber(meta?.blockAt) !== null) phaseSource = 'blockAt';
      else phaseSource = 'hitAt';
    }
  } else if (meta) {
    const hitAt = finiteNumber(meta.hitAt);
    if (validPhase(hitAt)) {
      contactPhaseValue = hitAt; phaseSource = 'hitAt';
    }
  }

  const hitstopSeconds = finiteNumber(meta?.hitstopSeconds);

  const warnings = [];
  if (meta && clipSource === 'window') warnings.push('clip-duration-fallback-window');
  if (meta && (role === 'attack' || role === 'defense') && contactPhaseValue === null) {
    warnings.push('contact-phase-missing');
  }

  const resolved = {
    ...base,
    role,
    clipDuration,
    clipSource,
    contactPhase: contactPhaseValue,
    phaseSource,
    hitstopSeconds,
    meta,
    warnings,
  };

  // 注册表查无此动作：相位与 hitstop 均无权威来源，即使窗口时长可充当 clip，
  // 也不产出看似确定的派生窗口，交由读面显式标注。
  if (!meta) {
    return { ...resolved, ok: false, reason: 'action-meta-missing' };
  }
  if (windowDuration === null || windowDuration <= 0) {
    return { ...resolved, ok: false, reason: 'window-duration-missing' };
  }

  return { ...resolved, ok: true };
}