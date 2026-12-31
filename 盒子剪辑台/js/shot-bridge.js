/**
 * [文件状态: 准孤岛/零运行时调用] 标识日期:2026-09-17
 * 实际内容: 镜头系统桥接器，将电影镜头语言转换为引擎可执行的时间线事件
 * 准孤岛原因: 被game.js和cinematic-analyzer.js静态import，但全项目搜索无任何运行时调用点（shotToCameraEvent/sequenceToEvents/enhanceMacroToCinematic等导出函数零调用）
 * 功能替代: 核心镜头计算逻辑已被cinematic-grammar.js的resolveShotPose/calculateCameraForShot取代
 * 建议处理: 保留备查；如需启用应将其函数接入game.js的镜头事件生成流程，或确认无价值后归档
 * 风险: import但不调用会增加打包体积（约11KB），不影响功能
 */
/**
 * 镜头系统桥接器 - 将电影镜头语言转换为引擎可执行的时间线事件
 */

import {
  SHOT_TYPES,
  CAMERA_MOVES,
  SHOT_SEQUENCES,
  PACING,
  calculateCameraForShot,
  generateCameraMoveCommand,
} from './shot-system.js?v=202612292140';

/**
 * 将镜头类型转换为摄像机移动事件
 * @param {string} shotType - 镜头类型（如 'CLOSE_UP', 'MEDIUM'）
 * @param {Array} targetPosition - 目标位置 [x, y, z]
 * @param {string} facing - 朝向（'front', 'back', 'left', 'right'）
 * @param {number} startTime - 开始时间
 * @returns {Object} 时间线事件
 */
export function shotToCameraEvent(shotType, targetPosition, facing = 'front', startTime = 0) {
  const cameraParams = calculateCameraForShot(shotType, targetPosition, facing);
  if (!cameraParams) return null;

  return {
    time: startTime,
    action: {
      type: 'camera_move',
      to: cameraParams.position.join(','),
      lookAt: cameraParams.lookAt.join(','),
      duration: cameraParams.duration,
    },
  };
}

/**
 * 将摄像机运动意图转换为摄像机事件
 * @param {string} moveType - 运动类型（如 'DOLLY_IN', 'ORBIT_CW'）
 * @param {Array} startPosition - 起始位置
 * @param {Array} targetPosition - 目标位置
 * @param {number} startTime - 开始时间
 * @returns {Object} 时间线事件
 */
export function cameraMoveToEvent(moveType, startPosition, targetPosition, startTime = 0) {
  const moveCommand = generateCameraMoveCommand(moveType, startPosition, targetPosition);
  if (!moveCommand) return null;

  return {
    time: startTime,
    action: moveCommand,
  };
}

/**
 * 生成镜头序列的时间线事件
 * @param {string} sequenceType - 序列类型（如 'SHOT_REVERSE_SHOT'）
 * @param {Object} characters - 角色位置信息 { A: {position: [...]}, B: {position: [...]} }
 * @param {number} startTime - 开始时间
 * @returns {Array} 时间线事件数组
 */
export function sequenceToEvents(sequenceType, characters, startTime = 0) {
  const sequence = SHOT_SEQUENCES[sequenceType];
  if (!sequence) return [];

  const events = [];
  let currentTime = startTime;

  for (const step of sequence.pattern) {
    if (step.shot) {
      // 镜头类型步骤
      const target = resolveSequenceTarget(step.target, characters);
      if (target) {
        const event = shotToCameraEvent(step.shot, target.position, 'front', currentTime);
        if (event) {
          event.action.duration = step.duration || event.action.duration;
          events.push(event);
        }
      }
    } else if (step.cameraMove) {
      // 摄像机运动步骤
      const moveEvent = cameraMoveToEvent(step.cameraMove, null, null, currentTime);
      if (moveEvent) {
        moveEvent.action.duration = step.duration || moveEvent.action.duration;
        events.push(moveEvent);
      }
    }

    currentTime += step.duration || 3.0;
  }

  return events;
}

/**
 * 解析序列目标为位置
 */
