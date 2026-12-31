# Node 手册 · 11 · endFacing

> 权威表行号：11｜侧：act｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`endFacing` 是移动动作的终点朝向（弧度）。与 startFacing 配对，移动中按进度插值到终点朝向。仅移动类动作使用。它是动作节点字段。

## 2. 值域
- 类型：弧度浮点。仅移动类（`js/cut-player.js:174-177`）。
- 解析正则只吃数字：`js/macro-system.js:439`。英文方向词静默丢失。
- UI 可达：小地图朝向箭头拖拽（`cut-player.html:3045` 取 endFacing）。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].endFacing`。
- addNode 写入：`js/cut-player.js:906`。
- importMacroLanguage 写入（仅移动）：`js/cut-player.js:2614`。
- buildMacro 搬运（仅移动）：`js/cut-player.js:2154`。

## 4. 文本表达
- 宏语言：`face_end=<弧度>`。解析：`js/macro-system.js:439` → `:455`。
- 序列化（移动）：`js/macro-system.js:705`。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:906 / :2614 |
| 写宏文本 | 通 | macro-system.js:705 |
| 读宏文本 | 通（仅数字） | macro-system.js:439→:455 |
| 存盘透传 | 通 | cut-player.js:2154 |
| 执行层消费 | 通 | macro-system.js:1741；cinematic.js:1448 / :1499 |

## 6. 已知缺陷
1. **值域断裂**：`face_end=north` 英文词不匹配数字正则，静默丢失（第236轮审计 :97；正则 `js/macro-system.js:439`）。
2. **P16**：setNodeFacing 以参数长度判定，只传 end 时 startFacing 被清空（`js/cut-player.js:1015`；Q162 P16）。
3. Q238 未覆盖动作字段，待实测。
