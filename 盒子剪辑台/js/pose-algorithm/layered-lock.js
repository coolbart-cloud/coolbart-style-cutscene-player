/**
 * 分层锁定模块 — 姿势固定下的关节人性化调整
 * 
 * 核心思想：在非API算法完成姿势识别后，将关节分为三层锁定：
 * - L0 完全锁定：姿势骨架（waist/body/neck/head），任何调整都不改变
 * - L1 半锁定：大臂/大腿根部（shoulder/leg），只允许微调（×0.3系数，±15°上限）
 * - L2 可调整：四肢远端（arm/forearm/shin/ankle），允许在ROM内自由调整
 * 
 * 同时提供：
 * - 中性姿势软约束（借鉴QuickIK的neutral_weight机制）
 * - 方向硬约束验证（forearm.x≤0, shin.x≥0）
 * - 姿势保护验证（身体轴/大臂方向偏差回滚）
 * 
 * 依赖：无（纯数据处理，不依赖THREE或全局状态）
 */

// ===== 分层锁定配置 =====
export const LOCK_LEVELS = {
  L0_LOCKED: 'L0',      // 完全锁定
  L1_SEMI: 'L1',         // 半锁定（微调）
  L2_FREE: 'L2',         // 可调整
};

// 每个关节的锁定层级
export const JOINT_LOCK_CONFIG = {
  // L0 完全锁定：姿势骨架
  waist: LOCK_LEVELS.L0_LOCKED,
  body: LOCK_LEVELS.L0_LOCKED,
  neck: LOCK_LEVELS.L0_LOCKED,
  head: LOCK_LEVELS.L0_LOCKED,
  // L1 半锁定：大臂/大腿根部
  leftShoulder: LOCK_LEVELS.L1_SEMI,
  rightShoulder: LOCK_LEVELS.L1_SEMI,
  leftLeg: LOCK_LEVELS.L1_SEMI,
  rightLeg: LOCK_LEVELS.L1_SEMI,
  // L2 可调整：四肢远端
  leftArm: LOCK_LEVELS.L2_FREE,
  rightArm: LOCK_LEVELS.L2_FREE,
  leftForearm: LOCK_LEVELS.L2_FREE,
  rightForearm: LOCK_LEVELS.L2_FREE,
  leftWrist: LOCK_LEVELS.L2_FREE,
  rightWrist: LOCK_LEVELS.L2_FREE,
  leftShin: LOCK_LEVELS.L2_FREE,
  rightShin: LOCK_LEVELS.L2_FREE,
  leftAnkle: LOCK_LEVELS.L2_FREE,
  rightAnkle: LOCK_LEVELS.L2_FREE,
};

// L1半锁定的调整系数和上限
export const L1_CONFIG = {
  scaleFactor: 0.3,       // 调整量乘以0.3
  maxDeltaDeg: 15,        // 单轴最大调整15°
  maxDeltaRad: 15 * Math.PI / 180,
};

// ===== 中性姿势配置（借鉴QuickIK neutral pose）=====
// 每个关节的"自然"角度（弧度），调整后会被拉向这个角度
export const NEUTRAL_POSE = {
  waist:   { x: 0, y: 0, z: 0 },
  body:    { x: 0, y: 0, z: 0 },
  neck:    { x: 0, y: 0, z: 0 },
  head:    { x: 0, y: 0, z: 0 },
  leftShoulder:  { x: 0, y: 0, z: 0 },
  rightShoulder: { x: 0, y: 0, z: 0 },
  leftArm:   { x: 0, y: 0, z: 0 },
  rightArm:  { x: 0, y: 0, z: 0 },
  leftForearm:  { x: -0.5, y: 0, z: 0 },  // 肘部自然微弯约-30°
  rightForearm: { x: -0.5, y: 0, z: 0 },
  leftWrist:  { x: 0, y: 0, z: 0 },
  rightWrist: { x: 0, y: 0, z: 0 },
  leftLeg:   { x: 0, y: 0, z: 0 },
  rightLeg:  { x: 0, y: 0, z: 0 },
  leftShin:  { x: 0.35, y: 0, z: 0 },  // 膝盖自然微弯约20°
  rightShin: { x: 0.35, y: 0, z: 0 },
  leftAnkle:  { x: 0, y: 0, z: 0 },
  rightAnkle: { x: 0, y: 0, z: 0 },
};

