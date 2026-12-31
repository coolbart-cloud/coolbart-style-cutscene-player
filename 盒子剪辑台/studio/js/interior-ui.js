/**
 * interior-ui.js — 室内模式面板UI逻辑
 *
 * 接管 grammarAIPanel（🏠 室内模式）的事件绑定，
 * 调用 /api/interior-build 一站式生成（空间规划→结构→家具→校验），
 * 渲染2D预览、校验报告，并支持导入影棚。
 *
 * 与 building-pipeline.js 的旧 initSmartBuildUI 并存：
 * 本模块在 DOMContentLoaded 后初始化，覆盖旧按钮的事件监听。
 *
 * 纯 ESM 模块，只做加法，不修改现有文件内部逻辑。
 */

import { writeBlocksToWorld } from './building-pipeline.js?v=202612302610';
import { prepareDynamicGround, expandGround as expandGroundUnified } from './ground-expander.js?v=202612302610';
import { clearRegionBatch } from './world-batch.js?v=202612302610';

/* ================ 常量 ================ */

const STUDIO_GROUND_Y = 14;
const CHUNK_SIZE = 16;
const CHUNK_HEIGHT = 64;

/* ================ 模块级状态 ================ */

let _currentBlocks = null;
let _currentProgramme = null;
let _currentReport = null;
let _currentRooms = null;

/* ================ 工具函数 ================ */

/** 获取studio世界对象 */
function getStudioWorld() {
  if (window.__engine && window.__engine.world) {
    return window.__engine.world;
  }
  return null;
}

function getStudioEngine() {
  return (window.__engine && window.__engine.studioEngine) || null;
}

/** 统一走 ground-expander.js：9 倍地基 + 更新 engine._currentGroundBounds + 动态区块 */
function expandGround(blocks, world, originX = 0, originZ = 0) {
  return expandGroundUnified(blocks, world, getStudioEngine(), originX, originZ);
}

/** 显示结果提示 */
function showResult(resultEl, msg, isError) {
  if (!resultEl) return;
  resultEl.style.display = 'block';
  resultEl.textContent = msg;
  resultEl.style.background = isError ? 'rgba(239,68,68,0.15)' : 'rgba(74,158,255,0.15)';
  resultEl.style.color = isError ? '#f87171' : '#4ade80';
}

function hideResult(resultEl) {
  if (resultEl) resultEl.style.display = 'none';
}

/* ================ 2D 预览渲染 ================ */

/**
 * 渲染俯视图：显示外墙轮廓 + 各楼层房间布局
 */
function renderTopView(programme, canvasId) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || !programme) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, h);

  const boundary = programme.boundary || {};
  const bw = boundary.width || 12;
  const bd = boundary.depth || 10;
  const rooms = programme.rooms || [];

  const pad = 12;
  const scale = Math.min((w - pad * 2) / bw, (h - pad * 2) / bd);
  const ox = (w - bw * scale) / 2;
  const oz = (h - bd * scale) / 2;

  // 外墙轮廓
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(ox, oz, bw * scale, bd * scale);
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1;
  ctx.strokeRect(ox, oz, bw * scale, bd * scale);

  // 房间颜色（按楼层区分）
  const floorColors = ['#334155', '#1e3a5f', '#1a4a3a'];
  const publicColor = '#2d4a6f';
  const privateColors = ['#4a3a2d', '#3d2d4a', '#2d4a3d'];

  // 只显示一层（floorLevel=0）的房间作为俯视图主层
  const floor0Rooms = rooms.filter(r => (r.floorLevel || 0) === 0);
  for (const room of floor0Rooms) {
    const rx = ox + (room.x || 0) * scale;
    const rz = oz + (room.z || 0) * scale;
    const rw = (room.width || room.dx || 1) * scale;
    const rd = (room.depth || room.dz || 1) * scale;
    ctx.fillStyle = room.isPublic ? publicColor : privateColors[0];
    ctx.globalAlpha = 0.7;
    ctx.fillRect(rx, rz, rw, rd);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = room.isPublic ? '#4a9eff' : '#f59e0b';
    ctx.lineWidth = 1;
    ctx.strokeRect(rx, rz, rw, rd);

    // 房间类型标签
    if (rw > 20 && rd > 12) {
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '9px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(room.type || '', rx + rw / 2, rz + rd / 2 + 3);
    }
  }

  // 楼梯位置标记
  const stairs = programme.stairs || [];
  for (const st of stairs) {
    const sx = ox + (st.x || 0) * scale;
    const sz = oz + (st.z || 0) * scale;
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(sx, sz, Math.max(scale, 4), Math.max(scale, 4));
  }

  // 图例
  ctx.font = '9px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#4a9eff';
  ctx.fillRect(ox, h - 14, 8, 8);
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('公共空间(一层)', ox + 12, h - 7);
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(ox + 90, h - 14, 8, 8);
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('小房间(可叠加)', ox + 102, h - 7);
}

