# Node 手册 · 48 · height

> 权威表行号：48｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`height` 是 orbit 镜头相机所在的绝对世界 Y 坐标（格）。它不是相对高度，编译层注释明确为绝对世界 Y。它是镜头节点字段。

## 2. 值域

- 类型：number，绝对世界 Y。schema：`js/converters/macro-ir.js:100`。
- 编译缺省：`cam.height || 20`（`js/macro-system.js:1497`）。
- 执行器形参缺省：`orbit(center, radius=20, height=15, ...)`（`js/cinematic.js:273`）。
- 0 合法（相机贴地）。证据：`js/cut-player.js:1701` 用 `!== undefined` 口径。

## 3. 落到哪

- 镜头节点：`cameraTrack.nodes[].height`。
- 写入点：addCameraNode `js/cut-player.js:1701`；importMacroLanguage `:2698`；buildMacro 自由镜头 `:2033`。

## 4. 文本表达

- 宏语言：`height=N`。解析：`js/macro-system.js:278` → `:352` parseFloat。
- 序列化：`js/macro-system.js:651`（`!== undefined` 口径）。
- 分镜语法：无独立槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1701 / :2698 / :2033 |
| 写宏文本 | 通 | macro-system.js:651 |
| 读宏文本 | 通 | macro-system.js:278→:352 |
| 存盘透传 | 通 | cut-player.js:2698 回写，:2033 搬出 |
| 执行层消费 | 通 | macro-system.js:1513 → cinematic.js:1729 → orbit:278；帧循环 :804 |

## 6. 已知缺陷

1. **truthy 丢零值（编译层）**：`cam.height || 20` 把显式 0 兜底为 20。证据：`js/macro-system.js:1497`（Q162 F09d）。落盘点已用 `!== undefined`（cut-player.js:1701），仅编译层残留。
