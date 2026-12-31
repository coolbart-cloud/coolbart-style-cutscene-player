/**
 * pose-keypoint.js — 33 点人体关键点 → 冻结 18 关节映射
 *
 * 本批次说明（反思）：原项目 pose-keypoint.js 是浏览器端加载 Mediapipe 模型做实时检测，
 * 依赖 CDN 模型（~10MB），与本批次「Q 版人偶 + 服装绑定」无关。这里只抽离其关键点索引
 * 常量，并新增 COCO/MediaPipe 33 点 → 我们冻结 18 关节的映射表（纯数据、纯函数，便于后续
 * 姿态识别批次接线）。细分关节不参与关键点映射。
 *
 * 【第 15 轮 W-11】检测通道接线：PoseKeypointDetector 的 detect() 原是降级桩
 *   （恒 detected:false），现接通 DWPose 后端（/api/detect-pose-dwpose，复用
 *   pose-algorithm/dwpose-detector.js 的 runDwposeDetection，与 pose-studio-dual
 *   双帧管线同一通道）。适配器 flatJointsToAngles 把后端的关节欧拉角转成
 *   PoseRuleMapper / anglesToText 消费的形状（flexion/abduction/feet/wristHeight）。
 *   注：`feet` 与 `wristHeight` 两个字段全仓只有消费者（pose-rule-mapper.js:175/:236）
 *   没有生产者——旧 Mediapipe 生产端已被删，本适配器按 rule-mapper 的语义注释补产
 *   （wristHeight 负=手腕高于肩；footY>0.1=离地）。
 *
 * MediaPipe Pose 33 关键点索引（与原项目 KP 常量一致）：
 */
import { runDwposeDetection } from './pose-algorithm/dwpose-detector.js?v=202612292140';

export const KP = Object.freeze({
  NOSE: 0,
  LEFT_EYE_INNER: 1, LEFT_EYE: 2, LEFT_EYE_OUTER: 3,
  RIGHT_EYE_INNER: 4, RIGHT_EYE: 5, RIGHT_EYE_OUTER: 6,
  LEFT_EAR: 7, RIGHT_EAR: 8,
  MOUTH_LEFT: 9, MOUTH_RIGHT: 10,
  LEFT_SHOULDER: 11, RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13, RIGHT_ELBOW: 14,
  LEFT_WRIST: 15, RIGHT_WRIST: 16,
  LEFT_PINKY: 17, RIGHT_PINKY: 18,
  LEFT_INDEX: 19, RIGHT_INDEX: 20,
  LEFT_THUMB: 21, RIGHT_THUMB: 22,
  LEFT_HIP: 23, RIGHT_HIP: 24,
  LEFT_KNEE: 25, RIGHT_KNEE: 26,
  LEFT_ANKLE: 27, RIGHT_ANKLE: 28,
  LEFT_HEEL: 29, RIGHT_HEEL: 30,
  LEFT_FOOT_INDEX: 31, RIGHT_FOOT_INDEX: 32,
});

/**
 * 冻结 18 关节 ← 33 点来源。
 *   - 单点：直接用该关键点
 *   - 双点中点：用 [a, b] 表示取两关键点的世界坐标中点
 * 未列出的细分关节不做关键点映射。
 */
export const FROZEN18_FROM_KP = Object.freeze({
  waist:        [KP.LEFT_HIP, KP.RIGHT_HIP],     // 骨盆中点
  body:         [KP.LEFT_SHOULDER, KP.RIGHT_SHOULDER], // 胸廓中点
  neck:         [KP.LEFT_SHOULDER, KP.RIGHT_SHOULDER], // 颈根（肩颈中点近似）
  head:         KP.NOSE,
  leftShoulder: KP.LEFT_SHOULDER,
  leftArm:      KP.LEFT_SHOULDER,
  leftForearm:  KP.LEFT_ELBOW,
  leftWrist:    KP.LEFT_WRIST,
  rightShoulder: KP.RIGHT_SHOULDER,
  rightArm:     KP.RIGHT_SHOULDER,
  rightForearm: KP.RIGHT_ELBOW,
  rightWrist:   KP.RIGHT_WRIST,
  leftLeg:      KP.LEFT_HIP,
  leftShin:     KP.LEFT_KNEE,
  leftAnkle:    KP.LEFT_ANKLE,
  rightLeg:     KP.RIGHT_HIP,
  rightShin:    KP.RIGHT_KNEE,
  rightAnkle:   KP.RIGHT_ANKLE,
});

