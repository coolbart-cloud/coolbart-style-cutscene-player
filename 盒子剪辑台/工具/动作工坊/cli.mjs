#!/usr/bin/env node
/**
 * cli.mjs — 动作工坊
 *
 * 一条命令做一件事：
 *   node 工具/动作工坊/cli.mjs axis                  # 打印 18 关节轴语义表 + 自检
 *   node 工具/动作工坊/cli.mjs audit                 # 全量签名 + 按名字审计（默认动作）
 *   node 工具/动作工坊/cli.mjs legs                  # 只看「腿全程不动」的动作
 *   node 工具/动作工坊/cli.mjs pose                  # 量 ACTION_LIBRARY 的 6 条定格
 *   node 工具/动作工坊/cli.mjs signature --out X.json # 存一份签名基线（改前）
 *   node 工具/动作工坊/cli.mjs diff --baseline X.json # 与基线逐项对照（改后）
 *   node 工具/动作工坊/cli.mjs check-expect          # 期望表自检：无遗漏/无重复/无指错 id
 *   node 工具/动作工坊/cli.mjs backup [--tag 名字]    # 备份动作相关文件到仓库外
 *
 * 所有产物默认写到仓库外：<_方块世界-过程归集>。仓库内不落任何过程文件。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..', '..');          // 盒子剪辑台
const SITE = path.resolve(ROOT, '..');                // 方块世界
const PROC = path.resolve(SITE, '..', '_方块世界-过程归集');

const argv = process.argv.slice(2);
const cmd = argv[0] || 'audit';
const flag = (n, d = null) => {
  const i = argv.indexOf('--' + n);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : (i >= 0 ? true : d);
};

const out = (s = '') => process.stdout.write(s + '\n');
const f3 = (v) => (v >= 0 ? ' ' : '') + v.toFixed(2);
const pad = (s, n) => String(s).padEnd(n);
const stamp = () => {
  const d = new Date();
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};

async function loadSignature() {
  return await import('./signature.mjs?v=202612292140');
}
async function loadExpect() {
  return await import('./expect.mjs?v=202612292140');
}

/* ── axis ─────────────────────────────────────────── */
async function cmdAxis() {
  const { AXIS_TABLE, checkHomogeneous } = await import('./axis.mjs?v=202612292140');
  const { rows, distinctX, distinctZ, homogeneous } = checkHomogeneous();
  out(pad('关节', 15) + pad('+x', 7) + pad('+z', 7) + '+y');
  for (const r of rows) out(pad(r.name, 15) + pad(r.x, 7) + pad(r.z, 7) + r.y);
  out('');
  out(`+x 语义：${distinctX.join(' / ')}    +z 语义：${distinctZ.join(' / ')}`);
  out(homogeneous ? '⇒ 十八关节同构，左右无镜像。' : '⇒ 存在镜像差异，需逐关节查表。');
  out('口诀：向前抬写负 x；向两侧张开左负右正 z；扭转用 y。');
}

/* ── audit / legs ─────────────────────────────────── */
async function cmdAudit(onlyLegs = false) {
  const { computeAll } = await loadSignature();
  const { auditOne } = await loadExpect();
  const all = computeAll();
  const ids = Object.keys(all).sort();

  if (!onlyLegs) {
    out(pad('动作', 20) + pad('右手升', 8) + pad('右前伸', 8) + pad('右脚前', 8) + pad('右脚升', 8) + pad('腰沉', 8) + pad('活动量', 8) + pad('腿幅', 7) + '问题');
    for (const id of ids) {
      const s = all[id];
      const iss = auditOne(s).map((x) => x.msg).join('；');
      out(pad(id, 20) + pad(f3(s.handR_up), 8) + pad(f3(s.handR_fwd), 8) + pad(f3(s.footR_fwd), 8) + pad(f3(s.footR_up), 8) + pad(f3(s.hip_drop), 8) + pad(f3(s.motion), 8) + pad(f3(s.legAmp), 7) + iss);
    }
  }

  const bad = ids.map((id) => ({ id, iss: auditOne(all[id]) })).filter((x) => x.iss.length);
  const silent = ids.filter((id) => all[id].legAmp <= 0.001);

  out('');
  out(`动作总数 ${ids.length}　腿部全程为零 ${silent.length} 个　有问题 ${bad.length} 个`);
  if (onlyLegs) {
    out('');
    out('腿全程零的动作：');
    for (const id of silent) {
      const s = all[id];
      const cat = path.basename(String(s.category || '?'));
      out(`  ${pad(id, 20)} 类别=${pad(cat, 10)} 手臂幅=${f3(s.armAmp)} 活动量=${f3(s.motion)}`);
    }
    return;
  }
  if (bad.length) {
    out('');
    out('按动作名判定的缺陷：');
    for (const b of bad) out(`  ${pad(b.id, 20)} ${b.iss.map((i) => i.msg).join('；')}`);
  }
}

