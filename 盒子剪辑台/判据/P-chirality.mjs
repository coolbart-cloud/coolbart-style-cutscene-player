#!/usr/bin/env node
/**
 * P-chirality — 骨架手性：声明、几何、镜像算子、换键无损
 *
 * 守什么。
 *   本项目「左右」长期没有过任何可断言的数字：`left` 落在 −X 这一事实只存在于
 *   `characters.js:586` 的一个实参 `-1` 里，而 `dwpose_detector.py`、`pose-keymapper`、
 *   转换器 MAP 各自手抄了一遍。六份副本互不引用，没有任何机制能发现它们对不上——
 *   直到肉眼看见动作错乱（第 8 轮挥手「开局双臂交叉」）。
 *
 *   本判据把这件事变成四组数字：
 *     A 骨架声明（4 条）：rest 下 18 关节的实际位置，与 `js/skeleton-manifest.js`
 *       声明的 chirality / forward 一致；左右对称未被破坏。
 *     B 镜像算子（3 条）：`mirrorPose` 必须是「换键 + (x,−y,−z)」而不是「只换键」。
 *        第 11 轮实测：只换键做不出画面镜像（差 2.628），带取反才是 0.000e+0。
 *     C 换键无损（3 条）：旧骨架+原数据 与 新骨架+换键数据，按**物理侧**逐关节相同。
 *        这条是 L1+L4 同批切换的唯一安全依据。79 个动作必须逐个 0.000e+0。
 *     D 换键可执行（4 条）：文本换键的 dry-run 校验——数值序列逐位相同、中轴键计数
 *        不变、中文标签不被改动、无 CRLF。
 *     E 单一真值（5 条）：`chirality` 字面量只允许出现在 manifest 一处；18 条关节清单
 *        也只允许一处手写，五个消费方全部派生；studio 子站的副本与主站逐字节一致。
 *
 * 为什么 A 组是绿的却不是废的。
 *   声明当前为 `standard`（与第 12 轮 L1 翻正后的几何一致），所以 A 组绿。它的价值在
 *   **锁住声明与实现的一致性**：谁改了 `characters.js` 的 dir 而没改 manifest，A 组立刻红；
 *   谁改了 manifest 而没改几何，也一样红。这是「常驻守卫」，不是一次性验收。
 *
 * 判据不判行号（rule 8）：全部以「符号 + 内容集合 / 数量 + 存在性」表达。
 *
 * 依据：`封装相关事项/45-工作项-左右手性统一与根治.md` §1.1、§2.2、§7.2、§14。
 *
 * 用法：node 判据/P-chirality.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { SKELETON, LEFT_X_SIGN, JOINTS as JOINT_SPECS, JOINT_SIDE } from '../js/skeleton-manifest.js?v=202612292140';
import { JOINTS, createRig } from '../工具/动作工坊/rig.mjs?v=202612292140';
import { swapKey, mirrorPose, poseDistance } from '../工具/动捕转换/_chirality-core.mjs?v=202612292140';
import { measure, equivariance } from '../工具/动捕转换/probe-chirality.mjs?v=202612292140';
import { syntheticSuite, actionSuite } from '../工具/动捕转换/swap-equivalence.mjs?v=202612292140';
import { checkFile } from '../工具/动捕转换/swap-actions.mjs?v=202612292140';

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, '..');
const ACT_DIR = path.join(ROOT, 'js', 'actions');
const EPS_EXACT = 1e-9;
const QUAT_TOL = 1e-6;

let pass = 0, fail = 0;
const lines = [];
const group = (n) => { lines.push(''); lines.push(`【${n}】`); };
function ok(cond, label, detail) {
  if (cond) { pass++; lines.push('  ok  ' + label); }
  else { fail++; lines.push('  NO  ' + label + (detail === undefined ? '' : '  →  ' + detail)); }
}
/** 屏蔽 createRig 内部的建构日志，否则判据报告被 "[VoxelCharacter v3]" 淹没 */
function silently(fn) {
  const orig = console.log;
  console.log = () => {};
  try { return fn(); } finally { console.log = orig; }
}
async function silentlyAsync(fn) {
  const orig = console.log;
  console.log = () => {};
  try { return await fn(); } finally { console.log = orig; }
}
const exp = (n) => (n === 0 ? '0' : Number.isFinite(n) ? n.toExponential(2) : String(n));

