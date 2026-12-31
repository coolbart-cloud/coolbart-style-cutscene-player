/**
 * Pose Mapper — 2D关键点到3D骨骼映射模块
 * 
 * 职责：将DWPose 2D关键点映射为3D骨骼rotation
 * 包含：坐标系转换、分析合成算法、比例因子估计
 * 
 * 依赖：THREE（Three.js）
 * 注意：此模块只包含纯数学函数，不依赖全局状态
 *       所有需要的数据通过参数传入
 */

import * as THREE from '../../vendor/three.module.js';

/**
 * 【3D参考系转换】DWPose角度相对画面垂直(世界y轴)，3D引擎相对身体主轴
 * 当身体轴不垂直时(后仰/前倾/左右倾)，必须把世界坐标系肢体向量转换到身体局部坐标系，
 * 否则直接映射会导致参考系错乱——本来向前的手臂变成向上。
 * 
 * @param {number} angleX - DWPose前屈角（相对世界垂直）
 * @param {number} angleZ - DWPose外展角
 * @param {Object} refPivot - 参考pivot（身体轴pivot）
 * @returns {Object} {x: localAngleX, z: angleZ}
 */
export function convertWorldToBodyAngles(angleX, angleZ, refPivot) {
  // 前屈角3D参考系转换：DWPose angleX相对世界垂直，3D引擎相对身体主轴
  // 简单有效近似：localAngleX = angleX + refPivot.rotation.x
  // 验证：DWPose 93°前屈 + body.x=-34°后仰 = 59°局部前屈（手动向量计算验证一致）
  // 外展角不做转换（左右方向已验证正确，不受身体前后倾斜影响）
  refPivot.updateWorldMatrix(true, false);
  const refX = refPivot.rotation.x;  // 正值=前屈, 负值=后仰
  const localAngleX = angleX + refX;
  return { x: localAngleX, z: angleZ };
}

/**
 * 【分析合成核心】从2D关键点+骨骼长度约束反推3D方向
 * 
 * 算法原理：
 * 1. 从2D关键点计算肢体2D方向和长度
 * 2. 通过比例因子K将2D长度转换为世界单位
 * 3. 用cosθ = l2dWorld/l3d限制前后倾斜程度（避免肢体过度向前/向后）
 * 4. 构造3D目标方向向量（xy平面来自2D方向，z分量由cosθ约束）
 * 5. 用四元数将restDir(0,-1,0)旋转到targetDir
 * 6. 转换为父骨骼局部坐标系的四元数
 * 
 * 注意：此函数不调用updateMatrixWorld，由调用方在开头统一调用
 * 
 * @param {Object} kp - 归一化关键点 {head:{x,y}, neck:{x,y}, ...}
 * @param {string} startKey - 起点关键点名称
 * @param {string} endKey - 终点关键点名称
 * @param {Object} startPivot - 起点3D骨骼pivot
 * @param {Object} endPivot - 终点3D骨骼pivot
 * @param {Object} parentPivot - 父骨骼pivot
 * @param {Object} pp - PosePreview实例（用于getJointWorldPos）
 * @param {number} K - 比例因子（2D→3D世界单位）
 * @param {number} cosMin - cosθ下限（默认0.92，限制前后倾斜）
 * @param {number} zSign - z分量符号（1=向前，-1=向后）
 * @returns {Object|null} {cosTheta, zMag, dir: targetDir} 或null
 */
