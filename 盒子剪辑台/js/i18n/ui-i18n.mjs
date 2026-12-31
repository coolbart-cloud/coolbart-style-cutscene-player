/**
 * 工作台 UI 中英对照展示层（只改展示，不改业务数据）
 * - 单一语言状态：localStorage['workbench-ui-lang'] = 'zh' | 'en'，默认 zh
 * - 静态与动态 DOM 均按“完整中文文案”精确匹配替换，内容区严格跳过
 * - 切回中文时用原文缓存逐节点恢复，不刷新页面
 */
const LANG_KEY = 'workbench-ui-lang';
const DICT_URL = 'js/i18n/ui-dict.json?v=202612312315';
const HTML_SKIP_SELECTOR = [
  'script', 'style', 'noscript', 'textarea', 'pre', 'code',
  '[contenteditable="true"]', '[data-i18n-ignore]',
  '#reasoningPanelBody', '#apiMonitorContent', '#apiMonitorReasoning', '#apiMonitorError',
  '#subList', '#subtitleContainer', '.subtitle-container', '.subtitle', '.mm-conv-strip-cue',
  '#storyInput', '#storyboardInput', '#macroInput', '#studioSceneCode',
  '#macroOutput', '#macroOutputEnd', '#sequenceOutput', '#scriptOutputContent'
].join(',');

let lang = 'zh';
let entryByKey = {};
let zhIndex = new Map();
let rawZhIndex = new Map();
let patternRules = [];
let dictLoaded = false;
let observer = null;
let applying = false;
let missingLogged = new Set();
let docTitleOriginal = '';

const textOriginals = new Map();
const attrOriginals = new Map();

function normalize(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

function getStoredLang() {
  try {
    return localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'zh';
  } catch (_) {
    return 'zh';
  }
}

function lookupCore(core, depth = 0) {
  if (!core) return null;
  let hit = zhIndex.get(core);
  if (hit) return hit;
  if (depth > 4) return null;
  for (const rule of patternRules) {
    let m;
    try { m = rule.re.exec(core); } catch (_) { continue; }
    if (!m) continue;
    // $1..$9 直接插值；$t1..$t9 先递归翻译捕获片段（用于“名称 · 时长 3.0s”这类组合文案）
    return rule.en.replace(/\$(t)?(\d+)/g, (_, translateArg, n) => {
      const value = m[Number(n)] != null ? m[Number(n)] : '';
      if (!translateArg) return value;
      return lookupCore(normalize(value), depth + 1) || value;
    });
  }
  return null;
}

function translateMessage(raw) {
  const s = String(raw == null ? '' : raw).replace(/\r\n/g, '\n').trim();
  if (!s) return null;
  const rawHit = rawZhIndex.get(s);
  if (rawHit) return rawHit;
  const hit = lookupCore(normalize(s));
  if (hit) return hit;
  return null;
}

function isSkipped(el) {
  if (!el || el.nodeType !== 1) return false;
  try { return !!el.closest(HTML_SKIP_SELECTOR); } catch (_) { return false; }
}

function processTextNode(node) {
  if (!node || node.nodeType !== 3) return;
  const parent = node.parentElement;
  if (!parent || isSkipped(parent)) return;
  const raw = node.nodeValue || '';
  const m = raw.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!m) return;
  const core = normalize(m[2]);
  if (!core) return;
  const en = lookupCore(core);
  if (!en || en === core) return;
  const next = m[1] + en + m[3];
  textOriginals.set(node, { raw, translated: next });
  node.nodeValue = next;
}

const ATTR_SKIP_SELECTOR = '#reasoningPanelBody, #apiMonitorContent, #apiMonitorReasoning, #apiMonitorError, #subList, .mm-conv-strip-cue';

