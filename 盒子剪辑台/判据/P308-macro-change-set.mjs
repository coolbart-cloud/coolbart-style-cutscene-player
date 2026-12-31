#!/usr/bin/env node
/**
 * P308-macro-change-set.mjs —— 宏级“本次更改”引擎 + 草稿存储纯函数判据（Node，无浏览器）
 *
 * 覆盖：
 *   T1 预设宏规范化往返稳定；无改动时更改集为空
 *   T2 修改/新增/删除（场景、动作、镜头、字幕、依赖）逐条识别、中文解释可读、顺序稳定
 *   T3 全选合并 = 当前宏；全不选合并 = 基线宏；部分勾选只带入选中的项
 *   T4 新增人物/动作的勾选边界：不勾角色不产生孤儿动作；不勾动作只留角色属性
 *   T5 依赖边时间改变按同一实体报修改；不勾时回到基线时刻
 *   T6 工程草稿指纹忽略 createdAt；宏或 sidecar 变化会使指纹变化
 *   T7 CutPlayerDraftStore 在无 IndexedDB 时降级 localStorage 的 save/load/list/remove
 *   T8 未知字段退化显示原始字段名 + 值，不崩溃、不编造中文语义
 *
 * requires: none　sideEffect: none　用法：node 判据/P308-macro-change-set.mjs
 */
import { parseMacroLanguage, macroToLanguage } from '../js/macro-system.js?v=202612292140';
import { buildMacroChangeSet, mergeMacroChanges, macroFingerprint, __test } from '../js/macro-change-set.mjs?v=202612292140';
import { CutPlayerDraftStore, draftDocFingerprint, draftHash, normalizeProjectKey } from '../js/cut-player-draft-store.mjs?v=202612292140';
import { hallSpar30 } from '../js/presets/scenes/hall-spar-30.mjs?v=202612292140';

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (extra !== undefined ? '  →  ' + extra : '')); }
};

function canonicalWithIds(text) {
  const m = parseMacroLanguage(text);
  let n = 0;
  for (const c of m.characters || []) {
    for (const a of c.actions || []) {
      if (a && !a.nodeId) a.nodeId = 'n' + String(++n).padStart(3, '0');
    }
  }
  (m.camera || []).forEach((c, i) => { if (c && !c.nodeId) c.nodeId = 'c' + i; });
  (m.subtitles || []).forEach((s, i) => { if (s && !s.id) s.id = 's' + i; });
  return macroToLanguage(m);
}
const canon = (text) => macroToLanguage(parseMacroLanguage(text));

console.log('=== T1 预设往返与无改动 ===');
const rawBase = hallSpar30.macro;
const rt = canon(rawBase);
ok(rt.trim() === rawBase.trim(), 'T1a 夜厅比剑宏 parse→macroToLanguage 往返逐字一致', `len ${rawBase.length}→${rt.length}`);
const cs0 = buildMacroChangeSet(rawBase, rt);
ok(cs0.ok === true && cs0.identical === true && cs0.items.length === 0, 'T1b 基线=当前时更改集为空');
ok(cs0.summary && cs0.summary.total === 0 && cs0.scope === 'macro', 'T1c 作用域仅宏语言（scope=macro）');

