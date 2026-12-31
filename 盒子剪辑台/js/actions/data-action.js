/**
 * data-action.js — 数据动作工厂（BVH 动捕转换产物消费端）
 *
 * 是什么：把「帧表数据」包装成标准动作模块 { id, category, duration, isOneShot,
 * isFixed, getPoseSnapshot, update }，与手写动作在同一注册表（action-registry.js）
 * 里共存。动作文件仍然一文件一动作：转换器产出的帧表内嵌在动作文件里，
 * 通过本工厂获得采样与 update 实现，不重复手写插值逻辑。
 *
 * 双通道契约（与 79 个手写动作同一条红线）：
 *   getPoseSnapshot(progress) 与 update(ctx,dt) 共读同一份帧表、同一套插值
 *   ⇒ 两通道镜像同一套数值。
 *
 * 姿态口径（2026-11-09 实证全链路）：
 *   - 关节值支持两种形态：
 *       标量 number  = rotation.x（79 个手写动作的既有口径）
 *       向量 {x,y,z} = 三轴全量（动捕转换产物，BVH 数据动作口径）
 *   - 向量快照在取帧链路原样透传：frame-render.js `_jointsForApply`
 *     `非标量值原样透传` → applyPose → rotation.set(x,y,z)。经探针实证无损。
 *   - root 是位移向量 {x,y,z}；update 在首帧锁定基准高度后叠加 root.y
 *     （先例：attacking.js 的 attackBaseY）。
 *
 * 红线：
 *   - 帧表数值来自 BVH 动捕转换（工具/动捕转换/bvh2action.mjs），不手工微调
 *     单帧（破坏动捕一致性）；要改回 BVH 源重转。
 *   - 帧间线性插值（动捕帧距足够密，不加缓动——缓动会篡改动捕速度曲线）。
 *   - 动作结束由 onFinish 收尾（finishToIdle / 混合空间关闭由调用方按原契约传入）。
 *
 * R7 hitstop 契约（第46轮补齐，第83轮 L53 单源化的运行时对侧）：
 *   武器口 28 项的 hitAt 唯一真源在 node-registry（getActionMeta）。手写动作各模块
 *   自带 _hitRemap；数据动作此前没有对应物 ⇒ 判据 P-action-timing A7a「无 hitstop
 *   冻结窗」全红、A6 快占比门槛不可能达标（动捕匀速采样没有爆发点）。实现与手写版
 *   同一条公式：hitAt 后冻结 HS=0.10s，剩余时长线性压缩回 [hitAt,1]。
 *   放在 samplePose 入口 ⇒ update 与 getPoseSnapshot 双通道共用同一映射（L52 教训：
 *   不许两通道各写一份）。非武器口（walking/waving 等）注册表无 hitAt ⇒ 自然跳过。
 */

import { getActionMeta } from '../node-registry.js?v=202612292140';
// 第107轮：手部两态表（samplePose 补手指关节快照，三格取帧与实时通道同源同值）
import { handJointPose } from '../hand-pose.js?v=202612292140';
// W11 WP-02：窗口 W→表演源 u 的唯一时间映射内核（legacy/fill/hold-tail/loop）。
import { mapWindowToSource, compilePlaybackTimeMap } from '../playback-time-map.mjs?v=202612292140';
// WP09-E：懒编译的 clip/相位/hitstop 走纯规则层（不静态导入注册表，避免 action-registry 循环）。
import { resolvePlaybackCompileArgsFromSources } from '../playback-compile-rules.mjs?v=202612292140';
// W11 WP08-C4：legacy 冻结公式与手写动作共用，避免数据工厂再维护一份 HS 常量分支。
import { legacyHitRemap } from './legacy-hitstop.js?v=202612292140';
import { applyRootToGroup } from '../root-motion.mjs?v=202612292140';

/**
 * 注册表未声明 hitstopSeconds 时的历史兜底墙钟秒数（R7 统一口径）。
 * 显式 0 是有效语义（不顿帧），不能被 `|| 0.10` 吞掉。
 */
const DEFAULT_DATA_HITSTOP_SEC = 0.10;

