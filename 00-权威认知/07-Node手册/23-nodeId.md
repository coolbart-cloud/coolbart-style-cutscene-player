# Node 手册 · 23 · nodeId

> 权威表行号：23｜侧：both｜职责：内部｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`nodeId` 是宏层稳定标识，等于 node.id 的镜像。它供镜头 attachTo 与依赖边在宏往返后重映射到新 node.id。导入时 oldId 直接成为 node.id。

## 2. 值域
- 类型：字符串。来源：addNode 生成的 node.id（`js/cut-player.js:885`）。
- 宏键 `nid=` 自由字符串（`\w-`）：`js/macro-system.js:428`。
- pose 序列关键帧禁带 nodeId，防塌缩：`js/cut-player.js:2087-2091`。

## 3. 落到哪
- 宏对象 `action.nodeId`；导入后落 `node.id`。
- buildMacro 写入：`js/cut-player.js:2121`（`nodeId: node.id`）。
- import 取 oldId：`js/cut-player.js:2573-2575`；重映射登记：`:2629`。

## 4. 文本表达
- 宏语言：`nid=<id>`。解析：`js/macro-system.js:428` → `:449`。
- 序列化：`js/macro-system.js:680`。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通（→node.id） | cut-player.js:2575 |
| 写宏文本 | 通 | macro-system.js:680 |
| 读宏文本 | 通 | macro-system.js:428→:449 |
| 存盘透传 | 通 | cut-player.js:2121 / :2629 |
| 执行层消费 | 通 | 依赖编译 actionIndex cut-player.js:2209-2210 |

## 6. 已知缺陷
1. **拒绝表禁止改写**：nodeId 是主键镜像，改动致引用悬空（`js/cam-param-guard.js:22`）。
2. **pose 关键帧禁带**：多关键帧共享 nodeId 会塌缩同一时间（`js/cut-player.js:2087-2091`），改用 seqGroup（`:2101`）。
3. Q162 fields.nodeId：inNodeWrite false，六方全 `-`（`Q162-snapshot.json:580-593`）。