export function analyticLimbDirection(kp, startKey, endKey, startPivot, endPivot, parentPivot, pp, K, cosMin, zSign) {
  if (!kp[startKey] || !kp[endKey] || !startPivot || !endPivot) return null;
  const dx2d = kp[endKey].x - kp[startKey].x;
  const dy2d = kp[endKey].y - kp[startKey].y;
  const l2d = Math.sqrt(dx2d*dx2d + dy2d*dy2d);
  if (l2d < 0.001) return null;
  const l2dWorld = l2d * K;
  const p1 = pp.getJointWorldPos(startPivot);
  const p2 = pp.getJointWorldPos(endPivot);
  const l3d = Math.sqrt((p1.x-p2.x)**2 + (p1.y-p2.y)**2 + (p1.z-p2.z)**2);
  if (l3d < 0.001) return null;
  const cm = cosMin || 0.92;
  const zs = zSign || 1;
  const cosTheta = Math.min(0.95, Math.max(cm, l2dWorld / l3d));
  const zMag = Math.sqrt(Math.max(0, 1 - cosTheta*cosTheta));
  const nx = dx2d / l2d;
  const ny = -dy2d / l2d;  // 3D中y向上为正
  const targetDir = new THREE.Vector3(nx * cosTheta, ny * cosTheta, zs * zMag).normalize();
  const restDir = new THREE.Vector3(0, -1, 0);
  const worldQ = new THREE.Quaternion().setFromUnitVectors(restDir, targetDir);
  const parentQ = new THREE.Quaternion();
  parentPivot.getWorldQuaternion(parentQ);
  const localQ = parentQ.clone().invert().multiply(worldQ);
  startPivot.quaternion.copy(localQ);
  return {cosTheta, zMag, dir: targetDir};
}

/**
 * 【比例因子估计】通过身体躯干2D/3D长度比估计K
 * 
 * K = 3D躯干长度 / 2D躯干长度
 * 用于将2D关键点的像素距离转换为3D世界单位距离
 * 
 * @param {Object} kp - 归一化关键点
 * @param {Object} ch - 角色对象（包含各个pivot）
 * @param {Object} pp - PosePreview实例
 * @returns {number} 比例因子K
 */
export function estimateK(kp, ch, pp) {
  if (!kp.leftShoulder || !kp.rightShoulder || !kp.leftLeg || !kp.rightLeg) return 1.0;
  const shCx = (kp.leftShoulder.x + kp.rightShoulder.x) / 2;
  const shCy = (kp.leftShoulder.y + kp.rightShoulder.y) / 2;
  const hipCx = (kp.leftLeg.x + kp.rightLeg.x) / 2;
  const hipCy = (kp.leftLeg.y + kp.rightLeg.y) / 2;
  const lBody2d = Math.sqrt((shCx-hipCx)**2 + (shCy-hipCy)**2);
  if (lBody2d < 0.001) return 1.0;
  const lSh = pp.getJointWorldPos(ch.leftShoulderPivot);
  const rSh = pp.getJointWorldPos(ch.rightShoulderPivot);
  const lHip = pp.getJointWorldPos(ch.leftLegPivot);
  const rHip = pp.getJointWorldPos(ch.rightLegPivot);
  const shC3d = {x:(lSh.x+rSh.x)/2, y:(lSh.y+rSh.y)/2, z:(lSh.z+rSh.z)/2};
  const hipC3d = {x:(lHip.x+rHip.x)/2, y:(lHip.y+rHip.y)/2, z:(lHip.z+rHip.z)/2};
  const lBody3d = Math.sqrt((shC3d.x-hipC3d.x)**2 + (shC3d.y-hipC3d.y)**2 + (shC3d.z-hipC3d.z)**2);
  return (lBody3d > 0.001) ? (lBody3d / lBody2d) : 1.0;
}

/**
 * 【头部三维计算】从head/neck关键点位置计算头部roll/pitch/yaw
 * 
 * 坐标系修正：
 *   DWPose角度正=向右倾斜(观众视角)，Three.js rotation.z正=向左倾斜(观众视角)
 *   两者方向相反，因此headRollBody需要整体取反
 * 
 * @param {Object} kp - 归一化关键点（需包含head和neck）
 * @param {Object} ch - 角色对象（需包含bodyPivot和headPivot）
 * @returns {Object} {roll, pitch, yaw} 弧度
 */
