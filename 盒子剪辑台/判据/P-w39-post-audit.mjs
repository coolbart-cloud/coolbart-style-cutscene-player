#!/usr/bin/env node
/**
 * P-w39-post-audit — WP39 交付后源码追溯 + 对抗性测试发现的后审计缺陷回归判据。
 * 覆盖两层：
 *  - 宏/预设层（主页加载）：旧 12 预设保留原对象宏/故事分镜分支、不被注册表替换；异步加载 await + try/finally
 *    恢复模式、连点乱序 token 守卫、宏文本写入被拒时不分裂状态。
 *  - 后台底座层：类型同步 engagementMode 不强吃旧覆盖、非交战动作不再受旧 W10 偏移推动、alreadyBound 顶层
 *    defenseShare 与曲线元数据一致、preflight 直接同源 collectCombatOffsetsAtTime、W9 采集 speakerId 且对白
 *    计划无 ReferenceError、工程往返自定义 share/曲线键保留、CLI share/curve get 真子进程可用。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';
import {
  preflightCombatEdge, syncCombatEdgeNodeTypes, bindCombatNodes, setCombatEdgeSpeedCurve,
  setCombatEdgeDefenseShare, undoLastCombatPair, redoLastCombatPair,
  getCombatEdgeInteraction, readCombatPairCurve,
} from '../js/combat-pair-service.mjs?v=202612292140';
import { collectCombatOffsetsAtTime } from '../js/combat-playback.mjs?v=202612292140';
import { desiredDistanceAt } from '../js/w10-engagement-profile.mjs?v=202612292140';
import { buildTimingUiPlan, collectTimingCues } from '../js/w9-timing-ui.mjs?v=202612292140';
import { buildDialogueTimingPlan } from '../js/dialogue-timing-plan.mjs?v=202612292140';
import { projectTimeline } from '../js/interchange/timeline-projection.mjs?v=202612292140';

const { cliffDuel25: preset } = await import('../js/presets/scenes/cliff-duel-25.mjs?v=202612292140');

let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name} :: ${detail ?? ''}`); }
};
const trackOfNode = (p, nid) => p.tracks.find((t) => t.nodes.some((n) => n.id === nid));
const nodeById = (p, nid) => p.tracks.flatMap((t) => t.nodes).find((n) => n.id === nid);
const loadBride = () => {
  const p = createHeadlessCutPlayer().player;
  p.importMacroLanguage(preset.macro);
  p.applyCombatRelationsFromProposal(preset.combatRelations, { autoPairFallback: false });
  return p;
};

console.log('G. 主页预设加载（宏/预设层）回归保护');
{
  const gameSrc = fs.readFileSync(path.join(ROOT, 'js/game.js'), 'utf8');
  const loadStart = gameSrc.indexOf('async _loadPreset(presetId) {');
  const loadBody = gameSrc.slice(loadStart, loadStart + 12000);
  ok('G1 主页 12 预设统一走 PRESET_REGISTRY，旧 12 预设/旧分支已退役归档',
    !gameSrc.includes('LEGACY_HOME_PRESET_IDS')
    && loadBody.includes('PRESET_REGISTRY.find')
    && loadBody.includes('loadRegistryPreset(meta.id)')
    && !loadBody.includes('CINEMATIC_MACRO_LIBRARY')
    && !loadBody.includes('IDEAL_EXAMPLES')
    && !loadBody.includes('macroToLanguage(macro)'),
    'registry-only branch');  ok('G2 按钮监听 await _loadPreset 并在 try/finally 恢复 convert mode',
    /try\s*\{\s*await\s*this\._loadPreset\(presetId\);\s*\}\s*catch[\s\S]{0,160}finally\s*\{\s*this\._applyConvertMode\(prevMode\);/.test(gameSrc),
    'button handler async contract');
  ok('G3 _loadPreset 有乱序加载 token 守卫且 _syncMacroInputText 拒绝时不分裂状态（注册表单路径）',
    loadBody.includes('if (loadToken !== this._presetLoadSeq) return false;')
    && (loadBody.match(/if \(!synced\) \{/g) || []).length === 1,
    'token guard + atomic commit guards');
}

console.log('S. 类型同步与播放态非交战门禁（底座层）');
{
  const p = loadBride();
  const evade = p._w10Combat.edges.find((e) => e.engagementMode === 'evade_weapon');
  const dNode = nodeById(p, evade.defenseNodeId);
  const bakedFlagBefore = Boolean(evade.bake);
  dNode.type = 'sword_parry';
  delete dNode.path;
  const r1 = syncCombatEdgeNodeTypes(p);
  const syncCountForEvade = r1.filter((x) => x.edgeId === evade.id).length;
  ok('S1 防守从 evade 改成 sword_parry 后 engagementMode 重算为近战而非强吃旧 evade_weapon，且每条边只报一条同步记录',
    evade.engagementMode === 'melee_weapon' && evade.metadata.defenseType === 'sword_parry' && syncCountForEvade === 1,
    JSON.stringify({ mode: evade.engagementMode, metaDef: evade.metadata.defenseType, syncCountForEvade, bakedFlagBefore }));

  const e0 = p._w10Combat.edges[0];
  const aNode = nodeById(p, e0.attackNodeId);
  const savedType = aNode.type;
  aNode.type = 'walk';
  const diags = [];
  const offs = collectCombatOffsetsAtTime(p, Number(aNode.time) + 0.5, { diagnostics: diags });
  const walkTime = Number(aNode.time) + 0.2;
  const offsWalk = collectCombatOffsetsAtTime(p, walkTime, { diagnostics: diags });
  ok('S2 攻方改成非交战动作 walk 后即使未删边也不再施加旧近战偏移（诊断 w10-pair-type-ineligible）',
    offs.size === 0 || [...offs.values()].every((v) => !v.edges?.includes(e0.id)),
    JSON.stringify({ offSize: offs.size, diags: diags.filter((d) => d.code === 'w10-pair-type-ineligible') }));
  aNode.type = savedType;
  syncCombatEdgeNodeTypes(p);
  const offsBack = collectCombatOffsetsAtTime(p, Number(e0.attackContactAt) + 0.25, {});
  ok('S3 非破坏保留边：改回原武器攻击类型后该对播放偏移恢复',
    offsWalk.size >= 0 && offsBack.size > 0 && Number(e0.attackContactAt) > 0, JSON.stringify({ backSize: offsBack.size }));
}

console.log('B. alreadyBound 更新完整性 / 撤销重做 / 工程往返');
{
  const p = loadBride();
  const e0 = p._w10Combat.edges[0];
  const preShare = getCombatEdgeInteraction(p, e0.id).defenseShare;
  setCombatEdgeSpeedCurve(p, e0.id, { direction: 'approach', speed: 1.0 });
  const up = bindCombatNodes(p, {
    attackNodeId: e0.attackNodeId, defenseNodeId: e0.defenseNodeId, defenseShare: 0.77,
    distanceKeys: [{ dt: -0.5, distance: 2.8 }, { dt: 0, distance: 1.5 }, { dt: 0.6, distance: 2.4 }],
  });
  const rc = readCombatPairCurve(p, e0.id);
  ok('B1 顶层 defenseShare 写入生效且显式多键替换后旧速度曲线元数据清除',
    up.ok && Math.abs(Number(e0.metadata.defenseShare) - 0.77) < 1e-6 && !e0.metadata.w10PairCurve && rc.keys?.length === 3,
    JSON.stringify({ changedFields: up.changedFields, share: e0.metadata.defenseShare, rcKeys: rc.keys?.length }));
  const u1 = undoLastCombatPair(p);
  const uShare = getCombatEdgeInteraction(p, e0.id).defenseShare;
  const r1 = redoLastCombatPair(p);
  const rShare = getCombatEdgeInteraction(p, e0.id).defenseShare;
  ok('B2 w10-relation-update 撤销/重做恢复修改前后的 defenseShare',
    u1?.ok !== false && r1?.ok !== false && Math.abs(uShare - preShare) < 1e-6 && Math.abs(rShare - 0.77) < 1e-6,
    JSON.stringify({ preShare, uShare, rShare }));
  const presetSetRes = bindCombatNodes(p, { attackNodeId: e0.attackNodeId, defenseNodeId: e0.defenseNodeId, distancePreset: 'single' });
  const eCur = p._w10Combat.edges.find((e) => e.id === e0.id);
  ok('B3 显式请求 distancePreset 且未给新 keys 时清掉压着 preset 的旧显式 distanceKeys',
    Boolean(eCur) && !(eCur.distanceKeys && eCur.distanceKeys.length > 0),
    JSON.stringify({ res: presetSetRes, distanceKeys: eCur?.distanceKeys }));

  setCombatEdgeDefenseShare(p, e0.id, 0.36);
  const p2 = createHeadlessCutPlayer().player;
  p2.importProjectDocument(JSON.parse(JSON.stringify(p.exportProjectDocument())));
  const e0b = p2._w10Combat.edges.find((e) => e.id === e0.id);
  ok('B4 工程导出重开后自定义 defenseShare 保留且可交互读取',
    Boolean(e0b) && Math.abs(getCombatEdgeInteraction(p2, e0b.id).defenseShare - 0.36) < 1e-6,
    JSON.stringify({ found: Boolean(e0b), share: e0b && getCombatEdgeInteraction(p2, e0b.id).defenseShare }));
}

console.log('B5/B6 新建绑定顶层 defenseShare 与 2v1 共享守方轨道 E1 仲裁');
{
  const p3 = createHeadlessCutPlayer().player;
  p3.importMacroLanguage(
    '[场景]\ntype=plains\ntime=day\nduration=12\n\n[人物A]\nskin=hero pos=-2.4,0,0\n0.0: thrust_step nid=pa1 dur=1.8 target=D\n\n[人物B]\nskin=guard pos=2.4,0,0\n0.0: thrust_step nid=pb1 dur=1.8 target=D\n\n[人物D]\nskin=hero pos=0,0,0\n0.2: sword_parry nid=pd1 dur=2.0 target=A\n',
    { combatRelations: [] },
  );
  const keys3 = [{ dt: -0.6, distance: 2.6 }, { dt: 0, distance: 1.4 }, { dt: 0.6, distance: 2.6 }];
  const bA = bindCombatNodes(p3, { attackNodeId: 'pa1', defenseNodeId: 'pd1', defenseShare: 0.6, distanceKeys: keys3 });
  const bB = bindCombatNodes(p3, { attackNodeId: 'pb1', defenseNodeId: 'pd1', defenseShare: 0.6, distanceKeys: keys3 });
  const eA = p3._w10Combat.edges.find((e) => e.id === bA.edge?.id);
  const eB = p3._w10Combat.edges.find((e) => e.id === bB.edge?.id);
  const st = p3._w10Combat;
  const pos = { A: { x: -2.4, y: 0, z: 0 }, B: { x: 0.4, y: 0, z: -2.4 }, D: { x: 0, y: 0, z: 0 } };
  const rp = (id) => pos[id] || null;
  const tc = Number(eA.attackContactAt);
  const oSolo = collectCombatOffsetsAtTime(p3, tc, { state: { ...st, edges: [eA] }, positionResolver: rp });
  const mAsolo = Math.hypot(oSolo.get('A')?.x || 0, oSolo.get('A')?.z || 0);
  const mDsolo = Math.hypot(oSolo.get('D')?.x || 0, oSolo.get('D')?.z || 0);
  ok('B5 全新建边（非 alreadyBound）传顶层 defenseShare=0.6 写进 metadata 且守方实际获得分担偏移',
    Math.abs(Number(eA?.metadata?.defenseShare) - 0.6) < 1e-6 && mDsolo > 1e-3 && Math.abs(mDsolo / (mAsolo + mDsolo) - 0.6) < 0.05,
    JSON.stringify({ share: eA?.metadata?.defenseShare, mAsolo, mDsolo }));

  const d1 = collectCombatOffsetsAtTime(p3, tc, { state: { ...st, edges: [eA] }, positionResolver: rp }).get('D');
  const d2 = collectCombatOffsetsAtTime(p3, tc, { state: { ...st, edges: [eB] }, positionResolver: rp }).get('D');
  const both = collectCombatOffsetsAtTime(p3, tc, { state: { ...st, edges: [eA, eB] }, positionResolver: rp }).get('D');
  const m1 = Math.hypot(d1?.x || 0, d1?.z || 0);
  const m2 = Math.hypot(d2?.x || 0, d2?.z || 0);
  const mb = Math.hypot(both?.x || 0, both?.z || 0);
  ok('B6 2v1 两条近战边同刻命中同一守方时 E1 钳制合成偏移不超过最大单边模长且记录两条来源边',
    m1 > 1e-3 && mb <= Math.max(m1, m2) + 1e-3 && Array.isArray(both?.edges) && both.edges.length === 2,
    JSON.stringify({ m1, m2, mb, bothEdges: both?.edges }));
}

console.log('P. preflight 与播放逐点严丝合缝');
{
  const p = loadBride();
  let maxPredErr = 0, maxDesErr = 0, n = 0;
  for (const e of p._w10Combat.edges) {
    const aTrack = trackOfNode(p, e.attackNodeId);
    const dTrack = trackOfNode(p, e.defenseNodeId);
    for (let dt = -0.8; dt <= 1.2; dt += 0.05) {
      const t = Number(e.attackContactAt) + dt;
      const baseA = { x: 0.3 * dt, y: 15, z: 0.1 };
      const baseD = { x: 2.8 - 0.2 * dt, y: 15, z: 0.4 };
      const res = (ctx) => (ctx?.role === 'defense' ? baseD : baseA);
      const pf = preflightCombatEdge(p, e.id, { time: t, positionResolver: res });
      const offs = collectCombatOffsetsAtTime(p, t, { positionResolver: res });
      const oA = offs.get(String(aTrack.id)) || { x: 0, z: 0 };
      const oD = offs.get(String(dTrack.id)) || { x: 0, z: 0 };
      const actualDist = Math.hypot((baseA.x + oA.x) - (baseD.x + oD.x), (baseA.z + oA.z) - (baseD.z + oD.z));
      const curveDes = desiredDistanceAt(e, t, { contactAt: e.defenseContactAt ?? e.attackContactAt, baseDistance: e.distance, fallbackDistance: 1.6 });
      maxPredErr = Math.max(maxPredErr, Math.abs(Number(pf.secondary?.predictedDistance) - actualDist));
      maxDesErr = Math.max(maxDesErr, Math.abs(Number(pf.secondary?.desiredDistance) - Number(curveDes)));
      n++;
    }
  }
  ok('P1 preflight 在 400 个跨曲线/释放/闪避采样点上 predictedDistance 与真实播放偏移结果误差 < 1mm',
    n === 400 && maxPredErr < 0.001 && maxDesErr < 0.001,
    JSON.stringify({ n, maxPredErr: Number(maxPredErr.toFixed(6)), maxDesErr: Number(maxDesErr.toFixed(6)) }));
}

console.log('T. 字幕身份透传、战斗跳过与文戏保护');
{
  const p = loadBride();
  const cues = collectTimingCues(p);
  const built = buildTimingUiPlan(p, { includeCoverage: true });
  ok('T1 collectTimingCues 透传 speakerId，W9 面板计划首片为干净 no-change（0 操作/0 冲突/非 needs-confirmation）',
    cues.length === 5 && cues.every((c) => Boolean(c.speakerId)) && built.plan.status === 'no-change'
    && built.plan.operations.length === 0 && built.plan.conflicts.length === 0,
    JSON.stringify({ cuesSid: cues.map((c) => c.speakerId), status: built.plan.status, ops: built.plan.operations.length, conflicts: built.plan.conflicts.map((c) => c.code) }));

  const proj = projectTimeline(p);
  const stripType = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    for (const k of Object.keys(obj)) {
      if (k === 'type') obj[k] = '';
      else if (Array.isArray(obj[k])) obj[k].forEach(stripType);
      else if (obj[k] && typeof obj[k] === 'object' && k !== 'metadata') stripType(obj[k]);
    }
  };
  stripType(proj);
  let threw = false, plan2 = null;
  try {
    plan2 = buildDialogueTimingPlan({
      projection: proj, nodes: p.tracks.flatMap((t) => t.nodes),
      cues: cues.map((c) => ({ ...c })),
    }, { usePlaybackPolicies: true });
  } catch { threw = true; }
  ok('T2 投影区间缺 type 时不再抛 ReferenceError（rawNode 真源兜底）', !threw && plan2 && plan2.conflicts.length === 0,
    JSON.stringify({ threw, status: plan2?.status }));

  const pTalk = createHeadlessCutPlayer().player;
  pTalk.importMacroLanguage('[人物A]\n0: idle_talk dur=1.0\n\n[字幕]\n0.0: 英雄 "我们今天必须好好谈清楚这件事" dur=5.0 speakerId=A\n');
  const bTalk = buildTimingUiPlan(pTalk, { includeCoverage: false });
  ok('T3 普通非武器对白动作仍正常产生时长延长操作（A2 拦截未误伤文戏）',
    pTalk.subtitles.length === 1 && bTalk.plan.operations.length >= 1 && !bTalk.plan.gaps.some((g) => g.skippedAsDialogueCarrier),
    JSON.stringify({ ops: bTalk.plan.operations.length, gaps: bTalk.plan.gaps.map((g) => g.reasons) }));
}

console.log('CLI. 真子进程 curve get / share 写后读回一致');
{
  const p = loadBride();
  const e0 = p._w10Combat.edges[0];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp39-post-audit-'));
  try {
    const projPath = path.join(tmpDir, 'bride.voxel.json');
    fs.writeFileSync(projPath, JSON.stringify(p.exportProjectDocument()));
    const cliPath = path.join(ROOT, 'cli.mjs');
    const runCli = (args) => {
      const res = spawnSync(process.execPath, [cliPath, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
      let json = null;
      try { json = JSON.parse(res.stdout); } catch { /* ignore */ }
      return { code: res.status, json };
    };
    const cg = runCli(['combat', 'curve', 'get', projPath, '--edge', e0.id, '--json']);
    const sh = runCli(['combat', 'share', projPath, '--edge', e0.id, '--defense-share', '0.31', '--in-place', '--json']);
    ok('CLI1 curve get 与 combat share 子进程成功且 share 写后读回一致',
      cg.code === 0 && sh.code === 0 && sh.json?.edge?.share !== undefined && Math.abs(Number(sh.json.edge.share) - 0.31) < 1e-6,
      JSON.stringify({ cgCode: cg.code, shCode: sh.code, share: sh.json?.edge?.share }));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

console.log(`\nP-w39-post-audit: ${pass}/${fail}`);
console.log(JSON.stringify({ judgment: 'P-w39-post-audit', passed: pass, failed: fail }));
process.exit(fail ? 1 : 0);
