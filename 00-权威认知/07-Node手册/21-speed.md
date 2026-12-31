# Node 手册 · 21 · speed

> 权威表行号：21｜侧：act｜职责：派生｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`speed` 在节点级无存储点。宏语言与事件层有 speed，但 node.speed 零赋值；buildMacro 按折线长/duration 临时反推 action.speed。CLI 直接写 node.speed 是全链路孤儿。

## 2. 值域
- 类型：浮点（格/秒）。宏解析 `[\d.]+`：`js/macro-system.js:417`。
- 事件缺省：walk 2、run 5（`js/macro-system.js:1729`）；执行层兜底 walk 3、run 5（`js/cinematic.js:1450`/`:1467`）。
- oneshot 移动不用 speed，用 duration 驱动（`js/cinematic.js:1501-1508`）。

## 3. 落到哪
- node.speed 零赋值。唯一临时写：poseMoves 派生对象 `js/cut-player.js:1261`（`m.speed`，非 node）。
- buildMacro 临时反推 action.speed（walk/run）：`js/cut-player.js:2144`。

## 4. 文本表达
- 宏语言：`speed=<数>`。解析：`js/macro-system.js:417` → `:444`。
- 序列化：`js/macro-system.js:692`（宏对象层）。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 断 | node.speed 零赋值；cut-player.js:1261 写派生 m |
| 写宏文本 | 通（宏对象层） | macro-system.js:692 |
| 读宏文本 | 通 | macro-system.js:417→:444 |
| 存盘透传 | 断 | node 不落，buildMacro:2144 现算 |
| 执行层消费 | △条件 | 事件 speed 来自反推 :1729；cinematic.js:1450/:1467 |

## 6. 已知缺陷
1. **P18 孤儿字段**：节点级无存储点，CLI 写它全链路丢失（Q162 P18，`js/cut-player.js:1261`；拒绝表 `js/cam-param-guard.js:25`）。
2. 显式宏 speed 在 import 后不落 node（`js/cut-player.js:2574-2627` 无 speed 键），往返被 buildMacro 反推值替代（`:2144`）。
3. Q238 未覆盖动作字段，待实测。
