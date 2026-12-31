/**
 * WP19：播放态卡片时长链路合同判据。
 *
 * 覆盖：
 * - node-registry/time-cost/duration-semantics 的 talk 同源；
 * - keyed/位移/对白承载的写入策略分流；
 * - 生成 IR 缺 dur 补齐与不可执行时长校验；
 * - 本地对白承载后处理消费同一常量；
 * - 只读 duration ledger 分类。
 */
import assert from 'node:assert/strict';
import {
  getDurationContractSummary,
  getActionDurationContract,
  resolveDurationExtensionDecision,
  validateDurationRunnable,
  formatDurationContractPromptBlock,
  resolveImportedActionDuration,
  LEGACY_IMPORT_DEFAULT_DURATION,
} from '../js/duration-contract.mjs?v=202612292140';
import { normalizeIrDurationContract } from '../js/converters/macro-ir-pipeline.js?v=202612292140';
import { normalizeLocalDialogueCarriers } from '../js/converters/local/_dialogue-carrier.mjs?v=202612292140';
import { buildDurationLedger } from '../js/duration-ledger.mjs?v=202612292140';
import { parseMacroLanguage } from '../js/macro-system.js?v=202612292140';
import { projectTimeline } from '../js/interchange/timeline-projection.mjs?v=202612292140';
import { createHeadlessCutPlayer } from '../lib/headless-cut-player.mjs?v=202612292140';

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}
function eq(name, actual, expected) {
  assert.equal(actual, expected, `${name}: expected ${expected}, got ${actual}`);
  passed += 1;
}

const summary = getDurationContractSummary();
eq('talk 默认承载段来自注册表且为 2s', summary.talkNaturalSegment, 2);
eq('语速仍来自 time-cost', summary.speechRate, 8);
eq('承载补齐 nearStart 合同', summary.carrier.nearStart, 0.1);
eq('承载补齐 coverEps 合同', summary.carrier.coverEps, 0.05);
eq('承载补齐 minGap 合同', summary.carrier.minGap, 0.25);

const talk = getActionDurationContract('talk');
eq('talk 被分类为对白承载窗口', talk.durationRole, 'dialogue-carrier-window');
eq('talk 允许自动窗口写入', talk.dialogueCarrierAutoNormalize, true);
ok('talk 安全策略包含 window-only', talk.safeStrategies.includes('window-only'));

const thrust = getActionDurationContract('thrust_step', { duration: 4 });
eq('thrust_step 是 keyed 窗口', thrust.durationRole, 'keyed-performance-window');
eq('thrust_step 标记 genericDispatch', thrust.genericDispatch, true);
const thrustDecision = resolveDurationExtensionDecision({
  type: 'thrust_step',
  node: { duration: 4 },
});
eq('无播放策略时 keyed 动作走 hold-tail', thrustDecision.op, 'timing.holdNodeTail');

const thrustPolicyDecision = resolveDurationExtensionDecision({
  type: 'thrust_step',
  node: { duration: 4 },
  playbackPolicy: { mode: 'fill' },
  policyCompiles: true,
});
eq('已验证播放策略优先于 hold-tail', thrustPolicyDecision.op, 'timing.setPlaybackPolicy');

const walkDecision = resolveDurationExtensionDecision({
  type: 'walk',
  node: { path: [[0, 0, 0], [3, 0, 0]], speed: 1 },
});
eq('位移不能作为对白承载卡直接拉长', walkDecision.blocked, true);
eq('位移阻断码稳定', walkDecision.code, 'locomotion-not-dialogue-carrier');

const talkDecision = resolveDurationExtensionDecision({ type: 'talk', node: { duration: 2 } });
eq('普通对白窗口直接写节点时长', talkDecision.op, 'timing.setNodeDuration');

const unverifiedDecision = resolveDurationExtensionDecision({ type: 'idle', node: { duration: 1 } });
eq('未证明消费方式仍保留待确认写入候选', unverifiedDecision.op, 'timing.setNodeDuration');
eq('未证明消费方式不自动免确认', unverifiedDecision.requiresConfirmation, true);
ok('待确认候选不是硬阻断', unverifiedDecision.blocked !== true);

