/**
 * frame-render.js — 按一张卡取三帧，画进三个 2D canvas
 *
 * 入参是卡，不是一个时刻（34 §2.2）。三个帧位时刻由本模块内部算，调用方不算。
 * 31 §3.2：首帧 = ts，中段 = ts + (te−ts)/2，尾帧 = ts + (te−ts)×0.999。
 *
 * 六条注释（34 §2.2，不写下来后人会「优化」掉）：
 *   1. 不用 player.camera —— 主循环 _animate 每帧覆盖它；无镜头事件的时段它是轨道视角（31 §4.0）。
 *   2. 机位渲染器创建时带 preserveDrawingBuffer: true —— 判据要读三格像素（31 §5 A 组）。
 *      不开则 drawImage 之后缓冲失效。仓内先例：画中画 rendererA / rendererB（cut-player.html:4491、:4494）。
 *      **不给主渲染器加这个参数** —— 那会让全部渲染路径付这个代价。
 *   3. render 与 drawImage 之间不许插 await —— 与上一条是两道并存的约束：前者是机制，这条是纪律。
 *      只有纪律时，判据在异步上下文里读像素仍会读到全黑，判据红而产品是对的。
 *   4. 格宽 46、格高运行时算（round(46 / player.camera.aspect)），不是正方形，也不是常数。
 *   5. camera.pos 与 camera.lookAt 是数组，必须 set(...) 与 new THREE.Vector3(...)。
 *      Vector3.copy() 不接受数组。
 *   6. 三次循环里 t 由 card.ts / card.te 算，不许由调用方从外部传三个时刻进来。
 */

import * as THREE from 'three';
import { mapWindowToSource } from './playback-time-map.mjs?v=202612292140';
import {
  resolveShotPose, applyRelationToPose, resolveLensFov, DEFAULT_FOV,
  resolveAnchorWorldPosition, anchorSlideProgress, anchorSlideEase,
  lerpAnchorWorldPoint, defaultAnchorForShot,
} from './cinematic-grammar.js?v=202612292140';
import { ALL_POSE_JOINT_MAP } from './skeleton-manifest.js?v=202612292140';
import { collectCombatOffsetsAtTime } from './combat-playback.mjs?v=202612292140';
import { getSourcePoseSnapshotForModule } from './actions/action-registry.js?v=202612292140';

// ── 帧像素缓存（ImageData，不缓存 canvas DOM 元素）────────────────
// 上次缓存 canvas 元素导致浏览器卡死：DOM 元素不能同时挂两个父节点，
// 和 SVG foreignObject / clear() 冲突。改为缓存 getImageData 的像素字节，
// 复用时新建 canvas + putImageData。
// 动态相机（自由镜头卡）不缓存：每次 seek 机位不同，缓存无意义。
const _frameCache = new Map();   // key -> { w, h, data: Uint8ClampedArray, times: number[] }
const _FRAME_CACHE_MAX = 240;    // LRU 上限（第124轮：30 远低于机位副本卡数（F1~F4 可达 56 卡×3 帧=168 槽），半数卡永久 miss（每卡 3 次 timeline.seek 重放+3 次 WebGL 渲染+角色 spawn/clear 循环），展开态卡顿的首要根因；240 槽内存约 10MB 级，换卡点击后全量命中）

// ── 单例渲染器 ──────────────────────────────────────────────────────
let _renderer = null;

