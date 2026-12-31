/**
 * dwpose-pipeline.js — DWPose识别主流程（双帧通用）
 *
 * 职责：协调DWPose检测→三阶段映射→头部推算→视角应用→关节人性化→宏语言输出
 * 所有纯算法已外置到其他模块，本文件只做流程编排和数据传递。
 *
 * 依赖（通过context传入，避免全局耦合）：
 * - getFrameState(frame) / getFramePreview(frame)
 * - setStatus(text, type)
 * - drawTorsoOverlay / drawDepthTorsoLine
 * - depthTorsoLineVisible 对象
 *
 * 外置算法模块（直接import）：
 * - dwpose-detector.js: runDwposeDetection, extractCameraPose
 * - pose-mapper.js: applyLimbStage2, applyLimbStage3, computeHeadRotation
 * - layered-lock.js: applyJointHumanization, extractCurrentJoints
 */

import * as THREE from '../../vendor/three.module.js';
import { runDwposeDetection, extractCameraPose } from './dwpose-detector.js?v=202612292140';
import { applyLimbStage2, applyLimbStage3, computeHeadRotation } from './pose-mapper.js?v=202612292140';
import { applyJointHumanization, extractCurrentJoints } from './layered-lock.js?v=202612292140';

/**
 * 执行DWPose识别主流程（双帧通用）
 * @param {string} frame - 'start' 或 'end'
 * @param {Object} ctx - 上下文依赖对象
 * @returns {Object|null} DWPose原始检测数据
 */
// ===== 串行化互斥（S11 修复）=====
// 原实现 start/end 并发运行时两帧识别互相污染（并发复现：start 结果≈end 结果）。
// 根因：pipeline 内对 3D preview/状态的多步写入在并行时交叉覆盖。
// 修复：所有 runDwposePipeline 调用串行执行（Promise 链），确保一帧完成后再跑下一帧。
let _pipelineChain = Promise.resolve();
function serializePipeline(fn) {
  const run = async () => {
    try { return await fn(); } catch (e) { throw e; }
  };
  const result = _pipelineChain.then(run, run);
  _pipelineChain = result.catch(() => {});
  return result;
}

export async function runDwposePipeline(frame, ctx) {
  return serializePipeline(() => runDwposePipelineInner(frame, ctx));
}

