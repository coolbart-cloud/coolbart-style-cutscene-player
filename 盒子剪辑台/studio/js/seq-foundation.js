/**
 * seq-foundation.js — 顺序构建管线 · 第 1 阶段：地基基础
 *
 * 本文件属于顺序构建管线的第 1 阶段。
 * 纯函数实现，ESM 模块，方块格式统一为 {x, y, z, type}（type 为字符串）。
 *
 * 工序语义（深化版）：
 *   1. 基座     y = -1 层：四周各外扩 1 格（x: -1..width，z: -1..depth），材料 stone；
 *   2. 防潮层   y = 0 层最外圈：与上部墙体材料区分（cobblestone），隔潮并承担外墙底脚；
 *   3. 角墩     y = -2 层：建筑四个角向下延伸 1 格（stone），简化版地基扩展
 *               （不做 9 倍扩展，仅四角角墩）。
 *
 * 注意：y = 0 的内部区域（x: 1..width-2，z: 1..depth-2）本阶段不铺方块，
 * 由第 3 阶段（seq-floors）铺一楼楼板。
 */

// [H6] 材料集中化：从 material-profiles.js 引入集中材料表（追加）
import { MATERIALS } from './material-profiles.js?v=202612292140';
import { getGroundHeight } from './terrain-query.js';

/**
 * buildFoundation — 生成建筑地基（基座 + 防潮层 + 四角角墩）。
 *
 * @param {Array<{x:number,y:number,z:number,type:string}>} blocks 上一阶段输出的方块数组
 *        （管线入口处为空数组；本函数不修改该数组，返回新数组）
 * @param {object} context 上下文对象，需含 boundary: { width, height, depth }
 * @returns {{blocks: Array<{x:number,y:number,z:number,type:string}>, context: object}}
 *          追加地基方块后的新 blocks 数组与更新后的 context
 */
export function buildFoundation(blocks, context) {
  const { width, depth } = context.boundary;
  // [WO-03B] 风格材质覆盖：materialOverrides.foundation 优先，缺省保持原 stone/cobblestone
  const ov = context.materialOverrides && typeof context.materialOverrides === 'object' ? context.materialOverrides : {};
  const baseMaterial = (typeof ov.foundation === 'string' && ov.foundation) ? ov.foundation : MATERIALS.common.stone;
  const dampProofMaterial = (typeof ov.dampProof === 'string' && ov.dampProof) ? ov.dampProof : MATERIALS.common.cobblestone;

  const added = [];

  // 1. 基座 y=-1：四周各外扩 1 格（x: -1..width，z: -1..depth）
  for (let x = -1; x <= width; x++) {
    for (let z = -1; z <= depth; z++) {
      added.push({ x, y: -1, z, type: baseMaterial });
    }
  }

  // 2. 防潮层 y=0：建筑最外圈 1 格厚（cobblestone，与上部墙体材料区分）
  //    西/东墙整条 z:0..depth-1；南/北墙 x:1..width-2（角点已由西/东墙覆盖，去重）
  for (let z = 0; z <= depth - 1; z++) {
    added.push({ x: 0, y: 0, z, type: dampProofMaterial });
    added.push({ x: width - 1, y: 0, z, type: dampProofMaterial });
  }
  for (let x = 1; x <= width - 2; x++) {
    added.push({ x, y: 0, z: 0, type: dampProofMaterial });
    added.push({ x, y: 0, z: depth - 1, type: dampProofMaterial });
  }

  // 3. 角墩 y=-2：四个角向下延伸 1 格（stone，简化版地基扩展）
  const corners = [
    { x: 0, z: 0 },
    { x: width - 1, z: 0 },
    { x: 0, z: depth - 1 },
    { x: width - 1, z: depth - 1 },
  ];
  for (const c of corners) {
    added.push({ x: c.x, y: -2, z: c.z, type: baseMaterial });
  }

  // 4. [WO-02] 地形感知落柱：只在提供 terrainQuery 时启用；平地（groundTop=-1）不产生任何额外方块
  const terrainQuery = context.terrainQuery || null;
  let terrainInfo = null;
  if (terrainQuery) {
    const placedKeys = new Set(added.map((b) => `${b.x},${b.y},${b.z}`));
    let minTop = Infinity, maxTop = -Infinity, lowColumns = 0, highColumns = 0, pierBlocks = 0;
    for (let x = -1; x <= width; x++) {
      for (let z = -1; z <= depth; z++) {
        const top = Math.round(Number(getGroundHeight(terrainQuery, x, z, -1)));
        if (!Number.isFinite(top)) continue;
        if (top < minTop) minTop = top;
        if (top > maxTop) maxTop = top;
        if (top < -1) {
          lowColumns++;
          // 地形顶面低于名义基座：从地面顶上一格 (top+1) 向下柱补到 y=-2（基座 y=-1 已铺）
          for (let y = top + 1; y <= -2; y++) {
            const k = `${x},${y},${z}`;
            if (placedKeys.has(k)) continue;
            placedKeys.add(k);
            added.push({ x, y, z, type: baseMaterial });
            pierBlocks++;
          }
        } else if (top > -1) {
          // 地形高于名义基座：只读记录，留给上层找平/开挖策略，不在这里伪造方块
          highColumns++;
        }
      }
    }
    terrainInfo = {
      enabled: true,
      minTop: Number.isFinite(minTop) ? minTop : -1,
      maxTop: Number.isFinite(maxTop) ? maxTop : -1,
      lowColumns,
      highColumns,
      pierBlocks,
    };
  }

  const nextContext = {
    ...context,
    foundation: {
      baseY: -1,
      dampProofY: 0,
      corners: corners.map((c) => ({ x: c.x, y: -2, z: c.z, type: baseMaterial })),
      // 保留旧版字段，便于后续阶段查阅
      xMin: -1,
      xMax: width,
      zMin: -1,
      zMax: depth,
      baseMaterial: baseMaterial,
      dampProofMaterial: dampProofMaterial,
      ...(terrainInfo ? { terrain: terrainInfo } : {}),
    },
  };

  return { blocks: [...blocks, ...added], context: nextContext };
}

