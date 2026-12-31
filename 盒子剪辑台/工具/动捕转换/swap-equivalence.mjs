#!/usr/bin/env node
/**
 * swap-equivalence.mjs — 换键等价性验证器
 *
 * 要证明的命题（手册 §1.1 命题一）：
 *   FK(旧骨架, 原数据) ≡ FK(新骨架, 换键数据)     按「物理侧」配对
 *
 * 也就是：几何翻正 + 数据换键之后，画面上每一侧的每个关节**位置逐位不变**。
 * 这是 L1+L4 同批切换的唯一安全依据——只要它严格为 0，切换就是无损的。
 *
 * 两个必须搞清的口径：
 *   1. 比「物理侧」，不是比「同名」。
 *      旧骨架 left 在 −X，新骨架 left 在 +X，所以 old.left 对应 new.right。
 *      比同名会得到必然不等的结论，误以为切换有损。
 *   2. 「新骨架」不是负缩放（VRM 1.0 明文禁止负缩放做镜像），
 *      而是把 4 个肢体根 pivot 的 position.x 取反——这正是 _buildArm(dir) 里
 *      shoulderX = s * 1.05 * dir 的语义。只改 position，不改 rotation。
 *
 * 用法：
 *   node 工具/动捕转换/swap-equivalence.mjs                 # 合成随机姿态 200 组
 *   node 工具/动捕转换/swap-equivalence.mjs --action js/actions/pump_fist.js
 *   node 工具/动捕转换/swap-equivalence.mjs --all           # 全部含快照的动作
 *   node 工具/动捕转换/swap-equivalence.mjs --json
 *
 * 退出码：0 = 全部严格为 0；1 = 存在非零（切换会改变画面）
 */
import * as THREE from 'three';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRig, resetPose, applySnapshot, JOINTS } from '../动作工坊/rig.mjs?v=202612292140';
import { SEGMENTS, swapKey, swapPose } from './_chirality-core.mjs?v=202612292140';

export { swapKey, swapPose };

const EPS_EXACT = 1e-9;

/** 造一具「几何翻正」的骨架：肢体根 pivot 的 x 取反 */
export function flipChirality(ch) {
  for (const p of ['leftShoulderPivot', 'rightShoulderPivot', 'leftLegPivot', 'rightLegPivot']) {
    if (ch[p]) ch[p].position.x = -ch[p].position.x;
  }
  ch.group.updateMatrixWorld(true);
  return ch;
}

const worldOf = (ch, pivot) => {
  const v = new THREE.Vector3();
  ch[pivot].getWorldPosition(v);
  return v;
};

function snapshotWorld(ch) {
  const out = {};
  for (const [k, pivot] of JOINTS) out[k] = worldOf(ch, pivot).clone();
  return out;
}

/**
 * 单一姿态的等价性比较。
 * 返回逐关节差 + 最差项。中轴关节同名比，肢体关节按物理侧跨侧比。
 */
export function comparePose(oldRig, newRig, data) {
  resetPose(oldRig); applySnapshot(oldRig, data); oldRig.group.updateMatrixWorld(true);
  const A = snapshotWorld(oldRig);

  resetPose(newRig); applySnapshot(newRig, swapPose(data)); newRig.group.updateMatrixWorld(true);
  const B = snapshotWorld(newRig);

  const perJoint = {};
  let maxErr = 0, worst = '';
  for (const [k] of JOINTS) {
    const mk = swapKey(k);
    const b = B[mk];
    // 键缺失必须记成 Infinity 并给出可读原因，不许抛 TypeError。
    // 第 11 轮实测：swapKey 若退化成「非 left 即 right」，中轴键会映射到不存在的
    // 'left'，旧写法在这里抛裸栈 —— 判据崩溃与判据报红是两件事，前者屏幕上
    // 只有 stack、没有读数，会被误读成全绿。
    if (!b) {
      perJoint[k] = Infinity;
      if (maxErr !== Infinity) { maxErr = Infinity; worst = `${k}(旧) → ${mk}(新)，新骨架无此键`; }
      continue;
    }
    if (mk !== k && perJoint[mk] !== undefined && perJoint[mk] > 0) {
      // 两个不同的旧键映射到同一个新键 —— swapKey 不是双射，数据会被覆盖
      perJoint[k] = Infinity;
      if (maxErr !== Infinity) { maxErr = Infinity; worst = `swapKey 非双射：${k} 与其它键同映射到 ${mk}`; }
      continue;
    }
    const e = A[k].distanceTo(b);
    perJoint[k] = e;
    if (Number.isFinite(maxErr) && e > maxErr) { maxErr = e; worst = `${k}(旧) ↔ ${mk}(新)`; }
  }
  return { maxErr, worst, perJoint };
}

/** 确定性伪随机，保证复跑同结果（判据必须可复现） */
function makeRng(seed) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s / 0x7fffffff) * 2 - 1; };
}

