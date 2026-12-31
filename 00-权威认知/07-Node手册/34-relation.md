# Node 手册 · 34 · relation

> 权威表行号：34｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`relation` 是摄影机调度键（Camera Blocking）。`applyRelationToPose` 按策略调整距离倍率与方位偏置；`follows`/`leads` 另走持续 follow 通道。全镜头类型通用。

## 2. 值域

SUBJECT_RELATION 6 档（`js/cinematic-grammar.js:1741-1751`）：
`follows`（跟随）`leads`（引导）`discovers`（发现）`holds`（守候）`observes`（旁观）`blocks`（遮挡）。
UI 按钮网格 6 档全可达（`cut-player.html` renderRelationGrid，景别区右侧栏）。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1682`（addCameraNode）、`:2681`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1822`；快照 `:1719`；buildMacro 自由 `:2020`。

## 4. 文本表达

- 宏语言：`relation=<键>`。解析 `js/macro-system.js:340` → 赋值 `:380`；通用序列化 `:640`。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1682 / :2681 / :1822 |
| 写宏文本 | 通 | macro-system.js:640 |
| 读宏文本 | 通 | macro-system.js:340 |
| 存盘透传 | 通 | 快照 :1719 / 自由 :2020 |
| 执行层消费 | 通 | applyRelationToPose cinematic-grammar.js:1901；cinematic.js:1773 / :1907；follows/leads 分支 :1827 / :1955 |

## 6. 已知缺陷

1. **四策略仅一次性摆位**：`discovers/holds/observes/blocks` 只参与距离倍率/方位偏置，无独立持续通道（`js/cinematic.js:1949` 注释）。来源未查清：Q162 / 第236轮 S1-S6 / Q238实测（relation(cut)=E 为有效）均无此条目。下一步查法：对照 applyRelationToPose（`js/cinematic-grammar.js:1901`），确认四策略是否仅在摆位帧生效。
2. 来源未查清：四策略在运行期的逐帧差异（Q162 / 第236轮 S1-S6 / Q238实测 均无条目）。下一步查法：按 Q238 实时采样法分别跑 discovers/holds/observes/blocks，比对 follow 通道外是否存在逐帧修正。
