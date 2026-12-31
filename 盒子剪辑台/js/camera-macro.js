/**
 * 镜头控制宏命令系统
 * 支持时间线化的镜头控制，可以自动生成和解析宏命令
 */

/**
 * 镜头控制宏命令格式：
 * [镜头控制]
 * 0-2s: move to=(0,20,18) lookAt=(0,17,0)
 * 2-5s: orbit center=(0,17,0) radius=8 height=21 360°
 * 5-8s: move to=(5,18,10) lookAt=(0,17,0)
 */

/**
 * 生成镜头控制宏命令
 * @param {Array} cameraEvents - 镜头事件数组
 * @returns {string} 宏命令文本
 */
export function generateCameraMacro(cameraEvents) {
  if (!cameraEvents || cameraEvents.length === 0) {
    return '[镜头控制]\n# 无镜头事件';
  }

  const lines = ['[镜头控制]'];
  
  cameraEvents.forEach(event => {
    const { startTime, endTime, type, params } = event;
    const timeRange = `${startTime.toFixed(1)}-${endTime.toFixed(1)}s`;
    
    switch (type) {
      case 'move':
        lines.push(`${timeRange}: move to=(${params.to.join(',')}) lookAt=(${params.lookAt.join(',')})`);
        break;
      case 'orbit':
        lines.push(`${timeRange}: orbit center=(${params.center.join(',')}) radius=${params.radius} height=${params.height} ${params.angle}°`);
        break;
      case 'orbitEllipse':
        lines.push(`${timeRange}: orbitEllipse center=(${params.center.join(',')}) radiusX=${params.radiusX} radiusZ=${params.radiusZ} height=${params.height} ${params.angle}°`);
        break;
      case 'spiral':
        lines.push(`${timeRange}: spiral center=(${params.center.join(',')}) radius=${params.radius} heightStart=${params.heightStart} heightEnd=${params.heightEnd} ${params.angle}°`);
        break;
      case 'follow':
        lines.push(`${timeRange}: follow target=${params.target} offset=(${params.offset.join(',')})`);
        break;
      default:
        lines.push(`${timeRange}: # 未知类型 ${type}`);
    }
  });
  
  return lines.join('\n');
}

/**
 * 解析镜头控制宏命令
 * @param {string} macroText - 宏命令文本
 * @returns {Array} 镜头事件数组
 */
export function parseCameraMacro(macroText) {
  const events = [];
  const lines = macroText.split('\n');
  
  let inCameraSection = false;
  
  for (const line of lines) {
    const trimmed = line.trim();
    
    // 检测镜头控制区块
    if (trimmed === '[镜头控制]') {
      inCameraSection = true;
      continue;
    }
    
    // 检测其他区块开始
    if (trimmed.startsWith('[') && trimmed.endsWith(']') && trimmed !== '[镜头控制]') {
      inCameraSection = false;
      continue;
    }
    
    // 跳过注释和空行
    if (!inCameraSection || trimmed.startsWith('#') || trimmed === '') {
      continue;
    }
    
    // 解析镜头事件
    const event = parseCameraLine(trimmed);
    if (event) {
      events.push(event);
    }
  }
  
  return events;
}

/**
 * 解析单行镜头命令
 * @param {string} line - 命令行
 * @returns {Object|null} 镜头事件
 */
function parseCameraLine(line) {
  // 格式: 0-2s: move to=(0,20,18) lookAt=(0,17,0)
  const timeMatch = line.match(/^([\d.]+)-([\d.]+)s:\s*(.+)$/);
  if (!timeMatch) return null;
  
  const startTime = parseFloat(timeMatch[1]);
  const endTime = parseFloat(timeMatch[2]);
  const command = timeMatch[3];
  
  // 解析命令类型和参数
  const typeMatch = command.match(/^(\w+)\s+(.+)$/);
  if (!typeMatch) return null;
  
  const type = typeMatch[1];
  const paramsStr = typeMatch[2];
  
  const params = parseCameraParams(type, paramsStr);
  if (!params) return null;
  
  return { startTime, endTime, type, params };
}

