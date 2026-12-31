#!/usr/bin/env node
/**
 * P-w8-project-persistence.mjs — W8-8a/b/c + W8-11：
 * 工程文档往返、调度 sidecar 合并、有限撤销栈、format 成片框计算。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const docMod = await import(pathToFileURL(path.join(ROOT, 'js/interchange/project-document.mjs')).href);
const fmtMod = await import(pathToFileURL(path.join(ROOT, 'js/interchange/format-document.mjs')).href);
const histMod = await import(pathToFileURL(path.join(ROOT, 'js/schedule-history.mjs')).href);
const playerMod = await import(pathToFileURL(path.join(ROOT, 'js/cut-player.js')).href);
const projectionMod = await import(pathToFileURL(path.join(ROOT, 'js/interchange/timeline-projection.mjs')).href);
const scheduleMod = await import(pathToFileURL(path.join(ROOT, 'js/convergence-schedule.mjs')).href);
const fixtureMod = await import(pathToFileURL(path.join(ROOT, 'js/testing-w8-dual-shot.mjs')).href);

const {
  serializeProjectDocument,
  parseProjectDocument,
  extractSchedulingSidecar,
  mergeSchedulingSidecar,
  captionFingerprint,
  PROJECT_DOCUMENT_SCHEMA,
} = docMod;
const { createProjectFormat, computeContainRect, resolveExportDimensions } = fmtMod;
const { ScheduleHistory } = histMod;
const { CutPlayer } = playerMod;
const { projectTimeline } = projectionMod;
const { buildConvergenceSchedule } = scheduleMod;
const { createDualShotPlayer, dualShotScheduleOptions } = fixtureMod;

let green = 0;
let red = 0;
const fails = [];
function ok(cond, label, detail = '') {
  if (cond) { green++; console.log('  ok  ' + label); }
  else { red++; fails.push(label + (detail ? ` — ${detail}` : '')); console.log('  ✗ ' + label + (detail ? ` — ${detail}` : '')); }
}
const approx = (a, b, eps = 1e-3) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

console.log('A 组 工程文档容器');
{
  const doc = serializeProjectDocument({ macroText: '[场景]\ntype=plains', name: 't' });
  ok(doc.schema === PROJECT_DOCUMENT_SCHEMA && doc.version === 1, 'A1 schema/version');
  ok(doc.format.filmAspect === 1.45 && doc.format.exchangeFps === 30 && doc.format.exportWidth === null,
    'A2 format 缺省 1.45/30/导出像素 null', JSON.stringify(doc.format));
  const parsed = parseProjectDocument(JSON.stringify(doc));
  ok(parsed.macroText.includes('type=plains') && parsed.name === 't', 'A3 JSON 字符串解析往返');

  let badJson = false;
  try { parseProjectDocument('{bad'); } catch (e) { badJson = e.code === 'project-invalid-json'; }
  ok(badJson, 'A4 坏 JSON 明确拒绝');

  let badSchema = false;
  try { parseProjectDocument({ schema: 'other', macroText: 'x' }); } catch (e) { badSchema = e.code === 'project-unsupported-schema'; }
  ok(badSchema, 'A5 错 schema 拒绝且不猜测迁移');

  let noMacro = false;
  try { parseProjectDocument({ schema: PROJECT_DOCUMENT_SCHEMA, version: 1 }); } catch (e) { noMacro = e.code === 'project-missing-macro'; }
  ok(noMacro, 'A6 缺 macroText 拒绝');
}

console.log('B 组 sidecar 稀疏抽取、指纹匹配与缺失诊断');
{
  const host = {
    tracks: [{ id: 'A', nodes: [
      { id: 'n1', type: 'walk', time: 0, walkIdemKey: 'g|A|approach|c1', convergeId: 'g' },
      { id: 'n2', type: 'wave', time: 2 },
    ] }],
    subtitles: [
      { id: 's-old', time: 1.4, duration: 1, speaker: 'A', text: '你好', sourceCueIds: ['cue1'] },
    ],
  };
  const sidecar = extractSchedulingSidecar(host);
  ok(sidecar.nodes.length === 1 && sidecar.nodes[0].id === 'n1'
    && sidecar.nodes[0].walkIdemKey === 'g|A|approach|c1',
    'B1 只抽取带调度扩展的动作节点', JSON.stringify(sidecar.nodes));
  ok(sidecar.captions.length === 1 && sidecar.captions[0].fingerprint.includes('你好')
    && Array.isArray(sidecar.captions[0].sourceCueIds),
    'B2 字幕扩展按指纹记录', JSON.stringify(sidecar.captions));

  // 模拟宏重导：动作 id 保留，字幕 id 重建但指纹不变。
  const reloaded = {
    tracks: [{ id: 'A', nodes: [{ id: 'n1', type: 'walk', time: 0 }] }],
    subtitles: [{ id: 'new-id', time: 1.4, duration: 1, speaker: 'A', text: '你好' }],
  };
  const merged = mergeSchedulingSidecar(reloaded, sidecar);
  ok(merged.matchedNodes === 1 && merged.matchedCaptions === 1 && merged.assignedFields === 3,
    'B3 id + 字幕指纹合并成功（节点 2 字段 + 字幕 1 字段）', JSON.stringify(merged));
  ok(reloaded.tracks[0].nodes[0].walkIdemKey === 'g|A|approach|c1'
    && reloaded.subtitles[0].sourceCueIds[0] === 'cue1',
    'B4 字段写回新节点/新字幕 id');

  const missing = mergeSchedulingSidecar(
    { tracks: [], subtitles: [] },
    { nodes: [{ id: 'ghost', walkIdemKey: 'x' }], captions: [{ fingerprint: '1|1|A|丢了', sourceCueIds: ['q'] }] },
  );
  ok(missing.matchedNodes === 0 && missing.matchedCaptions === 0
    && missing.missingNodeIds.includes('ghost')
    && missing.missingCaptionFingerprints.length === 1,
    'B5 缺失记录只诊断，不创建幽灵节点', JSON.stringify(missing));

  ok(captionFingerprint({ time: 1.4004, duration: 1, speaker: 'A', text: '你好' })
    === captionFingerprint({ time: 1.4, duration: 1, speaker: 'A', text: '你好' }),
    'B6 指纹时间按毫秒归一化');
}

console.log('C 组 ScheduleHistory 有限栈');
{
  const makeTx = (name) => {
    let state = 0;
    return {
      name,
      status: 'committed',
      undo() { if (this.status !== 'committed') return { ok: false }; this.status = 'undone'; state = -1; return { ok: true, status: 'undone' }; },
      redo() { if (this.status !== 'undone') return { ok: false }; this.status = 'committed'; state = 1; return { ok: true, status: 'committed' }; },
    };
  };
  const hist = new ScheduleHistory({ limit: 2 });
  const t1 = makeTx('t1'); const t2 = makeTx('t2'); const t3 = makeTx('t3');
  hist.commit(t1); hist.commit(t2); hist.commit(t3);
  ok(hist.depth.undo === 2 && !hist.undoStack.includes(t1), 'C1 超出容量丢弃最旧事务', JSON.stringify(hist.depth));
  const u1 = hist.undo();
  ok(u1.ok && hist.canRedo && hist.redoStack[0] === t3, 'C2 undo 移入 redo');
  const r1 = hist.redo();
  ok(r1.ok && hist.depth.undo === 2 && hist.depth.redo === 0, 'C3 redo 移回 undo');
  hist.undo();
  hist.commit(makeTx('t4'));
  ok(hist.depth.redo === 0, 'C4 新提交清空 redo 分支');
  ok(hist.undo().ok && hist.undo().ok && !hist.undo().ok && hist.undo().code === 'no-undo',
    'C5 栈空后返回 no-undo');
}

console.log('D 组 format 成片框');
{
  const r = computeContainRect(800, 600, 1.45);
  // 800/600=1.333 < 1.45 => 宽满，高=800/1.45≈552。
  ok(r.width === 800 && approx(r.height, 552, 1) && r.x === 0 && r.y >= 23,
    'D1 竖向视口按宽适配并居中', JSON.stringify(r));
  const r2 = computeContainRect(1000, 500, 1.45);
  ok(r2.height === 500 && approx(r2.width, 725, 1), 'D2 横向视口按高适配', JSON.stringify(r2));
  const EXPORT_W = 1920;
  const EXPORT_H = 1080;
  const dims = resolveExportDimensions({ exportWidth: EXPORT_W, exportHeight: EXPORT_H }, 800, 600);
  ok(dims.width === EXPORT_W && dims.source === 'configured', 'D3 显式导出尺寸优先');
  const dims2 = resolveExportDimensions(null, 800, 600);
  ok(dims2.source === 'contain-viewport' && dims2.width === 800, 'D4 未配置时不编造 1080p，回退当前成片框');

  const formatPlayer = { getProjectFormat: () => createProjectFormat({ filmAspect: 2 }) };
  const filmRect = CutPlayer.prototype.resolveFilmViewport.call(formatPlayer, 800, 600, true);
  ok(filmRect.film && filmRect.width === 800 && filmRect.height === 400 && filmRect.y === 100
    && Math.abs(filmRect.aspect - 2) < 1e-9,
    'D5 播放 letterbox 从工程 format 派生', JSON.stringify(filmRect));
  const freeRect = CutPlayer.prototype.resolveFilmViewport.call(formatPlayer, 800, 600, false);
  ok(!freeRect.film && freeRect.x === 0 && freeRect.y === 0
    && freeRect.width === 800 && freeRect.height === 600,
    'D6 停止态仍使用完整容器视口', JSON.stringify(freeRect));
}

console.log('E 组 真实 CutPlayer 工程导出→新实例导入→sidecar 恢复');
{
  CutPlayer.prototype._init = function () {};
  const { player, ids } = createDualShotPlayer(CutPlayer);
  const projection = projectTimeline(player);
  const report = buildConvergenceSchedule(projection, dualShotScheduleOptions());
  ok(report.status === 'need-ripple', 'E1 fixture 报告 need-ripple', `${report.status}/${report.code}`);
  const tx = player.applyScheduleTransaction(report, { allowRipple: true });
  ok(tx.ok, 'E2 事务提交', JSON.stringify(tx).slice(0, 160));

  const doc = player.exportProjectDocument({ name: 'roundtrip' });
  const walkRecord = doc.sidecar.nodes.find(n => n.walkIdemKey);
  ok(!!walkRecord && walkRecord.convergeId === 'g1' && walkRecord.walkRole === 'approach',
    'E3 导出 sidecar 含幂等 walk 键', JSON.stringify(doc.sidecar.nodes));
  ok(doc.macroText.includes('nid='), 'E4 宏文本仍含动作稳定 nid，作为合并锚点');

  const player2 = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  const imported = player2.importProjectDocument(JSON.stringify(doc));
  ok(imported.ok && imported.sidecarMerge.matchedNodes >= 1,
    'E5 新实例导入工程并合并 sidecar', JSON.stringify(imported.sidecarMerge));
  let restoredWalk = null;
  for (const track of player2.tracks) {
    const hit = (track.nodes || []).find(n => n.walkIdemKey === tx.walkKey);
    if (hit) restoredWalk = hit;
  }
  ok(!!restoredWalk && restoredWalk.walkRole === 'approach'
    && restoredWalk.walkTargetCutId === ids.cameras[0]
    && approx(restoredWalk.time, 0),
    'E6 刷新/重导后 walk 幂等键与目标 cut 恢复（目标 id 经 nid 体系保持）',
    JSON.stringify(restoredWalk && { id: restoredWalk.id, key: restoredWalk.walkIdemKey, target: restoredWalk.walkTargetCutId }));
  ok(player2.getProjectFormat().filmAspect === 1.45, 'E7 format 随工程恢复');

  const undo = player.undoScheduleTransaction();
  ok(undo.ok, 'E8 历史栈撤销仍可用');
}

console.log('F 组 W8-9d 工程切换清空旧调度历史与页面入口');
{
  CutPlayer.prototype._init = function () {};

  const source = createDualShotPlayer(CutPlayer).player;
  const sourceReport = buildConvergenceSchedule(projectTimeline(source), dualShotScheduleOptions());
  const sourceTx = source.applyScheduleTransaction(sourceReport, { allowRipple: true });
  ok(sourceTx.ok, 'F1 源工程事务可提交，用于导出待打开文档');
  const incomingDoc = source.exportProjectDocument({ name: 'w8-9d-incoming' });

  const victim = createDualShotPlayer(CutPlayer).player;
  const victimReport = buildConvergenceSchedule(projectTimeline(victim), dualShotScheduleOptions());
  const victimTx = victim.applyScheduleTransaction(victimReport, { allowRipple: true });
  ok(victimTx.ok && victim.getScheduleHistory().undo === 1, 'F2 待替换工程先存在一笔调度历史');

  const imported = victim.importProjectDocument(JSON.stringify(incomingDoc));
  const depth = victim.getScheduleHistory();
  ok(imported.ok && depth.undo === 0 && depth.redo === 0,
    'F3 打开另一工程后 undo/redo 栈均清空', JSON.stringify({ imported: imported.ok, depth }));

  const undoAfterOpen = victim.undoScheduleTransaction();
  ok(!undoAfterOpen.ok && undoAfterOpen.code === 'no-transaction',
    'F4 打开工程后不能撤销回旧工程节点', JSON.stringify(undoAfterOpen));

  victim._scheduleHistory.commit({
    status: 'committed',
    undo() { return { ok: true }; },
    redo() { return { ok: true }; },
  });
  ok(victim.getScheduleHistory().undo === 1, 'F5 clearScheduleHistory 清空前可提交测试事务');
  const cleared = victim.clearScheduleHistory('unit-test');
  ok(cleared.ok && cleared.depth.undo === 0 && victim._lastTimelineTransaction === null,
    'F6 显式清栈同时断开最后事务引用', JSON.stringify(cleared));

  const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  const undoCount = (html.match(/\sid="undoScheduleBtn"/g) || []).length;
  const redoCount = (html.match(/\sid="redoScheduleBtn"/g) || []).length;
  ok(undoCount === 1 && redoCount === 1, 'F7 顶栏撤销/重做调度按钮各有一个', `${undoCount}/${redoCount}`);
  ok(html.includes("player.undoScheduleTransaction()")
    && html.includes("player.redoScheduleTransaction()")
    && html.includes('refreshW8ScheduleButtons'),
    'F8 按钮真实调用 W8 历史 API 并刷新可用状态');

  // W8-FIX2：宏应用/粘贴导入/postMessage 换宏都走 importMacroLanguage，
  // 整体替换节点后旧调度快照同样不能撤销回新时间线。
  victim._scheduleHistory.commit({
    status: 'committed',
    undo() { return { ok: true }; },
    redo() { return { ok: true }; },
  });
  ok(victim.getScheduleHistory().undo === 1, 'F9 宏替换前存在一笔调度历史');
  victim.importMacroLanguage('[场景]\ntype=plains\n\n[人物A]\n0: wave dur=1\n', {
    scheduleHistoryReason: 'unit-macro-replaced',
  });
  const macroReplaceDepth = victim.getScheduleHistory();
  ok(macroReplaceDepth.undo === 0 && macroReplaceDepth.redo === 0,
    'F10 importMacroLanguage 默认清空旧调度 undo/redo 栈', JSON.stringify(macroReplaceDepth));
  const undoAfterMacroReplace = victim.undoScheduleTransaction();
  ok(!undoAfterMacroReplace.ok && undoAfterMacroReplace.code === 'no-transaction',
    'F11 宏整体替换后不能撤销到替换前节点集合', JSON.stringify(undoAfterMacroReplace));

  // W8-FIX2：旧/简工程缺 speakerMaps 时，不得继承上一工程的角色映射。
  victim.setW8SpeakerMapping('OLD_A', 'lead', 'old-group');
  ok(victim.w8SpeakerMaps.byConvergence['old-group']?.OLD_A === 'lead',
    'F12 隔离测试前置：当前实例已有旧工程说话人映射');
  const bareProject = serializeProjectDocument({
    macroText: '[场景]\ntype=plains\n\n[人物A]\n0: wave dur=1\n',
    name: 'bare-old-project',
  });
  victim.importProjectDocument(bareProject);
  ok(!victim.w8SpeakerMaps.byConvergence['old-group']
    && Object.keys(victim.w8SpeakerMaps.byConvergence['*'] || {}).length === 0,
    'F13 打开无 speakerMaps 的旧工程后映射归一化为空，不残留 OLD_A',
    JSON.stringify(victim.w8SpeakerMaps));

  const historyRefreshCalls = (html.match(/if \(typeof refreshW8ScheduleButtons === 'function'\) refreshW8ScheduleButtons\(\);/g) || []).length;
  ok(historyRefreshCalls >= 3,
    'F14 宏应用/粘贴导入/postMessage 换宏三个入口均刷新撤销按钮状态',
    String(historyRefreshCalls));
}

console.log('G 组 序列步骤相机稳定键 sidecar 稀疏往返');
{
  const host = {
    tracks: [],
    cameraTrack: { nodes: [
      { id: 'c-seq-0', type: 'group', seqStepKey: 'seq:g1:0:A-B' },
      { id: 'c-plain', type: 'cut' },
    ] },
    subtitles: [],
  };
  const sidecar = extractSchedulingSidecar(host);
  ok(Array.isArray(sidecar.cameraNodes) && sidecar.cameraNodes.length === 1
    && sidecar.cameraNodes[0].id === 'c-seq-0'
    && sidecar.cameraNodes[0].seqStepKey === 'seq:g1:0:A-B',
    'G1 只抽取带 seqStepKey 的相机步骤组', JSON.stringify(sidecar.cameraNodes));

  const reloaded = {
    tracks: [],
    cameraTrack: { nodes: [{ id: 'c-seq-0', type: 'group' }] },
    subtitles: [],
  };
  const merged = mergeSchedulingSidecar(reloaded, sidecar);
  ok(merged.matchedCameraNodes === 1
    && reloaded.cameraTrack.nodes[0].seqStepKey === 'seq:g1:0:A-B',
    'G2 相机 seqStepKey 按 id 合并回宏重建节点', JSON.stringify(merged));

  const missing = mergeSchedulingSidecar(
    { tracks: [], cameraTrack: { nodes: [] }, subtitles: [] },
    { cameraNodes: [{ id: 'ghost-cam', seqStepKey: 'seq:x' }] },
  );
  ok(missing.matchedCameraNodes === 0
    && missing.missingCameraNodeIds.includes('ghost-cam')
    && missing.warnings.includes('some-sidecar-records-unmatched'),
    'G3 缺失相机 id 只报告不创建');
}

console.log('H 组 宏重建后按语义指纹重映射调度身份');
{
  const oldHost = {
    tracks: [{ id: 'A', nodes: [
      {
        id: 'walk-old', type: 'walk', time: 2.375, duration: 1.375,
        path: [[-4, 0, 0], [-1.25, 0, 0]],
        walkIdemKey: 'g1|A|approach|cut-1', convergeId: 'g1', walkRole: 'approach',
      },
    ] }],
    cameraTrack: { nodes: [
      {
        id: 'step-old', type: 'group', time: 5.333, duration: 1.333,
        group: 'B,C', lead: 'B', convergeId: 'root-g',
        seqStepKey: 'seq:root-g:1:B-C',
      },
    ] },
    subtitles: [],
  };
  const sidecar = extractSchedulingSidecar(oldHost);
  ok(sidecar.nodes[0].fp?.trackId === 'A'
    && sidecar.nodes[0].fp?.path?.[1]?.[0] === -1.25,
    'H1 动作 sidecar 携带轨/时间/路径指纹', JSON.stringify(sidecar.nodes[0].fp));
  ok(sidecar.cameraNodes[0].fp?.group === 'B,C'
    && sidecar.cameraNodes[0].fp?.convergeId === 'root-g',
    'H2 相机 sidecar 携带时间窗/配对/根汇流指纹', JSON.stringify(sidecar.cameraNodes[0].fp));

  const rebuilt = {
    tracks: [{ id: 'A', nodes: [
      {
        id: 'walk-new', type: 'walk', time: 2.375, duration: 1.375,
        path: [[-4, 0, 0], [-1.25, 0, 0]],
      },
    ] }],
    cameraTrack: { nodes: [
      {
        id: 'step-new', type: 'group', time: 5.333, duration: 1.333,
        group: 'B,C', lead: 'B', convergeId: 'root-g',
      },
    ] },
    subtitles: [],
  };
  const merged = mergeSchedulingSidecar(rebuilt, sidecar);
  ok(merged.matchedNodes === 1 && merged.matchedNodesByFingerprint === 1
    && rebuilt.tracks[0].nodes[0].walkIdemKey === 'g1|A|approach|cut-1',
    'H3 动作 id 重建后按指纹恢复 W8 幂等键', JSON.stringify(merged));
  ok(merged.matchedCameraNodes === 1 && merged.matchedCameraNodesByFingerprint === 1
    && rebuilt.cameraTrack.nodes[0].seqStepKey === 'seq:root-g:1:B-C',
    'H4 序列步骤组 id 重建后按指纹恢复 seqStepKey', JSON.stringify(merged));

  const legacyHost = {
    tracks: [],
    cameraTrack: { nodes: [
      { id: 'legacy-step', type: 'group', time: 5.333, group: 'B,C', convergeId: 'root-g' },
    ] },
    subtitles: [],
  };
  const legacy = mergeSchedulingSidecar(legacyHost, {
    cameraNodes: [{
      id: 'legacy-old-id',
      fp: {
        time: 5.333, duration: 1.333, type: 'group', lane: null,
        subject: null, over: null, group: 'B,C', lead: 'B',
        recipe: null, convergeId: 'root-g',
      },
      seqStepKey: 'seq:root-g:1:B-C',
    }],
  });
  ok(legacy.matchedCameraNodesByFingerprint === 1
    && legacyHost.cameraTrack.nodes[0].seqStepKey === 'seq:root-g:1:B-C',
    'H6 旧版含 lead/duration 的指纹按当前身份字段归一化', JSON.stringify(legacy));

  const ambiguousHost = {
    tracks: [],
    cameraTrack: { nodes: [
      { id: 'only', type: 'group', time: 4, group: 'A,B', convergeId: 'g' },
    ] },
    subtitles: [],
  };
  const ambiguous = mergeSchedulingSidecar(ambiguousHost, {
    cameraNodes: [
      { id: 'old-1', fp: { time: 4, type: 'group', group: 'A,B', convergeId: 'g' }, seqStepKey: 'k1' },
      { id: 'old-2', fp: { time: 4, type: 'group', group: 'A,B', convergeId: 'g' }, seqStepKey: 'k2' },
    ],
  });
  ok(ambiguous.matchedCameraNodes === 0
    && ambiguous.missingCameraNodeIds.length === 2
    && ambiguous.warnings.includes('camera-fingerprint-count-mismatch')
    && !ambiguousHost.cameraTrack.nodes[0].seqStepKey,
    'H5 同指纹数量不一致时不猜测挂载', JSON.stringify(ambiguous));
}

console.log('I 组 真实宏序列化/重导入后的 seqStepKey 指纹闭环');
{
  CutPlayer.prototype._init = function () {};
  const p1 = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  p1.addTrack('A'); p1.addTrack('B');
  p1.addNode('A', { type: 'face', duration: 4 }, 4);
  p1.addNode('B', { type: 'reaction', duration: 4 }, 4);
  const stepGroup = p1.addCameraNode(
    { type: 'group', group: 'A,B', lead: 'A', duration: 1.333 },
    5.333,
  );
  stepGroup.convergeId = 'root-seq';
  stepGroup.seqStepKey = 'seq:root-seq:1:A-B';

  const doc = p1.exportProjectDocument({ name: 'seq-fp-roundtrip' });
  ok(doc.macroText.includes('5.333: group group=A,B')
    && doc.macroText.includes('convergeId=root-seq'),
    'I1 步骤组时间/配对/根汇流身份进入宏文本', doc.macroText);
  ok(doc.sidecar.cameraNodes?.[0]?.seqStepKey === 'seq:root-seq:1:A-B',
    'I2 导出 sidecar 保存 seqStepKey 与指纹');

  const p2 = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  const imported = p2.importProjectDocument(JSON.stringify(doc));
  const restored = (p2.cameraTrack?.nodes || []).find(n => n.seqStepKey === 'seq:root-seq:1:A-B');
  // W11 WP12-A：相机 cid= 稳定身份随宏文本往返后，sidecar 相机记录走 by-id 通道命中（优先级高于指纹）；
  // 只有 id 不匹配时才回退指纹。两条通道任一命中且字段恢复即通过。
  ok(imported.ok && imported.sidecarMerge.matchedCameraNodes === 1
    && (imported.sidecarMerge.matchedCameraNodesById === 1 || imported.sidecarMerge.matchedCameraNodesByFingerprint === 1)
    && !!restored,
    'I3 新实例宏重建后按稳定 id（回退指纹）恢复序列步骤键', JSON.stringify(imported.sidecarMerge));
}

console.log(`\n合计 ${green + red}：绿 ${green} / 红 ${red}`);
if (red) console.log('失败项：\n' + fails.map(x => ' - ' + x).join('\n'));
process.exit(red ? 1 : 0);
