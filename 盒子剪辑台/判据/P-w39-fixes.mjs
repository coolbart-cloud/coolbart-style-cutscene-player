#!/usr/bin/env node
/**
 * P-w39-fixes.mjs — WP39 底座工单专项（A1/A2/B/C/D/E1/E2）
 *
 * A1 导入清边：同一播放器换导无 relations 宏后旧 W10 边清空；
 * A2 字幕身份与战斗承载合同：speakerId= 往返、首片字幕身份齐全、timing 不再拉伸武器动作；
 * B  配对关系更新：节点改类型后 metadata 同步+清 bake、alreadyBound 不吞显式曲线/share、nid 改类型可锚定、fallback 报告；
 * C  预检同源：preflight 二次修正按双轨偏移预测，与实际 collectCombatOffsetsAtTime 一致；
 * D  多键曲线/守方分担：服务/UI/CLI 可读可调，移动防守 path 旁路显式；
 * E1 2v1 同守多边偏移仲裁；
 * E2 主页通用预设注册表加载与 handoff 锚点。
 * 纯 Node 离线（CLI 子进程写 os.tmpdir，跑完自删）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));

let passed = 0, failed = 0;
function ok(name, cond, detail = '') {
  if (cond) { passed++; console.log('PASS ' + name); }
  else { failed++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

const { createHeadlessCutPlayer } = await imp('lib/headless-cut-player.mjs');
const { buildCutPlayerImportMessage } = await imp('js/cut-player-bridge-protocol.mjs');
const { collectCombatOffsetsAtTime } = await imp('js/combat-playback.mjs');
const combatService = await imp('js/combat-pair-service.mjs');
const {
  applyCombatRelationsFromProposal, bindCombatNodes, syncCombatEdgeNodeTypes,
  setCombatEdgeDefenseShare, getCombatEdgeInteraction, bakeCombatEdgeOffsets,
  preflightCombatEdge, clearCombatEdgeBake,
} = combatService;
const { parseMacroLanguage, serializeSubtitleLine, macroToLanguage } = await imp('js/macro-system.js');
const { resolveDurationExtensionDecision } = await imp('js/duration-contract.mjs');
const { annotateMacroWithNids } = await imp('js/converters/local/_nid-group.mjs');
const { listCombatEdgesForHost, preflightCombatForHost } = await imp('lib/cli-combat.mjs');
const { setCombatShareForHost, setCombatCurveForHost } = await imp('lib/cli-combat-mutations.mjs');
const { renderPairCurvePanelHtml } = await imp('js/w10-combat-ui.mjs');
const { PRESET_REGISTRY, loadPreset } = await imp('js/presets/index.mjs');
const presetMod = await imp('js/presets/scenes/cliff-duel-25.mjs');
const preset = presetMod.cliffDuel25 || presetMod.default;
const macro = preset.macro;
const rels = preset.combatRelations;

const edgeSummary = (p) => {
  const edges = p._w10Combat?.edges || [];
  return { edgeCount: edges.length, shares: edges.map((e) => e.metadata?.defenseShare ?? 0).sort(), threeKey: edges.filter((e) => (e.distanceKeys || []).length === 3).length };
};

// ── A1 导入清边 ──────────────────────────────────────────────────────────
console.log('A1. 导入失配边清理');
{
  const m1 = buildCutPlayerImportMessage({ text: macro, play: false, combatRelations: rels }).message;
  const p = createHeadlessCutPlayer().player;
  p.importProjectDocument(m1.projectDocument);
  const a = p.applyCombatRelationsFromProposal(m1.combatRelations, { autoPairFallback: false });
  ok('A1-1 首片导入后 10 条 W10 边', p._w10Combat?.edges?.length === 10 && a.applied?.length === 10, JSON.stringify(edgeSummary(p)));

  const actionLines = macro.split('\n').filter((l) => /^\d+(\.\d+)?\s*:\s+\S+/.test(l)).slice(0, 6);
  const msg2 = buildCutPlayerImportMessage({ text: actionLines.join('\n'), play: false }).message;
  p.importProjectDocument(msg2.projectDocument);
  ok('A1-2 同一播放器再导入无 relations 的另一份宏后旧边清空（不残留幽灵边）',
    (p._w10Combat?.edges?.length || 0) === 0 && (p._w10Combat?.bridges?.length || 0) === 0,
    JSON.stringify(edgeSummary(p)));

  const proto = buildCutPlayerImportMessage({ text: '0: combo dur=2', play: false, combatRelations: [] }).message;
  ok('A1-3 桥协议区分 null 与显式空数组（显式 [] 随消息透传）',
    Array.isArray(proto.projectDocument?.w10CombatRelations) ? proto.projectDocument.w10CombatRelations.length === 0 : Object.prototype.hasOwnProperty.call(proto, 'combatRelations'),
    JSON.stringify({ keys: Object.keys(proto), pkeys: Object.keys(proto.projectDocument || {}) }));
}

// ── A2 字幕 speakerId 与战斗动作不承载对白 ─────────────────────────────────
console.log('A2. 字幕显示名/speakerId 分离 + 武器动作不承载对白');
{
  const parsed = parseMacroLanguage('[人物A]\n[字幕]\n0.5: 阿甲 "Hello" dur=2 speakerId=B');
  const sub = (parsed.subtitles || [])[0] || null;
  ok('A2-1 宏解析保留字幕 speaker 显示名并读取显式 speakerId',
    Boolean(sub) && String(sub.text || '').includes('Hello') && sub.speakerId === 'B' && String(sub.speaker) === '阿甲',
    JSON.stringify(sub));
  const line = sub ? serializeSubtitleLine(sub) : '';
  const parsedBack = parseMacroLanguage('[字幕]\n' + line);
  const subBack = (parsedBack.subtitles || [])[0] || null;
  const roundtrip = macroToLanguage(parsed);
  ok('A2-2 字幕 speakerId 在序列化/往返后保留（旧字幕无 speakerId 不多写字段）',
    /speakerId=B/.test(line) && subBack?.speakerId === 'B' && /speakerId=B/.test(roundtrip)
    && !/speakerId=/.test(serializeSubtitleLine({ time: 1, speaker: 'A', text: '旧字幕', duration: 1 })),
    JSON.stringify({ line, roundtripHas: /speakerId=B/.test(roundtrip), subBack }));
  const brideSubs = (parseMacroLanguage(macro).subtitles || []);
  ok('A2-3 首片 5 条字幕全部带 speakerId 且与角色身份一致，宏文本写出 speakerId=',
    brideSubs.length === 5 && brideSubs.every((s) => s.speakerId === 'A' || s.speakerId === 'B')
    && (macro.match(/speakerId=/g) || []).length >= 5,
    JSON.stringify(brideSubs.map((s) => s.speakerId)));

  const blockedWithFlag = resolveDurationExtensionDecision({
    targetType: 'track', type: 'thrust_step', node: { duration: 1.4, playbackPolicy: { mode: 'keyed' } },
    playbackPolicy: { mode: 'keyed' }, playbackCompiled: { ok: true }, policyCompiles: true,
    usePlaybackPolicies: true, asDialogueCarrier: true, deficit: 1.0,
  });
  const notBlockedWithoutFlag = resolveDurationExtensionDecision({
    targetType: 'track', type: 'thrust_step', node: { duration: 1.4, playbackPolicy: { mode: 'keyed' } },
    playbackPolicy: { mode: 'keyed' }, playbackCompiled: { ok: true }, policyCompiles: true,
    usePlaybackPolicies: true, deficit: 1.0,
  });
  ok('A2-4 仅当作为对白承载申请时拦截武器/格斗动作（combat-action-not-dialogue-carrier），WP19 通用时长合同不变',
    blockedWithFlag.blocked === true && blockedWithFlag.code === 'combat-action-not-dialogue-carrier'
    && notBlockedWithoutFlag.blocked !== true && notBlockedWithoutFlag.code !== 'combat-action-not-dialogue-carrier',
    JSON.stringify({ blockedWithFlag, notBlockedWithoutFlag }));

  const dtpSrc = fs.readFileSync(path.join(ROOT, 'js/dialogue-timing-plan.mjs'), 'utf8');
  ok('A2-5 对白时长计划显式以 asDialogueCarrier:true 调用合同，并带 skippedAsDialogueCarrier 诊断',
    /asDialogueCarrier:\s*true/.test(dtpSrc) && /skippedAsDialogueCarrier/.test(dtpSrc));

  const p = createHeadlessCutPlayer().player;
  const impRes = p.importMacroLanguage(macro);
  const weaponNode = p.tracks.flatMap((t) => t.nodes).find((n) => n.type === 'thrust_step');
  const tPlan = typeof p.buildTimingPlan === 'function' ? null : null;
  ok('A2-6 首片导入后字幕带 speakerId 且武器动作时长保持宏原始值',
    p.tracks.some((tr) => tr.nodes.some((n) => n.type === 'thrust_step')) && weaponNode && Math.abs(Number(weaponNode.duration) - 1.4) < 1e-6
    && (p.subtitles || []).length === 5 && p.subtitles.every((s) => s.speakerId === 'A' || s.speakerId === 'B'),
    JSON.stringify({ ok: impRes?.ok, dur: weaponNode?.duration, subs: (p.subtitles || []).map((s) => s.speakerId) }));
}

// ── B 配对关系更新与类型同步 ───────────────────────────────────────────────
console.log('B. 类型变化同步 / alreadyBound 更新 / nid 锚定 / fallback 报告');
{
  const macroNid = annotateMacroWithNids(macro);
  const p = createHeadlessCutPlayer().player;
  p.importMacroLanguage(macroNid);
  const a1 = p.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
  const edge = p._w10Combat.edges[0];
  const attackNode = p.tracks.flatMap((t) => t.nodes).find((n) => n.id === edge.attackNodeId);
  const oldType = attackNode.type;
  const newType = 'wrist_flick';
  const macroChanged = macroNid.split('\n').map((line) => (line.includes(`nid=${attackNode.id}`) && line.includes(oldType)) ? line.replace(oldType, newType) : line).join('\n');
  const baked = bakeCombatEdgeOffsets(p, edge.id, { sampleHz: 30 });
  ok('B1-0 前置：边已烘焙', baked?.ok === true && Boolean(p._w10Combat.edges.find((e) => e.id === edge.id).bake), JSON.stringify(baked && { ok: baked.ok }));
  const r = p.applyMacroTextPreservingScheduling(macroChanged, { combatRelations: rels });
  const edgeAfter = p._w10Combat.edges.find((e) => e.id === edge.id) || p._w10Combat.edges[0];
  const nodeAfter = p.tracks.flatMap((t) => t.nodes).find((n) => n.id === edge.attackNodeId);
  ok('B1-1 保留 nid 改动作类型后 sidecar 合并同步 edge.metadata.attackType 并清旧 bake，宏警告有同步条数',
    r?.ok !== false && nodeAfter?.type === newType && edgeAfter?.metadata?.attackType === newType
    && !edgeAfter?.bake && Array.isArray(r?.w10TypeSync) && r.w10TypeSync.length >= 1
    && (r?.macroWarnings || []).some((w) => /配对元数据已随节点类型同步/.test(String(w))),
    JSON.stringify({ ok: r?.ok, nodeType: nodeAfter?.type, metaAtk: edgeAfter?.metadata?.attackType, bake: Boolean(edgeAfter?.bake), sync: r?.w10TypeSync, warnings: r?.warnings }));
  const directSync = syncCombatEdgeNodeTypes(p);
  ok('B1-2 已同步后再次 sync 幂等（无变化返回空）', Array.isArray(directSync) && directSync.length === 0, JSON.stringify(directSync));

  // B2 alreadyBound 不吞显式更新
  const p2 = createHeadlessCutPlayer().player;
  p2.importMacroLanguage(macro);
  p2.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
  const e2 = p2._w10Combat.edges[0];
  e2.distanceKeys = [{ dt: 0, distance: 1.6 }];
  e2.metadata.defenseShare = 0.1;
  bakeCombatEdgeOffsets(p2, e2.id, { sampleHz: 30 });
  const bres = bindCombatNodes(p2, {
    attackNodeId: e2.attackNodeId, defenseNodeId: e2.defenseNodeId,
    metadata: { defenseShare: 0.8 }, distanceKeys: [{ dt: 0, distance: 2.4 }, { dt: 0.5, distance: 1.6 }, { dt: 1, distance: 2.0 }],
  });
  ok('B2-1 alreadyBound 时显式 defenseShare/三段曲线写入且清 bake、记 w10-relation-update 历史',
    bres.ok === true && bres.alreadyBound === true && bres.updated === true
    && bres.changedFields.includes('metadata.defenseShare') && bres.changedFields.includes('distanceKeys')
    && Math.abs(Number(e2.metadata.defenseShare) - 0.8) < 1e-6 && e2.distanceKeys.length === 3 && !e2.bake
    && (p2._w10PairHistory || []).some((h) => h.kind === 'w10-relation-update'),
    JSON.stringify({ ok: bres.ok, updated: bres.updated, changedFields: bres.changedFields, share: e2.metadata?.defenseShare, keys: e2.distanceKeys?.length, bake: Boolean(e2.bake) }));
  const bSame = bindCombatNodes(p2, { attackNodeId: e2.attackNodeId, defenseNodeId: e2.defenseNodeId, metadata: { defenseShare: 0.8 } });
  ok('B2-2 无字段变化时保持幂等（不写历史不报 updated）',
    bSame.ok === true && bSame.alreadyBound === true && !bSame.updated && bSame.changedFields === undefined,
    JSON.stringify({ ok: bSame.ok, updated: bSame.updated, changedFields: bSame.changedFields }));

  // B3 nid 锚定改类型：提案本身携带旧 nid，宏节点保留同 nid 但动作类型已换
  const p3 = createHeadlessCutPlayer().player;
  p3.importMacroLanguage(macroChanged);
  const relsNid = rels.map((rel) => rel.id === 'bride_rel_01'
    ? { ...rel, attackNid: attackNode.id, defenseNid: edge.defenseNodeId }
    : rel);
  const a3 = p3.applyCombatRelationsFromProposal(relsNid, { autoPairFallback: false });
  const e3 = p3._w10Combat.edges[0];
  const a3first = a3.applied?.find((x) => x.relationId === 'bride_rel_01');
  ok('B3 宏改动作类型但保留 nid 时 proposal 仍按 nid 锚定，applied 记录 typeChanged，metadata 用新类型',
    a3.applied?.length === 10 && a3.skipped?.length === 0 && e3?.metadata?.attackType === newType
    && a3first?.attackBasis === 'node-id' && a3first?.attackTypeChanged === true,
    JSON.stringify({ applied: a3.applied?.length, skipped: a3.skipped, metaType: e3?.metadata?.attackType, first: a3first }));

  // B4 fallback 报告：显式条目动作类型与 nid 都不存在 → 跳过 + 自动配对兜底须报告
  const p4 = createHeadlessCutPlayer().player;
  p4.importMacroLanguage(macro);
  const relsBad = rels.map((rel, i) => i === 0 ? { ...rel, attackAction: 'ghost_action_absent', defenseAction: 'ghost_defense_absent', attackNid: 'ghost_nid_missing', defenseNid: 'ghost_nid_missing2' } : { ...rel });
  const a4 = p4.applyCombatRelationsFromProposal(relsBad, { autoPairFallback: true });
  const hasWarn = (a4.warnings || []).some((w) => w?.code === 'explicit-relations-auto-pair-fallback');
  ok('B4 显式关系失配走 fallback 时如实报告：fallbackUsed/explicitSkipped/autoPaired + warning',
    a4.fallbackUsed === true && a4.fallbackSummary
    && a4.fallbackSummary.explicitSkipped >= 1 && Array.isArray(a4.fallbackSummary.explicitSkippedIds)
    && a4.fallbackSummary.autoPaired >= 1 && hasWarn,
    JSON.stringify({ fallbackUsed: a4.fallbackUsed, summary: a4.fallbackSummary, warnings: a4.warnings, applied: a4.applied?.length, skipped: a4.skipped?.length }));
}

// ── C 预检与播放同源（双轨偏移） ───────────────────────────────────────────
console.log('C. preflight 二次修正与播放双轨偏移同源');
{
  const p = createHeadlessCutPlayer().player;
  p.importMacroLanguage(macro);
  p.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
  const edge = p._w10Combat.edges.find((e) => Number(e.metadata?.defenseShare) >= 0.74 && e.engagementMode === 'melee_weapon');
const shareNow = Number(edge.metadata.defenseShare);
  const refs = p.tracks.flatMap((t) => t.nodes.map((n) => ({ t, n })));
  const aRef = refs.find((x) => x.n.id === edge.attackNodeId);
  const dRef = refs.find((x) => x.n.id === edge.defenseNodeId);
  const probeT = Number(dRef.n.time) + 0.9;
  const customRes = (ctx) => {
    const id = String(ctx?.node?.id || '');
    const tNow = Number(ctx?.time ?? probeT);
    if (id === String(aRef.n.id)) return { x: 0, y: 15, z: 0 };
    return { x: 2.5, y: 15, z: 0.1 * (tNow - probeT) };
  };
  const pf = preflightCombatEdge(p, edge.id, { time: probeT, positionResolver: customRes });
  const offs = collectCombatOffsetsAtTime(p, probeT, { positionResolver: customRes });
  const oA = offs.get(aRef.t.id) || { x: 0, z: 0 };
  const oD = offs.get(dRef.t.id) || { x: 0, z: 0 };
  const actualDist = Math.hypot((0 + oA.x) - (2.5 + oD.x), (0 + oA.z) - (0.1 * (probeT - probeT) + oD.z));
  const sec = pf.secondary || {};
  const predicted = sec.predictedDistance;
  ok('C1 preflight 输出双轨 defenseOffset + defenseShare，并按攻守双轨偏移预测有效距离',
    pf.ok !== false && sec.defenseShare === shareNow && sec.defenseOffset && Number.isFinite(predicted)
    && Math.abs(Number(predicted) - actualDist) < 0.05,
    JSON.stringify({ pfStatus: pf.status, defenseShare: sec.defenseShare, defenseOffset: sec.defenseOffset, predicted, actualDist: Number(actualDist.toFixed(4)), oA, oD }));
  const pfCli = preflightCombatForHost(p, { edgeId: edge.id, time: probeT, positionResolver: customRes });
  const cliSec = pfCli?.secondary || {};
  ok('C2 CLI preflightCombatForHost 透传 positionResolver 并同样输出 secondary.defenseShare/defenseOffset 与 predictedDistance',
    pfCli && cliSec.defenseShare === shareNow && Boolean(cliSec.defenseOffset) && Number.isFinite(Number(cliSec.predictedDistance))
    && Math.abs(Number(cliSec.predictedDistance) - actualDist) < 0.05,
    JSON.stringify({ keys: Object.keys(pfCli || {}), sec: cliSec && { share: cliSec.defenseShare, predicted: cliSec.predictedDistance, defenseOffset: cliSec.defenseOffset }, actualDist: Number(actualDist.toFixed(4)) }));

  const dtp = p.tracks.flatMap((t) => t.nodes).find((n) => n.type === 'thrust_step');
  const heldTime = Number(dtp.time) + 0.4;
  const pfMid = preflightCombatEdge(p, edge.id, { time: heldTime, positionResolver: customRes });
  ok('C3 secondary.t0 取 max(攻/守起点)（守方尚未开场时预检仍按守方起点），preflight 不早于双轨共同窗',
    pfMid.ok !== false && Number(pfMid.secondary?.t0 ?? -1) >= Math.max(Number(aRef.n.time), Number(dRef.n.time)) - 1e-6,
    JSON.stringify({ secT0: pfMid.secondary?.t0, attackStart: aRef.n.time, defenseStart: dRef.n.time, outcome: pfMid.secondary?.outcome }));
}

// ── D 多键曲线与 defenseShare 服务/UI/CLI ─────────────────────────────────
console.log('D. 多段距离曲线读法 + defenseShare 服务/UI/CLI');
{
  const p = createHeadlessCutPlayer().player;
  p.importMacroLanguage(macro);
  p.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
  const edge = p._w10Combat.edges.find((e) => (e.distanceKeys || []).length === 4 && Number(e.metadata?.defenseShare) >= 0.74);
const sharePct = Math.round(Number(edge.metadata.defenseShare) * 100);
const shareAttr = String(edge.metadata.defenseShare);
  const ui = renderPairCurvePanelHtml(p, edge.attackNodeId, { time: Number(edge.defenseContactAt ?? 4) });
  ok('D1 UI 面板：多键曲线读作“多段距离曲线（4 键）”，显示守方分担与真值一致，有滑条与 data-defense-share',
    /多段距离曲线（4 键）/.test(ui) && ui.includes(`守方分担 ${sharePct}%`)
    && /w10CurveDefenseShareSlider/.test(ui) && ui.includes(`data-defense-share="${shareAttr}"`),
    ui.slice(0, 300));

  const setRes = setCombatEdgeDefenseShare(p, edge.id, 0.6);
  const inter = getCombatEdgeInteraction(p, edge.id);
  ok('D2 服务设置 defenseShare=0.6：写 metadata、清 bake、记历史；interaction 读回 0.6，UI 读作 60%',
    setRes.ok === true && setRes.changed === true && Math.abs(Number(edge.metadata.defenseShare) - 0.6) < 1e-6
    && inter.defenseShare === 0.6 && inter.requestedDefenseShare === 0.6 && inter.defenseShareBypassedByPath === false
    && (p._w10PairHistory || []).some((h) => h.kind === 'w10-defense-share')
    && /守方分担 60%/.test(renderPairCurvePanelHtml(p, edge.attackNodeId, { time: Number(edge.defenseContactAt ?? 4) })),
    JSON.stringify({ ok: setRes.ok, share: inter.defenseShare, bypass: inter.defenseShareBypassedByPath }));
  const clampRes = setCombatEdgeDefenseShare(p, edge.id, 3);
  ok('D3 defenseShare 越界钳制到 1（不写非法值）', clampRes.ok === true && clampRes.defenseShare === 1, JSON.stringify(clampRes && { share: clampRes.defenseShare }));

  // 移动防守带 path → 旁路
  const pB = createHeadlessCutPlayer().player;
  pB.importMacroLanguage(macro);
  pB.applyCombatRelationsFromProposal(rels, { autoPairFallback: false });
  const evadeEdge = pB._w10Combat.edges.find((e) => e.engagementMode === 'evade_weapon');
  const defNode = pB.tracks.flatMap((t) => t.nodes).find((n) => n.id === evadeEdge.defenseNodeId);
  const curNode = defNode.path ? defNode : null;
  const evadeShare = setCombatEdgeDefenseShare(pB, evadeEdge.id, 0.45);
  const evadeInter = getCombatEdgeInteraction(pB, evadeEdge.id);
  const evadeUi = renderPairCurvePanelHtml(pB, evadeEdge.attackNodeId, { time: Number(evadeEdge.defenseContactAt ?? 4) });
  ok('D4 移动防守/带 path：请求值保留、生效值按 0 旁路、UI 显式提示“分担 XX 已旁路”且滑条禁用',
    evadeShare.ok === true && evadeInter.requestedDefenseShare === 0.45 && evadeInter.defenseShare === 0
    && evadeInter.defenseShareBypassedByPath === Boolean(defNode.path) && (!defNode.path || (/已旁路/.test(evadeUi) && /w10DefenseShareBypassHint/.test(evadeUi))),
    JSON.stringify({ req: evadeInter.requestedDefenseShare, eff: evadeInter.defenseShare, bypass: evadeInter.defenseShareBypassedByPath, hasPath: Boolean(defNode.path), mode: evadeEdge.engagementMode }));

  const summary = listCombatEdgesForHost(p);
  const s0 = summary.edges?.[0] || {};
  ok('D5 CLI 边摘要含 share/keys/keyCount/mode/distance（当前值可读）',
    'share' in s0 && 'keys' in s0 && 'keyCount' in s0 && 'mode' in s0 && Number.isFinite(Number(s0.share)) && Number(s0.keyCount) >= 1,
    JSON.stringify(s0));
  const prevKeyCount = p._w10Combat.edges.find((e) => e.id === edge.id).distanceKeys.length;
  const setCurve = setCombatCurveForHost(p, { edgeId: edge.id, direction: 'separate', speed: 1.1, defenseShare: 0.35 });
  ok('D6 curve set 覆盖多键曲线时报告 overwrote-multikey-distance-curve，并可同时写入 defenseShare',
    setCurve.ok === true && (setCurve.warnings || []).some((w) => w.code === 'overwrote-multikey-distance-curve')
    && Array.isArray(setCurve.previousKeys) && setCurve.previousKeys.length === prevKeyCount
    && Math.abs(Number(edge.metadata.defenseShare) - 0.35) < 1e-6,
    JSON.stringify({ ok: setCurve.ok, warnings: setCurve.warnings, prev: setCurve.previousKeys?.length, prevKeyCount, share: edge.metadata?.defenseShare }));
  const keysBeforeShareOnly = JSON.stringify(edgeShareKeys(p, edge.id));
  const shareOnly = setCombatShareForHost(p, { edgeId: edge.id, defenseShare: 0.5 });
  ok('D7 只改 share（setCombatShareForHost）不误伤已有曲线键',
    shareOnly.ok === true && Math.abs(Number(edge.metadata.defenseShare) - 0.5) < 1e-6
    && JSON.stringify(edgeShareKeys(p, edge.id)) === keysBeforeShareOnly,
    JSON.stringify({ ok: shareOnly.ok, share: edge.metadata?.defenseShare, keysBeforeShareOnly, after: edgeShareKeys(p, edge.id) }));
  function edgeShareKeys(host, eid) {
    const e = host._w10Combat.edges.find((x) => x.id === eid);
    return Array.isArray(e?.distanceKeys) ? e.distanceKeys : [];
  }

  // CLI 真子进程：combat share --defense-share
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp39-fix-'));
  try {
    const projPath = path.join(tmpDir, 'bride.voxel.json');
    fs.writeFileSync(projPath, JSON.stringify(p.exportProjectDocument()));
    const cliPath = path.join(ROOT, 'cli.mjs');
    const runCli = (args) => {
      const res = spawnSync(process.execPath, [cliPath, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
      let json = null;
      try { json = JSON.parse(res.stdout); } catch { /* ignore */ }
      return { code: res.status, json, stderr: res.stderr || '' };
    };
    const help = runCli(['combat', '--help']);
    const helpText = `${help.json ? JSON.stringify(help.json) : ''}${help.stderr}`;
    const shareRun = runCli(['combat', 'share', projPath, '--edge', edge.id, '--defense-share', '0.25', '--in-place', '--json']);
    ok('D8 CLI combat share --defense-share 子进程成功，返回 share/keys/mode；帮助登记 --defense-share',
      helpText.includes('--defense-share') && shareRun.code === 0 && shareRun.json?.ok !== false
      && shareRun.json?.edge?.share !== undefined && Math.abs(Number(shareRun.json.edge.share) - 0.25) < 1e-6,
      JSON.stringify({ helpHas: helpText.includes('--defense-share'), code: shareRun.code, ok: shareRun.json?.ok, edge: shareRun.json?.edge && { share: shareRun.json.edge.share, keyCount: shareRun.json.edge.keyCount, mode: shareRun.json.edge.mode }, err: shareRun.stderr.slice(0, 120) }));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// ── E1 2v1 同守多边偏移仲裁 ──────────────────────────────────────────────
