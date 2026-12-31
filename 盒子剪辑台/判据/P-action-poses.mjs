#!/usr/bin/env node
/**
 * P-action-poses — 动作姿态快照判据（第43轮 T3，`41-工作项-三格画面的可信度` §T3）
 *
 * 守什么。守的是**三格画面的姿态来源**。
 *
 *   取帧链路 `js/frame-render.js` 的第 3 步是「按 t 校正每个在场角色的姿态」，
 *   入口条件写的是 `if (mod && typeof mod.getPoseSnapshot === 'function')`。
 *   动作模块没有这个导出 ⇒ 那一步整段跳过 ⇒ 角色保持上一次 `applyPose` 的残留
 *   ⇒ 三格画面是同一个姿态。**卡形、文字、拖动、像素非空全部正常，只有人物不动。**
 *   这种缺陷不会被任何像素计数抓到（残留姿态也是有像素的），只能从数据的形状上守。
 *
 * 为什么本判据不拉 server、不开浏览器。
 *   `js/actions/action-registry.js` 是纯 JS（30 个动作模块 + 一张路由表），
 *   `node` 直接 `import` 就能跑。它守的全部是「函数的返回形状」，没有一像素、
 *   没有一次交互。画面侧的对应守卫是 `P-card-form` 的 A5 与新增的关节断言
 *   （中段帧的 `leftLeg` 与首帧差 > 0.1），两条判据分工不同：本判据守「数据在」，
 *   那条守「数据真的画到了格子里」。
 *
 * 口径（第43轮 T4 落地后）。
 *   T4 之前：registry 30 个模块里 22 个导出 `getPoseSnapshot`，8 个没有
 *   （`idle` / `walking` / `running` / `flying` / `leap_forward` / `leap_backward`
 *    / `slide_landing` / `face`）。T4 给这 8 个补上了导出 ⇒ 名单由「8 个」变「0 个」。
 *   A1 因此写成「无快照名单 == 空」而不是原来的「名单固定等于那 8 个」：
 *   原写法在 T4 之后恒红，而这个名单本来就该是空的 —— 名单里再出现任何 id，
 *   都意味着有人新加了动作模块却没给快照，必须复核。
 *
 * 断言清单（7 条）。
 *   A1 无快照名单为空，且 registry 模块数与模块文件名数一致（登记表没漏、也没多）
 *   A2 30 个模块 × 5 个进度点（0 / 0.25 / 0.5 / 0.75 / 0.999）= 150 次调用，零 null、零抛错
 *   A3 每键的值是有限数，或是 `{x,y,z}` 三值全为有限数的向量对象（`_jointsForApply`
 *      对两种口径都透传：标量 = rotation.x，向量 = rotation.set(x,y,z)——动捕数据
 *      动作（data-action.js 工厂）快照为向量口径，`applyPose` 收三维）
 *   A4 每个返回对象都有 `root`，且 `root` 是 `{x,y,z}` 三值全为有限数
 *   A5 键名全部落在 `ALL_POSE_JOINT_MAP`（76）∪ {root} 内。这一条抓的是**拼错名字**：
 *      `_jointsForApply` 对未知键照样包成 `{x: 值}`，而 `_applyPoseJoints` 找不到
 *      对应 pivot 就静默跳过 ⇒ 拼错的关节永远不生效、且不报错。
 *      （白名单宽度必须与消费通道同宽；通道 18→76 后仍取 18 会把 leftIndex 判成拼错。）
 *   A6 纯函数与幂等：同一进度调两次，逐键完全相等；且不携带 `update` 的位置副作用
 *      （`position` / `waistPivot.position.y` 一类不进快照）
 *   A7 六个会动的动作，中段与首帧的关节差 > 0.1；`idle` 与 `face` 豁免
 *      （`idle` 是微幅呼吸，量级 0.02 rad；`face` 只转朝向，一个关节都不动）
 *
 * 用法：node 判据/P-action-poses.mjs
 */

import path from 'node:path';
import { readdirSync } from 'node:fs';
import { list, stats, getAction } from '../js/actions/action-registry.js?v=202612292140';
import { ALL_POSE_JOINT_MAP } from '../js/skeleton-manifest.js?v=202612292140';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');

