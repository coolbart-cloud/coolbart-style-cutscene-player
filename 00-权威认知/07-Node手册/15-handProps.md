# Node 手册 · 15 · handProps

> 权威表行号：15｜侧：act｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`handProps` 是动作级左右手手持物声明 `{left, right}`。三态：undefined=向前扫描继承、null=显式空手、武器名=持有。执行层每帧按时间扫描节点继承后挂到手腕。

## 2. 值域
- 每侧三态：`undefined`（继承）/ `null`（none 空手）/ 武器名字符串。
- 合法武器 id：sword/staff/bow/hammer/shield/torch/dagger（`js/characters.js:782-789` HAND_PROP_SHAPES）。
- 未知武器 id：setHandProp 返回 false 静默（`js/characters.js:811`）。
- UI 可达：建模卡器械·手持物（`cut-player.html:6892`）。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].handProps`。
- importMacroLanguage 写入：`js/cut-player.js:2622-2627`（保三态）。
- buildMacro 搬运：`js/cut-player.js:2169-2173`。
- addNode 字面量（`js/cut-player.js:884-912`）不含此键，UI 建模卡直写 node（`cut-player.html:6912-6913`）。

## 4. 文本表达
- 宏语言：`hand_left=<id|none|inherit> hand_right=<...>`。解析：`js/macro-system.js:425-426` → `:459-464`（none→null，inherit→undefined）。
- 序列化：`js/macro-system.js:717-719`（null 写 none）。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:2623；UI 直写 html:6843 |
| 写宏文本 | 通 | macro-system.js:718-719 |
| 读宏文本 | 通 | macro-system.js:459-464 |
| 存盘透传 | 通 | cut-player.js:2169-2173 |
| 执行层消费 | 通 | cut-player.js:799-821 _applyHandProps（扫 node，不经事件） |

## 6. 已知缺陷
1. **不经事件链**：macroToTimeline 不搬运 handProps；消费走每帧 node 扫描（`js/cut-player.js:814-819`）。
2. 未知武器名静默失败，无报错（`js/characters.js:811`）。
3. Q238 未覆盖动作字段，待实测。
