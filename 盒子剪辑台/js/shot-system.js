/**
 * 电影镜头系统 - Cinematic Shot System
 * 提供专业电影语言的抽象层，将导演意图转化为摄像机/角色命令
 */

// ============================================================================
// 镜头类型定义
// ============================================================================

export const SHOT_TYPES = {
  // 景别
  EXTREME_CLOSE_UP: {
    name: '大特写',
    nameEn: 'Extreme Close-Up',
    distance: 2.5,      // 摄像机距离角色
    height: 0.3,        // 相对于角色身体中心的高度偏移
    fov: 45,            // 视场角
    purpose: '强调情感细节、眼神、表情',
    duration: 2.0,      // 默认持续时间
  },
  CLOSE_UP: {
    name: '特写',
    nameEn: 'Close-Up',
    distance: 4.0,
    height: 0.2,
    fov: 50,
    purpose: '展示角色面部表情、对话',
    duration: 2.5,
  },
  MEDIUM_CLOSE_UP: {
    name: '中近景',
    nameEn: 'Medium Close-Up',
    distance: 6.0,
    height: 0.1,
    fov: 55,
    purpose: '对话场景、半身像',
    duration: 3.0,
  },
  MEDIUM: {
    name: '中景',
    nameEn: 'Medium Shot',
    distance: 8.0,
    height: 0,
    fov: 60,
    purpose: '展示角色动作、手势',
    duration: 3.5,
  },
  MEDIUM_WIDE: {
    name: '中远景',
    nameEn: 'Medium Wide Shot',
    distance: 10.0,
    height: -0.1,
    fov: 65,
    purpose: '展示角色与环境关系',
    duration: 4.0,
  },
  WIDE: {
    name: '远景',
    nameEn: 'Wide Shot',
    distance: 15.0,
    height: -0.2,
    fov: 70,
    purpose: '展示场景全貌、多角色互动',
    duration: 4.5,
  },
  EXTREME_WIDE: {
    name: '大远景',
    nameEn: 'Extreme Wide Shot',
    distance: 25.0,
    height: -0.3,
    fov: 75,
    purpose: '建立场景、展示宏大环境',
    duration: 5.0,
  },
  BIRD_EYE: {
    name: '鸟瞰',
    nameEn: "Bird's Eye View",
    distance: 20.0,
    height: 15.0,       // 高角度
    fov: 60,
    purpose: '上帝视角、展示空间关系',
    duration: 4.0,
  },
  LOW_ANGLE: {
    name: '仰角',
    nameEn: 'Low Angle',
    distance: 6.0,
    height: -0.5,       // 低角度
    fov: 55,
    purpose: '强调角色权威、力量',
    duration: 3.0,
  },
  HIGH_ANGLE: {
    name: '俯角',
    nameEn: 'High Angle',
    distance: 8.0,
    height: 0.8,
    fov: 60,
    purpose: '强调角色渺小、脆弱',
    duration: 3.0,
  },
  OVER_SHOULDER: {
    name: '过肩镜头',
    nameEn: 'Over-the-Shoulder',
    distance: 5.0,
    height: 0.15,
    fov: 55,
    purpose: '对话场景、建立空间关系',
    duration: 3.0,
    offset: 1.5,        // 从角色肩膀后方偏移
  },
};

// ============================================================================
// 摄像机运动意图
// ============================================================================