/**
 * 崩溃保护：判据崩溃 ≠ 判据报红。
 * 前者屏幕上只有裸栈、没有任何读数，很容易被误读成「跑完了、是绿的」——
 * 第 11 轮实跑就误读过一次。故崩溃时也要输出一行可读结论 + 已完成的读数。
 */
function onCrash(e) {
  for (const l of lines) console.log(l);
  console.log('');
  console.log(`P-chirality：崩溃于第 ${pass + fail + 1} 条断言 —— ${e && e.message ? e.message : e}`);
  console.log('  判据崩溃 ≠ 判据报红：崩溃说明后续断言没跑，读数不可信。');
  process.exit(1);
}
process.on('uncaughtException', onCrash);
process.on('unhandledRejection', onCrash);

// ══ A 组 · 骨架声明与几何一致 ══════════════════════════════════════
group(`A 骨架声明与几何一致（声明 chirality=${SKELETON.chirality}）`);
const { ch } = silently(() => createRig());
const M = silently(() => measure(ch));

ok(JOINTS.length === 18, 'A1: 关节表 18 条，且每条 pivot 都在角色上',
  `实际 ${JOINTS.length} 条，缺失 ${JOINTS.filter(([, p]) => !ch[p]).map(([k]) => k).join(',') || '无'}`);

ok(Math.sign(M.joints.leftWrist.x) === LEFT_X_SIGN,
  `A2: 旋转符号与声明一致 —— leftWrist.x 应为 ${LEFT_X_SIGN > 0 ? '+' : '−'}`,
  `实测 ${M.joints.leftWrist.x.toFixed(6)}，实测 chirality=${M.chirality}`);

ok(Math.sign(M.joints.leftLeg.x) === LEFT_X_SIGN,
  `A3: 腿链与臂链同手性 —— leftLeg.x 应为 ${LEFT_X_SIGN > 0 ? '+' : '−'}`,
  `实测 ${M.joints.leftLeg.x.toFixed(6)}（只翻手臂不翻腿会让上下半身反手）`);

const fwdZ = M.mouthDir ? Math.sign(M.mouthDir.z) : 0;
ok((SKELETON.forward === '+Z' && fwdZ > 0) || (SKELETON.forward === '−Z' && fwdZ < 0),
  `A4: 脸朝向与声明一致 —— forward=${SKELETON.forward}，判据用 mouth−head 的水平投影`,
  `mouth.z−head.z=${M.mouthDir ? M.mouthDir.z.toFixed(6) : 'N/A'}`);

const symPairs = ['Wrist', 'Leg', 'Shoulder', 'Ankle'];
const symBad = symPairs.filter(s => Math.abs(Math.abs(M.joints['left' + s].x) - Math.abs(M.joints['right' + s].x)) > EPS_EXACT);
ok(symBad.length === 0, 'A5: 左右对称未被破坏（|left.x| == |right.x|，四对关节）',
  symBad.map(s => `${s}: ${M.joints['left' + s].x.toFixed(6)} vs ${M.joints['right' + s].x.toFixed(6)}`).join(' | ') || undefined);

// 中轴键由 swapKey 派生（换不动的就是中轴），不自建清单——check C8 守「清单单一真源」
const axis = JOINTS.map(([k]) => k).filter(k => swapKey(k) === k);
const axisBad = axis.filter(k => Math.abs(M.joints[k].x) > EPS_EXACT);
ok(axisBad.length === 0, 'A6: 中轴关节 x 严格为 0（不许被顺带镜像）',
  axisBad.map(k => `${k}=${M.joints[k].x.toFixed(6)}`).join(',') || `中轴 ${axis.length} 个：${axis.join('/')}`);

