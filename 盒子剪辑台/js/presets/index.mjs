// presets/index.mjs — 预设根聚合出口（20261228 换血）
// 主页仅保留 12 个原创场景预设：一键填充预设 6 + 电影级预设 6。
// 旧 basic / cinematic 预设（greeting / conversation / celebration / fight_25/30/35 及 cinematic_*）
// 已退役并归集到 `过期/旧预设冗余-20261228/`，本模块不再导出、不再注册。

export * as scenes from './scenes/index.mjs?v=202612292140';

// 逐件命名透传，便于主界面或判据直接 import。
export { cliffDuel25 } from './scenes/cliff-duel-25.mjs?v=202612292140';
export { arenaFinale30 } from './scenes/arena-finale-30.mjs?v=202612292140';
export { hallSpar30 } from './scenes/hall-spar-30.mjs?v=202612292140';
export { duskPressure30 } from './scenes/dusk-pressure-30.mjs?v=202612292140';
export { dimStorehouse38 } from './scenes/dim-storehouse-38.mjs?v=202612292140';
export { rainLane35 } from './scenes/rain-lane-35.mjs?v=202612292140';
export { corridorAmbush35 } from './scenes/corridor-ambush-35.mjs?v=202612292140';
export { snowRidge40 } from './scenes/snow-ridge-40.mjs?v=202612292140';
export { mudTrial36 } from './scenes/mud-trial-36.mjs?v=202612292140';
export { snowPlatform35 } from './scenes/snow-platform-35.mjs?v=202612292140';
export { rainGrove45 } from './scenes/rain-grove-45.mjs?v=202612292140';
export { rainDuel40 } from './scenes/rain-duel-40.mjs?v=202612292140';

/**
 * 可枚举注册表：主界面据此渲染预设按钮。
 * loadPreset(id) 动态导入对应模块，返回 { story, storyboard, macro, combatRelations, ... }。
 */
export const PRESET_REGISTRY = [
  // —— 一键填充预设（6）——
  { id: 'cliffDuel25',      group: 'fill',      label: '断崖试剑', file: './scenes/cliff-duel-25.mjs',      importAs: 'cliffDuel25',      extra: false },
  { id: 'arenaFinale30',    group: 'fill',      label: '沙场终局', file: './scenes/arena-finale-30.mjs',    importAs: 'arenaFinale30',    extra: false },
  { id: 'hallSpar30',       group: 'fill',      label: '夜厅比剑', file: './scenes/hall-spar-30.mjs',       importAs: 'hallSpar30',       extra: false },
  { id: 'duskPressure30',   group: 'fill',      label: '暮色压迫', file: './scenes/dusk-pressure-30.mjs',   importAs: 'duskPressure30',   extra: false },
  { id: 'dimStorehouse38',  group: 'fill',      label: '暗仓静斗', file: './scenes/dim-storehouse-38.mjs',  importAs: 'dimStorehouse38',  extra: false },
  { id: 'rainLane35',       group: 'fill',      label: '雨巷迫战', file: './scenes/rain-lane-35.mjs',       importAs: 'rainLane35',       extra: false },
  // —— 电影级预设（6）——
  { id: 'corridorAmbush35', group: 'cinematic', label: '暗廊夹击', file: './scenes/corridor-ambush-35.mjs', importAs: 'corridorAmbush35', extra: false },
  { id: 'snowRidge40',      group: 'cinematic', label: '雪岭飞刃', file: './scenes/snow-ridge-40.mjs',      importAs: 'snowRidge40',      extra: false },
  { id: 'mudTrial36',       group: 'cinematic', label: '泥地试炼', file: './scenes/mud-trial-36.mjs',       importAs: 'mudTrial36',       extra: false },
  { id: 'snowPlatform35',   group: 'cinematic', label: '雪夜月台', file: './scenes/snow-platform-35.mjs',   importAs: 'snowPlatform35',   extra: false },
  { id: 'rainGrove45',      group: 'cinematic', label: '雨林三说', file: './scenes/rain-grove-45.mjs',      importAs: 'rainGrove45',      extra: false },
  { id: 'rainDuel40',       group: 'cinematic', label: '雨中静斗', file: './scenes/rain-duel-40.mjs',       importAs: 'rainDuel40',       extra: false },
];

/** 按需动态加载单个预设模块，返回 { story, storyboard, macro, ... }。 */
// 版本戳与静态 import 对齐：沿用本模块被加载时的 ?v=，否则动态 import 无 query 会与静态导出形成两个模块实例。
const PRESET_VERSION_QUERY = new URL(import.meta.url).search;
export async function loadPreset(id) {
  const meta = PRESET_REGISTRY.find(p => p.id === id);
  if (!meta) throw new Error('[presets] 未知预设 id: ' + id);
  const mod = await import(meta.file + PRESET_VERSION_QUERY);
  return mod[meta.importAs] || mod.default;
}