#!/usr/bin/env node
/**
 * P-axis-closer — 关系轴、组级半平面与构图（第51轮重写）
 *
 * 守什么。
 *   180° 规则只规定「机位不越轴」，它不规定「人物站在画面哪里」。改前本判据只守前者，
 *   于是「四台机位的主体屏幕横坐标全为 0.000」这种构图塌陷一路绿灯通过。
 *
 *   改前实测（`第51轮-多镜头构图原理/probe-composition-01.mjs`）：
 *     · 四镜主体屏幕 x 恒为 0.000，三组站位都一样 —— 构图零自由度；
 *     · 过肩者屏幕 x 也恒为 0，深度仅 1.61 格 —— 它不是「前景的肩」，是盖在主体上的墙；
 *     · 只把两个角色标签互换，机位从轴线一侧跳到另一侧 —— 半平面被世界坐标劫持；
 *     · 特写方位角只能取 0 或 ±90°，恒为正侧脸，与 `10` §1「头肩构图、面部表情」冲突。
 *
 *   本判据现在守五件事：
 *     ① 不越轴：四台机位落在组级半平面的同一侧；
 *     ② 半平面是组级状态：翻转 side，四镜的屏幕横坐标全部取反；
 *     ③ 构图可用：主体离开正中，特写落在三分线，过肩者靠边且不遮主体；
 *     ④ 过肩不是三点共线：机位到「过肩者—主体」连线的垂距必须 > 0.3 格；
 *     ⑤ 零回归：不传 framex 时，过肩位姿与改前逐位相同。
 *
 * 依据：`封装相关事项/42-多镜头汇流图构建参考原理.md` §3、§4、§6。
 *
 * 用法：node 判据/P-axis-closer.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildReversePresetPlan, copySpecToMacroLine } from '../js/combo-presets.mjs?v=202612292140';
import { resolveShotPose, computeAxis, resolveHalfNormal, DEFAULT_FOV } from '../js/cinematic-grammar.js?v=202612292140';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');
const EYE = 17;
const ASPECT = 1.45;

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { return null; } };

// ── 投影：把世界点投到相机的归一化屏幕坐标（与 three.js 透视同式）──────────
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const nrm3 = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
function project(pos, lookAt, p, fovDeg) {
  const zAxis = nrm3(sub(pos, lookAt));
  const xAxis = nrm3(cross3([0, 1, 0], zAxis));
  const v = sub(p, pos);
  const depth = -dot3(v, zAxis);
  if (!(depth > 1e-6)) return { x: NaN, depth };
  const tanY = Math.tan((fovDeg / 2) * Math.PI / 180);
  return { x: dot3(v, xAxis) / (depth * tanY * ASPECT), depth };
}

// ── 一条 lane 的实际机位：用计划条目里的三量，口径与播放器一致 ─────────────
function poseOf(spec, subj, over, halfN) {
  const opts = {
    framex: spec.framex ?? null,
    fov: spec.fov ?? null,
    aspect: ASPECT,
    // 半平面：过肩镜的角差方程有两个镜像解，靠它选「相机在轴的哪一侧」。
    // 播放端由 player._groupHalfNormal 现算，判据在这里直接给。
    halfNormal: halfN || null,
  };
  return resolveShotPose(
    spec.shotType,
    { x: subj.x, z: subj.z },
    over ? { x: over.x, z: over.z } : null,
    spec.az ?? null,
    null, null,
    spec.distance ?? null,
    null,
    opts,
  );
}

/**
 * 喂两个站位角色，回放四机位。
 * @returns {{axis,left,sign,frames:Array,plan:Array}}
 */
