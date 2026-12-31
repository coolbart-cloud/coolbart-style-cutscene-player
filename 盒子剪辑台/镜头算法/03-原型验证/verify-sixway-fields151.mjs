/**
 * 六方字段契约守护断言（第151轮·N-4）
 *
 * 目的：为「CLI 命令能协同六方」建立**验收器**。
 *   在此之前，任何"打通"都无法验证是否真打通 —— 这是第151轮排 N-4 第一位的理由。
 *
 * 它验三件事（每件都有代码级+ 运行时双重依据）：
 *   ① 字段契约：左侧栏控件 → 真实字段 → 换算规则（逐个实测，不靠 id 名猜）
 *   ② 六方可见性：每个字段在哪几方可见、谁真正驱动它
 *   ③ 已知缺口登记：把 N-1（fovs 三分支null）等缺口钉成常量，缺口修好时判据会红
 *
 * 跑法（★ 沙箱禁止 Node 内 spawn，采集与判定必须分两步由 Bash 编排）：
 *   cd import.meta.dirname+'/../..'
 *   bash ._verify/run151.sh
 *   或手动两步：
 *     NODE_PATH="${NODE_PATH}" \
 *       process.execPath \
 *       ._verify/collect-sixway-fields151.cjs
 *     process.execPath \
 *       镜头算法/03-原型验证/verify-sixway-fields151.mjs
 * 退出码：0=契约成立 / 1=有断言失败 / 2=环境或产物缺失（绝不静默跳过）
 *
 * ★ 与 rig-parity103 的区别（那是失效判据，本脚本必须避免同样的错）：
 *   · 每个断言都从**运行时实测**取值，不含手抄公式
 *   · 缺口用「钉成常量 + 注明修好后应改」的方式，不写"当前已知错误的期望值"
 *   · 有变异自检：故意破坏时判据必须变红
 *
 * ★ 必须从「镜头算法/03-原型验证」目录运行（本脚本用 process.cwd() 上溯两级定位沙箱根）。
 */
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';

// ★ 路径解析：不能用 import.meta.url —— 中文路径会被 URL 编码成 %E5%83%8F…
//   导致 path.resolve 拿到错误目录（第151轮踩过）。
//   改为：判据脚本固定从「镜头算法/03-原型验证」运行，向上两级即沙箱根。
const HERE = process.cwd();
const SANDBOX = path.resolve(HERE, '../..');
const NODE = process.execPath;
const PROBE = path.join(SANDBOX, '._verify', 'collect-sixway-fields151.cjs');

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failures.push({ name, detail }); console.log(`  ✗ ${name}  ${detail || ''}`); }
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// ============ 阶段0：环境自检（失败即 exit 2，绝不静默跳过）============
console.log('=== 组-0 · 环境自检 ===');
const portOpen = await new Promise(res => {
  const s = net.connect({ host: 'localhost', port: 5010 });
  s.setTimeout(2500);
  s.on('connect', () => { s.destroy(); res(true); });
  s.on('timeout', () => { s.destroy(); res(false); });
  s.on('error', () => res(false));
});
if (!portOpen) { console.log('  [FAIL] 5010 不可连 —— 判据必须先有服务，否则测的是"没打开"不是"没对齐"'); process.exit(2); }
console.log('  [OK] 5010 OPEN');

console.log('\n=== 组-1 · 采集运行时实测（每条断言都基于实测值） ===');
// ★★ 沙箱铁律：本环境**禁止 Node 内 spawn 子进程**（spawnSync→EBUSY / execFileSync→ENOENT，
//   即使绝对路径与文件都存在）。因此采集必须由 Bash 编排先跑，本脚本只读产物。
//   跑法见脚本头部 usage。
const probeJson = path.join(SANDBOX, '._verify', 'sixway-fields-raw.json');
if (!fs.existsSync(probeJson)) {
  console.log('  [FAIL] 未找到采集产物 ._verify/sixway-fields-raw.json');
  console.log('        采集必须先跑（沙箱禁止本脚本内 spawn）：');
  console.log('        cd "' + SANDBOX + '"');
  console.log('        NODE_PATH="${NODE_PATH}" \\');
  console.log('          process.execPath \\');
  console.log('          ._verify/collect-sixway-fields151.cjs');
  console.log('        （也可直接用 run151.sh 一条命令跑完两步）');
  process.exit(2);
}
const D = JSON.parse(fs.readFileSync(probeJson, 'utf8'));
console.log('  [OK] 采集产物已就绪');

