/**
 * P-w11-root-parity.mjs — W11 WP-03 root 位移三通道一致判据（B-02）
 *
 * 运行：node 判据/P-w11-root-parity.mjs
 * 覆盖：
 *  R1 root-motion 纯算术（世界轴 / 显式零回写 / D5 local-yaw 预留）；
 *  R2 实时 data-action 消费 map 时 x/y/z 三轴落位，且与 sampleSourcePose 同源；
 *  R3 root 曲线回零帧绝对写回基座（不停在上一帧）；
 *  R4 finishToIdle 释放动作基座；
 *  S  静态接线：characters / frame-render / action-registry / cut-player.html。
 *
 * 不导入 characters.js（依赖 three/DOM 绑定），其算术由 root-motion 单测 + 静态接线保证；
 * 真实角色与三格画面的浏览器数值由 WP-06 验收。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createDataAction } from '../js/actions/data-action.js?v=202612292140';
import { compilePlaybackTimeMap, mapWindowToSource } from '../js/playback-time-map.mjs?v=202612292140';
import {
  addRootOffset,
  applyRootToGroup,
  hasRootMotion,
  resolveRootWriteBase,
  resolveGroundedScriptedY,
  isFiniteRootNumber,
} from '../js/root-motion.mjs?v=202612292140';
import { finishToIdle } from '../js/actions/_context.js?v=202612292140';
import * as thrustStepModule from '../js/actions/thrust_step.js?v=202612292140';
import * as fallBackStiffModule from '../js/actions/fall_back_stiff.js?v=202612292140';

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

// root 曲线：0 → 中段偏移 → 末帧回到 0（验证回零写回）。
function makeAction() {
  return createDataAction({
    id: 'w11_root_synth',
    category: 'weapon_attack',
    duration: C,
    isOneShot: true,
    ctxField: 'w11r',
    handOpen: () => 0,
    data: {
      frames: [
        { t: 0, root: [0, 0, 0], j: { armL: 0 } },
        { t: 0.5, root: [0.4, 0.05, 0.5], j: { armL: 0.5 } },
        { t: 1, root: [0, 0, 0], j: { armL: 1 } },
      ],
    },
  });
}

function makeCtx(x = -3, y = 0, z = 0) {
  return {
    group: { position: { x, y, z, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; } } },
    armLPivot: { rotation: { x: 0, set(v) { this.x = v; } } },
    _handOpenCh: { left: 0, right: 0 },
    w11rDuration: 5,
  };
}

function tickAt(mod, ctx, w) {
  ctx.w11rElapsed = w;
  mod.update(ctx, 0);
}

// ── R1 纯算术 ──────────────────────────────────────────────────
{
  const p = addRootOffset({ x: -3, y: 0, z: 0 }, { x: 0.4, y: 0.05, z: 0.5 });
  ok(approx(p.x, -2.6) && approx(p.y, 0.05) && approx(p.z, 0.5), 'R1 世界轴 base+root 三轴相加');

  const z = addRootOffset({ x: 1, y: 2, z: 3 }, { x: 0, y: 0, z: 0 });
  ok(approx(z.x, 1) && approx(z.y, 2) && approx(z.z, 3), 'R2 显式零偏移返回基座');
  ok(hasRootMotion({ x: 0.1 }) && !hasRootMotion({ x: 0 }), 'R3 hasRootMotion 仅用于「有无运动」判断');

  // D5 预留：local 空间 + yaw=90° 时，局部 +x 旋到世界 -z（约定见 root-motion 注释）。
  const loc = addRootOffset({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 },
    { space: 'local', yaw: Math.PI / 2 });
  ok(approx(loc.x, 0, 1e-9) && approx(loc.z, -1, 1e-9), 'R4 local-yaw 旋转预留（默认仍 world）');

  const g = { position: { x: 0, y: 0, z: 0, set(a, b, c) { this.x = a; this.y = b; this.z = c; } } };
  ok(applyRootToGroup(g, { x: -3, y: 0, z: 0 }, { x: 1, y: 2, z: 3 }) === true, 'R5 applyRootToGroup 可写');
  ok(approx(g.position.x, -2) && approx(g.position.y, 2) && approx(g.position.z, 3), 'R6 group 三轴落位');
  ok(applyRootToGroup(g, { x: 0, y: 0, z: 0 }, null) === false, 'R7 无 root 字段时不抢占调用方位置');
}

// ── R2 实时播放：fill 冻结窗三轴 = 源 u 采样 ────────────────────
{
  const mod = makeAction();
  const map = compilePlaybackTimeMap({
    clipDuration: C, windowDuration: 5, contactPhase: PHI,
    policy: { mode: 'fill', hitstopSeconds: 0.10 },
  });
  const ctx = makeCtx(-3, 0, 0);
  ctx.playbackTimeMap = map;

  tickAt(mod, ctx, 0); // 首帧捕获基座
  ok(ctx._actBasePos && approx(ctx._actBasePos.x, -3) && approx(ctx._actBasePos.z, 0),
    'R8 首帧捕获三轴基座 _actBasePos');
  ok(approx(ctx.w11rBaseY, 0), 'R9 兼容旧 <field>BaseY 字段');

  const wFreeze = (map.freezeWindow.start + map.freezeWindow.end) / 2;
  tickAt(mod, ctx, wFreeze);
  const u = mapWindowToSource(map, wFreeze).u;
  const src = mod.sampleSourcePose(u);
  ok(approx(u, PHI, 1e-3), `R10 冻结窗源进度≈φ（实 ${u.toFixed(4)}）`);
  ok(approx(ctx.group.position.x, -3 + src.root.x, 1e-6)
    && approx(ctx.group.position.y, src.root.y, 1e-6)
    && approx(ctx.group.position.z, src.root.z, 1e-6),
    `R11 实时 xyz 与 sampleSourcePose 同源（实 ${ctx.group.position.x.toFixed(3)},`
      + `${ctx.group.position.y.toFixed(3)},${ctx.group.position.z.toFixed(3)}）`);
  // 冻结窗内再 tick 一帧（不同墙钟），位置不得漂移。
  tickAt(mod, ctx, wFreeze + 0.03);
  ok(approx(ctx.group.position.x, -3 + src.root.x, 1e-6)
    && approx(ctx.group.position.z, src.root.z, 1e-6), 'R12 冻结期间 root 不随墙钟继续推进');
}

// ── R3 回零帧绝对写回 ──────────────────────────────────────────
{
  const mod = makeAction();
  const ctx = makeCtx(-3, 16, 0);
  ctx.w11rDuration = C; // 旧路径 p=elapsed/total；本用例直接走到源片末帧
  // 直接走到源末帧（legacy 路径，elapsed=total）。
  tickAt(mod, ctx, 0);
  tickAt(mod, ctx, C);
  ok(approx(ctx.group.position.x, -3) && approx(ctx.group.position.y, 16)
    && approx(ctx.group.position.z, 0),
    `R13 root 末帧为 0 时绝对写回基座（实 ${ctx.group.position.x.toFixed(3)},`
      + `${ctx.group.position.y.toFixed(3)},${ctx.group.position.z.toFixed(3)}）`);
}

// ── R4 finishToIdle 释放基座 ────────────────────────────────────
{
  const fake = { state: 'attack', _actBasePos: { x: 1, y: 2, z: 3 }, _resetPose() { this._reset = true; } };
  finishToIdle(fake);
  ok(fake.state === 'idle' && fake._reset === true && fake._actBasePos === null,
    'R14 finishToIdle 复位并清空 _actBasePos');
}

// ── WP06 真实浏览器回归：seek 后三格二次叠加 / 地面吞 root.y / 源采样导出 ──
{
  const sourceSampler = typeof thrustStepModule.sampleSourcePose === 'function'
    ? thrustStepModule.sampleSourcePose
    : thrustStepModule.getPoseSnapshot && thrustStepModule.getPoseSnapshot.sourcePose;
  ok(typeof sourceSampler === 'function',
    'R15 生成的数据动作模块可按源进度采样（命名导出或 getPoseSnapshot.sourcePose）');
  if (typeof sourceSampler === 'function') {
    const root = sourceSampler(PHI).root;
    ok(Math.abs(root.z) > 0.005, `R16 thrust 源进度 ${PHI} 的 z root 非恒 0（实 ${root.z?.toFixed(4)}）`);
  } else {
    ok(false, 'R16 无源采样器，无法验证 thrust z root');
  }

  const fallSampler = typeof fallBackStiffModule.sampleSourcePose === 'function'
    ? fallBackStiffModule.sampleSourcePose
    : fallBackStiffModule.getPoseSnapshot?.sourcePose;
  let fallMaxZ = 0;
  if (typeof fallSampler === 'function') {
    for (let i = 0; i <= 20; i++) {
      const z = Number(fallSampler(i / 20)?.root?.z) || 0;
      fallMaxZ = Math.max(fallMaxZ, Math.abs(z));
    }
  }
  ok(typeof fallSampler === 'function' && fallMaxZ > 0.1,
    `R16b 旧代表动作 fall_back_stiff 的 z root 非恒 0（峰值 ${fallMaxZ.toFixed(4)}m）`);

  // WP06 浏览器实测：timeline.seek 已用 dt=0 执行过 data-action，group 当前位置已含 root；
  // frame-render 再调 applyRootOffset 时必须以动作基座为底，不能把“含 root 的当前位置”当新基线。
  const current = { x: -3.0034, y: 16.0024, z: -0.01195 };
  const actBase = { x: -3, y: 16, z: 0 };
  const baseForRender = resolveRootWriteBase({
    actBasePos: actBase,
    rootBase: current,
    rootGen: 3,
    seekGen: 3,
    currentPosition: current,
  });
  ok(approx(baseForRender.x, -3) && approx(baseForRender.y, 16) && approx(baseForRender.z, 0),
    'R17 三格 root 写入优先使用动作 _actBasePos，避免 seek 后二次叠加');

  const sameGenBase = resolveRootWriteBase({
    actBasePos: null,
    rootBase: { x: 1, y: 2, z: 3 },
    rootGen: 4,
    seekGen: 4,
    currentPosition: { x: 9, y: 9, z: 9 },
  });
  ok(approx(sameGenBase.x, 1) && approx(sameGenBase.y, 2) && approx(sameGenBase.z, 3),
    'R18 无动作基座时同 seek 世代沿用 characters._rootBase');

  // 地面系统仍拥有普通移动 y；固定一次性表演动作的小幅 root.y 不应被 refreshGround 无条件吞掉。
  ok(approx(resolveGroundedScriptedY({
    groundY: 16, baseY: 16, groundRefY: 16, rootY: -0.099, scriptedVertical: false,
  }), 16), 'R19 非脚本垂直动作继续由地面高度接管 y');
  ok(approx(resolveGroundedScriptedY({
    groundY: 16, baseY: 16, groundRefY: 16, rootY: -0.099, scriptedVertical: true,
  }), 15.901), 'R20 固定一次性表演动作保留 root.y 垂直偏移');
  ok(approx(resolveGroundedScriptedY({
    groundY: 17, baseY: 16, groundRefY: 16, rootY: 0.02, scriptedVertical: true,
  }), 17.02), 'R21 地表高度变化时保留进入基座相对地面的高差与脚本 root.y');
  ok(isFiniteRootNumber(16) && !isFiniteRootNumber(null)
    && !isFiniteRootNumber(undefined) && !isFiniteRootNumber(''),
    'R21b 地面基准解析不得把 null/空串经 Number(null) 当成 0');
  ok(approx(resolveGroundedScriptedY({
    groundY: 16, baseY: 16, groundRefY: null, rootY: 0.00238, scriptedVertical: true,
  }), 16.00238), 'R21c seek 首帧 groundRefY=null 时以当前地面为参照，不得叠加出 baseY+groundY');

  const mod = makeAction();
  const ctx = makeCtx(-3, 16, 0);
  ctx.w11rDuration = C;
  tickAt(mod, ctx, C * 0.5);
  ok(ctx._actRootOffset && approx(ctx._actRootOffset.y, 0.05)
    && ctx._actVerticalOwned === true,
    'R22 data-action 暴露本帧 root 与固定一次性垂直所有权标记');
}

// ── S 静态接线 ─────────────────────────────────────────────────
{
  const read = (p) => readFileSync(resolve(__dir, '..', p), 'utf8');

  const dm = read('js/actions/data-action.js');
  ok(/from '\.\.\/root-motion\.mjs(?:\?v=[^']*)?'/.test(dm) && /applyRootToGroup\(ctx\.group, ctx\._actBasePos, s\.root\)/.test(dm),
    'S1 data-action 经 root-motion 写三轴');
  ok(!/group\.position\.y = ctx\[bf\] \+ s\.root\.y/.test(dm),
    'S2 旧 y-only 写入已移除（B-02）');

  const ch = read('js/characters.js');
  ok(/from '\.\/root-motion\.mjs(?:\?v=[^']*)?'/.test(ch) && /addRootOffset\(this\._rootBase/.test(ch),
    'S3 characters.applyRootOffset 复用同一算术');

  const rr = read('js/actions/action-registry.js');
  ok(/export function getSourcePoseSnapshot/.test(rr) && /sampleSourcePose/.test(rr),
    'S4 registry 导出按源进度采样');

  const fr = read('js/frame-render.js');
  ok(/mapWindowToSource/.test(fr) && /a\.playbackMap/.test(fr)
    && /getSourcePoseSnapshotForModule\(mod, mapped\.u/.test(fr),
    'S5 三格取帧按 playbackMap→u→registry 源采样入口');
  ok(/getSourcePoseSnapshotForModule[\s\S]*getPoseSnapshot\.sourcePose/.test(rr),
    'S5b registry 兼容生成模块挂在 getPoseSnapshot.sourcePose 上的源采样闭包');

  const html = read('cut-player.html');
  ok(/getSourcePoseSnapshot as getActionSourcePoseSnapshot/.test(html)
    && /compilePlaybackTimeMap/.test(html),
    'S6 页面模块导入源采样与内核');
  ok(/function buildFrameActors[\s\S]*?playbackMap/.test(html)
    && /sampleSourcePose: \(u\) => getActionSourcePoseSnapshot/.test(html),
    'S7 buildFrameActors 为显式 node.playback 挂 map 与源采样闭包');
}

const total = pass + fails.length;
if (fails.length) {
  console.error(`\nP-w11-root-parity 失败 ${fails.length}/${total}：`);
  for (const f of fails) console.error('  ✗ ' + f);
  process.exit(1);
}
console.log(`\nALL PASS: ${pass}/${total}`);