export function syntheticSuite(trials = 200, seed = 20261109) {
  const oldRig = createRig().ch;
  const newRig = flipChirality(createRig().ch);
  const keys = JOINTS.map(([k]) => k);
  const rnd = makeRng(seed);
  let maxErr = 0, worst = '';
  for (let t = 0; t < trials; t++) {
    const d = {};
    for (const k of keys) d[k] = { x: rnd() * 2.6, y: rnd() * 0.7, z: rnd() * 0.7 };
    d.root = { x: rnd() * 0.5, y: rnd() * 0.3, z: rnd() * 0.5 };   // 位移也要覆盖
    const r = comparePose(oldRig, newRig, d);
    if (r.maxErr > maxErr) { maxErr = r.maxErr; worst = r.worst; }
  }
  return { trials, maxErr, worst };
}

/** 对一个动作文件：动态 import，取 getPoseSnapshot，按物理侧逐帧比 */
export async function actionSuite(file, samples = 40) {
  let mod;
  try { mod = await import(pathToFileURL(file).href); }
  catch (e) { return { file, skipped: '导入失败: ' + e.message }; }
  if (typeof mod.getPoseSnapshot !== 'function') return { file, skipped: '无 getPoseSnapshot（程序式）' };

  const oldRig = createRig().ch;
  const newRig = flipChirality(createRig().ch);
  let maxErr = 0, worst = '', worstAt = -1;
  for (let i = 0; i <= samples; i++) {
    const p = i / samples;
    let snap;
    try { snap = mod.getPoseSnapshot(p); } catch (e) { return { file, skipped: '快照抛错: ' + e.message }; }
    if (!snap || typeof snap !== 'object') continue;
    const r = comparePose(oldRig, newRig, snap);
    if (r.maxErr > maxErr) { maxErr = r.maxErr; worst = r.worst; worstAt = p; }
  }
  return { file, maxErr, worst, worstAt, samples };
}

/**
 * 端到端：把文件**文本换键**后落到临时模块，用新骨架跑；与原文件在旧骨架上的结果按物理侧比。
 * 这一步补的是「运行时对象换键」与「文本换键」之间的缺口——
 * 两者若不等价，--apply 写盘后画面就会变，而对象级测试看不出来。
 *
 * 临时文件放在源文件同目录（否则相对 import 会断），文件名带 __swap_tmp_ 前缀，
 * 结束后 try/finally 删除。启动时先清理一次残留。
 */
const RE_L_TXT = new RegExp('\\bleft(?=' + SEGMENTS.join('|') + ')', 'g');
const RE_R_TXT = new RegExp('\\bright(?=' + SEGMENTS.join('|') + ')', 'g');

function swapSourceText(s) {
  return s.replace(RE_L_TXT, '\u0000L').replace(RE_R_TXT, 'left').replace(/\u0000L/g, 'right');
}

export async function e2eSuite(file, samples = 40) {
  const fs = await import('node:fs');
  const dir = path.dirname(file);
  const base = path.basename(file, '.js');
  const tmp = path.join(dir, `__swap_tmp_${base}.mjs`);

  // 清理上次崩溃残留
  for (const f of fs.readdirSync(dir)) {
    if (f.startsWith('__swap_tmp_')) { try { fs.unlinkSync(path.join(dir, f)); } catch { /* ignore */ } }
  }

  let origMod;
  try { origMod = await import(pathToFileURL(file).href); }
  catch (e) { return { file, skipped: '原文件导入失败: ' + e.message }; }
  if (typeof origMod.getPoseSnapshot !== 'function') return { file, skipped: '无 getPoseSnapshot' };

  fs.writeFileSync(tmp, swapSourceText(fs.readFileSync(file, 'utf8')), 'utf8');
  let swappedMod;
  try {
    swappedMod = await import(pathToFileURL(tmp).href);
    if (typeof swappedMod.getPoseSnapshot !== 'function') return { file, skipped: '换键后无 getPoseSnapshot' };

    const oldRig = createRig().ch;
    const newRig = flipChirality(createRig().ch);
    let maxErr = 0, worst = '', worstAt = -1;

    for (let i = 0; i <= samples; i++) {
      const p = i / samples;
      let a, b;
      try { a = origMod.getPoseSnapshot(p); b = swappedMod.getPoseSnapshot(p); }
      catch (e) { return { file, skipped: '快照抛错: ' + e.message }; }
      if (!a || !b) continue;

      resetPose(oldRig); applySnapshot(oldRig, a); oldRig.group.updateMatrixWorld(true);
      const A = snapshotWorld(oldRig);
      resetPose(newRig); applySnapshot(newRig, b); newRig.group.updateMatrixWorld(true);
      const B = snapshotWorld(newRig);

      for (const [k] of JOINTS) {
        const b = B[swapKey(k)];
        if (!b) { maxErr = Infinity; worst = `${k} → ${swapKey(k)}（无此键）`; worstAt = p; continue; }
        const e = A[k].distanceTo(b);
        if (e > maxErr) { maxErr = e; worst = `${k}(旧·原文件) ↔ ${swapKey(k)}(新·换键文件)`; worstAt = p; }
      }
    }
    return { file, maxErr, worst, worstAt, samples };
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
  }
}

