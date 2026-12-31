/**
 * P-w18-4-stage-projection.mjs
 * WP18-4：coverage 无对白良性分类、schedule 跳过原因、UI 单源投影静态合同。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const u = (relative) => pathToFileURL(path.join(ROOT, relative)).href;

let passed = 0;
let failed = 0;
function ok(label, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const { CutPlayer } = await import(u('js/cut-player.js'));
CutPlayer.prototype._init = function () {};
const { projectTimeline } = await import(u('js/interchange/timeline-projection.mjs'));
const { buildCoverageAutoPlan } = await import(u('js/coverage-auto-orchestration.mjs'));
const {
  classifyCoverageStageEnvelope,
  classifyScheduleStageEnvelope,
} = await import(u('js/macro-apply-stage-bridge.mjs'));

{
  const player = new CutPlayer({ clientWidth: 640, clientHeight: 480 });
  player.addTrack('A', [-3, 0, 0]);
  player.addTrack('B', [3, 0, 0]);
  player.subtitles = [];
  const result = buildCoverageAutoPlan(player, projectTimeline(player), { start: 12, end: 18 });

  ok('WP18-4/1 无对白窗保留 code=no-dialogue-cues，但 blocked 列表与计数均为 0',
    result.ok === false
    && result.code === 'no-dialogue-cues'
    && Array.isArray(result.plan.blocked)
    && result.plan.blocked.length === 0
    && result.plan.summary.blocked === 0,
    JSON.stringify({ code: result.code, blocked: result.plan.blocked, summary: result.plan.summary }));

  const classified = classifyCoverageStageEnvelope({
    schema: 'voxel.playback-stage-plan/v1',
    stage: 'coverage',
    status: 'no-change',
    plan: result.plan,
  });
  ok('WP18-4/2 桥接分类为 no-change/not-applicable，文案明确“无需处理”',
    classified.mode === 'no-change'
    && classified.disposition === 'not-applicable'
    && /无需处理/.test(classified.statusText)
    && /无对白/.test(classified.statusText),
    JSON.stringify(classified));
}

{
  const classified = classifyScheduleStageEnvelope({
    schema: 'voxel.playback-stage-plan/v1',
    stage: 'schedule',
    status: 'blocked',
    plan: {
      code: 'schedule-intent-unresolved',
      intent: { reason: 'auto-mover-inference-disabled' },
    },
  });
  ok('WP18-4/3 schedule 无显式意图是 skipped 且文案说明未自动猜走位，不伪装已写入',
    classified.mode === 'skipped'
    && classified.code === 'schedule-intent-unresolved'
    && /未指定走位角色|不按.*成员顺序猜测/.test(classified.statusText),
    JSON.stringify(classified));
}

{
  const uiSource = fs.readFileSync(path.join(ROOT, 'js/w9-timing-ui.mjs'), 'utf8');
  ok('WP18-4/4 UI 已删除本地把 no-dialogue blocked 清零的补丁',
    !/无对白是良性不适用[\s\S]{0,220}blocked:\s*\[\]/.test(uiSource),
    'local blocked clearing block still exists');

  const coverageRenderer = uiSource.slice(
    uiSource.indexOf('function renderCoverageSummaryFromSnapshot'),
    uiSource.indexOf('function renderPlan'),
  );
  ok('WP18-4/5 coverage 摘要优先投影阶段记录 statusText/mode，而不是只认 applied=true',
    /lastStageRecord\('coverage'\)/.test(coverageRenderer)
    && /stage\.statusText/.test(coverageRenderer)
    && /mode === 'no-change'/.test(coverageRenderer),
    coverageRenderer.slice(0, 500));

  ok('WP18-4/6 timing 空缺口提示拼接最近一次已应用批次，避免 gap=0 覆盖历史',
    /function timingAppliedHistoryText/.test(uiSource)
    && /上次已应用/.test(uiSource)
    && /timingAppliedHistoryText\(\)/.test(uiSource),
    'timing applied history projection missing');

  const scheduleSlice = uiSource.slice(
    uiSource.indexOf('function renderSchedule'),
    uiSource.indexOf('async function'),
  );
  ok('WP18-4/7 schedule 摘要直接显示阶段 statusText，不再把缺意图统称“已阻断”',
    /stage\.statusText/.test(scheduleSlice)
    && !/已阻断：\$\{decision/.test(scheduleSlice),
    scheduleSlice.slice(0, 700));
}

console.log(`PASS P-w18-4-stage-projection: ${passed}/${passed + failed}`);
if (failed) process.exit(1);
