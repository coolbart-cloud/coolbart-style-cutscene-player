/**
 * shot-save-client.js — 截图受控保存的浏览器侧（三处截图出口共用）
 *
 * 契约：封装相关事项/14-工作项-截图打标与受控存储.md §4 与 §6 阶段三
 *   三件套落盘由 POST /api/shot-save 完成（服务端注入 iTXt、分配序号）
 *   fetch 非 200 或网络失败 → 退回 <a download>，状态栏写「受控保存失败，已退回收下载」
 *
 * 本模块只做「送数据 + 回退 + 报状态」，不碰 capture()。
 * capture() 由调用方持有 posePreview 实例自行调用。
 */

const SHOT_SAVE_URL = '/api/shot-save';

/** kind 的封闭取值（契约 §4.2）。与服务端 KINDS 一致。 */
export const SHOT_KINDS = ['首帧', '中段', '尾帧'];

/**
 * 覆盖关系的显示名（契约 §4.4）。
 *   camLane 取值：自由 / F1 / F2 / F3 / F4
 *   charLane 取值：人物A 起顺延
 * 人物轨 id 是 'A'/'B'/'C'…（cut-player.js addTrack 的 fromCharCode(65+i)），
 * 显示名前缀「人物」。已带前缀时原样返回。
 */
export function charLaneFromId(characterId) {
  const s = String(characterId == null ? '' : characterId).trim();
  if (!s) return '';
  return s.startsWith('人物') ? s : '人物' + s;
}

/** 退回浏览器下载目录（原行为）。 */
export function downloadCapture(dataUrl, filename) {
  const link = document.createElement('a');
  link.download = filename;
  link.href = dataUrl;
  link.click();
}

function fallbackName(kind) {
  return 'pose-' + (kind || 'shot') + '-' + Date.now() + '.png';
}

/**
 * 把 capture() 得到的 dataURL 存进受控截图库。
 *
 * @param {object} o
 * @param {string} o.dataUrl     posePreview.capture() 的返回值（dataURL）
 * @param {string} o.kind        首帧 / 中段 / 尾帧
 * @param {object} [o.meta]      §4.3 的字段来源。actionName/actionType/labelOriginal/nodeId/characterId/duration/sourcePage
 * @param {object} [o.coverage]  §4.4 的 { camLane, charLane }
 * @param {string} [o.text]      自由文本槽的人工内容。给了就记 autoReverse='manual'
 * @param {string} [o.macro]     宏语言全文。服务端用它生成帧行（17 §4.7）。不给则 autoReverse='no-macro'
 * @param {string} [o.fallbackFilename] 失败回退下载用的文件名（保留各出口原命名）
 * @param {function} [o.setStatus] 状态栏回调 (msg, type) => void
 * @returns {Promise<{ok:boolean, mode:'store'|'download'|'none', stem?:string, seq?:number, autoReverse?:string, error?:string}>}
 */