export function ensureShotRenderer(size) {
  if (_renderer && size) _renderer.setSize(size.w || 46, size.h || 32, false);
  if (_renderer) return _renderer;
  try {
    _renderer = new THREE.WebGLRenderer({
      preserveDrawingBuffer: true,   // ★ 条 2：判据读像素。不给主渲染器加
      antialias: true,
      alpha: false,
    });
    // 【2026-11-06】离屏 renderer 设天景清屏色：场景/角色未就绪时不再拍纯黑帧。
    //   WebGL 默认清屏色是 (0,0,0,1) 纯黑，小格 46×32 看不出来，放大全屏就是黑屏。
    //   用与主画面一致的天蓝暮色，空场景至少能看到天空/地面轮廓。
    _renderer.setClearColor(0x87ceeb, 1);
  } catch (e) {
    // 31 §7「渲染器创建失败（上下文超限）⇒ 三格灰底 + 无画面，卡片仍可拖动、仍可部署」。
    // 失败是降级不是异常：返回 null，调用方跳过取帧、卡照常渲染。
    // 原实现让构造异常冒出去——展开按钮的处理函数**先于** renderFlowGraph 调用本函数，
    // 于是整张汇流图一个节点都不建（第42轮·批8 D1 实测 nodes=0）：画面缺一块，功能全丢。
    _renderer = null;
    console.error('[frame-render] 机位渲染器创建失败，汇流图降级为无画面：', e && e.message ? e.message : e);
    return null;
  }
  if (size) _renderer.setSize(size.w || 46, size.h || 32, false);
  return _renderer;
}

export function disposeShotRenderer() {
  if (_renderer) { _renderer.dispose(); _renderer = null; }
}

/**
 * 判据探针（34 §4 批 7 验收第 4 条「renderer.info.memory 归零」的可观测出口）。
 * 释放后返回 null —— disposeShotRenderer 把模块变量置空，外部无从读 info；
 * 本函数只读，不建渲染器、不改状态。验收脚本用动态 import 拿同一模块实例调用。
 */
export function shotRendererInfo() {
  if (!_renderer) return null;
  const mem = (_renderer.info && _renderer.info.memory) ? _renderer.info.memory : {};
  return {
    geometries: mem.geometries || 0,
    textures: mem.textures || 0,
    programs: (_renderer.info && _renderer.info.programs) ? _renderer.info.programs.length : 0,
  };
}

// ── 姿态口径适配 ────────────────────────────────────────────────────

/**
 * 动作快照的关节是**标量 = rotation.x**（`js/actions/*.js` 的 getPoseSnapshot 统一口径，
 * 见 `nodding.js` 的 KEYFRAMES 注释「各关节均为 rotation.x」）；`root` 是向量。
 * 而 `VoxelCharacter.applyPose` → `_applyPoseJoints` 收的是向量关节 `{x,y,z}`，
 * 内部写 `rotation.set(j.x || 0, j.y || 0, j.z || 0)`。
 *
 * 不转换的后果（第42轮·批7 实测）：`j.x` 全为 undefined ⇒ 每个关节被写成 (0,0,0)
 * ⇒ 角色定格在全零姿态，三帧逐像素相同（hash 三格全等）。这是取帧链路唯一的格式断点。
 * 本函数只做形状转换，不改数值语义；非标量值原样透传（已向量化的快照不被二次包装）。
 */
function _jointsForApply(raw) {
  // 零基准：先铺满 ALL_POSE_JOINT_MAP 的全零向量，再叠加快照。
  // 为什么必须铺满而不是只放快照里那几个关节：applyPose → _applyPoseJoints 只写「快照里出现过的」关节，
  // 其余关节保持 RAF 动画当时的残留值。于是「同一张卡、同一组三帧时刻」两次取帧像素不同
  // （第42轮·批7 实测：nz 1275 与 1263 两套结果），三帧里混进了当前时钟的呼吸/摆动残留，
  // 画面也就不再代表「该时刻的姿态」。关节清单取骨架清单单一权威，不在这里抄一份。
  //
  // 2026-11-12：清单由 POSE_JOINT_MAP（18）扩到 ALL_POSE_JOINT_MAP（76）。
  //   原因：applyPose 已补上 47 细分关节的写入通道（v4 骨架对齐），若零基准还停在 18，
  //   细分关节就会跨帧残留 —— 和当初那 1275/1263 是同一个病，只是换到了手指上。
  //   代价：每帧多 58 个全零小对象（76 vs 18），可忽略；键集变大不影响任何调用方。
  const out = {};
  for (const k of Object.keys(ALL_POSE_JOINT_MAP)) out[k] = { x: 0, y: 0, z: 0 };
  if (!raw || typeof raw !== 'object') return out;
  for (const k of Object.keys(raw)) {
    const v = raw[k];
    out[k] = (typeof v === 'number') ? { x: v } : v;
  }
  return out;
}

