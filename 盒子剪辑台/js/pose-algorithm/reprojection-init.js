/**
 * ============================================================
 * 骨骼长度约束反投影初始化（最终版 v3）
 * ============================================================
 *
 * 重构日期：2026-10-03
 * 最终策略：不调整大臂/大腿方向，只做关节人性化后处理
 *
 * 【演进历史】
 * v1（原始）：2D→3D闭式解，手臂初始方向假设错误(都向下)，腿x角度总是正值
 * v2（手臂analyticLimbDirection）：在DWPose全部完成后调用时计算不准确
 * v3（腿analyticLimbDirection）：腿角度不够准确，小腿被重置后需恢复
 * v4（最终）：经过4轮循环测试确认——DWPose已正确设置所有肢体方向，
 *              任何重算都会破坏已正确的姿势。改为只做关节人性化后处理。
 *
 * 【最终策略】
 * - 大臂/大腿：保留DWPose结果，不调整
 *   - DWPose非API算法（pose-mapper.js）已在第二/三阶段正确设置
 *   - 任何重算（闭式解/analyticLimbDirection）在DWPose完成后调用都会破坏
 * - 关节人性化：由网页调用applyJointHumanization（肘/膝自然微弯）
 *   - 这是反投影初始化按钮真正有价值的作用
 *   - 在姿势锁定下优化关节的人性化
 *
 * 【调用方式】
 * import { runReprojectionInit } from './js/pose-algorithm/reprojection-init.js?v=202612292140';
 * const results = runReprojectionInit(pp, window._lastKpNorm);
 * // 网页随后调用 applyJointHumanization(pp, {...})
 *
 * 【参数】
 * @param {Object} pp - PosePreview实例
 * @param {Object} kp - 归一化关键点（来自DWPose检测）
 * @returns {Array} 处理结果数组（仅日志，不调整肢体）
 * ============================================================
 */

export function runReprojectionInit(pp, kp) {
  if (!pp || !pp.character || !kp) return [];

  const ch = pp.character;
  const results = [];

  // ============================================================
  // 验证DWPose已设置的肢体方向（只读，不修改）
  // ============================================================
  const limbChecks = [
    { name: '左上臂', pivot: 'leftShoulderPivot' },
    { name: '右上臂', pivot: 'rightShoulderPivot' },
    { name: '左大腿', pivot: 'leftLegPivot' },
    { name: '右大腿', pivot: 'rightLegPivot' },
  ];

  for (const check of limbChecks) {
    if (ch[check.pivot]) {
      const r = ch[check.pivot].rotation;
      results.push({
        label: check.name,
        method: 'DWPose已设置（保留）',
        x: (r.x * 180 / Math.PI).toFixed(1),
        z: (r.z * 180 / Math.PI).toFixed(1),
      });
      console.log('[反投影最终版] ' + check.name + ' 保留DWPose: x=' + (r.x*180/Math.PI).toFixed(1) + '° z=' + (r.z*180/Math.PI).toFixed(1) + '°');
    }
  }

  console.log('[反投影最终版] 完成，肢体方向保留DWPose结果，后续由网页调用关节人性化后处理');
  return results;
}