console.log('E1. 同角色重叠多边偏移仲裁');
{
  const macro2v1 = ['[人物A]', '0: thrust_step dur=1.4 target=C', '[人物B]', '0: feint_lash dur=1.6 target=C', '[人物C]', '0: sword_parry dur=2.5 target=A'].join('\n');
  const p = createHeadlessCutPlayer().player;
  p.importMacroLanguage(macro2v1);
  const nA = p.tracks[0].nodes[0], nB = p.tracks[1].nodes[0], nC = p.tracks[2].nodes[0];
  const rels2 = [
    { id: 'r1', attacker: 'A', defender: 'C', attackAction: 'thrust_step', defenseAction: 'sword_parry', attackTime: 0, defenseTime: 0, attackNodeId: nA.id, defenseNodeId: nC.id, contactDistance: 1.6, defenseShare: 0.45 },
    { id: 'r2', attacker: 'B', defender: 'C', attackAction: 'feint_lash', defenseAction: 'sword_parry', attackTime: 0, defenseTime: 0, attackNodeId: nB.id, defenseNodeId: nC.id, contactDistance: 1.6, defenseShare: 0.45 },
  ];
  const a = p.applyCombatRelationsFromProposal(rels2, { autoPairFallback: false });
  const resolver = (ctx) => {
    const id = String(ctx?.node?.id || '');
    if (id === String(nA.id)) return { x: -1.8, y: 15, z: 0 };
    if (id === String(nB.id)) return { x: -1.8, y: 15, z: -1.2 };
    return { x: 0, y: 15, z: 0 };
  };
  const tProbe = Number(nC.time) + 0.45;
  const diagList = [];
  const offs = collectCombatOffsetsAtTime(p, tProbe, { positionResolver: resolver, diagnostics: diagList });
  const cOff = offs.get(p.tracks[2].id);
  const diagHit = diagList.find((d) => d && d.code === 'w10-overlap-offset-arbitrated');
  ok('E1-1 2v1 两条边同刻叠加到守方 C：合成偏移被等比压回单边上限，标 arbitrated 并带仲裁元数据',
    a.applied?.length === 2 && Boolean(cOff) && cOff.arbitrated === true
    && cOff.arbitration && cOff.arbitration.edgeCount === 2 && cOff.arbitration.scale > 0 && cOff.arbitration.scale <= 1
    && Math.hypot(cOff.x, cOff.z) <= Number(cOff.arbitration.cap) + 1e-6,
    JSON.stringify({ applied: a.applied?.length, cOff }));
  ok('E1-2 诊断通道记录 w10-overlap-offset-arbitrated（trackId/边数/raw→cap/scale）',
    Boolean(diagHit) && diagHit.trackId === p.tracks[2].id && Array.isArray(diagHit.edges) && diagHit.edges.length === 2
    && Number(diagHit.scale) > 0 && Number(diagHit.scale) <= 1,
    JSON.stringify({ diagHit, diagList }));
}

