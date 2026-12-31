#!/usr/bin/env node
/**
 * P-snapshot-parity.mjs — 三格画面的姿态快照必须等于播放时的姿态
 *
 * 为什么需要它（第16轮）。
 *   取帧链路 `frame-render.js` 第 3 步调 `mod.getPoseSnapshot(p)` 校正角色姿态，
 *   三格画面就是用户判断「这个镜头对不对」的唯一依据。但这条链路与播放链路之间
 *   没有任何比对，于是出现了两层各自独立的错：
 *
 *   ① **名字错**：取帧用 `node.type`（'fly'/'leap_fwd'/'leap_back'/'slide'），
 *      播放用 `node.animState`（'flying'/'leap_forward'/…）。前者在 action-registry
 *      里解析不到模块 ⇒ getPoseSnapshot 返回 null ⇒ `_jointsForApply(null)` 铺满全零
 *      ⇒ 12 种一次性移动动作卡的三格是「笔直站着」。形态/文字/拖动/像素计数全正常。
 *   ② **变体丢**：快照签名只有 progress，4 个动作的 variant 分支在快照里一律按 neutral，
 *      于是「左手前飞」卡的三格画的是双臂并身。
 *
 * 守什么（三组）。
 *   A 快照 == 播放：同一 variant、同一进度下，getPoseSnapshot 给出的每个关节 rotation.x
 *     必须等于 update() 实际写下的值。这才是「三格画面 = 播放画面」的机器判据。
 *   B 变体真的分区：同一动作的 left / neutral / right 三份快照必须彼此不同
 *     （否则 A 组会因「三份都等于 neutral」而全绿 —— 那正是修复前的状态）。
 *   C 缺省兼容：不传 variant 时必须逐位等于 neutral（22 个既有模块走两参调用，
 *     签名加参不能改变它们的行为）。
 *
 * 与 P-variant-side 的分工。
 *   那支判据用**静态幅值**判「驱动侧（ctx.*Pivot 赋值）标签侧 == 实际侧」；
 *   本判据用**运行期**判「快照侧（out.* 拼装）与驱动侧一致」。两种写法各有专属尺。
 *
 * 口径说明。
 *   只比 rotation.x：三格取帧的 `_jointsForApply` 只把标量写进 rotation.x，
 *   update 里 rotation.y/z 的摆动不进画面（`frame-render.js` 注释写定）。
 *   位置量（bodyPivot.position.y 等）也不比：那是 timeline.seek 的职责。
 *   容差 1e-9：两边都是同一数学式的结果，不是两次采样的近似。
 *
 * 用法：node 判据/P-snapshot-parity.mjs
 * 离线可跑：只依赖 js/actions/* 与 工具/动作工坊/rig.mjs，不启动 server、不碰浏览器。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');
const imp = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
function note(msg) { lines.push('  ·· ' + msg); }
function onCrash(e) {
  for (const l of lines) console.log(l);
  console.log('');
  console.log(`P-snapshot-parity：崩溃于第 ${pass + fail + 1} 条断言 —— ${e && e.message ? e.message : e}`);
  console.log('  判据崩溃 ≠ 判据报红：崩溃说明后续断言没跑，读数不可信。');
  process.exit(1);
}
process.on('uncaughtException', onCrash);
process.on('unhandledRejection', onCrash);

const { createRig, resetPose } = await imp('工具/动作工坊/rig.mjs');
const registry = await imp('js/actions/action-registry.js');

/** 被守的四个动作：registry id ↔ 文件名（README 口径：id 与文件名同义） */
const TARGETS = ['flying', 'leap_forward', 'leap_backward', 'slide_landing'];
// 变体清单单一真源 = node-registry 的 ACTION_VARIANTS（C8：不另立第二份字面量）
const { ACTION_VARIANTS: VARIANTS } = await imp('js/node-registry.js');
/** 进度点：避开 0 与 1（起止处整段包络为 0，三态天然相同，判不出变体） */
const POINTS = [0.1, 0.3, 0.5, 0.7, 0.9];
const TOL = 1e-9;

const origLog = console.log;
const silent = (fn) => { console.log = () => {}; try { return fn(); } finally { console.log = origLog; } };

