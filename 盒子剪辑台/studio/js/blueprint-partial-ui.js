/**
 * blueprint-partial-ui.js — WP36-3/4 大蓝图分区预览与局部导入 UI（影棚文件导入面板内）。
 * 大文件不整图展开：Worker 生成 Atlas → Canvas 地图式预览 → 拖动 200×200 影棚窗口选局部 → 只提取窗口内方块写入影棚世界。
 */
import { openBlueprint } from './blueprint/blueprint-readers.js';
import { composePartialPlacement, shouldUsePartialImport, STUDIO_MAX_BOUNDS, STUDIO_MAX_SIZE, PREVIEW_TILE_SIZE, STUDIO_PLOT_SIZE } from './blueprint-partial.js?v=202612302610';
import { BlockType, CHUNK_HEIGHT } from './voxel.js?v=202612302610';
import { applyWorldBatch } from './world-batch.js?v=202612302610';
import { computeBlueprintKey, chooseStorageTier, saveToIdb, saveToServer, listIdb, listServer, loadFromIdb, loadFromServer, deleteFromIdb, deleteFromServer, mergeStoredLibraries } from './blueprint/blueprint-store.js?v=202612301910';

const STUDIO_GROUND_Y = 14;

export function bindBlueprintPartialUI(engine) {
  const fileInput = document.getElementById('schematicFileInput');
  const host = document.getElementById('blueprintPartialHost');
  if (!fileInput || !host) return;

  let buffer = null, filename = '', atlas = null, worker = null;
  /** 当前影棚窗口（源坐标，闭区间 x0..x0+width-1 / z0..z0+length-1），尺寸固定为 min(200, 源尺寸)。 */
  let selWindow = null;
  let dragging = false, dragOffsetX = 0, dragOffsetZ = 0;
  let mapStaticCanvas = null, mapStaticKey = '';
  let autoOriginX = true, autoOriginZ = true, autoOriginY = true;
  let busy = false;
  let currentKey = null, currentMeta = null, storeItems = [];

  host.innerHTML = `
    <div style="margin:8px 0 12px;padding:10px;background:rgba(15,23,42,0.9);border:1px solid #334155;border-radius:6px;">
      <div style="font-size:12px;color:#93c5fd;font-weight:bold;margin-bottom:6px;">🧭 分区预览与局部导入（大蓝图）</div>
      <div id="bppFileLine" style="display:none;margin-bottom:6px;padding:6px 8px;background:rgba(30,41,59,0.85);border:1px solid #334155;border-radius:4px;font-size:11px;color:#e2e8f0;line-height:1.6;word-break:break-all;"></div>
      <div id="bppStatus" style="font-size:11px;color:#94a3b8;line-height:1.6;">选择大于 64KB 的 .schematic / .schem / .litematic，先只做 2D 索引预览，不展开整张地图。每次都重置为固定 ${STUDIO_PLOT_SIZE}×${STUDIO_PLOT_SIZE} 干净地皮（清除上一轮建筑/地形）；整图上橙色窗口是单次切分窗口（最大 ${STUDIO_MAX_SIZE}×${STUDIO_MAX_SIZE}），拖动它选择要切入的区域，窗口内容放到固定地皮中央。</div>
      <canvas id="bppCanvas" width="320" height="400" style="display:none;width:100%;max-width:320px;background:#0b1220;border:1px solid #334155;border-radius:4px;cursor:grab;touch-action:none;margin-top:8px;"></canvas>
      <div id="bppLegend" style="display:none;margin-top:6px;padding:6px 8px;background:rgba(15,23,42,0.8);border:1px solid #1e293b;border-radius:4px;font-size:10.5px;color:#cbd5e1;line-height:1.7;"></div>
      <div id="bppInsetWrap" style="display:none;margin-top:8px;">
        <div id="bppInsetLabel" style="font-size:11px;color:#cbd5e1;margin-bottom:4px;line-height:1.5;"></div>
        <canvas id="bppWindowCanvas" width="240" height="240" style="display:block;width:100%;max-width:240px;background:#0b1220;border:1px solid #475569;border-radius:4px;image-rendering:pixelated;"></canvas>
      </div>
      <div id="bppInfo" style="font-size:11px;color:#cbd5e1;margin-top:6px;line-height:1.6;display:none;"></div>
      <div id="bppBtns" style="display:none;gap:6px;margin-top:8px;flex-wrap:wrap;">
        <button id="bppRecenter" type="button" style="padding:5px 8px;background:#334155;color:#e2e8f0;border:none;border-radius:4px;cursor:pointer;font-size:11px;">窗口居中</button>
        <button id="bppImport" type="button" disabled style="padding:5px 10px;background:#2563eb;color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:12px;font-weight:bold;">导入窗口内区域</button>
      </div>
      <div id="bppModeRow" style="display:none;gap:10px;align-items:center;margin-top:8px;font-size:11px;color:#cbd5e1;flex-wrap:wrap;">
      </div>
      <div id="bppStoreRow" style="display:none;gap:6px;margin-top:8px;flex-wrap:wrap;">
        <button id="bppSaveIdb" type="button" style="padding:5px 8px;background:#0f766e;color:#e2e8f0;border:none;border-radius:4px;cursor:pointer;font-size:11px;">💾 存入浏览器库</button>
        <button id="bppSaveServer" type="button" style="padding:5px 8px;background:#7c3aed;color:#e2e8f0;border:none;border-radius:4px;cursor:pointer;font-size:11px;">🖴 存入本地硬盘库</button>
      </div>
      <div id="bppStoreBox" style="margin-top:10px;padding-top:8px;border-top:1px solid #334155;">
        <div style="font-size:11px;color:#cbd5e1;font-weight:bold;margin-bottom:4px;">📚 本地蓝图库 <span id="bppStoreHint" style="font-weight:normal;color:#64748b;">（≤32MB 存浏览器库，超大存本地硬盘）</span></div>
        <div id="bppStoreList" style="font-size:11px;color:#94a3b8;line-height:1.7;">读取中…</div>
      </div>
      <div id="bppResult" style="font-size:11px;margin-top:8px;line-height:1.6;display:none;"></div>
    </div>`;

  const $ = (id) => document.getElementById(id);
  const status = $('bppStatus'), canvas = $('bppCanvas'), info = $('bppInfo'), btns = $('bppBtns'), resultEl = $('bppResult');
  const fileLine = $('bppFileLine'), legendEl = $('bppLegend'), insetWrap = $('bppInsetWrap'), insetLabel = $('bppInsetLabel'), insetCanvas = $('bppWindowCanvas');
  const importBtn = $('bppImport');

  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function formatLabel(fmt) {
    if (fmt === 'legacy-schematic') return '.schematic（legacy 数字ID）';
    if (fmt === 'sponge-schem') return '.schem（Sponge）';
    if (fmt === 'litematic') return '.litematic';
    return fmt || '未知格式';
  }

  /** 同步更新上方共享的文件信息卡，确保选文件后、点导入前始终能看到“选了什么”。 */
  function syncSharedFileInfo(name, sizeBytes, dimsText) {
    const fileInfo = $('schematicFileInfo'), fileNameEl = $('schematicFileName'), fileSizeEl = $('schematicFileSize'), fileDimsEl = $('schematicFileDims');
    if (fileInfo) fileInfo.style.display = 'block';
    if (fileNameEl) fileNameEl.textContent = '📄 ' + name;
    if (fileSizeEl) fileSizeEl.textContent = '📦 ' + (sizeBytes / 1024).toFixed(1) + ' KB';
    if (fileDimsEl) fileDimsEl.textContent = dimsText;
  }

  /** 清掉上一个文件遗留的大蓝图预览/Worker/结果；message 可说明当前走的是小文件整图路径。 */
  function resetForNewFile(message) {
    if (worker) { try { worker.terminate(); } catch (e) { /* 忽略 */ } worker = null; }
    buffer = null; filename = ''; atlas = null; selWindow = null; dragging = false;
    mapStaticCanvas = null; mapStaticKey = ''; busy = false;
    autoOriginX = true; autoOriginY = true; autoOriginZ = true;
    currentKey = null; currentMeta = null;
    canvas.style.display = 'none'; info.style.display = 'none'; btns.style.display = 'none';
    $('bppStoreRow').style.display = 'none';
    $('bppModeRow').style.display = 'none';
    fileLine.style.display = 'none'; fileLine.innerHTML = '';
    legendEl.style.display = 'none'; legendEl.innerHTML = '';
    insetWrap.style.display = 'none';
    resultEl.style.display = 'none'; resultEl.innerHTML = '';
    importBtn.disabled = true;
    status.style.color = '#94a3b8';
    status.textContent = message || `选择大于 64KB 的 .schematic / .schem / .litematic，先做 2D 索引预览；选中文件后会立即显示文件名、尺寸、顶层材质与俯视图。`;
  }

  // 只有用户亲手改过的原点输入才不再跟随窗口自动居中。
  $('importOriginX')?.addEventListener('input', () => { autoOriginX = false; });
  $('importOriginY')?.addEventListener('input', () => { autoOriginY = false; });
  $('importOriginZ')?.addEventListener('input', () => { autoOriginZ = false; });

  function getLayout() {
    if (!atlas) return null;
    const pad = 4;
    const scale = Math.min((canvas.width - pad * 2) / atlas.source.width, (canvas.height - pad * 2) / atlas.source.length);
    const w = atlas.source.width * scale, l = atlas.source.length * scale;
    return { scale, ox: (canvas.width - w) / 2, oy: (canvas.height - l) / 2, w, l };
  }

  function clampSelWindow() {
    if (!atlas || !selWindow) return null;
    selWindow.width = Math.max(1, Math.min(STUDIO_MAX_SIZE, atlas.source.width, Math.round(selWindow.width)));
    selWindow.length = Math.max(1, Math.min(STUDIO_MAX_SIZE, atlas.source.length, Math.round(selWindow.length)));
    selWindow.x0 = Math.max(0, Math.min(atlas.source.width - selWindow.width, Math.round(selWindow.x0)));
    selWindow.z0 = Math.max(0, Math.min(atlas.source.length - selWindow.length, Math.round(selWindow.z0)));
    return selWindow;
  }

  function initSelWindow() {
    const ww = Math.min(STUDIO_MAX_SIZE, atlas.source.width);
    const ll = Math.min(STUDIO_MAX_SIZE, atlas.source.length);
    selWindow = {
      x0: Math.floor((atlas.source.width - ww) / 2),
      z0: Math.floor((atlas.source.length - ll) / 2),
      width: ww, length: ll,
    };
    clampSelWindow();
    applyAutoOrigin();
  }

  function applyAutoOrigin() {
    if (!atlas || !selWindow) return;
    if (autoOriginX) $('importOriginX').value = String(-Math.floor(selWindow.width / 2));
    if (autoOriginZ) $('importOriginZ').value = String(-Math.floor(selWindow.length / 2));
  }

  function buildStaticMap() {
    if (!atlas) return;
    const key = [canvas.width, canvas.height, atlas.source.width, atlas.source.height, atlas.source.length, atlas.preview.width, atlas.preview.height, atlas.indexMs].join('|');
    if (mapStaticCanvas && mapStaticKey === key) return;
    const off = document.createElement('canvas');
    off.width = canvas.width; off.height = canvas.height;
    const ctx = off.getContext('2d');
    const L = getLayout();
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, off.width, off.height);
    const pv = atlas.preview;
    const displayPixels = (pv.shadedPixels && pv.shadedPixels.length === pv.width * pv.height)
      ? pv.shadedPixels : pv.pixels;
    const cellW = (atlas.source.width * L.scale) / pv.width;
    const cellH = (atlas.source.length * L.scale) / pv.height;
    for (let py = 0; py < pv.height; py++) {
      for (let px = 0; px < pv.width; px++) {
        ctx.fillStyle = displayPixels[py * pv.width + px];
        ctx.fillRect(L.ox + px * cellW, L.oy + py * cellH, Math.ceil(cellW) + 0.5, Math.ceil(cellH) + 0.5);
      }
    }
    // 100 格参考网格（只作比例尺，不再决定选区边界）。
    ctx.strokeStyle = 'rgba(148,163,184,0.22)';
    ctx.lineWidth = 1;
    for (let c = 0; c <= atlas.cols; c++) {
      const x = L.ox + Math.min(atlas.source.width, c * atlas.tileSize) * L.scale;
      ctx.beginPath(); ctx.moveTo(x, L.oy); ctx.lineTo(x, L.oy + L.l); ctx.stroke();
    }
    for (let r = 0; r <= atlas.rows; r++) {
      const y = L.oy + Math.min(atlas.source.length, r * atlas.tileSize) * L.scale;
      ctx.beginPath(); ctx.moveTo(L.ox, y); ctx.lineTo(L.ox + L.w, y); ctx.stroke();
    }
    // 区域刻度（每 100 格的列/行起点），帮助判断窗口位于地图哪一段。
    ctx.fillStyle = 'rgba(191,219,254,0.85)';
    ctx.font = '9px sans-serif';
    ctx.textAlign = 'left';
    for (let c = 0; c < atlas.cols; c++) {
      const x = L.ox + c * atlas.tileSize * L.scale;
      if (c === 0 || x - (L.ox + (c - 1) * atlas.tileSize * L.scale) > 22) ctx.fillText(String(c * atlas.tileSize), x + 2, L.oy + 10);
    }
    ctx.textAlign = 'right';
    for (let r = 0; r < atlas.rows; r++) {
      const y = L.oy + r * atlas.tileSize * L.scale;
      if (r === 0 || y - (L.oy + (r - 1) * atlas.tileSize * L.scale) > 22) ctx.fillText(String(r * atlas.tileSize), L.ox + L.w - 2, y + 10);
    }
    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = 1;
    ctx.strokeRect(L.ox + 0.5, L.oy + 0.5, L.w, L.l);
    mapStaticCanvas = off;
    mapStaticKey = key;
  }

  function drawInset() {
    if (!atlas || !selWindow || !mapStaticCanvas) { insetWrap.style.display = 'none'; return; }
    const win = clampSelWindow();
    const L = getLayout();
    const sx = L.ox + win.x0 * L.scale, sy = L.oy + win.z0 * L.scale;
    const sw = Math.max(1, win.width * L.scale), sh = Math.max(1, win.length * L.scale);
    const pad = 4, size = insetCanvas.width - pad * 2;
    const ictx = insetCanvas.getContext('2d');
    ictx.imageSmoothingEnabled = false;
    ictx.fillStyle = '#0b1220';
    ictx.fillRect(0, 0, insetCanvas.width, insetCanvas.height);
    try {
      ictx.drawImage(mapStaticCanvas, sx, sy, sw, sh, pad, pad, size, size);
    } catch (e) { /* 忽略窗口越界裁剪异常 */ }
    ictx.strokeStyle = 'rgba(251,191,36,0.9)';
    ictx.lineWidth = 1;
    ictx.strokeRect(pad + 0.5, pad + 0.5, size - 1, size - 1);
    insetLabel.textContent = `选区内放大俯视 ${win.width}×${win.length} 格（源 X ${win.x0}–${win.x0 + win.width - 1} / Z ${win.z0}–${win.z0 + win.length - 1}）`;
    insetWrap.style.display = 'block';
  }

  function draw() {
    if (!atlas) return;
    buildStaticMap();
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(mapStaticCanvas, 0, 0);
    const win = clampSelWindow();
    if (!win) return;
    const L = getLayout();
    const sx = L.ox + win.x0 * L.scale, sy = L.oy + win.z0 * L.scale;
    const sw = win.width * L.scale, sh = win.length * L.scale;
    ctx.fillStyle = 'rgba(251,191,36,0.16)';
    ctx.fillRect(sx, sy, sw, sh);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.strokeRect(sx + 1, sy + 1, Math.max(1, sw - 2), Math.max(1, sh - 2));
    // 窗口标签
    const label = `影棚窗口 ${win.width}×${win.length}`;
    ctx.font = '11px sans-serif';
    const tw = Math.min(canvas.width - 8, ctx.measureText(label).width + 8);
    const lx = Math.max(4, Math.min(canvas.width - tw - 4, sx));
    const ly = Math.max(4, sy - 18);
    ctx.fillStyle = 'rgba(15,23,42,0.88)';
    ctx.fillRect(lx, ly, tw, 16);
    ctx.strokeStyle = 'rgba(251,191,36,0.8)';
    ctx.lineWidth = 1;
    ctx.strokeRect(lx + 0.5, ly + 0.5, tw - 1, 15);
    ctx.fillStyle = '#fde68a';
    ctx.fillText(label, lx + 4, ly + 12);
    drawInset();
  }

  function updateInfo() {
    if (!atlas || !selWindow) {
      info.style.display = 'none';
      importBtn.disabled = true;
      return;
    }
    const win = clampSelWindow();
    const src = atlas.source;
    const L = getLayout();
    const pctW = (win.width / src.width * 100).toFixed(1);
    const pctL = (win.length / src.length * 100).toFixed(1);
    const densityEst = Math.round(atlas.totals.nonAir * (win.width * win.length) / Math.max(1, src.width * src.length));
    const ox = $('importOriginX')?.value || '0', oy = $('importOriginY')?.value || String(STUDIO_GROUND_Y), oz = $('importOriginZ')?.value || '0';
    const fitLabel = (win.width >= src.width && win.length >= src.length) ? '整图≤影棚上限，窗口已覆盖全图' : `影棚窗口 ${STUDIO_MAX_SIZE}×${STUDIO_MAX_SIZE}，拖动它选择局部`;
    info.style.display = 'block';
    info.innerHTML = `<div><b>全图</b> ${src.width}×${src.height}×${src.length} 格 ｜ 预览缩放 1px≈${L.scale.toFixed(2)} 格 ｜ <b>影棚窗口</b> ${win.width}×${win.length}（占全图宽 ${pctW}% × 长 ${pctL}%）</div>` +
      `<div>窗口：X ${win.x0}–${win.x0 + win.width - 1} / Z ${win.z0}–${win.z0 + win.length - 1} ｜ 放置原点 (${ox}, ${oy}, ${oz}) ｜ 非空气粗估 ≈ ${densityEst.toLocaleString()} 方块</div>` +
      `<div style="color:#fbbf24;">${fitLabel}：按住橙色窗口拖动，或点画布任意位置让窗口移过去；窗口外只做 2D 预览，不会解压到世界。</div>`;
    importBtn.disabled = busy;
    importBtn.style.background = busy ? '#475569' : '#2563eb';
  }

  function sourceFromEvent(ev) {
    if (!atlas) return null;
    const L = getLayout();
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const px = (ev.clientX - r.left) * (canvas.width / r.width);
    const py = (ev.clientY - r.top) * (canvas.height / r.height);
    const sx = (px - L.ox) / L.scale;
    const sz = (py - L.oy) / L.scale;
    return {
      x: Math.max(0, Math.min(atlas.source.width, sx)),
      z: Math.max(0, Math.min(atlas.source.length, sz)),
    };
  }

  function moveWindowTo(x0, z0) {
    if (!selWindow) return;
    selWindow.x0 = x0; selWindow.z0 = z0;
    clampSelWindow();
    applyAutoOrigin();
  }

  canvas.addEventListener('pointerdown', (ev) => {
    if (!atlas || !selWindow || busy) return;
    const p = sourceFromEvent(ev);
    if (!p) return;
    const win = clampSelWindow();
    const inside = p.x >= win.x0 && p.x <= win.x0 + win.width && p.z >= win.z0 && p.z <= win.z0 + win.length;
    if (inside) {
      dragOffsetX = p.x - win.x0;
      dragOffsetZ = p.z - win.z0;
    } else {
      // 点画布任意位置：窗口中心移到点击处，并接着可拖。
      moveWindowTo(Math.round(p.x - win.width / 2), Math.round(p.z - win.length / 2));
      dragOffsetX = win.width / 2;
      dragOffsetZ = win.length / 2;
    }
    dragging = true;
    try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
    canvas.style.cursor = 'grabbing';
    draw(); updateInfo();
    ev.preventDefault();
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!dragging || !atlas || !selWindow) return;
    const p = sourceFromEvent(ev);
    if (!p) return;
    moveWindowTo(Math.round(p.x - dragOffsetX), Math.round(p.z - dragOffsetZ));
    draw(); updateInfo();
    ev.preventDefault();
  });
  const endDrag = (ev) => {
    if (!dragging) return;
    dragging = false;
    canvas.style.cursor = 'grab';
    try { if (ev && ev.pointerId !== undefined) canvas.releasePointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
    draw(); updateInfo();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  $('bppRecenter').addEventListener('click', () => {
    if (!atlas || !selWindow) return;
    moveWindowTo(Math.floor((atlas.source.width - selWindow.width) / 2), Math.floor((atlas.source.length - selWindow.length) / 2));
    draw(); updateInfo();
  });

  async function refreshStoreList() {
    const listEl = $('bppStoreList');
    if (!listEl) return;
    let idbList = [], serverList = [];
    try { idbList = await listIdb(); } catch (e) { /* 无 IndexedDB 时降级 */ }
    try { serverList = await listServer(); } catch (e) { /* 服务端不可达时仅显示浏览器库 */ }
    storeItems = mergeStoredLibraries(idbList, serverList);
    if (storeItems.length === 0) { listEl.innerHTML = '暂无已存蓝图'; return; }
    listEl.innerHTML = storeItems.map((it, i) => {
      const tierLabel = it.tier === 'idb' ? '浏览器库' : '本地硬盘';
      const sizeKb = (it.size / 1024).toFixed(1);
      return `<div style="display:flex;gap:4px;align-items:center;justify-content:space-between;padding:3px 0;border-bottom:1px dashed #1e293b;">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;" title="${escHtml(it.name)}">${escHtml(it.name)} · ${sizeKb}KB · ${tierLabel}</span>
        <span style="flex-shrink:0;"><button type="button" data-act="load" data-i="${i}" style="padding:2px 6px;background:#334155;color:#e2e8f0;border:none;border-radius:3px;cursor:pointer;font-size:10px;margin-right:3px;">载入</button><button type="button" data-act="del" data-i="${i}" style="padding:2px 6px;background:#7f1d1d;color:#fecaca;border:none;border-radius:3px;cursor:pointer;font-size:10px;">删除</button></span>
      </div>`;
    }).join('');
    listEl.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const it = storeItems[Number(btn.dataset.i)];
        if (!it) return;
        if (btn.dataset.act === 'del') {
          try {
            if (it.tier === 'idb') await deleteFromIdb(it.key); else await deleteFromServer(it.key);
            status.textContent = `🗑️ 已删除 ${it.name}`; status.style.color = '#94a3b8'; await refreshStoreList();
          } catch (e) { status.textContent = '❌ 删除失败：' + (e.message || e); status.style.color = '#fca5a5'; }
          return;
        }
        try {
          status.textContent = `⏳ 从${it.tier === 'idb' ? '浏览器库' : '本地硬盘'}载入 ${it.name}…`;
          status.style.color = '#fbbf24';
          if (it.tier === 'idb') {
            const rec = await loadFromIdb(it.key);
            if (!rec || !rec.bytes) throw new Error('浏览器库中找不到该蓝图');
            startIndexing(rec.bytes.slice(0), rec.name || it.name);
          } else {
            const rec = await loadFromServer(it.key);
            startIndexing(rec.buffer.slice(0), (rec.meta && rec.meta.name) || it.name);
          }
        } catch (e) { status.textContent = '❌ 载入失败：' + (e.message || e); status.style.color = '#fca5a5'; }
      });
    });
  }

  function renderLegend() {
    if (!atlas) { legendEl.style.display = 'none'; legendEl.innerHTML = ''; return; }
    const pv = atlas.preview || {};
    const items = (pv.legend || []).map((m) => {
      const pct = (m.count > 0 && m.pct < 0.1) ? '<0.1%' : m.pct + '%';
      return `<span style="display:inline-flex;align-items:center;gap:3px;white-space:nowrap;"><i style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${m.color};border:1px solid rgba(255,255,255,0.25);"></i>${escHtml(m.label)} ${pct}</span>`;
    }).join('');
    const rangeTxt = pv.heightRange > 0
      ? `顶面高差约 ${pv.heightRange} 格（已叠加高度阴影，凸起/建筑会更亮或更暗）`
      : '顶面等高（无高差，没有可用的高度阴影）';
    const note = pv.uniformTop
      ? `<div style="color:#fbbf24;margin-top:4px;line-height:1.55;">顶层几乎全是「${escHtml((pv.legend && pv.legend[0] && pv.legend[0].label) || '单一材质')}」，顶面高度也一致 → 俯视看会像一整块纯色，不是预览空白；下方放大图仍可看选区边界与少量异色块。</div>`
      : '';
    legendEl.innerHTML = `<div style="color:#94a3b8;font-weight:bold;margin-bottom:3px;">顶层材质占比（${(atlas.totals.topColumns || 0).toLocaleString()} 个非空气顶层列）：</div>` +
      `<div style="display:flex;flex-wrap:wrap;gap:4px 8px;">${items || '—'}</div>` +
      `<div style="color:#94a3b8;margin-top:4px;">${rangeTxt}</div>${note}`;
    legendEl.style.display = 'block';
  }

  function startIndexing(ab, name) {
    if (worker) { try { worker.terminate(); } catch (e) { /* 忽略 */ } worker = null; }
    buffer = ab.slice(0);
    filename = name;
    atlas = null; selWindow = null; dragging = false;
    mapStaticCanvas = null; mapStaticKey = '';
    autoOriginX = true; autoOriginY = true; autoOriginZ = true;
    currentKey = null; currentMeta = null;
    canvas.style.display = 'none'; info.style.display = 'none'; btns.style.display = 'none';
    legendEl.style.display = 'none'; legendEl.innerHTML = '';
    insetWrap.style.display = 'none';
    $('bppStoreRow').style.display = 'none';
    $('bppModeRow').style.display = 'none';
    resultEl.style.display = 'none'; importBtn.disabled = true;
    const kb = (buffer.byteLength / 1024).toFixed(1);
    const ext = (name.split('.').pop() || '').toUpperCase();
    fileLine.style.display = 'block';
    fileLine.innerHTML = `已选文件：<b>${escHtml(name)}</b> · ${kb} KB · ${escHtml(ext)} · 正在解析尺寸/材质与俯视图…`;
    syncSharedFileInfo(name, buffer.byteLength, '📐 大蓝图：正在建立 2D 分区索引，完成后显示尺寸、非空气数量、顶层材质与俯视图…');
    status.textContent = '⏳ 正在建立分区索引（2D 预览，不展开世界）…';
    status.style.color = '#fbbf24';
    const w = new Worker(new URL('./blueprint/worker/blueprint-index.worker.js?v=202612310900', import.meta.url), { type: 'module' });
    worker = w;
    w.onmessage = (ev) => {
      if (worker !== w) return;
      const m = ev.data || {};
      if (m.type === 'progress') {
        const pct = Math.floor(m.processedColumns / Math.max(1, m.totalColumns) * 100);
        status.textContent = `⏳ 正在解析 ${name}：索引中 ${pct}%（${m.tileCount} 个分区）…`;
      } else if (m.type === 'done') {
        atlas = m.atlas;
        initSelWindow();
        // 若蓝图最低非空气层不在 0，按最低层贴到影棚地面，避免整栋建筑悬空。
        if (autoOriginY) {
          const minY = Number.isFinite(atlas.totals.minY) ? atlas.totals.minY : 0;
          $('importOriginY').value = String(STUDIO_GROUND_Y - minY);
        }
        const src = atlas.source;
        const topMats = (atlas.totals.topMaterials || []).slice(0, 3).map((m) => `${m.label} ${(m.count > 0 && m.pct < 0.1) ? '<0.1%' : m.pct + '%'}`).join(' / ') || '无';
        fileLine.innerHTML = `已选文件：<b>${escHtml(name)}</b> · ${kb} KB · ${escHtml(formatLabel(src.format))} · ${src.width}×${src.height}×${src.length} 格 · 非空气 ${atlas.totals.nonAir.toLocaleString()} · 顶面 Y ${atlas.totals.topMinY}–${atlas.totals.topMaxY}`;
        syncSharedFileInfo(name, buffer.byteLength, `📐 ${src.width}×${src.height}×${src.length} 格 | 非空气 ${atlas.totals.nonAir} | 顶面 Y ${atlas.totals.topMinY}–${atlas.totals.topMaxY} | 顶层材质：${topMats}`);
        status.textContent = `✅ 索引完成：全图 ${src.width}×${src.height}×${src.length} 格，非空气 ${atlas.totals.nonAir.toLocaleString()}，耗时 ${atlas.indexMs} ms`;
        status.style.color = '#86efac';
        canvas.style.display = 'block'; btns.style.display = 'flex';
        $('bppStoreRow').style.display = 'flex';
        $('bppModeRow').style.display = 'flex';
        const tier = chooseStorageTier(buffer.byteLength);
        $('bppSaveIdb').disabled = (tier === 'server');
        $('bppSaveIdb').style.opacity = (tier === 'server') ? '0.45' : '1';
        $('bppSaveServer').textContent = tier === 'server' ? '🖴 存入本地硬盘库（推荐）' : '🖴 存入本地硬盘库';
        renderLegend(); draw(); updateInfo();
        computeBlueprintKey(buffer.slice(0), name).then((k) => {
          currentKey = k;
          currentMeta = { key: k, name, size: buffer.byteLength, format: atlas.source.format, width: atlas.source.width, height: atlas.source.height, length: atlas.source.length, tileSize: atlas.tileSize, cols: atlas.cols, rows: atlas.rows };
        }).catch(() => { /* key 在保存时再重算 */ });
        w.terminate(); if (worker === w) worker = null;
      } else if (m.type === 'error') {
        status.textContent = `❌ ${name} 分区索引失败：` + (m.message || '未知错误');
        status.style.color = '#fca5a5';
        fileLine.innerHTML = `已选文件：<b>${escHtml(name)}</b> · ${kb} KB · 索引失败`;
        w.terminate(); if (worker === w) worker = null;
      }
    };
    w.onerror = (err) => {
      if (worker !== w) return;
      status.textContent = `❌ ${name} 分区 Worker 失败：` + (err.message || '无法启动 Worker');
      status.style.color = '#fca5a5';
      w.terminate(); if (worker === w) worker = null;
    };
    w.postMessage({ buffer: ab, filename: name, tileSize: PREVIEW_TILE_SIZE, previewSize: 256 }, [ab]);
  }

  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file || !shouldUsePartialImport(file.size)) return;
    file.arrayBuffer().then((ab) => startIndexing(ab, file.name)).catch((e) => {
      status.textContent = '❌ 读取文件失败：' + e.message; status.style.color = '#fca5a5';
    });
  });

  async function saveCurrentTo(tier) {
    if (!atlas || !buffer) return;
    if (!currentKey || !currentMeta) {
      currentKey = await computeBlueprintKey(buffer.slice(0), filename);
      currentMeta = { key: currentKey, name: filename, size: buffer.byteLength, format: atlas.source.format, width: atlas.source.width, height: atlas.source.height, length: atlas.source.length, tileSize: atlas.tileSize, cols: atlas.cols, rows: atlas.rows };
    }
    const meta = { ...currentMeta, key: currentKey };
    status.textContent = tier === 'idb' ? '⏳ 写入浏览器 IndexedDB…' : '⏳ 写入本地服务端硬盘库…';
    status.style.color = '#fbbf24';
    const saved = tier === 'idb' ? await saveToIdb(currentKey, buffer.slice(0), meta, atlas) : await saveToServer(currentKey, buffer.slice(0), meta, atlas);
    status.textContent = `💾 已存入${saved.tier === 'idb' ? '浏览器库（IndexedDB）' : '本地硬盘库（蓝图暂存库）'}：${saved.name} · ${(saved.size / 1024).toFixed(1)}KB · key=${saved.key}`;
    status.style.color = '#86efac';
    await refreshStoreList();
  }
  $('bppSaveIdb').addEventListener('click', async () => { try { await saveCurrentTo('idb'); } catch (e) { status.textContent = '❌ 存入浏览器库失败：' + (e.message || e); status.style.color = '#fca5a5'; } });
  $('bppSaveServer').addEventListener('click', async () => { try { await saveCurrentTo('server'); } catch (e) { status.textContent = '❌ 存入本地硬盘库失败：' + (e.message || e); status.style.color = '#fca5a5'; } });
  refreshStoreList();
  importBtn.addEventListener('click', async () => {
    if (busy || !atlas || !buffer || !selWindow) return;
    const win = { ...clampSelWindow() };
    busy = true; updateInfo();
    resultEl.style.display = 'none';
    const readInt = (id, fb) => {
      const raw = $(id)?.value;
      if (raw === undefined || raw === null || String(raw).trim() === '') return fb;
      const n = parseInt(raw, 10);
      return Number.isFinite(n) ? n : fb;
    };
    try {
      status.textContent = '⏳ 只解压地图窗口内区域并写入影棚世界…';
      status.style.color = '#fbbf24';
      await new Promise((r) => setTimeout(r, 16));
      const bp = await openBlueprint(new Uint8Array(buffer.slice(0)), filename);
      const originX = readInt('importOriginX', -Math.floor(win.width / 2));
      const originY = readInt('importOriginY', STUDIO_GROUND_Y);
      const originZ = readInt('importOriginZ', -Math.floor(win.length / 2));
      // 只读取窗口内源体素，再在 200×200 硬边界交集内放置（手动把原点挪出界时仍会截取并提示）。
      const placed = composePartialPlacement(bp, atlas, null, {
        sourceRect: { x0: win.x0, z0: win.z0, width: win.width, length: win.length },
        originX, originY, originZ, maxBounds: STUDIO_MAX_BOUNDS,
      });
      // 外部地图导入：每次先重置为固定 400×400 干净地皮（清掉旧场景/旧区块），再只写选中窗口。
      const plotReset = engine._resetFixedPlot();
      const world = engine.world;
      if (!world) throw new Error('影棚世界尚未就绪');
      const bx = placed.bounds.originX, bz = placed.bounds.originZ;
      const w = placed.bounds.width, l = placed.bounds.length;
      const clippedByBounds = !!placed.stats.boundsClipped;
      // 固定地皮已铺好干净草地，直接批量写入窗口方块；不再局部清地形/补地基。
      applyWorldBatch(world, placed.ops);
      engine.frameImportedArea(bx, bz, w, l);
      if (typeof engine.scheduleAutoSave === 'function') engine.scheduleAutoSave();
      status.textContent = '✅ 地图窗口已导入。';
      status.style.color = '#86efac';
      resultEl.style.display = 'block';
      resultEl.style.background = 'rgba(34,197,94,0.18)';
      resultEl.style.color = '#86efac';
      resultEl.innerHTML = `✅ 已重置 ${STUDIO_PLOT_SIZE}×${STUDIO_PLOT_SIZE} 干净地皮并导入地图窗口（源 X ${win.x0}–${win.x0 + win.width - 1} / Z ${win.z0}–${win.z0 + win.length - 1}，窗口 ${win.width}×${win.length}）<br>` +
        `源非空气：${placed.stats.sourceNonAir.toLocaleString()} ｜ 放置方块：${placed.stats.placed.toLocaleString()} ｜ 高度裁剪：${placed.stats.clipped} ｜ 范围 ${w}×${bp.height}×${l} ｜ 原点 (${bx}, ${originY}, ${bz})` +
        (clippedByBounds ? `<br>放置原点超出固定 ${STUDIO_PLOT_SIZE}×${STUDIO_PLOT_SIZE} 地皮，已只放置界内部分` : '') +
        `<br>旧场景已清空；Ctrl+Z 可一步恢复导入前完整场景。`;
    } catch (e) {
      console.error('[BlueprintPartialUI] import failed:', e);
      status.textContent = '❌ 导入失败：' + (e.message || e);
      status.style.color = '#fca5a5';
    } finally {
      busy = false; updateInfo();
    }
  });

  return {
    resetForNewFile,
    getState: () => ({ hasAtlas: !!atlas, filename, source: atlas ? atlas.source : null, preview: atlas ? atlas.preview : null }),
    isPartialFile: (file) => !!(file && shouldUsePartialImport(file.size)),
  };
}

export default { bindBlueprintPartialUI };