// ══ B 组 · 镜像算子自洽 ════════════════════════════════════════════
group('B 镜像算子：必须是「换键 + (x,−y,−z)」，不是「只换键」');
const EQ = silently(() => equivariance(ch, 40));

ok(EQ.maxErr < EPS_EXACT,
  'B1: FK(mirror(D)) == Mirror(FK(D))，逐关节精确相等',
  `maxErr=${exp(EQ.maxErr)}，最差 ${EQ.worst || '—'}（只换键不取反时此值约 2.6）`);

const probePose = { leftArm: { x: 0.7, y: 0.42, z: -1.1 }, rightForearm: { x: -0.3, y: -0.6, z: 0.8 } };
const mp = mirrorPose(probePose);
ok(mp.rightArm && mp.rightArm.x === probePose.leftArm.x
  && mp.rightArm.y === -probePose.leftArm.y && mp.rightArm.z === -probePose.leftArm.z,
  'B2: mirrorPose 换键且翻转 y/z，x 不动',
  JSON.stringify(mp.rightArm));

// 双重镜像必须回到自身。用四元数夹角，阈值 1e−6（底噪 5.16e−8，见手册 §2.2）
const twice = mirrorPose(mirrorPose(probePose));
const idem = poseDistance(probePose, twice);
ok(idem.maxDelta < QUAT_TOL, 'B3: 双重镜像幂等（镜像两次回到自身）',
  `maxΔ=${exp(idem.maxDelta)} rad，阈值 ${QUAT_TOL}`);

// ══ C 组 · 换键无损 ════════════════════════════════════════════════
group('C 换键无损：旧骨架+原数据 ≡ 新骨架+换键数据（按物理侧）');
const SY = silently(() => syntheticSuite(200));

ok(SY.maxErr < EPS_EXACT,
  `C1: 合成 ${SY.trials} 组随机姿态（18 关节三轴 + root 位移），逐关节精确相同`,
  `maxErr=${exp(SY.maxErr)}，最差 ${SY.worst || '—'}`);

const files = fs.readdirSync(ACT_DIR)
  .filter(f => f.endsWith('.js') && !f.startsWith('_')
    && !['action-assets.js', 'action-registry.js', 'action-runtime.js', 'data-action.js', 'legacy-hitstop.js'].includes(f))
  .sort();

const actRows = await silentlyAsync(async () => {
  const out = [];
  for (const f of files) out.push(await actionSuite(path.join(ACT_DIR, f)));
  return out;
});

// C2 先判「有没有」再判「对不对」（R27）：跳过数必须为 0，否则后面的 0 是假绿
const acted = actRows;
const skipped = acted.filter(r => r.skipped);
ok(skipped.length === 0,
  `C2: ${files.length} 个动作模块全部取到快照，无一跳过`,
  skipped.map(r => `${path.basename(r.file)}: ${r.skipped}`).join(' | ') || undefined);

const actBad = acted.filter(r => !r.skipped && r.maxErr >= EPS_EXACT);
ok(actBad.length === 0,
  `C3: 全部动作换键后画面逐关节不变`,
  actBad.map(r => `${path.basename(r.file)}=${exp(r.maxErr)}`).join(',') || undefined);

const maxAct = acted.reduce((m, r) => (r.skipped ? m : Math.max(m, r.maxErr)), 0);
ok(acted.length === files.length,
  `C4: 比对的模块数等于目录内动作模块数（${files.length}）`,
  `实到 ${acted.length}，最大差 ${exp(maxAct)}`);

// ══ D 组 · 换键可执行（文本级 dry-run）═════════════════════════════
group('D 换键 dry-run：数值序列逐位相同、中轴键不变、中文标签不动');
const txtRows = files.map(f => silently(() => checkFile(path.join(ACT_DIR, f))));

