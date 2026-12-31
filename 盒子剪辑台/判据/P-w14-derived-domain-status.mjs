#!/usr/bin/env node
/**
 * P-w14-derived-domain-status.mjs — WP14-A 派生域状态模型与 provider 语义定型
 *
 * 覆盖：
 *   A. 静态边界：浏览器安全、只读不改 host、复用依赖图事实表与 W10 现有诊断，不新增平行事实表。
 *   B. 空宿主：全部域明确输出 not-applicable/current/stale/blocked 之一；total/汇总计数正确。
 *   C. 只读契约：无 _w10Combat 时不调用 W10 inspector 挂空状态。
 *   D. coverage：结构一致→current；锚点缺失/汇聚不一致→stale；key 不一致→blocked。
 *   E. schedule：相机与走位一致→current；锚点/汇聚/走位目标缺失→stale；缺键→blocked。
 *   F. W10：真实烘焙夹具 current → 时变 stale → 非法 bake blocked。
 *   G. findDerivedDomainStatus 与 summary.needsAttention 聚合。
 *
 * requires: none
 * sideEffect: none（只读内存夹具 + 读源文件）
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const u = (relative) => pathToFileURL(path.join(ROOT, relative)).href;

const statusMod = await import(u('js/derived-domain-status.mjs'));
const { createHeadlessCutPlayer } = await import(u('lib/headless-cut-player.mjs'));
const combatMutations = await import(u('lib/cli-combat-mutations.mjs'));

const {
  DERIVED_DOMAIN_STATUS_SCHEMA,
  DERIVED_DOMAIN_STATUS_VALUES,
  deriveDerivedDomainStatuses,
  findDerivedDomainStatus,
} = statusMod;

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

function baseHost(extra = {}) {
  return {
    tracks: [{ id: 'A', nodes: [{ id: 'a1', type: 'thrust_step', time: 4, duration: 5 }] }],
    cameraTrack: {
      nodes: [
        { id: 'g1', type: 'group', group: 'A', subjects: 'A', time: 4, duration: 12, convergeId: 'g1' },
      ],
    },
    subtitles: [],
    dependencies: [],
    tailDuration: 20,
    ...extra,
  };
}

// ── A. 静态边界 ──────────────────────────────────────────────────────────
console.log('A. 静态边界');
{
  const src = fs.readFileSync(path.join(ROOT, 'js/derived-domain-status.mjs'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok('A1 浏览器安全：不 import node:/lib/，不触 DOM，不写 host',
    !/from\s+['"]node:/.test(code)
    && !/from\s+['"]\.\.\/lib\//.test(code)
    && !/\bdocument\./.test(code)
    && !/\bwindow\./.test(code)
    && !/\bhost\.[A-Za-z0-9_]+\s*=/.test(code));
  ok('A2 复用依赖图事实表与 W10 现有诊断，不复制第二份节点事实表',
    /from\s*'\.\/derived-dependency-graph\.mjs(?:\?v=[^']*)?'/.test(code)
    && code.includes('DEFAULT_DERIVED_DEPENDENCY_GRAPH')
    && /from\s*'\.\/w10-derived-status\.mjs(?:\?v=[^']*)?'/.test(code)
    && code.includes('inspectW10DerivedArtifacts')
    && !/w9-timing-batch[\s\S]{0,200}providerMode/.test(code));
  ok('A3 schema 与状态枚举稳定',
    DERIVED_DOMAIN_STATUS_SCHEMA === 'voxel.derived-domain-status/v1'
    && JSON.stringify(DERIVED_DOMAIN_STATUS_VALUES) === JSON.stringify(['current', 'stale', 'not-applicable', 'blocked']));
}

// ── B. 空宿主与汇总 ──────────────────────────────────────────────────────
console.log('B. 空宿主 / 只读契约');
{
  const res = deriveDerivedDomainStatuses({});
  const coverage = findDerivedDomainStatus(res, 'camera-coverage');
  const schedule = findDerivedDomainStatus(res, 'camera-schedule');
  const w10 = findDerivedDomainStatus(res, 'w10-bake');
  const actionTiming = findDerivedDomainStatus(res, 'action-timing');
  ok('B1 空宿主输出全部 10 域，各自有合法状态与 reason',
    res.ok === true && res.schema === DERIVED_DOMAIN_STATUS_SCHEMA
    && res.domains.length === 10
    && res.domains.every((d) => DERIVED_DOMAIN_STATUS_VALUES.includes(d.status) && typeof d.reason === 'string' && d.reason.length > 0),
    JSON.stringify(res.domains?.map((d) => [d.nodeId, d.status, d.reason])));
  ok('B2 coverage/schedule/W10 空宿主为 not-applicable 且语义明确',
    coverage.status === 'not-applicable' && coverage.reason === 'no-coverage-cameras'
    && coverage.freshness === 'live-consistency'
    && schedule.status === 'not-applicable' && schedule.reason === 'no-schedule-cameras'
    && w10.status === 'not-applicable' && w10.reason === 'no-w10-combat-state');
  ok('B3 作者/源/实时编译域明确 not-applicable，不伪装成过期快照',
    actionTiming.status === 'not-applicable'
    && actionTiming.reason === 'live-projection-no-persisted-snapshot'
    && res.summary.total === 10 && res.summary.notApplicable === 10
    && res.summary.current === 0 && res.summary.stale === 0 && res.summary.blocked === 0
    && res.summary.needsAttention === 0);

  const plain = baseHost();
  delete plain._w10Combat;
  const snapshotBefore = JSON.stringify(plain);
  deriveDerivedDomainStatuses(plain);
  ok('B4 只读：缺少 _w10Combat 时推导状态不会挂空状态，宿主 JSON 不变',
    !Object.prototype.hasOwnProperty.call(plain, '_w10Combat')
    && JSON.stringify(plain) === snapshotBefore);

  const invalid = deriveDerivedDomainStatuses(null);
  ok('B5 非法 host 返回 host-required 不抛异常', invalid.ok === false && invalid.code === 'host-required' && invalid.domains.length === 0);
}

// ── D. coverage 状态 ─────────────────────────────────────────────────────
console.log('D. coverage live-consistency 状态');
{
  const valid = baseHost({
    cameraTrack: {
      nodes: [
        { id: 'g1', type: 'group', group: 'A', subjects: 'A', convergeId: 'g1' },
        {
          id: 'c1', type: 'cut', copyOf: 'a1', convergeId: 'g1', time: 4, duration: 2,
          w9CoverageKey: 'cov:1',
          w9Coverage: { key: 'cov:1', actionId: 'a1', convergeId: 'g1', coverageKind: 'speaker-cut' },
        },
      ],
    },
  });
  const okRes = findDerivedDomainStatus(deriveDerivedDomainStatuses(valid), 'camera-coverage');
  ok('D1 结构一致的 coverage 输出 → current',
    okRes.status === 'current' && okRes.reason === 'coverage-live-consistency-ok'
    && okRes.counts.owned === 1 && okRes.counts.consistent === 1
    && okRes.issues.length === 0 && okRes.freshness === 'live-consistency',
    JSON.stringify(okRes));

  const missingAnchor = baseHost({
    cameraTrack: {
      nodes: [
        { id: 'g1', type: 'group', group: 'A', subjects: 'A', convergeId: 'g1' },
        {
          id: 'c2', type: 'cut', convergeId: 'g1', time: 4, duration: 2,
          w9CoverageKey: 'cov:2',
          w9Coverage: { key: 'cov:2', actionId: 'ghost-action', convergeId: 'g1' },
        },
      ],
    },
  });
  const staleRes = findDerivedDomainStatus(deriveDerivedDomainStatuses(missingAnchor), 'camera-coverage');
  ok('D2 锚点动作已不存在 → stale coverage-anchor-missing',
    staleRes.status === 'stale' && staleRes.reason === 'coverage-anchor-missing'
    && staleRes.counts.stale === 1 && staleRes.issues[0]?.code === 'coverage-anchor-missing',
    JSON.stringify(staleRes));

  const mismatch = baseHost({
    cameraTrack: {
      nodes: [
        { id: 'g1', type: 'group', group: 'A', subjects: 'A', convergeId: 'g1' },
        {
          id: 'c3', type: 'cut', copyOf: 'a1', convergeId: 'g1',
          w9CoverageKey: 'cov:3',
          w9Coverage: { key: 'cov:other', actionId: 'a1', convergeId: 'g1' },
        },
      ],
    },
  });
  const blockedRes = findDerivedDomainStatus(deriveDerivedDomainStatuses(mismatch), 'camera-coverage');
  ok('D3 key 与 payload 不一致 → blocked coverage-key-mismatch',
    blockedRes.status === 'blocked' && blockedRes.reason === 'coverage-key-mismatch'
    && blockedRes.counts.blocked === 1, JSON.stringify(blockedRes));

  const convergeMismatch = baseHost({
    cameraTrack: {
      nodes: [
        { id: 'g1', type: 'group', group: 'A', subjects: 'A', convergeId: 'g1' },
        {
          id: 'c4', type: 'cut', copyOf: 'a1', convergeId: 'g2',
          w9CoverageKey: 'cov:4',
          w9Coverage: { key: 'cov:4', actionId: 'a1', convergeId: 'g1' },
        },
      ],
    },
  });
  const convRes = findDerivedDomainStatus(deriveDerivedDomainStatuses(convergeMismatch), 'camera-coverage');
  ok('D4 相机 convergeId 与 payload 不一致 → stale coverage-converge-mismatch',
    convRes.status === 'stale' && convRes.reason === 'coverage-converge-mismatch'
    && convRes.issues[0]?.code === 'coverage-converge-mismatch', JSON.stringify(convRes));
}

// ── E. schedule 状态 ─────────────────────────────────────────────────────
console.log('E. schedule live-consistency 状态');
{
  const valid = baseHost({
    tracks: [{
      id: 'A',
      nodes: [
        { id: 'a1', type: 'thrust_step', time: 4, duration: 5 },
        { id: 'w1', type: 'walk', time: 2, duration: 1.75, walkConvergeId: 'g1', walkTargetCutId: 's1' },
      ],
    }],
    cameraTrack: {
      nodes: [
        { id: 'g1', type: 'group', group: 'A', subjects: 'A', convergeId: 'g1' },
        { id: 's1', type: 'cut', copyOf: 'a1', convergeId: 'g1', recipePlacementKey: 'recipe:1', recipeSourceKey: 'a1' },
      ],
    },
  });
  const okRes = findDerivedDomainStatus(deriveDerivedDomainStatuses(valid), 'camera-schedule');
  ok('E1 相机 + 走位结构一致 → current',
    okRes.status === 'current' && okRes.reason === 'schedule-live-consistency-ok'
    && okRes.counts.owned === 2 && okRes.counts.consistent === 2,
    JSON.stringify(okRes));

  const missingAnchor = baseHost({
    cameraTrack: {
      nodes: [
        { id: 'g1', type: 'group', group: 'A', subjects: 'A', convergeId: 'g1' },
        { id: 's2', type: 'cut', copyOf: 'ghost', convergeId: 'g1', recipePlacementKey: 'recipe:2' },
      ],
    },
  });
  const staleAnchor = findDerivedDomainStatus(deriveDerivedDomainStatuses(missingAnchor), 'camera-schedule');
  ok('E2 相机 copyOf 动作缺失 → stale schedule-anchor-missing',
    staleAnchor.status === 'stale' && staleAnchor.reason === 'schedule-anchor-missing', JSON.stringify(staleAnchor));

  const missingConverge = baseHost({
    cameraTrack: {
      nodes: [
        { id: 'g1', type: 'group', group: 'A', subjects: 'A', convergeId: 'g1' },
        { id: 's3', type: 'cut', copyOf: 'a1', convergeId: 'g404', recipePlacementKey: 'recipe:3' },
      ],
    },
  });
  const staleConv = findDerivedDomainStatus(deriveDerivedDomainStatuses(missingConverge), 'camera-schedule');
  ok('E3 相机 convergeId 无对应 group → stale schedule-converge-missing',
    staleConv.status === 'stale' && staleConv.reason === 'schedule-converge-missing', JSON.stringify(staleConv));

  const missingWalkTarget = baseHost({
    tracks: [{
      id: 'A',
      nodes: [
        { id: 'a1', type: 'thrust_step', time: 4, duration: 5 },
        { id: 'w2', type: 'walk', time: 2, duration: 1.75, walkConvergeId: 'g1', walkTargetCutId: 'cut404' },
      ],
    }],
  });
  const staleWalk = findDerivedDomainStatus(deriveDerivedDomainStatuses(missingWalkTarget), 'camera-schedule');
  ok('E4 走位指向不存在 cut → stale schedule-walk-target-missing',
    staleWalk.status === 'stale' && staleWalk.reason === 'schedule-walk-target-missing', JSON.stringify(staleWalk));

  const blockedWalk = baseHost({
    tracks: [{
      id: 'A',
      nodes: [
        { id: 'a1', type: 'thrust_step', time: 4, duration: 5 },
        { id: 'w3', type: 'walk', time: 2, duration: 1.75, walkTargetCutId: 's1' },
      ],
    }],
  });
  const blocked = findDerivedDomainStatus(deriveDerivedDomainStatuses(blockedWalk), 'camera-schedule');
  ok('E5 走位缺 walkConvergeId → blocked schedule-walk-converge-missing',
    blocked.status === 'blocked' && blocked.reason === 'schedule-walk-converge-missing', JSON.stringify(blocked));
}

// ── F. W10 状态（真实烘焙夹具） ──────────────────────────────────────────
console.log('F. W10 persisted-snapshot 状态');
{
  const { player: host } = createHeadlessCutPlayer();
  host.tailDuration = 20;
  host.addTrack('A', [-3, 0, 0]);
  host.addTrack('B', [0, 0, 0]);
  const pair = combatMutations.createCombatPairForHost(host, {
    attackTrackId: 'A', defenseTrackId: 'B', attackType: 'thrust_step', defenseType: 'parry_kick',
    attackTime: 4, contactAt: 7.2, attackDuration: 5, defenseDuration: 8,
  });
  host.tracks.find((track) => track.id === 'A').nodes.find((node) => node.id === pair.attackNodeId).convergeId = 'g1';
  const baked = combatMutations.bakeCombatEdgeForHost(host, { edgeId: pair.edgeId });
  const current = findDerivedDomainStatus(deriveDerivedDomainStatuses(host), 'w10-bake');
  ok('F1 刚烘焙完成 → current，counts 反映 edges/baked/current',
    baked?.ok === true && current.status === 'current' && current.reason === 'w10-bake-current'
    && current.counts.edges === 1 && current.counts.baked === 1 && current.counts.current === 1
    && current.freshness === 'persisted-snapshot-check',
    JSON.stringify({ baked: baked?.ok, current }));

  const attackNode = host.tracks.find((track) => track.id === 'A').nodes.find((node) => node.id === pair.attackNodeId);
  attackNode.duration += 1;
  const stale = findDerivedDomainStatus(deriveDerivedDomainStatuses(host), 'w10-bake');
  ok('F2 动作时长改变后烘焙指纹失配 → stale w10-bake-stale',
    stale.status === 'stale' && stale.reason === 'w10-bake-stale'
    && stale.counts.stale === 1 && stale.counts.current === 0
    && stale.issues.some((issue) => issue.code === 'w10-bake-stale'),
    JSON.stringify(stale));

  const edge = (host._w10Combat.edges || []).find((item) => item.id === pair.edgeId);
  edge.bake = { schema: 'broken-bake-schema' };
  const blocked = findDerivedDomainStatus(deriveDerivedDomainStatuses(host), 'w10-bake');
  ok('F3 烘焙结构非法 → blocked w10-bake-invalid',
    blocked.status === 'blocked' && blocked.reason === 'w10-bake-invalid'
    && blocked.counts.blocked === 1, JSON.stringify(blocked));
}

// ── G. 汇总与查询 ────────────────────────────────────────────────────────
console.log('G. 查询与汇总');
{
  const host = baseHost({
    cameraTrack: {
      nodes: [
        { id: 'g1', type: 'group', group: 'A', subjects: 'A', convergeId: 'g1' },
        {
          id: 'c1', type: 'cut', copyOf: 'a1', convergeId: 'g1',
          w9CoverageKey: 'cov:1',
          w9Coverage: { key: 'cov:1', actionId: 'ghost', convergeId: 'g1' },
        },
      ],
    },
  });
  const res = deriveDerivedDomainStatuses(host);
  ok('G1 summary 正确统计 current/stale/blocked/notApplicable 与 needsAttention',
    res.summary.stale === 1 && res.summary.blocked === 0
    && res.summary.needsAttention === res.summary.stale + res.summary.blocked
    && res.summary.current + res.summary.stale + res.summary.blocked + res.summary.notApplicable === res.summary.total,
    JSON.stringify(res.summary));
  ok('G2 findDerivedDomainStatus 按 nodeId 返回对应状态，未知 id 返回 null',
    findDerivedDomainStatus(res, 'camera-coverage')?.status === 'stale'
    && findDerivedDomainStatus(res, 'not-a-domain') === null);
}

console.log(`PASS P-w14-derived-domain-status: ${passed}/${failed}`);
console.log(JSON.stringify({ judgment: 'P-w14-derived-domain-status', passed, failed }));
process.exit(failed ? 1 : 0);