/* ── signature / diff ─────────────────────────────── */
async function cmdSignature() {
  const { computeAll, roundSig } = await loadSignature();
  const all = computeAll();
  const data = {};
  for (const id of Object.keys(all).sort()) data[id] = roundSig(all[id]);
  const def = path.join(PROC, '06-运行时缓存', `动作签名-${stamp()}.json`);
  const file = flag('out') || def;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), root: ROOT, data }, null, 1), 'utf8');
  out(`已存签名基线：${file}`);
  out(`动作数 ${Object.keys(data).length}`);
}

async function cmdDiff() {
  const base = flag('baseline');
  if (!base || base === true) { out('需要 --baseline <file.json>'); process.exit(2); }
  const before = JSON.parse(fs.readFileSync(base, 'utf8')).data;
  const { computeAll, roundSig } = await loadSignature();
  const now = computeAll();
  const KEYS = ['handR_up', 'handR_fwd', 'handL_up', 'handL_fwd', 'footR_fwd', 'footR_up', 'footL_fwd', 'footL_up', 'hip_drop', 'head_drop', 'motion', 'legAmp'];
  const TH = 0.05;
  let changed = 0;
  out(pad('动作', 20) + '变化项（|Δ| > 0.05）');
  for (const id of Object.keys(now).sort()) {
    if (!before[id]) { out(pad(id, 20) + '新增（基线里没有）'); changed++; continue; }
    const diffs = [];
    for (const k of KEYS) {
      const d = (now[id][k] || 0) - (before[id][k] || 0);
      if (Math.abs(d) > TH) diffs.push(`${k} ${f3(before[id][k])}→${f3(now[id][k])}`);
    }
    if (diffs.length) { out(pad(id, 20) + diffs.join('  ')); changed++; }
  }
  out('');
  out(`有变化的动作 ${changed} 个 / 基线 ${Object.keys(before).length} 个`);
}

/* ── pose：ACTION_LIBRARY 的 6 条定格 ──────────────── */
function extractPoseEntries() {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'cut-player.js'), 'utf8');
  const at = src.indexOf('pose: [');
  if (at < 0) return null;
  const start = src.indexOf('[', at);
  // 用遮罩复制品数括号，避免注释/字符串里的括号干扰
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
    // eslint-disable-next-line no-new-func
    return new Function('return [' + body + ']')();
  } catch (e) {
    out('解析 pose 数组失败：' + e.message);
    return null;
  }
}

