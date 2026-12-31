/**
 * 多机位系统 (Multi-Camera System)
 * 支持4个独立机位轨道，实现电影级多机位切换
 *
 * 核心概念：
 * - 每个机位有独立的参数（位置、朝向、运动方式）
 * - 时间轴上4条平行轨道，可通过复选框启用/禁用
 * - 支持硬切（hard cut）和软过渡（smooth transition）两种切换方式
 * - 拖动一条轨道的时长会影响其他轨道的时间分配
 */

import { V4_BODY, v4ShotDistance } from './cinematic-grammar.js?v=202612292140';

// v4 默认取景基准（世界根基准 0 上的离地比例；接世界后由地表/surfaceY 驱动）。
// 不再沿用旧绝对地面 Y=15 / 注视 16.5 / 眼高 17；水平距离经 v4ShotDistance 按 v4 体量缩放。
const _midY = V4_BODY.MID_ABOVE_FEET;    // 注视点 = 地表 + 全身中心高 0.97
const _eyeY = V4_BODY.EYE_ABOVE_FEET;    // 眼高   = 地表 + 眼高 1.68
const _camElev = 3.2;                    // 主机位离地高度（与 game.js 默认相机同一口径）

// 默认4机位配置（v4 体量重标定；loadFromCameraEvents 有事件后由事件坐标重建，默认轨仅兜底）
export const DEFAULT_CAMERA_TRACKS = [
  {
    id: 'cam1',
    name: '机位1·主',
    color: '#4ade80',
    enabled: true,
    type: 'master',       // 主机位：中景，展示全局
    params: {
      pos: [0, _camElev, v4ShotDistance(18)],
      lookAt: [0, _midY, 0],
      fov: 50,
      height: _camElev,
      distance: v4ShotDistance(18),
      angle: 0
    }
  },
  {
    id: 'cam2',
    name: '机位2·近',
    color: '#60a5fa',
    enabled: true,
    type: 'close',        // 近景：特写角色A
    params: {
      pos: [-1.5, _eyeY, v4ShotDistance(10)],
      lookAt: [-1.5, _midY, 0],
      fov: 35,
      height: _eyeY,
      distance: v4ShotDistance(10),
      angle: -25
    }
  },
  {
    id: 'cam3',
    name: '机位3·反',
    color: '#f59e0b',
    enabled: true,
    type: 'reverse',      // 反打：特写角色B
    params: {
      pos: [1.5, _eyeY, v4ShotDistance(10)],
      lookAt: [1.5, _midY, 0],
      fov: 35,
      height: _eyeY,
      distance: v4ShotDistance(10),
      angle: 25
    }
  },
  {
    id: 'cam4',
    name: '机位4·环',
    color: '#f472b6',
    enabled: true,
    type: 'orbit',        // 环绕：动态轨道
    params: {
      pos: [0, _camElev, 0],
      lookAt: [0, _midY, 0],
      fov: 45,
      height: _camElev,
      distance: v4ShotDistance(16),
      angle: 0,
      orbitSpeed: 0.15
    }
  }
];

/**
 * 多机位时间线管理器
 * 管理4条机位轨道在时间轴上的分配
 */
export class MultiCameraTimeline {
  constructor(totalDuration = 30) {
    this.totalDuration = totalDuration;
    this.tracks = JSON.parse(JSON.stringify(DEFAULT_CAMERA_TRACKS));
    
    // 每条轨道的时间段数组：[{start, end, params, transition}]
    // transition: 'cut' | 'fade' | 'smooth'
    this.segments = {
      cam1: [],
      cam2: [],
      cam3: [],
      cam4: []
    };
    
    this.activeCameraId = null;   // 当前活跃机位
    this.previousCameraId = null;  // 切换前的机位（用于过渡）
    this.transitionProgress = 1;   // 过渡进度 (0→1)
    this.transitionType = 'cut';
    
    this._initialized = false;
  }
  