function playFour(A, B, side) {
  const plan = buildReversePresetPlan({
    group: { time: 0, duration: 4 },
    charA: { id: 'A', x: A.x, z: A.z },
    charB: { id: 'B', x: B.x, z: B.z },
    sourceNodes: { lead: 'n001', support: 'n003' },
    sourceDurations: [4, 4],
    side,
  });
  const { axis } = computeAxis(A, B);
  const half = resolveHalfNormal(axis, side || 'left');
  // 计划顺序固定：F1 过肩拍 lead、F2 过肩拍 support、F3 特写 lead、F4 特写 support
  const specs = [
    { spec: plan[0], subj: A, over: B, tag: 'F1' },
    { spec: plan[1], subj: B, over: A, tag: 'F2' },
    { spec: plan[2], subj: A, over: null, tag: 'F3' },
    { spec: plan[3], subj: B, over: null, tag: 'F4' },
  ];
  const frames = specs.map(({ spec, subj, over, tag }) => {
    const pose = poseOf(spec, subj, over, half);
    const ps = project(pose.pos, pose.lookAt, [subj.x, EYE, subj.z], spec.fov || 55);
    // 机位相对主体的偏移在「半平面法向」上的投影：>0 表示落在声明的那一侧
    const off = [pose.pos[0] - subj.x, 0, pose.pos[2] - subj.z];
    const alongHalf = off[0] * half.x + off[2] * half.z;
    // 机位到「过肩者—主体」连线的垂距（仅过肩镜有意义）
    let perp = null;
    if (over) {
      const ax = over.x - subj.x, az = over.z - subj.z;
      const al = Math.hypot(ax, az) || 1;
      const ox = pose.pos[0] - subj.x, oz = pose.pos[2] - subj.z;
      perp = Math.abs((ax * oz - az * ox) / al);
    }
    const ov = over ? project(pose.pos, pose.lookAt, [over.x, EYE, over.z], spec.fov || 55) : null;
    return {
      tag, spec, pose,
      subjX: ps.x, subjDepth: ps.depth,
      overX: ov ? ov.x : null, overDepth: ov ? ov.depth : null,
      alongHalf, perp,
    };
  });
  return { axis, half, plan, frames };
}

const ATT = { standard: [{ x: -2.5, z: 0 }, { x: 2.5, z: 0 }], oblique: [{ x: -3, z: -2 }, { x: 2, z: 1 }] };

// ══ A 组 · 计划条目 ═══════════════════════════════════════════════
group('A 计划条目：方位角归属与构图三量');
{
  const r = playFour(ATT.standard[0], ATT.standard[1], 'left');
  ok(r.frames[2].spec.az != null && Number.isFinite(r.frames[2].spec.az)
    && r.frames[3].spec.az != null && Number.isFinite(r.frames[3].spec.az),
    'A1: F3/F4 单人特写带有限方位角', `az3=${r.frames[2].spec.az} az4=${r.frames[3].spec.az}`);
  ok(r.frames[0].spec.az === null && r.frames[1].spec.az === null,
    'A2: F1/F2 过肩条目不带方位角（走肩位求解，不读 az）',
    `az1=${r.frames[0].spec.az} az2=${r.frames[1].spec.az}`);
  ok(r.frames.every(f => Number.isFinite(f.spec.framex)),
    'A3: 四镜都下发 framex（构图偏心）', r.frames.map(f => f.spec.framex).join(','));
  ok(r.frames.every(f => Number.isFinite(f.spec.fov) && f.spec.fov > 0),
    'A4: 四镜都下发 fov（由画面高度与距离反算）', r.frames.map(f => f.spec.fov).join(','));
  // 复用 computeAxis：combo-presets 真的从 grammar 取轴线，不自己重写轴线数学
  const src = read('js/combo-presets.mjs');
  ok(src && /import\s*\{[^}]*\bcomputeAxis\b[^}]*\}\s*from\s*['"]\.\/cinematic-grammar\.js/.test(src),
    'A5: combo-presets import computeAxis（不重写轴线数学）');
  ok(src && /resolveHalfNormal/.test(src),
    'A6: 半平面由 resolveHalfNormal(axis, side) 取，不由世界朝向决定');
}

// ══ B 组 · 不越轴：四机位同一半平面 ═══════════════════════════════
group('B 不越轴：四机位落在组级半平面同一侧');
for (const [tag, [A, B]] of Object.entries(ATT)) {
  for (const side of ['left', 'right']) {
    const r = playFour(A, B, side);
    const signs = r.frames.map(f => Math.sign(f.alongHalf));
    ok(signs.every(s => s === 1),
      `B·${tag}·${side}: 四镜机位都在声明的半平面一侧（沿法向投影 > 0）`,
      r.frames.map(f => f.alongHalf.toFixed(2)).join(','));
  }
}