const invalid = validateDurationRunnable({
  actions: [{ type: 'thrust_step', time: 4 }],
  subtitles: [{ id: 's1', time: 4, duration: 0, speaker: 'A' }],
});
eq('缺 dur 与非正字幕时长均不可执行', invalid.ok, false);
ok('返回动作缺时长错误', invalid.errors.some((e) => e.code === 'action-duration-missing'));
ok('返回字幕非正时长错误', invalid.errors.some((e) => e.code === 'subtitle-duration-non-positive'));

const ir = {
  characters: [{ id: 'A', actions: [{ time: 0, type: 'talk' }] }],
  subtitles: [{ id: 's1', time: 0, duration: 2, speaker: 'A', text: '你好' }],
};
const normalized = normalizeIrDurationContract(ir, []);
eq('IR 出口从注册表补齐 talk duration', ir.characters[0].actions[0].duration, 2);
eq('补齐后时长校验通过', normalized.validation.ok, true);

const localMacro = [
  '[人物A]',
  '0: talk dur=3.5',
  '',
  '[字幕]',
  '0: A "你好啊" dur=2',
  '',
].join('\n');
const localResult = normalizeLocalDialogueCarriers(localMacro);
ok('本地承载后处理压缩过长 talk', /0(?:\.0+)?: talk dur=2(?:\.0+)?/.test(localResult.text), localResult.text);
eq('本地承载调整计数为 1', localResult.adjusted, 1);

const ledger = buildDurationLedger({
  nodes: [{ id: 'a1', __collection: 'track', type: 'thrust_step', duration: 4 }],
  operations: [{
    op: 'timing.holdNodeTail',
    target: { id: 'a1' },
    args: { duration: 5.2, delta: 1.2 },
  }],
});
eq('账本记录一张卡', ledger.summary.total, 1);
eq('账本分类为 hold-tail-window', ledger.items[0].mutationClass, 'hold-tail-window');
eq('账本保留 ownDuration', ledger.items[0].ownDuration, 4);
eq('账本保留计划目标时长', ledger.items[0].plannedOperations[0].duration, 5.2);

const zeroDuration = resolveImportedActionDuration('face', { duration: 0 });
eq('导入解析保留显式 0 时长', zeroDuration.duration, 0);
eq('显式 0 标记为作者时长', zeroDuration.source, 'explicit-action-duration');

const pathDuration = resolveImportedActionDuration('walk', {
  path: [[0, 0, 0], [3, 0, 4]],
  speed: 2,
});
eq('无 dur 走位按 XZ 路径长度/speed 解析', pathDuration.duration, 2.5);
eq('走位时长来源稳定', pathDuration.source, 'path-speed-estimate');

const legacyDuration = resolveImportedActionDuration('wave', {});
eq('其他缺 dur 旧宏使用历史兼容默认', legacyDuration.duration, LEGACY_IMPORT_DEFAULT_DURATION);
eq('兼容默认来源可诊断', legacyDuration.source, 'legacy-import-default-duration');

const legacyMacro = parseMacroLanguage('[人物A]\n0: wave\n');
const legacyProjection = projectTimeline(legacyMacro);
const legacyInterval = legacyProjection.effective.tracks.find((item) => item.type === 'wave');
eq('严格投影不把旧宏兼容值伪装成作者闭合时长', legacyInterval.duration, null);
eq('严格投影附带同一兼容默认值', legacyInterval.metadata.compatibilityDuration, 2);
ok('严格投影保留缺时长 warning', legacyProjection.diagnostics
  .some((d) => d.code === 'action-duration-uses-compiler-default'));

const headless = createHeadlessCutPlayer();
headless.player.importMacroLanguage('[人物A]\n0: wave\n');
const importedNode = headless.player.tracks.flatMap((track) => track.nodes)
  .find((node) => node.type === 'wave');
eq('播放器导入仍闭合为历史 2s 卡片时长', importedNode.duration, 2);
eq('播放器导入标记同源兼容来源', importedNode.durationSource, 'legacy-import-default-duration');

const prompt = formatDurationContractPromptBlock();
ok('prompt 合同包含语速真源', prompt.includes(`${summary.speechRate} 字/秒`));
ok('prompt 合同包含 talk 真源', prompt.includes(`${summary.talkNaturalSegment.toFixed(1)}s`));
ok('prompt 明确 keyed 动作不能靠放大 dur 改命中节奏', prompt.includes('命中节奏'));

console.log(`P-w19-duration-contract: ${passed} assertions passed`);