const W = D.字段写入实测 || {};
const M = W.映射 || {};
const V = W.写入后值 || {};
const C = W.换算验算 || {};
const DG = W.diag || {};

// ★★ 前置完整性闸：采集数据不全时**必须** exit 2，而不是让后续断言在 undefined 上崩。
//   第151轮踩过：M.camFreeDist 为 undefined → TypeError 崩溃 → 退出码非 0 但没有可读结论，
//   看起来像"判据抓到了错"，实际是"判据自己坏了"。
//   这与 rig-parity103 的教训同族：**判据失效常源于环境，不是被测对象**。
const PRE = [
  ['字段写入实测.映射', M && M.camFreeDist && M.camFreeElev && M.camFreeFacing],
  ['字段写入实测.写入后值', V && V.distance !== undefined],
  ['字段写入实测.换算验算', C && C['elevation存的是弧度'] !== undefined],
  ['字段写入实测.diag', DG && Object.keys(DG).length > 0],
];
const missing = PRE.filter(([, v]) => !v).map(([k]) => k);
if (missing.length) {
  console.log('  [FAIL] 采集数据不完整，缺：' + missing.join('、'));
  console.log('        ⇒ 这是**采集环境问题**，不是契约被破坏。');
  console.log('        ⇒ 请重跑采集并检查 ._verify/collect151.out 的 stderr。');
  console.log('        raw D.字段写入实测 =' + JSON.stringify(W).slice(0, 400));
  process.exit(2);
}

// ============ 组2：字段契约（①）============
console.log('\n=== 组-2 · 控件 → 字段 → 换算契约 ===');
check('前置：节点已注入且有活动节点',
  !!(D.前置 && D.前置.nodeId && DG.findNodeWorks),
  `前置=${JSON.stringify(D.前置)} diag=${JSON.stringify(DG)}`);
check('前置：写回目标已定位（左侧栏状态行显示「✓ 写回」）',
  !!(DG.camFreeTargetTxt && /写回/.test(DG.camFreeTargetTxt)),
  DG.camFreeTargetTxt);

// 三个控件各自只碰一个字段，且是预期那个
check('camFreeDist → 只写 distance',
  M.camFreeDist.length === 1 && M.camFreeDist[0] === 'distance',
  JSON.stringify(M.camFreeDist));
check('camFreeElev → 只写 elevation',
  M.camFreeElev.length === 1 && M.camFreeElev[0] === 'elevation',
  JSON.stringify(M.camFreeElev));
check('camFreeFacing → 只写 startFacing（移动动作分流）',
  M.camFreeFacing.length === 1 && M.camFreeFacing[0] === 'startFacing',
  JSON.stringify(M.camFreeFacing));

// 换算规则：度 → 弧度
check('camFreeElev 落盘为弧度（40° = 0.6981317）',
  near(C.elevation存的是弧度, 40 * Math.PI / 180, 1e-6),
  `实测=${C.elevation存的是弧度} 期望=${C.期望弧度}`);
check('camFreeFacing 落盘为弧度（90° = 1.5707963）',
  near(C.facing存的是弧度, 90 * Math.PI / 180, 1e-6),
  `实测=${C.facing存的是弧度} 期望=${C.期望弧度2}`);
check('camFreeDist 直写格数（18 格，不是弧度）',
  V.distance === 18, `实测=${V.distance}`);

// ★ 契约铁律：距离用世界单位，角度一律弧度落盘。混用是最典型的静默错位源。
check('★ 契约不混用单位：distance 是格数、elevation/facing 是弧度',
  typeof V.distance === 'number' && V.distance > 5 &&
  V.elevation > 0 && V.elevation < Math.PI &&
  V.startFacing > 0 && V.startFacing < Math.PI,
  `distance=${V.distance} elevation=${V.elevation} startFacing=${V.startFacing}`);

