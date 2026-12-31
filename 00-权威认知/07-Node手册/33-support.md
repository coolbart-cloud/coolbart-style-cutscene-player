# Node 手册 · 33 · support

> 权威表行号：33｜侧：cam｜职责：算法应产出｜执行层：✓消费（实测通）
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`support` 是质感键，经 `_applySupport` 映射到 CameraController 的 shake 通道。全镜头类型通用，表达拍摄器械的抖动质感。**support 现在是纯质感叠加层——只调 setShake，绝不调 moveTo/follow，绝不覆盖 rig 轨迹。**

## 2. 值域

CAMERA_SUPPORT 3 档（`js/cinematic-grammar.js:1607-1611`）：
`locked_off` `handheld` `gimbal`。
UI 下拉 3 档全列出。`SUPPORT_RESERVED_KEYS=[]`（`cut-player.html:2805`）。`renderSupportSelect` 位于 `cut-player.html:2807`。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1681`（addCameraNode）、`:2680`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1821`；快照 `:1718`；buildMacro 自由 `:2019`。

## 4. 文本表达

- 宏语言：`support=<键>`。解析 `js/macro-system.js:338` → 赋值 `:379`；通用序列化 `:639`。
- 分镜语法：无槽位。SUPPORT_LEXICON 正则保留全部旧词（向后兼容），解析到已删键时 resolveSupport 返回 null，安全 no-op。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1681 / :2680 / :1821 |
| 写宏文本 | 通 | macro-system.js:639 |
| 读宏文本 | 通 | macro-system.js:338 |
| 存盘透传 | 通 | 快照 :1718 / 自由 :2019 |
| 执行层消费 | 通 | _applySupport 3 档全部走 setShake：locked_off=stop+clearRollShake+setShake(0,0)、handheld=setShake(0.18,6)、gimbal=setShake(0.03,3)（cinematic.js:1322-1352） |

## 6. 已知缺陷

1. **P06（Q162）**：support 进 cam 字面量但采样器零命中，六方轨迹无手持/FPV 质感（`cut-player.html:5252`）。
2. **原 5 个轨迹型键已移除**：`slider/dolly/crane/drone/fpv` 已从 CAMERA_SUPPORT 移除。其语义归位：
   - slider → rig.truck_left/right（横移 4 格）
   - dolly → rig.dolly_in（沿视线推近，距离减半）
   - crane → rig.pedestal_up（小幅升 4 格）或 rig.crane_up（大幅升 12 格）
   - drone → rig.crane_up 幅度调大，或未来新增 drone_aerial
   - fpv → 镜头运动区 type='follow' 节点，或未来新增 rig.follow 类 action
   - SUPPORT_LEXICON 正则保留旧词向后兼容，解析到已删键时 resolveSupport 返回 null，执行层 default 分支安全忽略。