console.log('=== T2 修改/新增/删除逐条识别与中文解释 ===');
const base = canonicalWithIds(rawBase);
const curObj = parseMacroLanguage(base);
curObj.scene.weather = 'rain';
curObj.characters[0].actions[0].duration = 2.4;
curObj.characters[0].actions.push({ time: 30, type: 'wave', duration: 1, nodeId: 'newWave', position: [1, 0, 2] });
const rmChar = curObj.characters[1];
const rmIdx = rmChar.actions.findIndex((a) => a && a.nodeId && rmChar.actions.length > 2);
const removedId = rmIdx >= 0 ? rmChar.actions[rmIdx].nodeId : null;
if (rmIdx >= 0) rmChar.actions.splice(rmIdx, 1);
curObj.camera[2].distance = 5.5;
curObj.subtitles[0].text = '改过的台词';
curObj.dependencies.push({ fromChar: 'A', fromTime: 2, toChar: 'B', toTime: 3, on: 'onComplete', delay: 0.2 });
const curText = canon(macroToLanguage(curObj));
const cs = buildMacroChangeSet(base, curText);
ok(cs.ok && cs.identical === false, 'T2a 有改动时 identical=false');
ok(cs.summary.total === 7, 'T2b 识别 7 项改动（场景/动作×3/镜头/字幕/依赖）', JSON.stringify(cs.summary));
ok(cs.summary.modified === 4 && cs.summary.added === 2 && cs.summary.removed === 1, 'T2c 分类计数：4 改 / 2 增 / 1 删（含 1 新增依赖）', JSON.stringify(cs.summary));
const byKind = (k, ct, extra = null) => cs.items.find((i) => i.kind === k && i.changeType === ct && (!extra || extra(i)));
const sceneItem = byKind('scene', 'modified');
ok(!!sceneItem && /天气：无 → rain/.test(sceneItem.explanation), 'T2d 场景项中文解释：天气：无 → rain', sceneItem && sceneItem.explanation);
const actMod = cs.items.find((i) => i.kind === 'action' && i.changeType === 'modified' && /时长：1\.8s → 2\.4s/.test(i.explanation));
ok(!!actMod && /人物A · 拔剑/.test(actMod.title), 'T2e 动作修改标题含人物与 node-registry 中文名，解释含时长前后值', actMod && `${actMod.title} | ${actMod.explanation}`);
const actAdd = byKind('action', 'added', (i) => i.key.includes('newWave'));
ok(!!actAdd && /新增/.test(actAdd.explanation) && /挥手/.test(actAdd.title) && /起点 30s/.test(actAdd.explanation), 'T2f 新增动作：中文名+起点/时长/位置摘要', actAdd && actAdd.explanation);
const actRem = byKind('action', 'removed', (i) => removedId && i.key.includes(removedId));
ok(!!actRem && /预设原项/.test(actRem.explanation) && /恢复/.test(actRem.explanation), 'T2g 删除动作：说明是预设原项且不勾选恢复', actRem && actRem.explanation);
const camItem = byKind('camera', 'modified');
ok(!!camItem && /距离：4\.4 → 5\.5/.test(camItem.explanation) && /过肩/.test(camItem.title), 'T2h 镜头修改：类型/景别+距离解释', camItem && `${camItem.title} | ${camItem.explanation}`);
const subItem = byKind('subtitle', 'modified');
ok(!!subItem && /台词：Arthur，请赐教。 → 改过的台词/.test(subItem.explanation), 'T2i 字幕修改：原文 → 新文', subItem && subItem.explanation);
const depItem = byKind('dependency', 'added');
ok(!!depItem && /依赖/.test(depItem.title) && /A@2s → B@3s/.test(depItem.explanation), 'T2j 依赖项中文解释含角色/时刻/触发方式', depItem && `${depItem.title} | ${depItem.explanation}`);
const allText = cs.items.map((i) => i.explanation).join('\n');
ok(!/undefined|\[object Object\]/.test(allText), 'T2k 所有解释无 undefined / [object Object] 泄漏');
ok(cs.items.every((i) => i.key && i.kind && i.changeType && i.title && i.explanation), 'T2l 每条改动都有稳定 key/kind/changeType/title/explanation');

