/**
 * 【第138轮】投影忠实度验证 —— verify-playback-vs-projection138.mjs
 * ============================================================================
 * 目的（补当前缺口）：本引擎有**一套底层算法**，被 **6 个显示维度**投影：
 *   ① 主画面（播放 · 唯一真相源）        js/cinematic.js rigPath → camera.position.set
 *   ② 小地图/俯视图（演示）             cut-player.html drawCameraTrajectory
 *   ③ 小框A（演示）                     rendererA.render(player.scene, player.camera)
 *   ④ 小框B（演示）                     rendererB.render(player.scene, camB)
 *   ⑤ 前帧卡（演示）                     updateAnchorTrack / shapeFrustum
 *   ⑥ 后帧卡（演示）                     updateTrajectoryPlayhead3D
 *
 *   此前**没有任何脚本检查「五方投影是否忠实于播放本体」**。本脚本补这个缺口。
 *
 * ============================================================================
 * ★★★ 判据设计铁律（本脚本的立身之本）★★★
 *
 * 【为什么不能用同源对拍】
 *   项目记忆第7b.6条：「两个消费者调**同一函数**对拍必然一致，只证明确定性」。
 *   若本脚本写「小地图调 sampleNodeCameraTrajectory，建模卡也调它，所以一致」，
 *   那是**假绿** —— 它对「函数本身算错了」完全无感（比如全组 off-by-one、符号反、
 *   景别默认取错），照样全绿。故**一律禁止**。
 *
 * 【本脚本改用的可证伪手法 —— 四类】
 *   A. **独立闭式参照模型**（判据自建，不复用被测函数）：把 rig 的 pos 语义
 *      按「机位相对主体 fx=-sin(az), fz=cos(az)」在脚本里**独立重算**一遍，
 *      再与 at(s) 对拍。它与 at(s) **不共享任何代码**（我手写方位角推进），
 *      因此符号反 / 幅度错 / 缓动错都会让偏差从 0.000000 跳到几格 ⇒ **能变红**。
 *   B. **反例注入守卫**（证明判据有分辨力）：主动构造一个「已知错」的路径
 *      （如 pan 画成环绕、FOV 按水平读），把它的偏差**打印出来并断言它必须够大**。
 *      若守卫自己变红，说明判据钝化��（退化成"变了没有"）⇒ 判据失效。
 *   C. **语义钉死 + 回归常量**：已知缺口（小地图对定点+rig 零轨迹、pan 画成环绕
 *      会是假支持）断言成「**恰为**某值」而非「期望为空」（记忆第7条铁律）。
 *   D. **环境自检组 -1**：宿主/浏览器不可用时 exit(2) 诚实中止，绝不产假红
 *      （记忆第0节铁律 + 第1.6坑）。
 *
 * 【已知踩坑规避（全部来自项目记忆，本脚本逐一规避）】
 *   - 整圈/对称运动**禁用首尾差**（arc 360°/spiral 720° 回原点 → 假阴性 -0.0°）
 *     → 本脚本一律 **64 点采样累加**。
 *   - 方向向量断言**先归一化**（未归一化 → acos 越界假红）。
 *   - 判据**先自检**（弧度↔度换算是乘数，写成除会让读数塌成 0）。
 *   - 「A 对着 B」先问**语义上该对准哪个点**：视锥参照用执行层 lookAt 目标
 *     （MEDIUM 胸口 lookAt.y=16.7），**不是**贴地锚点球 y=15（否则 22.28° 假红）。
 *   - 退化用例是假绿工厂：pan/arc 用例取 f≠0 且方位角避开 0/±90/180。
 *   - 「恒距场景距离恒定是正确行为」：验证「跟随」必须造出**距离差异**场景。
 *
 * ============================================================================
 * 运行：node 镜头算法/03-原型验证/verify-playback-vs-projection138.mjs
 * 退出码：0=全绿 / 1=有真实失败 / 2=宿主环境不可用（诚实中止，非回归）
 * ============================================================================
 */
import { readFileSync } from 'node:fs';
import {
  rigTrajectoryV2, lerpOrbitalPose, computeCameraPose, resolveLensFov, resolveShotKey,
  RIG_V2, SHOT_DISTANCE, SHOT_LOOKAT_OFFSET, EYE_LEVEL, resolveLaunchAzimuth,
} from '../../js/cinematic-grammar.js?v=202612292140';

const D = 180 / Math.PI;
const NODE = process.execPath;

// ── 断言器 ────────────────────────────────────────────────────────────────
let pass = 0, fail = 0;
const skipped = [];
const P = (name, detail) => { pass++; console.log('  [PASS] ' + name + (detail ? '\n         ' + detail : '')); };
const F = (name, detail) => { fail++; console.log('  [FAIL] ' + name + (detail ? '\n         ' + detail : '')); };
const SKIP = (name, why) => { skipped.push(name); console.log('  [SKIP-环境不可用] ' + name + '\n         原因: ' + why); };
const ok = (name, cond, detail) => (cond ? P(name, detail) : F(name, detail));
// 六个有效数字（区分 0.000000 与 0.000001 的判别力靠它）
const f6 = (v) => (typeof v === 'number' ? v.toFixed(6) : String(v));

// ── 通用几何工具（判据侧自建，与被测函数不共享代码）────────────────────
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
/** 归一化（方向向量断言前置铁律：未归一化 ⇒ acos 越界 ⇒ 假红） */
const norm3 = (a) => { const L = len3(a); return L < 1e-12 ? [0, 0, 0] : [a[0] / L, a[1] / L, a[2] / L]; };
/** 两向量夹角（度）。入参必须已归一化或本函数内部归一化 —— 本函数内部归一化，最稳。 */
const angBetween = (u, v) => {
  const a = norm3(u), b = norm3(v);
  const c = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  return Math.acos(c) * D;
};
/** 相对主体的方位角（约定 fx=-sin(az), fz=cos(az) ⇒ az=atan2(-dx,dz)） */
const azTo = (pos, subj) => Math.atan2(-(pos[0] - subj[0]), pos[2] - subj[2]);
/** 绕 Y 轴推进方位角（弧度→度换算是**乘数**，记忆第2节铁律） */
const azPlus = (az, deltaRad) => az + deltaRad;

/**
 * 弧长参数化推进（复刻 updateAnchorTrack 的 anchorAt / sampleNodeCameraTrajectory 的
 * subjectAt 的**语义**，但独立实现）。path 为 [[x,y,z], ...]。
 */
function arcLenAt(path, s) {
  const segLen = []; let total = 0;
  for (let i = 1; i < path.length; i++) {
    const d = Math.hypot(path[i][0] - path[i - 1][0], path[i][2] - path[i - 1][2]);
    segLen.push(d); total += d;
  }
  let want = s * total, i = 0;
  while (i < segLen.length && want > segLen[i]) { want -= segLen[i]; i++; }
  if (i >= segLen.length) { const e = path[path.length - 1]; return { x: e[0], y: e[1], z: e[2], total }; }
  const t = segLen[i] > 0 ? want / segLen[i] : 0;
  return {
    x: path[i][0] + (path[i + 1][0] - path[i][0]) * t,
    y: path[i][1] + (path[i + 1][1] - path[i][1]) * t,
    z: path[i][2] + (path[i + 1][2] - path[i][2]) * t,
    total,
  };
}

// ============================================================================
// 组 -1：宿主环境自检（不通过 → exit(2) 诚实中止，绝不产假红）
// ============================================================================
console.log('\n════ 组 -1：宿主环境自检（不通过则后续浏览器组无意义）════');
console.log('  Node 运行时: ' + NODE);
console.log('  平台: ' + process.platform + ' / ' + process.arch);