// 每个关节被中性姿势拉回的强度（0=不拉回，1=完全拉回）
// 借鉴QuickIK的weight_scaler
export const NEUTRAL_WEIGHT = {
  waist: 0, body: 0, neck: 0, head: 0,  // L0不应用
  leftShoulder: 0.1, rightShoulder: 0.1,  // L1弱拉回
  leftLeg: 0.1, rightLeg: 0.1,
  leftArm: 0.15, rightArm: 0.15,          // L2中等拉回
  leftForearm: 0.3, rightForearm: 0.3,    // 肘部强拉回（防止过度伸直）
  leftWrist: 0.2, rightWrist: 0.2,
  leftShin: 0.3, rightShin: 0.3,          // 膝盖强拉回
  leftAnkle: 0.2, rightAnkle: 0.2,
};

// ===== 方向硬约束（人体生理限制）=====
// 调整后必须满足的条件，违反则该关节回滚
export const DIRECTION_CONSTRAINTS = {
  leftForearm:  { x: { max: 0 } },   // 肘部x≤0（只能向后弯）
  rightForearm: { x: { max: 0 } },
  leftShin:     { x: { min: 0 } },   // 膝盖x≥0（只能向前弯）
  rightShin:    { x: { min: 0 } },
};

/**
 * 应用分层锁定的增量调整
 * 
 * @param {Object} currentJoints - 当前关节角度 {jointName: {x,y,z}}
 * @param {Object} deltaJoints - API建议的增量调整 {jointName: {x,y,z}}
 * @param {Object} options - 可选配置 {applyNeutral: true, neutralWeightScale: 1.0}
 * @returns {Object} {newJoints, applied: {jointName: {level, delta, final}}, rollbacks: [jointName]}
 */
export function applyLayeredDelta(currentJoints, deltaJoints, options = {}) {
  const applyNeutral = options.applyNeutral !== false;
  const neutralScale = options.neutralWeightScale || 1.0;
  
  const newJoints = {};
  const applied = {};
  const rollbacks = [];
  
  for (const jointName of Object.keys(currentJoints)) {
    const current = currentJoints[jointName] || { x: 0, y: 0, z: 0 };
    const delta = deltaJoints[jointName] || { x: 0, y: 0, z: 0 };
    const level = JOINT_LOCK_CONFIG[jointName] || LOCK_LEVELS.L2_FREE;
    
    let final = { x: current.x, y: current.y, z: current.z };
    let actualDelta = { x: 0, y: 0, z: 0 };
    
    if (level === LOCK_LEVELS.L0_LOCKED) {
      // L0：完全锁定，不应用任何调整
      actualDelta = { x: 0, y: 0, z: 0 };
    } else if (level === LOCK_LEVELS.L1_SEMI) {
      // L1：半锁定，调整量×0.3，单轴上限±15°
      for (const axis of ['x', 'y', 'z']) {
        let d = (delta[axis] || 0) * L1_CONFIG.scaleFactor;
        d = Math.max(-L1_CONFIG.maxDeltaRad, Math.min(L1_CONFIG.maxDeltaRad, d));
        actualDelta[axis] = d;
        final[axis] = current[axis] + d;
      }
    } else {
      // L2：可调整，直接应用delta
      for (const axis of ['x', 'y', 'z']) {
        actualDelta[axis] = delta[axis] || 0;
        final[axis] = current[axis] + (delta[axis] || 0);
      }
    }
    
    // 中性姿势软约束（只对L2应用，L1/L0不应用）
    if (applyNeutral && level === LOCK_LEVELS.L2_FREE) {
      const neutral = NEUTRAL_POSE[jointName];
      const weight = (NEUTRAL_WEIGHT[jointName] || 0) * neutralScale;
      if (neutral && weight > 0) {
        for (const axis of ['x', 'y', 'z']) {
          final[axis] = final[axis] + (neutral[axis] - final[axis]) * weight;
        }
      }
    }
    
    // 方向硬约束验证（违反则回滚该关节）
    const constraint = DIRECTION_CONSTRAINTS[jointName];
    let violated = false;
    if (constraint) {
      for (const axis of Object.keys(constraint)) {
        const c = constraint[axis];
        if (c.min != null && final[axis] < c.min) violated = true;
        if (c.max != null && final[axis] > c.max) violated = true;
      }
    }
    
    if (violated) {
      rollbacks.push(jointName);
      final = { x: current.x, y: current.y, z: current.z };
      actualDelta = { x: 0, y: 0, z: 0 };
    }
    
    newJoints[jointName] = final;
    applied[jointName] = {
      level,
      delta: actualDelta,
      final: final,
      rolledBack: violated,
    };
  }
  
  return { newJoints, applied, rollbacks };
}

