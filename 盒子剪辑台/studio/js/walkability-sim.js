/**
 * walkability-sim.js — 体素玩家可通行性模拟器（Mason 风格“模拟玩家走一遍”）
 *
 * 参考思路：Mason (2026) 用模拟玩家逐门、逐房、逐楼梯行走，发现静态 BFS
 * 与截图都看不出来的不可达问题。本模块只做纯体素模拟，不依赖项目其它模块：
 *
 *   1. 脚部/头部两格净空（玩家高 2 格）；
 *   2. 水平四向移动，禁止原地/竖直“凭空升层”；
 *   3. 允许跨上 1 格高台阶（Minecraft 跳跃/台阶），允许下落 maxFall 格（默认 3）；
 *   4. 楼梯块（*_stairs）按实体支撑处理：站在其顶面需要 +1 的脚位，逐级形成真实爬升；
 *   5. 门（*_door）和火把/地毯等装饰不阻挡行走；门可视为开门状态；
 *   6. 从实际门方块两侧可站立格出发，检查 programme 各层房间是否存在“真实可达”的落脚格，
 *      并检查 programme 标注的楼层是否可达。
 *
 * 坐标约定与 sequencer/validator 一致：
 *   楼板方块在 y=0 时，玩家脚部在 y=1（站在楼板顶面），头部在 y=2。
 *   方块 (x,y,z) 占据 [y, y+1)，玩家站在 y 方块上方时脚位 y+1。
 */

const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const k = (x, y, z) => `${x},${y},${z}`;

/** 方块类型分类：同时兼容 sequencer 字符串（oak_door）与 validator 数字 BlockType（12/13/14/15/77-80/87） */
const NUM_DOOR = 12;
const NUM_DECOR = new Set([13, 14, 15, 87]); // FIRE(torch)、FLOWER、WHEAT、LADDER 不阻挡脚部
function classifyType(raw) {
  if (raw === 0 || raw === '0' || raw == null || raw === '') return 'air';
  if (typeof raw === 'number') {
    if (raw === NUM_DOOR) return 'door';
    if (NUM_DECOR.has(raw)) return 'decor';
    return 'solid';
  }
  const s = String(raw).toLowerCase();
  if (s === 'air') return 'air';
  if (/(^|_)door$/.test(s)) return 'door';
  if (/(^|_)(torch|lantern|candle|sign|banner|flower|fern|sapling|carpet|button|lever|rail|ladder)$/.test(s) || /redstone_wire/.test(s)) return 'decor';
  return 'solid';
}

/**
 * 模拟玩家行走。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks
 * @param {object|null} programme 校验用 programme（floors[].rooms/y_base/height 等）
 * @param {object} [options] { maxFall?:number, maxNodes?:number }
 * @returns {{
 *   ok:boolean,
 *   entrance:{x:number,y:number,z:number}|null,
 *   entrances:Array<{x:number,y:number,z:number}>,
 *   reachable:Set<string>,
 *   reachableLevels:number[],
 *   unreachableRooms:Array<{name:string,reason:string,room:object,floor:object}>,
 *   unreachableFloors:number[],
 *   doorIssues:Array<object>,
 *   issue:object|null,
 *   stats:{steps:number,nodes:number,doors:number}
 * }}
 */