let pass = 0, fail = 0;
const lines = [];
function group(n) { lines.push(''); lines.push('【' + n + '】'); }
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
function note(s) { lines.push('      · ' + s); }

// ── 采样点与豁免名单 ─────────────────────────────────────────────────
const POINTS = [0, 0.25, 0.5, 0.75, 0.999];
// 会动的六个：中段必须与首帧不同。名单里每一条都有实测依据（`41` §3.1/§3.2）。
const MUST_MOVE = ['walking', 'running', 'flying', 'leap_forward', 'leap_backward', 'slide_landing'];
// 豁免的两个：idle 是微幅呼吸（0.02 rad 量级），face 只转 group.rotation.y（零个关节）。
const EXEMPT = ['idle', 'face'];
// 第61轮：EXPECTED_TOTAL 改为**动态现算**（js/actions 目录的模块文件数）——
// 写死 30 使每加一个动作必红一次（本轮 30→34 就是第 5 次手改）；
// 「统计与文件名列表同源」的本意用 readdir 落实，判据从此跟动作数解耦。
// 排除项 = 目录里的非动作模块（工具 / 资产 / 注册表 / 数据层工具 / **动作运行时**）。
// 【v4 第 2 轮补】加 action-runtime.js：v4 新增的**执行器**（enterAction / tickAction /
//   stopAction / getState，455 行），不是动作定义，也没有 getPoseSnapshot。
//   不加它，EXPECTED_TOTAL 会算成目录文件数 80 而注册动作仍是 79 ⇒ A1a 恒红，
//   且它红得毫无信息量（动作一个没少，见新旧 registry ids 对比 79 vs 79 全等）。
//   这与第61轮"排除非动作模块"是同一条口径，不是放宽标准。
const ACTION_MODULE_EXCLUDE = new Set(['_context.js', 'legacy-hitstop.js', 'action-assets.js', 'action-registry.js', 'data-action.js', 'action-runtime.js']);
// 第46轮补：排除 `<名>.备份.js`（第43轮起装机口的手写原版留原处）——它们是历史档案，
//   不是动作模块（不注册、无 getPoseSnapshot），计入 EXPECTED_TOTAL 会让 81 vs 81 的
//   同源校验恒红（81 动作 + 46 备份 = 127）。
const EXPECTED_TOTAL = readdirSync(path.join(ROOT, 'js/actions'))
  .filter((f) => f.endsWith('.js') && !f.endsWith('.备份.js') && !ACTION_MODULE_EXCLUDE.has(f)).length;

const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isXYZ = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
  && isFiniteNum(v.x) && isFiniteNum(v.y) && isFiniteNum(v.z);

const all = list();
const st = stats();
// A5 白名单必须与「实际消费通道」同宽，否则会把合法关节判成拼写错误。
// 历史：P2 之前 `_applyPoseJoints` 只认 18（POSE_JOINT_MAP），白名单取 18 正确；
//       P2 把通道扩到 76（ALL_POSE_JOINT_MAP）之后，白名单仍停在 18，
//       于是「喂一个合法的 leftIndex」会被判红（2026-11-13 变异实测确认）。
//   口径：白名单 = ALL_POSE_JOINT_MAP（76）∪ {root}；拼错的键仍然不在其中，原职责不受影响。
const jointNames = new Set(Object.keys(ALL_POSE_JOINT_MAP));

// ── A1 名单与登记表 ───────────────────────────────────────────────────
group('A 名单与登记表');
const noSnap = all.filter((m) => typeof m.getPoseSnapshot !== 'function').map((m) => m.id).sort();
ok(st.total === EXPECTED_TOTAL && all.length === EXPECTED_TOTAL,
  'A1a: registry 模块数 == ' + EXPECTED_TOTAL + '（与 30 个动作文件名一一对应，统计与列表同源）',
  'stats=' + st.total + ' list=' + all.length);
ok(noSnap.length === 0,
  'A1b: 无 getPoseSnapshot 的模块名单为空（有快照 ' + all.filter((m) => typeof m.getPoseSnapshot === 'function').length + ' / ' + all.length + '）',
  '仍缺快照：' + (noSnap.join(', ') || '（无）'));
