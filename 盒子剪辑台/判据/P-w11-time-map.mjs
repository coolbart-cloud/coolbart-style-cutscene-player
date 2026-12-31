/**
 * P-w11-time-map.mjs — W11 WP-01 播放时间映射内核判据
 *
 * 运行：node 判据/P-w11-time-map.mjs（cwd 任意，import 相对本文件）
 * 覆盖：策略归一化、legacy 与旧 hitRemap 逐位等价、fill/hold-tail/loop 编译、
 *       非法输入夹紧、分段不变量、相位反查、速率、签名与纯模块静态红线。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  PLAYBACK_POLICY_MODES,
  normalizePlaybackPolicy,
  playbackPolicySignature,
  compilePlaybackTimeMap,
  mapWindowToSource,
  mapSourcePhaseToWindow,
  sampleRateAt,
} from '../js/playback-time-map.mjs?v=202612292140';

const __dir = dirname(fileURLToPath(import.meta.url));
let pass = 0;
const fails = [];
function ok(cond, name, extra) {
  if (cond) { pass++; }
  else fails.push(`${name}${extra !== undefined ? ` :: ${extra}` : ''}`);
}
function approx(a, b, eps = 1e-6) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
}

// 旧实现逐字复制（data-action.js 2026-12-22 版），仅用于等价锁。
const OLD_HS = 0.10;
function oldHitRemapFactory(hitAt, clipDuration) {
  const hsNorm = OLD_HS / clipDuration;
  return function hitRemap(p) {
    if (!(hitAt > 0) || !(hitAt < 1)) return p;
    if (p <= hitAt) return p;
    if (p < hitAt + hsNorm) return hitAt;
    return Math.min(1, hitAt + (p - hitAt - hsNorm) * (1 - hitAt) / (1 - hitAt - hsNorm));
  };
}

const C = 1.400033;   // thrust_step clip 时长
const PHI = 0.64;     // thrust_step hitAt

// ── 1. 策略归一化 ──────────────────────────────────────────────
{
  const d = normalizePlaybackPolicy(undefined);
  ok(d.policy.mode === 'legacy' && d.policy.rate === 1 && d.policy.hitstopSeconds === 0.10
    && d.policy.tail === 'hold-last', 'N1 缺省=legacy/1/0.10/hold-last');

  const bad = normalizePlaybackPolicy({ mode: 'weird', rate: -2, hitstopSeconds: 9, tail: 'x' });
  ok(bad.policy.mode === 'legacy' && bad.policy.rate === 1 && bad.policy.hitstopSeconds === 1
    && bad.policy.tail === 'hold-last' && bad.warnings.length >= 4, 'N2 非法字段回落且出 warnings',
    JSON.stringify(bad.warnings));

  const meta = normalizePlaybackPolicy({ mode: 'fill' }, { hitstopSeconds: 0.06 });
  ok(meta.policy.hitstopSeconds === 0.06, 'N3 元数据可覆盖顿帧秒数（D4）');

  const sig1 = playbackPolicySignature({ mode: 'fill', rate: 1 });
  const sig2 = playbackPolicySignature({ rate: 1, mode: 'fill' });
  ok(sig1 === sig2 && typeof sig1 === 'string', 'N4 签名与键序无关且稳定');
  ok(PLAYBACK_POLICY_MODES.join(',') === 'legacy,fill,hold-tail,loop', 'N5 四种模式常量');
}

// ── 2. legacy 数值表 + 与旧公式网格等价 ─────────────────────────
for (const D of [C, 2, 5]) {
  const m = compilePlaybackTimeMap({ clipDuration: C, windowDuration: D, contactPhase: PHI, policy: { mode: 'legacy' } });
  const hsNorm = OLD_HS / C;
  ok(m.ok && approx(m.contactWindow, PHI * D, 1e-9), `L1 D=${D} contactW=${(PHI * D).toFixed(4)}`, m.contactWindow);
  ok(approx(m.freezeWindow.end, (PHI + hsNorm) * D, 1e-9),
    `L2 D=${D} freezeEnd=${((PHI + hsNorm) * D).toFixed(4)}`, JSON.stringify(m.freezeWindow));

  const oldRemap = oldHitRemapFactory(PHI, C);
  let maxErr = 0;
  for (let i = 0; i <= 200; i++) {
    const p = i / 200;
    const uNew = mapWindowToSource(m, p * D).u;
    const uOld = oldRemap(p);
    maxErr = Math.max(maxErr, Math.abs(uNew - uOld));
  }
  ok(maxErr < 1e-9, `L3 D=${D} 201 网格与旧 hitRemap 逐位等价 maxErr=${maxErr.toExponential(2)}`);
}

// 旧公式边界：hitAt+hs>=1（B-08）内核必须夹紧，不产生负分母/NaN。
{
  const m = compilePlaybackTimeMap({ clipDuration: 0.12, windowDuration: 2, contactPhase: 0.95, policy: { mode: 'legacy' } });
  ok(m.ok && m.segments.every(s => Number.isFinite(s.w0) && Number.isFinite(s.w1) && s.w1 >= s.w0 - 1e-9),
    'L4 极端 hitAt/短 clip 无 NaN/负段', JSON.stringify(m.segments));
  // hsNorm 被夹到 1-φ：冻结占满余窗，窗末停在 φ（旧公式此处分母<=0 会出垃圾值）。
  ok(approx(mapWindowToSource(m, 2).u, 0.95, 1e-9), 'L5 夹紧场景窗末稳定在 φ=0.95');
}

// ── 3. fill：命中不后移、顿帧固定墙钟 ──────────────────────────
{
  const m = compilePlaybackTimeMap({ clipDuration: C, windowDuration: 5, contactPhase: PHI, policy: { mode: 'fill', hitstopSeconds: 0.10 } });
  ok(approx(m.contactWindow, 3.2, 1e-9), 'F1 fill D=5 contact=3.2', m.contactWindow);
  ok(approx(m.freezeWindow.start, 3.2, 1e-9) && approx(m.freezeWindow.end, 3.3, 1e-9),
    'F2 fill 冻结墙钟=0.10s（不再随 D 缩放到 0.357）', JSON.stringify(m.freezeWindow));
  ok(approx(mapWindowToSource(m, 3.25).u, PHI, 1e-9), 'F3 冻结中段 u=φ');
  ok(approx(mapWindowToSource(m, 5).u, 1, 1e-9), 'F4 窗末 u=1');
  ok(m.endW === 5, 'F5 endW=D');
}

// ── 4. hold-tail：原生速率 + 顿帧 + 余窗定格 ────────────────────
{
  const m = compilePlaybackTimeMap({ clipDuration: C, windowDuration: 5, contactPhase: PHI,
    policy: { mode: 'hold-tail', rate: 1, hitstopSeconds: 0.10, tail: 'hold-last' } });
  const pre = PHI * C;
  const post = (1 - PHI) * C;
  const perform = pre + 0.10 + post;
  ok(approx(m.contactWindow, pre, 1e-9), `H1 命中=${pre.toFixed(5)}`, m.contactWindow);
  ok(approx(m.freezeWindow.end, pre + 0.10, 1e-9), 'H2 冻结 0.10s');
  ok(approx(m.tailStartW, perform, 1e-9), `H3 表演结束 tailStartW=${perform.toFixed(5)}（≈1.50003）`, m.tailStartW);
  ok(m.endW === 5, 'H4 hold-last endW=D=5');
  const tailSeg = m.segments[m.segments.length - 1];
  ok(tailSeg.kind === 'hold' && approx(tailSeg.w0, perform, 1e-9) && tailSeg.w1 === 5
    && tailSeg.u0 === 1 && tailSeg.u1 === 1, 'H5 余窗为 [perform,5] 定格 u=1');
  for (const w of [perform + 0.5, 3, 4.9]) {
    ok(approx(mapWindowToSource(m, w).u, 1, 1e-9) && mapWindowToSource(m, w).held, `H6 w=${w} 处于定格`);
  }

  const idle = compilePlaybackTimeMap({ clipDuration: C, windowDuration: 5, contactPhase: PHI,
    policy: { mode: 'hold-tail', tail: 'idle' } });
  ok(approx(idle.endW, perform, 1e-9) && approx(idle.tailStartW, perform, 1e-9),
    'H7 tail=idle 时 endW=表演结束（不占余窗）');

  const fast = compilePlaybackTimeMap({ clipDuration: C, windowDuration: 5, contactPhase: PHI,
    policy: { mode: 'hold-tail', rate: 2, hitstopSeconds: 0.10 } });
  ok(approx(fast.contactWindow, pre / 2, 1e-9), 'H8 rate=2 命中时刻减半');
  ok(approx(fast.tailStartW, pre / 2 + 0.10 + post / 2, 1e-9), 'H9 rate=2 表演时长减半');

  // 窗口不足但命中可达：冻结夹紧、无 NaN、endW=D，命中后源压缩进余窗。
  const tight = compilePlaybackTimeMap({ clipDuration: C, windowDuration: 1.2, contactPhase: PHI,
    policy: { mode: 'hold-tail', hitstopSeconds: 0.10 } });
  ok(tight.ok && tight.endW === 1.2 && approx(tight.contactWindow, pre, 1e-9)
    && approx(tight.freezeWindow.end, pre + 0.10, 1e-9)
    && tight.freezeWindow.end <= 1.2 + 1e-9
    && tight.segments.every(s => s.w1 >= s.w0 - 1e-9), 'H10 短窗冻结不越界且无负段',
    JSON.stringify(tight.segments));
  ok(approx(mapWindowToSource(tight, 1.2).u, 1, 1e-9), 'H11 压缩后窗末仍到 u=1');

  // 命中点本身超出窗口：contactWindow=null，不抛错、不造冻结。
  const unreachable = compilePlaybackTimeMap({ clipDuration: C, windowDuration: 0.5, contactPhase: PHI,
    policy: { mode: 'hold-tail', hitstopSeconds: 0.10 } });
  ok(unreachable.ok && unreachable.contactWindow === null && unreachable.freezeWindow === null
    && Number.isFinite(mapWindowToSource(unreachable, 0.5).u), 'H12 命中不可达时安全截断');
}

// ── 5. loop ────────────────────────────────────────────────────
{
  const m = compilePlaybackTimeMap({ clipDuration: 1, windowDuration: 3, policy: { mode: 'loop' } });
  ok(m.segments.length === 3, 'Lp1 D=3/C=1 三个周期', m.segments.length);
  ok(m.contactWindow === null && m.freezeWindow === null, 'Lp2 loop 无接触/冻结窗');
  ok(approx(mapWindowToSource(m, 0).u, 0, 1e-9) && approx(mapWindowToSource(m, 1.5).u, 0.5, 1e-9)
    && approx(mapWindowToSource(m, 3).u, 1, 1e-9), 'Lp3 周期进度正确');

  const huge = compilePlaybackTimeMap({ clipDuration: 0.001, windowDuration: 1e6, policy: { mode: 'loop' } });
  ok(huge.ok === false && huge.code === 'loop-cycle-limit', 'Lp4 超周期上限返回 code 而非造百万段');
}

// ── 6. 非法输入 ────────────────────────────────────────────────
{
  for (const D of [0, -2, NaN, Infinity]) {
    const m = compilePlaybackTimeMap({ clipDuration: C, windowDuration: D, contactPhase: PHI });
    ok(m.ok === false && m.code === 'window-duration-invalid' && Array.isArray(m.segments) && m.segments.length === 0,
      `E1 非法 D=${D} 拒绝`);
    ok(mapWindowToSource(m, 1).u === 0, `E2 失败 map 采样安全回落 D=${D}`);
  }
  const noClip = compilePlaybackTimeMap({ clipDuration: 0, windowDuration: 5, policy: { mode: 'fill' } });
  ok(noClip.ok === false && noClip.code === 'clip-duration-invalid', 'E3 fill 无 clip 拒绝');
  const legacyNoClip = compilePlaybackTimeMap({ clipDuration: 0, windowDuration: 5, contactPhase: PHI });
  ok(legacyNoClip.ok && legacyNoClip.segments.length === 1, 'E4 legacy 无 clip 退化为整段播放不抛错');
  const badPhase = compilePlaybackTimeMap({ clipDuration: C, windowDuration: 5, contactPhase: 1.4 });
  ok(badPhase.contactWindow === null && badPhase.segments.length === 1, 'E5 非法相位视为无命中');
}

// ── 7. 分段不变量 + 相位反查 + 速率 ────────────────────────────
for (const [name, args] of [
  ['fill', { clipDuration: C, windowDuration: 5, contactPhase: PHI, policy: { mode: 'fill' } }],
  ['hold-tail', { clipDuration: C, windowDuration: 5, contactPhase: PHI, policy: { mode: 'hold-tail' } }],
  ['legacy', { clipDuration: C, windowDuration: 5, contactPhase: PHI, policy: { mode: 'legacy' } }],
]) {
  const m = compilePlaybackTimeMap(args);
  let contiguous = true, mono = true, lastW = 0, lastU = 0;
  for (const s of m.segments) {
    if (Math.abs(s.w0 - lastW) > 1e-7 || s.w1 < s.w0 - 1e-9) contiguous = false;
    if (s.u0 < lastU - 1e-9 || s.u1 < s.u0 - 1e-9) mono = false;
    lastW = s.w1; lastU = s.u1;
  }
  ok(contiguous && approx(lastW, m.endW, 1e-7), `I1[${name}] 时窗连续覆盖到 endW`);
  ok(mono, `I2[${name}] u 单调不减`);
  ok(approx(mapWindowToSource(m, 0).u, 0, 1e-9), `I3[${name}] w=0→u=0`);

  const back = mapSourcePhaseToWindow(m, PHI);
  ok(back && approx(back.arriveW, m.contactWindow, 1e-7), `I4[${name}] 相位反查 arriveW=contactWindow`);
  const rateHold = m.freezeWindow ? sampleRateAt(m, (m.freezeWindow.start + m.freezeWindow.end) / 2) : 0;
  ok(!m.freezeWindow || rateHold === 0, `I5[${name}] 冻结段速率=0`);
  const rateStart = sampleRateAt(m, 0.001);
  ok(Number.isFinite(rateStart) && rateStart >= 0, `I6[${name}] 速率有限非负`);
}

// hold-tail 定格段反查 u=1 应得到表演结束时刻而非窗口末。
{
  const m = compilePlaybackTimeMap({ clipDuration: C, windowDuration: 5, contactPhase: PHI, policy: { mode: 'hold-tail' } });
  const one = mapSourcePhaseToWindow(m, 1);
  ok(one && approx(one.arriveW, m.tailStartW, 1e-7) && one.arriveW < 5, 'I7 u=1 首次到达=表演结束（不是定格窗末）');
}

// ── 8. 纯模块静态红线 ──────────────────────────────────────────
{
  const src = readFileSync(resolve(__dir, '..', 'js', 'playback-time-map.mjs'), 'utf8');
  ok(!/from\s+['"][^'"]*(three|node:fs|node:path)['"]/.test(src), 'S1 不依赖 three/fs/path');
  ok(!/(?:^|[^\w$.])(document|window)\s*[.[]/.test(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')),
    'S2 不访问 document./window. 成员（错误码字符串不算）');
  ok(/export function compilePlaybackTimeMap/.test(src)
    && /export function mapWindowToSource/.test(src)
    && /export function mapSourcePhaseToWindow/.test(src)
    && /export function sampleRateAt/.test(src)
    && /export function normalizePlaybackPolicy/.test(src)
    && /export function playbackPolicySignature/.test(src), 'S3 六个导出齐全');
}

const total = pass + fails.length;
if (fails.length) {
  console.error(`\nP-w11-time-map 失败 ${fails.length}/${total}：`);
  for (const f of fails) console.error('  ✗ ' + f);
  process.exit(1);
}
console.log(`\nALL PASS: ${pass}/${total}`);