/**
 * 取某个冻结关节对应的 3D 世界坐标（给一组 landmarks，每项含 {x,y,z}）。
 * @param {Array<{x:number,y:number,z:number}>} landmarks 33 点
 * @param {string} jointId FROZEN18_FROM_KP 的 key
 * @returns {{x:number,y:number,z:number}|null}
 */
export function getJointWorld(landmarks, jointId) {
  const src = FROZEN18_FROM_KP[jointId];
  if (src == null) return null;
  const pick = (i) => landmarks[i] || null;
  if (Array.isArray(src)) {
    const a = pick(src[0]); const b = pick(src[1]);
    if (!a || !b) return null;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 };
  }
  const p = pick(src);
  return p ? { x: p.x, y: p.y, z: p.z } : null;
}

/**
 * DWPose 关节欧拉角 → PoseRuleMapper / anglesToText 形状的适配器（第 15 轮 W-11）。
 *
 * 输入（dwpose_detector.py :554-581 的 joints，经 extractFlatJoints 展平）：
 *   {side}Arm.x    大臂相对 pitch（相对 body）        → {side}Shoulder.flexion
 *   {side}Shoulder.z 大臂外展（相对地面）             → {side}Shoulder.abduction
 *   {side}Forearm.x 肘部弯曲（负值，dwpose 取 -|夹角|）→ {side}Elbow = -Forearm.x（屈曲为正）
 *   {side}Leg.x    大腿相对 pitch（相对 waist）        → {side}Hip.flexion
 *   {side}Leg.z    大腿外展                           → {side}Hip.abduction
 *   {side}Shin.x   膝弯（正值，dwpose 取 |夹角|）      → {side}Knee（屈曲为正，直接）
 *   body.x（正=前倾，负=后仰）                        → torso.forwardLean
 *   body.z（躯干向量 2D 倾斜，无需视角修正）           → torso.sideLean
 *   head.x                                           → head.tilt
 * keypoints（keypoints_normalized，y 向下、[0,1]）补产两个复合字段：
 *   wristHeight.{side} = wrist.y - shoulder.y（负=手腕高于肩，rule-mapper:236 的语义）
 *   feet.{side}FootY   = min(两踝 y) - 该踝 y（≥0，抬起量；rule-mapper:175 的 >0.1=离地）
 *
 * @param {Object} flatJoints - extractFlatJoints 的输出
 * @param {Object} [keypoints] - extractKeypoints 的输出（keypoints_normalized）
 * @returns {Object} PoseRuleMapper.map() 与 anglesToText() 消费的形状
 */
export function flatJointsToAngles(flatJoints, keypoints) {
  const angles = {};
  const pick = (k) => (flatJoints && flatJoints[k]) || { x: 0, y: 0, z: 0 };
  for (const side of ['left', 'right']) {
    const S = side[0].toUpperCase() + side.slice(1);
    const arm = pick(side + 'Arm');
    const shd = pick(side + 'Shoulder');
    const fore = pick(side + 'Forearm');
    const leg = pick(side + 'Leg');
    const shin = pick(side + 'Shin');
    angles[side + 'Shoulder'] = {
      flexion: arm.x || 0,
      abduction: shd.z || 0,
    };
    // dwpose 约定肘弯为负（-|夹角|）；人体语义屈曲为正 → 取反
    angles[side + 'Elbow'] = -(fore.x || 0);
    angles[side + 'Hip'] = {
      flexion: leg.x || 0,
      abduction: leg.z || 0,
    };
    angles[side + 'Knee'] = shin.x || 0;
  }
  const body = pick('body');
  const head = pick('head');
  angles.torso = { forwardLean: body.x || 0, sideLean: body.z || 0 };
  angles.head = { tilt: head.x || 0 };
  // —— 复合字段补产（旧 Mediapipe 生产端已被删，从归一化关键点重建）——
  if (keypoints) {
    const kp = (n) => keypoints[n] || null;
    const shoulderOf = (s) => kp(s + 'Shoulder');
    const wristOf = (s) => kp(s + 'Forearm'); // dwpose name_map: left_wrist → leftForearm
    const ankleOf = (s) => kp(s + 'Ankle');
    const lh = wristOf('left'), rh = wristOf('right');
    const ls = shoulderOf('left'), rs = shoulderOf('right');
    if (lh && ls) angles.wristHeight = angles.wristHeight || {};
    if (lh && ls) angles.wristHeight.left = lh.y - ls.y;
    if (rh && rs) angles.wristHeight = angles.wristHeight || {};
    if (rh && rs) angles.wristHeight.right = rh.y - rs.y;
    const la = ankleOf('left'), ra = ankleOf('right');
    if (la && ra) {
      const groundY = Math.max(la.y, ra.y); // 图像 y 向下：更低（y 更大）的踝是支撑脚
      angles.feet = {
        leftFootY: groundY - la.y,
        rightFootY: groundY - ra.y,
      };
    }
  }
  return angles;
}

