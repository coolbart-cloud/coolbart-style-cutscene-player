/**
 * outfit-panel.js — 换装/姿态/调试/重定向 面板 UI 控制器
 *
 * 批次2 补全：
 *   - 服装列表：Soldier 盔甲 / Xbot 服装 / 占位方块（下拉）
 *   - 换装三态：全装 / 半装 / 无装（循环按钮）
 *   - 真盔甲加载进度条（glb 加载时显示）
 *   - 重定向同步开关（方案 A：世界空间旋转同步，Soldier 动画驱动体素角色）
 *   - Soldier 动画调试按钮（Idle / Walk / Run / TPose）
 *   - 与 bind-pipeline.js 联动切换（app 通过 onArmorChange 回调注入绑定结果）
 *
 * C3 补全：
 *   - 皮肤下拉：选项取值域由 CHARACTER_SKINS 派生，切换只改分区配色，与盔甲换装独立
 */
import { syncSkinSelect } from './skin-catalog.js?v=202612292140';

export class OutfitPanel {
  /**
   * @param {object} opts
   * @param {import('./characters.js?v=202612292140').VoxelCharacter} opts.char
   * @param {(choice:string)=>void} opts.onArmorChange   服装下拉切换
   * @param {(pose:'idle'|'walk'|'wave')=>void} opts.onPoseChange
   * @param {(enabled:boolean)=>void} [opts.onRetargetToggle] 重定向开关回调
   * @param {(clipName:string)=>void} [opts.onPlaySoldierClip] Soldier 动画按钮回调
   * @param {(skinName:string)=>void} [opts.onSkinChange] 皮肤下拉切换回调
   */
  constructor({ char, onArmorChange, onPoseChange, onRetargetToggle, onPlaySoldierClip, onSkinChange }) {
    this.char = char;
    this.onArmorChange = onArmorChange || (() => {});
    this.onPoseChange = onPoseChange || (() => {});
    this.onRetargetToggle = onRetargetToggle || (() => {});
    this.onPlaySoldierClip = onPlaySoldierClip || (() => {});
    this.onSkinChange = onSkinChange || (() => {});

    this.retargetOn = false;
    /** 当前服装 kind；决定皮肤下拉显示 MC 库还是旧分区皮肤（第111轮归属门控）。 */
    this._garmentKind = 'none';

    this._bindPoseButtons();
    this._bindOutfitCycle();
    this._bindArmorSelect();
    this._bindSkinSelect();
    this._bindToggles();
    this._bindRetargetToggle();
    this._bindSoldierClips();
    this.refreshOutfitLabel();
  }