export const CAMERA_MOVES = {
  DOLLY_IN: {
    name: '推镜头',
    nameEn: 'Dolly In',
    type: 'move',
    speed: 'slow',      // slow, medium, fast
    purpose: '逐渐聚焦、制造紧张感',
    duration: 3.0,
  },
  DOLLY_OUT: {
    name: '拉镜头',
    nameEn: 'Dolly Out',
    type: 'move',
    speed: 'medium',
    purpose: '揭示环境、制造惊讶',
    duration: 3.0,
  },
  CRANE_UP: {
    name: '升镜头',
    nameEn: 'Crane Up',
    type: 'move',
    direction: 'up',
    speed: 'slow',
    purpose: '展示宏大场景、升华情感',
    duration: 4.0,
  },
  CRANE_DOWN: {
    name: '降镜头',
    nameEn: 'Crane Down',
    type: 'move',
    direction: 'down',
    speed: 'medium',
    purpose: '聚焦角色、进入场景',
    duration: 3.5,
  },
  TRACKING: {
    name: '跟踪镜头',
    nameEn: 'Tracking Shot',
    type: 'follow',
    speed: 'match',     // 匹配角色速度
    purpose: '跟随角色移动、沉浸感',
    duration: 5.0,
  },
  PAN_LEFT: {
    name: '左摇',
    nameEn: 'Pan Left',
    type: 'pan',
    direction: 'left',
    speed: 'medium',
    purpose: '揭示左侧信息',
    duration: 2.0,
  },
  PAN_RIGHT: {
    name: '右摇',
    nameEn: 'Pan Right',
    type: 'pan',
    direction: 'right',
    speed: 'medium',
    purpose: '揭示右侧信息',
    duration: 2.0,
  },
  TILT_UP: {
    name: '上摇',
    nameEn: 'Tilt Up',
    type: 'tilt',
    direction: 'up',
    speed: 'slow',
    purpose: '展示高度、强调权威',
    duration: 2.5,
  },
  TILT_DOWN: {
    name: '下摇',
    nameEn: 'Tilt Down',
    type: 'tilt',
    direction: 'down',
    speed: 'medium',
    purpose: '聚焦地面、展示细节',
    duration: 2.0,
  },
  ORBIT_CW: {
    name: '顺时针环绕',
    nameEn: 'Orbit Clockwise',
    type: 'orbit',
    direction: 'cw',
    speed: 'slow',
    purpose: '展示角色全貌、戏剧性',
    duration: 6.0,
  },
  ORBIT_CCW: {
    name: '逆时针环绕',
    nameEn: 'Orbit Counter-Clockwise',
    type: 'orbit',
    direction: 'ccw',
    speed: 'slow',
    purpose: '展示角色全貌、戏剧性',
    duration: 6.0,
  },
  HANDHELD: {
    name: '手持感',
    nameEn: 'Handheld',
    type: 'shake',
    intensity: 'light', // light, medium, heavy
    purpose: '真实感、紧迫感、纪录片风格',
    duration: 4.0,
  },
  ZOOM_IN: {
    name: '变焦推',
    nameEn: 'Zoom In',
    type: 'zoom',
    direction: 'in',
    speed: 'fast',
    purpose: '突然聚焦、强调',
    duration: 1.5,
  },
  ZOOM_OUT: {
    name: '变焦拉',
    nameEn: 'Zoom Out',
    type: 'zoom',
    direction: 'out',
    speed: 'medium',
    purpose: '揭示环境、制造惊讶',
    duration: 2.0,
  },
};

// ============================================================================
// 镜头序列模板
// ============================================================================