export async function saveCaptureToStore({ dataUrl, kind, meta = {}, coverage = {}, text = '', macro = '', fallbackFilename, setStatus }) {
  const report = (msg, type) => {
    try { if (setStatus) setStatus(msg, type); } catch { /* 状态栏缺失不影响保存 */ }
  };

  if (!dataUrl || typeof dataUrl !== 'string') {
    report('截图失败：无图像数据', 'error');
    return { ok: false, mode: 'none', error: 'no dataUrl' };
  }
  if (!SHOT_KINDS.includes(kind)) {
    report('截图失败：kind 无效「' + kind + '」', 'error');
    return { ok: false, mode: 'none', error: 'bad kind' };
  }

  const metadata = {
    actionName: meta.actionName || '',
    actionType: meta.actionType || '',
    kind,
    nodeId: meta.nodeId || '',
    scriptChunkId: meta.scriptChunkId || meta.nodeId || '',
    characterId: meta.characterId || '',
    duration: Number(meta.duration) || 0,
    sourcePage: meta.sourcePage || '',
    labelOriginal: meta.labelOriginal == null ? (meta.actionName || '') : String(meta.labelOriginal),
    subjectKind: meta.subjectKind || 'action',   // 31 §6.4: 'shot' | 'action' | 'imported'
    copyId: meta.copyId || '',                    // 31 §6.4: shot 时写副本 id
    // 工作项16：时间轴元数据（对齐 ComfyUI 节点参数命名）
    shotIndex: Number(meta.shotIndex) || 0,
    shotStart: Number(meta.shotStart) || 0,
    shotDuration: Number(meta.shotDuration) || 0,
    frameRole: meta.frameRole || '',               // start / mid / end
    shotKind: meta.shotKind || '',                // action / shot
    coverage: {
      camLane: coverage.camLane || '自由',
      charLane: coverage.charLane || charLaneFromId(meta.characterId) || '',
    },
    // 新命名规则：customStem 由客户端生成，服务端优先用它作为文件名
    customStem: meta.customStem || '',
    // Wave4A：sidecar 三键（服务端 lib/shot-store.mjs 已读取并写入 sidecar JSON）
    recipeId: meta.recipeId || '',
    convergeId: meta.convergeId || '',
    recipeName: meta.recipeName || '',
  };

  let res, payload;
  try {
    res = await fetch(SHOT_SAVE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        png: dataUrl,
        metadata,
        text: text == null ? '' : String(text),
        macro: macro == null ? '' : String(macro),
      }),
    });
    payload = await res.json().catch(() => ({}));
  } catch (e) {
    const reason = (e && e.message) || '网络错误';
    downloadCapture(dataUrl, fallbackFilename || fallbackName(kind));
    report('受控保存失败，已退回收下载（' + reason + '）', 'error');
    return { ok: false, mode: 'download', error: String(reason) };
  }

  if (!res.ok || !payload || payload.ok !== true) {
    const reason = (payload && payload.error) || ('HTTP ' + res.status);
    downloadCapture(dataUrl, fallbackFilename || fallbackName(kind));
    report('受控保存失败，已退回收下载（' + reason + '）', 'error');
    return { ok: false, mode: 'download', error: String(reason) };
  }

  report('已存入截图库：' + payload.stem + (payload.autoReverse && payload.autoReverse !== 'ok' ? '（帧行：' + payload.autoReverse + '）' : ''), 'success');
  return { ok: true, mode: 'store', stem: payload.stem, seq: payload.seq, autoReverse: payload.autoReverse, file: payload.file };
}

/**
 * 从 URL query 读截图元数据（cut-player 打开悬浮页时写入）。
 * 缺字段返回空串/0，不抛错。由调用方决定空值怎么办。
 */
export function readShotMetaFromUrl() {
  try {
    const q = new URLSearchParams(window.location.search);
    return {
      nodeId: (q.get('importTarget') || '').trim(),
      actionName: (q.get('actionName') || '').trim(),
      characterId: (q.get('characterId') || '').trim(),
      duration: Number(q.get('duration')) || 0,
      sourcePage: (q.get('sourcePage') || '').trim(),
    };
  } catch {
    return { nodeId: '', actionName: '', characterId: '', duration: 0, sourcePage: '' };
  }
}

/** PNG 签名。受控存储只收 PNG（lib/shot-store.mjs 的 injectITXt 要按 PNG 结构插 iTXt）。 */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** 读一个 File 的 PNG 签名是否成立。 */
async function isPngFile(file) {
  try {
    const buf = await file.slice(0, 8).arrayBuffer();
    const b = new Uint8Array(buf);
    return PNG_SIGNATURE.every((v, i) => b[i] === v);
  } catch {
    return false;
  }
}

/** 读一个 File 为 dataURL。 */
function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(fr.error || new Error('读取文件失败'));
    fr.readAsDataURL(file);
  });
}

