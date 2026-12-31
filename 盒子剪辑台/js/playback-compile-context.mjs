/**
 * playback-compile-context.mjs — WP09-F/E：节点 → 播放时间映射编译参数的统一入口。
 *
 * 规则本体在 playback-compile-rules.mjs（纯函数，动作模块可直接用，不形成注册表循环）；
 * 本文件只负责用动作注册表 / 节点元数据解析 (node, role)，供 CLI、serve、timeline describe、
 * cut-player 宿主与 combat-playback 共用。
 */

import { getActionMeta } from './node-registry.js?v=202612292140';
import { getDuration } from './actions/action-registry.js?v=202612292140';
import { resolvePlaybackCompileArgsFromSources } from './playback-compile-rules.mjs?v=202612292140';

export { PLAYBACK_COMPILE_CONTEXT_SCHEMA } from './playback-compile-rules.mjs?v=202612292140';
export const LEGACY_POLICY_UNCONSUMED_WARNING = 'legacy-route-policy-not-consumed';
export { resolvePlaybackCompileArgsFromSources };

/**
 * 旧四动作（genericDispatch !== true）在浏览器侧走 cinematic 专用分支，
 * _attachPlaybackPolicies 会跳过它们；若节点仍写有非 legacy playback，
 * 读面必须显式告知“策略不会被当前运行时消费”，避免 AI 把 compiled 窗口当生效状态。
 */
export function isLegacyPolicyUnconsumed(node, meta) {
  if (!meta || meta.genericDispatch === true) return false;
  const playback = node && typeof node === 'object' ? node.playback : null;
  const mode = playback && typeof playback === 'object' ? playback.mode : null;
  return typeof mode === 'string' && mode.length > 0 && mode !== 'legacy';
}

/** 与 cut-player.frameActionKey / combat-playback.actionKeyOfCombatNode 同口径。 */
export function actionKeyOfNode(node) {
  if (!node || typeof node !== 'object') return null;
  return node.animState || node.type || node.action || node.actionType || null;
}

function finiteNumber(value) {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * 解析单个动作节点的播放编译上下文。
 * 返回结构见 playback-compile-rules.mjs；未注册动作返回 ok:false/action-meta-missing，不抛异常。
 */
export function resolvePlaybackCompileArgs(node, options = {}) {
  if (!node || typeof node !== 'object') {
    return resolvePlaybackCompileArgsFromSources({}, options);
  }
  const key = actionKeyOfNode(node);
  const meta = key ? (getActionMeta(key) || null) : null;
  const registryClip = key ? finiteNumber(getDuration(key)) : null;
  const resolved = resolvePlaybackCompileArgsFromSources({
    key,
    meta,
    registryClip,
    windowDuration: node.duration,
  }, options);
  if (!isLegacyPolicyUnconsumed(node, meta)) return resolved;
  return {
    ...resolved,
    warnings: [...(Array.isArray(resolved.warnings) ? resolved.warnings : []), LEGACY_POLICY_UNCONSUMED_WARNING],
  };
}