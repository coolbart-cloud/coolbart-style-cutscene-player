/**
 * building-intent-ui.js — 一句话意图驱动建筑生成 UI
 *
 * 在智能建造面板内追加"💬 一句话"子模式，实现：
 *   输入一句话描述 → 意图解析 → 生成 → 俯视图预览 → 校验报告 → 导入影棚
 *
 * 导出：initIntentUI() — DOMContentLoaded 后调用
 *
 * 设计原则：只做加法，不修改现有 building-grammar-ui.js。
 *   - 通过追加 event listener 与现有 AI/规则驱动模式共存
 *   - writeBlocksToWorld 从 building-pipeline.js 导入（已导出）
 *   - clearAreaAboveGround / expandGround / renderTopView 等在此重新实现
 */

import { writeBlocksToWorld } from './building-pipeline.js?v=202612302610';
import { BlockType, CHUNK_HEIGHT } from './voxel.js?v=202612302610';
import { prepareDynamicGround, expandGround as expandGroundUnified } from './ground-expander.js?v=202612302610';
import { clearRegionBatch } from './world-batch.js?v=202612302610';
// ★ 第215轮·消除重复定义：原此处硬编码 `const STUDIO_GROUND_Y = 14`，
//   而 studio/js/studio.js:30 才是唯一定义处（已 export）。改为 import 单一真值，
//   杜绝「两处各写 14」的漂移隐患。main.js 已 import studio.js，无循环依赖。
import { STUDIO_GROUND_Y } from './studio.js?v=202612302610';

/* ============================================================
   常量
   ============================================================ */

const CHUNK_SIZE = 16;
const GROUND_EXPAND_FACTOR = 3;

/* ============================================================
   模块级状态
   ============================================================ */

/** 最近一次生成的方块列表 {x, y, z, type}[] */
let _intentBlocks = null;
/** 最近一次生成的元信息 {intent, params, blockCount, validation, grammarWarnings} */
let _intentMeta = null;

/* ============================================================
   内部工具：获取 world / studioEngine（复刻 building-pipeline.js）
   ============================================================ */

function getStudioWorld() {
  if (window.__engine && window.__engine.world) {
    return window.__engine.world;
  }
  return null;
}

function getStudioEngine() {
  if (window.__engine && window.__engine.studioEngine) {
    return window.__engine.studioEngine;
  }
  return null;
}

/* ============================================================
   内部工具：computeBlockBounds（复刻）
   ============================================================ */

function computeBlockBounds(worldBlocks) {
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (const b of worldBlocks) {
    if (b.x < minX) minX = b.x;
    if (b.x > maxX) maxX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.y > maxY) maxY = b.y;
    if (b.z < minZ) minZ = b.z;
    if (b.z > maxZ) maxZ = b.z;
  }
  if (minX === Infinity) return null;
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

/* ============================================================
   clearAreaAboveGround（复刻 building-pipeline.js）
   ============================================================ */

function clearAreaAboveGround(world, blocks, originX, originZ) {
  if (!world) return;

  const worldBlocks = blocks.map(b => ({
    x: originX + b.x,
    y: STUDIO_GROUND_Y + b.y,
    z: originZ + b.z,
  }));
  const bounds = computeBlockBounds(worldBlocks);
  if (!bounds) return;

  const PADDING = 8;
  const clearMinX = bounds.minX - PADDING;
  const clearMaxX = bounds.maxX + PADDING;
  const clearMinZ = bounds.minZ - PADDING;
  const clearMaxZ = bounds.maxZ + PADDING;
  const clearMinY = STUDIO_GROUND_Y + 1;
  const clearMaxY = Math.min(CHUNK_HEIGHT - 1, bounds.maxY + 5);

  clearRegionBatch(world, {
    minX: clearMinX, maxX: clearMaxX,
    minY: clearMinY, maxY: clearMaxY,
    minZ: clearMinZ, maxZ: clearMaxZ,
  }, { skipWater: true });
}

/* ============================================================
   expandGround（已统一到 ground-expander.js，此处仅做签名适配）
   ============================================================ */