/** 钳制到 0~1 */
function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

/** 向量/标量线性插值。帧表向量存为 [x,y,z] 数组（转换器口径），快照统一输出 {x,y,z} 对象（消费方口径）。 */
function lerpVal(a, b, t) {
  if (typeof a === 'number') return a + (b - a) * t;
  if (Array.isArray(a)) {
    return {
      x: a[0] + (b[0] - a[0]) * t,
      y: a[1] + (b[1] - a[1]) * t,
      z: a[2] + (b[2] - a[2]) * t,
    };
  }
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

/**
 * 创建数据动作模块
 * @param {object} opts
 *   id / category / duration / isOneShot / isFixed — 与手写动作同义
 *   ctxField  — ctx 状态字段前缀（如 'wave' ⇒ ctx.waveElapsed / ctx.waveDuration），
 *               由 characters.js 的 playSocial 类方法在启动时清零，update 只递增读取
 *   data      — { frames: [{ t, j: { 关节名: [x,y,z]|number }, root: [x,y,z] }] }
 *   onFinish  — (ctx) => void，进度走完后的收尾（finishToIdle / 关混合空间）
 *   handOpen  — 【第107轮 · 可选】手部两态（0=捏合拳形 默认 · 1=展开），不改帧表：
 *               number（双手同值）｜{ left?: number, right?: number }｜(progress) => 上述两者。
 *               实时通道写 ctx._handOpenCh；快照通道把同值展开成 15 个手指关节 {x,y,z}。
 *               握有道具的一侧由 characters._syncHandPose 强制 0（握持不展开）。
 */
export function createDataAction(opts) {
  const {
    id, category, duration = 2, isOneShot = false, isFixed = true,
    loop = false, ctxField, data, onFinish, handOpen,
  } = opts;
  if (!id || !ctxField || !data || !Array.isArray(data.frames) || data.frames.length < 2) {
    throw new Error(`[data-action] ${id || '?'}：缺少 id/ctxField/data 或帧表不足 2 帧`);
  }
  const frames = data.frames;

  /** 第107轮：把 handOpen 选项在进度 p 上求值 → {left?:0~1, right?:0~1} | null。 */
  function handOpenAt(p) {
    if (handOpen === undefined || handOpen === null) return null;
    const raw = (typeof handOpen === 'function') ? handOpen(p) : handOpen;
    if (typeof raw === 'number') return { left: clamp01(raw), right: clamp01(raw) };
    if (raw && typeof raw === 'object') {
      return {
        left: raw.left !== undefined && raw.left !== null ? clamp01(raw.left) : undefined,
        right: raw.right !== undefined && raw.right !== null ? clamp01(raw.right) : undefined,
      };
    }
    return null;
  }

  // R7 hitstop（第46轮）：hitAt 唯一真源 = 注册表。仅一次性武器口启用
  //   （loop 口没有"命中"概念；非武器口注册表无 hitAt ⇒ NaN ⇒ 直通）。
  const _meta = (() => { try { return getActionMeta(id) || null; } catch { return null; } })();
  const _hitAt = (isOneShot && !loop && _meta && Number.isFinite(Number(_meta.hitAt)))
    ? Number(_meta.hitAt) : NaN;
  const _hitstopSeconds = (_meta && Number.isFinite(Number(_meta.hitstopSeconds)))
    ? Number(_meta.hitstopSeconds)
    : DEFAULT_DATA_HITSTOP_SEC;
  function hitRemap(p) {
    if (!(_hitAt > 0) || !(_hitAt < 1)) return clamp01(p);
    return legacyHitRemap(p, {
      hitAt: Number.isFinite(_hitAt) ? _hitAt : 0.5,
      seconds: _hitstopSeconds,
      clipDuration: duration,
    });
  }

  /**
   * 帧表求值（唯一插值实现）。
   * @param {number} srcP 用于姿态/root 采样的源进度（legacy 下已过 hitRemap）
   * @param {number} handP 用于手部两态的进度（legacy 保持旧口径=重映射前原始 p；
   *   W11 map 通道与 srcP 相同，修 B-07 冻结期手部跳变）
   */
  function evalPose(srcP, handP) {
    const p = clamp01(srcP);
    // 定位所在段：frames 按 t 升序
    let i = 0;
    while (i < frames.length - 2 && p > frames[i + 1].t) i++;
    const a = frames[i];
    const b = frames[i + 1] !== undefined ? frames[i + 1] : a;
    const span = (b.t - a.t) || 1;
    const t = clamp01((p - a.t) / span);
    const out = {
      root: {
        x: a.root[0] + (b.root[0] - a.root[0]) * t,
        y: a.root[1] + (b.root[1] - a.root[1]) * t,
        z: a.root[2] + (b.root[2] - a.root[2]) * t,
      },
    };
    for (const k of Object.keys(a.j)) {
      const va = a.j[k];
      const vb = b.j[k] !== undefined ? b.j[k] : va;
      out[k] = lerpVal(va, vb, t);
    }
    // 第107轮：手部两态 → 快照补手指关节（applyPose 经 ALL_POSE_JOINT_MAP 落到 30 个手指 pivot）
    const ho = handOpenAt(clamp01(handP));
    if (ho) {
      if (ho.left !== undefined) Object.assign(out, handJointPose('left', ho.left));
      if (ho.right !== undefined) Object.assign(out, handJointPose('right', ho.right));
    }
    return out;
  }

  /**
   * W11：按「原始源进度 u」采样（不经过模块内 legacy hitRemap）。
   * 播放策略（fill/hold-tail/...）的冻结/定格由 playback-time-map 分段表达，
   * 调用方用 mapWindowToSource 得到 u 后调本函数。
   */
  function sampleSourcePose(u) {
    const x = clamp01(u || 0);
    return evalPose(x, x);
  }

  /** 采样指定进度的姿态（旧入口：入口即 R7 hitstop 重映射；手部沿用原始 progress） */
  function samplePose(progress) {
    const raw = clamp01(progress || 0);
    return evalPose(hitRemap(raw), raw);
  }

  // 生成器目前只把 getPoseSnapshot/update 解构到各动作模块；把源采样挂在
  // 旧采样函数上，可让 frame-render/registry 经模块命名空间拿到同一闭包，
  // 不必批量改写所有生成文件的 export 列表。
  samplePose.sourcePose = sampleSourcePose;

  /** 实时播放通道：与 samplePose 同表同插值（双通道镜像） */
  function update(ctx, dt) {
    const ef = ctxField + 'Elapsed';
    const df = ctxField + 'Duration';
    ctx[ef] += dt;
    // 时长（第46轮重写）：ctx 显式值优先，帧表时长兜底，total 读 ctx 侧。
    //   旧版「每帧强制把 ctx 时长写回帧表值」的历史理由（2026-11-09 waving 被 2s 默认值
    //   截断）已不成立——wave(id, duration) 已无默认参数，enterAction 的
    //   `opts.duration ?? getDuration(id)` 兜底就是模块 duration（=帧表时长），
    //   正常启动 ctx[df] 恒等于帧表值，强制同步是空转。
    //   而强制同步有两个真实代价：① 宏事件显式 duration 对数据动作失效（dur=2000 被无视）；
    //   ② enterAction(opts.duration) 覆盖死路（P-blend-transition B3a 实测「实际 1」的根因：
    //     测试用 0.1s 短 attacking，首帧被改回 1.0 ⇒ 永远"未播完" ⇒ at_end crossfade）。
    //   帧表 t 归一 0~1 ⇒ 数据动作天然支持任意时长播放（p=elapsed/ctx 时长），
    //   尊重 ctx 值不会破坏动捕一致性（只是时间轴缩放，姿态集合不变）。
    //   未初始化（ctx[df] 缺失/0）才写帧表值，防 launch 侧漏写。
    if (!(ctx[df] > 0)) ctx[df] = duration;
    const total = ctx[df];
    // 循环口（2026-11-19 第24轮 · 5030 按口落盘）：进度在 duration 内回卷、不收尾。
    // 为什么不能只写 isOneShot=false：本工厂原先是「播完就 onFinish」，isOneShot 只被
    //   action-runtime 读来做过渡查表，不改变播完行为 —— 循环口靠它不会真的循环。
    // 默认 loop=false ⇒ 未传该参数的动作（waving 等）走的仍是原路径，逐字不变。
    if (loop && total > 0) { while (ctx[ef] >= total) ctx[ef] -= total; }
    const elapsed = ctx[ef];

    // W11 WP-02：窗口 W→源 u。优先级：
    //   1) ctx.playbackTimeMap：宿主（cut-player 按 node.playback）编译好的 map；
    //   2) ctx.playbackPolicy：seek/测试直驱时在本模块按 clip/hitAt 懒编译（按 total+策略缓存）；
    //   3) 都没有：旧路径 p=elapsed/total → samplePose（内含 legacy hitRemap），逐位不变。
    let srcU = null;
    let handP = null;
    let finishW = total;
    let pbMap = ctx.playbackTimeMap || null;
    if (!pbMap && ctx.playbackPolicy && (_hitAt > 0 && _hitAt < 1) && total > 0) {
      const key = `${total}|${duration}|${_hitAt}|${_hitstopSeconds}|${JSON.stringify(ctx.playbackPolicy)}`;
      if (ctx._pbMapKey !== key) {
        ctx._pbMapKey = key;
        // WP09-E：参数解析走共享纯规则层；帧表局部时长作 clip 覆盖，_hitAt 仅一次性武器口有效。
        const compileCtx = resolvePlaybackCompileArgsFromSources(
          { key: id, meta: _meta, registryClip: null, windowDuration: total },
          { clipDurationOverride: duration, contactPhaseOverride: _hitAt },
        );
        ctx._pbMap = compileCtx.ok ? compilePlaybackTimeMap({
          clipDuration: compileCtx.clipDuration,
          windowDuration: total,
          contactPhase: compileCtx.contactPhase,
          policy: ctx.playbackPolicy,
          meta: compileCtx.meta || { hitstopSeconds: compileCtx.hitstopSeconds ?? _hitstopSeconds },
        }) : null;
      }
      pbMap = ctx._pbMap;
    }
    if (pbMap && pbMap.ok && Array.isArray(pbMap.segments) && pbMap.segments.length) {
      const w = Math.max(0, Math.min(elapsed, pbMap.endW || total));
      const mapped = mapWindowToSource(pbMap, w);
      srcU = mapped.u;
      handP = mapped.u; // B-07：手部与姿态使用同一个（冻结/定格）源进度
      if (Number.isFinite(pbMap.endW) && pbMap.endW > 0) finishW = pbMap.endW;
    }

    let s;
    if (srcU !== null) {
      s = sampleSourcePose(srcU);
    } else {
      const p = Math.min(elapsed / total, 1);
      handP = p;
      s = samplePose(p);
    }

    // root 位移（W11 WP-03 / B-02）：xyz 三轴从动作基座绝对叠加。
    // 旧实现只在「任一轴非零」时写 y，x/z 被丢弃，且 root 回零帧不写回，
    // 与三格取帧 characters.applyRootOffset 的三轴绝对写不一致。统一 root-motion。
    const bf = ctxField + 'BaseY';
    if (ctx[ef] <= dt || !ctx._actBasePos) {
      ctx[bf] = ctx.group.position.y;
      ctx._actBasePos = {
        x: ctx.group.position.x,
        y: ctx.group.position.y,
        z: ctx.group.position.z,
      };
      ctx._actPathAware = false;
      ctx._actAppliedRoot = null;
    }
    // 移动动作（一次性位移 / 循环走跑）：updateAll 先 _tickPath 推进 x/z，再进本 tick。
    // 若不先吸收上一帧 root 之外新增的路径步进，下面按 _actBasePos 绝对写回会把路径位移抵消。
    // 循环 locomotion 数据动作（如工坊帧表 walking/walking_female）的 root 是原地重心摆动，
    // 同样必须走这条 path-aware 分支，否则角色会被锁在起点、只摆腿不前进。
    // 第 48 轮修正：除路径桥接的 ctx.isMoving 外，runtime 直接进入循环 locomotion
    // （enterBaseAction 置 _locomotion.moving=true）也必须吸收上一帧位移；否则首帧后
    // 每次 applyRootToGroup 都用旧 _actBasePos 写回，角色被锁在起点原地踏步。
    const pathActive = !!(ctx.isMoving || (ctx._locomotion && ctx._locomotion.moving));
    if (!ctx._actPathAware && pathActive) ctx._actPathAware = true;
    if (ctx._actPathAware && ctx._actAppliedRoot) {
      ctx._actBasePos.x = ctx.group.position.x - ctx._actAppliedRoot.x;
      ctx._actBasePos.z = ctx.group.position.z - ctx._actAppliedRoot.z;
    }
    // WP26-A：表演 root 是角色局部空间（+Z 前方）；按当前朝向转世界轴，避免侧身滑步。
    // 朝向为 0 时与原 world 加法逐位一致；root 归零仍绝对写回基座。
    if (!ctx.group.rotation) ctx.group.rotation = { x: 0, y: 0, z: 0 };
    const _rootYaw = Number(ctx.group.rotation.y) || 0;
    applyRootToGroup(ctx.group, ctx._actBasePos, s.root, {
      space: 'local',
      yaw: Number(ctx.group.rotation.y),
    });
    const _rootRx = Number(s.root?.x) || 0;
    const _rootRz = Number(s.root?.z) || 0;
    ctx._actAppliedRoot = ctx._actPathAware
      ? { x: _rootRx * Math.cos(_rootYaw) + _rootRz * Math.sin(_rootYaw), z: -_rootRx * Math.sin(_rootYaw) + _rootRz * Math.cos(_rootYaw) }
      : null;
    ctx._actRootOffset = s.root
      ? { x: s.root.x, y: s.root.y, z: s.root.z }
      : { x: 0, y: 0, z: 0 };
    // 地面系统只对固定一次性表演动作让渡 y；walk/run/飞行等连续位移仍由各自 locomotion/桥接负责。
    ctx._actVerticalOwned = !!(isOneShot && isFixed && !loop);

    // 关节写入：标量 → rotation.x（既有口径）；向量 → 三轴全量（动捕口径）
    for (const k of Object.keys(s)) {
      if (k === 'root') continue;
      const pivot = ctx[k + 'Pivot'];
      if (!pivot) continue;
      const v = s[k];
      if (typeof v === 'number') pivot.rotation.x = v;
      else pivot.rotation.set(v.x || 0, v.y || 0, v.z || 0);
    }

    // 第107轮：手部两态 → 实时通道（tickAction 顶部清零，这里写多少算多少；末尾 _syncHandPose 应用）
    const ho = handOpenAt(handP);
    if (ho && ctx._handOpenCh) {
      if (ho.left !== undefined) ctx._handOpenCh.left = ho.left;
      if (ho.right !== undefined) ctx._handOpenCh.right = ho.right;
    }

    // W11 B-06：onFinish 单次闸。旧实现到点后每帧调用，finishToIdle/_resetPose 被重复执行
    //   （真实 thrust_step D=1.4 到 1.5s 累计 11 次）。loop 口不收尾；map 的 endW 可能早于
    //   窗口（hold-tail + tail=idle），其余模式 endW=total。
    if (!loop && elapsed >= finishW - 1e-6 && typeof onFinish === 'function' && !ctx._finishFired) {
      ctx._finishFired = true;
      onFinish(ctx);
    }
  }

  return {
    id,
    category,
    duration,
    isOneShot,
    isFixed,
    loop,
    getPoseSnapshot: samplePose,
    sampleSourcePose,
    update,
    // 数据动作标记（2026-11-09）：播放态的角色混合空间会把状态动作按「固定 elapsed」
    // 重跑一遍再按权重覆盖（characters.js 的 2D 社交混合分支），对帧表动作等于把姿态
    // 冻在中段。characters.js 依此标记让数据动作豁免该分支。
    isDataAction: true,
  };
}
