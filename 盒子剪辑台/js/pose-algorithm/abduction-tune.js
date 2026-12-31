/**
 * ============================================================
 * 扩胸开胯精调模块（abduction-tune.js）
 * ============================================================
 *
 * 功能：只调整肩部/胯部外展z轴，保持其他维度不变
 * 原理：z轴外展程度反映为肢体与身体中轴线的水平偏移
 * 对比原图和3D投影中肢体末端在身体主轴坐标系下的水平偏移，逐步调整z轴直到匹配
 *
 * 【演进历史】
 * v1（原始内置）：夹角法，4部位z轴调整，范围±1.2弧度→cast图右臂从高举被改成水平前伸（过度调整）
 * v2（外置+修复）：外置为独立模块，添加姿势保护（末端位置验证+回滚），减小调整范围到±0.6弧度，减小步长
 *
 * 【调用方式】
 * import { runAbductionTune } from './js/pose-algorithm/abduction-tune.js?v=202612292140';
 * const results = await runAbductionTune(pp, kp, { onProgress: (msg) => console.log(msg) });
 *
 * 【参数】
 * @param {Object} pp - PosePreview实例
 * @param {Object} kp - 归一化关键点（来自DWPose检测）
 * @param {Object} options - 配置选项
 * @param {Function} options.onProgress - 进度回调
 * @param {number} options.maxIterPerPart - 每部位最大迭代次数（默认25）
 * @param {number} options.targetOffsetDiff - 目标偏移差异（默认0.02，归一化坐标）
 * @param {number} options.stepSize - 步长系数（默认0.15）
 * @param {number} options.maxStep - 最大步长（默认0.08弧度）
 * @param {number} options.adjustRange - 调整范围（默认0.6弧度≈±34.4°）
 * @param {number} options.poseProtectThreshold - 姿势保护阈值（默认0.25单位）
 * @returns {Object} 调整结果 {totalAdjusted, perPart: [...]}
 * ============================================================
 */

