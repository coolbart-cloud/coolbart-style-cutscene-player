# Node 手册 · 57 · isMovement

> 权威表行号：57｜侧：cam｜职责：算法应产出｜执行层：△条件
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`isMovement` 标记挂载镜头的主体是移动动作。编译期决定 shot/cut 是否走首尾机位插值分支。node 无独立存储点：挂载镜头由 buildMacro 按 `act.type` 重导出；自由镜头无此语义。

## 2. 值域

- 类型：boolean，缺省 false。schema：`js/converters/macro-ir.js:108`（false 被归一化删除）。
- 宏拼写：`moves=1`（仅 true 输出）。
- 白名单含：FROM_ADDNODE `js/cam-param-guard.js:64`。

## 3. 落到哪

- node 无直接 `node.isMovement =` 写入点。
- 挂载镜头重导出：buildMacro `js/cut-player.js:1959-1960`，`isMovementType(act.type)` 为真时 `entry.isMovement = true`。
- 自由镜头 buildMacro（:1991-2038）不搬；importMacroLanguage 自由镜头（:2654-2702）不写。

## 4. 文本表达

- 宏语言：`moves=1`。解析：`js/macro-system.js:386-387`（moves=1 → true）；序列化 `:664`（仅 true 输出）。分镜无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | △ | 仅挂载镜头 buildMacro:1960 重导出；自由镜头无落点 |
| 写宏文本 | 通 | macro-system.js:664 |
| 读宏文本 | 通 | macro-system.js:386-387 |
| 存盘透传 | △ | 挂载镜头由 type 重导出；自由镜头 moves=1 导入丢失 |
| 执行层消费 | △条件 | macro-system.js:1547/:1580 携带 → cinematic.js:1785/:1791/:1921/:1866 |

## 6. 已知缺陷

1. **自由镜头往返丢失**：自由镜头导入不写 node.isMovement，buildMacro 也不搬，`moves=1` 重载后消失。证据：cut-player.js:2654-2702 / :1991-2038。
2. **S3（第236轮）**：`action.subjectType` 全项目未赋值，cinematic.js:1785 后半段永假，静态 cut 的 rig 进不了 orbital 分支。证据：第236轮审计 S3（:155-171）。
