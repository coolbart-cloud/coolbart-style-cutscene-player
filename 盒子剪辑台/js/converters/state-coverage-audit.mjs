/**
 * state-coverage-audit.mjs — 跨镜状态快照 / 主体覆盖对账 / 过肩配对（第84轮 E3 · W84-1/W84-2）
 * ============================================================================
 * 存在理由（工单-第84轮 F1/F3/F4）：
 *   · continuityCheck 原只查时序/节拍/动作下标，无角色跨镜状态核对；
 *   · C 链无主体覆盖对账（窗口内动作角色可能无镜头覆盖）；
 *   · 过肩镜头无成对反向校验。
 *
 * 【纪律】
 *   · 纯代码、零 IO、零 LLM：本模块只观测既有字段并报项，不替 LLM 猜值、不补镜头、
 *     不回写修改入参 IR（快照全部落在新建对象上）。
 *   · 状态结构只复用既有键：subject / facing / startFacing / handProps / position /
 *     target（身份锚点 subject、空间锚点 position/target）；不新增宏 Node 键、不造宏字段。
 *   · 窗口口径与 motionAnnotate 一致：半开区间 [镜头起幅, 下一镜头起幅)。
 *   · 报项分级：continuity=跨镜连续性；conformance=主体覆盖；axis=过肩越轴；pair=过肩配对。
 *
 * 两条链路各自的视图：
 *   · 分镜 IR（A 链 storyboard-ir）：shots[].at/subject/extras；actions[]._charIndex/at/extras；
 *     characters[].pos。
 *   · 宏 IR（C 链 macro-ir）：camera[].time/subject/subjects/group/over/target/shotType/type；
 *     characters[].position；characters[].actions[].time/facing/startFacing/handProps/target。
 */

/** 状态快照允许出现的键（单一真源；判据从此导入，不在判据层另列清单）。 */
export const STATE_KEYS = Object.freeze(['subject', 'facing', 'startFacing', 'handProps', 'position', 'target']);

/** 过肩景别取值（IR 大写规范键 / 宏小写键 / 别名 ots 三种口径归一）。 */
const OTS_SHOT_TYPES = Object.freeze(['over_shoulder', 'ots']);

/** 角色下标 → 身份键（0=A, 1=B…）。身份锚点复用该键，不新增身份键。 */
export function charIdOf(index) {
  return String.fromCharCode(65 + index);
}

