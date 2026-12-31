# Node 手册 · 14 · target

> 权威表行号：14｜侧：both｜职责：算法应产出｜执行层：△条件
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`target` 是双语境字段：①动作侧 face/look_at 面向或注视的目标角色 id；②镜头侧 follow 跟随的目标角色 id。cut/shot 不消费 target（只读 subject）。

## 2. 值域
- 类型：角色 track id 字符串（A/B/C…）。动作行解析 `js/macro-system.js:419`；镜头行 `:281`。
- 缺省：addNode 填同场景第一个其他角色：`js/cut-player.js:930-937`。
- UI 可达：face/look_at 目标选择（动作库 needsTarget 标记，`js/cut-player.js:82,84`）。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].target`（face/look_at）。写入 `cut-player.js:931-935` / `:2619`。
- 自由镜头节点：`cameraTrack.nodes[].target`。写入 `cut-player.js:2700`（`node.target = cam.target`）。
- 挂载镜头：`_applyCamFieldsToNode` 不铺平 target（`cut-player.js:1801-1830` 无此行）。
- buildMacro 搬运：`js/cut-player.js:2166`。

## 4. 文本表达
- 宏语言：`target=<角色id>`。动作行解析 `macro-system.js:419→:446`；镜头行 `:281→:355`。
- 序列化：动作行 `macro-system.js:698`；镜头行 `:654`。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通（动作+自由镜头） | cut-player.js:932/:2619/:2700 |
| 写宏文本 | 通 | macro-system.js:654/:698 |
| 读宏文本 | 通 | macro-system.js:281→355/:419→446 |
| 存盘透传 | 通 | cut-player.js:2166 |
| 执行层消费 | △条件 | 动作face `macro-system.js:1828`→`cinematic.js:1607`；look_at `:1834`→`:1670`；镜头follow `:1474`→`cinematic.js:1706`；cut/shot/move/orbit/rig不读 |

## 6. 已知缺陷
1. **S2 属镜头cut域**：cut 上 `target=` 被忽略，只读 subject（第236轮 S2，代码 `macro-system.js:1556-1588`）；但 follow 镜头消费 target（`:1472`→`cinematic.js:1706`），勿将"cut不读"泛化为"镜头侧全不读"。
2. 目标角色不存在时 characterMgr.get 返回 undefined，cinematic.js:1607/:1706 静默不转向。
3. api 抽样常将 target 写在 cut 行（`cut target=A`），cut 分支不读 → 落地 node.target 但无消费者（P1-2验证：1→2api/1→3api 应判 L）。
4. Q238 未覆盖动作字段，待实测。