/** 跑 update 到指定进度，收集每个关节的 rotation.x（未写到的关节为 0） */
function driveTo(mod, variant, p) {
  const { ch } = createRig();
  resetPose(ch);
  ch._moveVariant = variant;
  ch._moveTotalLen = 1;
  ch._moveWalkedLen = p;        // update 里 p = _moveWalkedLen / _moveTotalLen
  silent(() => mod.update(ch, 1 / 60));
  const out = {};
  for (const [joint, pivot] of Object.entries(JOINTS_MAP)) {
    const pv = ch[pivot];
    if (pv) out[joint] = pv.rotation.x;
  }
  return out;
}

const { POSE_JOINT_MAP: JOINTS_MAP } = await imp('js/skeleton-manifest.js');

const snaps = {};   // `${id}|${variant}|${p}` → snapshot

group('A 快照 == 播放（4 动作 × 3 变体 × 5 进度点）');
for (const id of TARGETS) {
  const mod = await imp(`js/actions/${id.replace(/_/g, '-')}.js`);
  const modId = mod.id;
  ok(modId === id, `A ${id}：模块 id 与 registry id 一致（${modId}）`, `模块导出 id=${modId}`);
  for (const v of VARIANTS) {
    let worst = 0, worstJoint = '', checked = 0;
    for (const p of POINTS) {
      const snap = registry.getPoseSnapshot(id, p, v);
      snaps[`${id}|${v}|${p}`] = snap;
      if (!snap) { worst = Infinity; worstJoint = '（快照为 null）'; break; }
      const drv = driveTo(mod, v, p);
      for (const joint of Object.keys(JOINTS_MAP)) {
        // 快照没给的关节按 0 计（applyPose 会先铺零），驱动侧 resetPose 后也是 0
        const a = Number.isFinite(snap[joint]) ? snap[joint] : 0;
        const b = Number.isFinite(drv[joint]) ? drv[joint] : 0;
        const d = Math.abs(a - b);
        checked++;
        if (d > worst) { worst = d; worstJoint = `${joint}@p=${p} 快照 ${a.toFixed(6)} / 播放 ${b.toFixed(6)}`; }
      }
    }
    ok(worst <= TOL,
      `A ${id} variant='${v}'：${checked} 个关节值全部一致（最大差 ${Number.isFinite(worst) ? worst.toExponential(1) : '∞'}）`,
      worstJoint);
  }
}

group('B 变体真的分区（三份快照必须彼此不同）');
// 为什么是「至少一个进度点」而不是「每个进度点」：
//   leap 的落地缓冲段（p>0.75）与 slide 的 neutral 支**设计上就不区分变体**（update 里同一组数值）。
//   要求每点都不同会把「设计如此」判成缺陷。真正要防的是「三份快照完全一样」
//   —— 那是修复前的状态（一律 neutral），也是「加了参数但没接线」的典型形态。
for (const id of TARGETS) {
  const perPoint = [];
  for (const p of POINTS) {
    const L = snaps[`${id}|left|${p}`], N = snaps[`${id}|neutral|${p}`], R = snaps[`${id}|right|${p}`];
    if (!L || !N || !R) { perPoint.push({ p, d: -1 }); continue; }
    const maxDiff = (x, y) => Object.keys(JOINTS_MAP)
      .reduce((m, j) => Math.max(m, Math.abs((x[j] || 0) - (y[j] || 0))), 0);
    perPoint.push({ p, d: Math.min(maxDiff(L, N), maxDiff(R, N), maxDiff(L, R)) });
  }
  const viable = perPoint.filter(x => x.d > 0.05);
  const nullPt = perPoint.filter(x => x.d < 0);
  ok(nullPt.length === 0 && viable.length > 0,
    `B ${id}：${viable.length}/${POINTS.length} 个进度点上三态彼此不同（差异 > 0.05 rad）`,
    nullPt.length ? '有进度点快照为 null' : '三份快照逐位相同 —— variant 参数没接线');
  note(`${id} 各进度点三态最小差异：` + perPoint.map(x => `p=${x.p}:${x.d < 0 ? 'null' : x.d.toFixed(3)}`).join(' '));
}

group('C 缺省兼容（不传 variant == neutral，逐位相同）');
for (const id of TARGETS) {
  let worst = 0;
  for (const p of POINTS) {
    const a = registry.getPoseSnapshot(id, p);              // 两参调用（22 个既有模块的用法）
    const b = snaps[`${id}|neutral|${p}`];
    if (!a || !b) { worst = Infinity; break; }
    for (const j of Object.keys(JOINTS_MAP)) {
      worst = Math.max(worst, Math.abs((a[j] || 0) - (b[j] || 0)));
    }
  }
  ok(worst <= TOL, `C ${id}：两参调用逐位等于 neutral（最大差 ${Number.isFinite(worst) ? worst.toExponential(1) : '∞'}）`);
}

