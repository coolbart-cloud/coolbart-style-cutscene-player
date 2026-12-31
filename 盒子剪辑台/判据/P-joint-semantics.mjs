#!/usr/bin/env node
/**
 * P-joint-semantics — 关节符号 ↔ 末端方向的语义闸门（期望表的常驻执行体）
 *
 * 守什么。守的是「动作名字 ↔ 末端方向」这一层语义。
 *
 *   动作文件写的是 18 个 pivot 的 rotation 数值。把符号写反（前伸写成正 x、
 *   下沉写成负 y）不会崩、不会缺帧、像素照样有 —— 三格画面里人物只是朝
 *   反方向做动作。这种缺陷签名量不出来就是静默的，必须拿期望表去量。
 *
 *   期望表 `工具/动作工坊/expect.mjs`（79 条 EXPECT + 15 条 LEG_STATIC +
 *   5 条 POSE_EXPECT）是**已人工核实过的唯一期望权威**（62 条 contract +
 *   17 条 heuristic，每条带 src 与 why）。本判据只消费它，不另立一套期望
 *   —— 两套期望表必然漂移（R31/R32）。规则阈值也直接引用它的 RULES /
 *   THRESHOLDS 原文，断言 label 摘每条规则的 msg 原文（R23）。
 *
 * 三层断言（14 条）。
 *   A 期望表自洽（2 条）。A1 直接子进程跑 `工具/动作工坊/cli.mjs check-expect`
 *     —— 它的 A1~A6（无遗漏/无重复/无指错 id/规则引用合法/腿例外在册/每条带
 *     依据）就是期望表自洽的既定断言，跑同一份而不是复制一份（R32：清单
 *     复制必漂移）。A2 注册动作数 == 期望条目数（现算，不写死 79）。
 *   B 末端签名（6 条）。对注册表全部动作（现 79 个），逐个 getPoseSnapshot
 *     在 21 个进度点（i/20，i=0..20，含两端）采样 → 喂给真实骨架（rig.mjs
 *     createRig/applySnapshot，口径与 frame-render.js 的 _jointsForApply 一致）
 *     → 量手腕/脚踝/头/腰世界坐标 → 按 EXPECT[id].rules 逐条断言 raise/
 *     forward/kick/drop/step + THRESHOLDS，并按「默认 legs=moving、例外只认
 *     LEG_STATIC」审计腿静默。采样与量测复用 signature.mjs 的 computeAll
 *     （cli.mjs audit 同源），不复制公式。
 *   C 定格断言（6 条）。从 js/cut-player.js 的 ACTION_LIBRARY pose 数组解析
 *     出全部带 joints 的定格条目（现 6 条），按 cmdPose 同口径构造测量上下文
 *     （span/zGap/bothUp/feetSpan/wristR_fwd/wristR_headDist），逐条 POSE_EXPECT
 *     断言；并要求每条定格至少命中一条 POSE_EXPECT、每条 POSE_EXPECT 至少
 *     命中一条定格 —— 两向防静默（新增定格不许绕过期望，改坏 match 正则不许
 *     变死条目）。
 *
 * 为什么本判据不拉 server、不开浏览器。
 *   action-registry.js / rig.mjs / signature.mjs / expect.mjs 全是纯 JS +
 *   node_modules/three，`node` 直接 import 就能跑；cli.mjs check-expect 用
 *   process.execPath 子进程跑，同样离线。
 *
 * 用法：node 判据/P-joint-semantics.mjs
 */

import path from 'node:path';
import fs from 'node:fs';
import cp from 'node:child_process';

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

// ── 期望权威（唯一真源，只 import 不复制） ─────────────────────────────
const { EXPECT, LEG_STATIC, RULES, THRESHOLDS, POSE_EXPECT, SCALE_REF_VOXEL, SCALE_REF_TOP_Y, scaleK, thresholdsAt } = await import('../工具/动作工坊/expect.mjs?v=202612292140');
const reg = await import('../js/actions/action-registry.js?v=202612292140');
const regIds = reg.ids();