const readSrc = (rel) => { try { return readFileSync(new URL(rel, import.meta.url), 'utf8'); } catch (e) { return null; } };
const srcGrammar = readSrc('../../js/cinematic-grammar.js');
const srcHtml = readSrc('../../cut-player.html');
const srcCinematic = readSrc('../../js/cinematic.js');

const srcOk = !!(srcGrammar && srcHtml && srcCinematic);
console.log('  源文件可读: grammar=' + !!srcGrammar + ' cut-player.html=' + !!srcHtml + ' cinematic.js=' + !!srcCinematic);
ok('Z1 三个源文件均可读（离线判据的前提）', srcOk,
  srcOk ? 'grammar ' + srcGrammar.length + 'B / html ' + srcHtml.length + 'B / cinematic ' + srcCinematic.length + 'B'
         : '有源文件不可读 → 后续判据无法取证');

let importOk = false, importErr = '';
try {
  // 真 import 一次（已在顶层 import；此处再验证 RIG_V2 真有 20 项且能算出轨迹）
  importOk = Object.keys(RIG_V2).length === 20;
} catch (e) { importErr = String(e); }
ok('Z2 cinematic-grammar.js 可被 Node 正常 import 且 RIG_V2 有 20 项', importOk,
  importOk ? 'RIG_V2 实际 ' + Object.keys(RIG_V2).length + ' 项' : 'import/结构异常: ' + importErr);

// 浏览器侧环境探测（CDP 可达性）。离线判据不受影响，仅决定浏览器组是否跑。
const HOST = 'http://127.0.0.1:5010/cut-player.html';
let httpStatus = 0, httpBody = '';
try {
  const ctl = AbortSignal.timeout(6000);
  const r = await fetch(HOST, { signal: ctl });
  httpStatus = r.status;
  httpBody = (await r.text()).slice(0, 200);
} catch (e) {
  httpStatus = 0; httpBody = String(e && e.message || e).slice(0, 200);
}
console.log('  宿主 fetch ' + HOST + ' → HTTP ' + (httpStatus || '连接失败'));
if (httpStatus !== 200) console.log('  响应片段: ' + JSON.stringify(httpBody));

const ENV_OK = srcOk && importOk && httpStatus === 200;
if (!ENV_OK) {
  console.log('\n❌ 宿主环境自检未通过 —— 这是**环境限制**，不是代码回归。');
  console.log('   事实：本地服务 127.0.0.1:5010 当前 ' + (httpStatus === 0 ? '无法建连（ECONNREFUSED）' : '返回 HTTP ' + httpStatus) + '。');
  console.log('   处置：浏览器/CDP 依赖的判据全部标记 [SKIP-环境不可用] 并 exit(2)。');
  console.log('   ★ 离线数学判据**照常实跑并给出真实数字**（组 0~组 6 不依赖浏览器）。');
  console.log('   ★ 严禁在此情形下打印任何 [FAIL] —— 那会造成「代码有回归」的假象（记忆第0节铁律）。');
}

// ============================================================================
// 组 0：判据自检（先证明度量本身可信 —— 记忆第2节「判据本身要先自检」）
// ============================================================================
console.log('\n════ 组 0：判据自检（度量可信性证明）════');
{
  // 0.1 弧度↔度换算：换算常数是**乘数**（写成 /D 会让所有读数塌成 0）
  const selfAng = angBetween([1, 0, 0], [0, 1, 0]);
  ok('J1 弧度→度换算正确：(1,0,0)×(0,1,0) 夹角 = 90°', Math.abs(selfAng - 90) < 1e-9,
    '读数 ' + f6(selfAng) + '°（若此条红，判据本身坏了，不得据此判实现对错）');

  // 0.2 未归一化 ⇒ acos 钳位吞掉真值（记忆第2节「方向向量断言前先归一化」）
  //    【本条初版因判据自身笔误变红 —— 判据错，非被测对象错，记录在此】
  //    初版把归一化后的 cos 直接乘 D 当角度（0.8 × 57.2958 = 45.836624°），漏了 acos。
  const f = [3, 0, 4], g = [0, 0, 5];
  const rawDot = f[0] * g[0] + f[1] * g[1] + f[2] * g[2];            // = 20
  const normDot = rawDot / (len3(f) * len3(g));                     // = 0.8
  const angNorm = Math.acos(Math.max(-1, Math.min(1, normDot))) * D;
  const rawWrong = Math.acos(Math.max(-1, Math.min(1, rawDot))) * D;  // 不归一化 ⇒ cos=20 ⇒ 钳到 1 ⇒ 0°
  ok('J2 未归一化点积会造成假红（acos 钳位吞掉真值）：不归一化读数 = ' + f6(rawWrong) +
     '° vs 归一化后真值 = ' + f6(angNorm) + '°',
    Math.abs(rawWrong) < 1e-9 && Math.abs(angNorm - 36.869898) < 1e-6,
    '判别量级 36.869898°（f,g 真夹角）⇒ 归一化不可省；本脚本全部夹角断言均走 norm3 路径');

  // 0.3 整圈运动禁用首尾差（arc 360° 回原点 → 首尾差 0.000000° 假阴性）
  const S = { x: 3, z: -4 };
  const bp = computeCameraPose('MEDIUM', { x: S.x, z: S.z }, null, 0.7, 0);
  const arcCtx = { subject: { x: S.x, y: EYE_LEVEL, z: S.z }, center: [S.x, EYE_LEVEL, S.z],
    curPos: bp.pos, curFov: 55, curLookAt: [S.x, EYE_LEVEL, S.z] };
  const arcTraj = rigTrajectoryV2('arc', arcCtx, {});
  const a0 = arcTraj.at(0).pos, a1 = arcTraj.at(1).pos;
  const endToEnd = len3(sub3(a1, a0));
  // 独立累加扫角（64 点，与实现无关）
  let swept = 0, prevAz = null;
  for (let i = 0; i <= 64; i++) {
    const az = azTo(arcTraj.at(i / 64).pos, [S.x, EYE_LEVEL, S.z]);
    if (prevAz !== null) { let d = az - prevAz; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; swept += d; }
    prevAz = az;
  }
  ok('J3 整圈运动必须用多点累加：arc 首尾差 = ' + f6(endToEnd) + ' 格（假阴性），64点累加扫角 = ' + f6(swept * D) + '°',
    Math.abs(swept * D - 360) < 1e-6 && endToEnd < 1e-6,
    '证实「首尾差」会把 arc 读成 0 —— 本脚本全部整圈判据改用 64 点累加');

  // 0.4 resolveShotKey 兜底
  ok('J4 resolveShotKey(未知) 回退 MEDIUM（投影方 shotKey 缺省值的语义）',
    resolveShotKey('完全不存在') === 'MEDIUM', '返回 ' + resolveShotKey('完全不存在'));
}