export function simulateWalkability(blocks, programme = null, options = {}) {
  const opts = options || {};
  const maxFall = Math.max(1, opts.maxFall != null ? opts.maxFall : 3);
  const maxNodes = opts.maxNodes || 250000;

  const solidSet = new Set();
  const doorBlocks = [];
  let ymin = Infinity, ymax = -Infinity, xmin = Infinity, xmax = -Infinity, zmin = Infinity, zmax = -Infinity;
  if (Array.isArray(blocks)) {
    for (const b of blocks) {
      if (!b || b.x == null || b.y == null || b.z == null) continue;
      if (b.x < xmin) xmin = b.x; if (b.x > xmax) xmax = b.x;
      if (b.y < ymin) ymin = b.y; if (b.y > ymax) ymax = b.y;
      if (b.z < zmin) zmin = b.z; if (b.z > zmax) zmax = b.z;
      const cls = classifyType(b.type);
      if (cls === 'door') doorBlocks.push({ x: b.x, y: b.y, z: b.z });
      else if (cls === 'solid') solidSet.add(k(b.x, b.y, b.z));
    }
  }
  if (!Number.isFinite(xmin)) {
    return {
      ok: true, entrance: null, entrances: [], reachable: new Set(), reachableLevels: [],
      unreachableRooms: [], unreachableFloors: [], doorIssues: [], issue: null,
      stats: { steps: 0, nodes: 0, doors: 0 },
    };
  }

  const solidAt = (x, y, z) => solidSet.has(k(x, y, z));
  // 门方块所在格视为可穿行；其余按 solidSet 判断
  const passableAt = (x, y, z) => {
    const kk = k(x, y, z);
    if (!solidSet.has(kk)) return true;
    return false;
  };
  const clearBody = (x, y, z) => passableAt(x, y, z) && passableAt(x, y + 1, z);
  const supportAt = (x, y, z) => solidAt(x, y - 1, z);

  const bounds = {
    xmin: xmin - 1, xmax: xmax + 1,
    zmin: zmin - 1, zmax: zmax + 1,
    ymin, ymax: ymax + 2,
  };
  const inBounds = (x, y, z) =>
    x >= bounds.xmin && x <= bounds.xmax &&
    z >= bounds.zmin && z <= bounds.zmax &&
    y >= bounds.ymin && y <= bounds.ymax;

  // 判断某脚位是否是有效的“站立态”：两格净空 + 正下方实体支撑
  const isStanding = (x, y, z) => clearBody(x, y, z) && supportAt(x, y, z);

  // ---------- 从实际门方块找入口内侧可站立格 ----------
  const entrances = [];
  const seenEntr = new Set();
  const doorIssues = [];
  const roomsList = [];
  if (programme && Array.isArray(programme.floors)) {
    for (const fl of programme.floors) {
      if (Array.isArray(fl.rooms)) for (const r of fl.rooms) roomsList.push({ room: r, floor: fl });
    }
  }
  const inAnyRoomXZ = (x, z) => roomsList.some(({ room }) =>
    x >= room.x && x <= room.x + room.w - 1 && z >= room.z && z <= room.z + room.d - 1
  );

  const addEntrance = (x, y, z, fromDoor) => {
    if (!inBounds(x, y, z) || !isStanding(x, y, z)) return false;
    const kk = k(x, y, z);
    if (seenEntr.has(kk)) return true;
    seenEntr.add(kk);
    entrances.push({ x, y, z, fromDoor: fromDoor || null });
    return true;
  };

  for (const d of doorBlocks) {
    // 门方块所在 y 即玩家脚部 y（楼板顶面 y=1 时，门底块在 y=1）
    let got = false;
    for (const [dx, dz] of DIRS4) {
      const nx = d.x + dx, nz = d.z + dz;
      // 优先取室内侧（落在任意房间投影内）的落脚格
      if (inAnyRoomXZ(nx, nz) && addEntrance(nx, d.y, nz, d)) got = true;
    }
    if (!got) {
      for (const [dx, dz] of DIRS4) {
        const nx = d.x + dx, nz = d.z + dz;
        if (addEntrance(nx, d.y, nz, d)) got = true;
      }
    }
    // 门两侧都没有可站立落脚格：门本身不可用（记录，不强行从别处开始）
    if (!got) doorIssues.push({ x: d.x, y: d.y, z: d.z, reason: 'no_standable_cell_beside_door' });
  }

  // 兼容：programme 无房间且没有实际门方块时，从 programme 门开口尝试推断入口
  if (entrances.length === 0 && programme && Array.isArray(programme.floors)) {
    for (const fl of programme.floors) {
      if (!Array.isArray(fl.openings)) continue;
      for (const o of fl.openings) {
        if (o.type !== 'door') continue;
        const baseY = fl.y_base + (o.y || 0);
        for (const [dx, dz] of DIRS4) {
          addEntrance(o.x + dx, baseY + 1, o.z + dz, { x: o.x, y: baseY + 1, z: o.z });
          addEntrance(o.x + dx, baseY, o.z + dz, { x: o.x, y: baseY, z: o.z });
        }
      }
    }
  }

  // ---------- BFS over 站立态（脚位） ----------
  const reachable = new Set();
  const queue = [];
  let head = 0;
  for (const e of entrances) {
    const kk = k(e.x, e.y, e.z);
    if (!reachable.has(kk)) {
      reachable.add(kk);
      queue.push([e.x, e.y, e.z]);
    }
  }

  let steps = 0;
  while (head < queue.length && reachable.size < maxNodes) {
    const [x, y, z] = queue[head++];
    for (const [dx, dz] of DIRS4) {
      const nx = x + dx, nz = z + dz;
      // ① 平走 / 下落（目标脚位同层或更低，落到最近支撑上）
      if (inBounds(nx, y, nz) && clearBody(nx, y, nz)) {
        let ny = y;
        let drop = 0;
        while (ny > bounds.ymin && !supportAt(nx, ny, nz)) {
          ny--; drop++;
          if (drop > maxFall) break;
        }
        if (drop <= maxFall && supportAt(nx, ny, nz) && clearBody(nx, ny, nz)) {
          const nk = k(nx, ny, nz);
          if (!reachable.has(nk)) {
            reachable.add(nk);
            queue.push([nx, ny, nz]);
            steps++;
          }
        }
      }
      // ② 跨上 1 格（目标支撑块在当前脚位 y 所在层，脚位变为 y+1）
      if (inBounds(nx, y + 1, nz) && solidAt(nx, y, nz) && passableAt(nx, y + 1, nz) && passableAt(nx, y + 2, nz)) {
        const nk = k(nx, y + 1, nz);
        if (!reachable.has(nk)) {
          reachable.add(nk);
          queue.push([nx, y + 1, nz]);
          steps++;
        }
      }
    }
  }

  // ---------- 楼层可达性 ----------
  const reachableLevelsSet = new Set();
  for (const key of reachable) {
    const parts = key.split(',');
    reachableLevelsSet.add(Number(parts[1]));
  }
  const reachableLevels = [...reachableLevelsSet].sort((a, b) => a - b);

  // ---------- 房间可达性 ----------
  const unreachableRooms = [];
  const unreachableFloors = [];
  const checkedFloors = new Set();
  if (programme && Array.isArray(programme.floors)) {
    for (const fl of programme.floors) {
      const yBase = fl.y_base != null ? fl.y_base : 0;
      const standY = yBase + 1;
      let floorHasReachableRoom = false;
      const flRooms = Array.isArray(fl.rooms) ? fl.rooms : [];
      for (const room of flRooms) {
        const w = room.w != null ? room.w : (room.width != null ? room.width : 0);
        const d = room.d != null ? room.d : (room.depth != null ? room.depth : 0);
        if (w <= 0 || d <= 0) continue;
        let reachableCell = null;
        let anyStandable = false;
        for (let x = room.x; x < room.x + w && !reachableCell; x++) {
          for (let z = room.z; z < room.z + d; z++) {
            if (isStanding(x, standY, z)) {
              anyStandable = true;
              if (reachable.has(k(x, standY, z))) { reachableCell = { x, y: standY, z }; break; }
            }
          }
        }
        if (!reachableCell) {
          unreachableRooms.push({
            name: room.name || room.type || 'unnamed',
            room,
            floor: fl,
            reason: anyStandable ? 'not_reachable_by_walking' : 'no_standable_cell_on_floor',
          });
        } else {
          floorHasReachableRoom = true;
        }
      }
      // 若该层没有房间数据，则用是否存在该层脚位的可达状态作为判据
      checkedFloors.add(yBase);
      if (flRooms.length > 0) {
        if (!floorHasReachableRoom) unreachableFloors.push(yBase);
      } else if (!reachableLevels.includes(standY)) {
        // 没有房间数据的楼层（如 church/castle 上层只有楼板/回廊）：只要生成了该层楼板，
        // 模拟玩家就必须能走到该层脚位，否则说明楼梯被封顶/断开。
        unreachableFloors.push(yBase);
      }
    }
  }

  // ---------- 汇总 issue ----------
  let issue = null;
  if (entrances.length === 0) {
    issue = {
      level: 'error',
      check: 'connectivity',
      message: '未找到可站立入口（实际门方块两侧均无可站立落脚格，且 programme 无可用门）',
      unreachable_rooms: unreachableRooms,
    };
  } else if (unreachableRooms.length > 0) {
    issue = {
      level: 'error',
      check: 'connectivity',
      message: `${unreachableRooms.length} 个房间模拟玩家不可达: ${unreachableRooms.map(r => r.name).join(', ')}`,
      unreachable_rooms: unreachableRooms,
      entrance: entrances[0],
    };
  } else if (unreachableFloors.length > 0) {
    issue = {
      level: 'error',
      check: 'connectivity',
      message: `${unreachableFloors.length} 个楼层模拟玩家不可达: y=${unreachableFloors.join(',')}`,
      entrance: entrances[0],
    };
  } else if (doorIssues.length > 0) {
    issue = {
      level: 'warn',
      check: 'connectivity',
      message: `${doorIssues.length} 个门两侧没有可站立落脚格`,
      door_issues: doorIssues,
    };
  }

  const ok = entrances.length > 0 && unreachableRooms.length === 0 && unreachableFloors.length === 0;
  return {
    ok,
    entrance: entrances[0] || null,
    entrances,
    reachable,
    reachableLevels,
    unreachableRooms,
    unreachableFloors,
    doorIssues,
    issue,
    stats: { steps, nodes: reachable.size, doors: doorBlocks.length },
  };
}

export default { simulateWalkability };