/**
 * P-w11-playback-consume.mjs — W11 WP-02 播放消费/单次收尾/seek 重建判据
 *
 * 运行：node 判据/P-w11-playback-consume.mjs
 * 用合成数据动作 + 假 group/pivot 驱动真实 createDataAction，不依赖 THREE/DOM。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createDataAction } from '../js/actions/data-action.js?v=202612292140';
import { compilePlaybackTimeMap, mapWindowToSource } from '../js/playback-time-map.mjs?v=202612292140';
import { selectSeekOneShotTargets } from '../js/actions/seek-restore.mjs?v=202612292140';
import { getActionMeta } from '../js/node-registry.js?v=202612292140';
import { withAssetVersion } from '../lib/asset-version-url.mjs?v=202612292140';

const __dir = dirname(fileURLToPath(import.meta.url));
let pass = 0;
const fails = [];
function ok(cond, name, extra) {
  if (cond) pass++;
  else fails.push(`${name}${extra !== undefined ? ` :: ${extra}` : ''}`);
}
function approx(a, b, eps = 1e-6) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
}

const C = 1.400033;
const PHI = 0.64;

function makeAction(onFinish) {
  return createDataAction({
    id: 'w11_synth_action',
    category: 'weapon_attack',
    duration: C,
    isOneShot: true,
    ctxField: 'w11',
    handOpen: (p) => p,
    onFinish,
    data: {
      frames: [
        { t: 0, root: [0, 0, 0], j: { armL: 0 } },
        { t: 0.5, root: [0, 0.05, 0.5], j: { armL: 0.5 } },
        { t: 1, root: [0, 0.1, 1], j: { armL: 1 } },
      ],
    },
  });
}

function makeCtx(D) {
  return {
    group: { position: { x: 0, y: 0, z: 0 } },
    armLPivot: { rotation: { x: 0, set(x) { this.x = x; } } },
    _handOpenCh: { left: 0, right: 0 },
    w11Duration: D,
  };
}

function evalAt(mod, ctx, w) {
  ctx.w11Elapsed = w;
  mod.update(ctx, 0);
  return ctx.armLPivot.rotation.x;
}

// ── 1. sampleSourcePose 原始源采样 ─────────────────────────────
{
  const mod = makeAction(() => {});
  ok(typeof mod.sampleSourcePose === 'function', 'C1 导出 sampleSourcePose');
  const s0 = mod.sampleSourcePose(0);
  const s1 = mod.sampleSourcePose(1);
  ok(approx(s0.armL, 0) && approx(s1.armL, 1), 'C2 源进度线性 0→1');
  ok(approx(s1.root.z, 1), 'C3 root z 源末帧=1');
}

// ── 2. 注入 legacy map：冻结窗内姿态停在 φ ──────────────────────
{
  const mod = makeAction(() => {});
  const D = 5;
  const map = compilePlaybackTimeMap({ clipDuration: C, windowDuration: D, contactPhase: PHI, policy: { mode: 'legacy' } });
  const ctx = makeCtx(D);
  ctx.playbackTimeMap = map;
  const atContact = evalAt(mod, ctx, map.contactWindow);
  const atFreezeMid = evalAt(mod, ctx, (map.freezeWindow.start + map.freezeWindow.end) / 2);
  ok(approx(atContact, PHI, 1e-3), `C4 legacy 命中姿态≈φ=${PHI}（实 ${atContact.toFixed(4)}）`);
  ok(approx(atFreezeMid, PHI, 1e-3), 'C5 legacy 冻结中段姿态保持 φ');
  const atEnd = evalAt(mod, ctx, D - 1e-4);
  ok(atEnd > 0.99, `C6 legacy 窗末姿态接近 1（实 ${atEnd.toFixed(4)}）`);
}

// ── 3. fill：D=5 固定 0.10s 冻结，命中不后移 ───────────────────
{
  const mod = makeAction(() => {});
  const D = 5;
  const map = compilePlaybackTimeMap({ clipDuration: C, windowDuration: D, contactPhase: PHI,
    policy: { mode: 'fill', hitstopSeconds: 0.10 } });
  const ctx = makeCtx(D);
  ctx.playbackTimeMap = map;
  ok(approx(map.freezeWindow.end - map.freezeWindow.start, 0.10, 1e-9), 'C7 fill 冻结墙钟 0.10s');
  ok(approx(evalAt(mod, ctx, 3.25), PHI, 1e-3), 'C8 fill t=3.25 冻结在 φ');
  ok(approx(evalAt(mod, ctx, 5 - 1e-4), 1, 1e-3), 'C9 fill 窗末到 1');
  // B-07：冻结期手部通道与姿态同源（handOpen=p→u=φ），不跳回窗口原始进度。
  evalAt(mod, ctx, 3.25);
  ok(approx(ctx._handOpenCh.left, PHI, 1e-3), `C10 冻结期 handOpen=φ（实 ${ctx._handOpenCh.left.toFixed(3)}）`);
}

// ── 4. hold-tail：表演结束后定格，onFinish 只在窗口末触发一次 ────
{
  let finishes = 0;
  const mod = makeAction(() => { finishes++; });
  const D = 5;
  const map = compilePlaybackTimeMap({ clipDuration: C, windowDuration: D, contactPhase: PHI,
    policy: { mode: 'hold-tail', hitstopSeconds: 0.10, tail: 'hold-last' } });
  const ctx = makeCtx(D);
  ctx.playbackTimeMap = map;
  const tailStart = map.tailStartW;
  const atTail1 = evalAt(mod, ctx, tailStart + 0.5);
  const atTail2 = evalAt(mod, ctx, 4.0);
  ok(approx(atTail1, 1, 1e-3) && approx(atTail2, 1, 1e-3), 'C11 余窗定格末帧');
  ok(finishes === 0, 'C12 定格期间不提前 onFinish');
  evalAt(mod, ctx, D);
  ok(finishes === 1, `C13 窗口末 onFinish 恰好 1 次（实 ${finishes}）`);
  for (let i = 0; i < 10; i++) evalAt(mod, ctx, D + i * 0.016);
  ok(finishes === 1, `C14 到点后重复 tick 不重入（B-06，实 ${finishes}）`);
}

// ── 5. 无 map 旧路径：onFinish 同样单次闸 ───────────────────────
{
  let finishes = 0;
  const mod = makeAction(() => { finishes++; });
  const D = 1.4;
  const ctx = makeCtx(D);
  evalAt(mod, ctx, D);
  for (let i = 0; i < 10; i++) evalAt(mod, ctx, D + i * 0.016);
  ok(finishes === 1, `C15 legacy 到点 onFinish 仅 1 次（B-06，实 ${finishes}）`);
}

// ── 6. 静态接线红线 ────────────────────────────────────────────
{
  const read = (p) => readFileSync(resolve(__dir, '..', p), 'utf8');
  const dataSrc = read('js/actions/data-action.js');
  ok(/mapWindowToSource/.test(dataSrc) && /sampleSourcePose/.test(dataSrc)
    && /_finishFired/.test(dataSrc), 'S1 data-action 接内核/源采样/单次闸');

  const rtSrc = read('js/actions/action-runtime.js');
  ok(/export function seekActionClock/.test(rtSrc) && /playbackTimeMap/.test(rtSrc)
    && /_finishFired = false/.test(rtSrc), 'S2 runtime 导出 seekActionClock 并挂策略字段');

  const charSrc = read('js/characters.js');
  ok(/seekOneShot\(/.test(charSrc) && /seekActionClock/.test(charSrc)
    && /playbackTimeMap: action\.playbackTimeMap/.test(read('js/cinematic.js')),
    'S3 characters/cinematic 透传 map 与 seekOneShot');

  const cineSrc = read('js/cinematic.js');
  ok(/_restoreOneShotElapsed/.test(cineSrc) && /selectSeekOneShotTargets/.test(cineSrc),
    'S4 cinematic.seek 后按窗口区间恢复一次性动作 elapsed（B-03/WP06）');

  const cpSrc = read('js/cut-player.js');
  const attachCalls = (cpSrc.match(/this\._attachPlaybackPolicies\(events\)/g) || []).length;
  ok(attachCalls === 2, `S5 play/seek 两入口都挂策略（实 ${attachCalls} 处）`);
  ok(/compilePlaybackTimeMap/.test(cpSrc) && /a\.nodeId/.test(cpSrc),
    'S6 cut-player 按 nodeId 编译 runtime map');
  // 宏文本零泄漏：macro-system 不允许出现 playbackTimeMap。
  const macroSrc = read('js/macro-system.js');
  ok(!/playbackTimeMap|playbackPolicy/.test(macroSrc), 'S7 宏解析/生成不感知 runtime map');
}

// ── 7. WP06 真实宏事件：generic=false 旧武器动作与结束 idle ─────
{
  const events = [
    { time: 1, action: { id: 'A', type: 'character_throw_light', animState: 'throwing', duration: 2 } },
    { time: 1, action: { id: 'C', type: 'character_parry_kick', animState: 'parry_kicking', duration: 2 } },
  ];

  const active = selectSeekOneShotTargets(events, 2);
  const a = active.active.find(x => x.charId === 'A');
  const c = active.active.find(x => x.charId === 'C');
  ok(a && approx(a.windowElapsed, 1), 'E4-1 generic=false 的 throwing 在 seek=2 恢复窗口进度 1s');
  ok(c && approx(c.windowElapsed, 1), 'E4-2 generic=false 的 parry_kicking 在 seek=2 恢复窗口进度 1s');
  ok(active.ended.length === 0, 'E4-3 窗口内不产生结束 idle 目标');

  const ended = selectSeekOneShotTargets(events, 3.5);
  ok(ended.active.length === 0, 'E4-4 seek=3.5 时无活动一次性窗口');
  const endedIds = ended.ended.map(x => x.charId).sort().join(',');
  ok(endedIds === 'A,C', `E4-5 已越过 [1,3) 的 A/C 进入结束回 idle 集合（实 ${endedIds}）`);

  const laterMove = [
    ...events,
    { time: 3, action: { id: 'A', type: 'character_walk', animState: 'walking', duration: 2, path: [] } },
  ];
  const moved = selectSeekOneShotTargets(laterMove, 3.5);
  ok(!moved.ended.some(x => x.charId === 'A'), 'E4-6 后续持续位移接管时不误停为旧动作 idle');

  const propEvents = [
    ...events,
    { time: 1.5, action: { id: 'C', type: 'prop_fly', duration: 0.55 } },
  ];
  const propSeek = selectSeekOneShotTargets(propEvents, 2);
  const propC = propSeek.active.find(x => x.charId === 'C');
  ok(propC && approx(propC.windowElapsed, 1), 'E4-7 同 id 道具飞行事件不抑制角色动作 seek 时钟');
}

// ── 8. WP08-D3 宿主默认 legacy 也必须挂统一时间 map ─────────────
{
  const { CutPlayer } = await import(withAssetVersion(new URL('../js/cut-player.js', import.meta.url).href));
  CutPlayer.prototype._init = function () {};

  const nodeId = 'wp08d3-skimmer';
  const makePlayer = (playback) => {
    const node = {
      id: nodeId,
      type: 'ground_skimmer',
      animState: 'ground_skimmer',
      characterId: 'A',
      time: 0,
      duration: 5,
    };
    if (playback !== undefined) node.playback = playback;
    const player = new CutPlayer({ clientWidth: 800, clientHeight: 600 });
    player.tracks = [{ id: 'A', characterId: 'A', nodes: [node] }];
    return { player, node };
  };
  const makeEvent = () => ({
    time: 0,
    action: {
      id: 'A',
      type: 'character_ground_skimmer',
      generic: true,
      animState: 'ground_skimmer',
      nodeId,
      duration: 5,
    },
  });

  const meta = getActionMeta('ground_skimmer');
  const expectedLegacy = compilePlaybackTimeMap({
    clipDuration: 2,
    windowDuration: 5,
    contactPhase: meta.hitAt,
    policy: null,
    meta,
  });

  const { player: defaultPlayer } = makePlayer(undefined);
  const defaultEvents = [makeEvent()];
  defaultPlayer._attachPlaybackPolicies(defaultEvents);
  const defaultAction = defaultEvents[0].action;
  const defaultMap = defaultAction.playbackTimeMap;

  ok(!!defaultMap && defaultMap.ok, 'D3-1 无 node.playback 的 generic 动作仍挂载 legacy map');
  ok(defaultAction.playbackPolicy === null, 'D3-2 缺省策略不伪造持久化 playback 对象');
  ok(defaultMap?.mode === 'legacy', `D3-3 缺省 map 模式为 legacy（实 ${defaultMap?.mode}）`);
  ok(approx(defaultMap?.clipDuration, 2), 'D3-4 clip 时长来自动作注册表');
  ok(approx(defaultMap?.contactWindow, 3.15), `D3-5 ground_skimmer 接触窗=3.15s（实 ${defaultMap?.contactWindow}）`);
  ok(approx(defaultMap?.freezeWindow?.end, 3.30, 1e-9),
    `D3-6 legacy 冻结按 C=2/H4=0.06 归一化缩放，end≈3.30（实 ${defaultMap?.freezeWindow?.end}）`);
  ok(!!defaultMap && approx(mapWindowToSource(defaultMap, defaultMap.contactWindow).u, meta.hitAt, 1e-9),
    'D3-7 接触窗反算源相位等于注册表 hitAt');
  ok(!!defaultMap && approx(defaultMap.freezeWindow.end, expectedLegacy.freezeWindow.end, 1e-12),
    'D3-8 宿主 map 与纯内核同参数编译结果一致');

  const explicitPolicy = { mode: 'fill', hitstopSeconds: 0.06 };
  const { player: fillPlayer } = makePlayer(explicitPolicy);
  const fillEvents = [makeEvent()];
  fillPlayer._attachPlaybackPolicies(fillEvents);
  const fillMap = fillEvents[0].action.playbackTimeMap;
  ok(fillEvents[0].action.playbackPolicy === explicitPolicy, 'D3-9 显式 node.playback 原样作为运行时策略透传');
  ok(fillMap?.mode === 'fill' && approx(fillMap.freezeWindow.end - fillMap.freezeWindow.start, 0.06, 1e-9),
    'D3-10 显式 fill 冻结为固定墙钟 0.06s');
}

const total = pass + fails.length;
if (fails.length) {
  console.error(`\nP-w11-playback-consume 失败 ${fails.length}/${total}：`);
  for (const f of fails) console.error('  ✗ ' + f);
  process.exit(1);
}
console.log(`\nALL PASS: ${pass}/${total}`);