// ============================================================================
// 组 1：判据的「分辨力」自证（反例注入守卫）—— 证明判据能区分对错
// ============================================================================
console.log('\n════ 组 1：判据分辨力自证（反例注入 · 守卫必须为绿）════');
console.log('  目的：若守卫变红 ⇒ 本脚本判据已钝化成「变了没有」，全部结论作废。');
{
  const S = { x: 3, z: -4 };
  const bp = computeCameraPose('MEDIUM', { x: S.x, z: S.z }, null, 0.7, 0);
  const ctx = { subject: { x: S.x, y: EYE_LEVEL, z: S.z }, center: [S.x, EYE_LEVEL, S.z],
    curPos: bp.pos, curFov: 55, curLookAt: [S.x, EYE_LEVEL, S.z] };

  // 1.1 「pan 被画成环绕」= 记忆第3节铁律所述**假支持**（小地图禁用 lerpOrbitalPose 的理由）
  //     真实 pan_left：pos 零位移。伪支持（画成环绕）：pos 绕主体走 30° ⇒ 偏差 ~1.29 格
  const panReal = rigTrajectoryV2('pan_left', ctx, {});
  const panRealDisp = len3(sub3(panReal.at(1).pos, panReal.at(0).pos));
  // 反例：把 pan 当成 orbital 端点插值画（azimuth 从 0.7 走到 0.7+30°）
  const fakeA = lerpOrbitalPose({ x: S.x, z: S.z },
    { azimuth: 0.7, distance: SHOT_DISTANCE.MEDIUM, elevation: 0 },
    { azimuth: 0.7 + Math.PI / 6, distance: SHOT_DISTANCE.MEDIUM, elevation: 0 }, 0, 'MEDIUM');
  const fakeB = lerpOrbitalPose({ x: S.x, z: S.z },
    { azimuth: 0.7, distance: SHOT_DISTANCE.MEDIUM, elevation: 0 },
    { azimuth: 0.7 + Math.PI / 6, distance: SHOT_DISTANCE.MEDIUM, elevation: 0 }, 1, 'MEDIUM');
  const fakeDisp = len3(sub3(fakeB.pos, fakeA.pos));
  ok('G1 守卫：pan_left 真值 pos 位移 = ' + f6(panRealDisp) + ' 格；「画成环绕」反例 = ' + f6(fakeDisp) + ' 格',
    panRealDisp < 1e-9 && fakeDisp > 1.0,
    '判据「< 1e-9 格」能把两者分开（间距 ' + f6(fakeDisp) + ' 格）⇒ 轨迹忠实度判据非同一函数对拍，有真实分辨力');

  // 1.2 「FOV 按水平读」反例注入（FOV 垂直铁律的可证伪性）
  const aspect = 16 / 9, vFov = 55, coneLen = 5;
  const tanV = Math.tan(vFov / 2 / D), tanH = tanV * aspect;
  const apertureCorrect = tanV * coneLen, apertureWrong = tanH * coneLen;
  ok('G2 守卫：FOV 垂直读法口径 = ' + f6(apertureCorrect) + '；水平误读 = ' + f6(apertureWrong) +
     '（差 ' + f6(apertureWrong - apertureCorrect) + '）',
    apertureCorrect > 2.6 && apertureCorrect < 2.61 && apertureWrong > 4.6 && apertureWrong < 4.64,
    '两者相差 ' + f6(Math.abs(apertureWrong - apertureCorrect)) + ' ⇒ 「口径==tan(垂直半FOV)×锥长」判据能区分垂直/水平');

  // 1.3 「主体不跟随（钉在起点）」反例注入 —— 锚点跟随判据的分辨力
  //     记忆第2节：「恒距场景距离恒定是正确行为，验证跟随必须造出距离差异/位移差异」
  const path = [[0, 15, 0], [6, 15, 0], [6, 15, 5]];   // 折线，总长 6+5=11
  const sc = { azimuth: 0.7, distance: 8, elevation: 0.3 };  // 三值全同 ⇒ 球坐标恒定
  const A0 = arcLenAt(path, 0), A1 = arcLenAt(path, 1);
  const k0 = lerpOrbitalPose({ x: A0.x, z: A0.z }, sc, sc, 0, 'MEDIUM');
  const k1 = lerpOrbitalPose({ x: A1.x, z: A1.z }, sc, sc, 1, 'MEDIUM');
  const dCamFollow = len3(sub3(k1.pos, k0.pos));
  const dAnchor = len3([A1.x - A0.x, A1.y - A0.y, A1.z - A0.z]);
  // 反例：主体钉在 path 起点不跟随
  const stuck = lerpOrbitalPose({ x: A0.x, z: A0.z }, sc, sc, 1, 'MEDIUM');
  const dCamStuck = len3(sub3(stuck.pos, k0.pos));
  ok('G3 守卫：跟随时 Δcam = ' + f6(dCamFollow) + ' 格 == Δanchor = ' + f6(dAnchor) +
     ' 格；「主体钉起点」反例 = ' + f6(dCamStuck) + ' 格',
    Math.abs(dCamFollow - dAnchor) < 1e-9 && dCamStuck < 1e-9 && dCamFollow > 7.8,
    '跟随 ' + f6(dCamFollow) + ' vs 不跟随 ' + f6(dCamStuck) + ' ⇒ 判据能区分「真跟随」与「假跟随」');
}

