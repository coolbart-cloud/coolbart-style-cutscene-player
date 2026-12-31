// @deprecated 过期：被 building-sequencer.js 顺序构建管线替代，仅作参考，将于未来版本移除
/**
 * building-pipeline.js — 智能建造流程编排与UI控制器
 *
 * 串联：描述 → 生成方案 → 校验方案 → 构造方块 → 校验修正 → 导入影棚
 *
 * 导出：
 *   - smartBuild(intent, options)   完整流程编排（async）
 *   - writeBlocksToWorld(blocks, world, originX, originY, originZ)  写入世界
 *   - initSmartBuildUI()            初始化UI事件绑定（DOMContentLoaded自动调用）
 */

import { BlockType, CHUNK_HEIGHT } from './voxel.js?v=202612302610';
import { prepareDynamicGround, expandGround as expandGroundUnified } from './ground-expander.js?v=202612302610';
import { applyWorldBatch, clearRegionBatch } from './world-batch.js?v=202612302610';

/* ============================================================
   常量
   ============================================================ */

const STUDIO_GROUND_Y = 14;
const CHUNK_SIZE = 16;
const GROUND_EXPAND_FACTOR = 3; // 每边3倍 → 总面积9倍

/* ============================================================
   内部工具：获取 world / studioEngine
   ============================================================ */

/**
 * 获取 studio 实例的 world 对象
 * main.js 中设置 window.__engine = this（StudioStandalone 实例）
 */
function getStudioWorld() {
  if (window.__engine && window.__engine.world) {
    return window.__engine.world;
  }
  return null;
}

/**
 * 获取 studioEngine 实例（用于访问 _currentGroundBounds 等状态）
 */
function getStudioEngine() {
  if (window.__engine && window.__engine.studioEngine) {
    return window.__engine.studioEngine;
  }
  return null;
}

/* ============================================================
   writeBlocksToWorld — 将原始方块列表写入世界
   ============================================================ */

/**
 * 将 {x,y,z,type} 原始方块列表写入世界
 * @param {Array<{x:number,y:number,z:number,type:number}>} blocks - 局部坐标方块列表
 * @param {object} world - World 实例
 * @param {number} originX - 世界X原点
 * @param {number} originY - 世界Y原点（地面高度，通常14）
 * @param {number} originZ - 世界Z原点
 * @returns {{placed:number, skipped:number}}
 */
export function writeBlocksToWorld(blocks, world, originX = 0, originY = STUDIO_GROUND_Y, originZ = 0) {
  if (!world) {
    console.error('[SmartBuild] world not available');
    return { placed: 0, skipped: 0 };
  }

  // 计算世界坐标的方块列表（用于确保区块存在）
  const worldBlocks = [];
  const placeOps = [];
  let skipped = 0;
  for (const b of blocks) {
    const wb = {
      x: originX + b.x,
      y: originY + b.y,
      z: originZ + b.z,
      type: b.type,
      blockType: b.type,
    };
    worldBlocks.push(wb);
    // 跳过超出高度范围或空气方块（保留原统计口径）
    if (wb.y < 0 || wb.y >= CHUNK_HEIGHT || wb.type === BlockType.AIR) {
      skipped++;
      continue;
    }
    placeOps.push(wb);
  }

  // 【关键】先确保所有方块所在区块存在，否则 setBlock 不会真正写入
  if (typeof world._ensureChunksForBlocks === 'function') {
    world._ensureChunksForBlocks(worldBlocks);
  } else {
    const needed = new Set();
    for (const b of worldBlocks) {
      const key = Math.floor(b.x / CHUNK_SIZE) + ',' + Math.floor(b.z / CHUNK_SIZE);
      if (!needed.has(key)) {
        needed.add(key);
        if (typeof world.ensureChunkAt === 'function') {
          world.ensureChunkAt(b.x, b.z);
        }
      }
    }
  }

  // 批量写入：一次 rebuild 受影响区块（Studio 适配器同时批量同步 v4）
  applyWorldBatch(world, placeOps);

  return { placed: placeOps.length, skipped };
}

/* ============================================================
   expandGround — 9倍地基扩展
   ============================================================ */

/**
 * 计算建筑边界（从世界坐标方块列表）
 */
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

/**
 * 9倍地基扩展（已统一到 ground-expander.js，此处仅做签名适配）
 * @param {Array} blocks - 局部坐标方块列表
 * @param {object} world - World 实例
 * @param {number} originX
 * @param {number} originZ
 * @returns {{extended:number, groundBounds:object|null}}
 */
