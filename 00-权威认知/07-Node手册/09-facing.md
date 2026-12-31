# Node 手册 · 09 · facing

> 权威表行号：9｜侧：act｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`facing` 是固定动作的预设朝向（弧度）。固定动作持单值；移动动作改用 startFacing/endFacing。它是动作节点字段。执行层在动作开始时刻调 setFacing 注入角度。

## 2. 值域
- 类型：弧度浮点。UI 固定动作 12 向（30°间隔），见 `js/cut-player.js:899-900` 注释。
- 解析正则只吃数字 `(-?[\d.]+)`：`js/macro-system.js:436`。
- 英文方向词（north/south）不匹配数字正则，静默丢失（`js/macro-system.js:436`）。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].facing`。
- addNode 写入：`js/cut-player.js:901`。
- importMacroLanguage 写入（仅非移动）：`js/cut-player.js:2615-2616`。
- buildMacro 搬运（仅非移动）：`js/cut-player.js:2155-2156`。

## 4. 文本表达
- 宏语言：`face=<弧度>`。解析：`js/macro-system.js:436` → `:452`。
- 序列化（非移动）：`js/macro-system.js:707`。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:901 / :2616 |
| 写宏文本 | 通 | macro-system.js:707 |
| 读宏文本 | 通（仅数字） | macro-system.js:436→:452 |
| 存盘透传 | 通 | cut-player.js:2156 |
| 执行层消费 | 通 | macro-system.js:1880-1884；cinematic.js:1620-1621 |

## 6. 已知缺陷
1. **值域断裂**：`face=north/south` 英文方向词被正则丢弃，facing 落 undefined（第236轮审计 :97；正则 `js/macro-system.js:436`）。
2. **P16 参数长度判定**：setNodeFacing 以 `arguments.length>=3` 判定，只传 end 会清空 startFacing（`js/cut-player.js:1015`；Q162 P16）。
3. Q238 未覆盖动作字段，待实测。
