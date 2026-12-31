/**
 * WP19-8：独立子进程 E2E（不依赖已存在的 5010 服务）。
 * 1) 用随机空闲端口启动 server.mjs 子进程，HTTP 读取页面与关键模块；
 * 2) 用子进程启动 `cli.mjs project serve`，经 JSON-lines 打开工程、macro.reapply pipeline，
 *    断言响应里的 durationLedger 与随后 timeline.describe 读回一致。
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? `: ${detail}` : ''}`);
  passed += 1;
  console.log(`PASS ${name}`);
}
function eq(name, actual, expected) {
  assert.equal(actual, expected, `${name}: expected ${expected}, got ${actual}`);
  passed += 1;
  console.log(`PASS ${name}`);
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

async function fetchText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  return { status: res.status, text: await res.text() };
}

async function stopChild(proc) {
  if (!proc || proc.killed) return;
  try { proc.kill(); } catch { /* ignore */ }
  await Promise.race([
    new Promise((resolve) => proc.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);
}

async function startHttpServer() {
  const port = await getFreePort();
  const proc = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, DEPLOY_RUN_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  proc.stdout.on('data', (chunk) => { out += chunk; });
  proc.stderr.on('data', (chunk) => { err += chunk; });
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (proc.exitCode != null) throw new Error(`server.mjs exited ${proc.exitCode}: ${out} ${err}`);
    try {
      const res = await fetchText(`http://127.0.0.1:${port}/api/health`);
      if (res.status === 200) return { port, proc };
    } catch { /* not ready */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  await stopChild(proc);
  throw new Error(`server.mjs not ready: ${out} ${err}`);
}

async function startProjectServe() {
  const serveArgv = 'cli.mjs project serve'.split(' ');
  const proc = spawn(process.execPath, serveArgv, {
    cwd: ROOT,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buf = '';
  let stderr = '';
  const pending = new Map();
  proc.stderr.on('data', (chunk) => { stderr += chunk; });
  proc.stdout.on('data', (chunk) => {
    buf += chunk;
    let idx = buf.indexOf('\n');
    while (idx >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      if (line.trim()) {
        try {
          const msg = JSON.parse(line);
          const resolve = pending.get(msg.id);
          if (resolve) {
            pending.delete(msg.id);
            resolve(msg);
          }
        } catch { /* ignore non-json line */ }
      }
      idx = buf.indexOf('\n');
    }
  });
  function rpc(id, method, params = {}) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`project serve timeout: ${method}; stderr=${stderr.slice(0, 400)}`));
      }, 20000);
      pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
      proc.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  }
  return { proc, rpc, stderr: () => stderr };
}

let httpSrv = null;
let projectProc = null;
try {
  httpSrv = await startHttpServer();
  const base = `http://127.0.0.1:${httpSrv.port}`;
  const health = await fetchText(`${base}/api/health`);
  ok('HTTP 子进程 /api/health 返回 200 且 ok', health.status === 200 && /"ok":true/.test(health.text), health.text.slice(0, 120));
  const page = await fetchText(`${base}/cut-player.html?rev=wp19-8-http-e2e`);
  ok('HTTP 子进程 cut-player.html 返回 200', page.status === 200 && page.text.includes('w9DurationLedger'));
  const bridgeModule = await fetchText(`${base}/js/macro-apply-stage-bridge.mjs`);
  ok('HTTP 子进程提供最新桥接模块（含 noteHostTimingBatchApplied）',
    bridgeModule.status === 200 && bridgeModule.text.includes('noteHostTimingBatchApplied'));
  const coverageModule = await fetchText(`${base}/js/coverage-auto-orchestration.mjs`);
  ok('HTTP 子进程提供最新覆盖编排（含跨 scope 清扫）',
    coverageModule.status === 200 && coverageModule.text.includes('matchedScopeIds'));

  projectProc = await startProjectServe();
  const ping = await projectProc.rpc(1, 'ping');
  ok('project serve 子进程 ping 成功', ping.ok === true && ping.result?.kind === 'voxel-project');
  const open = await projectProc.rpc(2, 'project.open', {
    path: 'docs/w11-evidence/fixtures/wp19-browser-applied-20261226.voxel.json',
  });
  ok('project serve 子进程打开工程成功', open.ok === true && open.result?.open === true);
  // WP39-A2：武器动作不再充当对白承载；本判据验 HTTP/serve 时长链路，夹具动作替换为同样 keyed 但非战斗的 combo。
  const macroText = fs.readFileSync(
    path.join(ROOT, 'docs/w11-evidence/fixtures/wp19-6-case2-keyed.macro.txt'),
    'utf8',
  ).replace(/thrust_step/g, 'combo');
  const reapply = await projectProc.rpc(3, 'macro.reapply', {
    macroText,
    pipeline: true,
    atomic: true,
    confirm: true,
    allowOverwriteManual: true,
    convergeId: 'g1',
  });
  const result = reapply.result;
  ok('project serve macro.reapply 子进程调用成功', reapply.ok === true && result?.ok === true);
  eq('project serve pipeline 完成', result?.pipeline?.mode, 'completed');
  eq('project serve 顶层 durationLedger schema 正确',
    result?.durationLedger?.schema, 'voxel.wp19-duration-ledger/v1');
  eq('project serve keyed hold-tail 账本计数 1',
    result?.durationLedger?.summary?.holdTailCount, 1);
  eq('project serve coverage 账本计数 1',
    result?.durationLedger?.summary?.coverageBoundaryWriteCount, 1);
  const ledgerItems = result?.durationLedger?.items || [];
  const thrustItem = ledgerItems.find((item) =>
    item?.plannedOperations?.some((op) => op.op === 'timing.holdNodeTail' && op.duration === 5.2));
  ok('project serve 账本含 combo hold-tail 目标 5.2', Boolean(thrustItem),
    JSON.stringify(ledgerItems.map((item) => [item.id, item.writer, item.plannedOperations])));

  const describe = await projectProc.rpc(4, 'timeline.describe', {});
  const trackNodes = describe.result?.tracks?.flatMap((track) => track.nodes || []) || [];
  const thrust = trackNodes.find((node) => node.name === 'combo');
  eq('project serve timeline.describe 动作时长 5.2', thrust?.effective?.duration, 5.2);
  eq('project serve timeline.describe 时长来源显式',
    thrust?.effective?.durationSource, 'explicit-action-duration');

  console.log(`PASS P-w19-8-http-serve-subprocess: ${passed}/${passed}`);
} finally {
  await stopChild(projectProc?.proc);
  await stopChild(httpSrv?.proc);
}