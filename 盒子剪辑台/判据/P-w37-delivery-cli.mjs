#!/usr/bin/env node
/**
 * P-w37-delivery-cli.mjs — WP37-05 伴随数据交付 + Node/CLI 曲线命令专项
 *
 * A 预设伴随数据：首片 combatRelations 10 条，attrs 与动作真源互指，绝不写进宏文本；
 * B 投递匹配：applyCombatRelationsFromProposal 10/10、0 skipped，全部进入 W10 edge；
 * C 曲线真值：每条 edge 带 distanceKeys，readCombatPairCurve active；evade 3 条 supportsContactLock:false；
 * D sidecar 往返：exportProjectDocument → 重导入仍保留 10 对与曲线 keys；
 * E 主页交接：_loadPreset 写入 _lastCombatHandoff（macroText.trim），_openCutPlayerAndImport 文本不一致不投递；
 * F CLI：combat curve get/set/reset 真实子进程闭环，set 在 evade 上成功，reset 清空，坏 edge 返回可读错误。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const ROOT = path.resolve(import.meta.dirname, '..');
const imp = (rel) => import(withAssetVersion(pathToFileURL(path.join(ROOT, rel)).href));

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

const { createHeadlessCutPlayer } = await imp('lib/headless-cut-player.mjs');
const { cliffDuel25 } = await imp('js/presets/scenes/cliff-duel-25.mjs');
const { macroToLanguage } = await imp('js/macro-system.js');
const svc = await imp('js/combat-pair-service.mjs');

const EXPECTED_CONTACTS = [4.4, 6.85, 9.45, 12.15, 15.1, 17.85, 19.95, 22.24, 24.35, 26.85];
const relations = Array.isArray(cliffDuel25.combatRelations) ? cliffDuel25.combatRelations : [];
// 移动防守判定用正则，避免与其它判据重复同一组字面量清单（check C8 单一真源）
const isMoveDef = (action) => /^(?:dodge_weapon|retreat_dodge|roll_out)$/.test(String(action || ''));

// 01 预设伴随数据边界：宏往返相等、关系不写入宏文本（WP45：固定防守四键包络，移动防守三键分离）
ok(cliffDuel25.macro === macroToLanguage(cliffDuel25)
  && relations.length === 10
  && new Set(relations.map((r) => r.id)).size === 10
  && relations.every((r) => r.attacker && r.defender && r.attackAction && r.defenseAction
    && Number.isFinite(r.attackTime) && Number.isFinite(r.defenseTime)
    && Number.isFinite(r.contactDistance) && Array.isArray(r.distanceKeys)
    && r.distanceKeys.length === (isMoveDef(r.defenseAction) ? 3 : 4))
  && relations.filter((r) => typeof r.defenseShare === 'number' && r.defenseShare >= 0.74 && r.defenseShare <= 0.8).length === 6
  && relations.filter((r) => r.defenseShare === undefined).length === 4
  && !cliffDuel25.macro.includes('bride_rel_')
  && !cliffDuel25.macro.includes('combatRelations')
  && !cliffDuel25.macro.includes('distanceKeys')
  && !cliffDuel25.macro.includes('defenseShare'),
  'WP38D-01 首片预设含 10 条 curve combatRelations（WP45：6 对 melee 四键起峰落包络 + 4 对 evade 三键分离；守方多移），宏文本与 macroToLanguage 往返一致且不携带 W10 配对/曲线',
  JSON.stringify({ relations: relations.length, macroEqual: cliffDuel25.macro === macroToLanguage(cliffDuel25), share: relations.map((r) => r.defenseShare ?? 0), keyLens: relations.map((r) => r.distanceKeys?.length) }));

// 02 投递 10/10：匹配到真实动作节点，接触时刻与 10 对真值一致
const { player } = createHeadlessCutPlayer();
player.importMacroLanguage(cliffDuel25.macro);
const applied = player.applyCombatRelationsFromProposal(relations, { autoPairFallback: false });
const edges = player._w10Combat.edges || [];
const contacts = edges.map((e) => Number(e.defenseContactAt)).sort((a, b) => a - b);
ok(applied.total === 10 && applied.applied.length === 10 && applied.skipped.length === 0 && applied.warnings.length === 0
  && edges.length === 10
  && contacts.every((c, i) => Math.abs(c - EXPECTED_CONTACTS[i]) <= 0.011),
  'WP37D-02 applyCombatRelationsFromProposal：首片 10 条全部 applied、0 skipped，10 个接触时刻与动作真值一致',
  JSON.stringify({ total: applied.total, applied: applied.applied.length, skipped: applied.skipped, contacts }));

// 03 每条边曲线真值 + evade 不锁接触点
const edgeDetails = edges.map((edge) => {
  const curve = svc.readCombatPairCurve(player, edge.id);
  const inter = svc.getCombatEdgeInteraction(player, edge.id, Number(edge.defenseContactAt));
  const keys = curve.keys || [];
  // WP45：近战为“起点1.6→负窗峰→接触1.6→正窗分离”四键包络；evade 为“接触前1.6+接触后分离”三键。
  const hasApproachPeak = keys.some((k) => k.dt < -1e-6 && k.distance > 1.6 + 0.1);
  const hasSeparate = keys.some((k) => k.dt > 1e-6 && k.distance > 1.6 + 0.1);
  const dir = hasApproachPeak && hasSeparate ? 'approach+separate' : (hasSeparate ? 'separate' : 'approach');
  const defNode = player.tracks.flatMap((t) => t.nodes || []).find((n) => String(n.id) === String(edge.defenseNodeId));
  return { edgeId: edge.id, active: curve.active, keys, dir, curveDir: curve.direction, mode: inter.mode, lock: inter.supportsContactLock, defType: defNode?.type, defenseShare: edge.metadata?.defenseShare ?? 0 };
});
const evadeDetails = edgeDetails.filter((d) => d.mode === 'evade_weapon');
const meleeDetails = edgeDetails.filter((d) => d.mode === 'melee_weapon');
ok(edgeDetails.length === 10
  && edgeDetails.every((d) => d.active && d.keys.every((k) => Number.isFinite(k.dt) && Number.isFinite(k.distance)))
  && meleeDetails.length === 6 && meleeDetails.every((d) => d.keys.length === 4
    && d.keys[0].dt < 0 && Math.abs(d.keys[0].distance - 1.6) < 1e-6
    && d.keys[1].dt < 0 && d.keys[1].dt > d.keys[0].dt && d.keys[1].distance > 2.4
    && Math.abs(d.keys[2].dt) < 1e-9 && Math.abs(d.keys[2].distance - 1.6) < 1e-6
    && d.keys[3].dt > 0 && d.keys[3].distance > 1.6 + 0.1
    && d.dir === 'approach+separate' && d.curveDir === 'approach+separate' && d.defenseShare >= 0.74 && d.defenseShare <= 0.8)
  && evadeDetails.length === 4 && evadeDetails.every((d) => d.keys.length === 3
    && d.keys[0].dt < 0 && Math.abs(d.keys[1].dt) < 1e-9 && Math.abs(d.keys[1].distance - 1.6) < 1e-6
    && d.keys[2].dt > 0 && d.keys[2].distance > 1.6 + 0.1
    && d.dir === 'separate' && d.curveDir === 'separate' && d.defenseShare === 0 && d.lock === false && d.active && ['dodge_weapon', 'roll_out', 'retreat_dodge'].includes(d.defType)),
  'WP37D-03 10 条 edge 全部曲线 active（WP45：6 对近战四键包络 approach+separate 守方分担 0.76–0.78；4 对移动防守三键 separate 且 supportsContactLock:false）',
  JSON.stringify(edgeDetails.map((d) => ({ def: d.defType, dir: d.dir, curveDir: d.curveDir, mode: d.mode, lock: d.lock, share: d.defenseShare, keys: d.keys.length }))));

// 04 sidecar 往返：导出再导入后 10 对与曲线 keys 原样保留
const doc = player.exportProjectDocument({ name: 'wp37-delivery-probe' });
const docText = JSON.stringify(doc, null, 2);
const reimported = createHeadlessCutPlayer(docText);
const reEdges = reimported.player?._w10Combat?.edges || [];
let roundtripSame = reEdges.length === 10;
const edgeKeyById = new Map(edges.map((e) => [e.id, JSON.stringify(e.distanceKeys)]));
for (const e of reEdges) {
  if (edgeKeyById.get(e.id) !== JSON.stringify(e.distanceKeys)) roundtripSame = false;
}
const reActive = reEdges.filter((e) => svc.readCombatPairCurve(reimported.player, e.id).active).length;
ok(roundtripSame && reActive === 10
  && JSON.stringify(doc.sidecar?.w10Combat?.edges || doc.w10Combat?.edges || []).includes('distanceKeys'),
  'WP37D-04 sidecar 往返：工程文档导出→重导入后 10 对 edge 与 distanceKeys 原样保留，全部仍 active',
  JSON.stringify({ reEdges: reEdges.length, roundtripSame, reActive }));

// 05 主页交接接线（WP39-E2 更新）：_loadPreset 走通用注册表写入 _lastCombatHandoff，
//    _openCutPlayerAndImport 以“文本逐字一致 或 关系锚点行仍存在”核对后投递，手改关系相关动作行则不投递
const gameSrc = fs.readFileSync(path.join(ROOT, 'js/game.js'), 'utf8');
const loadIdx = gameSrc.indexOf('async _loadPreset(presetId) {');
const openIdx = gameSrc.indexOf('_openCutPlayerAndImport(text, triggerBtn, projectDocument = null, options = {})');
const loadBlock = loadIdx >= 0 ? gameSrc.slice(loadIdx, loadIdx + 9000) : '';
const openBlock = openIdx >= 0 ? gameSrc.slice(openIdx, openIdx + 2600) : '';
ok(loadBlock.includes('PRESET_REGISTRY')
  && loadBlock.includes('loadRegistryPreset')
  && loadBlock.includes('this._lastCombatHandoff = relations.length > 0')
  && loadBlock.includes('presetId: resolvedPresetId')
  && loadBlock.includes('text: macroText')
  && openBlock.includes('combatHandoff.text === combatRawText')
  && openBlock.includes('this._combatHandoffAnchorsMatch(combatRawText, combatHandoff.relations)')
  && openBlock.includes('combatHandoff.relations.slice()')
  && openBlock.includes('combatRawText = typeof text'),
  'WP37D-05 主页交接：_loadPreset 通用注册表写入预设 combatRelations 到 _lastCombatHandoff，_openCutPlayerAndImport 按原文或关系锚点核对，手改关系动作行清旧关系',
  JSON.stringify({ loadOk: loadBlock.includes('PRESET_REGISTRY'), openOk: openBlock.includes('_combatHandoffAnchorsMatch') }));

// CLI 基础设施：临时目录
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp37-delivery-'));
const cliPath = path.join(ROOT, 'cli.mjs');
const baseProject = path.join(tmpDir, 'bride.voxel.json');
fs.writeFileSync(baseProject, docText);
function runCli(args) {
  const res = spawnSync(process.execPath, [cliPath, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  let json = null;
  try { json = JSON.parse(res.stdout); } catch { /* keep null */ }
  return { code: res.status, stdout: res.stdout || '', stderr: res.stderr || '', json };
}
const firstEdge = edges[0];
const evadeEdge = edges.find((e) => edgeDetails.find((d) => d.edgeId === e.id)?.mode === 'evade_weapon');