note('分类分布：' + JSON.stringify(st.byCategory));

// ── A2 150 次调用 ────────────────────────────────────────────────────
group('B 调用与返回值');
const snaps = new Map();          // id -> [{p, snap}]
const nulls = [];
const throws = [];
for (const mod of all) {
  const bucket = [];
  for (const p of POINTS) {
    let s;
    try { s = mod.getPoseSnapshot(p); } catch (e) { throws.push(mod.id + '@' + p + ' ' + e.message); continue; }
    if (s == null) { nulls.push(mod.id + '@' + p); continue; }
    bucket.push({ p, snap: s });
  }
  snaps.set(mod.id, bucket);
}
const calls = all.length * POINTS.length;
ok(nulls.length === 0 && throws.length === 0 && [...snaps.values()].every((b) => b.length === POINTS.length),
  'A2: ' + calls + ' 次调用（' + all.length + ' 模块 × ' + POINTS.length + ' 个进度点）零 null、零抛错',
  'null ' + nulls.length + ' 处 ' + nulls.slice(0, 5).join(',') + ' ｜ 抛错 ' + throws.length + ' 处 ' + throws.slice(0, 3).join(';'));

// ── A3 值域 ──────────────────────────────────────────────────────────
const badScalar = [];
const badVector = [];
for (const [id, bucket] of snaps) {
  for (const { p, snap } of bucket) {
    for (const [k, v] of Object.entries(snap)) {
      if (k === 'root') {
        if (!isXYZ(v)) badVector.push(id + '@' + p + '.' + k + '=' + JSON.stringify(v));
        continue;
      }
      if (!(isFiniteNum(v) || isXYZ(v))) badScalar.push(id + '@' + p + '.' + k + '=' + JSON.stringify(v));
    }
  }
}
ok(badScalar.length === 0 && badVector.length === 0,
  'A3: 关节值是有限数（NaN / undefined / 字符串一律红），root 是 {x,y,z} 三值有限数',
  '非数值 ' + badScalar.length + ' 处 ' + badScalar.slice(0, 4).join(',') + ' ｜ root 异常 ' + badVector.length + ' 处 ' + badVector.slice(0, 3).join(','));

// ── A4 root ──────────────────────────────────────────────────────────
const noRoot = [];
for (const [id, bucket] of snaps) for (const { p, snap } of bucket) if (!isXYZ(snap.root)) noRoot.push(id + '@' + p);
ok(noRoot.length === 0,
  'A4: 每个返回对象都带 root（位移口径，取帧链路按 root 取根运动）',
  '缺 root：' + noRoot.slice(0, 6).join(','));

// ── A5 键名合法 ──────────────────────────────────────────────────────
const badKeys = new Map();
for (const [id, bucket] of snaps) {
  for (const { snap } of bucket) {
    for (const k of Object.keys(snap)) {
      if (k === 'root' || jointNames.has(k)) continue;
      if (!badKeys.has(k)) badKeys.set(k, new Set());
      badKeys.get(k).add(id);
    }
  }
}
const badKeyText = [...badKeys.entries()].map(([k, ids]) => k + '（' + [...ids].join(',') + '）');
ok(badKeys.size === 0,
  'A5: 关节键名全部落在 ALL_POSE_JOINT_MAP（76 个）∪ {root} 内 —— 拼错的键会被 `_applyPoseJoints` 静默跳过',
  badKeyText.slice(0, 6).join(' ｜ '));