ok(txtRows.length === files.length && txtRows.every(r => typeof r.nL === 'number'),
  'D1: 每个动作文件都完成文本换键试算', `${txtRows.length} / ${files.length}`);

const txtBad = txtRows.filter(r => !r.ok);
ok(txtBad.length === 0, 'D2: 全部通过内置校验（left/right 计数对调、数值序列、中轴键、中文标签、语义值）',
  txtBad.map(r => `${path.basename(r.file)}: ${r.errs.join(';')}`).join(' | ') || undefined);

const totalSwap = txtRows.reduce((a, r) => a + r.nL + r.nR, 0);
ok(totalSwap > 0, 'D3: 换键正则确有命中（防「正则写错 ⇒ 零替换全绿」）',
  `命中 ${totalSwap} 处`);

const crlf = txtRows.filter(r => r.crlf);
ok(crlf.length === 0, 'D4: 无 CRLF 行尾（写盘不会发生行尾归一）',
  crlf.map(r => path.basename(r.file)).join(',') || undefined);

// ══ E 组 · 单一真值源 ═════════════════════════════════════════════
group('E 单一真值：chirality 只在一处声明');
ok(SKELETON && ['standard', 'mirrored'].includes(SKELETON.chirality),
  'E1: skeleton-manifest 导出合法 chirality',
  `实际 ${SKELETON.chirality}`);

// 只扫 js/ 源码，抓「又声明了一份」：chirality: '<值>'
const jsDir = path.join(ROOT, 'js');
const decls = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (!e.name.endsWith('.js')) continue;
    if (e.name === 'skeleton-manifest.js') continue;
    const src = fs.readFileSync(p, 'utf8');
    if (/chirality\s*:\s*['"](standard|mirrored)['"]/.test(src)) decls.push(path.relative(ROOT, p));
  }
})(jsDir);
ok(decls.length === 0, 'E2: js/ 下除 skeleton-manifest.js 外无第二处 chirality 声明',
  decls.join(', ') || undefined);

// E3 双射：swapKey 必须把 18 个关节键映回这 18 个键本身。
// 这条不依赖 FK，能抓住「非 left 即 right」这类把中轴键吞掉的写法——
// 第 11 轮实测：那种写法会让 body/waist/neck/head/root 全映射到 'left'，
// 而 FK 比较里表现为键缺失（现已被记成 Infinity）。
const keySet = JOINTS.map(([k]) => k);
const mapped = keySet.map(k => swapKey(k));
const lost = keySet.filter(k => !mapped.includes(k));
const dup = mapped.filter((k, i) => mapped.indexOf(k) !== i);
ok(lost.length === 0 && dup.length === 0,
  'E3: swapKey 对 18 个关节键构成双射（映射后集合与自身相同）',
  `丢失 ${lost.join(',') || '无'}；重复 ${[...new Set(dup)].join(',') || '无'}`);

// E4 身份表：side 分布必须是 7/7/4，且与 swapKey 的中轴判定互相印证。
//   两件事必须一致：swapKey 说「换不动」的，side 必须是 C；换得动的必须成对 L↔R。
//   若有人把 leftLeg 的 side 写成 'C'，中轴清单与 side 就会打架——此处报红。
const sideDist = JOINT_SPECS.reduce((a, j) => { a[j.side] = (a[j.side] || 0) + 1; return a; }, {});
const sideVsSwap = JOINT_SPECS.filter(j => (swapKey(j.id) === j.id) !== (j.side === 'C'));
const sidePairBad = JOINT_SPECS.filter(j => j.side !== 'C'
  && JOINT_SIDE[swapKey(j.id)] !== (j.side === 'L' ? 'R' : 'L'));
