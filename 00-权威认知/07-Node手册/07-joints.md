# Node 手册 · 07 · joints

> 权威表行号：7｜侧：act｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`joints` 是 pose 静态姿态的 18 关节角度对象。仅 `type=pose` 有意义。它是动作节点字段。执行层把它交给 `applyPose` 定格角色。

## 2. 值域
- 类型：对象，键为 18 个关节名，每值 `{x, y, z}` 弧度。关节表：`js/characters.js:28-37` POSE_JOINT_MAP（waist/body/neck/head/左右Shoulder/Arm/Forearm/Wrist/Leg/Shin/Ankle）。
- 仅 pose 有效：`js/converters/macro-ir.js:145`、`:163`。
- UI 可达：pose-studio 产出；动作库 pose 预设带 joints（`js/cut-player.js:106-128`）。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].joints`。
- addNode 写入：`js/cut-player.js:892`（`|| null`）。
- importMacroLanguage 写入：`js/cut-player.js:2582`。
- buildMacro 搬运：`js/cut-player.js:2125`（仅 pose）。

## 4. 文本表达
- 宏语言：`joints={...JSON...}`。解析（仅 pose）：`js/macro-system.js:469-476`，JSON.parse 失败仅 warn。
- 序列化：`js/macro-system.js:724`（`JSON.stringify`）。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:892 / :2582 |
| 写宏文本 | 通 | macro-system.js:724（pose） |
| 读宏文本 | 通 | macro-system.js:469-476（pose） |
| 存盘透传 | 通 | cut-player.js:2125（pose） |
| 执行层消费 | 通 | macro-system.js:1822；cinematic.js:1587-1589 |

## 6. 已知缺陷
1. **非 pose 导出丢**：导出只对 `type==='pose'` 写，非 pose 写 joints 被静默丢（第236轮审计 :233；序列化门控 `js/macro-system.js:724`）。
2. **JSON 解析失败不报错**：`js/macro-system.js:474` 仅 console.warn。
3. Q238 未覆盖动作字段，执行层为代码定位、待实测。
