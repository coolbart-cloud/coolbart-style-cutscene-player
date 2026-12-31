# Node 手册 · 08 · transition

> 权威表行号：8｜侧：act｜职责：算法应产出｜执行层：△条件
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`transition` 是 pose 进入/退出的平滑过渡时长（秒）。仅 `type=pose` 有意义。node 与宏文本都能落，但编译事件不搬运，执行层恒走兜底值。

## 2. 值域
- 类型：非负浮点秒。缺省 `0.35`。
- addNode 写死 `0.35`：`js/cut-player.js:893`。
- import 兜底 `0.35`：`js/cut-player.js:2583`。
- 执行层兜底 `0.35`：`js/cinematic.js:1588`。
- 仅 pose 有效：`js/converters/macro-ir.js:146`、`:163`。UI 无独立控件。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].transition`。
- addNode 写入：`js/cut-player.js:893`。
- importMacroLanguage 写入：`js/cut-player.js:2583`。
- buildMacro 搬运：`js/cut-player.js:2164`（仅 pose）。

## 4. 文本表达
- 宏语言：`transition=<秒>`。解析（仅 pose）：`js/macro-system.js:478-479`。
- 序列化：`js/macro-system.js:725`。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:893 / :2583 |
| 写宏文本 | 通 | macro-system.js:725（pose） |
| 读宏文本 | 通 | macro-system.js:478-479（pose） |
| 存盘透传 | 通 | cut-player.js:2164（pose） |
| 执行层消费 | 断 | macro-system.js:1822 事件未带 transition；cinematic.js:1588 恒兜底 0.35 |

## 6. 已知缺陷
1. **事件链断点**：pose 事件 `{type,id,duration,joints}` 不含 transition（`js/macro-system.js:1822`），node 值到不了 cinematic.js:1588。
2. **非 pose 无意义**：IR 规则限定 pose（`js/converters/macro-ir.js:163`）。
3. 非 pose 动作的 transition 往返丢失（第236轮审计 :233；IR 规则 `js/converters/macro-ir.js:163`）。
