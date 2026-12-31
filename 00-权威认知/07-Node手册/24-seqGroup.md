# Node 手册 · 24 · seqGroup

> 权威表行号：24｜侧：act｜职责：内部｜执行层：✓消费
> 写作规范：ASD-STE100。一句一义。主动语态。术语统一。

## 1. 语义

`seqGroup` 是 pose 序列展开的「序列代表节点」标记。首个关键帧携带原节点 id。它与 `nodeId` 解耦，只供镜头 `attachTo` 往返重映射到代表节点。它不进依赖编译，也不进时间解析。本字段是动作节点侧的内部标记。

## 2. 值域

- 类型：字符串，值为原节点 id。无枚举，无缺省字面量，未设时为 undefined。
- UI 无控件。仅 pose 序列展开流程写入（`js/cut-player.js:2101`）。

## 3. 落到哪

- 本字段不在节点长期存储。buildMacro 的 pose 展开把它写到临时 `kfAction.seqGroup`（`js/cut-player.js:2101`）。
- 导入时 `oldId = act.seqGroup || act.nodeId`（`js/cut-player.js:2573`）只用于构建 `nodeIdMap`。
- 重建的 `node` 对象不回写 `seqGroup`（`js/cut-player.js:2574-2588`）。

## 4. 文本表达

- 宏语言：`seq=<id>`。解析 `js/macro-system.js:431` → 赋值 `:450`（`action.seqGroup`）。
- 序列化：`js/macro-system.js:683`（`if (act.seqGroup) line += ' seq='`）。
- 分镜语法：无槽位。

## 5. 五段通路现状

| 段 | 状态 | 证据 |
|---|---|---|
| 落盘 | 断 | 不回写 node，cut-player.js:2574-2588 |
| 写宏文本 | 通 | macro-system.js:683 |
| 读宏文本 | 通 | macro-system.js:431 / :450 |
| 存盘透传 | 通（仅重映射用途） | cut-player.js:2573 / :2641 |
| 执行层消费 | 断 | macroToTimeline 与播放层零读取，仅导入重映射消耗 |

## 6. 已知缺陷

1. **导入后本体不保留**：`seqGroup` 只作为重映射钥匙被消耗，重建节点无此键（`js/cut-player.js:2573`）。来源未查清：Q162 seqGroup 条目的 six 全为 `?`、无 problems 条目，第236轮 S1-S6 与 Q238实测 未覆盖。下一步查法：对照第241轮-P2判断 P2-3（seqGroup/attachTo 非播放消费）登记口径，确认是否应并入该条。
2. **护栏不放行直写**：白名单并集不含 `seqGroup`，`setCameraParam` 直写被拒（`js/cam-param-guard.js:67-69` 白名单并集）。来源未查清：Q162 / 第236轮 S1-S6 / Q238实测 均无条目。下一步查法：向 `checkCamParamKey` 喂 `seqGroup=X`，确认返回 code 是白名单未知（unknown）而非 REJECTED_KEYS（rejected）。