function num(v) {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

function vec3(v) {
  if (!Array.isArray(v) || v.length !== 3) return null;
  const a = v.map(num);
  return a.every(x => x !== null) ? a : null;
}

/** "A,B" → ['A','B']；空/非法 → []（不猜）。 */
export function splitSubjects(raw) {
  if (!raw || typeof raw !== 'string') return [];
  return raw.split(',').map(s => s.trim()).filter(Boolean);
}

/** 窗口半开区间 [start, end)，与 motionAnnotate 同一口径。 */
function windowOf(shots, i, timeKey) {
  const s = shots[i];
  const start = (s && typeof s[timeKey] === 'number') ? s[timeKey] : 0;
  const next = shots[i + 1];
  const end = (next && typeof next[timeKey] === 'number') ? next[timeKey] : Infinity;
  return { start, end };
}

/** 归一化手持物：缺侧记 undefined；不填 inherit/空手以外的臆造值。 */
function normalizeHandProps(handProps, handLeft, handRight) {
  let left, right;
  if (handProps && typeof handProps === 'object') {
    left = handProps.left;
    right = handProps.right;
  } else if (handLeft != null || handRight != null) {
    left = handLeft;
    right = handRight;
  } else {
    return undefined;
  }
  const clean = v => (v === null || v === '' ? null : v);
  left = clean(left);
  right = clean(right);
  if (left == null && right == null) return undefined;
  return { left, right };
}

/** 从分镜动作 extras 提取状态字段（A 链视图；face/face_start 为既有别名槽）。 */
function storyboardActionState(action) {
  const ex = (action && action.extras) || {};
  const entry = {};
  const facing = num(ex.facing ?? ex.face);
  if (facing !== null) entry.facing = facing;
  const startFacing = num(ex.startFacing ?? ex.face_start);
  if (startFacing !== null) entry.startFacing = startFacing;
  const handProps = normalizeHandProps(ex.handProps, ex.hand_left, ex.hand_right);
  if (handProps) entry.handProps = handProps;
  if (action && typeof action.target === 'string' && action.target) entry.target = action.target;
  return entry;
}

/** 从宏动作提取状态字段（C 链视图；键即 macro IR 既有 act 键）。 */
function macroActionState(action) {
  const entry = {};
  const facing = num(action.facing);
  if (facing !== null) entry.facing = facing;
  const startFacing = num(action.startFacing);
  if (startFacing !== null) entry.startFacing = startFacing;
  const handProps = normalizeHandProps(action.handProps);
  if (handProps) entry.handProps = handProps;
  if (action && typeof action.target === 'string' && action.target) entry.target = action.target;
  return entry;
}

/** 只保留 STATE_KEYS 内的键（防御：快照不夹带新造字段）。 */
function sanitizeEntry(entry) {
  const out = {};
  for (const k of STATE_KEYS) {
    if (entry[k] !== undefined) out[k] = entry[k];
  }
  return out;
}

// ──────────────────────────────────────────────────────────────────────────
// A 链 · 分镜 IR 视图
// ──────────────────────────────────────────────────────────────────────────

/** 镜头窗口内的动作角色（分镜 IR）。 */
function storyboardActionsInWindow(ir, i) {
  const shots = Array.isArray(ir.shots) ? ir.shots : [];
  const { start, end } = windowOf(shots, i, 'at');
  return (ir.actions || []).filter(a =>
    typeof a.at === 'number' && a.at >= start && a.at < end);
}

/** 本镜镜头覆盖的角色键集合（分镜 IR）。subject 缺省/center 不缩成单人覆盖。 */
function storyboardCoverSet(shot) {
  const set = new Set();
  if (shot.subject && shot.subject !== 'center') set.add(String(shot.subject));
  for (const s of splitSubjects(shot.extras && shot.extras.subjects)) set.add(String(s));
  return set;
}

/**
 * 构建跨镜状态快照（分镜 IR，只读入参）。
 * @returns {{shots:Array<{index:number,at:number,states:Object<string,object>}>}}
 */
export function buildStoryboardStates(ir) {
  const shots = Array.isArray(ir.shots) ? ir.shots : [];
  const chars = Array.isArray(ir.characters) ? ir.characters : [];
  const out = { shots: [] };
  shots.forEach((shot, i) => {
    const states = {};
    const register = (cid, actionState) => {
      const prev = states[cid] || {};
      const entry = sanitizeEntry({ subject: cid, ...prev, ...actionState });
      const pos = chars[cid.charCodeAt(0) - 65] && vec3(chars[cid.charCodeAt(0) - 65].pos);
      if (pos) entry.position = pos;
      states[cid] = entry;
    };
    if (shot.subject && shot.subject !== 'center') register(String(shot.subject), {});
    for (const s of splitSubjects(shot.extras && shot.extras.subjects)) register(String(s), {});
    for (const a of storyboardActionsInWindow(ir, i)) {
      const ci = typeof a._charIndex === 'number' ? a._charIndex : null;
      if (ci === null || ci < 0 || ci >= chars.length) continue;
      register(charIdOf(ci), storyboardActionState(a));
    }
    out.shots.push({ index: i, at: typeof shot.at === 'number' ? shot.at : 0, states });
  });
  return out;
}

/** 手持物两侧是否发生实质变化。返回 {changed, sides:string[]}。 */
function diffHandProps(prev, cur) {
  const sides = ['left', 'right'];
  const changed = [];
  for (const side of sides) {
    const pv = prev && prev[side];
    const cv = cur && cur[side];
    const pEmpty = pv == null;
    const cEmpty = cv == null;
    if (pEmpty && cEmpty) continue;
    if (pEmpty !== cEmpty || String(pv) !== String(cv)) changed.push(side);
  }
  return { changed, sides };
}

function facingDiff(a, b) {
  const av = num(a), bv = num(b);
  return av !== null && bv !== null && Math.abs(av - bv) > 1e-6;
}

function positionDiff(a, b) {
  const pa = vec3(a), pb = vec3(b);
  if (!pa || !pb) return false;
  return Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]) > 1e-6;
}

