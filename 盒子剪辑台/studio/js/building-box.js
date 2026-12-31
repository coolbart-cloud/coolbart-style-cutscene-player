/**
 * building-box.js — Box 抽象模块
 *
 * Box 是一个带标签的三维盒子，代表文法中的一个非终结符或终结符的空间范围。
 * 纯函数实现，零项目依赖，ESM 格式。
 *
 * Box 数据结构（普通对象）：
 * {
 *   origin: { x, y, z },     // 最小角坐标（整数）
 *   size:   { dx, dy, dz },  // 尺寸（正整数）
 *   label:  string,          // 文法标签
 *   orientation: {            // 局部坐标系映射
 *     x: 'x' | 'z',           // 局部x对应全局哪个轴
 *     z: 'z' | 'x',           // 局部z对应全局哪个轴
 *     flipX: boolean,
 *     flipZ: boolean,
 *   }
 * }
 */

/** 默认 orientation（identity：局部轴 = 全局轴） */
const DEFAULT_ORIENTATION = Object.freeze({ x: 'x', z: 'z', flipX: false, flipZ: false });

/**
 * 创建一个 Box
 * @param {number} x - 最小角 x 坐标
 * @param {number} y - 最小角 y 坐标
 * @param {number} z - 最小角 z 坐标
 * @param {number} dx - x 方向尺寸（正整数）
 * @param {number} dy - y 方向尺寸（正整数）
 * @param {number} dz - z 方向尺寸（正整数）
 * @param {string} label - 文法标签，如 'house'、'floor'
 * @param {object} [orientation] - 局部坐标系映射，缺省为 identity
 * @returns {object} Box 对象
 */
export function createBox(x, y, z, dx, dy, dz, label, orientation) {
  for (const v of [dx, dy, dz]) {
    if (!Number.isInteger(v) || v <= 0) {
      throw new Error(`createBox: 尺寸必须为正整数，收到 ${v}`);
    }
  }
  return {
    origin: { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) },
    size: { dx, dy, dz },
    label,
    orientation: orientation ? { ...DEFAULT_ORIENTATION, ...orientation } : { ...DEFAULT_ORIENTATION },
  };
}

/**
 * 根据尺寸规格数组分配实际格数
 * 正数 = 绝对尺寸（格数）；负数 = 相对比例，|N| 为权重份数
 * 算法：先累加绝对尺寸，剩余空间按相对权重比例分配；无法整除时前几份多1格。
 * @param {number} totalSize - 该轴总尺寸
 * @param {number[]} sizes - 规格数组
 * @returns {number[]} 每段实际格数（总和等于 totalSize）
 */
function allocateSizes(totalSize, sizes) {
  const n = sizes.length;
  const result = new Array(n);

  let absoluteSum = 0;
  let relativeWeightSum = 0;
  const relativeIdx = [];

  for (let i = 0; i < n; i++) {
    const s = sizes[i];
    if (s > 0) {
      result[i] = s;
      absoluteSum += s;
    } else if (s < 0) {
      relativeWeightSum += -s; // 权重 = |负值|
      relativeIdx.push(i);
    } else {
      throw new Error(`allocateSizes: 尺寸不能为 0（索引 ${i}）`);
    }
  }

  if (absoluteSum > totalSize) {
    throw new Error(`allocateSizes: 绝对尺寸总和 ${absoluteSum} 超过总尺寸 ${totalSize}`);
  }

  const remaining = totalSize - absoluteSum;

  // 计算相对部分的 floor 分配
  let allocatedSum = absoluteSum;
  for (const i of relativeIdx) {
    const weight = -sizes[i];
    result[i] = Math.floor((remaining * weight) / relativeWeightSum);
    allocatedSum += result[i];
  }

  // 将余数（未分配的格数）依次分给前几个相对段，每段多 1 格
  let leftover = totalSize - allocatedSum;
  for (let j = 0; leftover > 0 && j < relativeIdx.length; j++) {
    result[relativeIdx[j]]++;
    leftover--;
  }

  return result;
}