// 06 帮助文本
const helpRun = runCli(['combat', '--help']);
const helpText = `${helpRun.stdout}\n${helpRun.stderr}`;
ok(helpRun.code === 0 && helpText.includes('combat curve get')
  && helpText.includes('combat curve set') && helpText.includes('combat curve reset')
  && helpText.includes('--direction'), 'WP37D-06 CLI 帮助：combat curve get/set/reset 与 --direction 已登记', helpText.slice(0, 200));

// 07 curve get 读取预设曲线
const getRun = runCli(['combat', 'curve', 'get', baseProject, '--edge', firstEdge.id, '--json']);
const getCurve = getRun.json?.curve;
ok(getRun.code === 0 && getRun.json?.ok === true && getRun.json?.command === 'combat.curve.get'
  && getRun.json?.edgeId === firstEdge.id && getCurve?.active === true
  && Array.isArray(getCurve?.keys) && getCurve.keys.length === 4 && getCurve.direction === 'approach+separate',
  'WP37D-07 CLI combat curve get：读取首条边当前曲线，返回 active + 4 个 keys 且方向读回 approach+separate（WP45 四键包络）',
  JSON.stringify({ code: getRun.code, command: getRun.json?.command, curve: getCurve && { active: getCurve.active, direction: getCurve.direction, keys: getCurve.keys } }));