/**
 * 把用户选的一张图片存进受控截图库，标记 `subjectKind: 'imported'`。
 *
 * 契约：封装相关事项/34-执行清单.md §4 批 9 第 2 件。落盘走同一个 `/api/shot-save`，
 * 因此文件名、序号分配、sidecar 字段、iTXt 注入与截图完全一致 —— 导入图不是另一套存储。
 *
 * **与 `saveCaptureToStore` 的唯一差异：失败不回退 `<a download>`。**
 * 回退下载是把「存不进库」救成「存到浏览器下载目录」，前提是图像数据只存在于内存里
 * （截图就是这种情况）。导入图的源头本来就是用户磁盘上的文件，再把一份副本丢进下载目录
 * 没有产出，只会让用户去猜「它到底存哪了」。所以这里失败就是失败，报错即止。
 *
 * **只收 PNG。** `injectITXt` 按 PNG 结构定位 IHDR/IDAT，JPEG 会在服务端解析失败并回 500。
 * 在客户端先验签名，报错能指明是格式问题，而不是「保存失败」。
 *
 * @param {object} o
 * @param {File} o.file      用户选择的文件
 * @param {string} o.kind    帧位，`首帧` 或 `尾帧`（34 §4 批 9 只开放这两个）
 * @param {object} [o.meta]  sidecar 字段来源：actionName/actionType/nodeId/characterId/duration/sourcePage
 * @param {object} [o.coverage] { camLane, charLane }
 * @param {function} [o.setStatus] 状态栏回调 (msg, type) => void
 * @returns {Promise<{ok:boolean, stem?:string, seq?:number, file?:string, error?:string}>}
 */
export async function importImageToStore({ file, kind, meta = {}, coverage = {}, setStatus }) {
  const report = (msg, type) => {
    try { if (setStatus) setStatus(msg, type); } catch { /* 状态栏缺失不影响导入 */ }
  };

  if (!file) {
    report('导入失败：没有选择文件', 'error');
    return { ok: false, error: 'no file' };
  }
  if (!SHOT_KINDS.includes(kind)) {
    report('导入失败：帧位无效「' + kind + '」', 'error');
    return { ok: false, error: 'bad kind' };
  }
  if (!(await isPngFile(file))) {
    report('导入失败：只接受 PNG 图片；JPEG 等格式请先转成 PNG', 'error');
    return { ok: false, error: 'not png' };
  }

  let dataUrl;
  try {
    dataUrl = await fileToDataUrl(file);
  } catch (e) {
    report('导入失败：' + ((e && e.message) || '读取文件失败'), 'error');
    return { ok: false, error: 'read failed' };
  }

  const metadata = {
    actionName: meta.actionName || '',
    actionType: meta.actionType || '',
    kind,
    nodeId: meta.nodeId || '',
    scriptChunkId: meta.scriptChunkId || meta.nodeId || '',
    characterId: meta.characterId || '',
    duration: Number(meta.duration) || 0,
    sourcePage: meta.sourcePage || 'cut-player',
    labelOriginal: meta.labelOriginal == null ? (meta.actionName || '') : String(meta.labelOriginal),
    subjectKind: 'imported',
    copyId: '',
  };

  let res, payload;
  try {
    res = await fetch(SHOT_SAVE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        png: dataUrl,
        metadata,
        text: '',
        macro: '',
        coverage: {
          camLane: coverage.camLane || '自由',
          charLane: coverage.charLane || charLaneFromId(meta.characterId) || '',
        },
      }),
    });
    payload = await res.json().catch(() => ({}));
  } catch (e) {
    const reason = (e && e.message) || '网络错误';
    report('导入失败：' + reason, 'error');
    return { ok: false, error: String(reason) };
  }

  if (!res.ok || !payload || payload.ok !== true) {
    const reason = (payload && payload.error) || ('HTTP ' + res.status);
    report('导入失败：' + reason, 'error');
    return { ok: false, error: String(reason) };
  }

  report('已导入 ' + kind + '图：' + payload.stem, 'success');
  return { ok: true, stem: payload.stem, seq: payload.seq, file: payload.file };
}
