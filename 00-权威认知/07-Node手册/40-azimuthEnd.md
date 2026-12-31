# Node 手册 · 40 · azimuthEnd

> 权威表行号：40｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`azimuthEnd` 是移动动作终点机位的水平方位角（弧度）。与起点 azimuth 配对，供执行层首尾插值。存在任一 End 值即触发 orbital 门。

## 2. 值域

- 浮点弧度；缺省 null。
- 必须以长 key `az_end` 书写，避免被 `az=` 前缀误吞（`js/macro-system.js:298-299` 注释）。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1670`（addCameraNode）、`:2668`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1811`；快照 `:1726`；buildMacro 自由 `:2000`。

## 4. 文本表达

- 宏语言：`az_end=<弧度>`。解析 `js/macro-system.js:299` → 赋值 `:364`；序列化全类型通用块 `:646`（第249轮）。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1670 / :2668 / :1811 |
| 写宏文本 | 通 | macro-system.js:646 |
| 读宏文本 | 通 | macro-system.js:299 |
| 存盘透传 | 通 | 快照 :1726 / 自由 :2000 |
| 执行层消费 | 通 | macro-system.js:1543 / :1576；hasEndPose 门 cinematic.js:1786 / :1921；orbital spec :1805 / :1933 |

## 6. 已知缺陷

1. **F04c 类型矩阵盲点（来源：Q162 problems F04c，CLI护栏）**：护栏按字段名放行，未做「字段 × 节点类型」矩阵，定点 pose 写 azimuthEnd 也被放行（`js/cam-param-guard.js:138` `export function checkCamParamKey(key) {`）。
2. 来源未查清：仅设 azimuthEnd 而缺 distanceEnd/elevationEnd 时的插值回退（Q162 problems / 第236轮 S1-S6 / Q238实测 均无对应条目）。下一步查法：单设 `az_end` 跑 hasEndPose 门（`js/cinematic.js:1917`），观察缺分量取零还是回退起点值。