function expandGround(blocks, world, originX = 0, originZ = 0) {
  const engine = getStudioEngine();
  return expandGroundUnified(blocks, world, engine, originX, originZ);
}

/* ============================================================
   导入影棚：clearArea → writeBlocks → expandGround → rebuildAll
   ============================================================ */

function importBlocksToStudio(blocks) {
  const world = getStudioWorld();
  if (!world) {
    throw new Error('无法获取世界对象（window.__engine.world 不存在）');
  }

  let originX = 0;
  const originY = STUDIO_GROUND_Y;
  let originZ = 0;

  // 1. 自建建筑：先清空旧场景并按建筑占地重置 9 倍动态地皮
  const engineBefore = getStudioEngine();
  const prep = prepareDynamicGround(blocks, world, engineBefore, originX, originZ);
  if (prep.shiftedOriginX != null) originX = prep.shiftedOriginX;
  if (prep.shiftedOriginZ != null) originZ = prep.shiftedOriginZ;

  // 2. 写入方块（使用 building-pipeline.js 导出的函数）
  const result = writeBlocksToWorld(blocks, world, originX, originY, originZ);

  // 3. 地皮已由 prepareDynamicGround 重置/铺好；fallback 时再补地皮
  const groundResult = prep.reset ? { extended: prep.extended } : expandGround(blocks, world, originX, originZ);

  // 4. 重建所有区块（确保渲染更新）
  if (!prep.reset && world.chunks) {
    for (const key of world.chunks.keys()) {
      if (typeof world._rebuildChunk === 'function') {
        world._rebuildChunk(key);
      }
    }
  }

  // 5. 导入后取景（工人移到建筑正面外侧并朝向建筑）
  const engine = getStudioEngine();
  if (engine && typeof engine.frameImportedArea === 'function' && blocks.length > 0) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const b of blocks) {
      minX = Math.min(minX, b.x); maxX = Math.max(maxX, b.x);
      minZ = Math.min(minZ, b.z); maxZ = Math.max(maxZ, b.z);
    }
    engine.frameImportedArea(originX + minX, originZ + minZ, maxX - minX + 1, maxZ - minZ + 1);
  }

  return { placed: result.placed, skipped: result.skipped, extended: groundResult.extended, plotWidth: prep.width || null, plotLength: prep.length || null, plotReset: !!prep.reset };
}

/* ============================================================
   ★ 第210轮·消费主页「一句话生成到影棚」的暂存数据
   ============================================================
   主页 /index.html 的场景配置区调 /api/intent-build 后，把产物压成
   v2 垂直 RLE（**绝对世界坐标**，已 +STUDIO_GROUND_Y）写入暂存 key
   `voxel_studio_pending`，再跳转到本页。

   本钩子：读暂存 → RLE 展开为局部坐标 blocks（y - STUDIO_GROUND_Y）
          → 复用 importBlocksToStudio（含 clearAreaAboveGround + expandGround
            9倍地基 + 全 chunk 重建）→ 清暂存 key。

   为什么在影棚侧导入而非主页直写 voxel_studio_data：
     影棚 loadData **不清空旧世界**，直覆盖会让旧建筑残留叠加；
     复用 importBlocksToStudio 可拿到清区 + 地基扩展 + 防抖自动保存的完整语义。
   ============================================================ */