function expandGround(blocks, world, originX = 0, originZ = 0) {
  const engine = getStudioEngine();
  return expandGroundUnified(blocks, world, engine, originX, originZ);
}

/* ============================================================
   clearAreaAboveGround — 清除建筑范围内默认地形
   ============================================================ */

/**
 * 导入前清除建筑区域上方的默认地形（防止地形穿透建筑）
 */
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
   smartBuild — 完整流程编排
   ============================================================ */

/**
 * 智能建造完整流程：生成方案 → 校验 → 构造方块 → 校验修正
 * @param {object} intent - {description, type, floors, ...}
 * @param {object} options - {validate:boolean}
 * @returns {Promise<{stage:string, programme:object, blocks:Array, report:object, errors:Array}>}
 */
export async function smartBuild(intent, options = {}) {
  const errors = [];
  let programme = null;
  let blocks = null;
  let report = null;

  // 步骤1：生成方案
  try {
    const progResp = await fetch('/api/generate-programme', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(intent),
    });
    if (!progResp.ok) {
      const errData = await progResp.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${progResp.status}`);
    }
    const progData = await progResp.json();
    programme = progData.programme;
    if (!programme) throw new Error('服务端未返回 programme');
  } catch (e) {
    errors.push({ stage: 'generate-programme', message: e.message });
    return { stage: 'error', programme, blocks, report, errors };
  }

  // 步骤2：构造方块（含校验修正）
  const doValidate = options.validate !== false;
  try {
    const constructResp = await fetch('/api/construct-building', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ programme, validate: doValidate }),
    });
    if (!constructResp.ok) {
      const errData = await constructResp.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${constructResp.status}`);
    }
    const constructData = await constructResp.json();
    blocks = constructData.blocks || [];
    report = constructData.report || null;
  } catch (e) {
    errors.push({ stage: 'construct-building', message: e.message });
    return { stage: 'error', programme, blocks, report, errors };
  }

  return { stage: 'complete', programme, blocks, report, errors };
}

/* ============================================================
   renderProgrammePreview — 2D Canvas 方案预览
   ============================================================ */

/**
 * 用2D Canvas绘制方案俯视图和侧视图
 * @param {object} programme - 建筑方案
 * @param {string} canvasTopId - 俯视图 canvas id
 * @param {string} canvasSideId - 侧视图 canvas id
 */