export const SHOT_SEQUENCES = {
  // 正反打（对话场景）
  SHOT_REVERSE_SHOT: {
    name: '正反打',
    nameEn: 'Shot-Reverse-Shot',
    pattern: [
      { shot: 'MEDIUM_CLOSE_UP', target: 'A', duration: 2.5 },
      { shot: 'MEDIUM_CLOSE_UP', target: 'B', duration: 2.5 },
      { shot: 'CLOSE_UP', target: 'A', duration: 2.0 },
      { shot: 'CLOSE_UP', target: 'B', duration: 2.0 },
    ],
    purpose: '对话场景标准模式',
  },
  
  // 建立镜头序列
  ESTABLISHING: {
    name: '建立镜头',
    nameEn: 'Establishing Shot',
    pattern: [
      { shot: 'EXTREME_WIDE', target: 'scene', duration: 4.0 },
      { shot: 'WIDE', target: 'scene', duration: 3.0 },
      { shot: 'MEDIUM_WIDE', target: 'characters', duration: 3.0 },
    ],
    purpose: '场景开场、展示环境',
  },
  
  // 动作场景覆盖
  ACTION_COVERAGE: {
    name: '动作覆盖',
    nameEn: 'Action Coverage',
    pattern: [
      { shot: 'WIDE', target: 'action', duration: 2.0 },
      { shot: 'MEDIUM', target: 'attacker', duration: 1.5 },
      { shot: 'CLOSE_UP', target: 'impact', duration: 1.0 },
      { shot: 'MEDIUM', target: 'reaction', duration: 1.5 },
    ],
    purpose: '战斗/动作场景',
  },
  
  // 情感特写序列
  EMOTIONAL_BEATS: {
    name: '情感节拍',
    nameEn: 'Emotional Beats',
    pattern: [
      { shot: 'MEDIUM', target: 'character', duration: 2.5 },
      { shot: 'CLOSE_UP', target: 'face', duration: 3.0 },
      { shot: 'EXTREME_CLOSE_UP', target: 'eyes', duration: 2.0 },
    ],
    purpose: '强调角色情感',
  },
  
  // 揭示镜头
  REVEAL: {
    name: '揭示',
    nameEn: 'Reveal',
    pattern: [
      { shot: 'CLOSE_UP', target: 'detail', duration: 2.0 },
      { cameraMove: 'DOLLY_OUT', duration: 3.0 },
      { shot: 'WIDE', target: 'context', duration: 3.0 },
    ],
    purpose: '从细节揭示全貌',
  },
  
  // 环绕展示
  ORBITAL_REVEAL: {
    name: '环绕揭示',
    nameEn: 'Orbital Reveal',
    pattern: [
      { shot: 'MEDIUM', target: 'character', duration: 2.0 },
      { cameraMove: 'ORBIT_CW', duration: 6.0 },
      { shot: 'WIDE', target: 'environment', duration: 3.0 },
    ],
    purpose: '360度展示角色与环境',
  },
};

// ============================================================================
// 节奏预设
// ============================================================================

export const PACING = {
  SLOW: {
    name: '缓慢',
    nameEn: 'Slow',
    shotDuration: 4.0,
    transitionDuration: 1.0,
    purpose: '沉思、庄严、紧张',
  },
  MEDIUM: {
    name: '中等',
    nameEn: 'Medium',
    shotDuration: 3.0,
    transitionDuration: 0.5,
    purpose: '标准叙事节奏',
  },
  FAST: {
    name: '快速',
    nameEn: 'Fast',
    shotDuration: 1.5,
    transitionDuration: 0.2,
    purpose: '紧张、兴奋、动作',
  },
  VERY_FAST: {
    name: '极快',
    nameEn: 'Very Fast',
    shotDuration: 0.8,
    transitionDuration: 0.1,
    purpose: '激烈动作、混乱、高潮',
  },
};

// ============================================================================
// 过渡类型
// ============================================================================

export const TRANSITIONS = {
  CUT: {
    name: '硬切',
    nameEn: 'Cut',
    duration: 0,
    purpose: '标准剪辑、节奏感',
  },
  DISSOLVE: {
    name: '溶解',
    nameEn: 'Dissolve',
    duration: 1.0,
    purpose: '时间流逝、梦幻',
  },
  FADE_IN: {
    name: '淡入',
    nameEn: 'Fade In',
    duration: 1.5,
    purpose: '场景开始',
  },
  FADE_OUT: {
    name: '淡出',
    nameEn: 'Fade Out',
    duration: 1.5,
    purpose: '场景结束',
  },
  WIPE: {
    name: '擦除',
    nameEn: 'Wipe',
    duration: 0.8,
    purpose: '场景转换、空间移动',
  },
};

// ============================================================================
// 焦点系统
// ============================================================================

