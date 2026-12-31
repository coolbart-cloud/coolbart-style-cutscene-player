/**
 * ============================================================
 * 四肢微调模块（limb-tune.js）
 * ============================================================
 *
 * 功能：根据原图2D肢体角度与3D投影角度的差异，逐肢迭代微调关节
 * 策略：逐肢独立调整 + ROM钳制 + 主干约束 + 姿势保护
 *
 * 【演进历史】
 * v1（原始内置）：8肢体逐肢迭代，z轴无左右取反→左臂高举等负效果
 * v2（zSign修复）：添加zSign字段，左侧关节z轴取反→jump图正常，但kick/stand仍有负效果
 * v3（外置+修复）：外置为独立模块，添加姿势保护验证，优化迭代策略
 *
 * 【调用方式】
 * import { runLimbTune } from './js/pose-algorithm/limb-tune.js?v=202612292140';
 * const results = await runLimbTune(pp, kp, { onProgress: (msg) => console.log(msg) });
 *
 * 【参数】
 * @param {Object} pp - PosePreview实例
 * @param {Object} kp - 归一化关键点（来自DWPose检测）
 * @param {Object} options - 配置选项
 * @param {Function} options.onProgress - 进度回调
 * @param {number} options.maxIterPerLimb - 每肢最大迭代次数（默认20）
 * @param {number} options.targetAngleDiff - 目标角度差异（度，默认6）
 * @param {number} options.stepSize - 步长系数（默认0.015弧度/度）
 * @param {number} options.maxStep - 最大步长（默认0.04弧度）
 * @returns {Object} 调整结果 {totalAdjusted, perLimb: [...]}
 * ============================================================
 */

