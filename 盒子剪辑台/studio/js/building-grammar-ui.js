/**
 * building-grammar-ui.js — 规则驱动建筑生成 UI（阶段7）
 *
 * 在智能建造面板内追加"📐 规则驱动"子模式，实现：
 *   选择类型 → 设置尺寸 → 生成 → 2D俯视图预览 → 校验报告 → 导入影棚
 *
 * 导出：initGrammarUI() — DOMContentLoaded 后调用
 *
 * 注意：本模块不修改 building-pipeline.js。
 *   - writeBlocksToWorld 从 building-pipeline.js 导入（已导出）
 *   - getStudioWorld / clearAreaAboveGround / expandGround 在此重新实现
 *     （这些函数在 building-pipeline.js 中为内部函数，未导出）
 */

import { writeBlocksToWorld } from './building-pipeline.js?v=202612302610';
import { BlockType, CHUNK_HEIGHT } from './voxel.js?v=202612302610';
import { prepareDynamicGround, expandGround as expandGroundUnified } from './ground-expander.js?v=202612302610';
import { clearRegionBatch } from './world-batch.js?v=202612302610';

/* ============================================================
   常量
   ============================================================ */

const STUDIO_GROUND_Y = 14;
const CHUNK_SIZE = 16;
const GROUND_EXPAND_FACTOR = 3;

/* ============================================================
   模块级状态
   ============================================================ */

/** 最近一次生成的方块列表 {x, y, z, type}[] */
let _grammarBlocks = null;
/** 最近一次生成的元信息 {type, size, seed, blockCount, validation, grammarWarnings} */
let _grammarMeta = null;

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

  // 1. 自建建筑：先清空旧场景并按建筑占地重置 9 倍动态地皮（不再只扩不缩留旧地皮）
  const engineBefore = getStudioEngine();
  const prep = prepareDynamicGround(blocks, world, engineBefore, originX, originZ);
  if (prep.shiftedOriginX != null) originX = prep.shiftedOriginX;
  if (prep.shiftedOriginZ != null) originZ = prep.shiftedOriginZ;

  // 2. 写入方块（使用 building-pipeline.js 导出的函数）
  const result = writeBlocksToWorld(blocks, world, originX, originY, originZ);

  // 3. 地皮已由 prepareDynamicGround 重置/铺好；fallback 时再补补地基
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
   主初始化函数
   ============================================================ */