/**
 * 跨镜状态连续性核对（分镜 IR）。相邻镜同角色：缺记 continuity 项；
 * 朝向/手持物/站位实质变化记 continuity 项；无实质变化延续上一镜状态。
 * 单镜输入 → 零核对项。
 */
export function auditStoryboardStates(ir) {
  const issues = [];
  const snap = buildStoryboardStates(ir);
  const seen = new Set();
  const prevByChar = {}; // 上一镜在场角色（按镜刷新，隔镜即记缺失）

  for (const slot of snap.shots) {
    const cur = slot.states;
    for (const [cid, entry] of Object.entries(cur)) {
      const prev = prevByChar[cid];
      if (!prev) {
        if (seen.has(cid)) {
          issues.push({
            level: 'continuity', code: 'state.missing', shotIndex: slot.index, char: cid,
            message: `角色 ${cid} 在 shots[${slot.index}] 有状态记录，但上一镜缺该角色状态（跨镜状态缺失）`,
          });
        } else {
          seen.add(cid);
        }
      } else {
        const hp = diffHandProps(prev.handProps, entry.handProps);
        if (hp.changed.length) {
          issues.push({
            level: 'continuity', code: 'state.handProps.mutation', shotIndex: slot.index, char: cid,
            message: `角色 ${cid} 手持物跨镜突变（${hp.changed.join('/')}）：上一镜 ${JSON.stringify(prev.handProps)} → 本镜 ${JSON.stringify(entry.handProps)}`,
          });
        }
        if (facingDiff(prev.facing, entry.facing)) {
          issues.push({
            level: 'continuity', code: 'state.facing.mutation', shotIndex: slot.index, char: cid,
            message: `角色 ${cid} 朝向跨镜突变：${prev.facing} → ${entry.facing}（shots[${slot.index}]）`,
          });
        }
        if (facingDiff(prev.startFacing, entry.startFacing)) {
          issues.push({
            level: 'continuity', code: 'state.startFacing.mutation', shotIndex: slot.index, char: cid,
            message: `角色 ${cid} 起点朝向跨镜突变：${prev.startFacing} → ${entry.startFacing}（shots[${slot.index}]）`,
          });
        }
        if (positionDiff(prev.position, entry.position)) {
          issues.push({
            level: 'continuity', code: 'state.position.mutation', shotIndex: slot.index, char: cid,
            message: `角色 ${cid} 站位跨镜突变：${JSON.stringify(prev.position)} → ${JSON.stringify(entry.position)}（shots[${slot.index}]）`,
          });
        }
      }
    }
    // 本镜不在场的角色从上一镜在场表移除（隔镜再出现即记 state.missing）
    for (const cid of Object.keys(prevByChar)) if (!cur[cid]) delete prevByChar[cid];
    for (const [cid, entry] of Object.entries(cur)) prevByChar[cid] = entry;
  }
  return issues;
}

/** 主体覆盖对账（分镜 IR）：窗口内每个动作角色须被本镜 subject/subjects 覆盖。 */
export function auditStoryboardCoverage(ir) {
  const issues = [];
  const shots = Array.isArray(ir.shots) ? ir.shots : [];
  const chars = Array.isArray(ir.characters) ? ir.characters : [];
  shots.forEach((shot, i) => {
    const cover = storyboardCoverSet(shot);
    if (cover.size === 0) return; // 全景/未归属：本镜不缩成单人覆盖，不逐项报缺
    for (const a of storyboardActionsInWindow(ir, i)) {
      const ci = typeof a._charIndex === 'number' ? a._charIndex : null;
      if (ci === null || ci < 0 || ci >= chars.length) continue;
      const cid = charIdOf(ci);
      if (!cover.has(cid)) {
        issues.push({
          level: 'conformance', code: 'coverage.missing', shotIndex: i, char: cid,
          message: `shots[${i}] 窗口内动作角色 ${cid}（${a.actionType}）未被本镜 subject/subjects 覆盖`,
        });
      }
    }
  });
  return issues;
}

/** 是否过肩镜头（IR 大写规范键 / 宏小写键 / ots 别名 / 显式 over 槽）。 */
function isOts(shot) {
  const st = String(shot.shotType || '').toLowerCase();
  const hasOtsType = OTS_SHOT_TYPES.includes(st);
  const over = shot.over != null ? shot.over : (shot.extras && shot.extras.over);
  return hasOtsType || over != null;
}