async function cmdPose() {
  const { createRig, applyVectorPose, measure } = await import('./rig.mjs?v=202612292140');
  const { POSE_EXPECT, scaleK } = await loadExpect();
  const entries = extractPoseEntries();
  if (!entries) { out('没找到 ACTION_LIBRARY 的 pose 数组'); return; }
  const { ch } = createRig();
  // 尺度因子：判定线全是世界单位，按当前骨架体素边长归一（与 P-joint-semantics 同一口径，
  // 两处都从 expect.mjs 取 k，不各算一份——同一张表两个调用点各算就会分叉）。
  const k = scaleK(ch._s);
  applyVectorPose(ch, {});
  const rest = measure(ch);
  const shoulderY = rest.shoulderR.y;
  // 头顶：头 pivot 之上约 1.4 倍骨骼基准长（s=0.42 ⇒ 0.59）
  const headTopY = rest.head.y + 1.4 * (ch._s || 0.42);

  out(pad('条目标签', 12) + pad('双腕x间距', 11) + pad('双手前后差', 11) + pad('双手高', 9) + pad('双踝x间距', 11) + '判定');
  for (const e of entries) {
    if (!e.joints) { out(pad(e.label || e.type, 12) + '（无 joints，运行时驱动，跳过）'); continue; }
    applyVectorPose(ch, e.joints);
    const w = measure(ch);
    const label = e.label || e.type;
    // 测量上下文。判定线全部在 expect.mjs 的 POSE_EXPECT 表里，这里只量数。
    const m = {
      span: Math.abs(w.wristL.x - w.wristR.x),                 // 一前一后是 ±x 写反的指纹：见 zGap
      zGap: Math.abs(w.wristL.z - w.wristR.z),                 // 双手 z 之差
      high: Math.max(w.wristL.y, w.wristR.y),
      bothUp: Math.min(w.wristL.y, w.wristR.y) > shoulderY + 0.5 * k,
      shoulderUpRef: shoulderY + 0.5 * k,
      feetSpan: Math.abs(w.ankleL.x - w.ankleR.x),
      wristR_fwd: w.wristR.z - rest.wristR.z,
      wristR_headDist: w.wristR.distanceTo(w.head),
      // 单侧定格（指点 / 思考者）第 12 轮 L3 换键后驱动的是左臂，测量必须给左腕同口径字段，
      // 否则判据只能盯右腕，产品一换侧就红成噪音。
      wristL_fwd: w.wristL.z - rest.wristL.z,
      wristL_headDist: w.wristL.distanceTo(w.head),
      sideL: w.wristL.x - rest.shoulderL.x,   // 腕在自己肩左/右侧：±x 写反的镜像指纹（sideX 同侧偏为大正数）
      sideR: w.wristR.x - rest.shoulderR.x,
      sideX: (w.wristL.x - rest.shoulderL.x) * (w.wristR.x - rest.shoulderR.x),
    };
    const notes = POSE_EXPECT
      .filter((p) => p.match.test(label))
      .map((p) => p.test(m, k))
      .filter(Boolean);
    out(pad(label, 12) + pad(m.span.toFixed(2), 11) + pad(m.zGap.toFixed(2), 11) + pad(m.high.toFixed(2), 9) + pad(m.feetSpan.toFixed(2), 11) + (notes.length ? notes.join('；') : 'ok'));
  }
  out('');
  out(`参考：静止 双腕 x 间距 ${Math.abs(rest.wristL.x - rest.wristR.x).toFixed(2)}，双踝 x 间距 ${Math.abs(rest.ankleL.x - rest.ankleR.x).toFixed(2)}，双手前后差 0.00，肩高 ${shoulderY.toFixed(2)}，头顶 ${headTopY.toFixed(2)}`);
}

