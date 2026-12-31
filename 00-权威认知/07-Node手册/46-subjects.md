# Node 手册 · 46 · subjects

> 权威表行号：46｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`subjects` 是 group/converge 汇流镜头参与主体的 id 列表。它与 `group` 互为别名，执行层按 `group || subjects || 'all'` 兜底取值。它是镜头节点字段。

## 2. 值域

- 类型：string，逗号分隔的主体 id。schema：`js/converters/macro-ir.js:97`。
- 缺省：undefined 时执行层回退 `'all'`。证据：`js/cinematic.js:2028`、`:1345-1346`。
- UI 不可达：Q162 六方除 f1_main 外全 `-`（Q162-snapshot.json:880-892）。

## 3. 落到哪

- 镜头节点：`cameraTrack.nodes[].subjects`。
- 写入点：addCameraNode `js/cut-player.js:1685`；importMacroLanguage 自由镜头 `:2683`；buildMacro 自由镜头 `:2022`。

## 4. 文本表达

- 宏语言：`subjects=A,B`。解析：`js/macro-system.js:318` 正则 → `:373` 赋值（原样字符串）。
- 序列化：`js/macro-system.js:619`，仅 group/converge 块（`:617`）。
- 分镜语法：无独立槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1685 / :2683 / :2022 |
| 写宏文本 | 通 | macro-system.js:619（块 :617） |
| 读宏文本 | 通 | macro-system.js:318→:373 |
| 存盘透传 | 通 | cut-player.js:2683 回写，:2022 搬出 |
| 执行层消费 | 通 | macro-system.js:1643 → cinematic.js:2028；whip_pan 前看取 subjects[0] macro-system.js:1611 |

## 6. 已知缺陷

1. **与 group 双写无归一**：同一句语义两个键，执行层只取前者。证据：`js/cinematic.js:2028`。
2. 无已实测运行缺陷。
