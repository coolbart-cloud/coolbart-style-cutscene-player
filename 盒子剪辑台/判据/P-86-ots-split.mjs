/**
 * P-86-ots-split.mjs — 过肩拆分判据（第86轮）。
 *
 * 守：过肩按景别拆三键——OVER_SHOULDER（ots，现状 3.3 不动）/ OTS_CLOSE（ots_close，
 * 过肩近景，框高 1.7 胸上构图，真正反打）/ OTS_WIDE（ots_wide，过肩全景，框高 3.3 全身）。
 * 单一求解器 _solveOverShoulder + resolveOverShoulderFov(d, frameH) 第二形参；
 * 框高单表 OTS_FRAME_BY_KEY；过肩判等单谓词 isOverShoulderKey（translation-agent 六处判等
 * 全部改谓词）；shot-critic 宏级过肩集合与 SHOT_MACRO_SHOT 过肩值集同集（E 组反查钉）。
 * 病灶：第85轮单一动态焦段让 `shot=ots` 的构图由两人间距隐式决定（间距 8 ⇒ fov 触 18°
 * 下限 ⇒ 全身远景），用户无法预测拿到胸上还是全身——用户裁决拆两档命名（第86轮工单 §1）。
 *
 * sideEffect: none。纯 Node 离线。D 组零回归用改前备份复制为临时 .mjs 导入（用完即删，
 * .备份 扩展名 Node 无法 import——第79/85轮同坑）。
 */
import { readFileSync, writeFileSync, unlinkSync, existsSync, copyFileSync } from 'node:fs';
import { resolveShotPose, resolveShotKey, resolveOverShoulderFov, resolveFovFromFrameHeight,
  OTS_FRAME_HEIGHT, OTS_TIGHT_FRAME_HEIGHT, OTS_FRAME_BY_KEY, isOverShoulderKey,
  SHOT_DISTANCE, SHOT_HEIGHT_OFFSET, SHOT_LOOK_HEIGHT, DEFAULT_FOV, V4_BODY } from '../js/cinematic-grammar.js?v=202612292140';
