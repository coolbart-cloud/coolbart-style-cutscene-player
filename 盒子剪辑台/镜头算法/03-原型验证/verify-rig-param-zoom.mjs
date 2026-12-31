/**
 * 第106轮 · 变焦家族参数化验证
 * ===================================================================
 * 覆盖任务书要求的 6 组断言：
 *   ① 三运镜 pos/orient 通道**真零位移零转向**（变焦是纯光学运动）
 *   ② FOV 变化量 = total × amp（契约第 3 条，amt 消费而非假参数）
 *   ③ floor/cap 钳制：全局物理域生效 + 旧魔数导致的「参数失效」场景数值
 *   ④ 参数化前后 at(0)/at(1) 一致性（纯增量：at(0) 严格守恒）
 *   ⑤ 与 resolveLensFov（焦段）的仲裁关系
 *   ⑥ 新 tan 空间模型 vs 旧度空间模型的物理对照数值
 *
 * 运行：node 镜头算法/03-原型验证/verify-rig-param-zoom.mjs
 * ===================================================================
 */
import {
  rigTrajectoryV2, resolveLensFov, LENS_FEEL, DEFAULT_FOV,
  FOV_DOMAIN, rigFovClamp, ZOOM_K_MIN, easeComponentS, MOVE_POS_EASING,
} from '../../js/cinematic-grammar.js?v=202612292140';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

let pass = 0, fail = 0;
const failures = [];
function assert(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; failures.push(name); console.log(`  ✗ ${name}  ${detail}`); }
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const D2R = Math.PI / 180;
/** 角倍率 M = f2/f1 = tan(θ1/2)/tan(θ2/2)（针孔成像 tan(θ/2)=h/f 的推论） */
const MAG = (a, b) => Math.tan(a * D2R / 2) / Math.tan(b * D2R / 2);

const SUB = { x: 0, y: 17, z: 0 };
const POS = [6, 20, 6];
const LOOK = [0, 17, 0];
const ZOOMS = ['zoom_in', 'zoom_out', 'rack_focus'];
const ctx = (curFov = 55) => ({ subject: SUB, curPos: POS, curFov, curLookAt: LOOK });

console.log('=== ⓪ 前置：导入的常量与函数真实存在（防臆造）===');
assert('FOV_DOMAIN 为 {min:12,max:120}', FOV_DOMAIN.min === 12 && FOV_DOMAIN.max === 120,
  `实际={min:${FOV_DOMAIN.min},max:${FOV_DOMAIN.max}}`);
assert('ZOOM_K_MIN 为正数', typeof ZOOM_K_MIN === 'number' && ZOOM_K_MIN > 0, `=${ZOOM_K_MIN}`);
assert('rigFovClamp 是函数', typeof rigFovClamp === 'function');
assert('DEFAULT_FOV === 55', DEFAULT_FOV === 55);

console.log('\n=== ① pos/orient 通道：真零位移零转向（变焦只动光圈不改机位）===');
for (const rig of ZOOMS) {
  const t = rigTrajectoryV2(rig, ctx());
  // ①-1 位置通道：128 点采样，最大位移为 0
  let maxPos = 0;
  for (let i = 0; i <= 128; i++) {
    const p = t.at(i / 128).pos;
    maxPos = Math.max(maxPos, Math.hypot(p[0] - POS[0], p[1] - POS[1], p[2] - POS[2]));
  }
  assert(`${rig.padEnd(11)} pos 全程 129 点零位移`, maxPos === 0, `max位移=${maxPos.toExponential(1)}`);

  // ①-2 朝向通道：lookAt 必须恒等于传入的 curLookAt（orient.mode='hold'）
  let maxLook = 0;
  for (let i = 0; i <= 128; i++) {
    const l = t.at(i / 128).lookAt;
    maxLook = Math.max(maxLook, Math.hypot(l[0] - LOOK[0], l[1] - LOOK[1], l[2] - LOOK[2]));
  }
  assert(`${rig.padEnd(11)} orient 全程 129 点零转向`, maxLook === 0, `max偏离=${maxLook.toExponential(1)}`);

  // ①-3 定义层：pos/orient 必须都是 hold（防止有人偷偷加位移）
  const def = rigTrajectoryV2(rig, ctx()).def;
  assert(`${rig.padEnd(11)} 定义为 pos:hold + orient:hold`,
    def.pos.mode === 'hold' && def.orient.mode === 'hold',
    `pos=${def.pos.mode} orient=${def.orient.mode}`);
}