// ── 三帧渲染 ────────────────────────────────────────────────────────

/**
 * 按一张卡取三帧，画进三个 2D canvas。
 * card   = { kind:'action'|'copy', nodeId, copyOf, lane, shotType, subject, ts, te }
 * camera = { pos:[x,y,z], lookAt:[x,y,z], fov }
 * actors = 合并集合 M 里的角色：[{ module, character, start, duration }]
 * size   = { w: 46, h: gridH }
 * 返回 { ok, frames:[canvas,canvas,canvas], gridH } 或 { ok:false, reason }
 */
export function renderCardFrames({ player, card, camera, actors, size, cache: useCache }) {
  if (!player || !card || !camera || !size) return { ok: false, reason: 'missing-args' };
  if (!Number.isFinite(card.ts) || !Number.isFinite(card.te)) return { ok: false, reason: 'bad-interval' };
  const w = size.w || 46;
  const h = size.h || 32;

  // 角色隔离：编辑态下 characterMgr 本无角色，timeline.seek 会 spawn 角色到 scene。
  // 渲染完若不 clear，scene 残留播放态角色 ⇒ 主视口人物越积越多。
  // 【修正】CharacterManager.characters 是 Map（characters.js:2377），不是 list 数组。
  //   原代码查 .list 永远 undefined ⇒ _startChars 恒为 0 ⇒ 每次都 clear（歪打正着）。
  //   改为读 Map.size：若有人后续加了 list 属性也不会误判；测试 mock 给 { size: n } 也能跑。
  const _startChars = (player.characterMgr && player.characterMgr.characters && typeof player.characterMgr.characters.size === 'number')
    ? player.characterMgr.characters.size : 0;

  // ── 缓存 key 计算 ──────────────────────────────────────────────
  // 仅当调用方显式传 cache:true 时启用缓存（renderFlowGraph 路径）。
  // 直接调用（判据/外部）不传 cache ⇒ 每次现算，保证 applyPose 等副作用可见。
  // 动态相机（自由镜头卡）每次 seek 机位不同，不缓存。
  const _isDynCam = !!(camera && camera.dynamic && typeof camera.read === 'function');
  let _cacheKey = null;
  if (useCache && !_isDynCam && camera && Array.isArray(camera.pos) && Array.isArray(camera.lookAt)) {
    _cacheKey = JSON.stringify({
      n: card.nodeId ?? '',
      ts: Number(card.ts).toFixed(3),
      te: Number(card.te).toFixed(3),
      st: card.shotType || '',
      an: card.anchor || '',
      su: card.subject || '',
      ln: card.lane ?? 0,
      px: Number(camera.pos[0]).toFixed(2),
      py: Number(camera.pos[1]).toFixed(2),
      pz: Number(camera.pos[2]).toFixed(2),
      lx: Number(camera.lookAt[0]).toFixed(2),
      ly: Number(camera.lookAt[1]).toFixed(2),
      lz: Number(camera.lookAt[2]).toFixed(2),
      fov: camera.fov || DEFAULT_FOV,
      w, h,
    });
  }

  // ── 缓存命中路径 ──────────────────────────────────────────────
  // 命中时跳过 renderer 创建、seek、applyPose、WebGL render、drawImage。
  // 复用时新建 canvas + putImageData，不缓存 canvas DOM 元素本身。
  // 角色隔离收尾仍需走：_startChars 是进入函数时的角色数，命中时未 spawn 新角色，
  // 若 _startChars === 0 则 clear() 是空操作，安全。
  if (_cacheKey && _frameCache.has(_cacheKey)) {
    const hit = _frameCache.get(_cacheKey);
    // LRU：命中后移到 Map 末尾（delete + set）
    _frameCache.delete(_cacheKey);
    _frameCache.set(_cacheKey, hit);

    const frames = [];
    for (let i = 0; i < hit.times.length; i++) {
      const c = document.createElement('canvas');
      c.width = hit.w;
      c.height = hit.h;
      const cctx = c.getContext('2d');
      // putImageData 需要 Uint8ClampedArray 的副本，防止外部修改缓存原始字节
      cctx.putImageData(
        new ImageData(new Uint8ClampedArray(hit.framesData[i]), hit.w, hit.h),
        0, 0,
      );
      frames.push(c);
    }

    if (_startChars === 0 && player.characterMgr && typeof player.characterMgr.clear === 'function') {
      player.characterMgr.clear();
    }

    return { ok: true, frames, gridH: hit.h, fromCache: true };
  }

  const renderer = ensureShotRenderer({ w, h });
  // 31 §7：取不到渲染器 ⇒ 无画面（三格灰底）。卡照常渲染、照常可拖。
  if (!renderer || !renderer.domElement) return { ok: false, reason: 'no-renderer', frames: null };
  // camera 有两种形态（【L18】）：
  //   静态 { pos, lookAt, fov }     —— 副本卡／动作卡：相机由节点自己的三值算出，三帧共用一套
  //   动态 { dynamic:true, read() } —— 自由镜头卡（31 §316）：主相机在 seek 之后现读，fov 也随 t 变
  // 动态的意义：主相机是**被时间驱动**的（camera_cut/hardCut 在 seek 时才把它摆到位），
  //   一次读死会把「seek 之前那一刻」的相机用到三帧上，三帧就拍的是同一台错相机。
  const _dyn = !!(camera.dynamic && typeof camera.read === 'function');
  if (!_dyn && (!camera.pos || !camera.lookAt)) return { ok: false, reason: 'bad-camera' };
  const shotCam = new THREE.PerspectiveCamera((_dyn ? DEFAULT_FOV : camera.fov) || DEFAULT_FOV, w / h, 0.1, 500);
  if (!_dyn) {
    shotCam.position.set(camera.pos[0], camera.pos[1], camera.pos[2]);
    shotCam.lookAt(new THREE.Vector3(camera.lookAt[0], camera.lookAt[1], camera.lookAt[2]));  // ★ 条 5
    shotCam.fov = camera.fov || DEFAULT_FOV;
  }
  shotCam.aspect = w / h;
  shotCam.updateProjectionMatrix();

  const frames = [];
  const ts = card.ts;
  const te = card.te;
  const dur = te - ts;
  const times = [ts, ts + dur / 2, ts + dur * 0.999];  // ★ 条 6：内部算，外部不传

  for (const t of times) {
    // 1 定位场景 + 2 算进度 + 3 校正姿态
    if (player.timeline && typeof player.timeline.seek === 'function') {
      player.timeline.seek(t);
    }
    // 离线取帧不走 rAF 队列消费：把动画搭建队列剩余块一次性落地，保证 seek 落点结构完整。
    if (player.world && typeof player.world.flushStructureAnimated === 'function') {
      player.world.flushStructureAnimated();
    }

    if (Array.isArray(actors)) {
      // P4：root 偏移的基线 = 「本次 seek 落定后的位置」。seek 每次都会重写位置并推进世代号，
      //   三格同一张卡要取三个时刻 ⇒ 必须按世代采基线，否则三次调用在同一基线上叠三次。
      const _seekGen = (player.timeline && typeof player.timeline._seekGen === 'number')
        ? player.timeline._seekGen : -1;
      for (const a of actors) {
        const mod = a.module; if (a.trackId && player.characterMgr && typeof player.characterMgr.get === 'function') { const __nc = player.characterMgr.get(a.trackId); if (__nc) a.character = __nc; }   // 第111轮：Timeline.seek 会重 spawn 同 id 角色，旧引用是已脱离 Map 的孤儿组；按轨现查保证姿态打在活角色上
        if (mod && (typeof mod.getPoseSnapshot === 'function' || typeof mod.sampleSourcePose === 'function')) {
          const dur2 = (Number.isFinite(a.duration) && a.duration > 0) ? a.duration : 1;
          if (a.character && typeof a.character.applyPose === 'function') {
            let _snap = null;
            // W11 WP-03：节点显式播放策略（fill/hold-tail/...）时，三格取帧必须先把
            // 窗口时间经 time-map 换成源进度 u，再调 sampleSourcePose；旧路径直接把
            // 窗口归一化 p 喂给 legacy hitRemap，冻结/余窗与实时播放不一致（B-01/B-07）。
            if (a.playbackMap && a.playbackMap.ok && Array.isArray(a.playbackMap.segments)) {
              const endW = Number.isFinite(a.playbackMap.endW) ? a.playbackMap.endW : dur2;
              const w = Math.min(endW, Math.max(0, t - a.start));
              const mapped = mapWindowToSource(a.playbackMap, w);
              _snap = getSourcePoseSnapshotForModule(mod, mapped.u, a.variant);
            } else {
              const p = Math.min(0.999, Math.max(0, (t - a.start) / dur2));
              _snap = mod.getPoseSnapshot(p);
            }
            a.character.applyPose(_jointsForApply(_snap));
            // applyPose 只写关节 rotation（_applyPoseJoints 按关节名遍历），快照里的 root
            //   不是关节名，「跳跃 rootY=2.5」在这里会被静默丢掉 ⇒ 缩略图里人在原地。
            //   补一步位置：applyRootOffset 以 seek 落点为基线，幂等（见 characters.js）。
            if (_snap && _snap.root && typeof a.character.applyRootOffset === 'function') {
              a.character.applyRootOffset(_snap.root, _seekGen);
            }
          }
        }
      }

      // W10：离线三格取帧与实时播放使用同一接触包络。seek + applyRootOffset 已把
      // group 放到该帧动作 root 基线，这里只追加水平补偿，不修改节点数据。
      if (player._w10Combat && player.characterMgr && typeof player.characterMgr.get === 'function') {
        // WP21-W10-2：离线取帧与实时播放共用同一实时位置 resolver（读取 seek 后角色 base 位置）。
        const w10PositionResolver = (trackId) => {
          const ch = player.characterMgr.get(trackId);
          const p = ch?.group?.position;
          return p ? { x: p.x, y: p.y, z: p.z } : null;
        };
        const w10Offsets = collectCombatOffsetsAtTime(player, t, { positionResolver: w10PositionResolver });
        for (const [trackId, offset] of w10Offsets) {
          const combatCharacter = player.characterMgr.get(trackId);
          const combatPosition = combatCharacter?.group?.position;
          if (!combatPosition) continue;
          combatPosition.x += Number(offset.x) || 0;
          combatPosition.z += Number(offset.z) || 0;
        }
      }
    }

    // 3.5 动态相机：必须在 seek 之后读（主相机在该时刻的位姿由执行层重写）
    if (_dyn) {
      const cp = camera.read();
      if (cp && cp.pos && cp.lookAt) {
        shotCam.position.set(cp.pos[0], cp.pos[1], cp.pos[2]);
        shotCam.lookAt(new THREE.Vector3(cp.lookAt[0], cp.lookAt[1], cp.lookAt[2]));
        const f = cp.fov || DEFAULT_FOV;
        if (Math.abs(shotCam.fov - f) > 1e-6) { shotCam.fov = f; shotCam.updateProjectionMatrix(); }
      }
    } else if (card.anchor && player.characterMgr && typeof player.characterMgr.get === 'function') {
      // 【第62轮】静态机位也在 seek 之后现算锚点 lookAt（第48轮已知限制解除）。
      //   根因：静态相机在循环外一次算死（cameraOfAction/cameraOfCopy 用编辑态 track 位置），
      //   锚点世界坐标必须 live 关节 seek 到 t 才能解析；循环外拿不到已 seek 关节态 ⇒
      //   锚点没生效 ⇒ 相机瞄身体中心 ⇒ 框太宽把旁边角色拍进来（缩略图里角色变多）。
      //   修法：每次 seek 之后用 resolveAnchorWorldPosition 把该卡 anchor 解析成世界坐标，
      //   作为 lookAt。pos 保持既有（az+distance 已把机位摆在主体前方，复用不重写）；
      //   只把注视点从身体中心抬到锚点（特写=头 ⇒ 头部居中、肩膀外不再带第三人）。
      //   红线：不重写 resolveShotPose/computeAxis，只复用 resolveAnchorWorldPosition；不藏角色。
      const cid = (card.subject && card.subject !== 'center') ? card.subject : null;
      const char = cid ? player.characterMgr.get(cid) : null;
      if (char) {
        let aw = null;
        // 第104轮 W3：卡内三帧按各自时刻在 anchor→anchorEnd 间滑动，与播放/seek 同进度口径。
        if (card.anchorEnd) {
          const startKey = card.anchor || defaultAnchorForShot(card.shotType || 'MEDIUM');
          const startTime = card.time != null ? card.time : ts;
          const slideDur = (Number(card.duration) > 0) ? Number(card.duration) : dur;
          const s = anchorSlideProgress(startTime, slideDur, t);
          const p0 = startKey ? resolveAnchorWorldPosition(char, startKey) : null;
          const p1 = resolveAnchorWorldPosition(char, card.anchorEnd);
          const lp = lerpAnchorWorldPoint(p0, p1, anchorSlideEase(s, card.easing));
          if (lp) aw = { x: lp[0], y: lp[1], z: lp[2] };
        }
        // 无终点 / 端点解析失败：回落既有单锚点路径（零回归）。
        if (!aw && card.anchor) aw = resolveAnchorWorldPosition(char, card.anchor);
        if (aw) shotCam.lookAt(new THREE.Vector3(aw.x, aw.y, aw.z));
      }
    }

    // 4 渲染并取像素（★ 条 1：不用 player.camera；★ 条 3：render 与 drawImage 之间不插 await）
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    // 上下文在渲染中途丢失（或 render 抛错）时整批作废：返回 frames=null，让三格走灰底。
    //   不留「前两格是新的、第三格是旧的」这种混合态——那比没有画面更难判读。
    try {
      renderer.render(player.scene, shotCam);
      ctx.drawImage(renderer.domElement, 0, 0, w, h);
    } catch (e) {
      console.error('[frame-render] 取帧失败，本卡降级为无画面：', e && e.message ? e.message : e);
      return { ok: false, reason: 'render-failed', frames: null };
    }
    frames.push(canvas);
  }

  // 角色隔离收尾：编辑态下（开始时无角色）渲染完 clear，避免 scene 残留播放态角色
  if (_startChars === 0 && player.characterMgr && typeof player.characterMgr.clear === 'function') {
    player.characterMgr.clear();
  }

  // ── 缓存存储路径 ──────────────────────────────────────────────
  // 仅静态相机写入缓存；动态相机 key 为 null，跳过。
  // 存的是每帧 ImageData.data 的字节副本（Uint8ClampedArray.slice()），不是 canvas 元素。
  // LRU 淘汰：超过上限时删除 Map 中最老的 entry（第一个 key）。
  // 【2026-11-06】黑帧检测：场景/角色未就绪时拍出来是纯色（天景色或黑），
  //   统计三帧像素亮度均值，全亮度过低则不写缓存，下次展开汇流图会重拍。
  if (_cacheKey && frames.length === times.length) {
    try {
      const framesData = [];
      let totalLum = 0, totalPx = 0;
      for (const fc of frames) {
        const fctx = fc.getContext('2d');
        const idata = fctx.getImageData(0, 0, w, h);
        framesData.push(idata.data.slice());
        // 采样亮度（每 4 个像素取 1 个，足够判断黑帧）
        for (let i = 0; i < idata.data.length; i += 16) {
          totalLum += (idata.data[i] * 0.3 + idata.data[i+1] * 0.59 + idata.data[i+2] * 0.11);
          totalPx++;
        }
      }
      const avgLum = totalPx ? totalLum / totalPx : 0;
      // 平均亮度 < 20 视为黑帧（天景色 #87ceeb 亮度约 180，纯黑 0）
      if (avgLum < 20) {
        console.warn('[frame-render] 检测到黑帧（avgLum=' + avgLum.toFixed(1) + '），不写缓存，下次重拍');
      } else {
        _frameCache.set(_cacheKey, {
          w, h,
          framesData,          // 每帧一份 Uint8ClampedArray
          times: [...times],
        });
      }
    } catch (e) {
      // getImageData 失败（跨域 / 上下文丢失等）不影响主流程，只是不缓存
      console.warn('[frame-render] 写入帧缓存失败：', e && e.message ? e.message : e);
    }

    // LRU 淘汰
    while (_frameCache.size > _FRAME_CACHE_MAX) {
      const oldestKey = _frameCache.keys().next().value;
      if (oldestKey === undefined) break;
      _frameCache.delete(oldestKey);
    }
  }

  return { ok: true, frames, gridH: h };
}

