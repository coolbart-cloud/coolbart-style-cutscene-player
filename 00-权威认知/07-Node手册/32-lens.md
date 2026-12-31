# Node 手册 · 32 · lens

> 权威表行号：32｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`lens` 是焦段质感键，经 `resolveLensFov` 换算为 FOV 度数并落到 `camera.fov`。全镜头类型通用，不改变机位位置，只改视野宽窄与压缩感。

## 2. 值域

LENS_FEEL 5 档（`js/cinematic-grammar.js:1671-1677`）：
`wide_spatial`(78°) `natural_35mm`(55°) `portrait_compression`(34°) `macro_detail`(22°) `telephoto`(28°)。
缺省 DEFAULT_FOV = 55（`js/cinematic-grammar.js:1680`）。UI 下拉 5 档全可达（`cut-player.html:2604-2622` renderLensSelect）。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1680`（addCameraNode）、`:2679`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1820`；快照 `:1717`；buildMacro 自由 `:2018`。

## 4. 文本表达

- 宏语言：`lens=<键>`。解析 `js/macro-system.js:336` → 赋值 `:378`；通用序列化 `:638`。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1680 / :2679 / :1820 |
| 写宏文本 | 通 | macro-system.js:638 |
| 读宏文本 | 通 | macro-system.js:336 |
| 存盘透传 | 通 | 快照 :1717 / 自由 :2018 |
| 执行层消费 | 通 | resolveLensFov cinematic-grammar.js:1709；cinematic.js:1877 / :1909 / :2053 / :2216 |

## 6. 已知缺陷

1. **P11（Q162）**：lens 无别名层，未匹配即回落 DEFAULT_FOV 55°，无任何提示（`js/cinematic-grammar.js:1711`）。
2. **全分支携带**：move/follow/orbit/shot/cut/rig/converge 均把 lens 编译进事件（`js/macro-system.js:1464` / `:1478` / `:1517` / `:1535` / `:1569` / `:1631` / `:1650`）。