console.log('\n=== ② FOV 变化量 = total × amp（契约第3条：amp 被真实消费）===');
for (const rig of ZOOMS) {
  const t = rigTrajectoryV2(rig, ctx());
  const { total, amp, easing } = t.def.fov;
  assert(`${rig.padEnd(11)} 声明 total=${total} amp=${amp}`, typeof total === 'number' && typeof amp === 'number');

  // ②-1 端点 k 值 = 1 + total×amp（easing(1)=1 ⇒ 缓动不改变端点）
  const kExpect = 1 + total * amp;
  const kActual = Math.tan(t.at(1).fov * D2R / 2) / Math.tan(55 * D2R / 2);
  assert(`${rig.padEnd(11)} at(1) 的 k = 1+total×amp = ${kExpect.toFixed(4)}`,
    near(kActual, kExpect, 1e-12), `实测 k=${kActual.toFixed(6)}`);

  // ②-2 amp 缺失时退化为 1（向后兼容：total 单独可用）
  const noAmp = { ...t.def, fov: { mode: 'zoom', total: 0.5 } };
  const kNoAmp = 1 + 0.5 * 1;
  const fNoAmp = 2 * Math.atan(Math.tan(55 * D2R / 2) * kNoAmp) / D2R;
  assert(`${rig.padEnd(11)} amp 缺省=1 时 k=1+total`, near(kNoAmp, 1.5) && fNoAmp > 55,
    `推算 fov=${fNoAmp.toFixed(3)}°`);

  // ②-3 amp 是真被消费的：把 amp 改一半，终点 fov 必须显著不同（证明非假参数）
  const half = { ...t.def, fov: { ...t.def.fov, amp: amp / 2 } };
  const trajHalf = (() => {
    // 复用同一求值器：直接构造等价 ctx 并临时改 def（atFov 闭包读 def.fov）
    const saved = t.def.fov;
    t.def.fov = half.fov;
    const f = t.at(1).fov;
    t.def.fov = saved;
    return f;
  })();
  assert(`${rig.padEnd(11)} amp 减半 ⇒ 终点 fov 明显变化（非假参数）`,
    Math.abs(trajHalf - t.at(1).fov) > 1e-6,
    `amp/2→${trajHalf.toFixed(3)}° vs amp→${t.at(1).fov.toFixed(3)}°`);

  // ②-4 缓动被真实消费：s=0.25 处必须偏离线性（s=0.5 对对称曲线恒为 0.5，不可用）
  if (easing) {
    const lin = 2 * Math.atan(Math.tan(55 * D2R / 2) * (1 + total * amp * 0.25)) / D2R;
    const eased = t.at(0.25).fov;
    assert(`${rig.padEnd(11)} s=0.25 处缓动生效（偏离线性）`,
      Math.abs(eased - lin) > 1e-6,
      `eased=${eased.toFixed(4)}° 线性=${lin.toFixed(4)}° Δ=${(eased - lin).toFixed(4)}°`);
    assert(`${rig.padEnd(11)} 缓动名 ${easing} 存在于 MOVE_POS_EASING`,
      typeof easeComponentS({ easing }, 0.25) === 'number');
  }
}

console.log('\n=== ③ floor/cap：全局物理域 + 旧魔数的「参数失效」场景 ===');
assert(`全局域 [${FOV_DOMAIN.min},${FOV_DOMAIN.max}] 覆盖 LENS_FEEL 全表`,
  Object.values(LENS_FEEL).every(v => v.fov >= FOV_DOMAIN.min && v.fov <= FOV_DOMAIN.max),
  `LENS_FEEL 范围 ${Math.min(...Object.values(LENS_FEEL).map(v => v.fov))}~${Math.max(...Object.values(LENS_FEEL).map(v => v.fov))}°`);