/**
 * 取帧结束后清掉全部角色的静态姿态，回到动态动画管线。
 * 不清的话角色会停在最后一帧的姿态上（poseMode=true）。
 */
export function clearAllPose(actors) {
  if (!Array.isArray(actors)) return;
  for (const a of actors) {
    if (a.character && typeof a.character.clearPose === 'function') a.character.clearPose();
  }
}

// ── 相机计算（只调执行层三个函数，不另写取景数学）────────────────────
// 调用序列与 js/cinematic.js:1994 的 camera_cut 分支逐字对应：
//   const pose  = resolveShotPose(shotType, subject, over, azimuth, viewAngle, anchor, distance, elevation);
//   const posed = applyRelationToPose(pose, relation);
//   return { pos: posed.pos, lookAt: posed.lookAt, fov: lens ? resolveLensFov(lens) : DEFAULT_FOV };
// 返回的 pos 与 lookAt 是数组 [x,y,z]，不是 Vector3（Vector3.copy 不收数组）。

/** 从 player 的轨道上取某角色在某时刻的 {x, z} */
function _subjectXZ(player, trackId, time) {
  if (!player || !trackId) return null;
  const tr = player.tracks.find(t => t.id === trackId);
  if (!tr) return null;
  // _trackPosAt 是「该轨 time<=at 最近节点的 position」，与判定/画面同源
  const p = (typeof player._trackPosAt === 'function')
    ? player._trackPosAt(tr, time)
    : (Array.isArray(tr.position) ? tr.position : null);
  if (!p) return null;
  return { x: p[0], z: p[2] };
}