/**
 * 解析镜头参数
 * @param {string} type - 命令类型
 * @param {string} paramsStr - 参数字符串
 * @returns {Object|null} 参数对象
 */
function parseCameraParams(type, paramsStr) {
  const params = {};
  
  // 提取向量参数 to=(x,y,z)
  const vectorRegex = /(\w+)=\(([^)]+)\)/g;
  let match;
  while ((match = vectorRegex.exec(paramsStr)) !== null) {
    const key = match[1];
    const values = match[2].split(',').map(v => parseFloat(v.trim()));
    params[key] = values;
  }
  
  // 提取标量参数 radius=8
  const scalarRegex = /(\w+)=([\d.]+)/g;
  while ((match = scalarRegex.exec(paramsStr)) !== null) {
    const key = match[1];
    const value = parseFloat(match[2]);
    if (!(key in params)) {
      params[key] = value;
    }
  }
  
  // 提取角度参数 360°
  const angleMatch = paramsStr.match(/([\d.]+)°/);
  if (angleMatch) {
    params.angle = parseFloat(angleMatch[1]);
  }
  
  // 提取目标参数 target=char1
  const targetMatch = paramsStr.match(/target=(\w+)/);
  if (targetMatch) {
    params.target = targetMatch[1];
  }
  
  return params;
}

/**
 * 将镜头事件转换为时间线事件
 * @param {Array} cameraEvents - 镜头事件数组
 * @returns {Array} 时间线事件数组
 */
export function cameraEventsToTimeline(cameraEvents) {
  const timelineEvents = [];
  
  cameraEvents.forEach(event => {
    const { startTime, endTime, type, params } = event;
    const duration = endTime - startTime;
    
    switch (type) {
      case 'move':
        timelineEvents.push({
          time: startTime,
          action: {
            type: 'camera_move',
            to: params.to,
            lookAt: params.lookAt,
            duration: duration
          }
        });
        break;
      case 'orbit':
        timelineEvents.push({
          time: startTime,
          action: {
            type: 'camera_orbit',
            center: params.center,
            radius: params.radius,
            height: params.height,
            angle: params.angle,
            duration: duration
          }
        });
        break;
      case 'orbitEllipse':
        timelineEvents.push({
          time: startTime,
          action: {
            type: 'camera_orbit_ellipse',
            center: params.center,
            radiusX: params.radiusX,
            radiusZ: params.radiusZ,
            height: params.height,
            angle: params.angle,
            duration: duration
          }
        });
        break;
      case 'spiral':
        timelineEvents.push({
          time: startTime,
          action: {
            type: 'camera_spiral',
            center: params.center,
            radius: params.radius,
            heightStart: params.heightStart,
            heightEnd: params.heightEnd,
            angle: params.angle,
            duration: duration
          }
        });
        break;
      case 'follow':
        timelineEvents.push({
          time: startTime,
          action: {
            type: 'camera_follow',
            target: params.target,
            offset: params.offset,
            duration: duration
          }
        });
        break;
    }
  });
  
  return timelineEvents;
}

/**
 * 生成算法提示（帮助其他AI书写宏命令）
 * @returns {string} 算法提示文本
 */