export function computeHeadRotation(kp, ch) {
  if (!kp || !kp.head || !kp.neck || !ch.headPivot) return null;
  
  const dx = kp.head.x - kp.neck.x;
  const dy = kp.neck.y - kp.head.y;
  if (Math.abs(dy) < 0.001) return null;
  
  const headRollWorld = Math.atan2(dx, dy);
  const bodyZ = ch.bodyPivot ? ch.bodyPivot.rotation.z : 0;
  
  // 【坐标系修正】DWPose正=向右倾斜，Three.js正=向左倾斜，取反
  let headRollBody = -(headRollWorld + bodyZ);
  // 【范围钳制】±45°，防止DWPose检测动漫人物头发导致head点偏移使头部过度倾斜
  const maxHeadRoll = Math.PI / 4;
  headRollBody = Math.max(-maxHeadRoll, Math.min(maxHeadRoll, headRollBody));
  
  // 【头部pitch补偿】身体后仰时，头部补偿性向上抬，使面部保持朝向相机
  // 补偿量为身体pitch的50%，范围钳制±30°
  const bodyPitch = ch.bodyPivot ? ch.bodyPivot.rotation.x : 0;
  let headPitch = -bodyPitch * 0.5;
  const maxHeadPitch = Math.PI / 6; // 30°
  headPitch = Math.max(-maxHeadPitch, Math.min(maxHeadPitch, headPitch));
  
  // 【头部yaw动态补偿】头部roll倾斜会导致面部视觉侧偏，给一个反向yaw补偿
  // 动态计算：headYaw = -headRollBody * 0.2，范围钳制±8°
  let headYaw = -headRollBody * 0.2;
  const maxHeadYaw = Math.PI * 8 / 180; // 8°
  headYaw = Math.max(-maxHeadYaw, Math.min(maxHeadYaw, headYaw));
  
  return { roll: headRollBody, pitch: headPitch, yaw: headYaw };
}

/**
 * 【第二阶段】大臂/大腿相对角度应用（相对body/waist）
 * 
 * 规则：
 * 1. 大臂相对body，大腿相对waist
 * 2. 严格顺序：左上臂 → 右上臂 → 左大腿 → 右大腿
 * 3. 优先使用分析合成方法（2D关键点+骨骼长度约束反推3D方向）
 * 4. 后备：原欧拉角方法
 * 
 * @param {Object} pp - PosePreview实例（含character, scene, clampJointROM, getJointWorldPos）
 * @param {Object} kp - 归一化关键点 {head:{x,y}, neck:{x,y}, ...}
 * @param {Object} fj - 展平的关节角度 {waist:{x,y,z}, body:{x,y,z}, ...}
 * @returns {Object} {success, applied, trunkIntact}
 */
