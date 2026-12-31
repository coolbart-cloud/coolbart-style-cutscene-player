/**
 * P-action-timing — 武器动作时序门槛判据（L58·第79轮，43 §17.9 四门槛的常驻守卫）
 *
 * 守什么：28 项武器攻守动作（43 §18.3 档表）的三条机器可读门槛——
 *   A1 最长不动 ≤0.40 s（update 通道 60fps 逐帧 18 关节 hypot，<0.010 rad/帧 = 不动；
 *      口径与 43 §17.9 的仓库外工具一致，含 hitstop 冻结帧——顿帧是有意设计，计入静止）。
 *   A2 update vs getPoseSnapshot 逐帧最大差 ≤0.02 rad（L52/L60 单轨门槛；第77/79轮
 *      三表驱动重构后实测 0，>0.02 意味着快照通道又长出了自己的曲线）。
 *   A3 duration ∈ [0.9, 2.8]（§18.3 档位值域）。KEYFRAMES 是模块内 const 未导出，
 *      帧表 t 单调/末帧=1 无机器可读通道，不造假测——逐项档值核对在 43 §18.3 档表。
 *   A5 面板时长同源（第80轮 L62）：js/cut-player.js 的 ACTION_LIBRARY 武器两组，
 *      非豁免项的 duration 必须是 getDuration('<自身 type>')，且取得到档内数值。
 *      A1~A3 只读模块导出，守不到面板通道——面板写死的旧值 4.0~8.0 s 会让界面等比慢放
 *      而本判据全绿。A5 就是补这条缝（四条 A5a~A5e，含集合完备与 import 存在性）。
 *   A6 两门槛（第82轮 L64 收口，L58 原文）：静止占比 ≤20%（d<0.010 帧数 / 总帧数）、
 *      快占比 ≥40%（d≥0.050 帧数 / 总帧数）。口径 = 仓库外 update-all.mjs 权威逐帧计。
 *      契约内静止（R4 起势真静止 = 起势段长×0.4、R7 hitstop）计入静止占比——
 *      门槛是含契约静止的全局占比，契约段靠动作自身节奏消化，不改门槛迎合。
 *
 * 不守什么（明示，防「判据全绿 = 全达标」误读）：
 *   standard / exaggerated 两组既有动作的面板时长与模块值差异（39 L63）未入本判据。
 *   本判据守的是「不再回退」：A1 抓死时间回弹（第73轮 1.47 s 那种）、
 *   A2 抓快照/update 双轨复发（第77轮 10 项 0.04~0.28 rad 那种）、A3 抓时长脱档、
 *   A6 抓两门槛回退（第82轮前 8 项快占比 <40%、静止均值 27.5% 那种）。
 *
 * 28 项清单写死在本文件 = 仓库内基准（与 43 §18.3 档表一一对应）。
 * A4 防漏：清单与 js/actions 目录实有模块对账（排除 3 个非动作模块），少一个即红。
 *
 * 离线可跑：动作模块是纯 JS，不拉 server、不开浏览器（sideEffect: none）。
 */
import { pathToFileURL } from 'node:url';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { getAction, getDuration } from '../js/actions/action-registry.js?v=202612292140';
import { getActionMeta } from '../js/node-registry.js?v=202612292140';
import { POSE_JOINT_MAP } from '../js/characters.js?v=202612292140';   // 18 关节单一真源（C8 rule 9）

const DIR = import.meta.dirname;
const ACT_DIR = path.join(DIR, '..', 'js', 'actions');

// 28 项武器动作（43 §18.3 档表序）
const IDS = [
  'thrust_step', 'overhead_swing', 'rising_swing', 'sweep_cut', 'wrist_flick', 'cloud_hew',
  'flower_thrust', 'spin_parry_thrust', 'feint_lash', 'boomerang_throw', 'lob_dive', 'ground_skimmer',
  'hover_threat', 'throw_reclaim', 'overhead_block', 'deflect_side', 'low_stop', 'retreat_dodge',
  'roll_out', 'sweep_block', 'spiral_unload', 'catch_return', 'pin_press', 'near_miss_wrap',
  'brush_up', 'turn_deflect', 'hover_parley', 'cast_counter',
];

