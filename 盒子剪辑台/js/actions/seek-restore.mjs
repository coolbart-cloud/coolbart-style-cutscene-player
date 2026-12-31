/**
 * W11 WP-06 回流：seek 时一次性动作恢复目标选择。
 *
 * 真实宏展开后的旧武器动作（throw_light/parry_kick 等）没有 generic=true，
 * 不能只按 generic 事件恢复；同时窗口已结束的动作不能继续把角色留在旧姿态。
 * 本模块只做时间选择，不接触 three/DOM，便于 Node 判据锁定。
 */

const CONTINUOUS_MOVE_TYPES = new Set([
  'character_walk',
  'character_run',
  'character_fly',
  'character_leap_fwd',
  'character_leap_back',
  'character_slide',
]);

export function isContinuousMoveAction(action) {
  if (!action) return false;
  // WP32：带位移标记的一次性位移事件（移动防守等）与旧 6 个持续位移同口径：
  //   seek 位置由 cinematic._fastForwardContinuous 按 path 插值接管，不当作原地一次性动作恢复。
  if (action.displacement === true) return true;
  return CONTINUOUS_MOVE_TYPES.has(action.type);
}

export function seekCharIdOfAction(action = {}) {
  return action.characterId || action.charId || action.id || null;
}

export function isSeekRestorableAction(action) {
  if (!action || typeof action !== 'object') return false;
  if (!action.animState || !seekCharIdOfAction(action)) return false;
  // WP32：连续位移/一次性位移事件不由 seekOneShot 恢复（位置由 _fastForwardContinuous 接管）
  if (isContinuousMoveAction(action)) return false;
  const duration = Number(action.duration);
  return Number.isFinite(duration) && duration > 0;
}

/**
 * @param {Array<{time:number,action:object}>} pastEvents
 * @param {number} t seek 时间
 * @returns {{active:Array<{charId:string,windowElapsed:number,action:object,start:number,end:number}>,
 *           ended:Array<{charId:string,action:object,start:number,end:number}>}}
 */
export function selectSeekOneShotTargets(pastEvents, t) {
  const time = Number(t);
  const active = new Map();
  const ended = new Map();
  // 只有持续位移会接管角色本体状态；prop_fly 等道具事件虽有时长，但不能抑制角色动作恢复。
  const moveActive = new Set();
  if (!Number.isFinite(time) || !Array.isArray(pastEvents)) {
    return { active: [], ended: [] };
  }

  for (const event of pastEvents) {
    const action = event?.action;
    const charId = seekCharIdOfAction(action);
    const start = Number(event?.time);
    const duration = Number(action?.duration);
    if (!charId || !Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) continue;
    const end = start + duration;
    const inWindow = time >= start && time < end;

    if (isContinuousMoveAction(action) && inWindow) {
      moveActive.add(charId);
    }

    if (!isSeekRestorableAction(action)) continue;

    // WP43-3：持续固定姿态（lie_down/kneel_cough/pant_on_knee/fall_back_stiff/hang_off_edge）
    // 在名义时长窗结束后播放态仍保持末姿态，seek 也必须按 t-start 恢复同一姿态；只有普通一次性动作才收尾回 idle。
    const hold = action.seekHold === true;
    if (inWindow || (hold && time >= end)) {
      active.set(charId, { charId, start, end, action, windowElapsed: Math.max(0, time - start) });
      ended.delete(charId);
    } else if (time >= end) {
      ended.set(charId, { charId, start, end, action });
      active.delete(charId);
    }
  }

  for (const charId of moveActive) {
    active.delete(charId);
    ended.delete(charId);
  }

  return {
    active: [...active.values()],
    ended: [...ended.values()],
  };
}
