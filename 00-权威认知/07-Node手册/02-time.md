# Node 手册 · 02 · time

> 权威表行号：2｜侧：both｜职责：算法应产出｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义
`time` 是节点起始时间，单位秒。它决定节点在时间轴上的位置。动作节点和镜头节点都使用此字段。节点按time升序排列。

## 2. 值域
- 类型：非负浮点数。缺省值：0。
- 约束：结束时间（time+duration）不得超过尾帧tailDuration，超过则拒绝插入。证据：`js/cut-player.js:877-883`。
- UI可达：时间轴拖拽可达任意值。

## 3. 落到哪
- 动作节点：`tracks[].nodes[].time`。写入：`js/cut-player.js:889`（addNode）、`:2579`（importMacroLanguage，`act.time || 0`）。
- 镜头节点：`cameraTrack.nodes[].time`。写入：`js/cut-player.js:2657`（`cam.time || 0`）。

## 4. 文本表达
- 宏语言：行首位置词 `<time>: <type> ...`。动作行解析`js/macro-system.js:410`；镜头行`:268`。
- 分镜语法：时间区间`(0.0-2.6s)`，起始为左端点。无独立time=键。
- 序列化：动作行`js/macro-system.js:678`；镜头行`:594`。

## 5. 五段通路现状
| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 通 | cut-player.js:889/:2579/:2657 |
| 写宏文本 | 通 | macro-system.js:594/:678 |
| 读宏文本 | 通 | macro-system.js:268/:410 |
| 存盘透传 | 通 | importMacroLanguage回写time |
| 执行层消费 | 通 | macroToTimeline用cam.time/act.time作事件time |

## 6. 已知缺陷
1. **尾帧拒绝无UI提示**：仅console.warn，不弹窗。证据：`js/cut-player.js:880`。来源未查清：Q162 problems 无 time 条目，第236轮 S1-S6 与 Q238实测 均未覆盖。下一步查法：在 `js/cut-player.js:877-883` 尾帧拒绝分支补探针，确认该提示是否曾登记于某轮审计。
2. **time缺省回退0**：`act.time || 0`使time=0与缺失不可区分。当前无实际影响。证据：`js/cut-player.js:2579`。来源未查清：Q162 F09d 仅登记 radius/startAngle/height/duration 的 truthy 兜底，不含 time，不套用 F09d。下一步查法：grep 全仓 `time || 0` 与 `time ??`，确认是否与 F09d 同病并单独立条。
3. **同time排序不稳定**：Array.sort按插入序，无次级排序键。证据：`js/cut-player.js:939/:2704`。来源未查清：Q162 / 第236轮 S1-S6 / Q238实测 均无条目。下一步查法：在 addNode 与 importMacroLanguage 两处排序点造同 time 双节点，实测插入序是否保持。
