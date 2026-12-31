# Node 手册 · 38 · distance

> 权威表行号：38｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`distance` 是机位到主体的水平距离（格）。显式给出时覆盖景别默认 SHOT_DISTANCE，是建模卡「定人物挪相机」落盘的自由机位分量。shot/cut 起点机位。

## 2. 值域

- 浮点格数；缺省 null → 景别默认（SHOT_DISTANCE `js/cinematic-grammar.js:95-112`）。
- 0 合法，走 `??` 口径显式保留（`js/macro-system.js:1540`）。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1667`（addCameraNode）、`:2665`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1807`；快照 `:1723`；buildMacro 自由 `:1997`。

## 4. 文本表达

- 宏语言：`dist=<格>`。解析 `js/macro-system.js:295` → 赋值 `:361`；序列化 shot/cut `:601`。
- 分镜语法：1→2 local 未产出（权威表行38，仅 o 通道）。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1667 / :2665 / :1807 |
| 写宏文本 | 通 | macro-system.js:601 |
| 读宏文本 | 通 | macro-system.js:295 |
| 存盘透传 | 通 | 快照 :1723 / 自由 :1997 |
| 执行层消费 | 通 | resolveShotPose 显式覆盖 cinematic-grammar.js:773-792；cinematic.js:1768 / :1903；orbital spec :1803 / :1931 |

## 6. 已知缺陷

1. **move/follow/orbit 不携带**（`js/macro-system.js:1453-1519`）。来源未查清：Q162 / 第236轮 S1-S6 无条目；Q238 distance(cut)=E 仅证明 cut 有效。下一步查法：逐分支核对 move/follow/orbit 事件 payload 是否含 distance。
2. 来源未查清：建模卡落盘距离的格数口径与网格单位换算（Q162 / 第236轮 S1-S6 / Q238实测 均无条目）。下一步查法：跟踪建模卡「定人物挪相机」落盘值到 resolveShotPose 显式覆盖（`js/cinematic-grammar.js:773-792`）的单位换算链。
