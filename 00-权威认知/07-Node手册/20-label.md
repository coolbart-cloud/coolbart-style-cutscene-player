# Node 手册 · 20 · label

> 权威表行号：20｜侧：act｜职责：派生｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`label` 是节点的派生显示名，用于卡片与写回提示文本。它不进宏语言、不进事件链。导入时强制回退为 type。

## 2. 值域
- 类型：字符串。addNode 取 actionDef.label，缺省回退 type：`js/cut-player.js:897`。
- import 强制 `label: act.type`：`js/cut-player.js:2586`。
- UI 可达：右侧栏/时间线卡片显示（`cut-player.html:3110`、`:3418`）。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].label`。
- addNode 写入：`js/cut-player.js:897`。
- importMacroLanguage 写入：`js/cut-player.js:2586`。
- buildMacro 不搬（`js/cut-player.js:2118-2175`）；macroToLanguage 不写（`js/macro-system.js:678-725`）。

## 4. 文本表达
- 无宏拼写（派生显示字段，IR schema 不含，`js/converters/macro-ir.js:127-147`）。
- 无分镜槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:897 / :2586 |
| 写宏文本 | 断 | macro-system.js:678-725 无 label |
| 读宏文本 | 断 | parseActionLine 无 label 键 |
| 存盘透传 | 断 | import 强制 label=type；buildMacro 不搬 |
| 执行层消费 | 断 | 不进事件；仅 UI 显示 html:3103/:3418 |

## 6. 已知缺陷
1. **拒绝表禁止写入**：buildMacro/macroToLanguage 均不序列化，导入强制覆盖，写了存盘必丢（`js/cam-param-guard.js:30`）。
2. Q162：f5_sidebar / f6_panel 可见，其余四方 `-`（`Q162-snapshot.json:505-518`）。
3. 自定义 label 无法经宏往返保留：import 强制 `label=act.type`（`js/cut-player.js:2586`），buildMacro 不搬（`:2118-2175`）。
