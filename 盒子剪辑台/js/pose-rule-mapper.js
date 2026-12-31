/**
 * pose-rule-mapper.js — 关节角度 → 宏语言动作 规则映射
 *
 * 路径B核心模块：基于Mediapipe关键点计算出的关节角度，
 * 通过规则匹配输出18种宏语言动作之一。
 *
 * 匹配优先级：
 * 1. 下肢（sit/stand/jump/walk/run）— 下肢角度最稳定
 * 2. 上肢（wave/cheer/attack/point/cast）— 上肢动作变化多
 * 3. 躯干/头部（bow/nod/hit/dodge/look_around）
 *
 * 输出格式与路径A（API识别）完全一致，确保宏命令接口统一。
 */

// 18种宏语言动作白名单（与服务端保持一致）
const VALID_ACTIONS = [
  'character_walk', 'character_run', 'character_stop',
  'character_wave', 'character_bow', 'character_nod',
  'character_shake_head', 'character_look_around',
  'character_point', 'character_cheer',
  'character_attack', 'character_cast',
  'character_hit', 'character_dodge',
  'character_sit', 'character_stand', 'character_jump',
];

/**
 * 规则映射器
 */
export class PoseRuleMapper {
  constructor(options = {}) {
    // 角度阈值（可根据测试结果调优）
    this.thresholds = {
      // 坐姿：髋屈和膝屈都大于60度
      sitHipFlexion: 60,
      sitKneeFlexion: 60,
      // 站立：髋屈和膝屈都小于20度
      standHipFlexion: 20,
      standKneeFlexion: 20,
      // 跳跃：膝盖弯曲30-90度 + 双脚离地
      jumpKneeMin: 30,
      jumpKneeMax: 90,
      // 行走：单侧膝屈20-60度 + 双脚前后
      walkKneeMin: 20,
      walkKneeMax: 60,
      // 跑步：膝屈40-80度 + 躯干前倾>10度
      runKneeMin: 40,
      runKneeMax: 80,
      runTorsoLean: 10,
      // 挥手：单侧肩外展>120 + 手腕高于肩
      waveShoulderAbduction: 120,
      // 欢呼：双侧肩外展>150
      cheerShoulderAbduction: 150,
      // 攻击：肩屈>60 + 肘屈<90 + 手前伸
      attackShoulderFlexion: 60,
      attackElbowMax: 90,
      // 指向：肩屈>90 + 肘屈<30（手臂伸直）
      pointShoulderFlexion: 90,
      pointElbowMax: 30,
      // 施法：双侧肩屈>45 + 双手前伸
      castShoulderFlexion: 45,
      // 鞠躬：躯干前倾>30
      bowTorsoLean: 30,
      // 点头：头部前倾>15
      nodHeadTilt: 15,
      // 受击：躯干后仰>15
      hitTorsoBack: 15,
      // 闪避：躯干侧倾>20
      dodgeTorsoSide: 20,
    };
    Object.assign(this.thresholds, options.thresholds || {});
  }

  /**
   * 主映射函数
   * @param {Object} angles - pose-keypoint.js计算出的角度数据
   * @returns {Object} { primary_action, confidence, actions, facing, description, matchLog }
   */
  map(angles) {
    if (!angles) {
      return {
        recognized: false,
        primary_action: 'character_stand',
        confidence: 0,
        actions: [],
        facing: 'front',
        description: '无角度数据',
        matchLog: [],
      };
    }

    const t = this.thresholds;
    const log = [];

    // ===== 第一阶段：下肢判断 =====
    const lowerResult = this._matchLowerBody(angles, t, log);

    // ===== 第二阶段：上肢判断 =====
    const upperResult = this._matchUpperBody(angles, t, log);

    // ===== 第三阶段：躯干/头部判断 =====
    const torsoResult = this._matchTorsoHead(angles, t, log);

    // ===== 综合决策 =====
    // 下肢优先级最高（坐姿/站姿/跳跃等基础姿态）
    let finalAction = lowerResult.action;
    let confidence = lowerResult.confidence;
    let description = lowerResult.description;

    // 如果下肢是"站立"（基础姿态），则上肢动作可以覆盖
    if (finalAction === 'character_stand' && upperResult.action && upperResult.confidence > 0.5) {
      finalAction = upperResult.action;
      confidence = upperResult.confidence;
      description = upperResult.description;
      log.push(`[决策] 下肢为站立基础姿态，上肢动作(${upperResult.action})覆盖`);
    }

    // 如果下肢和上肢都是基础/无，检查躯干动作
    if (finalAction === 'character_stand' && !upperResult.action && torsoResult.action) {
      finalAction = torsoResult.action;
      confidence = torsoResult.confidence;
      description = torsoResult.description;
      log.push(`[决策] 采用躯干/头部动作: ${torsoResult.action}`);
    }

    // 构建actions数组（与路径A格式一致）
    const actions = [{
      type: finalAction,
      id: 'a',
      time: 0,
      duration: 2,
      intensity: this._calcIntensity(finalAction, angles),
    }];

    // 判断朝向
    const facing = this._calcFacing(angles);

    return {
      recognized: true,
      primary_action: finalAction,
      confidence: Math.round(confidence * 100) / 100,
      actions,
      facing,
      description,
      matchLog: log,
      angles: this._summarizeAngles(angles),
    };
  }

