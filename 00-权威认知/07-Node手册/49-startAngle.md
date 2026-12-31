# Node 手册 · 49 · startAngle

> 权威表行号：49｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`startAngle` 是 orbit 镜头环绕起点的方位角（弧度）。它决定相机出现在圆环的哪个角度。它是镜头节点字段。宏文本键名是 `angle=`，不是 `startAngle=`。

## 2. 值域

- 类型：number，弧度。schema：`js/converters/macro-ir.js:100`。
- 编译缺省：`cam.startAngle || 0`（`js/macro-system.js:1498`）。
- 执行缺省：`action.startAngle || 0`（`js/cinematic.js:1731`）；orbit 形参缺省 0（`:273`）。
- 0 是合法起始角。证据：`js/cut-player.js:1702` 用 `!== undefined` 口径。

## 3. 落到哪

- 镜头节点：`cameraTrack.nodes[].startAngle`。
- 写入点：addCameraNode `js/cut-player.js:1702`；importMacroLanguage `:2699`；buildMacro 自由镜头 `:2034`。

## 4. 文本表达

- 宏语言：`angle=N`（注意键名，非 startAngle=）。解析：`js/macro-system.js:279` → `:353` 赋给 cam.startAngle；序列化 `:652` 写回 `angle=`。分镜无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1702 / :2699 / :2034 |
| 写宏文本 | 通 | macro-system.js:652（键名 angle=） |
| 读宏文本 | 通 | macro-system.js:279→:353 |
| 存盘透传 | 通 | cut-player.js:2699 回写，:2034 搬出 |
| 执行层消费 | 通 | macro-system.js:1515 → cinematic.js:1731 → orbit:281；帧循环 :801 |

## 6. 已知缺陷

1. **truthy 丢零值**：编译 `cam.startAngle || 0`（macro-system.js:1498）、执行 `action.startAngle || 0`（cinematic.js:1731）；0 与缺省同值，实际无差异。Q162 F09d 登记。
2. **键名不对称**：节点叫 startAngle，宏文本叫 angle=；外部产出的 `startAngle=` 拼写不被 parseCameraLine 识别（macro-system.js:279 只匹配 `angle=`）。
