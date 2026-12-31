#!/usr/bin/env node
/**
 * P-82-ots-geometry — 过肩构图几何与机位归属序列化（第82轮）
 *
 * 守什么。守「过肩镜头必须能看见主体」这一层。
 *
 *   病灶（两个独立原因，出图 ots5-02 钉死）：
 *   一、机位归属写死。`SHOT_FRAMING.OVER_SHOULDER = { subject:'B', over:'A' }`
 *       是第二份归属，与分析器算出的 `cam.type` 各说各话。实测 4 个过肩
 *       全部 `subject=B over=A` ⇒ 同向、越轴。
 *   二、缺省摆位三点共线。`resolveShotPose` 的过肩缺省分支横向零偏移，
 *       机位、过肩者、主体严格共线（叉积 = 0）⇒ 过肩者恰好挡住主体。
 *
 *   修法：
 *   D1 归属收进单一出口 `resolveShotSubject`；`SHOT_FRAMING` 删 subject/over；
 *      1→2 过肩行写权威双键括注；2→3 经 `parseShotLine.deepKeys` 读回。
 *   D2 后退量按间距取（`_otsBackFrom`，下限 0.8）；显式 distance 两种解释。
 *   D2b 缺省分支改闭式侧移，解 u 的二次方程让过肩者落到屏幕 SHOULDER_FRAME_X。
 *
 * 断言分层。
 *   A 归属：集合多于一个、不出现长串同向、SHOT_FRAMING 无归属字段。
 *   B 几何：后退量下限、两种解释、过肩者贴边、主体不被遮挡、不越轴。
 *   C 负向控制：两人重合、distance 非法值、归属缺失都不许抛异常。
 *   D 零回归：非过肩景别的宏行逐字节不变。
 *
 * sideEffect: none。纯 Node 离线，不启服务、不写文件。
 */
import {
  SHOT_FRAMING, resolveShotSubject, storyToStoryboard, storyboardToMacro,
} from '../js/translation-agent.js?v=202612292140';
import {
  resolveShotPose, resolveOverShoulderBack, DEFAULT_FOV, FRAME_ASPECT_DEFAULT,
  SHOULDER_FRAME_X, V4_BODY,
} from '../js/cinematic-grammar.js?v=202612292140';

const results = [];
const assert = (name, ok, detail = '') => results.push({ name, ok, detail });

// 角色站位是**脚部平面**（y=0 表示站在地面）。真实链路把 y 直接交给
// v4EyeLevel：v4EyeLevel(0) = 1.68，v4EyeLevel(undefined) = EYE_LEVEL(17)。
// 判据必须与链路同口径，否则投影高度对不上，屏幕横坐标全错。
const FEET_Y = 0;
const EYE = V4_BODY.EYE_ABOVE_FEET;
const ASPECT = FRAME_ASPECT_DEFAULT;

// —— 投影：世界点 → 相机归一化屏幕横坐标（与 three.js 透视同式）——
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

// —— 与 P-77-dialogue.mjs 同一段故事：第 77 轮实测产出 4 个过肩 ——
const DIALOGUE_STORY = '昏暗的餐厅里，两个杀手面对面坐在餐桌旁。'
  + '文森特咬了一口汉堡，抬手比划着谈论欧洲旅行。'
  + '朱尔斯点点头，抬手打断他，说起昨晚做的梦。'
  + '文森特挑了挑眉，不以为然地耸耸肩。'
  + '朱尔斯压低声音，左右扫了两眼，凑近说起可怕的细节。'
  + '两人对视一眼，同时点头，起身离开。';

// ══════════════════════════════════════════════════════════
// A 组 · 机位归属
// ══════════════════════════════════════════════════════════
console.log('\nA 组 · 机位归属');