console.log('=== T3 全选 / 全不选 / 部分勾选 ===');
const all = mergeMacroChanges(base, curText);
ok(all.ok === true && canon(all.text) === curText, 'T3a 全选合并结果 = 当前宏（重新解析再序列化逐字一致）');
ok(all.appliedKeys.length === cs.items.length && all.revertedKeys.length === 0 && all.warnings.length === 0, 'T3b 全选：applied=全部、reverted=0、无告警');
const none = mergeMacroChanges(base, curText, []);
ok(none.ok === true && canon(none.text) === base, 'T3c 全不选合并结果 = 基线宏');
const partialKeys = [actMod.key, subItem.key];
const partial = mergeMacroChanges(base, curText, partialKeys);
const pm = partial.ok ? parseMacroLanguage(partial.text) : null;
ok(partial.ok === true && pm.characters[0].actions[0].duration === 2.4, 'T3d 只勾动作修改：时长生效 2.4s');
ok(pm.subtitles[0].text === '改过的台词', 'T3e 只勾字幕修改：字幕生效');
ok(pm.scene.weather !== 'rain' && pm.camera[2].distance === 4.4, 'T3f 未勾场景/镜头：回到基线原样');
ok(!pm.characters[0].actions.some((a) => a.nodeId === 'newWave'), 'T3g 未勾新增动作：不导出');
ok(removedId ? pm.characters[1].actions.some((a) => a.nodeId === removedId) : true, 'T3h 未勾删除动作：恢复为基线节点');
ok(partial.revertedKeys.includes(actAdd.key) && partial.revertedKeys.includes(sceneItem.key), 'T3i revertedKeys 准确列出未勾项');

console.log('=== T4 新增人物/动作的勾选边界 ===');
const emptyBase = '[场景]\ntype=plains\ntime=day\n';
const addObj = parseMacroLanguage(emptyBase);
addObj.characters.push({
  id: 'A', skin: 'hero', position: [0, 0, 0],
  actions: [
    { time: 0, type: 'wave', duration: 1, nodeId: 'aWave' },
    { time: 1.2, type: 'bow', duration: 1.2, nodeId: 'aBow' },
  ],
});
const addText = canon(macroToLanguage(addObj));
const csAdd = buildMacroChangeSet(emptyBase, addText);
ok(csAdd.items.length === 3 && csAdd.items.filter((i) => i.changeType === 'added').length === 3, 'T4a 新增 1 人物属性 + 2 动作 = 3 项', JSON.stringify(csAdd.summary));
const onlyWave = csAdd.items.filter((i) => i.kind !== 'action' || i.key.includes('aWave')).map((i) => i.key);
const mWave = mergeMacroChanges(emptyBase, addText, onlyWave);
const mWaveDoc = mWave.ok ? parseMacroLanguage(mWave.text) : null;
ok(mWave.ok && mWaveDoc.characters.length === 1 && mWaveDoc.characters[0].actions.length === 1 && mWaveDoc.characters[0].actions[0].nodeId === 'aWave', 'T4b 勾人物+只勾挥拳动作：只导出被勾的动作');
const onlyBow = csAdd.items.filter((i) => i.kind === 'action' && i.key.includes('aBow')).map((i) => i.key);
const mOrphan = mergeMacroChanges(emptyBase, addText, onlyBow);
const mOrphanDoc = mOrphan.ok ? parseMacroLanguage(mOrphan.text) : { characters: [] };
ok(mOrphan.ok && mOrphanDoc.characters.length === 0, 'T4c 不勾新增人物只勾其动作：不产生孤儿动作/角色');
const mAttrsOnly = mergeMacroChanges(emptyBase, addText, csAdd.items.filter((i) => i.kind === 'character').map((i) => i.key));
const mAttrsDoc = mAttrsOnly.ok ? parseMacroLanguage(mAttrsOnly.text) : null;
ok(mAttrsOnly.ok && mAttrsDoc.characters.length === 1 && mAttrsDoc.characters[0].actions.length === 0, 'T4d 只勾新增人物不勾动作：保留空属性人物');