async function runDwposePipelineInner(frame, ctx) {
  frame = frame || 'start';
  const isStart = frame === 'start';

  const fs = ctx.getFrameState(frame);
  const pp = ctx.getFramePreview(frame);

  if (!fs || !fs.imageData) {
    console.warn('[DWPose-Pipeline] no image data for frame:', frame);
    return null;
  }
  if (!pp || !pp.character) {
    console.warn('[DWPose-Pipeline] no preview for frame:', frame);
    return null;
  }

  console.log('[DWPose-Pipeline] starting detection for', frame, 'frame');

  // 1. DWPose检测
  const detection = await runDwposeDetection(fs.imageData);
  const data = detection.raw;
  const flatJoints = detection.flatJoints;
  console.log('[DWPose-Pipeline] step1 done: keypoints=' + (data?.keypoints_normalized ? Object.keys(data.keypoints_normalized).length : 0));

  // 2. 保存结果到frame-specific状态
  fs.dwposeResult = data;
  fs.flatJoints = flatJoints;
  fs.kpNorm = detection.keypoints;
  // 同时同步到全局变量（兼容首帧旧代码引用：微调按钮/火柴人重绘等）
  if (isStart) {
    window._lastDwposeResult = data;
    window._lastDwposeFlatJoints = flatJoints;
    window._lastKpNorm = detection.keypoints;
  }

  // 3. 应用身体主轴+土字形基准姿态
  const axisOnlyJoints = {};
  ['waist', 'body', 'neck', 'head'].forEach(name => {
    if (flatJoints[name]) axisOnlyJoints[name] = flatJoints[name];
  });
  pp.applyPose(axisOnlyJoints);
  const ch = pp.character;
  pp.poseMode = true;

  // 4. 头部旋转
  try {
    const kpn = data.keypoints_normalized;
    const headResult = computeHeadRotation(kpn, ch);
    if (headResult && ch.headPivot) {
      ch.headPivot.rotation.z = headResult.roll;
      ch.headPivot.rotation.x = headResult.pitch;
      ch.headPivot.rotation.y = headResult.yaw;
    }
  } catch (e) { console.warn('[DWPose-Pipeline-头部]异常:', e); }

  // 5. 土字形：双臂/双腿与身体主轴同一平面且90°外展
  if (ch.leftShoulderPivot) ch.leftShoulderPivot.rotation.set(0, 0, Math.PI / 2);
  if (ch.rightShoulderPivot) ch.rightShoulderPivot.rotation.set(0, 0, -Math.PI / 2);
  if (ch.leftArmPivot) ch.leftArmPivot.rotation.set(0, 0, 0);
  if (ch.rightArmPivot) ch.rightArmPivot.rotation.set(0, 0, 0);
  if (ch.leftForearmPivot) ch.leftForearmPivot.rotation.set(0, 0, 0);
  if (ch.rightForearmPivot) ch.rightForearmPivot.rotation.set(0, 0, 0);
  // 双腿quaternion垂直修正
  try {
    const _bq = new THREE.Quaternion();
    ch.bodyPivot.getWorldQuaternion(_bq);
    const _zl = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
    const _zr = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2);
    function _swq(p, wq) {
      const pq = new THREE.Quaternion(); p.parent.getWorldQuaternion(pq);
      p.quaternion.copy(pq.invert().multiply(wq));
    }
    if (ch.leftLegPivot) _swq(ch.leftLegPivot, _bq.clone().multiply(_zl));
    if (ch.rightLegPivot) _swq(ch.rightLegPivot, _bq.clone().multiply(_zr));
  } catch (e) {
    if (ch.leftLegPivot) ch.leftLegPivot.rotation.set(0, 0, Math.PI / 2);
    if (ch.rightLegPivot) ch.rightLegPivot.rotation.set(0, 0, -Math.PI / 2);
  }
  if (ch.leftShinPivot) ch.leftShinPivot.rotation.set(0, 0, 0);
  if (ch.rightShinPivot) ch.rightShinPivot.rotation.set(0, 0, 0);

  fs.lastPoseData = { joints: axisOnlyJoints };
  fs.tposeBaselineMode = true;
  // 同步到全局变量（兼容多视角对齐等旧代码引用）
  if (isStart) {
    window._lastPoseData = fs.lastPoseData;
    window._tposeBaselineMode = true;
  }
  console.log('[DWPose-Pipeline] step5: T-pose baseline applied');

  // 6. 第二阶段：大臂/大腿相对角度
  try {
    const kpNorm = data.keypoints_normalized || {};
    const s2 = applyLimbStage2(pp, kpNorm, flatJoints);
    console.log('[DWPose-Pipeline-第二阶段-' + frame + ']', s2.success ? '成功' : s2.error);
  } catch (e) { console.warn('[DWPose-Pipeline-第二阶段]异常:', e); }

  // 7. 第三阶段：前臂/小腿相对角度
  try {
    const kpNorm3 = data.keypoints_normalized || {};
    const s3 = applyLimbStage3(pp, kpNorm3, flatJoints);
    console.log('[DWPose-Pipeline-第三阶段-' + frame + ']', s3.success ? '成功' : s3.error);
  } catch (e) { console.warn('[DWPose-Pipeline-第三阶段]异常:', e); }

  // 8. 应用视角（PnP优先）
  const pnp = data.camera_pose_pnp || {};
  if (pnp.success && pnp.yaw != null) {
    try {
      pp.setViewAngle(pnp.yaw, true);
      pp.angleLocked = true;
      if (pnp.pitch != null && typeof pp.setCameraPitch === 'function') {
        pp.setCameraPitch(pnp.pitch);
      }
      console.log('[DWPose-Pipeline-视角-' + frame + '] PnP:', pnp.yaw + 'deg pitch:' + pnp.pitch + 'deg');
    } catch (e) { console.warn('[DWPose-Pipeline-视角]失败:', e); }
  } else {
    const camPose = extractCameraPose(data);
    if (camPose.yaw != null) {
      try { pp.setViewAngle(camPose.yaw, true); } catch (e) { }
      if (camPose.pitch != null && typeof pp.setCameraPitch === 'function') {
        try { pp.setCameraPitch(camPose.pitch); } catch (e) { }
      }
    }
  }

  // 9. 动态调整cameraTargetY
  try {
    if (ch && ch.waistPivot) {
      const _w = pp.getJointWorldPos(ch.waistPivot);
      pp.cameraTargetY = _w.y + 0.5;
      pp._updateCameraPosition();
    }
  } catch (e) { console.warn('[DWPose-Pipeline-cameraTargetY]失败:', e); }

  // 10. 绘制原图火柴人
  if (fs.kpNorm && Object.keys(fs.kpNorm).length > 0) {
    if (typeof ctx.drawTorsoOverlay === 'function') {
      try {
        const _canvas = document.getElementById(isStart ? 'torsoOverlayStart' : 'torsoOverlayEnd');
        const _img = document.getElementById(isStart ? 'previewImgStart' : 'previewImgEnd');
        if (_canvas && _img) ctx.drawTorsoOverlay({ canvas: _canvas, img: _img, kp_norm: fs.kpNorm });
      } catch (e) { console.warn('[DWPose-Pipeline-火柴人]失败:', e); }
    }
  }

  // 10.5 自动启用灰度图躯干线条
  if (ctx.depthTorsoLineVisible) {
    ctx.depthTorsoLineVisible[frame] = true;
    if (typeof ctx.drawDepthTorsoLine === 'function') {
      try { ctx.drawDepthTorsoLine(frame); } catch (e) { console.warn('[DWPose-Pipeline-灰度图线条]失败:', e); }
    }
  }

  // 11. 自动锁定身体轴
  if (typeof pp.lockPart === 'function') {
    try {
      pp.lockPart('bodyAxis');
      pp.angleLocked = true;
      fs.angleLocked = true;
    } catch (e) { console.warn('[DWPose-Pipeline-自动锁定]失败:', e); }
  }

  // 11.5 关节人性化后处理（姿势不变下的肘/膝微弯优化）
  // 【S16 修复】人性化只作用于 3D 预览，不再回写 flatJoints：
  //   宏语言必须= DWPose 识别原值（继承基准），否则序列首尾帧膝/肘被 3D 求解角度污染
  //   （实证：jump rightShin 识别 2.622 → 宏被覆盖为 0.099，深蹲变站直）
  try {
    if (typeof applyJointHumanization === 'function') {
      const h = applyJointHumanization(pp, { neutralScale: 0.3, applyTo: ['forearm', 'shin'] });
      console.log('[DWPose-Pipeline-关节人性化-' + frame + ']', h.applied.length + '个应用, ' + h.rollbacks.length + '个回滚（仅3D预览，不回写宏）');
    }
  } catch (e) { console.warn('[DWPose-Pipeline-关节人性化]失败:', e); }

  // 12. 更新宏语言输出
  // 【S18z8】宏语言joints=从3D预览pivot.rotation直接读取（渲染最终状态=求解+人性化）
  //   根因：上方3D预览经过T-pose基准+分阶段求解+人性化，pivot.rotation是最终渲染角度；
  //   下方姿态序列只有applyPose直接设值，若用flatJoints（DWPose原始输出）则参考系不匹配，视觉不一致。
  //   直接复制pivot.rotation可保证上下渲染完全一致。anchors保留flatJoints供动作链语义判定。
  try {
    const macroOut = document.getElementById(isStart ? 'macroOutput' : 'macroOutputEnd');
    if (macroOut) {
      const previewJoints = (function () {
        const pp = isStart ? window._posePreviewStart : window._posePreviewEnd;
        if (!pp || !pp.character) return null;
        const ch = pp.character;
        const pivotMap = {
          body: 'bodyPivot', waist: 'waistPivot', neck: 'neckPivot', head: 'headPivot',
          leftShoulder: 'leftShoulderPivot', leftArm: 'leftArmPivot', leftForearm: 'leftForearmPivot', leftWrist: 'leftWristPivot',
          rightShoulder: 'rightShoulderPivot', rightArm: 'rightArmPivot', rightForearm: 'rightForearmPivot', rightWrist: 'rightWristPivot',
          leftLeg: 'leftLegPivot', leftShin: 'leftShinPivot', leftAnkle: 'leftAnklePivot',
          rightLeg: 'rightLegPivot', rightShin: 'rightShinPivot', rightAnkle: 'rightAnklePivot'
        };
        const out = {};
        for (const [name, pivotName] of Object.entries(pivotMap)) {
          const pivot = ch[pivotName];
          if (pivot && pivot.rotation) {
            out[name] = { x: pivot.rotation.x, y: pivot.rotation.y, z: pivot.rotation.z };
          }
        }
        if (Object.keys(out).length < 5) return null;
        console.log(`[DWPose-Pipeline-宏语言] 使用3D预览pivot.rotation ${Object.keys(out).length} 关节`);
        return out;
      })();
      const macroJson = JSON.stringify({
        frame: frame,
        timestamp: Date.now(),
        joints: previewJoints || flatJoints,
        anchors: flatJoints,   // 保留DWPose原始输出，供动作链语义判定用
        camera: { yaw: pnp.yaw, pitch: pnp.pitch },
        keypoints: data.keypoints_normalized
      }, null, 2);
      macroOut.value = macroJson;
    }
  } catch (e) { console.warn('[DWPose-Pipeline-宏语言]失败:', e); }

  console.log('[DWPose-Pipeline] completed for', frame, 'frame');
  return data;
}