function consumePendingSceneIntent() {
  const PENDING_KEY = 'voxel_studio_pending';
  let raw = null;
  try { raw = localStorage.getItem(PENDING_KEY); } catch (e) { return; }
  if (!raw) return;

  let data = null;
  try { data = JSON.parse(raw); } catch (e) {
    console.warn('[PendingScene] 暂存数据解析失败，清除:', e);
    localStorage.removeItem(PENDING_KEY);
    return;
  }
  // 版本校验：只认 v2 + blocks 首元素为数组（与影棚 loadData / 剪辑台同口径）
  if (!data || data.v !== 2 || !Array.isArray(data.blocks) || !Array.isArray(data.blocks[0])) {
    console.warn('[PendingScene] 暂存数据格式不符（非 v2 RLE），清除');
    localStorage.removeItem(PENDING_KEY);
    return;
  }

  // 等世界就绪（影棚初始化可能尚未完成）
  const tryImport = (attemptsLeft) => {
    const world = getStudioWorld();
    if (!world) {
      if (attemptsLeft > 0) { setTimeout(() => tryImport(attemptsLeft - 1), 500); }
      else { console.warn('[PendingScene] 世界未就绪，保留暂存数据待下次进入'); }
      return;
    }
    try {
      // v2 垂直 RLE → 局部坐标 blocks（y 减回 STUDIO_GROUND_Y）
      const blocks = [];
      for (const seg of data.blocks) {
        const [x, z, yStart, yEnd, t] = seg;
        if (!Number.isFinite(x) || !Number.isFinite(z)
          || !Number.isFinite(yStart) || !Number.isFinite(yEnd)) continue;
        for (let y = yStart; y <= yEnd; y++) {
          blocks.push({ x, y: y - STUDIO_GROUND_Y, z, type: t });
        }
      }
      if (blocks.length === 0) {
        console.warn('[PendingScene] 展开后无有效方块，清除暂存');
        localStorage.removeItem(PENDING_KEY);
        return;
      }
      const r = importBlocksToStudio(blocks);
      // 导入成功后清暂存（避免下次进影棚重复导入）
      localStorage.removeItem(PENDING_KEY);
      // 落盘（防抖自动保存）+ 提示：scheduleAutoSave/_toast 是 studioEngine 实例方法，
      // window.__engine 是独立影棚壳（StudioStandalone），必须先取 studioEngine。
      const shell = window.__engine;
      const engine = (shell && shell.studioEngine) || shell;
      try {
        if (engine && typeof engine.scheduleAutoSave === 'function') engine.scheduleAutoSave();
        else if (engine && typeof engine._saveStudioData === 'function') engine._saveStudioData();
      } catch (e) { console.warn('[PendingScene] 自动保存调用失败:', e); }
      console.log(`[PendingScene] ✅ 已导入主页生成的建筑：${r.placed} 方块（地基扩展 ${r.extended}）`);
      if (engine && typeof engine._toast === 'function') {
        engine._toast(`已导入主页生成的建筑：${r.placed} 方块`);
      }
    } catch (e) {
      console.error('[PendingScene] 导入失败（保留暂存数据）:', e);
      const shell = window.__engine;
      const engine = (shell && shell.studioEngine) || shell;
      if (engine && typeof engine._toast === 'function') engine._toast('导入主页建筑失败：' + e.message);
    }
  };
  tryImport(20);   // 最多等 10 秒
}

// DOMContentLoaded 后尝试消费（延后一拍，让世界先初始化）
if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    setTimeout(consumePendingSceneIntent, 800);
  });
}

/* ============================================================
   俯视图渲染：x-z 平面，每个 (x,z) 取最高 y 方块
   ============================================================ */

/** 方块类型 → 预览颜色（用于俯视图） */
function blockTypeColor(type) {
  switch (type) {
    case BlockType.STONE:
    case BlockType.COBBLESTONE:
    case BlockType.STONE_BRICKS:
    case BlockType.MOSSY_COBBLESTONE:
    case BlockType.MOSSY_STONE_BRICKS:
    case BlockType.DEEPSLATE:
    case BlockType.DEEPSLATE_BRICKS:
    case BlockType.BLACKSTONE:
    case BlockType.BASALT:
    case BlockType.ANDESITE:
    case BlockType.DIORITE:
    case BlockType.GRANITE:
    case BlockType.CALCITE:
    case BlockType.TUFF:
      return '#8a8a8a';
    case BlockType.WOOD:
    case BlockType.OAK_PLANKS:
    case BlockType.SPRUCE_PLANKS:
    case BlockType.BIRCH_PLANKS:
    case BlockType.JUNGLE_PLANKS:
    case BlockType.ACACIA_PLANKS:
    case BlockType.DARK_OAK_PLANKS:
      return '#9c7a4a';
    case BlockType.BRICK:
      return '#a0522d';
    case BlockType.ROOF:
      return '#b33a3a';
    case BlockType.GLASS:
      return '#a0d8f0';
    case BlockType.WINDOW:
      return '#87ceeb';
    case BlockType.DOOR:
      return '#6b4226';
    case BlockType.LEAVES:
      return '#4a9e4a';
    case BlockType.GRASS:
      return '#5a9e4a';
    case BlockType.DIRT:
      return '#8b6f47';
    case BlockType.SAND:
      return '#d9c88a';
    case BlockType.OBSIDIAN:
      return '#1a1a2e';
    case BlockType.CRAFTING_TABLE:
      return '#a0784a';
    case BlockType.BOOKSHELF:
      return '#8b633a';
    default:
      return '#6a6a6a';
  }
}

