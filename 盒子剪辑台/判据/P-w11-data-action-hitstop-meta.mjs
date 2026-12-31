/**
 * P-w11-data-action-hitstop-meta.mjs
 *
 * WP08-C4：数据动作工厂的 hitstop 秒数必须与 node-registry / playback 内核同源。
 *
 * 背景：WP08-B 已让手写动作和主播放 map 使用注册表 hitstopSeconds，但
 * js/actions/data-action.js 仍有两处写死 0.10：
 *   1) 无 playback map 的 legacy getPoseSnapshot/update 路径；
 *   2) seek/直驱/测试懒编译 compilePlaybackTimeMap() 时未传 meta，缓存 key 也不含秒数。
 *
 * 本判据不推断“所有攻击都应是 0.06”，只使用注册表已经显式声明 0.06 的
 * ground_skimmer 作为可执行夹具，防止数据工厂绕过动作元数据。
 */
import assert from 'node:assert/strict';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = (p) => withAssetVersion(pathToFileURL(path.join(root, p)).href);

let passed = 0;
function ok(cond, name, extra) {
  assert.ok(cond, `${name}${extra ? ` :: ${typeof extra === 'string' ? extra : JSON.stringify(extra)}` : ''}`);
  passed += 1;
  console.log(`  ok - ${name}`);
}

const registry = await import(url('js/node-registry.js'));
const dataAction = await import(url('js/actions/data-action.js'));
const legacy = await import(url('js/actions/legacy-hitstop.js'));

const meta = registry.getActionMeta('ground_skimmer');
ok(meta && Number(meta.hitAt) > 0 && Number(meta.hitAt) < 1,
  '夹具动作在注册表中存在有效 hitAt', meta);
ok(Number(meta.hitstopSeconds) === 0.06,
  '夹具动作显式 hitstopSeconds=0.06（WP08-B 已确认口径）', meta?.hitstopSeconds);

// H4 角色默认：旧手写源中 attack/held=0.06、defense/incoming=0.10 是成组规则。
// 已由 WP08-B 显式裁决的动作（尤其 combo=0）属于例外，不能被角色默认覆盖。
const EXPLICIT_HITSTOP = new Map([
  ['ground_skimmer', 0.06],
  ['hover_threat', 0.06],
  ['pin_press', 0.10],
  ['hover_parley', 0.10],
  ['combo', 0],
]);
for (const [id, actionMeta] of Object.entries(registry.ACTIONS)) {
  if (!Number.isFinite(Number(actionMeta.hitAt))) continue;
  const actual = Number(actionMeta.hitstopSeconds);
  if (EXPLICIT_HITSTOP.has(id)) {
    ok(actual === EXPLICIT_HITSTOP.get(id),
      `${id} 保留显式 hitstopSeconds=${EXPLICIT_HITSTOP.get(id)}`, { actual });
  } else if (actionMeta.stance === 'attack' && actionMeta.weapon === 'held') {
    ok(actual === 0.06, `${id} 攻击角色默认 hitstopSeconds=0.06`, { actual });
  } else if (actionMeta.stance === 'defense' && actionMeta.weapon === 'incoming') {
    ok(actual === 0.10, `${id} 防守角色默认 hitstopSeconds=0.10`, { actual });
  }
}
ok(registry.getActionMeta('thrust_step')?.hitstopSeconds === 0.06,
  '经典攻击节点 thrust_step 获得 H4 攻击默认 0.06s');
ok(registry.getActionMeta('low_stop')?.hitstopSeconds === 0.10,
  '经典防守节点 low_stop 获得 H4 防守默认 0.10s');

const C = 1.4;
const frames = [];
for (let i = 0; i <= 20; i += 1) {
  const t = i / 20;
  frames.push({ t, root: [t, 0, 0], j: { armX: t } });
}
const action = dataAction.createDataAction({
  id: 'ground_skimmer',
  ctxField: 'groundSkimmer',
  duration: C,
  isOneShot: true,
  isFixed: true,
  data: { duration: C, frames },
});