// ── 尺度因子（2026-11-12 引入） ─────────────────────────────────────
// 阈值是世界单位，标定在旧写实骨架（体素边长 0.42 / rest 顶高 2.2575）上。
// v4 Q 版化把体素边长统一到 voxel.js 的 VOXEL_SIZE=0.3，全部末端位移同比缩到
// 0.7143 —— 旋转语义没变、动作文件没变，只有「米」这一层量纲变了。
// 所以判定线随 k 缩，签名保持真实米数（不归一化签名，避免把 root 绝对位移也一起缩）。
const { VOXEL_SIZE } = await import('../js/voxel.js?v=202612292140');
const k = scaleK(VOXEL_SIZE);
const TH = thresholdsAt(k);   // 报红时贴实际判定线，不贴「0.2」这种标定值

// ── A 期望表自洽 ─────────────────────────────────────────────────────
group('A 期望表自洽');
const cliPath = path.join(ROOT, '工具', '动作工坊', 'cli.mjs');
const ck = cp.spawnSync(process.execPath, [cliPath, 'check-expect'], { encoding: 'utf8' });
const ckOut = String(ck.stdout || '');
const ckRed = ckOut.split(/\r?\n/).filter((l) => l.includes('✗'));
ok(ck.status === 0 && ckRed.length === 0,
  'A1: cli.mjs check-expect 通过——无遗漏、无重复、无指错 id、每条带依据（同一份断言跑子进程，不复制清单）',
  'exit=' + ck.status + '，✗ ' + ckRed.length + ' 处：' + ckRed.slice(0, 4).join(' ｜ '));
note(ckOut.split(/\r?\n/)[0] || '');
ok(regIds.length === Object.keys(EXPECT).length,
  'A2: 注册动作数 == 期望条目数（现算 ' + regIds.length + '，一一对应，缺一即红）',
  'registry=' + regIds.length + '  EXPECT=' + Object.keys(EXPECT).length);

// 尺度基准自检：体素边长算出的 k 必须与真实几何算出的 k 吻合。
// 守的是「阈值还有效」这件事本身——若有人改了 VOXEL_SIZE 却没同步基准，
// 或改了骨架比例（Q 版加头/缩腿）而体素边长不变，两条 k 就会分叉，
// 此时所有绝对阈值都已漂移，必须先校准再谈动作对错。
const { createRig: _probeRig, restPose: _probeRest } = await import('../工具/动作工坊/rig.mjs?v=202612292140');
const _probe = _probeRig();
const _restY0 = _probeRest(_probe.ch).head.y;
const kGeom = _restY0 / SCALE_REF_TOP_Y;
note('尺度因子 k = ' + k.toFixed(4) + '（VOXEL_SIZE ' + VOXEL_SIZE + ' / 标定 ' + SCALE_REF_VOXEL + '）；实测几何 k = ' + kGeom.toFixed(4) + '（rest 顶高 ' + _restY0.toFixed(4) + ' / 标定 ' + SCALE_REF_TOP_Y + '）');
ok(Math.abs(kGeom - k) <= 0.05,
  'A3: 尺度基准自洽——体素边长算出的 k 与真实几何算出的 k 吻合（容差 0.05，超出说明 VOXEL_SIZE 与骨架比例已分叉、全部绝对阈值失效）',
  'k_voxel=' + k.toFixed(4) + '  k_geom=' + kGeom.toFixed(4) + '  差 ' + Math.abs(kGeom - k).toFixed(4));

// ── B 末端签名 ───────────────────────────────────────────────────────
group('B 末端签名（21 个进度点采样 → 真实骨架量末端 → EXPECT.rules + LEG_STATIC）');
const { computeAll } = await import('../工具/动作工坊/signature.mjs?v=202612292140');
const all = computeAll();   // registry 全动作 × 21 点（i/20），cli.mjs audit 同源
ok(Object.keys(all).length === regIds.length,
  'B0: 全部注册动作都有末端签名（' + Object.keys(all).length + ' / ' + regIds.length + '）',
  '缺签名：' + regIds.filter((id) => !all[id]).join(', '));

