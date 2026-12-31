# Node 手册 · 27 · shotType

> 权威表行号：27｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`shotType` 是景别规范键，决定默认拍摄距离、机位高度与看向点。它是 `shot`/`cut` 镜头的取景主参数。引擎经 `resolveShotKey` 归一后交给 `resolveShotPose` 摆位。

## 2. 值域

15 个规范名（`js/cinematic-grammar.js:95-112` SHOT_DISTANCE）：`EXTREME_WIDE` `WIDE` `MEDIUM_WIDE` `MEDIUM` `MEDIUM_CLOSE_UP` `CLOSE_UP` `EXTREME_CLOSE_UP` `OVER_SHOULDER` `LOW_ANGLE` `HIGH_ANGLE` `BIRD_EYE` `POV` `MACRO` `PROFILE` `INSERT`。
别名层 SHOT_ALIAS（`:633-673`）：缩写 `ew/ws/mw/ms/mcu/cu/ecu/ots/la/ha/bird/pov/macro/profile/insert` + 中文景别名。
UI 仅 9 档可达（`cut-player.html:2340` SHOT_OPTIONS）；6 档 UI 不可达：`MEDIUM_WIDE/EXTREME_CLOSE_UP/POV/MACRO/PROFILE/INSERT`（P19）。缺省 `medium`（`js/macro-system.js:18`）。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1663`（addCameraNode）、`:2661`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1803`；快照 `:1715`。

## 4. 文本表达

- 宏语言：`shot=<键>`。解析 `js/macro-system.js:291` → 赋值 `:357`；序列化 shot/cut `:597`。
- 分镜语法：「景别·视角」前半（如 `远景·俯视`，`js/translation-agent.js:2830` 一带）。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1663 / :2661 / :1803 |
| 写宏文本 | 通 | macro-system.js:597 |
| 读宏文本 | 通 | macro-system.js:291 |
| 存盘透传 | 通 | 快照 :1715 / 自由 :1993 |
| 执行层消费 | 通 | macro-system.js:1528 / :1562；resolveShotKey cinematic-grammar.js:678；resolveShotPose:737 |

## 6. 已知缺陷

1. **P12（来源：Q162 problems P12，枚举兜底）**：非法值三处兜底全返回 MEDIUM（`js/cinematic-grammar.js:681` `return SHOT_ALIAS[key] || 'MEDIUM';`），错值静默变中景。
2. **P19（来源：Q162 problems P19，UI表达）**：6 档规范名 UI 不可达（`cut-player.html:2340` `const SHOT_OPTIONS = [`；清单 MEDIUM_WIDE/EXTREME_CLOSE_UP/POV/MACRO/PROFILE/INSERT），CLI 可写入但用户看不到自己设了什么。
3. **P20（来源：Q162 problems P20，UI表达·反向不可达）**：UI 用小写 `s.key` 比对，CLI 大写规范名匹配不到下拉高亮（`cut-player.html:2531` `btn.className = 'cam-shot-btn' + (s.key === highlight ? ' active' : '');`）。