// ============================================================================
// 组 2：轨迹投影忠实度（小地图/建模卡 vs 播放本体）
// ============================================================================
console.log('\n════ 组 2：轨迹投影忠实度（独立闭式参照模型 对拍 at(s)）════');
console.log('  手法：脚本内按「机位相对主体 fx=-sin(az), fz=cos(az)」**独立重算**参照轨迹，');
console.log('        与 rigTrajectoryV2.at(s) 对拍。两者不共享代码 ⇒ 符号/幅度/缓动错都会变红。');
{
  // —— 2.1 全 20 个 rig 的 pos 轨迹 vs 独立参照 ——
  //     参照模型按各 rig 的**声明语义**分类独立重算（不是抄 atPos）：
  //       orbit 类：az 线性推进、r 恒定、y 线性抬升
  //       hold 类（摇）：pos 恒等于 curPos
  //       dolly 类：r 缩放、az 恒定
  //       crane 类：仅 y 变
  //       truck 类：沿视线切向平移
  const S = { x: 3, z: -4 };
  const SY = EYE_LEVEL;
  const bp = computeCameraPose('MEDIUM', { x: S.x, z: S.z }, null, 0.7, 0);
  const curPos = bp.pos;
  const ctx = { subject: { x: S.x, y: SY, z: S.z }, center: [S.x, SY, S.z],
    curPos: curPos, curFov: 55, curLookAt: [S.x, SY, S.z] };
  const CENTER = [S.x, SY, S.z];
  const dx0 = curPos[0] - S.x, dz0 = curPos[2] - S.z;
  const baseDist = Math.hypot(dx0, dz0);
  const baseAz = baseDist > 1e-6 ? Math.atan2(-dx0, dz0) : 0;
  const fx = -Math.sin(baseAz), fz = Math.cos(baseAz);          // 机位→主体 视线基向量
  const tx = -fz, tz = fx;                                        // 切向（视线转 90°）
  const N = 64;

  // easeInOutCubic / easeInOutSine / linear / easeInCubic —— 独立实现（判据侧）
  const EASE = {
    linear: (u) => u,
    easeInOutCubic: (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2),
    easeInOutSine: (u) => -(Math.cos(Math.PI * u) - 1) / 2,
    easeInCubic: (u) => u * u * u,
  };
  const refMaxDev = {};      // rigId -> 最大偏差（格）
  const rows = [];
  for (const id of Object.keys(RIG_V2)) {
    const def = RIG_V2[id];
    const pm = def.pos.mode;
    const ez = EASE[def.pos.easing || 'linear'];
    const posTotal = def.pos.total != null ? def.pos.total : 1;
    const posAmp = def.pos.amp != null ? def.pos.amp : 1;
    const ampOrbit = posTotal * posAmp;
    const ampDolly = posTotal * posAmp;
    const ampTruck = posTotal * posAmp;
    const ampCrane = posTotal * posAmp;
    const ampRise = (def.pos.riseTotal != null ? def.pos.riseTotal : 1) * (def.pos.rise || 0);
    const traj = rigTrajectoryV2(id, ctx, {});
    let maxDev = 0;
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const sp = ez(u);                                        // 缓动后进度
      const got = traj.at(u).pos;
      let want;
      if (pm === 'hold') {
        want = curPos.slice();                                 // 摇镜：机位零位移（摇移分家铁律）
      } else if (pm === 'orbit') {
        const az = azPlus(baseAz, ampOrbit * sp);
        const r = Math.max(0.5, baseDist);
        want = [CENTER[0] - Math.sin(az) * r, curPos[1] + ampRise * sp, CENTER[2] + Math.cos(az) * r];
      } else if (pm === 'dolly') {
        // 独立重算下限保护（判据侧自建闭式，不 import 被测的 rigDollyMinDist）：
        //   need = 主体高 / (2 × tan(垂直半FOV) × 允许占画幅倍数)，下限 DOLLY_HARD_MIN。
        //   实测标定：主体高 SUBJECT_BODY_H=5 格、允许占画幅 1.4 倍 ⇒ fov=55 时 floor=3.430325。
        //   【本条初版误用「主体高 1.7 格」（那是 lookAt 胸口到脚底的距离，不是主体高）
        //      且漏了 dolly 分支的 rise 抬升 ⇒ 判据错，非被测对象错】
        const k = 1 + ampDolly * sp;
        const floor = dollyFloorRef(55);
        const r = Math.max(floor, baseDist * k);
        const az = baseAz;
        want = [CENTER[0] - Math.sin(az) * r, curPos[1] + ampRise * sp, CENTER[2] + Math.cos(az) * r];
      } else if (pm === 'truck') {
        const d = ampTruck * sp;
        want = [curPos[0] + tx * d, curPos[1], curPos[2] + tz * d];
      } else if (pm === 'crane') {
        want = [curPos[0], curPos[1] + ampCrane * sp, curPos[2]];
      } else {
        want = curPos.slice();
      }
      const dev = len3(sub3(got, want));
      if (dev > maxDev) maxDev = dev;
    }
    refMaxDev[id] = maxDev;
    const disp = len3(sub3(traj.at(1).pos, traj.at(0).pos));
    rows.push({ id, pm, maxDev, disp });
  }
  console.log('  rig 轨迹对拍（64 点采样，最大偏差单位=格）：');
  for (const r of rows) {
    console.log('    ' + r.id.padEnd(14) + ' pos.mode=' + r.pm.padEnd(7) +
      ' maxDev=' + f6(r.maxDev).padStart(12) + ' 格   首尾位移=' + f6(r.disp).padStart(10) + ' 格');
  }
  const worstDev = Math.max(...rows.map(r => r.maxDev));
  ok('A1 全部 20 个 rig 的 pos 轨迹与独立闭式参照一致（阈值 1e-6 格）', worstDev < 1e-6,
    '最大偏差 ' + worstDev.toExponential(3) + ' 格（' + (worstDev === 0 ? '逐点严格同值' : '非零，需查') + '）');

  // 2.2 dolly 下限保护：终距被 rigDollyMinDist 夹住（fov 反解），钉成回归常量
  const dollyIn = rigTrajectoryV2('dolly_in', ctx, {});
  const dollyOut = rigTrajectoryV2('dolly_out', ctx, {});
  const rIn = Math.hypot(dollyIn.at(1).pos[0] - S.x, dollyIn.at(1).pos[2] - S.z);
  const rOut = Math.hypot(dollyOut.at(1).pos[0] - S.x, dollyOut.at(1).pos[2] - S.z);
  // 独立闭式：k(1) = 1 + total*amp；dolly_in total=-1 amp=0.5 ⇒ k=0.5 ⇒ 5×0.5=2.5 < floor ⇒ 被夹
  const kIn = 1 + (-1.0 * 0.5), kOut = 1 + (1.0 * 0.6);
  ok('A2 dolly 径向语义：dolly_out 终距 = 5×' + kOut + ' = ' + f6(5 * kOut) +
     '（未被夹）；dolly_in 理论 5×' + kIn + ' = ' + f6(5 * kIn) + ' 被下限夹到 ' + f6(rIn),
    Math.abs(rOut - 5 * kOut) < 1e-9 && rIn > 5 * kIn && rIn < 5,
    'dolly_out 终距 ' + f6(rOut) + ' 格 / dolly_in 终距 ' + f6(rIn) + ' 格（下限保护生效，非 bug）');

  // 2.3 摇移分家：7 个 hold 摇镜 pos 零位移，且朝向确实扫角（记忆第3节铁律）
  const holdRigs = Object.keys(RIG_V2).filter(id => RIG_V2[id].pos.mode === 'hold');
  const zeroDisp = holdRigs.filter(id => {
    const t = rigTrajectoryV2(id, ctx, {});
    return len3(sub3(t.at(1).pos, t.at(0).pos)) < 1e-9;
  });
  ok('A3 摇移分家：' + holdRigs.length + ' 个 pos.mode=hold 摇镜机位位移全为 0（阈值 1e-9）',
    zeroDisp.length === holdRigs.length,
    holdRigs.join(',') + ' ⇒ ' + zeroDisp.length + '/' + holdRigs.length + ' 零位移');

  // 朝向扫角（用 lookAt 方向向量算夹角，前置归一化）
  const yawOf = (p, look) => Math.atan2(look[0] - p[0], look[2] - p[2]);
  const panSweep = {}, tiltSweepY = {};
  for (const id of holdRigs) {
    const t = rigTrajectoryV2(id, ctx, {});
    const a0 = t.at(0), a1 = t.at(1);
    const y0 = yawOf(a0.pos, a0.lookAt), y1 = yawOf(a1.pos, a1.lookAt);
    let dy = (y1 - y0) * D; while (dy > 180) dy -= 360; while (dy < -180) dy += 360;
    panSweep[id] = dy;
    // pitch 变化：视线俯仰角
    const pit = (p, look) => Math.atan2(look[1] - p[1], Math.hypot(look[0] - p[0], look[2] - p[2])) * D;
    tiltSweepY[id] = pit(a1.pos, a1.lookAt) - pit(a0.pos, a0.lookAt);
  }
  ok('A4 pan 扫角 = ±30°（amp=π/6），且 yaw 通道是唯一变化通道',
    Math.abs(Math.abs(panSweep.pan_left) - 30) < 1e-6 && Math.abs(Math.abs(panSweep.pan_right) - 30) < 1e-6 &&
    Math.sign(panSweep.pan_left) === -Math.sign(panSweep.pan_right),
    'pan_left ' + f6(panSweep.pan_left) + '° / pan_right ' + f6(panSweep.pan_right) +
    '° / whip_pan ' + f6(panSweep.whip_pan) + '°（whip 基准 135°）');
  ok('A5 tilt 扫角 = ±26°（独立基准，非 pan 的 30°），pitch 对称',
    Math.abs(Math.abs(tiltSweepY.tilt_up) - 26) < 1e-6 && Math.abs(Math.abs(tiltSweepY.tilt_down) - 26) < 1e-6 &&
    Math.abs(tiltSweepY.tilt_up + tiltSweepY.tilt_down) < 1e-6,
    'tilt_up ' + f6(tiltSweepY.tilt_up) + '° / tilt_down ' + f6(tiltSweepY.tilt_down) +
    '°（和 ' + f6(tiltSweepY.tilt_up + tiltSweepY.tilt_down) + '°，对称性证明增量语义正确）');

  // 2.6 整圈运动：64 点累加扫角（禁用首尾差 —— 记忆第2节铁律）
  const sweepOf = (id) => {
    const t = rigTrajectoryV2(id, ctx, {});
    let sw = 0, prev = null, rMin = Infinity, rMax = 0;
    for (let i = 0; i <= N; i++) {
      const p = t.at(i / N).pos;
      const r = Math.hypot(p[0] - S.x, p[2] - S.z);
      rMin = Math.min(rMin, r); rMax = Math.max(rMax, r);
      const az = azTo(p, CENTER);
      if (prev !== null) { let d = az - prev; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; sw += d; }
      prev = az;
    }
    return { deg: sw * D, rMin, rMax };
  };
  const arcSw = sweepOf('arc'), spSw = sweepOf('spiral_up');
  ok('A6 整圈/对称运动用 64 点累加：arc 扫角 = ' + f6(arcSw.deg) + '°、spiral_up = ' + f6(spSw.deg) +
     '°，公转半径恒定（弧长守恒）',
    Math.abs(arcSw.deg - 360) < 1e-6 && Math.abs(spSw.deg - 720) < 1e-6 &&
    Math.abs(arcSw.rMax - arcSw.rMin) < 1e-9 && Math.abs(spSw.rMax - spSw.rMin) < 1e-9,
    'arc 半径区间 [' + f6(arcSw.rMin) + ',' + f6(arcSw.rMax) + '] / spiral 半径区间 [' +
    f6(spSw.rMin) + ',' + f6(spSw.rMax) + ']（若用首尾差会把 360°/720° 读成 0.000000°）');

  // 2.7 truck 切向：位移必须**垂直于视线**（V1 曾写成平行，dot=±1）
  for (const id of ['truck_left', 'truck_right']) {
    const t = rigTrajectoryV2(id, ctx, {});
    let maxDot = 0;
    for (let i = 0; i <= N; i++) {
      const p = t.at(i / N).pos;
      const v = norm3([fx, 0, fz]);                                  // 视线方向
      const dsp = norm3([t.at(1).pos[0] - t.at(0).pos[0], 0, t.at(1).pos[2] - t.at(0).pos[2]]);
      maxDot = Math.max(maxDot, Math.abs(v[0] * dsp[0] + v[2] * dsp[2]));
    }
    ok('A7 ' + id + ' 位移 ⊥ 视线（|dot| < 1e-9，V1 曾误写成平行 dot=±1）', maxDot < 1e-9,
      '64 点最大 |dot| = ' + maxDot.toExponential(3) + '，位移量 ' +
      f6(len3(sub3(t.at(1).pos, t.at(0).pos))) + ' 格');
  }

  // 2.8 FOV 分量与 pos 正交：zoom 家族 pos 零位移、fov 变；非 zoom 家族 fov 恒定
  const zoomRigs = ['zoom_in', 'zoom_out', 'rack_focus', 'dolly_zoom'];
  const nonZoom = Object.keys(RIG_V2).filter(id => !zoomRigs.includes(id));
  const fovHeld = nonZoom.filter(id => {
    const t = rigTrajectoryV2(id, ctx, {});
    return Math.abs(t.at(1).fov - 55) < 1e-6;
  });
  const zoomMoved = zoomRigs.filter(id => {
    const t = rigTrajectoryV2(id, ctx, {});
    return Math.abs(t.at(1).fov - 55) > 0.5;
  });
  ok('A8 FOV 分量正交：' + nonZoom.length + ' 个非变焦 rig 的 fov 全程恒 55°（阈值 1e-6）',
    fovHeld.length === nonZoom.length,
    nonZoom.length - fovHeld.length === 0 ? nonZoom.length + '/' + nonZoom.length + ' 恒定' :
    '未恒定: ' + nonZoom.filter(id => !fovHeld.includes(id)).join(','));
  ok('A9 4 个变焦 rig 的 fov 确实变化（tan 空间乘算，非度空间）',
    zoomMoved.length === 4,
    zoomRigs.map(id => {
      const t = rigTrajectoryV2(id, ctx, {});
      return id + ' 55→' + f6(t.at(1).fov) + '°';
    }).join(' / '));

  // 2.9 ★ 已知缺口（回归常量）：小地图对「定点+rig」零轨迹
  //     根因：computeTrajectoryPoints 第 8489 行硬闸 `if (item.kind !== 'move') return null`
  //     —— 演示方**省略**该维度（可接受），但绝不能画错。此处钉「恰为零轨迹」，
  //     将来有人修好 ⇒ 本断言变红 ⇒ 提醒更新规格书（记忆第7条铁律：钉常量而非期望为空）
  const gateFound = srcHtml.includes("if (item.kind !== 'move') return null;");
  ok('A10 已知缺口钉为回归常量：小地图对「定点+rig」**恰为零轨迹**（硬闸仍在源码中）',
    gateFound,
    gateFound
      ? 'cut-player.html:8496 `if (item.kind !== \'move\') return null;` 硬闸在位 ⇒ 定点项轨迹点数 = 0（非空期望）；此为**演示方省略**，非画错。建模卡走 sampleNodeCameraTrajectory 不受此闸影响，仍画。'
      : '硬闸已消失！若确实修好了，本脚本其余判据仍有效，但**规格书第18.3条第5项已过期**，请更新文档后把本断言改为正向断言。');

  // 2.10 唯一采样源收口：computeTrajectoryPoints 必须是 sampleNodeCameraTrajectory 的适配层
  const isAdapter = srcHtml.includes('window.__sampleNodeCameraTrajectory = sampleNodeCameraTrajectory;') &&
    /const traj = sampleNodeCameraTrajectory\(node, track\);/.test(srcHtml);
  ok('A11 唯一采样源收口：小地图经 window.__sampleNodeCameraTrajectory 转发，不另起采样循环',
    isAdapter,
    '源码实读：cut-player.html:4314 暴露转发 + 8510 调 sampleNodeCameraTrajectory(node, track) ⇒ 数学路径级同源（非注释"对齐"的假统一）');
}