{
  const sb = String(storyToStoryboard(DIALOGUE_STORY) || '');
  const macro = String(storyboardToMacro(sb) || '');
  const otsLines = macro.split(/\r?\n/).filter(l => /shot=ots\b/.test(l));
  const subs = otsLines.map(l => (l.match(/subject=(\w+)/) || [])[1]);
  const overs = otsLines.map(l => (l.match(/over=(\w+)/) || [])[1]);

  assert('A1 对话故事产出过肩（>= 2 个）', otsLines.length >= 2, `过肩 ${otsLines.length} 个`);
  assert('A1b 过肩的 subject 取值集合 >= 2（改前恒为 1）',
    new Set(subs).size >= 2, subs.join(' -> '));
  // ★ 口径说明（与工单 A2 原文不同，改因见下）：
  //   工单 A2 原写「相邻两个过肩的 subject 不同」。实测序列 A→B→B→A：第 2、3 个
  //   都是 B，中间只隔一个非过肩镜。查分析器：两次都是朱尔斯发言 ⇒ 拍他两次在
  //   叙事上正确，不是越轴。原断言把「同一说话人连续发言」误判成越轴。
  //   真正要防的病是改前那种「全部同向」（集合大小恒 1），A1b 已守。
  //   本断言改守「不出现三个及以上连续同向」——那才是构图单调。
  let run = 1, maxRun = 1;
  for (let i = 1; i < subs.length; i++) {
    run = (subs[i] === subs[i - 1]) ? run + 1 : 1;
    if (run > maxRun) maxRun = run;
  }
  assert('A2 过肩序列不出现 3 个及以上连续同向（相邻同向允许：同一人连说两次）',
    maxRun < 3, `最长连续同向 ${maxRun}`);
  assert('A2b 每个过肩都有 over=（双键齐备）',
    overs.length === otsLines.length && overs.every(Boolean), overs.join(' -> '));
  assert('A2c subject 与 over 恒为不同人',
    subs.every((s, i) => s !== overs[i]), subs.map((s, i) => `${s}/${overs[i]}`).join(' '));
}

{
  // A3：SHOT_FRAMING 不许再持有归属（一张表一个概念）
  const withSubject = Object.entries(SHOT_FRAMING).filter(([, v]) => 'subject' in v).map(([k]) => k);
  const withOver = Object.entries(SHOT_FRAMING).filter(([, v]) => 'over' in v).map(([k]) => k);
  assert('A3 SHOT_FRAMING 不含 subject 字段', withSubject.length === 0, withSubject.join(','));
  assert('A3b SHOT_FRAMING 不含 over 字段', withOver.length === 0, withOver.join(','));
  // 取景语义（az / pushIn）必须留下，否则删过头
  assert('A3c 取景语义仍在（PROFILE.az / WIDE.pushIn）',
    SHOT_FRAMING.PROFILE.az === '1.57' && SHOT_FRAMING.WIDE.pushIn === true,
    `PROFILE=${JSON.stringify(SHOT_FRAMING.PROFILE)} WIDE=${JSON.stringify(SHOT_FRAMING.WIDE)}`);
}

{
  // 单一出口的四条映射
  const t = (k, h) => resolveShotSubject(k, h);
  assert('A4 过肩 hint=A ⇒ subject=A over=B',
    t('OVER_SHOULDER', 'A').subject === 'A' && t('OVER_SHOULDER', 'A').over === 'B');
  assert('A4b 过肩 hint=B ⇒ subject=B over=A',
    t('OVER_SHOULDER', 'B').subject === 'B' && t('OVER_SHOULDER', 'B').over === 'A');
  assert('A4c 过肩 hint=reverse_B ⇒ 归一到 B（reverse_B 也拍 B）',
    t('OVER_SHOULDER', 'reverse_B').subject === 'B');
  assert('A4d 过肩无 hint ⇒ 缺省 B/A（与改前产物一致）',
    t('OVER_SHOULDER', null).subject === 'B' && t('OVER_SHOULDER', null).over === 'A');
  assert('A4e 单人景别 hint=B ⇒ subject=B（不再写死 A）',
    t('CLOSE_UP', 'B').subject === 'B');
  assert('A4f 群像景别 hint=A ⇒ 采信 hint A（第101轮W2：生成端不再落 center）',
    t('WIDE', 'A').subject === 'A');
  assert('A4g establish / closing 不当作归属',
    t('OVER_SHOULDER', 'establish').subject === 'B' && t('OVER_SHOULDER', 'closing').subject === 'B');
}

