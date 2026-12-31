# Node 手册 · 10 · startFacing

> 权威表行号：10｜侧：act｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`startFacing` 是移动动作的起点朝向（弧度）。移动中角色朝向由 start 向 end 平滑插值。仅移动类动作使用，固定动作持单值 facing。它是动作节点字段。

## 2. 值域
- 类型：弧度浮点。仅移动类（walk/run/fly/leap_fwd/leap_back/slide，`js/cut-player.js:174-177`）。
- UI 移动动作 4 向（90°间隔），见 `js/cut-player.js:899-900` 注释。
- 解析正则只吃数字：`js/macro-system.js:438`。英文方向词静默丢失。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].startFacing`。
- addNode 写入：`js/cut-player.js:905`。
- importMacroLanguage 写入（仅移动）：`js/cut-player.js:2613`。
- buildMacro 搬运（仅移动）：`js/cut-player.js:2153`。

## 4. 文本表达
- 宏语言：`face_start=<弧度>`。解析：`js/macro-system.js:438` → `:454`（先匹配长 key，防 face= 误吞）。
- 序列化（移动）：`js/macro-system.js:704`。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:905 / :2613 |
| 写宏文本 | 通 | macro-system.js:704 |
| 读宏文本 | 通（仅数字） | macro-system.js:438→:454 |
| 存盘透传 | 通 | cut-player.js:2153 |
| 执行层消费 | 通 | macro-system.js:1740；cinematic.js:1447-1448 / :1498-1499 |

## 6. 已知缺陷
1. **值域断裂**：`face_start=north` 英文词不匹配数字正则，静默丢失（第236轮审计 :97/:99；api 2→3 全写 face_start=north 实测无效；正则 `js/macro-system.js:438`）。
2. **P16**：setNodeFacing 只传 end 会清空 startFacing（`js/cut-player.js:1015`；Q162 P16）。
3. Q238 未覆盖动作字段，待实测。
