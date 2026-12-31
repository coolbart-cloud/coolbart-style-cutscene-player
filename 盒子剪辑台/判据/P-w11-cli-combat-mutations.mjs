#!/usr/bin/env node
/**
 * P-w11-cli-combat-mutations.mjs — W11 WP08-C2 第二纵切
 *
 * W10 combat 变更操作（建对/追加攻击/换轴/烘焙/清烘焙/撤销）必须在 Node/CLI/serve
 * 层复用 combat-pair-service 的同一事务与历史栈；CLI 适配层不得复制接触、烘焙或撤销公式。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const CLI_PATH = path.join(ROOT, 'cli.mjs');
const { CutPlayer } = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href));
const combat = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-pair-service.mjs')).href));
const mutations = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-combat-mutations.mjs')).href));
const { createHeadlessCutPlayer } = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/headless-cut-player.mjs')).href));
const serve = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-project-serve.mjs')).href));

CutPlayer.prototype._init = function initWp08c2CombatMutations() {};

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

function createHost(withThirdTrack = false) {
  const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  player.tailDuration = 30;
  player.addTrack('hero', [-3, 0, 0]);
  player.addTrack('hero', [0, 0, 0]);
  if (withThirdTrack) player.addTrack('hero', [3, 0, 0]);
  return player;
}

function createPair(player, overrides = {}) {
  return combat.applyCombatPair(player, {
    attackTrackId: 'A',
    defenseTrackId: 'B',
    attackType: 'thrust_step',
    defenseType: 'parry_kick',
    contactAt: 3.2,
    distance: 1.6,
    attackDuration: 5,
    defenseDuration: 8,
    ...overrides,
  });
}

function nodeCount(host) {
  return (host.tracks || []).reduce((sum, track) => sum + (track.nodes || []).length, 0);
}

// 01：host 适配函数存在且只做结果归一化，不另写业务规则。
for (const name of [
  'createCombatPairForHost',
  'appendCombatAttackForHost',
  'moveCombatEndpointForHost',
  'bakeCombatEdgeForHost',
  'clearCombatBakeForHost',
  'undoCombatForHost',
  'createCombatPairCommand',
  'appendCombatAttackCommand',
  'bakeCombatEdgeCommand',
  'clearCombatBakeCommand',
  'undoCombatCommand',
  'moveCombatEndpointCommand',
  'combatMutationHelp',
]) {
  ok(typeof mutations[name] === 'function', `WP08C2-COMBAT-01 ${name} 已导出`);
}

// 02：建对 host 结果可序列化摘要，不返回 undo 闭包/节点循环引用。
{
  const player = createHost();
  const result = mutations.createCombatPairForHost(player, {
    attackTrackId: 'A',
    defenseTrackId: 'B',
    attackType: 'thrust_step',
    defenseType: 'parry_kick',
    contactAt: 3.2,
    attackDuration: 5,
    defenseDuration: 8,
  });
  let serializable = true;
  try { JSON.stringify(result); } catch { serializable = false; }
  ok(result.ok === true && result.edgeId && result.attackNodeId && result.defenseNodeId,
    'WP08C2-COMBAT-02a create 返回稳定 id 摘要', JSON.stringify(result));
  ok(serializable, 'WP08C2-COMBAT-02b 摘要可 JSON 序列化（无 service undo 闭包）');
  ok(combat.getCombatState(player).edges.length === 1, 'WP08C2-COMBAT-02c service edge 已建立');
}

// 03：追加攻击复用 bridge；换轴拒绝同轨对手；烘焙/清烘焙/撤销沿同一历史栈。
{
  const player = createHost(true);
  const first = createPair(player);
  const edgeId = first.edges[0].id;
  const defenseId = first.defense.id;

  const appended = mutations.appendCombatAttackForHost(player, {
    attackTrackId: 'A',
    defenseNodeId: defenseId,
    attackType: 'thrust_step',
    contactAt: 5.6,
    attackDuration: 5,
  });
  ok(appended.ok === true && appended.edgeIds?.length >= 1,
    'WP08C2-COMBAT-03a appendAttack 返回新 edge 摘要', JSON.stringify(appended));
  ok(combat.getCombatState(player).edges.length === 2,
    'WP08C2-COMBAT-03b 一个防守承接两个攻击 edge');

  const moved = mutations.moveCombatEndpointForHost(player, {
    edgeId,
    role: 'attack',
    targetTrackId: 'C',
  });
  ok(moved.ok === true && moved.nodeId === first.attack.id && moved.targetTrackId === 'C',
    'WP08C2-COMBAT-03c moveEndpoint 成功并返回迁移摘要', JSON.stringify(moved));

  const badMove = mutations.moveCombatEndpointForHost(player, {
    edgeId,
    role: 'attack',
    targetTrackId: 'B',
  });
  ok(badMove.ok === false && badMove.code === 'target-track-is-combat-counterpart',
    'WP08C2-COMBAT-03d 移到对手轴被 service 拒绝', JSON.stringify(badMove));

  const baked = mutations.bakeCombatEdgeForHost(player, { edgeId });
  ok(baked.ok === true && baked.bakeKeys > 0,
    'WP08C2-COMBAT-03e bake 返回曲线关键帧计数', JSON.stringify(baked));
  ok(Boolean(combat.getCombatState(player).edges.find((edge) => edge.id === edgeId)?.bake),
    'WP08C2-COMBAT-03f bake 已写入 W10 sidecar');

  const cleared = mutations.clearCombatBakeForHost(player, { edgeId });
  ok(cleared.ok === true && cleared.changed === true,
    'WP08C2-COMBAT-03g clearBake 报告发生变更');
  ok(!combat.getCombatState(player).edges.find((edge) => edge.id === edgeId)?.bake,
    'WP08C2-COMBAT-03h bake 已清除');

  const undoClear = mutations.undoCombatForHost(player);
  ok(undoClear.ok === true && undoClear.kind === 'w10-offset-bake-clear',
    'WP08C2-COMBAT-03i undo 清烘焙回到清前事务', JSON.stringify(undoClear));
  ok(Boolean(combat.getCombatState(player).edges.find((edge) => edge.id === edgeId)?.bake),
    'WP08C2-COMBAT-03j 撤销清烘焙后曲线恢复');

  const undoBake = mutations.undoCombatForHost(player);
  ok(undoBake.ok === true && undoBake.kind === 'w10-offset-bake',
    'WP08C2-COMBAT-03k 再撤销回到烘焙前', JSON.stringify(undoBake));

  const undoMove = mutations.undoCombatForHost(player);
  ok(undoMove.ok === true && undoMove.kind === 'w10-endpoint-move',
    'WP08C2-COMBAT-03l 撤销换轴（LIFO：烘焙事务之后先回到换轴）', JSON.stringify(undoMove));

  const undoAppend = mutations.undoCombatForHost(player);
  ok(undoAppend.ok === true && undoAppend.kind === 'w10-attack-append',
    'WP08C2-COMBAT-03m 再撤销追加攻击', JSON.stringify(undoAppend));

  const undoCreate = mutations.undoCombatForHost(player);
  ok(undoCreate.ok === true && undoCreate.kind === 'w10-pair',
    'WP08C2-COMBAT-03n 最后撤销建对', JSON.stringify(undoCreate));
  ok(nodeCount(player) === 0 && combat.getCombatState(player).edges.length === 0,
    'WP08C2-COMBAT-03o 撤销建对后节点和 edge 均清空');

  const undoEmpty = mutations.undoCombatForHost(player);
  ok(undoEmpty.ok === false && undoEmpty.code === 'no-w10-history',
    'WP08C2-COMBAT-03p 空历史返回结构化错误');
}

// 04：未知 edge / 缺参不产生写结果。
{
  const player = createHost();
  const missing = mutations.bakeCombatEdgeForHost(player, { edgeId: 'w10-edge:nope' });
  ok(missing.ok === false && missing.code === 'w10-edge-not-found',
    'WP08C2-COMBAT-04a bake 未知 edge 被拒');
  const invalidCreate = mutations.createCombatPairForHost(player, { attackTrackId: 'A' });
  ok(invalidCreate.ok === false && invalidCreate.code === 'pair-tracks-required',
    'WP08C2-COMBAT-04b 缺防守轴不创建');
  ok(nodeCount(player) === 0, 'WP08C2-COMBAT-04c 失败后无节点写入');
}

// 05：一次性 CLI 子进程：create -> bake -> clear-bake -> undo，全部通过 -o 产物传递。
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp08c2-combat-cli-'));
  const inputPath = path.join(dir, 'empty.voxel.json');
  const createdPath = path.join(dir, 'created.voxel.json');
  const bakedPath = path.join(dir, 'baked.voxel.json');
  const clearedPath = path.join(dir, 'cleared.voxel.json');
  const undonePath = path.join(dir, 'undone.voxel.json');

  try {
    const emptyHost = createHost();
    fs.writeFileSync(inputPath, JSON.stringify(emptyHost.exportProjectDocument(), null, 2));

    const runCli = (args) => spawnSync(process.execPath, [CLI_PATH, 'combat', ...args], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    const parseJson = (text) => {
      try { return JSON.parse(text); } catch { return null; }
    };

    const createRun = runCli([
      'create', inputPath,
      '--attack-track', 'A', '--defense-track', 'B',
      '--attack-type', 'thrust_step', '--defense-type', 'parry_kick',
      '--contact', '3.2', '--attack-duration', '5', '--defense-duration', '8',
      '-o', createdPath, '--json',
    ]);
    const createJson = parseJson(createRun.stdout);
    ok(createRun.status === 0 && createJson?.ok && createJson.edgeId,
      'WP08C2-COMBAT-05a CLI combat create 成功',
      `${createRun.stderr}\n${createRun.stdout}`);

    const edgeId = createJson?.edgeId;
    const createdText = fs.readFileSync(createdPath, 'utf8');
    const createdVerify = createHeadlessCutPlayer(createdText);
    ok(createdVerify.imported?.ok
      && combat.getCombatState(createdVerify.player).edges.length === 1,
      'WP08C2-COMBAT-05b create 产物可重导入且含 edge');

    const bakeRun = runCli(['bake', createdPath, '--edge', edgeId, '-o', bakedPath, '--json']);
    const bakeJson = parseJson(bakeRun.stdout);
    ok(bakeRun.status === 0 && bakeJson?.ok && bakeJson.bakeKeys > 0,
      'WP08C2-COMBAT-05c CLI combat bake 成功',
      `${bakeRun.stderr}\n${bakeRun.stdout}`);

    const bakedVerify = createHeadlessCutPlayer(fs.readFileSync(bakedPath, 'utf8'));
    ok(Boolean(combat.getCombatState(bakedVerify.player).edges[0]?.bake),
      'WP08C2-COMBAT-05d bake 曲线进入导出工程');

    const clearRun = runCli(['clear-bake', bakedPath, '--edge', edgeId, '-o', clearedPath, '--json']);
    const clearJson = parseJson(clearRun.stdout);
    ok(clearRun.status === 0 && clearJson?.ok && clearJson.changed === true,
      'WP08C2-COMBAT-05e CLI clear-bake 成功', `${clearRun.stderr}\n${clearRun.stdout}`);

    const undoFreshRun = runCli(['undo', clearedPath, '-o', undonePath, '--json']);
    const undoFreshJson = parseJson(undoFreshRun.stdout);
    ok(undoFreshRun.status === 0
      && undoFreshJson?.ok === true
      && undoFreshJson?.historyKind === 'w10-offset-bake-clear'
      && undoFreshJson?.durable === true
      && fs.existsSync(undonePath),
      'WP08C2-COMBAT-05f 一次性 CLI 新进程可通过持久 W10 日志撤销 clear-bake',
      `${undoFreshRun.stderr}\n${undoFreshRun.stdout}`);

    const undoneVerify = createHeadlessCutPlayer(fs.readFileSync(undonePath, 'utf8'));
    ok(Boolean(combat.getCombatState(undoneVerify.player).edges[0]?.bake),
      'WP08C2-COMBAT-05g 跨进程 undo 后 bake 曲线恢复');

    const redonePath = path.join(dir, 'redone.json');
    const redoFreshRun = runCli(['redo', undonePath, '-o', redonePath, '--json']);
    const redoFreshJson = parseJson(redoFreshRun.stdout);
    ok(redoFreshRun.status === 0
      && redoFreshJson?.ok === true
      && redoFreshJson?.historyKind === 'w10-offset-bake-clear'
      && redoFreshJson?.durable === true,
      'WP08C2-COMBAT-05i 一次性 CLI 新进程可重做 clear-bake',
      `${redoFreshRun.stderr}\n${redoFreshRun.stdout}`);
    const redoneVerify = createHeadlessCutPlayer(fs.readFileSync(redonePath, 'utf8'));
    ok(!combat.getCombatState(redoneVerify.player).edges[0]?.bake,
      'WP08C2-COMBAT-05j 跨进程 redo 后 bake 再次清除');

    const noOutput = runCli(['bake', createdPath, '--edge', edgeId, '--json']);
    ok(noOutput.status === 2 && !fs.existsSync(path.join(dir, 'should-not-exist.json')),
      'WP08C2-COMBAT-05h 未给 -o/--in-place 时不写盘并以用法码退出');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// 06：project serve 变更方法登记，并在同一长会话内执行 bake -> undo。
{
  for (const method of [
    'combat.create',
    'combat.appendAttack',
    'combat.moveEndpoint',
    'combat.bake',
    'combat.clearBake',
    'combat.undo',
  ]) {
    ok(serve.PROJECT_SERVE_METHODS.includes(method) && serve.MUTATING_COMMANDS.has(method),
      `WP08C2-COMBAT-06 ${method} 已登记为变更型 serve 方法`);
  }

  const serveHost = createHost();
  const pair = createPair(serveHost);
  const edgeId = pair.edges[0].id;
  const projectText = JSON.stringify(serveHost.exportProjectDocument(), null, 2);

  let state = serve.initProjectSessionState();
  let message = await serve.handleProjectMessage(
    JSON.stringify({ id: 1, method: 'project.open', params: { path: 'memory.voxel.json' } }),
    state,
    { readFile: () => projectText },
  );
  state = message.state;
  ok(message.response?.ok === true,
    'WP08C2-COMBAT-06g serve 打开内存测试工程', JSON.stringify(message.response?.error || ''));

  message = await serve.handleProjectMessage(
    JSON.stringify({ id: 2, method: 'combat.bake', params: { edgeId } }),
    state,
    {},
  );
  state = message.state;
  ok(message.response?.ok === true && message.response.result?.bakeKeys > 0,
    'WP08C2-COMBAT-06h serve combat.bake 成功', JSON.stringify(message.response?.error || ''));
  ok(Boolean(combat.getCombatState(state.host).edges[0]?.bake),
    'WP08C2-COMBAT-06i serve host 已写入 bake');

  message = await serve.handleProjectMessage(
    JSON.stringify({ id: 3, method: 'combat.undo', params: {} }),
    state,
    {},
  );
  state = message.state;
  ok(message.response?.ok === true && message.response.result?.historyKind === 'w10-offset-bake',
    'WP08C2-COMBAT-06j serve combat.undo 在同一会话撤销 bake',
    JSON.stringify(message.response?.error || message.response?.result || ''));
  ok(!combat.getCombatState(state.host).edges[0]?.bake,
    'WP08C2-COMBAT-06k undo 后 serve host bake 已移除');
}

// 06b：真实 project serve 子进程 JSON-lines 长会话覆盖 combat 全变更链，并通过 saveAs 落盘复核。
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp08c2-combat-serve-'));
  const inputPath = path.join(dir, 'serve-empty.voxel.json');
  const savedPath = path.join(dir, 'serve-saved.voxel.json');
  let child = null;
  let fatal = null;
  let stderrText = '';
  let exitCode = null;

  try {
    const emptyHost = createHost(true);
    fs.writeFileSync(inputPath, JSON.stringify(emptyHost.exportProjectDocument(), null, 2));

    child = spawn(process.execPath, [CLI_PATH, 'project', 'serve'], {
      cwd: ROOT,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { stderrText += chunk; });
    const exitPromise = new Promise((resolve) => {
      child.on('exit', (code) => {
        exitCode = code;
        resolve(code);
      });
    });

    let stdoutBuffer = '';
    let requestSequence = 0;
    const pending = new Map();
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk;
      let newlineIndex = stdoutBuffer.indexOf('\n');
      while (newlineIndex >= 0) {
        const line = stdoutBuffer.slice(0, newlineIndex).trim();
        stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
        newlineIndex = stdoutBuffer.indexOf('\n');
        if (!line) continue;
        const message = JSON.parse(line);
        const waiter = pending.get(message.id);
        if (!waiter) continue;
        pending.delete(message.id);
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      }
    });

    const call = (method, params = {}) => new Promise((resolve, reject) => {
      requestSequence += 1;
      const id = `wp08c2-e2e-${requestSequence}`;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`project serve 请求超时: ${method}`));
      }, 30000);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });

    const ping = await call('ping');
    ok(ping.ok === true && ping.result?.pong === true,
      'WP08C2-SERVE-E2E-01 真实 project serve JSON-lines ping 成功',
      stderrText);

    const opened = await call('project.open', { path: inputPath });
    ok(opened.ok === true && opened.result?.open === true,
      'WP08C2-SERVE-E2E-02 长会话打开临时工程', JSON.stringify(opened.error || ''));

    const created = await call('combat.create', {
      attackTrackId: 'A',
      defenseTrackId: 'B',
      attackType: 'thrust_step',
      defenseType: 'parry_kick',
      contactAt: 3.2,
      distance: 1.6,
      attackDuration: 5,
      defenseDuration: 8,
    });
    const edgeId = created.result?.edgeId;
    const defenseNodeId = created.result?.defenseNodeId;
    const attackNodeId = created.result?.attackNodeId;
    ok(created.ok === true && edgeId && defenseNodeId && attackNodeId,
      'WP08C2-SERVE-E2E-03 长会话 combat.create 返回稳定 id',
      JSON.stringify(created.error || created.result || ''));

    const appended = await call('combat.appendAttack', {
      attackTrackId: 'A',
      defenseNodeId,
      attackType: 'thrust_step',
      contactAt: 5.6,
      attackDuration: 5,
    });
    ok(appended.ok === true && Array.isArray(appended.result?.edgeIds),
      'WP08C2-SERVE-E2E-04 同会话 combat.appendAttack 成功',
      JSON.stringify(appended.error || appended.result || ''));

    const moved = await call('combat.moveEndpoint', {
      edgeId,
      role: 'attack',
      targetTrackId: 'C',
    });
    ok(moved.ok === true && moved.result?.targetTrackId === 'C',
      'WP08C2-SERVE-E2E-05 combat.moveEndpoint 换轴到 C 成功',
      JSON.stringify(moved.error || moved.result || ''));

    const baked = await call('combat.bake', { edgeId });
    ok(baked.ok === true && baked.result?.bakeKeys > 0,
      'WP08C2-SERVE-E2E-06 combat.bake 返回曲线计数',
      JSON.stringify(baked.error || baked.result || ''));

    const cleared = await call('combat.clearBake', { edgeId });
    ok(cleared.ok === true && cleared.result?.changed === true,
      'WP08C2-SERVE-E2E-07 combat.clearBake 成功',
      JSON.stringify(cleared.error || cleared.result || ''));

    const undone = await call('combat.undo', {});
    ok(undone.ok === true && undone.result?.historyKind === 'w10-offset-bake-clear',
      'WP08C2-SERVE-E2E-08 同会话 combat.undo 撤销 clearBake 并恢复烘焙',
      JSON.stringify(undone.error || undone.result || ''));

    const edges = await call('combat.edges', {});
    ok(edges.ok === true && Array.isArray(edges.result?.edges) && edges.result.edges.length === 2,
      'WP08C2-SERVE-E2E-09 combat.edges 读到建对+追加后的 2 条 edge',
      JSON.stringify(edges.error || edges.result || ''));

    const saved = await call('project.saveAs', { path: savedPath });
    ok(saved.ok === true && fs.existsSync(savedPath),
      'WP08C2-SERVE-E2E-10 project.saveAs 在变更后原子落盘',
      JSON.stringify(saved.error || saved.result || ''));

    const closed = await call('project.close', {});
    ok(closed.ok === true && closed.result?.closed === true,
      'WP08C2-SERVE-E2E-11 project.close 正常结束会话');

    child.stdin.end();
    await exitPromise;
    ok(exitCode === 0,
      'WP08C2-SERVE-E2E-12 EOF/close 后 project serve 退出码为 0',
      `exit=${exitCode}\n${stderrText}`);

    const savedText = fs.readFileSync(savedPath, 'utf8');
    const verify = createHeadlessCutPlayer(savedText);
    const savedCombat = combat.getCombatState(verify.player);
    const movedTrack = verify.player.tracks.find((tr) => tr.id === 'C' || tr.characterId === 'C');
    const trackA = verify.player.tracks.find((tr) => tr.id === 'A' || tr.characterId === 'A');
    const trackB = verify.player.tracks.find((tr) => tr.id === 'B' || tr.characterId === 'B');
    const movedEdge = savedCombat.edges.find((edge) => edge.id === edgeId);

    ok(verify.imported?.ok === true && savedCombat.edges.length === 2,
      'WP08C2-SERVE-E2E-13 保存文件可重导入且保留 2 条 W10 edge',
      JSON.stringify(verify.imported?.error || savedCombat.edges.length));
    ok(Boolean(movedEdge?.bake),
      'WP08C2-SERVE-E2E-14 undo clearBake 恢复的 bake 已进入保存工程');
    ok(movedTrack?.nodes?.some((n) => n.id === attackNodeId),
      'WP08C2-SERVE-E2E-15 moveEndpoint 后的攻击节点保存在 C 轴');
    ok(!trackA?.nodes?.some((n) => n.id === attackNodeId),
      'WP08C2-SERVE-E2E-16 原 A 轴不再保留已迁移攻击节点');
    ok(trackB?.nodes?.some((n) => n.id === defenseNodeId),
      'WP08C2-SERVE-E2E-17 防守节点仍在 B 轴');
  } catch (error) {
    fatal = error;
  } finally {
    if (child && exitCode === null) {
      try { child.kill(); } catch { /* 判据失败路径只负责回收子进程 */ }
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }

  ok(!fatal,
    'WP08C2-SERVE-E2E-00 真实 project serve 长会话无未捕获异常',
    `${fatal?.stack || fatal || ''}\n${stderrText}`);
}