export function generateCameraMacroGuide() {
  return `# 镜头控制宏命令语法指南

## 基本格式
[镜头控制]
起始时间-结束时间s: 命令类型 参数=值 参数=值 ...

## 支持的命令类型

### 1. 移动镜头 (move)
格式: move to=(x,y,z) lookAt=(x,y,z)
示例: 0-2s: move to=(0,20,18) lookAt=(0,17,0)
说明: 将镜头移动到指定位置，看向指定目标

### 2. 环绕镜头 (orbit)
格式: orbit center=(x,y,z) radius=半径 height=高度 角度°
示例: 2-5s: orbit center=(0,17,0) radius=8 height=21 360°
说明: 围绕中心点环绕，radius是半径，height是相机Y坐标，角度是环绕角度

### 3. 椭圆环绕 (orbitEllipse)
格式: orbitEllipse center=(x,y,z) radiusX=X半径 radiusZ=Z半径 height=高度 角度°
示例: 5-8s: orbitEllipse center=(0,17,0) radiusX=10 radiusZ=6 height=21 360°
说明: 椭圆轨道环绕，radiusX和radiusZ分别是X和Z方向的半径

### 4. 螺旋镜头 (spiral)
格式: spiral center=(x,y,z) radius=半径 heightStart=起始高度 heightEnd=结束高度 角度°
示例: 8-12s: spiral center=(0,17,0) radius=8 heightStart=21 heightEnd=25 720°
说明: 螺旋上升/下降环绕

### 5. 跟随镜头 (follow)
格式: follow target=角色ID offset=(x,y,z)
示例: 12-15s: follow target=char1 offset=(0,5,10)
说明: 跟随指定角色，offset是相机相对于角色的偏移

## 时间规则
- 时间范围不能重叠
- 时间必须从0开始
- 每个命令必须有明确的起始和结束时间

## 坐标系统
- Y轴向上，地面Y=15
- 角色中心Y≈17
- 相机高度通常在20-25之间

## 示例
[镜头控制]
0-2s: move to=(0,20,18) lookAt=(0,17,0)
2-5s: orbit center=(0,17,0) radius=8 height=21 360°
5-8s: move to=(5,18,10) lookAt=(0,17,0)
8-12s: spiral center=(0,17,0) radius=8 heightStart=21 heightEnd=25 720°
`;
}

/**
 * 镜头控制宏命令系统
 * 管理镜头控制宏命令的解析、生成和执行
 */
export class CameraMacroSystem {
  constructor() {
    this.macro = null;
    this.events = [];
    this.currentTime = 0;
    this.duration = 0;
  }

  /**
   * 解析宏命令文本
   * @param {string} text - 宏命令文本
   * @returns {object} 解析结果
   */
  parseMacro(text) {
    const events = parseCameraMacro(text);
    this.macro = text;
    this.events = events;
    this.duration = events.length > 0 
      ? Math.max(...events.map(e => (e.startTime || 0) + (e.duration || 0)))
      : 0;
    this.currentTime = 0;
    return { macro: text, events, duration: this.duration };
  }

  /**
   * 生成宏命令文本
   * @param {Array} cameraActions - 镜头动作数组
   * @returns {string} 宏命令文本
   */
  generateMacro(cameraActions) {
    return generateCameraMacro(cameraActions);
  }

  /**
   * 获取指定时间点的镜头参数
   * @param {number} time - 时间点
   * @returns {object} 镜头参数
   */
  getCameraAtTime(time) {
    this.currentTime = time;
    
    // 查找当前时间点的镜头动作
    for (const action of this.events) {
      if (time >= action.time && time <= action.time + (action.action.duration || 0)) {
        return {
          action: action.action,
          progress: (time - action.time) / (action.action.duration || 1)
        };
      }
    }
    
    return null;
  }

  /**
   * 获取总时长
   * @returns {number} 总时长
   */
  getDuration() {
    return this.duration;
  }

  /**
   * 获取当前时间
   * @returns {number} 当前时间
   */
  getCurrentTime() {
    return this.currentTime;
  }

  /**
   * 设置当前时间
   * @param {number} time - 当前时间
   */
  setCurrentTime(time) {
    this.currentTime = Math.max(0, Math.min(time, this.duration));
  }

  /**
   * 获取所有镜头事件
   * @returns {Array} 镜头事件数组
   */
  getEvents() {
    return this.events;
  }

  /**
   * 清空宏命令
   */
  clear() {
    this.macro = null;
    this.events = [];
    this.currentTime = 0;
    this.duration = 0;
  }

  /**
   * 获取算法提示
   * @returns {string} 算法提示文本
   */
  getGuide() {
    return generateCameraMacroGuide();
  }
}
