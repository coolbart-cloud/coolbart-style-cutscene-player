# Node 手册 · 54 · heightBias

> 权威表行号：54｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`heightBias` 是 converge 镜头在群体包围盒中心之上叠加的额外世界 Y 偏移（格）。convergeShotPose 把它加到 `c.y + 4` 之上。它是镜头节点字段，仅 converge 分支消费。

## 2. 值域

- 类型：number，单位格，可正可负。schema：`js/converters/macro-ir.js:104`。
- 缺省：0。编译 `cam.heightBias !== undefined ? cam.heightBias : 0`（`js/macro-system.js:1646`）；执行 `action.heightBias || 0`（`js/cinematic.js:2049`）。
- 语义公式：`h = c.y + 4 + heightBias`（`js/cinematic-grammar.js:1573`）。
- 六方全不可见（Q162-snapshot.json:445-457）。

## 3. 落到哪

- 镜头节点：`cameraTrack.nodes[].heightBias`。
- 写入点：addCameraNode `js/cut-player.js:1687`；importMacroLanguage `:2684`；buildMacro 自由镜头 `:2023`。

## 4. 文本表达

- 宏语言：`heightBias=N`。解析：`js/macro-system.js:342` → `:381` parseFloat。
- 序列化：`js/macro-system.js:656`（`!== undefined` 口径）。
- 分镜语法：无独立槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1687 / :2684 / :2023 |
| 写宏文本 | 通 | macro-system.js:656 |
| 读宏文本 | 通 | macro-system.js:342→:381 |
| 存盘透传 | 通 | cut-player.js:2684 回写，:2023 搬出 |
| 执行层消费 | △仅 converge | macro-system.js:1646 → cinematic.js:2049 → grammar:1573 |

## 6. 已知缺陷

1. **P07：落盘值仅 converge 分支读**。采样器与执行层其余路径改用 `resolveViewHeightBias` 现算，四型下落盘值不影响六方。证据：`cut-player.html:5571` 读 cam.heightBias；`:5603`/`:5676`/`:5957` 改 resolveViewHeightBias（Q162 P07）。
