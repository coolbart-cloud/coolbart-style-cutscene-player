# Node 手册 · 51 · center

> 权威表行号：51｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`center` 是 orbit 镜头环绕中心的世界坐标 [x,y,z]。相机绕该点水平旋转，注视点也是该点。它是镜头节点字段。

## 2. 值域

- 类型：number[3]，世界坐标。schema：`js/converters/macro-ir.js:99`。
- 编译缺省：`cam.center || cam.to || [0,15,0]`（`js/macro-system.js:1487`）。
- 无 UI 控件可达（Q162 六方除 f1_main 外全 `-`，Q162-snapshot.json:280-292）。

## 3. 落到哪

- 镜头节点：`cameraTrack.nodes[].center`。
- 写入点：addCameraNode `js/cut-player.js:1698`；importMacroLanguage `:2696`；buildMacro 自由镜头 `:2031`。

## 4. 文本表达

- 宏语言：`center=x,y,z`。解析：`js/macro-system.js:276` → `:350` split(',').map(Number)。
- 序列化：`js/macro-system.js:649`（`cam.center.join(',')`）。
- 分镜语法：无独立槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1698 / :2696 / :2031 |
| 写宏文本 | 通 | macro-system.js:649 |
| 读宏文本 | 通 | macro-system.js:276→:350 |
| 存盘透传 | 通 | cut-player.js:2696 回写，:2031 搬出 |
| 执行层消费 | 通 | macro-system.js:1511 → cinematic.js:1727 → orbit:276；帧循环 :803/:807 |

## 6. 已知缺陷

1. **to 兼任 center 兜底**：orbit 缺 center 时回退 `cam.to`（macro-system.js:1487），move 专用坐标被 orbit 复用，语义边界靠类型区分。
2. 无已实测运行缺陷。
