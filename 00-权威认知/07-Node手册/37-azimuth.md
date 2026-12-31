# Node 手册 · 37 · azimuth

> 权威表行号：37｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`azimuth` 是机位绕主体的水平方位角，单位弧度（0 = 前侧 +Z，正 = 顺时针，`js/cinematic-grammar.js:145`）。它是 shot/cut 起点机位的水平分量，与 distance/elevation 组成球坐标三值。

## 2. 值域

- 浮点弧度，无范围钳制（归一化在下游 lerpAngle/atan2 完成）。
- 缺省 null → 自动推导（`js/cinematic-grammar.js:753-763`）。
- UI 无直接控件（建模卡摆位落盘）。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1666`（addCameraNode）、`:2664`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1806`；快照 `:1722`；buildMacro 自由 `:1996`。

## 4. 文本表达

- 宏语言：`az=<弧度>`。解析 `js/macro-system.js:294` → 赋值 `:360`；序列化 shot/cut `:600`。
- 分镜语法：无槽位（1→2 local 未产出，权威表行37）。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1666 / :2664 / :1806 |
| 写宏文本 | 通 | macro-system.js:600 |
| 读宏文本 | 通 | macro-system.js:294 |
| 存盘透传 | 通 | 快照 :1722 / 自由 :1996 |
| 执行层消费 | 通 | macro-system.js:1531 / :1565；resolveShotPose cinematic-grammar.js:753-763；cinematic.js:1765 / :1900；orbital spec :1802 / :1930 |

## 6. 已知缺陷

1. **move/follow/orbit 不携带**：三条分支不把 azimuth 编译进事件（`js/macro-system.js:1453-1519`）。来源未查清：Q162 / 第236轮 S1-S6 无条目；Q238 azimuth(cut)=E 仅证明 cut 有效，不覆盖移动三分支。下一步查法：逐分支核对 move/follow/orbit 事件 payload 是否含 azimuth。
2. **与 launchAz 互斥仅告警（P15，来源：Q162 problems P15，CLI契约）**：同给时仅告警（CAM_MUTEX_PAIRS），不拒绝、不互清，CLI 写的值仍被 4 处静默覆盖，见 43 章（`js/cut-player.js:1436` `const mutexPartner = CAM_MUTEX_PAIRS[key];`）。
3. **护栏类型级死活（cam-param-guard.js 表 E）**：azimuth 不是所有相机类型都活。它作为 cut/shot 的 coord=relative 取景族三值之一（CAMERA_BASIC_KEYS，`cam-param-guard.js:296`），只被 resolveShotPose 消费。在 move/follow/orbit/rig/group/converge 上，camera_* 事件键集不含 azimuth（`macro-system.js:1491-1703`），执行层物理上读不到——setCameraParam 会以 `type-dead` 直接拒绝写入并返回 null（`cam-param-guard.js:425 checkCamParamForNode`、DEAD_REASON.azimuth `:306`）。
4. **自由镜头 facing=0 边界**：azimuth 本身是世界绝对方位角，执行层不依赖人物 facing。但当节点同带 launchAz 时，buildMacro 会用 `resolveLaunchAzimuth(facing, launchAz)` 折算覆盖 azimuth（见 43 章）。自由镜头（含 F1-F4 副本 camera 节点，type=cut 带 copyOf）没有动作节点可依傍，buildMacro 折算时 facing 恒取 0（`cut-player.js:2100-2105` 注释："与 resolveLaunchAzimuth 的缺省一致"），折算退化为 `azimuth = -launchAz`。
5. **UI rel→abs 显式解除联动（与本条 2 不矛盾）**：本条 2 说的"不互清"指 setCameraParam 写入路径——CLI/代码直接写 azimuth 时，护栏只 console.warn，不 delete launchAz（`cut-player.js:1513` 原文："不拒绝、不自动互清"）。但 UI 层发射角面板从相对模式切到绝对模式时，会先把 launchAz 折算成 azimuth 写入，再显式 `setCameraParam(nodeId, 'launchAz', null)` 清掉 launchAz（`cut-player.html:3394` 注释："解除联动，否则会覆盖刚写的 azimuth"）。这是用户主动点模式切换后的解除联动，不是写 azimuth 的自动副作用。两条路径必须分开理解。
6. **UI 对 camera 节点强制 abs 模式（2026-10-29 修正）**：自由镜头轨（cameraTrack）上的节点（含 F1-F4 副本 cut 节点）经 `player._isFreeCamNode(node)` 判定后，发射角面板强制 abs 模式、隐藏模式切换行、写回标签显示车道名（🎥自由镜头/F1机位/F2机位/F3机位/F4机位）而非 '?'。理由：camera 节点无 startFacing/facing，rel 模式会用 facing=0 反解写入 launchAz，制造语义错误数据（本条 4 已记录此边界）。此修正不影响人物轴动作节点——它们的 mode 切换行仍正常显示。