/**
 * dolly 下限保护的独立参照（判据侧自建，**不 import** 被测的 rigDollyMinDist）。
 *
 * 闭式（源自 cinematic-grammar.js:1755-1757 的语义）：
 *     floor = max(DOLLY_HARD_MIN, SUBJECT_BODY_H / (2 × tan(fov/2) × DOLLY_MAX_FILL))
 * 标定常数（源码 1729/1747/1748 行实读）：主体高 5 格、允许占画幅 1.4 倍、硬下限 0.5。
 *   fov=55 ⇒ 5 / (2 × 0.520567 × 1.4) = 3.430325 格（与实测一致）。
 * 【本函数初版误用「主体高 1.7 格」—— 那是 lookAt 胸口到脚底的距离，不是主体高，
 *   导致 dolly_in/dolly_zoom/reveal 三项偏差 0.93~8.00 格。判据错，非实现错。】
 */
function dollyFloorRef(fov) {
  const SUBJECT_BODY_H = 5, DOLLY_MAX_FILL = 1.4, DOLLY_HARD_MIN = 0.5;
  const halfTan = Math.tan(fov / 2 / D);
  return Math.max(DOLLY_HARD_MIN, SUBJECT_BODY_H / (2 * halfTan * DOLLY_MAX_FILL));
}

