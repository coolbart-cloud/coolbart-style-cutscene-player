# Node 手册 · 19 · animState

> 权威表行号：19｜侧：act｜职责：派生｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`animState` 是一次性移动动作的派生动画状态名。执行层按事件 type 重算 animStateMap，不读取节点上的 animState。

## 2. 值域
- 枚举：`flying` / `leap_forward` / `leap_backward` / `slide_landing`。
- import 派生表：`js/cut-player.js:2603` ANIM_STATE。
- 执行层重算表：`js/cinematic.js:1490-1495` animStateMap。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].animState`。
- addNode 写入：`js/cut-player.js:910`（`actionDef.animState`）。
- importMacroLanguage 写入：`js/cut-player.js:2604`。
- buildMacro 不搬（`js/cut-player.js:2118-2175`）；macroToLanguage 不写（`js/macro-system.js:678-725`）。

## 4. 文本表达
- 无宏拼写（派生字段，IR schema 不含，`js/converters/macro-ir.js:127-147`）。
- 无分镜槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通（派生） | cut-player.js:910 / :2604 |
| 写宏文本 | 断 | macro-system.js:678-725 无 animState |
| 读宏文本 | 断 | parseActionLine 无 animState 键 |
| 存盘透传 | 断 | buildMacro 不搬 |
| 执行层消费 | 断 | cinematic.js:1496 按 action.type 重算，不读 action.animState |

## 6. 已知缺陷
1. **拒绝表禁止写入**：执行层按 type 查 animStateMap 重算，写了必丢（`js/cam-param-guard.js:27`）。
2. **六方全不可见**：Q162 fields.animState 六方全 `-`（`Q162-snapshot.json:190-203`）。
3. 节点 animState（`js/cut-player.js:2604`）与执行层 animStateMap（`js/cinematic.js:1490-1496`）是两套平行派生，改 type 才是正确入口。
