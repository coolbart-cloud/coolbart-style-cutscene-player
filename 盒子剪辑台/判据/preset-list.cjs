// 12 预设清单 —— 判据层单一真源（第36轮补，修 C8）
// 为什么要有这个文件：`_probe_index_preset.cjs` 与 `_probe_preset_anchor.cjs` 各硬编码过
// 一份完全相同的 12 项清单（顺序也相同）。加第 13 个预设时只改一处，另一处会静默漏测，
// 而两个探针都是 CDP 端到端（要开 Edge、耗时长），漏测不会报错只会少测。
// 口径：此处顺序 = index.html 里 .preset-btn 的 DOM 顺序，探针按同一顺序点按钮。
//
// 消费方：判据/_probe_index_preset.cjs（同人物多建模取证）
//        判据/_probe_preset_anchor.cjs（预设锚点逐预设实测）
// 若新增/重排预设，改这里即可；产品层清单（index.html / js/macro-system.js）各自维护，
// 不归判据管（C8 只查判据层内部重复与判据层↔产品层重复）。

const PRESETS_12 = [
  'greeting', 'conversation', 'celebration', 'fight_25', 'fight_30', 'fight_35',
  'cinematic_greeting', 'cinematic_conversation', 'cinematic_celebration',
  'cinematic_fight_25', 'cinematic_fight_30', 'cinematic_fight_35',
];

module.exports = { PRESETS_12 };