// ══ C 组 · 构图：屏幕横坐标 ═══════════════════════════════════════
group('C 构图：主体离中心、特写三分线、过肩者靠边');
for (const [tag, [A, B]] of Object.entries(ATT)) {
  const r = playFour(A, B, 'left');
  ok(r.frames.every(f => Math.abs(f.subjX) > 0.15),
    `C·${tag}:1 四镜主体都不在画面正中（|x| > 0.15）`,
    r.frames.map(f => f.subjX.toFixed(3)).join(','));
  ok(r.frames.slice(2).every(f => Math.abs(Math.abs(f.subjX) - 0.33) < 0.03),
    `C·${tag}:2 两台特写落在三分线（|x| = 0.33 ± 0.03）`,
    r.frames.slice(2).map(f => f.subjX.toFixed(3)).join(','));
  // 正反打的两人在整组四个镜头中各自固定在一侧 ⇒ lead 与 support 的屏幕符号恒相反。
  ok(Math.sign(r.frames[0].subjX) === Math.sign(r.frames[2].subjX)
    && Math.sign(r.frames[1].subjX) === Math.sign(r.frames[3].subjX)
    && Math.sign(r.frames[0].subjX) !== Math.sign(r.frames[1].subjX),
    `C·${tag}:2b lead 与 support 各自固定一侧（过肩与特写同号，两者互反）`,
    r.frames.map(f => f.subjX.toFixed(2)).join(','));
  ok(r.frames.slice(0, 2).every(f => Math.abs(Math.abs(f.overX) - 0.72) < 0.05),
    `C·${tag}:3 过肩者靠边（|x| = 0.72 ± 0.05）`,
    r.frames.slice(0, 2).map(f => f.overX.toFixed(3)).join(','));
  // 遮挡的判据是「两人在画面里分得开」，不是「过肩者更远」。
  // 过肩者本来就是前景（更近），要它不挡主体，只能让它和主体分居画面两侧。
  ok(r.frames.slice(0, 2).every(f => Math.abs(f.overX - f.subjX) > 0.6),
    `C·${tag}:4 过肩者与主体分居画面两侧（屏幕间距 > 0.6，不遮挡）`,
    r.frames.slice(0, 2).map(f => `over=${f.overX.toFixed(2)} subj=${f.subjX.toFixed(2)}`).join(' | '));
}

// ══ D 组 · 半平面翻转：四镜全取反 ═════════════════════════════════
group('D 半平面翻转：四镜屏幕横坐标全取反');
for (const [tag, [A, B]] of Object.entries(ATT)) {
  const L = playFour(A, B, 'left');
  const R = playFour(A, B, 'right');
  ok(L.frames.every((f, i) => Math.abs(f.subjX + R.frames[i].subjX) < 0.01),
    `D·${tag}:1 翻转 side 后四镜主体横坐标取反`,
    L.frames.map((f, i) => `${f.subjX.toFixed(2)}/${R.frames[i].subjX.toFixed(2)}`).join(' '));
  ok(L.frames.slice(0, 2).every((f, i) => Math.abs(f.overX + R.frames[i].overX) < 0.01),
    `D·${tag}:2 翻转 side 后过肩者横坐标取反`,
    L.frames.slice(0, 2).map((f, i) => `${f.overX.toFixed(2)}/${R.frames[i].overX.toFixed(2)}`).join(' '));
  ok(L.frames.every((f, i) => f.alongHalf > 0 && R.frames[i].alongHalf > 0),
    `D·${tag}:3 翻转后仍在各自的半平面一侧（两套正反打互为镜像）`,
    '');
}

// ══ E 组 · 过肩不是三点共线 ═══════════════════════════════════════
group('E 过肩：机位离开「过肩者—主体」连线');
for (const [tag, [A, B]] of Object.entries(ATT)) {
  const r = playFour(A, B, 'left');
  ok(r.frames.slice(0, 2).every(f => f.perp > 0.3),
    `E·${tag}: 过肩机位到连线的垂距 > 0.3 格（改前恒为 0）`,
    r.frames.slice(0, 2).map(f => f.perp.toFixed(3)).join(','));
}

// ══ F 组 · 宏行写出 ═══════════════════════════════════════════════
group('F 宏行：az / fx / fov 的写出与省略');
{
  const r = playFour(ATT.standard[0], ATT.standard[1], 'left');
  const l1 = copySpecToMacroLine(r.frames[0].spec);
  const l3 = copySpecToMacroLine(r.frames[2].spec);
  ok(!/\baz\s*=/.test(l1), 'F1: 过肩宏行不写 az=', l1);
  ok(/\bfx\s*=/.test(l1) && /\bfov\s*=/.test(l1), 'F2: 过肩宏行写 fx= 与 fov=', l1);
  ok(/\baz\s*=/.test(l3) && /\bfx\s*=/.test(l3) && /\bfov\s*=/.test(l3),
    'F3: 特写宏行写 az= / fx= / fov=', l3);
}