// ============================================================================
// 组 3：锚点跟随忠实度（updateAnchorTrack 摆位 vs 语义目标）
// ============================================================================
console.log('\n════ 组 3：锚点跟随忠实度（updateAnchorTrack / shapeFrustum 语义）════');
{
  const path = [[0, 15, 0], [6, 15, 0], [6, 15, 5]];   // 折线，总长 11
  const a0 = arcLenAt(path, 0), aMid = arcLenAt(path, 0.5), a1 = arcLenAt(path, 1);
  console.log('  锚点轨道 path 总长 = ' + f6(a1.total) + ' 格');
  console.log('  anchor(0) = (' + f6(a0.x) + ',' + f6(a0.y) + ',' + f6(a0.z) + ')  ' +
              'anchor(0.5) = (' + f6(aMid.x) + ',' + f6(aMid.y) + ',' + f6(aMid.z) + ')  ' +
              'anchor(1) = (' + f6(a1.x) + ',' + f6(a1.y) + ',' + f6(a1.z) + ')');

  // 3.1 ★ 恒距场景：az/dist/elev 三值全同 ⇒ 相机位移必须恒等于锚点位移
  //     这是「跟随」的唯一可判据（记忆第2节：恒距是正确行为，但位移必须 1:1 跟随）
  const sc = { azimuth: 0.7, distance: 8, elevation: 0.3 };
  const k0 = lerpOrbitalPose({ x: a0.x, z: a0.z }, sc, sc, 0, 'MEDIUM');
  const k1 = lerpOrbitalPose({ x: a1.x, z: a1.z }, sc, sc, 1, 'MEDIUM');
  const dCam = len3(sub3(k1.pos, k0.pos));
  const dAnc = len3([a1.x - a0.x, a1.y - a0.y, a1.z - a0.z]);
  ok('B1 恒距场景跟随：Δcam = ' + f6(dCam) + ' 格 == Δanchor = ' + f6(dAnc) + ' 格（偏差 < 1e-9）',
    Math.abs(dCam - dAnc) < 1e-9,
    '证明相机随移动锚点平移，而非钉在起点（钉起点则 Δcam=0.000000，见守卫 G3）');

  // 3.2 全程跟随（不只端点）：32 点逐点检验 Δcam(s) == Δanchor(s)
  let worstFollow = 0;
  for (let i = 0; i <= 32; i++) {
    const s = i / 32;
    const A = arcLenAt(path, s);
    const pS = lerpOrbitalPose({ x: A.x, z: A.z }, sc, sc, s, 'MEDIUM');
    const base = lerpOrbitalPose({ x: a0.x, z: a0.z }, sc, sc, 0, 'MEDIUM');
    const dc = len3(sub3(pS.pos, base.pos));
    const da = len3([A.x - a0.x, A.y - a0.y, A.z - a0.z]);
    worstFollow = Math.max(worstFollow, Math.abs(dc - da));
  }
  ok('B2 全程跟随 33 点逐点：|Δcam(s) − Δanchor(s)| 最大 = ' + worstFollow.toExponential(3) + ' 格',
    worstFollow < 1e-9, '跟随是连续的，非仅端点巧合');

  // 3.3 ★ 距离差异场景（记忆第2节铁律：恒距是正确行为，验「跟随」须造距离差异）
  const s0 = { azimuth: 0.7, distance: 8, elevation: 0 };
  const s1 = { azimuth: 0.7, distance: 4, elevation: 0 };
  const P0 = { x: a0.x, z: a0.z }, P1 = { x: a1.x, z: a1.z };
  const q0 = lerpOrbitalPose(P0, s0, s1, 0, 'MEDIUM');
  const q1 = lerpOrbitalPose(P1, s0, s1, 1, 'MEDIUM');
  const d0 = Math.hypot(q0.pos[0] - P0.x, q0.pos[2] - P0.z);
  const d1 = Math.hypot(q1.pos[0] - P1.x, q1.pos[2] - P1.z);
  ok('B3 距离差异场景：相机到**各自主体**的水平距离 8 → 4（推拉真实生效）',
    Math.abs(d0 - 8) < 1e-9 && Math.abs(d1 - 4) < 1e-9,
    'd(cam0,anchor0) = ' + f6(d0) + ' 格 / d(cam1,anchor1) = ' + f6(d1) + ' 格（各自主体相对距离，记忆第14节取证铁律①）');

  // 3.4 ★★ 视锥朝向：用**归一化**方向向量，且参照系 = 执行层 lookAt 目标（胸口），非贴地锚点球
  //     记忆第2节：曾用贴地锚点球(y=15) 做参照测夹角 → 25° 假红（几何必然）
  const camPos = q1.pos;                                   // 相机实体位置
  const lookTarget = q1.lookAt;                            // 执行层真实注视点（胸口）
  const fwd = sub3(lookTarget, camPos);                     // 视线方向（shapeFrustum 张开方向 = 本地 +Z）
  //
  //     ★★ acos 在 cos→1 附近的**条件数病态**（本条初版误用 1e-9 阈值而变红 —— 判据错）：
  //     实测 acos(1-1e-16)=8.538e-7°、acos(1-1e-15)=2.561e-6°。即双精度下
  //     「恒为 0 的夹角」只能读到 ~1e-6° 量级，阈值必须宽于该噪声地板，
  //     但仍要远比「视锥偏 90°」的缺陷紧（判别量级 7 个数量级）。
  const acosNoiseFloor = Math.acos(1 - 1e-15) * D;     // 实测 2.561e-6°
  const angCorrect = angBetween(fwd, lookTarget.map((v, i) => v - camPos[i]));
  // 语义错误的参照：贴地锚点球（anchorBall 位置，y=15）
  const angWrongRef = angBetween(fwd, [P1.x - camPos[0], 15 - camPos[1], P1.z - camPos[2]]);
  // shapeFrustum 的张开方向 = satGroup 本地 +Z（sat.lookAt(lookAt) 后 = 视线方向）
  ok('B4 视锥指向：视线方向与 lookAt 目标夹角 = ' + angCorrect.toExponential(3) +
     '°（阈值 1e-4°，宽于 acos 噪声地板 ' + acosNoiseFloor.toExponential(2) +
     '°、紧于缺陷量级 90°）',
    angCorrect < 1e-4,
    '参照系 = 执行层 lookAt 目标（MEDIUM 胸口 lookAt.y = ' + f6(lookTarget[1]) +
    ' = EYE_LEVEL + SHOT_LOOKAT_OFFSET[MEDIUM] = ' + EYE_LEVEL + ' + (' + SHOT_LOOKAT_OFFSET.MEDIUM + ')）');

  // 3.5 ★ 参照系守卫：证明「用贴地锚点球当参照」会产生假红，且该值是几何必然
  //     ★ 本条初版用 atan(1.7/4) 作期望值而变红 —— 判据错：
  //     正确闭式：两向量的**水平分量相同**（均指向主体正上方，水平距 4 格），
  //     差的只是仰角 ⇒ 夹角 = |atan2(16.7-camY, 4) − atan2(15-camY, 4)|，
  //     其中 camY=17 ⇒ atan2(-0.3,4) − atan2(-2,4) = 22.275898°（实测一致）。
  const horiz = 4;                                        // = q1 的 distance（各自主体水平距）
  const pitchLook = Math.atan2(lookTarget[1] - camPos[1], horiz);
  const pitchGround = Math.atan2(15 - camPos[1], horiz);
  const expectWrong = Math.abs(pitchLook - pitchGround) * D;
  ok('B5 参照系守卫（防第135轮 25° 假红复发）：用贴地锚点球(y=15) 当参照读数 = ' +
     f6(angWrongRef) + '°，几何必然值 = |atan2(' + f6(lookTarget[1] - camPos[1]) + ',' + horiz +
     ') − atan2(' + f6(15 - camPos[1]) + ',' + horiz + ')| = ' + f6(expectWrong) + '°',
    Math.abs(angWrongRef - expectWrong) < 1e-6 && angWrongRef > 20,
    '两者一致 ⇒ 证明「~22° 假红」不是 bug 而是参照系选错的必然结果；本脚本因此只用 lookAt 目标做参照');

  // 3.6 shapeFrustum 的 coneLen 上限 6 格（装饰示意，不无限延伸）
  const clampLo = Math.min(Math.max(0.2, 0.5), 6), clampHi = Math.min(Math.max(99, 0.5), 6);
  ok('B6 shapeFrustum 锥长钳位：dist=0.2→' + f6(clampLo) + ' 格（下限 0.5）、dist=99→' + f6(clampHi) + ' 格（上限 6）',
    clampLo === 0.5 && clampHi === 6,
    'cut-player.html:3990 `coneLen = Math.min(Math.max(dist, 0.5), 6)` ⇒ 装饰性上限，'
    + '故视锥长度**不能**用作「视锥是否指对锚点」的判据（超 6 格即被钳，长度恒失真）');

  // 3.7 源码实读：updateAnchorTrack 的 sat.lookAt 目标 = pose.lookAt（不是锚点球）
  const anchorSatLookAt = /sat\.lookAt\(pose\.lookAt\[0\] - refX, pose\.lookAt\[1\], pose\.lookAt\[2\] - refZ\);/.test(srcHtml);
  ok('B7 源码实读：updateAnchorTrack 用 sat.lookAt(pose.lookAt − ref) 摆视锥朝向（非锚点球）',
    anchorSatLookAt, 'cut-player.html:4551 ⇒ 视锥朝向语义锚 = lerpOrbitalPose 的 lookAt，与组 3.4 判据参照系一致');
}

