#!/usr/bin/env node
/**
 * P-w11-durable-command-journal.mjs — W11 WP08-C3
 *
 * W10 命令日志必须是可序列化的实体增量，而不是把完整 tracks 快照写入工程；
 * 新 Node/CLI 进程从 sidecar 恢复后应能继续 undo/redo。
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const { CutPlayer } = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href));
const combat = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-pair-service.mjs')).href));
const mutations = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-combat-mutations.mjs')).href));
const { createHeadlessCutPlayer } = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/headless-cut-player.mjs')).href));
const journalModule = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/durable-command-journal.mjs')).href));
const deltaModule = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/w10-command-delta.mjs')).href));
const serve = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-project-serve.mjs')).href));

CutPlayer.prototype._init = function initWp08c3Journal() {};

let passed = 0;
let failed = 0;
function ok(condition, label, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function createHost(withThirdTrack = true) {
  const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  player.tailDuration = 30;
  player.addTrack('hero', [-3, 0, 0]);
  player.addTrack('hero', [0, 0, 0]);
  if (withThirdTrack) player.addTrack('hero', [3, 0, 0]);
  return player;
}

function createPair(player) {
  return mutations.createCombatPairForHost(player, {
    attackTrackId: 'A',
    defenseTrackId: 'B',
    attackType: 'thrust_step',
    defenseType: 'parry_kick',
    contactAt: 3.2,
    attackDuration: 5,
    defenseDuration: 8,
  });
}

function trackIdOfNode(host, nodeId) {
  for (const track of host.tracks || []) {
    if ((track.nodes || []).some((node) => String(node.id) === String(nodeId))) return String(track.id);
  }
  return null;
}

// 01：通用日志具备 LIFO、redo 失效、上限和命令幂等记录。
{
  const journal = new journalModule.AggregateCommandJournal(null, { w10Limit: 2 });
  journal.append('w10Combat', { kind: 'a', commandId: 'cmd-1' });
  journal.append('w10Combat', { kind: 'b' });
  journal.append('w10Combat', { kind: 'c' });
  ok(journal.depth('w10Combat').undo === 2, 'WP08C3-JOURNAL-01a undo 栈受上限保护');
  ok(journal.undo('w10Combat')?.kind === 'c', 'WP08C3-JOURNAL-01b undo 为 LIFO');
  ok(journal.depth('w10Combat').redo === 1, 'WP08C3-JOURNAL-01c undo 进入 redo 栈');
  journal.append('w10Combat', { kind: 'd' });
  ok(journal.depth('w10Combat').redo === 0, 'WP08C3-JOURNAL-01d 新命令使 redo 分支失效');
  ok(journal.findCommand('cmd-1')?.kind === 'a', 'WP08C3-JOURNAL-01e 幂等 commandId 可序列化保留');
  const raw = JSON.parse(JSON.stringify(journal.serialize()));
  const restored = journalModule.hydrateCommandJournal(raw);
  ok(restored.depth('w10Combat').undo === 2 && restored.findCommand('cmd-1'),
    'WP08C3-JOURNAL-01f 日志可跨 JSON 进程边界恢复');
}

// 02：实体增量只保存变化节点和 W10 聚合，不保存完整 tracks 数组。
{
  const host = createHost();
  const result = createPair(host);
  const record = host._w11CommandJournal.serialize().aggregates.w10Combat.undoStack[0];
  ok(record?.delta?.schema === deltaModule.W10_ENTITY_DELTA_SCHEMA,
    'WP08C3-DELTA-02a W10 事务带实体增量 schema');
  ok(Array.isArray(record.delta.actionNodes) && record.delta.actionNodes.length === 2,
    'WP08C3-DELTA-02b create 只记录两个新建动作节点');
  ok(!Object.prototype.hasOwnProperty.call(record.delta, 'tracks'),
    'WP08C3-DELTA-02c 增量不复制完整 tracks');
  ok(Boolean(record.delta.combat?.after?.edges?.length),
    'WP08C3-DELTA-02d 增量保存 W10 combat 前后状态');
  const serialized = JSON.stringify(record);
  ok(!serialized.includes('"tracks":['), 'WP08C3-DELTA-02e 序列化结果不含完整 tracks 快照');
  ok(result.edgeId && result.attackNodeId && result.defenseNodeId,
    'WP08C3-DELTA-02f 建对摘要完整');
}

// 03：保存工程 → 新进程式 headless 导入 → 连续 undo/redo 恢复 bake 与建对。
{
  const host = createHost();
  const pair = createPair(host);
  const edgeId = pair.edgeId;
  const baked = mutations.bakeCombatEdgeForHost(host, { edgeId });
  ok(baked.ok && baked.bakeKeys > 0, 'WP08C3-PERSIST-03a 测试前置 bake 成功');

  const doc = host.exportProjectDocument();
  const rawJournal = doc.sidecar?.w11CommandJournal;
  ok(rawJournal?.schema === journalModule.W11_COMMAND_JOURNAL_SCHEMA
    && rawJournal.aggregates.w10Combat.undoStack.length === 2,
    'WP08C3-PERSIST-03b 工程 sidecar 保存两条 W10 日志');

  const reopened = createHeadlessCutPlayer(JSON.stringify(doc));
  ok(reopened.imported?.ok, 'WP08C3-PERSIST-03c 新 host 导入工程成功');
  const fresh = reopened.player;
  ok(combat.getCombatState(fresh).edges[0]?.bake, 'WP08C3-PERSIST-03d 重开后 bake 仍在');
  ok(fresh._w11CommandJournal?.depth('w10Combat').undo === 2,
    'WP08C3-PERSIST-03e 重开后命令日志深度为 2');

  const undoBake = mutations.undoCombatForHost(fresh);
  ok(undoBake.ok && undoBake.durable && undoBake.historyKind === 'w10-offset-bake',
    'WP08C3-PERSIST-03f 新 host 跨进程 undo bake', JSON.stringify(undoBake));
  ok(!combat.getCombatState(fresh).edges[0]?.bake, 'WP08C3-PERSIST-03g bake 已移除');

  const undoCreate = mutations.undoCombatForHost(fresh);
  ok(undoCreate.ok && undoCreate.durable && undoCreate.historyKind === 'w10-pair',
    'WP08C3-PERSIST-03h 新 host 继续 undo create', JSON.stringify(undoCreate));
  const nodeCount = fresh.tracks.reduce((sum, track) => sum + (track.nodes || []).length, 0);
  ok(nodeCount === 0 && combat.getCombatState(fresh).edges.length === 0,
    'WP08C3-PERSIST-03i create 逆操作删除新建节点和 edge');

  const redoCreate = mutations.redoCombatForHost(fresh);
  ok(redoCreate.ok && redoCreate.historyKind === 'w10-pair',
    'WP08C3-PERSIST-03j redo create 按增量恢复');
  ok(combat.getCombatState(fresh).edges.length === 1, 'WP08C3-PERSIST-03k redo 后 edge 恢复');
  const redoBake = mutations.redoCombatForHost(fresh);
  ok(redoBake.ok && redoBake.historyKind === 'w10-offset-bake',
    'WP08C3-PERSIST-03l redo bake 按增量恢复');
  ok(Boolean(combat.getCombatState(fresh).edges[0]?.bake), 'WP08C3-PERSIST-03m bake 曲线恢复');
}

// 04：换轴逆操作在新 host 中把攻击节点迁回原轨。
{
  const host = createHost();
  const pair = createPair(host);
  const moved = mutations.moveCombatEndpointForHost(host, {
    edgeId: pair.edgeId,
    role: 'attack',
    targetTrackId: 'C',
  });
  ok(moved.ok && trackIdOfNode(host, pair.attackNodeId) === 'C',
    'WP08C3-MOVE-04a 前置：攻击节点迁到 C 轴');

  const reopened = createHeadlessCutPlayer(JSON.stringify(host.exportProjectDocument()));
  const fresh = reopened.player;
  ok(trackIdOfNode(fresh, pair.attackNodeId) === 'C', 'WP08C3-MOVE-04b 保存重开后仍在 C 轴');
  const undoMove = mutations.undoCombatForHost(fresh);
  ok(undoMove.ok && undoMove.historyKind === 'w10-endpoint-move',
    'WP08C3-MOVE-04c 跨进程 undo moveEndpoint', JSON.stringify(undoMove));
  ok(trackIdOfNode(fresh, pair.attackNodeId) === 'A',
    'WP08C3-MOVE-04d 攻击节点恢复到 A 轴');
}

// 05：project serve 长会话登记并执行同一持久 undo/redo 协议。
{
  ok(serve.PROJECT_SERVE_METHODS.includes('combat.redo')
    && serve.MUTATING_COMMANDS.has('combat.redo'),
    'WP08C3-SERVE-05a combat.redo 已登记为变更型 serve 方法');

  const host = createHost();
  const pair = createPair(host);
  mutations.bakeCombatEdgeForHost(host, { edgeId: pair.edgeId });
  const projectText = JSON.stringify(host.exportProjectDocument());
  let state = serve.initProjectSessionState();
  let message = await serve.handleProjectMessage(
    JSON.stringify({ id: 1, method: 'project.open', params: { path: 'c3.voxel.json' } }),
    state,
    { readFile: () => projectText },
  );
  state = message.state;
  ok(message.response?.ok, 'WP08C3-SERVE-05b serve 打开 C3 工程', JSON.stringify(message.response?.error || ''));

  message = await serve.handleProjectMessage(
    JSON.stringify({ id: 2, method: 'combat.undo', params: {} }),
    state,
    {},
  );
  state = message.state;
  ok(message.response?.ok && message.response.result?.durable === true,
    'WP08C3-SERVE-05c serve combat.undo 使用持久日志',
    JSON.stringify(message.response?.error || message.response?.result || ''));
  ok(!combat.getCombatState(state.host).edges[0]?.bake, 'WP08C3-SERVE-05d undo 后 bake 移除');

  message = await serve.handleProjectMessage(
    JSON.stringify({ id: 3, method: 'combat.redo', params: {} }),
    state,
    {},
  );
  state = message.state;
  ok(message.response?.ok && message.response.result?.durable === true,
    'WP08C3-SERVE-05e serve combat.redo 恢复事务',
    JSON.stringify(message.response?.error || message.response?.result || ''));
  ok(Boolean(combat.getCombatState(state.host).edges[0]?.bake), 'WP08C3-SERVE-05f redo 后 bake 恢复');
}

// 06：宏整体重应用会重建 id 集合，旧日志必须失效而不是错误撤销。
{
  const host = createHost();
  createPair(host);
  ok(host._w11CommandJournal.depth('w10Combat').undo === 1, 'WP08C3-MACRO-06a 前置日志存在');
  const macroText = host.exportMacroLanguage?.() || '';
  host.applyMacroTextPreservingScheduling(macroText);
  ok(host._w11CommandJournal === null
    || host._w11CommandJournal.depth('w10Combat').undo === 0,
    'WP08C3-MACRO-06b 宏重建后旧 W10 命令日志清空');
  const undo = mutations.undoCombatForHost(host);
  ok(undo.ok === false && undo.code === 'no-w10-history',
    'WP08C3-MACRO-06c 宏重建后不执行悬空逆操作');
}

if (failed) {
  console.error(`HAS FAILURE: ${passed}/${passed + failed}`);
  process.exit(1);
}
console.log(`ALL PASS: ${passed}/${passed + failed}`);
