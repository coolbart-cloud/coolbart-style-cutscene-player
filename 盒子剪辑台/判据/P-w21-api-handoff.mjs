#!/usr/bin/env node
/**
 * P-w21-api-handoff.mjs — WP21-API-2 1→3 结构化交接、确定性事实核对与阶段诊断判据
 */
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const V = '?v=202612261105';
const imp = (p) => import(pathToFileURL(path.join(ROOT, p)).href + V);

let pass = 0, fail = 0;
const ok = (cond, msg, detail = '') => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (detail ? ' — ' + detail : '')); }
};

const mp = await imp('js/converters/macro-ir-pipeline.js');
const sp = await imp('js/converters/story-to-macro-pipeline.js');

const SB_IR = {
  scene: { type: 'plains' },
  characters: [
    { skin: 'hero', pos: [-4, 15, 0], looks: { hair: 'short' } },
    { skin: 'guard', pos: [4, 15, 0] },
  ],
  beats: [{ at: 0, emotion: '静' }],
  shots: [{ at: 0, cameraType: 'cut', shotType: 'wide', subject: 'A', dur: 5.3 }],
  actions: [
    { _charIndex: 0, at: 0, actionType: 'look_at', dur: 2, target: 'B' },
    { _charIndex: 1, at: 0, actionType: 'idle', dur: 3 },
  ],
  subtitles: [{ at: 1.5, speaker: 'B', text: '你来了。' }],
  visualContract: null,
};

const facts = mp.buildStoryboardHandoffFacts(SB_IR);
ok(facts.schema === 'voxel.storyboard-handoff/v1', 'API2-A1 交接事实带 schema 版本');
ok(facts.characters.length === 2 && facts.characters[1].id === 'B', 'API2-A2 角色下标身份 A/B 进入 handoff');
ok(facts.actions.length === 2 && facts.actions.some((a) => a.charIndex === 0 && a.type === 'look_at')
  && facts.actions.some((a) => a.charIndex === 1 && a.type === 'idle'),
  'API2-A3 动作归属（charIndex/charId/type/time）进入 handoff', JSON.stringify(facts.actions));
ok(facts.subtitles.length === 1 && facts.subtitles[0].speaker === 'B' && facts.subtitles[0].text === '你来了。',
  'API2-A4 字幕 speaker/text 进入 handoff');
ok(facts.shots.length === 1 && facts.shots[0].cameraType === 'cut' && facts.shots[0].subject === 'A',
  'API2-A5 镜头事实进入 handoff');

const promptBlock = mp.formatHandoffFactsPrompt(facts);
ok(/阶段①结构化事实/.test(promptBlock) && /\[人物B\]/.test(promptBlock) && /你来了/.test(promptBlock),
  'API2-B1 handoff prompt 明确权威事实块（角色/动作/字幕/镜头）');

// ── 确定性事实核对：同构通过 + 各类漂移被抓 ───────────────────────
const GOOD_IR = {
  scene: { type: 'plains' },
  camera: [{ time: 0, type: 'cut', shotType: 'wide', subject: 'A', duration: 5.3 }],
  characters: [
    { skin: 'hero', position: [-4, 15, 0], actions: [{ time: 0, type: 'look_at', duration: 2, target: 'B' }] },
    { skin: 'guard', position: [4, 15, 0], actions: [{ time: 0, type: 'idle', duration: 3 }] },
  ],
  subtitles: [{ time: 1.5, speaker: 'B', text: '你来了。' }],
};
ok(mp.validateHandoffFactConsistency(GOOD_IR, facts).length === 0,
  'API2-C1 归属/字幕/镜头一致时事实核对 0 违规');

const BAD_SPEAKER = JSON.parse(JSON.stringify(GOOD_IR));
BAD_SPEAKER.subtitles[0].speaker = 'A';
ok(mp.validateHandoffFactConsistency(BAD_SPEAKER, facts).some((v) => v.code === 'handoff-subtitle-speaker'),
  'API2-C2 字幕说话人被改写 → handoff-subtitle-speaker');

const BAD_OWNER = JSON.parse(JSON.stringify(GOOD_IR));
BAD_OWNER.characters[0].actions = [];
BAD_OWNER.characters[1].actions.push({ time: 0, type: 'look_at', duration: 2, target: 'A' });
const ownerVs = mp.validateHandoffFactConsistency(BAD_OWNER, facts);
ok(ownerVs.some((v) => v.code === 'handoff-action-owner' && /characters\[0\]/.test(v.path)),
  'API2-C3 动作被挂到别的角色 → handoff-action-owner 指回原角色', JSON.stringify(ownerVs));

const BAD_MISSING = JSON.parse(JSON.stringify(GOOD_IR));
BAD_MISSING.characters[1].actions = [];
ok(mp.validateHandoffFactConsistency(BAD_MISSING, facts).some((v) => v.code === 'handoff-action-missing'),
  'API2-C4 阶段①动作缺失 → handoff-action-missing');

const BAD_SHOT = JSON.parse(JSON.stringify(GOOD_IR));
BAD_SHOT.camera = [{ time: 0.8, type: 'cut', shotType: 'wide', subject: 'A', duration: 5.3 }];
ok(mp.validateHandoffFactConsistency(BAD_SHOT, facts).some((v) => v.code === 'handoff-shot-missing'),
  'API2-C5 镜头起始时刻丢失 → handoff-shot-missing');

