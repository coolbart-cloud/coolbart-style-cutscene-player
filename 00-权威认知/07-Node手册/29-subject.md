# Node 手册 · 29 · subject

> 权威表行号：29｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`subject` 是 `cut`/`shot`/`rig` 唯一承认的主体键。执行层按主体实时世界位置取景。它是硬切线与运镜线的看向来源。

## 2. 值域

- 字符串：角色 id（`A`/`B`/…）或 `group`（汇流组合中心）。无枚举。
- UI 下拉动态生成：随 `player.tracks` 生成 A/B/C/...，加"汇流组合"选项。`center` 已从 UI 清理（执行层保留兜底回退）。
- 挂载缺省回退 track.id（`js/cut-player.js:1955`）；编译缺省 `center`（`js/macro-system.js:1529` / `:1563`）。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1664`（addCameraNode）、`:2662`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1804`；buildMacro 补 `entry.subject`（`:1955`，快照本身不含 subject）。

## 4. 文本表达

- 宏语言：`subject=<角色id|center>`。解析 `js/macro-system.js:292` → 赋值 `:358`。
- 序列化：shot/cut `:598`、rig `:630`、converge `:620`。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1664 / :2662 / :1804 |
| 写宏文本 | 通 | macro-system.js:598 / :630 / :620 |
| 读宏文本 | 通 | macro-system.js:292 |
| 存盘透传 | 通 | cut-player.js:1955 / :1994 |
| 执行层消费 | 通 | cinematic.js:1754 / :1890 / :2072 → _subjectPosition:1247 |

## 6. 已知缺陷

1. **S2（第236轮）**：编译器只读 `subject`，api 写 `target=` 被忽略 → 全部拍 A/B 中点（`js/macro-system.js:1563`；实测 Q236-semantic-collapse.cjs：target 全 0，改 subject 后 -3/+3）。
2. **主体键不归一**：`subject=`（cut/shot/rig）、`target=`（follow/face）、`group=`+`subjects=`（converge）、`offset=`（orbit）四种写法并存（第236轮 §维度五）。