/**
 * PoseKeypointDetector：DWPose 后端实现（第 15 轮 W-11，替换降级桩）。
 *
 * 页面调用面不变（pose-studio.html :1288/:1317/:1327）：
 *   new PoseKeypointDetector(...) → load() → detect(imageData) →
 *   {detected, landmarks, angles} → PoseRuleMapper.map(angles) / anglesToText(angles)。
 * 后端不可达/未检出时仍返回 {detected:false,...}，不伪造关键点（桩纪律保留）。
 */
export class PoseKeypointDetector {
  constructor(options = {}) {
    this.modelComplexity = options.modelComplexity || 1;
    this.minDetectionConfidence = options.minDetectionConfidence || 0.5;
    this.pose = null;
    this.loaded = false;
    this.loading = false;
  }

  /** 标记就绪（第 15 轮 W-11：模型在服务端，本地无加载动作；resolve true 保持调用面契约）。 */
  async load() {
    if (this.loaded) return true;
    console.info('[PoseKeypointDetector] DWPose 后端通道已接线（/api/detect-pose-dwpose）。');
    this.loaded = true;
    return true;
  }

  /**
   * 检测：走 DWPose 后端（与 pose-studio-dual 双帧管线同一通道），并把关节欧拉角
   * 适配成 PoseRuleMapper / anglesToText 消费的形状。
   * 后端不可达 / 未检出人体 / 关节缺失时返回 {detected:false,...}——不伪造关键点。
   * @param {string} imageData base64 图片数据
   */
  async detect(imageData) {
    try {
      const result = await runDwposeDetection(imageData);
      const angles = flatJointsToAngles(result.flatJoints, result.keypoints);
      // 兜底：关键点全缺（keypoints_normalized 为空）时算不出复合字段，视为未检出
      const hasBody = result.keypoints && (result.keypoints.leftShoulder || result.keypoints.rightShoulder);
      if (!hasBody || !result.flatJoints || Object.keys(result.flatJoints).length === 0) {
        return { detected: false, landmarks: null, angles: null, reason: '未检出人体关键点' };
      }
      return {
        detected: true,
        landmarks: result.keypoints,
        angles,
        flatJoints: result.flatJoints,
        cameraPose: result.cameraPose,
      };
    } catch (e) {
      console.warn('[PoseKeypointDetector] DWPose 后端不可达：', e && e.message || e);
      return { detected: false, landmarks: null, angles: null, reason: String(e && e.message || e) };
    }
  }

  /** 角度描述文本：空角度安全返回空串。 */
  static anglesToText(angles) {
    if (!angles) return '';
    const fmt = (v) => (typeof v === 'number' ? v.toFixed(0) : '0');
    const lines = [];
    if (angles.leftShoulder) lines.push(`左肩: 屈${fmt(angles.leftShoulder.flexion)}° 外展${fmt(angles.leftShoulder.abduction)}°`);
    if (typeof angles.leftElbow === 'number') lines.push(`左肘: 屈${fmt(angles.leftElbow)}°`);
    if (angles.rightShoulder) lines.push(`右肩: 屈${fmt(angles.rightShoulder.flexion)}° 外展${fmt(angles.rightShoulder.abduction)}°`);
    if (typeof angles.rightElbow === 'number') lines.push(`右肘: 屈${fmt(angles.rightElbow)}°`);
    if (angles.leftHip) lines.push(`左髋: 屈${fmt(angles.leftHip.flexion)}°`);
    if (typeof angles.leftKnee === 'number') lines.push(`左膝: 屈${fmt(angles.leftKnee)}°`);
    if (angles.rightHip) lines.push(`右髋: 屈${fmt(angles.rightHip.flexion)}°`);
    if (typeof angles.rightKnee === 'number') lines.push(`右膝: 屈${fmt(angles.rightKnee)}°`);
    if (angles.torso) lines.push(`躯干: 前倾${fmt(angles.torso.forwardLean)}° 侧倾${fmt(angles.torso.sideLean)}°`);
    if (angles.head) lines.push(`头部: 倾斜${fmt(angles.head.tilt)}°`);
    return lines.join('\n');
  }

  /** 释放资源（桩无模型句柄，空操作）。 */
  dispose() {
    this.pose = null;
    this.loaded = false;
  }
}