export function initGrammarUI() {
  /* ---- 获取DOM元素 ---- */
  const modeSwitchBtn = document.getElementById('grammarModeSwitch');
  const btnAI = document.getElementById('grammarModeAI');
  const btnRule = document.getElementById('grammarModeRule');
  const aiPanel = document.getElementById('grammarAIPanel');
  const rulePanel = document.getElementById('grammarRulePanel');

  if (!modeSwitchBtn || !btnAI || !btnRule || !aiPanel || !rulePanel) {
    console.warn('[GrammarUI] 规则驱动UI元素未找到，跳过初始化');
    return;
  }

  // 规则面板内元素
  const typeEl = document.getElementById('grammarType');
  const widthEl = document.getElementById('grammarWidth');
  const depthEl = document.getElementById('grammarDepth');
  const heightEl = document.getElementById('grammarHeight');
  const seedEl = document.getElementById('grammarSeed');
  const randomSeedBtn = document.getElementById('grammarRandomSeedBtn');
  const genBtn = document.getElementById('grammarGenBtn');
  const resultSection = document.getElementById('grammarResultSection');
  const statsEl = document.getElementById('grammarStats');
  const reportEl = document.getElementById('grammarReport');
  const previewCanvas = document.getElementById('grammarTopView');
  const regenBtn = document.getElementById('grammarRegenBtn');
  const importBtn = document.getElementById('grammarImportBtn');
  const statusEl = document.getElementById('grammarStatus');

  /* ---- 子模式切换 ---- */
  function switchMode(which) {
    const isAI = which === 'ai';
    const isRule = which === 'rule';

    btnAI.classList.toggle('grammar-mode-active', isAI);
    btnRule.classList.toggle('grammar-mode-active', isRule);

    aiPanel.style.display = isAI ? 'block' : 'none';
    rulePanel.style.display = isRule ? 'block' : 'none';
  }

  btnAI.addEventListener('click', () => switchMode('ai'));
  btnRule.addEventListener('click', () => switchMode('rule'));

  /* ---- 状态提示 ---- */
  function showStatus(msg, isError) {
    if (!statusEl) return;
    statusEl.style.display = 'block';
    statusEl.textContent = msg;
    statusEl.style.background = isError ? 'rgba(239,68,68,0.15)' : 'rgba(74,158,255,0.15)';
    statusEl.style.color = isError ? '#f87171' : '#4ade80';
  }

  function hideStatus() {
    if (statusEl) statusEl.style.display = 'none';
  }

  /* ---- 随机种子按钮 ---- */
  if (randomSeedBtn && seedEl) {
    randomSeedBtn.addEventListener('click', () => {
      seedEl.value = Math.floor(Math.random() * 100000);
    });
  }

  /* ---- 生成逻辑 ---- */
  async function doGenerate(customSeed) {
    hideStatus();

    const type = typeEl ? typeEl.value : 'house';
    const width = widthEl ? parseInt(widthEl.value, 10) : 10;
    const depth = depthEl ? parseInt(depthEl.value, 10) : 10;
    const height = heightEl ? parseInt(heightEl.value, 10) : 10;

    // seed：留空则随机；customSeed 优先（用于"换一个变体"）
    let seed;
    if (customSeed !== undefined && customSeed !== null) {
      seed = customSeed;
      if (seedEl) seedEl.value = seed;
    } else if (seedEl && seedEl.value.trim() !== '') {
      seed = parseInt(seedEl.value, 10);
    } else {
      seed = Math.floor(Math.random() * 100000);
      if (seedEl) seedEl.value = seed;
    }

    // 尺寸校验（前端预检）
    if (!Number.isInteger(width) || width < 3 || width > 60) {
      showStatus('宽度须为 3-60 的整数', true);
      return;
    }
    if (!Number.isInteger(depth) || depth < 3 || depth > 60) {
      showStatus('深度须为 3-60 的整数', true);
      return;
    }
    if (!Number.isInteger(height) || height < 4 || height > 60) {
      showStatus('高度须为 4-60 的整数', true);
      return;
    }

    genBtn.disabled = true;
    genBtn.textContent = '⏳ 生成中...';

    try {
      const resp = await fetch('/api/grammar-generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, width, depth, height, seed }),
      });

      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${resp.status}`);
      }

      const data = await resp.json();

      if (!data.ok || !data.blocks) {
        throw new Error('API 返回数据格式异常');
      }

      _grammarBlocks = data.blocks;
      _grammarMeta = {
        type: data.type,
        size: data.size,
        seed: data.seed,
        blockCount: data.blockCount,
        validation: data.validation,
        grammarWarnings: data.grammarWarnings || [],
      };

      // 渲染统计
      if (statsEl) {
        const s = data.size;
        statsEl.innerHTML =
          `<span class="grammar-stat-item">方块: ${data.blockCount}</span>` +
          `<span class="grammar-stat-item">尺寸: ${s.width}×${s.depth}×${s.height}</span>` +
          `<span class="grammar-stat-item">Seed: ${data.seed}</span>` +
          `<span class="grammar-stat-item">文法告警: ${(data.grammarWarnings || []).length}</span>`;
      }

      // 渲染俯视图
      renderTopView(previewCanvas, _grammarBlocks);

      // 渲染校验报告
      renderValidationReport(reportEl, data.validation);

      // 显示结果区
      if (resultSection) resultSection.style.display = 'block';

      showStatus(`✅ 生成成功：${data.blockCount} 方块 (${data.type})`, false);
    } catch (e) {
      showStatus('❌ 生成失败: ' + e.message, true);
      console.error('[GrammarUI] generate error:', e);
    } finally {
      genBtn.disabled = false;
      genBtn.textContent = '✨ 规则生成';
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
      if (!_grammarBlocks || _grammarBlocks.length === 0) {
        showStatus('请先生成建筑', true);
        return;
      }

      try {
        const result = importBlocksToStudio(_grammarBlocks);
        showStatus(
          `✅ 已导入影棚！放置 ${result.placed} 方块，跳过 ${result.skipped}，动态地皮 ${result.plotWidth || '?'}×${result.plotLength || '?'}（已清空旧场景）`,
          false
        );
        // ★第209轮 P0：导入后自动保存（否则用户直接关页会丢内容）
        if (window.__engine && window.__engine.studioEngine && window.__engine.studioEngine.scheduleAutoSave) {
          window.__engine.studioEngine.scheduleAutoSave();
        }
      } catch (e) {
        showStatus('❌ 导入失败: ' + e.message, true);
        console.error('[GrammarUI] import error:', e);
      }
    });
  }

  console.log('[GrammarUI] 规则驱动UI初始化完成');
}

/* ============================================================
   自动初始化
   ============================================================ */

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initGrammarUI);
} else {
  setTimeout(initGrammarUI, 150);
}