/**
 * 姿势保护验证 — 检查调整后身体轴和大臂方向是否在允许偏差内
 * 
 * @param {Object} beforeJoints - 调整前关节角度
 * @param {Object} afterJoints - 调整后关节角度
 * @param {Object} thresholds - 偏差阈值 {bodyAxisDeg: 5, limbDirDeg: 10}
 * @returns {Object} {passed, violations: [{joint, axis, beforeDeg, afterDeg, diffDeg}]}
 */
export function validatePoseProtection(beforeJoints, afterJoints, thresholds = {}) {
  const bodyAxisThreshold = (thresholds.bodyAxisDeg || 5) * Math.PI / 180;
  const limbDirThreshold = (thresholds.limbDirDeg || 10) * Math.PI / 180;
  
  const violations = [];
  
  // 检查L0关节（身体轴）
  for (const jointName of ['waist', 'body', 'neck', 'head']) {
    const before = beforeJoints[jointName] || { x: 0, y: 0, z: 0 };
    const after = afterJoints[jointName] || { x: 0, y: 0, z: 0 };
    for (const axis of ['x', 'y', 'z']) {
      const diff = Math.abs(after[axis] - before[axis]);
      if (diff > bodyAxisThreshold) {
        violations.push({
          joint: jointName, axis,
          beforeDeg: before[axis] * 180 / Math.PI,
          afterDeg: after[axis] * 180 / Math.PI,
          diffDeg: diff * 180 / Math.PI,
          threshold: 'bodyAxis',
        });
      }
    }
  }
  
  // 检查L1关节（大臂/大腿根部）
  for (const jointName of ['leftShoulder', 'rightShoulder', 'leftLeg', 'rightLeg']) {
    const before = beforeJoints[jointName] || { x: 0, y: 0, z: 0 };
    const after = afterJoints[jointName] || { x: 0, y: 0, z: 0 };
    for (const axis of ['x', 'z']) {  // 主要检查x（前后）和z（外展）
      const diff = Math.abs(after[axis] - before[axis]);
      if (diff > limbDirThreshold) {
        violations.push({
          joint: jointName, axis,
          beforeDeg: before[axis] * 180 / Math.PI,
          afterDeg: after[axis] * 180 / Math.PI,
          diffDeg: diff * 180 / Math.PI,
          threshold: 'limbDir',
        });
      }
    }
  }
  
  return {
    passed: violations.length === 0,
    violations,
  };
}

/**
 * 从PosePreview实例提取当前关节角度（用于分层锁定的输入）
 * 
 * @param {Object} posePreview - PosePreview实例
 * @returns {Object} {jointName: {x,y,z}}
 */