console.log('=== T5 依赖边按实体修改 ===');
function withDep(dep) {
  const m = parseMacroLanguage(emptyBase);
  m.dependencies.push(dep);
  return canon(macroToLanguage(m));
}
const depBase = withDep({ fromChar: 'A', fromTime: 2, toChar: 'B', toTime: 3, on: 'onComplete', delay: 0.2 });
const depCur = withDep({ fromChar: 'A', fromTime: 2.5, toChar: 'B', toTime: 3, on: 'onComplete', delay: 0.2 });
const csDep = buildMacroChangeSet(depBase, depCur);
ok(csDep.items.length === 1 && csDep.items[0].kind === 'dependency' && csDep.items[0].changeType === 'modified', 'T5a 同起止人物的依赖时间变化识别为 1 条 modified');
ok(/起始时刻：2s → 2\.5s/.test(csDep.items[0].explanation), 'T5b 依赖解释：起始时刻 2s → 2.5s', csDep.items[0].explanation);
const mDepAll = mergeMacroChanges(depBase, depCur);
const mDepNone = mergeMacroChanges(depBase, depCur, []);
ok(mDepAll.ok && canon(mDepAll.text) === depCur && mDepNone.ok && canon(mDepNone.text) === depBase, 'T5c 依赖全选=当前、全不选=基线');

console.log('=== T6 工程草稿指纹稳定性 ===');
const docA = { schema: 'voxel.project/v1', name: 't', createdAt: '2026-12-29T01:00:00.000Z', macroText: base, format: {}, state: {}, sidecar: { nodes: [] }, artifacts: {} };
const docB = { ...docA, createdAt: '2026-12-29T09:59:59.000Z' };
const docC = { ...docA, macroText: curText };
const docD = { ...docA, sidecar: { nodes: [{ id: 'n001', durationLock: true }] } };
ok(draftDocFingerprint(docA) === draftDocFingerprint(docB), 'T6a 仅 createdAt 不同 → 草稿指纹不变（不把导出时间当改动）');
ok(draftDocFingerprint(docA) !== draftDocFingerprint(docC), 'T6b 宏文本变化 → 草稿指纹变化');
ok(draftDocFingerprint(docA) !== draftDocFingerprint(docD), 'T6c sidecar 变化 → 草稿指纹变化');
ok(macroFingerprint(base) !== macroFingerprint(curText) && macroFingerprint(base).startsWith('mcf_'), 'T6d 宏指纹区分基线与当前且格式稳定');
ok(normalizeProjectKey('  preset: hall_spar_30  ') === 'preset: hall_spar_30' && normalizeProjectKey('') === 'blank:default', 'T6e 项目键规范化与空键兜底');

console.log('=== T7 草稿存储 localStorage 降级 ===');
class FakeLS {
  constructor() { this.m = new Map(); }
  get length() { return this.m.size; }
  key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}
const ls = new FakeLS();
const store = new CutPlayerDraftStore({ indexedDB: null, localStorage: ls });
const initRes = await store.init();
ok(initRes.ok === true && initRes.mode === 'localstorage', 'T7a 无 IndexedDB 时降级 localStorage');
const rec = {
  projectKey: 'preset:hall_spar_30', projectLabel: '夜厅比剑', source: 'preset', updatedAt: 1000,
  baselineDoc: docA, currentDoc: docC, baseFingerprint: macroFingerprint(base), currentFingerprint: macroFingerprint(curText),
  docFingerprint: draftDocFingerprint(docC), dirty: true,
};
const saveRes = await store.save(rec);
const loaded = await store.load('preset:hall_spar_30');
const list = await store.list();
ok(saveRes.ok && loaded && loaded.currentDoc.macroText === curText && loaded.dirty === true, 'T7b save→load 记录内容完整（含 baseline/current 工程文档）');
ok(list.length === 1 && list[0].projectKey === 'preset:hall_spar_30', 'T7c list 返回 1 条草稿');
await store.remove('preset:hall_spar_30');
ok((await store.load('preset:hall_spar_30')) === null && (await store.list()).length === 0, 'T7d remove 后不可再 load/list');

