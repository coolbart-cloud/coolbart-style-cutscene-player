# Node 手册 · 53 · lookAt

> 权威表行号：53｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`lookAt` 是 move 镜头注视点的世界坐标 [x,y,z]。相机移动终点朝向该点。它是 camera_move 的参数，仅 move 分支编译携带。它是镜头节点字段。

## 2. 值域

- 类型：number[3]，世界坐标。schema：`js/converters/macro-ir.js:99`。
- 执行缺省：`[0, 17, 0]`（角色身体中部高度）。证据：`js/cinematic.js:1687`。
- 无 UI 控件可达（Q162 六方除 f1_main 外全 `-`，Q162-snapshot.json:565-577）。

## 3. 落到哪

- 镜头节点：`cameraTrack.nodes[].lookAt`。
- 写入点：addCameraNode `js/cut-player.js:1697`；importMacroLanguage `:2695`；buildMacro 自由镜头 `:2030`。

## 4. 文本表达

- 宏语言：`lookAt=x,y,z`。解析：`js/macro-system.js:275` → `:349` split(',').map(Number)。
- 序列化：`js/macro-system.js:642`（`cam.lookAt.join(',')`）。
- 分镜语法：无独立槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通（UI/手写） | cut-player.js:1697 / :2695 / :2030 |
| 写宏文本 | 通 | macro-system.js:642 |
| 读宏文本 | 通 | macro-system.js:275→:349 |
| 存盘透传 | 通 | cut-player.js:2695 回写，:2030 搬出 |
| 执行层消费 | 通（有兜底） | macro-system.js:1461 → cinematic.js:1687 → moveTo:206 |

## 6. 已知缺陷

1. **S1 同族（第236轮）**：12 算法从不产出 `lookAt`；与 `to` 不同，lookAt 有 `[0,17,0]` 兜底（cinematic.js:1687），缺失不抛错，但朝向落到原点而非预期主体。证据：第236轮审计 S1（:105-132）。