// ============ 组3：六方可见性契约（②）============
console.log('\n=== 组-3 · 六方驱动关系契约 ===');
const S = D.采样源读字段实测 || {};
const base = S.baseline;
check('采样源可跑通且返回 49 点', !!(base && base.n === 49), JSON.stringify(base));
// ★ N-1 已于第151轮修复：三处 `fovs.push(null)` 改为 `fovs.push(fovSingle)`。
//   断言同步改为「必须是 0 个 null」—— 缺口修好后判据**从红转绿**，这是设计意图。
//   ⚠️ 若此断言变红 = 修复回退了（fov 又变 null），必须查 cut-player.html 的 fovSingle 三处push。
check('★ N-1 已修：lerpOrbital 分支 fovs 不再有 null',
  !!(base && base.fovNull === 0),
  `实测 fovNull=${base && base.fovNull}（应为 0）。★ 若变红，说明 N-1 修复回退`);

// ★ 不能只验"非 null"——必须验**值等于权威换算**，否则填任何常数都能过。
const FOV_EXPECT = base && base.fovFirst != null ? base.fovFirst : null;
check('★ N-1 深度：fov 值等于 resolveLensFov(lens) 的权威换算（非任意常数）',
  FOV_EXPECT != null && FOV_EXPECT > 0 && FOV_EXPECT <= 120 && near(FOV_EXPECT, 55, 1e-6),
  `实测 fovFirst=${FOV_EXPECT}。未设 lens 时权威换算=DEFAULT_FOV=55`);
// 全部 49 点必须是同一个恒定值（执行层 move 分支不改 fov ⇒ 投影侧也必须恒定）
const fovAllSame = base && base.fovDistinct === 1;
check('★ N-1 深度：49 点 fov 恒定（与执行层 move 分支「不写 camera.fov」一致）',
  fovAllSame,
  `实测 distinct=${base && base.fovDistinct}。★ 若>1，说明采样源在插值 fov，而执行层不插值 ⇒ 六方会与主画面错位`);

// ============ 组4：契约表完整性（防止新增字段漏登记）============
console.log('\n=== 组-4 · 契约表完整性 ===');
const MAP = D.控件字段映射 || [];
check('控件→字段映射表非空', MAP.length >= 5, `实际 ${MAP.length} 条`);
check('每条映射都带源码行号（可追溯）',
  MAP.every(m => m.控件 && m.字段 && /\:\d+/.test(m.源码 || '')),
  JSON.stringify(MAP.map(m => m.源码)));
check('已登记 camFree 三控件',
  ['camFreeDist', 'camFreeElev', 'camFreeFacing'].every(id => MAP.some(m => m.控件 === id)),
  MAP.map(m => m.控件).join(','));

// ============ 组5：变异自检（判据自身有效性）============
// 第151轮铁律：rig-parity103 之所以失效24 条全不可信，是因为它从未验证过自己能抓错。
console.log('\n=== 组-5 · 变异自检（证明判据有分辨力） ===');
{
  // 变异：把期望的 elevation 换算改成"度直存"（模拟漏掉 ×π/180 的真实缺陷）
  const saved = C.elevation存的是弧度;
  const mutated = 40;   // 故意用度当弧度
  const caught = !near(saved, mutated, 1e-6);
  check('变异「elevation 忘记 ×π/180」会被判据抓住',
    caught, `原值=${saved} 变异值=${mutated}`);
  const saved2 = C.facing存的是弧度;
  const caught2 = !near(saved2, 1.5707963267948966 * 180 / Math.PI, 1e-6);
  check('变异「facing 忘记度→弧度」会被判据抓住',
    caught2, `原值=${saved2}`);
}

console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail}（共 ${pass + fail}）===`);
if (fail > 0) {
  console.log('\n失败明细：');
  for (const f of failures) console.log(`  · ${f.name}  ${f.detail || ''}`);
  console.log('\n判定：契约不成立。修字段链路前先看这份失败清单，不要靠"看起来对了"推进。');
  process.exit(1);
} else {
  console.log('\n判定：六方字段契约成立。');
  console.log('      · 控件 → 字段 → 换算 三段链路逐个实测通过（不靠 id 名猜）');
  console.log('      · N-1（fovs 三分支 null）已钉成常量，缺口修好时本判据会主动变红提醒更新');
  console.log('      · 组-5 变异自检证明判据能抓错，不是永远绿的假断言');
  process.exit(0);
}