  _bindPoseButtons() {
    const map = { 'pose-idle': 'idle', 'pose-walk': 'walk', 'pose-wave': 'wave' };
    Object.entries(map).forEach(([id, pose]) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', () => {
        this.onPoseChange(pose);
        this.setPoseStat(pose);
      });
    });
  }

  _bindOutfitCycle() {
    const el = document.getElementById('btnOutfit');
    if (el) el.addEventListener('click', () => {
      this.char.outfitState = (this.char.outfitState + 1) % 3;
      this.char.applyOutfit();
      this.refreshOutfitLabel();
    });
  }

  _bindArmorSelect() {
    const sel = document.getElementById('armorSelect');
    if (sel) sel.addEventListener('change', () => this.onArmorChange(sel.value));
  }

  _bindSkinSelect() {
    const sel = document.getElementById('skinSelect');
    if (!sel) return;
    // 选项由 syncSkinSelect 按当前服装派生：mc=200 套皮肤库，其他=CHARACTER_SKINS。
    syncSkinSelect(sel, this._garmentKind, this.char && this.char.skinName);
    sel.addEventListener('change', () => this.onSkinChange(sel.value));
  }

  /**
   * 服装切换时由 app 调用：MC 服装显示 MC 皮肤库，soldier/xbot/none 回到旧皮肤域。
   * @param {string} kind none/mc/soldier/xbot
   * @param {string} [currentSkin]
   */
  setGarmentKind(kind, currentSkin) {
    this._garmentKind = kind || 'none';
    const sel = document.getElementById('skinSelect');
    const skin = currentSkin !== undefined
      ? currentSkin
      : (this.char && this.char.skinName);
    return syncSkinSelect(sel, this._garmentKind, skin);
  }

  _bindToggles() {
    this.subdivOn = false;
    this.anchorOn = false;
    const sub = document.getElementById('btnSubdiv');
    if (sub) sub.addEventListener('click', () => {
      this.subdivOn = !this.subdivOn;
      this.char.subdivMarkers.forEach(m => { m.visible = this.subdivOn; });
      sub.textContent = '细分关节：' + (this.subdivOn ? '开' : '关');
    });
    const anc = document.getElementById('btnAnchor');
    if (anc) anc.addEventListener('click', () => {
      this.anchorOn = !this.anchorOn;
      this.char.anchorMarkers.forEach(m => { m.visible = this.anchorOn; });
      anc.textContent = '锚点标记：' + (this.anchorOn ? '开' : '关');
    });
  }

  _bindRetargetToggle() {
    const btn = document.getElementById('btnRetarget');
    if (btn) btn.addEventListener('click', () => {
      this.retargetOn = !this.retargetOn;
      btn.textContent = '重定向同步：' + (this.retargetOn ? '开' : '关');
      this.onRetargetToggle(this.retargetOn);
    });
  }

  _bindSoldierClips() {
    ['Idle', 'Walk', 'Run', 'TPose'].forEach(name => {
      const btn = document.getElementById('soldier-' + name.toLowerCase());
      if (btn) btn.addEventListener('click', () => this.onPlaySoldierClip(name));
    });
  }

  refreshOutfitLabel() {
    const name = this.char.applyOutfit();
    const btn = document.getElementById('btnOutfit');
    if (btn) btn.textContent = '换装：' + name;
    this.setOutfitStat(name);
  }

  setOutfitStat(text) {
    const el = document.getElementById('outfitStat');
    if (el) el.textContent = text;
  }

  setPoseStat(pose) {
    const el = document.getElementById('poseStat');
    if (el && el.parentNode) el.textContent =
      pose === 'idle' ? '待机' : (pose === 'walk' ? '走路' : '挥手');
  }

  /** 真盔甲按钮文案（app 绑定完成后调用） */
  setSkinLabel(text) {
    const el = document.getElementById('btnSkin');
    if (el) el.textContent = text;
  }

  /** 同步皮肤下拉选中项（app 侧程序化切换皮肤后回填）；按当前服装域重建/占位。 */
  setSkinSelect(skinName) {
    return syncSkinSelect(
      document.getElementById('skinSelect'),
      this._garmentKind,
      skinName || (this.char && this.char.skinName) || 'default',
    );
  }

  /** 绑定统计区（app 把 stats 渲染成 HTML 后调用） */
  setBindStats(html) {
    const el = document.getElementById('bindStats');
    if (el) el.innerHTML = html;
  }

  /** glb 加载进度条：0~1；visible=true 时显示。加载完成后 app 调 setProgress(null) 隐藏。 */
  setProgress(p) {
    const bar = document.getElementById('loadProgress');
    const fill = document.getElementById('loadProgressFill');
    if (!bar || !fill) return;
    if (p === null || p === undefined) { bar.style.display = 'none'; return; }
    bar.style.display = 'block';
    const pct = Math.round(Math.max(0, Math.min(1, p)) * 100);
    fill.style.width = pct + '%';
  }

  /** 重定向状态文案（app 在 Soldier 加载完成后调用，显示命中数） */
  setRetargetStat(text) {
    const el = document.getElementById('retargetStat');
    if (el) el.textContent = text;
  }
}
