# Node 手册 · 01 · type

> 权威表行号：1｜侧：both｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`type` 是节点的类型标识符。它决定节点分类（movement/standard/exaggerated/pose）和执行层分支。动作节点和镜头节点都使用此字段。

## 2. 值域
**动作侧（31种）**：移动6（walk/run/fly/leap_fwd/leap_back/slide）；标准16（idle/wave/bow/nod/shake_head/point/look_around/shrug/stretch/sit/stand/jump/face/stop/look_at/remove）；夸张10（wave/cheer/attack/kick/uppercut/cast/dodge/backstep/hit/bow/jump/stretch，与标准重叠type但intensity>1）；pose1。去重31种。代码源：`js/cut-player.js:43-130`。
**镜头侧（8种）**：move/follow/orbit/shot/cut/rig/group/converge。代码源：`js/macro-system.js:1453-1679`。
UI可达：动作侧全部可达；镜头侧通过选择器可达。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].type`。写入：`js/cut-player.js:887`（addNode）、`:2577`（importMacroLanguage）。
- 镜头节点：`cameraTrack.nodes[].type`。写入：`js/cut-player.js:2656`。

## 4. 文本表达
- 宏语言：行首位置词 `<time>: <type> ...`。动作行解析`js/macro-system.js:407`；镜头行`:265`。
- 分镜语法：动作名在`|`后，无显式type=键。
- 序列化：动作行`js/macro-system.js:678`；镜头行`:594`。

## 5. 五段通路现状
| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:887/:2577/:2656 |
| 写宏文本 | 通 | macro-system.js:594/:678 |
| 读宏文本 | 通 | macro-system.js:265/:407 |
| 存盘透传 | 通 | importMacroLanguage原样回写 |
| 执行层消费 | 通 | macro-system.js:1453-1679分支链 |

## 6. 已知缺陷
1. **镜头分支链无else**：未知type静默丢弃。第236轮S4：fade_in/fade_out建成节点后编译消失。证据：`js/macro-system.js:1450-1679`。
2. **type翻转守门互斥**：翻转后setNodePosition与setNodePath同时反向。证据：`js/cut-player.js:1451`。Q162 P21。
3. **api非确定性**：api产出type可能不在合法集，lintMacro只查存在不查可播性。证据：第236轮维度五。