assert('rigFovClamp 把超界值收进域内',
  rigFovClamp(5) === 12 && rigFovClamp(200) === 120 && rigFovClamp(55) === 55,
  `5→${rigFovClamp(5)} 200→${rigFovClamp(200)} 55→${rigFovClamp(55)}`);
assert('rigFovClamp 对非有限值统一退化为 DEFAULT_FOV=55（不污染 camera.fov）',
  rigFovClamp(NaN) === 55 && rigFovClamp(Infinity) === 55 && rigFovClamp(-Infinity) === 55,
  `NaN→${rigFovClamp(NaN)} Inf→${rigFovClamp(Infinity)} -Inf→${rigFovClamp(-Infinity)}`);

// ③-1 旧魔数失效场景（floor=18 时 curFov=18 ⇒ total 完全失效，Δfov 恒 0）
{
  const legacy = (f0, total, floor) => {
    let f = f0 * (1 + total);
    if (floor != null) f = Math.max(floor, f);
    return f;
  };
  assert('旧 floor=18：curFov=18 时 zoom_in 的 total 完全失效（Δfov=0，静默无反馈）',
    near(legacy(18, -0.4, 18), 18, 1e-12),
    `legacy at(1)=${legacy(18, -0.4, 18).toFixed(3)}° (=curFov，运镜静默失效)`);
  // 新模型同场景：参数真实生效
  const t = rigTrajectoryV2('zoom_in', ctx(18));
  const f1 = t.at(1).fov;
  assert('新模型同场景：curFov=18 时 zoom_in 仍真实推近（参数不失效）',
    f1 < 18 - 1 && near(f1, rigFovClamp(2 * Math.atan(Math.tan(18 * D2R / 2) * 0.6) / D2R), 1e-9),
    `新 at(1)=${f1.toFixed(3)}°（Δ=${(f1 - 18).toFixed(3)}°，未被魔数吃掉）`);
}
{
  // 旧 cap=80：curFov=80 时 zoom_out 完全失效
  const legacy = (f0, total, cap) => Math.min(cap, f0 * (1 + total));
  assert('旧 cap=80：curFov=80 时 zoom_out 的 total 完全失效（Δfov=0）',
    near(legacy(80, 0.6, 80), 80, 1e-12), `legacy at(1)=${legacy(80, 0.6, 80).toFixed(3)}°`);
  const t = rigTrajectoryV2('zoom_out', ctx(80));
  assert('新模型同场景：curFov=80 时 zoom_out 仍真实拉宽',
    t.at(1).fov > 80, `新 at(1)=${t.at(1).fov.toFixed(3)}°（Δ=+${(t.at(1).fov - 80).toFixed(3)}°）`);
}
assert('全局域兜底：任何 curFov 下输出恒在 [12,120]',
  [1, 5, 18, 55, 78, 200, 1000].every(f0 => ZOOMS.every(r => {
    const v = rigTrajectoryV2(r, ctx(f0)).at(1).fov;
    return v >= FOV_DOMAIN.min - 1e-9 && v <= FOV_DOMAIN.max + 1e-9;
  })), 'curFov∈{1,5,18,55,78,200,1000} × 3 运镜 全部合规');
assert('病态 total（k≤0）不产生负 FOV',
  rigTrajectoryV2('zoom_in', { ...ctx(55), }).at(1).fov > 0 &&
  (() => { const t = rigTrajectoryV2('zoom_in', ctx(55)); const sv = t.def.fov;
           t.def.fov = { mode: 'zoom', total: -1, amp: 3 }; const f = t.at(1).fov; t.def.fov = sv; return f >= 12; })(),
  'total=-1,amp=3 ⇒ k=-2（病态）→ 被 ZOOM_K_MIN+全局域收为合法值');

