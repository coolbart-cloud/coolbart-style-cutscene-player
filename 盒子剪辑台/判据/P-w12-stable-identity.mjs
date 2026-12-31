#!/usr/bin/env node
/**
 * P-w12-stable-identity.mjs — W11 WP12-A：相机/字幕稳定身份 + closure 解析
 *
 * 问题（WP12-A 追溯）：动作节点早已有 `nid=`（导入 claimId 认领），但
 *   - 自由镜头节点在 buildMacro/macroToLanguage 不写节点 id，importMacroLanguage 每次 genId('c')；
 *   - 字幕在 serializeSubtitleLine 不写 id，导入每次随机 's'+Date.now()；
 * ⇒ 宏文本往返（保存重开 / 宏重应用 / 播放态自动应用后的重建）之后：
 *   ① 指向相机节点的 convergeId/copyOf 引用落空；
 *   ② project sidecar 的 cameraNodes 只能靠指纹兜底；
 *   ③ W9 closure.cameraCopyIds / captionIds 指旧 id → timing.shiftTimelineRange 直接
 *      closure-ids-unresolved；
 *   ④ 外部 SRT cue 身份（sourceCueIds 的 srt:<i>:<start>:<end> / dialogueId）与工程 caption
 *      之间没有解析桥，闭包携带 cue 身份时找不到 caption 节点。
 *
 * 修法（不发明新存储层，沿用 nid= 先例与既有 sidecar/closure 底座）：
 *   A. 相机：buildMacro 自由镜头写 entry.nodeId → macroToLanguage 写 `cid=<id>` →
 *      parseCameraLine 读回 cam.nodeId → importMacroLanguage 走 claimId 认领（重复 cid 改名 oldId-dN）。
 *   B. 字幕：serializeSubtitleLine 写 `sid=<id>` → parseSubtitleLine 读回 id →
 *      importMacroLanguage 走 claimId 认领。缺省/异常 id 不输出（稀疏，旧文本逐字节不变）。
 *   C. closure 解析：timeline-edit-ops.findNode 在 caption id 直查失败后，按字幕的
 *      sourceCueIds / dialogueId（含去 'dialogue:' 前缀的 cueId 形态）解析到同一 caption。
 *
 * requires: P-w09-edit-ops-transaction（closure/op 协议不变）
 * sideEffect: none（只读内存 + 读 docs/cli-contract.json）
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const { CutPlayer } = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href));
const macroSys = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/macro-system.js')).href));
const editOps = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/timeline-edit-ops.mjs')).href));
const projectDoc = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/interchange/project-document.mjs')).href));
const projectionMod = await import(withAssetVersion(pathToFileURL(path.join(ROOT, 'js/interchange/timeline-projection.mjs')).href));

CutPlayer.prototype._init = function initWp12aStableIdentity() {};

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

function makeHost() {
  const p = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  p.tailDuration = 30;
  p.addTrack('A', [0, 0, 0]);
  p.addTrack('B', [3, 0, 0]);
  const wave = p.addNode('A', { type: 'wave', duration: 2 }, 1);
  const group = p.addCameraNode({ type: 'group', group: 'A,B', duration: 4 }, 2);
  const copy = p.addCameraNode({ type: 'cut', copyOf: wave.id, lane: 1, subject: 'A', duration: 2 }, 6.2);
  copy.convergeId = group.id;
  const sub1 = p.addSubtitle(3, 'A', '你好', 2);
  // sub2 与 group 窗口 [2,6] 相交（闭包的 caption 入选条件），并绑定外部 SRT cue 身份
  const sub2 = p.addSubtitle(5.2, 'B', '稍等', 2);
  sub2.sourceCueIds = ['srt:2:5.2:7.2'];
  sub2.dialogueId = 'dialogue:srt:2:5.2:7.2';
  sub2.cueIndex = 2;
  return { p, wave, group, copy, sub1, sub2 };
}

function roundtrip(p) {
  const text = macroSys.macroToLanguage(p.buildMacro());
  const q = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  q.tailDuration = 30;
  q.importMacroLanguage(text);
  return { text, q };
}

// ── A. 宏文本：cid= / sid= 稀疏往返 ───────────────────────────────
{
  const { p, wave, group, copy, sub1, sub2 } = makeHost();
  const text = macroSys.macroToLanguage(p.buildMacro());
  ok(text.includes(`cid=${group.id}`), 'A1 相机 group 行带 cid=<节点id>', text);
  ok(text.includes(`cid=${copy.id}`), 'A2 相机副本行带 cid=<节点id>');
  ok(text.includes(`sid=${sub1.id}`) && text.includes(`sid=${sub2.id}`), 'A3 字幕行带 sid=<字幕id>');
  ok(text.includes(`nid=${wave.id}`), 'A4 动作节点 nid= 先例未被破坏');

  const { q } = roundtrip(p);
  const qCams = q.cameraTrack.nodes.map((n) => n.id);
  ok(qCams.includes(group.id) && qCams.includes(copy.id), 'A5 重导入后自由镜头节点 id 原样认领（不再 genId）', qCams.join(','));
  const qSubs = q.subtitles.map((s) => s.id);
  ok(qSubs.includes(sub1.id) && qSubs.includes(sub2.id), 'A6 重导入后字幕 id 原样认领', qSubs.join(','));
  const qCopy = q.cameraTrack.nodes.find((n) => n.id === copy.id);
  ok(qCopy && qCopy.convergeId === group.id, 'A7 相机副本 convergeId 引用在往返后仍指向存在的 group 节点', qCopy && qCopy.convergeId);
  ok(q.cameraTrack.nodes.some((n) => n.id === qCopy?.convergeId), 'A8 convergeId 指向的节点确实存在');

  const text2 = macroSys.macroToLanguage(q.buildMacro());
  ok(text2 === text, 'A9 二次往返宏文本逐字节稳定（cid/sid 不漂移）');
}

// ── B. 旧文本/重复 id：稀疏零回归 + claimId 保数据 ─────────────────
{
  const legacy = [
    '[场景]', 'type=plains', '',
    '[镜头]', '2: group group=A,B dur=4', '6: cut subject=A dur=2', '',
    '[人物A]', 'skin=hero pos=0,0,0', '1: wave dur=2', '',
    '[人物B]', 'skin=hero pos=3,0,0', '',
    '[字幕]', '3: A "你好" dur=2', '',
  ].join('\n');
  const q = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  q.tailDuration = 30;
  q.importMacroLanguage(legacy);
  ok(q.cameraTrack.nodes.length === 2 && q.cameraTrack.nodes.every((n) => /^c/.test(String(n.id))), 'B1 无 cid= 旧宏仍可导入（genId 兜底）');
  ok(q.subtitles.length === 1 && /^s/.test(String(q.subtitles[0].id)), 'B2 无 sid= 旧字幕仍可导入（genId 兜底）');

  const dup = [
    '[场景]', 'type=plains', '',
    '[镜头]', '2: group group=A,B dur=4 cid=c-dup', '6: cut subject=A dur=2 cid=c-dup', '',
    '[人物A]', 'skin=hero pos=0,0,0', '1: wave dur=2 nid=n-dup', '',
    '[字幕]', '3: A "一" dur=2 sid=s-dup', '5: B "二" dur=2 sid=s-dup', '',
  ].join('\n');
  const d = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  d.tailDuration = 30;
  d.importMacroLanguage(dup);
  const camIds = d.cameraTrack.nodes.map((n) => n.id).sort();
  ok(camIds.length === 2 && new Set(camIds).size === 2, 'B3 重复 cid= 保两份数据且 id 不撞（claimId）', camIds.join(','));
  ok(camIds.includes('c-dup') && camIds.includes('c-dup-d1'), 'B4 重复 cid= 先声明者得名、后来者 -d1', camIds.join(','));
  const subIds = d.subtitles.map((s) => s.id);
  ok(subIds.length === 2 && new Set(subIds).size === 2, 'B5 重复 sid= 保两份字幕且 id 不撞', subIds.join(','));
  ok(subIds.includes('s-dup') && subIds.includes('s-dup-d1'), 'B5b 重复 sid= 先声明者得名、后来者 -d1', subIds.join(','));

  // 动作 nid= 与相机 cid= 撞名：动作先声明者保留原名，相机走 -dN（共享 usedIds 防跨集合撞 id）
  const clash = [
    '[场景]', 'type=plains', '',
    '[镜头]', '2: cut subject=A dur=2 cid=shared-id', '',
    '[人物A]', 'skin=hero pos=0,0,0', '1: wave dur=2 nid=shared-id', '',
  ].join('\n');
  const c = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  c.tailDuration = 30;
  c.importMacroLanguage(clash);
  ok(c.tracks[0].nodes[0].id === 'shared-id', 'B6 动作先声明者保留原名', c.tracks[0].nodes[0].id);
  ok(c.cameraTrack.nodes.length === 1 && c.cameraTrack.nodes[0].id === 'shared-id-d1', 'B6b 撞名相机走 claimId -d1（不覆盖动作 id）', c.cameraTrack.nodes.map((n) => n.id).join(','));
}

// ── C. sidecar 按稳定 id 合并（往返后仍命中 by-id 通道） ───────────
{
  const { p, group, copy, sub2 } = makeHost();
  // sidecar 白名单里的相机扩展字段（SCHED_CAMERA_FIELDS: shotIntent 等；recipe 走宏真源，不在此列）
  copy.shotIntent = 'reaction-shot';
  sub2.manualLock = true;
  const sidecar = projectDoc.extractSchedulingSidecar(p);
  ok(Array.isArray(sidecar.cameraNodes) && sidecar.cameraNodes.some((r) => r.id === copy.id), 'C1 sidecar cameraNodes 记录相机节点 id');
  ok(Array.isArray(sidecar.captions) && sidecar.captions.some((r) => r.id === sub2.id), 'C2 sidecar captions 记录字幕 id');

  const { q } = roundtrip(p);
  // 人为让指纹通道失配（例如用户改了字幕文本/相机字段），只剩 id 通道能救。
  for (const r of sidecar.captions) if (r.id === sub2.id) r.fingerprint = 'stale-fingerprint';
  for (const r of sidecar.cameraNodes) r.fp = { time: -1, type: 'none' };
  const res = projectDoc.mergeSchedulingSidecar(q, sidecar);
  ok(res.matchedCameraNodesById >= 1, 'C3 宏往返后 sidecar 相机记录经 by-id 命中（matchedCameraNodesById）', String(res.matchedCameraNodesById));
  const qCopy = q.cameraTrack.nodes.find((n) => n.id === copy.id);
  ok(qCopy && qCopy.shotIntent === 'reaction-shot', 'C4 相机扩展字段按稳定 id 回填（shotIntent）', qCopy && qCopy.shotIntent);
  const qSub = q.subtitles.find((s) => s.id === sub2.id);
  ok(qSub && qSub.manualLock === true, 'C5 字幕扩展字段按稳定 id 回填（manualLock）', qSub && String(qSub.manualLock));
  ok(res.matchedCaptions === sidecar.captions.length && sidecar.captions.length >= 1, 'C6 字幕 sidecar 记录全部合并命中', `${res.matchedCaptions}/${sidecar.captions.length}`);
  ok(res.missingCaptionFingerprints.length === 0, 'C7 无字幕记录漏配', res.missingCaptionFingerprints.join(','));
  ok(q.cameraTrack.nodes.some((n) => n.id === group.id), 'C8 group 节点 id 往返稳定');
}

// ── D. 投影/closure：stable id 让宏重建后的闭包仍可执行 ───────────
{
  const { p, group, copy, sub2 } = makeHost();
  const proj1 = projectionMod.projectTimeline(p);
  ok((proj1.effective.captions || []).some((c) => c.sourceNodeId === sub2.id), 'D1 投影 caption sourceNodeId = 字幕 id');
  ok((proj1.effective.groups || []).some((g) => g.sourceNodeId === group.id), 'D2 投影 group sourceNodeId = 相机 group 节点 id');

  const analysis = editOps.analyzeTimingClosure(p, { convergeId: group.id, delta: 1 });
  ok(analysis.ok === true, 'D3 analyzeTimingClosure 可解析 group 窗口', JSON.stringify(analysis));
  const closure = analysis.closure;
  ok(closure.captionIds.includes(sub2.id), 'D4 closure.captionIds 含下游字幕节点 id', JSON.stringify(closure.captionIds));
  ok(closure.cameraCopyIds.includes(copy.id), 'D5 closure.cameraCopyIds 含下游相机副本节点 id', JSON.stringify(closure.cameraCopyIds));

  const { q } = roundtrip(p);
  const shiftedCaptionBefore = q.subtitles.find((s) => s.id === sub2.id).time;
  const shiftedCamBefore = q.cameraTrack.nodes.find((n) => n.id === copy.id).time;
  const op = {
    op: 'timing.shiftTimelineRange',
    idempotencyKey: 'wp12a-shift-1',
    target: { kind: 'timeline', id: group.id },
    args: { delta: 1, closure },
  };
  const result = editOps.executeTimelineEditOp(q, op);
  ok(result.ok === true, 'D6 宏往返后旧 closure 仍可执行（stable id）', JSON.stringify(result).slice(0, 300));
  ok(q.subtitles.find((s) => s.id === sub2.id).time === Math.round((shiftedCaptionBefore + 1) * 1000) / 1000,
    'D7 字幕按 closure 右移 1s', String(q.subtitles.find((s) => s.id === sub2.id).time));
  ok(q.cameraTrack.nodes.find((n) => n.id === copy.id).time === Math.round((shiftedCamBefore + 1) * 1000) / 1000,
    'D8 相机副本按 closure 右移 1s', String(q.cameraTrack.nodes.find((n) => n.id === copy.id).time));
}

// ── E. 外部 SRT cue 身份 → 工程 caption：closure 解析桥 ────────────
{
  const { p, sub2 } = makeHost();
  const cueClosure = { nodeIds: [], cameraCopyIds: [], captionIds: ['srt:2:5.2:7.2'], groupIds: [] };
  const before = p.subtitles.find((s) => s.id === sub2.id).time;
  const r1 = editOps.executeTimelineEditOp(p, {
    op: 'timing.shiftTimelineRange',
    idempotencyKey: 'wp12a-cue-1',
    target: { kind: 'subtitle', id: sub2.id },
    args: { delta: 1, closure: cueClosure },
  });
  ok(r1.ok === true, 'E1 closure.captionIds 携带外部 SRT cueId 时解析到已绑定 caption', JSON.stringify(r1).slice(0, 240));
  ok(p.subtitles.find((s) => s.id === sub2.id).time === Math.round((before + 1) * 1000) / 1000, 'E2 绑定 caption 被平移');

  const dialogueClosure = { nodeIds: [], cameraCopyIds: [], captionIds: ['dialogue:srt:2:5.2:7.2'], groupIds: [] };
  const r2 = editOps.executeTimelineEditOp(p, {
    op: 'timing.shiftTimelineRange',
    idempotencyKey: 'wp12a-cue-2',
    target: { kind: 'subtitle', id: sub2.id },
    args: { delta: 1, closure: dialogueClosure },
  });
  ok(r2.ok === true, 'E3 closure 携带 dialogueId（dialogue:<cueId>）形态也可解析', JSON.stringify(r2).slice(0, 240));
  ok(r2.shifted && r2.shifted[0] && r2.shifted[0].kind === 'subtitle', 'E4 解析结果的 kind 归一到 subtitle');

  const unknown = { nodeIds: [], cameraCopyIds: [], captionIds: ['srt:9:0:1'], groupIds: [] };
  const r3 = editOps.executeTimelineEditOp(p, {
    op: 'timing.shiftTimelineRange',
    idempotencyKey: 'wp12a-cue-3',
    target: { kind: 'subtitle', id: sub2.id },
    args: { delta: 1, closure: unknown },
  });
  ok(r3.ok === false && r3.code === 'closure-ids-unresolved', 'E5 未被任何字幕绑定的 cue 身份仍明确失败（不过度匹配）', JSON.stringify(r3).slice(0, 200));
}

// ── F. 契约登记：cid/sid 是机器身份，不进作者面 cameraParams ───────
{
  const contract = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'cli-contract.json'), 'utf8'));
  const g = contract.macroGrammar || {};
  ok(g.parserParams?.parseCameraLine?.includes('cid'), 'F1 契约 parserParams.parseCameraLine 登记 cid');
  ok(g.parserParams?.parseSubtitleLine?.includes('sid'), 'F2 契约 parserParams.parseSubtitleLine 登记 sid');
  ok(Array.isArray(g.cameraParams) && !g.cameraParams.includes('cid'), 'F3 cid 不进作者面 cameraParams（作者无法预知机器 id）');
  ok(g.authorFaceExcluded && typeof g.authorFaceExcluded.cid === 'string' && g.identityFields?.cid?.cliWritable === false,
    'F4 cid 登记为 authorFaceExcluded + identityFields(cliWritable:false)');
}

console.log('');
console.log(`${passed}/${failed}`);
process.exit(failed === 0 ? 0 : 1);