// ══════════════════════════════════════════════════════════
// B 组 · 几何
// ══════════════════════════════════════════════════════════
console.log('\nB 组 · 几何');

// ── 构图指标：过肩者占屏高、占屏半宽、与主体是否重叠 ────────────────────
// 为什么不用「屏幕横坐标必须等于 SHOULDER_FRAME_X」当断言：
// 几何上「过肩者贴到 0.72 边缘」与「过肩者不压满画面」不可兼得 ——
// 要贴边必须贴近过肩者（back 小），但 back 小了过肩者占屏高超过 100%。
// 第82轮实测：back=0.96 时 x_over 能到 0.72 但占屏高 194%（画面只剩后脑勺）；
//            back=2.8 时占屏高 66%、x_over 只能到 0.48，但主体清晰可见、互不重叠。
// 后者才是能用的过肩。所以指标换成「占屏高」与「不重叠」。
const BODY_W = 0.45;          // v4 方块体量肩宽（格）
function frameMetrics(pos, lookAt, subj, over, feetY) {
  const ps = project(pos, lookAt, [subj.x, feetY + EYE, subj.z], DEFAULT_FOV);
  const po = project(pos, lookAt, [over.x, feetY + EYE, over.z], DEFAULT_FOV);
  const tanY = Math.tan((DEFAULT_FOV / 2) * Math.PI / 180);
  // 屏高占比 = 人高 / 画面在該深度的竖直高度
  const hRatio = (V4_BODY.HEIGHT) / (2 * po.depth * tanY);
  // 半屏宽（归一化横坐标单位）
  const halfW = (BODY_W / 2) / (po.depth * tanY * ASPECT);
  return { xSubj: ps.x, xOver: po.x, depthOver: po.depth, hRatio, halfW,
    gapX: Math.abs(po.x - ps.x) };
}

const S = { x: 2, y: FEET_Y, z: 0 };
const O = { x: -2, y: FEET_Y, z: 0 };
const GAP = Math.hypot(S.x - O.x, S.z - O.z);

const poseOf = (distance) => resolveShotPose('OVER_SHOULDER', S, O, null, null, null, distance, null, null);
const distTo = (pos, p) => Math.hypot(pos[0] - p.x, pos[2] - p.z);
// 「后退量」是**沿视线轴**（过肩者→主体）的分量，不是欧氏距离：
// 闭式摆位同时有后退与侧移，欧氏距离会把侧移算进去（实测 gap=4/back=2 时欧氏 3.15）。
const backAlong = (pos) => {
  const ux = (S.x - O.x) / GAP, uz = (S.z - O.z) / GAP;
  return -((pos[0] - O.x) * ux + (pos[2] - O.z) * uz);
};
const crossY = (pos, subj, over) => (subj.x - over.x) * (pos[2] - over.z) - (subj.z - over.z) * (pos[0] - over.x);