ok(JOINT_SPECS.length === 18 && sideDist.L === 7 && sideDist.R === 7 && sideDist.C === 4
  && sideVsSwap.length === 0 && sidePairBad.length === 0,
  'E4: side 分布 L7/R7/C4，且与 swapKey 的中轴判定一致',
  `分布 L${sideDist.L || 0}/R${sideDist.R || 0}/C${sideDist.C || 0}；`
  + `中轴不符 ${sideVsSwap.map(j => j.id).join(',') || '无'}；`
  + `换键不同侧 ${sidePairBad.map(j => j.id).join(',') || '无'}`);

// E5 主站三个消费方必须绑定 manifest，不许各自手写 18 条。
//   判「绑定」用导出形态，不判行号；顺带守住 pivot 字符串字面量不得回流。
const consumers = [
  ['js/characters.js', /export\s*\{\s*POSE_JOINT_MAP\s*\}/, true],
  ['js/animation-engine.js', /const JOINT_NAMES = JOINT_PIVOT_NAMES;/, true],
  ['js/pose-algorithm/pose-sequence-builder.js', /export const JOINT_NAMES = JOINT_IDS;/, false],
];
const unbind = [], litBack = [];
for (const [rel, re, noPivotLiteral] of consumers) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  if (!re.test(src)) unbind.push(rel);
  if (noPivotLiteral && src.includes("'leftShoulderPivot'")) litBack.push(rel);
}
ok(unbind.length === 0 && litBack.length === 0,
  'E5: 主站三处关节清单全部派生自 manifest（无第二份手写）',
  `未绑定 ${unbind.join(',') || '无'}；残留 pivot 字面量 ${litBack.join(',') || '无'}`);

// E6 studio 子站：第 24 步收口后，影棚运行时已绑定根 v4 模块，不再携带骨架物理副本。
//   旧 characters.js / animation-engine.js / skeleton-manifest.js 三件归档 legacy-entries/；
//   断言：studio/js/ 下无这三件旧副本、归档簇在位、studio.js 导入根 ../../js/characters.js。
const archivedStudioCopies = [
  'legacy-entries/studio-characters.deprecated.js',
  'legacy-entries/studio-animation-engine.deprecated.js',
  'legacy-entries/studio-skeleton-manifest.deprecated.js',
];
const staleStudioNames = ['characters.js', 'animation-engine.js', 'skeleton-manifest.js'];
const staleHere = staleStudioNames.filter(n => fs.existsSync(path.join(ROOT, 'studio', 'js', n)));
const missingArchive = archivedStudioCopies.filter(r => !fs.existsSync(path.join(ROOT, r)));
const studioSrc = fs.readFileSync(path.join(ROOT, 'studio', 'js', 'studio.js'), 'utf8');
// 版本戳（?v=YYYYMMDDHHmm）与裸路径指向同一模块，断言允许其后跟可选查询串。
const studioBindsRootV4 = /from ['"]\.\.\/\.\.\/js\/characters\.js(?:\?[^'"]*)?['"]/.test(studioSrc);
ok(staleHere.length === 0 && missingArchive.length === 0 && studioBindsRootV4,
  'E6: studio 旧骨架副本已退役归档，运行时绑定根 v4 characters',
  `残留副本 ${staleHere.join(',') || '无'}；归档缺失 ${missingArchive.join(',') || '无'}；根绑定 ${studioBindsRootV4 ? '在' : '缺'}`);