/**
 * 在 canvas 上绘制俯视图
 * @param {HTMLCanvasElement} canvas
 * @param {Array<{x,y,z,type}>} blocks
 */
function renderTopView(canvas, blocks) {
  if (!canvas || !blocks || blocks.length === 0) return;

  // 计算 x-z 范围
  let minX = Infinity, maxX = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  // 记录每个 (x,z) 的最高方块
  const topMap = new Map();

  for (const b of blocks) {
    if (b.x < minX) minX = b.x;
    if (b.x > maxX) maxX = b.x;
    if (b.z < minZ) minZ = b.z;
    if (b.z > maxZ) maxZ = b.z;

    const key = b.x + ',' + b.z;
    const existing = topMap.get(key);
    if (!existing || b.y > existing.y) {
      topMap.set(key, { y: b.y, type: b.type });
    }
  }

  const w = maxX - minX + 1;
  const d = maxZ - minZ + 1;

  // canvas 尺寸：固定显示宽度 200px，按比例缩放
  const DISPLAY_W = 200;
  const scale = Math.max(1, DISPLAY_W / Math.max(w, d));
  canvas.width = w * scale;
  canvas.height = d * scale;

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // 绘制每个 (x,z) 位置的顶面方块
  for (const [key, top] of topMap) {
    const [bx, bz] = key.split(',').map(Number);
    const px = (bx - minX) * scale;
    const pz = (bz - minZ) * scale;
    ctx.fillStyle = blockTypeColor(top.type);
    ctx.fillRect(px, pz, Math.ceil(scale), Math.ceil(scale));
  }
}

/* ============================================================
   校验报告渲染
   ============================================================ */

function renderValidationReport(containerEl, validation) {
  if (!containerEl) return;
  if (!validation) {
    containerEl.innerHTML = '<span class="issue-ok">无校验数据</span>';
    return;
  }

  let html = '';

  // 统计信息
  if (validation.stats) {
    const airPct = (validation.stats.airRatio * 100).toFixed(1);
    html += `<div>空气比: <b>${airPct}%</b> · 实心方块: ${validation.stats.solidCount}`;
    if (validation.stats.roundsUsed !== undefined) {
      html += ` · 修正轮次: ${validation.stats.roundsUsed}`;
    }
    const unresolvedCount = Array.isArray(validation.stats.unresolved)
      ? validation.stats.unresolved.length
      : (validation.stats.unresolved || 0);
    if (unresolvedCount > 0) {
      html += ` · <span class="issue-error">未解决: ${unresolvedCount}</span>`;
    }
    html += '</div>';
  }

  // issues
  const issues = validation.issues || [];
  if (issues.length > 0) {
    html += '<div style="margin-top:4px;">';
    for (const issue of issues) {
      const cls = issue.level === 'error' ? 'issue-error' : 'issue-warning';
      html += `<div class="${cls}">• [${issue.level}] ${issue.message}</div>`;
    }
    html += '</div>';
  }

  // warnings
  const warnings = validation.warnings || [];
  if (warnings.length > 0) {
    html += '<div style="margin-top:4px;">';
    for (const w of warnings) {
      const msg = typeof w === 'string' ? w : (w.message || JSON.stringify(w));
      html += `<div class="issue-warning">• ${msg}</div>`;
    }
    html += '</div>';
  }

  if (issues.length === 0 && warnings.length === 0) {
    html += '<div class="issue-ok">✅ 校验通过，无问题</div>';
  }

  containerEl.innerHTML = html;
}