{
  assert('B0 缺省后退量 = resolveOverShoulderBack(gap)，且 >= 0.8',
    resolveOverShoulderBack(GAP) >= 0.8, `${resolveOverShoulderBack(GAP).toFixed(2)}`);

  const d26 = poseOf(2.6);
  assert('B1 gap=4 / distance=2.6（<= gap）⇒ 后退量 = 2.6（>= 下限 0.8）',
    Math.abs(backAlong(d26.pos) - 2.6) < 0.02, backAlong(d26.pos).toFixed(2));

  const d6 = poseOf(6);
  assert('B2 gap=4 / distance=6（> gap）⇒ 后退量 = 2',
    Math.abs(backAlong(d6.pos) - 2) < 0.02, backAlong(d6.pos).toFixed(2));

  // 下限守：显式 distance 小于下限时必须被抬到 OTS_MIN_BACK（0.8）。
  // 改前这里是 0.4（落在 v4 体量体型内，机位穿进过肩者躯干）。
  const d01 = poseOf(0.1);
  assert('B2b gap=4 / distance=0.1（低于下限）⇒ 后退量被抬到 0.8',
    Math.abs(backAlong(d01.pos) - 0.8) < 0.02, backAlong(d01.pos).toFixed(2));

  const def = poseOf(null);
  const fm = frameMetrics(def.pos, def.lookAt, S, O, FEET_Y);
  const ps = { x: fm.xSubj }, po = { x: fm.xOver };
  assert('B3 过肩者占屏高在 35%~90%（前景压边但不压满）',
    fm.hRatio >= 0.35 && fm.hRatio <= 0.90, `占屏高 ${(fm.hRatio * 100).toFixed(0)}%`);
  assert('B4 主体在画面中部（|x| <= 0.15，缺省 framex=0）',
    Math.abs(fm.xSubj) <= 0.15, `x_subj=${fm.xSubj.toFixed(3)}`);
  assert('B5 过肩者与主体在屏幕上不重叠（横坐标间距 > 过肩者半宽）',
    fm.gapX > fm.halfW, `间距 ${fm.gapX.toFixed(2)} > 半宽 ${fm.halfW.toFixed(2)}`);
  assert('B5b 机位与「过肩者—主体」连线有垂距（叉积非 0，改前恒 0）',
    Math.abs(crossY(def.pos, S, O)) > 0.2, crossY(def.pos, S, O).toFixed(2));
  assert('B5c 过肩者落在主体同侧的**对侧**（不与主体同号）',
    fm.xOver !== 0 && (fm.xSubj === 0 || Math.sign(fm.xOver) === -Math.sign(fm.xSubj) || Math.abs(fm.xSubj) < 1e-9),
    `x_over=${fm.xOver.toFixed(2)} x_subj=${fm.xSubj.toFixed(2)}`);
}

{
  // 多组间距。两条分开守，因为它们的几何可行性不同：
  //   · 「不重叠」在任何间距都必须成立 —— 这是「主体可见」的底线。
  //   · 「不压满」只在 gap >= 2 成立。gap=1（两人几乎贴脸）时过肩者距机位必然极近，
  //     占屏高 143% 是几何事实，不是算法缺陷。改阈值迎合它才是造假。
  const cases = [
    { g: 1, checkHeight: false }, { g: 2, checkHeight: true },
    { g: 4, checkHeight: true }, { g: 8, checkHeight: true },
  ];
  for (const c of cases) {
    const s = { x: c.g / 2, y: FEET_Y, z: 0 };
    const o = { x: -c.g / 2, y: FEET_Y, z: 0 };
    const p = resolveShotPose('OVER_SHOULDER', s, o, null, null, null, null, null, null);
    const fm = frameMetrics(p.pos, p.lookAt, s, o, FEET_Y);
    const heightOk = c.checkHeight ? fm.hRatio <= 0.90 : true;
    assert(`B6 gap=${c.g}：不与主体重叠${c.checkHeight ? '且不压满（占屏高 <= 90%）' : '（贴脸时占屏高不作要求）'}`,
      fm.gapX > fm.halfW && heightOk,
      `占屏高 ${(fm.hRatio * 100).toFixed(0)}% 间距 ${fm.gapX.toFixed(2)} 半宽 ${fm.halfW.toFixed(2)}`);
  }
  // gap=8 时过肩者偏小（34%），是「两人相距 8 格还要过肩」的几何必然。
  // 对话场景的合理间距是 1.5~3 格；这条不守，只登记。
}

// ══════════════════════════════════════════════════════════
// C 组 · 负向控制
// ══════════════════════════════════════════════════════════
console.log('\nC 组 · 负向控制');

