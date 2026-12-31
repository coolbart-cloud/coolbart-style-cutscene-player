#!/usr/bin/env node
/**
 * P-85-ots-fill — 过肩贴肩档：脚本路径的缺省焦段与预设路径同口径（第85轮）
 *
 * 守什么。守「shot=ots 不写 fov= 时，画面也是肩上构图」这一层。
 *
 *   病灶（第 83 轮出图钉死，遗留清单 #12）：同一座过肩镜，两条路径两种构图。
 *     · 预设路径：配方声明 fx=0.2 fov=32.29 dist=5.7 ⇒ 主体占屏高约 59%，出图 ots10 合格。
 *     · 脚本路径：宏行只写 shot=ots subject=A over=B，action.fov 与 lens 都空 ⇒
 *       resolveShotPose 缺省 DEFAULT_FOV=55、hardCut 沿用 camera.fov/55 ⇒
 *       主体占屏高约 29% 的全身景。用户看到「镜头拍的是身子不是肩上」。
 *   根因：过肩缺省焦段没有单一事实源——55° 只对「中景距离」合理，过肩机位
 *   （间距 + 后退量 ≈ 5.7 格）下画面高度 = 2·5.7·tan(27.5°) ≈ 5.94 格，
 *   装得下 1.94 格的整个人还绰绰有余。
 *
 *   修法（第85轮）：
 *     ① OTS_FRAME_HEIGHT = 3.3（格）——标定源是正反打预设配方 reverse.mjs 两条
 *        过肩 lane 的 frameH=3.3（出图合格态），不是拍脑袋的百分比。
 *     ② resolveOverShoulderFov(d) 单一出口：fov = resolveFovFromFrameHeight(3.3, d)，
 *        域钳 [18,75] 与 combo-presets.solveFraming 同一物理域。
 *     ③ resolveShotPose 两个过肩分支（framex 求解器 / 缺省闭式）在 fov 未显式给出时
 *        走贴肩档，并把实际焦段随位姿返回（pose.fov）。
 *     ④ applyRelationToPose 透传 fov；cinematic.js camera_setup/camera_cut 的 fov 链
 *        插第三级兜底：显式 fov= > lens= > pose.fov（贴肩档）> camera.fov > DEFAULT_FOV。
 *
 *   口径：d = 间距 + 后退量（显式 dist>gap 时 _otsBackFrom 已折算，len+back 还原 dist）。
 *   gap=3 ⇒ d=5.7 ⇒ fov=32.29——与预设配方落盘值同源同值（非巧合，是同一公式）。
 *
 * 断言分层。
 *   A 单一出口几何：标定值、域钳、非法回落、常量。
 *   B 接线：两条过肩分支返回 fov、显式透传、非过肩无键、relation 透传。
 *   C 构图验收：用返回 fov 投影，主体占屏高 ≥ 50%、前景不挡主体。
 *   D 零回归：预设路径位姿逐位不变（期望值取自改前备份实跑，见 D1 注）、非过肩位姿不变。
 *
 * sideEffect: none。纯 Node 离线，不启服务、不写文件。
 */
import { readFileSync } from 'node:fs';
import {
  resolveShotPose, resolveOverShoulderFov, resolveOverShoulderBack,
  OTS_FRAME_HEIGHT, DEFAULT_FOV, FRAME_ASPECT_DEFAULT, V4_BODY, applyRelationToPose,
} from '../js/cinematic-grammar.js?v=202612292140';

const results = [];
const assert = (name, ok, detail = '') => results.push({ name, ok, detail });

const FEET_Y = 0;
const ASPECT = FRAME_ASPECT_DEFAULT;

// ══════════════════════════════════════════════════════════
// A 组 · 单一出口几何
// ══════════════════════════════════════════════════════════
console.log('\nA 组 · 单一出口几何');