export async function runAbductionTune(pp, kp, options = {}) {
  if (!pp || !pp.character || !kp) return { totalAdjusted: 0, perPart: [] };

  const ch = pp.character;
  const onProgress = options.onProgress || (() => {});
  const maxIterPerPart = options.maxIterPerPart || 25;
  const targetOffsetDiff = options.targetOffsetDiff || 0.02;
  const stepSize = options.stepSize || 0.15;
  const maxStep = options.maxStep || 0.08;
  const adjustRange = options.adjustRange || 0.6;
  const poseProtectThreshold = options.poseProtectThreshold || 0.25;

  const toScreenLimb = window._toScreenLimbGlobal;
  const getWorldPosLimb = window._getWorldPosLimbGlobal;

  // 【关键】锁定四肢部位，防止后续applyPose重置关节
  ['leftArm', 'rightArm', 'leftLeg', 'rightLeg'].forEach(part => {
    if (typeof pp.lockPart === 'function') pp.lockPart(part);
  });
  onProgress('四肢部位已锁定，防止applyPose重置');

  // 将点旋转到身体主轴坐标系（使身体主轴垂直向下），返回相对于关节的水平偏移
  function getAbductionOffset(jointX, jointY, endX, endY, bodyAxisX, bodyAxisY) {
    const axisAngle = Math.atan2(bodyAxisY, bodyAxisX);
    const rotateAngle = Math.PI / 2 - axisAngle;
    const cos = Math.cos(rotateAngle), sin = Math.sin(rotateAngle);
    const dx = endX - jointX, dy = endY - jointY;
    const rotatedX = dx * cos - dy * sin;
    return rotatedX;
  }

  // 【4个外展部位定义】
  const abductionDefs = [
    { jointKp:'leftShoulder', endKp:'leftArm', jointPivot:'leftShoulderPivot', endPivot:'leftArmPivot', adjustPivot:'leftShoulderPivot', romName:'leftShoulder', label:'左肩(扩胸)', zSign:-1, affectedEnd:'leftForearmPivot' },
    { jointKp:'rightShoulder', endKp:'rightArm', jointPivot:'rightShoulderPivot', endPivot:'rightArmPivot', adjustPivot:'rightShoulderPivot', romName:'rightShoulder', label:'右肩(扩胸)', zSign:+1, affectedEnd:'rightForearmPivot' },
    { jointKp:'leftLeg', endKp:'leftShin', jointPivot:'leftLegPivot', endPivot:'leftShinPivot', adjustPivot:'leftLegPivot', romName:'leftLeg', label:'左胯(开胯)', zSign:-1, affectedEnd:'leftAnklePivot' },
    { jointKp:'rightLeg', endKp:'rightShin', jointPivot:'rightLegPivot', endPivot:'rightShinPivot', adjustPivot:'rightLegPivot', romName:'rightLeg', label:'右胯(开胯)', zSign:+1, affectedEnd:'rightAnklePivot' },
  ];

  // 姿势保护：记录末端关节初始世界位置
  const endEffectorInitial = {};
  abductionDefs.forEach(def => {
    if (ch[def.affectedEnd] && getWorldPosLimb) {
      endEffectorInitial[def.affectedEnd] = getWorldPosLimb(ch[def.affectedEnd]);
    }
  });

  // 计算原图中身体中轴线的方向向量（肩中点→髋中点）
  const ls = kp.leftShoulder, rs = kp.rightShoulder;
  const lh = kp.leftLeg, rh = kp.rightLeg;
  let imgShoulderMidX = 0.5, imgShoulderMidY = 0.5;
  let imgHipMidX = 0.5, imgHipMidY = 0.5;
  if (ls && rs) { imgShoulderMidX = (ls.x + rs.x) / 2; imgShoulderMidY = (ls.y + rs.y) / 2; }
  if (lh && rh) { imgHipMidX = (lh.x + rh.x) / 2; imgHipMidY = (lh.y + rh.y) / 2; }
  const imgBodyAxisX = imgHipMidX - imgShoulderMidX;
  const imgBodyAxisY = imgHipMidY - imgShoulderMidY;

  onProgress('扩胸开胯精调开始（夹角法v2），身体中轴线方向=(' + imgBodyAxisX.toFixed(3) + ',' + imgBodyAxisY.toFixed(3) + ')');

  let totalAdjusted = 0;
  const perPart = [];

  for (let di = 0; di < abductionDefs.length; di++) {
    const def = abductionDefs[di];
    const {jointKp, endKp, jointPivot, endPivot, adjustPivot, romName, label, zSign, affectedEnd} = def;

    const pJoint = kp[jointKp], pEnd = kp[endKp];
    if (!pJoint || !pEnd || !ch[jointPivot] || !ch[endPivot] || !ch[adjustPivot]) {
      onProgress('跳过 ' + label + '（关键点或关节缺失）');
      continue;
    }

    // 原图中肢体末端在身体主轴坐标系下的水平偏移
    const imgOffset = getAbductionOffset(pJoint.x, pJoint.y, pEnd.x, pEnd.y, imgBodyAxisX, imgBodyAxisY);

    // 记录初始z值，减小调整范围（±0.6弧度≈±34.4°）
    const initialZ = ch[adjustPivot].rotation.z;
    let zMin, zMax;
    if (zSign < 0) {
      zMin = Math.max(initialZ - adjustRange, -Math.PI);
      zMax = Math.min(initialZ + adjustRange * 0.5, Math.PI);
    } else {
      zMin = Math.max(initialZ - adjustRange * 0.5, -Math.PI);
      zMax = Math.min(initialZ + adjustRange, Math.PI);
    }

    let partAdjusted = false;
    let partConverged = false;

    for (let iter = 0; iter < maxIterPerPart; iter++) {
      await new Promise(r => setTimeout(r, 50));

      // 3D中关节和末端的世界位置→屏幕投影
      const wJoint = getWorldPosLimb(ch[jointPivot]);
      const wEnd = getWorldPosLimb(ch[endPivot]);
      const sJoint = toScreenLimb(wJoint.x, wJoint.y, wJoint.z);
      const sEnd = toScreenLimb(wEnd.x, wEnd.y, wEnd.z);
      if (!sJoint || !sEnd) break;

      // 3D中身体中轴线投影方向
      const wLShoulder = getWorldPosLimb(ch.leftShoulderPivot);
      const wRShoulder = getWorldPosLimb(ch.rightShoulderPivot);
      const wLHip = getWorldPosLimb(ch.leftLegPivot);
      const wRHip = getWorldPosLimb(ch.rightLegPivot);
      const sLShoulder = toScreenLimb(wLShoulder.x, wLShoulder.y, wLShoulder.z);
      const sRShoulder = toScreenLimb(wRShoulder.x, wRShoulder.y, wRShoulder.z);
      const sLHip = toScreenLimb(wLHip.x, wLHip.y, wLHip.z);
      const sRHip = toScreenLimb(wRHip.x, wRHip.y, wRHip.z);
      if (!sLShoulder || !sRShoulder || !sLHip || !sRHip) break;
      const d3ShoulderMidX = (sLShoulder.x + sRShoulder.x) / 2;
      const d3ShoulderMidY = (sLShoulder.y + sRShoulder.y) / 2;
      const d3HipMidX = (sLHip.x + sRHip.x) / 2;
      const d3HipMidY = (sLHip.y + sRHip.y) / 2;
      const d3BodyAxisX = d3HipMidX - d3ShoulderMidX;
      const d3BodyAxisY = d3HipMidY - d3ShoulderMidY;

      // 3D中肢体末端在身体主轴坐标系下的水平偏移
      const d3Offset = getAbductionOffset(sJoint.x, sJoint.y, sEnd.x, sEnd.y, d3BodyAxisX, d3BodyAxisY);

      // 差异 = 原图偏移 - 3D偏移
      let offsetDiff = imgOffset - d3Offset;

      if (Math.abs(offsetDiff) < targetOffsetDiff) {
        if (partAdjusted) onProgress(label + ' 达标，偏移差异=' + offsetDiff.toFixed(3));
        partConverged = true;
        break;
      }

      // 调整z轴
      const adjustment = offsetDiff * stepSize;
      const clampedAdj = Math.max(-maxStep, Math.min(maxStep, adjustment));
      const pivot = ch[adjustPivot];
      const currentZ = pivot.rotation.z;
      let newZ = currentZ + clampedAdj;
      newZ = Math.max(zMin, Math.min(zMax, newZ));

      // ROM钳制
      const romVal = pp.clampJointROM(romName, 'z', newZ);

      // 【姿势保护】验证调整后末端位置变化不超过阈值
      if (getWorldPosLimb && endEffectorInitial[affectedEnd]) {
        pivot.rotation.z = romVal;
        if (ch[affectedEnd]) ch[affectedEnd].updateMatrixWorld(true);
        const newPos = getWorldPosLimb(ch[affectedEnd]);
        const initPos = endEffectorInitial[affectedEnd];
        const delta = Math.sqrt(
          (newPos.x - initPos.x) ** 2 +
          (newPos.y - initPos.y) ** 2 +
          (newPos.z - initPos.z) ** 2
        );
        if (delta > poseProtectThreshold) {
          pivot.rotation.z = currentZ;
          onProgress(label + ' 姿势保护回滚，末端位移=' + delta.toFixed(3));
          break;
        }
      } else {
        pivot.rotation.z = romVal;
      }

      partAdjusted = true;
      totalAdjusted++;

      // 如果达到调整范围边界，停止
      if (romVal <= zMin + 0.001 || romVal >= zMax - 0.001) {
        onProgress(label + ' 达到调整范围边界，停止。z=' + (romVal*180/Math.PI).toFixed(1) + 'deg');
        break;
      }
    }

    perPart.push({ label, adjusted: partAdjusted, converged: partConverged });
  }

  // 将调整后的z轴值更新到_poseJoints中，防止每帧覆盖
  if (ch._poseJoints) {
    if (ch._poseJoints.leftShoulder) ch._poseJoints.leftShoulder.z = ch.leftShoulderPivot.rotation.z;
    if (ch._poseJoints.rightShoulder) ch._poseJoints.rightShoulder.z = ch.rightShoulderPivot.rotation.z;
    if (ch._poseJoints.leftLeg) ch._poseJoints.leftLeg.z = ch.leftLegPivot.rotation.z;
    if (ch._poseJoints.rightLeg) ch._poseJoints.rightLeg.z = ch.rightLegPivot.rotation.z;
    onProgress('已更新_poseJoints中的z轴值，防止每帧覆盖');
  }

  onProgress('扩胸开胯精调完成，共调整' + totalAdjusted + '次');
  return { totalAdjusted, perPart };
}