  /**
   * 从现有的摄像机事件列表生成多机位时间线
   * 将单个摄像机事件流分配到4条轨道
   */
  loadFromCameraEvents(events, totalDuration) {
    this.totalDuration = totalDuration || this.totalDuration;
    
    // 清空所有轨道
    this.segments = { cam1: [], cam2: [], cam3: [], cam4: [] };
    
    // 如果没有事件，创建默认分配
    if (!events || events.length === 0) {
      this._createDefaultAllocation();
      this._initialized = true;
      return;
    }
    
    // 根据镜头类型分配到不同机位（含电影取景语义 camera_setup/camera_cut）
    let currentTime = 0;
    const camEvents = events.filter(e => 
      e.action.type === 'camera_move' || e.action.type === 'camera_orbit' ||
      e.action.type === 'camera_setup' || e.action.type === 'camera_cut'
    ).sort((a, b) => a.time - b.time);
    
    if (camEvents.length === 0) {
      this._createDefaultAllocation();
      this._initialized = true;
      return;
    }
    
    // 根据镜头参数推断机位类型
    for (let i = 0; i < camEvents.length; i++) {
      const evt = camEvents[i];
      const dur = evt.action.duration || 5;
      const end = Math.min(evt.time + dur, this.totalDuration);
      
      // 推断机位
      const trackId = this._inferTrackId(evt.action);
      
      this.segments[trackId].push({
        start: evt.time,
        end: end,
        params: this._extractParams(evt.action),
        transition: i === 0 ? 'cut' : (Math.random() > 0.6 ? 'fade' : 'cut'),
        source: 'auto'
      });
      
      currentTime = end;
    }
    
    // 填补空白时间
    this._fillGaps();
    this._initialized = true;
  }
  
  /**
   * 根据摄像机动作推断应该分配到哪条机位轨道
   */
  _inferTrackId(action) {
    // 环绕/运动镜头 → cam4（动态轨道）
    if (action.type === 'camera_orbit') return 'cam4';
    
    // 电影取景语义：按景别映射机位轨道
    if (action.type === 'camera_setup' || action.type === 'camera_cut') {
      const key = (action.shotType || '').toLowerCase();
      // 过肩/主观 → cam3 (侧面/过肩)
      if (key === 'ots' || key === 'over_shoulder' || key === 'pov') return 'cam3';
      // 近景/特写 → cam2 (角色近景)
      if (key === 'close' || key === 'medium_close' || key === 'extreme_close') return 'cam2';
      // 中景/全景/远近景 → cam1 (主机位)
      return 'cam1';
    }
    
    const to = action.to || action.lookAt || action.center;
    if (!to) return 'cam1';
    
    const x = Array.isArray(to) ? to[0] : 0;
    const y = Array.isArray(to) ? to[1] : 20;
    
    // 高位远距离 → cam1 (主机位)
    if (y >= 22) return 'cam1';
    
    // 偏左 → cam2 (角色A近景)
    if (x <= -1) return 'cam2';
    
    // 偏右 → cam3 (角色B反打)
    if (x >= 1) return 'cam3';
    
    // 默认 → cam1
    return 'cam1';
  }
  
  /**
   * 从摄像机动作中提取参数
   */
  _extractParams(action) {
    // 电影取景语义（camera_setup/camera_cut）：无物理坐标，仅标注景别/主体
    if (action.type === 'camera_setup' || action.type === 'camera_cut') {
      return {
        pos: [0, _camElev, v4ShotDistance(8)],
        lookAt: [0, _midY, 0],
        height: _eyeY,
        duration: action.duration || 4,
        shotType: action.shotType || 'medium',
        subject: action.subject || 'center',
        over: action.over || null,
        isOrbit: false
      };
    }

    const to = action.to || action.center;
    const lookAt = action.lookAt;
    return {
      pos: to ? (Array.isArray(to) ? to : [0, _camElev, v4ShotDistance(15)]) : [0, _camElev, v4ShotDistance(15)],
      lookAt: lookAt ? (Array.isArray(lookAt) ? lookAt : [0, _midY, 0]) : [0, _midY, 0],
      height: action.height || (to && Array.isArray(to) ? to[1] : _camElev),
      duration: action.duration || 5,
      isOrbit: action.type === 'camera_orbit',
      orbitSpeed: action.speed || 0.15,
      orbitCenter: action.center ? (Array.isArray(action.center) ? action.center : [0, _midY, 0]) : [0, _midY, 0],
      orbitRadius: action.radius || v4ShotDistance(16)
    };
  }
  
  /**
   * 创建默认时间分配（4等分）
   */
  _createDefaultAllocation() {
    const quarter = this.totalDuration / 4;
    this.segments.cam1 = [{ start: 0, end: quarter, params: this.tracks[0].params, transition: 'cut', source: 'default' }];
    this.segments.cam2 = [{ start: quarter, end: quarter * 2, params: this.tracks[1].params, transition: 'cut', source: 'default' }];
    this.segments.cam3 = [{ start: quarter * 2, end: quarter * 3, params: this.tracks[2].params, transition: 'cut', source: 'default' }];
    this.segments.cam4 = [{ start: quarter * 3, end: this.totalDuration, params: this.tracks[3].params, transition: 'cut', source: 'default' }];
  }
  