export const FOCUS_TARGETS = {
  CHARACTER_A: {
    name: '角色A',
    type: 'character',
    id: 'A',
  },
  CHARACTER_B: {
    name: '角色B',
    type: 'character',
    id: 'B',
  },
  BOTH: {
    name: '双角色',
    type: 'characters',
    ids: ['A', 'B'],
  },
  ENVIRONMENT: {
    name: '环境',
    type: 'environment',
  },
  DETAIL: {
    name: '细节',
    type: 'detail',
  },
};

// ============================================================================
// 镜头计算器
// ============================================================================

/**
 * 根据镜头类型和目标位置计算摄像机参数
 */
export function calculateCameraForShot(shotType, targetPosition, facing = 'front') {
  const shot = SHOT_TYPES[shotType];
  if (!shot) return null;
  
  const [tx, ty, tz] = targetPosition;
  const distance = shot.distance;
  const height = shot.height;
  
  // 根据朝向计算摄像机位置
  let cx, cy, cz;
  switch (facing) {
    case 'front':
      cx = tx;
      cy = ty + height * distance;
      cz = tz + distance;
      break;
    case 'back':
      cx = tx;
      cy = ty + height * distance;
      cz = tz - distance;
      break;
    case 'left':
      cx = tx - distance;
      cy = ty + height * distance;
      cz = tz;
      break;
    case 'right':
      cx = tx + distance;
      cy = ty + height * distance;
      cz = tz;
      break;
    default:
      cx = tx;
      cy = ty + height * distance;
      cz = tz + distance;
  }
  
  return {
    position: [cx, cy, cz],
    lookAt: [tx, ty, tz],
    fov: shot.fov,
    duration: shot.duration,
  };
}

/**
 * 根据摄像机运动意图生成摄像机命令
 */
export function generateCameraMoveCommand(moveType, startPosition, targetPosition) {
  const move = CAMERA_MOVES[moveType];
  if (!move) return null;
  
  const [sx, sy, sz] = startPosition;
  const [tx, ty, tz] = targetPosition;
  
  switch (move.type) {
    case 'move':
      return {
        type: 'camera_move',
        from: [sx, sy, sz],
        to: [tx, ty, tz],
        duration: move.duration,
        easing: move.speed === 'slow' ? 'smooth' : 'linear',
      };
    
    case 'follow':
      return {
        type: 'camera_follow',
        target: targetPosition,
        duration: move.duration,
        speed: 'match',
      };
    
    case 'orbit':
      return {
        type: 'camera_orbit',
        center: targetPosition,
        radius: Math.sqrt((tx - sx) ** 2 + (tz - sz) ** 2),
        height: sy,
        duration: move.duration,
        direction: move.direction,
      };
    
    case 'pan':
      const panAngle = move.direction === 'left' ? -45 : 45;
      return {
        type: 'camera_pan',
        angle: panAngle,
        duration: move.duration,
      };
    
    case 'tilt':
      const tiltAngle = move.direction === 'up' ? 30 : -30;
      return {
        type: 'camera_tilt',
        angle: tiltAngle,
        duration: move.duration,
      };
    
    case 'zoom':
      const zoomFactor = move.direction === 'in' ? 0.5 : 2.0;
      return {
        type: 'camera_zoom',
        factor: zoomFactor,
        duration: move.duration,
      };
    
    default:
      return null;
  }
}

/**
 * 生成镜头序列的时间线事件
 */
export function generateShotSequence(sequenceType, characters, startTime = 0) {
  const sequence = SHOT_SEQUENCES[sequenceType];
  if (!sequence) return [];
  
  const events = [];
  let currentTime = startTime;
  
  for (const step of sequence.pattern) {
    if (step.shot) {
      // 镜头类型步骤
      const target = resolveTarget(step.target, characters);
      if (target) {
        const cameraParams = calculateCameraForShot(step.shot, target.position);
        events.push({
          time: currentTime,
          action: {
            type: 'camera_move',
            from: null, // 将从当前位置计算
            to: cameraParams.position,
            lookAt: cameraParams.lookAt,
            duration: step.duration || cameraParams.duration,
          },
        });
      }
    } else if (step.cameraMove) {
      // 摄像机运动步骤
      const moveCommand = generateCameraMoveCommand(step.cameraMove, null, null);
      if (moveCommand) {
        events.push({
          time: currentTime,
          action: moveCommand,
        });
      }
    }
    
    currentTime += step.duration || 3.0;
  }
  
  return events;
}