{
  // 标定链：OTS_FRAME_HEIGHT=3.3，d=5.7（gap=3 + 后退量 2.7）⇒ fov 与预设配方
  // 落盘值 32.29 同值。公式：2·atan(3.3 / (2·5.7))。
  const fov = resolveOverShoulderFov(5.7);
  assert('A1 resolveOverShoulderFov(5.7) = 32.29（与预设配方同值）',
    Math.abs(fov - 32.29) < 0.05, fov.toFixed(3));
  assert('A2 OTS_FRAME_HEIGHT = 3.3（预设配方标定源）', OTS_FRAME_HEIGHT === 3.3,
    String(OTS_FRAME_HEIGHT));

  // 域钳 [18, 75]：与 combo-presets.solveFraming 同一物理域。
  // d=0.3 ⇒ 裸值 2·atan(3.3/0.6) ≈ 159.7° ⇒ 钳到 75。
  // d=60 ⇒ 裸值 2·atan(3.3/120) ≈ 3.15° ⇒ 钳到 18。
  assert('A3 近距钳上界：fov(0.3) = 75', resolveOverShoulderFov(0.3) === 75,
    resolveOverShoulderFov(0.3).toFixed(1));
  assert('A4 远距钳下界：fov(60) = 18', resolveOverShoulderFov(60) === 18,
    resolveOverShoulderFov(60).toFixed(1));

  // 非法入参回落 DEFAULT_FOV——兜底不崩。
  const bads = [NaN, 0, -1, undefined, null];
  const allDefault = bads.every(b => resolveOverShoulderFov(b) === DEFAULT_FOV);
  assert('A5 非法 d（NaN/0/负/缺）回落 DEFAULT_FOV', allDefault,
    bads.map(b => resolveOverShoulderFov(b)).join(','));
}

// ══════════════════════════════════════════════════════════
// B 组 · 接线
// ══════════════════════════════════════════════════════════
console.log('\nB 组 · 接线');

{
  // 缺省过肩（脚本路径形态：无 framex、无 fov、无 dist）⇒ 贴肩档。
  const S = { x: 1.5, y: FEET_Y, z: 0 }, O = { x: -1.5, y: FEET_Y, z: 0 };
  const p = resolveShotPose('OVER_SHOULDER', S, O, null, null, null, null, null, null);
  assert('B1 缺省过肩返回 fov ≈ 32.29（贴肩档）',
    p.fov != null && Math.abs(p.fov - 32.29) < 0.05, p.fov && p.fov.toFixed(3));

  // 显式 fov（预设路径形态）原样透传，不走贴肩档。
  const pe = resolveShotPose('OVER_SHOULDER', { x: -1.5, y: FEET_Y, z: 0 }, { x: 1.5, y: FEET_Y, z: 0 },
    null, null, null, 5.7, null, { framex: 0.2, fov: 32.29 });
  assert('B2 显式 fov 透传（fx+fov 路径）', pe.fov === 32.29, String(pe.fov));

  // framex 给定但 fov 未给（混合形态）⇒ 求解器内部同样走贴肩档。
  const pm = resolveShotPose('OVER_SHOULDER', { x: -1.5, y: FEET_Y, z: 0 }, { x: 1.5, y: FEET_Y, z: 0 },
    null, null, null, 5.7, null, { framex: 0.2 });
  assert('B3 framex 无 fov ⇒ 求解器贴肩档（d=5.7 ⇒ 32.29）',
    pm.fov != null && Math.abs(pm.fov - 32.29) < 0.05, pm.fov && pm.fov.toFixed(3));

  // 非过肩景别不得带 fov 键（键的存在会改变执行层 fov 链的命中）。
  const pn = resolveShotPose('CLOSE_UP', { x: 3, y: FEET_Y, z: 4 }, null, null, null, null, null, null, null);
  assert('B4 非过肩位姿不带 fov 键', pn.fov === undefined, String(pn.fov));

  // applyRelationToPose 透传：relation=null（原样返回）与有偏置两条路都保 fov。
  const r1 = applyRelationToPose(p, null);
  assert('B5 relation=null 时 fov 透传', r1.fov != null && Math.abs(r1.fov - 32.29) < 0.05,
    r1.fov && r1.fov.toFixed(3));
  const r2 = applyRelationToPose(p, 'follows');
  assert('B5b relation=follows 时 fov 透传（焦段属于镜头，不随改距重算）',
    r2.fov != null && Math.abs(r2.fov - 32.29) < 0.05, r2.fov && r2.fov.toFixed(3));

  // 显式 dist>gap：d 应还原 dist 而非 gap+0.9g。dist=8、gap=3 ⇒ back=5 ⇒ d=8
  // ⇒ fov = 2·atan(3.3/16) ≈ 23.31。
  const pd = resolveShotPose('OVER_SHOULDER', S, O, null, null, null, 8, null, null);
  const expectD8 = 2 * Math.atan(OTS_FRAME_HEIGHT / 16) * 180 / Math.PI;
  assert('B6 显式 dist=8（>gap）⇒ d 还原为 8，fov=23.31',
    pd.fov != null && Math.abs(pd.fov - expectD8) < 0.05, pd.fov && pd.fov.toFixed(3));
}

