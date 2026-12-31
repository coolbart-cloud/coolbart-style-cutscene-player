#!/usr/bin/env node
/**
 * P-w14-f-product-boundaries.mjs — WP14-F 产品边界与输入面补齐。
 *
 * 覆盖：
 *  A 多 converge 组：coverage 不再静默采用第一个组；单组自动采用，多组 blocked converge-id-required 并列出 availableConvergeIds。
 *  B 跳过语义：coverage/schedule 跳过分类为 not-applicable / missing-input / conflict / confirmation-required / applied。
 *  C 外部输入面：CLI project reapply-macro 接受 --srt/--speaker-map/--role-tracks 并通过真实流水线让 coverage 应用；
 *    serve macro.reapply 复用同一 SRT 解析器/cues 透传。
 *  D W10 面板批量 repair + 多 edge 原子性：W10UI 按钮复用 repair service；服务多 edge 成功执行、失败逆序回滚、atomic:false 保留旧部分语义。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const u = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

const { createHeadlessCutPlayer } = await import(u('lib/headless-cut-player.mjs'));
const { buildCoverageAutoPlan } = await import(u('js/coverage-auto-orchestration.mjs'));
const { classifyDerivedSkipDisposition } = await import(u('js/derived-invalidation-runtime.mjs'));
const { projectTimeline } = await import(u('js/interchange/timeline-projection.mjs'));
const repairService = await import(u('js/w10-derived-repair-service.mjs'));
const repairPlan = await import(u('js/w10-derived-repair-plan.mjs'));
const combatMutations = await import(u('lib/cli-combat-mutations.mjs'));
const { bakeCombatEdgeOffsets } = await import(u('js/combat-pair-service.mjs'));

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

// ── A. 多 converge 组 ────────────────────────────────────────────────────
{
  const host = createHeadlessCutPlayer().player;
  host.addTrack('A', [-3, 0, 0]);
  host.addTrack('B', [3, 0, 0]);
  const grp = host.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 12 }, 1);
  grp.convergeId = 'g1';
  const realProj = projectTimeline(host);
  const proj2 = { effective: { groups: [{ convergeId: 'g1' }, { convergeId: 'g2' }], ...realProj.effective } };
  proj2.effective.groups = [{ convergeId: 'g1' }, { convergeId: 'g2' }];
  const blocked = buildCoverageAutoPlan(host, proj2, {});
  ok('A1 多组且未指定 convergeId → blocked converge-id-required',
    blocked.ok === false && blocked.code === 'converge-id-required'
    && blocked.plan?.blocked?.[0]?.reason === 'multiple-converge-groups'
    && blocked.plan.blocked[0].availableConvergeIds?.join(',') === 'g1,g2',
  JSON.stringify(blocked.plan?.blocked || blocked.code));
  ok('A1 convergeSelection 标 ambiguous 且不猜',
    blocked.convergeSelection?.source === 'ambiguous'
    && blocked.convergeSelection?.blocked === true
    && blocked.convergeSelection?.selected === null);

  const explicit = buildCoverageAutoPlan(host, realProj, { convergeId: 'g1' });
  ok('A2 显式 convergeId 不被多组屏障拦截', explicit.code !== 'converge-id-required'
    && explicit.convergeSelection?.source === 'explicit'
    && explicit.convergeSelection?.selected === 'g1',
  JSON.stringify({ code: explicit.code, sel: explicit.convergeSelection }));

  const proj1 = { effective: { ...realProj.effective, groups: realProj.effective.groups.slice(0, 1) } };
  const single = buildCoverageAutoPlan(host, proj1, {});
  ok('A3 单组自动采用（与 schedule 对齐）', single.code !== 'converge-id-required'
    && single.convergeSelection?.source === 'projection-single'
    && single.convergeSelection?.selected === 'g1',
  JSON.stringify({ code: single.code, sel: single.convergeSelection }));
}

// ── B. skipped 语义分类 ──────────────────────────────────────────────────
{
  ok('B1 no-dialogue-cues = not-applicable', classifyDerivedSkipDisposition('coverage', 'no-dialogue-cues', 'blocked') === 'not-applicable');
  ok('B2 schedule-no-walk-needed = not-applicable', classifyDerivedSkipDisposition('schedule', 'schedule-no-walk-needed', 'no-change') === 'not-applicable');
  ok('B3 converge-id-required = missing-input', classifyDerivedSkipDisposition('coverage', 'converge-id-required', 'blocked') === 'missing-input');
  ok('B4 auto-role-binding-unresolved = missing-input', classifyDerivedSkipDisposition('coverage', 'auto-role-binding-unresolved', 'blocked') === 'missing-input');
  ok('B5 schedule-intent-unresolved = missing-input', classifyDerivedSkipDisposition('schedule', 'schedule-intent-unresolved', 'blocked') === 'missing-input');
  ok('B6 schedule-intent-ambiguous = conflict', classifyDerivedSkipDisposition('schedule', 'schedule-intent-ambiguous', 'blocked') === 'conflict');
  ok('B7 needs-confirmation 明确分类', classifyDerivedSkipDisposition('coverage', 'coverage-needs-confirmation', 'needs-confirmation') === 'confirmation-required');
  ok('B8 applied/no-change 分类', classifyDerivedSkipDisposition('coverage', 'coverage-applied', 'ready') === 'applied'
    && classifyDerivedSkipDisposition('schedule', 'schedule-no-write', 'ready') === 'applied-no-change');
  const runtimeSrc = fs.readFileSync(path.join(ROOT, 'js/derived-invalidation-runtime.mjs'), 'utf8');
  ok('B9 运行时 provider 结果实际附加 disposition',
    /disposition:\s*classifyDerivedSkipDisposition\('coverage'/.test(runtimeSrc)
    && /disposition:\s*classifyDerivedSkipDisposition\('schedule'/.test(runtimeSrc));
  const planMod = await import(u('js/w10-derived-repair-plan.mjs'));
  ok('B10 WP14-G 决策：W10 默认策略统一全开且运行时消费该常量',
    planMod.W10_DEFAULT_REPAIR_POLICIES?.rebakeStale === true
    && planMod.W10_DEFAULT_REPAIR_POLICIES?.clearInvalid === true
    && planMod.W10_DEFAULT_REPAIR_POLICIES?.clearMissingEndpoints === true
    && runtimeSrc.includes('W10_DEFAULT_REPAIR_POLICIES')
    && !/\{\s*rebakeStale:\s*true\s*\}/.test(runtimeSrc));
}

// ── C. 外部输入面（CLI 真实流水线 + serve 静态透传） ─────────────────────
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp14f-'));
try {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 20;
  player.addTrack('A', [-3, 0, 0]);
  player.addTrack('B', [3, 0, 0]);
  const a = player.addNode('A', { type: 'face', duration: 4 }, 4);
  const b = player.addNode('B', { type: 'reaction', duration: 6 }, 4.5);
  a.convergeId = 'g1';
  b.convergeId = 'g1';
  const grp = player.addCameraNode({ type: 'group', group: 'A,B', subjects: 'A,B', duration: 12 }, 4);
  grp.convergeId = 'g1';
  player.setPlaybackPolicy(a.id, { mode: 'hold-tail', rate: 1 });
  const projectText = JSON.stringify(player.exportProjectDocument({ name: 'wp14f-cli' }), null, 2);
  const macroText = player.exportMacroLanguage();
  const projectPath = path.join(tmpDir, 'project.voxel.json');
  const macroPath = path.join(tmpDir, 'current.macro');
  const srtPath = path.join(tmpDir, 'external.srt');
  const outPath = path.join(tmpDir, 'out.voxel.json');
  fs.writeFileSync(projectPath, projectText);
  fs.writeFileSync(macroPath, macroText);
  fs.writeFileSync(srtPath, [
    '1', '00:00:04,500 --> 00:00:06,000', 'A：你好', '',
    '2', '00:00:06,500 --> 00:00:08,000', 'B：我来了', '',
  ].join('\n'));

  let cli = null;
  try {
    const stdout = execFileSync(process.execPath, [
      'cli.mjs', 'project', 'reapply-macro', projectPath, macroPath, '-o', outPath,
      '--pipeline', '--confirm', '--group', 'g1',
      '--srt', srtPath,
      '--speaker-map', '{"global":{"A":"lead","B":"support"}}',
      '--role-tracks', '{"lead":"A","support":"B"}',
      '--json',
    ], { cwd: ROOT, encoding: 'utf8' });
    cli = JSON.parse(stdout);
  } catch (error) {
    cli = { error: String(error.stdout || error.message).slice(0, 600) };
  }
  const stages = cli?.pipeline?.stages || [];
  const coverage = stages.find((s) => s.stage === 'coverage');
  ok('C1 CLI 退出成功并完成流水线', cli?.ok === true && cli?.pipeline?.ok === true && cli?.pipeline?.mode === 'completed',
    JSON.stringify(cli?.error || cli?.pipeline?.code || cli?.code));
  ok('C2 外部 SRT + speakerMap/roleTracks 驱动 coverage 真正应用',
    coverage?.mode === 'applied' && coverage?.operationCount >= 2,
    JSON.stringify(stages.map((s) => [s.stage, s.mode, s.code, s.operationCount])));
  ok('C3 CLI 产物已写盘', fs.existsSync(outPath) && fs.statSync(outPath).size > 100);

  const serveSrc = fs.readFileSync(path.join(ROOT, 'lib/cli-project-serve.mjs'), 'utf8');
  ok('C4 serve macro.reapply 复用 parseSrtCommand 并透传 cues/speakerMap/roleTracks',
    /const parsed = parseSrtCommand\(srtText\)/.test(serveSrc)
    && /cues,\s*\n\s*speakerMap: p\.speakerMap/.test(serveSrc)
    && /roleTracks: p\.roleTracks/.test(serveSrc));
  const cliSrc = fs.readFileSync(path.join(ROOT, 'cli.mjs'), 'utf8');
  ok('C5 CLI 解析 --srt/--speaker-map/--role-tracks 并传入 reapplyMacroCommand',
    /parseSrtCommand\(readInput\(values\['--srt'\]\)\)/.test(cliSrc)
    && /speakerMap,\s*\n\s*roleTracks,\s*\n\s*roleLanes,/.test(cliSrc));
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

// ── D. W10 多 edge 原子修复 + 面板批量入口 ──────────────────────────────
function makeTwoEdgeHost() {
  const { player } = createHeadlessCutPlayer();
  player.tailDuration = 30;
  for (const x of [-3, 0, 3]) player.addTrack('hero', [x, 0, 0]);
  const p1 = combatMutations.createCombatPairForHost(player, {
    attackTrackId: 'A', defenseTrackId: 'B', attackType: 'thrust_step', defenseType: 'parry_kick',
    contactAt: 3.2, attackDuration: 5, defenseDuration: 8,
  });
  const p2 = combatMutations.createCombatPairForHost(player, {
    attackTrackId: 'C', defenseTrackId: 'B', attackType: 'overhead_swing', defenseType: 'parry_kick',
    contactAt: 5.2, attackDuration: 3, defenseDuration: 5,
  });
  for (const eid of [p1.edgeId, p2.edgeId]) combatMutations.bakeCombatEdgeForHost(player, { edgeId: eid });
  for (const trackId of ['A', 'C']) {
    const node = player.tracks.find((t) => t.id === trackId).nodes[0];
    node.duration += 0.4;
  }
  return { player, edgeIds: [p1.edgeId, p2.edgeId] };
}
{
  const { player } = makeTwoEdgeHost();
  const before = repairPlan.planW10DerivedRepairs(player, { rebakeStale: true });
  ok('D1 双 edge 均 stale 且 actionable', before.actionable?.length === 2);
  const fixed = repairService.repairW10DerivedArtifactsForHost(player, { rebakeStale: true });
  ok('D2 多 edge 成功批量重烘', fixed.ok === true && fixed.changed === true
    && fixed.repairSummary?.executed === 2 && fixed.after?.summary?.stale === 0,
  JSON.stringify({ ok: fixed.ok, summary: fixed.repairSummary, after: fixed.after?.summary }));
  ok('D3 成功路径每条仍独立进入 W10 历史（可逐条 undo）',
    Array.isArray(player._w10PairHistory) && player._w10PairHistory.length >= 4);
}
{
  const { player } = makeTwoEdgeHost();
  let seen = 0;
  const rolled = repairService.repairW10DerivedArtifactsForHost(player, {
    rebakeStale: true,
    repairItem: (item, { host }) => {
      seen += 1;
      if (seen === 2) return { ok: false, code: 'injected-second-failure', message: 'test failure' };
      const raw = bakeCombatEdgeOffsets(host, item.edgeId, {});
      if (!raw.ok) return raw;
      return { ok: true, applied: true, schema: 'test-mutation', action: 'bake', edgeId: item.edgeId, bake: raw.bake, changed: true };
    },
  });
  ok('D4 第二条失败 → 整组回滚并如实报告', rolled.ok === false && rolled.atomic === true
    && rolled.rolledBack === true && rolled.rolledBackCount === 1
    && rolled.partial === false && rolled.changed === false && rolled.applied === false
    && rolled.failedIndex === 1 && rolled.code === 'injected-second-failure',
  JSON.stringify({ ok: rolled.ok, code: rolled.code, atomic: rolled.atomic, rolledBack: rolled.rolledBack, count: rolled.rolledBackCount, applied: rolled.applied }));
  const after = repairPlan.planW10DerivedRepairs(player, { rebakeStale: true });
  ok('D5 回滚后第一条仍为 stale（没有半完成）', after.actionable?.length === 2,
    JSON.stringify(after.actionable?.map((x) => [x.edgeId, x.status])));
}
{
  const { player } = makeTwoEdgeHost();
  let seen = 0;
  const partial = repairService.repairW10DerivedArtifactsForHost(player, {
    rebakeStale: true,
    atomic: false,
    repairItem: (item, { host }) => {
      seen += 1;
      if (seen === 2) return { ok: false, code: 'injected-second-failure', message: 'test failure' };
      const raw = bakeCombatEdgeOffsets(host, item.edgeId, {});
      return raw.ok ? { ok: true, applied: true, action: 'bake', edgeId: item.edgeId, bake: raw.bake, changed: true } : raw;
    },
  });
  ok('D6 atomic:false 保留旧部分执行诊断语义', partial.ok === false && partial.atomic === false
    && partial.rolledBack === false && partial.partial === true && partial.applied === true,
  JSON.stringify({ ok: partial.ok, atomic: partial.atomic, rolledBack: partial.rolledBack, partial: partial.partial, applied: partial.applied }));
}
{
  const ui = fs.readFileSync(path.join(ROOT, 'js/w10-combat-ui.mjs'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'cut-player.html'), 'utf8');
  ok('D7 W10 面板提供批量修复派生入口并复用 service/默认策略',
    ui.includes('repairW10DerivedArtifactsForHost') && ui.includes('w10BatchRepairBtn')
    && ui.includes('W10_DEFAULT_REPAIR_POLICIES')
    && ui.includes('repairW10DerivedArtifactsForHost(host, { ...W10_DEFAULT_REPAIR_POLICIES })')
    && ui.includes('批量修复派生'));
  ok('D8 W10 面板版本戳升级并带版本引用', /w10-combat-ui\.mjs\?v=\d{12}/.test(html));
  const serviceSrc = fs.readFileSync(path.join(ROOT, 'js/w10-derived-repair-service.mjs'), 'utf8');
  ok('D9 修复服务默认 atomic 且失败逆序调用既有 undo',
    /const atomic = options\.atomic !== false;/.test(serviceSrc)
    && /undoLastCombatPair\(host\)/.test(serviceSrc)
    && /rolledBackCount/.test(serviceSrc));
}

console.log(`\n${failed === 0 ? 'ALL PASS' : 'HAS FAILURE'}: ${passed}/${passed + failed}`);
process.exit(failed === 0 ? 0 : 1);