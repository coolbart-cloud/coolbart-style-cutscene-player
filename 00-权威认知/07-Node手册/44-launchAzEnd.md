# Node 手册 · 44 · launchAzEnd

> 权威表行号：44｜侧：cam｜职责：算法应产出｜执行层：⇄换算
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`launchAzEnd` 是镜头终点的发射相对角（弧度），相对人物朝向计量，与 `launchAz` 配对。buildMacro 经 `resolveLaunchAzimuth` 把它换算成绝对方位角 `azimuthEnd`。它是镜头节点字段，本体不直接进执行事件。

## 2. 值域

- 类型：number，弧度。schema：`js/converters/macro-ir.js:94`。
- 缺省：undefined = 未设发射角。
- 互斥：与 `azimuthEnd` 语义互斥，胜方是 launchAzEnd。证据：`js/cut-player.js:195-198`。
- UI 可达：发射角控件可达（Q162 f6_panel=Y，Q162-snapshot.json:535-547）。

## 3. 落到哪

- 镜头节点：`cameraTrack.nodes[].launchAzEnd`。
- 写入点：addCameraNode `js/cut-player.js:1675`；`_applyCamFieldsToNode` `:1817`；importMacroLanguage `:2676`；buildMacro 自由镜头 `:2012-2015`（写本体并换算 entry.azimuthEnd）。
- 挂载镜头经 `_snapshotCamFields` 保留本体 `:1756`，换算写 `snap.azimuthEnd` `:1742-1745`。

## 4. 文本表达

- 宏语言：`launchAzEnd=N`。解析：`js/macro-system.js:312` → `:370`；序列化 `:610`（仅 shot/cut 块 :596-:611）。分镜无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1675 / :1817 / :2676 |
| 写宏文本 | 通（限 shot/cut） | macro-system.js:610（块 :596-:611） |
| 读宏文本 | 通 | macro-system.js:312→:370 |
| 存盘透传 | 通 | cut-player.js:1756 / :2012-2015 |
| 执行层消费 | ⇄换算 | 本体不进事件；换算 azimuthEnd 由 shot/cut 携带 macro-system.js:1543/:1576 |

## 6. 已知缺陷

1. **互斥仅告警**：与 azimuthEnd 同节点并存只 console.warn，不拒绝、不互清。证据：`js/cut-player.js:1436-1443`（Q162 P15）。
2. **非 shot/cut 不序列化**：`:610` 在 shot/cut 块（:596-:611）内，move/orbit/converge 的 launchAzEnd 不写宏文本。
3. **movement=true 条件格（护栏表 E，cam-param-guard.js:455）**：本条 2 只覆盖了"类型差异"，遗漏了"同类型内 movement 开关"。launchAzEnd 折算成 azimuthEnd 后，只有在 movement=true 的 cut/shot 上才有消费者（orbitalFollow 门，`cinematic.js:1827/1971`）。定点 cut/shot（movement=false，例如 type=pose 挂的自由/挂载镜头）即使带 launchAzEnd，折算产物 azimuthEnd 也无人读——`cam-param-guard.js:455` 显式 `if (END_POSE_KEYS.includes(key) && effType !== 'rig' && movement) return base;` 放行移动类、拒绝定点类。
4. **rig 类型物理删除**：rig 节点上 launchAzEnd 是死字段，stripRigDeadKeys 会在物料化时物理删除（`cam-param-guard.js:215-224` RIG_REJECTED_KEYS.launchAzEnd："camera_rig 事件不携带 launchAzEnd"）。
5. **自由镜头 facing=0 边界**：挂载镜头折算 launchAzEnd 用 endFacing（`cut-player.js:1830-1832`）。自由镜头（含 F1-F4 副本 camera 节点）无动作节点可依傍，buildMacro 折算时 facing 恒取 0（`cut-player.js:2107-2109`），此时 `azimuthEnd = -launchAzEnd`。
