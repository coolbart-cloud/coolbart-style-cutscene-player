# Node 手册 · 12 · path

> 权威表行号：12｜侧：act｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`path` 是移动动作的折线航点数组 `[[x,y,z],...]`。仅移动类动作使用。执行层沿折线驱动角色移动。固定动作无此字段，用 position。

## 2. 值域
- 类型：三维点数组。宏文本为 `"x,y,z;x,y,z"` 分号串。
- 移动类：walk/run/fly/leap_fwd/leap_back/slide（`js/cut-player.js:174-177`）。
- addNode 缺省自动建 4 格路径：`js/cut-player.js:920-928`。
- UI 可达：小地图拖起止两点（setNodePath `js/cut-player.js:1038`）。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].path`。
- addNode 写入：`js/cut-player.js:925`（自动）/ `:927`（传入）。
- importMacroLanguage 归一化写入：`js/cut-player.js:2591-2597`。
- buildMacro 搬运（仅移动）：`js/cut-player.js:2129-2130`。

## 4. 文本表达
- 宏语言：`path=x,y,z;x,y,z`。解析：`js/macro-system.js:416` → `:443`。
- 序列化（数组转分号串）：`js/macro-system.js:684-691`（核心写出 :687）。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:927 / :2593 |
| 写宏文本 | 通 | macro-system.js:687 |
| 读宏文本 | 通 | macro-system.js:416→:443 |
| 存盘透传 | 通 | cut-player.js:2130 |
| 执行层消费 | 通 | macro-system.js:1690-1743；cinematic.js:1450 / :1467 / :1504 |

## 6. 已知缺陷
1. **P08 投影丢 y**：subjectAt 只取 pts[i][0]/[2]，path.y 被丢，六方与主画面不一致（Q162 P08，`cut-player.html:5351`）。
2. **守门互斥**：setNodePath 仅移动类生效（`js/cut-player.js:1045`）；翻转 type 致守门反向（Q162 P21，`:1451`）。
3. Q238 未覆盖动作字段，待实测。
