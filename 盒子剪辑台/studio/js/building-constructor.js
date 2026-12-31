// @deprecated 过期：被 building-sequencer.js 顺序构建管线调度器替代，仅作参考，将于未来版本移除
/**
 * building-constructor.js — 方案(Programme) → 方块列表 构造器
 *
 * 将 building-programmer.js 生成的 Programme 数据转化为 {x,y,z,type} 方块数组。
 * 服务端(server-buildings.mjs)和前端(building-pipeline.js)共用此模块。
 * 纯算法：不调用 LLM、不依赖浏览器。
 */

import {
  buildFloor,
  buildWall,
  buildStairs,
  buildRoof,
  buildDoor,
  buildWindow,
  buildTorch,
} from './building-components.js?v=202612292140';
import { fillBox } from './building-primitives.js?v=202612292140';

/**
 * getStairHole — 根据楼梯 direction/height 计算上层楼板洞口范围。
 * 楼梯是斜坡，沿 direction 方向占据 height 格；上层楼板必须在这整条带上留洞，
 * 否则楼板会盖住楼梯出口。
 * @param {{x:number,z:number,direction:string,height?:number}} stairs
 * @returns {{x:number,z:number,w:number,d:number}}
 */
function getStairHole(stairs) {
  const h = stairs.height || 4;
  switch (stairs.direction) {
    case 'x+': return { x: stairs.x, z: stairs.z, w: h, d: 1 };
    case 'x-': return { x: stairs.x - h + 1, z: stairs.z, w: h, d: 1 };
    case 'z+': return { x: stairs.x, z: stairs.z, w: 1, d: h };
    case 'z-': return { x: stairs.x, z: stairs.z - h + 1, w: 1, d: h };
    default:   return { x: stairs.x, z: stairs.z, w: 1, d: 1 };
  }
}

/**
 * constructFromProgramme — 把 Programme 方案展开为方块列表
 * @param {object} programme  建筑方案
 * @returns {Array<{x:number,y:number,z:number,type:number}>}
 */
export function constructFromProgramme(programme) {
  const blocks = [];
  const { footprint, floors, roof, foundation, materials, decorations } = programme;
  if (!footprint || !floors || !roof) return blocks;

  // 1. 地基（如果有 foundation）
  if (foundation) {
    const depth = foundation.depth || 1;
    const mat = foundation.material || 3; // STONE
    fillBox(blocks, footprint.x1, -depth, footprint.z1, footprint.x2, -1, footprint.z2, mat);
  }

  // 2. 逐层构造
  for (const floor of floors) {
    const yBase = floor.y_base;
    const floorY = yBase;              // 楼板在 y_base 高度
    const wallY1 = yBase + 1;          // 墙从楼板上方一格开始
    const wallY2 = yBase + floor.height; // 墙到层顶

    // 2a. 楼板（带楼梯井洞：沿楼梯方向整条带留洞，避免盖住出口）
    const holes = floor.stairs ? [getStairHole(floor.stairs)] : [];
    buildFloor(
      blocks,
      footprint.x1, footprint.z1, footprint.x2, footprint.z2,
      floorY, materials.floor, holes
    );

    // 2b. 把开口的相对 y 转换为绝对 y（buildWall 用绝对坐标判定空洞）
    const toAbsOpening = (o) => ({
      x: o.x,
      y: wallY1 + (o.y || 0),
      z: o.z,
      w: o.w || 1,
      h: o.h || 2,
      direction: o.direction,
      type: o.type,
    });

    const northOpenings = floor.openings
      .filter((o) => o.direction === 'z-')
      .map(toAbsOpening);
    const southOpenings = floor.openings
      .filter((o) => o.direction === 'z+')
      .map(toAbsOpening);
    const westOpenings = floor.openings
      .filter((o) => o.direction === 'x-')
      .map(toAbsOpening);
    const eastOpenings = floor.openings
      .filter((o) => o.direction === 'x+')
      .map(toAbsOpening);

    // 2c. 四面外墙
    // 北墙 z=z1（沿 X 轴）
    buildWall(blocks,
      footprint.x1, wallY1, footprint.z1,
      footprint.x2, wallY2, footprint.z1,
      1, materials.exterior, northOpenings
    );
    // 南墙 z=z2（沿 X 轴）
    buildWall(blocks,
      footprint.x1, wallY1, footprint.z2,
      footprint.x2, wallY2, footprint.z2,
      1, materials.exterior, southOpenings
    );
    // 西墙 x=x1（沿 Z 轴）
    buildWall(blocks,
      footprint.x1, wallY1, footprint.z1,
      footprint.x1, wallY2, footprint.z2,
      1, materials.exterior, westOpenings
    );
    // 东墙 x=x2（沿 Z 轴）
    buildWall(blocks,
      footprint.x2, wallY1, footprint.z1,
      footprint.x2, wallY2, footprint.z2,
      1, materials.exterior, eastOpenings
    );

    // 2d. 内墙（把落在该墙段上的开口传给 buildWall，否则内墙完全没有门洞）
    const interiorMat = materials.interior || materials.exterior;
    for (const iw of (floor.interior_walls || [])) {
      // 找出位于此内墙段上的开口
      const wallOpenings = floor.openings.filter((o) => {
        if (iw.z1 === iw.z2) {
          // 墙沿X轴：开口 z 必须等于墙 z，x 在范围内
          return o.z === iw.z1 && o.x >= iw.x1 && o.x <= iw.x2;
        } else {
          // 墙沿Z轴：开口 x 必须等于墙 x，z 在范围内
          return o.x === iw.x1 && o.z >= iw.z1 && o.z <= iw.z2;
        }
      }).map(toAbsOpening); // 复用上方已定义的 toAbsOpening 转绝对 y

      buildWall(blocks,
        iw.x1, wallY1, iw.z1,
        iw.x2, wallY2, iw.z2,
        1, interiorMat, wallOpenings
      );
    }

    // 2e. 门窗填充（在墙上开好洞之后填门/窗）
    for (const o of floor.openings) {
      const oy = wallY1 + (o.y || 0);
      if (o.type === 'door') {
        buildDoor(blocks, o.x, oy, o.z, o.direction);
      } else {
        buildWindow(blocks, o.x, oy, o.z, o.direction, o.w || 2, o.h || 2);
      }
    }

    // 2f. 楼梯
    if (floor.stairs) {
      buildStairs(
        blocks,
        floor.stairs.x, wallY1, floor.stairs.z,
        floor.stairs.direction,
        floor.stairs.height || floor.height,
        interiorMat
      );
    }
  }

  // 3. 屋顶
  const lastFloor = floors[floors.length - 1];
  const roofBaseY = lastFloor.y_base + lastFloor.height + 1;
  buildRoof(
    blocks,
    { x1: footprint.x1, z1: footprint.z1, x2: footprint.x2, z2: footprint.z2, y: roofBaseY },
    roof.type, roof.height, roof.material, roof.overhang || 1
  );

  // 4. 装饰（目前只处理 torch；merlon/spire 由前端或后续阶段处理）
  for (const deco of (decorations || [])) {
    if (deco.type === 'torch') {
      buildTorch(blocks, deco.x, deco.y, deco.z, deco.direction);
    }
  }

  return blocks;
}

/**
 * getBlockStats — 统计方块数量（按材质分组）
 * @param {Array} blocks
 * @returns {{totalBlocks:number, byMaterial:object}}
 */
export function getBlockStats(blocks) {
  const byMaterial = {};
  for (const b of blocks) {
    byMaterial[b.type] = (byMaterial[b.type] || 0) + 1;
  }
  return { totalBlocks: blocks.length, byMaterial };
}
