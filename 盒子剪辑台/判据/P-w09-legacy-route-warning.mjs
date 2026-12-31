/**
 * P-w09-legacy-route-warning.mjs — 旧四动作“策略不被运行时消费”诊断判据。
 *
 * 背景：用户既有裁决“旧四动作不重写（只增不改）”。因此不把
 * throw_light / throw_heavy / parry_kick / dodge_weapon 硬接进 W11 运行时，
 * 而在唯一编译上下文入口对“显式非 legacy playback + 非泛化旧路由”给出
 * `legacy-route-policy-not-consumed` warning，并确保 CLI / serve 的 timeline
 * describe 读面能看到，避免把 compiled 值误当浏览器生效状态。
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'cli.mjs');
const POLICY_FIXTURE = path.join(ROOT, 'docs', 'w11-evidence', 'fixtures', 'wp09e-w10-pair-policy.voxel.json');
const GENERIC_FIXTURE = path.join(ROOT, 'docs', 'w11-evidence', 'fixtures', 'wp09e-w10-pair-anchored.voxel.json');

const {
  resolvePlaybackCompileArgs,
  isLegacyPolicyUnconsumed,
  LEGACY_POLICY_UNCONSUMED_WARNING,
} = await import(pathToFileURL(path.join(ROOT, 'js', 'playback-compile-context.mjs')).href);
const { buildTimelineDescription } = await import(pathToFileURL(path.join(ROOT, 'js', 'timeline-describe.mjs')).href);

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

// ── 1. 纯判定：旧非泛化路由 + 显式非 legacy playback 才触发 ──
ok('1 warning 常量稳定', LEGACY_POLICY_UNCONSUMED_WARNING === 'legacy-route-policy-not-consumed');
ok('1 旧动作 + hold-tail 判定命中',
  isLegacyPolicyUnconsumed({ playback: { mode: 'hold-tail', rate: 1 } }, { genericDispatch: undefined }) === true);
ok('1 旧动作 + legacy 显式不命中',
  isLegacyPolicyUnconsumed({ playback: { mode: 'legacy' } }, { genericDispatch: undefined }) === false);
ok('1 旧动作 + 无 playback 不命中',
  isLegacyPolicyUnconsumed({}, { genericDispatch: undefined }) === false);
ok('1 泛化动作 + hold-tail 不命中',
  isLegacyPolicyUnconsumed({ playback: { mode: 'hold-tail' } }, { genericDispatch: true }) === false);
ok('1 无 meta 不命中', isLegacyPolicyUnconsumed({ playback: { mode: 'fill' } }, null) === false);

// ── 2. 编译上下文：旧动作读面显式带 warning，不改变 ok/clip/phase 事实 ──
const legacyPlain = resolvePlaybackCompileArgs({ type: 'throw_light', duration: 2 });
ok('2 无 playback 旧动作不带策略未消费 warning',
  !legacyPlain.warnings.includes(LEGACY_POLICY_UNCONSUMED_WARNING)
  && legacyPlain.warnings.includes('contact-phase-missing'));

const legacyNode = { id: 'n1', type: 'throw_light', duration: 2, playback: { mode: 'hold-tail', rate: 1 } };
const legacyBefore = JSON.stringify(legacyNode);
const legacyWithPolicy = resolvePlaybackCompileArgs(legacyNode);
ok('2 有 playback 旧动作带策略未消费 warning',
  legacyWithPolicy.warnings.includes(LEGACY_POLICY_UNCONSUMED_WARNING),
  JSON.stringify(legacyWithPolicy.warnings));
ok('2 仍保留既有退化锚点 warnings 与 ok:true',
  legacyWithPolicy.ok === true
  && legacyWithPolicy.clipSource === 'window'
  && legacyWithPolicy.phaseSource === 'missing'
  && legacyWithPolicy.warnings.includes('clip-duration-fallback-window')
  && legacyWithPolicy.warnings.includes('contact-phase-missing'));
ok('2 解析不修改节点对象', JSON.stringify(legacyNode) === legacyBefore);

const parry = resolvePlaybackCompileArgs({
  id: 'n2', type: 'parry_kick', duration: 2, playback: { mode: 'fill', rate: 1 },
});
ok('2 旧防守动作同样命中且 role=defense',
  parry.role === 'defense' && parry.warnings.includes(LEGACY_POLICY_UNCONSUMED_WARNING)
  && parry.phaseSource === 'missing');

const generic = resolvePlaybackCompileArgs({
  id: 'n3', type: 'thrust_step', duration: 5, playback: { mode: 'fill', rate: 1 },
});
ok('2 泛化攻击动作不命中且相位正常',
  !generic.warnings.includes(LEGACY_POLICY_UNCONSUMED_WARNING)
  && Math.abs(generic.contactPhase - 0.64) < 1e-9
  && generic.phaseSource === 'hitAt');

// ── 3. timeline describe 编译投影可见 warning，且 legacy 缺省仍不造 compiled ──
const host = {
  tracks: [{
    id: 'A',
    nodes: [
      { id: 'p1', time: 4, duration: 2, type: 'throw_light', playback: { mode: 'hold-tail', rate: 1 } },
      { id: 'p2', time: 7, duration: 2, type: 'parry_kick' },
      { id: 'g1', time: 9, duration: 5, type: 'thrust_step', playback: { mode: 'fill', rate: 1 } },
    ],
  }],
};
const hostBefore = JSON.stringify(host);
const desc = buildTimelineDescription(host);
const nodes = desc.tracks.flatMap((t) => t.nodes);
const p1 = nodes.find((n) => n.id === 'p1');
const p2 = nodes.find((n) => n.id === 'p2');
const g1 = nodes.find((n) => n.id === 'g1');
ok('3 有策略旧节点 compiled.warnings 透出 warning',
  p1.playback.compiled.available === true
  && p1.playback.compiled.warnings.includes(LEGACY_POLICY_UNCONSUMED_WARNING));
ok('3 无策略旧节点仍为 legacy 且无 compiled 噪声',
  p2.playback.mode === 'legacy' && !p2.playback.compiled);
ok('3 泛化节点 compiled 无 legacy warning',
  g1.playback.compiled.available === true
  && !g1.playback.compiled.warnings.includes(LEGACY_POLICY_UNCONSUMED_WARNING));
ok('3 describe 只读不修改 host', JSON.stringify(host) === hostBefore);

// ── 4. 真实 CLI：旧夹具两个动作都带 warning；锚点泛化夹具不带 ──
const cliPolicy = JSON.parse(execFileSync(process.execPath, [CLI, 'timeline', 'describe', POLICY_FIXTURE, '--json'], {
  cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
}));
const policyNodes = cliPolicy.tracks.flatMap((t) => t.nodes).filter((n) => ['throw_light', 'parry_kick'].includes(n.name));
ok('4 CLI 旧夹具检出两个旧动作', policyNodes.length === 2, JSON.stringify(policyNodes.map((n) => n.name)));
ok('4 CLI 两个旧动作 compiled 均带 warning',
  policyNodes.every((n) => n.playback?.compiled?.warnings?.includes(LEGACY_POLICY_UNCONSUMED_WARNING)),
  JSON.stringify(policyNodes.map((n) => n.playback?.compiled?.warnings)));

const cliGeneric = JSON.parse(execFileSync(process.execPath, [CLI, 'timeline', 'describe', GENERIC_FIXTURE, '--json'], {
  cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
}));
const genericNodes = cliGeneric.tracks.flatMap((t) => t.nodes);
ok('4 CLI 泛化锚点夹具无 legacy warning',
  genericNodes.length > 0
  && genericNodes.every((n) => !(n.playback?.compiled?.warnings || []).includes(LEGACY_POLICY_UNCONSUMED_WARNING)));

// ── 5. 真实 project serve timeline.describe 与 CLI 同源 ──
function serveDescribe() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, 'project', 'serve'], { cwd: ROOT });
    let buf = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('serve 超时')); }, 20000);
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id === 2) {
          clearTimeout(timer);
          child.kill();
          resolve(msg);
        }
        if (msg.id === 1 && msg.ok) {
          child.stdin.write(`${JSON.stringify({ id: 2, method: 'timeline.describe', params: {} })}\n`);
        }
      }
    });
    child.stderr.on('data', () => {});
    child.on('error', reject);
    child.stdin.write(`${JSON.stringify({ id: 1, method: 'project.open', params: { path: POLICY_FIXTURE } })}\n`);
  });
}
const served = await serveDescribe();
const servedNodes = (served.result?.tracks || []).flatMap((t) => t.nodes || [])
  .filter((n) => ['throw_light', 'parry_kick'].includes(n.name));
ok('5 serve timeline.describe 返回旧动作并透出 warning',
  served.ok === true
  && servedNodes.length === 2
  && servedNodes.every((n) => n.playback?.compiled?.warnings?.includes(LEGACY_POLICY_UNCONSUMED_WARNING)),
  JSON.stringify({ ok: served.ok, nodes: servedNodes.map((n) => n.name) }));

console.log(JSON.stringify({ judgment: 'P-w09-legacy-route-warning', passed, failed: 0 }));