/* ── backup ───────────────────────────────────────── */
function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
}
function cmdBackup() {
  const tag = flag('tag') === true || !flag('tag') ? '动作工坊' : String(flag('tag'));
  const dest = path.join(PROC, '05-备份', `${stamp()}-${tag}`);
  fs.mkdirSync(dest, { recursive: true });

  const actDir = path.join(ROOT, 'js', 'actions');
  const files = fs.readdirSync(actDir).filter((f) => f.endsWith('.js')).sort();
  const manifest = { at: new Date().toISOString(), source: actDir, files: [] };

  const actDest = path.join(dest, 'js-actions');
  fs.mkdirSync(actDest, { recursive: true });
  for (const f of files) {
    fs.copyFileSync(path.join(actDir, f), path.join(actDest, f));
    manifest.files.push({ file: f, bytes: fs.statSync(path.join(actDir, f)).size, sha16: sha256(path.join(actDir, f)) });
  }
  for (const rel of ['js/cut-player.js', 'js/node-registry.js', 'js/characters.js', 'js/frame-render.js']) {
    const src = path.join(ROOT, rel);
    if (!fs.existsSync(src)) continue;
    const d = path.join(dest, rel.replace(/\//g, '-'));
    fs.copyFileSync(src, d);
    manifest.files.push({ file: rel, bytes: fs.statSync(src).size, sha16: sha256(src) });
  }
  fs.writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify(manifest, null, 1), 'utf8');
  out(`已备份 ${manifest.files.length} 个文件 → ${dest}`);
  out(`js/actions 下 .js 共 ${files.length} 个（含注册表/资产表/上下文三件套）；清单 manifest.json 内含 sha16`);
}

/* ── try：改之前先算一遍 ──────────────────────────── */
async function cmdTry() {
  const id = argv[1];
  const set = flag('set');
  if (!id || !set || set === true) {
    out('用法：cli.mjs try <动作id> --set leftLeg:0.25,rightLeg:0.25[,rightArm:-1.2]');
    process.exit(2);
  }
  const override = {};
  for (const pair of String(set).split(',')) {
    const [k, v] = pair.split(':');
    if (!k || v === undefined) continue;
    override[k.trim()] = Number(v);
  }
  const { createRig, applySnapshot, measure, restPose } = await import('./rig.mjs?v=202612292140');
  const { getAction } = await import('../../js/actions/action-registry.js?v=202612292140');
  const mod = getAction(id);
  if (!mod || typeof mod.getPoseSnapshot !== 'function') { out(`没有动作 ${id} 或其快照`); process.exit(2); }

  const { ch } = createRig();
  const rest = restPose(ch);
  const KEYS = ['handR_up', 'handR_fwd', 'handL_up', 'handL_fwd', 'footR_fwd', 'footR_up', 'footL_fwd', 'footL_up', 'hip_drop', 'head_drop', 'motion', 'legAmp'];

  const run = (ov) => {
    const m = {
      handR_up: -99, handR_fwd: -99, handL_up: -99, handL_fwd: -99,
      footR_fwd: -99, footR_up: -99, footL_fwd: -99, footL_up: -99,
      hip_drop: 0, head_drop: 0, motion: 0, legAmp: 0,
    };
    let prev = null;
    for (let i = 0; i <= 20; i++) {
      const p = i / 20;
      const snap = { ...(mod.getPoseSnapshot(p) || {}), ...ov };
      applySnapshot(ch, snap);
      const w = measure(ch);
      m.handR_up = Math.max(m.handR_up, w.wristR.y - rest.shoulderR.y);
      m.handR_fwd = Math.max(m.handR_fwd, w.wristR.z - rest.wristR.z);
      m.handL_up = Math.max(m.handL_up, w.wristL.y - rest.shoulderL.y);
      m.handL_fwd = Math.max(m.handL_fwd, w.wristL.z - rest.wristL.z);
      m.footR_fwd = Math.max(m.footR_fwd, w.ankleR.z - rest.ankleR.z);
      m.footR_up = Math.max(m.footR_up, w.ankleR.y - rest.ankleR.y);
      m.footL_fwd = Math.max(m.footL_fwd, w.ankleL.z - rest.ankleL.z);
      m.footL_up = Math.max(m.footL_up, w.ankleL.y - rest.ankleL.y);
      m.hip_drop = Math.min(m.hip_drop, w.waist.y - rest.waist.y);
      m.head_drop = Math.min(m.head_drop, w.head.y - rest.head.y);
      if (prev) m.motion += w.wristR.distanceTo(prev.wR) + w.ankleR.distanceTo(prev.aR);
      prev = { wR: w.wristR, aR: w.ankleR };
      for (const k of ['leftLeg', 'rightLeg', 'leftShin', 'rightShin', 'leftAnkle', 'rightAnkle']) {
        if (typeof snap[k] === 'number') m.legAmp = Math.max(m.legAmp, Math.abs(snap[k]));
      }
    }
    return m;
  };

  const base = run({});
  const after = run(override);
  out(`动作 ${id}　覆盖 ${JSON.stringify(override)}`);
  out(pad('指标', 14) + pad('改前', 9) + pad('改后', 9) + 'Δ');
  for (const k of KEYS) {
    const d = after[k] - base[k];
    const mark = Math.abs(d) > 0.05 ? '  ←' : '';
    out(pad(k, 14) + pad(f3(base[k]), 9) + pad(f3(after[k]), 9) + f3(d) + mark);
  }
}

/* ── check-expect：期望表硬闸（R32：清单写错比没有更危险） ─────────── */
async function cmdCheckExpect() {
  let expect;
  try {
    expect = await loadExpect();
  } catch (e) {
    out('期望表自身无法加载（重复条目会在 import 时抛错）：');
    out('  ✗ ' + e.message);
    process.exitCode = 2;
    return;
  }
  const { EXPECT, LEG_STATIC, RULES, POSE_EXPECT } = expect;
  const reg = await import('../../js/actions/action-registry.js?v=202612292140');
  const regIds = reg.ids();
  const problems = [];
  const ruleKeys = new Set(RULES.map((r) => r.key));

  // A1 每个注册动作都有期望条目（无遗漏）
  for (const id of regIds) if (!EXPECT[id]) problems.push(`A1 缺期望条目：${id}`);
  // A2 每个期望条目都指向真实动作（无指错 id）
  for (const id of Object.keys(EXPECT)) if (!reg.getAction(id)) problems.push(`A2 期望条目指向不存在的动作：${id}`);
  for (const id of Object.keys(LEG_STATIC)) if (!reg.getAction(id)) problems.push(`A2 腿例外表指向不存在的动作：${id}`);
  // A3 规则引用合法
  for (const [id, e] of Object.entries(EXPECT)) {
    if (!Array.isArray(e.rules)) { problems.push(`A3 ${id} 的 rules 不是数组`); continue; }
    for (const k of e.rules) if (!ruleKeys.has(k)) problems.push(`A3 ${id} 引用未知规则：${k}`);
  }
  // A4 每条腿例外必须在期望表里登记过
  for (const id of Object.keys(LEG_STATIC)) if (!EXPECT[id]) problems.push(`A4 腿例外 id ${id} 不在期望表`);
  // A5 每条都要有依据：src ∈ {contract, heuristic} 且 why 非空
  for (const [id, e] of Object.entries(EXPECT)) {
    if (!['contract', 'heuristic'].includes(e.src)) problems.push(`A5 ${id} 的 src 必须是 contract|heuristic，现在是 ${JSON.stringify(e.src)}`);
    if (!e.why || !String(e.why).trim()) problems.push(`A5 ${id} 缺 why（语义依据）`);
  }
  for (const [id, e] of Object.entries(LEG_STATIC)) {
    if (!e.why || !String(e.why).trim()) problems.push(`A5 腿例外 ${id} 缺 why`);
  }
  // A6 定格期望表条目完整
  POSE_EXPECT.forEach((p, i) => {
    if (!(p.match instanceof RegExp)) problems.push(`A6 POSE_EXPECT[${i}]（${p.key}）缺 match 正则`);
    if (typeof p.test !== 'function') problems.push(`A6 POSE_EXPECT[${i}]（${p.key}）缺 test 函数`);
    if (!['contract', 'heuristic'].includes(p.src)) problems.push(`A6 POSE_EXPECT[${i}]（${p.key}）src 非法`);
    if (!p.why || !String(p.why).trim()) problems.push(`A6 POSE_EXPECT[${i}]（${p.key}）缺 why`);
  });
  // 重复条目兜底：buildMap 在 import 时抛错，上面 catch 已报红

  const withRules = Object.values(EXPECT).filter((e) => e.rules.length).length;
  out(`注册动作 ${regIds.length}　期望条目 ${Object.keys(EXPECT).length}　腿静默例外 ${Object.keys(LEG_STATIC).length}　带方向规则的动作 ${withRules}　定格期望 ${POSE_EXPECT.length}`);
  if (problems.length) {
    out('');
    for (const p of problems) out('  ✗ ' + p);
    out(`期望表自检失败 ${problems.length} 处`);
    process.exitCode = 2;
  } else {
    out('期望表自检通过：无遗漏、无重复、无指错 id、每条带依据。');
  }
}

/* ── 分发 ─────────────────────────────────────────── */
const main = async () => {
  if (cmd === 'axis') return cmdAxis();
  if (cmd === 'audit') return cmdAudit(false);
  if (cmd === 'legs') return cmdAudit(true);
  if (cmd === 'pose') return cmdPose();
  if (cmd === 'signature') return cmdSignature();
  if (cmd === 'diff') return cmdDiff();
  if (cmd === 'check-expect') return cmdCheckExpect();
  if (cmd === 'backup') return cmdBackup();
  if (cmd === 'try') return cmdTry();
  out(`未知命令：${cmd}`);
  out('可用：axis | audit | legs | pose | signature | diff | check-expect | try | backup');
  process.exit(2);
};
main().catch((e) => { console.error(e); process.exit(1); });
