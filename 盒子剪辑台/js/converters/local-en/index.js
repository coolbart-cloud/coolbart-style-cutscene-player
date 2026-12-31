/**
 * local-en/index.js — 英文平行本地算法注册表（供 js/converters/registry.js 按 lang==='en' 分流）
 *
 * 只含 6 个主方向；键名与 CONVERTER_KEYS 中的主方向键完全一致（不带模式前缀）。
 * 中文默认 localConverters 映射零改动。
 */
import { story_to_storyboard } from './story_to_storyboard.js';
import { storyboard_to_macro } from './storyboard_to_macro.js';
import { story_to_macro } from './story_to_macro.js';
import { storyboard_to_story } from './storyboard_to_story.js';
import { macro_to_storyboard } from './macro_to_storyboard.js';
import { macro_to_story } from './macro_to_story.js';

export const LOCAL_EN_CONVERTERS = Object.freeze({
  story_to_storyboard,
  storyboard_to_macro,
  story_to_macro,
  storyboard_to_story,
  macro_to_storyboard,
  macro_to_story,
});