/* ============================================================
   意图信息渲染：将 intent 对象渲染为彩色标签
   ============================================================ */

function renderIntentInfo(containerEl, intent) {
  if (!containerEl || !intent) {
    if (containerEl) containerEl.innerHTML = '';
    return;
  }

  let html = '';

  if (intent.type) {
    html += `<span class="intent-tag type">🏷️ 类型: ${intent.type}</span>`;
  }
  if (intent.scale) {
    html += `<span class="intent-tag scale">📏 规模: ${intent.scale}</span>`;
  }
  if (intent.style) {
    html += `<span class="intent-tag style">🎨 风格: ${intent.style}</span>`;
  }

  if (Array.isArray(intent.materials) && intent.materials.length > 0) {
    for (const m of intent.materials) {
      html += `<span class="intent-tag material">🧱 ${m}</span>`;
    }
  }

  if (Array.isArray(intent.rooms) && intent.rooms.length > 0) {
    for (const r of intent.rooms) {
      html += `<span class="intent-tag room">🚪 ${r}</span>`;
    }
  }

  if (Array.isArray(intent.features) && intent.features.length > 0) {
    for (const f of intent.features) {
      html += `<span class="intent-tag feature">✨ ${f}</span>`;
    }
  }

  containerEl.innerHTML = html;
}

/* ============================================================
   主初始化函数
   ============================================================ */

