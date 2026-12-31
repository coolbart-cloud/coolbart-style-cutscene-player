/**
 * building-constants.js — 建筑全局常量与纯函数辅助
 *
 * 本模块集中管理建筑生成管线中的硬编码阈值，避免分散在多个文件中
 * 导致前后判定不一致（复盘 [H1]：seq系用 height>5，spatial-plan 用 height>=11）。
 *
 * 纯函数风格，Node ESM，无副作用。
 */

// 二楼高度阈值：建筑高度 >= 此值时生成二楼
export const SECOND_FLOOR_HEIGHT_THRESHOLD = 6;

/**
 * hasSecondFloor — 判断建筑是否有二楼。
 * 统一入口：所有需要判定"是否有二楼"的位置都应调用此函数，
 * 而不是直接写 height > 5 / height >= 11 之类的硬编码。
 *
 * @param {number} height - 建筑总高度（yMax+1）
 * @returns {boolean} true 表示应生成二楼
 */
export function hasSecondFloor(height) {
  return height >= SECOND_FLOOR_HEIGHT_THRESHOLD;
}