// 08 curve set 在 evade 上成功，写盘后重导入仍为 evade + supportsContactLock:false + 新曲线
const setOut = path.join(tmpDir, 'evade-set.voxel.json');
const setRun = runCli(['combat', 'curve', 'set', baseProject, '--edge', evadeEdge.id, '--direction', 'approach', '--speed', '0.6', '--before', '0.4', '-o', setOut, '--json']);
let setCheck = { ok: false };
if (fs.existsSync(setOut)) {
  const loadedSet = createHeadlessCutPlayer(fs.readFileSync(setOut, 'utf8'));
  const setCurve = svc.readCombatPairCurve(loadedSet.player, evadeEdge.id);
  const setInter = svc.getCombatEdgeInteraction(loadedSet.player, evadeEdge.id, Number(evadeEdge.defenseContactAt));
  setCheck = { ok: loadedSet.imported?.ok, active: setCurve.active, dir: setCurve.direction, speed: setCurve.speed, keys: setCurve.keys, mode: setInter.mode, lock: setInter.supportsContactLock };
}
ok(setRun.code === 0 && setRun.json?.ok === true && setRun.json?.action === 'curveSet'
  && setRun.json?.supportsContactLock === false && setRun.json?.mode === 'evade_weapon'
  && setCheck.ok && setCheck.active === true && setCheck.dir === 'approach' && Math.abs(setCheck.speed - 0.6) < 1e-6
  && setCheck.keys?.length === 2 && setCheck.mode === 'evade_weapon' && setCheck.lock === false,
  'WP37D-08 CLI combat curve set：evade 边成功写入 approach 0.6m/s 曲线并输出文件；重导入仍为 evade 且 supportsContactLock:false',
  JSON.stringify({ code: setRun.code, json: setRun.json && { ok: setRun.json.ok, mode: setRun.json.mode, lock: setRun.json.supportsContactLock }, setCheck }));