// ══════════════════════════════════════════════════════════
// C 组 · 构图验收（用返回 fov 投影，不是参照 55°）
// ══════════════════════════════════════════════════════════
console.log('\nC 组 · 构图验收');

{
  // 投影：世界点 → 相机归一化屏幕横坐标（与 P-82 同式，但 fov 用位姿返回值）。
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
  const BODY_W = 0.45;
  const metrics = (p, S, O) => {
    const ps = project(p.pos, p.lookAt, [S.x, FEET_Y + V4_BODY.EYE_ABOVE_FEET, S.z], p.fov);
    const po = project(p.pos, p.lookAt, [O.x, FEET_Y + V4_BODY.EYE_ABOVE_FEET, O.z], p.fov);
    const tanY = Math.tan((p.fov / 2) * Math.PI / 180);
    const hSubj = V4_BODY.HEIGHT / (2 * ps.depth * tanY);
    const hOver = V4_BODY.HEIGHT / (2 * po.depth * tanY);
    const halfW = (BODY_W / 2) / (po.depth * tanY * ASPECT);
    return { xSubj: ps.x, xOver: po.x, hSubj, hOver, halfW, gapX: Math.abs(po.x - ps.x) };
  };

  for (const g of [3, 4]) {
    const S = { x: g / 2, y: FEET_Y, z: 0 }, O = { x: -g / 2, y: FEET_Y, z: 0 };
    const p = resolveShotPose('OVER_SHOULDER', S, O, null, null, null, null, null, null);
    const fm = metrics(p, S, O);
    assert(`C${g === 3 ? '1' : '3'} gap=${g}：主体占屏高 >= 50%（贴肩档达标）`,
      fm.hSubj >= 0.50, `主体 ${(fm.hSubj * 100).toFixed(0)}%`);
    assert(`C${g === 3 ? '1b' : '3b'} gap=${g}：前景与主体屏幕横坐标不重叠（gapX > 前景半宽）`,
      fm.gapX > fm.halfW, `间距 ${fm.gapX.toFixed(2)} > 半宽 ${fm.halfW.toFixed(2)}`);
    assert(`C${g === 3 ? '1c' : '3c'} gap=${g}：过肩者在主体对侧（前景贴边不压中）`,
      Math.sign(fm.xOver) === -Math.sign(fm.xSubj) || fm.xSubj === 0,
      `x_over=${fm.xOver.toFixed(2)} x_subj=${fm.xSubj.toFixed(2)}`);
  }
  // 前景占屏高登记（不改判据，只留证据）：gap=3 时约 130%，肩上裁切是长焦过肩的
  // 正常形态——预设出图 ots10（前景约 124%）验收合格在前，此处同档。
  {
    const S = { x: 1.5, y: FEET_Y, z: 0 }, O = { x: -1.5, y: FEET_Y, z: 0 };
    const fm = metrics(resolveShotPose('OVER_SHOULDER', S, O, null, null, null, null, null, null), S, O);
    console.log(`  [登记] gap=3 前景占屏高 ${(fm.hOver * 100).toFixed(0)}%（预设合格态 124% 同档）`);
  }
}

// ══════════════════════════════════════════════════════════
// D 组 · 零回归（期望值取自改前备份实跑，非凭记忆）
// ══════════════════════════════════════════════════════════
console.log('\nD 组 · 零回归');

