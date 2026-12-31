# Node 手册 · 41 · distanceEnd

> 权威表行号：41｜侧：cam｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`distanceEnd` 是移动动作终点机位到主体的水平距离（格）。与起点 distance 配对，供执行层首尾机位插值。存在任一 End 值即触发 orbital 门。

## 2. 值域

- 浮点格数；缺省 null。
- 必须以长 key `dist_end` 书写，避免被 `dist=` 前缀误吞（`js/macro-system.js:298-300` 注释）。

## 3. 落到哪

- 自由镜头：`js/cut-player.js:1671`（addCameraNode）、`:2669`（import）。
- 挂载镜头：`_applyCamFieldsToNode` `:1812`；快照 `:1727`；buildMacro 自由 `:2001`。

## 4. 文本表达

- 宏语言：`dist_end=<格>`。解析 `js/macro-system.js:300` → 赋值 `:365`；序列化全类型通用块 `:647`（第249轮）。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:1671 / :2669 / :1812 |
| 写宏文本 | 通 | macro-system.js:647 |
| 读宏文本 | 通 | macro-system.js:300 |
| 存盘透传 | 通 | 快照 :1727 / 自由 :2001 |
| 执行层消费 | 通 | macro-system.js:1544 / :1577；hasEndPose 门 cinematic.js:1786 / :1921；orbital spec :1806 / :1934 |

## 6. 已知缺陷

1. **F04c 类型矩阵盲点（来源：Q162 problems F04c，CLI护栏）**：护栏按字段名放行，未做「字段 × 节点类型」矩阵，定点 pose 写 distanceEnd 也被放行（`js/cam-param-guard.js:138` `export function checkCamParamKey(key) {`）。
2. 来源未查清：单设 distanceEnd 而缺方位/俯仰终点时的插值回退（Q162 problems / 第236轮 S1-S6 / Q238实测 均无对应条目）。下一步查法：单设 `dist_end`，跟踪 resolveOrbitalEndpoints 对缺方位/俯仰分量的处理。