function resolveSequenceTarget(targetType, characters) {
  if (!characters) return null;

  switch (targetType) {
    case 'A':
    case 'character_a':
    case 'attacker':
      return characters.A;
    case 'B':
    case 'character_b':
    case 'defender':
      return characters.B;
    case 'characters':
    case 'both':
    case 'action':
      // 返回两个角色的中点
      if (characters.A && characters.B) {
        const [ax, ay, az] = characters.A.position;
        const [bx, by, bz] = characters.B.position;
        return {
          position: [(ax + bx) / 2, (ay + by) / 2, (az + bz) / 2],
        };
      }
      return null;
    case 'scene':
    case 'environment':
      // 返回场景中心
      return { position: [0, 15, 0] };
    case 'reaction':
      // 反应镜头 - 通常是另一个角色
      return characters.B || characters.A;
    default:
      return null;
  }
}

/**
 * 生成电影级时间线
 * 将高级镜头描述转换为完整的时间线事件
 * @param {Object} cinematicDescription - 电影级描述
 * @returns {Array} 时间线事件数组
 */
export function generateCinematicTimeline(cinematicDescription) {
  const events = [];
  const { scenes = [], characters = {} } = cinematicDescription;

  let currentTime = 0;

  for (const scene of scenes) {
    if (scene.type === 'shot') {
      // 单个镜头
      const target = resolveSequenceTarget(scene.target, characters);
      if (target) {
        const event = shotToCameraEvent(scene.shotType, target.position, scene.facing || 'front', currentTime);
        if (event) {
          event.action.duration = scene.duration || event.action.duration;
          events.push(event);
        }
      }
    } else if (scene.type === 'sequence') {
      // 镜头序列
      const sequenceEvents = sequenceToEvents(scene.sequenceType, characters, currentTime);
      events.push(...sequenceEvents);
      // 更新时间为序列的总时长
      const lastEvent = sequenceEvents[sequenceEvents.length - 1];
      if (lastEvent) {
        currentTime = lastEvent.time + (lastEvent.action.duration || 3.0);
      }
    } else if (scene.type === 'cameraMove') {
      // 摄像机运动
      const event = cameraMoveToEvent(scene.moveType, scene.from, scene.to, currentTime);
      if (event) {
        event.action.duration = scene.duration || event.action.duration;
        events.push(event);
      }
    }

    // 更新时间
    currentTime += scene.duration || 3.0;
  }

  return events;
}

/**
 * 将现有宏转换为电影级宏
 * 在现有宏的基础上添加电影级镜头
 * @param {Object} macro - 现有宏对象
 * @param {string} style - 风格（'cinematic', 'documentary', 'action'）
 * @returns {Object} 电影级宏对象
 */
export function enhanceMacroToCinematic(macro, style = 'cinematic') {
  const enhanced = { ...macro };

  // 根据风格添加电影级镜头
  if (style === 'cinematic') {
    enhanced.camera = generateCinematicCamera(macro);
  } else if (style === 'documentary') {
    enhanced.camera = generateDocumentaryCamera(macro);
  } else if (style === 'action') {
    enhanced.camera = generateActionCamera(macro);
  }

  return enhanced;
}

/**
 * 生成电影级摄像机指令
 */
function generateCinematicCamera(macro) {
  const camera = [];
  const duration = macro.duration || 10;
  const characters = {};

  // 提取角色位置
  if (macro.characters) {
    macro.characters.forEach((char, idx) => {
      const id = String.fromCharCode(65 + idx); // A, B, C...
      characters[id] = { position: char.position };
    });
  }

  // 生成建立镜头
  camera.push({
    time: 0,
    type: 'move',
    to: '0,22,18',
    lookAt: '0,16,0',
    duration: 3,
  });

  // 根据宏的动作生成镜头
  let currentTime = 3;
  const actionInterval = Math.max(2, (duration - 6) / (macro.characters?.[0]?.actions?.length || 3));

  if (macro.characters && macro.characters.length > 0) {
    // 第一个角色的动作
    const char1 = macro.characters[0];
    char1.actions?.forEach((action, idx) => {
      if (action.type === 'walk') {
        // 行走 - 中景跟随
        camera.push({
          time: currentTime,
          type: 'move',
          to: `${char1.position[0]},18,10`,
          lookAt: `${char1.position[0]},16,0`,
          duration: 2,
        });
      } else if (['wave', 'bow', 'nod'].includes(action.type)) {
        // 问候动作 - 特写
        camera.push({
          time: currentTime,
          type: 'move',
          to: `${char1.position[0] - 2},17,5`,
          lookAt: `${char1.position[0]},17,0`,
          duration: 2,
        });
      } else if (['attack', 'kick', 'uppercut'].includes(action.type)) {
        // 攻击动作 - 动态镜头
        camera.push({
          time: currentTime,
          type: 'move',
          to: `${char1.position[0] - 3},17,6`,
          lookAt: `${char1.position[0]},16,0`,
          duration: 1.5,
        });
      }

      currentTime += actionInterval;
    });

    // 如果有第二个角色，添加正反打
    if (macro.characters.length > 1) {
      const char2 = macro.characters[1];
      camera.push({
        time: currentTime,
        type: 'move',
        to: `${char2.position[0] + 2},17,5`,
        lookAt: `${char2.position[0]},17,0`,
        duration: 2,
      });
      currentTime += 2;
    }
  }

  // 环绕镜头
  camera.push({
    time: currentTime,
    type: 'orbit',
    center: '0,16,0',
    radius: 12,
    height: 18,
    duration: 4,
  });
  currentTime += 4;

  // 结束镜头 - 拉远
  camera.push({
    time: currentTime,
    type: 'move',
    to: '0,22,18',
    lookAt: '0,16,0',
    duration: 2,
  });

  return camera;
}

