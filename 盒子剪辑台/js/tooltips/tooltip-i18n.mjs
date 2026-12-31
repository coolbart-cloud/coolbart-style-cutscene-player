/**
 * tooltips/tooltip-i18n.mjs — 悬停气泡 i18n 加载器
 *
 * 架构：
 *   - 中文文案在 js/tooltips/zh.json，英文在 js/tooltips/en.json。
 *   - 静态控件挂 data-tooltip-id="playBtn"。
 *   - 动态按钮（发射角预设/运镜积木/移动类型）通过 data 属性自动识别。
 *   - 顶栏有一个勾选框切换语言：勾选=英文，不勾=中文。
 *   - 未登记的控件，保留原生 title 属性作为兜底。
 */

const STORAGE_KEY = 'workbench-ui-lang';
const LEGACY_KEY = 'tooltip-lang-en';

let tooltipData = {};
let currentLang = 'zh';
let tooltipEl = null;

function getLang() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'en' ? 'en' : 'zh';
  } catch { return 'zh'; }
}

function setLang(lang) {
  currentLang = lang === 'en' ? 'en' : 'zh';
  try {
    localStorage.setItem(STORAGE_KEY, currentLang);
    localStorage.setItem(LEGACY_KEY, currentLang === 'en' ? '1' : '0');
  } catch {}
  loadTooltips();
}

async function loadTooltips() {
  const file = currentLang === 'en' ? 'js/tooltips/en.json' : 'js/tooltips/zh.json';
  try {
    const res = await fetch(file + '?v=202612311300');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    tooltipData = await res.json();
  } catch (e) {
    console.warn('[tooltip-i18n] 加载失败，回退原生 title：', e);
    tooltipData = {};
  }
}

/**
 * 从元素上解析 tooltip id。
 * 优先 data-tooltip-id；其次识别动态按钮的 data 属性。
 */
function resolveTooltipId(el) {
  if (!el) return null;
  const direct = el.getAttribute('data-tooltip-id');
  if (direct) return direct;
  // 发射角预设按钮：data-launch-preset="0" → launch_0
  const lp = el.getAttribute('data-launch-preset');
  if (lp !== null && lp !== '') return 'launch_' + lp;
  // 移动类型按钮：data-move="move" → move
  const mv = el.getAttribute('data-move');
  if (mv) return mv;
  // 运镜积木按钮：data-rig="pan_left" → pan_left
  const rg = el.getAttribute('data-rig');
  if (rg) return rg;
  return null;
}

/**
 * 从事件目标上找挂了 tooltip 的祖先元素。
 */
function findTooltipTarget(e) {
  // 静态控件
  const staticEl = e.target.closest('[data-tooltip-id]');
  if (staticEl) return staticEl;
  // 动态按钮
  const dynEl = e.target.closest('[data-launch-preset],[data-move],[data-rig]');
  if (dynEl && resolveTooltipId(dynEl)) return dynEl;
  return null;
}

function ensureTooltipEl() {
  if (tooltipEl) return tooltipEl;
  tooltipEl = document.createElement('div');
  tooltipEl.id = 'i18n-tooltip';
  tooltipEl.style.cssText = [
    'position:fixed', 'z-index:99999', 'pointer-events:none',
    'max-width:320px', 'padding:8px 12px', 'border-radius:8px',
    'background:rgba(15,23,42,0.95)', 'color:#e2e8f0',
    'font-size:12px', 'line-height:1.5', 'box-shadow:0 4px 16px rgba(0,0,0,0.4)',
    'border:1px solid rgba(148,163,184,0.2)', 'display:none'
  ].join(';');
  document.body.appendChild(tooltipEl);
  return tooltipEl;
}

function showTooltip(target, x, y) {
  const id = resolveTooltipId(target);
  if (!id) return;
  const text = tooltipData[id];
  if (!text) return;
  const el = ensureTooltipEl();
  el.textContent = text;
  el.style.display = 'block';
  const rect = el.getBoundingClientRect();
  let left = x + 14;
  let top = y + 14;
  if (left + rect.width > window.innerWidth - 8) left = x - rect.width - 14;
  if (top + rect.height > window.innerHeight - 8) top = y - rect.height - 14;
  el.style.left = left + 'px';
  el.style.top = top + 'px';
}

function hideTooltip() {
  if (tooltipEl) tooltipEl.style.display = 'none';
}

function init() {
  currentLang = getLang();
  loadTooltips();

  const checkbox = document.getElementById('langToggle');
  if (checkbox) checkbox.checked = currentLang === 'en';
  window.addEventListener('wb:i18n:change', (e) => {
    const next = e && e.detail && e.detail.lang === 'en' ? 'en' : 'zh';
    if (next === currentLang) return;
    currentLang = next;
    if (checkbox) checkbox.checked = currentLang === 'en';
    loadTooltips().then(() => { if (tooltipEl) hideTooltip(); });
  });

  document.addEventListener('mouseover', (e) => {
    const target = findTooltipTarget(e);
    if (!target) return;
    const title = target.getAttribute('title');
    if (title) {
      target.setAttribute('data-orig-title', title);
      target.removeAttribute('title');
    }
    showTooltip(target, e.clientX, e.clientY);
  });

  document.addEventListener('mousemove', (e) => {
    const target = findTooltipTarget(e);
    if (!target || !tooltipEl || tooltipEl.style.display === 'none') return;
    const id = resolveTooltipId(target);
    if (!id || !tooltipData[id]) return;
    let left = e.clientX + 14;
    let top = e.clientY + 14;
    const rect = tooltipEl.getBoundingClientRect();
    if (left + rect.width > window.innerWidth - 8) left = e.clientX - rect.width - 14;
    if (top + rect.height > window.innerHeight - 8) top = e.clientY - rect.height - 14;
    tooltipEl.style.left = left + 'px';
    tooltipEl.style.top = top + 'px';
  });

  document.addEventListener('mouseout', (e) => {
    const target = findTooltipTarget(e);
    if (!target) return;
    hideTooltip();
    const orig = target.getAttribute('data-orig-title');
    // 页面在悬停期间可能动态改写 title（如收起三角在“收起/展开剪辑台布局”间切换）；
    // 若当前已有新的 title，就不能用起悬停前的缓存把它盖回去。
    if (orig && !target.hasAttribute('title')) {
      target.setAttribute('title', orig);
    }
    target.removeAttribute('data-orig-title');
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