const TRANSLATE_ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
function processAttrs(el) {
  if (!el || el.nodeType !== 1) return;
  try { if (el.closest(ATTR_SKIP_SELECTOR)) return; } catch (_) {}
  for (const attr of TRANSLATE_ATTRS) {
    if (!el.hasAttribute(attr)) continue;
    const raw = el.getAttribute(attr) || '';
    const core = normalize(raw);
    if (!core) continue;
    const en = lookupCore(core);
    if (!en || en === core) continue;
    let bag = attrOriginals.get(el);
    if (!bag) { bag = {}; attrOriginals.set(el, bag); }
    bag[attr] = { raw, translated: en };
    el.setAttribute(attr, en);
  }
}

function processTree(root) {
  if (!root) return;
  if (root.nodeType === 3) { processTextNode(root); return; }
  if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) processTextNode(n);
  const els = root.querySelectorAll ? [root, ...root.querySelectorAll('*')] : [root];
  for (const el of els) processAttrs(el);
}

function restoreAll() {
  for (const [node, rec] of textOriginals) {
    try { if (node && node.nodeValue === rec.translated) node.nodeValue = rec.raw; } catch (_) {}
  }
  textOriginals.clear();
  for (const [el, bag] of attrOriginals) {
    try {
      if (!el) continue;
      for (const [attr, rec] of Object.entries(bag)) {
        if (el.getAttribute(attr) === rec.translated) el.setAttribute(attr, rec.raw);
      }
    } catch (_) {}
  }
  attrOriginals.clear();
}

function applyEnglishFull() {
  if (!dictLoaded) return;
  applying = true;
  if (observer) observer.disconnect();
  try {
    processTree(document.body);
  } finally {
    if (observer) observer.observe(document.body, OBSERVE_OPTIONS);
    applying = false;
  }
}

const OBSERVE_OPTIONS = {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeFilter: TRANSLATE_ATTRS
};

function handleMutations(mutations) {
  if (applying || lang !== 'en' || !dictLoaded) return;
  applying = true;
  if (observer) observer.disconnect();
  try {
    for (const mut of mutations) {
      if (mut.type === 'childList') {
        for (const n of mut.addedNodes) processTree(n);
      } else if (mut.type === 'characterData') {
        processTextNode(mut.target);
      } else if (mut.type === 'attributes') {
        processAttrs(mut.target);
      }
    }
    for (const [node] of textOriginals) {
      if (!node.isConnected) textOriginals.delete(node);
    }
    for (const [el] of attrOriginals) {
      if (!el.isConnected) attrOriginals.delete(el);
    }
  } finally {
    if (observer) observer.observe(document.body, OBSERVE_OPTIONS);
    applying = false;
  }
}

function bindToggles() {
  const boxes = document.querySelectorAll('#uiLangToggle, #langToggle, .js-ui-lang-toggle');
  boxes.forEach((box) => {
    box.checked = lang === 'en';
    if (box.dataset.wbI18nBound === '1') return;
    box.dataset.wbI18nBound = '1';
    box.addEventListener('change', () => {
      setLang(box.checked ? 'en' : 'zh');
    });
  });
}

function notifyFrames(type, payload) {
  document.querySelectorAll('iframe').forEach((frame) => {
    try {
      if (frame.contentWindow) frame.contentWindow.postMessage(Object.assign({ type }, payload), '*');
    } catch (_) {}
  });
}

function syncDocExtras() {
  const guideLink = document.getElementById('macroGuideEntryBtn');
  if (guideLink) {
    guideLink.setAttribute('href', lang === 'en' ? '/docs/macro-author-guide-en.html' : '/docs/macro-author-guide.html');
  }
  if (!docTitleOriginal) docTitleOriginal = document.title || '';
  if (lang === 'en' && dictLoaded) {
    const enTitle = translateMessage(document.title);
    if (enTitle) document.title = enTitle;
  } else if (lang === 'zh' && docTitleOriginal) {
    document.title = docTitleOriginal;
  }
}