// 每条规则的证据字段（量的是哪些末端，报红时贴实测值 —— R27）；阈值贴**实际判定线**（已乘 k）
const EVID = {
  raise:   (s) => 'handR_up=' + s.handR_up.toFixed(3) + ' handL_up=' + s.handL_up.toFixed(3) + '（阈值 ' + TH.raise + '）',
  forward: (s) => 'handR_fwd=' + s.handR_fwd.toFixed(3) + ' handL_fwd=' + s.handL_fwd.toFixed(3) + '（阈值 ' + TH.forward + '）',
  kick:    (s) => 'footR_fwd=' + s.footR_fwd.toFixed(3) + ' footR_up=' + s.footR_up.toFixed(3) + ' footL_fwd=' + s.footL_fwd.toFixed(3) + ' footL_up=' + s.footL_up.toFixed(3) + '（阈值 ' + TH.kick + '）',
  drop:    (s) => 'hip_drop=' + s.hip_drop.toFixed(3) + '（阈值 -' + TH.drop + '）',
  step:    (s) => 'footR_fwd=' + s.footR_fwd.toFixed(3) + ' footL_fwd=' + s.footL_fwd.toFixed(3) + ' motion=' + s.motion.toFixed(3) + '（阈值 ' + TH.step + '/' + +(0.6 * k).toFixed(3) + '）',
};
for (const r of RULES) {
  const owed = regIds.filter((id) => EXPECT[id] && EXPECT[id].rules.includes(r.key));
  const bad = owed.filter((id) => {
    const s = all[id];
    return !s || !r.test(s, k);
  });
  ok(bad.length === 0,
    'B-' + r.key + ': 「' + r.msg + '」（阈值 ' + TH[r.key] + ' = 标定 ' + THRESHOLDS[r.key] + ' × k ' + k.toFixed(3) + '，承诺动作 ' + owed.length + ' 个）',
    bad.slice(0, 6).map((id) => id + ' ' + (all[id] ? EVID[r.key](all[id]) : '无签名')).join(' ｜ '));
}
// 腿部静默：expect.mjs 口径——「默认所有动作 legs='moving'（腿全程为零即报红），
// 只有上半身表演……才入 LEG_STATIC，每条带 why」
const legOwed = regIds.filter((id) => !LEG_STATIC[id]);
const legBad = legOwed.filter((id) => all[id] && all[id].legAmp <= 0.001);
ok(legBad.length === 0,
  'B-leg: 默认 legs=moving（腿全程为零即报红），例外只认 LEG_STATIC 显式登记（现 ' + Object.keys(LEG_STATIC).length + ' 条）',
  legBad.slice(0, 6).map((id) => id + ' legAmp=' + (all[id] ? all[id].legAmp.toFixed(3) : '无签名')).join(' ｜ '));

// ── C 定格断言（ACTION_LIBRARY pose 数组 × POSE_EXPECT） ─────────────
group('C 定格断言（ACTION_LIBRARY 带 joints 的定格 × POSE_EXPECT）');

// 与 cli.mjs cmdPose 的 extractPoseEntries 逐条同构：遮罩注释后数括号取 pose 数组，
// getDuration(...) 替换为 2 后求值（数组里含运行时驱动条目，求值需要它可调用）。
function extractPoseEntries() {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'cut-player.js'), 'utf8');
  const at = src.indexOf('pose: [');
  if (at < 0) return null;
  const start = src.indexOf('[', at);
  const masked = src.replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
  let depth = 0, end = -1;
  for (let i = start; i < masked.length; i++) {
    if (masked[i] === '[') depth++;
    else if (masked[i] === ']') { depth--; if (depth === 0) { end = i; break; } }
  }
  if (end < 0) return null;
  let body = src.slice(start + 1, end);
  body = body.replace(/getDuration\([^)]*\)/g, '2');
  try {
    return new Function('return [' + body + ']')();
  } catch {
    return null;
  }
}