  /**
   * 下肢匹配
   */
  _matchLowerBody(angles, t, log) {
    const LHip = angles.leftHip.flexion;
    const RHip = angles.rightHip.flexion;
    const LKnee = angles.leftKnee;
    const RKnee = angles.rightKnee;
    const avgHip = (LHip + RHip) / 2;
    const avgKnee = (LKnee + RKnee) / 2;

    log.push(`[下肢] 髋屈: 左${LHip.toFixed(0)}° 右${RHip.toFixed(0)}° (均${avgHip.toFixed(0)}°)`);
    log.push(`[下肢] 膝屈: 左${LKnee.toFixed(0)}° 右${RKnee.toFixed(0)}° (均${avgKnee.toFixed(0)}°)`);

    // 坐姿：髋屈和膝屈都大
    if (avgHip > t.sitHipFlexion && avgKnee > t.sitKneeFlexion) {
      const conf = Math.min(1, (avgHip - t.sitHipFlexion) / 30 + (avgKnee - t.sitKneeFlexion) / 30 + 0.5);
      log.push(`[下肢] ✓ 坐姿: 髋屈>${t.sitHipFlexion}° 膝屈>${t.sitKneeFlexion}° (置信度${conf.toFixed(2)})`);
      return {
        action: 'character_sit',
        confidence: conf,
        description: `髋部弯曲${avgHip.toFixed(0)}°，膝盖弯曲${avgKnee.toFixed(0)}°，呈现坐姿`,
      };
    }

    // 跳跃：膝盖弯曲 + 双脚离地（脚踝y坐标高）
    const feetOffGround = angles.feet.leftFootY > 0.1 && angles.feet.rightFootY > 0.1;
    if (avgKnee > t.jumpKneeMin && avgKnee < t.jumpKneeMax && feetOffGround) {
      log.push(`[下肢] ✓ 跳跃: 膝屈${avgKnee.toFixed(0)}° + 双脚离地`);
      return {
        action: 'character_jump',
        confidence: 0.8,
        description: `膝盖弯曲${avgKnee.toFixed(0)}°，双脚离地，呈现跳跃姿态`,
      };
    }

    // 行走/跑步：左右膝屈差异大（一前一后）
    const kneeDiff = Math.abs(LKnee - RKnee);
    const hipDiff = Math.abs(LHip - RHip);
    if (kneeDiff > 15 || hipDiff > 15) {
      if (avgKnee > t.runKneeMin && avgKnee < t.runKneeMax && angles.torso.forwardLean > t.runTorsoLean) {
        log.push(`[下肢] ✓ 跑步: 膝屈差异${kneeDiff.toFixed(0)}° + 躯干前倾${angles.torso.forwardLean.toFixed(0)}°`);
        return {
          action: 'character_run',
          confidence: 0.75,
          description: `左右膝盖弯曲差异${kneeDiff.toFixed(0)}°，躯干前倾${angles.torso.forwardLean.toFixed(0)}°，呈现跑步姿态`,
        };
      }
      if (avgKnee > t.walkKneeMin && avgKnee < t.walkKneeMax) {
        log.push(`[下肢] ✓ 行走: 膝屈差异${kneeDiff.toFixed(0)}°`);
        return {
          action: 'character_walk',
          confidence: 0.7,
          description: `左右膝盖弯曲差异${kneeDiff.toFixed(0)}°，呈现行走姿态`,
        };
      }
    }

    // 站立：髋屈和膝屈都小
    if (avgHip < t.standHipFlexion && avgKnee < t.standKneeFlexion) {
      log.push(`[下肢] ✓ 站立: 髋屈<${t.standHipFlexion}° 膝屈<${t.standKneeFlexion}° (基础姿态)`);
      return {
        action: 'character_stand',
        confidence: 0.9,
        description: `髋部弯曲${avgHip.toFixed(0)}°，膝盖弯曲${avgKnee.toFixed(0)}°，直立站立`,
      };
    }

    // 无法明确判断，默认站立
    log.push(`[下肢] ? 无法明确判断，默认站立`);
    return {
      action: 'character_stand',
      confidence: 0.4,
      description: `下肢角度不明确（髋${avgHip.toFixed(0)}° 膝${avgKnee.toFixed(0)}°），默认站立`,
    };
  }

