# Node 手册 · 43 · launchAz

> 权威表行号：43｜侧：cam｜职责：算法应产出｜执行层：⇄换算
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`launchAz` 是相对人物朝向的发射角（弧度），作为语义源存在。源头经 `resolveLaunchAzimuth` 折算成绝对 azimuth 缓存；执行层不直读 launchAz，只消费折算后的 azimuth。

## 2. 值域

- 浮点弧度；缺省 null。
- 与 azimuth 互斥（CAM_MUTEX_PAIRS `js/cut-player.js:192-198`）。
- 正函数 `az = −launchAz − facing`，归一化到 (-π, π]（`js/cinematic-grammar.js:544-552`，`resolveLaunchAzimuth(facing, rel)`）。
- 反函数 `rel = invertLaunchAzimuth(facing, absAzimuth)`（`js/cinematic-grammar.js:564`），与正函数严格互逆。UI 从绝对角反算相对角时走它（`cut-player.html:3387`）。
- 铁律：正解/反解必须走这两个同源函数，禁止手写 `base - f` 或 `base + f`（`cut-player.html:3383` 注释："禁止手写 base - f —— 第134轮符号 bug 根因"）。手写求差会让 UI 与执行层出现第二套算术，导致两处漂移。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1674`（addCameraNode）、`:2675`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1816`；快照本体 `:1755` + 折算 azimuth `:1738-1741`；自由 buildMacro `:2008-2011`。

## 4. 文本表达

- 宏语言：`launchAz=<弧度>`。解析 `js/macro-system.js:311` → 赋值 `:369`；序列化 `:609`（与 az= 并存为语义源+快照）。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1674 / :2675 / :1816 |
| 写宏文本 | 通 | macro-system.js:609 |
| 读宏文本 | 通 | macro-system.js:311 |
| 存盘透传 | 通 | 本体 + 折算双写，cut-player.js:1738-1741 / :2008-2011 |
| 执行层消费 | ⇄换算 | macroToTimeline 不携带 launchAz，cinematic.js 零读取，消费折算后的 azimuth |

## 6. 已知缺陷

1. **P15（Q162）**：launchAz 与 azimuth 互斥仅告警不拒绝不互清；CLI 写的 azimuth 会被折算静默覆盖（`js/cut-player.js:1436`）。
2. 未查清：launchAzEnd 的独立换算路径（本批不含，行44）。
3. **护栏类型级传导死写（cam-param-guard.js 表 E）**：launchAz 本身不进执行事件（macroToTimeline 零携带，cinematic.js 零读取），它必须经 buildMacro 折算成 azimuth 后才可能被消费。折算产物 azimuth 只在 cut/shot 类型上有消费者；在 move/follow/orbit/rig/group/converge 上 azimuth 本身就是死字段（见 37 章第 3 条），故 launchAz 在这些类型上同样无读者。护栏 DEAD_REASON.launchAz 格（`cam-param-guard.js:312`）显式枚举了这条传导逻辑。rig 类型上 launchAz 还会被 stripRigDeadKeys 物理删除（`cam-param-guard.js:215-224` RIG_REJECTED_KEYS.launchAz）。
4. **自由镜头 facing=0 边界**：挂载镜头的 launchAz 相对人物 startFacing/endFacing 计量（`cut-player.js:1826-1828`）。自由镜头（含 F1-F4 副本 camera 节点）没有动作节点可依傍，buildMacro 折算时 facing 恒取 0（`cut-player.js:2100-2105`），此时 `azimuth = resolveLaunchAzimuth(0, launchAz) = -launchAz`。在自由镜头上 launchAz 的"相对人物朝向"语义退化为"负的世界绝对方位角"——因为 camera 节点本身没有 facing 字段可相对。
5. **UI rel→abs 显式清 launchAz**：用户在发射角面板从相对模式切到绝对模式时，UI 会先用 resolveLaunchAzimuth(facing, launchAz) 算出 azimuth 写入，再 `setCameraParam(nodeId, 'launchAz', null)` 解除联动（`cut-player.html:3394`）。这与本条 1 的"不互清"不矛盾：本条 1 指 setCameraParam 写入路径不自动清；本条 5 是用户主动点模式切换后的显式清理。
6. **UI 对 camera 节点禁用 rel 模式（2026-10-29 修正）**：自由镜头轨上的节点经 `player._isFreeCamNode(node)` 判定后，发射角面板强制 abs 模式、隐藏模式切换行。理由：本条 4 已记录 camera 节点 facing=0 时 launchAz 语义退化为 -azimuth；若允许用户在 UI 切到 rel 模式，会用 facing=0 反解写入 launchAz，制造语义错误数据。模式切换处理器对 camera 节点加了守卫：即使 DOM 强制设为 rel 也会自动弹回 abs。此修正不影响人物轴动作节点。