// ── E7/E8 Python 侧：body_3d 的手抄坐标 + 左右对调 ─────────────────────
// 为什么必须在这里守（第16轮重新判定遗留项时得出）。
//   `dwpose_detector.py` 的 `body_3d` 是骨架几何的**手抄副本**（四位左右坐标 + 中轴高度），
//   PnP 用它求相机位姿。这份副本没有任何机制提醒 —— 第 12 轮翻正时靠人工改号，
//   第 13 轮才发现「六步法里还藏着一个按图像 x 对调左右标签的块」。
//   当时把它删了，但那支证据是一次性探针（`p-i6-e2e.py`），删完之后**失去鉴别力**：
//   今天把交换块加回去，没有任何判据会红。
//
// 为什么不用端到端断言守。
//   ① 要跑 128.2 MiB 模型，冷启动 10~50 秒，不能进离线门禁；
//   ② 正面人物输入根本抓不住交换块 —— 交换的条件是 `ls.x < rs.x`（人物背对/镜像图），
//      正面图不触发，判据全绿而缺陷在。
//   所以这里用两条**静态**断言，成本为零、决定性更强：
//     E7 坐标语义：body_3d 的左右 x 必须等于 JS 骨架算式现算值，且左正右负；
//     E8 行为不变量：源码里不得出现「按左右 x 比较后对调左右键」的写法。
const pyPath = path.join(ROOT, 'dwpose_detector.py');
if (!fs.existsSync(pyPath)) {
  ok(false, 'E7: dwpose_detector.py 存在', pyPath + ' 不在');
} else {
  const py = fs.readFileSync(pyPath, 'utf8');
  const chSrc = fs.readFileSync(path.join(ROOT, 'js', 'characters.js'), 'utf8');
  const voxelSrc = fs.readFileSync(path.join(ROOT, 'js', 'voxel.js'), 'utf8');

  // JS 侧现算：s 真值源 = voxel.js VOXEL_SIZE（v4=0.3）；肩/髋宽系数取
  // characters.js 命名常量 SHOULDER_X_K / HIP_X_K，回退旧内联算式 shoulderX = s*k*dir。
  const sM = voxelSrc.match(/VOXEL_SIZE\s*=\s*([\d.]+)/);
  const shM = chSrc.match(/SHOULDER_X_K\s*=\s*([\d.]+)/) || chSrc.match(/shoulderX\s*=\s*s\s*\*\s*([\d.]+)\s*\*\s*dir/);
  const hipM = chSrc.match(/HIP_X_K\s*=\s*([\d.]+)/) || chSrc.match(/hipX\s*=\s*s\s*\*\s*([\d.]+)\s*\*\s*dir/);
  const s = sM ? Number(sM[1]) : NaN;
  const shK = shM ? Number(shM[1]) : NaN;
  const hipK = hipM ? Number(hipM[1]) : NaN;
  const wantSh = s * shK, wantHip = s * hipK;

  // Python 侧抽 body_3d 的四条 x
  const grab = (name) => {
    const m = py.match(new RegExp(`'${name}'\\s*:\\s*\\(\\s*(-?[\\d.]+)`));
    return m ? Number(m[1]) : NaN;
  };
  const pyVals = {
    left_shoulder: grab('left_shoulder'), right_shoulder: grab('right_shoulder'),
    left_hip: grab('left_hip'), right_hip: grab('right_hip'),
  };
  const near = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 5e-4;
  const valBad = [
    ['left_shoulder', pyVals.left_shoulder, wantSh],
    ['right_shoulder', pyVals.right_shoulder, -wantSh],
    ['left_hip', pyVals.left_hip, wantHip],
    ['right_hip', pyVals.right_hip, -wantHip],
  ].filter(([, got, want]) => !near(got, want));
  ok(Number.isFinite(wantSh) && Number.isFinite(wantHip) && valBad.length === 0,
    `E7: dwpose body_3d 的左右 x 等于 JS 骨架现算值（肩 ±${wantSh.toFixed(4)} 髋 ±${wantHip.toFixed(4)}）`,
    valBad.length
      ? valBad.map(([n, g, w]) => `${n}=${g}（应为 ${Number.isFinite(w) ? w.toFixed(4) : '解析失败'}）`).join('; ')
      : `JS 解析失败 s=${s} 肩系数=${shK} 髋系数=${hipK}`);

  // E8 对调模式。要抓的三种写法（第16轮按真实删除代码 + 常见变体列全）：
  //   ① 元组交换：`kps['left_shoulder'], kps['right_shoulder'] = kps['right_shoulder'], kps['left_shoulder']`
  //   ② 别名后比较：`ls = kps.get('left_shoulder')` … `if ls['x'] > rs['x']`（第13轮删掉的就是这种）
  //   ③ 直接比较：`if kps['left_shoulder']['x'] > kps['right_shoulder']['x']`
  //
  // 为什么不用一条大正则：左右两侧的写法带下标（`kps['left_shoulder']`），
  //   正则里 `(left\w*)` 与 `(right\w*)` 之间隔着 `kps['` 这类前缀，懒匹配吃不到。
  //   第一版就因此漏判，变异 M2 没打红。改成「按 = 切成两半、按逗号切 token、比对侧别与键名」，
  //   结构与写法无关，不依赖前缀形态。
  // 先剥 \r 再剥注释：JS 正则的 `.` 不匹配 \r，`/#.*$/` 在 CRLF 文件上整行静默失配
  // （第16轮实测：dwpose_detector.py 全 CRLF，漏剥导致说明注释里的 I6 原文被误判）。
  const codeLines = py.split('\n').map((ln) => ln.replace(/\r$/, '').replace(/#.*$/, ''));
  const swapLines = [];
  const sideOf = (t) => (/left/i.test(t) ? 'L' : (/right/i.test(t) ? 'R' : null));
  const keyOf = (t) => ((t.match(/(left|right)[\w]*/i) || [''])[0].toLowerCase());

  // ① 元组交换
  codeLines.forEach((code, i) => {
    const asg = code.match(/^(.+?)=(?!=)(.+)$/);
    if (!asg) return;
    const lhs = asg[1].split(',').map(t => t.trim());
    const rhs = asg[2].split(',').map(t => t.trim());
    if (lhs.length !== 2 || rhs.length !== 2) return;
    if (sideOf(lhs[0]) === 'L' && sideOf(lhs[1]) === 'R'
      && sideOf(rhs[0]) === 'R' && sideOf(rhs[1]) === 'L'
      && keyOf(lhs[0]) === keyOf(rhs[1]) && keyOf(lhs[1]) === keyOf(rhs[0])) {
      swapLines.push(`L${i + 1} 元组交换 ${keyOf(lhs[0])} ↔ ${keyOf(lhs[1])}`);
    }
  });

  // ②③ 别名追踪：先记 `变量 = ...('left_xxx')` 的对应关系（一行可能有多个赋值，按 ; 拆）
  const alias = new Map();
  codeLines.forEach((code) => {
    for (const part of code.split(';')) {
      const m = part.match(/^\s*(\w+)\s*=\s*[^=\n]*?['"](left|right)_\w+['"]/);
      if (m) alias.set(m[1], m[2]);
    }
  });
  const xCmp = /(\w+)\s*\[\s*'x'\s*\]\s*[<>]\s*(\w+)\s*\[\s*'x'\s*\]/;
  codeLines.forEach((code, i) => {
    if (!/\bif\b/.test(code)) return;
    const m = code.match(xCmp);
    if (!m) return;
    const [, va, vb] = m;
    const sa = alias.get(va), sb = alias.get(vb);
    if (sa && sb && sa !== sb) swapLines.push(`L${i + 1} 按 x 比较 ${va}(${sa}) 与 ${vb}(${sb})`);
    // 直接写 kps['left_…']['x'] 的形态：别名表里没有，看字面量
    if (!sa && !sb && /left/i.test(code) && /right/i.test(code)) {
      swapLines.push(`L${i + 1} 含左右字面量的 x 比较`);
    }
  });

  ok(swapLines.length === 0,
    'E8: dwpose_detector.py 无「左右换位」写法（元组对调 / 跨侧 x 比较），I6 不得回流',
    swapLines.join('; '));
}

// ── 输出 ──────────────────────────────────────────────────────────
for (const l of lines) console.log(l);
console.log('');
console.log(`P-chirality：${pass} / ${pass + fail}` + (fail ? `　红 ${fail} 条` : '　全绿'));
process.exit(fail ? 1 : 0);