group('D 未知变体不改变行为（按 neutral 处理，不抛错、不返 null）');
for (const id of TARGETS) {
  const p = 0.5;
  const odd = registry.getPoseSnapshot(id, p, 'foo');
  const neu = snaps[`${id}|neutral|${p}`];
  const same = odd && neu && Object.keys(JOINTS_MAP).every(j => Math.abs((odd[j] || 0) - (neu[j] || 0)) <= TOL);
  ok(!!same, `D ${id}：variant='foo' 按 neutral 处理（不抛错）`);
}

// ── E/F 取帧的名字口径 ────────────────────────────────────────────────
// 为什么单独立一组：A~D 守的是「快照内容对不对」，但它们全都通过 `registry.getPoseSnapshot(id)`
// 直接拿 id。真正的取帧链路先要把**节点**翻译成一个 id（`frameActionKey`），
// 这一步错了，A~D 再绿也没用 —— 修复前正是这样：'fly' 解析不到 ⇒ null ⇒ 三格全零。
const cutPlayer = await imp('js/cut-player.js');
const LIB = cutPlayer.ACTION_LIBRARY;
const ONESHOT = [];
for (const cat of Object.keys(LIB)) for (const def of LIB[cat]) if (def.oneshot === true) ONESHOT.push(def);

group('E 取帧名字口径（frameActionKey）：一次性动作必须解析得到模块');
ok(ONESHOT.length >= 12, `E0：动作库里有 ≥12 个一次性移动动作（实际 ${ONESHOT.length}）`, `实际 ${ONESHOT.length}`);
const unresolved = [];
for (const def of ONESHOT) {
  const key = cutPlayer.frameActionKey(def);
  const snap = key ? registry.getPoseSnapshot(key, 0.5) : null;
  if (!snap) unresolved.push(`${def.type}(animState=${def.animState}) → ${key}`);
  // 口径自证：一次性动作的 key 必须来自 animState，不能回落到 type
  if (key !== def.animState) unresolved.push(`${def.type}：key=${key} 但 animState=${def.animState}（未走 animState 优先）`);
}
ok(unresolved.length === 0,
  `E1：${ONESHOT.length} 个一次性动作经 frameActionKey 全部解析到快照，且 key 来自 animState`,
  unresolved.join('; '));

group('F 取帧调用点不回退到 node.type');
// 结构断言（不是复刻逻辑）：buildFrameActors 里若又出现 `getActionPoseSnapshot(n.type`，
// 说明有人把口径改回去了。以文本形式守，是因为该函数在 HTML 内联，无法 import 复用。
const htmlSrc = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
const usesOldKey = /getActionPoseSnapshot\(\s*n\.type\s*[,)]/.test(htmlSrc);
// W11 WP-03：buildFrameActors 先 const key = frameActionKey(n)，再由源采样/旧采样闭包共用。
const usesNewKey = /getActionPoseSnapshot\(\s*frameActionKey\(\s*n\s*\)/.test(htmlSrc)
  || (/const key = frameActionKey\(n\)/.test(htmlSrc)
    && /getActionPoseSnapshot\(\s*key\s*,/.test(htmlSrc)
    && /getActionSourcePoseSnapshot\(\s*key\s*,/.test(htmlSrc));
ok(!usesOldKey && usesNewKey,
  'F1：buildFrameActors 用 frameActionKey(n) 取动作名，不再直接传 n.type',
  `旧写法出现=${usesOldKey} 新写法出现=${usesNewKey}`);
// 参数里含 `frameActionKey(n)` —— 里面有一层 `)`，所以不能用 `[^)]*`
const passesVariant = /getActionPoseSnapshot\([^;\n]*n\.variant\s*\)/.test(htmlSrc);
ok(passesVariant, 'F2：buildFrameActors 把 n.variant 传进快照（否则变体卡三格画中性）',
  passesVariant ? '' : '没找到 n.variant 作为第三参');

for (const l of lines) console.log(l);
console.log('');
console.log(`P-snapshot-parity：${pass} / ${pass + fail}${fail ? `　红 ${fail} 条` : '　全绿'}`);
process.exit(fail ? 1 : 0);