console.log('=== T8 宏语言不能记录的字段不进入清单 ===');
const unkBaseObj = parseMacroLanguage('[场景]\ntype=plains\ntime=day\n');
unkBaseObj.characters = [{ id: 'A', skin: 'hero', position: [0, 0, 0], actions: [{ time: 0, type: 'wave', duration: 1, nodeId: 'x1' }] }];
const unkBase = canon(macroToLanguage(unkBaseObj));
const unkCurObj = parseMacroLanguage(unkBase);
unkCurObj.characters[0].actions[0].customMeta = 'new';       // 宏语言没有这个键
unkCurObj.characters[0].actions[0].w9Lock = true;            // sidecar 字段同样不在宏文本里
const unkCur = canon(macroToLanguage(unkCurObj));
const unkCs = buildMacroChangeSet(unkBase, unkCur);
ok(unkCur === unkBase && unkCs.ok && unkCs.items.length === 0, 'T8 宏语言无法记录/导出的字段被序列化器丢弃，不进入更改清单', `items=${unkCs.items && unkCs.items.length}`);

console.log('=== T9 姿态序列（seqGroup + 交错 poseMoves）合并为单一实体 ===');
const poseBaseRaw = [
  '[场景]', 'type=plains', '',
  '[人物A]', 'skin=hero pos=0,0,0',
  '0: pose seq=p1 dur=1 joints={"head":{"x":0.1}}',
  '0.5: walk dur=1',
  '1: pose dur=1 joints={"head":{"x":0.2}}',
  '1.5: wave nid=w1 dur=1',
  '',
].join('\n');
const poseCurRaw = poseBaseRaw.replace('"x":0.2', '"x":0.3');
const poseBase = canon(poseBaseRaw);
const poseCur = canon(poseCurRaw);
const poseCs = buildMacroChangeSet(poseBase, poseCur);
ok(poseCs.ok && poseCs.items.length === 1 && poseCs.items[0].kind === 'poseSeq' && poseCs.items[0].key === 'pose:A:p1', 'T9a keyframe 与交错 walk 合并为 1 条 poseSeq（key=seqGroup，不按行号切碎）', JSON.stringify(poseCs.items.map(i => ({ k: i.key, kind: i.kind }))));
const poseEnt = __test.extractActionEntities(parseMacroLanguage(poseBase).characters[0]).find((e) => e.key === 'pose:A:p1');
ok(!!poseEnt && poseEnt.snapshot.actions.length === 3 && poseEnt.snapshot.actions[1].type === 'walk', 'T9b 姿态序列快照包含 3 行（pose + walk + pose）', JSON.stringify(poseEnt && poseEnt.snapshot.actions.map(a => a.type)));
const poseAll = mergeMacroChanges(poseBase, poseCur, poseCs.items.map(i => i.key));
const poseNone = mergeMacroChanges(poseBase, poseCur, []);
ok(poseAll.ok && canon(poseAll.text) === poseCur && poseNone.ok && canon(poseNone.text) === poseBase, 'T9c 姿态序列部分勾选合并：全选=当前、全不选=基线');

const poseTwoRaw = [
  '[场景]', 'type=plains', '',
  '[人物A]', 'skin=hero pos=0,0,0',
  '0: pose seq=p1 dur=1 joints={"head":{"x":0.1}}',
  '0.5: walk dur=1',
  '1: pose dur=1 joints={"head":{"x":0.2}}',
  '2: pose seq=p2 dur=1 joints={"head":{"x":0.5}}',
  '2.5: run dur=1',
  '3: pose dur=1 joints={"head":{"x":0.6}}',
  '',
].join('\n');
const poseTwoBase = canon(poseTwoRaw);
const poseTwoCur = canon(poseTwoRaw.replace('"x":0.6', '"x":0.7'));
const poseTwoCs = buildMacroChangeSet(poseTwoBase, poseTwoCur);
ok(poseTwoCs.ok && poseTwoCs.items.length === 1 && poseTwoCs.items[0].key === 'pose:A:p2', 'T9d 相邻两段姿态序列按各自 seqGroup 分开，只改第二段时仅 1 条 pose:A:p2', JSON.stringify(poseTwoCs.items.map(i => i.key)));
const poseTwoNone = mergeMacroChanges(poseTwoBase, poseTwoCur, []);
ok(poseTwoNone.ok && canon(poseTwoNone.text) === poseTwoBase, 'T9e 第二段不勾选时第一段序列保持原样、第二段回基线');

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);