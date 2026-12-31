# Node 手册 · 35 · rig

> 权威表行号：35｜侧：cam｜职责：算法应产出｜执行层：△条件
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`rig` 是函数镜头 id（20 个运镜）。它声明首尾机位来自 RIG_V2 采样点，或走 `rigPath` 连续轨迹。shot/cut/rig 三类镜头可携带；独立 `camera_rig` 事件是它的主消费线。

## 2. 值域

20 键（CAMERA_RIG_ACTIONS `js/cinematic-grammar.js:1401-1428`，与 RIG_V2 `:2125` 同源）：
`arc` `spiral_up` `pan_left` `pan_right` `whip_pan` `tilt_up` `tilt_down` `dolly_in` `dolly_out` `pedestal_up` `pedestal_down` `crane_up` `truck_left` `truck_right` `reveal` `zoom_in` `zoom_out` `rack_focus` `dolly_zoom` `dutch_tilt`。
UI 运镜网格全 20 可达（`cut-player.html:2717-2739`）。

### 2.1 运镜键视觉含义

| 键名 | 中文名 | 机位怎么动 |
|---|---|---|
| pan_left | 左摇 | 机位不动，水平左转 |
| pan_right | 右摇 | 机位不动，水平右转 |
| tilt_up | 仰摇 | 机位不动，垂直上仰 |
| tilt_down | 俯摇 | 机位不动，垂直下俯 |
| pedestal_up | 升 | 整机垂直上升 |
| pedestal_down | 降 | 整机垂直下降 |
| truck_left | 左移 | 整机水平左移 |
| truck_right | 右移 | 整机水平右移 |
| dolly_in | 推 | 向前推近 |
| dolly_out | 拉 | 向后拉远 |
| zoom_in | 变焦推 | 机位不动，收窄 FOV |
| zoom_out | 变焦拉 | 机位不动，放宽 FOV |
| arc | 弧线 | 绕主体弧线环绕 |
| spiral_up | 螺旋升 | 绕主体螺旋上升 |
| dolly_zoom | 希区柯克 | 推轨+变焦反向复合 |
| whip_pan | 甩摇 | 极快横摇转场 |
| rack_focus | 移焦 | 焦点转移（FOV 近似） |
| crane_up | 升降机升 | 大幅垂直上升 |
| reveal | 揭示 | 从遮挡后拉远揭示 |
| dutch_tilt | 斜角 | 绕视线轴翻滚 |

数据来源：`CLI手册/10-镜头字段速查.md` §2。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1689`（addCameraNode）、`:2685`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1824`；快照 `:1721`；buildMacro 自由 `:2024`。

## 4. 文本表达

- 宏语言：`rig=<键>`。解析 `js/macro-system.js:320` → 赋值 `:374`。
- 序列化：shot/cut `:615`、rig 型 `:624`。
- 分镜语法：无槽位（中文轨迹词需 matchRigByText 转换，未接线）。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1689 / :2685 / :1824 |
| 写宏文本 | 通 | macro-system.js:615 / :624 |
| 读宏文本 | 通 | macro-system.js:320 |
| 存盘透传 | 通 | 快照 :1721 / 自由 :2024 |
| 执行层消费 | 条件 | 独立 camera_rig：cinematic.js:2071 / :2121；挂载定点 cut 走 rigPath :1866；移动 cut 进 orbital 需 isMovement :1921 |

## 6. 已知缺陷

1. **P10（Q162）**：无 resolveRigKey，`RIG_V2[rig]` 直取，中文/非法名静默退化为原地不动（`js/cinematic-grammar.js:2506` / `:2515-2517`）。
2. **S3（第236轮）**：静态 cut 的 rig 惰性；orbital 门 `isMovementActionType(action.subjectType)` 的 `subjectType` 全项目零赋值，后半段永假（`js/cinematic.js:1921`；实测 Q236-semantic-collapse.cjs 删 rig 机位逐位相同）。

## 7. 与 relation 的边界

| 维度 | relation（follows/leads 等 6 键） | rig（pan/dolly/arc 等 20 键） |
|---|---|---|
| 本质 | 摄影机调度策略 | 相机自身的运动轨迹函数 |
| 挂载点 | cut/shot | cut/shot/rig 节点 |
| 作用 | 改变取景距离倍率和方位偏置 | 决定相机怎么动（轨迹采样） |
| 配合字段 | — | subject 决定绕谁、anchor 决定绕哪个部位 |

**type=follow 是独立跟随镜头节点**（绝对坐标 target/offset），不是 rig 键。

**决策速查**：
- 要静态镜头里相机偏向主体后方 → `relation=follows`
- 要相机绕人转圈 → `rig=arc`
- 要相机持续跟人走 → `type=follow`
