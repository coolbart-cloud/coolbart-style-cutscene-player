#!/usr/bin/env node
/**
 * P-w11-cli-combat-align.mjs — W11 WP08-C
 *
 * 验证 W10 显式接触对齐已经接到 Node/CLI 与 project serve 长会话面。
 * 接触公式必须复用 js/combat-pair-service.mjs，CLI 只负责工程导入、参数解析、
 * 导出/重导入校验和进程边界，不得另写一套 φ×D 对齐公式。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const { CutPlayer } = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href));
const pairService = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-pair-service.mjs')).href));
const combatTiming = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/combat-playback.mjs')).href));
const headless = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/headless-cut-player.mjs')).href));
const serve = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib/cli-project-serve.mjs')).href));

CutPlayer.prototype._init = function initWp08cCliFixture() {};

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
const approx = (a, b, eps = 2e-3) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

function findNode(player, id) {
  for (const track of player.tracks || []) {
    const node = (track.nodes || []).find((item) => item.id === id);
    if (node) return { track, node };
  }
  return null;
}

function createProjectText({ defenseDuration = 1, defenseTime = 1 } = {}) {
  const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  player.tailDuration = 30;
  player.addTrack('hero', [-3, 0, 0]);
  player.addTrack('hero', [0, 0, 0]);
  const pair = pairService.applyCombatPair(player, {
    attackTrackId: 'A',
    defenseTrackId: 'B',
    attackType: 'thrust_step',
    defenseType: 'parry_kick',
    contactAt: 3.2,
    distance: 1.6,
    attackDuration: 5,
    defenseDuration,
  });
  if (!pair.ok) throw new Error(`fixture failed: ${JSON.stringify(pair.errors || pair.code)}`);

  const attackId = pair.attack.id;
  const defenseId = pair.defense.id;
  const edgeId = pair.edges[0].id;
  player.setNodeTime(attackId, 0);
  player.setNodeDuration(attackId, 5);
  player.setNodeTime(defenseId, defenseTime);
  player.setNodeDuration(defenseId, defenseDuration);
  player.setPlaybackPolicy(attackId, {
    mode: 'hold-tail',
    rate: 1,
    hitstopSeconds: 0.1,
    tail: 'hold-last',
  });
  combatTiming.syncCombatContacts(player);

  const defenseNode = findNode(player, defenseId).node;
  const defensePhase = combatTiming.resolveNodeCombatTiming({ ...defenseNode, time: 0 }, 'defense').phase;
  const expectedDefenseTime = 0.64 * 1.400033 - defensePhase * defenseDuration;
  const text = `${JSON.stringify(player.exportProjectDocument({ name: 'WP08-C CLI fixture' }), null, 2)}\n`;
  return { text, attackId, defenseId, edgeId, expectedDefenseTime };
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wp08c-cli-combat-'));
const inputPath = path.join(work, 'input.voxel.json');
const outputPath = path.join(work, 'aligned.voxel.json');
const badOutputPath = path.join(work, 'should-not-exist.voxel.json');
const fixture = createProjectText();
fs.writeFileSync(inputPath, fixture.text, 'utf8');

function runCli(args) {
  return spawnSync(process.execPath, [path.join(ROOT, 'cli.mjs'), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
  });
}

function parseJsonStdout(result) {
  try { return JSON.parse(result.stdout); } catch { return null; }
}

// CLI-01：只读 edge 发现命令。
{
  const res = runCli(['combat', 'edges', inputPath, '--json']);
  const body = parseJsonStdout(res);
  const edges = body?.result?.edges || body?.edges || [];
  ok(res.status === 0, 'WP08C-CLI-01a combat edges 退出码 0', `status=${res.status} stderr=${res.stderr}`);
  ok(Array.isArray(edges) && edges.some((edge) => edge.id === fixture.edgeId),
    'WP08C-CLI-01b 输出包含 W10 edge', JSON.stringify(body?.result || body || res.stdout).slice(0, 500));
  ok(edges[0]?.attackNodeId === fixture.attackId && edges[0]?.defenseNodeId === fixture.defenseId,
    'WP08C-CLI-01c edge 端点 id 正确');
}

// CLI-02：真实子进程执行防守对齐并导出可重导入工程。
{
  const res = runCli([
    'combat', 'align', inputPath,
    '--edge', fixture.edgeId,
    '--role', 'defense',
    '-o', outputPath,
    '--json',
  ]);
  ok(res.status === 0 && fs.existsSync(outputPath),
    'WP08C-CLI-02a combat align 成功并写出新工程', `status=${res.status} stderr=${res.stderr}`);
  ok(fs.readFileSync(inputPath, 'utf8') === fixture.text,
    'WP08C-CLI-02b 未显式 --in-place 时输入文件保持不变');

  const outputText = fs.existsSync(outputPath) ? fs.readFileSync(outputPath, 'utf8') : '';
  const reimport = outputText ? headless.createHeadlessCutPlayer(outputText) : null;
  const defenseNode = reimport ? findNode(reimport.player, fixture.defenseId)?.node : null;
  const edge = reimport?.player?._w10Combat?.edges?.find((item) => item.id === fixture.edgeId);
  ok(defenseNode && approx(defenseNode.time, fixture.expectedDefenseTime),
    'WP08C-CLI-02c 输出工程防守起点按 hold-tail 接触反推',
    JSON.stringify({ actual: defenseNode?.time, expected: fixture.expectedDefenseTime }));
  ok(edge && approx(edge.attackContactAt, 0.64 * 1.400033) && approx(edge.defenseContactAt, 0.64 * 1.400033),
    'WP08C-CLI-02d 输出工程 edge 两侧接触一致',
    JSON.stringify({ ac: edge?.attackContactAt, dc: edge?.defenseContactAt }));
}

// CLI-03：不可达对齐必须失败，且不能产生 -o 文件。
{
  const bad = createProjectText({ defenseDuration: 2, defenseTime: 1 });
  const badInput = path.join(work, 'negative.voxel.json');
  fs.writeFileSync(badInput, bad.text, 'utf8');
  const res = runCli([
    'combat', 'align', badInput,
    '--edge', bad.edgeId,
    '--role', 'defense',
    '-o', badOutputPath,
    '--json',
  ]);
  const body = parseJsonStdout(res);
  ok(res.status !== 0 && !fs.existsSync(badOutputPath),
    'WP08C-CLI-03a 负起点/重叠拒绝时 CLI 非零退出且不写输出', `status=${res.status}`);
  ok(/negative|before-zero|time-range|overlap|rejected/i.test(JSON.stringify(body || res.stderr || res.stdout)),
    'WP08C-CLI-03b 错误体保留可诊断 code/message', JSON.stringify(body?.error || body || res.stderr).slice(0, 500));
}

// SERVE-01：project serve 方法白名单与长会话执行。
{
  ok(serve.PROJECT_SERVE_METHODS.includes('combat.edges')
    && serve.PROJECT_SERVE_METHODS.includes('combat.align'),
    'WP08C-SERVE-01 PROJECT_SERVE_METHODS 暴露 combat.edges/combat.align');
  ok(serve.MUTATING_COMMANDS?.has?.('combat.align'),
    'WP08C-SERVE-02 combat.align 标记为变更命令');

  let state = serve.initProjectSessionState();
  let message = await serve.handleProjectMessage(
    JSON.stringify({ id: 1, method: 'project.open', params: { path: inputPath } }),
    state,
    { readFile: () => fixture.text },
  );
  state = message.state;
  ok(message.response?.ok === true, 'WP08C-SERVE-03 测试工程可在 serve 会话打开', JSON.stringify(message.response?.error || ''));

  message = await serve.handleProjectMessage(
    JSON.stringify({ id: 2, method: 'combat.edges', params: {} }),
    state,
    {},
  );
  state = message.state;
  const edges = message.response?.result?.edges || [];
  ok(message.response?.ok === true && edges.some((edge) => edge.id === fixture.edgeId),
    'WP08C-SERVE-04 combat.edges 返回 W10 edge', JSON.stringify(message.response?.error || ''));

  const beforeText = state.documentText;
  message = await serve.handleProjectMessage(
    JSON.stringify({
      id: 3,
      method: 'combat.align',
      params: { edgeId: fixture.edgeId, role: 'defense' },
    }),
    state,
    {},
  );
  state = message.state;
  const result = message.response?.result;
  ok(message.response?.ok === true && result?.applied === true,
    'WP08C-SERVE-05 combat.align 在同一 host 执行成功', JSON.stringify(message.response?.error || ''));
  ok(state.documentText !== beforeText && state.dirty === true,
    'WP08C-SERVE-06 对齐后导出文本变化且会话标记 dirty');
  const defenseNode = findNode(state.host, fixture.defenseId)?.node;
  ok(defenseNode && approx(defenseNode.time, fixture.expectedDefenseTime),
    'WP08C-SERVE-07 serve host 节点时间与 CLI/服务内核一致',
    JSON.stringify({ actual: defenseNode?.time, expected: fixture.expectedDefenseTime }));
}

// ARCH-01：CLI 适配层不得复制接触公式。
{
  const cliCombatPath = path.join(ROOT, 'lib/cli-combat.mjs');
  ok(fs.existsSync(cliCombatPath), 'WP08C-ARCH-01 存在独立 lib/cli-combat.mjs 适配模块');
  const src = fs.existsSync(cliCombatPath) ? fs.readFileSync(cliCombatPath, 'utf8') : '';
  ok(src.includes("from '../js/combat-pair-service.mjs?v=202612292140'")
    && /alignCombatEdgeContact\(/.test(src),
    'WP08C-ARCH-02 复用 combat-pair-service.alignCombatEdgeContact');
  ok(!/0\.64\s*\*\s*1\.400033|hitAt\s*\*\s*clipDuration|phase\s*\*\s*duration/.test(src),
    'WP08C-ARCH-03 CLI 适配层不复制接触/反推公式');
}

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);
