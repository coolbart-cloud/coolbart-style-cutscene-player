/**
 * P-w09-browser-acceptance-archive.mjs — WP09-E 浏览器取证归档判据。
 *
 * 该判据不启动浏览器，只校验四份浏览器取证 JSON 的 schema 完整性与
 * “行为已通过”的最低结构证据；浏览器行为本身由 WP09-E 真机取证记录验收，
 * 不能用本判据代替浏览器结论，也不能把“文件存在”当成“行为通过”：
 *  1. 四份取证 JSON 均存在且可解析；
 *  2. 每份包含 url（含查询串）、loadedFiles（含 playback-time-map.mjs 的
 *     ETag mtime 与磁盘 mtime 一致性标记）、steps、keyValues、assertions、verdict；
 *  3. verdict === 'pass' 时，每条断言必须 pass === true 且同时具备非空 expected 与 actual；
 *  4. 每个场景要求的断言 id 集合必须齐全（防止伪造空 assertions 蒙混）；
 *  5. 抽样核对关键数值不变量（交接无跳变、接触三时刻一致、seek 冻结窗、保存后 journal 仍在）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PROBES = path.join(ROOT, 'docs', 'w11-evidence', 'probes');

const SPECS = [
  {
    key: 'multi-action-track',
    file: 'wp09e-multi-action-track-20261223.json',
    id: 'wp09e-multi-action-track',
    assertionIds: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'],
  },
  {
    key: 'w10-pair-sameframe',
    file: 'wp09e-w10-pair-sameframe-20261223.json',
    id: 'wp09e-w10-pair-sameframe',
    assertionIds: ['B1', 'B2', 'B3', 'B4', 'B5'],
  },
  {
    key: 'seek-rebuild',
    file: 'wp09e-seek-rebuild-20261223.json',
    id: 'wp09e-seek-rebuild',
    assertionIds: ['C1', 'C2', 'C3', 'C4', 'C5'],
  },
  {
    key: 'save-reopen',
    file: 'wp09e-save-reopen-20261223.json',
    id: 'wp09e-save-reopen',
    assertionIds: ['D1', 'D2', 'D3', 'D4', 'D5'],
  },
];

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

function isNonEmpty(v) {
  if (v === undefined || v === null) return false;
  if (typeof v === 'string') return v.trim().length > 0;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true; // number / boolean（0/false 也是合法实测值）
}

function assertHasExpectedActual(a, label) {
  ok(`${label} 有非空 expected`, Object.prototype.hasOwnProperty.call(a, 'expected') && isNonEmpty(a.expected));
  ok(`${label} 有非空 actual`, Object.prototype.hasOwnProperty.call(a, 'actual') && isNonEmpty(a.actual));
}

const loadedByKey = new Map();

for (const spec of SPECS) {
  const filePath = path.join(PROBES, spec.file);
  const label = spec.key;
  ok(`${label} 取证 JSON 存在`, fs.existsSync(filePath), filePath);
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    assert.fail(`${label} 取证 JSON 可解析：${e.message}`);
  }
  ok(`${label} schema 为 voxel.wp09e-browser-acceptance/v1`, doc.schema === 'voxel.wp09e-browser-acceptance/v1', doc.schema);
  ok(`${label} id 匹配`, doc.id === spec.id, doc.id);
  ok(`${label} 有日期`, typeof doc.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(doc.date), doc.date);
  ok(`${label} url 含本地页面与查询串`, typeof doc.url === 'string' && /^http:\/\/127\.0\.0\.1:5010\/cut-player\.html\?/.test(doc.url), doc.url);

  // loadedFiles：必须含 playback-time-map.mjs 的 mtime 对照证据
  ok(`${label} loadedFiles 非空数组`, Array.isArray(doc.loadedFiles) && doc.loadedFiles.length > 0);
  const ptm = doc.loadedFiles.find((f) => f && f.path === 'js/playback-time-map.mjs');
  ok(`${label} loadedFiles 含 js/playback-time-map.mjs`, !!ptm);
  ok(`${label} playback-time-map.mjs 有磁盘 mtime`, typeof ptm.diskMtimeIso === 'string' && ptm.diskMtimeIso.length > 0);
  ok(`${label} playback-time-map.mjs ETag 携带 mtime 十六进制`, typeof ptm.loadedEtag === 'string' && typeof ptm.diskMtimeMsHex === 'string' && ptm.diskMtimeMsHex.length > 0 && ptm.loadedEtag.includes(ptm.diskMtimeMsHex), `${ptm.loadedEtag} / ${ptm.diskMtimeMsHex}`);
  ok(`${label} playback-time-map.mjs mtimeMatch === true`, ptm.mtimeMatch === true);
  ok(`${label} 每个 loadedFile 均声明 mtimeMatch === true`, doc.loadedFiles.every((f) => f && f.mtimeMatch === true));

  // steps / keyValues
  ok(`${label} steps 至少 3 步`, Array.isArray(doc.steps) && doc.steps.length >= 3 && doc.steps.every((s) => typeof s === 'string' && s.length > 0));
  ok(`${label} keyValues 为非空对象`, doc.keyValues && typeof doc.keyValues === 'object' && Object.keys(doc.keyValues).length > 0);

  // assertions
  ok(`${label} assertions 为非空数组`, Array.isArray(doc.assertions) && doc.assertions.length > 0);
  const byId = new Map(doc.assertions.map((a) => [a && a.id, a]));
  for (const aid of spec.assertionIds) {
    ok(`${label} 含断言 ${aid}`, byId.has(aid));
  }
  ok(`${label} 断言条数 >= 要求集`, doc.assertions.length >= spec.assertionIds.length);
  ok(`${label} verdict === 'pass'`, doc.verdict === 'pass', String(doc.verdict));
  for (const a of doc.assertions) {
    const alabel = `${label}/${a && a.id}`;
    ok(`${alabel} 有名称`, typeof a.name === 'string' && a.name.length > 0);
    assertHasExpectedActual(a, alabel);
    ok(`${alabel} pass === true`, a.pass === true);
  }

  loadedByKey.set(spec.key, doc);
}

// ── 关键行为数值不变量（防止“只填 pass 不填数据”）──
{
  const d = loadedByKey.get('multi-action-track');
  const kv = d.keyValues;
  ok('multi 交接末样本 ground 进度≈5', kv.handoff.lastGround.elapsed <= 5 && kv.handoff.lastGround.elapsed > 4.9);
  ok('multi 交接首样本 thrust 从≈0 开始', kv.handoff.firstThrust.elapsed >= 0 && kv.handoff.firstThrust.elapsed < 0.1);
  ok('multi ground 尾巴保持 u=1', kv.groundSkimmer.uAfterTailMin === 1);
  ok('multi 顿帧保持 u=0.63', kv.groundSkimmer.uDuringFreeze.min === 0.63 && kv.groundSkimmer.uDuringFreeze.max === 0.63);
  ok('multi 相邻采样无跳变 Δu<=0.02', kv.groundSkimmer.maxPerSampleDeltaU <= 0.02 && kv.thrustStep.maxPerSampleDeltaU <= 0.02);
  const a5 = d.assertions.find((a) => a.id === 'A5');
  ok('multi A5 实测 maxDeltaU 与 keyValues 一致', a5.actual.maxDeltaU === kv.groundSkimmer.maxPerSampleDeltaU);
}

{
  const d = loadedByKey.get('w10-pair-sameframe');
  const kv = d.keyValues;
  ok('w10 边接触时刻两端同帧', kv.edge.attackContactAt === kv.edge.defenseContactAt && kv.edge.attackContactAt === 7.2);
  ok('w10 两端 compiled contactWindow 同为 3.2', kv.compiledMaps.A_thrust_step.contactWindow === 3.2 && kv.compiledMaps.B_brush_up.contactWindow === 3.2);
  ok('w10 实时首次接触在 1 帧容差内', Math.abs(kv.livePlayback.firstContactSample.t - 7.2) <= 0.0167);
  ok('w10 实时接触样本两端 u=0.64', kv.livePlayback.firstContactSample.A.u === 0.64 && kv.livePlayback.firstContactSample.B.u === 0.64);
  ok('w10 暂停帧位于 7.2 且两端 u=0.64', kv.pausedFrameAt7_2.timelineCurrentTime === 7.2 && kv.pausedFrameAt7_2.A.u === 0.64 && kv.pausedFrameAt7_2.B.u === 0.64);
  ok('w10 实时与暂停姿态一致', kv.pausedFrameAt7_2.A.rotationX === kv.livePlayback.firstContactSample.A.rotationX && kv.pausedFrameAt7_2.B.rotationX === kv.livePlayback.firstContactSample.B.rotationX);
  ok('w10 顿帧窗 A/B 时长符合策略（0.06/0.10）', Math.abs(kv.livePlayback.A_resumedT - 7.26) <= 0.02 && Math.abs(kv.livePlayback.B_resumedT - 7.3) <= 0.02);
}

{
  const d = loadedByKey.get('seek-rebuild');
  const kv = d.keyValues;
  const pre = kv.seekDuringPlayback.preContact;
  const fr = kv.seekDuringPlayback.midFreeze;
  const post = kv.seekDuringPlayback.postFreeze;
  ok('seek 三目标时刻均已重建', pre.asked === 0.9 && fr.asked === 1.29 && post.asked === 1.8);
  ok('seek 后均处于暂停定位态', pre.isPaused === true && fr.isPaused === true && post.isPaused === true && pre.timelinePlaying === false && fr.timelinePlaying === false && post.timelinePlaying === false);
  ok('seek 接触前 u=0.45 且未进冻结窗', pre.u === 0.45 && pre.inFreezeWindow === false);
  ok('seek 顿帧中 u=0.63 且位于冻结窗', fr.u === 0.63 && fr.inFreezeWindow === true);
  ok('seek 顿帧后 u=0.87 且恢复推进', post.u === 0.87 && post.inFreezeWindow === false);
  ok('seek 与连续播放 u 差 <=0.01', Math.abs(fr.u - kv.continuousBaseline.midFreeze.u) <= 0.01 && Math.abs(post.u - kv.continuousBaseline.postFreeze.u) <= 0.01);
  ok('seek 与连续播放姿态差 <=0.01', Math.abs(fr.rotationX - kv.continuousBaseline.midFreeze.rotationX) <= 0.01 && Math.abs(post.rotationX - kv.continuousBaseline.postFreeze.rotationX) <= 0.01);
  ok('seek root 保持不变 (-3,16,0)', pre.root.x === -3 && fr.root.x === -3 && post.root.x === -3 && fr.root.y === 16 && fr.root.z === 0);
}

{
  const d = loadedByKey.get('save-reopen');
  const kv = d.keyValues;
  ok('save 真实返回 saved=true', kv.serveSession.projectSave.ok === true && kv.serveSession.projectSave.saved === true);
  ok('重开后 node.playback 仍在（fill）', kv.serveSession.describeAfterReopen.every((n) => n.playbackMode === 'fill' && n.compiled.available === true));
  ok('重开后两端 compiled contactWindow=3.2', kv.serveSession.describeAfterReopen.every((n) => n.compiled.contactWindow === 3.2));
  ok('重开后 bake 接触 7.2/7.2 且 hasBake', kv.serveSession.edgesAfterReopen.attackContactAt === 7.2 && kv.serveSession.edgesAfterReopen.defenseContactAt === 7.2 && kv.serveSession.edgesAfterReopen.hasBake === true);
  ok('重开后 journal eventSeq/eventCount 保持 2', kv.serveSession.journalAfterReopen.eventSeq === 2 && kv.serveSession.journalAfterReopen.eventCount === 2 && kv.browserReopen.journal.eventSeq === 2 && kv.browserReopen.journal.eventCount === 2);
  ok('重开后浏览器轨道 playback 保持', kv.browserReopen.tracks.length === 2 && kv.browserReopen.tracks.every((t) => t.playback && t.playback.mode === 'fill'));
  const prev = kv.preSavePausedFrameAt7_2FromScenario2;
  ok('重开后行为与保存前一致', kv.browserReopen.A.rotationX === prev.A.rotationX && kv.browserReopen.B.rotationX === prev.B.rotationX && kv.browserReopen.A.u === 0.64 && kv.browserReopen.B.u === 0.64);
}

console.log(`P-w09-browser-acceptance-archive: ${passed}/${passed} passed`);