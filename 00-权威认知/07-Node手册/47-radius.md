# Node 手册 · 47 · radius

> 权威表行号：47｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`radius` 在 orbit 镜头是环绕半径（格），在 group/converge 镜头是汇流判定半径。两个类型共用同一字段名，语义不同。它是镜头节点字段。

## 2. 值域

- 类型：number，单位格。schema：`js/converters/macro-ir.js:100`。
- 编译缺省：orbit `20`（`js/macro-system.js:1496`，显式 radius 优先含 0）；converge `8`（`:1644`，`!== undefined` 口径）。
- 执行缺省：orbit `action.radius || 20`（`js/cinematic.js:1728`）。
- 0 是合法值（相机贴环心）。证据：`js/macro-system.js:1495`。

## 3. 落到哪

- 镜头节点：`cameraTrack.nodes[].radius`。
- 写入点：addCameraNode `js/cut-player.js:1686`；importMacroLanguage `:2697`；buildMacro 自由镜头 `:2032`。

## 4. 文本表达

- 宏语言：`radius=N`。解析：`js/macro-system.js:277` → `:351` parseFloat。
- 序列化：`js/macro-system.js:650`（`!== undefined` 口径）。
- 分镜语法：无独立槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1686 / :2697 / :2032 |
| 写宏文本 | 通 | macro-system.js:650 |
| 读宏文本 | 通 | macro-system.js:277→:351 |
| 存盘透传 | 通 | cut-player.js:2697 回写，:2032 搬出 |
| 执行层消费 | 通 | orbit cinematic.js:1728；converge :2038/:2049 |

## 6. 已知缺陷

1. **truthy 丢零值（消费端残留）**：执行层 orbit 仍用 `action.radius || 20`，显式 0 被兜底。证据：`js/cinematic.js:1728`（Q162 F09d）。编译层 orbit 已改显式判断（macro-system.js:1495），converge 用 `!== undefined`（:1644）。