function setLang(next, opts = {}) {
  const normalized = next === 'en' ? 'en' : 'zh';
  const changed = normalized !== lang;
  lang = normalized;
  if (opts.persist !== false) {
    try { localStorage.setItem(LANG_KEY, lang); } catch (_) {}
  }
  restoreAll();
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  bindToggles();
  if (lang === 'en') applyEnglishFull();
  syncDocExtras();
  if (opts.broadcast !== false) {
    notifyFrames('wb:i18n:set', { lang });
    if (window.parent && window.parent !== window) {
      try { window.parent.postMessage({ type: 'wb:i18n:changed', lang }, '*'); } catch (_) {}
    }
  }
  if (changed) {
    try {
      window.dispatchEvent(new CustomEvent('wb:i18n:change', { detail: { lang } }));
    } catch (_) {}
  }
}

function t(key, params) {
  const entry = entryByKey[key];
  if (!entry) return key;
  let out = entry[lang] || entry.zh || key;
  if (params) {
    out = out.replace(/\{(\w+)\}/g, (m, k) => params[k] != null ? String(params[k]) : m);
  }
  return out;
}

function tr(raw) {
  if (lang !== 'en') return raw;
  return translateMessage(raw) || raw;
}

function loadDictionary() {
  return fetch(DICT_URL, { cache: 'no-store' })
    .then((res) => { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
    .then((data) => {
      entryByKey = data.entries || {};
      zhIndex = new Map();
      rawZhIndex = new Map();
      for (const [key, entry] of Object.entries(entryByKey)) {
        if (!entry || !entry.zh || !entry.en) continue;
        const zh = normalize(entry.zh);
        if (!zhIndex.has(zh)) zhIndex.set(zh, entry.en);
        rawZhIndex.set(String(entry.zh).replace(/\r\n/g, '\n').trim(), entry.en);
      }
      patternRules = (data.patterns || []).map((p) => ({ re: new RegExp(p.re), en: p.en }));
      dictLoaded = true;
    })
    .catch((err) => {
      console.warn('[ui-i18n] dictionary load failed; falling back to Chinese:', err);
      dictLoaded = false;
    });
}

function patchNativeDialogs() {
  if (window.__wbI18nDialogsPatched) return;
  window.__wbI18nDialogsPatched = true;
  const origAlert = window.alert;
  const origConfirm = window.confirm;
  window.alert = function (message) {
    const msg = lang === 'en' ? (translateMessage(message) || message) : message;
    return origAlert.call(window, msg);
  };
  window.confirm = function (message) {
    const msg = lang === 'en' ? (translateMessage(message) || message) : message;
    return origConfirm.call(window, msg);
  };
}

function initSync() {
  window.addEventListener('storage', (e) => {
    if (e.key !== LANG_KEY) return;
    setLang(e.newValue === 'en' ? 'en' : 'zh', { persist: false, broadcast: false });
  });
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'wb:i18n:set' && (d.lang === 'en' || d.lang === 'zh')) {
      setLang(d.lang, { persist: false, broadcast: false });
    } else if (d.type === 'wb:i18n:ready') {
      let fromFrame = false;
      document.querySelectorAll('iframe').forEach((f) => {
        try { if (f.contentWindow === e.source) fromFrame = true; } catch (_) {}
      });
      if (fromFrame) notifyFrames('wb:i18n:set', { lang });
    }
  });
  window.addEventListener('load', () => {
    if (window.parent && window.parent !== window) {
      try { window.parent.postMessage({ type: 'wb:i18n:ready' }, '*'); } catch (_) {}
    }
    notifyFrames('wb:i18n:set', { lang });
  });
}

async function init() {
  lang = getStoredLang();
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  patchNativeDialogs();
  initSync();
  observer = new MutationObserver(handleMutations);
  await loadDictionary();
  bindToggles();
  if (lang === 'en') applyEnglishFull();
  syncDocExtras();
  observer.observe(document.body, OBSERVE_OPTIONS);
  if (window.parent && window.parent !== window) {
    try { window.parent.postMessage({ type: 'wb:i18n:ready' }, '*'); } catch (_) {}
  }
  window.WBI18n = { t, tr, translate: translateMessage, getLang: () => lang, setLang, ready: true };
  window.dispatchEvent(new CustomEvent('wb:i18n:change', { detail: { lang } }));
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
