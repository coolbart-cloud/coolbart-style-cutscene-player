/**
 * [文件状态: 孤岛/测试工具] 标识日期:2026-09-17
 * 实际内容: 浏览器独立播放测试脚本，直接模拟播放过程验证动画系统
 * 孤岛原因: 全项目零import引用；非index.html入口；9月重构后未验证兼容性
 * 使用方式: 需手动创建HTML页面import此文件运行，不接入主流程
 * 建议处理: 保留为开发自测工具；如需正式测试应使用test_runner.mjs+test-output-validator.mjs
 * 风险: 可能因characters.js/cinematic.js接口变更而失效（未验证）
 */
/**
 * 独立播放测试脚本
 * 直接模拟播放过程，验证动画系统是否正常工作
 */

import * as THREE from 'three';
import { VoxelCharacter, CharacterManager, CHARACTER_SKINS } from './characters.js?v=202612292140';
import { Timeline, CameraController, FadeEffect } from './cinematic.js?v=202612292140';

// 创建测试环境
class PlaybackTest {
  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
    this.renderer = null;
    this.clock = new THREE.Clock();
    this.characterMgr = null;
    this.cameraCtrl = null;
    this.timeline = null;
    this.isPlaying = false;
    this.testResults = [];
  }

  /**
   * 初始化测试环境
   */
  init() {
    console.log('[PlaybackTest] 初始化测试环境...');
    
    // 创建渲染器
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setClearColor(0x87ceeb);
    document.body.appendChild(this.renderer.domElement);
    
    // 设置相机
    this.camera.position.set(0, 20, 18);
    this.camera.lookAt(0, 17, 0);
    
    // 添加光源
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    this.scene.add(ambientLight);
    
    const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
    directionalLight.position.set(10, 20, 10);
    this.scene.add(directionalLight);
    
    // 创建角色管理器
    this.characterMgr = new CharacterManager(this.scene);
    
    // 创建相机控制器
    this.cameraCtrl = new CameraController(this.camera);
    
    // 创建时间线
    this.timeline = new Timeline({
      scene: this.scene,
      camera: this.camera,
      characterMgr: this.characterMgr,
      cameraCtrl: this.cameraCtrl
    });
    
    console.log('[PlaybackTest] 测试环境初始化完成');
  }

  /**
   * 创建测试场景
   */
  createTestScene() {
    console.log('[PlaybackTest] 创建测试场景...');
    
    // 创建地面
    const groundGeometry = new THREE.PlaneGeometry(50, 50);
    const groundMaterial = new THREE.MeshStandardMaterial({ color: 0x3a7d44 });
    const ground = new THREE.Mesh(groundGeometry, groundMaterial);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 15;
    this.scene.add(ground);
    
    console.log('[PlaybackTest] 测试场景创建完成');
  }

  /**
   * 创建测试时间线事件
   */
  createTestTimeline() {
    console.log('[PlaybackTest] 创建测试时间线...');
    
    const events = [
      // 生成角色
      { time: 0.5, type: 'spawn_character', id: 'hero', skin: 'hero', position: [0, 15, 0] },
      
      // 角色行走
      { time: 1.0, type: 'character_walk', id: 'hero', path: [[0, 15, 0], [5, 15, 0]], speed: 2 },
      
      // 角色挥手
      { time: 3.0, type: 'character_wave', id: 'hero', duration: 2 },
      
      // 角色停止
      { time: 5.0, type: 'character_stop', id: 'hero' },
      
      // 角色攻击
      { time: 6.0, type: 'character_attack', id: 'hero', duration: 1.5 },
      
      // 角色跳跃
      { time: 8.0, type: 'character_jump', id: 'hero', duration: 1 }
    ];
    
    this.timeline.load(events);
    console.log(`[PlaybackTest] 时间线创建完成，共 ${events.length} 个事件`);
  }

  /**
   * 开始播放测试
   */
  startPlayback() {
    console.log('[PlaybackTest] 开始播放测试...');
    
    this.isPlaying = true;
    this.clock.start();
    this.timeline.play();
    
    this.animate();
  }

  /**
   * 动画循环
   */
  animate() {
    if (!this.isPlaying) return;
    
    requestAnimationFrame(() => this.animate());
    
    const delta = this.clock.getDelta();
    const currentTime = this.timeline.currentTime;
    
    // 更新时间线
    this.timeline.update(delta);
    
    // 更新角色
    this.characterMgr.updateAll(delta);
    
    // 更新相机
    this.cameraCtrl.update(delta);
    
    // 渲染场景
    this.renderer.render(this.scene, this.camera);
    
    // 输出调试信息
    if (Math.floor(currentTime * 10) % 10 === 0) {
      console.log(`[PlaybackTest] 时间: ${currentTime.toFixed(2)}s, delta: ${delta.toFixed(4)}s, 角色数: ${this.characterMgr.characters.size}`);
    }
    
    // 检查测试完成
    if (this.timeline.isComplete) {
      console.log('[PlaybackTest] 播放测试完成');
      this.isPlaying = false;
      this.reportResults();
    }
  }

  /**
   * 报告测试结果
   */
  reportResults() {
    console.log('\n[PlaybackTest] === 测试结果报告 ===');
    console.log(`时间线是否完成: ${this.timeline.isComplete}`);
    console.log(`角色数量: ${this.characterMgr.characters.size}`);
    
    // 检查角色状态
    for (const [id, char] of this.characterMgr.characters) {
      console.log(`角色 ${id}: 状态=${char.state}, 位置=(${char.group.position.x.toFixed(2)}, ${char.group.position.y.toFixed(2)}, ${char.group.position.z.toFixed(2)})`);
    }
    
    console.log('\n[PlaybackTest] 测试完成\n');
  }

  /**
   * 清理测试环境
   */
  cleanup() {
    console.log('[PlaybackTest] 清理测试环境...');
    
    this.isPlaying = false;
    
    if (this.renderer) {
      document.body.removeChild(this.renderer.domElement);
      this.renderer.dispose();
    }
    
    this.scene.clear();
    this.characterMgr = null;
    this.cameraCtrl = null;
    this.timeline = null;
    
    console.log('[PlaybackTest] 测试环境清理完成');
  }
}

// 导出测试类
export { PlaybackTest };

// 如果在浏览器中直接运行，自动执行测试
if (typeof window !== 'undefined') {
  window.runPlaybackTest = function() {
    const test = new PlaybackTest();
    test.init();
    test.createTestScene();
    test.createTestTimeline();
    test.startPlayback();
    
    // 返回测试实例，方便调试
    return test;
  };
  
  console.log('[PlaybackTest] 测试脚本已加载，调用 window.runPlaybackTest() 开始测试');
}