/** 读过肩对象（前景肩部角色）。 */
function otsOver(shot) {
  return shot.over != null ? shot.over : (shot.extras && shot.extras.over);
}

/** 过肩配对核对（分镜 IR）：相邻过肩须互为反向；归属相同报 AXIS 类问题。 */
export function auditStoryboardOts(ir) {
  const issues = [];
  const shots = Array.isArray(ir.shots) ? ir.shots : [];
  const otsList = shots.map((s, i) => ({ s, i })).filter(x => isOts(x.s));
  for (let j = 1; j < otsList.length; j++) {
    const prev = otsList[j - 1].s;
    const cur = otsList[j].s;
    const pi = otsList[j - 1].i;
    const ci = otsList[j].i;
    const prevOver = otsOver(prev);
    const curOver = otsOver(cur);
    if (curOver == null) {
      issues.push({
        level: 'pair', code: 'ots.pair', shotIndex: ci, char: String(cur.subject || ''),
        message: `shots[${ci}] 过肩缺 over（被越肩角色），无法核对反向配对`,
      });
      continue;
    }
    if (prevOver == null) {
      issues.push({
        level: 'pair', code: 'ots.pair', shotIndex: pi, char: String(prev.subject || ''),
        message: `shots[${pi}] 过肩缺 over（被越肩角色），无法核对反向配对`,
      });
    }
    if (cur.subject && prev.subject && cur.subject === prev.subject) {
      issues.push({
        level: 'axis', code: 'ots.axis', shotIndex: ci, char: String(cur.subject),
        message: `相邻过肩机位归属相同（subject=${cur.subject}），未互为反向（应 subject/over 对调）：shots[${pi}]→shots[${ci}]`,
      });
      continue;
    }
    const reverse = cur.subject === prevOver && curOver === prev.subject;
    if (!reverse) {
      issues.push({
        level: 'pair', code: 'ots.pair', shotIndex: ci, char: String(cur.subject || ''),
        message: `相邻过肩未互为反向：shots[${pi}] sub=${prev.subject || '?'} over=${prevOver || '?'} → shots[${ci}] sub=${cur.subject || '?'} over=${curOver}`,
      });
    }
  }
  return issues;
}

// ──────────────────────────────────────────────────────────────────────────
// C 链 · 宏 IR 视图
// ──────────────────────────────────────────────────────────────────────────

/** 窗口内动作角色（宏 IR）：返回 [{cid, action}]。 */
function macroActionsInWindow(ir, i, timeKey) {
  const cams = Array.isArray(ir.camera) ? ir.camera : [];
  const { start, end } = windowOf(cams, i, timeKey);
  const out = [];
  (ir.characters || []).forEach((ch, ci) => {
    for (const a of (ch.actions || [])) {
      if (typeof a.time === 'number' && a.time >= start && a.time < end) {
        out.push({ cid: charIdOf(ci), action: a });
      }
    }
  });
  return out;
}

/** 宏镜头覆盖集合；'all'=全景覆盖所有人；null=过渡/自由机位不锁定角色。 */
function macroCoverSet(cam) {
  switch (cam.type) {
    case 'follow':
      return cam.target ? new Set([String(cam.target)]) : null;
    case 'group':
    case 'converge': {
      const subs = splitSubjects(cam.subjects).length ? splitSubjects(cam.subjects) : splitSubjects(cam.group);
      return subs.length ? new Set(subs) : null;
    }
    case 'cut':
    case 'shot':
    case 'rig': {
      if (cam.subject && cam.subject !== 'center') return new Set([String(cam.subject)]);
      return 'all'; // 缺 subject/center 视为全景（与 local 覆盖反查同口径）
    }
    default:
      return new Set(); // orbit/move/未知：自由机位，不锁定角色
  }
}