/**
 * 渲染侧视图：显示楼层叠加结构（公共一层 + 小房间多层）
 */
function renderSideView(programme, canvasId) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || !programme) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, h);

  const boundary = programme.boundary || {};
  const bw = boundary.width || 12;
  const bh = boundary.height || 6;
  const rooms = programme.rooms || [];

  const pad = 12;
  const scale = Math.min((w - pad * 2) / bw, (h - pad * 2) / bh);
  const ox = (w - bw * scale) / 2;
  const oy = h - pad - bh * scale; // Y轴向上

  // 建筑外轮廓
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(ox, oy, bw * scale, bh * scale);
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1;
  ctx.strokeRect(ox, oy, bw * scale, bh * scale);

  // 楼层分隔线
  ctx.strokeStyle = '#334155';
  ctx.setLineDash([3, 3]);
  for (let fy = 3; fy < bh; fy += 3) {
    const ly = oy + (bh - fy) * scale;
    ctx.beginPath();
    ctx.moveTo(ox, ly);
    ctx.lineTo(ox + bw * scale, ly);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // 绘制房间（侧视X-Y投影）
  for (const room of rooms) {
    const rx = ox + (room.x || 0) * scale;
    const ry = oy + (bh - (room.y || 0) - (room.height || room.dy || 3)) * scale;
    const rw = (room.width || room.dx || 1) * scale;
    const rh = (room.height || room.dy || 3) * scale;
    ctx.fillStyle = room.isPublic ? 'rgba(74,158,255,0.3)' : 'rgba(245,158,11,0.3)';
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = room.isPublic ? '#4a9eff' : '#f59e0b';
    ctx.lineWidth = 1;
    ctx.strokeRect(rx, ry, rw, rh);
  }

  // 楼梯
  const stairs = programme.stairs || [];
  for (const st of stairs) {
    const sx = ox + (st.x || 0) * scale;
    const sy = oy + (bh - (st.y || 0) - (st.height || 3)) * scale;
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(sx, sy, Math.max(scale * 2, 6), (st.height || 3) * scale);
  }

  // 楼层标签
  ctx.font = '9px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  const maxFloor = Math.ceil(bh / 3);
  for (let f = 0; f < maxFloor; f++) {
    const ly = oy + (bh - f * 3 - 1.5) * scale;
    ctx.fillText(`${f + 1}F`, ox + 2, ly + 3);
  }
}

/* ================ 校验报告渲染 ================ */

