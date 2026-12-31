# Node 手册 · 59 · poseMoves

> 权威表行号：59｜侧：act｜职责：引擎专属｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`poseMoves` 是 pose 节点内嵌的位移轨迹数组，每项 `{ time, type, path?, speed?, duration? }`。buildMacro 把它展开为 walk/run/jump action，与 pose 关键帧按时间交错，驱动角色真实移动。它只存在于内存节点模型。

## 2. 值域

- 类型：array，元素 `{ time:number, type:string, path?:array, speed?:number, duration?:number }`。
- type 仅限 walk/run/jump（replaceNodeWithPose 从 moveRows 收集）。证据：`js/cut-player.js:1233`、`:1253-1264`。
- 无位移行时删除该字段：`if (moves.length > 0) node.poseMoves = moves; else delete node.poseMoves`（`:1275`）。
- Q162 六方可见性为 `?`（Q162-snapshot.json:670-683）。

## 3. 落到哪

- 动作节点：`tracks[].nodes[].poseMoves`。
- 写入点：`replaceNodeWithPose` `js/cut-player.js:1275`。
- 不进 addNode、不进 importMacroLanguage、不进宏文本。

## 4. 文本表达

- 无宏拼写（引擎专属）。位移行在 pose-studio macroText 内是 walk/run/jump 行，由 replaceNodeWithPose 内部解析（cut-player.js:1228-1233、:1253-1264），不落 node.poseMoves 到宏。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通（内存） | cut-player.js:1275 |
| 写宏文本 | 断 | 不进宏文本 |
| 读宏文本 | 断 | 无解析位 |
| 存盘透传 | 断 | 不进存盘模型 |
| 执行层消费 | 通 | buildMacro:2105-2113 展开为移动 action → macro-system.js:1728（walk/run）/:1777（jump） |

## 6. 已知缺陷

1. **往返丢失位移**：poseMoves 不进宏文本，存盘重载后位移轨迹消失，只剩姿态序列。证据：cut-player.js:1207、:1275。
2. Q162 六方 `?`：投影侧是否读该字段未查清。下一步：按字节扫描 cut-player.html。