/**
 * 沿指定全局轴分割盒子
 * 子盒子 label 暂设为 父label + '_part'，调用方可覆盖。
 * 分割后子盒子 origin 连续无间隙。
 *
 * @param {object} box - 父盒子
 * @param {'x'|'y'|'z'} axis - 全局轴
 * @param {number[]} sizes - 规格数组，正数=绝对尺寸，负数=相对比例
 * @returns {object[]} 子盒子数组
 */
export function split(box, axis, sizes) {
  const sizeKey = axis === 'x' ? 'dx' : axis === 'y' ? 'dy' : 'dz';
  const totalSize = box.size[sizeKey];
  const allocations = allocateSizes(totalSize, sizes);

  const children = [];
  let offset = 0;
  for (let i = 0; i < allocations.length; i++) {
    const s = allocations[i];
    let child;
    if (axis === 'x') {
      child = createBox(
        box.origin.x + offset, box.origin.y, box.origin.z,
        s, box.size.dy, box.size.dz,
        box.label + '_part', box.orientation,
      );
    } else if (axis === 'y') {
      child = createBox(
        box.origin.x, box.origin.y + offset, box.origin.z,
        box.size.dx, s, box.size.dz,
        box.label + '_part', box.orientation,
      );
    } else {
      child = createBox(
        box.origin.x, box.origin.y, box.origin.z + offset,
        box.size.dx, box.size.dy, s,
        box.label + '_part', box.orientation,
      );
    }
    children.push(child);
    offset += s;
  }
  return children;
}

/**
 * 重新设定局部坐标系，返回新 Box（不修改原 Box）
 * mapping 为局部轴 → 全局轴的映射覆盖，缺省字段沿用原 orientation。
 * 用途：同一套"沿长轴分割"的规则，无论盒子长轴是 x 还是 z，
 *       都能通过 reorient 统一到局部 x 轴上处理。
 *
 * @param {object} box - 原盒子
 * @param {object} mapping - 如 {x:'z', z:'x', flipX:false, flipZ:true}
 * @returns {object} 新 Box
 */
export function reorient(box, mapping) {
  return {
    origin: { ...box.origin },
    size: { ...box.size },
    label: box.label,
    orientation: { ...box.orientation, ...mapping },
  };
}

/**
 * 沿轴等距分割为 count 份（split 的便捷封装）
 * 尺寸不能整除时，前 (size % count) 份多 1 格。
 *
 * @param {object} box - 父盒子
 * @param {'x'|'y'|'z'} axis - 全局轴
 * @param {number} count - 份数
 * @returns {object[]} 子盒子数组
 */
export function repeat(box, axis, count) {
  const sizeKey = axis === 'x' ? 'dx' : axis === 'y' ? 'dy' : 'dz';
  const totalSize = box.size[sizeKey];
  const base = Math.floor(totalSize / count);
  const extra = totalSize % count;
  const sizes = new Array(count);
  for (let i = 0; i < count; i++) {
    sizes[i] = base + (i < extra ? 1 : 0);
  }
  return split(box, axis, sizes);
}

/**
 * 盒子体积（格数）
 * @param {object} box
 * @returns {number}
 */
export function boxVolume(box) {
  return box.size.dx * box.size.dy * box.size.dz;
}

/**
 * 盒子中心坐标（可能为小数）
 * @param {object} box
 * @returns {{x:number, y:number, z:number}}
 */
export function boxCenter(box) {
  return {
    x: box.origin.x + box.size.dx / 2,
    y: box.origin.y + box.size.dy / 2,
    z: box.origin.z + box.size.dz / 2,
  };
}

/**
 * 盒子最大角坐标（origin + size - 1，整数）
 * @param {object} box
 * @returns {{x:number, y:number, z:number}}
 */
export function boxMax(box) {
  return {
    x: box.origin.x + box.size.dx - 1,
    y: box.origin.y + box.size.dy - 1,
    z: box.origin.z + box.size.dz - 1,
  };
}