  /**
   * 上肢匹配
   */
  _matchUpperBody(angles, t, log) {
    const LShoulderAbd = angles.leftShoulder.abduction;
    const RShoulderAbd = angles.rightShoulder.abduction;
    const LShoulderFlex = angles.leftShoulder.flexion;
    const RShoulderFlex = angles.rightShoulder.flexion;
    const LElbow = angles.leftElbow;
    const RElbow = angles.rightElbow;
    const LWristHigh = angles.wristHeight.left < 0; // 负值=手腕高于肩
    const RWristHigh = angles.wristHeight.right < 0;

    log.push(`[上肢] 肩外展: 左${LShoulderAbd.toFixed(0)}° 右${RShoulderAbd.toFixed(0)}°`);
    log.push(`[上肢] 肩屈: 左${LShoulderFlex.toFixed(0)}° 右${RShoulderFlex.toFixed(0)}°`);
    log.push(`[上肢] 肘屈: 左${LElbow.toFixed(0)}° 右${RElbow.toFixed(0)}°`);
    log.push(`[上肢] 手腕高于肩: 左${LWristHigh} 右${RWristHigh}`);

    // 欢呼：双侧肩外展都很大
    if (LShoulderAbd > t.cheerShoulderAbduction && RShoulderAbd > t.cheerShoulderAbduction) {
      log.push(`[上肢] ✓ 欢呼: 双侧肩外展>${t.cheerShoulderAbduction}°`);
      return {
        action: 'character_cheer',
        confidence: 0.85,
        description: `双侧肩膀外展${LShoulderAbd.toFixed(0)}°/${RShoulderAbd.toFixed(0)}°，双臂高举欢呼`,
      };
    }

    // 挥手：单侧肩外展大 + 手腕高于肩
    const waveLeft = LShoulderAbd > t.waveShoulderAbduction && LWristHigh;
    const waveRight = RShoulderAbd > t.waveShoulderAbduction && RWristHigh;
    if (waveLeft || waveRight) {
      const side = waveLeft ? '左' : '右';
      const abd = waveLeft ? LShoulderAbd : RShoulderAbd;
      log.push(`[上肢] ✓ 挥手: ${side}肩外展${abd.toFixed(0)}° + 手腕高于肩`);
      return {
        action: 'character_wave',
        confidence: 0.8,
        description: `${side}侧肩膀外展${abd.toFixed(0)}°，手腕高于肩膀，呈现挥手姿态`,
      };
    }

    // 指向：单侧肩屈大 + 肘屈小（手臂伸直）
    const pointLeft = LShoulderFlex > t.pointShoulderFlexion && LElbow < t.pointElbowMax;
    const pointRight = RShoulderFlex > t.pointShoulderFlexion && RElbow < t.pointElbowMax;
    if (pointLeft || pointRight) {
      const side = pointLeft ? '左' : '右';
      log.push(`[上肢] ✓ 指向: ${side}肩屈>${t.pointShoulderFlexion}° + 肘屈<${t.pointElbowMax}°(伸直)`);
      return {
        action: 'character_point',
        confidence: 0.75,
        description: `${side}侧手臂前伸且肘部伸直，呈现指向前方姿态`,
      };
    }

    // 攻击：单侧肩屈大 + 肘屈中等 + 手前伸
    const attackLeft = LShoulderFlex > t.attackShoulderFlexion && LElbow < t.attackElbowMax && LElbow > t.pointElbowMax;
    const attackRight = RShoulderFlex > t.attackShoulderFlexion && RElbow < t.attackElbowMax && RElbow > t.pointElbowMax;
    if (attackLeft || attackRight) {
      const side = attackLeft ? '左' : '右';
      log.push(`[上肢] ✓ 攻击: ${side}肩屈>${t.attackShoulderFlexion}° + 肘屈${t.pointElbowMax}-${t.attackElbowMax}°(弯曲出拳)`);
      return {
        action: 'character_attack',
        confidence: 0.7,
        description: `${side}侧手臂前伸且肘部弯曲，呈现出拳攻击姿态`,
      };
    }

    // 施法：双侧肩屈中等 + 双手前伸
    if (LShoulderFlex > t.castShoulderFlexion && RShoulderFlex > t.castShoulderFlexion) {
      log.push(`[上肢] ✓ 施法: 双侧肩屈>${t.castShoulderFlexion}°`);
      return {
        action: 'character_cast',
        confidence: 0.65,
        description: `双侧手臂前伸，呈现施法姿态`,
      };
    }

    log.push(`[上肢] - 无明显上肢动作`);
    return { action: null, confidence: 0, description: '' };
  }