export async function runLimbTune(pp, kp, options = {}) {
  if (!pp || !pp.character || !kp) return { totalAdjusted: 0, perLimb: [] };

  const ch = pp.character;
  const onProgress = options.onProgress || (() => {});
  const maxIterPerLimb = options.maxIterPerLimb || 20;
  const targetAngleDiff = options.targetAngleDiff || 6;
  const stepSize = options.stepSize || 0.015;
  const maxStep = options.maxStep || 0.04;

  // 全局辅助函数
  const toScreenLimb = window._toScreenLimbGlobal;
  const getWorldPosLimb = window._getWorldPosLimbGlobal;

  // 【逐肢定义】每个肢体独立调整
  // zSign: z轴调整方向符号（左侧关节z轴正方向与屏幕左侧相反，需取反）
  // poseProtect: 是否启用姿势保护（调整后验证末端位置变化不超过阈值）
  const limbDefs = [
    {kpA:'leftShoulder',kpB:'leftArm',pivotA:'leftShoulderPivot',pivotB:'leftArmPivot',adjustPivot:'leftShoulderPivot',romName:'leftShoulder',label:'左上臂',axes:['z','x'],zSign:-1,poseProtect:true},
    {kpA:'leftArm',kpB:'leftForearm',pivotA:'leftArmPivot',pivotB:'leftForearmPivot',adjustPivot:'leftArmPivot',romName:'leftArm',label:'左前臂',axes:['x'],zSign:1,poseProtect:false},
    {kpA:'rightShoulder',kpB:'rightArm',pivotA:'rightShoulderPivot',pivotB:'rightArmPivot',adjustPivot:'rightShoulderPivot',romName:'rightShoulder',label:'右上臂',axes:['z','x'],zSign:1,poseProtect:true},
    {kpA:'rightArm',kpB:'rightForearm',pivotA:'rightArmPivot',pivotB:'rightForearmPivot',adjustPivot:'rightArmPivot',romName:'rightArm',label:'右前臂',axes:['x'],zSign:1,poseProtect:false},
    {kpA:'leftLeg',kpB:'leftShin',pivotA:'leftLegPivot',pivotB:'leftShinPivot',adjustPivot:'leftLegPivot',romName:'leftLeg',label:'左大腿',axes:['z','x'],zSign:-1,poseProtect:true},
    {kpA:'leftShin',kpB:'leftAnkle',pivotA:'leftShinPivot',pivotB:'leftAnklePivot',adjustPivot:'leftShinPivot',romName:'leftShin',label:'左小腿',axes:['x'],zSign:1,poseProtect:false},
    {kpA:'rightLeg',kpB:'rightShin',pivotA:'rightLegPivot',pivotB:'rightShinPivot',adjustPivot:'rightLegPivot',romName:'rightLeg',label:'右大腿',axes:['z','x'],zSign:1,poseProtect:true},
    {kpA:'rightShin',kpB:'rightAnkle',pivotA:'rightShinPivot',pivotB:'rightAnklePivot',adjustPivot:'rightShinPivot',romName:'rightShin',label:'右小腿',axes:['x'],zSign:1,poseProtect:false},
  ];

  // 保存主干关节初始角度（约束）
  const trunkJoints = ['waistPivot','bodyPivot','neckPivot','headPivot'];
  const trunkInitial = {};
  trunkJoints.forEach(j => { if (ch[j]) trunkInitial[j] = ch[j].rotation.x; });

  // 姿势保护：记录末端关节初始世界位置
  const endEffectors = ['leftForearmPivot','rightForearmPivot','leftAnklePivot','rightAnklePivot'];
  const endEffectorInitial = {};
  endEffectors.forEach(name => {
    if (ch[name] && getWorldPosLimb) {
      endEffectorInitial[name] = getWorldPosLimb(ch[name]);
    }
  });

  onProgress('四肢微调开始：逐肢独立调整 + ROM钳制 + 主干约束 + 姿势保护');

  let totalAdjusted = 0;
  const perLimb = [];

  for (let li = 0; li < limbDefs.length; li++) {
    const def = limbDefs[li];
    const {kpA,kpB,pivotA,pivotB,adjustPivot,romName,label,axes} = def;
    const pa = kp[kpA], pb = kp[kpB];

    if (!pa || !pb || !ch[pivotA] || !ch[pivotB] || !ch[adjustPivot]) {
      onProgress('跳过 ' + label + '（关键点或关节缺失）');
      continue;
    }

    // 原图肢体角度（固定参考）
    const imgAngle = Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180 / Math.PI;
    let limbAdjustedCount = 0;
    let limbConverged = false;

    // 对每个轴分别调整
    for (let axisIdx = 0; axisIdx < axes.length; axisIdx++) {
      const axis = axes[axisIdx];

      for (let iter = 0; iter < maxIterPerLimb; iter++) {
        await new Promise(r => setTimeout(r, 50));

        // 3D肢体投影角度
        const wa = getWorldPosLimb(ch[pivotA]);
        const wb = getWorldPosLimb(ch[pivotB]);
        const sa = toScreenLimb(wa.x, wa.y, wa.z);
        const sb = toScreenLimb(wb.x, wb.y, wb.z);
        if (!sa || !sb) break;
        const d3Angle = Math.atan2(sb.y - sa.y, sb.x - sa.x) * 180 / Math.PI;

        let angleDiff = imgAngle - d3Angle;
        while (angleDiff > 180) angleDiff -= 360;
        while (angleDiff < -180) angleDiff += 360;

        if (Math.abs(angleDiff) < targetAngleDiff) {
          if (limbAdjustedCount > 0) {
            onProgress(label + '(' + axis + '轴) 达标，差异=' + angleDiff.toFixed(1) + 'deg');
          }
          limbConverged = true;
          break;
        }

        // 调整关节（自适应步长：差异大时步长大，差异小时步长小）
        let adjustment = angleDiff * stepSize;
        if (axis === 'z') adjustment = adjustment * (def.zSign || 1);
        const clampedAdj = Math.max(-maxStep, Math.min(maxStep, adjustment));
        const pivot = ch[adjustPivot];
        const currentVal = pivot.rotation[axis];
        const newVal = currentVal + clampedAdj;

        // ROM钳制
        const romVal = pp.clampJointROM(romName, axis, newVal);

        // 姿势保护：如果启用，验证调整后末端位置变化不超过阈值
        if (def.poseProtect && getWorldPosLimb) {
          pivot.rotation[axis] = romVal;
          // 验证受影响的末端关节
          const affectedEnd = (label.includes('臂') && label.includes('上')) ?
            (label.includes('左') ? 'leftForearmPivot' : 'rightForearmPivot') :
            (label.includes('腿') && label.includes('大')) ?
            (label.includes('左') ? 'leftAnklePivot' : 'rightAnklePivot') : null;

          // 强制更新世界矩阵（修改rotation后子对象世界位置不会立即更新）
          if (affectedEnd && ch[affectedEnd]) ch[affectedEnd].updateMatrixWorld(true);

          if (affectedEnd && endEffectorInitial[affectedEnd]) {
            const newPos = getWorldPosLimb(ch[affectedEnd]);
            const initPos = endEffectorInitial[affectedEnd];
            const delta = Math.sqrt(
              (newPos.x - initPos.x) ** 2 +
              (newPos.y - initPos.y) ** 2 +
              (newPos.z - initPos.z) ** 2
            );
            // 阈值：0.25单位（大约肢体长度的5%），严格保护姿势
            if (delta > 0.25) {
              // 回滚此次调整
              pivot.rotation[axis] = currentVal;
              onProgress(label + '(' + axis + '轴) 姿势保护回滚，末端位移=' + delta.toFixed(3));
              break;
            }
          }
        } else {
          pivot.rotation[axis] = romVal;
        }

        limbAdjustedCount++;
        totalAdjusted++;
      }
    }

    perLimb.push({ label, adjusted: limbAdjustedCount, converged: limbConverged });

    // 强制恢复主干约束
    trunkJoints.forEach(j => {
      if (ch[j] && trunkInitial[j] !== undefined) ch[j].rotation.x = trunkInitial[j];
    });
  }

  onProgress('四肢微调完成，共调整' + totalAdjusted + '次');
  return { totalAdjusted, perLimb };
}