/**
 * 解析目标（角色、环境等）为位置
 */
function resolveTarget(targetType, characters) {
  switch (targetType) {
    case 'A':
    case 'character_a':
      return characters.A;
    case 'B':
    case 'character_b':
      return characters.B;
    case 'characters':
    case 'both':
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
    default:
      return null;
  }
}

// ============================================================================
// 电影级场景生成器
// ============================================================================

/**
 * 生成电影级场景宏
 * @param {string} sceneType - 场景类型（greeting, conversation, fight, etc.）
 * @param {object} options - 选项（节奏、风格等）
 */
export function generateCinematicScene(sceneType, options = {}) {
  const pacing = options.pacing || 'MEDIUM';
  const style = options.style || 'standard';
  
  switch (sceneType) {
    case 'greeting':
      return generateCinematicGreeting(pacing, style);
    case 'conversation':
      return generateCinematicConversation(pacing, style);
    case 'fight':
      return generateCinematicFight(pacing, style);
    default:
      return null;
  }
}

/**
 * 生成电影级问候场景
 */
function generateCinematicGreeting(pacing, style) {
  const p = PACING[pacing];
  
  return {
    id: 'cinematic_greeting',
    name: '电影级问候',
    description: '专业的电影级问候场景，包含建立镜头、正反打、情感特写',
    duration: 20,
    scene: { type: 'plains', weather: 'clear', time: 'day' },
    characters: [
      {
        id: 'A',
        skin: 'hero',
        position: [-5, 15, 0],
        actions: [
          { time: 2, type: 'walk', path: '-5,15,0;-1,15,0', speed: 2 },
          { time: 6, type: 'wave', speed: 1.5 },
          { time: 10, type: 'bow', speed: 1 },
          { time: 14, type: 'nod', speed: 1.5 },
        ],
      },
      {
        id: 'B',
        skin: 'villager',
        position: [5, 15, 0],
        actions: [
          { time: 2, type: 'walk', path: '5,15,0;1,15,0', speed: 2 },
          { time: 6, type: 'wave', speed: 1.5 },
          { time: 10, type: 'bow', speed: 1 },
          { time: 14, type: 'nod', speed: 1.5 },
        ],
      },
    ],
    camera: [
      // 建立镜头
      { time: 0, type: 'move', to: '0,25,20', lookAt: '0,16,0', duration: 3 },
      // 中景展示两人相遇
      { time: 3, type: 'move', to: '0,18,12', lookAt: '0,16,0', duration: 2 },
      // 正反打 - 角色A特写
      { time: 5, type: 'move', to: '-3,17,6', lookAt: '-1,17,0', duration: 2 },
      // 正反打 - 角色B特写
      { time: 7, type: 'move', to: '3,17,6', lookAt: '1,17,0', duration: 2 },
      // 中景展示鞠躬
      { time: 9, type: 'move', to: '0,18,10', lookAt: '0,16,0', duration: 2 },
      // 情感特写 - 角色A
      { time: 11, type: 'move', to: '-2,17.5,4', lookAt: '-1,17,0', duration: 2 },
      // 情感特写 - 角色B
      { time: 13, type: 'move', to: '2,17.5,4', lookAt: '1,17,0', duration: 2 },
      // 环绕镜头
      { time: 15, type: 'orbit', center: '0,16,0', radius: 12, height: 18, duration: 4 },
      // 拉远结束
      { time: 19, type: 'move', to: '0,25,20', lookAt: '0,16,0', duration: 1 },
    ],
    subtitles: [
      { time: 5, speaker: '英雄', text: '你好！', duration: 2 },
      { time: 7, speaker: '村民', text: '你好！很高兴见到你。', duration: 2 },
      { time: 11, speaker: '英雄', text: '我也是！', duration: 2 },
    ],
  };
}