/**
 * 形态丙：动作机位。用动作节点自己的镜头字段（azimuth/distance/elevation/lens）。
 * 动作没有挂载镜头时 subject 取该动作所属角色，其余参数缺省，得默认正对机位。
 */
export function cameraOfAction(player, actionNode) {
  if (!actionNode) return null;
  const subjId = actionNode.subject && actionNode.subject !== 'center'
    ? actionNode.subject
    : null;
  // 找到该动作所属轨（subject 是轨 id）
  const trackId = subjId || player.tracks.find(t => t.nodes.some(n => n.id === actionNode.id))?.id;
  const subject = _subjectXZ(player, trackId, actionNode.time) || { x: 0, z: 0 };
  const over = actionNode.over ? _subjectXZ(player, actionNode.over, actionNode.time) : null;

  const pose = resolveShotPose(
    actionNode.shotType || 'MEDIUM',
    subject,
    over,
    actionNode.azimuth ?? null,
    actionNode.viewAngle ?? null,
    actionNode.anchor ?? null,
    actionNode.distance ?? null,
    actionNode.elevation ?? null,
    // ★ 第51轮：构图两量 + 成片纵横比，与主播放器同口径（`31` §2.3：读 camera.aspect）
    {
      framex: actionNode.framex ?? null,
      fov: actionNode.fov ?? (actionNode.lens ? resolveLensFov(actionNode.lens) : null),
      aspect: player && player.camera ? player.camera.aspect : null,
      halfNormal: (player && typeof player._groupHalfNormal === 'function')
        ? player._groupHalfNormal(actionNode) : null,
    },
  );
  const posed = applyRelationToPose(pose, actionNode.relation);
  return {
    pos: posed.pos,
    lookAt: posed.lookAt,
    fov: (actionNode.fov != null && Number.isFinite(actionNode.fov) && actionNode.fov > 0)
      ? actionNode.fov
      : (actionNode.lens ? resolveLensFov(actionNode.lens) : DEFAULT_FOV),
  };
}