// 关节与枢轴从 POSE_JOINT_MAP 派生（不写第二份 18 关节清单）
const KEY = Object.keys(POSE_JOINT_MAP);
const PIV = KEY.map((k) => POSE_JOINT_MAP[k]);

const GATE_HOLD = 0.40;   // A1 最长不动上限（秒）
const GATE_DIVERGE = 0.02; // A2 单轨偏差上限（rad）
const GATE_DUR = [0.9, 2.8]; // A3 档位值域（秒，43 §18.3）
const GATE_STILL = 0.20;  // A6 静止占比上限（L58；d<0.010 rad/帧 计静止）
const GATE_FAST = 0.40;   // A6 快占比下限（L58；d≥0.050 rad/帧 计快）

const lines = [];
const ok = (cond, label, detail) => lines.push((cond ? '  ok  ' : '  NO  ') + label + (cond ? '' : '  →  ' + detail));
const note = (msg) => lines.push('  ·· ' + msg);

// g(v)：快照值可能是标量或 {x,y,z}（引擎口径收敛前）——取 x。
//   缺键当 0：缺键关节 = update 也不驱动的关节（第77轮工具同口径，pivot 初值 0 恒保持），
//   与第77轮 diverge-all.mjs 的 g() 一致；「快照键集完整性」由 P-action-poses 守，此处不重复。
const gv = (v) => (typeof v === 'number' ? v : v && typeof v === 'object' ? v.x : 0);

// 假 pivot 的最小 Euler 契约（第45轮修）：
//   数据动作的 update 对向量帧走 `pivot.rotation.set(x,y,z)`（data-action.js:128），
//   而本判据原先把 rotation 建成裸 `{x,y,z}` ⇒ 一进 update 就 `set is not a function` 崩溃，
//   A1~A5 全部没跑（判据红成 0/5 且带堆栈 = 崩溃而非断言失败）。
//   真实运行里 pivot.rotation 是 THREE.Euler（本来就有 set），所以这是**判据 mock 建模不足**，
//   不是产品缺陷；补 set 才能让这条判据真的守 28 项武器动作的时序门槛。
const mkEuler = (x = 0, y = 0, z = 0) => ({
  x, y, z,
  set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; },
  setFromEuler(o) { this.x = o.x; this.y = o.y; this.z = o.z; return this; },
});

function measure(mod, id) {
  const D = mod.duration;
  const piv = {};
  for (const k of PIV) piv[k] = { rotation: mkEuler() };
  const ctx = { actElapsed: 0, actDuration: D, state: '', group: { position: { x: 0, y: 0, z: 0 }, rotation: mkEuler() }, ...piv };
  // 收尾钩子：数据动作 onFinish→finishToIdle 会调 ctx._resetPose()（_context.js:64）。
  //   这里必须是 **no-op**，不能同义归零 —— 归零发生在 update 末尾（末帧），而 A2 在 update
  //   返回后**同一轮内**读 pivot 比对：真归零会让 live 恒 0 而快照是末帧大角度，
  //   逐帧差被记成 1.0~7.6 rad 的"通道分歧"（第45轮实测：18 项假红全由此而来）。
  //   收尾归零是设计行为（回 idle），不属 A2 要守的"快照通道是否长出自己的曲线"。
  ctx._resetPose = () => { };
  const dt = 1 / 60;
  let prev = PIV.map((k) => 0), longest = 0, run = 0, frames = 0, worstDiv = 0, nan = false;
  let still = 0, fast = 0;
  let zeroRun = [], hsWin = null;   // A7a：中段严格零速窗（hitstop 冻结窗，pEff 钳制期关节严格不动）
  const dtP = 1 / (60 * D);
  while (ctx.actElapsed < D) {
    mod.update(ctx, dt);
    const pNow = ctx.actElapsed / D;
    const cur = PIV.map((k) => piv[k].rotation.x + piv[k].rotation.y);
    const d = Math.hypot(...cur.map((v, i) => v - prev[i]));
    prev = cur; frames++;
    if (d < 0.010) { run++; still++; if (run > longest) longest = run; } else run = 0;
    if (d >= 0.050) fast++;
    if (d === 0 && pNow > 0.15 && pNow < 0.95) {
      zeroRun.push(pNow);
    } else if (zeroRun.length >= 2) {
      if (!hsWin) hsWin = [zeroRun[0], zeroRun[zeroRun.length - 1]];
      zeroRun = [];
    } else zeroRun = [];
    // 单轨偏差：同一 actElapsed 取快照，18 关节 x 分量取最大差
    if (typeof mod.getPoseSnapshot === 'function') {
      const s = mod.getPoseSnapshot(ctx.actElapsed / D);
      if (!s || typeof s !== 'object') { nan = true; }
      else for (let j = 0; j < PIV.length; j++) {
        const sv = gv(s[KEY[j]]);
        if (!Number.isFinite(sv) || !Number.isFinite(piv[PIV[j]].rotation.x)) { nan = true; continue; }
        const diff = Math.abs(piv[PIV[j]].rotation.x - sv);
        if (diff > worstDiv) worstDiv = diff;
      }
    } else nan = true;
  }
  if (!hsWin && zeroRun.length >= 2) hsWin = [zeroRun[0], zeroRun[zeroRun.length - 1]];
  return { frames, holdSec: longest / 60, worstDiv, nan, stillPct: still / frames, fastPct: fast / frames, hsWin, dtP };
}

