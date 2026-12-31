/**
 * shot-autoreverse.js — S4 自动回推的浏览器侧：只负责取宏语言全文
 * ==========================================================
 * 第 28 轮职责收缩。帧行的生成移到服务端（契约 17 §4.7 五步流程）。
 *
 * 收缩的理由：帧行需要序号。序号只有服务端在写盘那一刻才知道。
 * `allocateSeq` 是唯一分配者，它在 `saveShot` 内部执行。
 * 前端在截图之前取宏，此刻本次序号尚未分配。前端算「下一个序号」会造成双源。
 *
 * 本模块只做三件事：
 *   1. readMacroText()   取宏全文。通路三级：父页 _cutPlayer → opener → sessionStorage。
 *   2. storeMacroText()  写 sessionStorage 通路。供独立打开 pose-studio 的场景。
 *   3. readNodeMeta()    从父页播放器读 node 的三元信息（label / type / duration）。
 *
 * 前端不做三件事：不调回推链、不算下一个序号、不写 .txt。
 * 抽行与写盘都在服务端。抽行实现见 lib/frame-line.mjs。
 */

const MACRO_STORE_KEY = 'voxel-macro-text';

/** 取父页或 opener 的播放器实例。都没有返 null。 */
function findPlayer() {
  try {
    const p = window.parent;
    if (p && p !== window && p._cutPlayer) return p._cutPlayer;
  } catch { /* 跨窗不可读时继续下一条通路 */ }
  try {
    const o = window.opener;
    if (o && o._cutPlayer) return o._cutPlayer;
  } catch { /* 同上 */ }
  return null;
}

/** 宏全文通路：父页 _cutPlayer → opener _cutPlayer → sessionStorage。都没有返空串。 */
export function readMacroText() {
  const pl = findPlayer();
  if (pl && typeof pl.exportMacroLanguage === 'function') {
    try {
      const t = pl.exportMacroLanguage();
      if (t && String(t).trim()) return String(t);
    } catch { /* 导出失败时继续下一条通路 */ }
  }
  try {
    const t = sessionStorage.getItem(MACRO_STORE_KEY);
    if (t && t.trim()) return t;
  } catch { /* storage 不可用时返空 */ }
  return '';
}

/** 供截图页面写 sessionStorage 通路的宏文本（game.js / cut-player 在宏变化时调）。 */
export function storeMacroText(text) {
  try {
    if (text && String(text).trim()) sessionStorage.setItem(MACRO_STORE_KEY, String(text));
  } catch { /* storage 不可用时忽略 */ }
}

/**
 * 从播放器读该 node 的三元信息。
 *
 * `nodeId` 来自 URL 的 importTarget（14 §4.3）。label 与 type 从播放器的 node 表取。
 * 取不到时返 null 字段，由调用方决定怎么处理（不猜）。
 *
 * @param {string} nodeId
 * @returns {{label:string, type:string, duration:number}}
 */
export function readNodeMeta(nodeId) {
  const out = { label: '', type: '', duration: 0 };
  const id = String(nodeId || '').trim();
  if (!id) return out;
  const pl = findPlayer();
  if (!pl) return out;
  try {
    const nodes = pl.nodes || pl.getNodes?.() || [];
    const list = Array.isArray(nodes) ? nodes : Object.values(nodes || {});
    const hit = list.find((n) => n && (n.id === id || n.nodeId === id));
    if (hit) {
      out.label = String(hit.label == null ? '' : hit.label);
      out.type = String(hit.type == null ? '' : hit.type);
      out.duration = Number(hit.duration) || 0;
    }
  } catch { /* 播放器结构变化时返默认值 */ }
  return out;
}