// ── A6 纯函数与幂等 ──────────────────────────────────────────────────
const dirty = [];
for (const mod of all) {
  // ★ 这里必须容 null：A2 已经数过 null 了，A6 不该因为同一件事抛异常。
  //   判据抛异常 = 跑不出报告，屏幕上只有 stack；而「返回 null」必须是一条**可读的红**。
  //   （第43轮 M-T3-1 实测踩到：原写法 Object.keys(null) 抛 TypeError，整份报告丢失。）
  let a, b;
  try { a = mod.getPoseSnapshot(0.371); b = mod.getPoseSnapshot(0.371); } catch (e) {
    dirty.push(mod.id + ' 抛错 ' + e.message); continue;
  }
  if (a == null || b == null) { dirty.push(mod.id + ' 返回 null（A2 已计，A6 记此处以免中断）'); continue; }
  const ka = Object.keys(a).sort().join(',');
  const kb = Object.keys(b).sort().join(',');
  if (ka !== kb) { dirty.push(mod.id + ' 键集不稳定'); continue; }
  for (const k of Object.keys(a)) {
    const va = a[k], vb = b[k];
    // 关节两种口径：标量（rotation.x 惯例）与向量 {x,y,z}（动捕数据动作）。
    // 向量每次调用生成新对象，严格相等永假 —— 必须逐分量比。root 本就走此路，推广到全部向量关节。
    const eq = (va && vb && typeof va === 'object' && typeof vb === 'object')
      ? (va.x === vb.x && va.y === vb.y && va.z === vb.z)
      : va === vb;
    if (!eq) { dirty.push(mod.id + '.' + k + ' 两次调用不等'); break; }
  }
  for (const k of Object.keys(a)) {
    if (/position/i.test(k)) { dirty.push(mod.id + ' 携带位置键 ' + k); break; }
  }
}
ok(dirty.length === 0,
  'A6: 同一进度调两次逐键相等（纯函数、无内部状态），且不携带位置键（位置归 timeline.seek）',
  dirty.slice(0, 5).join(' ｜ '));

// ── A7 六个会动的动作 ─────────────────────────────────────────────────
group('C 动作能不能表达出来');
const flat = (o) => {
  const out = [];
  for (const [k, v] of Object.entries(o)) {
    if (k === 'root') continue;
    if (typeof v === 'number') out.push([k, v]);
    // 向量关节拆分量入列，中段-首帧差对向量口径同样生效（原写法只收标量，向量被静默跳过）
    else if (v && typeof v === 'object') out.push([k + '.x', v.x], [k + '.y', v.y], [k + '.z', v.z]);
  }
  return out;
};
const moveRows = [];
for (const id of MUST_MOVE.concat(EXEMPT)) {
  const bucket = snaps.get(id) || [];
  const first = bucket.find((x) => x.p === 0);
  const mid = bucket.find((x) => x.p === 0.5);
  if (!first || !mid) { moveRows.push([id, null, '缺采样点']); continue; }
  const m1 = new Map(flat(first.snap));
  let maxKey = null, maxDiff = 0;
  for (const [k, v] of flat(mid.snap)) {
    if (!m1.has(k)) continue;
    const d = Math.abs(v - m1.get(k));
    if (d > maxDiff) { maxDiff = d; maxKey = k; }
  }
  moveRows.push([id, maxDiff, maxKey]);
}
for (const row of moveRows) note('中段-首帧最大关节差：' + row[0] + ' = ' + (row[1] == null ? 'n/a' : row[1].toFixed(4)) + ' @ ' + row[2]);
const mustOk = moveRows.filter((r) => MUST_MOVE.includes(r[0]));
ok(mustOk.every((r) => r[1] != null && r[1] > 0.1),
  'A7a: 六个会动的动作，中段与首帧的最大关节差 > 0.1 rad（三格看得出动作，不是同一个站姿）',
  JSON.stringify(mustOk.map((r) => [r[0], r[1] == null ? null : Math.round(r[1] * 1000) / 1000])));
const exemptRows = moveRows.filter((r) => EXEMPT.includes(r[0]));
ok(exemptRows.every((r) => r[1] != null),
  'A7b: idle 与 face 豁免阈值但仍须返回快照（idle 微幅呼吸、face 零关节，两者都不许返 null）',
  JSON.stringify(exemptRows.map((r) => [r[0], r[1] == null ? null : Math.round(r[1] * 1000) / 1000])));

// ── 输出 ─────────────────────────────────────────────────────────────
for (const l of lines) console.log(l);
console.log('');
console.log('P-action-poses：' + pass + ' / ' + (pass + fail) + (fail ? '　红 ' + fail + ' 条' : '　全绿'));
process.exit(fail ? 1 : 0);
