/**
 * js/stage-context-keys.mjs — WP16-C2：阶段会话上下文键的单一真源。
 *
 * 背景：换组/显式调度覆盖需要把上下文补丁写进 session.defaults 并传给各阶段 planner。
 * 此前同一份键集合在 `playback-stage-session.mjs`（构造期 defaults 白名单）与
 * `macro-playback-pipeline-service.mjs`（SESSION_DEFAULT_KEYS / STAGE_OPTION_KEYS）各写一份，
 * 且后者漏了 targetId / autoMoverFromMemberOrder / walkDuration / from / toward / positions，
 * 导致“浏览器能传、CLI/serve 传不进”的静默能力漂移。
 * 本模块只声明键清单，不执行任何规划算法。
 */

/** 作用域键：机位汇流组窗口，或 WP18-3 显式对白 coverage 作用域。 */
export const STAGE_SCOPE_KEYS = Object.freeze([
  'convergeId', 'group', 'coverageScope', 'coverageWindow', 'coverageScopes',
  'multiScope', 'autoDialogueScopes',
]);

/** 角色绑定键：谁主视角、谁反应。 */
export const STAGE_ROLE_BINDING_KEYS = Object.freeze(['cues', 'roleTracks', 'speakerMap', 'roleLanes']);

/**
 * 调度意图键：与 schedule-auto-orchestration.resolveScheduleIntent 的 options 一一对应。
 * - moverId / targetId：显式走位人与目标（缺 targetId 时取组内另一位成员）；
 * - memberIds：显式成员集合（覆盖组窗口成员）；
 * - walkDuration / from / toward / positions：几何或时长覆盖；
 * - autoMoverFromMemberOrder：false 时禁止“成员顺序推断”（用于强制用户显式选择）；
 * - groupWindow / cutTime / endTime：组窗口覆盖。
 */
export const STAGE_SCHEDULE_INTENT_KEYS = Object.freeze([
  'moverId', 'targetId', 'memberIds', 'walkDuration', 'from', 'toward', 'positions',
  'autoMoverFromMemberOrder', 'groupWindow', 'cutTime', 'endTime',
]);

/** 可在会话创建期作为 defaults 进入的键（session 白名单与 service 白名单共用）。 */
export const STAGE_SESSION_DEFAULT_KEYS = Object.freeze([
  ...STAGE_SCOPE_KEYS,
  ...STAGE_ROLE_BINDING_KEYS,
  ...STAGE_SCHEDULE_INTENT_KEYS,
]);

/** 只读阶段快照里对外展示的上下文键（不把 cues/speakerMap 等大对象抄进快照）。 */
export const STAGE_CONTEXT_SNAPSHOT_KEYS = Object.freeze([
  ...STAGE_SCOPE_KEYS,
  ...STAGE_SCHEDULE_INTENT_KEYS,
]);

export const STAGE_SCHEDULE_INTENT_CONTEXT_KEYS = Object.freeze([
  'moverId', 'targetId', 'memberIds', 'walkDuration', 'autoMoverFromMemberOrder',
]);

/** 从任意 options 中按白名单挑键（undefined 不写）。 */
export function pickStageContextKeys(source, keys = STAGE_CONTEXT_SNAPSHOT_KEYS) {
  const out = {};
  if (!source || typeof source !== 'object') return out;
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

/** 两个值是否语义相同（用于判断显式覆盖是否变化）。 */
export function sameContextValue(a, b) {
  if (a === b) return true;
  if (a == null && b == null) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => String(item) === String(b[index]));
  }
  return false;
}