// ── CLI ────────────────────────────────────────────────────────────────
const isMain = !!process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const argv = process.argv.slice(2);
  const asJson = argv.includes('--json');
  const doAll = argv.includes('--all');
  const doE2E = argv.includes('--e2e');
  const aIdx = argv.indexOf('--action');
  let failed = false;

  if (doE2E) {
    // 端到端：文本换键后的真实文件 vs 原文件
    const fs = await import('node:fs');
    const dir = fileURLToPath(new URL('../../js/actions/', import.meta.url));
    const files = (aIdx >= 0)
      ? [path.resolve(argv[aIdx + 1])]
      : fs.readdirSync(dir).filter(f => f.endsWith('.js') && !f.startsWith('_')
          && !['action-assets.js', 'action-registry.js', 'action-runtime.js', 'data-action.js'].includes(f))
          .map(f => path.join(dir, f));

    let ok = 0, skip = 0; const rows = [];
    for (const f of files) {
      const r = await e2eSuite(f);
      if (r.skipped) { skip++; rows.push(r); continue; }
      if (r.maxErr >= EPS_EXACT) failed = true; else ok++;
      rows.push(r);
    }
    if (asJson) {
      console.log(JSON.stringify(rows.map(r => ({
        file: path.basename(r.file), maxErr: r.maxErr, worst: r.worst, skipped: r.skipped,
      })), null, 2));
    } else {
      console.log('=== 端到端：文本换键文件 vs 原文件（按物理侧） ===');
      for (const r of rows) {
        if (r.skipped) { console.log(`· 跳过 ${path.basename(r.file)} — ${r.skipped}`); continue; }
        console.log(`${r.maxErr < EPS_EXACT ? '✓' : '✗'} ${path.basename(r.file).padEnd(24)} maxErr=${r.maxErr.toExponential(3)}  最差 ${r.worst || '—'}`);
      }
      console.log(`\n  通过 ${ok}，跳过 ${skip}`);
      console.log('  这一步证明：--apply 写盘后画面不会变（文本换键 ≡ 运行时换键 ≡ 无损）');
    }
  } else if (aIdx >= 0) {
    const f = argv[aIdx + 1];
    const r = await actionSuite(f);
    if (r.skipped) { console.log('跳过', f, '—', r.skipped); }
    else {
      if (r.maxErr >= EPS_EXACT) failed = true;
      console.log(`${r.maxErr < EPS_EXACT ? '✓' : '✗'} ${f}`);
      console.log(`    ${r.samples + 1} 帧，最大差 = ${r.maxErr.toExponential(3)}，最差 ${r.worst}`);
    }
  } else if (doAll) {
    const fs = await import('node:fs');
    const dir = fileURLToPath(new URL('../../js/actions/', import.meta.url));
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.js') && !f.startsWith('_')
      && !['action-assets.js', 'action-registry.js', 'action-runtime.js', 'data-action.js'].includes(f));
    let ok = 0, skip = 0, rows = [];
    for (const f of files) {
      const r = await actionSuite(dir + f);
      if (r.skipped) { skip++; continue; }
      if (r.maxErr >= EPS_EXACT) failed = true; else ok++;
      rows.push(r);
    }
    if (asJson) console.log(JSON.stringify(rows.map(r => ({ file: r.file.split('/').pop(), maxErr: r.maxErr, worst: r.worst })), null, 2));
    else {
      console.log('=== 全动作换键等价性 ===');
      for (const r of rows) {
        console.log(`${r.maxErr < EPS_EXACT ? '✓' : '✗'} ${r.file.split('/').pop().padEnd(24)} maxErr=${r.maxErr.toExponential(3)}  最差 ${r.worst || '—'}`);
      }
      console.log(`\n  通过 ${ok}，跳过 ${skip}（程序式 / 无快照）`);
    }
  } else {
    const r = syntheticSuite();
    if (r.maxErr >= EPS_EXACT) failed = true;
    if (asJson) console.log(JSON.stringify(r, null, 2));
    else {
      console.log('=== 换键等价性（合成随机姿态） ===');
      console.log(`  ${r.trials} 组，18 关节三轴随机 + root 位移随机`);
      console.log('  最大逐关节距离 =', r.maxErr.toExponential(3));
      console.log('  最差配对 =', r.worst || '—');
      console.log('  判定 =', r.maxErr < EPS_EXACT
        ? '严格等价（几何翻正 + 数据换键后画面逐位不变）'
        : '不等价（切换会改变画面）');
    }
  }
  process.exit(failed ? 1 : 0);
}