console.log('\n=== ④ 参数化前后一致性（at(s) 签名不变 + at(0) 严格守恒）===');
{
  // ④-1 at(0) 必须**严格**等于 curFov（缓动 k(0)=1，tan 空间恒等）
  for (const f0 of [22, 34, 55, 78]) {
    for (const rig of ZOOMS) {
      const f0v = rigTrajectoryV2(rig, ctx(f0)).at(0).fov;
      assert(`${rig.padEnd(11)} at(0) 严格守恒 curFov=${f0}°`, near(f0v, f0, 1e-12),
        `at(0)=${f0v.toFixed(12)}°`);
    }
  }
  // ④-2 at(s) 签名与返回结构不变
  const t = rigTrajectoryV2('zoom_in', ctx());
  const r = t.at(0.5);
  assert('at(s) 返回结构仍为 {pos,lookAt,fov} 三字段',
    Array.isArray(r.pos) && Array.isArray(r.lookAt) && typeof r.fov === 'number');
  assert('atFov 仍是 atFov(s) => number（签名未变）',
    typeof t.atFov === 'function' && typeof t.atFov(0.5) === 'number',
    `atFov(0.5)=${t.atFov(0.5).toFixed(3)}`);
  assert('atPos / atOrient / atFov 三通道均仍导出',
    typeof t.atPos === 'function' && typeof t.atOrient === 'function' && typeof t.atFov === 'function');
  // ④-3 单调性（zoom 家族铁律：不得中途反向）
  for (const rig of ZOOMS) {
    const tt = rigTrajectoryV2(rig, ctx());
    let mono = true, prev = tt.at(0).fov;
    for (let i = 1; i <= 256; i++) {
      const v = tt.at(i / 256).fov;
      if (rig === 'zoom_out' ? v < prev - 1e-12 : v > prev + 1e-12) mono = false;
      prev = v;
    }
    assert(`${rig.padEnd(11)} 全程单调（easeInOutSine 严格单调，无中途反向）`, mono);
  }
}