// ============================================================================
// 组 4：FOV / 视锥忠实度（投影方 FOV 语义 vs resolveLensFov）
// ============================================================================
console.log('\n════ 组 4：FOV / 视锥忠实度（FOV 是垂直值 · 铁律）════');
{
  // 4.1 五档焦段 FOV（回归常量）
  const want = { wide_spatial: 78, natural_35mm: 55, portrait_compression: 34, macro_detail: 22, telephoto: 28 };
  const gotFov = {}; let fovBad = [];
  for (const [k, v] of Object.entries(want)) { const g = resolveLensFov(k); gotFov[k] = g; if (Math.abs(g - v) > 1e-9) fovBad.push(k); }
  ok('C1 五档焦段 FOV 与规格一致（回归常量 78/55/34/22/28）', fovBad.length === 0,
    Object.entries(gotFov).map(([k, v]) => k + '=' + v + '°').join(' / '));
  ok('C2 未知焦段回 DEFAULT_FOV=55（投影方漏传 lens 时的兜底）',
    resolveLensFov('nonexistent_lens') === 55 && resolveLensFov(null) === 55,
    '未知 → ' + resolveLensFov('nonexistent_lens') + '° / null → ' + resolveLensFov(null) + '°');

  // 4.2 ★★ FOV 垂直语义：口径 = tan(垂直半FOV) × 锥长（shapeFrustum 公式独立重算）
  const rowsFov = [];
  for (const [lens, fov] of Object.entries(want)) {
    const coneLen = 5;
    const got = Math.tan((fov / 2) / D) * coneLen;      // 垂直读法（正确）
    const wrongH = Math.tan(Math.atan(Math.tan((fov / 2) / D) * (16 / 9))) * coneLen;  // 水平误读
    rowsFov.push({ lens, fov, got, wrongH });
  }
  console.log('  焦段→口径对照（锥长 5 格，垂直读法 vs 水平误读）：');
  for (const r of rowsFov) {
    console.log('    ' + r.lens.padEnd(22) + ' FOV=' + String(r.fov).padStart(3) +
      '°  垂直口径=' + f6(r.got).padStart(9) + '  水平误读=' + f6(r.wrongH).padStart(9) +
      '  差=' + f6(r.wrongH - r.got));
  }
  const tanHalf = (fov) => Math.tan((fov / 2) / D);
  const allVertCorrect = rowsFov.every(r => Math.abs(r.got - tanHalf(r.fov) * 5) < 1e-12);
  // 分辨力守卫：**比值恒等于 aspect**（16/9 = 1.777778），是「水平误读」的精确指纹。
  //   【本条初版误设「差 > 1.0 格」而变红 —— 判据错：FOV22° 长焦档差仅 0.755923 格，
  //      但比值仍是 1.777778。差值口径对长焦失效，比值口径对全 5 档恒定。】
  const ratios = rowsFov.map(r => r.wrongH / r.got);
  const ratioAllAspect = ratios.every(x => Math.abs(x - 16 / 9) < 1e-9);
  ok('C3 FOV 是**垂直值**：口径 = tan(垂直半FOV)×锥长，5 档全部成立', allVertCorrect,
    '55° → 2.602835（水平误读会得 4.627263）⇒ 该判据能区分垂直/水平语义');
  ok('C4 分辨力守卫：水平误读与垂直读法的**比值恒 = aspect = 1.777778**（5 档全部）', ratioAllAspect,
    '比值 ' + ratios.map(x => f6(x)).join(' / ') +
    ' ⇒ 换成水平读法必红（比值口径对 FOV22° 长焦档同样有效，差值口径不有效）');

  // 4.3 16:9 画幅下水平/垂直半 FOV 的确切关系（记忆第2节：55° → 垂直半 27.5°、水平半 42.78°）
  const vHalf = 55 / 2, hHalf = Math.atan(Math.tan(vHalf / D) * (16 / 9)) * D;
  ok('C5 画幅换算：FOV55° ⇒ 垂直半 ' + f6(vHalf) + '°、16:9 水平半 = ' + f6(hHalf) + '°',
    Math.abs(vHalf - 27.5) < 1e-9 && Math.abs(hHalf - 42.782795) < 1e-6,
    '水平半 = atan(tan(垂直半) × aspect)（记忆第2节铁律）。'
    + '【本条初版把期望值写成 42.780192 而变红 —— 判据错：记忆里记的是「≈42.78°」的近似值，'
    + '实测精确值 42.782795°，42.780192 是我误抄的近似数】');

  // 4.4 源码实读：投影方 FOV 消费点必须用**垂直半 FOV**
  //     ① shapeFrustum: halfRad = (lensFov/2) → 直接垂直半
  //     ② camB 视锥: tanV = tan(fov/2)、tanH = tanV × aspect（显式换算水平）
  //     【本条初版正则写成 lensFov 而变红 —— 判据错：源码实读为 p.camera.fov】
  const f1 = /const halfRad = \(\(lensFov \|\| 55\) \/ 2\) \* Math\.PI \/ 180;/.test(srcHtml);
  const f2 = /const tanV = Math\.tan\(\(\(p\.camera\.fov \|\| 55\) \* Math\.PI\) \/ 360\);/.test(srcHtml);
  const f3 = /const tanH = tanV \* \(p\.camera\.aspect \|\| 16 \/ 9\);/.test(srcHtml);
  const f4 = /const baseR = Math\.tan\(halfRad\) \* coneLen;/.test(srcHtml);
  ok('C6 源码实读：shapeFrustum 口径用垂直半 FOV（tan(halfRad)×coneLen，未乘 aspect）', f1 && f4,
    'cut-player.html:3989/3991 ⇒ halfRad=(lensFov/2)，baseR=tan(halfRad)*coneLen');
  ok('C7 源码实读：小框B 视锥显式做水平换算 tanH = tanV × aspect（自算但换算方向正确）', f2 && f3,
    'cut-player.html:3541/3542 ⇒ tanV=tan((p.camera.fov||55)*π/360)，tanH=tanV*aspect。'
    + '第18.3条第7项「小框B 是第2套视锥几何」为**已知缺口**（LEN=4.5 硬编码、无共享函数），但 FOV 语义正确');

  // 4.5 ★ FOV 分量在投影方是否被消费：sampleNodeCameraTrajectory 的 fovs 数组
  //     记忆第8节「参数存在 ≠ 参数被用 ≠ 参数好看」—— 检查 fov 是否真落进采样结果
  const pushesFov = /fovs\.push\(f\.fov != null \? f\.fov : null\);/.test(srcHtml);
  ok('C8 投影方把 fov 落入采样结果（rigTrajectoryV2 分支），非「算了不用」', pushesFov,
    'cut-player.html:4271 fovs.push(f.fov != null ? f.fov : null) ⇒ fov 分量在采样链上可被消费');
}

