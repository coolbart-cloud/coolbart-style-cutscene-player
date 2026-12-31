#!/usr/bin/env node
/**
 * probe-w11-cli-boundary.mjs — W11 Node/CLI 层级打通度只读探针（不改产品代码/不改输入工程）
 *
 * 运行：
 *   node docs/w11-evidence/probes/probe-w11-cli-boundary.mjs ["<path-to.voxel.json>"]
 *
 * 检查三件事：
 *   A. CLI `timing apply` 能否真实写入 timing.setPlaybackPolicy，并经导出/重导入/投影往返；
 *   B. CLI `timing setNodeDuration` 后 W10 派生接触是否随 playback 策略更新；
 *   C. 显式对齐命令在 legacy / fill / hold-tail / loop 下是否收敛（复现 WP07 非 legacy 缺陷），
 *      以及 combat.* 是否可注册为 CLI 通用 edit op。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const CLI = path.join(ROOT, 'cli.mjs');
const SRC = process.argv[2] || 'C:/Users/zbrush/Downloads/voxel-project-20261222003005.voxel.json';
const ATTACK = 'n1797899124705abah';
const DEFENSE = 'n1797898956447rski';
const EDGE = `w10-edge:${ATTACK}:${DEFENSE}`;

const url = (rel) => pathToFileURL(path.join(ROOT, rel)).href;
const { CutPlayer } = await import(url('js/cut-player.js'));
const pairService = await import(url('js/combat-pair-service.mjs'));
const combatPlayback = await import(url('js/combat-playback.mjs'));
const { createHeadlessCutPlayer } = await import(url('lib/headless-cut-player.mjs'));
const { projectTimeline } = await import(url('js/interchange/timeline-projection.mjs'));
const editOps = await import(url('js/timeline-edit-ops.mjs'));

const out = { source: SRC, cli: {}, core: {}, registry: {} };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'w11-cli-boundary-'));
const writeJson = (name, obj) => {
  const p = path.join(tmp, name);
  fs.writeFileSync(p, JSON.stringify(obj, null, 2), 'utf8');
  return p;
};
const runCli = (args) => execFileSync(process.execPath, [CLI, ...args], {
  cwd: tmp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
});

// ---------- A. CLI timing apply: setPlaybackPolicy ----------
const inFile = path.join(tmp, 'in.voxel.json');
fs.copyFileSync(SRC, inFile);
const planPlayback = writeJson('plan-playback.json', {
  operations: [{
    op: 'timing.setPlaybackPolicy',
    idempotencyKey: 'probe-playback',
    target: { id: ATTACK },
    args: { playback: { mode: 'hold-tail', rate: 1, hitstopSeconds: 0.1, tail: 'hold-last' } },
  }],
});
const outPlayback = path.join(tmp, 'out-playback.voxel.json');
let applyPlaybackExit = 0;
try { runCli(['timing', 'apply', inFile, '--plan', planPlayback, '-o', outPlayback]); }
catch (e) { applyPlaybackExit = e.status ?? 1; }
const inDoc = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const outDoc = fs.existsSync(outPlayback) ? JSON.parse(fs.readFileSync(outPlayback, 'utf8')) : null;
const sideNode = (outDoc?.sidecar?.nodes || []).find((n) => n.id === ATTACK || n.nodeId === ATTACK);
const reP = outDoc ? createHeadlessCutPlayer(JSON.stringify(outDoc)) : null;
const reNode = reP?.player.tracks.flatMap((t) => t.nodes || []).find((n) => n.id === ATTACK);
const proj = reP ? projectTimeline(reP.player) : null;
const projRow = proj?.authoring?.tracks?.find((n) => (n.id || n.sourceNodeId) === ATTACK) || null;
out.cli.playbackApply = {
  exit: applyPlaybackExit,
  outWritten: Boolean(outDoc),
  macroUnchanged: outDoc ? outDoc.macroText === inDoc.macroText : false,
  macroLeaksPlayback: outDoc ? /hold-tail|playback/.test(outDoc.macroText) : null,
  sidecarNodePlayback: sideNode?.playback || null,
  reimportOk: Boolean(reP?.imported?.ok),
  reimportNodePlayback: reNode?.playback || null,
  projectionPlayback: projRow?.playback?.mode || null,
  projectionKeys: projRow ? Object.keys(projRow) : null,
};

// ---------- B. CLI timing apply: setNodeDuration + W10 derived cache ----------
const planDur = writeJson('plan-duration.json', {
  operations: [{
    op: 'timing.setNodeDuration',
    idempotencyKey: 'probe-duration-2',
    target: { id: ATTACK },
    args: { duration: 2 },
  }],
});
const outDur = path.join(tmp, 'out-duration.voxel.json');
let applyDurExit = 0;
try { runCli(['timing', 'apply', outPlayback, '--plan', planDur, '-o', outDur]); }
catch (e) { applyDurExit = e.status ?? 1; }
const durDoc = fs.existsSync(outDur) ? JSON.parse(fs.readFileSync(outDur, 'utf8')) : null;
const edgeOf = (doc) => (doc?.sidecar?.w10Combat?.edges || []).find((e) => e.id === EDGE) || null;
const durRe = durDoc ? createHeadlessCutPlayer(JSON.stringify(durDoc)) : null;
const durReEdge = durRe ? (durRe.player._w10Combat?.edges || []).find((e) => e.id === EDGE) : null;
out.cli.durationApply = {
  exit: applyDurExit,
  outWritten: Boolean(durDoc),
  beforeEdge: edgeOf(inDoc) ? { ac: edgeOf(inDoc).attackContactAt, dc: edgeOf(inDoc).defenseContactAt } : null,
  afterEdge: edgeOf(durDoc) ? { ac: edgeOf(durDoc).attackContactAt, dc: edgeOf(durDoc).defenseContactAt } : null,
  reimportEdge: durReEdge ? { ac: durReEdge.attackContactAt, dc: durReEdge.defenseContactAt } : null,
  reimportAttack: durRe ? (() => {
    const n = durRe.player.tracks.flatMap((t) => t.nodes || []).find((x) => x.id === ATTACK);
    return n ? { time: n.time, duration: n.duration, playback: n.playback?.mode || 'legacy' } : null;
  })() : null,
};

// ---------- C. WP07 对齐在四种策略下的收敛性（真实 CutPlayer，Node 内直接调用） ----------
CutPlayer.prototype._init = function initProbe() {};
function alignScenario(policy, dur) {
  const p = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  p.tailDuration = 30;
  p.addTrack('hero', [-3, 0, 0]);
  p.addTrack('hero', [0, 0, 0]);
  const pair = pairService.applyCombatPair(p, {
    attackTrackId: 'A', defenseTrackId: 'B', attackType: 'thrust_step', defenseType: 'parry_kick',
    contactAt: 3.2, distance: 1.6, attackDuration: 5, defenseDuration: 2,
  });
  const a = pair.attack.id; const d = pair.defense.id; const e = pair.edges[0].id;
  p.setNodeDuration(a, dur);
  p.setNodeTime(d, 1);
  if (policy) p.setPlaybackPolicy(a, policy);
  combatPlayback.syncCombatContacts(p);
  const aligned = pairService.alignCombatEdgeContact(p, e, { role: 'defense' });
  const edge = p._w10Combat.edges.find((x) => x.id === e);
  const dn = p.tracks.flatMap((t) => t.nodes).find((n) => n.id === d);
  return {
    policy: policy ? policy.mode : 'legacy',
    duration: dur,
    alignOk: aligned.ok,
    targetContactAt: aligned.targetContactAt ?? null,
    defenseTimeAfter: dn.time,
    edgeAfter: { ac: edge.attackContactAt, dc: edge.defenseContactAt },
    driftAfter: Number((edge.attackContactAt - edge.defenseContactAt).toFixed(4)),
  };
}
out.core.alignByPolicy = [
  alignScenario(null, 2),
  alignScenario({ mode: 'fill' }, 2),
  alignScenario({ mode: 'hold-tail', rate: 1, hitstopSeconds: 0.1, tail: 'hold-last' }, 5),
  alignScenario({ mode: 'hold-tail', rate: 1, hitstopSeconds: 0.1, tail: 'hold-last' }, 2),
  alignScenario({ mode: 'loop', rate: 1 }, 5),
];

// ---------- D. 命令注册面 ----------
out.registry.ops = editOps.listTimelineEditOps();
out.registry.hasCombatOp = out.registry.ops.some((n) => n.includes('combat'));
try {
  editOps.registerTimelineEditOp('combat.alignEdgeContact', { execute() { return { ok: true }; } });
  out.registry.registerCombat = 'ok';
} catch (e) {
  out.registry.registerCombat = `threw: ${e.message}`;
}
const serveSrc = fs.readFileSync(path.join(ROOT, 'lib/cli-project-serve.mjs'), 'utf8');
const listBlock = serveSrc.slice(serveSrc.indexOf('PROJECT_SERVE_METHODS = Object.freeze'));
out.registry.serveHasCombatOrPlaybackMethod = /'[a-z]*\.?[a-zA-Z]*?(combat|playback)[a-zA-Z.]*'/i.test(listBlock);

console.log(JSON.stringify(out, null, 2));