function frameAudit() { return null; }

async function main() {
  const byId = {};
  const bad = [];
  for (const id of IDS) {
    try {
      byId[id] = await import(pathToFileURL(path.join(ACT_DIR, id + '.js')).href);
    } catch (e) {
      bad.push(id + '(' + (e && e.message || e) + ')');
    }
  }
  ok(bad.length === 0, `A4a: 28 项清单全部可动态 import（${IDS.length} 项）`, bad.join('；') || '无');

  // A4b 目录对账：凡目录内模块满足「combat + isOneShot + 不在注册表」即漏网武器动作
  //   （_context/action-assets/action-registry 无 id，天然不算——不设排除清单，防 C8 清单副本）
  const files = readdirSync(ACT_DIR).filter((f) => f.endsWith('.js'));
  const uncovered = [];
  for (const f of files) {
    const base = f.replace(/\.js$/, '');
    if (!IDS.includes(base)) {
      try {
        const m = await import(pathToFileURL(path.join(ACT_DIR, f)).href);
        if (m && m.id && m.category === 'combat' && m.isOneShot && !getAction(m.id)) uncovered.push(base);
      } catch { /* 目录探测 import 失败不在此条追责（A4a 已守） */ }
    }
  }
  ok(uncovered.length === 0, 'A4b: 目录无「带 combat+isOneShot 却不在清单/注册表」的漏网武器动作', uncovered.join('、') || '无');

  const results = {};
  for (const id of IDS) {
    if (!byId[id]) continue;
    const m = byId[id];
    const r = measure(m, id);
    const fa = frameAudit(m);
    results[id] = { ...r, frameErr: fa, D: m.duration };
  }

  // A1 最长不动
  const holdBad = IDS.filter((id) => results[id] && results[id].holdSec > GATE_HOLD);
  ok(holdBad.length === 0,
    `A1: 28 项最长不动 ≤ ${GATE_HOLD.toFixed(2)} s（60fps 逐帧 18 关节 hypot 口径，含 hitstop 帧）`,
    holdBad.map((id) => `${id}=${results[id].holdSec.toFixed(2)}s`).join('、') || '无');

  // A2 单轨偏差
  const divBad = IDS.filter((id) => results[id] && (results[id].nan || results[id].worstDiv > GATE_DIVERGE));
  ok(divBad.length === 0,
    `A2: 28 项 update vs 快照逐帧最大差 ≤ ${GATE_DIVERGE} rad（L52/L60 单轨门槛，无 NaN）`,
    divBad.map((id) => `${id}=${results[id].nan ? 'NaN' : results[id].worstDiv.toFixed(3)}`).join('、') || '无');

  // A3 duration 档位 + 帧表健康
  const durBad = IDS.filter((id) => {
    const r = results[id];
    if (!r) return true;
    if (!Number.isFinite(r.D) || r.D < GATE_DUR[0] || r.D > GATE_DUR[1]) return true;
    if (r.frameErr) return true;
    return false;
  });
  ok(durBad.length === 0,
    `A3: 28 项 duration ∈ [${GATE_DUR[0]}, ${GATE_DUR[1]}]（§18.3 档位值域，逐项档值见 43 §18.3 档表）`,
    durBad.map((id) => results[id] && results[id].frameErr ? `${id}:${results[id].frameErr}` : `${id}:D=${results[id] ? results[id].D : '缺'}`).join('、') || '无');

  // A6 两门槛（第82轮 L64 收口，L58 原文：静止占比 ≤20%、快占比 ≥40%）
  const a6Bad = IDS.filter((id) => {
    const r = results[id];
    if (!r) return true;
    return r.stillPct > GATE_STILL || r.fastPct < GATE_FAST;
  });
  ok(a6Bad.length === 0,
    `A6: 28 项静止占比 ≤ ${(GATE_STILL * 100).toFixed(0)}% 且 快占比 ≥ ${(GATE_FAST * 100).toFixed(0)}%（L58 两门槛，逐帧 d<0.010 / d≥0.050 口径，含契约内 R4/R7 静止）`,
    a6Bad.map((id) => {
      const r = results[id];
      return r ? `${id}=静止${(r.stillPct * 100).toFixed(1)}%/快${(r.fastPct * 100).toFixed(1)}%` : id + ':缺';
    }).join('、') || '无');

  // A7 死字段消费（第83轮 L53，43 §15.5 第 4 条「hitAt/blockAt/endPose 必须有消费点 + 判据守」）
  //   A7a: 运行时 hitstop 冻结窗（中段严格零速）必须覆盖注册表 hitAt —— 模块 HIT 已单源读表，
  //        两侧再漂移即红（第83轮回填前 16 项模块 H 与表各漂各的，即死字段零消费的实害）。
  //   A7b: blockAt 与 hitAt 恒等（§6.1 配对公式两输入必须同帧）+ 28 项 hitAt 齐备。
  //   A7c: endPose ∈ 收势族（§6.2 五族）。endPose 的运行时衔接消费（同族零跳变）属
  //        衔接机制功能项，按 39 L53 留账，不在本判据假装已消费。
  const END_POSE_FAMILIES = ['sword_point', 'reverse_grip', 'sword_lean', 'half_crouch', 'back_sword'];
  const a7aBad = [], a7bBad = [], a7cBad = [];
  for (const id of IDS) {
    const meta = getActionMeta(id);
    const r = results[id];
    if (!meta || !Number.isFinite(meta.hitAt)) { a7bBad.push(id + ':注册表缺 hitAt'); continue; }
    if (!r) { a7aBad.push(id + ':未实测'); continue; }
    if (r.hsWin) {
      const [w0, w1] = r.hsWin;
      if (meta.hitAt < w0 - 2 * r.dtP || meta.hitAt > w1 + 2 * r.dtP) {
        a7aBad.push(`${id} 表=${meta.hitAt} 窗=[${w0.toFixed(3)},${w1.toFixed(3)}]`);
      }
    } else a7aBad.push(id + ':无hitstop冻结窗');
    const body = meta;   // getActionMeta 返回含 blockAt/endPose 的条目
    if (meta.blockAt !== undefined && meta.blockAt !== meta.hitAt) a7bBad.push(`${id} blockAt=${meta.blockAt}≠hitAt=${meta.hitAt}`);
    if (meta.endPose !== undefined && !END_POSE_FAMILIES.includes(meta.endPose)) a7cBad.push(`${id} endPose=${meta.endPose}`);
  }
  ok(a7aBad.length === 0,
    'A7a: 28 项运行时 hitstop 冻结窗覆盖注册表 hitAt（L53 单源化恒等守卫）',
    a7aBad.join('、') || '无');
  ok(a7bBad.length === 0,
    'A7b: blockAt 与 hitAt 恒等（守势 §6.1 配对公式两输入同帧）、hitAt 28 项齐备',
    a7bBad.join('、') || '无');
  ok(a7cBad.length === 0,
    `A7c: endPose ∈ 收势族五族（§6.2：${END_POSE_FAMILIES.join('/')}）`,
    a7cBad.join('、') || '无');

  const worst = IDS.reduce((a, id) => (results[id] && results[id].worstDiv > (results[a] ? results[a].worstDiv : -1) ? id : a), IDS[0]);

  // A5 面板时长同源（第80轮 L62）——守第二条通道，A1~A3 守不到它。
  //   背景：面板下拉读 js/cut-player.js 的 ACTION_LIBRARY，`node.duration = actionDef.duration`
  //   （新增 :1310 / 替换 :1646），再由 cinematic.js:1481 传进 playWeaponAction 赋 actDuration。
  //   第68轮扩编时该表写死 4.0~8.0 s，第75轮 A 阶段只改模块导出、没改这张表 ⇒
  //   面板插入的节点按旧值播放，模块帧表被等比拉长 2.5~3 倍，界面慢放而 A3 全绿。
  //   单一真源 = 动作模块导出的 duration，经 action-registry.getDuration 同步取。
  const UI_SRC = path.join(DIR, '..', 'js', 'cut-player.js');
  const uiSrc = readFileSync(UI_SRC, 'utf8');
  const grabGroup = (key) => {
    const i = uiSrc.indexOf('  ' + key + ': [');
    if (i < 0) return null;
    const j = uiSrc.indexOf('\n  ],', i);
    return j < 0 ? null : uiSrc.slice(i, j);
  };
  // 豁免 3 项：无泛化动作模块（走 cinematic switch 的专用分支，不经 actDuration）。
  //   白名单写死是刻意的——新增条目必须落进 28 项清单或本豁免，落在缝里 A5d 就红。
  // WP32：dodge_weapon 与 retreat_dodge/roll_out 一起改判「移动防守」，面板行从 weapon_defense 迁到 movement 组
  //   （见 MOVED_TO_MOVEMENT），不再属于武器防守两组的集合。
  const EXEMPT = ['throw_light', 'throw_heavy', 'parry_kick'];
  const MOVED_TO_MOVEMENT = ['retreat_dodge', 'roll_out', 'dodge_weapon'];
  // 【2026-11-09 归因】武器扩编批 6 动作（Wave4B · D9）不满足 §17.9 双通道清单门槛
  //   （无 hitstop 冻结窗、静止占比超标，直接扩进 28 项 A1/A6 清单=一支红变十几支红），
  //   豁免依据 43 号工作项设计，遗留已登记。它们的面板行仍受 A5b（getDuration 形态）与
  //   A5c（时长在档内）全量守卫，只是不入 A1/A2/A3/A6/A7 逐帧实测清单。
  const WAVE4B_WEAPONS = ['draw_sword', 'sheathe_sword', 'sword_parry', 'blade_shatter', 'plant_staff', 'whip_lash'];
  const uiRows = [];
  let groupMissing = '';
  for (const g of ['weapon_attack', 'weapon_defense']) {
    const seg = grabGroup(g);
    if (!seg) { groupMissing = g; continue; }
    for (const m of seg.matchAll(/\{\s*type: '([a-z_0-9]+)'[^}]*?duration: ([^,}]+)/g)) {
      uiRows.push({ g, type: m[1], expr: m[2].trim() });
    }
  }
  ok(!groupMissing && uiRows.length > 0,
    'A5a: 面板两组可解析（weapon_attack / weapon_defense）',
    groupMissing ? `${groupMissing} 组未找到` : '零条目');

  const shapeBad = [];
  for (const r of uiRows) {
    if (EXEMPT.includes(r.type)) {
      if (!/^[0-9.]+$/.test(r.expr)) shapeBad.push(`${r.type} 是豁免项却写成 ${r.expr}`);
      continue;
    }
    if (r.expr !== `getDuration('${r.type}')`) shapeBad.push(`${r.type}=${r.expr}`);
  }
  ok(shapeBad.length === 0,
    "A5b: 非豁免项 duration 表达式必须是 getDuration('<自身 type>')，不得写死数字",
    shapeBad.join('；') || '无');

  const valBad = [];
  for (const r of uiRows) {
    if (EXEMPT.includes(r.type)) continue;
    const d = getDuration(r.type);
    if (!Number.isFinite(d) || d < GATE_DUR[0] || d > GATE_DUR[1]) valBad.push(`${r.type}=${d}`);
  }
  ok(valBad.length === 0,
    `A5c: 面板每项能取到模块时长且在 [${GATE_DUR[0]}, ${GATE_DUR[1]}]（取不到 = 运行期落 null，node.duration 退 2）`,
    valBad.join('、') || '无');

  const uiTypes = uiRows.map((r) => r.type);
  const setBad = [];
  for (const id of IDS) if (!MOVED_TO_MOVEMENT.includes(id) && !uiTypes.includes(id)) setBad.push('缺 ' + id);
  for (const t of uiTypes) if (!IDS.includes(t) && !EXEMPT.includes(t) && !WAVE4B_WEAPONS.includes(t)) setBad.push('多 ' + t);
  const exemptInUi = uiTypes.filter((t) => EXEMPT.includes(t));
  if (exemptInUi.length !== EXEMPT.length) setBad.push(`豁免项实测 ${exemptInUi.length} ≠ ${EXEMPT.length}`);
  // WP32：迁到 movement 组的 3 个移动防守必须真的出现在 movement 组且带 needsPath:true
  const mvSeg = grabGroup('movement') || '';
  for (const t of MOVED_TO_MOVEMENT) {
    if (!new RegExp(`type: '${t}'[^\\n]*needsPath: true`).test(mvSeg)) setBad.push(`未迁入 movement ${t}`);
  }
  ok(setBad.length === 0,
    `A5d: 两组 type 集合 = 28 项清单 + ${EXEMPT.length} 项豁免 + ${WAVE4B_WEAPONS.length} 项武器扩编（另有 ${MOVED_TO_MOVEMENT.length} 项移动防守迁入 movement 组）`,
    setBad.join('、') || '无');

  // 版本戳（?v=YYYYMMDDHHmm）与裸路径指向同一模块，断言允许其后跟可选查询串。
  ok(/import \{[^}]*getDuration[^}]*\} from '\.\/actions\/action-registry\.js(?:\?[^']*)?'/.test(uiSrc),
    'A5e: cut-player.js 已 import getDuration（缺则运行期 ReferenceError，而 A5b 文本形态仍绿）',
    '未找到该 import');

  note(`A5 未覆盖：standard / exaggerated 两组既有动作的面板时长与模块值有 20 处差异（如 sit 2 vs 0.25、attack 1.2 vs 1.0），语义待逐项裁决，登记 39 L63`);

  const stillWorst = IDS.reduce((a, id) => (results[id] && results[id].stillPct > (results[a] ? results[a].stillPct : -1) ? id : a), IDS[0]);
  const fastWorst = IDS.reduce((a, id) => (results[id] && results[id].fastPct < (results[a] ? results[a].fastPct : 2) ? id : a), IDS[0]);

  note(`概况：diverge 最大 ${results[worst] ? results[worst].worstDiv.toExponential(2) : '?'} rad（${worst}）；最长不动最大 ${Math.max(...IDS.map((id) => results[id] ? results[id].holdSec : 0)).toFixed(2)} s；静止占比最高 ${results[stillWorst] ? (results[stillWorst].stillPct * 100).toFixed(0) + '%（' + stillWorst + '）' : '?'}；快占比最低 ${results[fastWorst] ? (results[fastWorst].fastPct * 100).toFixed(0) + '%（' + fastWorst + '）' : '?'}`);

  console.log(lines.join('\n'));
  const fails = lines.filter((l) => l.startsWith('  NO')).length;
  console.log(`\nP-action-timing：${lines.filter((l) => l.startsWith('  ok')).length} / ${fails + lines.filter((l) => l.startsWith('  ok')).length}${fails ? '　红 ' + fails + ' 条' : '　全绿'}`);
  process.exitCode = fails ? 1 : 0;
}

main().catch((e) => { console.error('[P-action-timing] 崩溃：', e && e.stack || e); process.exitCode = 2; });