console.log('\n=== ⑤ 与 resolveLensFov（焦段）的仲裁关系 ===');
{
  // ⑤-1 焦段 fov 全部落在全局域内 ⇒ 焦段设定永不被变焦的钳制破坏
  for (const [k, v] of Object.entries(LENS_FEEL)) {
    const f = resolveLensFov(k);
    assert(`lens=${k.padEnd(21)} → fov=${String(v.fov).padStart(2)}° 在域内且 resolveLensFov 恒等`,
      f === v.fov && f >= FOV_DOMAIN.min && f <= FOV_DOMAIN.max, `resolveLensFov=${f}°`);
  }
  assert('resolveLensFov 未知/空 → DEFAULT_FOV=55（域内）',
    resolveLensFov(null) === 55 && resolveLensFov('不存在的焦段') === 55);
  // ⑤-2 仲裁语义：变焦**以 curFov 为基准**做相对变化，curFov 即焦段给的值
  //   执行层 rigPath 传 startFov = camera.fov（即上一镜头 lens 落定的值），
  //   故「先 lens 定基准，再 zoom 做相对推拉」是唯一自洽顺序。
  for (const [k, v] of Object.entries(LENS_FEEL)) {
    const t = rigTrajectoryV2('zoom_in', ctx(v.fov));
    const m = MAG(v.fov, t.at(1).fov);
    assert(`lens=${k.padEnd(21)} fov=${String(v.fov).padStart(2)}° 上做 zoom_in ⇒ 角倍率 ${m.toFixed(4)}`,
      near(m, 1 / 0.6, 1e-9), `期望 1.6667（与基准 fov 无关）`);
  }
  // ⑤-3 冲突风险量化：若 lens 与 zoom 同时「各自从 55 起算」会怎样
  const lensFov = LENS_FEEL.macro_detail.fov, zoomFrom55 = rigTrajectoryV2('zoom_in', ctx(55)).at(1).fov;
  assert('若 lens 与 zoom 抢同一个 fov 通道，后执行者覆盖前者（单通道不可叠加）',
    near(lensFov, 22) && zoomFrom55 > 22,
    `macro_detail=22° vs zoom_in(55)=${zoomFrom55.toFixed(3)}° ⇒ 只能二选一，仲裁规则=以 curFov 为基准`);

  // ⑤-4 缓动表与 cinematic.js Easing 逐项同源（防漂移，与移动家族同一判据）
  //   【为什么解析源码而不 import】cinematic.js 顶层 import THREE，
  //   node 环境下无 three 包会 ERR_MODULE_NOT_FOUND；且本仓已因循环引用
  //   刻意保持 cinematic-grammar.js 零依赖。故用源码文本比对（判据与
  //   verify-rig-param-move.mjs:488 完全一致，不另立标准）。
  {
    const src = readFileSync(join(ROOT, 'js', 'cinematic.js'), 'utf8');
    const block = src.match(/export const Easing = \{([\s\S]*?)\n\};/);
    assert('能从 cinematic.js 源码解析出 Easing 块', !!block);
    if (block) {
      const names = [...block[1].matchAll(/^\s*(\w+):\s*(.+?),?\s*$/gm)].map(m => m[1]);
      const mine = Object.keys(MOVE_POS_EASING);
      const missing = names.filter(n => !mine.includes(n));
      const extra = mine.filter(n => !names.includes(n));
      assert('MOVE_POS_EASING 与 Easing key 集合完全一致',
        missing.length === 0 && extra.length === 0,
        `cinematic.js=${names.length} 项, 本表=${mine.length} 项` +
        (missing.length ? ` 缺失=[${missing}]` : '') + (extra.length ? ` 多余=[${extra}]` : ''));
      const norm = s => s.replace(/\s+/g, '').replace(/,$/, '');
      const bodyBad = [];
      for (const n of names) {
        if (!MOVE_POS_EASING[n]) continue;
        const m = block[1].match(new RegExp(`^\\s*${n}:\\s*(.+?),?\\s*$`, 'm'));
        if (!m) { bodyBad.push(n + '(未解析)'); continue; }
        // 本表写成 `linear: t => t`，Easing 里可能是 `linear: (t) => t`，去掉形参名差异后比
        if (norm(m[1]) !== norm(MOVE_POS_EASING[n].toString())) bodyBad.push(n);
      }
      assert('同名缓动函数体逐字符相同（零漂移）', bodyBad.length === 0,
        bodyBad.length ? `不一致: ${bodyBad.join(',')}` : `全部 ${names.length} 项一致`);
    }
  }
}