const BAD_SCENE = JSON.parse(JSON.stringify(GOOD_IR));
BAD_SCENE.scene.type = 'bridge';
ok(mp.validateHandoffFactConsistency(BAD_SCENE, facts).some((v) => v.code === 'handoff-scene-mismatch'),
  'API2-C6 场景语义漂移 → handoff-scene-mismatch');

// ── 管线：handoff 进 prompt、trace、repair 闭环 ─────────────────
{
  const SB = '镜头1 (0-5.3s)：远景·平视 | 距离5 | A注视B，B待机 → 固定机位 〔nid=n001〕';
  const calls = [];
  const mock = JSON.stringify(GOOD_IR);
  const r = await mp.runMacroIrPipeline({
    storyboard: SB,
    handoffFacts: facts,
    enableWardrobe: false,
    maxRepairRounds: 0,
    llmInvoke: async (sys, user) => { calls.push({ sys, user }); return mock; },
  });
  ok(calls.length === 1 && /阶段①结构化事实/.test(calls[0].user)
    && /\[人物B\]/.test(calls[0].user) && /你来了/.test(calls[0].user),
    'API2-D1 阶段② user prompt 注入阶段①结构化事实块', calls[0]?.user?.slice(0, 300));
  ok(r.ok === true && r.trace.some((t) => t.name === 'handoff_facts')
    && r.trace.some((t) => t.name === 'handoff_fact_check' && /一致/.test(t.summary)),
    'API2-D2 管线成功且 trace 记录 handoff_facts / handoff_fact_check 一致', JSON.stringify(r.trace.map((t) => t.name)));
  ok(/与阶段①事实一致/.test(r.handoffFactSummary || ''), 'API2-D3 成功返回 handoffFactSummary');

  // 第一轮归属漂移（A 的 look_at 被挂到 B；字幕/话轮承载仍合法），第二轮按 violation repairHint 修正
  const bad = JSON.parse(JSON.stringify(GOOD_IR));
  bad.characters[0].actions = [];
  bad.characters[1].actions.push({ time: 0, type: 'look_at', duration: 2, target: 'A' });
  let n = 0;
  const calls2 = [];
  const r2 = await mp.runMacroIrPipeline({
    storyboard: SB,
    handoffFacts: facts,
    enableWardrobe: false,
    maxRepairRounds: 1,
    llmInvoke: async (sys, user) => { n += 1; calls2.push(user); return n === 1 ? JSON.stringify(bad) : mock; },
  });
  ok(r2.ok === true && r2.rounds === 1,
    'API2-D4 首轮事实漂移触发 repair_loop 并在第二轮收敛', JSON.stringify({ ok: r2.ok, rounds: r2.rounds, errs: r2.conformanceErrors?.slice(0, 3) }));
  ok(calls2.length === 2 && /handoff-action-owner/.test(calls2[1])
    && /定向修复/.test(calls2[1]) && /characters\[0\]\.actions/.test(calls2[1]),
    'API2-D5 repair prompt 携带具体事实违规与可执行 repairHint', calls2[1]?.slice(-1200));
  ok(r2.trace.some((t) => t.name.startsWith('handoff_fact_check') && /⚠/.test(t.summary)),
    'API2-D6 trace 显式记录事实核对警告', JSON.stringify(r2.trace.map((t) => [t.name, t.summary])));
}

// ── 管线：阶段诊断（stage1 / stage2 失败）与 server/game 接线 ─────
{
  const stage1Fail = await sp.runStoryToMacroPipeline({
    story: '很短的故事',
    llmInvoke: async () => 'not json',
    maxSbRepairRounds: 0,
    maxMacroRepairRounds: 0,
    sbSystemBackground: '',
    systemBackground: '',
  });
  ok(stage1Fail.ok === false && stage1Fail.failedStage === 'stage1' && stage1Fail.stageError
    && Number.isFinite(stage1Fail.repairRounds),
    'API2-E1 阶段①失败返回 failedStage=stage1 / stageError / repairRounds',
    JSON.stringify({ ok: stage1Fail.ok, failedStage: stage1Fail.failedStage, stageError: stage1Fail.stageError, rounds: stage1Fail.repairRounds }));
}

const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
ok(/failedStage:\s*pipeline\.failedStage/.test(serverSrc) && /stageError:\s*pipeline\.stageError/.test(serverSrc)
  && /mode:\s*'fallback'[^}]*ok:\s*false|\.\.\.diag[\s\S]{0,400}mode:\s*'fallback'/.test(serverSrc),
  'API2-E2 server 降级响应透出 ok:false / failedStage / stageError / repairRounds');

const gameSrc = fs.readFileSync(path.join(ROOT, 'js', 'game.js'), 'utf8');
ok(/degradedWritable/.test(gameSrc) && /1→2 API 未通过校验/.test(gameSrc) === false
  && /stageLabels/.test(gameSrc) && /阶段② 分镜→宏/.test(gameSrc),
  'API2-E3 game.js 可写入降级产物且降级提示不再固定写成「1→2 API 未通过校验」');

console.log(`\nP-w21-api-handoff: passed=${pass}, failed=${fail}`);
process.exit(fail ? 1 : 0);