{
  // D1 预设路径位姿逐位不变。期望值来源：js/cinematic-grammar.js.备份-第85轮前
  // 实跑同输入（2026-12-15 取值，命令与本判据同参）。这条守住「显式 fx+fov+dist
  // 的预设配方一条字节都不许动」。
  const pe = resolveShotPose('OVER_SHOULDER', { x: -1.5, y: FEET_Y, z: 0 }, { x: 1.5, y: FEET_Y, z: 0 },
    null, null, null, 5.7, null, { framex: 0.2, fov: 32.29 });
  const same = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
  assert('D1 预设路径 pos 逐位不变（基线 [4.2,1.88,8.1]）',
    same(pe.pos, [4.2, 1.88, 8.1]), JSON.stringify(pe.pos.map(v => +v.toFixed(6))));
  assert('D1b 预设路径 lookAt 逐位不变（基线 [-2.157639,1.68,0.505237]）',
    same(pe.lookAt, [-2.157639, 1.68, 0.505237]), JSON.stringify(pe.lookAt.map(v => +v.toFixed(6))));

  // D2 非过肩位姿不变（基线同源实跑：CLOSE_UP az=0.5 anchor=head）。
  const pn = resolveShotPose('CLOSE_UP', { x: 3, y: FEET_Y, z: 4 }, null, 0.5, null, 'head', null, null, null);
  assert('D2 非过肩 pos 逐位不变（基线 [2.627966,1.48,4.681004]）',
    same(pn.pos, [2.627966, 1.48, 4.681004]), JSON.stringify(pn.pos.map(v => +v.toFixed(6))));
  assert('D2b 非过肩 lookAt 逐位不变（基线 [3,1.68,4]）',
    same(pn.lookAt, [3, 1.68, 4]), JSON.stringify(pn.lookAt.map(v => +v.toFixed(6))));

  // D3 后退量语义不变：缺省仍是 resolveOverShoulderBack(gap)=0.9g（本判据不碰摆位，
  // 只动焦段）。gap=3 ⇒ 2.7；下限/上限沿用第 82 轮定标。
  assert('D3 resolveOverShoulderBack(3) = 2.7（摆位参数未动）',
    Math.abs(resolveOverShoulderBack(3) - 2.7) < 1e-9, resolveOverShoulderBack(3).toFixed(2));

  // D4 防泄漏锚（第85轮·补丁1，出图探针实锤）：camera_cut 无显式 fov/lens/贴肩档时
  // 必须回落 DEFAULT_FOV，不得沿用上一镜的 camera.fov（贴肩档把 OTS 收窄到 18 后，
  // 后续镜头全部继承 18 = 跨镜头焦段泄漏）。字符串锚必须单独断言定位成功
  // （indexOf=-1 时 slice 吞后半文件 ⇒ 恒真，判据盲区史第 2 条）。
  {
    const src = readFileSync(new URL('../js/cinematic.js', import.meta.url), 'utf-8');
    const iCut = src.indexOf("case 'camera_cut'");
    assert('D4 cinematic.js 含 camera_cut 分支（定位成功）', iCut >= 0, `idx=${iCut}`);
    // 右边界必须是 camera_cut **之后**的 case（camera_stop/camera_setup 都在其前）
    const iAfter = src.indexOf("case 'camera_converge'");
    const cutBody = (iCut >= 0 && iAfter > iCut) ? src.slice(iCut, iAfter) : '';
    assert('D4b camera_cut 末级兜底是 DEFAULT_FOV（不继承 camera.fov）',
      cutBody.includes(': DEFAULT_FOV))') || cutBody.includes(': DEFAULT_FOV);'), 'ok');
    assert('D4c camera_cut 不再读取 camera.fov 作兜底',
      !/:\s*\(camera \? camera\.fov/.test(cutBody), 'ok');
    const iSetup = src.indexOf("case 'camera_setup'");
    assert('D5 cinematic.js 含 camera_setup 分支（定位成功）', iSetup >= 0, `idx=${iSetup}`);
    const setupBody = iSetup >= 0 ? src.slice(iSetup, iCut >= 0 ? iCut : undefined) : '';
    assert('D5b camera_setup 有贴肩档兜底（posed.fov 落 camera.fov）',
      setupBody.includes('posed.fov != null'), 'ok');
  }
}

// ══════════════════════════════════════════════════════════
let pass = 0, fail = 0;
for (const r of results) {
  console.log((r.ok ? '✓' : '✗') + ' ' + r.name + (r.detail ? '  [' + r.detail + ']' : ''));
  r.ok ? pass++ : fail++;
}
console.log(`\nP-85-ots-fill: 通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