export function applyLimbStage2(pp, kp, fj) {
  if (!pp || !pp.character) return {success:false, error:'no character'};
  if (!fj) return {success:false, error:'no DWPose data'};
  const ch = pp.character;
  const applied = {};

  // 记录身体轴初始值（保护验证用）
  const trunk0 = {
    wx: ch.waistPivot.rotation.x, wz: ch.waistPivot.rotation.z,
    bx: ch.bodyPivot.rotation.x, bz: ch.bodyPivot.rotation.z,
  };

  // 严格顺序：左上臂 → 右上臂 → 左大腿 → 右大腿
  const order = [
    {label:'左上臂', type:'arm', side:'left',  shoulderPivot:'leftShoulderPivot', armPivot:'leftArmPivot',   romS:'leftShoulder', romA:'leftArm'},
    {label:'右上臂', type:'arm', side:'right', shoulderPivot:'rightShoulderPivot', armPivot:'rightArmPivot',  romS:'rightShoulder',romA:'rightArm'},
    {label:'左大腿', type:'leg', side:'left',  legPivot:'leftLegPivot',  romL:'leftLeg'},
    {label:'右大腿', type:'leg', side:'right', legPivot:'rightLegPivot', romL:'rightLeg'},
  ];

  // 统一调用一次updateMatrixWorld
  pp.scene.updateMatrixWorld(true);
  // 估计比例因子K
  const K = estimateK(kp, ch, pp);
  console.log('[V6分析合成] 比例因子K=' + K.toFixed(2));

  for (const item of order) {
    const appliedBefore = Object.keys(applied).length;
    if (item.type === 'arm') {
      // 优先使用分析合成方法
      const endPivotName = item.side + 'ForearmPivot';
      const result = analyticLimbDirection(kp, item.side + 'Shoulder', item.side + 'Arm',
        ch[item.shoulderPivot], ch[endPivotName], ch.bodyPivot, pp, K);
      if (result) {
        ch[item.armPivot].rotation.set(0, 0, 0);
        console.log('[V6-手臂]', item.label, 'cosθ=' + result.cosTheta.toFixed(2),
          'dir=(' + result.dir.x.toFixed(2) + ',' + result.dir.y.toFixed(2) + ',' + result.dir.z.toFixed(2) + ')');
        applied[item.label+'.analytic'] = 'cos=' + result.cosTheta.toFixed(2);
      } else {
        // 后备：原欧拉角方法
        const sd = fj[item.side + 'Shoulder'];
        const ad = fj[item.side + 'Arm'];
        if (sd && ad && ch[item.shoulderPivot] && ch[item.armPivot]) {
          let tz = sd.z || 0;
          tz = tz - ch.bodyPivot.rotation.z;
          if (item.side === 'left') tz = -tz;
          tz = pp.clampJointROM(item.romS, 'z', tz);
          ch[item.shoulderPivot].rotation.z = tz;
          ch[item.shoulderPivot].rotation.x = 0;
          const worldAngleZ = (item.side === 'left') ? -(sd.z||0) : (sd.z||0);
          const bodyAngles = convertWorldToBodyAngles(ad.x, worldAngleZ, ch.bodyPivot);
          let tx = -bodyAngles.x;
          tx = pp.clampJointROM(item.romA, 'x', tx);
          ch[item.armPivot].rotation.x = tx;
          applied[item.label+'.fallback'] = 'euler';
        }
      }
    } else {
      // 大腿分析合成
      const endPivotName = item.side + 'ShinPivot';
      const result = analyticLimbDirection(kp, item.side + 'Leg', item.side + 'Shin',
        ch[item.legPivot], ch[endPivotName], ch.waistPivot, pp, K);
      if (result) {
        console.log('[V6-大腿]', item.label, 'cosθ=' + result.cosTheta.toFixed(2),
          'dir=(' + result.dir.x.toFixed(2) + ',' + result.dir.y.toFixed(2) + ',' + result.dir.z.toFixed(2) + ')');
        applied[item.label+'.analytic'] = 'cos=' + result.cosTheta.toFixed(2);
      } else {
        // 后备：原欧拉角方法
        const ld = fj[item.side + 'Leg'];
        if (ld && ch[item.legPivot]) {
          let tz = ld.z || 0;
          tz = tz - ch.waistPivot.rotation.z;
          if (item.side === 'left') tz = -tz;
          tz = pp.clampJointROM(item.romL, 'z', tz);
          const worldAngleZ = (item.side === 'left') ? -(ld.z||0) : (ld.z||0);
          const waistAngles = convertWorldToBodyAngles(ld.x, worldAngleZ, ch.waistPivot);
          let tx = -waistAngles.x;
          tx = pp.clampJointROM(item.romL, 'x', tx);
          ch[item.legPivot].rotation.x = tx;
          ch[item.legPivot].rotation.z = tz;
          applied[item.label+'.fallback'] = 'euler';
        }
      }
    }
    if (Object.keys(applied).length > appliedBefore) {
      console.log('[第二阶段] ' + item.label + ' 已应用');
    } else {
      console.log('[第二阶段] ' + item.label + ' 未应用，关键点或关节角不足');
    }
  }

  // 验证身体轴未被改变
  const trunkIntact = (ch.waistPivot.rotation.x === trunk0.wx && ch.waistPivot.rotation.z === trunk0.wz &&
                        ch.bodyPivot.rotation.x === trunk0.bx && ch.bodyPivot.rotation.z === trunk0.bz);
  console.log('[第二阶段] 完成，应用项:', applied);
  console.log('[第二阶段] 身体轴完整:', trunkIntact);
  if (Object.keys(applied).length === 0) {
    return {success:false, error:'no limb applied: keypoints or flatJoints insufficient', applied, trunkIntact};
  }
  return {success:true, applied, trunkIntact};
}

/**
 * 【第三阶段】前臂/小腿相对角度应用（相对大臂/大腿）
 * 
 * 规则：
 * 1. 前臂相对大臂，小腿相对大腿
 * 2. 在大臂/大腿全部完成后执行
 * 3. 前臂/小腿只调x(弯曲)，分别钳制
 * 4. 小腿动态zSign：根据与大腿2D方向夹角判断伸直/弯曲
 * 5. 踝关节动态旋转：基于小腿世界方向判断跖屈/背屈
 * 
 * @param {Object} pp - PosePreview实例
 * @param {Object} kp - 归一化关键点
 * @param {Object} fj - 展平的关节角度
 * @returns {Object} {success, applied, limbIntact}
 */