// 07：CLI 主命令与架构复用静态断言。
{
  const cliSource = fs.readFileSync(path.join(ROOT, 'cli.mjs'), 'utf8');
  for (const symbol of [
    'createCombatPairCommand',
    'appendCombatAttackCommand',
    'bakeCombatEdgeCommand',
    'clearCombatBakeCommand',
    'undoCombatCommand',
    'moveCombatEndpointCommand',
  ]) {
    ok(cliSource.includes(symbol), `WP08C2-COMBAT-07 cli.mjs 接入 ${symbol}`);
  }

  const adapterSource = fs.readFileSync(
    path.join(ROOT, 'lib/cli-combat-mutations.mjs'),
    'utf8',
  );
  for (const usage of [
    'combat create',
    'combat append',
    'combat bake',
    'combat clear-bake',
    'combat undo',
    'combat move-endpoint',
  ]) {
    ok(adapterSource.includes(usage), `WP08C2-COMBAT-07 帮助文本包含 ${usage}`);
  }
  ok(/from '\.\.\/js\/combat-pair-service\.mjs(?:\?v=[^']*)?'/.test(adapterSource)
    && !/function buildCombatEdgeBake|contactAtForNode\s*=/.test(adapterSource),
    'WP08C2-COMBAT-07g 适配层只导入 service，不复制烘焙/接触公式');
}

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
