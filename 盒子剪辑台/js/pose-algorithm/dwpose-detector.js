/**
 * DWPose 关键点检测模块
 * 
 * 职责：调用后端DWPose API，获取并处理2D关键点数据
 * 不包含：3D角色调整、三阶段映射、火柴人绘制（这些在pose-mapper.js中）
 * 
 * 依赖：无（纯数据处理，不依赖THREE或pose-preview）
 */

/**
 * 调用后端DWPose检测API
 * @param {string} imageData - base64编码的图片数据
 * @returns {Promise<Object>} DWPose检测结果（原始API返回）
 */
export async function detectDwpose(imageData) {
  const resp = await fetch('/api/detect-pose-dwpose', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image: imageData })
  });
  const data = await resp.json();
  if (!data.success) throw new Error(data.error || 'DWPose检测失败');
  return data;
}

/**
 * 从DWPose结果中提取归一化关键点
 * @param {Object} data - DWPose检测结果
 * @returns {Object} 归一化关键点 {head:{x,y}, neck:{x,y}, ...}
 */
export function extractKeypoints(data) {
  return data.keypoints_normalized || {};
}

/**
 * 从DWPose结果中提取并展平关节角度
 * @param {Object} data - DWPose检测结果
 * @returns {Object} 展平的关节角度 {waist:{x,y,z}, body:{x,y,z}, ...}
 */
export function extractFlatJoints(data) {
  const joints = data.joints || {};
  const flatJoints = {};
  for (const [name, angles] of Object.entries(joints)) {
    if (angles) flatJoints[name] = { x: angles.x || 0, y: angles.y || 0, z: angles.z || 0 };
  }
  return flatJoints;
}

/**
 * 从DWPose结果中提取相机位姿（PnP优先，含视角定义修正）
 * 
 * 视角定义修正：
 *   DWPose粗略视角(estimate_view_angle)定义与pose-preview相反：
 *     DWPose 90°=只看到左耳=相机在左侧=pose-preview 270°
 *     DWPose 270°=只看到右耳=相机在右侧=pose-preview 90°
 *   转换公式：pose-preview_angle = (360 - DWPose_angle) % 360
 *   PnP视角定义与pose-preview一致（都是相机位置方向），不需要取反
 * 
 * @param {Object} data - DWPose检测结果
 * @returns {Object} {yaw, pitch, source} source为'pnp'或'rough'或null
 */
export function extractCameraPose(data) {
  const va = data.view_angle || {};
  const pnp = data.camera_pose_pnp || {};
  
  // PnP优先
  if (pnp.success && pnp.yaw != null) {
    return {
      yaw: pnp.yaw,
      pitch: pnp.pitch != null ? pnp.pitch : null,
      source: 'pnp'
    };
  }
  
  // 粗略视角（需要转换）
  if (va.angle != null) {
    return {
      yaw: (360 - va.angle) % 360,
      pitch: null,
      source: 'rough'
    };
  }
  
  return { yaw: null, pitch: null, source: null };
}

/**
 * 完整的DWPose检测流程（检测+数据提取）
 * @param {string} imageData - base64编码的图片数据
 * @returns {Promise<Object>} {raw, keypoints, flatJoints, cameraPose}
 */
export async function runDwposeDetection(imageData) {
  const raw = await detectDwpose(imageData);
  return {
    raw,
    keypoints: extractKeypoints(raw),
    flatJoints: extractFlatJoints(raw),
    cameraPose: extractCameraPose(raw)
  };
}

export default {
  detectDwpose,
  extractKeypoints,
  extractFlatJoints,
  extractCameraPose,
  runDwposeDetection
};