export function initIntentUI() {
  /* ---- 获取DOM元素 ---- */
  const btnIntent = document.getElementById('grammarModeIntent');
  const btnAI = document.getElementById('grammarModeAI');
  const btnRule = document.getElementById('grammarModeRule');
  const intentPanel = document.getElementById('grammarIntentPanel');
  const aiPanel = document.getElementById('grammarAIPanel');
  const rulePanel = document.getElementById('grammarRulePanel');

  if (!btnIntent || !intentPanel) {
    console.warn('[IntentUI] 一句话模式UI元素未找到，跳过初始化');
    return;
  }

  // 意图面板内元素
  const descEl = document.getElementById('intentDesc');
  const genBtn = document.getElementById('intentGenBtn');
  const resultSection = document.getElementById('intentResultSection');
  const infoEl = document.getElementById('intentInfo');
  const statsEl = document.getElementById('intentStats');
  const reportEl = document.getElementById('intentReport');
  const previewCanvas = document.getElementById('intentTopView');
  const regenBtn = document.getElementById('intentRegenBtn');
  const importBtn = document.getElementById('intentImportBtn');
  const statusEl = document.getElementById('intentStatus');

  /* ---- 子模式切换（与现有UI共存，追加listener不替换） ---- */

  // 点击"💬 一句话"按钮
  btnIntent.addEventListener('click', () => {
    // 移除其他两个按钮的active
    if (btnAI) btnAI.classList.remove('grammar-mode-active');
    if (btnRule) btnRule.classList.remove('grammar-mode-active');
    // 给当前按钮加active
    btnIntent.classList.add('grammar-mode-active');
    // 隐藏其他面板，显示本面板
    if (aiPanel) aiPanel.style.display = 'none';
    if (rulePanel) rulePanel.style.display = 'none';
    intentPanel.style.display = 'block';
  });

  // 追加listener到AI按钮：隐藏intent面板，移除intent按钮active
  if (btnAI) {
    btnAI.addEventListener('click', () => {
      btnIntent.classList.remove('grammar-mode-active');
      intentPanel.style.display = 'none';
    });
  }

  // 追加listener到Rule按钮：隐藏intent面板，移除intent按钮active
  if (btnRule) {
    btnRule.addEventListener('click', () => {
      btnIntent.classList.remove('grammar-mode-active');
      intentPanel.style.display = 'none';
    });
  }

  /* ---- 状态提示 ---- */
  function showStatus(msg, isError) {
    if (!statusEl) return;
    statusEl.style.display = 'block';
    statusEl.textContent = msg;
    statusEl.style.background = isError ? 'rgba(239,68,68,0.15)' : 'rgba(168,85,247,0.15)';
    statusEl.style.color = isError ? '#f87171' : '#c4b5fd';
  }

  function hideStatus() {
    if (statusEl) statusEl.style.display = 'none';
  }

  /* ---- 生成逻辑 ---- */
  async function doGenerate(customSeed) {
    hideStatus();

    const description = descEl ? descEl.value.trim() : '';
    if (!description) {
      showStatus('请先输入一句话描述你想要的建筑', true);
      return;
    }

    genBtn.disabled = true;
    genBtn.textContent = '⏳ 生成中...';

    try {
      const body = { description };
      if (customSeed !== undefined && customSeed !== null) {
        body.seed = customSeed;
      }

      const resp = await fetch('/api/intent-build', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${resp.status}`);
      }

      const data = await resp.json();

      if (!data.ok || !data.blocks) {
        throw new Error('API 返回数据格式异常');
      }

      _intentBlocks = data.blocks;
      _intentMeta = {
        intent: data.intent,
        params: data.params,
        blockCount: data.blockCount,
        validation: data.validation,
        grammarWarnings: data.grammarWarnings || [],
      };

      // 渲染意图解析标签
      renderIntentInfo(infoEl, data.intent);

      // 渲染统计
      if (statsEl && data.params) {
        const p = data.params;
        statsEl.innerHTML =
          `<span class="grammar-stat-item">方块: ${data.blockCount}</span>` +
          `<span class="grammar-stat-item">尺寸: ${p.width}×${p.depth}×${p.height}</span>` +
          `<span class="grammar-stat-item">Seed: ${p.seed}</span>` +
          `<span class="grammar-stat-item">文法告警: ${(data.grammarWarnings || []).length}</span>`;
      }

      // 渲染俯视图
      renderTopView(previewCanvas, _intentBlocks);

      // 渲染校验报告
      renderValidationReport(reportEl, data.validation);

      // 显示结果区
      if (resultSection) resultSection.style.display = 'block';

      showStatus(`✅ 生成成功：${data.blockCount} 方块 (${data.intent ? data.intent.type : '?'})`, false);
    } catch (e) {
      showStatus('❌ 生成失败: ' + e.message, true);
      console.error('[IntentUI] generate error:', e);
    } finally {
      genBtn.disabled = false;
      genBtn.textContent = '✨ 意图生成';
    }
  }

  if (genBtn) genBtn.addEventListener('click', () => doGenerate());

  /* ---- 换一个变体：用新 seed 重新生成 ---- */
  if (regenBtn) {
    regenBtn.addEventListener('click', () => {
      const newSeed = Math.floor(Math.random() * 100000);
      doGenerate(newSeed);
    });
  }

  /* ---- 导入影棚 ---- */
  if (importBtn) {
    importBtn.addEventListener('click', () => {
      if (!_intentBlocks || _intentBlocks.length === 0) {
        showStatus('请先生成建筑', true);
        return;
      }

      try {
        const result = importBlocksToStudio(_intentBlocks);
        showStatus(
          `✅ 已导入影棚！放置 ${result.placed} 方块，跳过 ${result.skipped}，动态地皮 ${result.plotWidth || '?'}×${result.plotLength || '?'}（已清空旧场景）`,
          false
        );
        // ★第209轮 P0：导入后自动保存
        if (window.__engine && window.__engine.studioEngine && window.__engine.studioEngine.scheduleAutoSave) {
          window.__engine.studioEngine.scheduleAutoSave();
        }
      } catch (e) {
        showStatus('❌ 导入失败: ' + e.message, true);
        console.error('[IntentUI] import error:', e);
      }
    });
  }

  console.log('[IntentUI] 一句话意图驱动UI初始化完成');
}

/* ============================================================
   自动初始化
   ============================================================ */

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initIntentUI);
} else {
  setTimeout(initIntentUI, 200);
}