const entries = extractPoseEntries();
ok(Array.isArray(entries) && entries.length > 0,
  'C0: ACTION_LIBRARY pose 数组可解析（' + (entries ? entries.length : 0) + ' 条目）',
  '解析失败或为空');
const joint = (entries || []).filter((e) => e.joints && typeof e.joints === 'object');
const runtime = (entries || []).filter((e) => !e.joints);
note('带 joints 的定格 ' + joint.length + ' 条（' + joint.map((e) => e.label || e.type).join('/') + '）；运行时驱动 ' + runtime.length + ' 条（无 joints，不在本层）');

const { createRig, applyVectorPose, measure } = await import('../工具/动作工坊/rig.mjs?v=202612292140');
const { ch } = createRig();
applyVectorPose(ch, {});
const rest = measure(ch);
const shoulderY = rest.shoulderR.y;

// 测量上下文与 cli.mjs cmdPose 逐条同构（cmdPose 只量数，判定线全在 POSE_EXPECT）
function poseContext(e) {
  applyVectorPose(ch, e.joints);
  const w = measure(ch);
  return {
    span: Math.abs(w.wristL.x - w.wristR.x),
    zGap: Math.abs(w.wristL.z - w.wristR.z),
    high: Math.max(w.wristL.y, w.wristR.y),
    bothUp: Math.min(w.wristL.y, w.wristR.y) > shoulderY + 0.5 * k,
    shoulderUpRef: shoulderY + 0.5 * k,
    feetSpan: Math.abs(w.ankleL.x - w.ankleR.x),
    wristR_fwd: w.wristR.z - rest.wristR.z,
    wristR_headDist: w.wristR.distanceTo(w.head),
    sideL: w.wristL.x - rest.shoulderL.x,   // 与 cli.mjs cmdPose 同构：±x 写反的镜像指纹
    sideR: w.wristR.x - rest.shoulderR.x,
    sideX: (w.wristL.x - rest.shoulderL.x) * (w.wristR.x - rest.shoulderR.x),
  };
}

const ctxOf = new Map();
for (const e of joint) ctxOf.set(e, poseContext(e));

// 两向防静默：每条 POSE_EXPECT 至少命中一条定格（match 改坏即死条目）；
// 每条定格至少被一条 POSE_EXPECT 覆盖（新增定格不许绕过期望）。
for (const p of POSE_EXPECT) {
  const hit = joint.filter((e) => p.match.test(e.label || e.type));
  const bad = hit.map((e) => ({ label: e.label || e.type, def: p.test(ctxOf.get(e), k) })).filter((x) => x.def);
  ok(hit.length > 0 && bad.length === 0,
    'C-' + p.key + ': [' + p.src + '] ' + p.why,
    hit.length === 0
      ? 'match ' + p.match + ' 在 ACTION_LIBRARY 里零命中（死条目）'
      : bad.map((x) => x.label + '：' + x.def).join(' ｜ '));
}
const uncovered = joint.filter((e) => !POSE_EXPECT.some((p) => p.match.test(e.label || e.type)));
ok(uncovered.length === 0,
  'C-cover: 每条带 joints 的定格（现 ' + joint.length + ' 条）至少命中一条 POSE_EXPECT（新增定格不许静默绕过期望）',
  uncovered.map((e) => e.label || e.type).join('/') + '（共 ' + uncovered.length + ' 条未覆盖）');

// ── 输出 ─────────────────────────────────────────────────────────────
for (const l of lines) console.log(l);
console.log('');
console.log('P-joint-semantics：' + pass + ' / ' + (pass + fail) + (fail ? '　红 ' + fail + ' 条' : '　全绿'));
process.exit(fail ? 1 : 0);
