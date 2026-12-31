/**
 * skin-catalog.js — 第111轮 W4：MC 皮肤库浏览器加载与下拉同步。
 *
 * 归属口径（用户明确）：200 套皮肤只属于 garment=mc。
 *  - garment=mc：下拉显示 manifest 分组皮肤（含 default 回退色）；
 *  - 其他服装（none/soldier/xbot/body）：只显示 CHARACTER_SKINS 旧分区皮肤；
 *    当前值若是 MC 专属 id，不删数据，仅以禁用占位提示“仅 MC 服装可见”。
 *
 * 纯策略在 skin-resolver.skinOptionModel（Node 可测）；本模块只做 fetch/DOM。
 */
import { CHARACTER_SKINS } from './characters.js?v=202612292140';
import { loadMcSkinTexture } from './mc-skin-import.js?v=202612292140';
import { isMcGarment, skinOptionModel } from './skin-resolver.mjs?v=202612292140';

let catalogPromise = null;

/** 加载 models/skins/manifest.json（进程内缓存；失败返回 null，不阻断面板）。 */
export function loadSkinCatalog() {
  if (catalogPromise) return catalogPromise;
  catalogPromise = fetch('models/skins/manifest.json', { cache: 'no-cache' })
    .then((r) => {
      if (!r.ok) throw new Error('manifest HTTP ' + r.status);
      return r.json();
    })
    .catch((e) => {
      console.warn('[skin-catalog] 皮肤库清单加载失败:', e && e.message);
      catalogPromise = null; // 允许下次重试
      return null;
    });
  return catalogPromise;
}

function clearSelect(sel) {
  while (sel.firstChild) sel.removeChild(sel.firstChild);
}

function addOption(sel, id, text, { disabled = false } = {}) {
  const o = document.createElement('option');
  o.value = id;
  o.textContent = text;
  if (disabled) { o.disabled = true; o.dataset.placeholder = 'mc-only-hidden'; }
  sel.appendChild(o);
  return o;
}

function renderLegacy(sel, model, current) {
  clearSelect(sel);
  for (const o of model.options) addOption(sel, o.id, o.name);
  if (model.hiddenMcId) {
    addOption(sel, '__mc_hidden__', `${model.hiddenMcId}（MC 专属，选 MC 服装后可见）`, { disabled: true });
  }
  // 选中：合法旧项/default；MC 专属值时选中禁用占位（不改写 track.skin）。
  if (model.hiddenMcId) sel.value = '__mc_hidden__';
  else sel.value = current && current !== 'default' ? current : 'default';
  if (sel.value !== (current || 'default') && !model.hiddenMcId) sel.value = 'default';
}

function renderMc(sel, model, current) {
  clearSelect(sel);
  addOption(sel, 'default', 'default（MC 经典配色）');
  for (const g of model.groups) {
    const og = document.createElement('optgroup');
    og.label = g.label;
    for (const o of g.options) {
      const opt = document.createElement('option');
      opt.value = o.id;
      opt.textContent = o.name;
      og.appendChild(opt);
    }
    sel.appendChild(og);
  }
  if (model.missingId) addOption(sel, model.missingId, `${model.missingId}（清单外 id）`);
  const want = current || 'hero';
  sel.value = want;
  // 极端情况下当前 id 不在清单且未补成功：回退 hero，但不回写数据。
  if (sel.value !== want) sel.value = 'hero';
}

/**
 * 按服装同步皮肤下拉。幂等：模式/签名未变时只回填 value，不重建 DOM（避免打断展开）。
 * @param {HTMLSelectElement} sel
 * @param {string} garment 当前 garment（none/mc/soldier/xbot）
 * @param {string|null} current 当前皮肤 id
 * @returns {Promise<void>}
 */
export async function syncSkinSelect(sel, garment, current) {
  if (!sel) return;
  const mc = isMcGarment(garment);
  const mode = mc ? 'mc' : 'legacy';
  const cur = current || '';

  if (mc) {
    const sig = `mc:${cur}`;
    if (sel.dataset.mode === 'mc' && sel.dataset.sig === sig) {
      if (sel.value !== (cur || 'hero')) sel.value = cur || 'hero';
      return;
    }
    if (sel.dataset.desiredMode !== 'mc') {
      clearSelect(sel);
      addOption(sel, '__loading__', 'MC 皮肤库加载中…', { disabled: true });
      sel.value = '__loading__';
    }
    sel.disabled = true;
    // 必须在 await 前声明目标态与请求代际：面板刷新可能在清单返回前再跑一次
    // legacy/mc 同步；否则旧 legacy 同签名早退会保留 loading DOM，mc 续体又因
    // desiredMode=legacy 放弃渲染，下拉永久停在“加载中”。
    const seq = Number(sel.dataset.catalogSeq || '0') + 1;
    sel.dataset.catalogSeq = String(seq);
    sel.dataset.mode = 'mc-loading';
    sel.dataset.sig = sig;
    sel.dataset.desiredMode = 'mc';
    const manifest = await loadSkinCatalog();
    if (sel.dataset.desiredMode !== 'mc' || Number(sel.dataset.catalogSeq) !== seq) return;
    sel.disabled = false;
    const model = skinOptionModel('mc', cur, { manifest, legacySkins: CHARACTER_SKINS });
    renderMc(sel, model, cur);
    sel.dataset.mode = 'mc';
    sel.dataset.sig = sig;
    sel.dataset.desiredMode = 'mc';
    return;
  }

  // 同步 legacy 前先作废旧 mc 异步续体。
  const legacySeq = Number(sel.dataset.catalogSeq || '0') + 1;
  sel.dataset.catalogSeq = String(legacySeq);
  sel.dataset.desiredMode = 'legacy';
  const model = skinOptionModel('none', cur, { legacySkins: CHARACTER_SKINS });
  const sig = `legacy:${model.hiddenMcId || ''}`;
  if (sel.dataset.mode === 'legacy' && sel.dataset.sig === sig) {
    sel.disabled = false;
    if (model.hiddenMcId) sel.value = '__mc_hidden__';
    else if (sel.value !== (cur || 'default')) sel.value = cur || 'default';
    return;
  }
  renderLegacy(sel, model, cur);
  sel.disabled = false;
  sel.dataset.mode = 'legacy';
  sel.dataset.sig = sig;
  sel.dataset.desiredMode = 'legacy';
}

/** 供面板预热：切到 MC 前可提前拉清单/当前皮肤纹理。 */
export function prewarmMcSkin(skinId) {
  if (skinId && skinId !== 'default') {
    loadMcSkinTexture(skinId).catch(() => {});
  }
}
