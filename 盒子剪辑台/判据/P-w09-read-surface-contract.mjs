/**
 * P-w09-read-surface-contract.mjs — WP09-F 诊断投影契约判据。
 *
 * 防止 WP09-D 的内核诊断再次卡在“merge 结果里有、AI 读面里没有”：
 *  1 内核冲突必须产生聚合 warning（node-scheduling-conflict）；
 *  2 summarizeSidecarMerge 白名单必须投影全部冲突诊断键；
 *  3 真实 CLI `project inspect --json` 子进程必须透出 conflicts 与 SIDECAR warning；
 *  4 serve `project.open` 必须返回 schedulingDiagnostics；
 *  5 人类可读 inspect 输出包含冲突行。
 *
 * 写临时目录（工程/宏），不碰仓库内文件。
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'cli.mjs');
const FIXTURE = path.join(ROOT, 'docs', 'w10-evidence', 'fixtures', 'w10-browser-bake-save.voxel.json');

const { mergeSchedulingSidecar, extractSchedulingSidecar } =
  await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js', 'interchange', 'project-document.mjs')).href));
const { summarizeSidecarMerge } =
  await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib', 'cli-project.mjs')).href));
const { createHeadlessCutPlayer } =
  await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib', 'headless-cut-player.mjs')).href));

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

function hostWithDuration(duration, withPlayback = true) {
  const n1 = { id: 'n1', time: 4, duration, type: 'throw_light', target: 'B' };
  if (withPlayback) n1.playback = { mode: 'hold-tail', rate: 1 };
  return {
    tracks: [{ id: 'A', nodes: [n1, { id: 'n2', time: 6, duration: 1, type: 'parry_kick' }] }],
    cameraTrack: { id: 'cam', nodes: [] },
    subtitles: [],
  };
}

// ── 1. 内核聚合 warning ──
{
  const old = hostWithDuration(2);
  const sidecar = extractSchedulingSidecar(old);
  const r = mergeSchedulingSidecar(hostWithDuration(3), sidecar);
  ok('1 存在冲突', r.conflictCount === 1);
  ok('1 warnings 含 node-scheduling-conflict',
    Array.isArray(r.warnings) && r.warnings.includes('node-scheduling-conflict'),
  JSON.stringify(r.warnings));

  const silent = mergeSchedulingSidecar(hostWithDuration(3), sidecar, { reportConflicts: false });
  ok('1 reportConflicts:false 不重复 warning',
    !silent.warnings.includes('node-scheduling-conflict'));
}

// ── 2. 投影白名单契约：内核诊断键必须全部出现在 summarize 输出 ──
{
  const old = hostWithDuration(2);
  const sidecar = extractSchedulingSidecar(old);
  const merge = mergeSchedulingSidecar(hostWithDuration(3), sidecar, { onConflict: 'drop-sidecar' });
  const summary = summarizeSidecarMerge(merge);
  const requiredKeys = [
    'onConflict', 'conflictCount', 'conflicts', 'droppedSidecarNodeIds', 'warnings',
  ];
  for (const key of requiredKeys) {
    ok(`2 summarize 投影 ${key}`, Object.prototype.hasOwnProperty.call(summary, key));
  }
  ok('2 投影值与内核一致',
    summary.conflictCount === merge.conflictCount
    && summary.onConflict === 'drop-sidecar'
    && summary.conflicts[0]?.kind === 'node-scheduling-drift'
    && summary.droppedSidecarNodeIds.includes('n1')
    && summary.warnings.includes('node-scheduling-conflict'),
  JSON.stringify({ c: summary.conflictCount, w: summary.warnings, d: summary.droppedSidecarNodeIds }));
  ok('2 null 安全', summarizeSidecarMerge(null) === null);
}

// ── 3/4/5. 真实工程：宏 dur 已改、sidecar 仍是旧时序 ──
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wp09f-readsurface-'));
const driftProj = path.join(tmp, 'drift.voxel.json');

{
  const fixtureText = fs.readFileSync(FIXTURE, 'utf8');
  const doc = JSON.parse(fixtureText);
  const imported = createHeadlessCutPlayer(fixtureText);
  assert.ok(imported.imported?.ok, '夹具可导入');
  const node = imported.player.tracks.flatMap((t) => t.nodes).find((n) => n.type === 'throw_light');
  assert.ok(node, '找到 throw_light');
  node.playback = { mode: 'hold-tail', rate: 1 };
  const extracted = extractSchedulingSidecar(imported.player);
  assert.ok(extracted.nodes.find((n) => n.id === node.id)?.timingSig, '抽取 timingSig');

  // 宏文本改成 dur=3，sidecar 保持 dur=2 签名 → 打开即漂移。
  const lineRe = new RegExp(`(^[^\\n]*nid=${node.id}[^\\n]*?dur=)2(\\b)`, 'm');
  assert.ok(lineRe.test(doc.macroText), '宏行匹配 dur=2');
  doc.macroText = doc.macroText.replace(lineRe, '$13$2');
  doc.sidecar = { ...(doc.sidecar || {}), ...extracted, nodes: extracted.nodes };
  fs.writeFileSync(driftProj, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
}

function runCli(args) {
  return execFileSync(process.execPath, [CLI, ...args], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
}

// ── 3. CLI inspect JSON ──
const inspect = JSON.parse(runCli(['project', 'inspect', driftProj, '--json']));
ok('3 inspect ok（冲突是警告不是结构错误）', inspect.ok === true, JSON.stringify(inspect.errors));
ok('3 sidecarMerge.conflictCount>=1',
  (inspect.sidecarMerge?.conflictCount || 0) >= 1,
JSON.stringify(inspect.sidecarMerge && {
  c: inspect.sidecarMerge.conflictCount,
  w: inspect.sidecarMerge.warnings,
}));
const c0 = inspect.sidecarMerge.conflicts[0];
ok('3 冲突结构经 inspect 完整透出',
  c0.kind === 'node-scheduling-drift'
  && Array.isArray(c0.timingChanges)
  && c0.affected.includes('playback'),
JSON.stringify(c0));
ok('3 warnings 含 SIDECAR_MERGE_WARNING/node-scheduling-conflict',
  Array.isArray(inspect.warnings)
  && inspect.warnings.some((w) => w.code === 'SIDECAR_MERGE_WARNING'
    && String(w.message).includes('node-scheduling-conflict')),
JSON.stringify(inspect.warnings));

// ── 5. 人类可读输出 ──
const human = runCli(['project', 'inspect', driftProj]);
ok('5 人类输出含时序冲突行', human.includes('时序冲突'), human.slice(0, 400));

// ── 4. serve project.open schedulingDiagnostics ──
function serveOpen() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, 'project', 'serve'], { cwd: ROOT });
    let buf = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('serve 超时')); }, 30000);
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id === 1) {
          clearTimeout(timer); child.kill();
          resolve(msg);
        }
      }
    });
    child.stderr.on('data', () => {});
    child.on('error', reject);
    child.stdin.write(`${JSON.stringify({ id: 1, method: 'project.open', params: { path: driftProj } })}\n`);
  });
}
const openMsg = await serveOpen();
ok('4 serve open ok', openMsg.ok === true, openMsg.error?.message);
const diag = openMsg.result?.schedulingDiagnostics;
ok('4 schedulingDiagnostics 存在且冲突数一致',
  diag && diag.conflictCount === inspect.sidecarMerge.conflictCount
  && Array.isArray(diag.conflicts) && diag.conflicts[0]?.kind === 'node-scheduling-drift'
  && Array.isArray(diag.droppedSidecarNodeIds),
JSON.stringify(diag && { c: diag.conflictCount, d: diag.droppedSidecarNodeIds }));

console.log(`P-w09-read-surface-contract: ${passed}/${passed} passed`);