function renderValidationReport(report, reportEl) {
  if (!reportEl) return;
  if (!report) {
    reportEl.innerHTML = '<span style="color:#64748b;">无校验报告</span>';
    return;
  }

  const issues = report.issues || [];
  const warnings = report.warnings || [];
  const connectivity = report.connectivity || {};
  const airRatio = report.air_ratio != null ? report.air_ratio.toFixed(2) : 'N/A';
  const rounds = report.rounds_used || 0;

  let html = '';

  // 连通性
  const allReachable = connectivity.all_rooms_reachable === true;
  html += `<div style="margin-bottom:6px;">
    <span style="color:${allReachable ? '#4ade80' : '#f87171'};">
      ${allReachable ? '✅' : '❌'} 房间连通性：${allReachable ? '全部可达' : '存在不可达房间'}
    </span>
  </div>`;

  if (connectivity.unreachable_rooms && connectivity.unreachable_rooms.length > 0) {
    html += `<div style="color:#f87171;font-size:10px;margin-left:12px;">不可达: ${connectivity.unreachable_rooms.join(', ')}</div>`;
  }

  // 空气比例
  html += `<div style="margin-bottom:6px;">
    <span style="color:#94a3b8;">💨 空气比例：${airRatio}</span>
  </div>`;

  // 修复轮次
  html += `<div style="margin-bottom:6px;">
    <span style="color:#94a3b8;">🔧 自动修复轮次：${rounds}</span>
  </div>`;

  // 问题列表
  if (issues.length > 0) {
    html += `<div style="margin-top:8px;color:#f87171;font-weight:bold;">问题 (${issues.length})</div>`;
    for (const issue of issues.slice(0, 5)) {
      html += `<div style="color:#fca5a5;font-size:10px;margin-left:8px;">• ${typeof issue === 'string' ? issue : JSON.stringify(issue)}</div>`;
    }
    if (issues.length > 5) {
      html += `<div style="color:#fca5a5;font-size:10px;margin-left:8px;">... 还有 ${issues.length - 5} 个问题</div>`;
    }
  }

  // 警告列表
  if (warnings.length > 0) {
    html += `<div style="margin-top:6px;color:#fbbf24;font-weight:bold;">警告 (${warnings.length})</div>`;
    for (const warn of warnings.slice(0, 3)) {
      html += `<div style="color:#fcd34d;font-size:10px;margin-left:8px;">• ${typeof warn === 'string' ? warn : JSON.stringify(warn)}</div>`;
    }
  }

  if (issues.length === 0 && warnings.length === 0) {
    html += `<div style="color:#4ade80;margin-top:6px;">✅ 无问题，建筑结构完整</div>`;
  }

  reportEl.innerHTML = html;
}

/* ================ 统计信息渲染 ================ */

function renderStats(data, statsEl) {
  if (!statsEl) return;
  const rooms = data.rooms || [];
  const publicRooms = rooms.filter(r => r.isPublic);
  const privateRooms = rooms.filter(r => !r.isPublic);
  const maxFloor = privateRooms.length > 0
    ? Math.max(...privateRooms.map(r => (r.floorLevel || 0) + 1))
    : 1;
  const furnishStats = data.furnishStats || {};

  statsEl.innerHTML = `
    <div style="display:flex;gap:12px;flex-wrap:wrap;">
      <span>📦 方块: <strong>${data.blockCount || 0}</strong></span>
      <span>🏠 公共空间: <strong style="color:#4a9eff;">${publicRooms.length}</strong> (一层)</span>
      <span>🚪 小房间: <strong style="color:#f59e0b;">${privateRooms.length}</strong> (最多${maxFloor}层)</span>
      <span>🪜 楼梯: <strong>${(data.programme?.stairs || []).length}</strong></span>
      ${furnishStats.furnitureBlockCount ? `<span>🛋️ 家具: <strong>${furnishStats.placedFurnitureCount || 0}件</strong></span>` : ''}
    </div>
  `;
}

/* ================ 主流程：生成 ================ */

