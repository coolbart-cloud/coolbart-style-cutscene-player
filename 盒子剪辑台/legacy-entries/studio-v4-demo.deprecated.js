/**
 * v4 角色最小挂接（附加层，ADDITIVE；不改旧影棚引擎/旧副本）。
 * ============================================================
 * 背景：studio/ 是 94 文件自包含旧副本（旧 CharacterManager / 旧 World API 与 v4 不兼容），
 * 上一批已判定整套直换会崩。本模块只做最小版本：复用正式根目录 v4 模块
 * （../../js/characters.js + ../../js/voxel.js + ../../js/actions/action-runtime.js），
 * 在旧影棚场景里额外挂一个 v4 VoxelCharacter，并在本附加层内新建一个 v4 World 供其
 * 贴地 / 水平碰撞 / 台阶爬升；可 idle / walk / 做动作（wave）循环演示。
 *
 * 边界与口径：
 *   - 两套骨架不串：旧 StudioEngine / 旧 World 保持原副本运行；本模块只新增一个 v4 角色
 *     与一个独立 v4 World，不读写旧引擎内部状态。
 *   - v4 World 是附加层内的独立实例，与旧影棚世界不共享区块数据；地形只压平演示区
 *     （flattenArea 到旧影棚地面顶面 STUDIO_GROUND_TOP=15），高度基准与旧地面对齐。
 *   - 若 v4 World 构造/挂载抛错，回退上一批口径：本地兜底贴地钉 15，不接世界碰撞，
 *     保证旧影棚不被附加层压崩。
 *   - 本演示路径的巡逻折线仍走 voxel.findPath 兼容口径（贴地/碰撞由 v4 World 驱动）；
 *     绕障寻路在主剪辑台世界内一并验证。
 */

// 本文件位于 /studio/js/，根目录 v4 模块在 /js/，相对深度为 ../../js/（不可用 ../js/，
// 那会解析到影棚自带旧副本 /studio/js/）。
import { VoxelCharacter } from '../../js/characters.js';
import { World, isBlockColorMapped } from '../../js/voxel.js';
import {
  enterAction,
  tickAction,
  startLocomotion,
  stopLocomotion,
  getState,
} from '../../js/actions/action-runtime.js';
// 旧影棚副本常量（仅用于快照遍历区块尺寸/空气判定；不引入旧引擎类）。
import { CHUNK_SIZE, CHUNK_HEIGHT, BlockType as OldBlockType } from './voxel.js';

