# Node 手册 · 04 · intensity

> 权威表行号：4｜侧：act｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`intensity` 是动作幅度系数。1.0 为标准幅度，大于 1 为夸张放大。它是动作节点字段，镜头节点不使用。执行层把它写入角色 `_actionIntensity` 并传给动作函数。

## 2. 值域
- 类型：浮点。缺省值 `1.0`。证据：`js/cut-player.js:891`（addNode）、`:2581`（import）。
- 解析正则 `[\d.]+`：`js/macro-system.js:420`。
- 代码无全局钳制；walk 在 `js/characters.js:911`、run 在 `:980` 均钳到 0.3-1.5。
- UI 可达：无独立滑杆；夸张预设条目自带 intensity（`js/cut-player.js:90-101`），UI 数据集见 `cut-player.html:3927`。CLI/宏可写任意数值。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].intensity`。
- addNode 写入：`js/cut-player.js:891`。
- importMacroLanguage 写入：`js/cut-player.js:2581`。

## 4. 文本表达
- 宏语言：`intensity=<数>`。解析：`js/macro-system.js:420` → `:447` 赋值。
- 序列化：`js/macro-system.js:711`（仅 `!== 1` 才写）。
- buildMacro 搬运：`js/cut-player.js:2124`（仅 `!== 1` 才带）。
- 分镜语法：无槽位（分镜载体仅 4 槽，权威表 1→2 local 列为 ·）。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:891 / :2581 |
| 写宏文本 | 通 | macro-system.js:711 |
| 读宏文本 | 通 | macro-system.js:420→:447 |
| 存盘透传 | 通 | cut-player.js:2124 |
| 执行层消费 | 通 | macro-system.js:1912 附加事件；cinematic.js:1366 / :1450 / :1513 |

## 6. 已知缺陷
1. **truthy 丢零值**：import 用 `act.intensity || 1.0`（`js/cut-player.js:2581`），显式 0 回退为 1.0。
2. **六方全不可见**：Q162 快照 fields.intensity 六方全 `-`（`Q162-snapshot.json:475-488`）。
3. Q238 实测只覆盖镜头字段，动作字段执行层为代码定位、待实测。