export function applyLimbStage3(pp, kp, fj) {
  if (!pp || !pp.character) return {success:false, error:'no character'};
  if (!fj) return {success:false, error:'no DWPose data'};
  const ch = pp.character;
  const applied = {};

  // 估计比例因子K
  let K = 3.5;
  try { K = estimateK(kp, ch, pp); } catch(e) { console.warn('[V7-Stage3] estimateK失败，用默认值:', e.message); }

  // 记录大臂/大腿初始值（保护验证用）
  const limb0 = {
    lArmX: ch.leftArmPivot.rotation.x, rArmX: ch.rightArmPivot.rotation.x,
    lShoulderZ: ch.leftShoulderPivot.rotation.z, rShoulderZ: ch.rightShoulderPivot.rotation.z,
    lLegX: ch.leftLegPivot.rotation.x, rLegX: ch.rightLegPivot.rotation.x,
    lLegZ: ch.leftLegPivot.rotation.z, rLegZ: ch.rightLegPivot.rotation.z,
  };

  // 严格顺序：左前臂 → 右前臂 → 左小腿 → 右小腿
  const order = [
    {label:'左前臂', side:'left',  pivot:'leftForearmPivot', rom:'leftForearm', dataKey:'leftForearm', endPivot:'leftWristPivot', parentPivot:'leftArmPivot', startKp:'leftArm', endKp:'leftForearm', zSign:1},
    {label:'右前臂', side:'right', pivot:'rightForearmPivot',rom:'rightForearm',dataKey:'rightForearm', endPivot:'rightWristPivot', parentPivot:'rightArmPivot', startKp:'rightArm', endKp:'rightForearm', zSign:1},
    {label:'左小腿', side:'left',  pivot:'leftShinPivot',    rom:'leftShin',    dataKey:'leftShin', endPivot:'leftAnklePivot', parentPivot:'leftLegPivot', startKp:'leftShin', endKp:'leftAnkle', zSign:-1},
    {label:'右小腿', side:'right', pivot:'rightShinPivot',   rom:'rightShin',   dataKey:'rightShin', endPivot:'rightAnklePivot', parentPivot:'rightLegPivot', startKp:'rightShin', endKp:'rightAnkle', zSign:-1},
  ];

  for (const item of order) {
    const appliedBefore = Object.keys(applied).length;
    // 优先使用分析合成方法
    let analyticOk = false;
    try {
      if (ch[item.endPivot] && ch[item.parentPivot] && ch[item.pivot]) {
        // 动态zSign：小腿根据与大腿2D方向夹角判断伸直/弯曲
        let zs = item.zSign;
        if (item.rom.includes('Shin') && kp[item.startKp] && kp[item.endKp]) {
          const thighKey = item.side === 'left' ? 'leftLeg' : 'rightLeg';
          const kneeKey = item.side === 'left' ? 'leftShin' : 'rightShin';
          if (kp[thighKey] && kp[kneeKey]) {
            const tdx = kp[kneeKey].x - kp[thighKey].x;
            const tdy = kp[kneeKey].y - kp[thighKey].y;
            const sdx = kp[item.endKp].x - kp[item.startKp].x;
            const sdy = kp[item.endKp].y - kp[item.startKp].y;
            const tl = Math.sqrt(tdx*tdx+tdy*tdy), sl = Math.sqrt(sdx*sdx+sdy*sdy);
            if (tl > 0.001 && sl > 0.001) {
              const dot = (tdx*sdx + tdy*sdy) / (tl*sl);
              const angleDeg = Math.acos(Math.max(-1,Math.min(1,dot))) * 180 / Math.PI;
              zs = angleDeg < 35 ? 1 : -1;
              console.log('[Stage3-'+item.label+'] 小腿夹角='+angleDeg.toFixed(1)+'° zSign='+zs);
            }
          }
        }
        const result = analyticLimbDirection(kp, item.startKp, item.endKp,
          ch[item.pivot], ch[item.endPivot], ch[item.parentPivot], pp, K, 0.70, zs);
        if (result && result.dir && isFinite(result.dir.x) && isFinite(result.dir.y) && isFinite(result.dir.z)) {
          console.log('[V7-Stage3-'+item.label+']', 'cosθ=' + result.cosTheta.toFixed(2),
            'dir=(' + result.dir.x.toFixed(2) + ',' + result.dir.y.toFixed(2) + ',' + result.dir.z.toFixed(2) + ')');
          applied[item.label+'.analytic'] = 'cos=' + result.cosTheta.toFixed(2);
          analyticOk = true;
        }
      }
    } catch(e) {
      console.warn('[V7-Stage3-'+item.label+']分析合成异常，用后备:', e.message);
    }

    // 后备：原欧拉角方法
    if (!analyticOk) {
      const d = fj[item.dataKey];
      if (d && ch[item.pivot]) {
        let rawX = d.x || 0;
        if (item.rom.includes('Forearm')) {
          rawX = Math.abs(rawX) - Math.PI;
        } else if (item.rom.includes('Shin')) {
          rawX = Math.PI - rawX;
        }
        const tx = pp.clampJointROM(item.rom, 'x', rawX);
        ch[item.pivot].rotation.x = tx;
        applied[item.label+'.fallback'] = 'euler x=' + tx.toFixed(4);
      }
    }
    if (Object.keys(applied).length > appliedBefore) {
      console.log('[第三阶段] ' + item.label + ' 已应用' + (analyticOk?'(分析合成)':'(后备欧拉角)'));
    } else {
      console.log('[第三阶段] ' + item.label + ' 未应用，关键点或关节角不足');
    }
  }

  // 验证大臂/大腿未被第三阶段改变
  const limbIntact = (ch.leftArmPivot.rotation.x === limb0.lArmX && ch.rightArmPivot.rotation.x === limb0.rArmX &&
                       ch.leftShoulderPivot.rotation.z === limb0.lShoulderZ && ch.rightShoulderPivot.rotation.z === limb0.rShoulderZ &&
                       ch.leftLegPivot.rotation.x === limb0.lLegX && ch.rightLegPivot.rotation.x === limb0.rLegX &&
                       ch.leftLegPivot.rotation.z === limb0.lLegZ && ch.rightLegPivot.rotation.z === limb0.rLegZ);
  console.log('[第三阶段] 完成，应用项:', applied);
  console.log('[第三阶段] 大臂/大腿完整:', limbIntact);

  // 踝关节段会往 applied 追加两项，肢体数必须在此之前固化
  const limbCount = Object.keys(applied).length;

  // 踝关节动态旋转
  try {
    pp.scene.updateMatrixWorld(true);
    const ankleItems = [
      {label:'左踝', pivot:'leftAnklePivot', shinPivot:'leftShinPivot'},
      {label:'右踝', pivot:'rightAnklePivot', shinPivot:'rightShinPivot'},
    ];
    for (const ai of ankleItems) {
      if (ch[ai.pivot] && ch[ai.shinPivot]) {
        const sp = pp.getJointWorldPos(ch[ai.shinPivot]);
        const ap = pp.getJointWorldPos(ch[ai.pivot]);
        const sdx = ap.x - sp.x, sdy = ap.y - sp.y, sdz = ap.z - sp.z;
        const sl = Math.sqrt(sdx*sdx+sdy*sdy+sdz*sdz);
        if (sl > 0.001) {
          const shinZ = sdz / sl;
          const ankleX = shinZ > 0 ? -0.5 : 1.0;
          ch[ai.pivot].rotation.x = ankleX;
          applied[ai.label] = 'shinZ='+shinZ.toFixed(2)+' ankleX='+ankleX.toFixed(2);
          console.log('[踝关节-'+ai.label+'] shinZ='+shinZ.toFixed(2)+' ankleX='+ankleX.toFixed(2));
        }
      }
    }
  } catch(e) { console.warn('[踝关节]异常:', e.message); }

  if (limbCount === 0) {
    return {success:false, error:'no limb applied: keypoints or flatJoints insufficient', applied, limbIntact};
  }
  return {success:true, applied, limbIntact};
}

export default {
  convertWorldToBodyAngles,
  analyticLimbDirection,
  estimateK,
  computeHeadRotation,
  applyLimbStage2,
  applyLimbStage3
};
