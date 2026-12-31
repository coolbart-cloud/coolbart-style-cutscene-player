#!/usr/bin/env node
/**
 * P-w11-handwritten-source-sampling.mjs — W11 WP08-B
 *
 * 4 个手写武器动作 + combo 的播放源采样/时间映射收口：
 *  - 旧 _hitRemap 必须抽到 legacy-hitstop 共享纯函数；
 *  - getPoseSnapshot 继续保留 legacy 顿帧包装，sampleSourcePose 暴露未重映射源姿态；
 *  - update 在宿主注入 playbackTimeMap 时必须按 map 得到的源进度驱动，不能再二次 hitRemap；
 *  - 无 map 的旧实时路径保持原行为。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const url = (rel) => withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href);

let passed = 0;
let failed = 0;
function ok(condition, label, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}
const approx = (a, b, eps = 1e-8) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

const { getActionMeta } = await import(url('js/node-registry.js'));
const timeMap = await import(url('js/playback-time-map.mjs'));
const actionRegistry = await import(url('js/actions/action-registry.js'));

const HITSTOP_ACTIONS = [
  { id: 'ground_skimmer', file: 'ground_skimmer.js', seconds: 0.06 },
  { id: 'hover_threat', file: 'hover_threat.js', seconds: 0.06 },
  { id: 'pin_press', file: 'pin_press.js', seconds: 0.1 },
  { id: 'hover_parley', file: 'hover_parley.js', seconds: 0.1 },
];
const ALL_ACTIONS = [
  ...HITSTOP_ACTIONS,
  { id: 'combo', file: 'combo.js', seconds: 0 },
];

function makePivot() {
  return { rotation: { x: 0, y: 0, z: 0, set() {} } };
}
function makeCtx() {
  const pivots = {};
  const target = {
    actElapsed: 0,
    actDuration: 5,
    state: 'playing',
  };
  return new Proxy(target, {
    get(t, prop) {
      if (typeof prop === 'string' && prop.endsWith('Pivot')) {
        if (!pivots[prop]) pivots[prop] = makePivot();
        return pivots[prop];
      }
      return t[prop];
    },
    set(t, prop, value) {
      t[prop] = value;
      return true;
    },
  });
}
function numericJointPairs(snapshot) {
  return Object.entries(snapshot || {})
    .filter(([key, value]) => key !== 'root' && typeof value === 'number');
}

// WP08B-01：共享内核文件与导出。
const helperPath = path.join(ROOT, 'js/actions/legacy-hitstop.js');
ok(fs.existsSync(helperPath), 'WP08B-01a js/actions/legacy-hitstop.js 存在');
let helper = null;
if (fs.existsSync(helperPath)) {
  helper = await import(url('js/actions/legacy-hitstop.js'));
  ok(typeof helper.legacyHitRemap === 'function', 'WP08B-01b 导出 legacyHitRemap');
  ok(typeof helper.resolveLegacyActionProgress === 'function', 'WP08B-01c 导出 resolveLegacyActionProgress');
} else {
  ok(false, 'WP08B-01b 导出 legacyHitRemap（文件缺失）');
  ok(false, 'WP08B-01c 导出 resolveLegacyActionProgress（文件缺失）');
}

if (helper) {
  // 与四份旧公式同构：H 前不变；[H,H+hsNorm) 钳 H；之后压缩到 1。
  const H = 0.65;
  const C = 2;
  const hs = 0.1 / C;
  ok(approx(helper.legacyHitRemap(0.2, { hitAt: H, seconds: 0.1, clipDuration: C }), 0.2),
    'WP08B-02a 命中前进度不变');
  ok(approx(helper.legacyHitRemap(H + hs * 0.5, { hitAt: H, seconds: 0.1, clipDuration: C }), H),
    'WP08B-02b 顿帧区间钳在命中相位');
  const after = helper.legacyHitRemap(H + hs + (1 - H - hs) * 0.5, { hitAt: H, seconds: 0.1, clipDuration: C });
  ok(after > H && after < 1, 'WP08B-02c 顿帧后压缩余段', JSON.stringify({ after }));

  const map = timeMap.compilePlaybackTimeMap({
    clipDuration: C,
    windowDuration: 5,
    contactPhase: H,
    policy: { mode: 'hold-tail', rate: 1, hitstopSeconds: 0.1, tail: 'hold-last' },
  });
  const mapped = helper.resolveLegacyActionProgress({
    elapsed: 0.2 * C,
    total: 5,
    hitAt: H,
    hitstopSeconds: 0.1,
    clipDuration: C,
    playbackTimeMap: map,
  });
  ok(approx(mapped, 0.2, 1e-6), 'WP08B-02d 注入 map 时优先使用 map 源进度', JSON.stringify({ mapped }));

  const legacyP = H + (0.1 / C) * 0.5;
  const legacy = helper.resolveLegacyActionProgress({
    elapsed: legacyP * C,
    total: C,
    hitAt: H,
    hitstopSeconds: 0.1,
    clipDuration: C,
    playbackTimeMap: null,
  });
  ok(approx(legacy, H), 'WP08B-02e 无 map 时保留旧 hitRemap', JSON.stringify({ legacy }));
}

for (const item of ALL_ACTIONS) {
  const src = fs.readFileSync(path.join(ROOT, 'js/actions', item.file), 'utf8');
  const mod = await import(url(`js/actions/${item.file}`));
  const label = item.id;

  ok(typeof mod.sampleSourcePose === 'function'
    || typeof mod.getPoseSnapshot?.sourcePose === 'function',
  `WP08B-03 ${label} 暴露 sampleSourcePose`);

  const sampleSource = (u) => {
    if (typeof mod.sampleSourcePose === 'function') return mod.sampleSourcePose(u);
    if (typeof mod.getPoseSnapshot?.sourcePose === 'function') return mod.getPoseSnapshot.sourcePose(u);
    return null;
  };

  if (item.seconds > 0) {
    ok(/legacyHitRemap/.test(src), `WP08B-04 ${label} 不再私有复制 hitstop 公式（引用共享函数）`);
    ok(!/function\s+_hitRemap\s*\(/.test(src), `WP08B-04b ${label} 本地 _hitRemap 定义已移除`);

    const phase = Number(getActionMeta(label)?.hitAt);
    const C = Number(mod.duration);
    const hsNorm = item.seconds / C;
    const pFreezeA = phase + hsNorm * 0.25;
    const pFreezeB = phase + hsNorm * 0.75;
    const legacyA = mod.getPoseSnapshot(pFreezeA);
    const legacyB = mod.getPoseSnapshot(pFreezeB);
    const rawA = sampleSource(pFreezeA);
    const rawB = sampleSource(pFreezeB);
    const legacySame = numericJointPairs(legacyA).every(([k, v]) => approx(v, legacyB[k], 1e-10));
    const rawMoves = numericJointPairs(rawA).some(([k, v]) => Math.abs(v - Number(rawB[k])) > 1e-5);
    ok(legacySame, `WP08B-05a ${label} 旧 getPoseSnapshot 在顿帧区间仍冻结`);
    ok(rawMoves, `WP08B-05b ${label} sampleSourcePose 不做二次 hitRemap`);
  }

  const registryPose = actionRegistry.getSourcePoseSnapshotForModule(mod, 0.2);
  const expectedRaw = sampleSource(0.2);
  const registryMismatches = expectedRaw
    ? numericJointPairs(expectedRaw).slice(0, 8)
      .filter(([key, value]) => !approx(registryPose?.[key], value, 1e-10))
    : [{ key: 'sampler', expected: 'function', actual: typeof registryPose }];
  ok(registryMismatches.length === 0,
    `WP08B-08 ${label} action-registry 源采样接缝返回 raw pose`,
    JSON.stringify(registryMismatches.slice(0, 3)));

  // 实时 update：hold-tail D=5，在命中前 u=0.2 处由 map 给出源进度；
  // update 写出的关节应与 raw source 快照一致（LAG/曲线两边同源）。
  const phase = Number(getActionMeta(label)?.hitAt) || 0.5;
  const C = Number(mod.duration);
  const map = timeMap.compilePlaybackTimeMap({
    clipDuration: C,
    windowDuration: 5,
    contactPhase: phase,
    policy: { mode: 'hold-tail', rate: 1, hitstopSeconds: item.seconds || 0.1, tail: 'hold-last' },
  });
  const ctx = makeCtx();
  ctx.actDuration = 5;
  ctx.actElapsed = 0.2 * C;
  ctx.playbackTimeMap = map;
  let updateError = null;
  try {
    mod.update(ctx, 0);
  } catch (e) {
    updateError = e.message;
  }
  const snap = sampleSource(0.2);
  const pairs = snap ? numericJointPairs(snap).slice(0, 8) : [];
  const mismatches = [];
  for (const [key, expected] of pairs) {
    const pivot = ctx[`${key}Pivot`];
    const actual = pivot?.rotation?.x;
    if (!approx(actual, expected, 1e-7)) {
      mismatches.push({ key, expected, actual });
    }
  }
  ok(!!snap && !updateError && mismatches.length === 0,
    `WP08B-06 ${label} update 注入 map 后按源进度驱动`,
    JSON.stringify({ updateError, missingSampler: !snap, mismatches: mismatches.slice(0, 3) }));

  // 无 map、旧窗口 p=0.2（所有动作 phase>0.2，hitRemap 命中前为恒等）时不得被 map 改造破坏。
  const legacyCtx = makeCtx();
  legacyCtx.actDuration = C;
  legacyCtx.actElapsed = 0.2 * C;
  mod.update(legacyCtx, 0);
  const legacySnap = mod.getPoseSnapshot(0.2);
  const legacyMismatches = numericJointPairs(legacySnap).slice(0, 8)
    .filter(([key, expected]) => !approx(legacyCtx[`${key}Pivot`]?.rotation?.x, expected, 1e-7));
  ok(legacyMismatches.length === 0,
    `WP08B-07 ${label} 无 map 旧实时路径保持`,
    JSON.stringify(legacyMismatches.slice(0, 3)));
}

// WP08B-09：动作顿帧秒数必须以 node-registry 为命令端/W10/播放共享元数据源，
// 动作模块只允许保留缺注册表时的防御性兜底，并导出实际值供判据核对。
for (const item of ALL_ACTIONS) {
  const meta = getActionMeta(item.id);
  ok(Number(meta?.hitstopSeconds) === item.seconds,
    `WP08B-09a ${item.id} 注册表 hitstopSeconds=${item.seconds}`,
    JSON.stringify({ actual: meta?.hitstopSeconds }));

  const mod = await import(url(`js/actions/${item.file}`));
  ok(Number(mod.HITSTOP_SECONDS) === item.seconds,
    `WP08B-09b ${item.id} 动作模块导出的 HITSTOP_SECONDS 与注册表一致`,
    JSON.stringify({ actual: mod.HITSTOP_SECONDS }));
}

if (helper) {
  // WP08B-10：legacy map 也必须使用归一化后的动作 HS；旧实现 legacy 分支硬编码 0.10，
  // 会让 ground_skimmer/hover_threat 等 0.06s 动作在显式 legacy sidecar 下改变顿帧长度。
  const legacyMetaMap = timeMap.compilePlaybackTimeMap({
    clipDuration: 2,
    windowDuration: 2,
    contactPhase: 0.63,
    policy: { mode: 'legacy', rate: 1 },
    meta: { hitstopSeconds: 0.06 },
  });
  const legacyFreeze = legacyMetaMap.freezeWindow
    ? legacyMetaMap.freezeWindow.end - legacyMetaMap.freezeWindow.start
    : null;
  ok(approx(legacyFreeze, 0.06, 1e-9),
    'WP08B-10 compile legacy 使用 meta.hitstopSeconds',
    JSON.stringify({ legacyFreeze, hitstopSeconds: legacyMetaMap.hitstopSeconds }));

  // WP08B-11：动作 helper 懒编译 node.playback 时，必须把模块旧 HS 作为 meta 传给内核；
  // 显式 policy.hitstopSeconds 仍由 normalizePlaybackPolicy 优先。
  const owner = {};
  helper.resolveLegacyActionProgress({
    elapsed: 0,
    total: 5,
    hitAt: 0.63,
    hitstopSeconds: 0.06,
    clipDuration: 2,
    playbackPolicy: { mode: 'hold-tail', rate: 1, tail: 'hold-last' },
    cacheOwner: owner,
  });
  ok(approx(owner._legacyPbMap?.hitstopSeconds, 0.06, 1e-9),
    'WP08B-11 helper 懒编译透传动作 hitstop meta',
    JSON.stringify({ hitstopSeconds: owner._legacyPbMap?.hitstopSeconds }));
}

const cutPlayerSrc = fs.readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');
ok(/const playbackPolicy = node\.playback \|\| null/.test(cutPlayerSrc),
  'WP08B-12a 缺省 node.playback 归一为 null 并交给时间内核识别 legacy');
ok(!/if \(!node \|\| !node\.playback\) continue;/.test(cutPlayerSrc),
  'WP08B-12b 默认 legacy generic 节点不再因缺少显式 playback 而跳过 map 编译');
ok(/compilePlaybackTimeMap\(\{[\s\S]*?policy:\s*playbackPolicy,[\s\S]*?meta:\s*ctx\.meta/.test(cutPlayerSrc),
  'WP08B-12c CutPlayer._attachPlaybackPolicies 编译时传入归一策略与 action meta（WP09-E 起经共享解析器）');

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