export function extractCurrentJoints(posePreview) {
  if (!posePreview || !posePreview.character) return {};
  const ch = posePreview.character;
  const jointNames = [
    'waistPivot', 'bodyPivot', 'neckPivot', 'headPivot',
    'leftShoulderPivot', 'rightShoulderPivot',
    'leftArmPivot', 'rightArmPivot',
    'leftForearmPivot', 'rightForearmPivot',
    'leftWristPivot', 'rightWristPivot',
    'leftLegPivot', 'rightLegPivot',
    'leftShinPivot', 'rightShinPivot',
    'leftAnklePivot', 'rightAnklePivot',
  ];
  const result = {};
  for (const pivotName of jointNames) {
    const pivot = ch[pivotName];
    if (pivot && pivot.rotation) {
      const jointName = pivotName.replace('Pivot', '');
      result[jointName] = {
        x: pivot.rotation.x,
        y: pivot.rotation.y,
        z: pivot.rotation.z,
      };
    }
  }
  return result;
}

/**
 * 将关节角度应用回PosePreview实例
 * 
 * @param {Object} posePreview - PosePreview实例
 * @param {Object} joints - 关节角度 {jointName: {x,y,z}}
 */
export function applyJointsToPreview(posePreview, joints) {
  if (!posePreview || !posePreview.character) return;
  const ch = posePreview.character;
  for (const jointName of Object.keys(joints)) {
    const pivotName = jointName + 'Pivot';
    const pivot = ch[pivotName];
    if (pivot && pivot.rotation) {
      const j = joints[jointName];
      pivot.rotation.x = j.x || 0;
      pivot.rotation.y = j.y || 0;
      pivot.rotation.z = j.z || 0;
    }
  }
}

/**
 * 关节人性化后处理（通用，适用于所有微调按钮）
 * 在姿势调整完成后，对L2关节应用中性软约束+方向硬约束
 * 【姿势锁定】修改前后对比末端（手腕/脚踝）世界坐标，超出阈值则回滚
 * 
 * @param {Object} posePreview - PosePreview实例
 * @param {Object} options - 可选配置 {neutralScale: 0.3, applyTo: ['forearm','shin'], endEffectorThreshold: 0.05}
 * @returns {Object} {applied: [jointName], rollbacks: [jointName], poseLocked: boolean}
 */
