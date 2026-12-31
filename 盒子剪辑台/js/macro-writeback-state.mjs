/**
 * macro-writeback-state.mjs
 *
 * 主页窗口3宏文本与剪辑台回传之间的唯一状态裁决。
 *
 * 背景：旧实现只用一个 `_macroDirty` 布尔值，且把“程序在播放前补 nid/副本/服装”
 * 也标记成用户手编，导致剪辑台应用时长后广播回来的 macro-changed 被整段丢弃。
 * 这里把三类变化分开：
 *   1. 用户正在输入：焦点在文本框，或输入后尚未 blur 提交；
 *   2. 用户已提交：blur 后当前文本成为新的 baseline；
 *   3. 程序同步：转换产物、播放前归一化、剪辑台回写都更新 baseline，不算手编。
 */

export const MACRO_WRITEBACK_REASON = Object.freeze({
  ACCEPT: 'accept',
  FOCUSED: 'macro-input-focused',
  UNCOMMITTED_USER_EDIT: 'uncommitted-user-edit',
});

export function createMacroWritebackState(initialText = '') {
  let baselineText = String(initialText ?? '');
  let userDirty = false;

  return {
    markUserInput() {
      userDirty = true;
    },

    markUserCommit(text) {
      baselineText = String(text ?? baselineText);
      userDirty = false;
      return baselineText;
    },

    markExternalSync(text) {
      baselineText = String(text ?? '');
      userDirty = false;
      return baselineText;
    },

    isUserEditing(currentText, options = {}) {
      const focused = options.focused === true;
      if (focused) return true;
      return userDirty && String(currentText ?? '') !== baselineText;
    },

    resolveIncoming(currentText, incomingText, options = {}) {
      if (options.focused === true) {
        return { accept: false, reason: MACRO_WRITEBACK_REASON.FOCUSED };
      }
      if (this.isUserEditing(currentText)) {
        return { accept: false, reason: MACRO_WRITEBACK_REASON.UNCOMMITTED_USER_EDIT };
      }
      return {
        accept: true,
        reason: MACRO_WRITEBACK_REASON.ACCEPT,
        text: String(incomingText ?? ''),
      };
    },

    get baselineText() {
      return baselineText;
    },

    get userDirty() {
      return userDirty;
    },
  };
}

export default createMacroWritebackState;