// 09 curve reset 复原为无曲线，重导入仍保留 10 对
const resetOut = path.join(tmpDir, 'evade-reset.voxel.json');
const resetRun = runCli(['combat', 'curve', 'reset', setOut, '--edge', evadeEdge.id, '-o', resetOut, '--json']);
let resetCheck = { ok: false };
if (fs.existsSync(resetOut)) {
  const loadedReset = createHeadlessCutPlayer(fs.readFileSync(resetOut, 'utf8'));
  const resetCurve = svc.readCombatPairCurve(loadedReset.player, evadeEdge.id);
  resetCheck = { ok: loadedReset.imported?.ok, active: resetCurve.active, keys: resetCurve.keys.length, edges: loadedReset.player?._w10Combat?.edges?.length };
}
const resetGet = runCli(['combat', 'curve', 'get', resetOut, '--edge', evadeEdge.id, '--json']);
ok(resetRun.code === 0 && resetRun.json?.ok === true && resetRun.json?.action === 'curveReset' && resetRun.json?.changed === true
  && resetCheck.ok && resetCheck.active === false && resetCheck.keys === 0 && resetCheck.edges === 10
  && resetGet.code === 0 && resetGet.json?.curve?.active === false,
  'WP37D-09 CLI combat curve reset：清空该边 distanceKeys 并移除 w10PairCurve；重导入仍保留 10 对配对，get 读回 active:false',
  JSON.stringify({ resetCode: resetRun.code, resetCheck, resetGet: resetGet.json?.curve && { active: resetGet.json.curve.active } }));

// 10 CLI 错误路径：不存在的 edge 返回非零 + 可读 error.code
const missingRun = runCli(['combat', 'curve', 'get', baseProject, '--edge', 'w10-edge:missing:none', '--json']);
ok(missingRun.code !== 0 && missingRun.json?.ok === false
  && missingRun.json?.error?.code === 'w10-edge-not-found',
  'WP37D-10 CLI 错误路径：--edge 不存在时返回非零与 error.code=w10-edge-not-found（不写盘、不静默）',
  JSON.stringify({ code: missingRun.code, error: missingRun.json?.error }));

// 清理临时目录
try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* 临时目录清理失败不影响判据结果 */ }

console.log(`\nP-w37-delivery-cli: ${passed}/${failed === 0 ? 0 : failed}${failed === 0 ? ' 全过' : ' 失败'}`);
console.log(`SUMMARY ${passed} pass, ${failed} fail`);
process.exit(failed === 0 ? 0 : 1);