export function applyJointHumanization(posePreview, options = {}) {
  if (!posePreview || !posePreview.character) return { applied: [], rollbacks: [], poseLocked: true };
  
  const neutralScale = options.neutralScale || 0.3;
  const applyTo = options.applyTo || ['forearm', 'shin']; // 默认只对肘/膝应用
  const endEffectorThreshold = options.endEffectorThreshold || 0.05; // 末端位置变化阈值（相对肢体链长度）
  
  const ch = posePreview.character;
  const currentJoints = extractCurrentJoints(posePreview);
  const applied = [];
  const rollbacks = [];
  
  // 【姿势锁定】记录修改前所有末端关节的世界坐标
  const endEffectors = {
    leftForearm: 'leftWristPivot',
    rightForearm: 'rightWristPivot',
    leftShin: 'leftAnklePivot',
    rightShin: 'rightAnklePivot',
  };
  const origEndPositions = {};
  for (const [joint, pivotName] of Object.entries(endEffectors)) {
    const pivot = ch[pivotName];
    if (pivot) {
      const pos = pivot.position.clone();
      pivot.getWorldPosition(pos);
      origEndPositions[joint] = { x: pos.x, y: pos.y, z: pos.z };
    }
  }
  
  // 计算肢体链长度（用于归一化阈值）
  const limbLengths = {};
  for (const joint of Object.keys(endEffectors)) {
    const side = joint.startsWith('left') ? 'left' : 'right';
    const isArm = joint.includes('Forearm');
    const proximal = isArm ? ch[side + 'ArmPivot'] : ch[side + 'LegPivot'];
    const distal = ch[endEffectors[joint]];
    if (proximal && distal) {
      const pPos = proximal.position.clone();
      const dPos = distal.position.clone();
      proximal.getWorldPosition(pPos);
      distal.getWorldPosition(dPos);
      limbLengths[joint] = Math.sqrt(
        Math.pow(dPos.x - pPos.x, 2) + 
        Math.pow(dPos.y - pPos.y, 2) + 
        Math.pow(dPos.z - pPos.z, 2)
      );
    }
  }
  
  for (const jointName of Object.keys(currentJoints)) {
    // 只对L2关节应用
    const level = JOINT_LOCK_CONFIG[jointName];
    if (level !== LOCK_LEVELS.L2_FREE) continue;
    
    // 只对指定类型应用
    const jointType = jointName.replace(/left|right/i, '').toLowerCase();
    if (!applyTo.some(t => jointType.includes(t))) continue;
    
    const current = currentJoints[jointName];
    const neutral = NEUTRAL_POSE[jointName];
    const weight = (NEUTRAL_WEIGHT[jointName] || 0) * neutralScale;
    
    if (!neutral || weight <= 0) continue;
    
    let final = { x: current.x, y: current.y, z: current.z };
    
    // 中性软约束（只对有中性值的轴应用）
    for (const axis of ['x', 'y', 'z']) {
      if (neutral[axis] !== 0) {
        final[axis] = final[axis] + (neutral[axis] - final[axis]) * weight;
      }
    }
    
    // 方向硬约束验证
    const constraint = DIRECTION_CONSTRAINTS[jointName];
    let violated = false;
    if (constraint) {
      for (const axis of Object.keys(constraint)) {
        const c = constraint[axis];
        if (c.min != null && final[axis] < c.min) violated = true;
        if (c.max != null && final[axis] > c.max) violated = true;
      }
    }
    
    if (violated) {
      rollbacks.push(jointName + '(方向约束)');
      continue;
    }
    
    // 应用到3D预览
    const pivotName = jointName + 'Pivot';
    const pivot = ch[pivotName];
    if (pivot && pivot.rotation) {
      // 记录修改前的旋转，用于回滚
      const origRot = { x: pivot.rotation.x, y: pivot.rotation.y, z: pivot.rotation.z };
      
      pivot.rotation.x = final.x;
      pivot.rotation.y = final.y;
      pivot.rotation.z = final.z;
      
      // 【姿势锁定】验证末端位置变化
      const endPivotName = endEffectors[jointName];
      if (endPivotName && origEndPositions[jointName] && limbLengths[jointName]) {
        const endPivot = ch[endPivotName];
        if (endPivot) {
          const newPos = endPivot.position.clone();
          endPivot.getWorldPosition(newPos);
          const orig = origEndPositions[jointName];
          const delta = Math.sqrt(
            Math.pow(newPos.x - orig.x, 2) + 
            Math.pow(newPos.y - orig.y, 2) + 
            Math.pow(newPos.z - orig.z, 2)
          );
          const relativeDelta = delta / limbLengths[jointName];
          
          if (relativeDelta > endEffectorThreshold) {
            // 末端位置变化过大，回滚
            pivot.rotation.x = origRot.x;
            pivot.rotation.y = origRot.y;
            pivot.rotation.z = origRot.z;
            rollbacks.push(jointName + '(姿势锁定:' + (relativeDelta*100).toFixed(1) + '%)');
            console.log('[关节人性化] ' + jointName + ' 回滚：末端位置变化' + (relativeDelta*100).toFixed(1) + '% > 阈值' + (endEffectorThreshold*100) + '%');
            continue;
          }
        }
      }
      
      applied.push(jointName);
    }
  }
  
  console.log('[关节人性化] 后处理完成。应用:', applied.join(','), '回滚:', rollbacks.join(','));
  return { applied, rollbacks, poseLocked: true };
}