async function doGenerate(descEl, typeEl, maxFloorsEl, genBtn, progSection, statsEl, reportSection, reportEl, resultEl) {
  hideResult(resultEl);
  const desc = descEl ? descEl.value.trim() : '';
  const buildingType = typeEl ? typeEl.value : 'house';
  const maxFloors = maxFloorsEl ? parseInt(maxFloorsEl.value, 10) || 2 : 2;

  if (!desc) {
    showResult(resultEl, '请先输入建筑描述', true);
    return;
  }

  genBtn.disabled = true;
  genBtn.textContent = '⏳ 生成中...';
  if (progSection) progSection.style.display = 'none';
  if (reportSection) reportSection.style.display = 'none';

  try {
    const resp = await fetch('/api/interior-build', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: desc,
        buildingType,
        maxFloors,
        furnish: true,
      }),
    });

    if (!resp.ok) {
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${resp.status}`);
    }

    const data = await resp.json();
    if (!data.ok) {
      throw new Error(data.error || '生成失败');
    }

    // 保存状态
    _currentBlocks = data.blocks || [];
    _currentProgramme = data.programme || {};
    _currentReport = data.validation || null;
    _currentRooms = data.rooms || [];

    // 渲染预览
    renderTopView(data.programme, 'smartBuildTopView');
    renderSideView(data.programme, 'smartBuildSideView');

    // 渲染统计
    renderStats(data, statsEl);

    // 渲染校验报告
    renderValidationReport(data.validation, reportEl);

    // 显示区域
    if (progSection) progSection.style.display = 'block';
    if (reportSection) reportSection.style.display = 'block';

    showResult(resultEl, `✅ 生成完成：${data.blockCount} 个方块，${_currentRooms.length} 个房间`, false);
  } catch (e) {
    showResult(resultEl, '❌ 生成失败: ' + e.message, true);
    console.error('[InteriorUI] generate failed:', e);
  } finally {
    genBtn.disabled = false;
    genBtn.textContent = '✨ 生成方案';
  }
}

/* ================ 导入影棚 ================ */

function doImportToStudio(importBtn, resultEl) {
  hideResult(resultEl);
  if (!_currentBlocks || _currentBlocks.length === 0) {
    showResult(resultEl, '请先生成建筑方案', true);
    return;
  }

  const world = getStudioWorld();
  if (!world) {
    showResult(resultEl, '❌ 无法获取世界对象', true);
    return;
  }

  importBtn.disabled = true;
  importBtn.textContent = '⏳ 导入中...';

  try {
    let originX = 0;
    const originY = STUDIO_GROUND_Y;
    let originZ = 0;
    const engine = getStudioEngine();

    // 自建建筑：先清空旧场景并按建筑占地重置 9 倍动态地皮
    const prep = prepareDynamicGround(_currentBlocks, world, engine, originX, originZ);
    if (prep.shiftedOriginX != null) originX = prep.shiftedOriginX;
    if (prep.shiftedOriginZ != null) originZ = prep.shiftedOriginZ;

    // 写入方块
    const result = writeBlocksToWorld(_currentBlocks, world, originX, originY, originZ);

    // 地皮已由 prepareDynamicGround 重置/铺好；fallback 时再补地皮
    const groundResult = prep.reset ? { extended: prep.extended } : expandGround(_currentBlocks, world, originX, originZ);

    // 重建交回各批量写入步骤完成（writeBlocksToWorld 均按受影响区块重建）

    if (engine && typeof engine.frameImportedArea === 'function') {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const b of _currentBlocks) {
        minX = Math.min(minX, originX + b.x);
        maxX = Math.max(maxX, originX + b.x);
        minZ = Math.min(minZ, originZ + b.z);
        maxZ = Math.max(maxZ, originZ + b.z);
      }
      if (Number.isFinite(minX)) {
        engine.frameImportedArea(minX, minZ, maxX - minX + 1, maxZ - minZ + 1);
      }
    }

    const msg = `✅ 已导入影棚！放置 ${result.placed} 方块，跳过 ${result.skipped}，动态地皮 ${prep.width || '?'}×${prep.length || '?'}（已清空旧场景）`;
    showResult(resultEl, msg, false);
    // ★第209轮 P0：导入后自动保存
    if (window.__engine && window.__engine.studioEngine && window.__engine.studioEngine.scheduleAutoSave) {
      window.__engine.studioEngine.scheduleAutoSave();
    }
  } catch (e) {
    showResult(resultEl, '❌ 导入失败: ' + e.message, true);
    console.error('[InteriorUI] import failed:', e);
  } finally {
    importBtn.disabled = false;
    importBtn.textContent = '📥 导入影棚';
  }
}

/** 清除建筑范围内默认地形（与building-pipeline.js中实现一致） */
function clearAreaAboveGround(world, blocks, originX, originZ) {
  if (!blocks || blocks.length === 0) return;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const b of blocks) {
    const wx = originX + b.x;
    const wz = originZ + b.z;
    minX = Math.min(minX, wx);
    maxX = Math.max(maxX, wx);
    minZ = Math.min(minZ, wz);
    maxZ = Math.max(maxZ, wz);
  }
  const clearMinY = STUDIO_GROUND_Y + 1;
  const clearMaxY = STUDIO_GROUND_Y + 20;
  clearRegionBatch(world, {
    minX, maxX, minZ, maxZ,
    minY: clearMinY, maxY: clearMaxY,
  }, { skipWater: false });
}


/* ================ 初始化 ================ */

function initInteriorUI() {
  const panel = document.getElementById('grammarAIPanel');
  if (!panel) {
    console.warn('[InteriorUI] 室内模式面板未找到，跳过初始化');
    return;
  }

  const descEl = document.getElementById('smartBuildDesc');
  const typeEl = document.getElementById('smartBuildType');
  const maxFloorsEl = document.getElementById('interiorMaxFloors');
  let genBtn = document.getElementById('smartBuildGenBtn');
  const progSection = document.getElementById('smartBuildProgrammeSection');
  const statsEl = document.getElementById('smartBuildStats');
  const reportSection = document.getElementById('smartBuildReportSection');
  const reportEl = document.getElementById('smartBuildReport');
  let importBtn = document.getElementById('smartBuildImportBtn');
  const resultEl = document.getElementById('smartBuildResult');
  let regenBtn = document.getElementById('smartBuildRegenBtn');

  if (!genBtn) {
    console.warn('[InteriorUI] 生成按钮未找到，跳过初始化');
    return;
  }

  // 【P3修复·全局开关（纯追加）】模块执行时机早于 building-pipeline.js 的
  // setTimeout(initSmartBuildUI, 100ms)，在此抢先置位开关。
  // building-pipeline.js 的 initSmartBuildUI 入口检测到 true 会直接 return，
  // 不再给 #smartBuildGenBtn 绑定调用 /api/generate-programme 的旧监听器，
  // 从根上消除 setTimeout(100ms) vs setTimeout(200ms) 的时序脆弱性。
  window.__smartBuildUIInitialized = true;

  // 【双重保险】延迟替换按钮：cloneNode(true) 会移除按钮上所有旧事件监听，
  // 再绑定本模块调用 /api/interior-build 的处理器。
  // 正常路径下旧监听器已被上方全局开关阻止绑定；此处保留 200ms 替换作为
  // 防御性兜底（应对未来调用路径/时序变化），并非依赖时序取胜。
  setTimeout(() => {
    function replaceButton(oldBtn) {
      if (!oldBtn) return null;
      const newBtn = oldBtn.cloneNode(true);
      oldBtn.parentNode.replaceChild(newBtn, oldBtn);
      return newBtn;
    }
    // 重新获取按钮（可能已被替换过）
    const currentGenBtn = document.getElementById('smartBuildGenBtn');
    const currentRegenBtn = document.getElementById('smartBuildRegenBtn');
    const currentImportBtn = document.getElementById('smartBuildImportBtn');

    const newGenBtn = replaceButton(currentGenBtn);
    const newRegenBtn = replaceButton(currentRegenBtn);
    const newImportBtn = replaceButton(currentImportBtn);

    // 绑定新事件监听器
    if (newGenBtn) {
      newGenBtn.addEventListener('click', () => {
        doGenerate(descEl, typeEl, maxFloorsEl, newGenBtn, progSection, statsEl, reportSection, reportEl, resultEl);
      });
    }
    if (newRegenBtn) {
      newRegenBtn.addEventListener('click', () => {
        doGenerate(descEl, typeEl, maxFloorsEl, newGenBtn, progSection, statsEl, reportSection, reportEl, resultEl);
      });
    }
    if (newImportBtn) {
      newImportBtn.addEventListener('click', () => {
        doImportToStudio(newImportBtn, resultEl);
      });
    }

    // 隐藏旧的"构造建筑"按钮（新API一站式生成，不需要两步）
    const constructBtn = document.getElementById('smartBuildConstructBtn');
    if (constructBtn) constructBtn.style.display = 'none';

    // 隐藏屋顶选择（室内模式不强化外部结构）
    const roofEl = document.getElementById('smartBuildRoof');
    if (roofEl && roofEl.parentElement) roofEl.parentElement.style.display = 'none';

    console.log('[InteriorUI] 室内模式UI已初始化（按钮已替换，旧监听器已清除）');
  }, 200);
}

// 页面加载完成后初始化
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initInteriorUI);
} else {
  initInteriorUI();
}
