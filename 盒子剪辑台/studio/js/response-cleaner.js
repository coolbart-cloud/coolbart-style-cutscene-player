/**
 * response-cleaner.js — API 响应体清洗（阶段1 P0-2）
 *
 * 三条路径（室内/一句话/规划驱动）统一在返回前清洗 blocks 数组，
 * 只保留 {x, y, z, type} 四个字段，剥离中间标注字段：
 *   roomA / roomB / isDesignOverhang / overhangType / category 等
 *
 * 这些中间字段由 structure-contract.js 的 annotateDesignIntent 和
 * sequencer 各阶段添加，仅用于校验器过滤误加石柱，不应出现在最终 API 输出中。
 *
 * 纯 ESM 模块。不修改入参，返回新数组/新对象。
 */

/**
 * 清洗单个方块：只保留 x, y, z, type 四个字段。
 *
 * @param {object} b 原始方块（可能含中间标注字段）
 * @returns {{x:number, y:number, z:number, type:number|string}}
 */
function cleanBlock(b) {
  return {
    x: b.x,
    y: b.y,
    z: b.z,
    type: b.type,
  };
}

/**
 * 清洗方块数组：每个方块只保留 {x, y, z, type}。
 *
 * @param {Array} blocks 原始方块数组
 * @returns {Array} 清洗后的新数组（不修改入参）
 */
export function cleanBlocks(blocks) {
  if (!Array.isArray(blocks)) return [];
  return blocks.map(cleanBlock);
}

/**
 * 清洗 API 响应对象：如果响应体包含 blocks 字段，则清洗该字段；
 * 其他字段原样保留。返回新对象（不修改入参）。
 *
 * @param {object} response API 响应对象
 * @returns {object} 清洗后的响应对象
 */
export function cleanAPIResponse(response) {
  if (!response || typeof response !== 'object') return response;
  if (!Array.isArray(response.blocks)) return response;
  return {
    ...response,
    blocks: cleanBlocks(response.blocks),
  };
}

export default { cleanBlocks, cleanAPIResponse };