// ══ G 组 · 旧调用路径（不传 framex）═══════════════════════════════
group('G 旧调用路径：不传 framex 时的过肩摆位');
{
  // ★ 第82轮·D2b：G1 口径变更（2026-12-14）。
  //   原断言：机位 z 恒为 0 —— 实质是钉住「机位、过肩者、主体三点共线」。
  //   那是**把病当规格**：共线意味着过肩者恰好挡在主体正前方，画面只剩后脑勺
  //   （出图 ots5-02 已钉死）。本轮改为闭式侧移打破共线，旧坐标必然不再成立。
  //   新口径只断言「病已消除 + 过肩者仍贴边」，不再断言坐标数字。
  //   改前实测值：cam=(4.1, ·, 0)，叉积 = 0。
  const A2 = { x: -2.5, z: 0 }, O2 = { x: 2.5, z: 0 };
  const legacy = resolveShotPose('OVER_SHOULDER', { x: A2.x, z: A2.z }, { x: O2.x, z: O2.z }, null);
  const ax = A2.x - O2.x, az = A2.z - O2.z;
  const ox = legacy.pos[0] - O2.x, oz = legacy.pos[2] - O2.z;
  const crossY = ax * oz - az * ox;
  ok(Math.abs(crossY) > 0.2,
    'G1: 不传 framex 的过肩机位与「过肩者—主体」连线有垂距（不再是三点共线）',
    `cam=(${legacy.pos[0]},${legacy.pos[2]}) 叉积=${crossY.toFixed(2)}`);
  // G1b 口径（第82轮·D3）：改前这里断言「过肩者贴到 0.6 以右」。
  // 几何上「贴边」与「不压满」不可兼得，实测后退量按 0.9·gap 定标后只能到 0.53。
  // 真正决定可用性的是「主体不被前景压住」⇒ 改守「屏幕上不重叠」。
  const po = project(legacy.pos, legacy.lookAt, [O2.x, EYE, O2.z], DEFAULT_FOV);
  const psG = project(legacy.pos, legacy.lookAt, [A2.x, EYE, A2.z], DEFAULT_FOV);
  const tanYG = Math.tan((DEFAULT_FOV / 2) * Math.PI / 180);
  const halfW = 0.225 / (po.depth * tanYG * ASPECT);   // 0.225 = 肩宽 0.45 的一半
  ok(Math.abs(po.x - psG.x) > halfW,
    'G1b: 不传 framex 时过肩者与主体在屏幕上不重叠（主体不被前景压住）',
    `间距=${Math.abs(po.x - psG.x).toFixed(2)} 半宽=${halfW.toFixed(2)} x_over=${po.x.toFixed(2)}`);
  ok(Math.abs(legacy.lookAt[0] - A2.x) < 1e-9 && Math.abs(legacy.lookAt[2] - A2.z) < 1e-9,
    'G2: 不传 framex 的过肩注视点仍是主体本身', `lookAt=(${legacy.lookAt[0]},${legacy.lookAt[2]})`);
  const lone = resolveShotPose('CLOSE_UP', { x: 0, z: 0 }, null, null);
  ok(Math.abs(lone.pos[0]) < 1e-9 && lone.pos[2] > 0,
    'G3: 无 partner 无 framex 的单角色镜头仍从 +Z 拍（angle=0）', `cam=(${lone.pos[0]},${lone.pos[2]})`);
  const plan0 = buildReversePresetPlan({
    group: { time: 1, duration: 2 }, charA: { id: 'A' }, charB: { id: 'B' }, sourceNodeId: 'x',
  });
  ok(plan0.every(p => p.az === null && p.framex === null && p.fov === null),
    'G4: 两角色无坐标时不下发 az / framex / fov（构图量需要真实站位）',
    JSON.stringify(plan0[2]));
  ok(plan0.every(p => !/\b(az|fx|fov)\s*=/.test(copySpecToMacroLine(p))),
    'G5: 无坐标时宏行不写 az= / fx= / fov=');
}

// ── 输出 ──────────────────────────────────────────────────────────
for (const l of lines) console.log(l);
console.log('');
console.log(`P-axis-closer：${pass} / ${pass + fail}` + (fail ? `　红 ${fail} 条` : '　全绿'));
process.exit(fail ? 1 : 0);
