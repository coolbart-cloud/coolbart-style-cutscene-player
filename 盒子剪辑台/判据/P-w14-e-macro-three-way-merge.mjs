#!/usr/bin/env node
/**
 * P-w14-e-macro-three-way-merge.mjs — WP14-E 宏局部三方合并与冲突裁决。
 *
 * 覆盖：
 *  A 字段级三方内核（base=上次宏投影，ours=重应用前宿主，theirs=新宏）：
 *    仅 ours 改自动保留；仅 theirs 改进冲突；双方同值不提冲突；双方异值按四策略裁决；
 *    无 base 的旧工程仍可显式 ours/theirs 裁决（不谎报 resolution）。
 *  B CutPlayer 会话路径：打开工程留存 _macroMergeBase；人工改时长后重应用未改宏自动保留人工值；
 *    新宏改时长时 ours/theirs/report-only/drop-sidecar 行为与 playback 恢复。
 *  C CLI 与 serve 操作面透传四值策略并返回 fieldResolutions / mergeStrategy。
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const u = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

const docMod = await import(u('js/interchange/project-document.mjs'));
const { mergeSchedulingSidecar, extractSchedulingSidecar, normalizeMacroMergeStrategy, MACRO_MERGE_SCHEMA } = docMod;
const { createHeadlessCutPlayer } = await import(u('lib/headless-cut-player.mjs'));

let passed = 0;
let failed = 0;
function ok(label, cond, detail = '') {
  if (cond) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function hostWith(duration, { playback = true, time = 4, type = 'throw_light' } = {}) {
  const node = { id: 'n1', time, duration, type, target: 'B' };
  if (playback) node.playback = { mode: 'hold-tail', rate: 1 };
  return { tracks: [{ id: 'A', nodes: [node] }], cameraTrack: { id: 'cam', nodes: [] }, subtitles: [] };
}

function runMerge({ baseDuration, ourDuration, theirDuration, strategy, baseAttached = true }) {
  const baseSidecar = baseAttached ? extractSchedulingSidecar(hostWith(baseDuration, { playback: true })) : null;
  const oursSidecar = extractSchedulingSidecar(hostWith(ourDuration, { playback: true }));
  const host = hostWith(theirDuration, { playback: false });
  const result = mergeSchedulingSidecar(host, oursSidecar, {
    mergeStrategy: strategy,
    baseSidecar: baseSidecar || undefined,
  });
  return { host, result, node: host.tracks[0].nodes[0] };
}

// ── A1 常量与策略归一化 ──
{
  ok('A1 策略归一化四值', normalizeMacroMergeStrategy('ours') === 'ours'
    && normalizeMacroMergeStrategy('theirs') === 'theirs'
    && normalizeMacroMergeStrategy('drop-sidecar') === 'drop-sidecar'
    && normalizeMacroMergeStrategy('bogus') === 'report-only');
  ok('A1 schema 版本', MACRO_MERGE_SCHEMA === 'voxel.macro-three-way-merge/v1');
}

// ── A2 仅 ours 改动、theirs 未动：自动保留人工值，无冲突，playback 正常合并 ──
{
  const { host, result, node } = runMerge({ baseDuration: 2, ourDuration: 3, theirDuration: 2, strategy: 'report-only' });
  ok('A2 自动合并保留 ours', node.duration === 3, JSON.stringify(node));
  ok('A2 无冲突', result.conflictCount === 0 && result.conflicts.length === 0, JSON.stringify(result.conflicts));
  const res = result.fieldResolutions.find((x) => x.kind === 'timing-field-auto-merge' && x.field === 'duration');
  ok('A2 自动合并留痕', res?.resolution === 'ours' && res.auto === true && res.base === 2 && res.ours === 3 && res.theirs === 2,
    JSON.stringify(result.fieldResolutions));
  ok('A2 playback 恢复', node.playback?.mode === 'hold-tail');
  ok('A2 结果标三方策略', result.mergeStrategy === 'report-only' && result.strategy === 'report-only');
}

// ── A3 仅 theirs 改动：默认进冲突且保持宏侧；四策略各自行为 ──
{
  const report = runMerge({ baseDuration: 2, ourDuration: 2, theirDuration: 4, strategy: 'report-only' });
  ok('A3 report-only 冲突且保持宏侧', report.node.duration === 4
    && report.result.conflictCount === 1
    && report.result.conflicts[0].conflictFields.includes('duration')
    && report.result.conflicts[0].resolution === 'unresolved');
  const conflict = report.result.conflicts[0];
  ok('A3 冲突携带三方快照', conflict.mergeBase?.timingSig?.duration === 2
    && conflict.ourTiming?.duration === 2
    && conflict.theirTiming?.duration === 4
    && conflict.strategy === 'report-only');
  ok('A3 report-only playback 仍恢复', report.node.playback?.mode === 'hold-tail');

  const ours = runMerge({ baseDuration: 2, ourDuration: 2, theirDuration: 4, strategy: 'ours' });
  ok('A3 ours 策略回写 ours', ours.node.duration === 2
    && ours.result.conflictCount === 1
    && ours.result.conflicts[0].resolution === 'ours'
    && ours.result.conflicts[0].fieldResolutions[0]?.applied === true);

  const theirs = runMerge({ baseDuration: 2, ourDuration: 2, theirDuration: 4, strategy: 'theirs' });
  ok('A3 theirs 策略保持宏侧并标 resolved', theirs.node.duration === 4
    && theirs.result.conflicts[0].resolution === 'theirs');

  const drop = runMerge({ baseDuration: 2, ourDuration: 2, theirDuration: 4, strategy: 'drop-sidecar' });
  ok('A3 drop-sidecar 跳节点恢复', drop.node.duration === 4
    && drop.node.playback === undefined
    && drop.result.droppedSidecarNodeIds.includes('n1')
    && drop.result.conflicts[0].resolution === 'drop-sidecar');
}

// ── A4 双方同值改动：不冲突 ──
{
  const { result, node } = runMerge({ baseDuration: 2, ourDuration: 3, theirDuration: 3, strategy: 'report-only' });
  ok('A4 同值无冲突', node.duration === 3 && result.conflictCount === 0);
  ok('A4 同值留痕', result.fieldResolutions.some((x) => x.kind === 'timing-field-same-change' && x.resolution === 'theirs'));
}

// ── A5 双方异值冲突：四策略 ──
{
  const report = runMerge({ baseDuration: 2, ourDuration: 3, theirDuration: 4, strategy: 'report-only' });
  ok('A5 report-only 保持宏侧+未决', report.node.duration === 4
    && report.result.conflicts[0].resolution === 'unresolved'
    && report.result.conflicts[0].fieldResolutions[0]?.ours === 3
    && report.result.conflicts[0].fieldResolutions[0]?.theirs === 4);
  const ours = runMerge({ baseDuration: 2, ourDuration: 3, theirDuration: 4, strategy: 'ours' });
  ok('A5 ours 策略取人工值', ours.node.duration === 3 && ours.result.conflicts[0].resolution === 'ours');
  const theirs = runMerge({ baseDuration: 2, ourDuration: 3, theirDuration: 4, strategy: 'theirs' });
  ok('A5 theirs 策略取宏值', theirs.node.duration === 4 && theirs.result.conflicts[0].resolution === 'theirs');
  const drop = runMerge({ baseDuration: 2, ourDuration: 3, theirDuration: 4, strategy: 'drop-sidecar' });
  ok('A5 drop 策略跳过节点字段', drop.node.duration === 4 && drop.node.playback === undefined
    && drop.result.droppedSidecarNodeIds.includes('n1'));
}

// ── A6 无 base 的旧工程：显式策略不谎报，ours 真写回 ──
{
  const legacyReport = runMerge({ baseDuration: 2, ourDuration: 3, theirDuration: 4, strategy: 'report-only', baseAttached: false });
  ok('A6 无 base report-only 未决', legacyReport.node.duration === 4
    && legacyReport.result.conflictCount === 1
    && legacyReport.result.conflicts[0].resolution === 'unresolved');
  const legacyOurs = runMerge({ baseDuration: 2, ourDuration: 3, theirDuration: 4, strategy: 'ours', baseAttached: false });
  ok('A6 无 base ours 策略真写回', legacyOurs.node.duration === 3
    && legacyOurs.result.conflicts[0].resolution === 'ours');
  const legacyTheirs = runMerge({ baseDuration: 2, ourDuration: 3, theirDuration: 4, strategy: 'theirs', baseAttached: false });
  ok('A6 无 base theirs 策略保持宏侧', legacyTheirs.node.duration === 4
    && legacyTheirs.result.conflicts[0].resolution === 'theirs');
}

// ── A7 身份指纹漂移（type 改变）仍走冲突，不被字段级自动合并吞掉 ──
{
  const baseSidecar = extractSchedulingSidecar(hostWith(2, { playback: true }));
  const oursSidecar = extractSchedulingSidecar(hostWith(2, { playback: true }));
  const host = hostWith(2, { playback: false });
  host.tracks[0].nodes[0].type = 'parry_kick';
  const result = mergeSchedulingSidecar(host, oursSidecar, { mergeStrategy: 'ours', baseSidecar });
  ok('A7 身份漂移仍报告', result.conflictCount === 1
    && result.conflicts[0].identityFingerprintChanged === true
    && result.conflicts[0].resolution === 'unresolved',
  JSON.stringify(result.conflicts[0] || null));
}

// ── B1 CutPlayer：打开工程留存 base，人工改时长后重应用未改宏自动保留 ──
function makeSessionProject() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 20;
  player.addTrack('A', [-3, 0, 0]);
  player.addTrack('B', [3, 0, 0]);
  const node = player.addNode('A', { type: 'throw_light', duration: 2, target: 'B' }, 4);
  player.setPlaybackPolicy(node.id, { mode: 'hold-tail', rate: 1 });
  return player.exportProjectDocument({ name: 'wp14e-session' });
}

function sessionHost() {
  const text = JSON.stringify(makeSessionProject());
  const { player, imported } = createHeadlessCutPlayer(text);
  if (!imported?.ok) throw new Error(`fixture import failed: ${JSON.stringify(imported)}`);
  return { player, text, node: player.tracks[0].nodes[0], macro: player.exportMacroLanguage() };
}

{
  const { player, node, macro } = sessionHost();
  ok('B1 打开工程留存 merge base', player._macroMergeBase?.nodes?.length >= 1
    && player._macroMergeBase.nodes[0].timingSig.duration === 2);
  node.duration = 3; // 模拟本会话人工改时长（_macroMergeBase 不改）
  const result = player.applyMacroTextPreservingScheduling(macro);
  const rebuilt = player.tracks[0].nodes[0];
  ok('B1 未改宏重应用保留人工时长', rebuilt.duration === 3, `got ${rebuilt.duration}`);
  ok('B1 无冲突且留自动合并痕迹', result.sidecarMerge.conflictCount === 0
    && result.sidecarMerge.fieldResolutions.some((x) => x.kind === 'timing-field-auto-merge' && x.field === 'duration'));
  ok('B1 playback 保留', rebuilt.playback?.mode === 'hold-tail');
  ok('B1 合并后刷新 base', player._macroMergeBase?.nodes?.[0]?.timingSig?.duration === 3,
    JSON.stringify(player._macroMergeBase?.nodes?.[0]?.timingSig));
}

// ── B2 CutPlayer：新宏改时长，四策略端到端 ──
function editedMacroFrom(macro) {
  return macro.replace(/dur=2(\.0+)?\b/, 'dur=4');
}
for (const strategy of ['report-only', 'ours', 'theirs', 'drop-sidecar']) {
  const { player, node, macro } = sessionHost();
  const edited = editedMacroFrom(macro);
  if (!edited.includes('dur=4')) throw new Error('fixture macro duration not replaced');
  node.duration = 3;
  const result = player.applyMacroTextPreservingScheduling(edited, { mergeStrategy: strategy });
  const rebuilt = player.tracks[0].nodes[0];
  const c = result.sidecarMerge.conflicts.find((x) => x.kind === 'node-scheduling-drift');
  const expected = strategy === 'ours' ? 3 : 4;
  ok(`B2 ${strategy} 时长裁决`, rebuilt.duration === expected, `got ${rebuilt.duration}`);
  ok(`B2 ${strategy} 冲突字段与 resolution`, c?.conflictFields?.includes('duration')
    && c.resolution === (strategy === 'report-only' ? 'unresolved' : strategy),
  JSON.stringify(c ? { fields: c.conflictFields, resolution: c.resolution } : result.sidecarMerge.conflicts));
  ok(`B2 ${strategy} playback ${strategy === 'drop-sidecar' ? '跳过' : '保留'}`,
    strategy === 'drop-sidecar' ? rebuilt.playback === undefined : rebuilt.playback?.mode === 'hold-tail');
}

// ── B3 合并后 base 更新为当前宿主，可继续下一轮三方 ──
{
  const { player, node, macro } = sessionHost();
  node.duration = 3;
  const r1 = player.applyMacroTextPreservingScheduling(editedMacroFrom(macro), { mergeStrategy: 'ours' });
  ok('B3 第一轮 ours 后宿主=3', player.tracks[0].nodes[0].duration === 3 && r1.sidecarMerge.conflictCount === 1);
  const r2 = player.applyMacroTextPreservingScheduling(editedMacroFrom(macro), { mergeStrategy: 'ours' });
  ok('B3 第二轮 base 已是 3：ours 未动/theirs 改仍冲突并保留 3',
    player.tracks[0].nodes[0].duration === 3 && r2.sidecarMerge.conflictCount === 1);
}

// ── C1 静态：接线与帮助面 ──
{
  const cp = fs.readFileSync(path.join(ROOT, 'js/cut-player.js'), 'utf8');
  const cli = fs.readFileSync(path.join(ROOT, 'cli.mjs'), 'utf8');
  const serve = fs.readFileSync(path.join(ROOT, 'lib/cli-project-serve.mjs'), 'utf8');
  const macroLib = fs.readFileSync(path.join(ROOT, 'lib/cli-project-macro.mjs'), 'utf8');
  ok('C1 cut-player 维护 base', cp.includes('this._macroMergeBase = extractSchedulingSidecar(this)')
    && cp.includes('baseSidecar: mergeBase')
    && cp.includes('normalizeMacroMergeStrategy'));
  ok('C1 CLI 接受四值', cli.includes('--merge-strategy') && !cli.includes("可选 report-only | drop-sidecar"));
  ok('C1 serve 透传策略', serve.includes('mergeStrategy: p.mergeStrategy || p.onConflict'));
  ok('C1 宏命令帮助四值', macroLib.includes('--merge-strategy report-only|ours|theirs|drop-sidecar')
    && macroLib.includes('fieldResolutions'));
}

// ── C2 CLI 子进程：--merge-strategy ours 端到端写盘 ──
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp14e-'));
try {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 20;
  player.addTrack('A', [-3, 0, 0]);
  player.addTrack('B', [3, 0, 0]);
  const node = player.addNode('A', { type: 'throw_light', duration: 2, target: 'B' }, 4);
  player.setPlaybackPolicy(node.id, { mode: 'hold-tail', rate: 1 });
  const originalMacro = player.exportMacroLanguage(); // 宏投影仍是原始 dur=2
  node.duration = 3; // 模拟已落盘人工编辑
  const projectText = JSON.stringify(player.exportProjectDocument({ name: 'wp14e-cli' }), null, 2);
  const projectPath = path.join(tmpDir, 'project.voxel.json');
  const macroPath = path.join(tmpDir, 'edited.macro');
  const outPath = path.join(tmpDir, 'out.voxel.json');
  fs.writeFileSync(projectPath, projectText);
  fs.writeFileSync(macroPath, editedMacroFrom(originalMacro));

  let cliResult = null;
  try {
    const stdout = execFileSync(process.execPath, [
      'cli.mjs', 'project', 'reapply-macro', projectPath, macroPath,
      '-o', outPath, '--merge-strategy', 'ours', '--json',
    ], { cwd: ROOT, encoding: 'utf8' });
    const parsed = JSON.parse(stdout);
    cliResult = parsed.result || parsed;
  } catch (error) {
    cliResult = { error: String(error.stdout || error.message) };
  }
  ok('C2 CLI 退出并返回结果', cliResult?.ok === true, JSON.stringify(cliResult).slice(0, 400));
  ok('C2 CLI mergeStrategy/冲突透传', cliResult?.mergeStrategy === 'ours'
    && cliResult?.conflictCount === 1
    && cliResult?.fieldResolutions?.some((x) => x.kind === 'timing-field-conflict' && x.resolution === 'ours'));
  const outText = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : '';
  const outPlayer = outText ? createHeadlessCutPlayer(outText).player : null;
  const outNode = outPlayer?.tracks?.[0]?.nodes?.[0];
  ok('C2 CLI 写盘保留 ours 时长与 playback', outNode?.duration === 3 && outNode?.playback?.mode === 'hold-tail',
    JSON.stringify(outNode || null));

  // ── C3 serve JSON-lines：macro.reapply 传 mergeStrategy ──
  const serveResult = await new Promise((resolve) => {
    const serveArgs = [path.basename('cli.mjs')];
    serveArgs.push('project', 'serve');
    const proc = spawn(process.execPath, serveArgs, { cwd: ROOT });
    let buf = '';
    let settled = false;
    const pending = new Map();
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { proc.kill(); } catch { /* ignore */ }
      resolve(value);
    };
    const timer = setTimeout(() => finish({ error: 'serve timeout' }), 20000);
    const request = (id, method, params) => new Promise((res, rej) => {
      pending.set(id, { res, rej });
      proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx = buf.indexOf('\n');
      while (idx >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        idx = buf.indexOf('\n');
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        const waiter = pending.get(msg.id);
        if (!waiter) continue;
        pending.delete(msg.id);
        if (msg.ok === false || msg.error) waiter.rej(new Error(JSON.stringify(msg.error || msg)));
        else waiter.res(msg.result);
      }
    });
    proc.on('error', (e) => finish({ error: e.message }));
    proc.on('exit', () => finish({ error: 'serve exited early' }));
    (async () => {
      try {
        const opened = await request(1, 'project.open', { path: projectPath });
        const reapplied = await request(2, 'macro.reapply', {
          macroText: editedMacroFrom(originalMacro),
          mergeStrategy: 'ours',
        });
        finish({ opened, reapplied });
      } catch (e) {
        finish({ error: e.message });
      }
    })();
  });
  ok('C3 serve 打开并重应用', serveResult?.opened?.open === true && serveResult?.reapplied?.ok === true,
    JSON.stringify(serveResult?.error || serveResult?.reapplied?.code || null));
  ok('C3 serve 透传策略与 fieldResolutions', serveResult?.reapplied?.mergeStrategy === 'ours'
    && serveResult?.reapplied?.conflictCount === 1
    && serveResult?.reapplied?.fieldResolutions?.some((x) => x.resolution === 'ours'),
  JSON.stringify(serveResult?.reapplied ? {
    mergeStrategy: serveResult.reapplied.mergeStrategy,
    conflictCount: serveResult.reapplied.conflictCount,
    resolutions: serveResult.reapplied.fieldResolutions,
  } : null));
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);