  /**
   * 填补轨道之间的空白时间
   */
  _fillGaps() {
    // 合并所有启用轨道的段落，按时间排序
    const allSegs = [];
    for (const track of this.tracks) {
      if (!track.enabled) continue;
      for (const seg of this.segments[track.id]) {
        allSegs.push({ ...seg, trackId: track.id });
      }
    }
    allSegs.sort((a, b) => a.start - b.start);
    
    // 如果有空白，用主机位填充
    let lastEnd = 0;
    for (const seg of allSegs) {
      if (seg.start > lastEnd + 0.5) {
        this.segments.cam1.push({
          start: lastEnd,
          end: seg.start,
          params: this.tracks[0].params,
          transition: 'cut',
          source: 'gap-fill'
        });
      }
      lastEnd = Math.max(lastEnd, seg.end);
    }
    
    // 末尾填充
    if (lastEnd < this.totalDuration - 0.5) {
      this.segments.cam1.push({
        start: lastEnd,
        end: this.totalDuration,
        params: this.tracks[0].params,
        transition: 'cut',
        source: 'gap-fill'
      });
    }
  }
  
  /**
   * 获取指定时间点的活跃机位
   */
  getActiveCameraAtTime(time) {
    // 按优先级检查所有启用的轨道
    for (const track of this.tracks) {
      if (!track.enabled) continue;
      for (const seg of this.segments[track.id]) {
        if (time >= seg.start && time < seg.end) {
          return {
            trackId: track.id,
            trackName: track.name,
            color: track.color,
            params: seg.params,
            transition: seg.transition,
            segmentStart: seg.start,
            segmentEnd: seg.end,
            source: seg.source
          };
        }
      }
    }
    
    // 如果没有找到，返回主机位
    return {
      trackId: 'cam1',
      trackName: this.tracks[0].name,
      color: this.tracks[0].color,
      params: this.tracks[0].params,
      transition: 'cut',
      segmentStart: 0,
      segmentEnd: this.totalDuration,
      source: 'fallback'
    };
  }
  
  /**
   * 获取所有机位轨道的段落（用于前端可视化）
   */
  getAllSegments() {
    const result = [];
    for (const track of this.tracks) {
      if (!track.enabled) continue;
      for (const seg of this.segments[track.id]) {
        result.push({
          trackId: track.id,
          trackName: track.name,
          color: track.color,
          start: seg.start,
          end: seg.end,
          transition: seg.transition,
          source: seg.source
        });
      }
    }
    return result.sort((a, b) => a.start - b.start);
  }
  
  /**
   * 设置机位启用/禁用
   */
  setTrackEnabled(trackId, enabled) {
    const track = this.tracks.find(t => t.id === trackId);
    if (track) {
      track.enabled = enabled;
      if (!enabled) {
        // 禁用时，将该轨道的时间段分配到主机位
        const segs = this.segments[trackId];
        for (const seg of segs) {
          this.segments.cam1.push({
            ...seg,
            transition: 'cut',
            source: 'reallocated'
          });
        }
        this.segments[trackId] = [];
      }
    }
  }
  
  /**
   * 调整某段时间段的所属机位（拖动操作）
   * 当用户拖动一条轨道的边界时，相邻轨道自动调整
   */
  adjustSegmentBoundary(trackId, segIndex, newEnd) {
    const segs = this.segments[trackId];
    if (!segs || !segs[segIndex]) return;
    
    const oldEnd = segs[segIndex].end;
    segs[segIndex].end = Math.max(segs[segIndex].start + 0.5, Math.min(newEnd, this.totalDuration));
    
    // 找到下一个段落（在任何轨道中）并调整其开始时间
    const adjustedEnd = segs[segIndex].end;
    if (adjustedEnd !== oldEnd) {
      for (const tid of Object.keys(this.segments)) {
        if (tid === trackId) continue;
        for (const s of this.segments[tid]) {
          if (Math.abs(s.start - oldEnd) < 0.5) {
            s.start = adjustedEnd;
          }
        }
      }
    }
  }
  
  /**
   * 更新机位参数
   */
  updateTrackParams(trackId, params) {
    const track = this.tracks.find(t => t.id === trackId);
    if (track) {
      Object.assign(track.params, params);
    }
  }
  
  /**
   * 获取机位配置
   */
  getTrackConfig(trackId) {
    return this.tracks.find(t => t.id === trackId);
  }
  
  /**
   * 获取所有机位配置
   */
  getAllTracks() {
    return this.tracks;
  }
  
  /**
   * 检测机位切换事件
   * 返回当前时间是否正处于切换点
   */
  detectSwitch(time, prevTime) {
    const current = this.getActiveCameraAtTime(time);
    const previous = this.getActiveCameraAtTime(prevTime);
    
    if (current.trackId !== previous.trackId) {
      return {
        switched: true,
        fromTrack: previous.trackId,
        toTrack: current.trackId,
        fromName: previous.trackName,
        toName: current.trackName,
        transition: current.transition,
        params: current.params
      };
    }
    return { switched: false };
  }
}
