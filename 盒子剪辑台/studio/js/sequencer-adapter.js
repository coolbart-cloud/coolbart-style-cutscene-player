/**
 * sequencer-adapter.js — 顺序构建管线输出适配器
 * 将sequencer的字符串方块类型转换为validator能理解的数字BlockType。
 * 纯函数，只做加法。
 */
import { STRING_ID_MAP } from './block-mapper.js?v=202612292140';

/**
 * 将sequencer输出的字符串类型方块数组转换为数字BlockType数组。
 * 未在映射表中的字符串类型保持不变（validator会忽略）。
 * @param {Array} blocks - sequencer输出的方块数组 [{x,y,z,type}]
 * @returns {Array} 转换后的方块数组
 */
export function adaptForValidator(blocks) {
  return blocks.map(b => {
    if (typeof b.type === 'string' && STRING_ID_MAP[b.type] != null) {
      return { ...b, type: STRING_ID_MAP[b.type] };
    }
    return b;
  });
}