function renderProgrammePreview(programme, canvasTopId, canvasSideId) {
  if (!programme) return;
  const topCanvas = document.getElementById(canvasTopId);
  const sideCanvas = document.getElementById(canvasSideId);
  if (!topCanvas || !sideCanvas) return;

  const fp = programme.footprint;
  if (!fp) return;

  const bWidth = fp.x2 - fp.x1 + 1;
  const bDepth = fp.z2 - fp.z1 + 1;
  const floors = programme.floors || [];
  const roof = programme.roof || {};

  /* ---- 俯视图 ---- */
  const tctx = topCanvas.getContext('2d');
  const tw = topCanvas.width;
  const th = topCanvas.height;
  tctx.fillStyle = '#0f172a';
  tctx.fillRect(0, 0, tw, th);

  // 计算缩放比例，使建筑适配画布
  const pad = 10;
  const scale = Math.min((tw - pad * 2) / bWidth, (th - pad * 2) / bDepth);
  const offsetX = (tw - bWidth * scale) / 2;
  const offsetZ = (th - bDepth * scale) / 2;

  // 绘制外墙轮廓（深色填充）
  tctx.fillStyle = '#1e293b';
  tctx.fillRect(offsetX, offsetZ, bWidth * scale, bDepth * scale);

  // 绘制房间（不同颜色）
  const roomColors = ['#1e3a5f', '#1a3a2a', '#3a2a1a', '#2a1a3a', '#3a3a1a'];
  const firstFloor = floors[0];
  if (firstFloor && firstFloor.rooms) {
    firstFloor.rooms.forEach((room, idx) => {
      const rx = offsetX + room.x * scale;
      const rz = offsetZ + room.z * scale;
      const rw = room.w * scale;
      const rd = room.d * scale;
      tctx.fillStyle = roomColors[idx % roomColors.length];
      tctx.fillRect(rx, rz, rw, rd);
      // 房间标签
      tctx.fillStyle = '#94a3b8';
      tctx.font = '8px sans-serif';
      tctx.fillText(room.name || 'room', rx + 2, rz + 10);
    });
  }

  // 绘制内墙
  tctx.strokeStyle = '#475569';
  tctx.lineWidth = 1;
  if (firstFloor && firstFloor.interior_walls) {
    for (const iw of firstFloor.interior_walls) {
      tctx.beginPath();
      tctx.moveTo(offsetX + iw.x1 * scale, offsetZ + iw.z1 * scale);
      tctx.lineTo(offsetX + iw.x2 * scale, offsetZ + iw.z2 * scale);
      tctx.stroke();
    }
  }

  // 绘制外墙线
  tctx.strokeStyle = '#64748b';
  tctx.lineWidth = 2;
  tctx.strokeRect(offsetX, offsetZ, bWidth * scale, bDepth * scale);

  // 绘制门（绿色）和窗（蓝色）
  if (firstFloor && firstFloor.openings) {
    for (const o of firstFloor.openings) {
      const ox = offsetX + o.x * scale;
      const oz = offsetZ + o.z * scale;
      if (o.type === 'door') {
        tctx.fillStyle = '#4ade80';
        tctx.fillRect(ox - 1, oz - 1, scale + 2, scale + 2);
      } else {
        tctx.fillStyle = '#60a5fa';
        tctx.fillRect(ox, oz, o.w * scale, scale);
      }
    }
  }

  /* ---- 侧视图 ---- */
  const sctx = sideCanvas.getContext('2d');
  const sw = sideCanvas.width;
  const sh = sideCanvas.height;
  sctx.fillStyle = '#0f172a';
  sctx.fillRect(0, 0, sw, sh);

  // 计算建筑总高度
  let totalHeight = 0;
  for (const floor of floors) {
    totalHeight = Math.max(totalHeight, floor.y_base + floor.height);
  }
  if (roof.height) totalHeight += roof.height + 1;
  totalHeight += 1; // 地基

  const sideScale = Math.min((sw - pad * 2) / bWidth, (sh - pad * 2) / totalHeight);
  const sOffsetX = (sw - bWidth * sideScale) / 2;
  const sOffsetY = sh - pad - (totalHeight * sideScale);

  // 绘制地基（泥土色）
  sctx.fillStyle = '#866043';
  sctx.fillRect(sOffsetX, sOffsetY, bWidth * sideScale, sideScale);

  // 绘制各层
  for (const floor of floors) {
    const fy = sOffsetY + (floor.y_base + 1) * sideScale;
    const fh = floor.height * sideScale;

    // 楼板
    sctx.fillStyle = '#8b6f3f';
    sctx.fillRect(sOffsetX, fy, bWidth * sideScale, sideScale);

    // 墙体（半透明填充）
    sctx.fillStyle = 'rgba(139, 111, 63, 0.3)';
    sctx.fillRect(sOffsetX, fy, bWidth * sideScale, fh);

    // 楼层分隔线
    sctx.strokeStyle = '#475569';
    sctx.lineWidth = 1;
    sctx.beginPath();
    sctx.moveTo(sOffsetX, fy + fh);
    sctx.lineTo(sOffsetX + bWidth * sideScale, fy + fh);
    sctx.stroke();
  }

  // 绘制屋顶轮廓
  const lastFloor = floors[floors.length - 1];
  if (lastFloor) {
    const roofY = sOffsetY + (lastFloor.y_base + lastFloor.height + 1) * sideScale;
    const roofH = (roof.height || 3) * sideScale;
    const roofType = roof.type || 'gabled';

    sctx.fillStyle = '#8b3a3a';
    sctx.beginPath();
    if (roofType === 'gabled') {
      // 双坡屋顶：三角形
      sctx.moveTo(sOffsetX, roofY);
      sctx.lineTo(sOffsetX + bWidth * sideScale / 2, roofY - roofH);
      sctx.lineTo(sOffsetX + bWidth * sideScale, roofY);
      sctx.closePath();
    } else if (roofType === 'pyramid') {
      // 尖顶屋顶
      sctx.moveTo(sOffsetX, roofY);
      sctx.lineTo(sOffsetX + bWidth * sideScale / 2, roofY - roofH * 1.5);
      sctx.lineTo(sOffsetX + bWidth * sideScale, roofY);
      sctx.closePath();
    } else {
      // 平顶
      sctx.rect(sOffsetX, roofY, bWidth * sideScale, roofH * 0.3);
    }
    sctx.fill();
  }

  // 外墙线
  sctx.strokeStyle = '#64748b';
  sctx.lineWidth = 2;
  sctx.strokeRect(sOffsetX, sOffsetY, bWidth * sideScale, totalHeight * sideScale);
}

