/**
 * macro-document-session.mjs — WP15-C 轻量宏文档会话（revision/source/dirty/baseline + 写入裁决）。
 *
 * 定位：
 *   - 主页 DOM 文本只是本会话当前 text 的镜像；sessionStorage 只是持久化适配器，
 *     不再承担“谁是最新/是否手编/能否覆盖”的裁决状态；
 *   - 转换产物、播放前补全、剪辑台回写、外部影棚写入都必须经过同一入口；
 *   - 剪辑台回写应携带它导入时基于的 revision 或文本指纹；若主页存在更新的用户未提交修改，
 *     或回写所基于的基线已经过期，则拒绝覆盖并返回结构化原因。
 *
 * 浏览器/Node 通用：不 import node:*、不触 DOM。纯状态机。
 */

export const MACRO_DOCUMENT_SOURCES = Object.freeze({
  INITIAL: 'initial',
  USER_EDIT: 'user-edit',
  CONVERSION: 'conversion',
  PREPLAY_NORMALIZE: 'preplay-normalize',
  PLAYER_WRITEBACK: 'player-writeback',
  UNDO_RESTORE: 'undo-restore',
  EXTERNAL_STUDIO: 'external-studio',
});

export const MACRO_DOCUMENT_REJECT = Object.freeze({
  FOCUSED: 'macro-input-focused',
  UNCOMMITTED_USER_EDIT: 'uncommitted-user-edit',
  STALE_REVISION: 'stale-revision',
  STALE_FINGERPRINT: 'stale-fingerprint',
});

function textOf(value) {
  return value === null || value === undefined ? '' : String(value);
}

/** 轻量文本指纹：用于跨 iframe 回写携带“基于哪版文本”，不用于密码学安全。 */
export function macroTextFingerprint(text) {
  const s = textOf(text);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b);
  }
  return `mfp_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function createMacroDocumentSession(initialText = '', options = {}) {
  let text = textOf(initialText);
  let revision = Number.isInteger(options.revision) ? options.revision : 1;
  let baselineRevision = revision;
  let baselineText = text;
  let source = MACRO_DOCUMENT_SOURCES.INITIAL;
  let dirty = false;
  let updatedAt = Number.isFinite(options.now) ? options.now : Date.now();
  const persist = typeof options.persist === 'function' ? options.persist : null;
  const nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();

  function snapshot() {
    return {
      text,
      revision,
      source,
      dirty,
      baselineRevision,
      baselineText,
      baselineFingerprint: macroTextFingerprint(baselineText),
      fingerprint: macroTextFingerprint(text),
      updatedAt,
    };
  }

  function persistNow() {
    if (!persist) return;
    try { persist(snapshot()); } catch (_) { /* 持久化失败不改变内存裁决状态 */ }
  }

  function nextRevision() {
    revision += 1;
    updatedAt = nowFn();
  }

  function commitInternal(nextText, nextSource) {
    const next = textOf(nextText);
    if (next !== text) nextRevision();
    text = next;
    baselineText = next;
    baselineRevision = revision;
    source = nextSource;
    dirty = false;
    updatedAt = nowFn();
    const state = snapshot();
    persistNow();
    return state;
  }

  return {
    getState: snapshot,

    /** 用户输入（尚未 blur 提交）：只更新当前 text 与 dirty，不推进 baseline。 */
    userInput(nextText) {
      const next = textOf(nextText);
      if (next !== text) {
        text = next;
        dirty = next !== baselineText;
        source = MACRO_DOCUMENT_SOURCES.USER_EDIT;
        nextRevision();
        persistNow();
      }
      return snapshot();
    },

    /** 用户 blur 提交：当前输入成为新 baseline。 */
    commitUser(nextText = text) {
      return commitInternal(nextText, MACRO_DOCUMENT_SOURCES.USER_EDIT);
    },

    /**
     * 程序写入/剪辑台回写/外部影棚统一入口。
     * options:
     *   focused: 主页文本框当前聚焦
     *   baseRevision / baseFingerprint: 调用方写入所基于的版本
     *   allowOverwriteUserEdit: 仅显式授权时才允许覆盖未提交手编
     *   persist: 默认 true
     */
    incoming(nextText, nextSource = MACRO_DOCUMENT_SOURCES.PLAYER_WRITEBACK, writeOptions = {}) {
      const incoming = textOf(nextText);
      const focused = writeOptions.focused === true;
      const allowOverwrite = writeOptions.allowOverwriteUserEdit === true;
      const sameText = incoming === text;

      if (!sameText && focused) {
        return { accept: false, reason: MACRO_DOCUMENT_REJECT.FOCUSED, state: snapshot() };
      }
      if (!sameText && !allowOverwrite && dirty && text !== baselineText) {
        return { accept: false, reason: MACRO_DOCUMENT_REJECT.UNCOMMITTED_USER_EDIT, state: snapshot() };
      }
      if (writeOptions.baseRevision !== undefined && writeOptions.baseRevision !== null) {
        const base = Number(writeOptions.baseRevision);
        if (Number.isFinite(base) && base !== baselineRevision && !sameText) {
          return { accept: false, reason: MACRO_DOCUMENT_REJECT.STALE_REVISION, expectedBaselineRevision: baselineRevision, baseRevision: base, state: snapshot() };
        }
      }
      if (writeOptions.baseFingerprint) {
        if (String(writeOptions.baseFingerprint) !== macroTextFingerprint(baselineText) && !sameText) {
          return { accept: false, reason: MACRO_DOCUMENT_REJECT.STALE_FINGERPRINT, expectedBaselineFingerprint: macroTextFingerprint(baselineText), baseFingerprint: String(writeOptions.baseFingerprint), state: snapshot() };
        }
      }
      if (sameText) {
        source = nextSource;
        updatedAt = nowFn();
        const state = snapshot();
        if (writeOptions.persist !== false) persistNow();
        return { accept: true, reason: 'unchanged', state };
      }
      const state = commitInternal(incoming, nextSource);
      return { accept: true, reason: 'accept', state };
    },

    /** 旧 createMacroWritebackState 兼容面：外部同步默认允许（不等同于受 revision 约束的剪辑台回写）。 */
    markExternalSync(nextText, writeOptions = {}) {
      const result = this.incoming(nextText, MACRO_DOCUMENT_SOURCES.PLAYER_WRITEBACK, { ...writeOptions, allowOverwriteUserEdit: writeOptions.allowOverwriteUserEdit === true });
      return result.accept ? result.state.text : baselineText;
    },

    markUserInput() { return snapshot(); },
    markUserCommit(nextText) { return commitInternal(nextText ?? text, MACRO_DOCUMENT_SOURCES.USER_EDIT); },

    resolveIncoming(currentDomText, incomingText, writeOptions = {}) {
      const result = this.incoming(incomingText, writeOptions.source || MACRO_DOCUMENT_SOURCES.PLAYER_WRITEBACK, {
        ...writeOptions,
        focused: writeOptions.focused === true,
      });
      return { ...result, text: result.accept ? result.state.text : String(currentDomText ?? text) };
    },

    get text() { return text; },
    get baselineText() { return baselineText; },
    get revision() { return revision; },
    get baselineRevision() { return baselineRevision; },
    get source() { return source; },
    get dirty() { return dirty; },
    get userDirty() { return dirty; },
  };
}

export default createMacroDocumentSession;