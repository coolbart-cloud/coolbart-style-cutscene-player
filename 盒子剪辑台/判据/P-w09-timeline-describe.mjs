/**
 * P-w09-timeline-describe.mjs — WP09-B 只读时间线描述面判据。
 *
 * 覆盖工单 23 的 10 组要求：
 *  1 纯模块依赖边界；2 节点窗口字段；3 compiled 与内核一致；4 确定性排序；
 *  5 过滤；6 CLI 子进程 JSON；7 serve JSON-lines 与 CLI 一致；
 *  8 legacy 归一且只读不修改 host；9 timeline.stats 输出形状不回归；
 * 10 schema/计数自洽。
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'cli.mjs');
const FIXTURE = path.join(ROOT, 'docs', 'w10-evidence', 'fixtures', 'w10-browser-bake-save.voxel.json');

const { buildTimelineDescription, formatTimelineDescription, TIMELINE_DESCRIBE_SCHEMA } =
  await import(pathToFileURL(path.join(ROOT, 'js', 'timeline-describe.mjs')).href);
const { compilePlaybackTimeMap } =
  await import(pathToFileURL(path.join(ROOT, 'js', 'playback-time-map.mjs')).href);

let passed = 0;
function ok(name, cond, detail = '') {
  assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
}

function syntheticHost() {
  return {
    exchangeFps: 30,
    tracks: [
      {
        id: 'A',
        name: '主轨',
        nodes: [
          { id: 'a2', time: 6, duration: 1, action: 'block', playback: { mode: 'fill' } },
          {
            id: 'a1', time: 4, duration: 2, action: 'thrust_step', convergeId: 'g1',
            durationLock: true, timingLockedFields: ['duration'], playback: { mode: 'hold-tail', rate: 1 },
          },
          { id: 'bad', time: 9, duration: 1, playback: { mode: 'not-a-real-mode' } },
        ],
      },
      { id: 'B', nodes: [] },
    ],
    cameraTrack: { id: 'cam', nodes: [{ id: 'c1', time: 0, duration: 3 }] },
    subtitles: [{ id: 's1', time: 1, duration: 2, text: 'hello', speakerId: 'X' }],
  };
}

// ── 1. 纯模块依赖边界：只允许时间内核与编译上下文，无 fs/DOM/three ──
const source = fs.readFileSync(path.join(ROOT, 'js', 'timeline-describe.mjs'), 'utf8');
const importSpecs = [...source.matchAll(/import[\s\S]*?from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
ok('1 仅导入 playback-time-map / playback-compile-context / duration-contract', importSpecs.length === 3
  && importSpecs.some((s) => s.includes('playback-time-map'))
  && importSpecs.some((s) => s.includes('playback-compile-context'))
  && importSpecs.some((s) => s.includes('duration-contract')), importSpecs.join(' | '));
ok('1 无 three/fs 导入', !importSpecs.some((s) => s === 'three' || s === 'fs' || s === 'node:fs'));
ok('1 无 document/window 全局引用（注释除外）',
  !/\b(document|window)\s*[.\[]/.test(source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')));

// ── 2. 窗口字段与身份/锁 ──
const desc = buildTimelineDescription(syntheticHost());
ok('2 schema 正确', desc.schema === TIMELINE_DESCRIBE_SCHEMA);
const trackA = desc.tracks.find((t) => t.id === 'A');
ok('2 轨道 A 存在且 3 节点', trackA && trackA.nodeCount === 3);
const a1 = trackA.nodes.find((n) => n.id === 'a1');
ok('2 start/duration/end 正确', a1.start === 4 && a1.duration === 2 && a1.end === 6);
ok('2 名称/身份/锁', a1.name === 'thrust_step' && a1.convergeId === 'g1'
  && a1.durationLock === true && Array.isArray(a1.timingLockedFields)
  && a1.timingLockedFields[0] === 'duration');
ok('2 相机与字幕计数', desc.counts.cameraNodes === 1 && desc.counts.captions === 1);
ok('2 keyed 动作带时长合同角色与允许操作',
  a1.durationContract?.durationRole === 'keyed-performance-window'
  && a1.durationContract.keyed === true
  && a1.durationContract.allowedOperations.includes('timing.holdNodeTail'),
  JSON.stringify(a1.durationContract));
const c1 = desc.tracks.find((t) => t.kind === 'camera-track').nodes[0];
ok('2 相机节点 kind/end', c1.kind === 'camera' && c1.end === 3);
ok('2 相机节点带消费者合同', !!c1.durationContract?.durationRole);
ok('2 字幕字段', desc.captions[0].text === 'hello' && desc.captions[0].end === 3
  && desc.captions[0].speakerId === 'X');
ok('2 字幕带显示窗合同', desc.captions[0].durationContract?.durationRole === 'subtitle-display-window');

// ── 3. compiled 概要与内核一致（注入编译参数） ──
const descCompiled = buildTimelineDescription(syntheticHost(), {
  resolveCompileArgs: () => ({ clipDuration: 2, contactPhase: 0.5, meta: { hitstopSeconds: 0.1 } }),
});
const a2c = descCompiled.tracks.find((t) => t.id === 'A').nodes.find((n) => n.id === 'a2');
const expectedMap = compilePlaybackTimeMap({
  clipDuration: 2,
  contactPhase: 0.5,
  meta: { hitstopSeconds: 0.1 },
  windowDuration: 1,
  policy: { mode: 'fill' },
});
ok('3 compiled.contactWindow 与内核一致',
  a2c.playback.compiled && a2c.playback.compiled.contactWindow != null
  && Math.abs(a2c.playback.compiled.contactWindow - expectedMap.contactWindow) < 1e-9,
  JSON.stringify(a2c.playback.compiled));
ok('3 compiled.endW 一致',
  Math.abs(a2c.playback.compiled.endW - expectedMap.endW) < 1e-9);

// ── 4. 确定性：排序 + 两次 JSON 相同 ──
ok('4 节点按 start 排序（a1 在 a2 前）', trackA.nodes[0].id === 'a1' && trackA.nodes[1].id === 'a2');
const h2 = syntheticHost();
h2.tracks[0].nodes.reverse();
const d1 = JSON.stringify(buildTimelineDescription(syntheticHost()));
const d2 = JSON.stringify(buildTimelineDescription(h2));
ok('4 输入顺序不同输出一致', d1 === d2);

// ── 5. 过滤 ──
const onlyA = buildTimelineDescription(syntheticHost(), { trackId: 'A' });
ok('5 trackId 过滤', onlyA.tracks.every((t) => t.id === 'A') && onlyA.captions.length === 0);
const onlyCamera = buildTimelineDescription(syntheticHost(), { kind: 'camera' });
ok('5 kind=camera', onlyCamera.tracks.length === 1 && onlyCamera.tracks[0].kind === 'camera-track'
  && onlyCamera.captions.length === 0);
const onlyCaption = buildTimelineDescription(syntheticHost(), { kind: 'caption' });
ok('5 kind=caption', onlyCaption.tracks.length === 0 && onlyCaption.captions.length === 1);
const badKind = buildTimelineDescription(syntheticHost(), { kind: 'nope' });
ok('5 非法 kind 被忽略', badKind.tracks.length >= 2);

// ── 8. legacy 归一且不修改 host（提前做，供 6/7 概念一致） ──
const host = syntheticHost();
const beforeBad = JSON.stringify(host.tracks[0].nodes.find((n) => n.id === 'bad').playback);
const legacyA1 = buildTimelineDescription(host).tracks.find((t) => t.id === 'A').nodes
  .find((n) => n.id === 'a1');
ok('8 hold-tail 策略保留', legacyA1.playback.mode === 'hold-tail' && legacyA1.playback.rate === 1);
const badOut = buildTimelineDescription(host).tracks.find((t) => t.id === 'A').nodes
  .find((n) => n.id === 'bad');
ok('8 非法策略归一 legacy 且带 warning', badOut.playback.mode === 'legacy'
  && badOut.playback.warning === 'playback-fallback');
ok('8 原 host 未被修改（不删除/不清洗回写）',
  JSON.stringify(host.tracks[0].nodes.find((n) => n.id === 'bad').playback) === beforeBad);
ok('8 无 playback 节点为 legacy', c1.playback.mode === 'legacy');

// 人类输出不崩且含 id
const human = formatTimelineDescription(desc);
ok('8 format 含节点 id 与模式', human.includes('a1') && human.includes('playback=hold-tail'));

// ── 6. CLI 子进程 ──
function runCli(args) {
  return execFileSync(process.execPath, [CLI, ...args], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
}
const cliJson = JSON.parse(runCli(['timeline', 'describe', FIXTURE, '--json']));
ok('6 CLI ok/schema/command', cliJson.ok === true
  && cliJson.schema === 'voxel.cli-w09-timeline-describe/v1'
  && cliJson.descriptionSchema === TIMELINE_DESCRIBE_SCHEMA
  && cliJson.command === 'timeline.describe');
ok('6 CLI 至少 2 个动作节点且窗口字段完整',
  cliJson.counts.nodes >= 2
  && cliJson.tracks.flatMap((t) => t.nodes).every((n) => n.id && n.start != null && n.end != null));
ok('6 CLI 节点输出 WP19 时长合同与有效窗字段',
  cliJson.tracks.flatMap((t) => t.nodes).some((n) => n.durationContract?.durationRole)
  && cliJson.tracks.flatMap((t) => t.nodes).some((n) => 'effective' in n));
const cliCamera = JSON.parse(runCli(['timeline', 'describe', FIXTURE, '--kind', 'camera', '--json']));
ok('6 CLI --kind 过滤生效', cliCamera.tracks.every((t) => t.kind === 'camera-track'));
const cliHuman = runCli(['timeline', 'describe', FIXTURE]);
ok('6 CLI 人类输出含时间线标题', cliHuman.includes('时间线描述'));

// ── 9. timeline stats 形状不回归（不含逐节点 tracks） ──
const stats = JSON.parse(runCli(['timeline', 'stats', FIXTURE, '--json']));
ok('9 stats 仍为 project.inspect 形状', stats.ok === true && stats.command === 'timeline.stats'
  && stats.macro && typeof stats.macro.actions === 'number');
ok('9 stats 不被 describe 字段污染', !('tracks' in stats) && !('captions' in stats));

// ── 7. serve JSON-lines 与一次性 CLI 一致 ──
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
    child.stdin.write(`${JSON.stringify({ id: 1, method: 'project.open', params: { path: FIXTURE } })}\n`);
  });
}
const serveMsg = await serveDescribe();
ok('7 serve timeline.describe ok', serveMsg.ok === true && serveMsg.result?.command === 'timeline.describe');
const cliTracks = JSON.stringify(cliJson.tracks);
const serveTracks = JSON.stringify(serveMsg.result.tracks);
ok('7 serve 与 CLI tracks 深一致', cliTracks === serveTracks);
ok('7 serve counts 一致', JSON.stringify(cliJson.counts) === JSON.stringify(serveMsg.result.counts));

// 未打开工程时 describe 结构化失败（新会话直接调用）
function serveDescribeClosed() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, 'project', 'serve'], { cwd: ROOT });
    let buf = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('serve 超时')); }, 10000);
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id === 9) {
          clearTimeout(timer); child.kill();
          resolve(msg);
        }
      }
    });
    child.stderr.on('data', () => {});
    child.stdin.write(`${JSON.stringify({ id: 9, method: 'timeline.describe', params: {} })}\n`);
  });
}
const closedMsg = await serveDescribeClosed();
ok('7 未打开工程返回 NOT_OPEN/PROJECT_NOT_OPEN', closedMsg.ok === false
  && ['NOT_OPEN', 'PROJECT_NOT_OPEN'].includes(closedMsg.error?.code),
  closedMsg.error?.code);

// ── 10. 计数自洽 ──
for (const t of desc.tracks) {
  ok(`10 轨道 ${t.id} nodeCount 自洽`, t.nodeCount === t.nodes.length);
}
ok('10 counts 总和自洽', desc.counts.nodes === desc.tracks
  .filter((t) => t.kind === 'action-track').reduce((s, t) => s + t.nodeCount, 0));

console.log(`P-w09-timeline-describe: ${passed}/${passed} passed`);
