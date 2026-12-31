/**
 * P-w11-edit-persist.mjs — W11 WP-05 编辑命令、时长锁、撤销、sidecar 持久化与 UI 红线。
 *
 * 运行：node 判据/P-w11-edit-persist.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const url = (rel) => withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href);

const ops = await import(url('js/timeline-edit-ops.mjs'));
const batch = await import(url('js/timing-batch-transaction.mjs'));
const kernel = await import(url('js/playback-time-map.mjs'));
const doc = await import(url('js/interchange/project-document.mjs'));
const projection = await import(url('js/interchange/timeline-projection.mjs'));
const combat = await import(url('js/combat-playback.mjs'));
const interaction = await import(url('js/combat-interaction.mjs'));
const overrides = await import(url('js/timing-overrides.mjs'));

const {
  W9_EDIT_OP_SCHEMA,
  executeTimelineEditOp,
} = ops;
const { applyTimingBatch } = batch;
const { compilePlaybackTimeMap, normalizePlaybackPolicy } = kernel;
const {
  SCHED_NODE_FIELDS,
  extractSchedulingSidecar,
  mergeSchedulingSidecar,
} = doc;
const { projectTimeline } = projection;
const { syncCombatContacts } = combat;
const { W10_COMBAT_SCHEMA } = interaction;

let passed = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.error(`FAIL ${name}`);
    console.error(error);
  }
}

function actionNode(over = {}) {
  return {
    id: 'a1',
    type: 'thrust_step',
    animState: 'thrust_step',
    characterId: 'A',
    time: 0,
    duration: 5,
    ...over,
  };
}

function hostFixture(over = {}) {
  const attack = actionNode();
  const defense = {
    id: 'd1',
    type: 'overhead_block',
    animState: 'overhead_block',
    characterId: 'B',
    time: 0,
    duration: 5,
  };
  const edge = {
    id: 'e1',
    attackNodeId: 'a1',
    defenseNodeId: 'd1',
    attackContactAt: 3.2,
    defenseContactAt: 3.2,
  };
  const host = {
    tracks: [
      { id: 'A', characterId: 'A', nodes: [attack] },
      { id: 'B', characterId: 'B', nodes: [defense] },
    ],
    _w10Combat: { schema: W10_COMBAT_SCHEMA, edges: [edge] },
    invalidateCount: 0,
    syncCount: 0,
    invalidatePlaybackCache() {
      this.invalidateCount += 1;
      syncCombatContacts(this);
    },
    ...over,
  };
  return { host, attack, defense, edge };
}

function playbackOp(args = {}, idempotencyKey = `pb-${Math.random().toString(36).slice(2)}`) {
  return {
    schema: W9_EDIT_OP_SCHEMA,
    op: 'timing.setPlaybackPolicy',
    target: { id: 'a1', targetType: 'action' },
    args: { playback: { mode: 'fill' }, ...args },
    idempotencyKey,
    risk: 'safe',
  };
}

function run(host, operation) {
  return executeTimelineEditOp(host, operation);
}

// ── 1. 严格校验：非法值零变更 ────────────────────────────────────
test('setPlaybackPolicy 合法策略写入规范对象并失效播放缓存', () => {
  const { host, attack } = hostFixture();
  const result = run(host, playbackOp({
    playback: { mode: 'hold-tail', rate: 1.5, hitstopSeconds: 0.12, tail: 'idle' },
  }, 'valid-1'));
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(attack.playback.mode, 'hold-tail');
  assert.equal(attack.playback.rate, 1.5);
  assert.equal(attack.playback.hitstopSeconds, 0.12);
  assert.equal(attack.playback.tail, 'idle');
  assert.ok(host.invalidateCount >= 1);
});

for (const [label, playback, field] of [
  ['未知 mode', { mode: 'bogus' }, 'mode'],
  ['rate=0', { mode: 'fill', rate: 0 }, 'rate'],
  ['rate=-1', { mode: 'fill', rate: -1 }, 'rate'],
  ['hitstop=-0.1', { mode: 'hold-tail', hitstopSeconds: -0.1 }, 'hitstopSeconds'],
  ['hitstop=2', { mode: 'hold-tail', hitstopSeconds: 2 }, 'hitstopSeconds'],
  ['未知 tail', { mode: 'hold-tail', tail: 'x' }, 'tail'],
]) {
  test(`非法策略 ${label} 返回 playback-invalid 且节点 JSON 不变`, () => {
    const { host, attack } = hostFixture();
    const before = JSON.stringify(attack);
    const result = run(host, playbackOp({ playback }, `invalid-${field}-${label}`));
    assert.equal(result.ok, false);
    assert.equal(result.code, 'playback-invalid');
    assert.equal(result.field, field);
    assert.equal(JSON.stringify(attack), before);
  });
}

// ── 2. 幂等、清除、投影 legacy ─────────────────────────────────
test('同策略二次写入 changed:false；null/legacy 清除且投影归一 legacy', () => {
  const { host, attack } = hostFixture();
  const first = run(host, playbackOp({ playback: { mode: 'fill' } }, 'idem-1'));
  assert.equal(first.changed, true);
  const second = run(host, playbackOp({ playback: { mode: 'fill' } }, 'idem-2'));
  assert.equal(second.ok, true);
  assert.equal(second.changed, false);

  const cleared = run(host, playbackOp({ playback: null }, 'clear-1'));
  assert.equal(cleared.ok, true);
  assert.equal(Object.prototype.hasOwnProperty.call(attack, 'playback'), false);

  const projected = projectTimeline({ tracks: host.tracks });
  const action = projected.authoring.tracks[0];
  assert.equal(action.playback.mode, 'legacy');

  const explicitLegacy = run(host, playbackOp({ playback: { mode: 'legacy' } }, 'legacy-1'));
  assert.equal(explicitLegacy.ok, true);
  assert.equal(Object.prototype.hasOwnProperty.call(attack, 'playback'), false);
});

// ── 3. holdNodeTail 解禁与 durationLock 边界 ────────────────────
test('holdNodeTail 无 duration 时允许 durationLock 节点改 playback', () => {
  const { host } = hostFixture({
    tracks: [{
      id: 'A',
      nodes: [actionNode({ durationLock: { locked: true, fields: ['duration'] } })],
    }],
  });
  const lockedNode = host.tracks[0].nodes[0];
  const result = run(host, {
    schema: W9_EDIT_OP_SCHEMA,
    op: 'timing.holdNodeTail',
    target: { id: 'a1' },
    args: { tail: 'hold-last', hitstopSeconds: 0.1 },
    idempotencyKey: 'hold-locked-playback',
    risk: 'safe',
  });
  assert.equal(result.ok, true, result.code);
  assert.equal(lockedNode.duration, 5);
  assert.equal(lockedNode.playback.mode, 'hold-tail');
});

test('holdNodeTail 携带 duration 且 durationLock 时整单拒绝且不写 playback', () => {
  const { host } = hostFixture({
    tracks: [{
      id: 'A',
      nodes: [actionNode({ timingLockedFields: ['duration'] })],
    }],
  });
  const lockedNode = host.tracks[0].nodes[0];
  const before = JSON.stringify(lockedNode);
  const result = run(host, {
    schema: W9_EDIT_OP_SCHEMA,
    op: 'timing.holdNodeTail',
    target: { id: 'a1' },
    args: { duration: 2, tail: 'idle' },
    idempotencyKey: 'hold-locked-duration',
    risk: 'safe',
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'duration-locked');
  assert.equal(JSON.stringify(lockedNode), before);
});

test('未锁 duration 时 holdNodeTail 可同事务改时长与策略', () => {
  const { host, attack } = hostFixture();
  const result = run(host, {
    schema: W9_EDIT_OP_SCHEMA,
    op: 'timing.holdNodeTail',
    target: { id: 'a1' },
    args: { duration: 2, rate: 1 },
    idempotencyKey: 'hold-duration-ok',
    risk: 'safe',
  });
  assert.equal(result.ok, true, result.code);
  assert.equal(attack.duration, 2);
  assert.equal(attack.playback.mode, 'hold-tail');
});

// ── 4. W9 批次 undo/redo + W10 派生接触同步 ────────────────────
test('applyTimingBatch undo/redo 恢复 playback、duration 并重新同步 W10 contact', () => {
  const { host, edge } = hostFixture();
  const applied = applyTimingBatch(host, [{
    ...playbackOp({ playback: { mode: 'hold-tail', rate: 1, hitstopSeconds: 0.1 } }),
    idempotencyKey: 'batch-hold-1',
  }], { batchKey: 'wp05-undo-1' });
  assert.equal(applied.ok, true, applied.code);
  const holdContact = edge.attackContactAt;
  assert.ok(holdContact < 1.2, `hold-tail contact 应来自源相位而非 D 线性窗口，实=${holdContact}`);

  const undone = applied.undo();
  assert.equal(undone.ok, true);
  assert.equal(host.tracks[0].nodes[0].playback, undefined);
  assert.ok(Math.abs(edge.attackContactAt - 3.2) < 1e-5);

  const redone = applied.redo();
  assert.equal(redone.ok, true);
  assert.equal(host.tracks[0].nodes[0].playback.mode, 'hold-tail');
  assert.ok(Math.abs(edge.attackContactAt - holdContact) < 1e-5);
});

// ── 5. sidecar 保存/重开/非法 warning ──────────────────────────
test('playback 进入调度 sidecar 白名单并可 extract→merge 原样恢复', () => {
  assert.ok(SCHED_NODE_FIELDS.includes('playback'));
  const { host } = hostFixture();
  host.tracks[0].nodes[0].playback = {
    mode: 'hold-tail', rate: 1.25, hitstopSeconds: 0.1, tail: 'idle',
  };
  const sidecar = extractSchedulingSidecar(host);
  const saved = sidecar.nodes.find((n) => n.id === 'a1');
  assert.deepEqual(saved.playback, {
    mode: 'hold-tail', rate: 1.25, hitstopSeconds: 0.1, tail: 'idle',
  });

  const reopened = hostFixture().host;
  reopened.tracks[0].nodes[0].playback = undefined;
  const merged = mergeSchedulingSidecar(reopened, sidecar);
  assert.equal(merged.ok, true);
  assert.deepEqual(reopened.tracks[0].nodes[0].playback, saved.playback);

  const map = compilePlaybackTimeMap({
    windowDuration: reopened.tracks[0].nodes[0].duration,
    clipDuration: 1.400033,
    contactPhase: 0.64,
    policy: reopened.tracks[0].nodes[0].playback,
  });
  assert.equal(map.mode, 'hold-tail');
});

test('legacy/无 playback 不写 sidecar；旧节点 merge 不凭空添加键', () => {
  const { host } = hostFixture();
  const sidecar = extractSchedulingSidecar(host);
  for (const saved of sidecar.nodes) {
    assert.equal(Object.prototype.hasOwnProperty.call(saved, 'playback'), false);
  }

  const reopened = hostFixture().host;
  delete reopened.tracks[0].nodes[0].playback;
  const merged = mergeSchedulingSidecar(reopened, sidecar);
  assert.equal(merged.warnings.includes('playback-fallback'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(reopened.tracks[0].nodes[0], 'playback'), false);
});

test('非法 playback 读盘丢弃并产生 playback-fallback，不阻断 merge', () => {
  const { host } = hostFixture();
  host.tracks[0].nodes[0].playback = { mode: 'bogus', rate: 0 };
  const result = mergeSchedulingSidecar(host, {
    schema: 'voxel.project-sidecar/v1',
    version: 1,
    nodes: [],
  });
  assert.equal(result.ok, true);
  assert.equal(result.playbackFallback >= 1, true);
  assert.ok(result.warnings.includes('playback-fallback'));
  assert.equal(host.tracks[0].nodes[0].playback, undefined);
});

test('timing overrides 允许 playback 字段携带，但旧 duration 锁默认字段不扩张', () => {
  const normalized = overrides.normalizeTimingOverrides({
    nodeLocks: {
      explicit: { locked: true, fields: ['duration', 'playback'] },
      oldDuration: { locked: true, fields: ['duration'] },
    },
  });
  assert.deepEqual(normalized.nodeLocks.explicit.fields, ['duration', 'playback']);
  assert.deepEqual(normalized.nodeLocks.oldDuration.fields, ['duration']);
});

// ── 6. 宏隔离与静态红线 ────────────────────────────────────────
test('宏系统不感知 playback；UI 只走 CutPlayer 命令；运行时不返回旧禁用码', () => {
  const macroSource = fs.readFileSync(path.join(ROOT, 'js/macro-system.js'), 'utf8');
  assert.equal(/playback/i.test(macroSource), false);

  // 行为层：playback-only 命令不得改任何宏真源字段；真实 exportMacroLanguage 字节比对在 WP06 页面验收。
  const macroBoundNode = actionNode({
    target: 'B',
    position: [-3, 16, 0],
    label: 'thrust_step',
  });
  const macroHost = {
    tracks: [{ id: 'A', nodes: [macroBoundNode] }],
    invalidatePlaybackCache() {},
  };
  const macroFieldsBefore = {
    id: macroBoundNode.id,
    type: macroBoundNode.type,
    animState: macroBoundNode.animState,
    time: macroBoundNode.time,
    duration: macroBoundNode.duration,
    target: macroBoundNode.target,
    position: macroBoundNode.position,
    label: macroBoundNode.label,
  };
  const macroResult = run(macroHost, playbackOp({ playback: { mode: 'fill' } }, 'macro-isolation'));
  assert.equal(macroResult.ok, true);
  assert.deepEqual({
    id: macroBoundNode.id,
    type: macroBoundNode.type,
    animState: macroBoundNode.animState,
    time: macroBoundNode.time,
    duration: macroBoundNode.duration,
    target: macroBoundNode.target,
    position: macroBoundNode.position,
    label: macroBoundNode.label,
  }, macroFieldsBefore);

  const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  for (const text of ['原样（旧语义）', '铺满窗口', '自然时长·定格', '循环']) {
    assert.ok(html.includes(text), `缺少中文选项：${text}`);
  }
  assert.match(html, /window\._cutPlayer\.setPlaybackPolicy\(/);
  const w11Block = html.slice(html.indexOf('function commitW11PlaybackPatch'));
  const blockEnd = w11Block.indexOf('// ===== 刷新所有 UI');
  const bounded = blockEnd >= 0 ? w11Block.slice(0, blockEnd) : w11Block;
  // 只拦真正赋值；=== / && / 注释不是写入。
  assert.equal(/\.playback\s*=(?![=])/.test(bounded), false, 'UI 提交函数不得直接赋值 node.playback');

  const opSource = fs.readFileSync(path.join(ROOT, 'js/timeline-edit-ops.mjs'), 'utf8');
  assert.equal(/hold-tail-runtime-consumer-unverified/.test(opSource), false);
  const playerSource = fs.readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');
  assert.match(playerSource, /setPlaybackPolicy\s*\(/);
});

test('语义矩阵登记 hold-tail 已实现及运行时消费者', () => {
  const semantics = fs.readFileSync(path.join(ROOT, 'js/duration-semantics.mjs'), 'utf8');
  assert.match(semantics, /holdTailStatus:\s*'implemented'/);
  assert.match(semantics, /playback-time-map\.mjs/);
  assert.match(semantics, /data-action\.js/);
});

const total = passed + failures.length;
console.log(`\nW11 WP-05 edit-persist: ${passed}/${total} passed`);
if (failures.length) {
  process.exitCode = 1;
}