/* ============================================================
   renderValidationReport — 渲染校验报告
   ============================================================ */

/**
 * 渲染校验报告到指定容器
 * @param {object} report - 校验报告 {issues, warnings, air_ratio, connectivity, rounds_used}
 * @param {string} containerId - 容器元素 id
 */
function renderValidationReport(report, containerId) {
  const container = document.getElementById(containerId);
  if (!container) return;
  if (!report) {
    container.innerHTML = '<span class="smart-build-loading">无校验报告</span>';
    return;
  }

  let html = '';

  // 空气比
  const airRatio = report.air_ratio;
  if (airRatio !== undefined && airRatio !== null) {
    const pct = (airRatio * 100).toFixed(1);
    const ratioClass = airRatio > 0.5 ? 'smart-build-issue-ok' : (airRatio > 0.3 ? 'smart-build-issue-warning' : 'smart-build-issue-error');
    html += `<div><span style="color:#cbd5e1;">空气比：</span><span class="${ratioClass}">${pct}%</span>`;
    if (airRatio < 0.3) html += ' <span style="color:#f87171;">⚠️ 过低（建筑过实）</span>';
    html += '</div>';
  }

  // 连通性
  const conn = report.connectivity;
  if (conn) {
    const reachable = conn.all_rooms_reachable !== undefined ? conn.all_rooms_reachable : conn.connected;
    if (reachable) {
      html += `<div><span style="color:#cbd5e1;">连通性：</span><span class="smart-build-issue-ok">✓ 全部可达</span></div>`;
    } else {
      const unreachable = conn.unreachable_rooms || [];
      const detail = unreachable.length > 0 ? `${unreachable.length}个房间不可达: ${unreachable.join(', ')}` : (conn.message || conn.issue || '不连通');
      html += `<div><span style="color:#cbd5e1;">连通性：</span><span class="smart-build-issue-error">✗ ${detail}</span></div>`;
    }
  }

  // 修正轮次
  if (report.rounds_used !== undefined) {
    html += `<div><span style="color:#cbd5e1;">修正轮次：</span>${report.rounds_used}</div>`;
  }

  // 错误问题
  const issues = report.issues || report.unresolved || [];
  if (issues.length > 0) {
    html += `<div style="margin-top:6px;"><span style="color:#f87171;font-weight:bold;">❌ 问题（${issues.length}）：</span></div>`;
    for (const issue of issues.slice(0, 5)) {
      html += `<div style="padding-left:12px;color:#f87171;">• ${issue.message || issue.check}</div>`;
    }
    if (issues.length > 5) {
      html += `<div style="padding-left:12px;color:#f87171;">… 还有 ${issues.length - 5} 个</div>`;
    }
  } else {
    html += `<div style="margin-top:6px;"><span class="smart-build-issue-ok">✓ 无结构问题</span></div>`;
  }

  // 警告
  const warnings = report.warnings || [];
  if (warnings.length > 0) {
    html += `<div style="margin-top:4px;"><span style="color:#fbbf24;font-weight:bold;">⚠️ 警告（${warnings.length}）：</span></div>`;
    for (const w of warnings.slice(0, 3)) {
      html += `<div style="padding-left:12px;color:#fbbf24;">• ${w.message || w.check}</div>`;
    }
  }

  container.innerHTML = html;
}

/* ============================================================
   initSmartBuildUI — 初始化UI事件绑定
   ============================================================ */

// 模块级状态
let _currentProgramme = null;
let _currentBlocks = null;
let _currentReport = null;

