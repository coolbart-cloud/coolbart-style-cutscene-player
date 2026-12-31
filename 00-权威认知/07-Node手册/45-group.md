# Node 手册 · 45 · group

> 权威表行号：45｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`group` 是 group/converge 汇流镜头参与主体的 id 列表。它与 `subjects` 互为别名，执行层按 `group || subjects || 'all'` 取第一个有值者。它是镜头节点字段。

## 2. 值域

- 类型：string，逗号分隔的主体 id（如 `A,B`）。schema：`js/converters/macro-ir.js:97`。
- 特殊值：`all` 或空串 = 全部角色。证据：`js/cinematic.js:1340-1341`。
- UI 不可达：Q162 六方除 f1_main 外全 `-`（Q162-snapshot.json:400-412）。

## 3. 落到哪

- 镜头节点：`cameraTrack.nodes[].group`。
- 写入点：addCameraNode `js/cut-player.js:1684`；importMacroLanguage 自由镜头 `:2682`；buildMacro 自由镜头 `:2021`。

## 4. 文本表达

- 宏语言：`group=A,B`。解析：`js/macro-system.js:317` 正则 → `:372` 赋值（原样字符串，不 split）。
- 序列化：`js/macro-system.js:618`，仅 group/converge 块（`:617`）。
- 分镜语法：无独立槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1684 / :2682 / :2021 |
| 写宏文本 | 通 | macro-system.js:618（块 :617） |
| 读宏文本 | 通 | macro-system.js:317→:372 |
| 存盘透传 | 通 | cut-player.js:2682 回写，:2021 搬出 |
| 执行层消费 | 通 | macro-system.js:1642 → cinematic.js:2028；whip_pan 前看取 group macro-system.js:1610-1611 |

## 6. 已知缺陷

1. **主体键不归一**：converge 用 group/subjects，cut/shot 用 subject，follow 用 target。算法写错键整段失效。证据：权威表结构性结论 4；`js/macro-system.js:1642`。
2. 无已实测运行缺陷。