/**
 * 形态丁：副本相机。用副本节点自己的镜头字段。
 * t_s 取 copyOf 的 time（拖动不改取景）—— 位置也是那一刻的。
 */
export function cameraOfCopy(player, copyNode) {
  if (!copyNode || !copyNode.copyOf) return null;
  const src = player.findNode(copyNode.copyOf);
  const refTime = src ? src.time : copyNode.time;
  const subjId = copyNode.subject && copyNode.subject !== 'center'
    ? copyNode.subject
    : null;
  const subject = _subjectXZ(player, subjId, refTime) || { x: 0, z: 0 };
  const over = copyNode.over ? _subjectXZ(player, copyNode.over, refTime) : null;

  const pose = resolveShotPose(
    copyNode.shotType || 'MEDIUM',
    subject,
    over,
    copyNode.azimuth ?? null,
    copyNode.viewAngle ?? null,
    copyNode.anchor ?? null,
    copyNode.distance ?? null,
    copyNode.elevation ?? null,
    // ★ 第51轮：构图两量 + 成片纵横比。取帧与播放必须用同一组输入，
    //   否则卡上那一格与主画面不是同一台机位（31 §6.1 的放大层对照会错位）。
    {
      framex: copyNode.framex ?? null,
      fov: copyNode.fov ?? (copyNode.lens ? resolveLensFov(copyNode.lens) : null),
      aspect: player && player.camera ? player.camera.aspect : null,
      halfNormal: (player && typeof player._groupHalfNormal === 'function')
        ? player._groupHalfNormal(copyNode) : null,
    },
  );
  const posed = applyRelationToPose(pose, copyNode.relation);
  return {
    pos: posed.pos,
    lookAt: posed.lookAt,
    fov: (copyNode.fov != null && Number.isFinite(copyNode.fov) && copyNode.fov > 0)
      ? copyNode.fov
      : (copyNode.lens ? resolveLensFov(copyNode.lens) : DEFAULT_FOV),
  };
}

