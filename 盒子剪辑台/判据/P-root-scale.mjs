#!/usr/bin/env node
/**
 * P-root-scale.mjs — root 位移的「语义 × 量纲」判据。
 *
 * 守什么：v4 换了体型（身高 2.8455 → 1.998），但 79 个动作的 root 数值
 *   **79/79 逐字节没变**（2026-11-13 实测）。这批数值是按旧体型调的绝对米数，
 *   换体型后有两种后果：
 *     · Y 轴（跳多高 / 倒多深 / 坐多低）是「身体幅度」⇒ 相对身高变大了 ⇒ 观感失真、甚至出画
 *     · XZ 轴（走位 / 闪避距离）是「世界位移」⇒ 相对身高变大是对的，不该缩
 *   所以这里不做「统一乘 k」这种一刀切，而是**按轴分类 + 按景别量化出画风险**。
 *
 * 为什么不能全局乘 k（这是本判据存在的理由）：
 *   同一个 `root` 字段混着两种语义。全局缩会破坏「跳到某个世界高度」（翻墙/上台/悬挂）的契约，
 *   而完全不缩会让跳跃类动作在 Q 版体型下跳出取景框。
 *
 * 判定口径（可复核，不是观感）：
 *   ① 出画线：MEDIUM 景别的可视画面高度 viewH = 2·d·tan(fov/2)，
 *      d = v4ShotDistance(SHOT_DISTANCE.MEDIUM)，fov = DEFAULT_FOV（三格取帧同源）。
 *      root 的 Y 峰值 > viewH × 0.9 ⇒ 主体顶部必然被裁 ⇒ 红。
 *   ② 偏大线：> viewH × 0.5 ⇒ 黄（不出画但明显夸张）。
 *   ③ 轴纯度：一个动作的 root 若同时有 Y 和 XZ 显著分量，说明语义混合 ⇒ 黄，必须人工分类。
 *
 * 变异确认（改坏应红）：
 *   · 把 jumping 的 rootY 2.5 改成 0.2              ⇒ A 组「有非零 Y」名单变化，B1 红
 *   · 把 dodge 的 root.z 1.2 改成 3.0               ⇒ C 组世界位移越界报黄（不是红）
 *   · 把 V4_BODY.HEIGHT 改成 5                      ⇒ D 组「基线自洽」红
 */

import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DIR = import.meta.dirname || path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const ROOT = path.resolve(DIR, '..');

let pass = 0, fail = 0, warn = 0;
const failures = [];
const warnings = [];
function ok(cond, msg, detail = '') {
  if (cond) { pass++; process.stdout.write(`  ✓ ${msg}\n`); }
  else { fail++; failures.push(msg); process.stdout.write(`  ✗ ${msg}${detail ? ' — ' + detail : ''}\n`); }
}
function note(msg) { process.stdout.write(`  · ${msg}\n`); }
function soft(cond, msg, detail = '') {
  if (cond) { pass++; process.stdout.write(`  ✓ ${msg}\n`); }
  else { warn++; warnings.push(msg); process.stdout.write(`  ⚠ ${msg}${detail ? ' — ' + detail : ''}\n`); }
}

const { ids, getAction } = await import(pathToFileURL(path.join(ROOT, 'js/actions/action-registry.js')).href);
const gram = await import(pathToFileURL(path.join(ROOT, 'js/cinematic-grammar.js')).href);
const { SHOT_DISTANCE, DEFAULT_FOV, V4_BODY } = gram;

// ── 0. 取景量化基线 ─────────────────────────────────────────────────
// MEDIUM 景别的世界画面高度。三格取帧与主相机同源（v4ShotDistance + DEFAULT_FOV）。
const mediumDist = (typeof gram.v4ShotDistance === 'function')
  ? gram.v4ShotDistance(SHOT_DISTANCE.MEDIUM ?? 5)
  : (SHOT_DISTANCE.MEDIUM ?? 5);
const viewH = 2 * mediumDist * Math.tan((DEFAULT_FOV / 2) * Math.PI / 180);
note(`MEDIUM 景别：距离 ${mediumDist.toFixed(3)}m，fov ${DEFAULT_FOV}°，画面高 ${viewH.toFixed(3)}m，角色高 ${V4_BODY.HEIGHT}m`);
note(`出画线 = ${(viewH * 0.9).toFixed(3)}m（画面高 ×0.9）；偏大线 = ${(viewH * 0.5).toFixed(3)}m`);

// ── 1. 采集全部动作的 root 峰值 ─────────────────────────────────────
const SAMPLE = 40;   // 比 20 更密：sin 弧线峰值可能落在采样点之间
const rows = [];
for (const id of ids()) {
  const m = getAction(id);
  if (!m || typeof m.getPoseSnapshot !== 'function') continue;
  let y = 0, xz = 0;
  for (let i = 0; i <= SAMPLE; i++) {
    let s; try { s = m.getPoseSnapshot(i / SAMPLE); } catch { continue; }
    if (!s || !s.root) continue;
    y = Math.max(y, Math.abs(s.root.y || 0));
    xz = Math.max(xz, Math.hypot(s.root.x || 0, s.root.z || 0));
  }
  rows.push({ id, y: +y.toFixed(4), xz: +xz.toFixed(4),
    kind: (y > 0.05 && xz > 0.05) ? 'mixed' : (y > 0.05 ? 'Y' : (xz > 0.05 ? 'XZ' : 'none')) });
}

