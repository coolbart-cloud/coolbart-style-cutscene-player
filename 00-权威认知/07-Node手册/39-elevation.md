# Node 手册 · 39 · elevation

> 权威表行号：39｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`elevation` 是垂直俯仰角，单位弧度（0 = 水平，正值抬高机位 py）。它配合 distance 沿方位角方向算机位高度。shot/cut 起点机位。

## 2. 值域

- 浮点弧度；缺省 null → 0（`js/cinematic-grammar.js:777`）。
- 与 view 可同给：hOff 含 heightBias 后再加 sin(elev)*d（第139轮修复，`:783-791`）。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1668`（addCameraNode）、`:2666`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1808`；快照 `:1724`；buildMacro 自由 `:1998`。

## 4. 文本表达

- 宏语言：`elev=<弧度>`。解析 `js/macro-system.js:296` → 赋值 `:362`；序列化 shot/cut `:602`。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1668 / :2666 / :1808 |
| 写宏文本 | 通 | macro-system.js:602 |
| 读宏文本 | 通 | macro-system.js:296 |
| 存盘透传 | 通 | 快照 :1724 / 自由 :1998 |
| 执行层消费 | 通 | cinematic-grammar.js:777 / :791；cinematic.js:1769 / :1904；orbital spec :1804 / :1932 |

## 6. 已知缺陷

1. **move/follow/orbit 不携带**（`js/macro-system.js:1453-1519`）。来源未查清：Q162 / 第236轮 S1-S6 无条目；Q238 elevation(cut)=E 仅证明 cut 有效。下一步查法：逐分支核对 move/follow/orbit 事件 payload 是否含 elevation。
2. 来源未查清：elevation 与 view 同给时在移动路径 lerpOrbitalPose 的逐帧叠加是否与定点完全一致（Q162 / 第236轮 S1-S6 / Q238实测 均无条目）。下一步查法：构造同给用例，定点与移动路径逐帧比对 hOff（`js/cinematic-grammar.js:783-791`）。