// 位于 0.06s 冻结窗之后、旧写死 0.10s 冻结窗之内：两种秒数必须给出可区分姿态。
const probeP = meta.hitAt + 0.08 / C;
ok(probeP < 1, '探测相位仍在源片段内', { probeP, hitAt: meta.hitAt });

const expectedLegacyU = legacy.legacyHitRemap(probeP, {
  hitAt: meta.hitAt,
  seconds: 0.06,
  clipDuration: C,
});
const staleTenU = legacy.legacyHitRemap(probeP, {
  hitAt: meta.hitAt,
  seconds: 0.10,
  clipDuration: C,
});
ok(expectedLegacyU > meta.hitAt + 1e-9,
  '0.06s 口径在该探测点已经离开冻结', { expectedLegacyU });
ok(staleTenU === meta.hitAt,
  '旧 0.10s 口径在同一探测点仍冻结，夹具可区分', { staleTenU });

const pose = action.getPoseSnapshot(probeP);
ok(Math.abs(pose.root.x - expectedLegacyU) < 1e-6,
  'getPoseSnapshot legacy 路径使用注册表 0.06s，而不是写死 0.10s',
  { actual: pose.root.x, expected: expectedLegacyU, stale: staleTenU });
ok(Math.abs(pose.armX - expectedLegacyU) < 1e-6,
  '关节采样与 root 共用同一 hitstop 重映射',
  { actual: pose.armX, expected: expectedLegacyU });

// update 懒编译路径：即使宿主只给 playbackPolicy、没有预编译 map，也必须把
// hitstopSeconds 传入内核，并让缓存签名随秒数变化。
const ctx = {
  groundSkimmerElapsed: 0,
  groundSkimmerDuration: 5,
  playbackPolicy: { mode: 'legacy' },
  group: { position: { x: 0, y: 0, z: 0 } },
};
try {
  action.update(ctx, 0.001);
} catch (err) {
  // 本判据只验证 map 编译；最小 Three-like 夹具缺 pivot/root 应用细节时，
  // 允许后续渲染写入报错，但 map 必须在渲染前已挂到 ctx。
  if (!ctx._pbMap) throw err;
}
ok(ctx._pbMap && ctx._pbMap.ok, 'update 懒编译出播放 map', ctx._pbMap && {
  ok: ctx._pbMap.ok,
  hitstopSeconds: ctx._pbMap.hitstopSeconds,
});
ok(Math.abs(ctx._pbMap?.hitstopSeconds - 0.06) < 1e-9,
  '懒编译 map 使用注册表 hitstopSeconds=0.06',
  { actual: ctx._pbMap?.hitstopSeconds });
ok(typeof ctx._pbMapKey === 'string' && ctx._pbMapKey.includes('0.06'),
  '懒编译缓存 key 包含 hitstopSeconds，避免不同动作/秒数串缓存',
  { key: ctx._pbMapKey });

// 同一动作切换到无 hitstop 元数据的合成 id 不应被错误注入冻结；这里只验证
// 显式 0 也能穿透（combo 的产品语义是“不顿帧”，而不是回落默认 0.10）。
const zeroMeta = registry.getActionMeta('combo');
ok(Number(zeroMeta?.hitstopSeconds) === 0, 'combo 显式 hitstopSeconds=0', zeroMeta);
const zeroAction = dataAction.createDataAction({
  id: 'combo',
  ctxField: 'combo',
  duration: C,
  isOneShot: true,
  isFixed: true,
  data: { duration: C, frames },
});
const zeroPose = zeroAction.getPoseSnapshot(0.5);
ok(Math.abs(zeroPose.root.x - 0.5) < 1e-6,
  'hitstopSeconds=0 不产生冻结（显式零值优先于默认）',
  { actual: zeroPose.root.x });

console.log(`\nP-w11-data-action-hitstop-meta: ${passed} passed`);