/**
 * 生成纪录片风格摄像机指令
 */
function generateDocumentaryCamera(macro) {
  // 纪录片风格：更多手持感、自然跟随
  const camera = [];
  const duration = macro.duration || 10;

  camera.push({
    time: 0,
    type: 'move',
    to: '0,18,15',
    lookAt: '0,16,0',
    duration: 2,
  });

  // 自然跟随角色
  if (macro.characters && macro.characters.length > 0) {
    const char = macro.characters[0];
    camera.push({
      time: 2,
      type: 'follow',
      target: char.id,
      distance: 8,
      height: 2,
      duration: duration - 4,
    });
  }

  camera.push({
    time: duration - 2,
    type: 'move',
    to: '0,20,18',
    lookAt: '0,16,0',
    duration: 2,
  });

  return camera;
}

/**
 * 生成动作风格摄像机指令
 */
function generateActionCamera(macro) {
  // 动作风格：快速切换、动态镜头
  const camera = [];
  const duration = macro.duration || 10;

  camera.push({
    time: 0,
    type: 'move',
    to: '0,20,15',
    lookAt: '0,16,0',
    duration: 1,
  });

  // 快速切换镜头
  let currentTime = 1;
  const shotDuration = 1.5;

  if (macro.characters) {
    macro.characters.forEach((char, idx) => {
      char.actions?.forEach((action) => {
        if (['attack', 'kick', 'uppercut', 'dodge'].includes(action.type)) {
          camera.push({
            time: currentTime,
            type: 'move',
            to: `${char.position[0] - 2},17,5`,
            lookAt: `${char.position[0]},16,0`,
            duration: shotDuration,
          });
          currentTime += shotDuration;
        }
      });
    });
  }

  // 环绕展示
  camera.push({
    time: currentTime,
    type: 'orbit',
    center: '0,16,0',
    radius: 10,
    height: 17,
    duration: 3,
  });
  currentTime += 3;

  // 结束
  camera.push({
    time: currentTime,
    type: 'move',
    to: '0,22,18',
    lookAt: '0,16,0',
    duration: 1,
  });

  return camera;
}

/**
 * 获取镜头类型的描述信息
 */
export function getShotTypeInfo(shotType) {
  return SHOT_TYPES[shotType] || null;
}

/**
 * 获取摄像机运动类型的描述信息
 */
export function getCameraMoveInfo(moveType) {
  return CAMERA_MOVES[moveType] || null;
}

/**
 * 获取镜头序列的描述信息
 */
export function getSequenceInfo(sequenceType) {
  return SHOT_SEQUENCES[sequenceType] || null;
}

/**
 * 获取所有可用的镜头类型
 */
export function getAllShotTypes() {
  return Object.keys(SHOT_TYPES);
}

/**
 * 获取所有可用的摄像机运动
 */
export function getAllCameraMoves() {
  return Object.keys(CAMERA_MOVES);
}

/**
 * 获取所有可用的镜头序列
 */
export function getAllSequences() {
  return Object.keys(SHOT_SEQUENCES);
}
