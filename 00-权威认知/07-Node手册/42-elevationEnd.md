# Node 手册 · 42 · elevationEnd

> 权威表行号：42｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`elevationEnd` 是移动动作终点机位的垂直俯仰角（弧度）。与起点 elevation 配对，供执行层首尾机位插值。存在任一 End 值即触发 orbital 门。

## 2. 值域

- 浮点弧度；缺省 null。
- 必须以长 key `elev_end` 书写，避免被 `elev=` 前缀误吞（`js/macro-system.js:298-301` 注释）。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1672`（addCameraNode）、`:2670`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1813`；快照 `:1728`；buildMacro 自由 `:2002`。

## 4. 文本表达

- 宏语言：`elev_end=<弧度>`。解析 `js/macro-system.js:301` → 赋值 `:366`；序列化全类型通用块 `:648`（第249轮）。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1672 / :2670 / :1813 |
| 写宏文本 | 通 | macro-system.js:648 |
| 读宏文本 | 通 | macro-system.js:301 |
| 存盘透传 | 通 | 快照 :1728 / 自由 :2002 |
| 执行层消费 | 通 | macro-system.js:1545 / :1578；hasEndPose 门 cinematic.js:1786 / :1921；orbital spec :1807 / :1935 |

## 6. 已知缺陷

1. **F04c 类型矩阵盲点（来源：Q162 problems F04c，CLI护栏）**：护栏按字段名放行，未做「字段 × 节点类型」矩阵，定点 pose 写 elevationEnd 也被放行（`js/cam-param-guard.js:138` `export function checkCamParamKey(key) {`）。
2. 来源未查清：三 End 值缺一时 resolveOrbitalEndpoints 的逐分量回退顺序（`js/cinematic-grammar.js:586`；Q162 problems / 第236轮 S1-S6 / Q238实测 均无对应条目）。下一步查法：逐一缺省 az_end/dist_end/elev_end，单步 `:586` 记录每个缺分量的回退取值顺序。