/**
 * 形态丁·自由镜头：主相机当前位姿（31 §316）。
 *
 * 谁用：`player.cameraTrack` 里**没有 copyOf** 的节点。它们的泳道名就是「🎥 自由镜头」，
 * 播放期由 camera_cut / camera_converge / hardCut 直接驱动主相机 —— 它们没有自己的三值可算，
 * 画面就是「播放到这一刻实际播出的那一格」。契约原文：「`lane 0` 是唯一允许读主相机的情形」。
 *
 * 为什么返回动态读而不是一次读死：主相机是**被时间驱动**的。`renderCardFrames` 每帧先 seek(t)，
 * 执行层在 seek 里才把主相机摆到 t 时刻的机位。若在进入函数时读一次，三帧共用的是
 * 「调用前那一刻」的相机 ⇒ 三帧与 t 无关，且与卡上时序层写的区间不符。
 *
 * 为什么用 quaternion 反推 lookAt 而不读 matrixWorld：`lookAt` 之后 matrixWorld 要等
 * updateMatrixWorld 才刷新，而 seek 之后到 render 之间没有这一步。四元数在 `lookAt()` 内即时写入。
 */
export function cameraOfFree(player) {
  if (!player || !player.camera) return null;
  return {
    dynamic: true,
    read: () => {
      const c = player.camera;
      if (!c || !c.position || !c.quaternion) return null;
      const p = c.position;
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(c.quaternion);
      return {
        pos: [p.x, p.y, p.z],
        lookAt: [p.x + fwd.x, p.y + fwd.y, p.z + fwd.z],
        fov: Number.isFinite(c.fov) ? c.fov : DEFAULT_FOV,
      };
    },
  };
}

// ── 帧缓存失效 ──────────────────────────────────────────────────────
/**
 * 清空全部帧像素缓存。
 * 调用时机：节点增删改、机位参数变更、时间轴区间拖动等导致缓存 key 失效的场景。
 * 动态相机（自由镜头卡）本就不缓存，无需单独处理。
 */
export function invalidateFrameCache() {
  _frameCache.clear();
}
