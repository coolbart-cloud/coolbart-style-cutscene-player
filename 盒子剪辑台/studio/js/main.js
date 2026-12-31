/**
 * 独立影棚 - 简化入口
 * 只保留 Three.js 渲染器 / 场景 / 相机 / 世界 / 影棚引擎
 * 移除故事/分镜/宏语言/动作捕捉等过场动画引擎功能
 */

import * as THREE from 'three';
import { World } from './voxel.js?v=202612302610';
import { StudioEngine } from './studio.js?v=202612310930';
import { V4_BODY } from '../../js/cinematic-grammar.js?v=202612292140';

class StudioStandalone {
  constructor() {
    this.canvas = null;
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.clock = null;
    this.world = null;
    this.studioEngine = null;
  }

  init() {
    this.canvas = document.getElementById('gameCanvas');
    this.clock = new THREE.Clock();

    this._initRenderer();
    this._initScene();
    this._initLights();
    this._initWorld();
    this._initStudio();
    this._initResize();
    this._initUnloadGuard();
    this._animate();

    console.log('[StudioStandalone] 独立影棚已启动');
  }

  // ★第209轮 P0 治本：卸载兜底保存。
  //   原影棚无 beforeunload/pagehide/visibilitychange，用户直接关标签页时，
  //   自上次退出以来的全部建造/导入内容 100% 丢失（阻断「影棚内容进剪辑台」）。
  //   localStorage.setItem 是同步的，pagehide 里可靠；beforeunload 对移动端不可靠，
  //   故两者都挂（兜底，不是替代导入后自动保存）。
  _initUnloadGuard() {
    const flush = () => {
      // 【第 18 轮】退出路径抑制：_exitStudio 已在恢复快照前把存档写好，此后的
      //   pagehide flush 只会把「恢复回来的空世界」覆盖到 voxel_studio_data 上
      //   （E2E 实证：792 runs 的正确存档被 runs:0 覆盖）。正常建造期间旗标恒 false，
      //   崩溃兜底语义不变。
      if (this._suppressUnloadSave) return;
      if (this.studioEngine && this.studioEngine.saveData) {
        try { this.studioEngine.saveData(); } catch (e) { /* 卸载兜底失败静默，不阻断卸载 */ }
      }
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    // 切后台也保存（移动端切 app 即可能被杀）
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush();
    });
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x87CEEB);
    this.renderer.shadowMap.enabled = false;

    this.camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / window.innerHeight,
      0.1,
      900
    );
    // v4 体量取景：脚底地表顶面 Y=15；第三人称后上方距离 4.2 / 高度 1.9，注视点脚底 + MID 0.97。
    const groundY = 15;
    this.camera.position.set(0, groundY + 1.9, 4.2);
    this.camera.lookAt(0, groundY + V4_BODY.MID_ABOVE_FEET, 0);
  }

  _initScene() {
    this.scene = new THREE.Scene();
    // 固定 400×400 地皮从中心到边界约 200–283 格：雾效必须放到边界之外，
    // 否则旧 60–150 雾会把地皮边缘完全糊掉，画面上仍像“无边无际”。
    this.scene.fog = new THREE.Fog(0x87CEEB, 140, 520);
  }

  _initLights() {
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    this.scene.add(this.ambientLight);

    this.sunLight = new THREE.DirectionalLight(0xffffff, 0.8);
    this.sunLight.position.set(50, 80, 30);
    this.scene.add(this.sunLight);

    const fillLight = new THREE.DirectionalLight(0xffeecc, 0.3);
    fillLight.position.set(-30, 40, -20);
    this.scene.add(fillLight);
  }

  _initWorld() {
    this.world = new World(this.scene);
    this.world.init();
    console.log('[StudioStandalone] 世界已初始化');
  }

  _initStudio() {
    // 暴露给 studio.js 的 Esc 退出逻辑使用
    window.__engine = this;
    this.studioMode = false;

    // 创建影棚引擎
    this.studioEngine = new StudioEngine(this.world, this.scene, this.camera);

    // 直接进入影棚模式
    this._enterStudio();

    // 绑定退出按钮
    const exitBtn = document.getElementById('studioExitBtn');
    if (exitBtn) {
      exitBtn.addEventListener('click', () => this._exitStudio());
    }

    // 绑定保存按钮（此前全仓零 handler → 按钮是死的）
    const saveBtn = document.getElementById('studioSaveBtn');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => {
        if (!this.studioEngine) return;
        const res = this.studioEngine.saveData();
        if (res && res.ok) {
          this._showToast(`✅ 影棚已保存到本地（${res.blocks || 0} 方块，约 ${res.sizeKB || 0} KB）`);
        } else if (res && res.quota) {
          this._showToast('❌ 保存失败：超出浏览器本地存储上限（约5MB），已保留上一份完整存档；请缩小场景或导出蓝图');
        } else {
          this._showToast('❌ 保存失败：' + ((res && res.error) || '未知错误'));
        }
      });
    }

    // 绑定「去剪辑台」：保存影棚 → 跳转剪辑台并带上 ?scene=studio
    const toCutBtn = document.getElementById('studioToCutBtn');
    if (toCutBtn) {
      toCutBtn.addEventListener('click', () => {
        let res = null;
        if (this.studioEngine) {
          res = this.studioEngine.saveData();
          // 保存未成功时不要直接跳转：否则剪辑台会读到上一份旧存档（甚至为空）却以为已同步
          if (!res || !res.ok) {
            this._showToast(res && res.quota
              ? '❌ 保存失败：超出浏览器本地存储上限，已保留上一份完整存档，未跳转'
              : '❌ 保存失败，未跳转：' + ((res && res.error) || '未知错误'));
            return;
          }
        }
        // ★ 竞态防护（第207轮实测）：setItem 后同一事件循环内立即 unload，
        //   localStorage 偶发 flush 丢失（无头实测：立即导航 2/5 全 NULL，读回+延迟导航 3/3 全 HAS）。
        //   读回校验 + 让页面跑一拍再跳转，消除竞态本身。
        const check = localStorage.getItem('voxel_studio_data');
        if (!check) {
          this._showToast('❌ 保存失败（写入校验为空），未跳转');
          return;
        }
        setTimeout(() => { window.location.href = '/cut-player.html?scene=studio'; }, 200);
      });
    }

    // 绑定快捷栏点击（延迟绑定，因为快捷栏由 studio.js 动态创建）
    setTimeout(() => this._bindHotbar(), 500);
  }

  _enterStudio() {
    if (this.studioMode) return;
    try {
      this.studioEngine.enter();
      this.studioMode = true;
      console.log('[StudioStandalone] 影棚模式已激活');
    } catch (err) {
      console.error('[StudioStandalone] 影棚初始化失败:', err);
    }
  }

  _exitStudio() {
    if (!this.studioMode) return;
    if (document.pointerLockElement) document.exitPointerLock();
    if (this.studioEngine) {
      // 【第 18 轮】返回前先保存：主引擎（/index.html 场景配置）与剪辑台（?scene=studio）
      //   都读 voxel_studio_data，不保存则布置结果丢失。
      try {
        const res = this.studioEngine.saveData();
        if (res && !res.ok) {
          const msg = res.quota
            ? '当前影棚场景超出浏览器本地存储上限（约5MB），本次布置未能保存（上一份完整存档仍保留）。\n退出后本次未保存的改动将丢失，仍要返回主页吗？'
            : '保存影棚失败：' + (res.error || '未知错误') + '\n退出后未保存的改动将丢失，仍要返回主页吗？';
          if (!window.confirm(msg)) return;
        }
      } catch (err) { console.error('[Studio] 保存失败:', err); }
      try { this.studioEngine.exit(); } catch (err) { console.error('[Studio] Exit error:', err); }
    }
    this.studioMode = false;
    // 【第 18 轮】抑制其后的 pagehide flush：exit() 内部会恢复进入前的世界快照
    //   （独立页快照=空），若不抑制，flush 会把空世界覆盖进刚存好的存档。
    this._suppressUnloadSave = true;
    // 【第 18 轮】旧注释「独立影棚模式：无主界面可返回，退出后重新进影棚」已过时——
    //   影棚于第 205 轮迁入主工程（studio/），主引擎 index.html 是入口枢纽。
    //   现返回主引擎并带 from=studio 标记：主页据此展开场景配置、注入影棚场景、给用户可见反馈。
    window.location.href = '/?from=studio';
  }

  _bindHotbar() {
    const hotbarSlots = document.querySelectorAll('.hotbar-slot');
    hotbarSlots.forEach((slot, idx) => {
      slot.addEventListener('click', () => {
        hotbarSlots.forEach(s => s.classList.remove('active'));
        slot.classList.add('active');
        if (this.studioEngine) this.studioEngine.selectHotbarSlot(idx);
      });
    });
  }

  _showToast(msg) {
    const toast = document.getElementById('studioToast');
    if (toast) {
      toast.textContent = msg;
      toast.style.display = 'block';
      toast.style.opacity = '1';
      setTimeout(() => {
        toast.style.opacity = '0';
        setTimeout(() => { toast.style.display = 'none'; }, 300);
      }, 3000);
    }
  }

  _initResize() {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });
  }

  _animate() {
    requestAnimationFrame(() => this._animate());

    let delta = this.clock.getDelta();
    if (delta <= 0 || delta > 0.1) delta = 0.016;
    delta = Math.min(delta, 0.05);

    // 影棚更新
    if (this.studioEngine) {
      this.studioEngine.update(delta);
      // 坐标显示
      const coordsEl = document.getElementById('studioCoords');
      if (coordsEl && this.camera) {
        const p = this.camera.position;
        coordsEl.textContent = `X:${Math.floor(p.x)} Y:${Math.floor(p.y)} Z:${Math.floor(p.z)}`;
      }
    }

    this.renderer.render(this.scene, this.camera);
  }
}

// 启动
window.addEventListener('DOMContentLoaded', () => {
  const app = new StudioStandalone();
  app.init();
});






