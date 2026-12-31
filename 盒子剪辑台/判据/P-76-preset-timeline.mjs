#!/usr/bin/env node
/**
 * P-76-preset-timeline.mjs — 电影预设时间轴闸门（第76轮·D2）
 * ============================================================
 * 病灶（工单-第75轮 §诚实遗留 第 1 条）：4 个 fight 预设的 pant_on_knee 未补，
 *   「盲改会造双动作重叠（ActionCoherence 报警）」——即预设资产从未被时间轴闸门管过。
 *
 * 口径来源（不造第二张表）：直接调产品层 js/output-validator.js 的两个入口
 *   checkTimeConflicts —— 同一角色时间差 <0.1s 的两个动作，**会删掉后出现的那个**
 *     ⇒ 这是资产的真缺陷，页面加载后动作凭空消失。
 *   fixCoherence 的 oneshot_interrupted —— 一次性动作未演完被抢。
 *   过渡动作 stand/stop 是 fixCoherence 自己插入的衔接动作，被后续动作接走是预期，
 *   不计入（与 output-validator 对 face/stop「辅助命令」的既有口径一致）。
 *
 * 被否掉的口径（记录以免后人重犯）：一度想用「同角色任意区间不得重叠」。
 *   实测证明这是错的——挥手+说话、走路+待机占位都是设计上的叠加层，
 *   骨骼动画本来就允许上下半身并行（three.js AnimationMixer 多 action 并存）。
 *   hyperframes「同一 track 的 clip 不得重叠」说的是视频片段，不是骨骼动作叠加。
 *
 * sideEffect: none（只读预设；checkTimeConflicts 会原地改数组，故每次深拷贝）
 * requires: none（纯 Node 离线）
 */
import { CINEMATIC_MACRO_LIBRARY } from '../过期/旧预设冗余-20261228/cinematic-presets.js?v=202612292140';
import { checkTimeConflicts, fixCoherence } from '../js/output-validator.js?v=202612292140';

const results = [];
const assert = (name, ok, detail = '') => results.push({ name, ok, detail });

const clone = (o) => JSON.parse(JSON.stringify(o));
const TRANSITION_ACTIONS = new Set(['stand', 'stop']);

/** 预设动作 → output-validator 认的 parsed 结构（时长必须落在 params.dur，产品层只读这个）。 */
function toParsed(preset) {
  return {
    characters: (preset.characters || []).map((ch) => ({
      id: ch.id,
      actions: (ch.actions || []).map((a) => ({
        type: a.type,
        time: a.time,
        params: a.duration != null ? { dur: a.duration } : {},
        path: a.path,
        speed: a.speed,
      })),
    })),
  };
}

/** 动作时长：显式 duration 优先，walk/run 的 path+speed 折算，其余按 1s 记。 */
function actionEnd(a) {
  if (Number.isFinite(a.duration)) return a.time + a.duration;
  if (Array.isArray(a.path) && a.path.length >= 2 && a.speed) {
    let d = 0;
    for (let i = 1; i < a.path.length; i++) {
      const p = a.path[i - 1], q = a.path[i];
      d += Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    }
    return a.time + d / Math.max(0.1, a.speed);
  }
  return a.time + 1;
}

const presets = Object.entries(CINEMATIC_MACRO_LIBRARY);

// ══ T1 载入完整性 ══
{
  assert('T1-a 六个电影预设全部载入', presets.length === 6, `实际 ${presets.length}`);
  const bad = presets.filter(([, p]) => !Array.isArray(p.characters) || p.characters.length === 0)
    .map(([id]) => id);
  assert('T1-b 每个预设都有非空 characters（不静默跳过空资产）', bad.length === 0, bad.join(','));
}

// ══ T2 同刻双动作（会被产品层删掉动作，真缺陷）══
{
  const bad = [];
  for (const [id, p] of presets) {
    const issues = checkTimeConflicts(clone(toParsed(p)));
    for (const i of issues) bad.push(`${id}: ${i.description}`);
  }
  assert('T2 六预设零 time_conflict（同角色时间差<0.1s 的双动作会被静默删除）',
    bad.length === 0, bad.join(' | ').slice(0, 300));
}

// ══ T3 一次性动作被抢（过渡动作 stand/stop 除外）══
{
  const bad = [];
  for (const [id, p] of presets) {
    const issues = fixCoherence(clone(toParsed(p)))
      .filter((i) => i.type === 'oneshot_interrupted')
      .filter((i) => !TRANSITION_ACTIONS.has(String(i.original || '')));
    for (const i of issues) bad.push(`${id}: ${i.description}`);
  }
  assert('T3 六预设零 oneshot_interrupted（过渡动作 stand/stop 除外）',
    bad.length === 0, bad.join(' | ').slice(0, 300));
}

// ══ T4 负向控制：检测器必须会红 ══
{
  const planted = {
    characters: [{
      id: 'A',
      actions: [
        { type: 'idle', time: 0, params: { dur: 2 } },
        { type: 'wave', time: 2, params: { dur: 2 } },
        { type: 'talk', time: 2, params: { dur: 3 } },
      ],
    }],
  };
  const issues = checkTimeConflicts(clone(planted));
  assert('T4 负向控制：注入同刻双动作（wave+talk@2s）检测器必须报红',
    issues.length >= 1, `报 ${issues.length} 项`);
}

// ══ T5 尾部覆盖：末动作必须演到预设 duration 附近 ══
{
  const bad = [];
  for (const [id, p] of presets) {
    const ends = (p.characters || []).flatMap((ch) => (ch.actions || []).map(actionEnd));
    const maxEnd = ends.length ? Math.max(...ends) : 0;
    if (!(maxEnd >= (p.duration || 0) - 2)) bad.push(`${id}: end=${maxEnd.toFixed(1)} vs dur=${p.duration}`);
  }
  assert('T5 末动作结束时刻距预设 duration 不超过 2s（尾部不留空场）',
    bad.length === 0, bad.join(' | '));
}

let pass = 0, fail = 0;
for (const r of results) { console.log((r.ok ? '✓' : '✗') + ' ' + r.name + (r.detail ? '  [' + r.detail + ']' : '')); r.ok ? pass++ : fail++; }
console.log(`\nP-76-preset-timeline: 通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