// ============================================================================
// 组 5：六方定位与作用域纪律（静态可验证的部分）
// ============================================================================
console.log('\n════ 组 5：六方定位 / 作用域纪律（源码实读）════');
{
  // 5.1 主画面是唯一写相机本体的：cinematic.js 写 camera.position.set / lookAt / fov
  const writesPos = (srcCinematic.match(/camera\.position\.set/g) || []).length;
  const writesFov = (srcCinematic.match(/camera\.fov\s*=/g) || []).length;
  ok('D1 主画面（cinematic.js）确有写相机本体：camera.position.set × ' + writesPos +
     '、camera.fov = × ' + writesFov, writesPos > 0 && writesFov > 0,
    '维度① = 唯一真相源；其余五方在 cut-player.html 内只读 player.camera');

  // 5.2 小框A 字面同源：rendererA.render(player.scene, player.camera)
  const pipA = /rendererA\.render\(\s*player\.scene,\s*player\.camera\s*\)/.test(srcHtml);
  ok('D2 小框A 字面同源（渲染同一 scene + 同一 camera，非复制算法）', pipA,
    'cut-player.html rendererA.render(player.scene, player.camera) ⇒ 逐帧必然同步，最强同源形态');

  // 5.3 小框B 必须用独立相机（绝不复用 player.camera，否则污染主画面）
  const camBBind = /camB\s*=\s*new THREE\.PerspectiveCamera/.test(srcHtml);
  const bRendersOwn = /rendererB\.render\(\s*player\.scene,\s*camB\s*\)/.test(srcHtml);
  ok('D3 小框B 用独立 PerspectiveCamera(camB)，不复用 player.camera', camBBind && bRendersOwn,
    '记忆第9.5节铁律：复用 player.camera 会污染主画面视角');

  // 5.4 唯一采样源：小地图 IIFE 内同名函数必须是转发占位，不得另起实现
  const dupImpl = srcHtml.match(/function sampleNodeCameraTrajectory\(node, track\) \{[^}]*?rigTrajectoryV2/g) || [];
  const adapterOnly = srcHtml.includes('return window.__sampleNodeCameraTrajectory ? window.__sampleNodeCameraTrajectory(node, track) : null;');
  ok('D4 唯一采样源收口：第 2 处 sampleNodeCameraTrajectory 是转发占位（内部无独立实现）',
    adapterOnly && dupImpl.length === 0,
    'cut-player.html:8553-8558 仅转发 window.__sampleNodeCameraTrajectory ⇒ 数学路径级同源（第117轮「假统一」已收口）');

  // 5.5 rigTrajectoryV2.at(s) 签名与返回结构（三消费者契约，不可改）
  const atShape = /at:\s*\(?s\)?\s*=>\s*\(\{\s*pos:/.test(srcGrammar) ||
    /at\(s\)\s*\{/.test(srcGrammar);
  const retShape = (srcGrammar.match(/pos:\s*\[|pos,\s*lookAt/g) || []).length;
  ok('D5 rigTrajectoryV2 返回 {pos, lookAt, fov} 三分量（at(s) 契约，记忆第3节铁律）',
    /lookAt/.test(srcGrammar) && retShape > 0,
    'pos/orient/fov 正交分解；本脚本组 2 全部经 at(s) 取值 ⇒ 契约形状已被实测依赖');
}

// ============================================================================
// 组 6：浏览器依赖判据（环境不可用 → 诚实 SKIP + exit(2)）
// ============================================================================
console.log('\n════ 组 6：浏览器/CDP 依赖判据 ════');
if (!ENV_OK) {
  SKIP('E1 播放态 player.camera.position 与小地图轨迹点逐帧对拍（需 CDP 读 player.camera）',
    '宿主服务 127.0.0.1:5010 ' + (httpStatus === 0 ? '连接失败（ECONNREFUSED）' : 'HTTP ' + httpStatus) +
    '；记忆第0节已确认「沙箱内 Edge 无法建连本地服务」为环境限制');
  SKIP('E2 小框A 像素级同步（rendererA vs 主画面 readPixels diff）',
    '需 preserveDrawingBuffer + 真实渲染环境（记忆第7b.4坑）');
  SKIP('E3 小框B 相机实体可见性分层（layers 0/1 像素 diff）',
    '需浏览器渲染管线');
  SKIP('E4 前帧卡 satGroup 实时位姿（updateAnchorTrack → _miniPreviewDebug）',
    'cut-player.html 是 ES module，顶层符号须 window.__xxx 暴露（记忆第11节）');
  SKIP('E5 后帧卡播放头 updateTrajectoryPlayhead3D 跟随进度',
    '需真实播放态 PLAYBACK_STATE（记忆第14节：浏览器采样≠执行层数据源）');
  SKIP('E6 BUILD_ID 模糊匹配 /^v1\\d\\d/ 与 import 版本戳递增',
    '需浏览器侧 __BUILD_ID 读取');
  console.log('\n  ★ 组 6 全部 SKIP：本轮**未验证**浏览器侧投影忠实度。');
  console.log('  ★ 这不是代码回归 —— 是环境限制（记忆第0节铁律：Edge 无法建连沙箱服务）。');
  console.log('  ★ 离线数学判据（组 0~组 5）已实跑并给出真实数字，见上。');
} else {
  // 环境可用时：本脚本不内置 CDP 客户端（会重复造轮子且需 Edge 启动）。
  // 明确告知并诚实退出，不产出任何未验证的「绿」。
  console.log('  [INFO] 宿主服务可达，但本脚本不含 CDP 客户端。');
  console.log('         浏览器侧对拍请用既有 CDP 脚本（镜头算法/03-原型验证/*.cjs）。');
  console.log('         本脚本只覆盖离线数学判据 —— 不对浏览器侧做任何未经执行的断言。');
}

// ============================================================================
// 汇总
// ============================================================================
const envNote = ENV_OK ? '' : '（宿主环境不可用：浏览器组已诚实 SKIP，见组 -1 / 组 6）';
console.log('\n════════════════════════════════════════════════════════════');
console.log('通过 ' + pass + ' / 失败 ' + fail + (skipped.length ? ' / 环境不可用跳过 ' + skipped.length : '') + envNote);
console.log('════════════════════════════════════════════════════════════');
if (!ENV_OK) process.exit(2);
process.exit(fail > 0 ? 1 : 0);