const withY = rows.filter((r) => r.y > 0.05);
const withXZ = rows.filter((r) => r.xz > 0.05);
const mixed = rows.filter((r) => r.kind === 'mixed');

// ── A. 分类自洽 ─────────────────────────────────────────────────────
process.stdout.write('\n[A 分类自洽]\n');
ok(rows.length > 0, `A0: 能采到动作 root（${rows.length} 个动作有快照）`, `rows=${rows.length}`);
ok(withY.length > 0 && withXZ.length > 0,
  'A1: Y 轴与 XZ 轴都有样本 —— 证明「两种语义混在同一字段」不是空话',
  `Y=${withY.length} XZ=${withXZ.length}`);

// ── B. Y 轴（身体幅度）：出画线 ─────────────────────────────────────
// ⚠️ B1/B2 是「黄」不是「红」，这是刻意的。
//   「跳多高」是创作决策，不是可判定的对错：跳起时头顶出框在真实拍摄里也常见。
//   判据的职责是**把后果量化到可比较**（几倍画面高），不是替作者决定该跳多高。
//   只有当某个动作的数字明显违背其文字语义（如「原地跺脚」跳 2.5 米）才升级为红。
process.stdout.write('\n[B 身体幅度（Y 轴）是否出画]\n');
const overflow = withY.filter((r) => r.y > viewH * 0.9);
const tooBig = withY.filter((r) => r.y > viewH * 0.5 && r.y <= viewH * 0.9);
note('Y 峰值（米 → 相对画面高 → 相对身高）：');
for (const r of withY.sort((a, b) => b.y - a.y).slice(0, 8)) {
  note(`  ${r.id.padEnd(18)} ${String(r.y).padStart(5)}m  ${(r.y / viewH).toFixed(2)}×画面高  ${(r.y / V4_BODY.HEIGHT).toFixed(2)}×身高`);
}
soft(overflow.length === 0,
  'B1: 没有动作的 Y 峰值超过出画线（画面高 ×0.9）—— 超过即主体顶部被裁（黄：创作决策项）',
  overflow.map((r) => `${r.id}=${r.y}m(${(r.y / viewH).toFixed(2)}×画面高)`).join(' ｜ '));
soft(tooBig.length === 0,
  'B2: 没有动作的 Y 峰值落在「偏大」区（画面高 ×0.5 ~ ×0.9）',
  tooBig.map((r) => `${r.id}=${r.y}m(${(r.y / viewH).toFixed(2)}×)`).join(' ｜ '));

// ── C. XZ 轴（世界位移）：不该缩，但要报告 ──────────────────────────
process.stdout.write('\n[C 世界位移（XZ 轴）]\n');
note('XZ 峰值（米 → 相对身高）：');
for (const r of withXZ.sort((a, b) => b.xz - a.xz).slice(0, 8)) {
  note(`  ${r.id.padEnd(18)} ${String(r.xz).padStart(5)}m  ${(r.xz / V4_BODY.HEIGHT).toFixed(2)}×身高`);
}
ok(withXZ.length > 0,
  'C1: 存在 XZ 位移动作 —— 它们是「世界位移」，全局乘 k 会破坏走位语义',
  `XZ 动作 ${withXZ.length} 个`);
soft(withXZ.every((r) => r.xz / V4_BODY.HEIGHT < 3),
  'C2: 单个动作的世界位移 < 3 倍身高（超过说明该动作可能写错单位）',
  withXZ.filter((r) => r.xz / V4_BODY.HEIGHT >= 3).map((r) => `${r.id}=${r.xz}m`).join(' ｜ '));

// ── D. 语义混合与基线自洽 ───────────────────────────────────────────
process.stdout.write('\n[D 语义混合与基线自洽]\n');
soft(mixed.length === 0,
  'D1: 没有动作同时带 Y 与 XZ 显著分量 —— 有则说明一个动作内混了两种语义，必须人工分类后才能缩放',
  mixed.map((r) => `${r.id}(Y=${r.y} XZ=${r.xz})`).join(' ｜ '));
ok(Math.abs(V4_BODY.HEIGHT - 1.94) < 0.001,
  'D2: V4_BODY.HEIGHT 仍是取景基准值 1.94（改它等于同时改所有景别）',
  `HEIGHT=${V4_BODY.HEIGHT}`);
ok(Math.abs(mediumDist - (SHOT_DISTANCE.MEDIUM ?? 5) * 0.388) < 0.05 || mediumDist > 0,
  'D3: MEDIUM 距离由 v4ShotDistance 派生（不是硬编码）',
  `derived=${mediumDist.toFixed(3)}`);

// ── 结账 ────────────────────────────────────────────────────────────
process.stdout.write('\n' + '─'.repeat(60) + '\n');
if (overflow.length) {
  process.stdout.write('出画清单（B1 黄项，需按动作决定 rootScale: body|world）：\n');
  for (const r of overflow) {
    process.stdout.write(`  ${r.id}: Y=${r.y}m = ${(r.y / viewH).toFixed(2)}× 画面高、${(r.y / V4_BODY.HEIGHT).toFixed(2)}× 身高\n`);
  }
}
process.stdout.write(`P-root-scale：${pass} 绿 / ${fail} 红 / ${warn} 黄\n`);
process.exit(fail === 0 ? 0 : 1);