/**
 * 生成电影级对话场景
 */
function generateCinematicConversation(pacing, style) {
  const p = PACING[pacing];
  
  return {
    id: 'cinematic_conversation',
    name: '电影级对话',
    description: '专业的对话场景，包含正反打、反应镜头、情感节拍',
    duration: 30,
    scene: { type: 'village', weather: 'clear', time: 'day' },
    characters: [
      {
        id: 'A',
        skin: 'hero',
        position: [-3, 15, 0],
        actions: [
          { time: 2, type: 'walk', path: '-3,15,0;-1,15,0', speed: 1.5 },
          { time: 5, type: 'nod', speed: 1 },
          { time: 8, type: 'point', speed: 1 },
          { time: 12, type: 'shake_head', speed: 1 },
          { time: 16, type: 'wave', speed: 1 },
          { time: 20, type: 'bow', speed: 1 },
        ],
      },
      {
        id: 'B',
        skin: 'villager',
        position: [3, 15, 0],
        actions: [
          { time: 2, type: 'walk', path: '3,15,0;1,15,0', speed: 1.5 },
          { time: 5, type: 'nod', speed: 1 },
          { time: 8, type: 'look_around', speed: 1 },
          { time: 12, type: 'nod', speed: 1 },
          { time: 16, type: 'cheer', speed: 1 },
          { time: 20, type: 'bow', speed: 1 },
        ],
      },
    ],
    camera: [
      // 建立镜头
      { time: 0, type: 'move', to: '0,22,18', lookAt: '0,16,0', duration: 3 },
      // 中景展示相遇
      { time: 3, type: 'move', to: '0,18,10', lookAt: '0,16,0', duration: 2 },
      // 正反打序列
      { time: 5, type: 'move', to: '-2,17,5', lookAt: '-1,17,0', duration: 2 },
      { time: 7, type: 'move', to: '2,17,5', lookAt: '1,17,0', duration: 2 },
      { time: 9, type: 'move', to: '-2,17,5', lookAt: '-1,17,0', duration: 2 },
      { time: 11, type: 'move', to: '2,17,5', lookAt: '1,17,0', duration: 2 },
      // 反应镜头
      { time: 13, type: 'move', to: '-1.5,17.5,4', lookAt: '-1,17,0', duration: 2 },
      { time: 15, type: 'move', to: '1.5,17.5,4', lookAt: '1,17,0', duration: 2 },
      // 中景展示互动
      { time: 17, type: 'move', to: '0,18,8', lookAt: '0,16,0', duration: 2 },
      // 情感高潮
      { time: 19, type: 'move', to: '-2,17,4', lookAt: '-1,17,0', duration: 2 },
      { time: 21, type: 'move', to: '2,17,4', lookAt: '1,17,0', duration: 2 },
      // 环绕镜头
      { time: 23, type: 'orbit', center: '0,16,0', radius: 10, height: 18, duration: 5 },
      // 拉远结束
      { time: 28, type: 'move', to: '0,22,18', lookAt: '0,16,0', duration: 2 },
    ],
    subtitles: [
      { time: 5, speaker: '英雄', text: '你听说了吗？', duration: 2 },
      { time: 7, speaker: '村民', text: '听说什么？', duration: 2 },
      { time: 9, speaker: '英雄', text: '村子东边发现了一个古老的遗迹！', duration: 3 },
      { time: 12, speaker: '村民', text: '真的吗？太 exciting 了！', duration: 2 },
      { time: 16, speaker: '英雄', text: '我们一起去探索吧！', duration: 2 },
      { time: 20, speaker: '村民', text: '好啊！', duration: 1 },
    ],
  };
}

/**
 * 生成电影级战斗场景
 */
