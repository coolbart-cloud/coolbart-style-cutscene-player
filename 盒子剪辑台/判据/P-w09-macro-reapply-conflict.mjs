/**
 * P-w09-macro-reapply-conflict.mjs — WP09-D 宏重应用时序冲突检测判据。
 *
 * 覆盖工单 25 的 10 组要求（第 10 组回归由关联链日志与 manifest 基线保证）：
 *  1 时序一致无冲突且恢复；2 时长漂移+playback 报告且默认仍恢复；
 *  3 W10 edge/bake 附着；4 drop-sidecar 跳过字段但不删 edge；
 *  5 消失节点走 missing；6 新节点不冲突；7 旧无 timingSig 记录不误报；
 *  8 CLI 子进程 reapply + 落盘 validate；9 serve 与 CLI 同名字段一致。
 *
 * 与原工单的事实修正：actionFingerprint 不含 duration，时长漂移由独立
 * timingSig 检测，冲突 kind 为 node-scheduling-drift（含 identityFingerprintChanged）。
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

const docMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js', 'interchange', 'project-document.mjs')).href));
const {
  mergeSchedulingSidecar,
  extractSchedulingSidecar,
  actionFingerprint,
} = docMod;
const { createHeadlessCutPlayer } =
  await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'lib', 'headless-cut-player.mjs')).href));

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

function twoNodeHost(duration = 2, withPlayback = false) {
  const n1 = { id: 'n1', time: 4, duration, type: 'throw_light', target: 'B' };
  if (withPlayback) n1.playback = { mode: 'hold-tail', rate: 1 };
  return {
    tracks: [{ id: 'A', nodes: [n1, { id: 'n2', time: 6, duration: 1, type: 'parry_kick' }] }],
    cameraTrack: { id: 'cam', nodes: [] },
    subtitles: [],
  };
}

function sidecarWithPlayback(oldDuration = 2, extra = {}) {
  const old = twoNodeHost(oldDuration, true);
  const sidecar = extractSchedulingSidecar(old);
  return { sidecar, old };
}

// ── 1. 时序一致：无冲突，playback 恢复 ──
{
  const { sidecar } = sidecarWithPlayback(2);
  const host = twoNodeHost(2);
  const r = mergeSchedulingSidecar(host, sidecar);
  ok('1 无冲突', r.conflictCount === 0 && Array.isArray(r.conflicts) && r.conflicts.length === 0);
  ok('1 playback 恢复', host.tracks[0].nodes[0].playback?.mode === 'hold-tail');
  ok('1 默认策略 report-only', r.onConflict === 'report-only' && r.droppedSidecarNodeIds.length === 0);
}

// ── 2. 时长漂移 + playback：报告且默认仍恢复 ──
{
  const { sidecar } = sidecarWithPlayback(2);
  const host = twoNodeHost(3);
  const r = mergeSchedulingSidecar(host, sidecar);
  ok('2 恰好 1 条冲突', r.conflictCount === 1, JSON.stringify(r.conflicts?.map((c) => c.kind)));
  const c = r.conflicts[0];
  ok('2 kind/节点/时序', c.kind === 'node-scheduling-drift'
    && c.storedNodeId === 'n1' && c.nodeId === 'n1'
    && c.timingChanges.includes('duration')
    && c.storedTiming.duration === 2 && c.currentTiming.duration === 3);
  ok('2 playback 附着与 affected', c.attachedSidecar.playback === true
    && c.affected.includes('playback'));
  ok('2 report-only 仍恢复 playback', host.tracks[0].nodes[0].playback?.mode === 'hold-tail');
}

// ── 3. W10 edge/bake 附着 ──
{
  const { sidecar } = sidecarWithPlayback(2);
  sidecar.w10Combat = {
    schema: 'voxel.w10-combat/v1',
    edges: [{
      id: 'e1', attackNodeId: 'n1', defenseNodeId: 'n2',
      bake: { curves: { attack: [1] } },
    }],
    bridges: [],
  };
  const host = twoNodeHost(3);
  const r = mergeSchedulingSidecar(host, sidecar);
  const c = r.conflicts.find((x) => x.storedNodeId === 'n1');
  ok('3 w10 affected/edges/bake', c.affected.includes('w10Combat')
    && Array.isArray(c.attachedSidecar.w10Edges)
    && c.attachedSidecar.w10Edges.includes('e1')
    && c.attachedSidecar.w10Bake === true,
  JSON.stringify(c?.attachedSidecar));
  ok('3 w10 状态仍合并（不自动删 edge）', host._w10Combat?.edges?.length === 1);
}

// ── 4. drop-sidecar：跳过节点字段，冲突仍在，edge 不删 ──
{
  const { sidecar } = sidecarWithPlayback(2);
  sidecar.w10Combat = {
    schema: 'voxel.w10-combat/v1',
    edges: [{ id: 'e1', attackNodeId: 'n1', defenseNodeId: 'n2' }],
    bridges: [],
  };
  const host = twoNodeHost(3); // 模拟宏重建：新节点不带 playback
  const r = mergeSchedulingSidecar(host, sidecar, { onConflict: 'drop-sidecar' });
  ok('4 冲突仍报告', r.conflictCount === 1);
  ok('4 节点 playback 未恢复', host.tracks[0].nodes[0].playback === undefined);
  ok('4 dropped 列表含当前节点', r.droppedSidecarNodeIds.includes('n1'));
  ok('4 W10 edge 未被删除', host._w10Combat?.edges?.length === 1);
}

// ── 5. 宏中消失的节点：missing，不进 conflicts ──
{
  const { sidecar } = sidecarWithPlayback(2);
  const host = {
    tracks: [{ id: 'A', nodes: [{ id: 'n2', time: 6, duration: 1, type: 'parry_kick' }] }],
    cameraTrack: { nodes: [] }, subtitles: [],
  };
  const r = mergeSchedulingSidecar(host, sidecar);
  ok('5 进 missingNodeIds', r.missingNodeIds.includes('n1'));
  ok('5 不进 conflicts', r.conflictCount === 0);
}

// ── 6. 新宏新增节点：无 sidecar 记录，不冲突 ──
{
  const { sidecar } = sidecarWithPlayback(2);
  const host = twoNodeHost(2);
  host.tracks[0].nodes.push({ id: 'n3', time: 9, duration: 1, type: 'block' });
  const r = mergeSchedulingSidecar(host, sidecar);
  ok('6 新增节点不产生冲突', r.conflicts.every((c) => c.storedNodeId !== 'n3'));
}

// ── 7. 旧格式记录（无 timingSig）：不误报、不崩 ──
{
  const legacySidecar = {
    schema: 'voxel.project-sidecar/v1',
    nodes: [{
      id: 'n1',
      fp: actionFingerprint('A', { time: 4, type: 'throw_light', target: 'B' }),
      playback: { mode: 'hold-tail', rate: 1 },
    }],
  };
  const host = twoNodeHost(3); // 时长确实变了，但旧 sidecar 无签名
  let r;
  assert.doesNotThrow(() => { r = mergeSchedulingSidecar(host, legacySidecar); });
  ok('7 无 timingSig 不误报冲突', r.conflictCount === 0);
  ok('7 仍按白名单恢复 playback', host.tracks[0].nodes[0].playback?.mode === 'hold-tail');
}

// ── 8/9 需要真实工程与 CLI/serve 子进程 ──
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wp09d-conflict-'));
const projPath = path.join(tmp, 'proj.voxel.json');
const macroPath = path.join(tmp, 'edited.macro');
const outReport = path.join(tmp, 'out-report.json');
const outDrop = path.join(tmp, 'out-drop.json');

const fixtureText = fs.readFileSync(FIXTURE, 'utf8');
const fixtureDoc = JSON.parse(fixtureText);
{
  const imported = createHeadlessCutPlayer(fixtureText);
  assert.ok(imported.imported?.ok, '夹具可导入');
  const player = imported.player;
  const node = player.tracks.flatMap((t) => t.nodes).find((n) => n.type === 'throw_light');
  assert.ok(node, '找到 throw_light 节点');
  node.playback = { mode: 'hold-tail', rate: 1 };
  const extracted = extractSchedulingSidecar(player);
  assert.equal(extracted.nodes.length >= 1, true);
  const record = extracted.nodes.find((x) => x.id === node.id);
  assert.ok(record?.timingSig && record.playback, '抽取含 timingSig/playback');

  fixtureDoc.sidecar = {
    ...(fixtureDoc.sidecar || {}),
    ...extracted,
    nodes: extracted.nodes,
  };
  fs.writeFileSync(projPath, `${JSON.stringify(fixtureDoc, null, 2)}\n`, 'utf8');

  // 外部人类编辑：把该 nid 行的 dur=2 改为 dur=3。
  const macroText = fixtureDoc.macroText;
  const lineRe = new RegExp(`(^[^\\n]*nid=${node.id}[^\\n]*?dur=)2(\\b)`, 'm');
  assert.ok(lineRe.test(macroText), '宏行含 nid 与 dur=2');
  fs.writeFileSync(macroPath, macroText.replace(lineRe, '$13$2'), 'utf8');
}

function runCli(args) {
  return execFileSync(process.execPath, [CLI, ...args], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
}

// ── 8. CLI report-only ──
const reportStdout = runCli([
  'project', 'reapply-macro', projPath, macroPath, '-o', outReport, '--json',
]);
const reportReceipt = JSON.parse(reportStdout);
ok('8 CLI ok 且落盘', reportReceipt.ok === true && fs.existsSync(outReport));
ok('8 顶层 conflicts 与 sidecar.conflicts 同名',
  Array.isArray(reportReceipt.conflicts)
  && JSON.stringify(reportReceipt.conflicts) === JSON.stringify(reportReceipt.sidecar.conflicts));
const cliConflict = reportReceipt.conflicts[0];
ok('8 冲突为时长漂移且附着 playback',
  reportReceipt.conflictCount >= 1
  && cliConflict.kind === 'node-scheduling-drift'
  && cliConflict.timingChanges.includes('duration')
  && cliConflict.affected.includes('playback'),
JSON.stringify(cliConflict));

const validateOut = JSON.parse(runCli(['project', 'validate', outReport, '--json']));
ok('8 落盘工程可 validate', validateOut.ok === true);

// ── 8b. CLI drop-sidecar ──
const dropStdout = runCli([
  'project', 'reapply-macro', projPath, macroPath,
  '--on-conflict', 'drop-sidecar', '-o', outDrop, '--json',
]);
const dropReceipt = JSON.parse(dropStdout);
ok('8b drop 回执策略/dropped', dropReceipt.onConflict === 'drop-sidecar'
  && dropReceipt.conflictCount >= 1
  && dropReceipt.droppedSidecarNodeIds.length >= 1
  && dropReceipt.droppedSidecarNodeIds.includes(cliConflict.nodeId));
const dropDoc = JSON.parse(fs.readFileSync(outDrop, 'utf8'));
const dropNodes = dropDoc.sidecar?.nodes || [];
const restored = dropNodes.find((n) => n.id === cliConflict.storedNodeId && n.playback);
ok('8b 落盘 sidecar 不含被 drop 的 playback', !restored, restored ? JSON.stringify(restored.playback) : '');
const validateDrop = JSON.parse(runCli(['project', 'validate', outDrop, '--json']));
ok('8b drop 落盘仍可 validate', validateDrop.ok === true);

// ── 9. serve 与 CLI 同名字段一致 ──
function serveReapply() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, 'project', 'serve'], { cwd: ROOT });
    let buf = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('serve 超时')); }, 30000);
    const send = (obj) => child.stdin.write(`${JSON.stringify(obj)}\n`);
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id === 1 && msg.ok) {
          send({ id: 2, method: 'macro.reapply', params: { macroText: fs.readFileSync(macroPath, 'utf8') } });
        }
        if (msg.id === 2) {
          clearTimeout(timer); child.kill();
          resolve(msg);
        }
      }
    });
    child.stderr.on('data', () => {});
    child.on('error', reject);
    send({ id: 1, method: 'project.open', params: { path: projPath } });
  });
}
const serveMsg = await serveReapply();
ok('9 serve macro.reapply ok', serveMsg.ok === true, serveMsg.error?.message);
const serveConflict = serveMsg.result?.conflicts?.[0];
ok('9 serve 冲突数/字段与 CLI 同名同值',
  serveMsg.result?.conflictCount === reportReceipt.conflictCount
  && serveConflict?.kind === cliConflict.kind
  && serveConflict?.storedNodeId === cliConflict.storedNodeId
  && JSON.stringify(serveConflict.timingChanges) === JSON.stringify(cliConflict.timingChanges)
  && JSON.stringify(serveConflict.affected) === JSON.stringify(cliConflict.affected)
  && serveConflict.storedTiming?.duration === cliConflict.storedTiming?.duration
  && serveConflict.currentTiming?.duration === cliConflict.currentTiming?.duration,
`serve=${JSON.stringify(serveConflict)}`);

console.log(`P-w09-macro-reapply-conflict: ${passed}/${passed} passed`);