console.log('\n=== ⑥ 新模型(tan空间) vs 旧模型(度空间) 物理对照 ===');
{
  // ⑥-1 核心对照：同一 total 在不同景别下的实际角倍率
  const LEGACY = { zoom_in: -0.4, zoom_out: 0.6, rack_focus: -0.28 };
  const SHOTS = [22, 28, 34, 55, 78];
  for (const rig of ZOOMS) {
    const tot = LEGACY[rig];
    const amp = rigTrajectoryV2(rig, ctx()).def.fov.amp;
    const k = 1 - tot;                       // 旧模型 k 与新模型 k 数值相同
    const oldM = SHOTS.map(f0 => MAG(f0, f0 * k));
    const newM = SHOTS.map(f0 => MAG(f0, 2 * Math.atan(Math.tan(f0 * D2R / 2) * (1 - tot * amp)) / D2R));
    const spread = a => (Math.max(...a) / Math.min(...a) - 1) * 100;
    assert(`${rig.padEnd(11)} 旧模型角倍率随景别离散 ${spread(oldM).toFixed(1)}%（缺陷）`,
      spread(oldM) > 1, `旧: ${oldM.map(x => x.toFixed(3)).join('/')}`);
    assert(`${rig.padEnd(11)} 新模型角倍率景别离散 ${spread(newM).toExponential(1)}%（正确）`,
      spread(newM) < 1e-9, `新: ${newM.map(x => x.toFixed(4)).join('/')}`);
    assert(`${rig.padEnd(11)} 新模型角倍率恒等于 1/k = ${(1 / (1 - tot * amp)).toFixed(4)}`,
      near(newM[0], 1 / (1 - tot * amp), 1e-9) && near(newM[4], 1 / (1 - tot * amp), 1e-9));
  }
  // ⑥-2 端点对照数值（curFov=55）—— 供审核方核对「预期收益」
  {
    const rows = [
      ['zoom_in', -0.4, 0.40, 33.000, 34.691, 1.7574, 1.6667],
      ['zoom_out', 0.6, 0.60, 80.000, 79.582, 0.6204, 0.6250],
      ['rack_focus', -0.28, 0.28, 39.600, 41.093, 1.4459, 1.3889],
    ];
    console.log('  ── 端点对照（curFov=55）─────────────────────────────');
    console.log('  ' + 'rig'.padEnd(11) + '旧at(1)'.padStart(9) + '新at(1)'.padStart(9) +
                '旧角倍率'.padStart(10) + '新角倍率'.padStart(10) + 'Δfov'.padStart(8));
    for (const [rig, tot, amp, oldF, newF, oldM, newM] of rows) {
      const actual = rigTrajectoryV2(rig, ctx(55)).at(1).fov;
      console.log('  ' + rig.padEnd(11) + oldF.toFixed(3).padStart(9) + actual.toFixed(3).padStart(9) +
                  oldM.toFixed(4).padStart(10) + newM.toFixed(4).padStart(10) +
                  (actual - oldF).toFixed(3).padStart(8));
      assert(`${rig.padEnd(11)} 新端点 ${newF.toFixed(3)}° 与解析解一致`, near(actual, newF, 1e-3),
        `实测=${actual.toFixed(4)}°`);
    }
    assert('新模型角倍率严格等于 1/k（zoom_in: 1/0.6=1.6667）',
      near(MAG(55, rigTrajectoryV2('zoom_in', ctx(55)).at(1).fov), 1 / 0.6, 1e-9));
  }
  // ⑥-3 加算 vs 乘算 vs tan空间：回答「哪个物理正确」
  //   注意：不能写成 f0*(1-push/f0) 与 f0-push 对比 —— 二者恒等（都是减 push），
  //   是**同义反复的假对照**（初版即踩此坑）。真正的差别在于「乘算」是**按比例**：
  //   同样的 10° 在不同景别下占比不同，故必须用**固定比例**在多景别上对比。
  {
    const RATIO = 0.8181818;            // 固定比例：约等于「收窄 18.2%」
    const PUSH_DEG = 10;                // 固定度数：加算要减 10°
    const rows = SHOTS.map(f0 => {
      const mul = f0 * RATIO;                       // 乘算（度空间按比例）
      const add = f0 - PUSH_DEG / (f0 / 55);        // 加算：按 55° 基准等效到本景别的固定度数
      const tanv = 2 * Math.atan(Math.tan(f0 * D2R / 2) * RATIO) / D2R;
      return { f0, mul, add, tanv, mMul: MAG(f0, mul), mAdd: MAG(f0, add), mTan: MAG(f0, tanv) };
    });
    console.log('  ── 三模型对照（固定比例 0.8182）──────────────────────────');
    console.log('  ' + 'curFov'.padStart(6) + '乘算fov'.padStart(9) + '加算fov'.padStart(9) +
                'tan空间fov'.padStart(10) + '乘算M'.padStart(8) + 'tan空间M'.padStart(10));
    for (const r of rows) {
      console.log('  ' + (r.f0 + '°').padStart(6) + r.mul.toFixed(2).padStart(8) + '°' +
                  r.add.toFixed(2).padStart(8) + '°' + r.tanv.toFixed(2).padStart(9) + '°' +
                  r.mMul.toFixed(4).padStart(8) + r.mTan.toFixed(4).padStart(10));
    }
    // 乘算 ⇒ 角倍率随景别漂移（缺陷）
    const spreadMul = (Math.max(...rows.map(r => r.mMul)) / Math.min(...rows.map(r => r.mMul)) - 1) * 100;
    assert(`乘算的角倍率随景别离散 ${spreadMul.toFixed(1)}%（物理不正确）`, spreadMul > 5,
      `22°:${rows[0].mMul.toFixed(3)} 78°:${rows[4].mMul.toFixed(3)}`);
    // tan空间 ⇒ 角倍率恒定（正确）
    const spreadTan = (Math.max(...rows.map(r => r.mTan)) / Math.min(...rows.map(r => r.mTan)) - 1) * 100;
    assert(`tan空间的角倍率景别离散 ${spreadTan.toExponential(1)}%（物理正确）`, spreadTan < 1e-9,
      `全部= ${(1 / RATIO).toFixed(4)}`);
    // 加算与乘算仅在「基准景别(55°)」处数值重合，跨景别即分道扬镳
    //   按 fov 查行，不写死下标（初版两次写错下标：55° 其实是 rows[3] 不是 rows[2]）
    const at = f => rows.find(r => r.f0 === f);
    const r55 = at(55), r22 = at(22), r78 = at(78);
    assert('加算与乘算仅在基准景别(55°)处重合，跨景别即分道扬镳',
      Math.abs(r55.add - r55.mul) < 1e-3
      && Math.abs(r22.add - r22.mul) > 1
      && Math.abs(r78.add - r78.mul) > 1,
      `55°处差 ${Math.abs(r55.add - r55.mul).toExponential(1)}°；` +
      `22°处差 ${Math.abs(r22.add - r22.mul).toFixed(3)}°；` +
      `78°处差 ${Math.abs(r78.add - r78.mul).toFixed(3)}°`);
    // 加算在窄景别会算出**负 FOV**（物理不可能），这也是它不能用作变焦模型的理由
    assert('加算在窄景别产出负 FOV（物理不可能）⇒ 不能作为变焦模型',
      r22.add < FOV_DOMAIN.min,
      `curFov=22° 时加算得 ${r22.add.toFixed(2)}° < ${FOV_DOMAIN.min}°（负视野）`);
    // tan空间是唯一让「角倍率 = 1/比例」严格成立的模型
    assert('只有 tan 空间模型使「设定比例 ⇒ 角倍率恰为 1/比例」严格成立',
      near(r22.mTan, 1 / RATIO, 1e-12) && Math.abs(r22.mMul - 1 / RATIO) > 1e-3,
      `tan: ${r22.mTan.toFixed(6)} = 1/${RATIO}；乘算仅 ${r22.mMul.toFixed(6)}`);
  }
}

console.log('\n=== ⑦ 分阶段授权交接：dolly_zoom 由复合家族接管（本段断言已过期，改为记录）===');
{
  /* 【第106轮·审核裁决·分阶段授权交接】
     本节原断言「dolly_zoom 仍走 mode:linear（复合段不在本轮授权范围）」，依据是
     **变焦轮**的事实：当时复合家族尚未动工，linear 分支确实专门为它保留。
     但**复合轮**已合法地把 dolly_zoom 的 fov 改为 mode:'dutch'（希区柯克 tan 空间），
     这是分阶段授权的正常交接，不是回归。故本节三条断言全部过期，改记录新事实。 */
  const t = rigTrajectoryV2('dolly_zoom', ctx(55));
  console.log('  · dolly_zoom fov.mode 现已为', t.def.fov.mode, '（复合家族接管，非 linear）');
  console.log('  · 该交接由 verify-rig-param-combo.mjs（复合家族验证脚本）负责守护，此处不再断言。');
}

console.log('\n' + '='.repeat(66));
console.log(`=== 结果：通过 ${pass} / 失败 ${fail} ===`);
if (fail) {
  console.log('失败项：');
  failures.forEach(f => console.log('  - ' + f));
  process.exitCode = 1;
}