(function bootV4Demo() {
  // 旧影棚地面顶面高度（STUDIO_GROUND_Y=14 块，顶面=15）。v4 脚底基准对齐此高度。
  const STUDIO_GROUND_TOP = 15;

  /**
   * 把旧影棚世界的方块镜像进附加层 v4 World，并包装旧世界写方法做后续同步。
   * 保守口径：旧 World 实例与其渲染网格保留原样运行；本桥只做「写入同步 + 一次快照」，
   * 不修改旧引擎内部建造逻辑。任一 v4 写入抛错都被捕获，不阻断旧影棚。
   * @returns {{mirrored:number, bridged:boolean, methods:string[]}}
   */
  function bridgeOldWorldToV4(oldWorld, v4World) {
    // 未在 v4 配色表登记的编号：保留兜底灰，并在桥接统计里列出，便于后续补映射（不凭空造色）。
    const unmappedTypes = new Set();
    const noteType = (type) => {
      if (type !== OldBlockType.AIR && !isBlockColorMapped(type)) unmappedTypes.add(type);
    };
    // 1) 一次性快照：遍历旧区块，收集非空气块。
    const snapshot = [];
    if (oldWorld.chunks && oldWorld.chunks.forEach) {
      oldWorld.chunks.forEach((chunk) => {
        const ox = chunk.cx * CHUNK_SIZE;
        const oz = chunk.cz * CHUNK_SIZE;
        for (let lz = 0; lz < CHUNK_SIZE; lz++) {
          for (let lx = 0; lx < CHUNK_SIZE; lx++) {
            for (let y = 0; y < CHUNK_HEIGHT; y++) {
              const type = chunk.getBlock(lx, y, lz);
              if (type !== OldBlockType.AIR) {
                snapshot.push({ x: ox + lx, y, z: oz + lz, type });
                noteType(type);
              }
            }
          }
        }
      });
    }
    if (snapshot.length) v4World.buildStructureInstant(snapshot);

    // 2) 包装写方法：旧世界写入后同步到 v4 World。
    const bridgedMethods = [];
    const guard = (label, fn) => (...args) => {
      try { fn(...args); } catch (e) { console.warn(`[v4-demo] 镜像桥 ${label} 写入 v4 World 失败：`, e && e.message); }
    };
    const noteBlocks = (blocks) => {
      if (!Array.isArray(blocks)) return;
      for (const b of blocks) if (b && typeof b.type === 'number') noteType(b.type);
    };

    const origSet = oldWorld.setBlock.bind(oldWorld);
    oldWorld.setBlock = guard('setBlock', (wx, wy, wz, type) => {
      origSet(wx, wy, wz, type);
      v4World.setBlock(wx, wy, wz, type);
      noteType(type);
    });
    bridgedMethods.push('setBlock');

    if (typeof oldWorld.buildStructureInstant === 'function') {
      const origInst = oldWorld.buildStructureInstant.bind(oldWorld);
      oldWorld.buildStructureInstant = guard('buildStructureInstant', (blocks) => {
        origInst(blocks);
        v4World.buildStructureInstant(blocks);
        noteBlocks(blocks);
      });
      bridgedMethods.push('buildStructureInstant');
    }

    if (typeof oldWorld.buildStructureAnimated === 'function') {
      const origAnim = oldWorld.buildStructureAnimated.bind(oldWorld);
      oldWorld.buildStructureAnimated = guard('buildStructureAnimated', (blocks, speed) => {
        origAnim(blocks, speed);
        v4World.buildStructureAnimated(blocks, speed);
        noteBlocks(blocks);
      });
      bridgedMethods.push('buildStructureAnimated');
    }

    if (typeof oldWorld.clearAll === 'function') {
      const origClear = oldWorld.clearAll.bind(oldWorld);
      oldWorld.clearAll = guard('clearAll', () => {
        origClear();
        v4World.clearAll();
      });
      bridgedMethods.push('clearAll');
    }

    return { mirrored: snapshot.length, bridged: true, methods: bridgedMethods, unmappedTypes: [...unmappedTypes].sort((a, b) => a - b) };
  }

  function start() {
    const engine = window.__engine;
    if (!engine || !engine.scene) {
      // 旧 main.js 先注册 DOMContentLoaded 并设置 __engine；轮询兜底，竞态下也能挂上。
      setTimeout(start, 100);
      return;
    }

    // 附加层内独立 v4 World：贴地 / 碰撞 / 台阶爬升的地表来源。构造失败不阻断旧影棚。
    let v4World = null;
    try {
      v4World = new World(engine.scene);
      v4World.renderDistance = 0; // 仅原点区块；演示区压平后按需自动扩展相邻区块
      v4World.init();
      // 演示区压平到旧地面顶面高度 15（surface=15，grass 块在 y=14），与旧影棚地面齐平。
      v4World.flattenArea(0, 0, 8, STUDIO_GROUND_TOP);
    } catch (e) {
      v4World = null;
      console.warn('[v4-demo] v4 World 创建失败，回退本地兜底贴地（无世界碰撞）：', e && e.message);
    }

    let char = null;
    try {
      char = new VoxelCharacter(engine.scene);
    } catch (e) {
      console.warn('[v4-demo] v4 角色创建失败，影棚保持旧副本运行：', e && e.message);
      return;
    }

    // 影棚建造链 → v4 World 镜像桥（ADDITIVE，不推倒旧 StudioEngine/旧 World）：
    //   1) 挂载时一次性快照旧世界已有方块（地形 + 已保存建造）写入 v4 World；
    //   2) 包装旧世界写方法（setBlock / buildStructureInstant / buildStructureAnimated / clearAll），
    //      后续放置/建造/清空同步落到 v4 World，经 voxel.js setBlock 进入 chunkMeshes 可视网格，
    //      可被 v4 角色 moveWithCollision 碰撞。
    // 口径：方块编号两套真值表 0-76 一致直通；旧表 77-90（楼梯/台阶/栅栏等）已在
    //   voxel.js BLOCK_COLORS 按材质家族归并到已登记分区色；未登记编号保留兜底灰，
    //   并在 bridgeStats.unmappedTypes 列出；两套世界实例仍并存，旧引擎渲染旧网格，
    //   v4 World 另建网格，跨世界单一数据共享归后续影棚专项。
    let bridgeStats = null;
    if (v4World && engine.world) {
      try {
        bridgeStats = bridgeOldWorldToV4(engine.world, v4World);
      } catch (e) {
        bridgeStats = { mirrored: 0, bridged: false, error: e && e.message };
        console.warn('[v4-demo] 旧世界→v4 World 镜像桥挂载失败，建造方块仍只在旧副本：', e && e.message);
      }
    }

    if (v4World) {
      // 接 v4 World：贴地高度 / 水平碰撞 / 台阶爬升走 voxel.js World；地表查询按当前 x/z。
      char.attachWorld(v4World);
      char.group.position.set(2, char.groundY, 2);
      char.refreshGround(); // 落点移到 (2,2) 后按该列地表再贴一次
    } else {
      // 无 v4 World 兜底：本地兜底贴地高度，避免 tickAction 里 refreshGround 把 y 钳到 0 下沉。
      char.refreshGround = () => { char.groundY = STUDIO_GROUND_TOP; };
      char.groundY = STUDIO_GROUND_TOP;
      char.group.position.set(2, STUDIO_GROUND_TOP, 2);
    }

    // 演示编排：idle(2s) → wave 叠加层(1.8s) → 沿小方步 walk 一圈(6s) → 回 idle 循环。
    // 折点只取 x/z；y 逐帧由世界地表（或兜底基准）驱动，不在折点里写死旧绝对 Y。
    const patrol = [
      [2, char.groundY, 2],
      [-2, char.groundY, 2],
      [-2, char.groundY, -2],
      [2, char.groundY, -2],
      [2, char.groundY, 2],
    ];
    let phase = 'idle';
    let phaseT = 0;

    // 与 CharacterManager.updateAll 同序：先推进路径跟随，再跑动作状态机。
    const clock = { last: performance.now() };
    function frame() {
      const now = performance.now();
      let dt = (now - clock.last) / 1000;
      clock.last = now;
      if (dt <= 0 || dt > 0.1) dt = 0.016;
      dt = Math.min(dt, 0.05);

      phaseT += dt;
      if (phase === 'idle' && phaseT >= 2) {
        enterAction(char, 'wave');
        phase = 'wave';
        phaseT = 0;
      } else if (phase === 'wave' && phaseT >= 1.8) {
        char.walkAlong(patrol, 1.4, null, 1, null, 6);
        phase = 'walk';
        phaseT = 0;
      } else if (phase === 'walk' && phaseT >= 6) {
        enterAction(char, 'idle');
        phase = 'idle';
        phaseT = 0;
      }

      if (char.isMoving) char._tickPath(dt);
      if (v4World && typeof v4World.update === 'function') v4World.update(dt);
      tickAction(char, dt);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);

    // 调试/观测句柄：控制台可读状态机快照，也可手动触发动作。
    window.__v4Demo = {
      char,
      world: v4World,
      oldWorld: engine.world || null,
      bridge: bridgeStats,
      getState: () => getState(char),
      enterAction: (name, opts) => enterAction(char, name, opts),
      startLocomotion: (opts) => startLocomotion(char, opts),
      stopLocomotion: () => stopLocomotion(char),
    };
    console.log('[v4-demo] 影棚附加 v4 角色已挂载' + (v4World ? '（已接 v4 World：贴地/碰撞生效）' : '（无 v4 World，本地兜底贴地）') +
      (bridgeStats && bridgeStats.bridged ? `；建造镜像桥已挂（快照 ${bridgeStats.mirrored} 块，方法 ${bridgeStats.methods.join('/')}${Array.isArray(bridgeStats.unmappedTypes) && bridgeStats.unmappedTypes.length ? `，未映射编号 ${bridgeStats.unmappedTypes.join(',')}` : ''}）` : '；未挂建造镜像桥') +
      '；idle/walk/wave 循环演示');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