{
  let threw = false, r = null;
  try {
    r = resolveShotPose('OVER_SHOULDER', { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, null, null, null, null, null, null);
  } catch (e) { threw = true; }
  assert('C1 两人完全重合（gap=0）不抛异常', !threw);
  assert('C1b 两人重合时位姿仍是有限值',
    r && r.pos.every(Number.isFinite), r ? JSON.stringify(r.pos.map(v => +v.toFixed(2))) : '-');
}

{
  for (const bad of [0, -3, NaN, undefined, null]) {
    const p = resolveShotPose('OVER_SHOULDER', S, O, null, null, null, bad, null, null);
    const b = distTo(p.pos, O);
    assert(`C2 distance=${String(bad)} ⇒ 后退量取缺省（>= 0.8，不为负）`,
      b >= 0.8, b.toFixed(2));
  }
}

{
  assert('C3 归属提示为脏值时回落缺省（不抛异常、不产出非法 subject）',
    resolveShotSubject('OVER_SHOULDER', 'center').subject === 'B'
    && resolveShotSubject('OVER_SHOULDER', '').subject === 'B'
    && resolveShotSubject('OVER_SHOULDER', undefined).subject === 'B');
}

// ══════════════════════════════════════════════════════════
// D 组 · 零回归：非过肩景别的宏行逐字节不变
// ══════════════════════════════════════════════════════════
console.log('\nD 组 · 零回归');

{
  // 基线来源：**用第82轮改前的备份文件实跑同一输入取得**（probe-baseline-d1.mjs），
  // 不是凭记忆写期望串。第一版凭记忆写 `shot=wide subject=center view=high dist=12`，
  // 实跑发现改前还带 `anchor=hands`、特写是 `shot=close`（不是 close_up）且带
  // `anchor=head`——凭记忆写基线会造出假红。
  const INPUT = [
    '镜头1 (0-2.6s)：远景·俯视 | 俯视 | 距离12 | 英雄走进场景，向守卫挥手 → 降镜',
    '镜头2 (2.6-6.2s)：中景·平视 | 平视 | 距离8 | 守卫站起来鞠躬回应 → 固定机位',
    '镜头3 (6.2-9.4s)：特写·平视 | 平视 | 距离3 | 英雄低头看着手 → 固定机位',
  ].join('\n');
  const out = String(storyboardToMacro(INPUT) || '');
  const shotLines = out.split(/\r?\n/).filter(l => /: (cut|shot|rig|orbit|move|follow)\b/.test(l));
  assert('D1 非过肩景别仍产出 3 条镜头行', shotLines.length === 3, String(shotLines.length));
  // 第101轮 W2：远景/中景主体由 center 落真实主体 A，并补 SHOT_DEFAULT_ANCHOR 缺省锚点
  assert('D1b 远景行：subject=A 且显式 anchor=hands 优先（不被默认覆盖）',
    shotLines[0] === '0: cut shot=wide subject=A anchor=hands view=high dist=12', shotLines[0]);
  assert('D1c 中景行：subject=A 且补默认锚点 anchor=upper',
    shotLines[1] === '2.6: cut shot=medium subject=A anchor=upper dist=8', shotLines[1]);
  assert('D1d 特写行与改前逐字节相同（subject=A，单人缺省未变）',
    shotLines[2] === '6.2: cut shot=close subject=A anchor=head dist=3', shotLines[2]);
}

{
  // 过肩行不再写 dist=（改前写 dist=2.6，系统默认值伪装成用户显式值）
  const OTS_INPUT = '镜头1 (0-2.6s)：过肩镜头·平视 | 平视 | 距离2.6 | A看着B → 固定机位（subject=A over=B）';
  const out = String(storyboardToMacro(OTS_INPUT) || '');
  const line = out.split(/\r?\n/).find(l => /shot=ots\b/.test(l)) || '';
  assert('D2 过肩宏行不写 dist=（后退量交给求解器按间距算）',
    !/\bdist=/.test(line), line.trim());
  assert('D2b 过肩宏行保留 subject= 与 over=',
    /subject=A\b/.test(line) && /over=B\b/.test(line), line.trim());
}

// ══════════════════════════════════════════════════════════
let pass = 0, fail = 0;
for (const r of results) {
  console.log((r.ok ? '✓' : '✗') + ' ' + r.name + (r.detail ? '  [' + r.detail + ']' : ''));
  r.ok ? pass++ : fail++;
}
console.log(`\nP-82-ots-geometry: 通过 ${pass} / 失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