function initSmartBuildUI() {
  // 【P3修复·全局开关守卫（纯追加，不改动下方任何原有逻辑）】
  // interior-ui.js 在初始化时会设置 window.__smartBuildUIInitialized = true，
  // 声明由室内模式接管 #smartBuildGenBtn 等按钮事件（调用 /api/interior-build）。
  // 本函数为旧版两步流程（生成方案→构造建筑，调用 /api/generate-programme），
  // 一旦开关为 true 直接 return，避免与 interior-ui.js 的 setTimeout(200ms)
  // 按钮重绑产生脆弱的时序竞争（主线程抖动时旧监听器会错绑到新按钮上）。
  if (window.__smartBuildUIInitialized) { return; }

  // 获取元素
  const tabSmart = document.getElementById('tabSmartBuild');
  const tabFile = document.getElementById('tabFileImport');
  const tabAi = document.getElementById('tabAiBuild');
  const smartTab = document.getElementById('blueprintSmartTab');
  const fileTab = document.getElementById('blueprintFileTab');
  const aiTab = document.getElementById('blueprintAiTab');

  if (!tabSmart || !smartTab) {
    console.warn('[SmartBuild] 智能建造UI元素未找到，跳过初始化');
    return;
  }

  /* ---- 标签切换 ---- */
  function switchSmartTab(which) {
    // 三个标签统一切换
    const isSmart = which === 'smart';
    const isFile = which === 'file';
    const isAi = which === 'ai';

    // 文件标签样式
    tabFile.style.background = isFile ? '#1e3a5f' : 'transparent';
    tabFile.style.color = isFile ? '#fff' : '#94a3b8';
    tabFile.style.borderBottomColor = isFile ? '#4a9eff' : 'transparent';

    // AI标签样式
    tabAi.style.background = isAi ? '#1e3a5f' : 'transparent';
    tabAi.style.color = isAi ? '#fff' : '#94a3b8';
    tabAi.style.borderBottomColor = isAi ? '#4a9eff' : 'transparent';

    // 智能建造标签样式
    tabSmart.style.background = isSmart ? '#1e3a5f' : 'transparent';
    tabSmart.style.color = isSmart ? '#fff' : '#94a3b8';
    tabSmart.style.borderBottomColor = isSmart ? '#4a9eff' : 'transparent';

    // 内容区显示/隐藏
    if (fileTab) fileTab.style.display = isFile ? 'block' : 'none';
    if (aiTab) aiTab.style.display = isAi ? 'block' : 'none';
    smartTab.style.display = isSmart ? 'block' : 'none';
  }

  tabSmart.addEventListener('click', () => switchSmartTab('smart'));
  // 覆盖 studio.js 中原有的标签切换（在其上追加智能建造标签的隐藏逻辑）
  if (tabFile) {
    tabFile.addEventListener('click', () => switchSmartTab('file'));
  }
  if (tabAi) {
    tabAi.addEventListener('click', () => switchSmartTab('ai'));
  }

  /* ---- 获取UI元素 ---- */
  const descEl = document.getElementById('smartBuildDesc');
  const typeEl = document.getElementById('smartBuildType');
  const floorsEl = document.getElementById('smartBuildFloors');
  const genBtn = document.getElementById('smartBuildGenBtn');
  const progSection = document.getElementById('smartBuildProgrammeSection');
  const statsEl = document.getElementById('smartBuildStats');
  const reportSection = document.getElementById('smartBuildReportSection');
  const reportEl = document.getElementById('smartBuildReport');
  const constructBtn = document.getElementById('smartBuildConstructBtn');
  const importBtn = document.getElementById('smartBuildImportBtn');
  const regenBtn = document.getElementById('smartBuildRegenBtn');
  const roofEl = document.getElementById('smartBuildRoof');
  const resultEl = document.getElementById('smartBuildResult');

  /* ---- 显示结果提示 ---- */
  function showResult(msg, isError) {
    if (!resultEl) return;
    resultEl.style.display = 'block';
    resultEl.textContent = msg;
    resultEl.style.background = isError ? 'rgba(239,68,68,0.15)' : 'rgba(74,158,255,0.15)';
    resultEl.style.color = isError ? '#f87171' : '#4ade80';
  }

  function hideResult() {
    if (resultEl) resultEl.style.display = 'none';
  }

  /* ---- 步骤1：生成方案 ---- */
  async function doGenerateProgramme() {
    hideResult();
    const desc = descEl ? descEl.value.trim() : '';
    const type = typeEl ? typeEl.value : 'house';
    const floors = floorsEl ? parseInt(floorsEl.value, 10) : 2;

    if (!desc) {
      showResult('请先输入建筑描述', true);
      return;
    }

    genBtn.disabled = true;
    genBtn.textContent = '⏳ 生成中...';

    try {
      const intent = {
        description: desc,
        type: type,
        floors: floors,
      };

      const resp = await fetch('/api/generate-programme', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(intent),
      });

      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${resp.status}`);
      }

      const data = await resp.json();
      _currentProgramme = data.programme;

      if (!_currentProgramme) {
        throw new Error('未返回有效方案');
      }

      // 渲染方案预览
      renderProgrammePreview(_currentProgramme, 'smartBuildTopView', 'smartBuildSideView');

      // 显示统计信息
      if (statsEl) {
        const fp = _currentProgramme.footprint;
        const floorCount = (_currentProgramme.floors || []).length;
        const roomCount = (_currentProgramme.floors || []).reduce((sum, f) => sum + (f.rooms || []).length, 0);
        statsEl.innerHTML =
          `<span class="smart-build-stat">尺寸: ${fp.x2 - fp.x1 + 1}×${fp.z2 - fp.z1 + 1}</span>` +
          `<span class="smart-build-stat">楼层: ${floorCount}</span>` +
          `<span class="smart-build-stat">房间: ${roomCount}</span>` +
          `<span class="smart-build-stat">屋顶: ${_currentProgramme.roof?.type || 'gabled'}</span>`;
      }

      // 显示方案区域
      if (progSection) progSection.style.display = 'block';
      if (reportSection) reportSection.style.display = 'none';
      _currentBlocks = null;
      _currentReport = null;

      showResult('✅ 方案生成成功', false);
    } catch (e) {
      showResult('❌ 生成失败: ' + e.message, true);
    } finally {
      genBtn.disabled = false;
      genBtn.textContent = '✨ 生成方案';
    }
  }

  if (genBtn) genBtn.addEventListener('click', doGenerateProgramme);

  /* ---- 步骤2：构造建筑 ---- */
  async function doConstructBuilding() {
    hideResult();
    if (!_currentProgramme) {
      showResult('请先生成方案', true);
      return;
    }

    // 应用参数调整
    if (roofEl && _currentProgramme.roof) {
      _currentProgramme.roof.type = roofEl.value;
    }

    constructBtn.disabled = true;
    constructBtn.textContent = '⏳ 构造中...';

    try {
      const resp = await fetch('/api/construct-building', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ programme: _currentProgramme, validate: true }),
      });

      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${resp.status}`);
      }

      const data = await resp.json();
      _currentBlocks = data.blocks || [];
      _currentReport = data.report || null;

      // 渲染校验报告
      renderValidationReport(_currentReport, 'smartBuildReport');

      // 显示报告区域
      if (reportSection) reportSection.style.display = 'block';

      showResult(`✅ 构造完成：${_currentBlocks.length} 个方块`, false);
    } catch (e) {
      showResult('❌ 构造失败: ' + e.message, true);
    } finally {
      constructBtn.disabled = false;
      constructBtn.textContent = '🔨 构造建筑';
    }
  }

  if (constructBtn) constructBtn.addEventListener('click', doConstructBuilding);

  /* ---- 步骤3：导入影棚 ---- */
  function doImportToStudio() {
    hideResult();
    if (!_currentBlocks || _currentBlocks.length === 0) {
      showResult('请先构造建筑', true);
      return;
    }

    const world = getStudioWorld();
    if (!world) {
      showResult('❌ 无法获取世界对象', true);
      return;
    }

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

      // 重建所有区块（确保渲染更新）
      if (!prep.reset && world.chunks) {
        for (const key of world.chunks.keys()) {
          if (typeof world._rebuildChunk === 'function') {
            world._rebuildChunk(key);
          }
        }
      }

      if (engine && typeof engine.frameImportedArea === 'function') {
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const b of _currentBlocks) {
          minX = Math.min(minX, originX + b.x); maxX = Math.max(maxX, originX + b.x);
          minZ = Math.min(minZ, originZ + b.z); maxZ = Math.max(maxZ, originZ + b.z);
        }
        if (Number.isFinite(minX)) engine.frameImportedArea(minX, minZ, maxX - minX + 1, maxZ - minZ + 1);
      }

      const msg = `✅ 已导入影棚！放置 ${result.placed} 方块，跳过 ${result.skipped}，动态地皮 ${prep.width || '?'}×${prep.length || '?'}（已清空旧场景）`;
      showResult(msg, false);
    } catch (e) {
      showResult('❌ 导入失败: ' + e.message, true);
    }
  }

  if (importBtn) importBtn.addEventListener('click', doImportToStudio);

  /* ---- 参数调整：重新生成 ---- */
  if (regenBtn) {
    regenBtn.addEventListener('click', () => {
      doGenerateProgramme();
    });
  }

  console.log('[SmartBuild] UI 初始化完成');
}

/* ============================================================
   自动初始化
   ============================================================ */

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initSmartBuildUI);
} else {
  // DOM 已就绪，直接初始化（延迟一帧确保 studio.js 已绑定标签）
  setTimeout(initSmartBuildUI, 100);
}