/** 构建宏 IR 跨镜状态快照（只读入参）。 */
export function buildMacroStates(ir) {
  const cams = Array.isArray(ir.camera) ? ir.camera : [];
  const chars = Array.isArray(ir.characters) ? ir.characters : [];
  const out = { shots: [] };
  cams.forEach((cam, i) => {
    const states = {};
    const register = (cid, actionState) => {
      const prev = states[cid] || {};
      const entry = sanitizeEntry({ subject: cid, ...prev, ...actionState });
      const pos = chars[cid.charCodeAt(0) - 65] && vec3(chars[cid.charCodeAt(0) - 65].position);
      if (pos) entry.position = pos;
      states[cid] = entry;
    };
    if (cam.subject && cam.subject !== 'center') register(String(cam.subject), {});
    const subs = splitSubjects(cam.subjects).length ? splitSubjects(cam.subjects) : splitSubjects(cam.group);
    for (const s of subs) register(String(s), {});
    for (const { cid, action } of macroActionsInWindow(ir, i, 'time')) {
      register(cid, macroActionState(action));
    }
    out.shots.push({ index: i, at: typeof cam.time === 'number' ? cam.time : 0, states });
  });
  return out;
}

/** 宏 IR 主体覆盖对账。 */
export function auditMacroCoverage(ir) {
  const issues = [];
  const cams = Array.isArray(ir.camera) ? ir.camera : [];
  cams.forEach((cam, i) => {
    const cover = macroCoverSet(cam);
    if (cover === null) return; // 过渡/未归属：不猜覆盖
    for (const { cid, action } of macroActionsInWindow(ir, i, 'time')) {
      const ok = cover === 'all' || cover.has(cid);
      if (!ok) {
        issues.push({
          level: 'conformance', code: 'coverage.missing', shotIndex: i, char: cid,
          message: `camera[${i}]（t=${cam.time}）窗口内动作角色 ${cid}（${action.type}）未被本镜 subject/subjects 覆盖`,
        });
      }
    }
  });
  return issues;
}

/** 宏 IR 过肩配对核对。 */
export function auditMacroOts(ir) {
  const issues = [];
  const cams = Array.isArray(ir.camera) ? ir.camera : [];
  const otsList = cams.map((c, i) => ({ c, i })).filter(x => isOts(x.c));
  for (let j = 1; j < otsList.length; j++) {
    const prev = otsList[j - 1].c;
    const cur = otsList[j].c;
    const pi = otsList[j - 1].i;
    const ci = otsList[j].i;
    const prevOver = otsOver(prev);
    const curOver = otsOver(cur);
    if (curOver == null) {
      issues.push({
        level: 'pair', code: 'ots.pair', shotIndex: ci, char: String(cur.subject || ''),
        message: `camera[${ci}] 过肩缺 over（被越肩角色），无法核对反向配对`,
      });
      continue;
    }
    if (prevOver == null) {
      issues.push({
        level: 'pair', code: 'ots.pair', shotIndex: pi, char: String(prev.subject || ''),
        message: `camera[${pi}] 过肩缺 over（被越肩角色），无法核对反向配对`,
      });
    }
    if (cur.subject && prev.subject && cur.subject === prev.subject) {
      issues.push({
        level: 'axis', code: 'ots.axis', shotIndex: ci, char: String(cur.subject),
        message: `相邻过肩机位归属相同（subject=${cur.subject}），未互为反向：camera[${pi}]→camera[${ci}]`,
      });
      continue;
    }
    const reverse = cur.subject === prevOver && curOver === prev.subject;
    if (!reverse) {
      issues.push({
        level: 'pair', code: 'ots.pair', shotIndex: ci, char: String(cur.subject || ''),
        message: `相邻过肩未互为反向：camera[${pi}] sub=${prev.subject || '?'} over=${prevOver || '?'} → camera[${ci}] sub=${cur.subject || '?'} over=${curOver}`,
      });
    }
  }
  return issues;
}

/** 分镜 IR 汇总：状态快照 + 三类报项（供管线挂到产物上下文）。 */
export function auditStoryboardIr(ir) {
  return {
    characterStates: buildStoryboardStates(ir),
    stateIssues: auditStoryboardStates(ir),
    coverageIssues: auditStoryboardCoverage(ir),
    otsIssues: auditStoryboardOts(ir),
  };
}

/** 宏 IR 汇总：状态快照 + 两类报项（供管线挂到产物上下文）。 */
export function auditMacroIr(ir) {
  return {
    characterStates: buildMacroStates(ir),
    coverageIssues: auditMacroCoverage(ir),
    otsIssues: auditMacroOts(ir),
  };
}