import { SHOT_MACRO_SHOT, resolveShotSubject } from '../js/translation-agent.js?v=202612292140';
import { SHOT_LEXICON, SHOT_SIZE_RANK } from '../js/shot-lexicon.js?v=202612292140';
import { OTS_MACRO_SHOTS } from '../js/shot-critic.js?v=202612292140';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
function ok(cond, label, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${label}${detail ? `（${detail}）` : ''}`); }
  else { fail++; console.log(`  ✗ ${label}${detail ? ` —— ${detail}` : ''}`); }
}
console.log('=== A 过肩三键几何 ===');
{
  const S = { x: 1.25, y: 0, z: 0 }, O = { x: -1.25, y: 0, z: 0 }; // gap=2.5
  const pc = resolveShotPose('OTS_CLOSE', S, O);
  ok(pc.shotType === 'OTS_CLOSE' && Number.isFinite(pc.fov) && pc.fov > 18 && pc.fov < 75,
    'A1 OTS_CLOSE gap=2.5 焦段在域中段（不触 18° 下限）', `fov=${pc.fov && pc.fov.toFixed(2)}`);
  // 画面竖直覆盖（相机到主体直线）≈ 框高目标，且 < 身高 ⇒ 胸上截断
  const dC = Math.hypot(pc.pos[0] - S.x, pc.pos[2] - S.z);
  const frameC = 2 * dC * Math.tan((pc.fov / 2) * Math.PI / 180);
  ok(frameC < V4_BODY.HEIGHT, 'A2 近景档画面覆盖 < 身高（胸上构图，真正反打）',
    `覆盖=${frameC.toFixed(2)} < 身高=${V4_BODY.HEIGHT}`);
  ok(Math.abs(frameC - OTS_TIGHT_FRAME_HEIGHT) < 0.2,
    'A3 近景档覆盖 ≈ OTS_TIGHT_FRAME_HEIGHT', `目标=${OTS_TIGHT_FRAME_HEIGHT} 实测=${frameC.toFixed(2)}`);
  const pw = resolveShotPose('OTS_WIDE', S, O);
  const po = resolveShotPose('OVER_SHOULDER', S, O);
  // 机位与焦段逐位（同求解器）；lookAt.y 按语义分档：全景看全身站位（LOOK_MID）、
  // 过肩看脸（LOOK_EYE）——这是登记过的语义差异，不是两份实现
  ok(JSON.stringify([pw.pos, pw.fov]) === JSON.stringify([po.pos, po.fov]),
    'A4 OTS_WIDE 与 OVER_SHOULDER 机位与焦段逐位（同数学路径参数化）');
  ok(Math.abs(pw.lookAt[1] - po.lookAt[1] - (SHOT_LOOK_HEIGHT.OTS_WIDE - SHOT_LOOK_HEIGHT.OVER_SHOULDER)) < 1e-9,
    'A4b 全景注视高度差 = LOOK_MID − LOOK_EYE（看全身站位 vs 看脸）',
    `${pw.lookAt[1].toFixed(2)} vs ${po.lookAt[1].toFixed(2)}`);
  const frameW = 2 * Math.hypot(pw.pos[0] - S.x, pw.pos[2] - S.z)
    * Math.tan((pw.fov / 2) * Math.PI / 180);
  ok(frameW > V4_BODY.HEIGHT, 'A5 全景档画面覆盖 > 身高（全身可见）',
    `覆盖=${frameW.toFixed(2)} > 身高=${V4_BODY.HEIGHT}`);
  // 距离越远近景档越快触钳——登记几何依据（第87轮走位的根据）
  const S8 = { x: 4, y: 0, z: 0 }, O8 = { x: -4, y: 0, z: 0 }; // gap=8
  const p8 = resolveShotPose('OTS_CLOSE', S8, O8);
  ok(p8.fov === 18, 'A6 gap=8 时近景档触 18° 下限（走位机制的几何依据）', `fov=${p8.fov}`);
}
console.log('=== B 接线（键与表） ===');
{
  for (const [k, v] of [['OTS_CLOSE', 'ots_close'], ['OTS_WIDE', 'ots_wide']]) {
    ok(SHOT_MACRO_SHOT[k] === v, `B1 SHOT_MACRO_SHOT.${k} = '${v}'`);
    ok(SHOT_DISTANCE[k] > 0, `B2 SHOT_DISTANCE.${k} 登记`, String(SHOT_DISTANCE[k]));
    ok(SHOT_HEIGHT_OFFSET[k] != null, `B3 SHOT_HEIGHT_OFFSET.${k} 登记`, String(SHOT_HEIGHT_OFFSET[k]));
    ok(SHOT_LOOK_HEIGHT[k] != null, `B4 SHOT_LOOK_HEIGHT.${k} 登记`);
    ok(SHOT_SIZE_RANK[k] != null, `B5 SHOT_SIZE_RANK.${k} 登记`, String(SHOT_SIZE_RANK[k]));
    ok(SHOT_LEXICON[k] && SHOT_LEXICON[k].cn, `B6 SHOT_LEXICON.${k}.cn`, SHOT_LEXICON[k] && SHOT_LEXICON[k].cn);
    ok(OTS_FRAME_BY_KEY[k] > 0, `B7 OTS_FRAME_BY_KEY.${k}`, String(OTS_FRAME_BY_KEY[k]));
  }
  ok(SHOT_SIZE_RANK.OTS_CLOSE > SHOT_SIZE_RANK.OTS_WIDE,
    'B8 近景档序号大于全景档（「情绪只能推近不能拉远」的序语义一致）');
  const aliases = ['ots_close', 'ots_tight', '过肩近景', '正反打', 'ots_wide', 'ots_full', '过肩全景', '过肩远景'];
  const aliasExpect = {
    ots_close: 'OTS_CLOSE', ots_tight: 'OTS_CLOSE', 过肩近景: 'OTS_CLOSE', 正反打: 'OTS_CLOSE',
    ots_wide: 'OTS_WIDE', ots_full: 'OTS_WIDE', 过肩全景: 'OTS_WIDE', 过肩远景: 'OTS_WIDE',
  };
  const bad = aliases.filter(a => resolveShotKey(a) !== aliasExpect[a]);
  ok(bad.length === 0, 'B9 全部别名归一正确', bad.join(','));
  ok(isOverShoulderKey('OVER_SHOULDER') && isOverShoulderKey('OTS_CLOSE') && isOverShoulderKey('OTS_WIDE')
    && !isOverShoulderKey('MEDIUM') && !isOverShoulderKey(null) && !isOverShoulderKey(undefined),
    'B10 isOverShoulderKey 三键真、他键/null 假');
  ok(resolveShotSubject('OTS_CLOSE', 'A').subject === 'A' && resolveShotSubject('OTS_CLOSE', 'A').over === 'B'
    && resolveShotSubject('OTS_WIDE', 'B').subject === 'B' && resolveShotSubject('OTS_WIDE', 'B').over === 'A'
    && resolveShotSubject('OVER_SHOULDER', null).subject === 'B',
    'B11 resolveShotSubject 对过肩三键返回 subject/over 双键（缺省 B/A 口径不变）');
}
console.log('=== C 负向控制 ===');
{
  ok(resolveOverShoulderFov(5.7) === resolveOverShoulderFov(5.7, OTS_FRAME_HEIGHT),
    'C1 resolveOverShoulderFov 单参调用 ≡ 显式 3.3（旧调用零回归）');
  ok(Math.abs(resolveOverShoulderFov(5.7) - resolveFovFromFrameHeight(3.3, 5.7)) < 1e-9
    || resolveOverShoulderFov(5.7) === 75 || resolveOverShoulderFov(5.7) === 18,
    'C2 单参调用走 3.3 框高反推', `fov=${resolveOverShoulderFov(5.7).toFixed(2)}`);
  ok(resolveOverShoulderFov(NaN) === DEFAULT_FOV && resolveOverShoulderFov(0) === DEFAULT_FOV,
    'C3 非法距离回落 DEFAULT_FOV');
  ok(resolveOverShoulderFov(5.7, NaN) === resolveOverShoulderFov(5.7),
    'C4 非法框高回落 3.3 档');
  ok(resolveOverShoulderFov(12, OTS_TIGHT_FRAME_HEIGHT) === 18,
    'C5 近景档 gap=8（d=12）触下钳 18°——A6 的出口级复钉');
  ok(OTS_FRAME_BY_KEY.OVER_SHOULDER === OTS_FRAME_HEIGHT && OTS_FRAME_BY_KEY.OTS_WIDE === OTS_FRAME_HEIGHT
    && OTS_FRAME_BY_KEY.OTS_CLOSE === OTS_TIGHT_FRAME_HEIGHT,
    'C6 OTS_FRAME_BY_KEY 三键值：3.3/3.3/1.7');
}
console.log('=== E 一致性（宏级过肩集 ≡ 键级过肩族） ===');
{
  const macroOts = Object.entries(SHOT_MACRO_SHOT)
    .filter(([k]) => isOverShoulderKey(k)).map(([, v]) => v).sort();
  ok(JSON.stringify([...OTS_MACRO_SHOTS].sort()) === JSON.stringify(macroOts),
    'E1 shot-critic.OTS_MACRO_SHOTS ≡ SHOT_MACRO_SHOT 过肩族值集',
    `[${macroOts.join(',')}]`);
}
console.log('=== D 零回归（改前备份实跑） ===');
{
  const backup = path.join(ROOT, 'js', 'cinematic-grammar.js.备份-第86轮前');
  const tmp = path.join(ROOT, 'js', '_tmp-baseline-p86.mjs');
  const backupExists = existsSync(backup);
  ok(backupExists, 'D0 改前备份在位（js/cinematic-grammar.js.备份-第86轮前）');
  if (backupExists) {
    copyFileSync(backup, tmp);
    try {
      import(`./_tmp-baseline-p86.mjs`.replace('_tmp-baseline-p86', '_tmp-baseline-p86')).catch(() => {});
      // ESM 动态 import 相对判据文件——用 file:// 绝对路径
    } catch {}
    // 用 file:// 导入（.mjs 临时文件，扫描器不管辖，用完即删）
    const { pathToFileURL } = await import('node:url');
    const oldM = await import(pathToFileURL(tmp).href + '?v=202612151544');
    const cases = [
      ['OVER_SHOULDER', { x: 1.25, y: 0, z: 0 }, { x: -1.25, y: 0, z: 0 }, null, null, null, null, null, null],
      ['OVER_SHOULDER', { x: -1.5, y: 0, z: 0 }, { x: 1.5, y: 0, z: 0 }, null, null, null, 5.7, null, { framex: 0.2, fov: 32.29 }],
      ['OVER_SHOULDER', { x: 2, y: 0, z: 0 }, { x: -2, y: 0, z: 0 }, null, null, null, null, null, null],
      ['OVER_SHOULDER', { x: 1.5, y: 16.2, z: 0 }, { x: -1.5, y: 16.2, z: 3 }, null, 'low', 'head', null, null, null],
    ];
    let same = 0; const diffs = [];
    for (const c of cases) {
      const a = JSON.stringify(oldM.resolveShotPose(...c));
      const b = JSON.stringify(resolveShotPose(...c));
      if (a === b) same++; else diffs.push(c[0] + '@' + JSON.stringify(c[1]));
    }
    ok(diffs.length === 0, `D1 OVER_SHOULDER 位姿逐位 ${same}/4`, diffs.join(' | '));
  }
  if (existsSync(tmp)) unlinkSync(tmp);
}
console.log(`\n结果：${pass} 绿 / ${fail} 红`);
if (fail > 0) process.exit(1);