// ── E2 主页通用预设注册表与 handoff 锚点 ──────────────────────────────────
console.log('E2. 主页通用预设注册表加载与 handoff 锚点');
{
  const gameSrc = fs.readFileSync(path.join(ROOT, 'js/game.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const dataPresets = [...html.matchAll(/data-preset="([^"]+)"/g)].map((m) => m[1]);
  const norm = (s) => String(s || '').replace(/_/g, '').toLowerCase();
  const regIds = PRESET_REGISTRY.map((p) => p.id);
  const unmapped = dataPresets.filter((dp) => !regIds.some((id) => norm(id) === norm(dp)));
  ok('E2-1 主页 12 个 data-preset 按钮都能按归一化键映射到 PRESET_REGISTRY', dataPresets.length === 12 && unmapped.length === 0,
    JSON.stringify({ count: dataPresets.length, unmapped }));

  const loaded = [];
  for (const meta of PRESET_REGISTRY) {
    try {
      const reg = await loadPreset(meta.id);
      loaded.push({ id: meta.id, ok: Boolean(reg) && typeof reg.macro === 'string' && reg.macro.length > 0 });
    } catch (e) { loaded.push({ id: meta.id, ok: false, err: String(e && e.message || e) }); }
  }
  ok('E2-2 注册表每个预设可动态加载且产出非空宏文本', loaded.length === PRESET_REGISTRY.length && loaded.every((x) => x.ok),
    JSON.stringify(loaded.filter((x) => !x.ok)));

  ok('E2-3 game.js _loadPreset 走注册表（async / PRESET_REGISTRY / loadRegistryPreset），按 id 归一匹配，保留旧兜底',
    /async _loadPreset\s*\(/.test(gameSrc) && /PRESET_REGISTRY/.test(gameSrc) && /loadRegistryPreset/.test(gameSrc)
    && /normPresetKey\(p\.id\)\s*===\s*normPresetKey\(presetId\)/.test(gameSrc));
  ok('E2-4 主页交接按文本或关系锚点行匹配（_combatHandoffAnchorsMatch），预设加载写 presetId/presetKey/text/relations',
    /_combatHandoffAnchorsMatch\s*\(/.test(gameSrc) && /combatHandoff\.text === combatRawText \|\| this\._combatHandoffAnchorsMatch\(/.test(gameSrc)
    && /presetId:\s*resolvedPresetId,\s*presetKey:\s*presetId,\s*text:\s*macroText,\s*relations/.test(gameSrc));
  const regBride = PRESET_REGISTRY.find((p) => norm(p.id) === norm('cliff_duel_25'));
  ok('E2-5 首片 cliff_duel_25 已在注册表且加载出的伴随数据含 10 条 combatRelations',
    Boolean(regBride) && Array.isArray(preset.combatRelations) && preset.combatRelations.length === 10,
    JSON.stringify({ regBride: regBride && regBride.id, rels: preset.combatRelations?.length }));
}

console.log(`P-w39-fixes: ${passed}/${failed}`);
console.log(JSON.stringify({ judgment: 'P-w39-fixes', passed, failed }));
process.exit(failed > 0 ? 1 : 0);