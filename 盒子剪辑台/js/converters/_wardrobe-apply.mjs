/**
 * _wardrobe-apply.mjs — 第111轮 W5c：API 管线宏出口的确定性衣橱薄封装。
 *
 * LLM 只产出 looks 封闭标签；选皮、服装归属和宏身份行写入全部复用 W5b/W5d 内核。
 * 衣橱是成功宏产物之后的身份层后处理：若写入后出现 lint 错误，回退原宏，不把成功转换变成失败。
 */

import { applyLocalWardrobe } from './local/_cast-wardrobe.mjs?v=202612292140';
import { lintMacro } from '../../lib/cli-core.mjs?v=202612292140';

function safeLint(text) {
  try {
    return lintMacro(text) || [];
  } catch (e) {
    return [`lint exception: ${e?.message || e}`];
  }
}

/**
 * @param {string} macroText 已通过宏 lint 的 API 产物
 * @param {object} source { storyboardText?, storyText?, characters? }
 * @returns {{output:string, changed:Array, warnings:string[], wardrobe:object|null, fallback:boolean}}
 */
export function applyApiWardrobe(macroText, source = {}) {
  const before = String(macroText || '');
  let wardrobe = null;

  try {
    wardrobe = applyLocalWardrobe(before, { forceMc: true, ...source });
  } catch (e) {
    return {
      output: before,
      changed: [],
      warnings: [`衣橱自动选皮跳过：${e?.message || e}`],
      wardrobe: null,
      fallback: false,
      error: e?.message || String(e),
    };
  }

  const after = wardrobe.output;
  if (after === before) {
    return {
      output: before,
      changed: wardrobe.changed || [],
      warnings: wardrobe.warnings || [],
      wardrobe,
      fallback: false,
    };
  }

  const lintErrors = safeLint(after);
  if (lintErrors.length) {
    const beforeErrors = safeLint(before);
    // 仅当写入前是干净宏时回退；若原宏本身已有 lint 问题，不改变调用方原有失败判定。
    if (!beforeErrors.length) {
      return {
        output: before,
        changed: [],
        warnings: [
          ...(wardrobe.warnings || []),
          '衣橱写入后 lint 未通过，已回退到写入前宏文本',
        ],
        wardrobe,
        fallback: true,
        lintErrors,
      };
    }
  }

  return {
    output: after,
    changed: wardrobe.changed || [],
    warnings: wardrobe.warnings || [],
    wardrobe,
    fallback: false,
    lintErrors: [],
  };
}
