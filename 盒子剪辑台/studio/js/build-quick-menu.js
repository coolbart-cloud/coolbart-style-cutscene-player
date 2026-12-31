/**
 * 建筑生成快捷菜单
 * 5个按钮快速切换5个生成板块
 * 作为现有标签切换的"遥控器"，不替换原有JS逻辑
 */

const BUILD_PANELS = [
  'blueprintFileTab',   // 文件导入
  'blueprintAiTab',     // AI直连
  'grammarAIPanel',     // 室内模式
  'grammarRulePanel',   // 规则驱动
  'grammarIntentPanel', // 一句话
];

function initBuildQuickMenu() {
  const menu = document.getElementById('buildQuickMenu');
  if (!menu) {
    console.warn('[QuickMenu] 快捷菜单未找到，跳过初始化');
    return;
  }

  const buttons = menu.querySelectorAll('.quick-menu-btn');

  buttons.forEach(btn => {
    btn.addEventListener('click', () => {
      const panelId = btn.dataset.panel;
      if (!panelId) return;

      // 更新激活状态
      updateActiveButton(btn);

      // 隐藏所有面板
      BUILD_PANELS.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
      });

      // 显示目标面板
      const targetPanel = document.getElementById(panelId);
      if (targetPanel) targetPanel.style.display = 'block';

      // 模拟点击对应的隐藏标签/子模式按钮，触发原有JS逻辑
      simulateTabClick(panelId);
    });
  });

  console.log('[QuickMenu] 建筑生成快捷菜单已初始化（5个板块）');
}

function updateActiveButton(activeBtn) {
  document.querySelectorAll('.quick-menu-btn').forEach(b => {
    b.classList.remove('quick-menu-active');
  });
  if (activeBtn) activeBtn.classList.add('quick-menu-active');
}

function simulateTabClick(panelId) {
  // 面板ID → 对应的隐藏标签/子模式按钮
  const mapping = {
    'blueprintFileTab': { tab: 'tabFileImport', mode: null },
    'blueprintAiTab': { tab: 'tabAiBuild', mode: null },
    'grammarAIPanel': { tab: 'tabSmartBuild', mode: 'grammarModeAI' },
    'grammarRulePanel': { tab: 'tabSmartBuild', mode: 'grammarModeRule' },
    'grammarIntentPanel': { tab: 'tabSmartBuild', mode: 'grammarModeIntent' },
  };

  const config = mapping[panelId];
  if (!config) return;

  // 模拟点击主标签
  const tabBtn = document.getElementById(config.tab);
  if (tabBtn) {
    tabBtn.click();
  }

  // 模拟点击子模式按钮（延迟，确保主标签切换完成）
  if (config.mode) {
    setTimeout(() => {
      const modeBtn = document.getElementById(config.mode);
      if (modeBtn) modeBtn.click();
    }, 50);
  }
}

// 页面加载完成后初始化
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initBuildQuickMenu);
} else {
  initBuildQuickMenu();
}