function generateCinematicFight(pacing, style) {
  const p = PACING[pacing];
  
  return {
    id: 'cinematic_fight',
    name: '电影级战斗',
    description: '专业的战斗场景，包含动作覆盖、慢动作、情感特写',
    duration: 35,
    scene: { type: 'castle', weather: 'stormy', time: 'dusk' },
    characters: [
      {
        id: 'A',
        skin: 'hero',
        position: [-8, 15, 0],
        actions: [
          { time: 2, type: 'walk', path: '-8,15,0;-3,15,0', speed: 3 },
          { time: 5, type: 'attack', speed: 2 },
          { time: 7, type: 'attack', speed: 2 },
          { time: 10, type: 'dodge', speed: 2 },
          { time: 12, type: 'kick', speed: 2 },
          { time: 15, type: 'uppercut', speed: 2 },
          { time: 18, type: 'attack', speed: 2 },
          { time: 22, type: 'dodge', speed: 2 },
          { time: 25, type: 'attack', speed: 2 },
          { time: 28, type: 'cheer', speed: 1 },
        ],
      },
      {
        id: 'B',
        skin: 'guard',
        position: [8, 15, 0],
        actions: [
          { time: 2, type: 'walk', path: '8,15,0;3,15,0', speed: 3 },
          { time: 5, type: 'dodge', speed: 2 },
          { time: 7, type: 'attack', speed: 2 },
          { time: 10, type: 'attack', speed: 2 },
          { time: 12, type: 'hit', speed: 1 },
          { time: 15, type: 'hit', speed: 1 },
          { time: 18, type: 'dodge', speed: 2 },
          { time: 22, type: 'attack', speed: 2 },
          { time: 25, type: 'hit', speed: 1 },
          { time: 28, type: 'bow', speed: 1 },
        ],
      },
    ],
    camera: [
      // 建立镜头 - 展示战场
      { time: 0, type: 'move', to: '0,25,20', lookAt: '0,16,0', duration: 3 },
      // 中景展示对峙
      { time: 3, type: 'move', to: '0,18,12', lookAt: '0,16,0', duration: 2 },
      // 动作覆盖序列
      { time: 5, type: 'move', to: '-4,17,6', lookAt: '-3,16,0', duration: 1.5 },
      { time: 6.5, type: 'move', to: '4,17,6', lookAt: '3,16,0', duration: 1.5 },
      { time: 8, type: 'move', to: '0,18,8', lookAt: '0,16,0', duration: 1.5 },
      // 闪避特写
      { time: 10, type: 'move', to: '-3,17,4', lookAt: '-3,16,0', duration: 1 },
      // 踢击特写
      { time: 12, type: 'move', to: '-2,16,3', lookAt: '-2,15,0', duration: 1 },
      // 上勾拳特写
      { time: 15, type: 'move', to: '-2,18,4', lookAt: '-2,17,0', duration: 1 },
      // 中景展示连续攻击
      { time: 18, type: 'move', to: '0,18,10', lookAt: '0,16,0', duration: 2 },
      // 闪避环绕
      { time: 22, type: 'orbit', center: '0,16,0', radius: 10, height: 17, duration: 3 },
      // 最后一击
      { time: 25, type: 'move', to: '-3,17,5', lookAt: '-2,16,0', duration: 1.5 },
      // 胜利欢呼
      { time: 28, type: 'move', to: '-4,18,6', lookAt: '-3,17,0', duration: 2 },
      // 环绕展示
      { time: 30, type: 'orbit', center: '0,16,0', radius: 12, height: 18, duration: 4 },
      // 拉远结束
      { time: 34, type: 'move', to: '0,25,20', lookAt: '0,16,0', duration: 1 },
    ],
    subtitles: [
      { time: 5, speaker: '英雄', text: '看招！', duration: 1 },
      { time: 12, speaker: '英雄', text: '接我这招！', duration: 1.5 },
      { time: 15, speaker: '英雄', text: '结束吧！', duration: 1 },
      { time: 28, speaker: '英雄', text: '我赢了！', duration: 2 },
    ],
  };
}
