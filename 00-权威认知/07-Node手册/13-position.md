# Node 手册 · 13 · position

> 权威表行号：13｜侧：act｜职责：算法应产出｜执行层：△条件（第242轮探针验证定级L）
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`position` 是固定动作的发生点 `[x,y,z]`。固定动作原地在此点表演。移动动作无此字段（移动用 path）。编译前预处理 `_injectAutoMove` 用它计算相邻动作间的自动衔接 walk 路由锚点。

## 2. 值域
- 类型：`[x, y, z]` 浮点数组。仅固定动作。
- 解析正则 `/pos\s*=\s*([-0-9.]+),([-0-9.]+),([-0-9.]+)/`：`js/macro-system.js:433` → `:451` `action.position=[x,y,z]`，无动作类型门控。
- setNodePosition 拒绝移动类：`js/cut-player.js:990`。
- addNode 缺省回溯前序移动终点：`js/cut-player.js:944-947`（resolveNodePosition `:957-978`）。
- UI 可达：小地图拖一个点。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].position`。
- addNode 写入：`js/cut-player.js:946`。
- importMacroLanguage 写入：`js/cut-player.js:2608` `if (act.position) node.position = act.position`（仅truthy门控，无类型门控）。
- buildMacro 搬运：`js/cut-player.js:2148`。
- 探针实证：wave pos=[1,2,3]、attack pos=[7,8,9] 均落地 node.position（第242轮 r242-position-probe.mjs）。

## 4. 文本表达
- 宏语言：`pos=x,y,z`。解析：`js/macro-system.js:433` → `:451`。
- 序列化：`js/macro-system.js:700`。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:946 / :2608（探针实证） |
| 写宏文本 | 通 | macro-system.js:700 |
| 读宏文本 | 通 | macro-system.js:433→:451 |
| 存盘透传 | 通 | cut-player.js:2148 |
| 执行层消费 | △条件 | 仅编译前预处理_injectAutoMove条件消费（cut-player.js:2318/:2324，dist>0.6且gap>0.3）；macroToTimeline事件链不携带position；cinematic.js事件执行器零读node.position |

## 6. 已知缺陷
1. **事件链不携带position**：macroToTimeline所有固定动作事件（wave:1752/attack:1757/pose:1822/face:1828/look_at:1834/walk-run:1728）均不拷act.position；仅spawn_character(:1672出生点)、spawn_particle(:1939特效)带position。探针实证事件keys：character_wave=[type,id,duration]、character_face=[type,id,target]。
2. **face的position分支不可达**：cinematic.js:1611-1612 face分支读事件action.position（非node.position），但face事件无此键→坐标lookAt分支不可达。
3. **角色头pos=污染char.position**：macro-system.js:134角色头正则误吞动作行pos=，在:140污染char.position（出生点），与动作node.position无关（第242轮附带发现）。
4. **P14旧暂存覆盖**：部署阶段用旧暂存回写，覆盖CLI直写的position/path/facing（Q162 P14，cut-player.html:9088）。
5. **定级L**：已落node但事件执行器零消费，仅_injectAutoMove条件消费为路由锚点。权威表exec=3△，格值L（第242轮探针验证）。