  /**
   * 躯干/头部匹配
   */
  _matchTorsoHead(angles, t, log) {
    const torsoLean = angles.torso.forwardLean;
    const torsoSide = angles.torso.sideLean;
    const headTilt = angles.head.tilt;

    log.push(`[躯干] 前倾: ${torsoLean.toFixed(0)}° 侧倾: ${torsoSide.toFixed(0)}°`);
    log.push(`[头部] 倾斜: ${headTilt.toFixed(0)}°`);

    // 鞠躬：躯干前倾大
    if (torsoLean > t.bowTorsoLean) {
      log.push(`[躯干] ✓ 鞠躬: 躯干前倾>${t.bowTorsoLean}°`);
      return {
        action: 'character_bow',
        confidence: 0.8,
        description: `躯干前倾${torsoLean.toFixed(0)}°，呈现鞠躬姿态`,
      };
    }

    // 受击：躯干后仰（前倾角度接近180或侧倾异常）
    // 注意：前倾角度是与垂直方向的夹角，后仰时也是大角度，需要结合其他特征
    // 简化：如果躯干侧倾大且手臂有防御姿态，判断为受击/闪避

    // 闪避：躯干侧倾大
    if (torsoSide > t.dodgeTorsoSide && torsoSide < 160) {
      log.push(`[躯干] ✓ 闪避: 躯干侧倾>${t.dodgeTorsoSide}°`);
      return {
        action: 'character_dodge',
        confidence: 0.6,
        description: `躯干侧倾${torsoSide.toFixed(0)}°，呈现闪避姿态`,
      };
    }

    // 点头：头部倾斜
    if (headTilt > t.nodHeadTilt && headTilt < 90) {
      log.push(`[头部] ✓ 点头: 头部倾斜>${t.nodHeadTilt}°`);
      return {
        action: 'character_nod',
        confidence: 0.5,
        description: `头部倾斜${headTilt.toFixed(0)}°，呈现点头姿态`,
      };
    }

    log.push(`[躯干] - 无明显躯干/头部动作`);
    return { action: null, confidence: 0, description: '' };
  }

  /**
   * 计算动作强度（intensity）
   */
  _calcIntensity(action, angles) {
    switch (action) {
      case 'character_wave':
        return Math.min(1.5, 0.8 + angles.leftShoulder.abduction / 180);
      case 'character_attack':
        return Math.min(1.5, 0.7 + angles.leftElbow / 180);
      case 'character_jump':
        return Math.min(1.5, 0.8 + (90 - angles.leftKnee) / 90);
      case 'character_run':
        return Math.min(1.5, 0.8 + angles.torso.forwardLean / 45);
      case 'character_sit':
        return Math.min(1.5, 0.7 + (angles.leftKnee - 60) / 60);
      default:
        return 1.0;
    }
  }

  /**
   * 判断朝向
   */
  _calcFacing(angles) {
    // 简化：根据左右肩的z坐标差异判断
    // Mediapipe的z是深度，正面时左右肩z相近
    // 这里简化为front，实际可根据关键点深度计算
    return 'front';
  }

  /**
   * 角度摘要（用于显示）
   */
  _summarizeAngles(angles) {
    return {
      leftShoulderAbduction: Math.round(angles.leftShoulder.abduction),
      leftElbow: Math.round(angles.leftElbow),
      rightShoulderAbduction: Math.round(angles.rightShoulder.abduction),
      rightElbow: Math.round(angles.rightElbow),
      leftHipFlexion: Math.round(angles.leftHip.flexion),
      leftKnee: Math.round(angles.leftKnee),
      rightHipFlexion: Math.round(angles.rightHip.flexion),
      rightKnee: Math.round(angles.rightKnee),
      torsoLean: Math.round(angles.torso.forwardLean),
    };
  }
}
